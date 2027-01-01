// QUEST-DATA HARDENING — the NaN-acorn bug's twin, on the quest branch of the save.
//
// THE BUG CHAIN, as it stands on wave13:
//
//   server/quests.js  acceptQuest   → `if (!def.chapter) st.def = def`
//                                     every non-chapter quest SNAPSHOTS its whole definition
//                                     (rewards included) onto the character record
//   server/persistence.js sanitizeChar → never looked at `c.quests` at all
//   server/quests.js  turnInQuest   → `char.acorns += r.acorns` on that snapshot, raw
//                                     `addItem(char, rollGear(r.gearTier, true))` on it, raw
//                                     `char.unlocks.push(r.unlock)` on it, raw
//
// so a snapshot carrying `acorns: 'wat'` writes NaN into the balance, and the NEXT load runs
// clampInt — `Math.floor(Number(v) || 0)` — which turns NaN into 0. The player's entire hoard
// is deleted, silently, with no error anywhere. This is W12-D's chest-tier bug (test/chesttier.mjs)
// on a different authored number, and W12-D's lesson stated the general form: clamp authored data
// where it is APPLIED, not only where it is stored.
//
// `gearTier` is worse in kind than acorns: rollGear runs `for (let t = 1; t <= maxTier; t++)`, so
// a tier of Infinity is a hang rather than a bad drop. And `char.quests.done.push(id)` is
// unconditional and uncapped, while repeatable board jobs mint a fresh `side<nid()>` id every
// boot — so `done` grows without bound for the life of a character.
//
// THE FIX, in three layers (two of them here):
//   1. persistence.sanitizeQuests  — on LOAD: bound `active` to the journal's 8, clamp `st.n`,
//      rebuild every `st.def` snapshot from a whitelist, dedupe + cap `done`, drop entries that
//      resolve to neither a code def nor a usable snapshot.
//   2. quests.grantRewards         — at AWARD time: the single choke-point both turnInQuest and
//      completeTalkQuest call, clamping every reward again. Deliberately redundant with (1) —
//      the chest-tier bug happened because only one layer existed and the crafted path went
//      round it.
//   3. ui.renderTracker escaping   — display. Covered in test/xss.mjs, not here.
//
// Gates below carry CONTROLS in the chesttier.mjs style: the unpatched expression re-run over
// the same hostile payload, with the test failing if the control passes (an assertion the old
// code also satisfies is not a gate).
// Run: node test/quests-sanitize.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-qsan-'));

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const persistence = await import('../server/persistence.js');
// Importing quests.js is what REGISTERS questDef with persistence (setQuestDefResolver at the
// bottom of that file) — the same wiring the real server gets via index.js → game.js → quests.js.
const quests = await import('../server/quests.js');
const { BASES, maxStack } = await import('../shared/items.js');

const { sanitizeChar, sanitizeQuestDef, clampQuestRewards, QUEST_GEAR_TIER_MAX, QUEST_UNLOCKS, QUEST_XP_MAX, QUEST_ACORN_MAX } = persistence;
const { grantRewards, setQuestHooks, MAIN_QUESTS, TUTORIAL_QUESTS } = quests;

// A minimal, valid character record — the shape sanitizeChar expects everywhere else.
const mkChar = (over = {}) => ({
  name: 'Hoarder', level: 20, acorns: 5000, xp: 1000,
  inv: new Array(20).fill(null), stash: new Array(20).fill(null), equip: {},
  profs: { picked: [], xp: { forage: 0, tinker: 0, nutsmith: 0 } },
  quests: { active: {}, done: [] },
  ...over,
});

// The hostile payload table, walked everywhere (test/xss.mjs / test/chesttier.mjs house style).
const POISON = ['wat', '1e999', NaN, Infinity, -Infinity, {}, [], true, null, '9'.repeat(400), '__proto__'];

