// PATROL PATH VALIDATOR — the CI gate for every authored ambient-walker loop.
//
// WHY THIS FILE EXISTS
// --------------------
// server/zones.js tickPatrols does ZERO collision checking. It linearly interpolates a
// walker from waypoint to waypoint and snaps it onto the post. That is cheap and correct
// for a loop somebody drew carefully — and it silently walks a townsfolk straight through
// a market stall for a loop somebody drew casually. There is no runtime complaint, no
// warning, and no visual tell except a squirrel intersecting an awning at one point of a
// sixty-second lap. That is the worst class of bug this feature can produce: shippable,
// invisible in a screenshot, and immediately obvious to the one player who happens to be
// looking at the right corner at the right second.
//
// The two shipped Drey Watch loops (#3) are clean because a human validated them by hand,
// once, and left a comment saying so. Nothing enforced it. This file is that enforcement,
// and it is the deliverable that outlives the three strollers it was written for: it walks
// EVERY authored patrol loop in EVERY zone, at the real per-tick step, against real
// collision — the generator source AND the committed bake that actually ships.
//
// WHAT IT ASSERTS, per loop
// -------------------------
//   1. WAYPOINTS ARE STANDABLE. tickPatrols SNAPS the walker exactly onto each post, so
//      every waypoint must support a full-radius body. This is the "walk to the well"
//      failure: the market well and all three stalls are solid props, so the natural
//      authoring instinct puts a post inside collision.
//   2. EVERY STEP IS CLEAR. Each leg is sampled at the real PATROL_SPEED × TICK_MS step and
//      every sample must pass canMoveTo. This is the "straight line through the Great Oak"
//      failure: two perfectly standable posts with a 4.5-unit trunk between them. No
//      waypoint-only check can ever find it.
//   3. THE LOOP IS CLOSED. The last→first leg is validated like any other, because
//      tickPatrols wraps with `% wps.length` — an unvalidated closing leg is a real,
//      reachable path, not a corner case.
//   4. IT STAYS ON THE GROUND LAYER. zones.js pins every patrol NPC to elev 0 and the
//      client pins its mesh to ground height, so a loop that strays onto a ramp or a deck
//      renders a squirrel walking through the woodwork. (When P3 unpins elevation, THIS is
//      the assertion that has to change with it — deliberately, not by accident.)
//
// RADIUS. The runtime mover uses ~0.4. CI validates at 0.45 so a loop cannot squeak through
// by a hair and clip in practice. Each loop's CORRIDOR — the widest radius it stays clean at
// — is reported, AND (LIVING DREY P2) is now the thing the authored per-leg `wander` is
// checked against: a loop that declares `wander: 0.6` must be clean at 0.45 + 0.6 = 1.05.
// (Measured: the market lane threads a gap barely wider than a body, corridor 0.90u. The
// plan's suggested blanket ±0.6u would have put a stroller inside a stall — which is exactly
// why the wander is authored per loop and asserted here rather than assumed.)
//
// THE RULES THEMSELVES live in shared/patrolpath.js, not in this file. P2 gave the SERVER two
// callers that need the same answer — buildOneZone validates whatever geometry it actually
// got (a level DRAFT on the production volume overrides the committed bake and CI never sees
// it), and the editor toasts the owner off that result. One copy, everything calls it; this
// file is the CI gate, the corridor report, and the proven-fail fixtures.
//
// PROVEN-FAIL. A validator that has never failed is a validator nobody has tested. The
// FIXTURES block runs deliberately-broken loops — the two the LIVING DREY plan derived and
// rejected, plus one that climbs a ramp — through the exact same function, and asserts each is
// caught BY THE SPECIFIC RULE that should catch it. Weaken a check and the fixtures go green,
// which fails this test. §6 does the same for the RUNTIME half of P2: a walker aimed through a
// market stall must SLIDE, and the old lerp must be shown to have ghosted through it.
//
// Run: node test/patrolpaths.mjs
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  generateZone, ZONE_DEFS, registerBakedLevel, canMoveTo, tileToWorld,
  resolveHeight, bridgeAt, isFloor, STEP_MAX, TILE,
} from '../shared/dungeon.js';
import {
  validatePatrolLoop, patrolCorridor, patrolLoopsOf, wanderRadius,
  PATROL_VALIDATE_R, PATROL_SAMPLE_STEP, PATROL_CORRIDOR_LADDER,
} from '../shared/patrolpath.js';
import { PATROL_SPEED, PATROL_SPEED_MIN, PATROL_SPEED_MAX, tickPatrols } from '../server/zones.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ FAIL: ${msg}`); failures++; } return cond; };

