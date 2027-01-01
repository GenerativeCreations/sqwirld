
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// SPRINT on touch = push the stick past its outer ring. No extra button, no thumb
// travel, and it composes with a second thumb on attack — the genre-standard mobile
// idiom. 0.85 of full throw leaves the whole inner ring as a comfortable walk while
// still being reachable without stretching. main.js feeds the result into the SAME
// local `sprinting` flag the Shift key sets, which rides element [4] of the {t:'m'}
// move message and is re-derived server-side (game.js handleMove) — one wire path,
// one stamina gate, no parallel sprint system.
export const SPRINT_RING = 0.85;
export function isRingSprint(vec, at = SPRINT_RING) {
  return !!(vec && vec.active) && Math.hypot(vec.x, vec.y) >= at;
}

// A control that owns exactly one pointer at a time. `el` gets the capture so the
// gesture survives the thumb sliding off the element (onto the attack button, the
// canvas, anywhere) — and so no other listener can claim that pointer id.
function ownPointer(el, { onDown, onMove, onUp }) {
  let id = null;
  const release = (e) => {
    if (id === null || e.pointerId !== id) return;
    const wasId = id;
    id = null;
    try { el.releasePointerCapture(wasId); } catch { /* already gone / not captured */ }
    onUp(e);
  };
  el.addEventListener('pointerdown', (e) => {
    if (id !== null) return; // ALREADY OWNED — a second finger never steals this control
    id = e.pointerId;
    try { el.setPointerCapture(e.pointerId); } catch { /* jsdom/stub or unsupported */ }
    onDown(e);
    if (e.preventDefault) e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return; // not our finger — leave it for whoever owns it
    onMove(e);
    if (e.preventDefault) e.preventDefault();
  });
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  // Capture can be revoked out from under us (element hidden, browser gesture takeover).
  // Treat it as a release so the control can never latch "held" forever.
  el.addEventListener('lostpointercapture', release);
  return { owns: (pid) => id === pid, get pointerId() { return id; } };
}

// Fixed-base virtual stick. `onVec(x, y)` gets the nub offset normalised to -1..1
// (screen axes: +x right, +y down); `onRelease()` fires once when the owning finger lifts.
export function bindJoystick({ zone, base, nub, radius = 48, onVec, onRelease }) {
  let originX = 0;
  let originY = 0;
  const apply = (e) => {
    let dx = e.clientX - originX;
    let dy = e.clientY - originY;
    const d = Math.hypot(dx, dy);
    if (d > radius) { dx = (dx / d) * radius; dy = (dy / d) * radius; }
    nub.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    onVec(dx / radius, dy / radius);
  };
  return ownPointer(zone, {
    onDown: (e) => {
      // FIXED stick: the origin is the anchored base's centre, not where the thumb
      // landed, so the control is always in the same slot.
      const r = base.getBoundingClientRect();
      originX = r.left + r.width / 2;
      originY = r.top + r.height / 2;
      base.classList.add('grabbing');
      apply(e);
    },
    onMove: apply,
    onUp: () => { base.classList.remove('grabbing'); onRelease(); },
  });
}

export function bindRotateStrip({ strip, travel = 56, tapSlop = 8, dirOf, onSpin, onNotch, onPitch }) {
  let x0 = 0;
  let y0 = 0;
  let moved = false;
  let dir = 1;
  const tilt = onPitch || (() => {});
  return ownPointer(strip, {
    onDown: (e) => {
      x0 = e.clientX;
      y0 = e.clientY;
      moved = false;
      dir = dirOf ? dirOf(e.target) : 1;
    },
    onMove: (e) => {
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      // EITHER axis clearing the slop makes this a slide — a diagonal drives both at once, and
      // a thumb that tilts before it spins must not still be counted as a pending tap.
      if (Math.abs(dy) > tapSlop || Math.abs(dx) > tapSlop) {
        moved = true;
        strip.classList.add('spinning');
      }
      // Slide UP (dy negative) spins the same way the strip's TOP arrow steps.
      onSpin(moved ? clamp(-dy / travel, -1, 1) : 0);
      // Slide RIGHT tilts the view DOWN toward your squirrel — the direction the whole ask is
      // named after, so it is the one worth putting under the outward push of a right thumb.
      // (Reported as a RATE, like the spin, not as a displacement: pitch is a clamped 0.81 rad
      // band, and main.js integrates this through the same rate the keyboard tilt keys use, so
      // there is still exactly one pitch integrator.)
      tilt(moved ? clamp(-dx / travel, -1, 1) : 0);
    },
    onUp: () => {
      strip.classList.remove('spinning');
      onSpin(0);
      tilt(0);
      if (!moved) onNotch(dir); // never moved => it was a tap, not a slide
    },
  });
}
