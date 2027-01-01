// THE HONEST MOVES: climbing, jumping and gliding as edges a reachability walk can take (tree
// world v2, step 2; tree-world F20, editor-e2e P4).
//
// shared/reachability.js used to model ONE verb: the strict walk (canMoveTo with no drop). That was
// right for every shipped zone, which is built to be walked, and wrong for a tree world: a limb
// reached by climbing the trunk, a crown reached by a leap from the next tree, could not be saved,
// so a level that is "just climbing and jumping" could not even be play-tested. This module adds
// the three verbs the game already has, as EDGES from a (tile, layer) state to the (tile, layer)
// states it reaches. Every edge is built from the engine's own rules, never from a table of hopes:
//
//   CLIMB  latchClimb + tickClimb + the pull-up (server/game.js), through the same shared helpers
//          (shared/climbpath.js climbReach: climbHold, climbCeiling, climbStepAround, climbLipExit,
//          climbSideStep, climbLandingOn). A column is latched from a 4-neighbour tile when its top
//          is more than a step over the feet; the climb goes straight up to a height, round the
//          trunk at it (fix/climbing: a climber can circle a trunk, so the branch it steps onto is
//          the one on its side), and off by the rule at the spot it reaches: the lip of a top or of
//          a branch over its own tile, a branch beside its hands, or pushing onto a platform at a
//          top. A segment costs what tickClimb bills: distance / CLIMB_SPEED * CLIMB_DRAIN stamina,
//          up and round alike.
//   JUMP   main.js's airborne frame, restated: the launch (launchCharged: JUMP_V, the charge boost,
//          the leap's momentum rule), the run block's air control or the leap's steer, the leap
//          impulse, gravity, the swept landing test (groundBelow over max(foot + 0.25, prevFoot))
//          and the landing rescue (findLandingSpot), every horizontal step through the same
//          canMoveTo the client and the server walk with. test/honestreach.mjs pins it to main.js
//          and replays its message stream into the real server, which must agree on the landing.
//   GLIDE  the same frame with the tree squirrel's wings: entered at the top of a hop (jumpVel at
//          or under 0.5, main.js's gate), then the neutral-pitch drift and sink.
//
// HONEST, NOT GENEROUS. An edge is counted only when a real player makes it with room to spare:
//   · a climb segment may spend at most CLIMB_BUDGET of a level-1 bar (100), not all of it;
//   · a jump or a glide counts only if it lands on the same (tile, layer) from TWO take-offs, the
//     lip and half a unit behind it, so where you press has half a unit of slack;
//   · jumps and glides are simulated at 30 frames a second, coarser than a real client runs;
//   · launches are the ones a player can actually make: a hop (no direction at release, then the
//     direction held), a tap leap, a half leap and a full leap (a direction held at release), and
//     a straight-up full jump onto a deck overhead. No sprint, no air grab, no wall-jump, and the
//     climb goes round the trunk at one height only (up, round, off; never up, round and up
//     again): whatever those add is left out, so the check can only ever under-count.
// Nothing here moves a player. It answers "could a squirrel get there", with the engine's rules.
import {
  TILE, STEP_MAX, tileToWorld, worldToTile, layersAt, resolveHeight, canMoveTo, airMoveTo, airSurface, headStops,
  findLandingSpot, bodyFits, climbColumnAt,
} from './dungeon.js';
import { climbReach, climbTrunkAt, climbExitCandidates } from './climbpath.js';
import { leapSpeed, LEAP_AIR_STEER, LEAP_SPEED_MAX, ARC_JUMP_V, ARC_GRAVITY, ARC_CHARGE_BOOST } from './locomotion.js';

