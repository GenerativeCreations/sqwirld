import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-gearladder-'));

const { BASES, isEquippable, TOP_TIER } = await import('../shared/items.js');
const L = await import('../server/loot.js');
const { ladderFailures, endlessFailures, overworldTierAt, LADDER_RATIO } = await import('../scripts/balance-report.js');
const { depthsPopulation } = await import('../server/depths.js');
const { rarityWeights, RARITY_LADDER, LADDER_OFFSET } = L;

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failures++; };
const isGear = (it) => !!(it && BASES[it.b] && isEquippable(it) && BASES[it.b].tier);
const tierOf = (it) => BASES[it.b]?.tier;
const heroicPlus = (w) => (w[3] + w[4]) / w.reduce((a, x) => a + x, 0);

// ---------------------------------------------------------------------------
// 1. The live ladder
// ---------------------------------------------------------------------------
console.log('\n1. the live ladder holds the rule');
{
  const lf = ladderFailures();
  ok(lf.length === 0, `ladderFailures() on the live table: ${lf.length ? lf.slice(0, 4).map((f) => `[${f.rule}] ${f.msg}`).join('; ') : 'no failures'}`);
  ok(LADDER_RATIO === 6 && LADDER_OFFSET.mob === 0 && LADDER_OFFSET.boss === 6, `the ratio is k = ${LADDER_RATIO}: a boss stands six rungs above a mob of its tier`);
  // The owner's second answer: "we dont want legendaries to be ordinary". The top of the ladder.
  const m7 = rarityWeights('mob', TOP_TIER), b7 = rarityWeights('boss', TOP_TIER), f7 = rarityWeights('bossFirst', TOP_TIER);
  ok(heroicPlus(m7) <= 0.31 && m7[4] <= 5, `a top-tier mob pays about 30% Heroic+ and at most 5% Legendary (${m7.join('/')})`);
  ok(Math.abs(heroicPlus(b7) - 0.55) <= 0.0101 && b7[4] === 14, `a top-tier standing boss pays 55% / 14% (${b7.join('/')})`);
  ok(heroicPlus(f7) > heroicPlus(b7) && f7[4] > b7[4], `and its first kill a step above (${f7.join('/')})`);
  ok(LADDER_OFFSET.chest > LADDER_OFFSET.mob && LADDER_OFFSET.quest > LADDER_OFFSET.chest && LADDER_OFFSET.quest < LADDER_OFFSET.boss && LADDER_OFFSET.bossFirst > LADDER_OFFSET.boss,
    `offsets in order: mob ${LADDER_OFFSET.mob} < chest ${LADDER_OFFSET.chest} < quest ${LADDER_OFFSET.quest} < boss ${LADDER_OFFSET.boss} < first kill ${LADDER_OFFSET.bossFirst}`);
  // The early bosses the owner is happy with stay where they were.
  ok(JSON.stringify(rarityWeights('boss', 1)) === JSON.stringify([0, 0, 70, 26, 4]), 'a tier-1 boss rolls exactly the old standing boss table (0/0/70/26/4)');
  const f1 = rarityWeights('bossFirst', 1);
  ok(Math.abs(heroicPlus(f1) - 0.45) <= 0.0101 && f1[4] === 10, `a tier-1 boss's first kill of the day is the old 45/10 within a point (${f1.join('/')})`);
  // The tutorial reward and the first two mob tiers: never Heroic or better.
  ok(heroicPlus(rarityWeights('mob', 1)) === 0 && heroicPlus(rarityWeights('mob', 2)) === 0, 'tier 1 and 2 mobs: no Heroic or better');
  ok(JSON.stringify(rarityWeights('quest', 1)) === JSON.stringify([0, 60, 40, 0, 0]), 'the tutorial\'s tier-1 quest reward is still Sturdy or Fine (0/60/40/0/0)');
  ok(RARITY_LADDER.mob.length === TOP_TIER && Object.keys(RARITY_LADDER).length === 5, `RARITY_LADDER materializes all five kinds at all ${TOP_TIER} tiers`);
  ok(JSON.stringify(RARITY_LADDER.chest[3]) === JSON.stringify(rarityWeights('chest', 4)), 'and it is the same table rarityWeights answers with');
}

