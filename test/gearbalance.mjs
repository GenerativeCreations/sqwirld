import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-gearbal-'));

const I = await import('../shared/items.js');
const { mulberry32 } = await import('../shared/dungeon.js');
const { SETS } = await import('../shared/sets.js');
const L = await import('../server/loot.js');
const Q = await import('../server/quests.js');
const { BASES, RARITIES, AFFIXES, itemStats, gearTotals, cappedGearStats, gearCapNotes, computeSpecs, GEAR_TOTAL_CAPS, isEquippable } = I;

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failures++; };
const near = (a, b) => Math.abs(a - b) < 1e-9;
const tierOf = (it) => BASES[it.b]?.tier;
const isGear = (it) => !!(it && BASES[it.b] && isEquippable(it) && BASES[it.b].tier);
const ROLLS = 4000;

// The first seed whose item carries every key in `keys` (and, if given, none of `without`).
function seedWith(b, r, keys, without = []) {
  for (let s = 1; s < 200000; s++) {
    const got = itemStats({ b, r, s }).affixes.map((a) => a.key);
    if (keys.every((k) => got.includes(k)) && !without.some((k) => got.includes(k))) return { b, r, s };
  }
  throw new Error(`no seed for ${b} r${r} with ${keys.join('+')}`);
}

// ---------------------------------------------------------------------------
// 1 + 2. The caps: move speed +15%, XP bonus 30%, applied after set bonuses. Lifesteal, crit uncapped.
// ---------------------------------------------------------------------------
console.log('\n1-2. GEAR_TOTAL_CAPS in gearTotals');
{
  ok(GEAR_TOTAL_CAPS.moveSpeed === 0.15 && GEAR_TOTAL_CAPS.xpBonus === 0.30, 'the caps are the owner\'s numbers: move speed 0.15, XP bonus 0.30');
  ok(!('lifesteal' in GEAR_TOTAL_CAPS) && !('critChance' in GEAR_TOTAL_CAPS), 'lifesteal and crit are NOT in the cap table (owner: "cap xp bonus but not lifesteal or crit")');
  ok(Object.isFrozen(GEAR_TOTAL_CAPS), 'the cap table is frozen (one place, read by everyone, written by no one)');

  // Four maxed slots plus a full set: Legendary Moonscale, every piece rolled to carry move speed
  // AND XP, and the 4/4 bonus adding +15% move speed and +7.5% crit on top.
  const ms = SETS.moonscale.pieces;
  const maxed = {
    weapon: seedWith(ms.weapon, 4, ['ms', 'xp']),
    head: seedWith(ms.head, 4, ['ms', 'xp']),
    body: seedWith(ms.body, 4, ['ms', 'xp']),
    charm: seedWith(ms.charm, 4, ['xp']), // lunarCharm's fixed 'all' line already carries move speed
  };
  const raw = cappedGearStats(maxed);
  const t = gearTotals(maxed);
  ok(raw.moveSpeed > 1.0, `the maxed loadout's raw move speed is far over the cap (+${Math.round(raw.moveSpeed * 100)}%)`);
  ok(raw.xpBonus > 1.0, `and its raw XP bonus too (+${Math.round(raw.xpBonus * 100)}%)`);
  ok(t.moveSpeed === 0.15, `gearTotals caps it at exactly +15% move speed (got ${t.moveSpeed})`);
  ok(t.xpBonus === 0.30, `gearTotals caps it at exactly 30% XP bonus (got ${t.xpBonus})`);
  ok(t.critChance > 0.2, `crit is NOT capped: the set's +7.5% stacks on whatever lines rolled (${(t.critChance * 100).toFixed(1)}%)`);

  // The server's path: recompute() is what handleMove, the XP award and every damage path read.
  const p = { char: { level: 40, equip: maxed, usedCustom: true }, hp: 1, maxHp: 1 };
  L.recompute(p);
  ok(p.totals.moveSpeed === 0.15 && p.totals.xpBonus === 0.30, 'the server\'s recompute() carries the capped totals (p.totals)');
  // The Specs sheet's path, which also drives the client's movement prediction numbers.
  const sp = computeSpecs({ level: 40, equip: maxed });
  ok(near(sp.mobility.walkSpeed, 7 * 1.15) && near(sp.mobility.sprintSpeed, 7 * 1.15 * 1.6), `the Specs sheet walks at 7 x 1.15 = ${sp.mobility.walkSpeed.toFixed(2)} u/s`);
  ok(sp.mobility.moveSpeedCapped === true && sp.progression.xpBonusCapped === true, 'and flags both totals as capped, so the sheet can say so');

  // Lifesteal and crit on every slot: summed, never capped.
  const leech = {
    weapon: seedWith('shadepiercer', 4, ['lifesteal', 'crit']),
    head: seedWith('shadescaleHood', 4, ['lifesteal', 'crit']),
    body: seedWith('shadescaleMantle', 4, ['lifesteal', 'crit']),
    charm: seedWith('broodcharm', 4, ['lifesteal']), // fixed crit line plus a drawn lifesteal
  };
  let ls = 0, cr = 0;
  for (const it of Object.values(leech)) for (const a of itemStats(it).affixes) { if (a.stat === 'lifesteal') ls += a.value; if (a.stat === 'critChance') cr += a.value; }
  const lt = gearTotals(leech);
  ok(ls > 0.5 && near(lt.lifesteal, ls), `lifesteal is the plain sum, uncapped (${Math.round(lt.lifesteal * 100)}%)`);
  ok(cr > 0.3 && near(lt.critChance, cr), `crit is the plain sum, uncapped (${(lt.critChance * 100).toFixed(1)}%)`);
  const flagged = cappedGearStats(leech);
  ok(!('lifesteal' in flagged) && !('critChance' in flagged), 'and neither is ever reported as capped');

  // A sweep: random kits of Heroic and Legendary pieces at every tier, with whatever sets they make.
  const rand = mulberry32(20261004);
  const bySlot = { weapon: [], head: [], body: [], charm: [] };
  for (const b of I.builtinBaseIds()) if (isGear({ b })) bySlot[BASES[b].slot].push(b);
  let worstMs = 0, worstXp = 0, bad = null;
  for (let i = 0; i < 3000; i++) {
    const kit = {};
    for (const slot of Object.keys(bySlot)) kit[slot] = { b: bySlot[slot][Math.floor(rand() * bySlot[slot].length)], r: 3 + Math.floor(rand() * 2), s: (rand() * 0xffffffff) >>> 0 };
    const tt = gearTotals(kit), rr = { ...tt, ...cappedGearStats(kit) };
    worstMs = Math.max(worstMs, tt.moveSpeed); worstXp = Math.max(worstXp, tt.xpBonus);
    if (bad === null && (!near(tt.moveSpeed, Math.min(rr.moveSpeed, 0.15)) || !near(tt.xpBonus, Math.min(rr.xpBonus, 0.30)))) bad = JSON.stringify(kit);
  }
  ok(worstMs <= 0.15 && worstXp <= 0.30, `3,000 random Heroic/Legendary kits: never over +15% move speed or 30% XP (worst ${worstMs}, ${worstXp})`);
  ok(bad === null, `and every capped total is exactly min(raw sum, cap) (${bad || 'clean'})`);

  // Under the cap nothing moves and nothing is flagged.
  const small = { charm: { b: 'tuftCharm', r: 0, s: 5 } };
  ok(near(gearTotals(small).moveSpeed, 0.03) && !computeSpecs({ level: 1, equip: small }).mobility.moveSpeedCapped, 'under the cap: a Common Tuft Charm is +3% and not flagged');
  // Exactly AT the cap is not "capped": Fine Heart of the Oak (+18% raw) is over, Common (+12%) is not;
  // two Moonscale pieces are 0.03 * 5 = 0.15000000000000002 in floating point, which is at the cap.
  ok(!cappedGearStats({ weapon: { b: 'moonpiercer', r: 0, s: 1 }, head: { b: 'moonscaleHood', r: 0, s: 1 } }).moveSpeed, 'a total sitting exactly at +15% (two Common Moonscale pieces) is not labelled capped');

  // The tooltip line: only on an item that carries the capped line, only when wearing it runs past.
  const wind = seedWith('acornMace', 4, ['ms'], ['xp']);
  const fast = { charm: { b: 'heartOfOak', r: 2, s: 9 } }; // +18% raw on its own
  const notes = gearCapNotes(wind, fast);
  ok(notes.length === 1 && notes[0] === 'With this on: move speed +15% (capped)', `a move-speed weapon over a +18% charm reads "${notes[0]}"`);
  ok(gearCapNotes({ b: 'leafCap', r: 0, s: 1 }, fast).length === 0, 'an item with no move-speed line gets no cap note, even over a capped kit');
  ok(gearCapNotes({ b: 'tuftCharm', r: 0, s: 1 }, {}).length === 0, 'and an item that stays under the cap gets none');
  ok(gearCapNotes({ b: 'redBerry', q: 1, s: 1 }, fast).length === 0, 'a consumable never gets one');
  const xpKit = { weapon: seedWith('shadepiercer', 4, ['xp']), head: seedWith('shadescaleHood', 4, ['xp']) };
  const xpNote = gearCapNotes(seedWith('shadescaleMantle', 4, ['xp'], ['ms']), xpKit);
  ok(xpNote.length === 1 && xpNote[0] === 'With this on: XP bonus +30% (capped)', `an XP piece over a capped kit reads "${xpNote[0]}"`);
  const DASH = String.fromCharCode(0x2014);
  ok(![...notes, ...xpNote].some((n) => n.includes(DASH)), 'no em dash in a player-facing cap note');
}