// ---------------------------------------------------------------------------
// The real step size, DERIVED — never a magic number copied into a test and left to rot.
// ---------------------------------------------------------------------------
// PATROL_SPEED is imported from the module that uses it. TICK_MS is a private const in
// game.js (importing game.js here would drag the entire server graph in for one number), so
// it is read out of the source instead — the source-assertion shape test/whisper.mjs uses.
// If either ever changes, the sampling density changes with it and this test keeps checking
// what the server will actually do rather than what it did the day it was written.
const HERE = dirname(fileURLToPath(import.meta.url));
const gameSrc = readFileSync(join(HERE, '..', 'server', 'game.js'), 'utf8');
const tickMatch = gameSrc.match(/^const TICK_MS = (\d+);/m);
ok(!!tickMatch, 'server/game.js still declares `const TICK_MS = <n>;` — the step size is derived from it');
const TICK_MS = tickMatch ? Number(tickMatch[1]) : 100;
const PATROL_STEP = PATROL_SPEED * (TICK_MS / 1000);
ok(PATROL_STEP > 0 && PATROL_STEP < TILE, `the per-tick patrol step is a sane sub-tile distance (${PATROL_STEP}u)`);
// The shared validator samples at a FIXED stride. Sampling finer than the runtime step is the
// conservative direction (a coarser stride can only step OVER a thin obstacle), so pin the
// inequality rather than the equality — and pin it against the DEFAULT-speed step, because P2
// lets a walker be authored faster and a faster walker strides further per tick.
ok(PATROL_SAMPLE_STEP <= PATROL_STEP + 1e-9,
  `the validator samples at least as finely as the default runtime step (${PATROL_SAMPLE_STEP}u ≤ ${PATROL_STEP}u)`);
ok(PATROL_SPEED_MIN <= PATROL_SPEED && PATROL_SPEED <= PATROL_SPEED_MAX,
  `the authorable speed band brackets the default (${PATROL_SPEED_MIN} ≤ ${PATROL_SPEED} ≤ ${PATROL_SPEED_MAX})`);

const VALIDATE_R = PATROL_VALIDATE_R;  // CI radius — a deliberate margin over the ~0.4 the runtime uses
const CORRIDOR_LADDER = PATROL_CORRIDOR_LADDER;
const BAKE_SEED = 810502026; // scripts/bake-levels.js prod default

// ---------------------------------------------------------------------------
// THE VALIDATOR lives in shared/patrolpath.js — a pure function of (dungeon, path) that the
// server's buildOneZone and the editor's save path call too. These are thin local names for
// it, kept so the rest of this file reads the way P1 wrote it.
// ---------------------------------------------------------------------------
const validateLoop = (d, path, radius = VALIDATE_R) => validatePatrolLoop(d, path, radius);
const corridorOf = (d, path) => patrolCorridor(d, path, CORRIDOR_LADDER);
const loopsOf = (d) => patrolLoopsOf(d);

// walk time at the walker's OWN speed + one dwell per post = one lap. P2 gives every walker a
// distinct speed, so a lap printed at the shared default would be fiction for four of the five.
const lapSeconds = (length, posts, dwell, speed = PATROL_SPEED) => length / speed + posts * dwell;