// ===== 1. clampQuestRewards — the award-time clamp table =====
console.log('\n— clampQuestRewards —');
{
  for (const v of POISON) {
    const r = clampQuestRewards({ acorns: v });
    const a = r.acorns ?? 0;
    ok(Number.isFinite(a) && a >= 0 && a <= QUEST_ACORN_MAX, `acorns ${JSON.stringify(String(v))} → a finite in-range number (${a})`);
  }
  // CONTROL: the unpatched expression. Note the two failure shapes — `+=` on a NON-NUMERIC
  // STRING silently CONCATENATES ("5000" + "wat"), while a genuine NaN/{} reward gives NaN.
  // Both land in the same place: clampInt's `Math.floor(Number(v) || 0)` reads 0 on the next load.
  ok((5000 + 'wat') === '5000wat', "CONTROL: the raw `char.acorns += r.acorns` CONCATENATES a string reward into the balance");
  ok(Number.isNaN(5000 + NaN), 'CONTROL: and a NaN reward makes the balance NaN outright');
  ok(persistence.sanitizeChar(mkChar({ acorns: NaN })).acorns === 0, 'CONTROL: a NaN balance really is silently zeroed by the next load (this is the harm)');
  ok(persistence.sanitizeChar(mkChar({ acorns: '5000wat' })).acorns === 0, 'CONTROL: so is a concatenated one');

  ok(clampQuestRewards({ acorns: '1e999' }).acorns === QUEST_ACORN_MAX, 'a 1e999 acorn reward clamps to the ceiling rather than becoming Infinity');
  ok(clampQuestRewards({ xp: {} }).xp === undefined, 'an object xp reward is dropped, not floored to 0-and-awarded');
  ok(clampQuestRewards({ xp: '1e999' }).xp === QUEST_XP_MAX, 'a 1e999 xp reward clamps to the ceiling');

  ok(clampQuestRewards({ gearTier: 99 }).gearTier === QUEST_GEAR_TIER_MAX, 'gearTier 99 clamps to the top real tier');
  ok(clampQuestRewards({ gearTier: Infinity }).gearTier === QUEST_GEAR_TIER_MAX, 'gearTier Infinity clamps (rollGear loops to maxTier — Infinity is a HANG, not a bad drop)');
  ok(clampQuestRewards({ gearTier: 'six' }).gearTier === undefined, "gearTier 'six' is DROPPED, not floored to tier 1 (garbage means no gear, never free gear)");
  ok(clampQuestRewards({ gearTier: -3 }).gearTier === undefined, 'a negative gearTier is dropped');

  ok(clampQuestRewards({ unlock: 'mastery' }).unlock === 'mastery', "the real 'mastery' unlock survives (MASTERY_QUESTS depends on it)");
  ok(clampQuestRewards({ unlock: 'burrowdash' }).unlock === 'burrowdash', "the real 'burrowdash' unlock survives (main10 depends on it)");
  ok(clampQuestRewards({ unlock: 'freeEverything' }).unlock === undefined, 'an unrecognised unlock is dropped — an unlock is a CAPABILITY, so it is allowlisted, never clamped');
  ok(clampQuestRewards({ unlock: { toString: () => 'mastery' } }).unlock === undefined, 'a non-string unlock that stringifies to a real key is still dropped');
  ok(clampQuestRewards({ unlock: 'treeform' }).unlock === 'treeform', "the real 'treeform' unlock survives (the tree calling's treeLeap depends on it)");
  // Moved pin (3, was 2): THE TREE CALLING added 'treeform', the tree squirrel's capability.
  ok(QUEST_UNLOCKS.length === 3, 'the unlock allowlist holds exactly the three unlocks the game has');

  ok(clampQuestRewards({ item: { b: 'nonexistentThing', q: 5 } }).item === undefined, 'a reward item with an unknown base is dropped (cleanItem, the same rail inv/stash ride)');
  ok(clampQuestRewards({ item: { b: 'leafCap', r: 99 } }).item.r === 4, 'a reward item rarity clamps to the 5-entry RARITIES table');
  ok(clampQuestRewards({ item: { b: 'honeycomb', q: 9e9 } }).item.q === maxStack('honeycomb'), "a reward item qty clamps to the base's stack");
  ok(clampQuestRewards({ item: 'not-an-object' }).item === undefined, 'a non-object reward item is dropped');

  ok(clampQuestRewards({ prof: 'forage' }).prof === 'forage', 'the real starter-profession grant survives');
  ok(clampQuestRewards({ prof: 'wizardry' }).prof === undefined, 'an unknown profession grant is dropped');
  ok(clampQuestRewards(null).xp === undefined && clampQuestRewards('nope').acorns === undefined, 'a garbage reward block degrades to an empty grant, never a throw');

  // No mutation: a live `st.def` is very often a REFERENCE to the shared code object.
  const shared = { xp: 'wat', acorns: 'wat', gearTier: 'six' };
  clampQuestRewards(shared);
  ok(shared.xp === 'wat' && shared.gearTier === 'six', 'clampQuestRewards never mutates its input (st.def is often the shared code def)');
}