// ---------------------------------------------------------------------------
// 3. Affix value = tier + min(rarity, tier). Keys and draw order pinned by a seeded corpus.
// ---------------------------------------------------------------------------
console.log('\n3. the affix value formula, and the corpus that proves no item re-rolls');
{
  // Pinned explicitly (not read from BASES) so a base added later never moves the digest.
  const CORPUS_BASES = ['twigSword', 'thornDagger', 'acornMace', 'pineconeFlail', 'oakCrusher', 'moonpiercer', 'rootpiercer', 'shadepiercer', 'bogtooth', 'thornward', 'silkspinner', 'stormtalon', 'shadetooth', 'acornSling', 'twigBow', 'pineconeLobber', 'boomerang', 'leafCap', 'mossHood', 'nutshellHelm', 'oakenHelm', 'moonscaleHood', 'rootscaleHood', 'shadescaleHood', 'wartcrown', 'briarhelm', 'broodmask', 'galehood', 'shroudhelm', 'mossCloak', 'barkVest', 'nutshellPlate', 'oakenPlate', 'moonscaleMantle', 'rootscaleMantle', 'shadescaleMantle', 'wallowhide', 'bramblevest', 'silkweave', 'thunderplume', 'shroudmantle', 'tuftCharm', 'sapCharm', 'berryCharm', 'heartOfOak', 'lunarCharm', 'heartrootCharm', 'shadeheartCharm', 'watchereye', 'wandererCharm', 'toadstone', 'thistlecharm', 'broodcharm', 'bauble', 'dawnstone', 'stormfeather'];
  // sha256 of "base|rarity|seed|key,key,..\n" over the corpus, computed on the PRE-change itemStats
  // (origin/study/gear-rng b787303): 11,200 items, 16,873 affix lines.
  const KEYS_DIGEST = 'b3552ac3db09f5fd70e496a7c672f9cb868f10b6397ec9ceb51c7a859f12548b';

  // The legacy key derivation, transcribed from the pre-change itemStats: the per-item check that
  // names the first item to move, where the digest can only say that something did.
  const KEYS = Object.keys(AFFIXES);
  const legacyKeys = (item) => {
    const base = BASES[item.b], rarity = RARITIES[item.r || 0], rand = mulberry32((item.s || 1) >>> 0);
    if (base.slot === 'weapon') rand();
    else if (base.slot === 'head' || base.slot === 'body') { rand(); rand(); }
    let keys = base.fixedAffix === 'all' ? ['ms', 'regen', 'find'] : base.fixedAffix ? [base.fixedAffix] : [];
    const extra = rarity.affixes - (base.slot === 'charm' ? Math.max(0, keys.length - 1) : 0);
    for (let i = 0; i < extra; i++) { const k = KEYS[Math.floor(rand() * KEYS.length)]; if (!keys.includes(k)) keys.push(k); }
    if (base.slot !== 'charm') keys = keys.slice(0, rarity.affixes);
    return keys;
  };

  const h = crypto.createHash('sha256');
  let n = 0, lines = 0, moved = null, badValue = null, changed = 0, same = 0, legacyRolls = null;
  for (const b of CORPUS_BASES) for (let r = 0; r <= 4; r++) for (let i = 1; i <= 40; i++) {
    const s = (Math.imul(i, 2654435761) + 0x9e37) >>> 0;
    const item = { b, r, s };
    const st = itemStats(item);
    const keys = st.affixes.map((a) => a.key);
    h.update(`${b}|${r}|${s}|${keys.join(',')}\n`);
    n++; lines += keys.length;
    if (moved === null && keys.join(',') !== legacyKeys(item).join(',')) moved = `${b} r${r} s${s}: ${legacyKeys(item).join(',')} -> ${keys.join(',')}`;
    const tier = BASES[b].tier || 1;
    for (const a of st.affixes) {
      const want = AFFIXES[a.key].perTier * (tier + Math.min(r, tier));
      if (badValue === null && !near(a.value, want)) badValue = `${b} r${r} ${a.key} = ${a.value}, want ${want}`;
      if (r > tier) changed++; else same++;
    }
    // The stat roll is the FIRST draw; it must read exactly as the legacy roll did.
    if (legacyRolls === null && BASES[b].slot === 'weapon') {
      const avg = BASES[b].dmg * RARITIES[r].mult * (0.9 + mulberry32(s)() * 0.2);
      if (st.dmgMin !== Math.max(1, Math.round(avg * 0.82))) legacyRolls = `${b} r${r} s${s}`;
    }
  }
  ok(n === 11200 && lines === 16873, `the corpus is the pinned one: ${n} items, ${lines} affix lines`);
  ok(h.digest('hex') === KEYS_DIGEST, 'the affix KEYS of all 11,200 items hash to the pre-change digest (no item gained, lost or swapped a line)');
  ok(moved === null, `and item by item they match the legacy derivation (${moved || 'clean'})`);
  ok(legacyRolls === null, `the stat roll is still the first draw, unchanged (${legacyRolls || 'clean'})`);
  ok(badValue === null, `every line's value is perTier x (tier + min(rarity, tier)) (${badValue || 'clean'})`);
  ok(changed > 0 && same > 0, `values move only where rarity exceeds tier: ${changed} lines smaller, ${same} unchanged`);

  // The study's worked examples.
  const lineOf = (b, r, key) => itemStats(seedWith(b, r, [key])).affixes.find((a) => a.key === key).value;
  ok(near(lineOf('tuftCharm', 4, 'ms'), 0.06), 'a tier-1 Legendary move-speed line is +6% (2 units), was +15% (5 units)');
  ok(near(lineOf('acornMace', 4, 'ms'), 0.12), 'a tier-2 Legendary line is +12% (4 units), was +18%');
  ok(near(lineOf('oakCrusher', 4, 'ms'), 0.24) && near(lineOf('shadepiercer', 4, 'ms'), 0.33), 'tier 4 and up are unchanged: T4 Legendary +24%, T7 Legendary +33%');
  ok(near(lineOf('twigSword', 1, 'ms'), 0.06), 'a tier-1 Sturdy line is unchanged at +6% (rarity 1 does not exceed tier 1)');
  // Set bonuses are valued at the SET's tier (shared/sets.js), never through this formula.
  const two = gearTotals({ weapon: { b: 'bogtooth', r: 0, s: 1 }, head: { b: 'wartcrown', r: 0, s: 1 }, body: { b: 'wallowhide', r: 0, s: 1 }, charm: { b: 'toadstone', r: 0, s: 1 } });
  ok(near(two.moveSpeed, 0.03 * SETS.wallow.tier), 'set bonus lines are untouched (the Wallow 4/4 move speed line is still 3% x the set tier)');
}

