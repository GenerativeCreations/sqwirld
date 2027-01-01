
import { STEP_MAX, layersAt, worldToTile, canMoveTo, resolveHeight, bodyFits, HEAD } from '../shared/dungeon.js';
import { solidTop } from '../shared/solids.js';
import {
  FLIP_RISE, flipVy, flipLeapK, ARC_LAND_REACH, HOLD_HANG_S, HOLD_DEAD_S, HOLD_S, holdSpeed, leapSpeed, LEAP_AIR_STEER,
  ARC_GRAVITY, clampCharge, arcLaunchVy, arcRunSpeed, arcAirSpeed, arcCeilingRise, ARC_PRE_RUN_S,
} from '../shared/locomotion.js';

// The pre-run fan: directions the take-off is relaxed along, walked grounded from the anchor.
export const ARC_FAN = 16;
const FAN_UX = new Float64Array(ARC_FAN);
const FAN_UZ = new Float64Array(ARC_FAN);
for (let k = 0; k < ARC_FAN; k++) { FAN_UX[k] = Math.cos((2 * Math.PI * k) / ARC_FAN); FAN_UZ[k] = Math.sin((2 * Math.PI * k) / ARC_FAN); }
// A ray stands for the directions within half a spacing of it, so the discrete fan never
// under-reports the relaxation of a take-off that lies between two rays.
const FAN_HALF_COS = Math.cos(Math.PI / ARC_FAN);
const FAN_HALF_SIN = Math.sin(Math.PI / ARC_FAN);
const WALK_STEP = 0.4;          // the same sampling grain handleMove and handleDash walk with (DASH_STEP)
// THE SMOOTHED TAKE-OFF HEIGHT. The client jumps from its smoothed me.y, which trails the snapped
// layer by up to a step for about 0.15 s after it walks down one (e^(-14 t) of a 0.75 step is under
// 0.1 by then). So any layer the body could have stood on in that time, around the take-off, can be
// the arc's real base; the fan walks that far and takes the highest, plus the 0.1 remainder.
const SMOOTH_S = 0.15;
const SMOOTH_EPS = 0.1;
// THE SERVER'S LAG. If the per-move clamp cut the client's last position short, the client is that
// much farther along than the anchor. The relaxation grows by it (walked, so still never past a
// lip), capped at the 4 u beyond which the client's own reconciler snaps it back to the server.
const LAG_MAX = 4;
// Layer matching: the landing claim travels at 3 decimals and ramps are Float32 (adoptLandingLayer).
export const ARC_CLAIM_EPS = 0.02;
// The clock bound's allowance for a jump message that arrived late relative to the moves behind it
// (TCP holds everything behind a delayed packet, then delivers it at once).
export const ARC_TIME_TOL_S = 0.3;
// THE CARRY-IN. handleMove times each move from the previous one, capped at
// 0.6 s, so the first move of a leap could spend up to 0.6 s of the widened clamp on time that
// passed BEFORE the leap began. It is now timed from the leap's start, plus this: the honest
// client's own pre-run (ARC_PRE_RUN_S) and a little delivery jitter, so for any client that was
// sending moves the dt is exactly what it always was.
export const ARC_CARRY_S = 0.25;

// HOW OFTEN THE BOUND BITES, counted where it acts. Module-local and cheap (an integer add), read by
// test/leapcheck.mjs to prove the claim that matters most: across the honest leap sweep, the rules
// that exist to stop a forged stream (carry, clock, refused, snapped) never fire once. `forced` and
// `lowered` can fire honestly (the client's own lowest-layer fallback, a long fall outliving its
// window) and are held to the client's own answer instead. Never reset by the server.
export const arcStats = { carry: 0, clock: 0, forced: 0, refused: 0, lowered: 0, snapped: 0 };