// ===== 2. every code-authored reward still lands, byte for byte =====
console.log('\n— no regression on real content —');
{
  const worst = MAIN_QUESTS[MAIN_QUESTS.length - 1];
  const r = clampQuestRewards(worst.rewards);
  ok(r.xp === worst.rewards.xp && r.acorns === worst.rewards.acorns, `the largest authored reward (${worst.rewards.xp} xp / ${worst.rewards.acorns} acorns) passes through untouched`);
  // ACT IV, and it really is the largest, which is what makes the line above worth asserting. The
  // finale (theWatcher, chapter 25, Graveclaw on the Watcher's Throne at L60) is the top of the
  // authored reward curve, and both halves sit under the persistence ceilings, so the clamp is a
  // pass-through for it rather than a clamp that happens to agree with the authored number.
  // This row used to name spur4 at chapter 21 / 26,000 xp, which was the top of the spine until
  // four chapters were APPENDED above it. Nothing about the claim changed, only which row holds it.
  ok(worst.id === 'theWatcher' && worst.chapter === 25 && worst.rewards.xp === 80000 && worst.rewards.acorns === 17000,
    'ACT IV: the last row of the spine is the capstone, "The Thing That Was Watching" (80000 xp / 17000 acorns)');
  ok(Math.max(...MAIN_QUESTS.map((q) => q.rewards?.xp || 0)) === worst.rewards.xp
    && Math.max(...MAIN_QUESTS.map((q) => q.rewards?.acorns || 0)) === worst.rewards.acorns,
    'ACT IV: no chapter out-pays the finale (the chapter curve only ever climbs)');
  ok(worst.rewards.xp < QUEST_XP_MAX && worst.rewards.acorns < QUEST_ACORN_MAX,
    `and it is far under the award ceilings (${QUEST_XP_MAX} xp / ${QUEST_ACORN_MAX} acorns), so clampQuestRewards passes it through rather than trimming it`);
  ok(worst.rewards.item === undefined, "ACT IV: the capstone carries no item reward at all: Graveclaw's own table already pays a guaranteed T7 boss roll plus a chance at the Shroud, and a third would be one too many");
  let drift = [];
  const walk = (q) => {
    const src = q.rewards || q;
    const out = clampQuestRewards(src);
    for (const k of ['xp', 'acorns', 'gearTier', 'unlock', 'prof']) {
      if ((src[k] ?? undefined) !== (out[k] ?? undefined)) drift.push(`${q.id}.${k}`);
    }
    if (src.item && !out.item) drift.push(`${q.id}.item`);
  };
  for (const q of [...MAIN_QUESTS, ...TUTORIAL_QUESTS, ...quests.ELDERWOOD_QUESTS, ...quests.MASTERY_QUESTS, quests.SEEK_ELDER]) walk(q);
  for (const q of Object.values(quests.DRILL_QUESTS).flat()) walk(q);
  for (const q of quests.SIDE_TEMPLATES) walk(q);
  ok(drift.length === 0, `every code-authored quest reward survives the clamp unchanged${drift.length ? ` (drifted: ${drift.join(', ')})` : ''}`);
  // The ceiling is not a validation bound, it is a claim about the loot table: a chapter may pay
  // gear up to the highest tier that EXISTS. Act IV's chapters pay 7, and this assertion is what
  // caught QUEST_GEAR_TIER_MAX still reading 6 — a hardcoded ceiling here silently trims an
  // authored reward down a tier and reports nothing, because the clamp is the last thing between
  // the authored number and the roll.
  const authoredTop = Math.max(...[...MAIN_QUESTS, ...quests.ELDERWOOD_QUESTS].map((q) => q.rewards?.gearTier || 0));
  ok(QUEST_GEAR_TIER_MAX === authoredTop, `the gearTier ceiling equals the top tier the game actually authors (${authoredTop})`);
}