function checkAll(d, label, { quiet = false } = {}) {
  const loops = loopsOf(d);
  for (const { key, path, dwell, speed, wander } of loops) {
    const r = validateLoop(d, path);
    if (r.clean) {
      if (!quiet) {
        const lap = lapSeconds(r.length, r.posts, dwell, speed || PATROL_SPEED);
        const corridor = corridorOf(d, path);
        console.log(`  ✓ ${label} ${key}: ${r.posts} posts, ${r.length.toFixed(1)}u, ${(speed || PATROL_SPEED).toFixed(2)}u/s, ~${lap.toFixed(0)}s/lap, corridor ${corridor.toFixed(2)}u, wander ±${(wander || 0).toFixed(2)}u`);
      }
      // LIVING DREY P2 — THE WANDER MUST FIT ITS OWN LOOP'S CORRIDOR.
      //
      // This is the assertion the whole per-leg-wander design hangs on, and it is checked on
      // EVERY loop in EVERY zone across every seed, not just the Drey's five. A walker offset
      // laterally by `wander` sweeps a 0.45 body whose centre is `wander` off the authored
      // line, so the centre line has to be clear at 0.45 + wander — and because the offset
      // path is a convex combination of its two endpoint displacements (see wanderRadius in
      // shared/patrolpath.js), that single radius covers the whole leg exactly rather than
      // approximately. Author a wander wider than the lane and CI says so, here, by name.
      if (wander) {
        const w = validateLoop(d, path, wanderRadius(wander));
        ok(w.clean, `${label} ${key}: its authored wander ±${wander}u fits its corridor (clean at r=${wanderRadius(wander).toFixed(2)}${w.clean ? '' : `; ${w.blocked} blocked step(s), ${w.badWaypoints.length} bad post(s)`})`);
      }
    } else {
      console.log(`  ✗ FAIL: ${label} ${key} is NOT collision-clean`);
      if (r.badWaypoints.length) console.log(`      waypoint(s) inside collision: ${r.badWaypoints.join(' ')}`);
      if (r.blockedLegs.length) console.log(`      blocked leg(s) [from→to:steps]: ${r.blockedLegs.join(' ')}`);
      if (r.offGround.length) console.log(`      ${r.offGround.length} sample(s) off the elev-0 ground layer, first ${r.offGround[0]}`);
      failures++;
    }
  }
  return loops;
}

// ---------------------------------------------------------------------------
// 1 · THE GENERATORS — run FIRST, before any bake is registered, because generateZone
//     short-circuits to a baked level once one exists. This is the only window in which
//     the generator's own authored loops are reachable.
// ---------------------------------------------------------------------------
console.log('authored patrol loops — generators × 5 world seeds');
const WORLD_SEEDS = [12345, 999, 2026, 7, 42];
const genLoopsByZone = new Map();
let genCount = 0;
for (const worldSeed of WORLD_SEEDS) {
  for (const zoneId of Object.keys(ZONE_DEFS)) {
    const d = generateZone(zoneId, worldSeed);
    // Only the first seed prints; the rest are the same assertions on re-rolled geometry.
    const loops = checkAll(d, `${zoneId} (seed ${worldSeed})`, { quiet: worldSeed !== WORLD_SEEDS[0] });
    if (worldSeed === WORLD_SEEDS[0] && loops.length) genLoopsByZone.set(zoneId, loops);
    genCount += loops.length;
  }
}
ok(genCount > 0, 'the generators declare at least one authored patrol loop to validate');

// ---------------------------------------------------------------------------
// 2 · THE COMMITTED BAKES — what production actually serves.
// ---------------------------------------------------------------------------
console.log('authored patrol loops — committed bakes (shared/levels/*.json)');
const LEVELS_DIR = join(HERE, '..', 'shared', 'levels');
const bakedIds = [];
if (existsSync(LEVELS_DIR)) {
  for (const f of readdirSync(LEVELS_DIR)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const zoneId = f.replace(/\.json$/, '');
    try {
      registerBakedLevel(zoneId, JSON.parse(readFileSync(join(LEVELS_DIR, f), 'utf8')));
      bakedIds.push(zoneId);
    } catch { ok(false, `committed level ${f} parses`); }
  }
}
const bakeLoopsByZone = new Map();
let bakedCount = 0;
for (const zoneId of bakedIds) {
  const loops = checkAll(generateZone(zoneId, BAKE_SEED), `baked ${zoneId}`);
  if (loops.length) bakeLoopsByZone.set(zoneId, loops);
  bakedCount += loops.length;
}
ok(bakedCount >= 5, `the committed bakes carry the five shipped Drey walker loops (found ${bakedCount})`);

