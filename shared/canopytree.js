
// ── the Big oak's sizes, heights and footprint (moved from shared/leveledit.js unchanged) ──────────
export const CANOPY_TREE_SIZES = Object.freeze({
  oak: Object.freeze({ r: 1.3, label: 'Oak', trunk: '3 by 3', h: 15, hMin: 12, limbs: 4, crown: Object.freeze({ one: 0.30, lo: 0.22, hi: 0.33 }) }),
  great: Object.freeze({ r: 2.3, label: 'Great oak', trunk: '5 by 5', h: 22, hMin: 14, limbs: 4, crown: Object.freeze({ one: 0.30, lo: 0.22, hi: 0.36 }) }),
});
export const CANOPY_TREE_H_MIN = 9, CANOPY_TREE_H_MAX = 26;   // decor.js's contract range
export const CANOPY_GRAZE = 0.15;                              // generateDrey's corner-rule slack
export const BOUGH_STYLE_ID = 255;                             // world.js BOUGH_STYLE
const cornerDist = (dx, dy) => Math.hypot(Math.max(0, Math.abs(dx) - 0.5), Math.max(0, Math.abs(dy) - 0.5));
export function canopyFootprint(tx, ty, r) {
  const out = [];
  const k = Math.ceil(r + CANOPY_GRAZE) + 1;
  for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) if (cornerDist(dx, dy) <= r + CANOPY_GRAZE) out.push([tx + dx, ty + dy]);
  return out;
}
// The crown heights a tree of height h grows: one crown at a third of the way up, or two, at a
// quarter and two fifths. The top crown is never higher than CROWN_TOP_MAX, so EVERY bough of every
// tree is one climb of a level-1 bar from the ground (10 u at 2.4 u/s and 20 stamina a second is 83,
// inside the save gate's 85).
export const CROWN_TOP_MAX = 10;
export function canopyCrownHeights(h, crowns = 2, size = 'oak') {
  const C = (CANOPY_TREE_SIZES[size] || CANOPY_TREE_SIZES.oak).crown;
  const snap = (v) => Math.round(v * 4) / 4;
  if (crowns === 1) return [Math.min(CROWN_TOP_MAX, Math.max(3, snap(C.one * h)))];
  const lo = Math.max(3, snap(C.lo * h));
  return [lo, Math.min(CROWN_TOP_MAX, Math.max(lo + 1.5, snap(C.hi * h)))];
}
export const limbProfile = (n) => { const p = [0]; if (n > 1) p.push(0.5); for (let i = 2; i < n; i++) p.push(p[i - 1] - 0.5); return p; };
export const treeHash = (tx, ty, k) => {
  let h = Math.imul(tx * 73856093 ^ ty * 19349663 ^ k * 83492791, 2654435761) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
const LIMB_DIRS = [[1, 0], [0, -1], [-1, 0], [0, 1]];
const idx = (d, tx, ty) => ty * d.W + tx;
const inBounds = (d, tx, ty) => tx >= 0 && ty >= 0 && tx < d.W && ty < d.H;

// The whole tree as cells, without touching the dungeon: `{ foot, limbs, climbTop, heights }`, or
// `{ error }` saying in plain words why it cannot stand here. `ignore` is a Set of 'x,y' cells to
// treat as free (the tree's own cells, when it is being moved or reshaped). `heights` (new) names the
// crown heights outright instead of taking them off the tree's height, and `exactH` keeps a
// fractional height (a crown tree's height is solved for its seat, canopyHeightForSeat).
export function canopyTreePlan(d, tx, ty, { size = 'oak', h, crowns = 2, heights: givenHeights = null, exactH = false } = {}, ignore = null) {
  const S = CANOPY_TREE_SIZES[size] || CANOPY_TREE_SIZES.oak;
  const r = S.r;
  const raw = Number.isFinite(h) ? h : S.h;
  const hh = Math.max(S.hMin, Math.min(CANOPY_TREE_H_MAX, exactH ? Math.round(raw * 100) / 100 : Math.round(raw)));
  const nCrowns = Array.isArray(givenHeights) && givenHeights.length ? givenHeights.length : (crowns === 1 ? 1 : 2);
  const heights = Array.isArray(givenHeights) && givenHeights.length
    ? givenHeights.map((v) => Math.min(CROWN_TOP_MAX, Math.max(3, v)))
    : canopyCrownHeights(hh, nCrowns, size === 'great' ? 'great' : 'oak');
  const foot = canopyFootprint(tx, ty, r);
  const footSet = new Set(foot.map(([x, y]) => x + ',' + y));
  const guard = new Set([`${d.spawn.tx},${d.spawn.ty}`, ...(d.exits || []).map((e) => `${e.tx},${e.ty}`)]);
  const free = (x, y) => {
    if (!inBounds(d, x, y)) return false;
    const k = x + ',' + y, i = idx(d, x, y);
    if (ignore && ignore.has(k)) return !guard.has(k);
    return d.tiles[i] === 1 && d.bridges[i] < 0 && !(d.tileType && d.tileType[i]) && !guard.has(k);
  };
  for (const [x, y] of foot) {
    if (!inBounds(d, x, y)) return { error: 'too close to the edge of the map for a trunk this size' };
    if (!free(x, y)) return { error: `its trunk needs open ground, and (${x}, ${y}) is ${guard.has(x + ',' + y) ? 'the spawn or a door' : 'a wall, a platform or painted terrain'}` };
  }
  // The boughs: four, one or two per face, the faces taking the crown heights in turn so a two-crown
  // tree has a low pair and a high pair. Offsets and lengths come off a hash of the tile.
  const limbs = [];
  const taken = new Set();
  const spin = Math.floor(treeHash(tx, ty, 1) * 4);
  const plan = [];
  for (let f = 0; f < 4; f++) plan.push({ face: (f + spin) % 4, H: heights[f % heights.length] });
  const maxOff = size === 'great' ? 0 : 1;
  const layLimb = (dx, dy, off, n, H) => {
    const lx = -dy, ly = dx;
    let kk = 1;
    while (cornerDist(dx * kk + lx * off, dy * kk + ly * off) <= r + CANOPY_GRAZE) kk++;
    if (!footSet.has(`${tx + dx * (kk - 1) + lx * off},${ty + dy * (kk - 1) + ly * off}`)) return [];
    const prof = limbProfile(n);
    const cells = [];
    for (let i = 0; i < n; i++) {
      const x = tx + dx * (kk + i) + lx * off, y = ty + dy * (kk + i) + ly * off;
      if (!free(x, y) || footSet.has(x + ',' + y)) break;
      let clash = false;
      for (let ay = -1; ay <= 1 && !clash; ay++) for (let ax = -1; ax <= 1; ax++) {
        const k = `${x + ax},${y + ay}`;
        if (taken.has(k)) { clash = true; break; }
        if (!inBounds(d, x + ax, y + ay) || (ignore && ignore.has(k))) continue;
        if (d.bridgeStyle && d.bridgeStyle[idx(d, x + ax, y + ay)] === BOUGH_STYLE_ID && d.bridges[idx(d, x + ax, y + ay)] >= 0) { clash = true; break; }
      }
      if (clash) break;
      cells.push([x, y, Math.round((H + prof[i]) * 100) / 100]);
    }
    return cells;
  };
  for (const [k, pl] of plan.entries()) {
    const [dx, dy] = LIMB_DIRS[pl.face];
    const n = Math.min(7, (size === 'great' ? 5 : 4) + Math.floor(treeHash(tx, ty, 20 + k) * 2));
    const first = Math.round((treeHash(tx, ty, 10 + k) * 2 - 1) * maxOff);
    let cells = [];
    for (const off of [...new Set([first, 0, -first])]) {
      const c = layLimb(dx, dy, off, n, pl.H);
      if (c.length > cells.length) cells = c;
      if (cells.length === n) break;
    }
    if (cells.length < 2) continue;
    for (const [x, y] of cells) taken.add(x + ',' + y);
    limbs.push({ x: cells[0][0], y: cells[0][1], dx, dy, n: cells.length, H: pl.H, cells });
  }
  if (!limbs.length) return { error: 'there is no room around it for a single branch' };
  const climbTop = Math.max(...limbs.map((l) => l.H));
  return { tx, ty, r, h: hh, size: S === CANOPY_TREE_SIZES.great ? 'great' : 'oak', crowns: nCrowns, heights, foot, limbs, climbTop };
}

// ── the crown, as decor.js draws it (canopyTreeShape's vertical half, restated) ────────────────────
const CANOPY_R_MIN = 1.0, CANOPY_R_MAX = 3.0;
export const CANOPY_CLEAR = 3.8, CANOPY_FLAT_MIN = 0.40, CANOPY_TILT_MAX = 0.075, CANOPY_STREAM = 4100;
const TILE = 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// decor.js dhash, restated bit for bit (the canopy tree's lean, taper and squash come off it).
export function dhash(tx, ty, stream) {
  let x = (Math.imul(tx + 0x9e37, 374761393) ^ Math.imul(ty + 0x85eb, 668265263) ^ Math.imul(stream + 1, 2246822519)) | 0;
  x = Math.imul(x ^ (x >>> 15), 2654435761) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) | 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
// The crown's geometry for a record {tx, ty, r, h}: its radius `cr`, squash `flat`, the lowest leaf
// `base`, the bole's length `boleLen`, lean and taper. Pure numbers; decor.js draws exactly these.
export function canopyCrownGeom(t) {
  const r = clamp(Number(t.r) || CANOPY_R_MIN, CANOPY_R_MIN, CANOPY_R_MAX);
  const h = clamp(Number(t.h) || CANOPY_TREE_H_MIN, CANOPY_TREE_H_MIN, CANOPY_TREE_H_MAX);
  const u = (s) => dhash(t.tx | 0, t.ty | 0, CANOPY_STREAM + s);
  const rr = r * TILE;
  const room = Math.max(2.4, h - CANOPY_CLEAR);
  const cr = Math.min(rr * 1.18 + h * 0.13, room / (2 * CANOPY_FLAT_MIN));
  const flat = Math.min(0.55 + 0.22 * u(0), room / (2 * cr));
  const tiltMax = Math.asin(Math.min(1, 0.25 / (rr * Math.SQRT2)));
  const tilt = (0.02 + 0.055 * u(1)) * Math.min(1, tiltMax / CANOPY_TILT_MAX);
  const dir = u(2) * Math.PI * 2;
  const boleLen = (h - cr * flat) + cr * flat * 0.25;
  return { r, h, rr, cr, flat, tilt, dir, boleLen, base: h - 2 * cr * flat, taper: 0.42 + 0.16 * u(6) };
}

// THE SEAT. A crown tree's top boughs stand at `seat`; its crown's lowest leaf at seat + SEAT_LEAF,
// so a squirrel stepping out onto a top bough has leaves round its ears. The height that does that
// is solved here (the crown grows with the height, so the base is monotone in it), to a twentieth.
export const SEAT_LEAF = 0.5;
export function canopyHeightForSeat(t, seat, hMin = CANOPY_TREE_H_MIN) {
  const want = seat + SEAT_LEAF;
  let best = null;
  for (let h = Math.max(hMin, CANOPY_TREE_H_MIN); h <= CANOPY_TREE_H_MAX + 1e-9; h += 0.05) {
    const g = canopyCrownGeom({ ...t, h });
    const err = Math.abs(g.base - want);
    if (!best || err < best.err) best = { h: Math.round(h * 100) / 100, err, base: g.base };
  }
  return best;
}

// HOW FAR A BOUGH'S FIRST CELL STANDS OFF THE BARK, as world.js boughLayout measures it (decor.js
// boughAnchors' canopy anchor and barkAt, restated): the cell centre's distance from the leaning
// bole's axis at the bough's height, less the bole's radius there. boughLayout roots a run whose
// nearer end is within BOUGH_ATTACH_MAX (3.0) of the bark; plantCrownTrees keeps a margin under it.
export const BOUGH_ROOT_MAX = 2.85;
export function boughRootGap(rec, tx, ty, h) {
  const g = canopyCrownGeom(rec);
  const top = g.boleLen * Math.cos(g.tilt);
  const lean = Math.tan(g.tilt);
  const lx = lean * Math.cos(g.dir), lz = lean * Math.sin(g.dir);
  const t = Math.min(1, Math.max(0, h / Math.max(1, top)));
  const r = g.rr + (g.rr * g.taper - g.rr) * t;
  const ax = (rec.tx * TILE + TILE / 2) + lx * h, az = (rec.ty * TILE + TILE / 2) + lz * h;
  return Math.hypot(tx * TILE + TILE / 2 - ax, ty * TILE + TILE / 2 - az) - r;
}