// ===== 2b. the AUTHORED-CONTENT REWARD BAND, and the consequence of widening it =====
//
// THIS IS A CONSEQUENCE, ASSERTED ON PURPOSE, NOT A COINCIDENCE THAT HAPPENED TO BE MEASURED.
// quests-store's rewardCurve() builds the cap an OWNER-AUTHORED quest may claim at a given level
// out of the rewards the game itself ships (MAIN_QUESTS ∪ ELDERWOOD_QUESTS ∪ MASTERY_QUESTS), as a
// monotone envelope times 1.5. Before Act IV the authored content stopped at L40, so the band was
// FLAT above it and an authored L44 quest was capped at 21000 xp (14000 × 1.5, chapter 17's row
// carried up). Chapters 18-21 raise the envelope to 26000 xp at L44, so that ceiling is now
// 39000 xp / 11250 acorns.
//
// That widening is the intended behaviour of a band defined as "track what the game ships", and it
// is pinned here so the next author meets it as a decision rather than as a surprise: an owner can
// now hand out 39000 xp for an L44 quest where 21000 was the limit yesterday. If that is ever
// judged too generous the fix belongs in rewardCurve's multiplier, not in these chapters.
console.log('\n– the authored reward band (the Act IV consequence) –');
{
  const store = await import('../server/quests-store.js');
  const finale = MAIN_QUESTS[MAIN_QUESTS.length - 1];
  const band44 = store.rewardBandAt(44);
  ok(band44.xp === 39000 && band44.acorns === 11250,
    `INTENDED: the L44 authored band widened to ${band44.xp} xp / ${band44.acorns} acorns (was 21000 / 6300, flat above L40) because the spine now ships content up there`);
  // The L44 band is the reward of the chapter AT L44, times 1.5. This used to read `finale`, and
  // it meant the same thing right up until Act IV appended chapters 22-25: the last chapter is now
  // at L60, not L44. Read the chapter by its own level instead, so the claim ("the band tracks
  // shipped content by construction") stays the claim rather than an accident of what shipped last.
  const atL44 = MAIN_QUESTS.filter((q) => q.lvl === 44).pop();
  ok(!!atL44 && band44.xp === Math.round(atL44.rewards.xp * 1.5) && band44.acorns === Math.round(atL44.rewards.acorns * 1.5),
    `the L44 band IS the L44 chapter's own reward × 1.5 (${atL44?.id}), so the band tracks shipped content by construction`);
  // The bands BELOW the new act are untouched: the envelope is monotone and interpolated from the
  // first row at or above the level asked for, so appending rows at L40-44 cannot move L1-40.
  ok(store.rewardBandAt(40).xp === 21000, 'the L40 band is UNCHANGED at 21000 xp: appending rows above a level never moves the band at it');
  ok(store.rewardBandAt(1).xp === Math.round((MAIN_QUESTS[0].rewards.xp || 0) * 1.5), 'and the L1 band still comes off chapter 1, exactly as before');
  // Every new chapter is INSIDE its own band, which is the sanity check that the four rows were
  // priced on the curve rather than dropped on top of it.
  const overpaid = MAIN_QUESTS.filter((q) => (q.rewards?.xp || 0) > store.rewardBandAt(q.lvl).xp).map((q) => q.id);
  ok(overpaid.length === 0, `no chapter out-pays the band at its own level${overpaid.length ? ` (over: ${overpaid.join(', ')})` : ''}`);

  // ACT IV — THE BAND AT THE NEW CAP, AND THE INVARIANT THAT LETS IT BE APPENDED SAFELY.
  // Chapter 25 pays 80,000 XP at level 60, so `rewardBandAt(60)` becomes 120,000: the monotone
  // envelope times 1.5. That is INTENDED and it is a real consequence worth pinning rather than
  // discovering, because it is also the ceiling an owner-authored quest at level 60 may pay. The
  // editor's band hint derives from the same curve, so the number an author sees is correct for
  // free (public/js/editor.js).
  const band60 = store.rewardBandAt(60);
  ok(band60.xp === 120000, `INTENDED: the L60 band is ${band60.xp} xp — chapter 25's 80,000 × 1.5, the new ceiling for an authored quest up there`);
  // …and the whole reason four chapters could be APPENDED with no questV bump: adding rows ABOVE a
  // level never moves the band AT it. L44 above is the load-bearing case (it was the top authored
  // level before this wave and is now mid-table), and L40 below it is the control.
  ok(band44.xp === 39000, 'and the L44 band is UNCHANGED at 39000 xp with four chapters appended above it');
}

