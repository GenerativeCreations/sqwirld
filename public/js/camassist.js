
// ---------------------------------------------------------------------------
// The pitch band
// ---------------------------------------------------------------------------
// The rig's designed resting angle: asin(28/44) — the framing every actor pose and every
// zone dressing pass was authored at (restpose.js renders at "pitch 39.5°, six yaws").
export const PITCH_DEFAULT = 0.45; // 26°: with a perspective lens (look.js) this shows the land ahead and a strip of sky, not only the floor

export const PITCH_MIN = 0.14; // 8°: low enough to look out at the horizon and the sky
export const PITCH_MAX = 1.25; // ~72° — nearly top-down, unchanged

// The ABSOLUTE floor, used only where an assist has already been composed on top of the
// player's own pitch. The shipped chase camera drops 0.30 rad off the default and was tuned
// in-game to land at 22.3° with ~0.09 rad of headroom (main.js's CHASE_PITCH_DROP block
// records the rejected alternatives). Clamping that result at the new 25° manual floor
// would silently re-tune a shipped, hand-tuned feature — so it keeps the old floor.
export const PITCH_HARD_MIN = 0.12; // ~7°

export function clampPitch(p, min = PITCH_MIN, max = PITCH_MAX) {
  return p < min ? min : (p > max ? max : p);
}

// ---------------------------------------------------------------------------
// Drag sensitivity — viewport-relative on touch
// ---------------------------------------------------------------------------
// The shipped touch look-drag used a fixed 0.009 rad/px. Because a phone's width changes by
// 2.2× when you rotate it, the SAME gesture meant two different things: a full-width sweep
// turned the camera 201° in portrait and 435° in landscape. Normalising against the axis the
// gesture travels along fixes the meaning — a full sweep is one full turn, in any orientation.
//
// The tradeoff, stated plainly: this makes a full SWEEP consistent, not a fixed number of
// PIXELS. A thumb travels roughly the same physical distance either way, so landscape now
// turns less per thumb-flick than it used to. That is the correct trade for an orbit camera
// (you are aiming at a fraction of a turn, not at a pixel count), and it is the behaviour the
// plan's §2C measured against. The DESKTOP mouse orbit is deliberately left on its fixed
// rad/px: a captured mouse pointer has no screen-edge budget to normalise against.
const FULL_TURN = Math.PI * 2;
// The shipped 0.006/0.009 vertical:horizontal ratio, which the plan found was already right
// (research recommends ~0.7×). Preserved exactly rather than re-picked.
export const PITCH_SENS_RATIO = 2 / 3;
// A freak viewport (a 200px-wide embed, a 4000px ultrawide) must not make the camera unusable.
const SENS_MIN = 0.005;
const SENS_MAX = 0.018;

// The clamp is applied to each axis's own full-turn base and the vertical ratio is applied
// AFTER it, not before: clamping the already-ratioed pitch would silently change the ratio on
// a tall portrait phone (2π/844 × 0.67 = 0.0050, right on the floor), and the 0.67 is the one
// number here the plan found was already correct.
export function orbitSens(vw, vh) {
  const clamp = (v) => (v < SENS_MIN ? SENS_MIN : (v > SENS_MAX ? SENS_MAX : v));
  return {
    yaw: clamp(FULL_TURN / Math.max(1, vw)),
    pitch: clamp(FULL_TURN / Math.max(1, vh)) * PITCH_SENS_RATIO,
  };
}

