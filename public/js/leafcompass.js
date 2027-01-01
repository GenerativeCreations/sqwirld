
// ---------------------------------------------------------------------------------------------
// PALETTE: lifted from the game's own art, not invented here
// ---------------------------------------------------------------------------------------------
// Leaf greens: the quest tracker's oak sprig (index.html --sprig-*), lifted a step so it reads on
// grass. Gold: --title-gold over --accent-deep, the game's warm gold. The rim is the HUD's cream.
export const LEAF_TONES = {
  green: { base: '#8db752', dark: '#6c8f3a', rib: 'rgba(244,248,214,0.9)', vein: 'rgba(244,248,214,0.5)', edge: '#2c3f15' },
  gold: { base: '#f1bf45', dark: '#cf8f22', rib: 'rgba(255,248,222,0.95)', vein: 'rgba(255,248,222,0.55)', edge: '#5a370c' },
};
const STEM = '#6b4a26';
const STEM_SHADOW = 'rgba(20,12,4,0.55)';
const RIM = '#fff3d6';
const HAIRLINE = 'rgba(28,18,8,0.8)';
const SHADOW = 'rgba(0,0,0,0.45)';
const KEYLINE = 'rgba(10,8,16,0.9)';
const QUEST_GOLD = '#ffd23d'; // the minimap's quest-glyph gold (minimap.js), unchanged
// The "?" brightens toward pale gold at the start of each beat. Eight precomputed steps, so the
// per-frame draw picks a string rather than building one.
const GLOW_STEPS = ['#ffd23d', '#ffd84e', '#ffdd62', '#ffe377', '#ffe88c', '#ffeda2', '#fff2b6', '#fff7cb'];

export const TAU = Math.PI * 2;
export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------------------------------------
// THE ARROWHEAD LEAF
// ---------------------------------------------------------------------------------------------
// Local coordinates: pointing up the screen, the pivot at the middle of the blade, the tip at
// (0, -0.56 L) and the swept-back lobes reaching (±0.31 L, +0.44 L). The stalk leaves from the
// notch between the lobes, so it trails like an arrow's shaft instead of reading as a second tip.
function outline(c, L) {
  const W = L * 0.36;
  c.beginPath();
  c.moveTo(0, -0.56 * L);
  c.bezierCurveTo(W * 0.42, -0.36 * L, W * 0.98, -0.06 * L, W, 0.14 * L);
  c.quadraticCurveTo(W * 1.02, 0.3 * L, W * 0.86, 0.44 * L);
  c.quadraticCurveTo(W * 0.42, 0.33 * L, 0, 0.24 * L);
  c.quadraticCurveTo(-W * 0.42, 0.33 * L, -W * 0.86, 0.44 * L);
  c.quadraticCurveTo(-W * 1.02, 0.3 * L, -W, 0.14 * L);
  c.bezierCurveTo(-W * 0.98, -0.06 * L, -W * 0.42, -0.36 * L, 0, -0.56 * L);
  c.closePath();
}
function shadeHalf(c, L) {
  const W = L * 0.36;
  c.beginPath();
  c.moveTo(0, -0.56 * L);
  c.bezierCurveTo(W * 0.42, -0.36 * L, W * 0.98, -0.06 * L, W, 0.14 * L);
  c.quadraticCurveTo(W * 1.02, 0.3 * L, W * 0.86, 0.44 * L);
  c.quadraticCurveTo(W * 0.42, 0.33 * L, 0, 0.24 * L);
  c.closePath();
}

