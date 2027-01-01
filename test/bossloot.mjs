import { BASES, isEquippable } from '../shared/items.js';
import { SETS, setOf } from '../shared/sets.js';
import { ENEMY_TYPES } from '../server/enemies.js';
import { rollDrops, rollChest, rollGear, rollBossGear, rollWardenLoot } from '../server/loot.js';

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failures++; };

const KILLS = 200;          // simulated kills per boss, per the brief
const CONTRAST_ROLLS = 400; // chest / mob rolls when showing a below-tier base is still REACHABLE

// A character the set row's dedupe scan (rollSetPiece) can read: holds nothing, so every set piece
// is in the pool and the row behaves exactly as it does for a fresh killer.
const emptyChar = () => ({ inv: [null, null], stash: [], equip: { weapon: null, head: null, body: null, charm: null } });

// GEAR is what the game itself calls equippable - NOT "has a slot", because honeycomb's slot is
// 'consumable' and sapGlob's is 'material'. Reusing isEquippable keeps this test honest about the
// same four slots the equip code does.
//
// The `tier` half of the test matters just as much. stormfeather is an equippable charm with NO
// tier: a cosmetic trophy on its own guaranteed `{ c: 1, base: 'stormfeather' }` row in Stormcrown's
// table, deliberately outside both the generic and the set roll (shared/sets.js). Counting it as a
// gear piece would make the apex boss look like it pays four, so the tiered predicate is the one
// used for counting and the trophy gets its own assertion below.
const isGear = (it) => !!(it && BASES[it.b] && isEquippable(it) && BASES[it.b].tier);
const tierOf = (it) => BASES[it.b]?.tier;

const bossKeys = Object.keys(ENEMY_TYPES).filter((k) => ENEMY_TYPES[k].boss);

// ---------------------------------------------------------------------------
// 0. Structural: every boss actually carries the row this feature keys off
// ---------------------------------------------------------------------------
console.log(`\n0. boss drop tables (${bossKeys.length} bosses)`);
{
  const missing = bossKeys.filter((k) => !(ENEMY_TYPES[k].drops || []).some((d) => d.gear && d.boss));
  ok(missing.length === 0, `every boss:true enemy has a { gear, boss: true } row (${missing.join(', ') || 'all present'})`);
  ok(bossKeys.length >= 15, `the boss roster is the one this test was written against (${bossKeys.length} bosses)`);
}

// WHY THE TWO ROLLS ARE COUNTED, NOT IDENTIFIED. `setOf(base)` cannot tell a generic roll from a
// set roll, because the three sets that "ship free" (Oakheart T4, Moonscale T5, Heartroot T6) are
// built FROM their tier's built-in bases - oakCrusher IS both the T4 weapon a generic roll pays and
// the Oakheart weapon the set row pays. So a T4-T6 boss's generic roll legitimately hands out set
// bases, and the only honest fence is on the COUNT of gear pieces per kill plus their tier floor.
// Bosses with no set row (9 of the 16) pin BOSS_GEAR_ROLLS exactly, which is what section 1b uses.
const setRowOf = (def) => (def.drops || []).find((d) => d.set);

