import { scatterOf } from './dressing.js';
import { PROP_SOLIDS } from './propsolids.js';
import { LEVEL_SOLIDS } from './levelsolids.js';
const T2 = 2;   // dungeon.js TILE
export const TREEHOUSE_SIZE = Object.freeze({
  s: Object.freeze({ w: 2.3, d: 2.1, wall: 1.6, roof: 1.9 }),
  m: Object.freeze({ w: 3.0, d: 2.7, wall: 1.9, roof: 2.3 }),
  l: Object.freeze({ w: 3.9, d: 3.3, wall: 2.2, roof: 2.7 }),
  xl: Object.freeze({ w: 4.8, d: 4.1, wall: 2.6, roof: 3.5 }),
});
// furniture: how wide (across its front), how deep, how tall. 0 wide: you walk under or through it.
export const FURNITURE = Object.freeze({   // (for placing them; what is solid is measured: 'on:' in propsolids.js)
  table: { w: 1.7, d: 1.7, top: 1.0 }, stall: { w: 2.7, d: 1.1, top: 1.1 }, hammock: { w: 3.4, d: 0.8, top: 0.9 }, workbench: { w: 2.6, d: 1.0, top: 1.1 },
  hoist: { w: 1.3, d: 1.3, top: 1.4 }, garden: { w: 2.4, d: 1.1, top: 0.7 }, telescope: { w: 1.1, d: 1.1, top: 1.5 }, stove: { w: 1.4, d: 1.2, top: 1.6 },
  swing: { w: 0, d: 0, top: 0 }, mast: { w: 0.7, d: 0.7, top: 3 }, books: { w: 2.2, d: 0.7, top: 1.9 }, stand: { w: 1.0, d: 1.0, top: 1.3 },
});
export const STAND_MAX = 2.4, FLAT = 0.16, REACH_IN = 0.25, STEP_UP = 0.75, AIR_UP = 0.25;   // a thin top higher than that is never stood on; lower than FLAT is nothing
export const middleOf = (o) => ({ x: (o.tx + (o.ox || 0) + 0.5) * T2, z: (o.ty + (o.oy || 0) + 0.5) * T2 });
export function solidList(d) {
  const p = (d && d.pois) || {}, out = [];
  for (const o of [...(p.huts || []), ...(p.treehouses || [])]) if (Number.isFinite(o.yaw)) { const S = TREEHOUSE_SIZE[o.size] || TREEHOUSE_SIZE.s; out.push(...houseBoxes(o, S)); }
  for (const o of p.furniture || []) { if (Number.isFinite(o.yaw) && Number.isFinite(o.h)) out.push(...propBoxes({ kind: 'on:' + o.kind, ...middleOf(o), y: o.h, rot: o.yaw })); }
  return out;
}
// a house: its walls, and its roof in steps no higher than you walk up (decor.js treehouse draws the same two curves)
const ROOF_STEPS = 6;
export function houseBoxes(o, S) {
  if (!Number.isFinite(o.h)) return [];
  const m = middleOf(o), s = Math.sin(o.yaw), c = Math.cos(o.yaw), curved = o.roof === 'curved', eave = Math.max(S.w, S.d) / 2 + 0.45, R = S.roof * (curved ? 1.15 : 1), at = o.h + S.wall;
  const out = [{ ...m, s, c, w: S.w / 2, d: S.d / 2, h: o.h, top: at, stand: false, kind: 'house' }];
  for (let i = 0; i < ROOF_STEPS; i++) { const t = (i + 0.5) / ROOF_STEPS, half = curved ? eave * (1 - t) ** 1.6 : eave * 0.92 * (1 - t); if (half > 0.12) out.push({ ...m, s, c, w: half, d: half, h: at - 0.1, top: at + R * t, stand: true, round: curved, kind: 'roof' }); }
  return out;
}
// the stations of a town: the mirror, the board, the shrine … on the floor the level names, or the highest one there
export function stationSolids(d, layersAt) {
  const out = [];
  for (const [key, o] of Object.entries((d.pois && d.pois.stations) || {})) {
    const kind = PROP_SOLIDS['at:' + key] ? 'at:' + key : key === 'noticeboard' ? 'at:board' : null; if (!kind || !Number.isFinite(o.tx)) continue;
    const L = layersAt(d, o.tx, o.ty); out.push(...propBoxes({ kind, x: (o.tx + 0.5) * T2, z: (o.ty + 0.5) * T2, y: Number.isFinite(o.elev) ? o.elev : L.length ? Math.max(...L) : 0, rot: o.rot || 0 }));
  }
  return out;
}
const canStand = (w, dep, up) => Math.min(w, dep) >= 0.3 || (up <= STAND_MAX && Math.min(w, dep) >= (up > 1 ? 0.1 : 0));
// the boxes of one placed prop: { kind, x, y, z, rot, scale }
export function propBoxes(r) {
  const S = r.scale || 1, a = r.rot || 0, c = Math.cos(a), s = Math.sin(a), out = [];
  for (const [bx, bz, w, d, deg, top, round] of PROP_SOLIDS[r.kind] || []) {
    const t = a + deg * Math.PI / 180, up = top * S; if (up < FLAT) continue;
    out.push({ x: r.x + (bx * c + bz * s) * S, z: r.z + (bz * c - bx * s) * S, s: Math.sin(t), c: Math.cos(t), w: w * S, d: d * S, h: r.y, top: r.y + up, stand: canStand(w * S, d * S, up), round: !!round, kind: r.kind });
  }
  return out;
}
export const scatterSolids = (d) => (d.tiles && d.spawn ? scatterOf(d) : []).flatMap(propBoxes);
// what still stood in the way after every rule (scripts/level-solids.mjs)
// The lists belong to one exact map: another seed's, or an older draft of the same level, has none.
export function levelKey(d) { let h = 2166136261; const mix = (v) => { h = Math.imul(h ^ v, 16777619) >>> 0; }; mix(d.W); mix(d.H); mix(d.spawn.tx * 512 + d.spawn.ty); for (let i = 0; i < d.tiles.length; i++) mix(d.tiles[i] * 4096 + Math.round((d.heights ? d.heights[i] : 0) * 8) * 64 + Math.round((d.bridges ? d.bridges[i] : 0) * 8)); return h; }
export const levelLists = (d) => { const l = d.tiles && d.spawn && LEVEL_SOLIDS[d.id]; return l && (l.any || l.key === levelKey(d)) ? l : {}; };
export const leftoverSolids = (d) => (levelLists(d).boxes || []).map(([x, z, w, dep, h, top]) => ({ x, z, s: 0, c: 1, w, d: dep, h, top, stand: false, kind: 'leftover' }));
export function propSolids(d, layersAt) {
  const out = [];
  for (const p of d.props || []) { if (!PROP_SOLIDS[p.kind]) continue; const L = layersAt(d, p.tx, p.ty); out.push(...propBoxes({ kind: p.kind, x: (p.tx + 0.5) * T2, z: (p.ty + 0.5) * T2, y: p.elev != null ? p.elev : L.length ? Math.max(...L) : 0, rot: p.rot, scale: p.scale })); }
  return out;
}
// the boxes by the tiles they (and a body's width round them) touch; null when a level has none
function index(d, list) {
  if (!list.length) return null;
  const at = new Map();
  for (const q of list) { const R = Math.hypot(q.w, q.d) + 0.6; for (let y = Math.floor((q.z - R) / T2); y <= (q.z + R) / T2; y++) for (let x = Math.floor((q.x - R) / T2); x <= (q.x + R) / T2; x++) { const k = y * d.W + x; if (at.has(k)) at.get(k).push(q); else at.set(k, [q]); } }
  return at;
}
// how far (x, z) is inside the box grown by a body's radius; 0 or less is outside
const inside = (q, x, z, r) => { const dx = x - q.x, dz = z - q.z; if (q.round) return (1 - Math.sqrt(((dx * q.c - dz * q.s) / (q.w + r)) ** 2 + ((dx * q.s + dz * q.c) / (q.d + r)) ** 2)) * (Math.min(q.w, q.d) + r); return Math.min(q.w + r - Math.abs(dx * q.c - dz * q.s), q.d + r - Math.abs(dx * q.s + dz * q.c)); };
// Worked out once per level. `layers` is dungeon.js layersAt, handed in by whoever asks first.
export function refreshSolids(d, layers) {
  const put = (k, value) => Object.defineProperty(d, k, { value, writable: true, configurable: true, enumerable: false });
  put('__solids', null);   // (the scatter asks about floors while we are working it out)
  put('__built', index(d, solidList(d)));
  put('__solids', index(d, [...solidList(d), ...propSolids(d, layers), ...stationSolids(d, layers), ...scatterSolids(d), ...leftoverSolids(d)]));
}
// THE SAVE CHECK'S VIEW: houses and furniture only. It walks from the middle of one tile to the middle of the next, so a
// log on a tile would read as a wall. test/solidprops.mjs holds the scatter to leaving a way round, on a finer grid.
export function builtOnly(d, layers) { if (d.__solids === undefined) refreshSolids(d, layers); const v = Object.create(d); Object.defineProperty(v, '__solids', { value: d.__built, writable: true }); return v; }
export const nearSolid = (d, x, z) => !!nearOf(d, x, z);
const nearOf = (d, x, z) => d.__solids && d.__solids.get(Math.floor(z / T2) * d.W + Math.floor(x / T2));
// The highest top at (x, z) you can stand on, at or under `lim`; null for none.
export function solidTop(d, x, z, lim, r = 0.45) {
  const near = nearOf(d, x, z); if (!near) return null;
  let best = null; for (const q of near) if (q.stand && q.top <= lim && (best === null || q.top > best) && inside(q, x, z, r - REACH_IN) > 0) best = q.top;
  return best;
}
// The floor a log, a crate or a stone stands on, for whoever stands on top of it at height h; h itself when nothing does.
export function floorUnder(d, x, z, h, r = 0.45) {
  let y = h; for (const q of nearOf(d, x, z) || []) if (q.stand && Math.abs(q.top - h) < 0.02 && q.h < y && inside(q, x, z, r) > 0) y = q.h;
  return y;
}
// Would the step put a body, feet at h, into something solid? One that is already in it (it fell on the roof, or the
// level changed round it) may always move outward.
export function solidAt(d, x, z, h, r = 0.45) {
  const near = nearOf(d, x, z);
  return !!near && near.some((q) => h >= q.h - 0.6 && h < q.top - 0.01 && inside(q, x, z, r - REACH_IN) > 0);
}
// `up`: how high a top the body gets onto by moving (a step on foot, less in the air)
export function solidStops(d, fx, fz, tx, tz, h, r = 0.45, up = h + STEP_UP) {
  const near = nearOf(d, tx, tz); if (!near) return false;
  for (const q of near) { if (h < q.h - 0.6 || h >= q.top - 0.01 || q.stand && q.top <= up) continue; const b = inside(q, tx, tz, r - REACH_IN); if (b > 0 && b > inside(q, fx, fz, r - REACH_IN) - 1e-9) return true; }
  return false;
}
