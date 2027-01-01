
import { bindJoystick, bindRotateStrip, isRingSprint, SPRINT_RING } from '../public/js/touchinput.js';
// Section E drives the look-drag's tap-vs-drag reducer, which lives in camassist.js for the same
// reason the pitch band and the drag sensitivity do: pure, so a test can assert the BEHAVIOUR
// rather than assert that main.js mentions a number.
import * as camassist from '../public/js/camassist.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// ---------------------------------------------------------------------------
// Minimal DOM stub
// ---------------------------------------------------------------------------
const captures = new Map(); // pointerId -> element holding the capture

class El {
  constructor(id, rect = { left: 0, top: 0, width: 0, height: 0 }) {
    this.id = id;
    this.rect = rect;
    this.style = {};
    this.parent = null;
    this.handlers = new Map();
    const set = new Set();
    this.classList = {
      add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
    };
  }

  addEventListener(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  getBoundingClientRect() { return this.rect; }

  closest(sel) {
    for (let n = this; n; n = n.parent) if (sel === `#${n.id}`) return n;
    return null;
  }

  setPointerCapture(pointerId) { captures.set(pointerId, this); }

  releasePointerCapture(pointerId) {
    if (captures.get(pointerId) === this) captures.delete(pointerId);
  }

  // Fires `ev` on this node then walks up the parent chain, exactly like bubbling.
  bubble(type, ev) {
    for (let n = this; n; n = n.parent) {
      for (const fn of n.handlers.get(type) || []) fn(ev);
    }
  }
}

function pointer(type, target, { pointerId, clientX = 0, clientY = 0 }) {
  // Pointer capture retargets everything after pointerdown to the capturing element.
  const holder = type === 'pointerdown' ? null : captures.get(pointerId);
  const node = holder || target;
  const ev = { type, pointerId, clientX, clientY, target: node, preventDefault() {} };
  node.bubble(type, ev);
  // A release drops the capture the way the browser does, after the handlers ran.
  if (type === 'pointerup' || type === 'pointercancel') captures.delete(pointerId);
}

function touchEvent(type, target, changed, live) {
  const mk = (t) => ({ identifier: t.id, clientX: t.x, clientY: t.y, target });
  const ev = {
    type, target, changedTouches: changed.map(mk), touches: live.map(mk), preventDefault() {},
  };
  target.bubble(type, ev);
}

// #joy-zone's real geometry at 375x812: left 0, top 365, 169 wide, 447 tall.
// The base is the 110px ring parked at left 96 / bottom 104 -> centre (96, 653).
const BASE_RECT = { left: 41, top: 598, width: 110, height: 110 };
const CX = BASE_RECT.left + BASE_RECT.width / 2;
const CY = BASE_RECT.top + BASE_RECT.height / 2;

function makeStage() {
  captures.clear();
  const zone = new El('joy-zone', { left: 0, top: 365, width: 169, height: 447 });
  const base = new El('joy-base', BASE_RECT);
  const nub = new El('joy-nub');
  const attack = new El('btn-attack', { left: 281, top: 658, width: 76, height: 76 });
  // Consumable slot 1 — the closest HUD control to the movement thumb, and the one
  // players reported "moves the joystick instead of using the item".
  const slot1 = new El('hotslot-1', { left: 108, top: 657, width: 56, height: 56 });
  base.parent = zone;
  nub.parent = base;
  const vec = { x: 0, y: 0, active: false };
  const attacks = { presses: 0, releases: 0 };
  const slotTaps = { count: 0 };
  // The attack button as main.js binds it: press on down, stop the hold-repeat on up.
  attack.addEventListener('pointerdown', () => { attacks.presses++; });
  attack.addEventListener('touchstart', () => { attacks.presses++; });
  attack.addEventListener('pointerup', () => { attacks.releases++; });
  attack.addEventListener('touchend', () => { attacks.releases++; });
  slot1.addEventListener('pointerdown', () => { slotTaps.count++; });
  slot1.addEventListener('touchstart', () => { slotTaps.count++; });
  return { zone, base, nub, attack, slot1, vec, attacks, slotTaps };
}

// ---------------------------------------------------------------------------
// The PRE-FIX joystick, transcribed verbatim from main.js @28fe536 (bindTouchControls),
// so the "proven to fail first" half of the gate runs real old code, not a paraphrase.
// ---------------------------------------------------------------------------
function legacyBindJoystick({ zone, base, nub, radius, vec, onPark }) {
  let joyId = null;
  let originX = 0;
  let originY = 0;
  const RADIUS = radius;

  zone.addEventListener('touchstart', (e) => {
    const touch = e.changedTouches[0];
    joyId = touch.identifier;
    const r = base.getBoundingClientRect();
    originX = r.left + r.width / 2;
    originY = r.top + r.height / 2;
    base.classList.add('grabbing');
    let dx = touch.clientX - originX; let dy = touch.clientY - originY;
    const d = Math.hypot(dx, dy);
    if (d > RADIUS) { dx = (dx / d) * RADIUS; dy = (dy / d) * RADIUS; }
    nub.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    vec.x = dx / RADIUS;
    vec.y = dy / RADIUS;
    vec.active = true;
  });

  zone.addEventListener('touchmove', (e) => {
    for (const touch of e.changedTouches) {
      if (touch.identifier !== joyId) continue;
      let dx = touch.clientX - originX;
      let dy = touch.clientY - originY;
      const d = Math.hypot(dx, dy);
      if (d > RADIUS) { dx = (dx / d) * RADIUS; dy = (dy / d) * RADIUS; }
      nub.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      vec.x = dx / RADIUS;
      vec.y = dy / RADIUS;
    }
  });

  const endJoy = (e) => {
    for (const touch of e.changedTouches) {
      if (touch.identifier !== joyId) continue;
      joyId = null;
      vec.x = 0;
      vec.y = 0;
      vec.active = false;
      onPark();
    }
  };
  zone.addEventListener('touchend', endJoy);
  zone.addEventListener('touchcancel', endJoy);
}

// ---------------------------------------------------------------------------
console.log('\nA. PRE-FIX handler (main.js @28fe536) — this is the bug, it must fail here');
{
  const s = makeStage();
  let parks = 0;
  legacyBindJoystick({ zone: s.zone, base: s.base, nub: s.nub, radius: 48, vec: s.vec, onPark: () => { parks++; } });

  // thumb 1 holds the stick pushed right
  touchEvent('touchstart', s.zone, [{ id: 1, x: CX + 40, y: CY }], [{ id: 1, x: CX + 40, y: CY }]);
  ok(Math.round(s.vec.x * 48) === 40 && s.vec.active, 'legacy: finger 1 grabs the stick and pushes right');

  // a second finger lands somewhere else in the (huge) #joy-zone — chat panel corner
  touchEvent('touchstart', s.zone, [{ id: 2, x: 20, y: 760 }], [{ id: 1, x: CX + 40, y: CY }, { id: 2, x: 20, y: 760 }]);
  const stolen = Math.round(s.vec.x * 48) !== 40;
  ok(stolen, 'legacy BUG reproduced: the second finger REASSIGNS the stick (movement vector jumps)');

  // ...and when the intruder lifts, movement stops although finger 1 never moved
  touchEvent('touchend', s.zone, [{ id: 2, x: 20, y: 760 }], [{ id: 1, x: CX + 40, y: CY }]);
  ok(!s.vec.active && s.vec.x === 0 && s.vec.y === 0,
    'legacy BUG reproduced: lifting the second finger ZEROES movement with finger 1 still on the stick');

  // finger 1's own moves are now ignored entirely — the stick is dead until re-grabbed
  touchEvent('touchmove', s.zone, [{ id: 1, x: CX - 40, y: CY }], [{ id: 1, x: CX - 40, y: CY }]);
  ok(s.vec.x === 0 && !s.vec.active, 'legacy BUG reproduced: finger 1 can no longer steer at all');
  ok(parks === 1, 'legacy: the stick was parked out from under the steering thumb');
}

// Run section B against the PRE-FIX handler to watch it fail on the very assertions
// the fix exists to satisfy (the "proven to fail first" evidence):
//     SQW_TOUCH_LEGACY=1 node test/touchmulti.mjs
// Legacy speaks touch events, so this mode also routes the gestures as touch events.
const LEGACY = !!process.env.SQW_TOUCH_LEGACY;

console.log(`\nB. ${LEGACY ? 'PRE-FIX handler under the SHIPPED assertions (expect failures)' : 'SHIPPED handler (public/js/touchinput.js) — same gestures, must hold up'}`);
{
  const s = makeStage();
  let releases = 0;
  const live = new Map(); // pointerId -> {x, y}, for the legacy mode's TouchList shim
  if (LEGACY) {
    legacyBindJoystick({
      zone: s.zone, base: s.base, nub: s.nub, radius: 48, vec: s.vec, onPark: () => { releases++; },
    });
  } else {
    bindJoystick({
      zone: s.zone,
      base: s.base,
      nub: s.nub,
      radius: 48,
      onVec: (x, y) => { s.vec.x = x; s.vec.y = y; s.vec.active = true; },
      onRelease: () => { releases++; s.vec.x = 0; s.vec.y = 0; s.vec.active = false; },
    });
  }
  // In legacy mode the same gesture script is replayed as touch events (what the old
  // handler listens for), so both halves are driven by an identical sequence of fingers.
  const fire = (type, target, { pointerId, clientX = 0, clientY = 0 }) => {
    if (!LEGACY) return pointer(type, target, { pointerId, clientX, clientY });
    const T = { pointerdown: 'touchstart', pointermove: 'touchmove', pointerup: 'touchend', pointercancel: 'touchcancel' }[type];
    if (type === 'pointerup' || type === 'pointercancel') live.delete(pointerId);
    else live.set(pointerId, { x: clientX, y: clientY });
    const all = [...live.entries()].map(([id, q]) => ({ id, x: q.x, y: q.y }));
    return touchEvent(T, target, [{ id: pointerId, x: clientX, y: clientY }], all);
  };

  fire('pointerdown', s.zone, { pointerId: 1, clientX: CX + 40, clientY: CY });
  ok(Math.round(s.vec.x * 48) === 40 && s.vec.active, 'finger 1 grabs the stick and pushes right');
  ok(captures.get(1) === s.zone, 'the joystick CAPTURED its pointer (no other handler can take it)');

  // --- attack, with the stick still held ---
  fire('pointerdown', s.attack, { pointerId: 2, clientX: 319, clientY: 696 });
  ok(s.attacks.presses === 1, 'attack fires while the stick is held');
  ok(Math.round(s.vec.x * 48) === 40 && s.vec.active, 'the stick is undisturbed by the attack press');

  fire('pointermove', s.zone, { pointerId: 1, clientX: CX - 40, clientY: CY });
  ok(Math.round(s.vec.x * 48) === -40, 'still steering while attack is HELD');

  fire('pointerup', s.attack, { pointerId: 2, clientX: 319, clientY: 696 });
  ok(s.attacks.releases === 1 && s.vec.active, 'releasing attack does not release the stick');

  // three more attack taps without ever lifting the steering thumb
  for (let i = 0; i < 3; i++) {
    fire('pointerdown', s.attack, { pointerId: 10 + i, clientX: 319, clientY: 696 });
    fire('pointerup', s.attack, { pointerId: 10 + i, clientX: 319, clientY: 696 });
  }
  ok(s.attacks.presses === 4, 'every follow-up attack tap registers while moving');
  ok(Math.round(s.vec.x * 48) === -40 && s.vec.active, 'the movement vector never wavered across all of it');

  // --- the exact gesture that broke the legacy handler ---
  fire('pointerdown', s.zone, { pointerId: 3, clientX: 20, clientY: 760 });
  ok(Math.round(s.vec.x * 48) === -40, 'a stray second finger inside #joy-zone does NOT steal the stick');
  fire('pointerup', s.zone, { pointerId: 3, clientX: 20, clientY: 760 });
  ok(s.vec.active && Math.round(s.vec.x * 48) === -40, 'and lifting that stray finger does NOT stop movement');
  ok(releases === 0, 'no spurious release fired while the real finger was still down');

  // --- capture keeps the gesture even when the thumb slides right off the control ---
  fire('pointermove', s.attack, { pointerId: 1, clientX: 300, clientY: 690 });
  ok(s.vec.active && s.vec.x > 0.9 && Math.hypot(s.vec.x, s.vec.y) > 0.99,
    'the steering thumb sliding onto the attack button still drives the stick (pointer capture), not the button');
  ok(s.attacks.presses === 4, '...and does not fire a phantom attack');

  const vecBefore = { x: s.vec.x, y: s.vec.y };
  fire('pointerdown', s.slot1, { pointerId: 5, clientX: 136, clientY: 685 });
  ok(s.slotTaps.count === 1, 'the tap reaches the hotbar slot');
  ok(s.vec.x === vecBefore.x && s.vec.y === vecBefore.y && s.vec.active,
    'tapping hotbar slot 1 with the stick held does NOT move the joystick');
  fire('pointerup', s.slot1, { pointerId: 5, clientX: 136, clientY: 685 });
  ok(s.vec.x === vecBefore.x && s.vec.active && releases === 0,
    '...and lifting off the slot does not park the stick or stop movement');

  fire('pointerup', s.zone, { pointerId: 1, clientX: 300, clientY: 690 });
  ok(releases === 1 && !s.vec.active, 'lifting the owning finger releases exactly once');
  ok(!captures.has(1), 'the capture is handed back on release');

  // --- the stick is grabbable again straight after ---
  fire('pointerdown', s.zone, { pointerId: 4, clientX: CX, clientY: CY - 40 });
  ok(s.vec.active && Math.round(s.vec.y * 48) === -40, 're-grabbing works immediately with a fresh pointer id');
  fire('pointercancel', s.zone, { pointerId: 4, clientX: CX, clientY: CY - 40 });
  ok(releases === 2 && !s.vec.active, 'pointercancel (browser gesture takeover) releases cleanly — never a stuck stick');
}

console.log('\nC. Rotate thumb strip (vertical slide = spin, tap = one notch)');
{
  captures.clear();
  const strip = new El('rot-strip', { left: 329, top: 318, width: 34, height: 74 });
  const up = new El('rot-left', { left: 331, top: 320, width: 30, height: 30 });
  const down = new El('rot-right', { left: 331, top: 360, width: 30, height: 30 });
  up.parent = strip;
  down.parent = strip;
  const spins = [];
  const notches = [];
  const tilts = [];
  bindRotateStrip({
    strip,
    travel: 56,
    tapSlop: 8,
    dirOf: (t) => (t && t.closest && t.closest('#rot-right') ? -1 : 1),
    onSpin: (v) => spins.push(Number(v.toFixed(3))),
    onNotch: (d) => notches.push(d),
    onPitch: (v) => tilts.push(Number(v.toFixed(3))),
  });

  // a plain tap on the top arrow: down, up, never moved
  pointer('pointerdown', up, { pointerId: 1, clientX: 346, clientY: 335 });
  pointer('pointerup', up, { pointerId: 1, clientX: 346, clientY: 335 });
  ok(notches.length === 1 && notches[0] === 1, 'a tap on ⟲ still steps ONE notch (direction +1)');
  ok(spins.every((v) => v === 0), 'a tap never starts a continuous spin');

  // a tap on the bottom arrow steps the other way
  pointer('pointerdown', down, { pointerId: 2, clientX: 346, clientY: 375 });
  pointer('pointerup', down, { pointerId: 2, clientX: 346, clientY: 375 });
  ok(notches.length === 2 && notches[1] === -1, 'a tap on ⟳ steps one notch the other way');

  // a slide: hold the thumb 28px above where it landed -> half-speed spin, one sign
  spins.length = 0;
  notches.length = 0;
  pointer('pointerdown', strip, { pointerId: 3, clientX: 346, clientY: 355 });
  pointer('pointermove', strip, { pointerId: 3, clientX: 346, clientY: 355 - 28 });
  ok(spins[spins.length - 1] === 0.5, 'sliding UP 28px of 56px travel spins at half rate (+0.5)');
  pointer('pointermove', strip, { pointerId: 3, clientX: 346, clientY: 355 + 56 });
  ok(spins[spins.length - 1] === -1, 'sliding DOWN past full travel spins the other way, clamped to -1');
  ok(strip.classList.contains('spinning'), 'the strip lights up while spinning');
  pointer('pointerup', strip, { pointerId: 3, clientX: 346, clientY: 355 + 56 });
  ok(spins[spins.length - 1] === 0, 'releasing stops the spin');
  ok(notches.length === 0, 'a slide never also fires a notch step');
  ok(!strip.classList.contains('spinning'), 'the highlight clears on release');

  // --- THE SECOND AXIS (plan 2A): horizontal slide tilts, and it is ADDITIVE ---
  // Everything asserted above this line is the shipped vertical-slide-spins behaviour, unchanged
  // on purpose: 2A is implemented by giving the strip an axis it did not have, not by swapping
  // the axis it did. See bindRotateStrip's header for why that departs from the plan's mapping.
  {
    spins.length = 0;
    notches.length = 0;
    tilts.length = 0;
    pointer('pointerdown', strip, { pointerId: 7, clientX: 346, clientY: 355 });
    pointer('pointermove', strip, { pointerId: 7, clientX: 346 - 28, clientY: 355 });
    ok(tilts[tilts.length - 1] === 0.5, 'sliding LEFT 28px of 56px travel tilts at half rate (+0.5 = up/overhead)');
    ok(spins[spins.length - 1] === 0, '…and a purely horizontal slide does not spin');
    pointer('pointermove', strip, { pointerId: 7, clientX: 346 + 84, clientY: 355 });
    ok(tilts[tilts.length - 1] === -1, 'sliding RIGHT past full travel tilts the other way (down toward the squirrel), clamped to -1');
    // A diagonal drives both at once — the two axes are independent, not a mode switch.
    pointer('pointermove', strip, { pointerId: 7, clientX: 346 + 28, clientY: 355 - 28 });
    ok(spins[spins.length - 1] === 0.5 && tilts[tilts.length - 1] === -0.5,
      'a diagonal spins AND tilts at once — independent axes, not a mode');
    pointer('pointerup', strip, { pointerId: 7, clientX: 346 + 28, clientY: 355 - 28 });
    ok(spins[spins.length - 1] === 0 && tilts[tilts.length - 1] === 0, 'releasing stops BOTH axes');
    ok(notches.length === 0, '…and a two-axis slide still never fires a notch');
  }
  // A horizontal slide alone must count as a slide, or the strip would tilt AND then step a
  // yaw notch on release — the tap/slide test has to see both axes.
  {
    notches.length = 0;
    pointer('pointerdown', up, { pointerId: 8, clientX: 346, clientY: 335 });
    pointer('pointermove', up, { pointerId: 8, clientX: 346 - 30, clientY: 335 });
    pointer('pointerup', up, { pointerId: 8, clientX: 346 - 30, clientY: 335 });
    ok(notches.length === 0, 'a purely horizontal slide off an arrow is a tilt, not a tap-notch');
  }
  // The pitch axis is OPTIONAL: bindRotateStrip must still work for a caller that wants yaw only.
  {
    const bare = new El('rot-strip-2', { left: 0, top: 0, width: 34, height: 74 });
    let last = null;
    bindRotateStrip({ strip: bare, travel: 56, onSpin: (v) => { last = v; }, onNotch: () => {} });
    pointer('pointerdown', bare, { pointerId: 9, clientX: 10, clientY: 40 });
    pointer('pointermove', bare, { pointerId: 9, clientX: 40, clientY: 40 });
    pointer('pointerup', bare, { pointerId: 9, clientX: 40, clientY: 40 });
    ok(last === 0, 'omitting onPitch is safe — no throw, and the yaw axis is unaffected');
  }

  // scoping: a gesture that STARTS on the canvas is never captured by the strip
  spins.length = 0;
  const canvas = new El('game');
  pointer('pointerdown', canvas, { pointerId: 4, clientX: 180, clientY: 480 });
  pointer('pointermove', canvas, { pointerId: 4, clientX: 346, clientY: 320 });
  pointer('pointerup', canvas, { pointerId: 4, clientX: 346, clientY: 320 });
  ok(spins.length === 0 && notches.length === 0, 'a drag starting on the game canvas never reaches the strip');

  // and a second finger cannot hijack a live slide
  pointer('pointerdown', strip, { pointerId: 5, clientX: 346, clientY: 355 });
  pointer('pointermove', strip, { pointerId: 5, clientX: 346, clientY: 327 });
  const held = spins[spins.length - 1];
  pointer('pointerdown', strip, { pointerId: 6, clientX: 346, clientY: 390 });
  pointer('pointermove', strip, { pointerId: 6, clientX: 346, clientY: 300 });
  ok(spins[spins.length - 1] === held, 'a second finger on the strip cannot hijack a live slide');
  pointer('pointerup', strip, { pointerId: 5, clientX: 346, clientY: 327 });
}

console.log('\nD. Sprint on the joystick outer ring');
{
  // main.js feeds this into the SAME local `sprinting` flag ShiftLeft sets, which is
  // element [4] of the {t:'m'} move message; the server re-derives p.sprinting from it
  // (game.js handleMove) and applies its own stamina gate. No parallel sprint path.
  ok(SPRINT_RING > 0.5 && SPRINT_RING < 1, `the ring threshold is a real outer band (${SPRINT_RING} of full throw)`);
  ok(isRingSprint({ x: 0, y: -1, active: true }) === true, 'full deflection sprints');
  ok(isRingSprint({ x: 0, y: -0.9, active: true }) === true, 'just past the ring sprints');
  ok(isRingSprint({ x: 0, y: -0.8, active: true }) === false, 'inside the ring walks');
  ok(isRingSprint({ x: 0.62, y: -0.62, active: true }) === true, 'the band is radial, not per-axis (diagonal at 0.88 sprints)');
  ok(isRingSprint({ x: 0.6, y: -0.6, active: true }) === false, '...and a shorter diagonal (0.85 - epsilon) does not');
  ok(isRingSprint({ x: 0, y: -1, active: false }) === false, 'a stale vector with no finger down never sprints');
  ok(isRingSprint(null) === false, 'no vector at all is not a sprint');
}

console.log('\nE. The look-drag: tap-vs-drag disambiguation');
{
  const SLOP = camassist.TAP_SLOP_PX;
  const FAST = camassist.TAP_SLOP_FAST_PX;
  const TAPMS = camassist.TAP_TIME_MS;

  // §2.4: "8 px is at the tight end. A resting thumb on a phone drifts 3-6 px." The retune is
  // 10-12 px, so the drift band must sit strictly inside the slop with room to spare.
  ok(SLOP >= 10 && SLOP <= 12, `tap slop is in the researched 10-12px band (${SLOP}px)`);
  ok(SLOP > 6, 'the 3-6px resting-thumb tremor band falls strictly inside the slop');
  ok(FAST > SLOP, 'a brief press gets a WIDER tolerance than a deliberate one');
  ok(TAPMS >= 200 && TAPMS <= 300, `the time gate is the researched ~250ms (${TAPMS}ms)`);

  // Drive a whole gesture and report what the camera got and whether the release picks.
  // `steps` are [x, y, tMs] triples; the first is the touch-down.
  const runGesture = (steps, opts) => {
    const g = camassist.createLookGesture(opts);
    let yawPx = 0;
    let pitchPx = 0;
    g.start(steps[0][0], steps[0][1], steps[0][2]);
    for (const [x, y, t] of steps.slice(1)) {
      const d = g.move(x, y, t);
      yawPx += d.dx;
      pitchPx += d.dy;
    }
    return { pick: g.end(), yawPx, pitchPx, dragging: g.dragging };
  };

  // --- a clean tap: down and up in the same place ---
  {
    const r = runGesture([[200, 400, 0], [200, 400, 60]]);
    ok(r.pick === true, 'a motionless tap fires the world pick');
    ok(r.yawPx === 0 && r.pitchPx === 0, '...and moves the camera not at all');
  }

  // --- the case the retune exists for: a tap with real fingertip tremor ---
  {
    const r = runGesture([[200, 400, 0], [203, 404, 40], [205, 402, 80], [204, 403, 120]]);
    ok(r.pick === true, 'a 6px-tremor tap still fires the pick (this is what 8px was losing)');
    ok(r.yawPx === 0 && r.pitchPx === 0, '...and the tremor never becomes a silent camera nudge');
  }

  // --- THE BUG THE OLD THRESHOLD HAD: it compared PER-EVENT deltas, not displacement ---
  // main.js reassigned lookX/lookY every touchmove and tested that delta against 8px, so a
  // deliberate slow drag delivering a few px per event never tripped it: the camera orbited
  // the whole way AND the release still fired a pick at wherever the finger ended up.
  {
    const steps = [[200, 400, 0]];
    for (let i = 1; i <= 40; i++) steps.push([200 + i * 3, 400, i * 16]); // 40 events x 3px = 120px
    const r = runGesture(steps);
    ok(r.dragging === true, 'a slow 120px drag delivered 3px at a time IS a drag (cumulative, not per-event)');
    ok(r.pick === false, '...so it never also fires a world pick at the end');
    ok(r.yawPx > 90, `...and the camera follows the finger once the drag starts (${r.yawPx}px applied)`);
  }

  // --- the dead zone: nothing below the slop reaches the camera ---
  {
    const r = runGesture([[200, 400, 0], [200 + SLOP, 400, 400]]);
    ok(r.pick === true, `holding still at exactly the slop (${SLOP}px) is a tap, not a drag`);
    ok(r.yawPx === 0, '...and applies no rotation');
    const r2 = runGesture([[200, 400, 0], [200 + SLOP + 1, 400, 400]]);
    ok(r2.pick === false, 'one pixel past the slop is a drag');
    ok(r2.dragging === true, '...and the gesture latches as a drag');
  }

  // --- the time gate (§2.4 / OQ-2): a BRIEF press is a tap even through real drift ---
  {
    const quick = runGesture([[200, 400, 0], [200 + SLOP + 4, 400, 90], [200 + SLOP + 4, 400, 120]]);
    ok(quick.pick === true, `a press inside ${TAPMS}ms drifting past the slop is still a tap`);
    ok(quick.yawPx === 0, '...and is not allowed to nudge the camera either');
    const slow = runGesture([[200, 400, 0], [200 + SLOP + 4, 400, TAPMS + 200], [200 + SLOP + 4, 400, TAPMS + 300]]);
    ok(slow.pick === false, '...while the SAME travel taken slowly is a deliberate drag');
  }
  // ...but the widened tolerance is bounded: a fast flick is still a flick, not a tap.
  {
    const flick = runGesture([[200, 400, 0], [200 + FAST + 10, 400, 80]]);
    ok(flick.pick === false, `a fast ${FAST + 10}px flick stays a camera drag (the time gate is bounded at ${FAST}px)`);
  }

  // --- once a drag, always a drag: coming back under the slop must not re-arm the pick ---
  {
    const r = runGesture([[200, 400, 0], [260, 400, 300], [201, 400, 600], [200, 400, 900]]);
    ok(r.pick === false, 'returning to the touch-down point after a real drag does NOT fire a pick');
  }

  // --- the vertical axis is the pitch axis, and it is disambiguated the same way ---
  {
    const r = runGesture([[200, 400, 0], [200, 400 + SLOP + 20, 400]]);
    ok(r.pick === false && r.pitchPx > 0, 'a vertical drag is a drag too (pitch axis), not a tap');
    ok(r.yawPx === 0, '...with no yaw bleed from a purely vertical gesture');
  }

  // --- the travel is continuous once the drag starts: no jump, no lost pixels ---
  {
    const r = runGesture([[200, 400, 0], [230, 400, 400], [250, 400, 500]]);
    ok(r.yawPx === 50, `the applied travel is measured from the touch-down point, continuously (${r.yawPx}px of 50px moved)`);
  }

  // --- a gesture that never started must never pick (touchcancel / editor takeover) ---
  {
    const g = camassist.createLookGesture();
    ok(g.end() === false, 'ending a gesture that never started is not a tap');
    g.start(200, 400, 0);
    g.end();
    ok(g.end() === false, 'ending twice does not fire a second pick');
  }
}

console.log(failed ? `\nTOUCH MULTI-POINTER FAIL (${failed})` : '\nTOUCH MULTI-POINTER PASS');
process.exit(failed ? 1 : 0);
