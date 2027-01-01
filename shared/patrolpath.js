// PATROL LOOP VALIDATION — the one definition of "is this ambient-walker loop walkable".
//
// LIVING DREY P2 extracted this out of test/patrolpaths.mjs, where P1 first wrote it. The
// rules did not change; their HOME did, and for one reason: P2 gives the SERVER two callers
// that need exactly the same answer the CI gate gives —
//
//   1. buildOneZone runs it over every authored loop it spawns, so a level DRAFT saved from
//      the in-game editor (which CI never sees — it lives on the production volume, not in
//      git) is checked with the same rules on the way in, and the owner is toasted rather
//      than left with a townsfolk quietly walking through a market stall.
//   2. the per-leg lateral WANDER (§2 of the plan) has to be sized from a loop's measured
//      corridor, and the corridor is measured by this function.
//
// A second copy of these rules living in the test file would have drifted the first time
// somebody widened the runtime body radius. There is one copy, and everything calls it.
//
// It is a pure function of (dungeon, path): no zone, no runtime state, no clock. That is what
// lets CI run it over five world seeds and the server run it at zone-build time.
//
// WHAT IT ASSERTS, per loop
//   1. WAYPOINTS ARE STANDABLE. tickPatrols SNAPS the walker exactly onto each post, so every
//      waypoint must support a full-radius body. ("Walk to the well" — the well and all three
//      market stalls are solid props.)
//   2. EVERY STEP IS CLEAR. Each leg is sampled at a sub-tick step and every sample must pass
//      canMoveTo. (Two perfectly standable posts with the Great Oak's 4.5u trunk between them.
//      No waypoint-only check can ever find this one.)
//   3. THE LOOP IS CLOSED. The last→first leg is validated like any other — tickPatrols wraps
//      with `% wps.length`, so an unvalidated closing leg is a real, reachable path.
//   4. IT STAYS ON THE GROUND LAYER. zones.js pins every patrol NPC to elev 0 and the client
//      pins its mesh to ground height, so a loop straying onto a ramp or a deck renders a
//      squirrel walking through the woodwork. (When P3 unpins elevation, THIS is the assertion
//      that changes with it — deliberately, not by accident.)
import { canMoveTo, tileToWorld, resolveHeight, STEP_MAX } from './dungeon.js';

// The CI/authoring radius. The runtime mover (tickPatrols, and companions.js before it) uses
// 0.4; validating at 0.45 means a loop cannot squeak through by a hair and clip in practice.
export const PATROL_VALIDATE_R = 0.45;

// Sampling density. The real per-tick step is speed × TICK_MS/1000 — 0.15u at the default
// 1.5 u/s, and up to 0.22u for the fastest authorable walker (PATROL_SPEED_MAX 2.2). Sampling
// FINER than the runtime step is the conservative direction (a coarser stride can only step
// OVER a thin obstacle, never into one it was checked against), so this is pinned at the
// default-speed step and test/patrolpaths.mjs asserts it never drifts above it.
export const PATROL_SAMPLE_STEP = 0.15;

// The widest lateral wander any loop may authorise, independent of its corridor. A walker that
// can stray a full body-width off its line stops reading as "wandering" and starts reading as
// "lost"; the corridor is the hard rail, this is the taste rail.
export const PATROL_WANDER_MAX = 1.0;

/**
 * Validate one authored waypoint loop against real collision.
 * @param {object} d       a dungeon (generated or baked)
 * @param {Array}  path    [{tx,ty}, …] — a CLOSED loop; the last→first leg is validated too
 * @param {number} radius  body radius to validate at (defaults to the CI margin)
 * @param {number} step    sampling stride in world units
 */
