// X-3 — TREASURE CHESTS GROW WITH DEPTH.
//
// One number, tier, drives a chest's loot table (server/loot.js rollChest) AND its on-screen size
// (public/js/entities.js chestGrade). This file pins the four things that can silently rot:
//   1. the Endless Depths landing→tier CURVE (incl. the every-5th T5 milestone override),
//   2. editor-anchored chests keeping their AUTHORED tier,
//   3. the five endgame zones (atlas F6) actually spawning chests at all,
//   4. the client's tier→grade mapping being total, monotonic and old-payload-safe.
//
// Every gate carries a CONTROL: a model of the unpatched behaviour that the same assertions are
// re-run against, with the run FAILING if the control passes. An assertion a flat/absent
// implementation also satisfies is not a gate, it's decoration.
// Run: node test/chests.js
import { readFileSync } from 'node:fs';
import { generateZone, worldToTile, isFloor, registerBakedLevel, clearBakedLevels } from '../shared/dungeon.js';
import { serializeDungeon } from '../shared/levelformat.js';
import { terraceCells } from '../shared/terraces.js';
import { reachable } from '../shared/reachability.js';
import { buildOneZone } from '../server/zones.js';
import { depthsChestPlan, depthsPopulation } from '../server/depths.js';

const WORLD_SEED = 810502026;
let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } return !!cond; };

// public/js/entities.js can't be imported here — it pulls THREE and, through hud.js, live DOM.
// So the tier→grade mapping is lifted out of the SHIPPING SOURCE and evaluated. That's stronger
// than a copied constant: this test reads the exact lines the browser runs, and fails loudly if
// someone renames or deletes them.
const ENTITIES_SRC = readFileSync(new URL('../public/js/entities.js', import.meta.url), 'utf8');
function grab(re, what) {
  const m = ENTITIES_SRC.match(re);
  if (!m) { console.log(`  ✗ entities.js: could not find ${what} — did the chest region get renamed?`); failures++; }
  return m ? m[0] : '';
}
const SCALE_SRC = grab(/const CHEST_GRADE_SCALE = \[[^\]]*\];/, 'CHEST_GRADE_SCALE');
const GRADE_SRC = grab(/export function chestGrade\(tier\) \{[\s\S]*?\n\}/, 'chestGrade()');
const { chestGrade, CHEST_GRADE_SCALE } = SCALE_SRC && GRADE_SRC
  // eslint-disable-next-line no-new-func
  ? new Function(`${SCALE_SRC}\n${GRADE_SRC.replace('export ', '')}\nreturn { chestGrade, CHEST_GRADE_SCALE };`)()
  : { chestGrade: () => 1, CHEST_GRADE_SCALE: [1] };
const CHEST_GRADE_COUNT = CHEST_GRADE_SCALE.length;

// Runs `body` against a fresh counter and reports how many of its assertions failed. Used to prove
// a control implementation CANNOT satisfy the gate.
function countFailures(body) {
  let n = 0;
  body((cond, msg) => { if (!cond) n++; return !!cond; });
  return n;
}

// ---------------------------------------------------------------------------------------
// 1. THE DEPTH CURVE
// ---------------------------------------------------------------------------------------
console.log('depths chest curve (landing → tier):');