// ===== 3. grantRewards — the award-time choke-point =====
console.log('\n— grantRewards (the award-time layer) —');
{
  let awarded = { xp: 0, prof: null };
  setQuestHooks({
    awardXp: (_p, n) => { awarded.xp += n; },
    sendStats: () => {}, sendInv: () => {},
    grantStarterProf: (_p, k) => { awarded.prof = k; },
  });
  const p = { id: 'test-1', char: mkChar() };

  // THE NaN-ACORN TWIN, at award time. This is the exact def a poisoned save would replay.
  const poisoned = { id: 'side99', name: 'Cull: Rats', kind: 'kill', type: 'rat', n: 10, xp: 'wat', acorns: 'wat', repeatable: true };
  grantRewards(p, poisoned);
  ok(p.char.acorns === 5000 && Number.isFinite(p.char.acorns), "a poisoned `acorns: 'wat'` awards nothing and leaves the hoard finite (was: NaN)");
  ok(awarded.xp === 0, "a poisoned `xp: 'wat'` awards no xp");
  sanitizeChar(p.char);
  ok(p.char.acorns === 5000, 'and the hoard still round-trips through a load at full value (the harm this whole lane exists to stop)');

  // CONTROL: the pre-fix reward block, run on the same def.
  const ctrl = mkChar();
  const r = poisoned.rewards || poisoned;
  if (r.acorns) ctrl.acorns += r.acorns;
  ok(typeof ctrl.acorns !== 'number', `CONTROL: the pre-fix \`char.acorns += r.acorns\` leaves a non-number in the balance (${JSON.stringify(ctrl.acorns)})`);
  sanitizeChar(ctrl);
  ok(ctrl.acorns === 0, 'CONTROL: and one more load deletes all 5,000 acorns — the bug, reproduced');

  // A hostile gearTier must not hang rollGear, and must not conjure gear.
  const before = p.char.inv.filter(Boolean).length;
  grantRewards(p, { name: 'X', kind: 'kill', gearTier: 'six' });
  ok(p.char.inv.filter(Boolean).length === before, "a `gearTier: 'six'` grants no gear (and never enters rollGear's t<=maxTier loop)");
  grantRewards(p, { name: 'X', kind: 'kill', gearTier: Infinity });
  ok(p.char.inv.filter(Boolean).length === before + 1, 'a gearTier of Infinity clamps to one real top-tier roll instead of hanging');

  // Unlocks: allowlisted, and the talk path still never grants them.
  const u = { id: 'z', name: 'Z', goal: { kind: 'talk', npc: 'oldburr' }, rewards: { unlock: 'mastery' } };
  grantRewards(p, u, { allowUnlock: false });
  ok(!(p.char.unlocks || []).includes('mastery'), 'allowUnlock:false keeps the talk path unlock-free (MASTERY_QUESTS depends on that asymmetry)');
  grantRewards(p, u);
  ok(p.char.unlocks.includes('mastery'), 'the turn-in path still grants a real unlock');
  grantRewards(p, u);
  ok(p.char.unlocks.filter((k) => k === 'mastery').length === 1, 'a second grant never double-pushes');
  grantRewards(p, { name: 'Y', kind: 'kill', rewards: { unlock: 'godmode' } });
  ok(!p.char.unlocks.includes('godmode'), 'an authored unlock outside the allowlist is never granted');

  // Real content still pays out exactly as before the extraction.
  const p2 = { id: 'test-2', char: mkChar({ acorns: 0 }) };
  awarded = { xp: 0, prof: null };
  const main1 = MAIN_QUESTS[0];
  grantRewards(p2, main1);
  ok(p2.char.acorns === main1.rewards.acorns && awarded.xp === main1.rewards.xp, `chapter 1 still pays ${main1.rewards.acorns} acorns / ${main1.rewards.xp} xp through the choke-point`);
  ok(p2.char.inv.some((s) => s && s.b === main1.rewards.item.b), 'and its item reward still lands in the pack');
}