// ---------------------------------------------------------------------------
// 4. Story rewards: Fine Heart of the Oak, Heroic Moonpiercer, Heroic Rootpiercer.
// ---------------------------------------------------------------------------
console.log('\n4. story reward rarities');
Q.setQuestHooks({ awardXp: () => {}, sendStats: () => {}, sendInv: () => {}, grantStarterProf: () => {} });
const mkP = () => ({ id: 'gb', char: { name: 'Gb', level: 40, acorns: 0, xp: 0, inv: new Array(36).fill(null), stash: [], larder: {}, equip: {}, profs: { picked: [], xp: {} }, unlocks: [], quests: { active: {}, done: [] } } });
const granted = (def) => { const p = mkP(); Q.grantRewards(p, def); return p.char.inv.filter(Boolean); };
{
  const main = (id) => Q.MAIN_QUESTS.find((q) => q.id === id);
  for (const [id, b, r, name] of [['main6', 'heartOfOak', 2, 'Fine'], ['main7', 'moonpiercer', 3, 'Heroic'], ['main10', 'rootpiercer', 3, 'Heroic']]) {
    const def = main(id);
    ok(def.rewards.item.b === b && def.rewards.item.r === r, `${id} (${def.name}, L${def.lvl}) rewards a ${name} ${BASES[b].name}`);
    const got = granted(def).find((it) => it.b === b);
    ok(got && got.r === r, `and grantRewards pays it at ${name} (r${got?.r})`);
  }
  // The charm's fixed move-speed line: +18% raw, so it alone no longer clears the Drey gap (+21%).
  const hoo = itemStats({ b: 'heartOfOak', r: 2, s: 1 }).affixes.find((a) => a.key === 'ms');
  ok(near(hoo.value, 0.18), 'the Fine Heart of the Oak carries +18% move speed (was +24% at Legendary), +15% once worn');
}

