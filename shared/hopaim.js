import { solidTop } from './solids.js';
import { headStops } from './dungeon.js';
export const HOP_FAR = 5, HOP_UP = 1.85, HOP_FLIP_UP = 2.9, HOP_LOW = 1.05;   // how far ahead to look; how high a hold, and a flip, gets you; what a tap alone reaches
// The first top along (dx, dz) from a body whose feet left the ground at y: the spot on it to come down on, or null.
export function hopAhead(d, x, z, y, dx, dz, up = HOP_UP) {
  let from = null, end = 0, top = 0;
  for (let s = 0.1; s <= HOP_FAR + 2; s += 0.1) {
    const t = solidTop(d, x + dx * s, z + dz * s, y + up);
    if (from === null) { if (s > HOP_FAR) return null; if (t !== null && t > y + 0.35) { from = end = s; top = t; } continue; }
    if (t === null || t < top - 0.3) break;
    if (t > top + 0.3) { from = s; top = t; }   // a step up in it: the higher part is the place
    end = s;
  }
  if (from === null || end - from < 0.15) return null;
  const s = from + Math.min((end - from) / 2, 0.8), at = { x: x + dx * s, z: z + dz * s, top };
  return headStops(d, at.x, at.z, top, top) === null ? at : null;   // (not where there is no room to stand)
}
// How fast to go this moment to be over that spot when the feet come down to it.
export function hopSpeed(hop, x, z, foot, vy, g, most) {
  const far = Math.sqrt((hop.x - x) ** 2 + (hop.z - z) ** 2), q = vy * vy + 2 * g * (foot - hop.top), t = (vy + Math.sqrt(Math.max(0, q))) / g;
  return t < 0.03 ? Math.min(most, far / 0.03) : Math.min(most, far / t);
}