// ---------------------------------------------------------------------------
// The look-drag: telling a tap apart from a camera drag
// ---------------------------------------------------------------------------
// Region-drag means the ENTIRE non-UI screen is a camera surface. In Genshin that is nearly
// free because the world is not tap-targetable; in SQWIRLD a tap on the world is a first-class
// verb — it talks to townsfolk, opens another squirrel's Trade/Party/Follow menu, and re-aims
// the target lock. So the two verbs are the SAME gesture told apart by one threshold, and the
// plan's §2.4 is the analysis of where that threshold belongs.
//
// THREE things are wrong with the 8px test this replaces, in increasing order of severity:
//
//   1. 8px is at the tight end. A resting thumb drifts 3-6px, and a player tapping a MOVING
//      enemy drifts more than one tapping a static button. Every over-slop tap became a silent
//      camera nudge: the pick never fired and nothing on screen said why. 11px — the middle of
//      the researched 10-12 band — puts the whole tremor band strictly inside the slop.
//
//   2. It had no time gate. A brief press is unambiguously a tap ATTEMPT however much the
//      fingertip rolled, so inside TAP_TIME_MS the tolerance widens to TAP_SLOP_FAST_PX. This
//      is the one place the plan priced a real cost (OQ-2): a deliberate short flick of the
//      camera under 250ms and under 22px now reads as a tap instead. That is the correct trade —
//      a silently failed tap is a worse bug than a lazy flick — and it is bounded, which is why
//      FAST is a second slop rather than an unconditional "brief press = tap".
//
//   3. THE ACTUAL BUG: main.js compared the PER-EVENT delta, reassigning its reference point on
//      every touchmove. A deliberate slow drag delivering 3px per event never tripped 8px at
//      all, so the camera orbited the whole way AND the release still fired a world pick at
//      wherever the finger stopped — a tap you never asked for, at the end of a drag you did.
//      Displacement is measured from the TOUCH-DOWN point here, which is the only reference
//      that cannot be outrun by a slow hand.
//
// And the decision is made ONCE and latches. `dragging` never goes back to false, so returning
// to where you started after a real drag cannot re-arm the pick, and the camera and the pick can
// never both claim the same gesture.
//
// THE DEAD ZONE. move() returns {0,0} until the gesture is a drag, so sub-slop travel reaches
// neither verb — it is not a pick-killer and it is not a camera nudge. The first ~11px (about
// 2mm of thumb) are inert, which is the ordinary drag-threshold behaviour every desktop
// selection rectangle has, and it is what makes the two verbs genuinely exclusive rather than
// merely prioritised.
export const TAP_SLOP_PX = 11;       // deliberate press: the researched 10-12 band
export const TAP_SLOP_FAST_PX = 22;  // inside TAP_TIME_MS: 2x, and BOUNDED — a real flick still drags
export const TAP_TIME_MS = 250;      // the "this was obviously a tap" window

// State lives in the returned closure, which main.js owns — the module itself stays stateless,
// so two callers (or a test and the client) can never see each other's gesture.
export function createLookGesture(opts = {}) {
  const slop = opts.slop ?? TAP_SLOP_PX;
  const fastSlop = opts.fastSlop ?? TAP_SLOP_FAST_PX;
  const tapMs = opts.tapMs ?? TAP_TIME_MS;
  let ox = 0, oy = 0;   // where the finger landed — the displacement reference
  let lx = 0, ly = 0;   // where it was last sampled — the per-frame delta reference
  let t0 = 0;
  let dragging = false;
  let active = false;
  return {
    get dragging() { return dragging; },
    get active() { return active; },
    start(x, y, now) {
      ox = lx = x; oy = ly = y; t0 = now; dragging = false; active = true;
    },
    // Returns the pixels the CAMERA should turn by this move — {0,0} while the gesture is
    // still inside the dead zone. Manhattan distance, matching what it replaces: it is
    // cheaper than a hypot on a hot touch path and differs from it by at most √2, which is
    // inside the tuning tolerance of a threshold chosen to the nearest pixel.
    move(x, y, now) {
      if (!active) return { dx: 0, dy: 0 };
      if (!dragging) {
        const dist = Math.abs(x - ox) + Math.abs(y - oy);
        if (dist > ((now - t0) <= tapMs ? fastSlop : slop)) dragging = true;
      }
      const d = dragging ? { dx: x - lx, dy: y - ly } : { dx: 0, dy: 0 };
      lx = x; ly = y;
      return d;
    },
    // True when the release should fire a world pick. Consumes the gesture, so a
    // touchend followed by a touchcancel for the same finger can never pick twice.
    end() {
      const tap = active && !dragging;
      active = false;
      return tap;
    },
    // For a takeover (the editor claiming the press mid-drag): drop the gesture without picking.
    cancel() { active = false; dragging = false; },
  };
}

