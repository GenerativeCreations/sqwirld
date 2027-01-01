export const LEAP_SPEED_MIN = 7.0;
export const LEAP_SPEED_MAX = 10.5;   // u/s horizontal at full charge
export const LEAP_AIR_STEER = 0.15;   // mid-leap steering, as a fraction of walk speed (a little, not full air control)
export const LEAP_DRAIN = 12;         // extra stamina at FULL charge, on top of the jump's JUMP_CHARGE_DRAIN (= the wall-jump's kick price)
export const LEAP_WINDOW_PAD_MS = 500; // the airborne/drop-window grows by this for a leap (a long low arc lands late and far)
export const LEAP_CLAMP_MARGIN = 1.5;  // handleMove's existing per-move slack (speed * dt * 1.5) — restated here so the budget math is legible
export const CHARGE_WALK_MULT = 0.45;  // crouch-walk speed while winding up a charge (the hold reads as winding up)
export const CHARGE_CROUCH_START = 0.12; // charge (0..1) below which nothing crouches — a TAP never slows a sprint-jump
export const LEAP_LAND_BLEND_MS = 220; // the stretched pose eases back to idle over this after touchdown
// The jump's airborne window, mirrored from server/game.js handleJump (1300 + charge * 400 ms) and
// main.js launchCharged (canGlideUntil). Restated here so leapWindowMs() can be tested against the
// server's actual airborneUntil (test/flows.js pins the two together).
export const JUMP_WINDOW_BASE_MS = 1300;
export const JUMP_WINDOW_CHARGE_MS = 400;

export const clampCharge = (c) => (Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0);

// Horizontal launch speed for a charge in [0,1] (clamped): linear from MIN to MAX.
export function leapSpeed(charge) {
  const c = clampCharge(charge);
  return LEAP_SPEED_MIN + (LEAP_SPEED_MAX - LEAP_SPEED_MIN) * c;
}

// Normalise a wire direction. Returns a unit {dx, dz} or null when the pair is absent, non-finite
// or too short to carry a heading (an old client sends nothing → null → today's vertical jump).
export function normaliseLeapDir(dx, dz) {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return null;
  const len = Math.hypot(dx, dz);
  if (!(len > 1e-6)) return null;
  return { dx: dx / len, dz: dz / len };
}

// How long the server keeps the leap's widened clamp (and the drop-window) open, ms.
export function leapWindowMs(charge) {
  const c = clampCharge(charge);
  return JUMP_WINDOW_BASE_MS + Math.round(c * JUMP_WINDOW_CHARGE_MS) + LEAP_WINDOW_PAD_MS;
}

// The horizontal speed the server's clamp allows during a leap: the launch speed plus the small
// steering budget. `walkSpeed` is BASE_SPEED * (1 + gear moveSpeed) on either side.
export function leapCapSpeed(launchSpeed, walkSpeed) {
  return launchSpeed + walkSpeed * LEAP_AIR_STEER;
}

// The most ground a leap can cover before the server's window closes: cap speed × window × the
// per-move margin, where the cap is built from the LAUNCH speed. `runSpeed` is the ground speed the
// leap took off from (0 standing; walk × SPRINT_MULT off a sprint), so the launch is
// max(leapSpeed(charge), runSpeed), exactly as server/game.js handleJump sets p.leapSpeed (the
// momentum rule both sides apply). Gearless at full charge: 38.12 u standing, 40.43 u off a sprint
// (walk 7 × 1.6 = 11.2 u/s). Before fix/small-batch-0927 there was no `runSpeed` and the helper
// always reported the standing number, 2.3 u short of the sprinting ceiling (plan section 9).
//
// WHAT THIS NUMBER IS: the ceiling of the per-move SPEED clamp alone over ONE leap window, i.e.
// what a forged move stream would get if nothing but that clamp stood in its way. It is not an
// honest leap's reach: a full sprinting leap lands about 13 u out (plan section 7). Until
// fix/leap-landing-check it WAS the anti-cheat budget, and a gap wider than an honest leap but
// inside it was crossable by a forged stream. The server now also bounds every jump by its own arc
// (server/jumparc.js, the helpers below), so a forged stream is held to where the arc could be.
export function leapMaxTravel(charge, walkSpeed = LEAP_SPEED_MIN, runSpeed = 0) {
  const launch = Math.max(leapSpeed(charge), Number.isFinite(runSpeed) ? runSpeed : 0);
  return leapCapSpeed(launch, walkSpeed) * (leapWindowMs(charge) / 1000) * LEAP_CLAMP_MARGIN;
}