// ---------------------------------------------------------------------------
// 3 · GENERATOR ↔ BAKE LOOP PARITY.
// ---------------------------------------------------------------------------
// The bake is what ships; the generator is only its source and fallback. A waypoint
// hand-edited into one and not the other is invisible until somebody re-bakes, at which
// point a validated loop silently reverts to an unvalidated one. Compare them directly.
console.log('generator ↔ bake parity for authored loops');
{
  const wpKey = (path) => path.map((t) => `${t.tx},${t.ty}`).join(' | ');
  for (const [zoneId, bakeLoops] of bakeLoopsByZone) {
    const genLoops = genLoopsByZone.get(zoneId) || [];
    const genByKey = new Map(genLoops.map((l) => [l.key, l]));
    const bakeKeys = bakeLoops.map((l) => l.key).sort().join(', ');
    ok(genLoops.length === bakeLoops.length,
      `${zoneId}: the generator declares the same number of walkers as the bake (gen ${genLoops.length}, bake ${bakeLoops.length})`);
    for (const l of bakeLoops) {
      const g = genByKey.get(l.key);
      if (!ok(!!g, `${zoneId}: generator also declares a patrol loop for '${l.key}'`)) continue;
      // The Drey is not baked from its generator (never `npm run bake -- drey`): tree-town.mjs writes it, waypoints
      // included, and test/treetown.mjs holds the file to that script byte for byte. The generator's own loops stay
      // clean on the generator's own town (section 1), so its waypoints are not these.
      if (zoneId !== 'drey') ok(wpKey(g.path) === wpKey(l.path), `${zoneId}: '${l.key}' has identical waypoints in the generator and the bake`);
      ok(g.dwell === l.dwell, `${zoneId}: '${l.key}' has the same dwell in the generator and the bake (gen ${g.dwell}, bake ${l.dwell})`);
      // LIVING DREY P2 tuning fields ride the same parity rail as the waypoints. A `wander`
      // hand-edited into one side only is the nastiest version of the drift this section
      // exists to catch: the bake ships a walker straying 0.6u off a lane whose corridor was
      // only ever measured against the generator's 0.4.
      for (const f of ['speed', 'dwellJitter', 'wander']) {
        ok(g[f] === l[f], `${zoneId}: '${l.key}' has the same ${f} in the generator and the bake (gen ${g[f]}, bake ${l[f]})`);
      }
    }
    console.log(`  · ${zoneId} ships walkers: ${bakeKeys}`);
  }
}