// ---------------------------------------------------------------------------
// Pitch auto-reset (the Genshin-class assist)
// ---------------------------------------------------------------------------
// "Pull the camera down toward your squirrel for a look, and have it settle back to the
// readable isometric angle on its own" — which is what makes a low pitch a temporary READ
// rather than a state you have to undo by hand. Genshin ships this ON by default.
//
// INTENT WINS is the governing rule (Nesky, GDC), and it is the whole reason this is gated on
// an idle window rather than run every frame: the instant the player touches ANY camera
// control the assist stops, and it does not resume until they have stopped for IDLE_MS. The
// shipped chase camera already honours the same rule at its yaw trail — this reuses the idea,
// not a second copy of the guard.
export const PITCH_ASSIST_IDLE_MS = 1500; // quiet time before the ease starts
export const PITCH_ASSIST_EASE = 3.6;     // per-second lerp rate; closes ~95% of the gap in 800ms

export function pitchAssistDue(now, lastCamInputAt, idleMs = PITCH_ASSIST_IDLE_MS) {
  return now - lastCamInputAt >= idleMs;
}

// One frame of the ease. Frame-rate independent (rate × dt, capped at 1 so a long frame can
// never overshoot past the target), and it SNAPS the last sliver: without that the lerp
// asymptotes forever and the assist would count as "still running" indefinitely, holding the
// camera in a state the player can't tell from arrived.
export function pitchAssistStep(pitch, target, dt, rate = PITCH_ASSIST_EASE) {
  const d = target - pitch;
  if (Math.abs(d) < 1e-3) return target;
  return pitch + d * Math.min(1, dt * rate);
}

// ---------------------------------------------------------------------------
// Name-tag size vs zoom
// ---------------------------------------------------------------------------
// Nameplates are THREE.Sprites parented to the actor, so they are sized in WORLD units and an
// orthographic frame that halves in size draws them twice as big. That was invisible while the
// zoom ceiling was 2.4; raising it to 5.0 (the zoom-band work) made the plate balloon to 2.5× the
// framing it was authored at, covering the squirrel it labels. The zoom-band commit called this
// out and deliberately did not fix it inside a clamp change — this is that follow-up.
//
// The fix is the ordinary billboard trick, restricted to the half of the range that has the
// problem: ABOVE the resting zoom the sprite is scaled by ref/zoom, which cancels the frame's
// shrink exactly and holds the plate at a constant SCREEN size. Below the resting zoom nothing
// happens (factor 1): the same arithmetic run downward would INFLATE plates as you zoom out, and
// a wall of giant nameplates over a distant crowd is a worse failure than a small one. Zooming
// out already shrinks them on screen and always has — that behaviour is deliberately preserved.
//
// The floor exists for the EDITOR, whose band goes to zoom 10 (EDIT_ZOOM_MAX) — 5× the reference,
// where a strict inverse would leave the plate's world geometry a fifth of a unit tall. It binds
// nowhere in the gameplay band (5.0 / 2.0 = 0.40 > 0.34), so gameplay gets the exact cancellation
// and only the editor's extreme close-up trades a little constancy for a plate that still exists.
export const TAG_SCALE_MIN = 0.34;
// refZoom is a REQUIRED argument, not a default: the resting zoom is main.js's PLAY_ZOOM and a
// second copy of it here is how two numbers that must agree stop agreeing.
export function tagScale(zoom, refZoom) {
  if (!(zoom > refZoom)) return 1;
  const f = refZoom / zoom;
  return f < TAG_SCALE_MIN ? TAG_SCALE_MIN : f;
}