// ---------------------------------------------------------------------------
// 2. Each rule bites: break the ladder one way at a time, the checker names that rule
// ---------------------------------------------------------------------------
console.log('\n2. each property fails when it is broken');
{
  // A mutated table: the live one with `patch(kind, tier)` returning a replacement row (or undefined).
  const broken = (patch) => (kind, tier) => patch(kind, tier) || rarityWeights(kind, tier);
  const rulesOf = (fn) => new Set(ladderFailures(fn).map((f) => f.rule));
  const CASES = [
    ['monotone', 'a tier-6 mob paying less than a tier-5 one', broken((k, t) => (k === 'mob' && t === 6 ? rarityWeights('mob', 4) : null))],
    ['monotone', 'a tier-3 chest with more Common than a tier-2 one', broken((k, t) => (k === 'chest' && t === 3 ? [45, 25, 15, 15, 0] : null))],
    ['climb', 'a tier-4 boss paying the same Heroic+ as tier 3 (the old flat boss table)', broken((k, t) => (k === 'boss' && t === 4 ? rarityWeights('boss', 3) : null))],
    ['climb', 'the old flat tier 3+ mob row (70/20/8/2/0 at every tier)', broken((k, t) => (k === 'mob' && t >= 3 ? [70, 20, 8, 2, 0] : null))],
    ['boss>mob', 'a tier-3 boss no better than a tier-3 mob', broken((k, t) => (k === 'boss' && t === 3 ? [0, 0, 100, 0, 0] : null))],
    ['boss>mob', 'a first kill of the day no better than a standing kill', broken((k, t) => (k === 'bossFirst' ? rarityWeights('boss', t) : null))],
    ['ratio', 'a tier-7 mob paying less Heroic+ than a tier-1 boss', broken((k, t) => (k === 'mob' && t === 7 ? [24, 20, 28, 26, 2] : null))],
    ['ratio', 'a tier-6 mob already matching a tier-1 boss (so the ratio is not 6)', broken((k, t) => (k === 'mob' && t === 6 ? [26, 20, 24, 26, 4] : null))],
    ['between', 'a tier-4 chest above a tier-4 boss on Legendary', broken((k, t) => (k === 'chest' && t === 4 ? [0, 0, 40, 30, 30] : null))],
    ['between', 'a tier-2 quest reward below a tier-2 mob', broken((k, t) => (k === 'quest' && t === 2 ? [90, 10, 0, 0, 0] : null))],
    ['early', 'a tier-2 mob with 1% Heroic', broken((k, t) => (k === 'mob' && t === 2 ? [71, 22, 6, 1, 0] : null))],
    ['early', 'the tutorial reward able to be Heroic', broken((k, t) => (k === 'quest' && t === 1 ? [0, 60, 39, 1, 0] : null))],
    ['early', 'the tutorial reward able to be Common', broken((k, t) => (k === 'quest' && t === 1 ? [5, 55, 40, 0, 0] : null))],
    ['early', 'a boss able to pay Sturdy (below the Fine floor)', broken((k, t) => (k === 'boss' && t === 7 ? [0, 5, 30, 47, 18] : null))],
    ['sum', 'a row that adds up to 99', broken((k, t) => (k === 'chest' && t === 5 ? [5, 20, 37, 30, 7] : null))],
  ];
  for (const [rule, what, fn] of CASES) {
    const got = rulesOf(fn);
    ok(got.has(rule), `[${rule}] fails for ${what} (rules flagged: ${[...got].join(', ') || 'none'})`);
  }
}

// ---------------------------------------------------------------------------
// 3. The real roll paths draw from the ladder
// ---------------------------------------------------------------------------
console.log('\n3. every ordinary roll path draws from the ladder');
{
  const N = 3000;
  // Rarity shares of N pieces against the ladder row: a rarity with zero weight never appears, and
  // every share sits within 4.5 standard errors of its weight.
  const check = (label, pieces, want) => {
    const tot = want.reduce((a, x) => a + x, 0);
    const n = pieces.length, count = [0, 0, 0, 0, 0];
    for (const it of pieces) count[it.r || 0]++;
    let bad = null;
    for (let r = 0; r < 5; r++) {
      const p = want[r] / tot, got = count[r] / n;
      if (p === 0 && count[r] > 0 && bad === null) bad = `${count[r]} pieces of a zero-weight rarity r${r}`;
      const se = Math.sqrt(Math.max(p * (1 - p), 1e-6) / n);
      if (p > 0 && Math.abs(got - p) > 4.5 * se + 0.002 && bad === null) bad = `r${r} ${(got * 100).toFixed(1)}% vs ${(p * 100).toFixed(1)}%`;
    }
    return bad;
  };
  const paths = [
    ['mob row', (t) => L.rollDrops([{ c: 1, gear: t }]), 'mob'],
    ['chest', (t) => L.rollChest(t).items.filter(isGear), 'chest'],
    ['quest reward', (t) => [L.rollQuestGear(t)], 'quest'],
    ['boss row', (t) => L.rollDrops([{ c: 1, gear: t, boss: true }]), 'boss'],
    ['boss row, first kill of the day', (t) => L.rollDrops([{ c: 1, gear: t, boss: true }], { firstOfDay: true }), 'bossFirst'],
    ['party bonus roll', (t) => [L.rollBossGear(t, false)], 'boss'],
    ['party bonus roll, first of day', (t) => [L.rollBossGear(t, true)], 'bossFirst'],
  ];
  for (const [label, roll, kind] of paths) {
    const bad = [];
    for (let t = 1; t <= TOP_TIER; t++) {
      const pieces = [];
      while (pieces.length < N) pieces.push(...roll(t).filter(isGear));
      const b = check(label, pieces.slice(0, N), rarityWeights(kind, t));
      if (b) bad.push(`T${t}: ${b}`);
    }
    ok(bad.length === 0, `${label}: every tier draws the ladder's ${kind} row (${bad.join('; ') || `${N} pieces a tier, clean`})`);
  }
  // The crafting reroll's bare call lands on the ladder's mob row too (it overrides the rarity).
  let bareHeroic = 0;
  for (let i = 0; i < N; i++) if (L.rollGear(2).r >= 3) bareHeroic++;
  ok(bareHeroic === 0, 'a bare rollGear(2) defaults to the tier-2 mob row (no Heroic)');
}