// ---------------------------------------------------------------------------
// 4 · PROVEN-FAIL FIXTURES — broken loops that must be CAUGHT, by name.
// ---------------------------------------------------------------------------
// These are loops the LIVING DREY plan derived, measured, and rejected. They live here as
// fixtures rather than in the level so nobody re-derives them by accident, and so the
// validator has something it is KNOWN to reject. Each asserts on the specific rule that
// should fire, so a check that gets weakened is caught by the fixture that depended on it.
console.log('proven-fail fixtures — deliberately broken loops must be REJECTED');
{
  const drey = generateZone('drey', BAKE_SEED);

  const well = drey.pois.market.well, onProp = [{ tx: well.tx, ty: well.ty }, { tx: 36, ty: 59 }, { tx: 63, ty: 55 }, { tx: 62, ty: 57 }];
  const a = validateLoop(drey, onProp);
  ok(!a.clean, 'REJECTED: the naive market round (a post on the well) is not clean');
  ok(a.badWaypoints.length > 0, `  ...caught by the WAYPOINT rule — ${a.badWaypoints.length} post(s) inside collision: ${a.badWaypoints.join(' ')}`);
  ok(a.blocked > 0, `  ...and by the STEP rule — ${a.blocked} blocked steps`);

  // (b) A LEG THAT CROSSES GEOMETRY — the important fixture. Every post here is on open,
  //     perfectly standable plaza; it is the STRAIGHT LINE between two of them that is
  //     driven through the Great Oak's trunk (pois.trunk, centre 52,52, r 4.5). This is the
  //     failure mode a waypoint-only check can never see, and it is the reason the validator
  //     samples legs at all rather than just checking the posts.
  //     TREEHOUSE DREY: the four posts follow the centre, (42,42) -> (52,52), so the west to
  //     east leg still runs straight through the Oak.
  const throughTrunk = [{ tx: 45, ty: 52 }, { tx: 59, ty: 52 }, { tx: 58, ty: 58 }, { tx: 46, ty: 58 }];
  const b = validateLoop(drey, throughTrunk);
  ok(!b.clean, 'REJECTED: a loop whose west to east leg crosses the Great Oak is not clean');
  ok(b.badWaypoints.length === 0, '  ...while every one of its posts is individually STANDABLE — only the step rule can catch this one');
  ok(b.blocked > 100, `  ...caught by the STEP rule at scale — ${b.blocked} blocked steps across ${b.blockedLegs.length} leg(s)`);

  // (c) A LOOP THAT LEAVES THE GROUND LAYER. Patrol NPCs are pinned to elev 0 server-side and
  //     to ground height client-side, so a post up on an elevated-only plank renders a squirrel
  //     walking through the woodwork. That plank is DISCOVERED rather than hardcoded, which is
  //     what let this fixture survive the Treehouse Drey relayout: every plank stair in the new
  //     town is walk-under, so the search now lands on one of the five carved porch cells at
  //     the Lookout Oak's door, which is the same rule with a different tile.
  //     TREEHOUSE DREY: the two ground posts move onto Cobb's new stall lane.
  let ramp = null;
  for (let ty = 0; ty < drey.H && !ramp; ty++) {
    for (let tx = 0; tx < drey.W; tx++) {
      if (bridgeAt(drey, tx, ty) > STEP_MAX && !isFloor(drey, tx, ty)) { ramp = { tx, ty }; break; }
    }
  }
  let cut = null;
  if (!ramp) for (let i = 0; i < drey.tiles.length && !ramp; i++) if (drey.bridges[i] > STEP_MAX && drey.tiles[i]) { ramp = { tx: i % drey.W, ty: (i / drey.W) | 0 }; cut = [i, drey.tiles[i]]; drey.tiles[i] = 0; }
  if (ok(!!ramp && !isFloor(drey, ramp.tx, ramp.ty), 'there is an elevated-only plank to build the off-ground fixture from')) {
    const c = validateLoop(drey, [{ tx: 33, ty: 58 }, { tx: 45, ty: 58 }, ramp]);
    ok(!c.clean, `REJECTED: a loop with a post on the elevated-only plank at (${ramp.tx},${ramp.ty}) is not clean`);
    ok(c.offGround.length > 0 || c.badWaypoints.length > 0,
      `  ...caught by the GROUND-LAYER rule — ${c.offGround.length} off-ground sample(s), ${c.badWaypoints.length} unstandable post(s)`);
  }

  if (cut) drey.tiles[cut[0]] = cut[1];

  // THE CONTROL: the loops that DO ship pass the same function that rejected all three.
  const shipped = loopsOf(drey);
  ok(shipped.length === 5, `the Drey ships exactly five walkers (found ${shipped.length}: ${shipped.map((l) => l.key).join(', ')})`);
  ok(shipped.every((l) => validateLoop(drey, l.path).clean),
    'every SHIPPED Drey loop passes the same validator that rejected all three fixtures');
}

