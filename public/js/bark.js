// BARK AND BOULDER: the two shapes most of the world's walls are made of, with their own paint.
//
// The walls were plain drums and plain balls in one colour each. A drum here has ridges that wander as they
// climb, dark in the grooves, and a worn top with rings in it; a boulder is dark in its folds and pale on
// its brows. The paint is a multiplier in the `color` attribute, which world.js EdgePieces lays over the
// zone's own colour, so the walls still belong to their palette and still cost one draw call.
import * as THREE from 'three';

function tint(g, f) {
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = f(p.getX(i), p.getY(i), p.getZ(i), i); c[i * 3] = k; c[i * 3 + 1] = k * (1 - 0.05 * (1 - k)); c[i * 3 + 2] = k * (1 - 0.12 * (1 - k)); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}

// No two neighbours alike: a trunk takes one of five builds from its seed, at the same cost. How far the foot
// flares, how far it leans, how steeply the top is broken off, how it swells at the waist.
const BUILDS = [
  { flare: 0.30, lean: 0.10, slant: 0.10, waist: 0 },       // a sound stump
  { flare: 0.16, lean: 0.26, slant: 0.42, waist: 0 },       // snapped off at a slope
  { flare: 0.42, lean: -0.16, slant: 0.22, waist: -0.14 },  // drawn in at the waist, broad in the foot
  { flare: 0.12, lean: 0.06, slant: 0.05, waist: 0.20 },    // a swollen burl
  { flare: 0.26, lean: -0.34, slant: -0.34, waist: -0.05 }, // leaning, and broken the other way
];

/** A standing trunk `h` tall, centred like a CylinderGeometry, `rt` across the top and `rb` at the foot.
 *  `back` is for the rows behind the first, which nobody stands beside: fewer sides, fewer rings. */