// The gate, written once so the control can be run through the identical assertions.
function curveGate(plan, assert) {
  // milestones: the P7-4 cache, one hoard on every 5th landing — T5 through the teens, T6 from
  // landing 20 (owner call: deep milestones must not trail the T6 surface endgame), and T7 from
  // landing 30 (ACT IV, the same reasoning one rung up). Thirty is derived rather than round:
  // `scale.lv = 33 + N`, so landing 30 is the first milestone at or above level 60 with a margin,
  // which is where the overworld's own T7 band now sits.
  for (const N of [5, 10, 15]) {
    const p = plan(N);
    assert(p && p.tier === 5 && p.n === 1, `landing ${N} is the T5 milestone cache (1 × tier 5)`);
  }
  for (const N of [20, 25]) {
    const p = plan(N);
    assert(p && p.tier === 6 && p.n === 1, `landing ${N}'s deep milestone graduates to T6 (1 × tier 6)`);
  }
  for (const N of [30, 35, 50]) {
    const p = plan(N);
    assert(p && p.tier === 7 && p.n === 1, `landing ${N}'s deep milestone graduates to T7 (1 × tier 7)`);
  }
  // the between-milestone ramp
  for (const [N, tier] of [[1, 2], [2, 2], [3, 2], [4, 2], [6, 3], [7, 3], [9, 3], [11, 4], [14, 4], [16, 4], [19, 4], [21, 4], [37, 4]]) {
    const p = plan(N);
    assert(p && p.tier === tier, `landing ${N} spawns tier ${tier} (got ${p ? p.tier : 'NO CHESTS'})`);
  }
  // EVERY landing carries treasure — the old behaviour left 4 landings in 5 completely bare
  for (let N = 1; N <= 60; N++) {
    const p = plan(N);
    assert(p && p.n >= 1, `landing ${N} spawns at least one chest`);
  }
  // monotonic: tier never goes DOWN as you descend, ignoring the milestone spikes
  let prev = 0;
  for (let N = 1; N <= 60; N++) {
    if (N % 5 === 0) continue;
    const t = plan(N)?.tier ?? 0;
    assert(t >= prev, `landing ${N}: baseline tier must not regress (${prev} → ${t})`);
    prev = t;
  }
  // the milestone must OUT-RANK its neighbours, or it stops reading as special on screen
  for (const N of [5, 10, 20, 40]) {
    const m = plan(N)?.tier ?? 0;
    assert(m > (plan(N - 1)?.tier ?? 0) && m > (plan(N + 1)?.tier ?? 0),
      `landing ${N}'s milestone out-tiers both neighbours (${plan(N - 1)?.tier} < ${m} > ${plan(N + 1)?.tier})`);
  }
  // depth past the tier ceiling still pays: more boxes
  assert((plan(21)?.n ?? 0) > (plan(11)?.n ?? 0), 'past landing 20 the baseline pays in chest COUNT (n grows)');
}

curveGate(depthsChestPlan, ok);

// CONTROL — the unpatched spawn rule (server/zones.js before X-3): milestones only, every other
// landing bare. If the gate above passes against this, the gate is not testing anything.
const FLAT_CONTROL = (N) => (N % 5 === 0 ? { n: 1, tier: 5 } : null);
const controlFails = countFailures((assert) => curveGate(FLAT_CONTROL, assert));
ok(controlFails > 0, `PROVEN-FAIL: the flat/milestone-only control must fail the curve gate (it failed ${controlFails} assertions)`);
console.log(`  curve: ${failures === 0 ? 'all checks passed' : `${failures} failure(s)`} · control failed ${controlFails} assertions`);

// The curve must reach buildOneZone through the real depths population path, not just exist.
{
  const before = failures;
  for (const N of [1, 3, 5, 7, 12, 20]) {
    const zone = buildOneZone(`depths:${N}`, WORLD_SEED, depthsPopulation(`depths:${N}`, WORLD_SEED));
    const want = depthsChestPlan(N);
    ok(zone.chests.length === want.n, `depths:${N} builds ${want.n} chest(s) (got ${zone.chests.length})`);
    ok(zone.chests.every((c) => c.tier === want.tier), `depths:${N} chests all carry tier ${want.tier}`);
  }
  // A shard suffix must not change the plan — the curve keys on the landing, not the instance.
  const shard = buildOneZone('depths:12#3', WORLD_SEED, depthsPopulation('depths:12#3', WORLD_SEED));
  ok(shard.chests.length === depthsChestPlan(12).n && shard.chests.every((c) => c.tier === depthsChestPlan(12).tier),
    'a depths SHARD (depths:12#3) gets the same plan as its canonical landing');
  console.log(`  built landings: ${failures === before ? 'all checks passed' : `${failures - before} failure(s)`}`);
}