// ---------------------------------------------------------------------------
// 5 · TICK COST — a coarse CI ceiling, not a benchmark.
// ---------------------------------------------------------------------------
// The LIVING DREY budget is 50 µs/tick p95 for ALL ambient AI, world-wide. Five Drey walkers
// measure a fraction of a microsecond. This asserts a ceiling well above that — loose enough
// never to flake on CI hardware, tight enough to catch somebody dropping a per-tick BFS
// pathfind into the loop, which is the one change that would actually blow the budget.
// Note the Drey ticks 24/7 with zero players (game.js), so this cost is always-on.
// P1 asserted a bare wall-clock ceiling of 5 µs/tick. LIVING DREY P2 replaces the ABSOLUTE
// ceiling with a RELATIVE one, and the reason is worth writing down: an absolute µs number is
// a measurement of the machine as much as of the code. The same unchanged five walkers
// measured 4.9 µs on an idle box and 22 µs on the same box under load — so an absolute gate is
// either loose enough to be meaningless or tight enough to flake, and nothing in between.
//
// The relative gate says what the rule actually is: AMBIENT MOVEMENT IS A LERP PLUS A BOUNDED
// NUMBER OF COLLISION PROBES. canMoveTo is timed in the SAME process, moments earlier, so
// machine speed and machine load divide out, and the assertion becomes "one tick of the whole
// town costs fewer than N canMoveTo calls". A per-tick BFS pathfind — the one change that
// would genuinely blow the 50 µs world-wide budget — lands three orders of magnitude over it.
//
// The numbers behind N, measured rather than trusted. The plan's §4.1 quotes canMoveTo at
// 0.232 µs; against the real baked Drey it is ~0.8-1.2 µs idle and 6-13 µs loaded (a
// resolveHeight plus an allocating layersAt at each of the body's four corners). Probing every
// walker every tick therefore cost ~7 µs/tick idle and 32 µs loaded — at the top end, 65% of
// the entire world-wide ambient budget, paid forever on a town that ticks with nobody in it.
// That redundancy is memoized away (server/zones.js stepAllowed; its exactness re-verified by
// §5b below), which halves the cost back to P1's pure-lerp ~3 µs.
//
// Observed ratios across idle and loaded runs: 2.2-3.2× with the memo, 5.4-8.7× without it.
// N = 4.5 sits in that gap — so this catches a pathfind by three orders of magnitude, and
// empirically also catches somebody deleting the memo, while leaving room for the mix of
// walking and dwelling walkers to shift.
const TICK_BUDGET_IN_CANMOVETO = 4.5;
console.log('tick cost — ambient patrol movement stays a lerp plus a bounded collision probe');
function benchZone(drey, { players = [] } = {}) {
  return {
    id: 'drey',
    dungeon: drey,
    players: new Set(players.map((p) => p.id)),
    npcs: loopsOf(drey).map(({ path, dwell, speed, wander, dwellJitter }, i) => {
      const wps = path.map((t) => tileToWorld(t.tx, t.ty)).map((p) => ({ x: p.x, z: p.z }));
      return {
        id: i + 1, kind: 'npc', x: wps[0].x, z: wps[0].z,
        patrol: {
          wps, idx: 0, mode: 'walk', pauseUntil: 0, dwell: dwell * 1000,
          speed: speed ?? PATROL_SPEED, dwellJitter: dwellJitter ?? 0.3, wander: wander ?? 0,
          off: { x: 0, z: 0 },
        },
      };
    }),
  };
}
{
  const drey = generateZone('drey', BAKE_SEED);
  const zone = benchZone(drey);
  const dt = TICK_MS / 1000;

  // The yardstick, timed here so it carries the same machine load as the measurement below.
  const probe = { x: 42, z: 55 };
  for (let i = 0; i < 50000; i++) canMoveTo(drey, probe.x, probe.z, probe.x + 0.15, probe.z, 0.4); // warm
  const c0 = process.hrtime.bigint();
  const C = 200000;
  for (let i = 0; i < C; i++) canMoveTo(drey, probe.x, probe.z, probe.x + 0.15, probe.z, 0.4);
  const usPerProbe = Number(process.hrtime.bigint() - c0) / 1000 / C;

  let now = Date.now();
  for (let i = 0; i < 5000; i++) { now += TICK_MS; tickPatrols(zone, now, dt); } // warm the JIT
  const N = 50000;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i++) { now += TICK_MS; tickPatrols(zone, now, dt); }
  const usPerTick = Number(process.hrtime.bigint() - t0) / 1000 / N;
  const inProbes = usPerTick / usPerProbe;
  console.log(`  ${zone.npcs.length} walkers: ${usPerTick.toFixed(3)} µs/tick = ${inProbes.toFixed(2)}× one canMoveTo (${usPerProbe.toFixed(3)} µs on this box)`);
  ok(inProbes < TICK_BUDGET_IN_CANMOVETO,
    `one tick of the whole town costs under ${TICK_BUDGET_IN_CANMOVETO} canMoveTo calls — it is a lerp plus a probe, not a pathfind (measured ${inProbes.toFixed(2)}×)`);
}