// ---------------------------------------------------------------------------
// 1. Per boss, KILLS simulated kills: never one item, never below tier, right piece count
// ---------------------------------------------------------------------------
console.log(`\n1. ${KILLS} simulated kills per boss (standing table)`);
for (const key of bossKeys) {
  const def = ENEMY_TYPES[key];
  const gearRow = (def.drops || []).find((d) => d.gear && d.boss);
  if (!gearRow) continue;
  const tier = gearRow.gear;
  const hasSet = !!setRowOf(def);
  // 2 generic rolls, plus at most the one BGS-1 set piece (c:0.5 on a standing kill).
  const allowed = hasSet ? [2, 3] : [2];

  let minItems = Infinity;   // smallest TOTAL drop over every kill
  let belowTier = null;      // first gear piece that came in under the boss's tier
  let wrongCount = null;     // first kill whose gear count fell outside `allowed`
  let underRarity = null;    // first piece below Fine (the ladder's boss floor / the set's own floor)
  const seenBases = new Set();

  for (let i = 0; i < KILLS; i++) {
    const items = rollDrops(def.drops, { char: emptyChar() });
    minItems = Math.min(minItems, items.length);
    let gear = 0;
    for (const it of items) {
      if (!isGear(it)) continue;
      gear++;
      seenBases.add(it.b);
      const t = tierOf(it);
      if (t !== undefined && t < tier && belowTier === null) belowTier = `${it.b} (T${t} from a T${tier} boss)`;
      // Only the generic rolls carry the boss rarity floor; a set row draws on SETS[*].rarity,
      // which is deliberately allowed to be Common at the low tiers (plan §3.3).
      if (!setOf(it.b) && it.r < 2 && underRarity === null) underRarity = `${it.b} r${it.r}`;
    }
    if (!allowed.includes(gear) && wrongCount === null) wrongCount = `${gear} gear piece(s) on kill ${i + 1}, expected ${allowed.join(' or ')}`;
  }

  ok(belowTier === null, `${key} (T${tier}): ${KILLS} kills never drop a below-tier base (${belowTier || 'clean'})`);
  ok(wrongCount === null, `${key} (T${tier}): every kill pays ${allowed.join(' or ')} gear pieces (${wrongCount || 'clean'})`);
  ok(minItems >= 2, `${key} (T${tier}): a kill is never a single item (worst kill dropped ${minItems})`);
  ok(underRarity === null, `${key} (T${tier}): generic pieces stay Fine+ per the ladder's boss floor (${underRarity || 'clean'})`);
  ok(seenBases.size >= 2, `${key} (T${tier}): the exact-tier pool has real spread (${[...seenBases].sort().join(', ')})`);
}

// ---------------------------------------------------------------------------
// 1b. The bosses with NO set row pin the generic count exactly: 2, every kill, no exceptions.
// ---------------------------------------------------------------------------
console.log('\n1b. bosses with no set row pin BOSS_GEAR_ROLLS at exactly 2');
{
  const plain = bossKeys.filter((k) => !setRowOf(ENEMY_TYPES[k]) && (ENEMY_TYPES[k].drops || []).some((d) => d.gear && d.boss));
  ok(plain.length >= 5, `enough setless bosses to pin the count (${plain.length}: ${plain.join(', ')})`);
  let bad = null;
  for (const key of plain) {
    const def = ENEMY_TYPES[key];
    const tier = def.drops.find((d) => d.gear && d.boss).gear;
    for (let i = 0; i < KILLS; i++) {
      const gear = rollDrops(def.drops, { char: emptyChar() }).filter(isGear);
      if (gear.length !== 2 && bad === null) bad = `${key}: ${gear.length} pieces`;
      for (const it of gear) if (tierOf(it) !== tier && bad === null) bad = `${key}: ${it.b} is T${tierOf(it)}, boss is T${tier}`;
    }
  }
  ok(bad === null, `every setless boss pays exactly 2 pieces, all at its own tier (${bad || 'clean'})`);
}