// One leaf centred at (x, y), pointing `ang` radians clockwise from screen-up, L px from tip to the
// lobes' ends. `tone` is 0 (green) to 1 (gold); between, it crossfades by alpha (two passes rather
// than a colour lerp, which would mean building a colour string every frame). `small` drops the
// soft shadow and the side veins (the minimap's 14 px edge leaf).
export function drawArrowLeaf(c, x, y, ang, L, tone, alpha, small) {
  if (alpha <= 0.004 || L <= 0) return;
  c.save();
  c.translate(x, y);
  c.rotate(ang);
  c.globalAlpha = alpha;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // the stalk, out of the notch between the lobes
  c.beginPath(); c.moveTo(0, 0.2 * L); c.quadraticCurveTo(L * 0.03, 0.42 * L, L * 0.1, 0.56 * L);
  c.lineWidth = Math.max(small ? 2 : 4, L * 0.1); c.strokeStyle = STEM_SHADOW; c.stroke();
  c.lineWidth = Math.max(small ? 1 : 2, L * 0.05); c.strokeStyle = STEM; c.stroke();
  // a soft drop shadow under a dark hairline, then the light rim, then the blade
  if (!small) { c.shadowColor = SHADOW; c.shadowBlur = L * 0.12; c.shadowOffsetX = L * 0.03; c.shadowOffsetY = L * 0.06; }
  outline(c, L);
  c.lineWidth = Math.max(small ? 3 : 5, L * 0.13); c.strokeStyle = HAIRLINE; c.stroke();
  if (!small) { c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0; }
  c.lineWidth = Math.max(small ? 1.6 : 3, L * 0.085); c.strokeStyle = RIM; c.stroke();
  const passes = tone <= 0.02 || tone >= 0.98 ? 1 : 2;
  for (let i = 0; i < passes; i++) {
    const gold = passes === 1 ? tone >= 0.5 : i === 1;
    const t = gold ? LEAF_TONES.gold : LEAF_TONES.green;
    c.globalAlpha = alpha * (passes === 1 ? 1 : gold ? tone : 1 - tone);
    outline(c, L); c.fillStyle = t.base; c.fill();
    shadeHalf(c, L); c.fillStyle = t.dark; c.fill();
    outline(c, L); c.lineWidth = Math.max(1, L * 0.025); c.strokeStyle = t.edge; c.stroke();
    // the midrib to the tip, and two pairs of veins once the leaf is big enough to show them
    c.beginPath(); c.moveTo(0, 0.22 * L); c.lineTo(0, -0.48 * L);
    c.lineWidth = Math.max(small ? 0.8 : 1.2, L * 0.035); c.strokeStyle = t.rib; c.stroke();
    if (!small) {
      c.beginPath();
      c.moveTo(0, 0.02 * L); c.lineTo(0.24 * L, -0.13 * L);
      c.moveTo(0, 0.02 * L); c.lineTo(-0.24 * L, -0.13 * L);
      c.moveTo(0, -0.18 * L); c.lineTo(0.17 * L, -0.33 * L);
      c.moveTo(0, -0.18 * L); c.lineTo(-0.17 * L, -0.33 * L);
      c.lineWidth = Math.max(0.8, L * 0.022); c.strokeStyle = t.vein; c.stroke();
    }
  }
  c.restore();
}

// ---------------------------------------------------------------------------------------------
// THE MOTION — a damped spring on the heading, a leaf's sway, and the three fades
// ---------------------------------------------------------------------------------------------
// Tuned by eye in the demo, pinned by test/questcompass.mjs:
//   k, zeta   the heading spring. zeta < 1 gives the leaf one small, soft overshoot (a leaf on a
//             stalk); under reduced motion it is critically damped (zeta 1): no overshoot at all.
//   maxVel    the turn-rate cap (rad/s). A full about-face takes ~0.6 s and can never whip round.
//   swayAmp   the idle sway, radians (~2.5 degrees). Zero under reduced motion.
//   settleRate/fadeRate/toneRate   how fast the three fades travel (per second).
export const MOTION = { k: 34, zeta: 0.74, maxVel: 6, swayAmp: 0.045, settleRate: 2.2, fadeRate: 3.2, toneRate: 2.5, combatRate: 3 };

export function createLeafMotion() {
  return {
    ang: 0, vel: 0, t: 0, sway: 0,
    alpha: 0, settle: 0, combat: 0, tone: 0,
    has: false, squash: 1,
    // what the canvas last showed, for the redraw gate
    drawnAng: NaN, drawnNorth: NaN, drawnAlpha: -1, drawnSettle: -1, drawnCombat: -1, drawnTone: -1,
  };
}