// THE SURFACE IT IS FLYING OVER (a.over), carried step by step along the path the server walked: the client's own rule
// (dungeon.js airSurface) with the arc's ceiling standing in for the feet, so it is never lower than the client's. It
// only ever climbs by steps a body could have walked, so it lets nobody onto anything the ground would not.
export function arcTrack(a, d, x, z, ceil = arcCeiling(a, x, z)) {   // (a glide's own height is its ceiling)
  const c = resolveHeight(d, x, z, a.over);
  if (c === null) return;
  // still rising: a slope lifts the feet with it, so whatever is left of the rise starts from there
  if (Math.hypot(x - a.x0, z - a.z0) - a.pre < a.v * a.vy / ARC_GRAVITY && Math.abs(c - a.over) <= STEP_MAX && c > a.y0hi) a.y0hi = c;
  const u = highestUnder(d, x, z, ceil);
  a.over = Math.abs(c - a.over) <= STEP_MAX ? Math.max(c, u ?? c) : u ?? lowestLayer(d, x, z);
}
function lowestLayer(d, x, z) {
  const { tx, ty } = worldToTile(x, z);
  const L = layersAt(d, tx, ty);
  if (!L.length) return null;
  let lo = L[0];
  for (const h of L) if (h < lo) lo = h;
  return lo;
}

// Is `y` one of the layers at (x, z)? The same tolerance adoptLandingLayer has always used.
export function isLayerAt(d, x, z, y) {
  const { tx, ty } = worldToTile(x, z);
  if (layersAt(d, tx, ty).some((h) => Math.abs(h - y) <= ARC_CLAIM_EPS)) return true;
  const top = solidTop(d, x, z, y + ARC_CLAIM_EPS);   // a log's top is a layer too
  return top !== null && Math.abs(top - y) <= ARC_CLAIM_EPS;
}

// The highest layer at (x, z) at or under `ceil`, or null.
function highestUnder(d, x, z, ceil) {
  const { tx, ty } = worldToTile(x, z);
  let best = solidTop(d, x, z, ceil);
  for (const h of layersAt(d, tx, ty)) if (h <= ceil && (best === null || h > best)) best = h;
  return best;
}

// Open the arc for a jump the server has just accepted. Called by handleJump after the window is
// set. `charge` is the CLAIMED charge (clamped, before the stamina gate): the client builds its
// launch from its own stamina prediction, so the claim is the honest upper bound, and a forged 1 at
// zero stamina buys the envelope of an honest full charge and nothing more.
//
// THE TAKE-OFF MUST BE GROUND. If the layer the server holds is not a real layer under the body,
// either the body is in the air (a second jump before the first one landed, which an honest client
// never sends) or a landing report was dropped because the server stood a hair off the deck the
// client landed on (a jittered landing move the clamp cut short; the old code keeps the held height
// then, which is right for the client one tile over). So: the nearest spot within a body's reach
// where a body really stands on that height becomes the take-off (the deck the client is on); with
// none, the arc leaves from the highest real layer under the feet. Either way a jump can never
// re-anchor a flight in mid-air: over a gap there is no such spot, and next to a lip the spot is
// back on the deck, never past it.
const STAND_RINGS = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
function standingSpot(d, x, z, h) {
  for (const r of STAND_RINGS) {
    for (let k = 0; k < ARC_FAN; k++) {
      const sx = x + FAN_UX[k] * r, sz = z + FAN_UZ[k] * r;
      const at = resolveHeight(d, sx, sz, h);
      if (at !== null && Math.abs(at - h) <= ARC_CLAIM_EPS && bodyFits(d, sx, sz, h)) return { x: sx, z: sz, h: at };
    }
  }
  return null;
}
export function openArc(p, zone, { charge, leap, walk, sprintMult, now }) {
  const d = zone.dungeon;
  let ax = p.x, az = p.z;
  if (!isLayerAt(d, p.x, p.z, p.elev || 0)) {
    const spot = standingSpot(d, p.x, p.z, p.elev || 0);
    if (spot) { ax = spot.x; az = spot.z; p.elev = spot.h; }
    else {
      const under = highestUnder(d, p.x, p.z, (p.elev || 0) + ARC_CLAIM_EPS);
      if (under !== null) { p.elev = under; arcStats.snapped++; }
    }
  }
  const y0 = p.elev || 0;
  const c = clampCharge(charge);
  const run = arcRunSpeed(c, walk, sprintMult);
  const lag = Number.isFinite(p.moveLag) ? Math.min(LAG_MAX, Math.max(0, p.moveLag)) : 0;
  const pre = run * ARC_PRE_RUN_S + lag;           // how far the client can have run since its last position
  const reach = run * (ARC_PRE_RUN_S + SMOOTH_S) + lag; // ...and how far back its smoothed height can reach
  const fan = new Float64Array(ARC_FAN);
  let hi = y0;
  // The distances each ray is sampled at: the walk grain, plus `pre` itself so the relaxation is
  // exact rather than up to one grain short.
  const marks = [];
  for (let s = WALK_STEP; s < reach; s += WALK_STEP) marks.push(s);
  marks.push(reach);
  if (pre > 0 && pre < reach) marks.push(pre);
  marks.sort((a, b) => a - b);
  for (let k = 0; k < ARC_FAN; k++) {
    let cx = ax, cz = az, ch = y0;
    for (const s of marks) {
      const nx = ax + FAN_UX[k] * s;
      const nz = az + FAN_UZ[k] * s;
      // GROUNDED and STRICT, exactly as the client runs before a jump (canDrop is me.jumping, false
      // on the ground): every body corner supported within a step. This is what stops the
      // relaxation at a lip.
      if (!canMoveTo(d, cx, cz, nx, nz, 0.45, ch, false, false)) break;
      cx = nx; cz = nz;
      ch = resolveHeight(d, nx, nz, ch) ?? ch;
      if (ch > hi) hi = ch;
      if (s <= pre + 1e-9) fan[k] = s;
    }
  }
  p.jumpArc = {
    zone: p.zone,
    x0: ax, z0: az, y0, over: y0,
    y0hi: hi > y0 + 1e-9 ? hi + SMOOTH_EPS : y0,
    vy: arcLaunchVy(c),
    v: arcAirSpeed(c, walk, sprintMult, !!leap),
    pre, fan,
    t: now,
    leap: !!leap,
    first: true,     // the next move is the first of the arc (the carry-in cap applies to it)
    landed: false,   // the server has put the body down itself (forced, or the window closed)
    glided: false,   // a glide happened: the ballistic model no longer describes this flight
    px: p.x, pz: p.z, // where the server last left the body under this arc (see liveArc)
  };
}