export const TAG_MAX_FRAC = 0.20;  // owner's acceptance target: "name tag ≲ 20% of screen width"
export const TAG_REF_WIDTH = 2.6;  // the widest ordinary plate (actors.js createNameTag), world units
export function tagFrameFit(frameWorldW, refWidth = TAG_REF_WIDTH, maxFrac = TAG_MAX_FRAC) {
  if (!(frameWorldW > 0)) return 1;
  return Math.min(1, (maxFrac * frameWorldW) / refWidth);
}

// The one factor main.js applies. TIGHTEST CONSTRAINT WINS — the two terms answer different
// questions ("did the frame shrink under you" vs "is the plate too big for this frame") and both
// are ≤ 1, so min() composes them without either being able to undo the other. The floor is
// applied once, at the end, so it bounds the composed result rather than one term of it.
export function tagScaleFor(zoom, refZoom, frameWorldW) {
  const f = Math.min(tagScale(zoom, refZoom), tagFrameFit(frameWorldW));
  return f < TAG_SCALE_MIN ? TAG_SCALE_MIN : f;
}

export const MIN_ASPECT = 1.2;

// Half-extents for an ortho camera of half-height `viewSize` at the given viewport. Pure, so
// test/mobileparity.mjs can measure tiles-across rather than read the expression back.
export function frustumHalf(vw, vh, viewSize) {
  const aspect = (vw > 0 && vh > 0) ? vw / vh : 1;
  const s = viewSize * Math.max(1, MIN_ASPECT / aspect);
  return { aspect, halfW: s * aspect, halfH: s };
}

// ---------------------------------------------------------------------------
// Zoom coupling — the frame follows the angle
// ---------------------------------------------------------------------------
// Pitching down in an ORTHOGRAPHIC frame does not buy depth, it buys a STRETCHED FLOOR: the same
// screen-height covers 30.6 world units of ground at the 25° floor against 20.4 at the designed
// 39.5° — half again as much terrain dumped into the shot, with no perspective convergence to
// sell it as distance (plan §1.2). That is what the coupling cancels: measured against the
// shipped rig, 1.30x at the floor pulls the frame back to 23.5 units of ground depth, so tilting
// down changes the ANGLE without also changing how much world is in the picture.
//
// STATED CAREFULLY, because the intuitive version of this is backwards and I had it backwards
// first: a vertical object does NOT shrink as you tilt down. It projects to h*cos(p) of screen-
// vertical, and cos RISES as p falls, so a 1.4u squirrel goes 8.3% -> 9.7% of frame height on its
// own between 39.5 and the floor. The coupling is not rescuing the subject from shrinking; it is
// stopping the BACKGROUND from doubling. With it the squirrel reaches 12.7%, which is what makes
// "angle it down toward my squirrel" read as framing the squirrel rather than surveying the
// terrain behind it. (All four figures measured against the shipped rig, not derived.)
//
// 1.0 at the designed angle and above (so nothing changes for a player who never tilts), rising
// linearly to 1 + PITCH_ZOOM_GAIN at the floor. Linear rather than eased on purpose: this rides
// a control the player is actively holding, and an eased response to a held control reads as the
// control being laggy rather than as the camera being smooth.
export const PITCH_ZOOM_GAIN = 0.30;
export const followHeight = (y, jumpY) => y + Math.min(0, jumpY || 0);

export function easeFoot(at, to, dt) {
  if (at === null || !Number.isFinite(at) || Math.abs(to - at) > 6) return to;
  const gap = Math.abs(to - at), hl = 0.2 / (1 + gap * gap * 1.2);
  return to + (at - to) * Math.pow(0.5, dt / hl);
}

export function pitchZoom(pitch, gain = PITCH_ZOOM_GAIN) {
  const span = PITCH_DEFAULT - PITCH_MIN;
  if (!(span > 0)) return 1;
  const t = (PITCH_DEFAULT - pitch) / span; // 0 at the designed angle, 1 at the floor
  return 1 + gain * (t < 0 ? 0 : (t > 1 ? 1 : t));
}

