// P12-1 — THE IN-GAME QUEST EDITOR: the store, the invariants, and the escalation.
//
// This file is the fence around a feature whose whole point is that content stops being
// code-reviewed. Everything an owner can now type reaches a character record, a reward payout, or
// an NPC's dialog, so each block below proves a specific thing the SERVER refuses or clamps rather
// than a thing the editor UI merely discourages.
//
// What it proves, in order:
//   1. THE GATE is the level editor's gate — EDITOR_ENABLED ∧ p.isOwner (env owners ∪ the runtime
//      devs roster). A granted dev may author; an ordinary player may not.
//   2. THE SANITIZER CLAMPS: NaN/1e999 acorns, junk xp, an over-tier gearTier, a smuggled `unlock`,
//      a negative count, a `__proto__` target. The NaN-acorn twin (a poisoned reward reaching
//      `char.acorns +=` and being floored to 0 on the next load) is proven not to happen.
//   3. MONOTONIC IDS + TOMBSTONES: create 3, delete #2, create again → cq-4, never cq-2. (A
//      gap-filling allocId copied from items-store.js fails here, which is the point.)
//   4. THE OVERRIDE RESOLUTION ORDER: store shadows code; revert restores code for everyone.
//   5. THE THREE HARD INVARIANTS, each with its refusal: the chapter spine, the onboarding word
//      budgets, and delete-while-held.
//   6. EDIT-WHILE-HELD: an authored quest is snapshot-on-accept, so a live retune cannot move the
//      goalposts under a holder — but a new taker gets the new terms, and an override REVERT does
//      reach its holders.
//   7. LVL ENFORCEMENT at accept, with the toast on the existing wire shape.
//   8. THE CROSS-STORE GIVER ESCALATION: a townsfolk becomes a quest-giver only because the
//      sanitized store names it, and de-escalates when the quest goes away.
//   9. THE BOOT ORDER: loadQuests() before persistence.load(), asserted against index.js's source.
//
// P2 adds three more (§P2-1..3), each for a thing P1 deliberately deferred:
//  P2-1. SHOPS AND BANKS AS QUEST-GIVERS — the deferred wire change (PROTO 26 (A)). Proven over the
//        REAL interact/accept/turn-in path rather than at the store, because the P1 refusal was
//        justified by what the shop WINDOW could carry. Includes the marker/window agreement that
//        is the whole reason this needed a PROTO bump, and the merc captain still being refused.
//  P2-2. PREREQUISITES — `requires` gates accept, the refusal names the quest that opens it, and a
//        cycle (two-hop AND three-hop) is refused at store-write with the loop named. Plus `order`
//        stability across an edit and a reload, because order and requires are different knobs.
//  P2-3. DIALOG BEATS — pages of prose whose page one is ALWAYS the plain `text`, so every reader
//        that predates beats still works; and beats do not open a hole through the word budgets.
//
// Style follows test/questschool.mjs: drive the real server modules in-process, one scratch
// DATA_DIR, no ports. Run: node test/quests-store.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-qstore-'));
process.env.DATA_DIR = DATA_DIR;
process.env.OWNER_NAMES = 'Questowner'; // the gate under test is the level editor's own

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const store = await import('../server/quests-store.js');
const { TOP_TIER } = await import('../shared/items.js');
const { buildZones } = await import('../server/zones.js');
const zones = await import('../server/zones.js');
const quests = await import('../server/quests.js');
const game = await import('../server/game.js');
const loot = await import('../server/loot.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  last(type) { return this.got(type).pop(); }
  clear() { this.msgs = []; }
  close() {}
}

let seq = 0;
const uniq = (stem) => `${stem}${(seq++).toString(36)}`;
async function spawnPlayer(name, pass = 'hunter2hunter2') {
  const auth = await persistence.authenticate(name, pass, { fur: 3 });
  if (!auth.ok) throw new Error(`auth failed for ${name}: ${auth.reason}`);
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  game.joinWorld(p);
  return { p, sock: S.sockets.get(p.id) };
}
function standAt(p, key, zoneId) {
  if (zoneId && p.zone !== zoneId) game.placeInZone(p, zoneId);
  const npc = S.zones.get(p.zone).npcs.find((n) => n.key === key);
  if (!npc) throw new Error(`no ${key} in ${p.zone}`);
  p.x = npc.x; p.z = npc.z; p.elev = npc.elev || 0;
  return npc;
}

store.loadQuests();          // the boot order this file also asserts against index.js
persistence.load();
game.loadDevs();
buildZones(4242);

// One owner + one ordinary player, reused throughout. `edit` drives the real route.
const { p: Owner, sock: ownerSock } = await spawnPlayer('Questowner', 'ownerpass99');
const { p: Rando, sock: randoSock } = await spawnPlayer(uniq('Rando'));
function edit(msg, p = Owner) {
  const sock = S.sockets.get(p.id);
  sock.clear();
  store.handleQuestEdit(p, msg);
  return sock.last('questsedit');
}
// A target every world has: field mice spawn in the meadow and in the nook.
const KILL_GOAL = { kind: 'kill', type: 'fieldmouse', n: 3 };