export function validatePatrolLoop(d, path, radius = PATROL_VALIDATE_R, step = PATROL_SAMPLE_STEP) {
  const wps = (Array.isArray(path) ? path : []).map((t) => ({ ...tileToWorld(t.tx, t.ty), tx: t.tx, ty: t.ty }));
  const badWaypoints = [];  // posts a full-radius body cannot stand on
  const blockedLegs = [];   // legs with at least one blocked sample
  const offGround = [];     // samples whose support is not the elev-0 ground layer
  let blocked = 0;
  let length = 0;
  if (wps.length < 2) return { clean: false, blocked: 0, badWaypoints, blockedLegs, offGround, length, posts: wps.length };

  // (1) every POST must hold a body — tickPatrols snaps exactly onto it.
  for (const w of wps) {
    if (!canMoveTo(d, w.x, w.z, w.x, w.z, radius)) badWaypoints.push(`(${w.tx},${w.ty})`);
  }

  // (2) + (3) every LEG, including the closing one, sampled at the real per-tick step.
  for (let i = 0; i < wps.length; i++) {
    const A = wps[i];
    const B = wps[(i + 1) % wps.length];
    const dx = B.x - A.x, dz = B.z - A.z;
    const dist = Math.hypot(dx, dz);
    length += dist;
    const steps = Math.max(1, Math.ceil(dist / step));
    let x = A.x, z = A.z, legBad = 0;
    for (let s = 1; s <= steps; s++) {
      const nx = A.x + dx * (s / steps);
      const nz = A.z + dz * (s / steps);
      if (!canMoveTo(d, x, z, nx, nz, radius)) legBad++;
      // (4) the GROUND-LAYER rail: zones.js forces npc.elev = 0 on every patrol NPC, so the
      // surface beneath the walker must BE the ground layer, within one step of 0.
      const h = resolveHeight(d, nx, nz, 0);
      if (h === null || Math.abs(h) > STEP_MAX) offGround.push(`(${nx.toFixed(1)},${nz.toFixed(1)})@${h}`);
      x = nx; z = nz;
    }
    if (legBad) blockedLegs.push(`(${A.tx},${A.ty})→(${B.tx},${B.ty}):${legBad}`);
    blocked += legBad;
  }

  return {
    clean: blocked === 0 && badWaypoints.length === 0 && offGround.length === 0,
    blocked, badWaypoints, blockedLegs, offGround, length, posts: wps.length,
  };
}

// The widest radius a loop stays clean at, walked up a ladder. Reported per loop by CI so a
// wander is sized from MEASUREMENT rather than from a number somebody liked the look of — the
// market lane threads a gap barely wider than a body, and the plan's suggested blanket ±0.6u
// would have put a stroller inside a stall.
export const PATROL_CORRIDOR_LADDER = [0.45, 0.6, 0.75, 0.9, 1.05, 1.2];
export function patrolCorridor(d, path, ladder = PATROL_CORRIDOR_LADDER) {
  let best = 0;
  for (const r of ladder) {
    if (validatePatrolLoop(d, path, r).clean) best = r; else break;
  }
  return best;
}

// The radius a loop must be clean at for a given authored wander to be safe. A walker offset
// laterally by up to `wander` sweeps a body of radius 0.45 whose centre is `wander` off the
// authored centre line, so the centre line has to be clear at 0.45 + wander.
//
// WHY THAT COVERS THE WHOLE OFFSET PATH, not just its endpoints: a leg runs from
// (postA + dA) to (postB + dB) where |dA|,|dB| ≤ wander. The point at parameter t is
// centre(t) + (1−t)·dA + t·dB — a convex combination of the two displacements, so its distance
// from the authored centre line is ≤ max(|dA|,|dB|) ≤ wander, everywhere along the leg. The
// single-radius check is therefore exact, not an approximation.
export const wanderRadius = (wander, radius = PATROL_VALIDATE_R) => radius + Math.max(0, wander || 0);

// Every authored loop in a dungeon, with its optional P2 tuning fields as authored (UNCLAMPED
// — clamping is the spawn path's job in zones.js; this reports what the document says so a
// validator can catch an out-of-corridor value instead of silently seeing the clamped one).
export function patrolLoopsOf(d) {
  return Object.entries(d?.pois?.npcs || {})
    .filter(([, p]) => Array.isArray(p.path) && p.path.length > 1)
    .map(([key, p]) => ({
      key, path: p.path, dwell: p.dwell ?? 2.5,
      speed: p.speed, dwellJitter: p.dwellJitter, wander: p.wander,
    }));
}