// ===== 4. sanitizeQuestDef — the persisted snapshot =====
console.log('\n— sanitizeQuestDef (the persisted st.def snapshot) —');
{
  ok(sanitizeQuestDef(null) === null && sanitizeQuestDef('x') === null && sanitizeQuestDef([]) === null, 'a non-object snapshot is unusable → null');
  ok(sanitizeQuestDef({ goal: { kind: 'kill' } }) === null, 'an UNNAMED snapshot is unusable → null (an unnamed quest crashes the journal on render)');
  ok(sanitizeQuestDef({ name: 'X', goal: { kind: 'escort' } }) === null, 'a snapshot with a goal kind the engine cannot run → null');
  ok(sanitizeQuestDef({ name: 'X' }) === null, 'a snapshot with no goal at all → null');

  const board = { id: 'side7', kind: 'kill', type: 'rat', n: 10, xp: 80, acorns: 35, name: 'Cull: Rats', text: 'go', repeatable: true };
  const cb = sanitizeQuestDef(board);
  ok(cb.kind === 'kill' && cb.type === 'rat' && cb.n === 10 && cb.xp === 80 && cb.acorns === 35 && cb.repeatable === true,
    'a real FLAT board snapshot survives intact (flat shape preserved — turnInQuest reads `def.rewards || def`)');
  const chain = TUTORIAL_QUESTS[0];
  const cc = sanitizeQuestDef(chain);
  ok(cc.goal.kind === chain.goal.kind && cc.giver === chain.giver && JSON.stringify(cc.rewards) === JSON.stringify(clampQuestRewards(chain.rewards)),
    'a real NESTED chain snapshot survives intact (nested shape preserved)');
  ok(sanitizeQuestDef(chain) !== chain && sanitizeQuestDef(chain).goal !== chain.goal, 'the sanitizer returns a FRESH object — it can never rewrite the shared code def in place');

  ok(sanitizeQuestDef({ name: 'X', chapter: 3, goal: { kind: 'kill', type: 'rat' } }).chapter === undefined,
    'a snapshot claiming `chapter` has it DROPPED (acceptQuest never snapshots a chapter, so one here is forged — and turnInQuest would rewrite char.chapter from it)');
  ok(sanitizeQuestDef({ name: 'X', evilKey: 'boom', goal: { kind: 'kill', type: 'rat' } }).evilKey === undefined, 'unknown keys are dropped (whitelist, not blocklist)');
  ok(sanitizeQuestDef({ name: 'N'.repeat(500), goal: { kind: 'kill', type: 'rat' } }).name.length === 64, 'an oversized name is capped');
  ok(sanitizeQuestDef({ name: 'X', text: 'T'.repeat(5000), goal: { kind: 'kill', type: 'rat' } }).text.length === 600, 'oversized flavor text is capped');
  ok(sanitizeQuestDef({ name: 'X', goal: { kind: 'kill', type: 'rat', n: -5 } }).goal.n === 1, 'a negative goal count clamps to 1');
  ok(sanitizeQuestDef({ name: 'X', goal: { kind: 'kill', type: 'rat', n: 'wat' } }).goal.n === 1, 'a non-numeric goal count clamps to 1 (a NaN need is an un-turn-in-able quest)');
  ok(sanitizeQuestDef({ name: 'X', goal: { kind: 'talk', npc: 'oldburr' } }).goal.n === undefined,
    'a goal that legitimately carries no count still carries none (every read site is `goal.n ?? 1` — inventing one changes the default)');
  ok(sanitizeQuestDef({ name: 'X', goal: { kind: 'kill', type: 'r'.repeat(300) } }).goal.type.length === 64, 'an oversized goal target key is capped');
  ok(sanitizeQuestDef({ name: 'X', lvl: 9e9, goal: { kind: 'kill', type: 'rat' } }).lvl === 99, 'an absurd recommended level clamps to 99');

  const polluted = sanitizeQuestDef(JSON.parse('{"name":"X","__proto__":{"pwned":1},"goal":{"kind":"kill","type":"__proto__"}}'));
  ok(({}).pwned === undefined && polluted.pwned === undefined, 'a `__proto__` payload in a snapshot pollutes nothing (the whitelist never copies arbitrary keys)');
}