// ---------------------------------------------------------------------------------------
// 2. ATLAS F6 — the five endgame zones that used to spawn nothing
// ---------------------------------------------------------------------------------------
console.log('atlas F6 — chests in the endgame zones:');
{
  const before = failures;
  const F6 = ['elderwood4', 'elderwood5', 'stonebough', 'scarp', 'aerie'];
  for (const zoneId of F6) {
    const zone = buildOneZone(zoneId, WORLD_SEED);
    // PROVEN-FAIL: on unpatched main these five have no CHEST_PLAN row and aren't depths ids, so
    // cp resolves null and this length is exactly 0. The assertion below is the whole point.
    ok(zone.chests.length > 0, `${zoneId} spawns at least one chest (unpatched: 0)`);
    ok(zone.chests.every((c) => c.tier === 6), `${zoneId} chests carry the T6 ceiling (the hardest zones pay the most)`);
    // and they must land on real floor, not in a wall
    ok(zone.chests.every((c) => Number.isFinite(c.x) && Number.isFinite(c.z)), `${zoneId} chest positions are finite`);
  }

  // A chest in a hole is worse than no chest. Two checks:
  //   - HARD: every chest sits on real floor geometry (what randomFloorWorld promises).
  //   - HARD (W12-D): every chest is walk-reachable from the spawn. This assertion used to
  //     read "at most 20%", because the Crownreach (elderwood4) carries a ~6% floor pocket the
  //     walking BFS can't enter and X-3 could only measure it, not fix it — it swallowed
  //     chests, acorns, forage nodes and enemies on every seed. W12-D closed it in the
  //     PLACEMENT path (zones.js reachableFloorWorld: reject any pick outside the shared
  //     reachability BFS), so the tolerance is gone and the target is zero. Pre-fix this same
  //     loop measured 3-6 stranded chests here, and 31 stranded objects across all zones × 5
  //     seeds; both are 0 now.
  {
    let placed = 0; let stranded = 0;
    for (const seed of [WORLD_SEED, 12345, 7, 42, 999]) {
      for (const zoneId of F6) {
        const zone = buildOneZone(zoneId, seed);
        const d = zone.dungeon;
        const { seenTiles } = reachable(d);
        for (const c of zone.chests) {
          const t = worldToTile(c.x, c.z);
          ok(isFloor(d, t.tx, t.ty), `${zoneId} (seed ${seed}): chest at tile (${t.tx},${t.ty}) sits on floor, not inside a wall`);
          placed++;
          let walkable = terraceCells(d).has(t.ty * d.W + t.tx);
          for (let dy = -2; dy <= 2 && !walkable; dy++) {
            for (let dx = -2; dx <= 2 && !walkable; dx++) {
              const nx = t.tx + dx; const ny = t.ty + dy;
              if (nx >= 0 && ny >= 0 && nx < d.W && ny < d.H && seenTiles[ny * d.W + nx]) walkable = true;
            }
          }
          if (!walkable) stranded++;
        }
      }
    }
    ok(placed > 0 && stranded === 0,
      `NO endgame chest is stranded outside the walking BFS (${stranded}/${placed}) — pre-W12-D this loop found 3-6`);
    console.log(`  (placement: ${placed} chests over 5 seeds, ${stranded} outside the walking BFS)`);
  }
  // The reward curve peaks where difficulty peaks: nothing above the Sunless Root may pay LESS
  // than the Sunless Root does.
  const floor = buildOneZone('sunlessroot', WORLD_SEED).chests[0]?.tier ?? 0;
  for (const zoneId of F6) {
    const t = buildOneZone(zoneId, WORLD_SEED).chests[0]?.tier ?? 0;
    // The band, not a ranking: these five WERE the hardest zones in the world when this loop was
    // written, and Act IV's Shade now sits above them. The invariant is unchanged and was never
    // about being the top (it is "nothing above the Sunless Root pays less than it does"), so the
    // message says which zones these are rather than re-claiming a crown they no longer wear.
    ok(t >= floor && t > 0, `${zoneId} (the L38-45 band) pays at least the Sunless Root's tier ${floor} (got ${t || 'NO CHESTS'})`);
  }
  // T6 must be a REAL tier, not one that silently degrades — loot.js has to have the row.
  const { rollChest } = await import('../server/loot.js');
  const t6 = rollChest(6); const t5 = rollChest(5);
  ok(t6 && Array.isArray(t6.items) && t6.items.length > 0, 'rollChest(6) returns items (T6 is a live loot row, not a clamp artefact)');
  ok(t6.acorns > 0 && t5.acorns > 0, 'rollChest returns acorns at both T5 and T6');
  // …and the same pair for T7 (act-scaling §3.3). This is the test that caught the T5 clamp bug, so
  // it is duplicated for every new rung in the SAME commit that adds the rung. The T7 check is
  // sharper than the T6 one: it also reads the BASES tier of what actually dropped, because the
  // original bug was not "no items" but "T6 items from a T7 chest" — a row that is live and a row
  // that pays its own tier are two different claims and only the second one catches a clamp.
  const { BASES } = await import('../shared/items.js');
  const t7 = rollChest(7);
  ok(t7 && Array.isArray(t7.items) && t7.items.length > 0, 'rollChest(7) returns items (T7 is a live loot row, not a clamp artefact)');
  ok(t7.acorns > 0, 'rollChest returns acorns at T7');
  let sawT7 = false;
  for (let i = 0; i < 200; i++) for (const it of rollChest(7).items) if ((BASES[it.b]?.tier ?? 0) === 7) sawT7 = true;
  ok(sawT7, 'a T7 chest actually pays T7 gear (not T6 loot behind a surviving min(6) clamp)');
  console.log(`  F6 zones: ${failures === before ? 'all checks passed' : `${failures - before} failure(s)`}`);
}