function approach(v, target, rate, dt) {
  const s = rate * dt;
  return v < target ? Math.min(target, v + s) : Math.max(target, v - s);
}

// One frame. `inp`: { has, bearing (WORLD heading), near, combat, gold, reduced, squash }. Mutates `m`.
export function stepLeafMotion(m, inp, dt) {
  dt = clamp(dt || 0, 0, 0.1); // a stalled tab must not integrate a second of spring in one step
  m.t += dt;
  if (inp.has) {
    if (!m.has || m.alpha <= 0.01) { m.ang = inp.bearing; m.vel = 0; } // appear already pointing: never spin in from north
    const zeta = inp.reduced ? 1 : MOTION.zeta;
    const k = MOTION.k;
    let err = wrapAngle(inp.bearing - m.ang);
    // NEVER REVERSE MID-TURN. A target dead behind flips the shortest arc between +pi and -pi
    // frame to frame; without this the leaf would jitter at the halfway point, deciding which
    // way round to go. Once it is turning one way with any speed, a near-180 error keeps that way.
    if (Math.abs(err) > Math.PI - 0.4 && Math.abs(m.vel) > 0.4 && Math.sign(err) !== Math.sign(m.vel)) {
      err -= Math.sign(err) * TAU;
    }
    m.vel += (k * err - 2 * Math.sqrt(k) * zeta * m.vel) * dt;
    m.vel = clamp(m.vel, -MOTION.maxVel, MOTION.maxVel);
    m.ang = wrapAngle(m.ang + m.vel * dt);
  } else {
    m.vel = 0;
  }
  m.has = !!inp.has;
  m.squash = inp.squash > 0 ? Math.min(1, inp.squash) : 1;
  m.alpha = approach(m.alpha, inp.has ? 1 : 0, MOTION.fadeRate, dt);
  m.settle = approach(m.settle, inp.has && inp.near ? 1 : 0, MOTION.settleRate, dt);
  m.combat = approach(m.combat, inp.combat ? 1 : 0, MOTION.combatRate, dt);
  m.tone = approach(m.tone, inp.gold ? 1 : 0, MOTION.toneRate, dt);
  // The sway: two slow, unrelated sines (so it never reads as a metronome), plus a little lag
  // against the turn, the way a leaf trails its stalk. Nothing at all under reduced motion.
  m.sway = inp.reduced ? 0
    : MOTION.swayAmp * (0.7 * Math.sin(m.t * 1.7) + 0.3 * Math.sin(m.t * 3.9 + 1.3)) - clamp(m.vel * 0.025, -0.12, 0.12);
  return m;
}

// THE SPRING RUNS IN THE WORLD, NOT ON THE SCREEN. `bearing` is a WORLD heading (0 is north,
// clockwise), and the camera's yaw is added only when drawing, so orbiting the camera turns the
// dial and the leaf together, rigidly, the way a real compass needle holds still in the world while
// you turn the case round it. The spring only moves when the objective's direction moves (you
// walk, the target changes). An orbit never makes the leaf lag or wobble.
// The WORLD heading the leaf holds this frame (eased, plus the sway).
export const shownAngle = (m) => m.ang + m.sway;
// …and where that lands on screen. Two steps: add the camera yaw (questguide.js screenBearing's
// identity), then FORESHORTEN. The camera looks down at a pitch, so ground distance into the
// screen is squashed by sin(pitch) (0.64 at the default 39.5 degrees) while sideways distance is
// not; a plan-view angle would be up to 12 degrees off what the player actually sees, and the
// leaf is meant to point AT the place on screen. `m.squash` carries sin(pitch) (1 = top-down).
export function projectAngle(a, squash) {
  if (!(squash > 0) || squash >= 1) return a;
  return Math.atan2(Math.sin(a), Math.cos(a) * squash);
}
export const screenAngle = (m, north) => projectAngle(m.ang + m.sway + north, m.squash);

