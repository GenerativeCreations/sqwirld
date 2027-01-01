// NOTHING GROWN INTO THE PATH: a wall's rocks and roots, a trunk's flare, are shaped freely and used to lean out over the
// floor you walk on, so your sqwirl walked through them. Every point of them that stands at body height over a
// surface you can stand on is drawn back to where the floor ends.
import { TILE, layersAt } from '/shared/dungeon.js';
const LOW = 0.3, SKIRT = -0.6, HIGH = 1.25, EASE = 1.6, LEAN = 0.22, FAR = 3;   // body heights over a floor; how far a wall may still lean out
export function clearFloor(d, geo, keep = null) {   // `keep(i)`: a corner that is itself walked on
  const p = geo.attributes.position, leaf = geo.attributes.aLeaf, memo = new Map(); let moved = 0;
  const layers = (x, y) => { const k = y * 4096 + x; let l = memo.get(k); if (!l) memo.set(k, l = x < 0 || y < 0 || x >= d.W || y >= d.H ? [] : layersAt(d, x, y)); return l; };
  // how much of a body on this tile is at height y: 1 at its waist, 0 above its head or under its floor
  const at = (x, y, h) => { let a = 0; for (const L of layers(x, y)) { const o = h - L; if (o > SKIRT && o < HIGH + EASE) a = Math.max(a, o < HIGH ? 1 : 1 - (o - HIGH) / EASE); } return a; };
  // a face that stands up out of the floor is drawn back whole, its foot with it (or it would slope down over the path);
  // corners are matched by where they are, so no seam opens
  const ix = geo.index, n = ix ? ix.count : p.count, up = new Set(), key = (i) => `${Math.round(p.getX(i) * 200)},${Math.round(p.getY(i) * 200)},${Math.round(p.getZ(i) * 200)}`;
  for (let t = 0; t < n; t += 3) {
    const v = [0, 1, 2].map((k) => (ix ? ix.getX(t + k) : t + k));
    if (leaf && (leaf.getX(v[0]) || leaf.getY(v[0]) || leaf.getZ(v[0]))) continue;
    const hi = Math.max(...v.map((i) => p.getY(i)));
    for (const i of v) if (layers(Math.floor(p.getX(i) / TILE), Math.floor(p.getZ(i) / TILE)).some((L) => hi > L + LOW && p.getY(i) < L + HIGH + EASE && p.getY(i) > L + SKIRT)) up.add(key(i));
  }
  for (let i = 0; i < p.count; i++) {
    if (!up.has(key(i)) || (keep && keep(i))) continue;
    if (leaf && (leaf.getX(i) || leaf.getY(i) || leaf.getZ(i))) continue;   // you brush through leaves
    const x = p.getX(i), h = p.getY(i), z = p.getZ(i), tx = Math.floor(x / TILE), ty = Math.floor(z / TILE), a = at(tx, ty, h); if (!a) continue;
    let best = Infinity, bx = 0, bz = 0;
    for (let dy = -FAR; dy <= FAR; dy++) for (let dx = -FAR; dx <= FAR; dx++) {
      if (at(tx + dx, ty + dy, h) > 0) continue;
      const nx = Math.max((tx + dx) * TILE, Math.min((tx + dx + 1) * TILE, x)), nz = Math.max((ty + dy) * TILE, Math.min((ty + dy + 1) * TILE, z)), q = Math.hypot(nx - x, nz - z);
      if (q < best) { best = q; bx = nx; bz = nz; }
    }
    if (best === Infinity || best <= LEAN) continue;
    const k = (1 - LEAN / best) * a; p.setX(i, x + (bx - x) * k); p.setZ(i, z + (bz - z) * k); moved++;
  }
  if (moved) p.needsUpdate = true;
  return moved;
}
