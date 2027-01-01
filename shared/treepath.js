import { DECK_LAYER_GAP, deckLayersOf, writeDeckLayers } from './decklayers.js';

const TILE = 2;                  // dungeon.js TILE (which imports this file)
export const WAY_STEP = 0.2;     // tiles between two samples of a way
export const WAY_JOIN = 0.75;    // two ways within this of each other in height are one floor
export const LIMB_SHOULDER = 0.75; // a limb is drawn this much wider than you can walk (ways.js), falling away at its edge
export const LIMB_OVER = 2.4;    // ...and one this far over the floor is a roof to walk under, not a shoulder to walk over
export const WAY_STYLE = 8;      // BARK_FLOOR: what its cells are made of, for the feet and the map
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
// (a square root is exact in every browser and Math.hypot is not: a bough of the Endless Climb is worked out on both sides)
const dist = (x, y) => Math.sqrt(x * x + y * y);
const r3 = (x) => Math.round(x * 1000) / 1000;

const cr = (a, b, c, d, t) => 0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
// A way as an even line of samples: { x, y, h, w, s } in tiles (s = how far along).
export function wayLine(way) {
  const P = way.p, out = []; let s = 0;
  if (P.length === 1) return [{ x: P[0][0], y: P[0][1], h: P[0][2], w: P[0][3], s: 0 }];
  for (let i = 0; i + 1 < P.length; i++) {
    const b = P[i], c = P[i + 1], a = P[i - 1] || [2 * b[0] - c[0], 2 * b[1] - c[1], b[2], b[3]], d = P[i + 2] || [2 * c[0] - b[0], 2 * c[1] - b[1], c[2], c[3]];
    const n = Math.max(1, Math.ceil(dist(c[0] - b[0], c[1] - b[1]) / WAY_STEP));
    for (let k = i ? 1 : 0; k <= n; k++) {
      const t = k / n, q = { x: cr(a[0], b[0], c[0], d[0], t), y: cr(a[1], b[1], c[1], d[1], t), h: clamp(cr(a[2], b[2], c[2], d[2], t), Math.min(b[2], c[2]), Math.max(b[2], c[2])), w: clamp(cr(a[3], b[3], c[3], d[3], t), Math.min(b[3], c[3]), Math.max(b[3], c[3])) };
      if (out.length) s += dist(q.x - out.at(-1).x, q.y - out.at(-1).y); q.s = s; out.push(q);
    }
  }
  if (way.k === 'rope') { const L = s || 1, sag = way.sag ?? Math.min(0.9, L * 0.07); for (const q of out) { const t = q.s / L; q.h -= sag * 4 * t * (1 - t); } }
  return out;
}

// is a bearing (from a deck's middle) on the part of it that is there?
export const onArc = (way, dx, dy) => { if (!way.arc) return true; const [a, b] = way.arc, t = Math.atan2(dy, dx) * 180 / Math.PI; return ((t - a) % 360 + 360) % 360 <= b - a; };
// The height of a way under a point, or null where the point is off it. `out` is how far past its edge still counts.
function onWay(line, x, y, out = 0) {
  let best = null, bd = Infinity;
  for (const q of line) { const d = (q.x - x) ** 2 + (q.y - y) ** 2; if (d < bd) { bd = d; best = q; } }
  const d = Math.sqrt(bd); return d <= best.w + out ? { h: best.h, d, w: best.w, s: best.s } : null;
}