// The engine's numbers, restated (test/honestreach.mjs pins each to the file that owns it).
export const HONEST = Object.freeze({
  WALK: 7,                 // main.js / server BASE_SPEED
  CLIMB_SPEED: 3.2,        // server CLIMB_SPEED, world-Y per second while latched
  CLIMB_DRAIN: 10,         // server CLIMB_DRAIN, stamina per second while latched
  TICK: 0.1,               // server TICK_MS / 1000: a climb moves, and is billed, a tick at a time
  STAMINA_L1: 100,         // p.maxStamina at level 1 (100 + 4 * (level - 1))
  GLIDE_DRIFT: 7.0,        // main.js GLIDE_DRIFT, forward u/s at neutral pitch
  GLIDE_SINK: 1.4,         // main.js GLIDE_SINK_BASE, u/s at neutral pitch
  GLIDE_ENTRY_VEL: 0.5,    // main.js: the wings open once jumpVel <= 0.5
  LAND_SWEEP: 0.25,        // main.js: groundBelow(x, z, max(foot + 0.25, prevFoot))
});
// The margins (the doc's "honest, not generous" list).
export const MARGIN = Object.freeze({
  CLIMB_BUDGET: 85,        // a climb segment may spend this much of a fresh level-1 bar: 27 u of bark
  LIP_SLACK: 0.5,          // the second take-off sits this far behind the first
  LIP_INSET: 0.1,          // the first take-off stops this short of the walker's bumper
  DT: 1 / 30,              // the simulated frame
  JUMP_MAX_S: 4,           // a simulated arc that has not landed by now is not counted
  GLIDE_MAX_S: 30,
});
// The launches a ground squirrel can make (charge, leap, air control while held). `up` is the
// straight-up full jump onto a deck overhead: no direction, so it is simulated only where there is
// a layer above to land on.
export const JUMPS = Object.freeze([
  Object.freeze({ id: 'hop', charge: 0, leap: false }),          // let go anywhere along it (letGoLandings)
  Object.freeze({ id: 'tap', charge: 0, leap: true }),
  Object.freeze({ id: 'half', charge: 0.5, leap: true }),
  Object.freeze({ id: 'full', charge: 1, leap: true }),
]);
const UP = Object.freeze({ id: 'up', charge: 1, leap: false, still: true });
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const APEX_FULL = (ARC_JUMP_V * (1 + ARC_CHARGE_BOOST)) ** 2 / (2 * ARC_GRAVITY); // 1.9