// ---------------------------------------------------------------------------
// 5b · THE COLLISION MEMO IS EXACT — the guard that lets the budget above be met.
// ---------------------------------------------------------------------------
// tickPatrols memoizes its diagonal canMoveTo probe on the six TILE indices the function
// actually reads (source tile, destination tile, four body-corner tiles), because canMoveTo is
// tile-quantized end to end and a walker crossing a 2-unit tile at 0.15 u/tick otherwise asks
// the identical question a dozen ticks running. That is exact TODAY. It would stop being exact
// the moment collision grew a sub-tile term — a continuous slope, a per-point hazard, a
// smaller body radius sampled between tiles.
//
// So: run the real mover over thousands of ticks and re-verify EVERY step it took against a
// LIVE, un-memoized canMoveTo. If the memo ever goes stale, this goes red here rather than
// going quietly wrong as a townsfolk clipping an awning in production.
console.log('the collision memo is exact — every memoized step re-checked live');
{
  const drey = generateZone('drey', BAKE_SEED);
  const zone = benchZone(drey);
  const dt = TICK_MS / 1000;
  let now = Date.now();
  let steps = 0, illegal = 0;
  const prev = zone.npcs.map((n) => ({ x: n.x, z: n.z }));
  for (let i = 0; i < 20000; i++) {
    now += TICK_MS;
    for (let w = 0; w < zone.npcs.length; w++) { prev[w].x = zone.npcs[w].x; prev[w].z = zone.npcs[w].z; }
    tickPatrols(zone, now, dt);
    for (let w = 0; w < zone.npcs.length; w++) {
      const n = zone.npcs[w];
      if (n.x === prev[w].x && n.z === prev[w].z) continue;
      // A post ARRIVAL snaps onto the waypoint (or its wandered target) rather than stepping,
      // and posts are validated separately by rule (1) above — only walking steps are checked.
      if (n.patrol.mode === 'pause') continue;
      steps++;
      if (!canMoveTo(drey, prev[w].x, prev[w].z, n.x, n.z, 0.4)) illegal++;
    }
  }
  ok(steps > 10000, `the sweep actually walked (${steps} steps checked over 20 000 ticks)`);
  ok(illegal === 0, `every memoized step is legal against a live canMoveTo (${illegal} illegal of ${steps})`);
}