// THE HOLD (shared/locomotion.js HOLD_V): Jump was kept down, so the push went on after the feet left the ground. The arc
// becomes a jump of that charge from the same take-off, plus the little longer it hangs and the ground a sprint covered
// before it eased to a leap's own speed. Once a jump, and never more than a full one.
export function holdArc(a, c, walk, sprintMult) {
  if (a.held || a.flipped || a.landed || a.glided) return false;
  a.held = true; a.vy = Math.max(a.vy, arcLaunchVy(c)); a.hang = HOLD_HANG_S * clampCharge(c);
  if (a.leap) {
    const v = Math.max(leapSpeed(c), holdSpeed(walk * sprintMult, c)) + walk * sprintMult * LEAP_AIR_STEER;
    if (v < a.v) { a.hang += (a.v - v) * (HOLD_DEAD_S + HOLD_S) / v; a.v = v; }
  }
  return true;
}

// THE FLIP (shared/locomotion.js FLIP_V): the arc starts again from where the body is, once a jump. `lag` is how far
// the client can be ahead of the last position the server has; in the air that is every way at once. The new arc is
// an upper bound the way the first is: at this distance from the take-off the feet were at most `h` up, and moving up
// at most as fast as a body that got here by the shortest way, so the top of the flip is at most h + FLIP_RISE and it
// hangs there no longer than flipVy of that speed.
export function flipArc(a, p, now, steer = 0) {
  if (a.flipped || a.landed || a.glided) return false;
  const h = arcCeiling(a, p.x, p.z) - ARC_LAND_REACH;
  const t = Math.max(0, Math.max(0, Math.hypot(p.x - a.x0, p.z - a.z0) - a.pre - Math.max(...a.fan)) / a.v - (a.hang || 0));
  const vy = flipVy(a.vy - ARC_GRAVITY * t);
  a.y0hi = Math.max(h, a.over) + FLIP_RISE - (vy * vy) / (2 * ARC_GRAVITY);
  a.vy = vy;
  const lag = Number.isFinite(p.moveLag) ? Math.min(LAG_MAX, Math.max(0, p.moveLag)) : 0;
  a.pre = a.v * ARC_PRE_RUN_S + lag; a.fan.fill(a.pre);
  if (a.leap) a.v = (a.v - steer) * flipLeapK(a.v - steer) + steer;   // from here on it goes no faster than this
  a.x0 = p.x; a.z0 = p.z; a.t = now; a.hang = 0; a.flipped = true; a.rise = FLIP_RISE;
  return true;
}