// ---------------------------------------------------------------------------
console.log('P12-1: the module surface (a hard stop — every block below drives it)');
{
  const has = (m, k) => typeof m[k] !== 'undefined';
  ok(has(store, 'loadQuests') && has(store, 'handleQuestEdit') && has(store, 'customQuestDef')
    && has(store, 'validateQuestDef') && has(store, 'questStoreHasGiver') && has(store, 'clampQuestRewards'),
    'quests-store.js exports the store, the route, the validator and the escalation predicate');
  ok(has(quests, 'getGiverChains') && has(quests, 'giverChainsFor') && has(quests, 'boardQuests') && has(quests, 'activeDef'),
    'quests.js exports the derived chain map, the board view and the def-precedence rule');
  ok(has(zones, 'refreshQuestGivers'), 'zones.js exports the live re-escalation');
  if (failed) { console.log(`\nQUESTSTORE FAIL (${failed}) — the feature is absent`); process.exit(1); }
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §1: the gate is the LEVEL EDITOR\'s gate — owner ∪ the runtime devs roster');
{
  const r = edit({ action: 'list' }, Rando);
  ok(r?.ok === false && /Not authorized/i.test(r.reason), 'an ordinary player is refused, with a reason');
  ok(edit({ action: 'list' })?.ok === true, 'the env owner may author');
  game.grantDev(Rando.char.name, false);
  Rando.isOwner = game.isOwnerName(Rando.char.name);
  ok(edit({ action: 'list' }, Rando)?.ok === true, 'a runtime-granted DEV may author too — quest authoring rides the level editor\'s grant');
  ok(game.editorPayload(Rando).canGrant === false, '…without inheriting the narrower grant/revoke right (C3 is untouched)');
  game.grantDev(Rando.char.name, true);
  Rando.isOwner = game.isOwnerName(Rando.char.name);
  ok(edit({ action: 'list' }, Rando)?.ok === false, 'and a REVOKED dev loses authoring again');
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §2: the sanitizer CLAMPS — nothing an author types reaches a balance unbounded');
{
  const poison = {
    name: 'Free Money', text: 'Take it all.', lvl: 1,
    goal: { kind: 'kill', type: 'fieldmouse', n: -5 },
    rewards: { acorns: '1e999', xp: {}, gearTier: 99, unlock: 'mastery', item: { b: 'nonexistentBase', r: 99, q: 9999 } },
  };
  const r = edit({ action: 'save', def: poison });
  ok(r?.ok === true, 'the poisoned def is accepted (it is CLAMPED, not refused — the items-store discipline)');
  const id = r.savedId;
  const def = store.customQuestDef(id);
  ok(Number.isFinite(def.rewards.acorns ?? 0) && (def.rewards.acorns ?? 0) <= store.rewardBandAt(1).acorns,
    `acorns "1e999" clamped to the Lv1 band (got ${def.rewards.acorns ?? 0} ≤ ${store.rewardBandAt(1).acorns})`);
  ok((def.rewards.xp ?? 0) === 0, 'a non-numeric xp becomes 0, never NaN');
  // The ceiling is the live top rung (shared/items.js TOP_TIER), not a literal — an authored quest
  // may pay gear up to the highest tier that exists and no further, so this assertion has to widen
  // with the ladder rather than be re-typed each time a rung lands.
  ok((def.rewards.gearTier ?? 0) <= TOP_TIER, `gearTier 99 clamped to the 1–${TOP_TIER} ladder`);
  ok(def.rewards.unlock === undefined, 'a smuggled `unlock: mastery` is DROPPED — an authored quest can never lift the profession cap');
  ok(def.rewards.item === undefined, 'a reward item naming no real base is dropped, never a silent NaN');
  ok(def.goal.n === 1, 'a negative count clamps to 1');
  ok(def.chapter === undefined, 'an authored quest never carries `chapter`');

  // THE NaN-ACORN TWIN, end to end: the reward is applied through the real turn-in path and the
  // hoard survives a save round trip. Pre-clamp this is how a player's entire hoard reached 0
  // (clampInt(NaN) === 0 in sanitizeChar).
  const { p: Victim } = await spawnPlayer(uniq('Victim'));
  Victim.char.acorns = 500;
  standAt(Victim, 'noticeboard', 'drey');
  ok(quests.acceptQuest(Victim, id) === true, 'the clamped quest is takeable off the board');
  quests.questProgress(Victim, 'kill', 'fieldmouse', 9);
  ok(quests.turnInQuest(Victim, id, 'board') === true, '…and turns in at the board');
  ok(Number.isFinite(Victim.char.acorns) && Victim.char.acorns >= 500, `the hoard is still a finite number (${Victim.char.acorns})`);
  const round = persistence.sanitizeChar(JSON.parse(JSON.stringify(Victim.char)));
  ok(round.acorns === Victim.char.acorns && round.acorns > 0, 'and it survives the save round trip — no zeroed hoard');

  // The AWARD-TIME clamp is independent of the store: an ORPHANED snapshot (the quest deleted out
  // from under a holder, or a hand-edited save) is re-clamped too.
  const orphan = { id: 'cq-99999', lvl: 1, rewards: { acorns: Number.NaN, xp: 1e12 } };
  const clamped = store.clampQuestRewards(orphan);
  ok(!Number.isNaN(clamped.acorns ?? 0) && (clamped.xp ?? 0) <= store.rewardBandAt(1).xp,
    'clampQuestRewards bounds an ORPHANED authored snapshot — the record a hand-edited save would poison');
  ok(store.clampQuestRewards(quests.questDef('main10')).unlock === 'burrowdash',
    '…while a CODE def passes through untouched, so main10 still grants burrowdash');
  edit({ action: 'delete', id });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §3: ids are MONOTONIC — a recycled id would read as "already completed" forever');
{
  const mk = (n) => edit({ action: 'save', def: { name: `Cull ${n}`, text: 'Thin them out.', lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 } } }).savedId;
  const a = mk('one'); const b = mk('two'); const c = mk('three');
  ok(/^cq-\d+$/.test(a) && /^cq-\d+$/.test(b) && /^cq-\d+$/.test(c), 'three authored quests mint cq- ids');
  const nums = [a, b, c].map((x) => Number(/cq-(\d+)/.exec(x)[1]));
  ok(nums[1] === nums[0] + 1 && nums[2] === nums[1] + 1, `…in sequence (${a}, ${b}, ${c})`);
  ok(edit({ action: 'delete', id: b })?.ok === true, 'the middle one is deleted (nobody is holding it)');
  const d = mk('four');
  ok(d !== b, `THE GATE: the next id is NOT the freed ${b} — a gap-filling allocId fails here`);
  ok(Number(/cq-(\d+)/.exec(d)[1]) === nums[2] + 1, `…it is ${d}, one past the highest ever issued`);
  ok(store.getTombstones().includes(nums[1]), 'the retired number is tombstoned in the store file');
  // …and the tombstone SURVIVES A RELOAD, or the guarantee lasts exactly one boot.
  store.loadQuests();
  ok(store.getTombstones().includes(nums[1]), 'the tombstone round-trips through DATA_DIR/customquests.json');
  for (const id of [a, c, d]) edit({ action: 'delete', id });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §4: OVERRIDE resolution — the store shadows code, and revert restores it');
{
  const base = quests.questDef('main3'); // 'Into the Tangle', a gather chapter
  const baseName = base.name;
  const r = edit({ action: 'save', id: 'main3', def: { name: 'Into the Bramble', text: base.text, lvl: base.lvl, goal: base.goal, rewards: base.rewards } });
  ok(r?.ok === true, 'an override of a code chapter saves');
  ok(quests.questDef('main3').name === 'Into the Bramble', 'questDef resolves the OVERRIDE ahead of the code def');
  ok(quests.MAIN_QUESTS.find((q) => q.id === 'main3').name === baseName, '…while the code array itself is untouched (the base is still the base)');
  ok(quests.questDef('main3').chapter === 5, 'the chapter number is carried from the base, not from input');
  ok(edit({ action: 'delete', id: 'main3' })?.ok === true, 'reverting an override is always allowed');
  ok(quests.questDef('main3').name === baseName, '…and the code-defined original is back for everyone');
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §5(i): THE CHAPTER SPINE — content editable, position not');
{
  const base = quests.questDef('meadow1');
  const moved = edit({ action: 'save', id: 'meadow1', def: { name: base.name, text: base.text, lvl: base.lvl, goal: base.goal, rewards: base.rewards, giver: 'oldmast' } });
  ok(moved?.ok === false && /chapter/i.test(moved.reason), `REFUSED: a chapter cannot be reassigned to another giver — "${moved?.reason}"`);
  ok(!store.customQuestDef('meadow1'), '…and nothing was written to the store');
  // …but its CONTENT is fully editable, which is the other half of the invariant.
  const retuned = edit({ action: 'save', id: 'meadow1', def: { name: 'Find Your Paws', text: base.text, lvl: 2, goal: { kind: 'kill', type: 'fieldmouse', n: 6 }, rewards: { xp: 100, acorns: 30 } } });
  ok(retuned?.ok === true, 'the same chapter\'s name, level, goal and rewards ARE editable');
  ok(quests.questDef('meadow1').chapter === 1 && quests.questDef('meadow1').goal.n === 6,
    '…and it keeps chapter 1 while carrying the new goal');
  edit({ action: 'delete', id: 'meadow1' });

  // ACT III FOLD — THE OTHER HALF OF §i, and it only became testable once a chapter could carry a
  // giver at all. Chapter 15 ("The Honeyed Road") is Old Mast's. Before the fold the rule read
  // "a chapter has no giver"; it now reads "a chapter's giver is FORCED FROM THE BASE", and both
  // directions of that have to hold or the spine breaks in a way nothing else would catch:
  //   · reassigning it AWAY (to Old Burr, or to the noticeboard) is refused, because the offer
  //     rung, the marker rung and the turn-in proximity check all read the BASE's giver, so the
  //     chapter would be accept-able at one NPC and turn-in-able at none.
  //   · an ordinary content edit KEEPS it, so retuning the Warden's copy cannot silently orphan it.
  const ch15 = quests.questDef('honeyedRoad');
  ok(ch15.chapter === 15 && ch15.giver === 'oldmast', 'precondition: chapter 15 "The Honeyed Road" is Old Mast\'s after the fold');
  // The CLASS the editor is told, which is a live trap rather than a nicety: codeCatalogue is an
  // id-keyed Map whose passes overwrite, so once ELDERWOOD_QUESTS became a derived view of
  // MAIN_QUESTS a leftover `cls: 'chain'` pass over it would silently re-label chapters 13-17 one
  // line after the chapter pass got them right. The author would then be shown the chain hint
  // ("reassign me freely") and refused by the server the moment they tried.
  for (const id of ['legsBoughs', 'darkWindings', 'honeyedRoad', 'larderThorns', 'firstDrey']) {
    ok(store.codeQuestEntry(id)?.cls === 'chapter', `ACT III FOLD: "${id}" is catalogued as a CHAPTER, not a chain beat (the editor's lock hint and Lv-band advice both key on this)`);
  }
  ok(store.codeQuestEntry('masterIntro')?.cls === 'chain', '…while Master Wren\'s mastery beat, which did NOT fold, is still a chain beat');
  const fields = { name: ch15.name, text: ch15.text, lvl: ch15.lvl, goal: ch15.goal, rewards: ch15.rewards };
  const toBurr = edit({ action: 'save', id: 'honeyedRoad', def: { ...fields, giver: 'oldburr' } });
  ok(toBurr?.ok === false && /chapter 15/.test(toBurr.reason) && /oldmast/.test(toBurr.reason),
    `REFUSED: chapter 15 cannot be reassigned off Old Mast, and the refusal names the giver it is pinned to — "${toBurr?.reason}"`);
  const toBoard = edit({ action: 'save', id: 'honeyedRoad', def: { ...fields, giver: 'board' } });
  ok(toBoard?.ok === false && /chapter 15/.test(toBoard.reason), 'REFUSED: nor onto the noticeboard');
  ok(!store.customQuestDef('honeyedRoad'), '…and neither attempt wrote anything to the store');
  // Content IS editable, and the forced giver survives the edit rather than being dropped.
  const retuned15 = edit({ action: 'save', id: 'honeyedRoad', def: { ...fields, name: 'The Waxen Road' } });
  ok(retuned15?.ok === true, 'the same chapter\'s content is editable');
  ok(quests.questDef('honeyedRoad').giver === 'oldmast' && quests.questDef('honeyedRoad').chapter === 15,
    '…and the override still carries chapter 15 AND Old Mast, both forced from the base');
  ok(!store.giverOverrides().has('honeyedRoad'), '…so it is not seen as a giver MOVE, and quests.js never pulls it out of the spine');
  edit({ action: 'delete', id: 'honeyedRoad' });
  ok(quests.questDef('honeyedRoad').name === ch15.name, 'reverting restores the shipped chapter for everyone');
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §5(ii): THE ONBOARDING BUDGETS — the drill lane and the mandatory path');
{
  const drill = quests.questDef('drillGuard');
  const long = new Array(40).fill('word').join(' ');
  const over = edit({ action: 'save', id: 'drillGuard', def: { name: drill.name, text: long, lvl: 1, goal: drill.goal, rewards: drill.rewards } });
  ok(over?.ok === false && /25 words/.test(over.reason), `REFUSED: a drill text over budget, with both numbers — "${over?.reason}"`);
  const fine = edit({ action: 'save', id: 'drillGuard', def: { name: 'Guard Up', text: 'Let a mouse swing at you with your guard raised.', lvl: 1, goal: drill.goal, rewards: { xp: 15, acorns: 5 } } });
  ok(fine?.ok === true, 'a within-budget drill retune is accepted');
  ok(quests.questDef('drillGuard').goal.kind === 'drill' && quests.questDef('drillGuard').goal.sig === 'block',
    'the drill SIGNAL is carried from the base — drillWanted/drillProgress cannot be edited out from under the lane');
  ok(quests.questDef('drillGuard').giver === 'burrnip' && quests.questDef('drillGuard').relay === 'sprig',
    '…and so are its giver and its relay');
  const movedDrill = edit({ action: 'save', id: 'drillGuard', def: { name: 'Guard Up', text: 'Short.', lvl: 1, goal: drill.goal, rewards: {}, giver: 'oldmast' } });
  ok(movedDrill?.ok === false && /drill/i.test(movedDrill.reason), `REFUSED: a drill cannot be reassigned — "${movedDrill?.reason}"`);
  const fat = edit({ action: 'save', id: 'drillGuard', def: { name: 'Guard Up', text: 'Short.', lvl: 1, goal: drill.goal, rewards: { xp: 9999, acorns: 9999, gearTier: 6 } } });
  ok(fat?.ok === true && (store.customQuestDef('drillGuard').rewards.xp ?? 0) <= 40
    && (store.customQuestDef('drillGuard').rewards.gearTier ?? 0) === 0,
    'a drill\'s rewards clamp to the drill band (≤40xp/≤15 acorns, no gear) — a lesson, not a loot source');
  edit({ action: 'delete', id: 'drillGuard' });

  const tut = quests.questDef('tutHunt');
  const grow = edit({ action: 'save', id: 'tutHunt', def: { name: tut.name, text: `${tut.text} And then some more words to pad it out past the shipped copy.`, lvl: 1, goal: tut.goal, rewards: tut.rewards } });
  ok(grow?.ok === false && /shorter/i.test(grow.reason), `REFUSED: mandatory-path text may only shrink — "${grow?.reason}"`);
  const shrink = edit({ action: 'save', id: 'tutHunt', def: { name: tut.name, text: 'Two field mice graze past the den. Walk close and swing.', lvl: 1, goal: tut.goal, rewards: tut.rewards } });
  ok(shrink?.ok === true, '…and shortening it is always allowed (the 128-word budget is a fence, not a target)');
  edit({ action: 'delete', id: 'tutHunt' });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §5(iii) + §6: delete-while-held, disable-while-held, and edit-while-held');
{
  const id = edit({ action: 'save', def: { name: 'Beetle Duty', text: 'Thin the beetles by the gate.', lvl: 1, goal: { kind: 'kill', type: 'fieldmouse', n: 4 }, rewards: { xp: 20, acorns: 10 } } }).savedId;
  const { p: Holder } = await spawnPlayer(uniq('Holder'));
  standAt(Holder, 'noticeboard', 'drey');
  ok(quests.acceptQuest(Holder, id) === true, 'a squirrel takes the authored job off the board');

  const del = edit({ action: 'delete', id });
  ok(del?.ok === false && /carrying/i.test(del.reason), `REFUSED: delete while held — "${del?.reason}"`);
  ok(!!store.customQuestDef(id), '…and the quest is still in the store, so the holder can finish');
  ok(edit({ action: 'disable', id, on: true })?.ok === true, 'DISABLE while held is allowed — that is the escape hatch the refusal points at');
  ok(!!quests.questDef(id), '…a disabled quest still RESOLVES (disable stops offering, it never orphans a holder)');
  ok(!quests.boardQuests().some((q) => q.id === id), '…but it is no longer posted on the board');
  edit({ action: 'disable', id, on: false });

  // EDIT-WHILE-HELD: an authored quest is snapshot-on-accept.
  const before = Holder.char.quests.active[id].def.goal.n;
  ok(edit({ action: 'save', id, def: { name: 'Beetle Duty', text: 'Now with more beetles.', lvl: 1, goal: { kind: 'kill', type: 'fieldmouse', n: 40 }, rewards: { xp: 20, acorns: 10 } } })?.ok === true, 'the owner retunes it to 40 kills mid-flight');
  ok(quests.activeDef(id, Holder.char.quests.active[id]).goal.n === before,
    `THE GATE: the holder still owes ${before}, not 40 — a live retune cannot move the goalposts under them`);
  quests.questProgress(Holder, 'kill', 'fieldmouse', 4);
  ok(quests.turnInQuest(Holder, id, 'board') === true, '…and they turn in on the terms they accepted');
  const { p: Fresh } = await spawnPlayer(uniq('Fresh'));
  standAt(Fresh, 'noticeboard', 'drey');
  quests.acceptQuest(Fresh, id);
  ok(Fresh.char.quests.active[id].def.goal.n === 40, '…while a NEW taker gets the new terms');

  // An override REVERT, by contrast, must reach its holders — otherwise "restores the original for
  // everyone" is false.
  const base = quests.questDef('main5');
  edit({ action: 'save', id: 'main5', def: { name: 'Rot Walks (edited)', text: base.text, lvl: base.lvl, goal: base.goal, rewards: base.rewards } });
  const { p: Chap } = await spawnPlayer(uniq('Chapholder'));
  Chap.char.chapter = 6; Chap.char.level = 40;
  standAt(Chap, 'oldburr', 'oakheart');
  ok(quests.acceptQuest(Chap, 'main5') === true, 'a chapter override is accepted by a holder');
  ok(quests.activeDef('main5', Chap.char.quests.active.main5).name === 'Rot Walks (edited)', '…on the edited terms');
  edit({ action: 'delete', id: 'main5' });
  ok(quests.activeDef('main5', Chap.char.quests.active.main5).name === base.name,
    '…and REVERTING reaches them immediately — a code snapshot never shadows a shipped fix');
  edit({ action: 'delete', id });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §7: `lvl` is ENFORCED at accept — and the MAIN STORY SPINE is exempt');
{
  const id = edit({ action: 'save', def: { name: 'The Deep Cull', text: 'Only for the seasoned.', lvl: 25, goal: KILL_GOAL, rewards: { xp: 500, acorns: 200 } } }).savedId;
  const { p: Green, sock } = await spawnPlayer(uniq('Greenpaw'));
  Green.char.level = 3;
  standAt(Green, 'noticeboard', 'drey');
  sock.clear();
  ok(quests.acceptQuest(Green, id) === false, 'a Lv3 squirrel is refused a Lv25 AUTHORED quest');
  ok(!Green.char.quests.active[id], '…and it is not in their journal');
  const toast = sock.got('toast').map((t) => t.msg).join(' | ');
  ok(/Lv25/.test(toast), `…and they are TOLD why, on the toast channel that already exists — "${toast}"`);
  ok(sock.msgs.every((m) => ['toast', 'quests', 'inv', 'stats', 'board'].includes(m.t)),
    'no new wire message type was invented for the refusal');

  // THE EXEMPTION, proven on the SAME under-levelled squirrel in the same breath, because the
  // whole decision is that these two cases diverge. A chapter is already gated by
  // `chapter === char.chapter + 1` — a stricter ordering than a level check — so a second gate on
  // the spine would only take content away from a deliberate under-leveller. The hazard the
  // enforcement exists for is AUTHORED content, which is exactly the case above.
  const ch3 = quests.questDef('main1'); // 'Rumblings Below', chapter 3, lvl 6
  ok(ch3.chapter === 3 && ch3.lvl === 6, `(fixture) ${ch3.name} is chapter ${ch3.chapter} at Lv${ch3.lvl}`);
  Green.char.chapter = 2;               // in order: chapter 3 is next
  standAt(Green, 'oldburr', 'oakheart');
  sock.clear();
  ok(quests.acceptQuest(Green, 'main1') === true,
    'THE EXEMPTION: the same Lv3 squirrel CAN accept a Lv6 CHAPTER — the spine is display-advisory');
  ok(!!Green.char.quests.active.main1, '…and it really is in their journal');
  ok(!sock.got('toast').some((t) => /Lv6\+/.test(t.msg)), '…with no level refusal toast anywhere');
  // …and the ORDER gate the spine actually relies on is untouched by any of this.
  ok(quests.acceptQuest(Green, 'main5') === false, 'the chapter-ORDER gate still refuses a chapter out of turn');
  quests.abandonQuest(Green, 'main1');

  // A GIVER CHAIN is not the spine: still enforced. masterIntro is chapter-less, lvl 33.
  const mi = quests.questDef('masterIntro');
  ok(!mi.chapter && mi.lvl === 33, `(fixture) ${mi.name} is a giver-chain beat at Lv${mi.lvl}, no chapter`);
  standAt(Green, 'guildmaster', 'boughmarket');
  ok(quests.acceptQuest(Green, 'masterIntro') === false,
    '…while a Lv33 GIVER-CHAIN beat is still refused at Lv3 — only chapters are exempt');

  Green.char.level = 25;
  standAt(Green, 'noticeboard', 'drey');
  ok(quests.acceptQuest(Green, id) === true, 'at Lv25 the authored quest is accepted');
  edit({ action: 'delete', id: id });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §8: THE CROSS-STORE GIVER ESCALATION — a reference, never a capability');
{
  // Pick a live code TOWNSFOLK. The escalation is generalised past custom NPCs, so a code
  // townsfolk is the strongest case: nothing in any level draft mentions them at all.
  let folk = null;
  for (const z of S.zones.values()) { folk = (z.npcs || []).find((n) => n.def.kind === 'townsfolk'); if (folk) break; }
  ok(!!folk, `(fixture) a code-defined townsfolk stands somewhere in the world (${folk?.key})`);
  ok(store.questStoreHasGiver(folk.key) === false, 'the store names nobody yet, so they are still a townsfolk');

  const id = edit({ action: 'save', def: { name: 'A Word From Rowan', text: 'Fetch me three mice, would you.', lvl: 1, goal: KILL_GOAL, rewards: { xp: 20, acorns: 10 }, giver: folk.key } }).savedId;
  ok(!!id, 'a quest is hung on the townsfolk');
  ok(folk.def.kind === 'quest', 'THE ESCALATION: they are a quest-giver now, LIVE — no restart, which is the whole point of an in-game editor');
  ok(folk.def.stock === undefined && folk.def.prof === undefined && folk.def.master === undefined,
    '…and gained nothing else — no stock, no profession bench, no bank');
  ok(folk.rawDef.kind === 'townsfolk', '…the sanitizer\'s forced `townsfolk` is untouched; the escalated def is a COPY');
  ok(quests.giverChainsFor(folk.key).some((q) => q.id === id), 'the derived chain map carries the authored quest at that giver');

  const { p: Taker, sock: tsock } = await spawnPlayer(uniq('Taker'));
  game.placeInZone(Taker, folk.zone || Taker.zone);
  const localFolk = S.zones.get(Taker.zone).npcs.find((n) => n.key === folk.key);
  if (localFolk) {
    Taker.x = localFolk.x; Taker.z = localFolk.z; Taker.elev = localFolk.elev || 0;
    tsock.clear();
    game.handleInteract(Taker, localFolk.id);
    const dlg = tsock.last('dialog');
    ok(dlg?.offer?.id === id, 'their dialog offers the authored quest (a townsfolk used to answer with a toast and nothing else)');
    ok(quests.zoneQuestMarkers(Taker)[localFolk.id] === 'avail', '…and they carry the gold ❗ marker');
    ok(quests.acceptQuest(Taker, id) === true, 'the quest is accepted in person');
    quests.questProgress(Taker, 'kill', 'fieldmouse', 3);
    ok(quests.turnInQuest(Taker, id, folk.key) === true, '…and turns in at them, by proximity');
  }

  // A HOSTILE REFERENCE resolves against the store or resolves to nothing.
  ok(store.questStoreHasGiver('guildmaster') === false, 'a key the store does not name (guildmaster) escalates nobody');
  ok(store.questStoreHasGiver('definitely_not_a_key') === false, '…nor does a key that names nothing at all');

  // And it DE-ESCALATES: delete the quest, and the NPC is a townsfolk again.
  edit({ action: 'delete', id });
  ok(folk.def.kind === 'townsfolk', 'deleting the quest de-escalates them — the escalation is a reference, not a one-way door');
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §8b: the giver rules — who may hold a quest, and who is refused');
{
  const mk = (giver) => edit({ action: 'save', def: { name: 'Errand', text: 'A small errand for you.', lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 }, giver } });
  const burr = mk('oldburr');
  ok(burr?.ok === false && /Old Burr/.test(burr.reason), `REFUSED: Old Burr runs the story spine — "${burr?.reason}"`);
  // P2 — THE FLIP. P1 refused a shopkeeper here because {t:'shop'} had no `offer` field; PROTO 26
  // (A) bought that field, so the refusal is gone and the acceptance is proven end to end in §P2-1.
  let shopKey = null;
  for (const z of S.zones.values()) { const n = (z.npcs || []).find((x) => x.def.kind === 'shop'); if (n) { shopKey = n.key; break; } }
  const shop = mk(shopKey);
  ok(shop?.ok === true, `a SHOPKEEPER accepts an authored quest now (${shopKey}) — the P1 refusal is lifted`);
  if (shop?.savedId) edit({ action: 'delete', id: shop.savedId });
  // …and the merc captain is still refused, because that decision was never about the wire.
  let mercKey = null;
  for (const z of S.zones.values()) { const n = (z.npcs || []).find((x) => x.def.kind === 'merc'); if (n) { mercKey = n.key; break; } }
  if (mercKey) {
    const merc = mk(mercKey);
    ok(merc?.ok === false && /mercenary/i.test(merc.reason), `REFUSED: the mercenary captain's window is one hiring decision — "${merc?.reason}"`);
  }
  const ghost = mk('nobody_is_placed_here');
  ok(ghost?.ok === false && /isn't placed/i.test(ghost.reason), `REFUSED: an unplaced giver — "${ghost?.reason}"`);
  const good = mk('oldmast');
  ok(good?.ok === true, 'a code quest-giver accepts an authored quest…');
  ok(quests.giverChainsFor('oldmast').at(-1).id === good.savedId,
    '…appended AFTER his code beats, so an authored quest can never insert itself into the middle of a shipped chain');
  edit({ action: 'delete', id: good.savedId });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1: unreachable content is refused at author time (the checkZoneReachable idea, for content)');
{
  const un = (goal) => edit({ action: 'save', def: { name: 'Impossible', text: 'Go and do the impossible.', lvl: 1, goal, rewards: {} } });
  ok(un({ kind: 'kill', type: 'waxborn', n: 1 })?.ok === false, 'a summon-only enemy type that nothing spawns is refused');
  ok(un({ kind: 'kill', type: 'not_an_enemy', n: 1 })?.ok === false, 'a dangling enemy type is refused');
  ok(un({ kind: 'gather', base: 'parcel', n: 1 })?.ok === false, 'an unobtainable base is refused (nothing drops, grows or sells it)');
  ok(un({ kind: 'deliverzone', zone: '__proto__' })?.ok === false, 'the `__proto__` zone hazard is refused (own-property check)');
  // P2: a shopkeeper CAN complete a `talk` goal now — game.js runs completeTalkQuest on the shop
  // branch for the same reason the branch grew an offer. A merc captain still cannot.
  ok(un({ kind: 'talk', npc: 'maple' })?.ok === true, 'a "talk to" quest against a shopkeeper is allowed now — their window reaches completeTalkQuest');
  {
    let mercKey = null;
    for (const z of S.zones.values()) { const n = (z.npcs || []).find((x) => x.def.kind === 'merc'); if (n) { mercKey = n.key; break; } }
    if (mercKey) ok(un({ kind: 'talk', npc: mercKey })?.ok === false, '…while a "talk to" against the mercenary captain is still refused — no window, no completion');
  }
  for (const e of store.getCustomQuests().slice()) if (!store._internal.codeCatalogue().has(e.id)) edit({ action: 'delete', id: e.id });
  const cap = store.MAX_CUSTOM_QUESTS;
  ok(typeof cap === 'number' && cap === 64, `the store caps at ${cap} entries, matching every sibling store`);
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §P2-1: SHOPS AND BANKS AS QUEST-GIVERS — the deferred wire change, over the wire');
{
  // The gate this block exists for is not "does the store allow it" (§8b proves that) but "does the
  // whole loop close": author onto a shopkeeper → their SHOP window carries the offer → accept from
  // it → make progress → turn in AT THE SHOP, by proximity. Every step drives the real
  // handleInteract and the real accept/turn-in paths, because the P1 refusal was justified by what
  // the shop WINDOW could carry, and a store-level assertion would not have retired it.
  const findByKind = (kind) => {
    for (const z of S.zones.values()) { const n = (z.npcs || []).find((x) => x.def.kind === kind); if (n) return { npc: n, zone: z.id }; }
    return null;
  };
  const shop = findByKind('shop');
  const bank = findByKind('bank');
  ok(!!shop, `(fixture) a shopkeeper stands somewhere in the world (${shop?.npc.key})`);

  const id = edit({ action: 'save', def: { name: 'Wick\'s Errand', text: 'Three mice have been at my sacks. Deal with them.', lvl: 1, goal: KILL_GOAL, rewards: { xp: 25, acorns: 12 }, giver: shop.npc.key } }).savedId;
  ok(!!id, 'a quest is hung on the shopkeeper');
  ok(shop.npc.def.kind === 'shop', 'THE NON-ESCALATION: they are still a SHOP — nothing about npcs.js or the zones.js escalation moved to make this work');

  const { p: Buyer, sock: bsock } = await spawnPlayer(uniq('Buyer'));
  const localShop = standAt(Buyer, shop.npc.key, shop.zone);
  bsock.clear();
  game.handleInteract(Buyer, localShop.id);
  const win = bsock.last('shop');
  ok(!!win, 'interacting still opens the SHOP window (not a dialog — the panel did not change kind)');
  ok(Array.isArray(win?.stock), '…and it still carries its stock');
  ok(win?.offer?.id === id, 'THE WIRE CHANGE: {t:\'shop\'} now carries the quest `offer`');
  ok(quests.zoneQuestMarkers(Buyer)[localShop.id] === 'avail',
    '…and the gold ❗ over the shopkeeper agrees with the window (the marker rode the UNCHANGED markers map — which is exactly why this needed a PROTO bump)');
  ok(quests.acceptQuest(Buyer, id) === true, 'the quest is accepted through the shop panel path');
  bsock.clear();
  game.handleInteract(Buyer, localShop.id);
  const mid = bsock.last('shop');
  ok(mid?.turnins?.some((t) => t.id === id && t.ready === false), '…and the shop window grows an unready turn-in row while it is in progress');
  quests.questProgress(Buyer, 'kill', 'fieldmouse', 3);
  ok(quests.turnInQuest(Buyer, id, shop.npc.key) === true, '…and it turns in AT THE SHOP, by proximity');
  ok(Buyer.char.quests.done.includes(id), '…the quest is done');

  // The bank is the same code path; assert the payload rather than re-walking the whole loop.
  if (bank) {
    edit({ action: 'save', id, def: { name: 'Wick\'s Errand', text: 'Three mice.', lvl: 1, goal: KILL_GOAL, rewards: { xp: 25 }, giver: bank.npc.key } });
    const { p: Saver, sock: ssock } = await spawnPlayer(uniq('Saver'));
    const localBank = standAt(Saver, bank.npc.key, bank.zone);
    ssock.clear();
    game.handleInteract(Saver, localBank.id);
    const bwin = ssock.last('bank');
    ok(bwin?.offer?.id === id, '{t:\'bank\'} carries the offer on the same terms');
    ok(Array.isArray(bwin?.stash), '…and still carries the stash');
  }

  // THE MERC CAPTAIN IS UNTOUCHED — the store refuses him, so his panel never grew a thing.
  const merc = findByKind('merc');
  if (merc) {
    const { p: Hirer, sock: hsock } = await spawnPlayer(uniq('Hirer'));
    const localMerc = standAt(Hirer, merc.npc.key, merc.zone);
    hsock.clear();
    game.handleInteract(Hirer, localMerc.id);
    ok(hsock.last('merc') && hsock.last('merc').offer === undefined, 'the mercenary captain\'s panel gained no offer field');
  }

  // A TOWNSFOLK the store does NOT name still answers with a toast and nothing else — the P1
  // escalation rule is unchanged by any of this.
  let folk = null;
  for (const z of S.zones.values()) { const n = (z.npcs || []).find((x) => x.def.kind === 'townsfolk'); if (n) { folk = { npc: n, zone: z.id }; break; } }
  if (folk) {
    const { p: Passer, sock: psock } = await spawnPlayer(uniq('Passer'));
    const localFolk = standAt(Passer, folk.npc.key, folk.zone);
    psock.clear();
    game.handleInteract(Passer, localFolk.id);
    ok(!psock.last('dialog') && psock.got('toast').length > 0, 'an unnamed townsfolk still answers with a toast — the escalation is still a reference check');
  }
  edit({ action: 'delete', id });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §P2-2: PREREQUISITES — the gate, the refusal, and the cycle');
{
  const mk = (name, extra) => edit({ action: 'save', def: { name, text: `${name} needs doing.`, lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 }, ...extra } });
  const first = mk('The First Errand').savedId;
  const second = mk('The Second Errand', { requires: [first] }).savedId;
  ok(!!second, 'a quest can be authored with a prerequisite');
  ok(store.customQuestDef(second).requires.includes(first), '…and the store keeps it');

  // A prerequisite that names nothing is refused rather than dropped: a gate that silently
  // evaporates is worse than one that fails loudly at author time.
  const ghost = mk('The Ghost Errand', { requires: ['cq-99999'] });
  ok(ghost?.ok === false && /isn't a quest/.test(ghost.reason), `REFUSED: a prerequisite naming nothing — "${ghost?.reason}"`);
  const self = edit({ action: 'save', id: second, def: { name: 'The Second Errand', text: 'x y z.', lvl: 1, goal: KILL_GOAL, rewards: {}, requires: [second] } });
  ok(self?.ok === false && /itself/.test(self.reason), `REFUSED: a quest requiring itself — "${self?.reason}"`);

  // THE CYCLE. first → second is live; making first require second closes the loop.
  const cycle = edit({ action: 'save', id: first, def: { name: 'The First Errand', text: 'Now it needs the second.', lvl: 1, goal: KILL_GOAL, rewards: {}, requires: [second] } });
  ok(cycle?.ok === false && /loop/i.test(cycle.reason), `REFUSED: a two-quest cycle, NAMED — "${cycle?.reason}"`);
  ok(cycle.reason.includes('The First Errand') && cycle.reason.includes('The Second Errand'), '…and the refusal names both quests in the loop, not just "too deep"');
  ok(!store.customQuestDef(first).requires, '…and nothing was written — the store is still acyclic');
  // A three-hop cycle is caught by the same walk (a depth counter would let this one through).
  const third = mk('The Third Errand', { requires: [second] }).savedId;
  const deep = edit({ action: 'save', id: first, def: { name: 'The First Errand', text: 'Now it needs the third.', lvl: 1, goal: KILL_GOAL, rewards: {}, requires: [third] } });
  ok(deep?.ok === false && /loop/i.test(deep.reason), `REFUSED: a THREE-hop cycle (first→third→second→first) — "${deep?.reason}"`);

  // A disabled prerequisite can never be finished, so it is refused too.
  edit({ action: 'disable', id: first, on: true });
  const dis = mk('The Doomed Errand', { requires: [first] });
  ok(dis?.ok === false && /disabled/i.test(dis.reason), `REFUSED: a prerequisite that is switched off — "${dis?.reason}"`);
  edit({ action: 'disable', id: first, on: false });

  // THE GATE ITSELF — the truth this whole block exists for.
  const { p: Gated, sock: gsock } = await spawnPlayer(uniq('Gated'));
  Gated.char.level = 20;
  standAt(Gated, 'noticeboard', 'drey');
  gsock.clear();
  ok(quests.acceptQuest(Gated, second) === false, 'THE GATE: the second quest is refused while the first is unfinished');
  const toast = gsock.got('toast').map((t) => t.msg).join(' | ');
  ok(/locked/i.test(toast) && /The First Errand/.test(toast), `…and they are told WHICH quest opens it, on the existing toast channel — "${toast}"`);
  ok(gsock.msgs.every((m) => ['toast', 'quests', 'inv', 'stats', 'board'].includes(m.t)), 'no new wire message type was invented for the refusal');
  // The BOARD says so too, before they click.
  const boardNpc = standAt(Gated, 'noticeboard', 'drey');
  gsock.clear();
  game.handleInteract(Gated, boardNpc.id);
  const posting = gsock.last('board')?.quests.find((q) => q.id === second);
  ok(!!posting?.locked && /The First Errand/.test(posting.locked), `…and the board posting carries the same sentence rather than hiding the job — "${posting?.locked}"`);
  ok(gsock.last('board').quests.find((q) => q.id === first)?.locked === undefined, '…while an open posting carries no lock field at all (absent, not empty)');

  // Finish the first, and the gate opens — with no re-save, no broadcast, nothing.
  ok(quests.acceptQuest(Gated, first) === true, 'the first quest is takeable');
  quests.questProgress(Gated, 'kill', 'fieldmouse', 3);
  ok(quests.turnInQuest(Gated, first, 'board') === true, '…and turned in');
  ok(quests.acceptQuest(Gated, second) === true, 'THE GATE OPENS: the second quest is takeable the moment the first is in `done`');
  quests.abandonQuest(Gated, second);

  // Deleting a prerequisite WARNS rather than refusing — the dependents stay locked for anyone who
  // never finished it, which is a content decision the author has to be told about.
  const orphaning = edit({ action: 'delete', id: third });
  ok(orphaning?.ok === true, 'a prerequisite with no holders can still be deleted');
  const dep = edit({ action: 'save', def: { name: 'The Dangling Errand', text: 'x y z.', lvl: 1, goal: KILL_GOAL, rewards: {}, requires: [second] } }).savedId;
  const warned = edit({ action: 'delete', id: second });
  ok(warned?.ok === true && (warned.warnings || []).some((w) => /The Dangling Errand/.test(w) && /locked/i.test(w)),
    `deleting a quest that others require WARNS and names them — "${(warned?.warnings || [])[0]}"`);
  edit({ action: 'delete', id: dep });

  // ORDER STABILITY: `order` decides a giver chain's sequence, and it survives a reload and an
  // unrelated edit. (Prerequisites gate; order sequences. They are different knobs.)
  const g = 'oldmast';
  const b2 = edit({ action: 'save', def: { name: 'Second Beat', text: 'The second thing.', lvl: 1, goal: KILL_GOAL, rewards: {}, giver: g, order: 2 } }).savedId;
  const b1 = edit({ action: 'save', def: { name: 'First Beat', text: 'The first thing.', lvl: 1, goal: KILL_GOAL, rewards: {}, giver: g, order: 1 } }).savedId;
  const authored = () => quests.giverChainsFor(g).filter((q) => [b1, b2].includes(q.id)).map((q) => q.id);
  ok(JSON.stringify(authored()) === JSON.stringify([b1, b2]), `authored beats walk in \`order\`, not insertion order (${authored().join(' → ')})`);
  edit({ action: 'save', id: b1, def: { name: 'First Beat (retitled)', text: 'The first thing.', lvl: 1, goal: KILL_GOAL, rewards: {}, giver: g, order: 1 } });
  ok(JSON.stringify(authored()) === JSON.stringify([b1, b2]), '…and an unrelated edit does not reshuffle them');
  store.loadQuests();
  ok(JSON.stringify(authored()) === JSON.stringify([b1, b2]), '…and the order round-trips through DATA_DIR');
  for (const q of [b1, b2, first]) edit({ action: 'delete', id: q });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §P2-3: DIALOG BEATS — pages of prose, with page one always the plain `text`');
{
  const pages = ['The sacks were full last week.', 'Now they are not.', 'Find out why.'];
  const id = edit({ action: 'save', def: { name: 'The Missing Grain', text: pages[0], beats: pages, lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 } } }).savedId;
  const def = store.customQuestDef(id);
  ok(def.beats?.length === 3, 'three pages are stored');
  ok(def.text === pages[0], 'THE DEGRADE CONTRACT: `text` IS page one, so every reader that predates beats still works');
  const over = edit({ action: 'save', id, def: { name: 'The Missing Grain', beats: ['a b c', 'd e f', 'g h i', 'j k l', 'm n o', 'p q r'], lvl: 1, goal: KILL_GOAL, rewards: {} } });
  ok(over?.ok === true && store.customQuestDef(id).beats.length === store._internal.BEATS_MAX, `over the page cap CLAMPS to ${store._internal.BEATS_MAX} (a page limit is a shape, not a refusal)`);
  const one = edit({ action: 'save', id, def: { name: 'The Missing Grain', beats: ['Just the one page now.'], lvl: 1, goal: KILL_GOAL, rewards: {} } });
  ok(one?.ok === true && store.customQuestDef(id).beats === undefined, 'a single page stores NO beats array — one page is a plain quest, not a one-page pager');
  // Beats do not open a hole through the onboarding word budgets.
  const drill = quests.questDef('drillGuard');
  const sneaky = edit({ action: 'save', id: 'drillGuard', def: { name: drill.name, beats: [new Array(20).fill('word').join(' '), new Array(20).fill('word').join(' ')], lvl: 1, goal: drill.goal, rewards: {} } });
  ok(sneaky?.ok === true && quests.questDef('drillGuard').beats === undefined, 'a DRILL never gets beats — its whole content is one budgeted line');
  edit({ action: 'delete', id: 'drillGuard' });
  const tut = quests.questDef('tutHunt');
  const pad = edit({ action: 'save', id: 'tutHunt', def: { name: tut.name, beats: [tut.text, 'And here is a whole extra page of copy smuggled onto the mandatory onboarding path.'], lvl: 1, goal: tut.goal, rewards: tut.rewards } });
  ok(pad?.ok === false && /shorter/i.test(pad.reason), `REFUSED: beats are counted across ALL pages against the mandatory-path budget — "${pad?.reason}"`);

  // The offer reaches the wire with its pages, on a real interact. Hung on the shopkeeper because
  // §P2-1 already proved that window, so this block only has to prove the beats ride it.
  let shop = null;
  for (const z of S.zones.values()) { const n = (z.npcs || []).find((x) => x.def.kind === 'shop'); if (n) { shop = { npc: n, zone: z.id }; break; } }
  edit({ action: 'save', id, def: { name: 'The Missing Grain', beats: pages, lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 }, giver: shop.npc.key } });
  const { p: Reader, sock: rsock } = await spawnPlayer(uniq('Reader'));
  const keeper = standAt(Reader, shop.npc.key, shop.zone);
  rsock.clear();
  game.handleInteract(Reader, keeper.id);
  const dlg = rsock.last('shop');
  ok(dlg?.offer?.id === id && Array.isArray(dlg.offer.beats) && dlg.offer.beats.length === 3, 'the offer carries `beats` on the wire');
  ok(dlg.offer.text === pages[0], '…alongside the unchanged `text`, which is page one');
  edit({ action: 'delete', id });
}

// ---------------------------------------------------------------------------
console.log('\nP12-1 §9: the BOOT ORDER, asserted against index.js rather than assumed');
{
  const src = fs.readFileSync('server/index.js', 'utf8');
  const q = src.indexOf('loadQuests();');
  const l = src.indexOf('persistence.load();');
  ok(q > 0 && l > 0 && q < l, 'loadQuests() runs BEFORE persistence.load() — a character record can name a custom quest id');
  ok(src.indexOf('loadItems();') < l, '…and items-store\'s own HZ-Persist order is undisturbed');
  ok(/case 'quests':/.test(src), 'the {t:\'quests\'} route is registered');
}

// ---------------------------------------------------------------------------
console.log('\nP12-1: the store round-trips through DATA_DIR, and a code retune re-pins the invariants');
{
  const gate = edit({ action: 'save', def: { name: 'The Gate Quest', text: 'Do this one first.', lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 } } }).savedId;
  const id = edit({
    action: 'save',
    def: {
      name: 'Persisted', beats: ['It should survive a reboot.', 'All of it, pages and gates alike.'],
      lvl: 1, goal: KILL_GOAL, rewards: { xp: 10 }, requires: [gate], order: 7,
    },
  }).savedId;
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'customquests.json'), 'utf8'));
  ok(Array.isArray(raw.quests) && raw.quests.some((e) => e.id === id), 'the {quests:[…],tombstones:[…]} wrapper is on disk');
  const onDisk = raw.quests.find((e) => e.id === id);
  ok(onDisk.beats?.length === 2 && onDisk.requires?.[0] === gate && onDisk.order === 7,
    'P2: the beats, the prerequisites and the order are all IN the on-disk document, not derived at runtime');
  store.loadQuests();
  ok(store.customQuestDef(id)?.name === 'Persisted', '…and reloads');
  const back = store.customQuestDef(id);
  ok(back.beats?.length === 2 && back.text === back.beats[0], '…beats reload with page one still pinned to `text`');
  ok(back.requires?.[0] === gate && back.order === 7, '…and so do the prerequisite and the order');
  // The BOOT sanitizer is the second clamp, and it re-runs the P2 rules too.
  const { clean: p2clean } = store._internal.sanitizeStore([
    { id: 'cq-1', name: 'looped', text: 'x y z', goal: KILL_GOAL, requires: ['cq-1', 'cq-1', 'a', 'b', 'c', 'd', 'e'], beats: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] },
  ], []);
  ok(p2clean[0].requires.length <= store._internal.REQUIRES_MAX && new Set(p2clean[0].requires).size === p2clean[0].requires.length,
    'a hand-edited store file has its `requires` deduped and capped on load');
  ok(p2clean[0].beats.length === store._internal.BEATS_MAX, '…and its pages capped');
  store.loadQuests();
  edit({ action: 'delete', id: gate });
  // A hand-edited store file cannot smuggle a chapter or an unknown id past the boot sanitizer.
  store._internal._setStore([], []);
  const { clean } = store._internal.sanitizeStore([
    { id: 'cq-1', name: 'ok', text: 'fine', goal: KILL_GOAL, chapter: 7, rewards: { acorns: 1e9 } },
    { id: 'not-a-real-quest', name: 'ghost', text: 'x' },
    { id: 'cq-1', name: 'dupe', text: 'x' },
  ], [3]);
  ok(clean.length === 1 && clean[0].id === 'cq-1', 'the boot sanitizer drops an unknown id and a duplicate');
  ok(clean[0].chapter === undefined, '…and strips a hand-written `chapter` from an authored entry');
  ok((clean[0].rewards.acorns ?? 0) <= store.rewardBandAt(1).acorns, '…and re-clamps its rewards');
  store.loadQuests();
  edit({ action: 'delete', id });
}

{
  const missing = Object.entries(quests.GIVER_CHAINS).flatMap(([giver, chain]) => chain.filter((q) => !store.isCodeQuestId(q.id)).map((q) => `${giver}:${q.id}`));
  ok(missing.length === 0, `every quest in every giver chain is in the store's code catalogue, so its rewards pass unclamped (missing: ${missing.join(', ') || 'none'})`);
}

console.log(failed ? `\nQUESTSTORE FAIL (${failed})` : '\n✓ the quest store authors, overrides, clamps and refuses; the chapter spine, the onboarding budgets and the held-quest rules all hold');
process.exit(failed ? 1 : 0);