// ---------------------------------------------------------------------------------------
// 3. EDITOR-ANCHORED CHESTS KEEP THEIR AUTHORED TIER
// ---------------------------------------------------------------------------------------
console.log('editor-anchored chests:');
{
  const before = failures;
  clearBakedLevels();

  // The meadow is a tier-1 zone. Author a tier-5 chest into it: the level's word wins.
  const base = generateZone('meadow', WORLD_SEED);
  base.pois = base.pois || {};
  const at = { tx: base.spawn.tx + 6, ty: base.spawn.ty };
  const at2 = { tx: base.spawn.tx + 8, ty: base.spawn.ty };
  base.pois.spawns = [
    { id: 'c1', kind: 'chest', type: 'chest', tx: at.tx, ty: at.ty, tier: 5 },
    { id: 'c2', kind: 'chest', type: 'chest', tx: at2.tx, ty: at2.ty }, // no tier → inherits the zone's
  ];
  registerBakedLevel('meadow', serializeDungeon(base));
  const zone = buildOneZone('meadow', WORLD_SEED);

  const authored = zone.chests.find((c) => { const t = worldToTile(c.x, c.z); return t.tx === at.tx && t.ty === at.ty; });
  ok(!!authored, 'the authored chest spawns at its authored tile');
  ok(authored && authored.tier === 5, `the authored tier-5 chest KEEPS tier 5 in a tier-1 zone (got ${authored && authored.tier})`);
  ok(authored && chestGrade(authored.tier) === 3, 'and therefore renders at the hoard grade, not the meadow cache grade');

  const inherited = zone.chests.find((c) => { const t = worldToTile(c.x, c.z); return t.tx === at2.tx && t.ty === at2.ty; });
  ok(inherited && inherited.tier === 1, `an UNTIERED anchor inherits the zone's tier 1 (got ${inherited && inherited.tier})`);

  // Anchors consume the random budget rather than adding on top (the WP-3D precedent).
  // ZONE REORDER re-baseline: the meadow's plan went 2 → 3 chests (its band widened to L1-5 and
  // it is the only combat ground below L4). Two anchors + one scattered = 3, NOT 5 — which is
  // the invariant this line has always been about. Stated as "anchors + remainder" rather than
  // as a bare literal, so the next count change reads as a count change instead of a mystery.
  const ANCHORED = 2;
  ok(zone.chests.length === 3,
    `the meadow's plan of 3 is filled by ${ANCHORED} anchors + 1 scattered, not doubled to ${3 + ANCHORED} (got ${zone.chests.length})`);
  ok(zone.chests.filter((c) => { const t = worldToTile(c.x, c.z); return (t.tx === at.tx && t.ty === at.ty) || (t.tx === at2.tx && t.ty === at2.ty); }).length === ANCHORED,
    'both authored anchors are present among them (the remainder is the scattered one, not a third anchor)');

  clearBakedLevels();
  console.log(`  anchors: ${failures === before ? 'all checks passed' : `${failures - before} failure(s)`}`);
}