// The arc the player is on, or null. An arc is dropped the moment anything other than handleMove
// (or handleDash, which carries it along) has moved the body: a /unstick, a same-zone /tpto, a
// respawn, a level edit's sweep. Those are authoritative placements, and an arc anchored where the
// body used to be would judge the next landing against the wrong take-off.
export function liveArc(p) {
  const a = p.jumpArc;
  if (!a) return null;
  if (a.zone !== p.zone || a.px !== p.x || a.pz !== p.z) { p.jumpArc = null; return null; }
  return a;
}

// Note where handleMove left the body (so the next liveArc knows nothing else moved it).
export function arcNoteMoved(a, p) {
  a.px = p.x; a.pz = p.z;
}

// A server-walked burst in mid-air (Burrow Dash) carries the arc with it: the body is displaced by
// exactly (dx, dz), so its take-off is too.
export function arcShift(a, p, dx, dz) {
  a.x0 += dx; a.z0 += dz;
  a.px = p.x; a.pz = p.z;
}

// Has a glide touched this arc? The ballistic model stops describing the flight the moment the
// wings open (a glide trades gravity for a slow sink), and the glide's own rules govern from there
// (handleGlide / tickGlide, another lane's). Read, not hooked: handleJump clears glideAnchorAt, and
// every glide entry sets it, so a non-zero stamp means a glide opened during this arc.
export function arcGlided(a, p) {
  if (!a.glided && (p.gliding || (p.glideAnchorAt || 0) > 0)) a.glided = true;
  return a.glided;
}

// The absolute height of the arc's ceiling over (x, z): see the header.
export function arcCeiling(a, x, z) {
  const dx = x - a.x0, dz = z - a.z0;
  const dist = Math.hypot(dx, dz);
  let relax = 0;
  if (dist > 1e-9) {
    for (let k = 0; k < ARC_FAN; k++) {
      const f = a.fan[k];
      if (!(f > 0)) continue;
      const cos = (dx * FAN_UX[k] + dz * FAN_UZ[k]) / dist;
      if (cos <= 0) continue;
      // cos(max(0, angle - half a spacing)): the ray covers its half-spacing either side.
      const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      const eff = cos >= FAN_HALF_COS ? 1 : cos * FAN_HALF_COS + sin * FAN_HALF_SIN;
      if (f * eff > relax) relax = f * eff;
    }
  }
  const t = Math.max(0, Math.max(0, dist - relax) / a.v - (a.hang || 0));
  return a.y0hi + arcCeilingRise(a.vy, t);
}

// If every layer under (x, z) is above the arc's ceiling, the feet are below all of them: the
// client's landing test has already put the body down on the lowest (groundBelow's fallback). That
// layer, or null when the arc can still be in the air here (or there is no floor at all).
export function arcForcedLanding(a, d, x, z) {
  const lo = lowestLayer(d, x, z);
  if (lo === null) return null;
  const ceil = arcCeiling(a, x, z) + ARC_CLAIM_EPS;
  if (lo > ceil) return Math.max(lo, a.over);
  // The surface it was flying over has risen past the highest its feet can be, and the arc is falling: the client's own
  // rule has landed it there. (So a forged flight along a bridge ends where an honest one does.)
  if (!(a.over > ceil && isLayerAt(d, x, z, a.over))) { a.beneath = false; return null; }
  const u = highestUnder(d, x, z, ceil);
  if (u === null || a.over - u < HEAD) return a.over;
  if (a.beneath) { a.over = u; a.beneath = false; } else a.beneath = true;
  return null;
}