// ---------------------------------------------------------------------------
// 5. Tiers: quest rewards tier-exact; chests and ordinary mob rows N-1 to N; the rest unchanged.
// ---------------------------------------------------------------------------
console.log('\n5. a reward pays the tier it promises');
{
  for (let t = 1; t <= I.TOP_TIER; t++) {
    let off = null;
    for (let i = 0; i < 600; i++) { const it = L.rollQuestGear(t); if (tierOf(it) !== t && off === null) off = `${it.b} (T${tierOf(it)})`; }
    ok(off === null, `a quest gearTier ${t} reward is always tier ${t} (${off || 'clean'})`);
  }
  let viaRail = null;
  for (let i = 0; i < 300; i++) for (const it of granted({ name: 'G', kind: 'kill', gearTier: 5 })) if (tierOf(it) !== 5 && viaRail === null) viaRail = it.b;
  ok(viaRail === null, `and through grantRewards, the one reward rail (${viaRail || 'clean'})`);

  for (let t = 1; t <= I.TOP_TIER; t++) {
    let chestOut = null, mobOut = null, chestLow = false, mobLow = false;
    for (let i = 0; i < 800; i++) {
      for (const it of L.rollChest(t).items) if (isGear(it)) {
        const tr = tierOf(it);
        if ((tr > t || tr < t - 1) && chestOut === null) chestOut = `${it.b} (T${tr})`;
        if (tr === t - 1) chestLow = true;
      }
      const [m] = L.rollDrops([{ c: 1, gear: t }]);
      const mt = tierOf(m);
      if ((mt > t || mt < t - 1) && mobOut === null) mobOut = `${m.b} (T${mt})`;
      if (mt === t - 1) mobLow = true;
    }
    ok(chestOut === null && mobOut === null, `tier ${t}: chests and mob rows pay tier ${Math.max(1, t - 1)}${t > 1 ? ` or ${t}` : ''} only (${chestOut || mobOut || 'clean'})`);
    if (t > 1) ok(chestLow && mobLow, `tier ${t}: and tier ${t - 1} is still reachable from both (the span is N-1 to N, not tier-exact)`);
  }

  // Was: "Wardens, the Depths and the Climb still pool every tier 1 to N (unchanged by decision 5)".
  // The owner's later answer folded the endless modes onto the rarity ladder (fix/gear-ladder): their
  // trash now pays tiers N-1 to N at the level's tier and their Wardens that tier exactly
  // (test/gearladder.mjs section 5 owns the full fence). A weighted rollDrops row with no span, the
  // shape a caller with its own table uses, still pools every tier 1 to N.
  let wardenOff = null, depthOff = null, weightedDeep = false;
  const dLv = L.ENDLESS_LEVEL_BASE.depths + 10, dT = L.endlessTier(dLv);
  for (let i = 0; i < 2000; i++) {
    const [w] = L.rollWardenLoot(dLv);
    if (tierOf(w) !== dT && wardenOff === null) wardenOff = `${w.b} (T${tierOf(w)})`;
    for (const d of L.rollDepthLoot(10, 0, 6.25).filter(isGear)) if ((tierOf(d) > dT || tierOf(d) < dT - 1) && depthOff === null) depthOff = `${d.b} (T${tierOf(d)})`;
    const [c] = L.rollDrops([{ c: 1, gear: 5 }], { weights: [60, 25, 11, 4, 0] });
    if (tierOf(c) <= 2) weightedDeep = true;
  }
  ok(wardenOff === null && depthOff === null && weightedDeep, `the endless modes pay their level's tier (Depths 10: trash T${dT - 1}-${dT}, Warden T${dT} exactly); a caller's own weighted row still pools 1 to N (${wardenOff || depthOff || 'clean'})`);
  // The crafting reroll's bare call is untouched too.
  let bareDeep = false;
  for (let i = 0; i < 2000; i++) if (tierOf(L.rollGear(3)) === 1) bareDeep = true;
  ok(bareDeep, 'a bare rollGear(3) (the crafting reroll) still pools tiers 1 to 3');
}