// ---------------------------------------------------------------------------------------
// 4. THE CLIENT MAPPING — tier → visual grade
// ---------------------------------------------------------------------------------------
console.log('client tier → grade mapping:');
{
  const before = failures;
  function gradeGate(fn, assert) {
    assert(fn(1) === 0, 'T1 → grade 0 (cache)');
    assert(fn(2) === 1 && fn(3) === 1, 'T2-3 → grade 1 (chest — today\'s look)');
    assert(fn(4) === 2, 'T4 → grade 2 (trove)');
    assert(fn(5) === 3 && fn(6) === 3, 'T5-6 → grade 3 (hoard)');
    // total: every grade is reachable, so all four silhouettes actually ship
    const seen = new Set([1, 2, 3, 4, 5, 6].map(fn));
    assert(seen.size === CHEST_GRADE_COUNT, `all ${CHEST_GRADE_COUNT} grades are reachable from live tiers (saw ${seen.size})`);
    // monotonic: a richer chest is never a smaller box
    for (let t = 2; t <= 8; t++) assert(fn(t) >= fn(t - 1), `grade is monotonic in tier at T${t}`);
    // OLD SERVER / OLD PAYLOAD: a missing tier must degrade to today's chest, never crash
    for (const bad of [undefined, null, NaN, 'nonsense', {}]) {
      let g; let threw = false;
      try { g = fn(bad); } catch { threw = true; }
      assert(!threw && g === 1, `tier ${String(bad)} degrades to grade 1 without throwing (got ${threw ? 'THROW' : g})`);
    }
    // a nonsense-high tier clamps to the top grade rather than indexing off the end
    assert(fn(99) === CHEST_GRADE_COUNT - 1, 'an out-of-range high tier clamps to the top grade');
  }
  gradeGate(chestGrade, ok);

  // CONTROL — the unpatched client: every chest is the same box regardless of tier.
  const UNIFORM_CONTROL = () => 1;
  const gradeControlFails = countFailures((assert) => gradeGate(UNIFORM_CONTROL, assert));
  ok(gradeControlFails > 0, `PROVEN-FAIL: the uniform-chest control must fail the grade gate (it failed ${gradeControlFails} assertions)`);

  // SIZE, not just dressing: the grades must be a strictly growing ladder, or "bigger = better"
  // is a lie and the whole feature is decoration.
  ok(CHEST_GRADE_COUNT === 4, `four grades ship (got ${CHEST_GRADE_COUNT})`);
  for (let i = 1; i < CHEST_GRADE_SCALE.length; i++) {
    ok(CHEST_GRADE_SCALE[i] > CHEST_GRADE_SCALE[i - 1], `grade ${i} is strictly bigger than grade ${i - 1}`);
  }
  ok(CHEST_GRADE_SCALE[0] < 1 && CHEST_GRADE_SCALE[1] === 1,
    'grade 1 stays at today\'s exact size (scale 1) — the baseline chest is unchanged, the cache shrinks below it');
  ok(CHEST_GRADE_SCALE[3] / CHEST_GRADE_SCALE[0] >= 2,
    `a hoard is at least twice a cache (${CHEST_GRADE_SCALE[3]} vs ${CHEST_GRADE_SCALE[0]}) — readable from across a room`);

  // And the mesh builder must actually APPLY it (a scale table nothing reads is worse than none).
  const meshSrc = grab(/export function createChestMesh\(tier\) \{[\s\S]*?\n\}/, 'createChestMesh()');
  ok(/const grade = chestGrade\(tier\)/.test(meshSrc), 'createChestMesh derives its grade from chestGrade(tier)');
  ok(/scale\.setScalar\(CHEST_GRADE_SCALE\[grade\]\)/.test(meshSrc), 'createChestMesh applies CHEST_GRADE_SCALE[grade] to the group');
  // REGRESSION (caught during X-3 development): dropping this line while restructuring the mesh
  // leaves setChestOpen() a no-op — every chest in the game stays visually shut forever, on all
  // four grades, with nothing else looking wrong. Cheap line, expensive bug.
  ok(/g\.userData\.lid = lidPivot/.test(meshSrc), 'createChestMesh publishes userData.lid so setChestOpen still has a hinge to swing');
  ok(/userData\.lid/.test(ENTITIES_SRC.match(/export function setChestOpen[\s\S]*?\n\}/)?.[0] || ''), 'setChestOpen reads userData.lid');
  ok(/spawnChest[\s\S]{0,200}createChestMesh\(c\.tier\)/.test(ENTITIES_SRC), 'spawnChest feeds the server tier straight into createChestMesh');
  console.log(`  grades: ${failures === before ? 'all checks passed' : `${failures - before} failure(s)`}`);
}

console.log(failures === 0 ? 'CHESTS PASS' : `CHESTS FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