// LAY THEM. Every cell whose middle is on a way becomes floor at the way's own height: the lowest is ground, the rest are
// platforms over it. Returns what could not be laid (two ways too near in height to pass and too far to join).
export function layWays(d, ways, { style = WAY_STYLE } = {}) {
  ways = ways.map((w) => ({ ...w, p: w.p.map((q) => q.map(r3)) }));
  const at = new Map(), odd = [], { W, H } = d, t = d.pois.trunk;
  // nobody stands inside a trunk: a limb is walked up to the bark, not through it
  const solid = [...(t ? [{ x: t.cx, y: t.cy, r: t.r, h1: t.top }] : []), ...(d.pois.boles || [])], inside = (x, y, h) => solid.some((b) => dist(x - b.x, y - b.y) < b.r + 0.45 && h > (b.h0 ?? -99) && h < (b.h1 ?? 999) - 0.9);
  for (const way of ways) {
    const line = wayLine(way), R = Math.max(...line.map((q) => q.w)) + 1;
    const x0 = Math.max(1, Math.floor(Math.min(...line.map((q) => q.x)) - R)), x1 = Math.min(W - 2, Math.ceil(Math.max(...line.map((q) => q.x)) + R));
    const y0 = Math.max(1, Math.floor(Math.min(...line.map((q) => q.y)) - R)), y1 = Math.min(H - 2, Math.ceil(Math.max(...line.map((q) => q.y)) + R));
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const q = onWay(line, tx, ty); if (!q || inside(tx, ty, q.h) || (way.hole && Math.hypot(tx - way.p[0][0], ty - way.p[0][1]) < way.hole) || !onArc(way, tx - way.p[0][0], ty - way.p[0][1])) continue;
      const i = ty * W + tx; if (!at.has(i)) at.set(i, []); at.get(i).push({ h: q.h, d: q.d / q.w, id: way.id });
    }
  }
  for (const [i, list] of at) {
    // one floor where they meet: the way whose middle is nearest has the say, so a fork parts cleanly
    list.sort((a, b) => a.h - b.h); const floors = [];
    for (const q of list) { const f = floors.at(-1); if (f && q.h - f.h < DECK_LAYER_GAP) { if (q.h - f.h > WAY_JOIN && q.d < 0.6 && f.d < 0.6) odd.push({ tx: i % W, ty: (i / W) | 0, a: f.id, b: q.id, gap: r3(q.h - f.h) }); if (q.d < f.d) { f.h = q.h; f.d = q.d; f.id = q.id; } } else floors.push({ ...q }); }
    const had = d.tiles[i] ? d.heights[i] : null, up = had === null && !(d.bridges[i] >= 0);
    if (up) { d.tiles[i] = 1; d.heights[i] = r3(floors[0].h); if (style) d.floorStyle[i] = style; floors.shift(); }
    // too low over the ground to walk under: there it IS the ground (a root coming up out of the floor)
    else if (had !== null && floors.length && floors[0].h - had > -WAY_JOIN && floors[0].h - had < DECK_LAYER_GAP) { if (floors[0].h > had) { d.heights[i] = r3(floors[0].h); if (style) d.floorStyle[i] = style; } floors.shift(); }
    if (!floors.length) continue;
    const keep = deckLayersOf(d, i).map((q) => ({ h: q.h, s: q.s })), base = d.tiles[i] ? d.heights[i] : -9;
    for (const f of floors) { if (f.h - base < WAY_JOIN) { continue; } keep.push({ h: r3(f.h), s: style }); }
    writeDeckLayers(d, i, keep);
  }
  d.pois.ways = (d.pois.ways || []).concat(ways);
  return odd;
}