// ---------------------------------------------------------------------------
// 6. Rarity scales with the roll's tier.
// ---------------------------------------------------------------------------
console.log('\n6. rarity scales with level');
{
  const share = (rolls, f) => rolls.filter(f).length / rolls.length;
  // The tutorial's "Bonk the Mice": the first gear a new player ever sees.
  const tut = Q.TUTORIAL_QUESTS.find((q) => q.id === 'tutHunt');
  ok(tut && tut.rewards.gearTier === 1, 'tutHunt ("Bonk the Mice") still pays a gearTier 1 reward');
  const tutRolls = [];
  for (let i = 0; i < 2000; i++) for (const it of granted(tut)) if (isGear(it)) tutRolls.push(it);
  ok(tutRolls.length === 2000, 'it pays exactly one piece of gear, every time');
  ok(tutRolls.every((it) => it.r >= 1 && it.r <= 2), `and it is always Sturdy or Fine: a reward, never Common, never Heroic+ (Fine ${Math.round(share(tutRolls, (it) => it.r === 2) * 100)}%)`);

  for (const t of [1, 2]) {
    const mob = [], chest = [];
    for (let i = 0; i < ROLLS; i++) { mob.push(L.rollDrops([{ c: 1, gear: t }])[0]); if (t === 1) chest.push(...L.rollChest(1).items.filter(isGear)); }
    ok(mob.every((it) => it.r < 3), `a tier-${t} ordinary mob row never drops Heroic+ (${ROLLS} rolls; Fine ${Math.round(share(mob, (it) => it.r === 2) * 100)}%)`);
    if (t === 1) ok(chest.every((it) => it.r < 3), `a tier-1 chest never pays Heroic+ (${chest.length} pieces; Fine ${Math.round(share(chest, (it) => it.r === 2) * 100)}%)`);
  }
  const c2 = [];
  for (let i = 0; i < ROLLS; i++) c2.push(...L.rollChest(2).items.filter(isGear));
  ok(c2.every((it) => it.r < 4), `a tier-2 chest never pays Legendary (Heroic ${(share(c2, (it) => it.r === 3) * 100).toFixed(1)}%)`);
  const q2 = [];
  for (let i = 0; i < ROLLS; i++) q2.push(L.rollQuestGear(2));
  ok(q2.every((it) => it.r >= 1 && it.r <= 3), `a tier-2 quest reward is Sturdy to Heroic, never Common or Legendary (Heroic ${Math.round(share(q2, (it) => it.r === 3) * 100)}%)`);
  const q3 = [];
  for (let i = 0; i < ROLLS; i++) q3.push(L.rollQuestGear(3));
  ok(q3.every((it) => it.r >= 2) && q3.some((it) => it.r === 4), 'from tier 3 a quest reward is Fine or better, Legendary reachable');

  // Unchanged: the early purple comes off a boss, so the first one is a moment.
  let bossHeroic = 0, bossLeg = 0;
  for (let i = 0; i < ROLLS; i++) for (const it of L.rollDrops([{ c: 1, gear: 1, boss: true }], { firstOfDay: true })) { if (it.r >= 3) bossHeroic++; if (it.r === 4) bossLeg++; }
  ok(bossHeroic / (2 * ROLLS) > 0.4 && bossLeg > 0, `a tier-1 boss's first kill of the day still pays Heroic+ ${Math.round(bossHeroic / (2 * ROLLS) * 100)}% a piece (unchanged: bosses are where early purples live)`);
  // Was: "a tier-3+ mob row keeps the old flat table". The rarity ladder (fix/gear-ladder, the owner's
  // follow-up) replaced that flat row with one that climbs with tier: tier 3 mobs pay no Heroic, tier 4
  // is the first mob tier that can (test/gearladder.mjs owns the ladder's own fence).
  const mob3 = [], mob4 = [];
  for (let i = 0; i < ROLLS; i++) { mob3.push(L.rollDrops([{ c: 1, gear: 3 }])[0]); mob4.push(L.rollDrops([{ c: 1, gear: 4 }])[0]); }
  ok(mob3.every((it) => it.r < 3) && mob4.some((it) => it.r === 3) && mob4.every((it) => it.r < 4), 'tier-3 mobs pay no Heroic; tier-4 mobs can, but never Legendary (the ladder climbs from tier 4)');
}

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
console.log(failures === 0 ? '\nGEARBALANCE PASS' : `\nGEARBALANCE FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