// ---------------------------------------------------------------------------
// 2. First-of-day is untouched: same tier rule, same count, generous weights still generous
// ---------------------------------------------------------------------------
console.log('\n2. first-of-day (the PB-6 daily hook) is unchanged');
{
  const setBosses = bossKeys.filter((k) => (ENEMY_TYPES[k].drops || []).some((d) => d.set));
  ok(setBosses.length === Object.keys(SETS).length,
    `every declared set has its boss row (${setBosses.length} of ${Object.keys(SETS).length})`);
  let badTier = null, badCount = null, badRarity = null, missedSet = null, sawLegendary = false;
  for (const key of bossKeys) {
    const def = ENEMY_TYPES[key];
    const gearRow = (def.drops || []).find((d) => d.gear && d.boss);
    const setRow = setRowOf(def);
    // The set row is promoted to a guarantee first-of-day (BGS-1), so the count is exact here,
    // set boss or not: 2 generic + 1 set piece, or 2 generic on a boss with no set.
    const want = setRow ? 3 : 2;
    for (let i = 0; i < KILLS; i++) {
      const gear = rollDrops(def.drops, { firstOfDay: true, char: emptyChar() }).filter(isGear);
      let gotSet = false;
      for (const it of gear) {
        if (setOf(it.b)) gotSet = true;
        const t = tierOf(it);
        if (t !== undefined && t < gearRow.gear && badTier === null) badTier = `${key}: ${it.b} T${t} < T${gearRow.gear}`;
        if (!setOf(it.b)) {
          if (it.r < 2 && badRarity === null) badRarity = `${key}: ${it.b} r${it.r}`;
          if (it.r === 4) sawLegendary = true;
        }
      }
      if (gear.length !== want && badCount === null) badCount = `${key}: ${gear.length} pieces, expected ${want}`;
      if (setRow && !gotSet && missedSet === null) missedSet = `${key} dropped no set piece on a first-of-day kill`;
    }
  }
  ok(badTier === null, `first-of-day rolls still never fall below the boss's tier (${badTier || 'clean'})`);
  ok(badCount === null, `first-of-day pays 2 generic pieces plus the guaranteed set piece (${badCount || 'clean'})`);
  ok(badRarity === null, `first-of-day generic rolls are still Fine+ (${badRarity || 'clean'})`);
  ok(missedSet === null, `BGS-1 intact: a set boss's set row is still GUARANTEED first-of-day (${missedSet || 'clean'})`);
  ok(sawLegendary, 'the generous first-of-day weights can still reach Legendary');

  // The tierless trophy row stays exactly where BGS-1 left it: guaranteed, and never rarity-rolled.
  let feathers = 0, rolled = null;
  for (let i = 0; i < KILLS; i++) {
    for (const it of rollDrops(ENEMY_TYPES.stormcrown.drops, { char: emptyChar() })) {
      if (it.b !== 'stormfeather') continue;
      feathers++;
      if (it.r) rolled = `r${it.r}`;
    }
  }
  ok(feathers === KILLS, `stormfeather still drops on every Stormcrown kill (${feathers} of ${KILLS})`);
  ok(rolled === null, `stormfeather is still never rarity-rolled (${rolled || 'clean'})`);
}

// ---------------------------------------------------------------------------
// 3. THE CONTRAST. A chest of the same tier still rolls below tier; a boss of it never does.
// ---------------------------------------------------------------------------
console.log('\n3. boss vs chest at the same tier');
for (let t = 2; t <= 6; t++) {
  let chestBelow = null, chestFar = null, bossBelow = null;
  for (let i = 0; i < CONTRAST_ROLLS; i++) {
    for (const it of rollChest(t).items) {
      const tr = tierOf(it);
      if (isGear(it) && tr !== undefined && tr < t && chestBelow === null) chestBelow = `${it.b} (T${tr})`;
      if (isGear(it) && tr !== undefined && tr < t - 1 && chestFar === null) chestFar = `${it.b} (T${tr})`;
    }
    const [b] = rollDrops([{ c: 1, gear: t, boss: true }]);
    if (tierOf(b) < t && bossBelow === null) bossBelow = `${b.b} (T${tierOf(b)})`;
  }
  ok(chestBelow !== null, `a tier-${t} CHEST can still roll below tier (saw ${chestBelow || 'nothing below tier - the contrast is gone'})`);
  // Was: a chest can pay FAR below tier (a tier-5 chest averaged tier 2.6). Gear balance decision 5
  // floors it at one tier below, which is the change the owner asked for, so it is pinned the new way.
  ok(chestFar === null, `a tier-${t} CHEST never rolls more than one tier below (gear balance: tiers N-1 to N) (${chestFar || 'clean'})`);
  ok(bossBelow === null, `a tier-${t} BOSS row never rolls below tier (${bossBelow || 'clean'})`);
}