// The redraw gate (the brief: redraw only when the angle or state moves by more than a small
// threshold). 0.004 rad is a quarter of a degree: 0.14 px at the tip of the 62 px leaf, invisible.
export const REDRAW_EPS = 0.004;
export function needsRedraw(m, north, eps = REDRAW_EPS) {
  return Math.abs(wrapAngle(screenAngle(m, north) - m.drawnAng)) > eps || !(Math.abs(m.drawnAng) <= Math.PI * 4)
    || Math.abs(wrapAngle(projectAngle(north, m.squash) - m.drawnNorth)) > eps || !(Math.abs(m.drawnNorth) <= Math.PI * 4)
    || Math.abs(m.alpha - m.drawnAlpha) > 0.01 || Math.abs(m.settle - m.drawnSettle) > 0.01
    || Math.abs(m.combat - m.drawnCombat) > 0.01 || Math.abs(m.tone - m.drawnTone) > 0.01;
}
export function markDrawn(m, north) {
  m.drawnAng = screenAngle(m, north); m.drawnNorth = projectAngle(north, m.squash);
  m.drawnAlpha = m.alpha; m.drawnSettle = m.settle; m.drawnCombat = m.combat; m.drawnTone = m.tone;
}

// ---------------------------------------------------------------------------------------------
// THE COMPASS: one leaf on a clear canvas. `size` is the canvas's CSS size; `north` is the screen
// angle of world north (the camera yaw); `m` is the motion state.
// ---------------------------------------------------------------------------------------------
// The leaf fills the box (its tip and lobes stay inside the circle it turns in). Settling drifts it
// down and fades it; a fight dims it; with nothing to point at it has already faded out.
export const COMPASS_LEAF = 0.86; // leaf length as a share of the canvas
export function compassPresence(m) {
  return m.alpha * (1 - 0.62 * m.combat) * (1 - 0.85 * m.settle);
}
export function drawCompass(c, size, north, m) {
  c.clearRect(0, 0, size, size);
  const a = compassPresence(m);
  if (a <= 0.004) return;
  const L = size * COMPASS_LEAF;
  drawArrowLeaf(c, size / 2, size / 2 + m.settle * size * 0.08, screenAngle(m, north), L, m.tone, a, false);
}

// ---------------------------------------------------------------------------------------------
// THE TURN-IN PULSE — the minimap's "?" and the World Map's
// ---------------------------------------------------------------------------------------------
// A slow heartbeat. The GLYPH NEVER BLINKS: it is drawn solid every frame, so it is always
// readable. Behind it, once per beat, a ring of light swells outward and fades (a ripple), and
// the glyph brightens briefly at the start of the beat, then settles. The tracked quest's turn-in
// gets the strong beat; any other ready turn-in a gentle one; the "!" (a quest on offer) stays
// static on purpose, so a town full of givers does not twinkle and the one place that pays out
// is the one thing moving. Under prefers-reduced-motion: a still halo, no ripple, no flash.
//
// Pure: a function of the clock only, so the test walks it without one. Fills `out`:
//   ring   the ripple's radius, as a multiple of the glyph's own radius
//   halo   the ripple's opacity (0 once it has faded)
//   base   the steady glow disc's opacity behind the glyph (always > 0: the halo never vanishes)
//   glow   0..1, the start-of-beat brighten
export const PULSE_MS = 1800;
export function turninPulse(tMs, reduced, strong, out) {
  out = out || {};
  out.base = strong ? 0.24 : 0.13;
  if (reduced) {
    out.ring = strong ? 1.6 : 1.45;
    out.halo = strong ? 0.36 : 0.2;
    out.glow = 0;
    out.phase = 0;
    return out;
  }
  const p = (((tMs % PULSE_MS) + PULSE_MS) % PULSE_MS) / PULSE_MS;
  out.phase = p;
  const q = Math.min(1, p / 0.72);          // the ripple lives in the first 72% of the beat,
  const e = 1 - (1 - q) * (1 - q) * (1 - q); // easing out: fast swell, slow spread
  out.ring = 0.95 + e * ((strong ? 2.35 : 1.8) - 0.95);
  out.halo = (strong ? 0.6 : 0.3) * (1 - q) * (1 - q);
  out.glow = (strong ? 0.85 : 0.35) * Math.exp(-p * 16);
  return out;
}