// ---------------------------------------------------------------------------------------------
// THE ARC, AS THE SERVER BOUNDS IT (fix/leap-landing-check; plan section 10).
//
// The client owns every jump arc and integrates it (public/js/main.js). The server never simulates
// one, and until this branch its whole model of a body in the air was "hold the take-off height,
// allow drops, for the airborne window". server/jumparc.js now bounds the arc instead, from the
// numbers below. Every one of them is an UPPER bound on what the client's own code can do, which is
// the whole of the honest-play argument: a bound that the honest arc always sits under can never
// refuse it.
//
// The client's arc constants, restated (main.js JUMP_V, GRAVITY, JUMP_CHARGE_BOOST, JUMP_CHARGE_MS;
// test/leapcheck.mjs pins these four to main.js so they cannot drift apart silently).
export const ARC_JUMP_V = 5.4;
export const ARC_GRAVITY = 13;
export const ARC_CHARGE_BOOST = 0.30;
export const ARC_CHARGE_MS = 600;
// THE FRAME. The client's landing test runs once per render frame, so a body can travel one frame
// past the point its feet crossed a layer before it notices. This is the longest frame the bound
// honours: 1/15 s, a client at 15 fps or better. Below that an honest landing at the very edge of
// its reach can be refused (plan section 10 has the trade, and why 1/10 would give the Drey's bridge
// away). It doubles as the frame the client's move cadence can overrun by.
export const ARC_FRAME_S = 1 / 15;
// THE PRE-RUN. The client sends its position every 1/15 s (plus up to one frame), and does not flush
// one when it jumps, so it takes off up to this long after the last position the server has.
export const ARC_PRE_RUN_S = 1 / 15 + ARC_FRAME_S;
// THE CROUCH, for certain. A charge past CHARGE_CROUCH_START drops sprint on the client, but the
// crouch is read one frame before the launch, so only a charge a whole frame (at the 1/10 s the
// client clamps its frame to) past the threshold is sure to have crouched. Below it, the launch may
// still carry a sprint.
export const ARC_CROUCH_SURE = CHARGE_CROUCH_START + 0.1 / (ARC_CHARGE_MS / 1000);
// THE LANDING TEST'S OWN REACH (main.js: groundBelow(x, z, max(foot + 0.25, prevFoot)), and
// shared/dungeon.js groundBelow accepts a layer 0.05 over that). A body lands on a layer up to 0.3
// above its feet, or up to 0.05 above where its feet were a frame ago.
export const ARC_LAND_REACH = 0.3;
export const ARC_GROUND_EPS = 0.05;

// The vertical launch speed of a jump at this charge: main.js launchCharged, exactly.
export function arcLaunchVy(charge) {
  return ARC_JUMP_V * (1 + ARC_CHARGE_BOOST * clampCharge(charge));
}

// The ground speed a jump at this charge could have been running at in the moments before it left
// the ground: a sprint, unless the charge is far enough past the crouch that the crouch-walk (which
// cancels sprint) is certain. `walk` is BASE_SPEED * (1 + gear moveSpeed), `sprintMult` the
// server's SPRINT_MULT. Honey and mud only ever slow this, so they are left out of an upper bound.
export function arcRunSpeed(charge, walk, sprintMult) {
  return clampCharge(charge) >= ARC_CROUCH_SURE ? walk * CHARGE_WALK_MULT : walk * sprintMult;
}

// The fastest the body can travel horizontally at any moment of the arc. A LEAP: the launch (the
// momentum rule, max(leapSpeed(c), the run it came off)) plus the mid-air steer, which rides the
// run speed with the sprint in it (plan section 9 notes that daylight; this bound includes it). A
// plain JUMP: full air control at the sprint. A glide drifts slower than either, so this still holds
// through one.
export function arcAirSpeed(charge, walk, sprintMult, leap) {
  if (!leap) return walk * sprintMult;
  return Math.max(leapSpeed(charge), arcRunSpeed(charge, walk, sprintMult)) + walk * sprintMult * LEAP_AIR_STEER;
}

export const FLIP_V = 4.6;
export const FLIP_RISE = (FLIP_V * FLIP_V) / (2 * ARC_GRAVITY);   // 0.81
export const FLIP_S = 0.5;               // how long the turn takes
export const FLIP_WINDOW_MS = 1700;      // the airborne window from the flip on (a full jump's own, again)
// A somersault out of a leap keeps two thirds of its way (never less than a walk): the extra time in the air would
// otherwise nearly double the longest leap in the game.
export function flipLeapK(v) { return v > 0 ? Math.min(1, Math.max(LEAP_SPEED_MIN, v * 0.67) / v) : 1; }
export function flipVy(vy) { return Math.hypot(Math.max(0, Number.isFinite(vy) ? vy : 0), FLIP_V); }

export const HOLD_DEAD_S = 0.07;
export const HOLD_S = 0.2;
export const HOLD_V = 2.32;
export const HOLD_HANG_S = 0.07;         // a full hold is in the air this much longer than a jump that had all its speed at once
export const holdCharge = (s) => Math.max(0, Math.min(1, (s - HOLD_DEAD_S) / HOLD_S));
// ...and its way over the ground: from the run it came off to a full leap's own speed (a sprint eases down to it); a little
// under LEAP_SPEED_MAX, for the little longer it is in the air.
export function holdSpeed(run, c) { return run + ((run > 10 ? 9.7 : 10.2) - run) * clampCharge(c); }
// Pressed a moment after the edge has gone, or a moment before the ground arrives: both count.
export const COYOTE_MS = 130;
export const STEP_OFF = 0.8;      // a drop under the feet of more than this was an edge (a stair's treads are 0.75 at most)
export const JUMP_EARLY_MS = 200;
export const JUMP_EVERY_MS = 480;        // the server takes one jump in 450 ms (game.js handleJump)

// The arc's rise above its take-off at time t: vy·t − g·t²/2 (negative once it has fallen past it).
export function arcRise(vy, t) {
  return vy * t - 0.5 * ARC_GRAVITY * t * t;
}

// THE CEILING, relative to the take-off layer: the highest layer the client's landing test could
// put the feet on once the body has been in the air for AT LEAST `t` seconds. The arc only falls
// after its apex, so "at least t" means the height at max(t, apex time); the landing test reaches
// ARC_LAND_REACH over the feet, or ARC_GROUND_EPS over where the feet were a frame earlier.
export function arcCeilingRise(vy, t, frame = ARC_FRAME_S) {
  const ta = vy / ARC_GRAVITY;
  const hi = (u) => arcRise(vy, Math.max(u, ta));
  return Math.max(hi(t) + ARC_LAND_REACH, hi(t - frame) + ARC_GROUND_EPS);
}