// ---------------------------------------------------------------------------
// 4. Every non-boss path is byte-identical in behaviour: one roll, <=N pool, normal weights
// ---------------------------------------------------------------------------
console.log('\n4. chest / mob / Depths / Warden / quest paths: one piece each, their own tier rule');
{
  // An ordinary mob's gear row: exactly one item, from tiers N-1 to N (gear balance decision 5), on
  // the tier-3-and-up NORMAL weights at tier 5 (decision 6 only re-weights tiers 1 and 2).
  let count = null, sawBelow = false, sawFar = null, sawCommon = false;
  for (let i = 0; i < CONTRAST_ROLLS; i++) {
    const items = rollDrops([{ c: 1, gear: 5 }]);
    if (items.length !== 1 && count === null) count = `${items.length} items`;
    if (tierOf(items[0]) < 5) sawBelow = true;
    if (tierOf(items[0]) < 4 && sawFar === null) sawFar = `${items[0].b} (T${tierOf(items[0])})`;
    if (items[0].r === 0) sawCommon = true;
  }
  ok(count === null, `a plain { c: 1, gear: 5 } row still yields exactly ONE item (${count || 'clean'})`);
  ok(sawBelow && sawFar === null, `a plain mob gear row pools tiers N-1 to N: tier 4 reachable, nothing below it (${sawFar || 'clean'})`);
  ok(sawCommon, 'a plain tier-5 gear row rolls a mob table, not a boss one (Common is still reachable)');

  // rollGear's default call path (the crafting reroll) never sees a tier span.
  let bareBelow = false;
  for (let i = 0; i < CONTRAST_ROLLS; i++) if (tierOf(rollGear(6)) < 5) bareBelow = true;
  ok(bareBelow, 'rollGear(6) with no span still reaches far-below-tier bases (the crafting reroll path)');

  // The Depths trash row carries no boss flag, so it is untouched by BOSS_GEAR_ROLLS.
  const depthGear = rollDrops([{ c: 1, gear: 5 }], { weights: [60, 25, 11, 4, 0] });
  ok(depthGear.length === 1, `a weighted Depths-style gear row still yields ONE item (got ${depthGear.length})`);

  // Wardens: one guaranteed Heroic+ piece, and still NOT tier-locked (their chase axis is rarity).
  let wardenCount = null, wardenLow = null;
  for (let i = 0; i < CONTRAST_ROLLS; i++) {
    const w = rollWardenLoot();
    if (w.length !== 1 && wardenCount === null) wardenCount = `${w.length} items`;
    if (w[0].r < 3 && wardenLow === null) wardenLow = `r${w[0].r}`;
  }
  ok(wardenCount === null, `rollWardenLoot still returns ONE piece (${wardenCount || 'clean'})`);
  ok(wardenLow === null, `rollWardenLoot is still Heroic+ (${wardenLow || 'clean'})`);
}

// ---------------------------------------------------------------------------
// 5. The party member's bonus roll (PB-7) follows the same tier rule as the killer's
// ---------------------------------------------------------------------------
console.log('\n5. rollBossGear (party bonus drops) matches the killer');
{
  let bad = null, badFod = null;
  for (let t = 1; t <= 6; t++) {
    for (let i = 0; i < CONTRAST_ROLLS; i++) {
      const a = rollBossGear(t, false);
      if (tierOf(a) !== t && bad === null) bad = `T${t} standing roll gave ${a.b} (T${tierOf(a)})`;
      const b = rollBossGear(t, true);
      if (tierOf(b) !== t && badFod === null) badFod = `T${t} first-of-day roll gave ${b.b} (T${tierOf(b)})`;
    }
  }
  ok(bad === null, `a party member's standing bonus roll is tier-exact (${bad || 'clean'})`);
  ok(badFod === null, `a party member's first-of-day bonus roll is tier-exact (${badFod || 'clean'})`);
}

// ---------------------------------------------------------------------------
// 6. The hole guard. GEAR_BY_TIER has gaps (charm has no T3 and no T4), and an exact-tier draw
//    must route AROUND them rather than silently falling back to a lower tier.
// ---------------------------------------------------------------------------
console.log('\n6. exact-tier draw survives the holes in GEAR_BY_TIER');
{
  for (let t = 1; t <= 6; t++) {
    const slots = new Set();
    let below = null;
    for (let i = 0; i < CONTRAST_ROLLS; i++) {
      const it = rollGear(t, true, null, true);
      slots.add(BASES[it.b].slot);
      if (tierOf(it) !== t && below === null) below = `${it.b} (T${tierOf(it)})`;
    }
    ok(below === null, `rollGear(${t}, exactTier) never leaves tier ${t} (${below || 'clean'})`);
    const expected = ['weapon', 'head', 'body', 'charm'].filter((s) =>
      Object.values(BASES).some((b) => b.slot === s && b.tier === t));
    ok(slots.size > 0 && [...slots].every((s) => expected.includes(s)),
      `tier ${t} exact draw only reaches slots that own a T${t} base (${[...slots].sort().join(', ')})`);
  }
}

console.log(failures === 0 ? '\nBOSSLOOT PASS' : `\nBOSSLOOT FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