// Draw one quest glyph ("?" or "!") at (x, y) with an optional pulse behind it. `px` is the font
// size. The caller sets c.font / textAlign / textBaseline once for the whole pass.
export function drawQuestGlyph(c, glyph, x, y, px, pulse, strong) {
  if (pulse) {
    const r0 = px * 0.6;
    c.globalAlpha = pulse.base;
    c.beginPath(); c.arc(x, y, r0, 0, TAU);
    c.fillStyle = QUEST_GOLD; c.fill();
    if (pulse.halo > 0.004) {
      c.globalAlpha = pulse.halo;
      c.beginPath(); c.arc(x, y, r0 * pulse.ring, 0, TAU);
      c.lineWidth = strong ? 1.8 : 1.3;
      c.strokeStyle = QUEST_GOLD; c.stroke();
    }
    c.globalAlpha = 1;
  }
  c.lineWidth = 2;
  c.strokeStyle = KEYLINE;
  c.strokeText(glyph, x, y);
  c.fillStyle = pulse && pulse.glow > 0.02 ? GLOW_STEPS[Math.min(7, Math.round(pulse.glow * 7))] : QUEST_GOLD;
  c.fillText(glyph, x, y);
}

// ---------------------------------------------------------------------------------------------
// THE MINIMAP EDGE LEAF: the compass's own leaf, small, at the minimap's frame
// ---------------------------------------------------------------------------------------------
// Pinned to the minimap's frame, pointing out toward an objective that is off the map. The SAME
// colour rule as the compass: green to go and do it, gold to hand it in (`tone`). `ang` is the
// map-space direction (the map is north-up).
export function drawEdgeLeaf(c, x, y, ang, len, tone) {
  // the leaf's TIP is the arrowhead, so pull it back along the heading to sit inside the frame
  const bx = x - Math.sin(ang) * len * 0.15, by = y + Math.cos(ang) * len * 0.15;
  drawArrowLeaf(c, bx, by, ang, len, tone, 1, true);
}

// ---------------------------------------------------------------------------------------------
// THE PHONE SLOT
// ---------------------------------------------------------------------------------------------
// On touch the compass leaves the top band (there is no room there beside the stats panel and the
// zone plate) and joins the navigation cluster by the minimap. Which side of it is MEASURED, never
// assumed: the guest badge, the camera rail, the tracker and the thumb cluster all move with
// orientation, width and session, and the guest badge already overlaps things on phones.
// Candidates, in order:
//   1. beside the minimap, top-aligned (map and compass read as one instrument);
//   2. beside the minimap, higher up, just under the zone plate (`upperTop`);
//   3. under the right-hand column (minimap, rail, guest chip), right-aligned;
//   4. beside the minimap, bottom-aligned.
// The first that sits inside the viewport and clear of every obstacle wins; if none does, null,
// and the compass hides (the minimap and the world beacon still guide). Pure, for the test.
export function pickCompassSlot({ vw, vh, w, h, mm, stackBottom, upperTop, obstacles, gap = 8, margin = 6, pad = 3 }) {
  if (!mm || !(mm.width > 0)) return null;
  const mmRight = mm.left + mm.width, mmBottom = mm.top + mm.height;
  const cands = [
    [mm.left - gap - w, mm.top],
    upperTop ? [mm.left - gap - w, upperTop] : null,
    [mmRight - w, (stackBottom || mmBottom) + gap],
    [mm.left - gap - w, mmBottom - h],
  ];
  for (let i = 0; i < cands.length; i++) {
    if (!cands[i]) continue;
    const [x, y] = cands[i];
    if (x < margin || y < margin || x + w > vw - margin || y + h > vh - margin) continue;
    let hit = false;
    for (const r of obstacles || []) {
      if (!r || !(r.width > 0) || !(r.height > 0)) continue;
      if (x < r.left + r.width + pad && x + w > r.left - pad && y < r.top + r.height + pad && y + h > r.top - pad) { hit = true; break; }
    }
    if (!hit) return { x, y, slot: i + 1 };
  }
  return null;
}
