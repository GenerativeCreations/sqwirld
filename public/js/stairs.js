import { STEP_MAX, resolveHeight } from '/shared/dungeon.js';
import { wayHeight } from '/shared/treepath.js';
import { floorUnder } from '/shared/solids.js';

export const STAIR = Object.freeze({
  step: 0.12,                 // a change of height smaller than this is a slope, and is eased
  // [at a walk (7 u/s), at the Shift run (11.2)]: how far before the lip the feet leave, and how far the leap goes
  lead: [0.6, 0.95], reach: [1.45, 3.55], at: [7, 11.2],
  clear: 0.07,                // the feet's room over each lip
  arc: [0.14, 0.62],          // the leap's own height over the straight line, least and most
  time: [0.15, 0.36],         // s
  ease: 0.05,                 // half-life of the height when nothing is being leapt
});
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const damp = (x, to, hl, dt) => to + (x - to) * Math.pow(0.5, dt / hl);

// The lips between here and `far` along a heading, each layer carried from the last as a walker carries it.
// Stops at a wall, a void, or a drop too big to walk down: that is a jump's business, not a stair's.
export function lipsAhead(d, x, z, ux, uz, layer, far) {
  const out = []; let h = layer;
  for (let s = 0.1; s <= far + 1e-6; s += 0.1) {
    const n = resolveHeight(d, x + ux * s, z + uz * s, h);
    if (n === null || Math.abs(n - h) > STEP_MAX + 0.01) break;
    if (Math.abs(n - h) >= STAIR.step) out.push({ s, from: h, to: n });
    h = n;
  }
  return out;
}

// One frame. `b` is the body's own state (start with {}), `layer` the height it truly stands at, `run` whether it
// is on all fours. Returns the height to draw. `b.u` is the leap's progress, 0..1, or -1 on the ground.
export function stairStep(b, d, x, z, layer, dt, run = false) {
  if (b.y === undefined || Math.abs(layer - b.y) > 2.4) { b.y = layer; b.u = -1; b.x = x; b.z = z; b.v = 0; return layer; }
  const dx = x - b.x, dz = z - b.z, moved = Math.hypot(dx, dz);
  b.x = x; b.z = z;
  if (!(dt > 0)) return b.y;
  // ON A LIMB of a great tree (or its trunk stair, or a rope bridge) the wood is one smooth slope under the paws: follow that
  // (or on top of the nest or the log that lies on it)
  let wood = wayHeight(d, x, z, layer); if (wood !== null && wood < layer && floorUnder(d, x, z, layer) < layer - 0.01) wood = layer;
  if (wood !== null) {
    const was = b.y; b.y = damp(b.y, wood, 0.035, dt); b.u = -1; b.v = damp(b.v || 0, moved / dt, 0.03, dt);
    b.slope = damp(b.slope || 0, moved > 0.004 ? clamp((b.y - was) / moved, -0.6, 0.6) : 0, 0.08, dt); return b.y;
  }
  if (moved > 2.4) { b.y = layer; b.u = -1; b.v = 0; return layer; }     // carried there, not walked
  b.v = damp(b.v || 0, moved / dt, 0.03, dt);
  const going = moved / dt > 1.2;
  if (going) { b.ux = dx / moved; b.uz = dz / moved; }
  if (b.u < 0 && going && b.v > 1.6) {
    const k = run ? clamp((b.v - STAIR.at[0]) / (STAIR.at[1] - STAIR.at[0]), 0, 1) : 0;
    const lead = STAIR.lead[0] + (STAIR.lead[1] - STAIR.lead[0]) * k, reach = STAIR.reach[0] + (STAIR.reach[1] - STAIR.reach[0]) * k;
    const lips = lipsAhead(d, x, z, b.ux, b.uz, layer, reach);
    if (lips.length && lips[0].s <= lead) {
      // it lands past the last lip it can clear with room for its feet, never on one
      let far = Math.max(reach, lips[0].s + 0.5); const last = lips.filter((l) => l.s < far - 0.35).at(-1) || lips[0];
      if (lips.at(-1) !== last) far = lips.at(-1).s - 0.3;
      const y0 = b.y, y1 = last.to; let arc = STAIR.arc[0];
      for (const l of lips) {
        if (l.s > last.s) break;
        const u = clamp(l.s / far, 0.1, 0.9), need = Math.max(l.from, l.to) + STAIR.clear - (y0 + (y1 - y0) * u);
        arc = Math.max(arc, need / (4 * u * (1 - u)));
      }
      b.y0 = y0; b.y1 = y1; b.arc = Math.min(STAIR.arc[1], arc); b.far = far; b.gone = 0; b.u = 0;
      b.T = clamp(far / b.v, STAIR.time[0], STAIR.time[1]); b.n = (b.n || 0) + 1;
    }
  }
  if (b.u >= 0) {
    b.u = Math.min(1, b.u + dt / b.T); b.gone += moved;
    // the far tread is where it is really going to come down: a turn or a stop part-way changes that
    if (b.u > 0.35) {
      const left = going ? Math.max(0, b.v * (1 - b.u) * b.T) : 0;
      const to = left ? resolveHeight(d, x + (b.ux || 0) * left, z + (b.uz || 0) * left, Math.max(layer, b.y1)) : layer;
      if (to !== null && Math.abs(to - b.y1) > 0.02 && Math.abs(to - layer) < 2 * STEP_MAX + 0.01) b.y1 = damp(b.y1, to, 0.03, dt);
    }
    b.y = b.y0 + (b.y1 - b.y0) * b.u + b.arc * 4 * b.u * (1 - b.u);
    b.slope = ((b.y1 - b.y0) + b.arc * 4 * (1 - 2 * b.u)) / Math.max(0.8, b.far);   // the path's rise over its run
    if (b.u >= 1) b.u = -1;
  } else { b.y = damp(b.y, layer, STAIR.ease, dt); if (Math.abs(b.y - layer) < 1e-4) b.y = layer; b.slope = 0; }
  return b.y;
}

// MAY IT RUN? `p` is the runner's own state (start with {}). Run dry and it jogs until the bar is a quarter full, or
// until the key is let go and asked for again.
export const WIND_BACK = 0.25;
export function mayRun(p, ask, stamina, max) {
  if (stamina <= 1) p.winded = true; else if (!ask || stamina >= max * WIND_BACK) p.winded = false;
  return !!ask && !p.winded;
}