export function bole(rt, rb, h, touch, seed = 0, back = false) {
  const n = touch ? 7 : back ? 9 : 12, rows = touch || back ? 1 : 2, v = [], ix = [], k = [];
  const ridges = touch ? 3 : back ? 4 : 5, turn = (seed - 0.5) * 0.7;
  const B = BUILDS[Math.floor(((seed * 7.31) % 1) * BUILDS.length)], to = seed * 40, cl = Math.cos(to), sl = Math.sin(to);
  const add = (r, y, i, shade) => {
    const a = (i / n) * Math.PI * 2, w = Math.cos(a * ridges + y * turn + seed * 9) * 0.6 + Math.cos(a * 2 - y * 0.8 + seed * 20) * 0.4, q = r * (1 + 0.085 * w);
    const u = Math.min(1, Math.max(0, y / h + 0.5)), foot = (1 - u) * (1 - u) * (1 - u), R = q * (1 + B.flare * foot * (0.7 + 0.6 * w) + B.waist * Math.sin(Math.PI * u)), go = B.lean * u * u * rt;
    const X = Math.cos(a) * R + cl * go, Z = Math.sin(a) * R + sl * go;
    v.push(X, y + (u > 0.9 ? B.slant * (Math.cos(a) * cl + Math.sin(a) * sl) * q : 0), Z); k.push(shade * (1 + 0.26 * w));
  };
  for (let j = 0; j <= rows; j++) { const u = j / rows; for (let i = 0; i <= n; i++) add(rb + (rt - rb) * Math.pow(u, 0.75), (u - 0.5) * h, i % n, 0.9 + 0.12 * u); }
  for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  // the top: a rounded lip, then rings to a sunk heart
  const lip = [[1, 0, 1.15], [0.86, 0.07, 1.5], [0.5, 0.03, 1.1]].slice(0, touch ? 1 : back ? 2 : 3);
  let base = v.length / 3;
  lip.forEach(([s, up, shade]) => { for (let i = 0; i <= n; i++) add(rt * s, h / 2 + up * rt, i % n, shade); });
  for (let j = 0; j < lip.length - 1; j++) for (let i = 0; i < n; i++) { const a = base + j * (n + 1) + i, b = a + n + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  base += (lip.length - 1) * (n + 1);
  v.push(cl * B.lean * rt, h / 2 + 0.01, sl * B.lean * rt); k.push(0.95); const mid = v.length / 3 - 1;
  for (let i = 0; i < n; i++) ix.push(base + i, mid, base + i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.computeVertexNormals();
  return tint(g, (x, y, z, i) => k[i]);
}

// The un-pushed ball at each fineness: its corners, and which of them are one point. Worked out once.
const BALL = [];
function ballOf(w) {
  if (BALL[w]) return BALL[w];
  const p = new THREE.IcosahedronGeometry(1, w).attributes.position.array, first = new Map(), pts = [], same = new Uint16Array(p.length / 3);
  for (let i = 0; i < same.length; i++) { const k = `${p[i * 3].toFixed(3)},${p[i * 3 + 1].toFixed(3)},${p[i * 3 + 2].toFixed(3)}`; if (!first.has(k)) { first.set(k, pts.length / 3); pts.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); } same[i] = first.get(k); }
  return (BALL[w] = { pts, same });
}

/** A boulder, a drift, a clod: a ball pushed in and out by slow waves, dark in the folds. */
export function lump(r, touch, seed, fine = false) {
  const { pts, same } = ballOf(touch ? 0 : fine ? 2 : 1), m = pts.length, at = new Float32Array(m), nn = new Float32Array(m), k = new Float32Array(m / 3);
  for (let i = 0; i < m; i += 3) {
    const x = pts[i], y = pts[i + 1], z = pts[i + 2], fold = Math.sin(x * 2.1 + seed * 40) * 0.13 + Math.sin(z * 2.7 + seed * 71) * 0.13 + Math.sin(y * 3.3 + seed * 23) * 0.09;
    const crack = !fine ? 0 : Math.max(0, 1 - 5 * Math.abs(Math.sin(x * 1.7 + Math.sin(y * 2.3 + seed * 31) * 1.3 + z * 1.1 + seed * 17)));   // a seam runs across it
    const q = r * (1 + fold - crack * 0.05); at[i] = x * q; at[i + 1] = y * q; at[i + 2] = z * q;
    // four builds: a round boulder, one worn to ledges, one drawn up to a brow, one split and slipped
    const kind = Math.floor(((seed * 5.17) % 1) * 4), side = Math.cos(seed * 30) * x + Math.sin(seed * 30) * z;
    if (kind === 1) { const s2 = at[i + 1] / r * 2.2, f = Math.floor(s2), t = s2 - f; at[i + 1] = (f + t * t * t) / 2.2 * r; }
    else if (kind === 2) { const n2 = 1 - 0.34 * Math.max(0, y); at[i] = at[i] * n2 + Math.max(0, y) * 0.3 * r * Math.cos(seed * 30); at[i + 2] = at[i + 2] * n2 + Math.max(0, y) * 0.3 * r * Math.sin(seed * 30); at[i + 1] *= 1 + 0.22 * Math.max(0, y); }
    else if (kind === 3 && side > 0.15) { at[i + 1] -= 0.30 * r; at[i] += Math.cos(seed * 30) * 0.12 * r; at[i + 2] += Math.sin(seed * 30) * 0.12 * r; }
    k[i / 3] = 1 + fold * 1.1 - crack * 0.3 - (kind === 3 && side > 0.05 && side < 0.3 ? 0.35 : 0);
  }
  // one normal per point, so the pushed shape is still smooth to the light
  for (let t = 0; t < same.length; t += 3) {
    const a = same[t] * 3, b = same[t + 1] * 3, c = same[t + 2] * 3, ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const X = uy * vz - uz * vy, Y = uz * vx - ux * vz, Z = ux * vy - uy * vx;
    for (const e of [a, b, c]) { nn[e] += X; nn[e + 1] += Y; nn[e + 2] += Z; }
  }
  const P = new Float32Array(same.length * 3), N = new Float32Array(P.length), C = new Float32Array(P.length);
  for (let i = 0; i < same.length; i++) {
    const e = same[i] * 3, l = Math.hypot(nn[e], nn[e + 1], nn[e + 2]) || 1, q = k[same[i]], o = i * 3;
    P[o] = at[e]; P[o + 1] = at[e + 1]; P[o + 2] = at[e + 2]; N[o] = nn[e] / l; N[o + 1] = nn[e + 1] / l; N[o + 2] = nn[e + 2] / l;
    C[o] = q; C[o + 1] = q * (1 - 0.05 * (1 - q)); C[o + 2] = q * (1 - 0.12 * (1 - q));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  return g;
}

/** A six-sided blade of crystal from the origin up +y, `l` long and `w` across, each facet its own value. */
let blade = null; // one is cut; the rest are that one at another size
export function shard(l, w) { return (blade || (blade = cut(1, 1))).clone().scale(w, l, w); }
function cut(l, w) {
  const F = [1.1, 0.6, 0.86, 0.48, 0.74, 1], v = [], c = [];
  const ring = (r, y) => F.map((_, i) => [Math.cos(i * Math.PI / 3) * r, y, Math.sin(i * Math.PI / 3) * r]), lo = ring(w * 0.36, 0), hi = ring(w * 0.5, l * 0.7);
  const tri = (k, a, b, d, up) => { v.push(...a, ...b, ...d); for (const q of [a, b, d]) { const s = k * (0.6 + 0.5 * q[1] / l) * up; c.push(s, s, s); } };
  for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; tri(F[i], lo[i], hi[i], hi[j], 1); tri(F[i], lo[i], hi[j], lo[j], 1); tri(F[i], hi[i], [w * 0.08, l, 0], hi[j], 1.15); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
