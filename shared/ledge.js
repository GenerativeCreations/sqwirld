import { TILE, STEP_MAX, HEAD, layersAt, bodyFits, findLandingSpot, groundBelow } from './dungeon.js';
import { solidTop } from './solids.js';
export const GRAB_UP = 0.85;    // how far over the feet the forepaws reach
export const GRAB_OUT = 1.45;   // ...and how far from the body the spot is that it pulls up onto
export const GRAB_VY = 0.6;     // rising faster than this, it may still make it by itself (or flip)
export const GRAB_FALL = 6;     // falling faster than this, nobody catches anything
const EPS = 0.02, OUTS = [0.5, 0.7, 0.9, 1.1, 1.3], TURNS = [0, 0.45, -0.45];
const layers = (d, x, z) => layersAt(d, Math.floor(x / TILE), Math.floor(z / TILE));
// Could a body in the air at (x0, z0), its feet at `foot`, pull itself up to stand at (x, z) on the surface at y?
export function ledgeAt(d, x0, z0, foot, x, z, y) {
  if (!layers(d, x, z).some((h) => Math.abs(h - y) <= EPS)) { const top = solidTop(d, x, z, y + EPS); if (top === null || Math.abs(top - y) > EPS) return false; }
  if (layers(d, x, z).some((h) => h > y + STEP_MAX && h < y + HEAD + 0.25)) return false;          // no room to stand up there
  if (layers(d, x0, z0).some((h) => h > foot + 0.25 && h < y + HEAD)) return false;                // boards over your own head
  const g = groundBelow(d, x0, z0, foot + 0.25); if (g !== null && g <= foot + 0.25 && y - g <= STEP_MAX) return false;   // you would only step up that
  return bodyFits(d, x, z, y) && findLandingSpot(d, x, z, y) === null;
}
// The ledge in reach along (dx, dz), nearest first: { x, z, y } or null.
export function ledgeAhead(d, x, z, foot, dx, dz) {
  for (const turn of TURNS) {
    const c = Math.cos(turn), s = Math.sin(turn), ux = dx * c - dz * s, uz = dx * s + dz * c;
    for (const r of OUTS) {
      const px = x + ux * r, pz = z + uz * r;
      let y = solidTop(d, px, pz, foot + GRAB_UP);
      for (const h of layers(d, px, pz)) if (h <= foot + GRAB_UP && (y === null || h > y)) y = h;
      if (y !== null && y > foot + 0.2 && ledgeAt(d, x, z, foot, px, pz, y)) return { x: px, z: pz, y };
    }
  }
  return null;
}