// ---------------------------------------------------------------------------
// 4. Better gear is item tier too; what stays off the ladder is unchanged
// ---------------------------------------------------------------------------
console.log('\n4. better gear is item tier too');
{
  const k = LADDER_RATIO;
  let worst = null;
  for (let t = 1; t + k <= TOP_TIER; t++) {
    for (let i = 0; i < 600; i++) {
      const [m] = L.rollDrops([{ c: 1, gear: t + k }]);
      if (tierOf(m) <= t && worst === null) worst = `a tier-${t + k} mob paid ${m.b} (T${tierOf(m)})`;
    }
  }
  ok(worst === null, `a mob ${k} tiers deeper always pays a higher item tier than the boss ${k} tiers shallower (tiers N-1 to N vs N) (${worst || 'clean'})`);
  let bossLow = null, mobHigh = null;
  for (let t = 1; t <= TOP_TIER; t++) for (let i = 0; i < 400; i++) {
    for (const b of L.rollDrops([{ c: 1, gear: t, boss: true }])) if (tierOf(b) !== t && bossLow === null) bossLow = `${b.b} at T${t}`;
    const [m] = L.rollDrops([{ c: 1, gear: t }]);
    if (tierOf(m) > t && mobHigh === null) mobHigh = `${m.b} at T${t}`;
  }
  ok(bossLow === null && mobHigh === null, `at one tier a boss pays exactly its tier and a mob never more (${bossLow || mobHigh || 'clean'})`);

}