// ---------------------------------------------------------------------------
// Keyboard pitch rate
// ---------------------------------------------------------------------------
// Matches the feel of the yaw keys, which integrate camSpin at 2.4 rad/s. Pitch travels a
// much shorter distance (the whole band is 0.81 rad vs yaw's unbounded turn), so a slower
// rate gives roughly the same "held for a beat = a meaningful change" response: 0.9 rad/s
// crosses the entire band in ~0.9s.
export const PITCH_KEY_RATE = 0.9; // rad/s

// ROUND A GREAT TRUNK. Going up a stair pegged round a tree, half of every turn is on the side the lens cannot see. The
// view comes round with you, and only as far as it has to: until the line from you to the lens just clears the bark.
// `trunks` are { x, z, r, y0, y1 } in world units. Gives back how far to turn (radians), 0 when nothing is in the way.
export const ROUND = Object.freeze({ near: 7, clear: 0.34, rate: 2.6, quiet: 1600 });
export function roundTrunk(yaw, x, y, z, trunks) {
  let best = null, bd = Infinity;
  for (const t of trunks || []) { if (y + 4 < t.y0 || y > t.y1 - 1) continue; const d = Math.hypot(x - t.x, z - t.z) - t.r; if (d < ROUND.near && d < bd) { bd = d; best = t; } }
  if (!best) return 0;
  const dx = x - best.x, dz = z - best.z, dist = Math.hypot(dx, dz); if (dist < 0.5) return 0;
  const off = yaw - Math.atan2(dx, dz), a = Math.atan2(Math.sin(off), Math.cos(off)), most = Math.PI - Math.asin(Math.min(1, best.r / dist)) - ROUND.clear;
  return Math.abs(a) <= most ? 0 : Math.sign(a) * most - a;
}

export function glideTo(st, to, dt, time, most = Infinity) {
  const d = Math.min(0.05, Math.max(0, dt)), w = 2 / time, x = w * d, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const lim = most * time, off = Math.max(-lim, Math.min(lim, st.at - to)), aim = st.at - off, q = (st.v + w * off) * d;
  st.v = (st.v - w * q) * e; st.at = aim + (off + q) * e;
  return st.at;
}

// THE RISING LENS, kept calm. `ask` is how far up the lens would like to be right now (0 when the view is clear).
// It has to go on asking for a moment before the lens sets off, it climbs gently, and it stays up until nothing
// has asked for that height for a good while: rocks go by as you run, and a lens that answered each one would nod.
export const RISE = Object.freeze({ wait: 0.3, hold: 2.6, step: 0.08, up: 0.75, down: 0.3, pull: 9 });
export function createRise() { return { now: 0, v: 0, want: 0, asked: 0, low: 0, peak: 0 }; }
export function askRise(st, ask, dt) {
  if (ask > st.want + RISE.step) { st.asked += dt; st.low = 0; st.peak = 0; if (st.asked >= RISE.wait) { st.want = ask; st.asked = 0; } return; }
  st.asked = 0;
  if (ask >= st.want - RISE.step) { st.low = 0; st.peak = 0; return; }
  st.low += dt; st.peak = Math.max(st.peak, ask);
  if (st.low >= RISE.hold) { st.want = st.peak; st.low = 0; st.peak = 0; }
}
export function moveRise(st, dt) {
  const d = Math.min(0.05, dt), a = RISE.pull * RISE.pull / 9 * (st.want - st.now) - 2 * RISE.pull / 3 * st.v; // a damped spring, so it starts and stops softly
  st.v = Math.max(-RISE.down, Math.min(RISE.up, st.v + a * d)); st.now = Math.max(0, st.now + st.v * d);
  if (st.want === 0 && st.now < 0.001 && Math.abs(st.v) < 0.01) { st.now = 0; st.v = 0; }
  return st.now;
}