// A BODY HELD HIGHER THAN ITS ARC. When the client has not said where it landed (the window
// closed) or was not believed (no claim, a claim that is not a layer under the server's own
// position, or one above the ceiling), the server's held height is all that is left, and it may be
// a height the arc cannot still have. This caps it: the ceiling here (plus the claim tolerance), or
// null when the held height is already within the arc and nothing needs correcting.
//
// Why a CAP and not straight to a layer: the commonest honest way to get here is a landing move the
// per-move clamp cut short under network jitter, so the server stands a hair behind the client,
// across a tile edge, and the client's layer (for the tile it really landed on) does not match. The
// landing rescue then runs from the server's height, as it always has, and from the held height
// it finds the deck the client's own rescue finds. Snapping to the lawn under the server's tile
// first would send that rescue to the lawn instead. So handleFell caps, rescues, and only then
// settles onto a real layer under the cap (arcSettle).
export function arcCapHeld(a, x, z, held) {
  const ceil = Math.max(arcCeiling(a, x, z), a.over) + ARC_CLAIM_EPS;
  return held > ceil ? ceil : null;
}

// The real layer a capped body settles on at (x, z): the highest at or under `cap`, else (every
// layer above it) the lowest, the client's own groundBelow fallback. Null over no floor at all.
export function arcSettle(d, x, z, cap) {
  const under = highestUnder(d, x, z, cap);
  return under !== null ? under : lowestLayer(d, x, z);
}

// Cap and settle in one step, for the window closing (nothing to rescue there: the body is still
// in the air on the client, and the next move or landing report carries on from here).
export function arcLandingLayer(a, d, x, z, held) {
  const cap = arcCapHeld(a, x, z, held);
  return cap === null ? null : arcSettle(d, x, z, cap);
}

// THE WINDOW CLOSED and no landing report came: the arc is over all the same. A body the server
// was still holding higher than the arc allows here comes down (arcLandingLayer); one within it
// stays exactly where it is, which is the old behaviour. Called from handleMove (the first move
// after the window) and from the tick (so a client that goes silent is not left standing on air).
export function arcExpire(a, p, d) {
  const down = arcLandingLayer(a, d, p.x, p.z, p.elev || 0);
  if (down !== null) { p.elev = down; arcStats.lowered++; }
  a.landed = true;
}

// May the client's reported landing layer `y` at (x, z) stand? (It is already known to be a real
// layer there, within MAX_LANDING_RISE of the take-off.) Under the ceiling, yes. After the server
// has put the body down itself, the layer it chose (`elevNow`) or lower. And where every layer is
// above the ceiling, the lowest one: the client's own fallback, reported without the move that
// would have triggered the server's forced landing first.
export function arcAllowsLanding(a, d, x, z, y, elevNow) {
  const ceil = arcCeiling(a, x, z) + ARC_CLAIM_EPS;
  if (y <= ceil || y <= a.over + ARC_CLAIM_EPS) return true;
  if (a.landed && y <= elevNow + ARC_CLAIM_EPS) return true;
  const lo = lowestLayer(d, x, z);
  return lo !== null && lo > ceil && Math.abs(y - lo) <= ARC_CLAIM_EPS;
}

// THE CLOCK BOUND: how far from the take-off the body can be `elapsedS` after the jump arrived.
export function arcReachRadius(a, elapsedS) {
  return a.pre + a.v * (Math.max(0, elapsedS) + ARC_TIME_TOL_S);
}

// Cut a move (fromX, fromZ) -> (toX, toZ) back to the circle of radius `r` around the take-off.
// Never pulls a body backwards: if it is already outside (a dash, rounding), the circle through it
// is the bound, so an outward move goes nowhere and an inward one is untouched. Returns the point.
export function arcClampToReach(a, fromX, fromZ, toX, toZ, r) {
  const ox = toX - a.x0, oz = toZ - a.z0;
  const fr = Math.hypot(fromX - a.x0, fromZ - a.z0);
  const R = Math.max(r, fr);
  if (Math.hypot(ox, oz) <= R) return { x: toX, z: toZ };
  // Largest s in [0, 1] with |from + s (to - from) - x0| <= R.
  const mx = toX - fromX, mz = toZ - fromZ;
  const fx = fromX - a.x0, fz = fromZ - a.z0;
  const A = mx * mx + mz * mz;
  if (A < 1e-18) return { x: fromX, z: fromZ };
  const B = 2 * (fx * mx + fz * mz);
  const C = fx * fx + fz * fz - R * R;
  const disc = B * B - 4 * A * C;
  const s = disc < 0 ? 0 : Math.max(0, Math.min(1, (-B + Math.sqrt(disc)) / (2 * A)));
  return { x: fromX + mx * s, z: fromZ + mz * s };
}