// ---------------------------------------------------------------------------
// 5. The endless modes climb with their mobs
// ---------------------------------------------------------------------------
console.log('\n5. the Depths and the Climb on the ladder');
{
  const ef = endlessFailures();
  ok(ef.length === 0, `endlessFailures() on the live modes: ${ef.length ? ef.slice(0, 3).map((f) => f.msg).join('; ') : 'no failures'}`);
  // The level the loot reads is the level the mobs fight at.
  let lvBad = null;
  for (const N of [1, 5, 12, 30, 77]) {
    const pop = depthsPopulation(`depths:${N}`, 810502026);
    if (pop.scale.lv !== L.ENDLESS_LEVEL_BASE.depths + N && lvBad === null) lvBad = `landing ${N}: mobs fight at L${pop.scale.lv}, loot reads L${L.ENDLESS_LEVEL_BASE.depths + N}`;
  }
  ok(lvBad === null, `ENDLESS_LEVEL_BASE.depths matches server/depths.js scale.lv (${lvBad || 'landings 1, 5, 12, 30, 77'})`);
  // Entry parity, spelled out: the first landing and bough pay what the overworld pays on arrival.
  const d1 = L.depthGearWeights(1), c1 = L.climbGearWeights(1);
  ok(overworldTierAt(L.ENDLESS_LEVEL_BASE.depths) === 6 && L.endlessTier(L.ENDLESS_LEVEL_BASE.depths + 1) === 6 && Math.abs(heroicPlus(d1) - heroicPlus(rarityWeights('mob', 6))) <= 0.01,
    `Depths landing 1 pays like a tier-6 overworld mob (${d1.map((x) => x.toFixed(1)).join('/')})`);
  ok(overworldTierAt(L.ENDLESS_LEVEL_BASE.climb) === 7 && L.endlessTier(L.ENDLESS_LEVEL_BASE.climb + 1) === 7 && Math.abs(heroicPlus(c1) - heroicPlus(rarityWeights('mob', 7))) <= 0.01,
    `Climb bough 1 pays like a tier-7 overworld mob (${c1.map((x) => x.toFixed(1)).join('/')})`);
  // Each endless rule bites.
  const base = { weightsAt: L.endlessWeights, tierAt: L.endlessTier, wardenTierAt: L.endlessTier };
  const flags = (o) => endlessFailures({ ...base, ...o }).map((f) => f.msg).join(' | ');
  const CASES = [
    ['entry', 'the pre-ladder Depths table (a flat 4% Heroic, tier 5)', { weightsAt: () => [60, 25, 11, 4, 0], tierAt: () => 5 }, /entry/],
    ['entry', 'an early jackpot (the entry paying a tier-1 boss\'s first kill)', { weightsAt: (lv) => (lv <= 34 ? [0, 0, 56, 34, 10] : L.endlessWeights(lv)) }, /entry|less/],
    ['monotone', 'a dip one landing deep', { weightsAt: (lv) => (lv === L.ENDLESS_LEVEL_BASE.climb + 20 ? L.endlessWeights(lv - 15) : L.endlessWeights(lv)) }, /pays less/],
    ['stall', 'trash frozen for 20 levels below the cap', { weightsAt: (lv) => L.endlessWeights(lv >= 70 && lv < 95 ? 70 : lv) }, /stalls/],
    ['cap', 'trash allowed past the top standing boss', { weightsAt: (lv) => (lv > 120 ? [0, 0, 20, 60, 20] : L.endlessWeights(lv)) }, /out-pays|Warden/],
    ['warden', 'a Warden paying a lower item tier than its trash', { wardenTierAt: () => 5 }, /Warden pays a lower item tier/],
    ['warden', 'a Warden no better than the trash', { warden: [20, 20, 5, 41, 14] }, /not below its Warden/],
  ];
  for (const [rule, what, o, re] of CASES) {
    const got = flags(o);
    ok(re.test(got), `[endless: ${rule}] fails for ${what} (${got.slice(0, 120) || 'no failure'})`);
  }
  // The real rolls: trash draws the level's row and tier span; Wardens pay the level's tier exactly.
  const N = 3000;
  for (const [label, roll, lv] of [['Depths landing 1', () => L.rollDepthLoot(1, 0, 6.25), L.ENDLESS_LEVEL_BASE.depths + 1], ['Climb bough 30', () => L.rollClimbLoot(30, 0, 6.25), L.ENDLESS_LEVEL_BASE.climb + 30]]) {
    const pieces = [];
    while (pieces.length < N) pieces.push(...roll().filter(isGear));
    const want = L.endlessWeights(lv), t = L.endlessTier(lv);
    const hp = pieces.filter((it) => it.r >= 3).length / N, legs = pieces.filter((it) => it.r === 4).length / N;
    const offTier = pieces.find((it) => tierOf(it) > t || tierOf(it) < t - 1);
    ok(Math.abs(hp - heroicPlus(want)) < 0.03 && Math.abs(legs - want[4] / 100) < 0.015 && !offTier,
      `${label}: trash pays the ladder's row (Heroic+ ${(hp * 100).toFixed(1)}% vs ${(heroicPlus(want) * 100).toFixed(1)}%, Legendary ${(legs * 100).toFixed(1)}%) at tiers ${t - 1}-${t} (${offTier ? `off: ${offTier.b}` : 'clean'})`);
  }
  let wBad = null, wLow = 0, wLeg = 0;
  for (const lv of [L.ENDLESS_LEVEL_BASE.depths + 5, L.ENDLESS_LEVEL_BASE.depths + 30, L.ENDLESS_LEVEL_BASE.climb + 25]) {
    for (let i = 0; i < 1000; i++) {
      const [w] = L.rollWardenLoot(lv);
      if (tierOf(w) !== L.endlessTier(lv) && wBad === null) wBad = `${w.b} (T${tierOf(w)}) at L${lv}`;
      if (w.r < 3) wLow++; if (w.r === 4) wLeg++;
    }
  }
  ok(wBad === null && wLow === 0 && wLeg > 450 && wLeg < 750, `a Warden pays the level's item tier exactly, Heroic or better every time, Legendary about 20% (${wBad || `${(wLeg / 30).toFixed(1)}%`})`);
}

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
console.log(failures === 0 ? '\nGEARLADDER PASS' : `\nGEARLADDER FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