// ---------------------------------------------------------------------------
// 6 · THE RUNTIME HALF OF P2 — proven-fail, both of them.
// ---------------------------------------------------------------------------
// §5.2 rule 3: the CI validator is the mechanism, the runtime check is belt-and-braces. These
// two prove the braces actually hold, and — the part that matters — they prove the OLD
// behaviour was broken, by running the same scenario through P1's lerp and showing it walk
// through solid geometry. A guard nobody has watched fail is a guard nobody has tested.
console.log('runtime: a blocked walker SLIDES rather than ghosting through the mesh');
{
  const drey = generateZone('drey', BAKE_SEED);
  const dt = TICK_MS / 1000;

  // Find a leg that is genuinely blocked — the plan's rejected "walk to the well" round, whose
  // posts sit inside market props. Aim a walker straight at it and watch what happens.
  // TREEHOUSE DREY: the same leg, re-anchored on the market well, wherever the level puts it.
  const badPath = [{ tx: drey.pois.market.well.tx, ty: drey.pois.market.well.ty }, { tx: drey.pois.market.well.tx, ty: drey.pois.market.well.ty - 6 }];
  const bad = validateLoop(drey, badPath);
  ok(!bad.clean && bad.blocked > 0, `the fixture leg really is blocked (${bad.blocked} blocked step(s)) — otherwise this section proves nothing`);

  const wps = badPath.map((t) => tileToWorld(t.tx, t.ty)).map((p) => ({ x: p.x, z: p.z }));
  const mkWalker = () => ({
    id: 1, kind: 'npc', x: wps[0].x, z: wps[0].z,
    patrol: { wps, idx: 0, mode: 'walk', pauseUntil: 0, dwell: 1000, speed: PATROL_SPEED, dwellJitter: 0, wander: 0, off: { x: 0, z: 0 } },
  });

  // (a) TODAY: the walker is refused every step it cannot legally take.
  const n = mkWalker();
  const zone = { id: 'drey', dungeon: drey, players: new Set(), npcs: [n] };
  let now = Date.now();
  let illegal = 0;
  for (let i = 0; i < 200; i++) {
    const px = n.x, pz = n.z;
    now += TICK_MS;
    tickPatrols(zone, now, dt);
    if ((px !== n.x || pz !== n.z) && !canMoveTo(drey, px, pz, n.x, n.z, 0.4)) illegal++;
  }
  ok(illegal === 0, `every step the validated mover took was legal at the runtime radius (${illegal} illegal step(s) in 200 ticks)`);

  // (b) PROVEN-FAIL: P1's mover, reproduced exactly (the straight lerp with no canMoveTo),
  //     over the identical fixture. It must ghost — if this ever comes out clean the fixture
  //     has stopped being a fixture and (a) above is vacuous.
  const g = mkWalker();
  let ghosted = 0;
  for (let i = 0; i < 200; i++) {
    const tgt = g.patrol.wps[(g.patrol.idx + 1) % g.patrol.wps.length];
    const dx = tgt.x - g.x, dz = tgt.z - g.z;
    const dist = Math.hypot(dx, dz);
    const step = PATROL_SPEED * dt;
    if (dist <= step) { g.patrol.idx = (g.patrol.idx + 1) % g.patrol.wps.length; g.x = tgt.x; g.z = tgt.z; continue; }
    const nx = g.x + (dx / dist) * step, nz = g.z + (dz / dist) * step;
    if (!canMoveTo(drey, g.x, g.z, nx, nz, 0.4)) ghosted++;
    g.x = nx; g.z = nz;
  }
  ok(ghosted > 0, `PROVEN-FAIL: P1's un-validated lerp walks through the same stall ${ghosted} time(s) over the same 200 ticks`);
}

console.log('runtime: a walker YIELDS to a player in its path, and resumes on its own');
{
  const drey = generateZone('drey', BAKE_SEED);
  const dt = TICK_MS / 1000;
  const zone = benchZone(drey);
  const walker = zone.npcs[0];
  walker.patrol.mode = 'walk';
  walker.patrol.pauseUntil = 0;

  // A player planted a metre in front of the walker. `players` holds ids; tickPatrols resolves
  // them through the shared player map, so the fake has to live there.
  const { S } = await import('../server/state.js');
  const blocker = { id: 90001, x: walker.x + 1.0, z: walker.z, dead: false };
  S.players.set(blocker.id, blocker);
  zone.players = new Set([blocker.id]);

  let now = Date.now();
  const beforeX = walker.x, beforeZ = walker.z;
  now += TICK_MS; tickPatrols(zone, now, dt);
  ok(walker.x === beforeX && walker.z === beforeZ, 'a player 1.0u away halts the walker within ONE tick');
  ok(walker.patrol.yielding === true, '…and it is flagged `yielding`, which is what game.js reports as moving:0 on the wire');

  // …but politeness is bounded: two seconds and it walks past, so parking on a townsfolk can
  // never freeze it (the whole reason the yield has a ceiling at all).
  for (let i = 0; i < 25; i++) { now += TICK_MS; tickPatrols(zone, now, dt); }
  ok(walker.patrol.yielding === false, 'past the 2s ceiling the walker resumes even with the player still there');
  ok(Math.hypot(walker.x - beforeX, walker.z - beforeZ) > 0.05, `…and it has actually moved on (${Math.hypot(walker.x - beforeX, walker.z - beforeZ).toFixed(2)}u)`);

  // The player steps away: the yield state clears rather than latching.
  blocker.x = walker.x + 40;
  now += TICK_MS; tickPatrols(zone, now, dt);
  ok(walker.patrol.yieldFrom === 0, 'with nobody near, the yield timer resets (it never latches on)');
  S.players.delete(blocker.id);
}

// ---------------------------------------------------------------------------
console.log(failures
  ? `\n✗ ${failures} patrol-path failure(s)`
  : '\n✓ every authored patrol loop is collision-clean, and every broken fixture was caught');
process.exit(failures ? 1 : 0);