// ---------------------------------------------------------------------------------------------
// CLIMB
// ---------------------------------------------------------------------------------------------
// The climb edges from a squirrel standing on (tx, ty) at layer h: every column it can latch from
// here, and every place that climb can step off onto inside the stamina budget (climbReach).
// `known(tx, ty, h)` (optional) is the walk's own "already reached": a trunk every one of whose ways
// off (climbExitCandidates, a superset) is already reached cannot open anything, and is not climbed
// again from here. Only time is saved; nothing it could open is ever skipped.
export function climbEdges(d, tx, ty, h, budget = MARGIN.CLIMB_BUDGET, { known = null } = {}) {
  const out = [];
  const me = tileToWorld(tx, ty);
  const tickCost = HONEST.CLIMB_DRAIN * HONEST.TICK;           // stamina a server tick on the bark costs
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const cx = tx + dx, cy = ty + dy;
    const col = climbColumnAt(d, cx, cy);
    if (!col) continue;
    if (col.top <= h + STEP_MAX) continue;                     // latchClimb: nothing meaningfully above
    if (col.base > h + STEP_MAX) continue;                     // latchClimb: its foot is out of reach above (bug 8)
    const e0 = Math.min(col.top, Math.max(h, col.base));       // latchClimb: where the hands go on
    if (known) {
      const trunk = climbTrunkAt(d, cx, cy);
      if (trunk && climbExitCandidates(d, trunk).every((c) => known(c.tx, c.ty, c.h))) continue;
    }
    for (const ex of climbReach(d, cx, cy, me.x, me.z, e0, { budget, tickCost, tickDt: HONEST.TICK, speed: HONEST.CLIMB_SPEED })) {
      out.push({ tx: ex.tx, ty: ex.ty, h: ex.h, kind: 'climb', col: { tx: cx, ty: cy }, from: e0, at: ex.at, cost: ex.cost, own: ex.own, top: ex.top, round: ex.round, plan: ex.plan });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// JUMP and GLIDE: main.js's airborne frame
// ---------------------------------------------------------------------------------------------
// One move with the client's axis slide (main.js: the run block and the leap block both do this).
function slide(d, s, nx, nz, refH, foot) {
  if (airMoveTo(d, s.x, s.z, nx, nz, 0.45, refH, true, false, foot)) { s.x = nx; s.z = nz; return; }
  if (nx !== s.x && airMoveTo(d, s.x, s.z, nx, s.z, 0.45, refH, true, false, foot)) { s.x = nx; return; }
  if (nz !== s.z && airMoveTo(d, s.x, s.z, s.x, nz, 0.45, refH, true, false, foot)) { s.z = nz; }
}

// Simulate one launch from a standing body at (x, z) on layer h, heading (ux, uz) (a unit vector,
// or 0,0 for `still`), with the direction held the whole way. Returns { land, path }:
//   land  the touchdown { x, z, y, t } after the client's rescue, or null if none inside the limit;
//   path  one entry per frame { x, z, foot, vel, gliding, dist }: where the body was, how high its
//         feet were, and how far along the ground it had come.
// `glide` opens the wings at the top of the hop (main.js: jump held, jumpVel <= 0.5) and drifts at
// the neutral pitch. `trace` (an array) receives the messages the client sends, stamped in seconds:
// {t:'jump'} at launch, {t:'m'} on the 1/15 s cadence, {t:'glide'} reports while gliding, and
// {t:'m'} + {t:'fell'} at touchdown. test/honestreach.mjs replays them into the real server.
export function simulateLaunch(d, x, z, h, ux, uz, prof, { glide = false, dt = MARGIN.DT, trace = null, releaseAt = Infinity, record = true } = {}) {
  const c = prof.charge || 0;
  const s = { x, z };
  let jumpY = 0, over = h;   // `over`: the surface it is flying over (dungeon.js airSurface)
  let vel = ARC_JUMP_V * (1 + ARC_CHARGE_BOOST * c);
  let held = !prof.still;
  const leapV = prof.leap ? Math.max(leapSpeed(c), HONEST.WALK) : 0; // the momentum rule off a walk: max(leapSpeed(c), 7)
  const rot = Math.atan2(ux, uz);
  let gliding = false;
  let t = 0, accum = 0, glideAt = 0, dist = 0;
  const path = [];
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const send = (m) => { if (trace) trace.push({ t, msg: m }); };
  const sendMove = () => { send({ t: 'm', d: [s.x, s.z, rot, 1, 0, 0] }); accum = 0; };
  send(prof.leap ? { t: 'jump', charge: c, dx: r3(ux), dz: r3(uz) } : { t: 'jump', charge: c });
  const maxS = glide ? MARGIN.GLIDE_MAX_S : MARGIN.JUMP_MAX_S;
  while (t < maxS) {
    t += dt;
    const x0 = s.x, z0 = s.z;
    // THE LET-GO (see letGoAt): from `releaseAt` on, nothing is held. The run block stops, and a
    // glide folds its wings and falls on from its sink speed (main.js endGlideLocal, then gravity).
    if (t > releaseAt + 1e-9 && (held || gliding || glide)) {
      held = false;
      if (gliding) { gliding = false; send({ t: 'glide', on: 0 }); }
      glide = false;
    }
    // THE RUN BLOCK: while airborne and not gliding, a held direction steers at the walk speed,
    // or at LEAP_AIR_STEER of it on a leap (main.js: runSpeed * (inLeap ? LEAP_AIR_STEER : 1)).
    if (held && !gliding) {
      const step = HONEST.WALK * (prof.leap ? LEAP_AIR_STEER : 1) * dt;
      slide(d, s, s.x + ux * step, s.z + uz * step, Math.max(h, over ?? h), h + jumpY);
    }
    // THE LEAP'S IMPULSE.
    if (leapV > 0 && !gliding) slide(d, s, s.x + ux * leapV * dt, s.z + uz * leapV * dt, Math.max(h, over ?? h), h + jumpY);
    // THE GLIDE ENTRY (main.js: jump held, jumpVel <= 0.5, inside the window).
    if (glide && !gliding && vel <= HONEST.GLIDE_ENTRY_VEL) {
      gliding = true;
      glideAt = t;
      send({ t: 'glide', on: 1, y: Math.round((h + jumpY) * 100) / 100 });
    }
    if (gliding) {
      vel = -HONEST.GLIDE_SINK;
      slide(d, s, s.x + Math.sin(rot) * HONEST.GLIDE_DRIFT * dt, s.z + Math.cos(rot) * HONEST.GLIDE_DRIFT * dt, Math.max(h, over ?? h), h + jumpY);
    } else {
      vel -= ARC_GRAVITY * dt;
    }
    const prevFoot = h + jumpY;
    jumpY += vel * dt;
    let foot = h + jumpY;
    const below = over = airSurface(d, s.x, s.z, Math.max(foot + HONEST.LAND_SWEEP, prevFoot), over);
    if (vel > 0) {
      if (below !== null && foot < below) { jumpY = below - h; foot = below; }        // the slope lifts you
      else if (headStops(d, s.x, s.z, foot, below) !== null) vel = 0;                 // a branch overhead
    }
    dist += Math.hypot(s.x - x0, s.z - z0);
    if (record) path.push({ x: s.x, z: s.z, foot, vel, gliding, dist }); // (a leap's touchdown is all the check needs of it)
    if (vel <= 0 && below !== null && foot <= below) {
      sendMove();
      send({ t: 'fell', drop: Math.round(Math.max(0, h - below) * 10) / 10, y: r3(below) });
      let y = below;
      const r = findLandingSpot(d, s.x, s.z, y);
      if (r) { s.x = r.x; s.z = r.z; y = resolveHeight(d, s.x, s.z, y) ?? y; }
      return { land: { x: s.x, z: s.z, y, t }, path };
    }
    accum += dt;
    if (gliding && t - glideAt >= 0.1) { glideAt = t; send({ t: 'glide', on: 1, y: Math.round(foot * 100) / 100 }); }
    if (accum > 1 / 15) sendMove();
  }
  return { land: null, path };
}

// THE LET-GO. A hop's sideways motion is ONLY the held direction (main.js has no air momentum on a
// plain jump), and the wings fold the moment jump is released, so a squirrel can stop going forward
// at any point of a hop or a glide and drop straight down. Where it lands from frame i of `path` is
// the highest layer under its feet's greatest height from there on (the apex if it was still
// rising), never the 0.25 the landing test reaches over the feet. Then the client's rescue.
// Returns { x, z, y } or null when every layer there is above that height (no honest landing).
function letGoAt(d, path, i, apexFoot) {
  const p = path[i];
  const top = p.vel > 0 && !p.gliding ? apexFoot : p.foot;
  const { tx, ty } = worldToTile(p.x, p.z);
  let best = null;
  for (const L of layersAt(d, tx, ty)) {
    if (L > top && L <= top + HONEST.LAND_SWEEP + 0.05) return null; // the landing test could catch this one instead: not counted
    if (L <= top && (best === null || L > best)) best = L;
  }
  if (best === null) return null;
  let x = p.x, z = p.z, y = best;
  const r = findLandingSpot(d, x, z, y);
  if (r) { x = r.x; z = r.z; y = resolveHeight(d, x, z, y) ?? y; }
  return { x, z, y };
}

// The let-go landings along a path, honest ones only: a run of frames whose straight drop lands on
// the SAME layer of the same tile for at least LIP_SLACK of ground counts, at its middle frame.
function letGoLandings(d, path, onlyGliding) {
  const out = [];
  let apex = -Infinity;
  for (const p of path) if (p.foot > apex) apex = p.foot;
  let runStart = -1, runKey = null;
  const close = (endIdx) => {
    if (runStart < 0 || runKey === null) return;
    if (path[endIdx].dist - path[runStart].dist + 1e-9 < MARGIN.LIP_SLACK) return;
    const mid = (runStart + endIdx) >> 1;
    const l = letGoAt(d, path, mid, apex);
    if (l) out.push({ ...l, at: mid });
  };
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    if (onlyGliding && !p.gliding) { close(i - 1); runStart = -1; runKey = null; continue; }
    const top = p.vel > 0 && !p.gliding ? apex : p.foot;
    const { tx, ty } = worldToTile(p.x, p.z);
    let best = null;
    for (const L of layersAt(d, tx, ty)) if (L <= top && (best === null || L > best)) best = L;
    const k = best === null ? null : `${tx},${ty},${Math.round(best * 64)}`;
    if (k !== runKey) { if (i > 0) close(i - 1); runStart = i; runKey = k; }
  }
  if (path.length) close(path.length - 1);
  return out;
}

// Where a grounded squirrel on (tx, ty) at h stops when it walks from the tile centre along
// (ux, uz): the walker's ledge bumper (strict canMoveTo), or the far side of the tile. The jump is
// taken from there. Returns null when the body cannot even stand at the centre.
function lipPoint(d, tx, ty, h, ux, uz) {
  const c = tileToWorld(tx, ty);
  if (!bodyFits(d, c.x, c.z, h)) return null;
  let x = c.x, z = c.z, ch = h;
  const step = 0.05;
  for (let k = 0; k < 20; k++) {                 // at most one tile's width (20 * 0.05 = 1.0 u)
    const nx = x + ux * step, nz = z + uz * step;
    if (!canMoveTo(d, x, z, nx, nz, 0.45, ch, false)) break;
    const nh = resolveHeight(d, nx, nz, ch);
    if (nh === null || Math.abs(nh - h) > 1e-6) break; // stepping onto another layer is a walk, not a lip
    x = nx; z = nz; ch = nh;
  }
  return { x: x - ux * MARGIN.LIP_INSET, z: z - uz * MARGIN.LIP_INSET };
}

// Is the walk from (tx, ty, h) toward (dx, dy) anything but more of the same ground? Only those
// directions are simulated: a jump across open ground lands on ground a walker reaches anyway, and
// so does one under a deck too high to jump up onto (most of a forest floor, under its branches).
// What is worth a jump: a layer below a step down (a drop or a gap), a layer above a step up but
// inside a full jump's reach (a jump up), or a neighbour the walker cannot step onto at all.
function interesting(d, tx, ty, h, dx, dy) {
  const cells = dx && dy ? [[tx + dx, ty + dy], [tx + dx, ty], [tx, ty + dy]] : [[tx + dx, ty + dy]];
  for (const [nx, ny] of cells) {
    const L = layersAt(d, nx, ny);
    if (!L.length) continue;                                     // wall, bark, void: a jump into it goes nowhere
    for (const y of L) {
      if (y < h - STEP_MAX) return true;                         // a drop, or the near lip of a gap
      if (y > h + STEP_MAX && y <= h + APEX_FULL + HONEST.LAND_SWEEP + 0.05) return true; // a jump up
    }
    const w = tileToWorld(nx, ny);
    const r = resolveHeight(d, w.x, w.z, h);
    if (r === null || r > h + STEP_MAX) return true;             // the walker is stopped here
  }
  return false;
}

// NOTHING NEW THAT WAY. With a `known` set, a heading is not simulated at all when every layer a
// landing there could reach is one the caller already holds: every tile within `tiles` of the take-off
// along the heading, a tile either side of it and the rescue's reach around its end, and every layer of
// them no higher than the take-off plus a full jump. (Most headings off a branch look down at a forest
// floor the walker already covers, and those simulations were most of the check's cost.) It is a
// filter in front of the simulation, never a substitute: a heading it lets through is simulated as
// before, and one it stops could only have produced landings the caller already has.
function nothingNewAlong(d, tx, ty, h, dx, dy, tiles, known) {
  const top = h + STEP_MAX + APEX_FULL + HONEST.LAND_SWEEP + 0.05;
  const px = -dy, py = dx;
  for (let k = 0; k <= tiles + 2; k++) {
    for (let l = -3; l <= 3; l++) {
      const x = tx + dx * k + px * l, y = ty + dy * k + py * l;
      for (const L of layersAt(d, x, y)) if (L <= top && !known(x, y, L)) return false;
    }
  }
  return true;
}
// How far out a launch from height h can come down, in tiles, with room to spare: the fastest
// horizontal speed any launch here has (a full leap, 10.5 plus the steer) for the longest it can be in
// the air (up to the full jump's apex, then down from there to two units under the ground at 0).
function launchReachTiles(h) {
  const vy = ARC_JUMP_V * (1 + ARC_CHARGE_BOOST);
  const t = vy / ARC_GRAVITY + Math.sqrt(2 * (APEX_FULL + Math.max(0, h) + 2) / ARC_GRAVITY);
  return Math.ceil(((LEAP_SPEED_MAX + HONEST.WALK * LEAP_AIR_STEER) * t) / TILE) + 2;
}

// The jump edges from (tx, ty, h), along eight headings from the lip:
//   · a HOP with the direction held, and every honest let-go along it (see letGoLandings);
//   · a TAP, a HALF and a FULL leap, counted only when the lip and LIP_SLACK behind it land on the
//     same (tile, layer) (a leap's impulse cannot be let go of);
//   · and, where a deck hangs overhead within a full jump's apex, the straight-up full jump.
// With `glide` it is the tree squirrel's: the hop opens its wings at the top, and every honest
// fold along the glide (and its touchdown) is a landing. Each edge is
// { tx, ty, h, kind: 'jump' | 'glide', jump, dir, from: {x, z} }. `known(tx, ty, h)` (optional)
// skips landings the caller already holds, which is most of them.
export function jumpEdges(d, tx, ty, h, { glide = false, known = null } = {}) {
  const out = [];
  const seen = new Set();
  // `releaseAt`: the let-go's moment (seconds after launch), so a test can replay exactly that jump.
  const add = (land, kind, prof, dir, from, releaseAt = Infinity) => {
    const t = worldToTile(land.x, land.z);
    if (t.tx === tx && t.ty === ty && Math.abs(land.y - h) < 1e-6) return;
    const k = `${t.tx},${t.ty},${Math.round(land.y * 64)}`;
    if (seen.has(k)) return;
    seen.add(k);
    if (known && known(t.tx, t.ty, land.y)) return;
    out.push({ tx: t.tx, ty: t.ty, h: land.y, kind, jump: prof.id, dir, from, releaseAt });
  };
  const same = (a, b) => {
    if (!a || !b) return false;
    const ta = worldToTile(a.x, a.z), tb = worldToTile(b.x, b.z);
    return ta.tx === tb.tx && ta.ty === tb.ty && Math.abs(a.y - b.y) < 1e-6;
  };
  const isKnown = (l) => { if (!known) return false; const t = worldToTile(l.x, l.z); return known(t.tx, t.ty, l.y); };
  for (const [dx, dy] of DIRS8) {
    if (!interesting(d, tx, ty, h, dx, dy)) continue;
    if (known) {
      // A glide reaches 2.5 tiles for every unit of height it can lose (to two under the ground), plus the hop.
      const reach = glide ? Math.ceil((Math.max(0, h) + APEX_FULL + 2) * (HONEST.GLIDE_DRIFT / HONEST.GLIDE_SINK) / TILE) + 4 : launchReachTiles(h);
      if (nothingNewAlong(d, tx, ty, h, dx, dy, reach, known)) continue;
    }
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uz = dy / len;
    const near = lipPoint(d, tx, ty, h, ux, uz);
    if (!near) continue;
    if (glide) {
      const g = simulateLaunch(d, near.x, near.z, h, ux, uz, JUMPS[0], { glide: true });
      for (const l of letGoLandings(d, g.path, true)) add(l, 'glide', JUMPS[0], [dx, dy], near, (l.at + 1) * MARGIN.DT);
      continue;
    }
    // The hop, with every honest let-go along it (its own touchdown is the last run of the path).
    const hop = simulateLaunch(d, near.x, near.z, h, ux, uz, JUMPS[0]);
    for (const l of letGoLandings(d, hop.path, false)) add(l, 'jump', JUMPS[0], [dx, dy], near, (l.at + 1) * MARGIN.DT);
    if (hop.land) add(hop.land, 'jump', JUMPS[0], [dx, dy], near);
    // The leaps, each from two take-offs.
    const far = { x: near.x - ux * MARGIN.LIP_SLACK, z: near.z - uz * MARGIN.LIP_SLACK };
    const farOk = bodyFits(d, far.x, far.z, h) && Math.abs((resolveHeight(d, far.x, far.z, h) ?? -1) - h) < 1e-6;
    if (!farOk) continue;
    const upThere = (dx && dy ? [[tx + dx, ty + dy], [tx + dx, ty], [tx, ty + dy]] : [[tx + dx, ty + dy]]).some(([x, y]) => layersAt(d, x, y).some((y1) => y1 > h + STEP_MAX && y1 <= h + APEX_FULL + HONEST.LAND_SWEEP + 0.05));
    for (const prof of JUMPS) {
      if (!prof.leap) continue;
      const at = (p) => simulateLaunch(d, p.x, p.z, h, ux, uz, prof, { record: false }).land;
      const a = at(near), b = a && !isKnown(a) ? at(far) : null;
      if (a && b && same(a, b)) { add(a, 'jump', prof, [dx, dy], near); continue; }
      // Right under the edge of a deck the boards are over your head: a jump up onto it is taken from a step back.
      if (!upThere) continue;
      const c0 = tileToWorld(tx, ty), back = { x: c0.x - ux * MARGIN.LIP_SLACK, z: c0.z - uz * MARGIN.LIP_SLACK };
      if (!bodyFits(d, back.x, back.z, h) || Math.abs((resolveHeight(d, back.x, back.z, h) ?? -1) - h) > 1e-6) continue;
      const p = at(c0);
      if (p && p.y > h + STEP_MAX && !isKnown(p) && same(p, at(back))) add(p, 'jump', prof, [dx, dy], c0);
    }
  }
  // Straight up onto a deck overhead (a walk-under limb within a full jump of the feet).
  if (!glide) {
    const L = layersAt(d, tx, ty);
    if (L.some((y) => y > h + STEP_MAX && y <= h + APEX_FULL)) {
      const c = tileToWorld(tx, ty);
      const land = simulateLaunch(d, c.x, c.z, h, 0, 0, UP, { record: false }).land;
      if (land) add(land, 'jump', UP, [0, 0], { x: c.x, z: c.z });
    }
  }
  return out;
}

export function glideEdges(d, tx, ty, h, opts = {}) {
  return jumpEdges(d, tx, ty, h, { ...opts, glide: true });
}

export const HONEST_TILE = TILE; // re-exported for the doc's arithmetic (2 u a tile)