// THE SURFACE UNDER A POINT, for drawing. The lines are worked out once for a level and kept by tile.
const known = new WeakMap();
export function waysOf(d) {
  const ways = d && d.pois && d.pois.ways; if (!ways || !ways.length) return null;
  let k = known.get(ways); if (k) return k;
  k = { lines: ways.map((way) => ({ way, line: wayLine(way) })), near: new Map() };
  k.lines.forEach(({ line }, n) => { for (const q of line) { const R = Math.ceil(q.w + 1.5); for (let y = Math.floor(q.y - R); y <= q.y + R; y++) for (let x = Math.max(0, Math.floor(q.x - R)); x <= q.x + R && x < d.W; x++) { const i = y * d.W + x; let s = k.near.get(i); if (!s) k.near.set(i, s = []); if (s.at(-1) !== n && !s.includes(n)) s.push(n); } } });
  known.set(ways, k); return k;
}
// World x, z and the height the walker stands at: the drawn height of the wood there, or null when it is not on a way.
export function wayHeight(d, x, z, y, reach = 1.1) {
  const k = waysOf(d); if (!k) return null;
  const px = x / TILE - 0.5, py = z / TILE - 0.5, near = k.near.get(Math.round(py) * d.W + Math.round(px)); if (!near) return null;
  let best = null, bd = 1e9; const over = [];
  for (const n of near) {
    const { line, way: own } = k.lines[n]; if (own.arc && !onArc(own, px - own.p[0][0], py - own.p[0][1])) continue; let a = null, ad = 1e9, ai = 0;
    for (let i = 0; i < line.length; i++) { const q = line[i], e = (q.x - px) ** 2 + (q.y - py) ** 2; if (e < ad) { ad = e; a = q; ai = i; } }
    const dist = Math.sqrt(ad); if (dist > a.w + 0.75) continue;
    // between two samples, so it never ticks
    let h = a.h; const b = line[ai + 1] && line[ai - 1] ? ((line[ai + 1].x - px) ** 2 + (line[ai + 1].y - py) ** 2 < (line[ai - 1].x - px) ** 2 + (line[ai - 1].y - py) ** 2 ? line[ai + 1] : line[ai - 1]) : null;
    if (b) { const ex = b.x - a.x, ey = b.y - a.y, L = ex * ex + ey * ey; if (L > 1e-9) h += (b.h - a.h) * clamp(((px - a.x) * ex + (py - a.y) * ey) / L, 0, 1); }
    const { way } = k.lines[n]; if (way.k === 'limb') over.push(h, dist * TILE, a.w * TILE + LIMB_SHOULDER);
    if (Math.abs(h - y) > reach) continue;
    const e = dist / a.w; if (e < bd) { bd = e; best = h; }
  }
  if (best !== null) { const from = best; for (let i = 0; i < over.length; i += 3) if (over[i + 1] < over[i + 2]) { const t = over[i] - 0.02 - 0.5 * (over[i + 1] / over[i + 2]) ** 5; if (t > best && t < from + LIMB_OVER) best = t; } }
  return best;
}
// Is what you stand on here a stair or a rope bridge? Nothing grows, lies or spawns on one: it is for running along.
const steps = new WeakMap();
export function onSteps(d, tx, ty) {
  const ways = d && d.pois && d.pois.ways; if (!ways || !ways.length) return false;
  let on = steps.get(ways);
  if (!on) {
    on = new Set(); const wood = new Set();
    for (const way of ways) { const line = wayLine(way), walk = way.k === 'stair' || way.k === 'rope'; for (const q of line) { const R = Math.ceil(q.w); for (let y = Math.round(q.y) - R; y <= q.y + R; y++) for (let x = Math.round(q.x) - R; x <= q.x + R; x++) if (Math.hypot(x - q.x, y - q.y) <= q.w && !(way.hole && Math.hypot(x - q.x, y - q.y) < way.hole) && onArc(way, x - q.x, y - q.y)) (walk ? on : wood).add(y * d.W + x); } }
    for (const i of wood) on.delete(i);
    steps.set(ways, on);
  }
  return on.has(ty * d.W + tx);
}
// Is the floor at this height in this square part of something that slopes: a stair, a bridge, a limb? (dungeon.js canMoveTo:
// asked only where two squares are more than a step apart.)
const slopes = new WeakMap();
export function onSlope(d, tx, ty, h) {
  const ways = d && d.pois && d.pois.ways; if (!ways || !ways.length) return false;
  let on = slopes.get(ways);
  if (!on) {
    on = new Map();
    for (const { way, line } of waysOf(d).lines) if (way.k !== 'deck') for (const q of line) { const R = Math.ceil(q.w); for (let y = Math.round(q.y) - R; y <= q.y + R; y++) for (let x = Math.round(q.x) - R; x <= q.x + R; x++) if (Math.hypot(x - q.x, y - q.y) <= q.w + 0.3) { const i = y * d.W + x, s = on.get(i); if (!s) on.set(i, [q.h]); else s.push(q.h); } }
    slopes.set(ways, on);
  }
  const s = on.get(ty * d.W + tx); return !!s && s.some((q) => Math.abs(q - h) < 0.7);
}
// Is this floor of this cell a way's (and so drawn as wood, not as a box)?
export function isWayFloor(d, tx, ty, h) { return wayHeight(d, (tx + 0.5) * TILE, (ty + 0.5) * TILE, h, 0.8) !== null; }