// ===== 5. sanitizeQuests, through sanitizeChar (the load path) =====
console.log('\n— sanitizeChar bounds c.quests —');
{
  // (a) oversized journal
  const active = {};
  for (let i = 0; i < 40; i++) active[`side${i}`] = { n: 0, def: { id: `side${i}`, name: `Job ${i}`, kind: 'kill', type: 'rat', n: 5, xp: 10, acorns: 5, repeatable: true } };
  const c = sanitizeChar(mkChar({ quests: { active, done: [] } }));
  ok(Object.keys(c.quests.active).length === 8, 'a 40-entry journal is trimmed to the 8 acceptQuest enforces');

  // (b) 100k-entry done, with duplicates
  const done = [];
  for (let i = 0; i < 100_000; i++) done.push(`side${i % 60_000}`);
  const c2 = sanitizeChar(mkChar({ quests: { active: {}, done } }));
  ok(c2.quests.done.length === 500, `a 100,000-entry \`done\` is capped to 500 (was ${done.length}, unbounded by design)`);
  ok(new Set(c2.quests.done).size === c2.quests.done.length, 'and it is deduped');

  // (c) the trim spares one-shot ids and eats board ballast first
  const mixed = ['main1', 'main2', 'tutGreet', ...Array.from({ length: 900 }, (_, i) => `side${i}`)];
  const c3 = sanitizeChar(mkChar({ quests: { active: {}, done: mixed } }));
  ok(c3.quests.done.length === 500, 'a mixed 903-entry `done` is capped to 500');
  ok(['main1', 'main2', 'tutGreet'].every((id) => c3.quests.done.includes(id)),
    'the one-shot ids SURVIVE the trim — dropping one would re-open a completed chain beat and let its reward be earned twice');

  // (d) poisoned snapshots
  const c4 = sanitizeChar(mkChar({
    quests: {
      active: {
        good: { n: 2, def: { id: 'good', name: 'Cull: Rats', kind: 'kill', type: 'rat', n: 10, xp: 80, acorns: 35, repeatable: true } },
        poisoned: { n: 1, def: { id: 'poisoned', name: 'Free Money', kind: 'kill', type: 'rat', n: 1, acorns: 'wat', gearTier: 'six', unlock: 'mastery' } },
        unusable: { n: 1, def: { id: 'unusable', text: 'no name, no goal' } },
        nowhere: { n: 3 },
        meadow1: { n: 4 },
      },
      done: [],
    },
  }));
  ok(c4.quests.active.good && c4.quests.active.good.n === 2, 'a healthy board snapshot survives with its progress');
  ok(c4.quests.active.poisoned && c4.quests.active.poisoned.def.acorns === undefined, "the poisoned snapshot's `acorns: 'wat'` is stripped on load");
  ok(c4.quests.active.poisoned.def.gearTier === undefined, "and its `gearTier: 'six'` with it");
  ok(c4.quests.active.poisoned.def.unlock === 'mastery', 'an allowlisted unlock is left alone even on a suspicious snapshot (the store gate, not this one, is where authored unlocks get refused)');
  ok(!c4.quests.active.unusable, 'a snapshot that cannot be made into a quest takes its whole entry with it (one lost quest beats one poisoned reward)');
  ok(!c4.quests.active.nowhere, 'an active id with no snapshot AND no code def is dropped — it could only ever render as an un-abandonable blank');
  ok(!!c4.quests.active.meadow1, 'a real CHAPTER in flight (no snapshot by design) is kept — questDef resolves it');

  // (e) st.n and shapes
  const c5 = sanitizeChar(mkChar({ quests: { active: { meadow1: { n: 'wat' }, main1: { n: -9 }, main2: 'not-an-object' }, done: [1, null, {}, 'main1'] } }));
  ok(c5.quests.active.meadow1.n === 0 && c5.quests.active.main1.n === 0, 'a non-numeric or negative progress counter clamps to 0');
  ok(!c5.quests.active.main2, 'a non-object active entry is dropped');
  ok(JSON.stringify(c5.quests.done) === '["main1"]', 'non-string `done` entries are dropped');

  ok(JSON.stringify(sanitizeChar(mkChar({ quests: 'garbage' })).quests) === '{"active":{},"done":[]}', 'a garbage-shaped `quests` resets to the empty shape rather than crashing the load');
  ok(JSON.stringify(sanitizeChar(mkChar({ quests: undefined })).quests) === '{"active":{},"done":[]}', 'a missing `quests` is created (matches migrateChar\'s own default)');

  // (f) idempotent + JSON-stable, the discipline every other sanitizeChar row holds to
  const live = mkChar({ quests: { active: { tutGreet: { n: 0, def: TUTORIAL_QUESTS[0] }, meadow1: { n: 3 } }, done: ['seekElder'] } });
  const once = JSON.stringify(sanitizeChar(JSON.parse(JSON.stringify(live))).quests);
  const twice = JSON.stringify(sanitizeChar(sanitizeChar(JSON.parse(JSON.stringify(live)))).quests);
  ok(once === twice, 'sanitizeQuests is idempotent (a second load changes nothing)');
  ok(JSON.parse(once).active.tutGreet.def.name === TUTORIAL_QUESTS[0].name, 'and a legitimate in-flight chain beat comes through it intact');

  // (g) THE IN-MEMORY HAZARD: acceptQuest assigns `st.def = def` by REFERENCE, so a live record
  // holds the shared code object. Sanitizing in place would rewrite the game's own content for
  // every player at once.
  const snap = JSON.stringify(TUTORIAL_QUESTS[0]);
  sanitizeChar(mkChar({ quests: { active: { tutGreet: { n: 0, def: TUTORIAL_QUESTS[0] } }, done: [] } }));
  ok(JSON.stringify(TUTORIAL_QUESTS[0]) === snap, 'sanitizing a LIVE record never mutates the shared code def it points at');
}

// ===== 6. the end-to-end save round trip =====
console.log('\n— round trip —');
{
  // The whole harm, in one line: poisoned snapshot → award → save → load → hoard still there.
  const p = { id: 'test-rt', char: mkChar({ acorns: 12_345 }) };
  setQuestHooks({ awardXp: () => {}, sendStats: () => {}, sendInv: () => {}, grantStarterProf: () => {} });
  p.char.quests.active.side42 = { n: 10, def: { id: 'side42', name: 'Cull: Rats', kind: 'kill', type: 'rat', n: 10, xp: '1e999', acorns: NaN, repeatable: true } };
  const loaded = sanitizeChar(JSON.parse(JSON.stringify(p.char)));
  grantRewards(p, loaded.quests.active.side42.def);
  loaded.acorns = p.char.acorns;
  const reloaded = sanitizeChar(JSON.parse(JSON.stringify(loaded)));
  ok(reloaded.acorns === 12_345, `the hoard survives poisoned-snapshot → award → save → load at full value (${reloaded.acorns})`);
}

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
console.log(failed ? `\nQUESTS-SANITIZE FAIL (${failed})` : '\nQUESTS-SANITIZE PASS');
process.exit(failed ? 1 : 0);
