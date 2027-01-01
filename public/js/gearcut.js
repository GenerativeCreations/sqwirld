import { trunkAxisZ, wornY } from '/shared/sqwirlform.js';
import * as THREE from 'three';

export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const PI = Math.PI;
export const TAU = PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const ease = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
export const lerp = (a, b, t) => a + (b - a) * t;
const near = (a, c, w) => { let d = Math.abs(a - c) % TAU; if (d > PI) d = TAU - d; return ease(1 - d / w); };   // 1 at angle c, 0 past w
const hash = (n) => { const s = Math.sin(n * 91.7 + 13.1) * 43758.5453; return s - Math.floor(s); };
const col = (h) => new THREE.Color(h);
export const mix = (a, b, t) => col(a).lerp(col(b), t).getHex();
export const shade = (h, k) => col(h).multiplyScalar(k).getHex();

// a part that shines by its own light: actors.js draws these in a mesh of their own, unlit
export const glow = (g) => { g.userData.glow = true; return g; };

// ---- the makers -------------------------------------------------------------------------------------------------
export function dye(g, c) {   // c: a hex, or (x,y,z,i) => hex
  const p = g.attributes.position, out = new Float32Array(p.count * 3), C = new THREE.Color(), flat = typeof c !== 'function';
  if (flat) C.set(c);
  for (let i = 0; i < p.count; i++) { if (!flat) C.set(c(p.getX(i), p.getY(i), p.getZ(i), i)); out[i * 3] = C.r; out[i * 3 + 1] = C.g; out[i * 3 + 2] = C.b; }
  g.setAttribute('color', new THREE.BufferAttribute(out, 3)); return g;
}
const put = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => g.applyMatrix4(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V(1, 1, 1)));
export const ball = (c, x, y, z, r, sx = 1, sy = 1, sz = 1, d = 8) => dye(new THREE.SphereGeometry(r, d, Math.max(5, d - 2)).scale(sx, sy, sz).translate(x, y, z), c);
const ring = (c, x, y, z, R, r, rx = PI / 2, ry = 0, rz = 0, arc = TAU, n = 14) => dye(put(new THREE.TorusGeometry(R, r, 5, n, arc), x, y, z, rx, ry, rz), c);
export function geo(pos, idx, smooth = true) {
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  if (!smooth) g = g.toNonIndexed(); g.computeVertexNormals(); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g;
}
// a tapering, bending rod through points: hafts, horns, roots, vines
export function rod(c, pts, r, sides = 7, n = 0) {
  const P = pts.map((p) => V(...p)), curve = P.length > 2 ? new THREE.CatmullRomCurve3(P) : new THREE.LineCurve3(P[0], P[1]); n ||= P.length > 2 ? (P.length - 1) * 3 : 1;
  const pos = [], idx = [], R = typeof r === 'function' ? r : (t) => lerp(r[0], r[r.length - 1], t); let N = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = curve.getPoint(t), T = curve.getTangent(t).normalize();
    N = N ? N.addScaledVector(T, -N.dot(T)).normalize() : (Math.abs(T.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0)).cross(T).normalize(); const B = T.clone().cross(N);
    for (let k = 0; k < sides; k++) { const a = k / sides * TAU, q = p.clone().addScaledVector(N, Math.cos(a) * R(t)).addScaledVector(B, Math.sin(a) * R(t)); pos.push(q.x, q.y, q.z); }
    if (i) for (let k = 0; k < sides; k++) { const a = (i - 1) * sides + k, b = (i - 1) * sides + (k + 1) % sides; idx.push(a, b, a + sides, b, b + sides, a + sides); }
  }
  for (const [end, flip] of [[0, 1], [n, 0]]) { const c0 = pos.length / 3, p = curve.getPoint(end / n), b = end * sides; pos.push(p.x, p.y, p.z); for (let k = 0; k < sides; k++) { const a = b + k, d = b + (k + 1) % sides; flip ? idx.push(c0, d, a) : idx.push(c0, a, d); } }
  return dye(geo(pos, idx), c);
}
// a blade with a ridge down each face: rows of [y, left edge, right edge], pointed where they meet; the bevel is bright
function blade(rows, thick, { core, edge, z = 0, ridge = 0.5 }) {
  const pos = [], cs = [], E = col(edge), K = col(core), D = col(core).multiplyScalar(0.74);
  const tri = (a, b, c, k) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) cs.push(k.r, k.g, k.b); };
  const at = (r) => { const w = r[2] - r[1], m = lerp(r[1], r[2], ridge), h = thick * clamp(w / 0.05, 0.06, 1), q = w * 0.24; return { l: [r[1], r[0], z], r: [r[2], r[0], z], li: [r[1] + q, r[0], h * 0.62], ri: [r[2] - q, r[0], h * 0.62], m: [m, r[0], h] }; };
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = at(rows[i]), b = at(rows[i + 1]);
    for (const s of [1, -1]) {
      const f = (p) => [p[0], p[1], z + (p[2] - (p === a.l || p === a.r || p === b.l || p === b.r ? z : 0)) * s];
      for (const [p, q, k] of [['l', 'li', E], ['li', 'm', K], ['m', 'ri', D], ['ri', 'r', E]]) {
        const A = f(a[p]), B = f(a[q]), C = f(b[q]), F = f(b[p]);
        if (s > 0) { tri(A, B, C, k); tri(A, C, F, k); } else { tri(A, C, B, k); tri(A, F, C, k); }
      }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
  g.computeVertexNormals(); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); return g;
}
// a leaf, a feather or a scale: a creased plate from its root, `len` long, dished and curling, laid by a matrix
const LEAFY = { leaf: [[0, 0.1], [0.18, 0.72], [0.42, 1], [0.7, 0.72], [1, 0]], feather: [[0, 0.35], [0.2, 0.85], [0.6, 1], [0.85, 0.72], [1, 0.05]], scale: [[0, 0.8], [0.35, 1], [0.7, 0.86], [1, 0.1]], oak: [[0, 0.12], [0.16, 0.6], [0.26, 0.4], [0.42, 1], [0.54, 0.6], [0.7, 0.86], [0.82, 0.5], [1, 0.12]] };
export function leaf(kind, c, len, w, { curl = 0.2, dish = 0.25, rib = null, tip = null } = {}) {
  const S = LEAFY[kind], pos = [], cs = [], idx = [], A = col(c), R = col(rib ?? shade(c, 0.7)), M = col(tip ?? c), K = new THREE.Color();
  S.forEach(([t, k], i) => {
    const y = t * len, zc = -curl * len * t * t, hw = k * w / 2;
    for (const u of [-1, -0.5, 0, 0.5, 1]) { pos.push(u * hw, y, zc + (Math.abs(u) - 0) * -dish * hw * 1.2 + (u ? 0 : -0.004)); K.copy(u ? A : R).lerp(M, u ? t * t : 0); cs.push(K.r, K.g, K.b); }
    if (i) for (let k2 = 0; k2 < 4; k2++) { const a = (i - 1) * 5 + k2; idx.push(a, a + 1, a + 5, a + 1, a + 6, a + 5); }
  });
  const n = pos.length / 3, back = []; for (let i = 0; i < idx.length; i += 3) back.push(idx[i] + n, idx[i + 2] + n, idx[i + 1] + n);
  for (let i = 0; i < n; i++) { pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2] - 0.005); cs.push(cs[i * 3] * 0.7, cs[i * 3 + 1] * 0.7, cs[i * 3 + 2] * 0.7); }
  const g = geo(pos, [...idx, ...back]); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3)); return g;
}
// a cut stone in a claw: the item's rarity, set where a smith would set it
function gem(c, x, y, z, s = 1, rx = 0, setting = 0x4a3a22) {
  return [dye(put(new THREE.OctahedronGeometry(0.03 * s, 0).scale(0.86, 1.15, 0.62), x, y, z, rx), (px, py, pz, i) => mix(c, 0xffffff, [0.1, 0.45, 0, 0.25][Math.floor(i / 3) % 4])), ring(setting, x, y, z - 0.004, 0.026 * s, 0.007 * s, rx, 0, 0, TAU, 8)];
}
const wrap = (c, y0, y1, r, n) => Array.from({ length: n }, (_, i) => ring(i % 2 ? shade(c, 0.8) : c, 0, lerp(y0, y1, (i + 0.5) / n), 0, r, (y1 - y0) / n * 0.5, PI / 2 + 0.18, 0, 0, TAU, 8));

// ---- the weapons ------------------------------------------------------------------------------------------------
// The far end of every archetype, as it always was (the Shadetooth is longer: at 0.449 its backhand passed 0.08 u inside the clearance round a chonky head).
export const TIP = Object.freeze({ twigSword: 0.575, thornDagger: 0.46, acornMace: 0.63, pineconeFlail: 0.414, oakCrusher: 0.68, moonpiercer: 0.66, rootpiercer: 0.66, shadepiercer: 0.66, bogtooth: 0.567, thornward: 0.623, silkspinner: 0.471, stormtalon: 0.608, shadetooth: 0.575, acornSling: 0.392, twigBow: 0.494, thistleBow: 0.494, duskBow: 0.494, amberFang: 0.6, geodeMaul: 0.66, emberThorn: 0.5, pineconeLobber: 0.381, boomerang: 0.475 });
export const WOOD = 0x8a6236, DARKWOOD = 0x553619, PALEWOOD = 0xc89a5e, CORD = 0xb79a68, LEAFG = 0x5f9a34;
export const GOLD = 0xd9a63a;
export const arc = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
function acorn(T, x, y, z, s, up = 1) {   // nut below, cap above
  return [dye(put(new THREE.LatheGeometry([[0, -1.34], [0.05, -1.2], [0.17, -1.08], [0.55, -0.92], [0.86, -0.5], [0.96, 0.0], [0.84, 0.42]].map(([a, b]) => new THREE.Vector2(a * s, b * s * up)), 12), x, y, z), (px, py) => mix(T(0xd6a050), T(0x9a5f26), clamp((py - y) * up / s * 0.5 + 0.4))),
    ...[0, 1, 2].map((k) => ring(T(k % 2 ? 0x6a4424 : 0x7c5430), x, y + up * s * (0.3 + k * 0.24), z, s * (0.97 - k * k * 0.13), s * 0.19, PI / 2, 0, 0, TAU, 12)), ball(T(0x6a4424), x, y + up * s * 0.62, z, s * 0.66, 1, 0.55, 1, 10), rod(T(DARKWOOD), [[x, y + up * s * 0.9, z], [x + s * 0.12, y + up * s * 1.3, z]], [s * 0.12, s * 0.09], 5)];
}
export function pinecone(T, s, y0 = 0, reach = s) {
  const out = [ball(T(0x4a2e16), 0, y0, 0, s * 0.72, 1, 1.15, 1)];
  for (let r = 0; r < 5; r++) { const v = -0.8 + r * 0.4, R = Math.sqrt(1 - v * v * 0.8), n = r === 0 || r === 4 ? 5 : 8; for (let k = 0; k < n; k++) { const a = (k + (r % 2) / 2) / n * TAU; const g = leaf('scale', T(r % 2 ? 0x8a5a2c : 0x7a4c22), s * 0.44, s * 0.66, { curl: 0.3, dish: 0.2, tip: T(0xc08a4a) }); out.push(put(g, 0, 0, 0, 1.0 - v * 0.7).applyMatrix4(new THREE.Matrix4().makeRotationY(a)).translate(Math.sin(a) * R * s * 0.52, y0 + v * s * 0.82, Math.cos(a) * R * s * 0.52)); } }
  let hi = 0; for (const g of out) { g.computeBoundingBox(); hi = Math.max(hi, g.boundingBox.max.y - y0); }
  for (const g of out) g.translate(0, -y0, 0).scale(1, reach / hi, 1).translate(0, y0, 0);   // (reach: tip to middle; the flail's head keeps the one it had)
  return out;
}
const W = {
  twigSword: ({ T }) => [   // a whittled blade, still bark at the hilt, with two leaves for a guard
    blade([[0.09, -0.032, 0.034], [0.2, -0.036, 0.04], [0.34, -0.03, 0.044], [0.46, -0.018, 0.042], [0.535, 0.002, 0.03], [0.575, 0.014, 0.016]], 0.02, { core: T(0xb98a50), edge: T(0xf0d6a0) }),
    rod(T(DARKWOOD), [[0, -0.06, 0], [0.004, 0.02, 0], [0, 0.1, 0]], [0.026, 0.022]), ...wrap(T(CORD), -0.035, 0.05, 0.025, 4), ball(T(WOOD), 0, -0.065, 0, 0.032),
    rod(T(DARKWOOD), [[-0.085, 0.105, 0], [0, 0.085, 0], [0.085, 0.112, 0]], (t) => 0.021 - 0.012 * Math.abs(t - 0.5) * 2, 6),
    put(leaf('leaf', T(LEAFG), 0.1, 0.055), 0.07, 0.11, 0, 0, 0, -1.0), put(leaf('leaf', T(0x78b040), 0.075, 0.045), -0.075, 0.105, 0, 0, 0, 0.7)],
  thornDagger: ({ T }) => [   // one great briar thorn, its hook forward
    blade(arc(7, (t) => { const y = 0.075 + t * 0.385, c = 0.045 * Math.sin(t * 2.1) - 0.02 * t * t, w = 0.037 * (1 - t) ** 0.75 + 0.001; return [y, c - w, c + w * 0.9]; }), 0.021, { core: T(0x5b8a3c), edge: T(0xe6dfa4) }),
    rod(T(0x3f5a26), [[0, -0.055, 0], [0, 0.08, 0]], [0.021, 0.026]), ...wrap(T(CORD), -0.03, 0.045, 0.024, 4), ball(T(0x7a2f3c), 0, -0.06, 0, 0.026),
    rod(T(0x4d6a2c), [[-0.055, 0.115, 0], [-0.02, 0.078, 0], [0.03, 0.078, 0], [0.062, 0.1, 0]], (t) => 0.014 * (1 - Math.abs(t - 0.5) * 1.5) + 0.003, 5)],
  acornMace: ({ T }) => [   // a giant acorn, cap down on the haft, so the point does the talking
    rod(T(WOOD), [[0, -0.055, 0], [0.006, 0.15, 0], [0, 0.36, 0]], [0.026, 0.03]), ...wrap(T(CORD), -0.03, 0.07, 0.03, 5), ball(T(DARKWOOD), 0, -0.06, 0, 0.034),
    ...acorn(T, 0, 0.474, 0, 0.125, -1), put(leaf('oak', T(LEAFG), 0.13, 0.075), 0.03, 0.35, 0.02, 0.7, 0.6, -1.1), put(leaf('oak', T(0x7aae3c), 0.11, 0.065), -0.03, 0.35, 0.01, 0.6, -0.5, 1.2)],
  pineconeFlail: ({ T }) => [
    rod(T(WOOD), [[0, -0.05, 0], [0, 0.36, 0]], [0.027, 0.03]), ...wrap(T(0x7a3f2a), -0.03, 0.08, 0.03, 5), ring(T(GOLD), 0, 0.33, 0, 0.032, 0.011), ring(T(GOLD), 0, -0.045, 0, 0.026, 0.012), ring(T(0x8a8a86), 0, 0.385, 0, 0.022, 0.0075, 0)],
  oakCrusher: ({ T, P, accent }) => [   // a maul cut from one log: rings on both faces, bound in amber
    rod(T(P.dark), [[0, -0.02, 0], [0.004, 0.25, 0], [0, 0.5, 0]], [0.03, 0.036]), ...wrap(T(0x8a4a2c), -0.005, 0.12, 0.034, 6), ball(T(GOLD), 0, -0.02, 0, 0.038, 1, 0.8, 1),
    dye(put(new THREE.CylinderGeometry(0.106, 0.106, 0.27, 12), 0, 0.572, 0, 0, 0, PI / 2), (x, y, z) => mix(T(P.main), T(P.light), 0.5 + 0.5 * Math.sin(Math.atan2(y - 0.572, z) * 5))),
    ...[-1, 1].flatMap((s) => [dye(put(new THREE.CylinderGeometry(0.098, 0.098, 0.02, 12), s * 0.138, 0.572, 0, 0, 0, PI / 2), T(0xe0bd80)), ring(T(0xa9793e), s * 0.15, 0.572, 0, 0.062, 0.006, 0, PI / 2), ring(T(0xa9793e), s * 0.15, 0.572, 0, 0.03, 0.006, 0, PI / 2), ring(T(GOLD), s * 0.092, 0.572, 0, 0.107, 0.014, 0, PI / 2)]),
    ...accent(0, 0.572, 0.118, 1.15, [PI / 2, 0, 0]), put(leaf('oak', T(0x86b84a), 0.14, 0.08), 0.02, 0.44, 0.03, 0.9, 0.5, -1.5), put(leaf('oak', T(LEAFG), 0.13, 0.075), -0.02, 0.44, 0.03, 0.9, -0.5, 1.5)],
  moonpiercer: ({ T, P, accent }) => [   // a sliver of moon: a long pale leaf of a blade over a crescent
    blade([[0.09, -0.018, 0.018], [0.16, -0.03, 0.03], [0.24, -0.021, 0.021], [0.46, -0.026, 0.026], [0.58, -0.017, 0.017], [0.66, -0.001, 0.001]], 0.017, { core: T(P.trim), edge: T(0xffffff) }),
    blade([[0.13, -0.005, 0.005], [0.5, -0.004, 0.004], [0.55, -0.001, 0.001]], 0.024, { core: T(0x5f8fe0), edge: T(0x9cc4ff) }),
    ...accent(0, 0.142, 0, 1.75, [0, 0, PI]), rod(T(0x3f3d78), [[0, -0.05, 0], [0, 0.085, 0]], [0.02, 0.022]), ...wrap(T(0x565499), -0.03, 0.06, 0.022, 5), ball(T(P.light), 0, -0.052, 0, 0.026), ball(T(P.light), 0, 0.09, 0, 0.03, 1, 0.8, 1)],
  rootpiercer: ({ T, P, accent }) => [   // a root pike: three roots grown together, the heart still burning between them
    ...[0, 1, 2].map((k) => rod(T(k ? P.light : 0x5a4630), arc(6, (t) => { const a = k / 3 * TAU + t * 5; return [Math.cos(a) * 0.017, -0.01 + t * 0.42, Math.sin(a) * 0.017]; }), [0.02, 0.017], 5, 14)),
    blade([[0.37, -0.03, 0.03], [0.43, -0.06, 0.06], [0.5, -0.043, 0.043], [0.58, -0.024, 0.024], [0.66, -0.001, 0.001]], 0.026, { core: T(0x4a3826), edge: T(0xc9a878) }),
    ...[-1, 1].map((s) => rod(T(P.light), [[s * 0.02, 0.36, 0], [s * 0.085, 0.4, 0], [s * 0.118, 0.33, 0.01], [s * 0.11, 0.27, 0.01]], [0.02, 0.003], 5)),
    ...accent(0, 0.47, 0.022, 0.8), ...accent(0, 0.47, -0.022, 0.8), ...accent(0.012, 0.22, 0.02, 0.62), ...accent(-0.012, 0.13, 0.02, 0.5)],
  shadepiercer: ({ T, P, accent }) => [   // the Shade's glaive: a night-coloured crescent on a black haft, its edge alight
    rod(T(P.dark), [[0, -0.015, 0], [0.003, 0.2, 0], [0, 0.42, 0]], [0.022, 0.025]), ...wrap(T(P.main), 0.0, 0.11, 0.025, 6), ball(T(P.accent), 0, -0.02, 0, 0.026),
    blade([[0.26, 0.012, 0.03], [0.32, -0.002, 0.085], [0.4, -0.028, 0.105], [0.48, -0.03, 0.098], [0.56, -0.012, 0.075], [0.62, 0.016, 0.046], [0.66, 0.036, 0.038]], 0.02, { core: T(P.main), edge: T(P.light), ridge: 0.34 }),
    blade([[0.36, -0.13, -0.127], [0.385, -0.1, -0.05], [0.42, -0.06, -0.016], [0.45, -0.03, -0.01]], 0.014, { core: T(P.trim), edge: T(P.light) }),
    ring(T(P.trim), 0, 0.31, 0, 0.028, 0.012), ring(T(P.trim), 0, 0.43, 0, 0.026, 0.011), ...accent(0.036, 0.44, 0.022, 0.8), ...accent(0.036, 0.44, -0.022, 0.8)],
  bogtooth: ({ T, P, accent }) => [   // the toad's own tooth, lashed to a reed
    blade(arc(8, (t) => { const y = 0.14 + t * 0.427, c = 0.03 * Math.sin(t * 2.7), w = 0.066 * (1 - t) ** 0.6 + 0.001; return [y, c - w, c + w]; }), 0.03, { core: T(P.trim), edge: T(0xfff4d0) }),
    rod(T(P.light), [[0, -0.05, 0], [0, 0.15, 0]], [0.021, 0.027]), ...[0, 1, 2, 3].map((k) => { const t = 0.16 + k * 0.17, y = 0.14 + t * 0.427, x = 0.03 * Math.sin(t * 2.7) + 0.066 * (1 - t) ** 0.6; return dye(put(new THREE.ConeGeometry(0.022 - k * 0.002, 0.056 - k * 0.006, 4).scale(1, 1, 0.6), x + 0.012, y, 0, 0, 0, -1.05), T(0xfff4d0)); }),
    ring(T(P.dark), 0, 0.03, 0, 0.026, 0.006), ...wrap(T(CORD), 0.1, 0.185, 0.04, 4), put(leaf('leaf', T(P.light), 0.12, 0.035, { curl: 0.5 }), 0.03, 0.12, 0, 0.3, 0, -1.8), ...accent(0, -0.05, 0, 0.72)],
  thornward: ({ T, P, accent }) => {
    const out = [rod(T(P.dark), [[0, -0.04, 0], [0.008, 0.16, 0], [0, 0.36, 0]], [0.026, 0.032]), ...wrap(T(P.trim), 0.0, 0.11, 0.03, 5), ball(T(P.main), 0, 0.44, 0, 0.098, 1, 1, 1, 10),
      ...[0, 1, 2].map((k) => rod(T(k % 2 ? P.light : P.trim), arc(8, (t) => { const a = t * TAU, v = V(Math.cos(a), Math.sin(a), 0).applyEuler(new THREE.Euler(k * 1.05 + 0.4, k * 1.3, 0)).multiplyScalar(0.105); return [v.x, v.y + 0.44, v.z]; }), [0.0135, 0.0135], 5, 16)), ball(T(0xc85f8a), 0.03, 0.365, 0.055, 0.03), ball(T(0xf2a7c4), 0.034, 0.362, 0.078, 0.014)];
    for (const d of [[0, 1, 0], [0.85, 0.5, 0], [-0.85, 0.5, 0], [0, 0.5, 0.85], [0, 0.5, -0.85], [0.95, -0.35, 0.3], [-0.95, -0.35, 0.3], [0.3, 0.1, 0.95], [-0.3, 0.1, -0.95]]) { const L = Math.hypot(...d); out.push(...accent(d[0] / L * 0.125, 0.44 + d[1] / L * 0.125, d[2] / L * 0.125, 0.9, aimAt(d[0], d[1], d[2]))); }
    return out;
  },
  silkspinner: ({ T, P, accent }) => {   // a bobbin of silk, and the spider that spins it crouched over the mouth
    const M = (g) => put(g, 0, 0.225, 0.02, -0.35), dark = T(0x3a3444), R = (h) => 0.034 + 0.044 * Math.cos(clamp(h / 0.13, -1, 1) * PI / 2) ** 0.8;
    return [M(rod(T(P.light), arc(8, (t) => [0, -0.12 + 0.23 * t, 0]), (t) => R(-0.12 + 0.23 * t) - 0.006, 10, 10)), M(rod(T(0xb9aede), arc(48, (t) => { const h = -0.115 + 0.215 * t, a = t * TAU * 6; return [Math.cos(a) * R(h), h, Math.sin(a) * R(h)]; }), [0.0075, 0.0075], 4, 84)),
      M(dye(new THREE.CylinderGeometry(0.056, 0.05, 0.02, 10).translate(0, -0.128, 0), dark)), M(ball(dark, 0, 0.135, 0, 0.058, 1, 0.85, 1.1, 10)), M(ball(T(0x57496e), 0, 0.15, 0.052, 0.036, 1, 0.9, 1)),
      ...[-1, 1].flatMap((s) => [0, 1, 2].map((k) => M(rod(dark, [[s * 0.03, 0.135, 0.01], [s * (0.095 + k * 0.006), 0.17 - k * 0.035, 0.04 - k * 0.04], [s * 0.085, 0.06 - k * 0.035, 0.05 - k * 0.05], [s * 0.066, 0.0 - k * 0.03, 0.04 - k * 0.045]], [0.0125, 0.005], 5, 8)))),
      ...[-1, 1].flatMap((s) => [M(ball(T(0xc77bff), s * 0.015, 0.166, 0.083, 0.0115)), M(ball(T(0xc77bff), s * 0.032, 0.172, 0.068, 0.0085)), M(rod(T(0xf4efff), [[s * 0.012, 0.138, 0.082], [s * 0.014, 0.112, 0.094]], [0.0075, 0.002], 4))]),
      rod(T(P.light), [[0, 0.4, -0.045], [0.02, 0.45, -0.05], [-0.01, 0.471, -0.03]], [0.009, 0.003], 4), rod(dark, [[0, -0.06, -0.01], [0, 0.1, 0.02]], [0.024, 0.028]), ...wrap(T(P.main), -0.03, 0.05, 0.029, 4), ...accent(0, 0.21, 0.098, 0.7)];
  },
  stormtalon: ({ T, P, accent }) => [   // the eagle's talon, struck through with lightning
    blade(arc(9, (t) => { const y = 0.1 + t * 0.508, c = -0.01 + 0.13 * t * t * (1.25 - 0.35 * t), w = 0.05 * (1 - t) ** 0.55 * (0.86 + 0.3 * Math.sin(t * PI)) + 0.001; return [y, c - w * 0.8, c + w]; }), 0.026, { core: T(P.trim), edge: T(0xdcecff), ridge: 0.4 }),
    blade([[0.15, -0.012, 0.0], [0.22, 0.004, 0.014], [0.23, -0.012, 0.0], [0.33, 0.012, 0.022], [0.34, 0.0, 0.01], [0.45, 0.045, 0.046]], 0.034, { core: T(P.light), edge: T(0xfff6c0) }),
    rod(T(P.dark), [[0, -0.05, 0], [0, 0.09, 0]], [0.021, 0.025]), ...wrap(T(0x35507a), -0.03, 0.06, 0.024, 5), ball(T(P.main), 0, -0.052, 0, 0.028), rod(T(P.main), [[-0.1, 0.13, 0], [-0.045, 0.09, 0], [0.045, 0.09, 0], [0.1, 0.13, 0]], (t) => 0.022 - 0.024 * Math.abs(t - 0.5), 6),
    ...accent(-0.1, 0.075, 0, 0.95, [0, 0, 2.5]), ...accent(0.1, 0.075, 0, 0.95, [0, 0, -2.5])],
  shadetooth: ({ T, P, accent }) => [   // a badger's fang in a jaw of bone
    blade(arc(8, (t) => { const y = 0.11 + t * 0.339, c = 0.075 * Math.sin(t * 2.4) - 0.03 * t, w = 0.056 * (1 - t) ** 0.6 + 0.001; return [y, c - w, c + w]; }), 0.03, { core: T(P.light), edge: T(0xfffbea) }),
    rod(T(P.dark), [[0, -0.06, 0], [0, 0.1, 0]], [0.022, 0.028]), ...wrap(T(P.trim), -0.035, 0.05, 0.026, 5), ball(T(P.light), 0, -0.064, 0, 0.03, 1, 0.8, 1),
    rod(T(P.light), [[-0.095, 0.17, 0.01], [-0.06, 0.1, 0], [0, 0.088, 0], [0.06, 0.1, 0], [0.095, 0.17, 0.01]], (t) => 0.008 + 0.018 * Math.sin(t * PI), 6), ...accent(0, 0.12, 0.036, 0.85), ...accent(0, 0.12, -0.036, 0.85)],
  acornSling: ({ T }) => [   // a forked twig with the bark still on, a leaf where it was cut
    rod(T(WOOD), [[0, 0, 0], [0.004, 0.12, 0], [0, 0.24, 0]], [0.029, 0.025]), ...[-1, 1].map((s) => rod(T(WOOD), [[0, 0.22, 0], [s * 0.055, 0.27, 0], [s * 0.1, 0.33, 0], [s * 0.111, 0.392, 0]], [0.022, 0.014], 6)),
    ...[-1, 1].map((s) => ring(T(CORD), s * 0.111, 0.375, 0, 0.017, 0.006, PI / 2)), ...wrap(T(0x9a4a34), 0.02, 0.11, 0.029, 4), ball(T(PALEWOOD), 0, 0.002, 0, 0.026, 1, 0.4, 1), put(leaf('leaf', T(LEAFG), 0.085, 0.045), 0.015, 0.2, 0.015, 0.5, 0, -1.2)],
  twigBow: ({ T }) => {   // a real recurve: two limbs swept from a wrapped middle, the tips curling away (its string is actors.js's)
    const a = 0.2, rz = PI / 2 - 0.55, at = (q, k = 1) => [a * k * Math.cos(rz + q), 0.28 + a * k * Math.sin(rz + q), 0], end = PI * 1.15;
    return [rod(T(WOOD), [at(-0.16, 1.14), at(0), at(0.5, 1.0), at(1.15, 0.97), at(end / 2, 0.93), at(end - 1.15, 0.97), at(end - 0.5, 1.0), at(end), at(end + 0.16, 1.14)], (t) => 0.011 + 0.015 * Math.sin(t * PI) ** 1.5, 7, 26),
      ...[-0.18, -0.09, 0, 0.09, 0.18].map((q) => { const p = at(end / 2 + q, 0.937); return ring(T(Math.round(q * 11) % 2 ? 0x9a4a34 : 0xb05a3e), p[0], p[1], 0, 0.025, 0.009, PI / 2, 0, rz + end / 2 + q, TAU, 8); }),
      ...[0, end].map((q) => { const p = at(q); return ring(T(CORD), p[0], p[1], 0, 0.014, 0.007, PI / 2, 0, rz + q, TAU, 7); }), put(leaf('leaf', T(LEAFG), 0.1, 0.045), ...at(0.75, 1.05), 0, 0, 0.6), put(leaf('leaf', T(0x7aae3c), 0.085, 0.04), ...at(end - 0.75, 1.05), 0, 0, 2.3)];
  },
  pineconeLobber: ({ T }) => [   // a hollow log cannon, bark outside, a cone ready in the mouth
    dye(put(new THREE.CylinderGeometry(0.078, 0.062, 0.29, 11, 1, true), 0, 0.2, 0.02, -0.35), (x, y, z, i) => T(i % 2 ? 0x7a552e : 0x644422)), dye(put(new THREE.CylinderGeometry(0.056, 0.05, 0.28, 11, 1, true).scale(-1, 1, 1), 0, 0.2, 0.02, -0.35), T(0x2c1c0e)),
    ring(T(PALEWOOD), 0, 0.336, -0.03, 0.067, 0.014, PI / 2 - 0.35), ring(T(GOLD), 0, 0.27, -0.006, 0.076, 0.009, PI / 2 - 0.35), ring(T(GOLD), 0, 0.12, 0.049, 0.069, 0.009, PI / 2 - 0.35), ball(T(0x644422), 0, 0.064, 0.069, 0.06, 1, 0.5, 1),
    rod(T(WOOD), [[0, -0.03, -0.02], [0, 0.1, 0.03]], [0.022, 0.028]), ...pinecone(T, 0.072).map((g) => put(g, 0, 0.362, -0.04, -0.35)), put(leaf('leaf', T(LEAFG), 0.1, 0.05), 0.06, 0.22, 0.03, 0.2, 0, -0.9)],
  boomerang: ({ T }) => {   // two carved wings in one bend, a painted band on each
    const path = [[-0.265, 0.45, 0], [-0.16, 0.31, 0], [-0.07, 0.17, 0], [0, 0.1, 0], [0.07, 0.17, 0], [0.16, 0.31, 0], [0.265, 0.45, 0]], g = rod(T(0xb07a3c), path, (t) => 0.034 + 0.03 * Math.sin(t * PI) - 0.012 * (Math.abs(t - 0.5) > 0.46 ? 1 : 0), 7, 60);
    g.scale(1, 1, 0.5); g.computeVertexNormals(); dye(g, (x, y, z, i) => { const d = 0.265 * Math.min(1, Math.abs(Math.floor(i / 7) / 30 - 1)); return T(d > 0.225 ? 0xe8c88a : d > 0.2 ? 0xb8402e : d > 0.175 ? 0xf2dca4 : d > 0.15 ? 0x2f7a5a : d > 0.13 ? 0xf2dca4 : d > 0.03 ? 0xa56f35 : 0x6a401c); });
    return [g, ...wrap(T(CORD), 0.055, 0.09, 0.03, 0), ring(T(CORD), 0, 0.11, 0, 0.044, 0.01, 0.0, PI / 2), ball(T(LEAFG), 0, 0.12, 0.03, 0.02, 1, 1, 0.5)];
  },
};
const BOW = { a: 0.2, rz: PI / 2 - 0.55, end: PI * 1.15 }, bowAt = (q, k = 1) => [BOW.a * k * Math.cos(BOW.rz + q), 0.28 + BOW.a * k * Math.sin(BOW.rz + q), 0];
const bowLimbs = (c, fat = 1) => rod(c, [bowAt(-0.2, 1.2), bowAt(0), bowAt(0.5), bowAt(1.15, 0.97), bowAt(BOW.end / 2, 0.93), bowAt(BOW.end - 1.15, 0.97), bowAt(BOW.end - 0.5), bowAt(BOW.end), bowAt(BOW.end + 0.2, 1.2)], (t) => (0.011 + 0.017 * Math.sin(t * PI) ** 1.5) * fat, 7, 26);
const bowGrip = (T, a, b) => [-0.18, -0.09, 0, 0.09, 0.18].map((q, i) => { const p = bowAt(BOW.end / 2 + q, 0.937); return ring(T(i % 2 ? a : b), p[0], p[1], 0, 0.027, 0.009, PI / 2, 0, BOW.rz + BOW.end / 2 + q, TAU, 8); });
Object.assign(W, {
  amberFang: ({ T }) => [   // a blade of clear amber with a fly's worth of gold in it, in a leaf-bronze hilt
    blade([[0.1, -0.034, 0.034], [0.17, -0.043, 0.043], [0.3, -0.031, 0.034], [0.42, -0.038, 0.044], [0.52, -0.022, 0.036], [0.6, 0.012, 0.014]], 0.024, { core: T(0xf0951e), edge: T(0xffe08a) }),
    blade([[0.13, -0.007, 0.007], [0.42, -0.004, 0.012], [0.5, 0.008, 0.01]], 0.031, { core: T(0xffc84a), edge: T(0xfff0b0) }), rod(T(0x5a3a20), [[0, -0.055, 0], [0, 0.09, 0]], [0.021, 0.025]), ...wrap(T(0x7d5230), -0.03, 0.06, 0.024, 5), ball(T(0xf0951e), 0, -0.06, 0, 0.03),
    ...[-1, 1].flatMap((s) => [put(leaf('leaf', T(0xb98a3c), 0.13, 0.062, { curl: 0.35, tip: T(0xf0cf78) }), s * 0.012, 0.085, 0, 0, 0, s * -1.15), put(leaf('leaf', T(0x9a7030), 0.085, 0.05, { curl: 0.3, tip: T(0xe0b860) }), s * 0.012, 0.09, 0.006, 0, 0, s * -0.55)]), ball(T(0xb98a3c), 0, 0.09, 0, 0.032, 1, 0.8, 0.9)],
  thistleBow: ({ T }) => [   // green horn limbs, a thistle in flower at each tip
    bowLimbs(T(0x5a8a4a)), ...bowGrip(T, 0x6a3f8a, 0x8a5ab0), ...[0.45, 0.95, BOW.end - 0.95, BOW.end - 0.45].map((q, i) => { const p = bowAt(q, 1.06); return put(new THREE.ConeGeometry(0.009, 0.05, 4), 0, 0, 0) && dye(put(new THREE.ConeGeometry(0.009, 0.05, 4), p[0], p[1], 0, 0, 0, BOW.rz + q - PI / 2), T(0xe0dca0)); }),
    ...[-0.2, BOW.end + 0.2].flatMap((q) => { const p = bowAt(q, 1.24), d = BOW.rz + q - PI / 2; return [ball(T(0x3f6a34), p[0], p[1], 0, 0.022), ...[-0.7, -0.35, 0, 0.35, 0.7].map((k) => dye(put(new THREE.ConeGeometry(0.011, 0.06, 4).translate(0, 0.036, 0), p[0], p[1], 0, 0, 0, d + k), T(k ? 0xb06ad8 : 0xd49af0)))]; })],
  geodeMaul: ({ T }) => {   // a split geode on a stone haft: dull rock outside, a violet cave within
    const rock = put(new THREE.IcosahedronGeometry(0.135, 1), 0, 0.525, 0), p = rock.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.9 + 0.2 * hash(Math.round(p.getX(i) * 90) + 7 * Math.round(p.getY(i) * 90) + 13 * Math.round(p.getZ(i) * 90)); p.setXYZ(i, p.getX(i) * k * 1.12, 0.525 + (p.getY(i) - 0.525) * k * 0.88, p.getZ(i) * k); } rock.computeVertexNormals();
    return [dye(rock, (x, y) => mix(T(0x6a6472), T(0x9a94a0), clamp((y - 0.42) * 5))), rod(T(0x4a3a2c), [[0, -0.03, 0], [0.004, 0.2, 0], [0, 0.44, 0]], [0.028, 0.034]), ...wrap(T(0x6a4a9a), 0.0, 0.11, 0.032, 5), ball(T(0x9a94a0), 0, -0.035, 0, 0.036),
      ...[-1, 1].flatMap((s) => [dye(put(new THREE.CylinderGeometry(0.082, 0.098, 0.03, 9), s * 0.128, 0.525, 0, 0, 0, s * -PI / 2), T(0xe8dcf4)), ...Array.from({ length: 7 }, (_, i) => { const a = i / 6 * TAU, r = i === 6 ? 0 : 0.045, L = i === 6 ? 0.115 : 0.07 + 0.025 * hash(i); return dye(put(new THREE.ConeGeometry(0.023, L, 5).translate(0, L / 2, 0), s * 0.135, 0.525 + Math.cos(a) * r, Math.sin(a) * r, i === 6 ? 0 : -Math.sin(a) * 0.0, 0, s * -PI / 2 + (i === 6 ? 0 : s * Math.cos(a) * 0.4)), (x) => mix(T(0x7a3fc8), T(0xe4b8ff), clamp((Math.abs(x) - 0.135) * 11))); })]),
      ring(T(0xc9a24a), 0.052, 0.525, 0, 0.128, 0.013, 0, PI / 2), ring(T(0xc9a24a), -0.052, 0.525, 0, 0.128, 0.013, 0, PI / 2)];
  },
  emberThorn: ({ T }) => [   // a shard of cooling coal, still bright in the cracks
    blade([[0.08, -0.03, 0.03], [0.14, -0.05, 0.036], [0.2, -0.034, 0.04], [0.28, -0.044, 0.03], [0.36, -0.02, 0.034], [0.44, -0.014, 0.018], [0.5, 0.004, 0.006]], 0.024, { core: T(0x3a2622), edge: T(0xff8a2e) }),
    blade([[0.11, -0.012, -0.002], [0.2, 0.0, 0.012], [0.27, -0.016, -0.004], [0.36, 0.002, 0.01], [0.42, -0.002, 0.0]], 0.03, { core: T(0xffb23e), edge: T(0xff5a1e) }), rod(T(0x2c1a18), [[0, -0.055, 0], [0, 0.08, 0]], [0.021, 0.025]), ...wrap(T(0x8a3a24), -0.03, 0.05, 0.024, 4), ball(T(0xff7a26), 0, -0.06, 0, 0.026),
    ...[-1, 1].map((s) => rod(T(0x4a302a), [[0, 0.075, 0], [s * 0.05, 0.08, 0], [s * 0.085, 0.125, 0]], [0.021, 0.004], 6))],
  duskBow: ({ T, P }) => [   // a moth's bow: violet limbs winged at the middle, cold light down the back
    bowLimbs(T(P.main), 1.05), ...bowGrip(T, P.dark, P.trim), ...[0.5, 0.85, 1.2, BOW.end - 1.2, BOW.end - 0.85, BOW.end - 0.5].map((q, i) => { const p = bowAt(q, 1.05), m = i < 3 ? i : 5 - i; return put(leaf('leaf', T(P.trim), 0.07 + m * 0.024, 0.05 + m * 0.012, { tip: T(P.light), rib: T(P.light), curl: 0.15 }), p[0], p[1], 0, 0, 0, BOW.rz + q - PI / 2 + (i < 3 ? 0.5 : -0.5)); }),
    ...[-0.2, BOW.end + 0.2].map((q) => { const p = bowAt(q, 1.24); return dye(put(new THREE.OctahedronGeometry(0.024, 0).scale(0.7, 1.5, 0.7), p[0], p[1], 0, 0, 0, BOW.rz + q - PI / 2), T(P.accent)); })],
});
const aimAt = (dx, dy, dz) => { const L = Math.hypot(dx, dy, dz) || 1e-6; return [Math.asin(clamp(dz / L, -1, 1)), 0, Math.atan2(-dx / L, dy / L)]; };
const JEWEL = { twigSword: [0, 0.1, 0.03], thornDagger: [0, 0.085, 0.026], acornMace: [0, 0.33, 0.036], pineconeFlail: [0, 0.29, 0.034], oakCrusher: [0, 0.4, 0.042], moonpiercer: [0, 0.092, 0.034], rootpiercer: [0, 0.36, 0.036], shadepiercer: [0, 0.37, 0.03], bogtooth: [0, 0.09, 0.028], thornward: [0, 0.3, 0.036], silkspinner: [0, 0.095, 0.05], stormtalon: [0, 0.095, 0.03], shadetooth: [0, 0.045, 0.03], acornSling: [0, 0.225, 0.03], twigBow: null, thistleBow: null, duskBow: null, amberFang: [0, 0.09, 0.034], geodeMaul: [0, 0.36, 0.038], emberThorn: [0, 0.075, 0.03], pineconeLobber: [0, 0.16, 0.105], boomerang: [0, 0.075, 0.03] };
export const hasWeapon = (arch) => !!W[arch];
export function weaponParts(arch, ctx, rarity = null) {
  const out = W[arch](ctx);
  if (rarity !== null) { let j = JEWEL[arch]; if (!j) { const q = PI / 2 - 0.55 + PI * 0.575; j = [0.19 * Math.cos(q), 0.28 + 0.19 * Math.sin(q), 0.028]; } out.push(...gem(rarity, j[0], j[1], j[2], 1.05)); }
  // the far end is the archetype's own, to the millimetre
  let hi = -1; for (const g of out) { g.computeBoundingBox(); hi = Math.max(hi, g.boundingBox.max.y); }
  const k = TIP[arch] / hi; if (Math.abs(k - 1) > 1e-4) for (const g of out) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setY(i, p.getY(i) * k); }
  return out;
}

// ---- the body, measured -----------------------------------------------------------------------------------------
const NA = 48, NY = 26, Y0 = 0.1, Y1 = 0.94, axisZ = trunkAxisZ, fits = new Map();
export function bodyFit(trunk, key) {
  if (fits.has(key)) return fits.get(key);
  const p = trunk.geometry.attributes.position, ix = trunk.geometry.index, n = ix ? ix.count : p.count, R = new Float32Array(NA * NY), g = (i) => { const k = ix ? ix.getX(i) : i; return [p.getX(k), p.getY(k), p.getZ(k)]; };
  const step = (Y1 - Y0) / (NY - 1);
  for (let t = 0; t < n; t += 3) {
    const v = [g(t), g(t + 1), g(t + 2)], lo = Math.min(v[0][1], v[1][1], v[2][1]), hi = Math.max(v[0][1], v[1][1], v[2][1]);
    for (let r = Math.max(0, Math.ceil((lo - Y0) / step)); r < NY && Y0 + r * step <= hi; r++) {
      const y = Y0 + r * step, zc = axisZ(y), s = [];
      for (let e = 0; e < 3; e++) { const a = v[e], b = v[(e + 1) % 3]; if ((a[1] <= y) !== (b[1] <= y)) { const k = (y - a[1]) / (b[1] - a[1]); s.push([lerp(a[0], b[0], k), lerp(a[2], b[2], k) - zc]); } }
      if (s.length < 2) continue;
      for (let q = 0; q <= 4; q++) { const x = lerp(s[0][0], s[1][0], q / 4), z = lerp(s[0][1], s[1][1], q / 4), A = Math.round(((Math.atan2(x, z) + TAU) % TAU) / TAU * NA) % NA; R[r * NA + A] = Math.max(R[r * NA + A], Math.hypot(x, z)); }
    }
  }
  for (let r = 0; r < NY; r++) for (let k = 0; k < NA * 2; k++) { const i = r * NA + k % NA; if (!R[i]) R[i] = R[r * NA + (k + NA - 1) % NA] || (r ? R[i - NA] : 0); }
  const skin = (y, a) => {   // the skin's distance from the axis, a = 0 at the chest, + toward the right paw
    const u = clamp((y - Y0) / step, 0, NY - 1.001), v = ((a % TAU + TAU) % TAU) / TAU * NA, i = Math.floor(u), j = Math.floor(v), f = u - i, h = v - j, S = (q, w) => R[q * NA + w % NA];
    return lerp(lerp(S(i, j), S(i, j + 1), h), lerp(S(i + 1, j), S(i + 1, j + 1), h), f);
  };
  const at = (y, a) => skin(wornY(y), a);
  const point = (h, a, gap = 0) => { const y = wornY(h), r = skin(y, a) + gap; return V(Math.sin(a) * r, y, axisZ(y) + Math.cos(a) * r); };
  const normal = (y, a) => { const e = 0.03, A = point(y, a + e).sub(point(y, a - e)), B = point(y + e, a).sub(point(y - e, a)); return B.cross(A).normalize().multiplyScalar(-1); };
  const F = { at, skin, point, k: at(0.42, PI / 2) / 0.356, normal: (y, a) => { const q = normal(y, a); return q.dot(V(Math.sin(a), 0, Math.cos(a))) < 0 ? q.multiplyScalar(-1) : q; } };
  fits.set(key, F); return F;
}
// a garment: a shell from bot(a) to top(a), `gap` off the skin, with a turned edge; c(a, t, y) paints it
function shell(F, { top, bot, gap = 0.016, thick = 0.014, c, a0 = -PI, a1 = PI, nu = 40, nv = 8, lip = null }) {
  const pos = [], cs = [], idx = [], closed = a1 - a0 > TAU - 1e-6, K = new THREE.Color(), fn = (v, ...q) => typeof v === 'function' ? v(...q) : v, rows = [];
  for (let i = 0; i <= nu; i++) {
    const a = lerp(a0, a1, i / nu), yt = fn(top, a), yb = fn(bot, a), line = [];
    line.push([yt, fn(gap, a, 1) - thick - 0.012, 1.02]); for (let j = nv; j >= 0; j--) line.push([lerp(yb, yt, j / nv), fn(gap, a, j / nv), j / nv]); line.push([yb, fn(gap, a, 0) - thick - 0.012, -0.02]);
    for (const [y, g, t] of line) { const p = F.point(y, a, g); pos.push(p.x, p.y, p.z); K.set(t > 1 || t < 0 ? shade(fn(c, a, clamp(t), y), 0.62) : lip && (t >= 1 || t <= 0) ? lip : fn(c, a, t, y)); cs.push(K.r, K.g, K.b); }
    rows.push(line.length);
  }
  const m = rows[0]; for (let i = 0; i < nu; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  if (!closed) for (const i of [0, nu]) for (let j = 1; j < m - 2; j++) { /* the open edges are thin enough to be seen as one line */ }
  const g = geo(pos, idx); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
  if (closed) { const q = g.attributes.normal; for (let j = 0; j < m; j++) { const a = j, b = nu * m + j, x = q.getX(a) + q.getX(b), y = q.getY(a) + q.getY(b), z = q.getZ(a) + q.getZ(b), l = Math.hypot(x, y, z) || 1; q.setXYZ(a, x / l, y / l, z / l); q.setXYZ(b, x / l, y / l, z / l); } }
  return g;
}
// a strap or a belt: a flat band round the body along y(a)
const band = (F, y, h, c, { gap = 0.03, a0 = -PI, a1 = PI, nu = 32 } = {}) => shell(F, { top: (a) => (typeof y === 'function' ? y(a) : y) + h / 2, bot: (a) => (typeof y === 'function' ? y(a) : y) - h / 2, gap, c, a0, a1, nu, nv: 2 });
// something flat laid ON the body, its root up and its tip hanging: leaves, scales, feathers, plates
function lay(F, g, y, a, { gap = 0.02, tilt = 0.12, roll = 0, down = true } = {}) {   // (as wide as the body it lies on, so a row always closes)
  g.scale(F.k, 1, 1);
  const p = F.point(y, a, gap), n = F.normal(y, a), up = V(0, down ? -1 : 1, 0).addScaledVector(n, down ? n.y : -n.y).normalize().addScaledVector(n, tilt).normalize(), x = up.clone().cross(n).normalize(), z = x.clone().cross(up);
  return g.applyMatrix4(new THREE.Matrix4().makeRotationZ(roll)).applyMatrix4(new THREE.Matrix4().makeBasis(x, up, z).setPosition(p));
}
const row = (F, n, y, make, opt = {}) => Array.from({ length: n }, (_, i) => { const a0 = opt.a0 ?? -PI, a1 = opt.a1 ?? PI, a = lerp(a0, a1, (i + (opt.half ? 0.5 : 0)) / (opt.a1 !== undefined ? n - 1 : n)); return lay(F, make(i, a), typeof y === 'function' ? y(a) : y, a, opt); });
// where a vest is cut: open at the neck in front, high behind it, short over the tail
const NECK_Y = (a) => 0.735 + 0.03 * near(a, PI, 1.6) - 0.05 * near(a, 0, 0.7), HEM_Y = (a) => 0.215 + 0.2 * near(a, PI, 0.95) + 0.05 * near(a, PI / 2, 0.7) + 0.05 * near(a, -PI / 2, 0.7);
const buckle = (F, y, T, s = 1) => { const p = F.point(y, 0, 0.045); return [ring(T(GOLD), p.x, p.y, p.z, 0.034 * s, 0.0095 * s, -0.1, 0, PI / 4, TAU, 4), ball(T(0xf2d27a), p.x, p.y, p.z, 0.012 * s)]; };
const grain = (T, a, b, f = 9, s = 0) => (x, t, y) => mix(T(a), T(b), clamp(0.5 + 0.5 * Math.sin(x * f + s + 1.3 * Math.sin(y * 17 + x * 3))));

const B = {
  mossCloak: ({ T, F }) => [   // a capelet of leaves, four deep, an acorn at the throat
    shell(F, { a0: PI - 2.25, a1: PI + 2.25, top: NECK_Y, bot: (a) => HEM_Y(a) + 0.03, gap: 0.014, c: T(0x3f6a28) }),
    ...[[0.33, 9, 0x4f8a32, 0.2], [0.45, 11, 0x639f3a, 0.19], [0.57, 11, 0x7ab545, 0.18], [0.69, 11, 0x93c853, 0.15]].flatMap(([y, n, c, L], r) => Array.from({ length: n }, (_, i) => { const span = 2.3 - r * 0.06, a = PI + lerp(-span, span, (i + (r % 2) * 0.3) / (n - 1 + (r % 2) * 0.6)); if (y < 0.5 && Math.abs(a - PI) < 0.45) return null; return lay(F, leaf('leaf', T(i % 3 ? c : shade(c, 0.86)), L, 0.17, { curl: -0.18, tip: T(0xc7dc7a) }), y + 0.04, a, { gap: 0.03 + r * 0.006, tilt: 0.2, roll: (hash(i + r * 9) - 0.5) * 0.3 }); }).filter(Boolean)),
    band(F, (a) => 0.735 - 0.06 * near(a, 0, 0.8), 0.045, T(0x4d6b2a), { gap: 0.036 }), ...acorn(T, ...F.point(0.655, 0, 0.055).toArray(), 0.04)],
  barkVest: ({ T, F }) => [   // slabs of bark sewn edge to edge over linen, a belt to hold them
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: T(0xd8c69a) }),
    ...[-1, 1].flatMap((s) => [0.42, 1.02, 1.62, 2.2].map((m, i) => shell(F, { a0: s > 0 ? m - 0.27 : -m - 0.27, a1: s > 0 ? m + 0.27 : -m + 0.27, nu: 6, nv: 7, gap: (a, t) => 0.03 + 0.01 * hash(i + s * 3 + Math.round(t * 7)), top: (a) => NECK_Y(a) - 0.03 - 0.03 * hash(i + s), bot: (a) => HEM_Y(a) + 0.02 * hash(i * 3 + s), c: grain(T, 0x6f4a26, 0x9a7040, 26, i * 2) }))),
    shell(F, { a0: PI - 0.62, a1: PI + 0.62, nu: 14, nv: 7, gap: (a, t) => 0.034 + 0.01 * Math.abs(Math.sin(a * 6)), top: (a) => NECK_Y(a) - 0.02, bot: (a) => HEM_Y(a) + 0.02, c: grain(T, 0x7a5230, 0xa87c48, 22, 1), lip: T(0x553619) }),
    ...[0.66, 0.59, 0.52].flatMap((y) => [-1, 1].map((q) => rod(T(CORD), [F.point(y, PI - 0.7 * q, 0.044).toArray(), F.point(y - 0.012, PI - 0.5 * q, 0.052).toArray()], [0.009, 0.009], 5))),
    ...[0.62, 0.52, 0.42].flatMap((y) => { const p = F.point(y, -0.14, 0.03), q = F.point(y - 0.045, 0.14, 0.03), r = F.point(y, 0.14, 0.03), w = F.point(y - 0.045, -0.14, 0.03); return [rod(T(CORD), [p.toArray(), q.toArray()], [0.008, 0.008], 4), rod(T(CORD), [r.toArray(), w.toArray()], [0.008, 0.008], 4)]; }),
    band(F, (a) => 0.335 + 0.1 * near(a, PI, 1), 0.055, T(0x5a3620), { gap: 0.044 }), ...buckle(F, 0.335, T, 1.1)],
  nutshellPlate: ({ T, F }) => [   // half a walnut for a breastplate, its ribs running down, strapped over a quilted coat
    shell(F, { top: NECK_Y, bot: (a) => HEM_Y(a) - 0.01, gap: 0.013, c: (a, t, y) => mix(T(0xa8623a), T(0x8a4c2c), (Math.floor(a * 5) + Math.floor(y * 16)) % 2 ? 1 : 0.2) }),
    shell(F, { a0: -1.15, a1: 1.15, nu: 30, nv: 9, top: (a) => 0.7 - 0.1 * (a / 1.15) ** 4, bot: (a) => 0.27 + 0.14 * (Math.abs(a) / 1.15) ** 3, gap: (a, t) => 0.024 + 0.034 * Math.sqrt(clamp(1 - (a / 1.17) ** 2)) + 0.008 * Math.cos(a * 15 + 2 * Math.sin(t * 5)) - (Math.abs(a) < 0.05 ? 0.012 : 0), c: (a, t) => mix(T(0x8f6431), T(0xdcb273), clamp(0.5 + 0.5 * Math.cos(a * 15 + 2 * Math.sin(t * 5)))) , lip: T(0x6a4420) }),
    shell(F, { a0: PI - 1.3, a1: PI + 1.3, nu: 34, nv: 8, top: (a) => 0.75 - 0.05 * (Math.abs(a - PI) / 1.3) ** 4, bot: (a) => 0.42 + 0.05 * (Math.abs(a - PI) / 1.3) ** 2, gap: (a, t) => 0.026 + 0.03 * Math.sqrt(clamp(1 - ((a - PI) / 1.32) ** 2)) + 0.009 * Math.cos((a - PI) * 15 + 2 * Math.sin(t * 5)), c: (a, t) => mix(T(0x8f6431), T(0xdcb273), clamp(0.5 + 0.5 * Math.cos((a - PI) * 15 + 2 * Math.sin(t * 5)))), lip: T(0x6a4420) }),
    band(F, 0.4, 0.045, T(0x4e2f1a), { gap: 0.03, a0: 1.05, a1: TAU - 1.05 }), ...[-1, 1].map((s) => ball(T(GOLD), ...F.point(0.4, s * 1.12, 0.045).toArray(), 0.017))],
  oakenPlate: ({ T, P, F, accent }) => [   // a carved breastplate with the oak on it, skirts of oak leaf
    shell(F, { top: NECK_Y, bot: (a) => HEM_Y(a) + 0.03, gap: 0.014, c: T(0x3f5a2c) }),
    ...row(F, 13, (a) => HEM_Y(a) + 0.09, (i) => leaf('oak', T(i % 2 ? 0x6fa23c : 0x5a8a34), 0.17, 0.13, { curl: -0.12, tip: T(0xa8c860) }), { gap: 0.026, tilt: 0.16, half: true }),
    shell(F, { a0: -1.3, a1: 1.3, nu: 28, nv: 8, top: (a) => 0.7 - 0.06 * (a / 1.3) ** 4 - 0.03 * near(a, 0, 0.4), bot: (a) => 0.31 + 0.09 * Math.abs(a / 1.3), gap: (a) => 0.036 + 0.02 * near(a, 0, 0.22), c: grain(T, P.main, P.light, 7), lip: T(GOLD) }),
    shell(F, { a0: PI - 1.2, a1: PI + 1.2, nu: 20, nv: 5, top: 0.74, bot: 0.46, gap: 0.034, c: grain(T, P.main, P.light, 7, 2), lip: T(GOLD) }),
    ...[-1, 0, 1].map((k) => lay(F, leaf('oak', T(0xe6c25a), 0.21, 0.15, { curl: -0.05, rib: T(0x9a7424) }), 0.715, PI + k * 0.62, { gap: 0.05 - Math.abs(k) * 0.004, tilt: 0.02, roll: k * 0.35 })),
    lay(F, leaf('oak', T(0xe6c25a), 0.2, 0.15, { curl: -0.05, rib: T(0x9a7424) }), 0.635, 0, { gap: 0.066, tilt: 0.0 }), ...accent(...F.point(0.425, 0, 0.085).toArray(), 1.0), band(F, (a) => 0.33 + 0.09 * near(a, PI, 1), 0.04, T(P.dark), { gap: 0.05 })],
  moonscaleMantle: ({ T, P, F, accent }) => [   // moonlit scales, every row laid over the last, under a crescent collar
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: T(P.dark) }),
    ...[0.31, 0.425, 0.54, 0.655].flatMap((y, r) => row(F, 13, (a) => Math.max(y + 0.05, HEM_Y(a) + 0.07 + r * 0.06), (i) => leaf('scale', T(mix(P.main, P.light, r / 4 + 0.12 * hash(i + r * 7))), 0.155 - r * 0.012, 0.18 - r * 0.006, { curl: -0.1, dish: 0.22, tip: T(0xf2faff), rib: T(P.main) }), { gap: 0.022 + r * 0.002, tilt: 0.14, half: r % 2 })),
    band(F, (a) => 0.722 + 0.03 * near(a, PI, 1.4) - 0.035 * near(a, 0, 0.7), 0.075, T(0x4a5aa8), { gap: 0.044 }), ...accent(...F.point(0.62, 0, 0.075).toArray(), 1.7, [-0.2, 0, PI]), ball(T(0xffffff), ...F.point(0.645, 0, 0.075).toArray(), 0.02), band(F, (a) => 0.31 + 0.12 * near(a, PI, 1), 0.042, T(0x4a5aa8), { gap: 0.046 })],
  rootscaleMantle: ({ T, P, F, accent }) => [   // the heart's own roots, grown round the wearer, the glow between them
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: (a, t, y) => mix(T(0x3a1a10), T(0xff7a22), clamp(1.25 * Math.sin(a * 5.5 + 2 * Math.sin(y * 11)) ** 4)) }),
    ...Array.from({ length: 11 }, (_, i) => { const a = -PI + (i + 0.5) / 11 * TAU, w = i % 2 ? 0.35 : -0.35; return rod(T(i % 3 ? 0xa3835a : 0x7d6040), arc(6, (t) => { const q = a + w * Math.sin(t * PI) + 0.12 * Math.sin(t * 9 + i), y = lerp(NECK_Y(q) + 0.005, HEM_Y(q) + 0.01, t); return F.point(y, q, 0.022).toArray(); }), (t) => 0.026 - 0.013 * t, 6, 14); }),
    ...[-1, 1].flatMap((s) => [0.62, 0.54, 0.46].map((y, i) => rod(T(0xb8976a), arc(5, (t) => F.point(y - 0.05 * Math.sin(t * PI) + 0.02 * t, s * (0.09 + t * 1.15), 0.036 + 0.008 * Math.sin(t * PI)).toArray()), (t) => 0.019 * (1 - t) + 0.006, 6, 9))),
    ...accent(...F.point(0.55, 0, 0.034).toArray(), 1.5, [-0.1, 0, 0]), ...[-1, 1].flatMap((s) => [...accent(...F.point(0.4, s * 0.35, 0.026).toArray(), 0.8, [0, s * 0.3, s * 0.4]), ...accent(...F.point(0.58, s * 0.62, 0.024).toArray(), 0.8, [0, s * 0.6, s * -0.7])]), band(F, NECK_Y, 0.05, T(0x7d6040), { gap: 0.036 }), ...[0.67, 0.585, 0.5].flatMap((y, i) => accent(...F.point(y, PI, 0.036).toArray(), 1.25 - i * 0.2, [0.1, PI, 0])), ...[-1, 1].flatMap((s) => [0.65, 0.56].map((y) => rod(T(0xb8976a), arc(4, (t) => F.point(y - 0.05 * Math.sin(t * PI), PI + s * (0.1 + t * 0.95), 0.036).toArray()), (t) => 0.018 * (1 - t) + 0.006, 6, 8)))],
  shadescaleMantle: ({ T, P, F, accent }) => [   // night in plates: black steel leaves edged in cold light, a high collar
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: T(P.dark) }),
    ...[0.31, 0.42].flatMap((y, r) => row(F, 11, (a) => Math.max(y + 0.05, HEM_Y(a) + 0.08 + r * 0.07), () => leaf('leaf', T(r ? P.main : P.trim), 0.2, 0.17, { curl: -0.1, dish: 0.35, tip: T(P.light), rib: T(P.light) }), { gap: 0.028 + r * 0.006, tilt: 0.15, half: r % 2 })),
    shell(F, { a0: -1.25, a1: 1.25, nu: 26, nv: 7, top: (a) => 0.7 - 0.05 * (a / 1.25) ** 4, bot: (a) => 0.4 + 0.12 * Math.abs(a / 1.25) ** 1.2, gap: (a) => 0.04 + 0.03 * near(a, 0, 0.3), c: (a, t) => mix(T(P.main), T(P.dark), Math.abs(Math.sin(a * 2.5 + t))), lip: T(P.light) }),
    shell(F, { a0: PI - 1.2, a1: PI + 1.2, nu: 18, nv: 4, top: 0.745, bot: 0.5, gap: 0.036, c: T(P.main), lip: T(P.light) }), ...accent(...F.point(0.565, 0, 0.082).toArray(), 1.25),
    ...Array.from({ length: 7 }, (_, i) => { const a = PI + (i - 3) * 0.42; return lay(F, leaf('leaf', T(P.main), 0.17 - 0.012 * Math.abs(i - 3), 0.13, { curl: -0.25, tip: T(P.light), rib: T(P.light) }), 0.72, a, { gap: 0.05, tilt: 0.55, down: false }); })],
  wallowhide: ({ T, P, F, accent }) => [   // a bog-hide jerkin: lumpy, laced with reed, lily pads at the shoulder
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: (a, t) => 0.024 + 0.008 * Math.sin(a * 6 + t * 9), c: (a, t, y) => mix(T(P.light), T(P.main), clamp(0.35 + 0.5 * Math.sin(a * 4 + 2 * Math.sin(y * 14)))) }),
    shell(F, { a0: -0.42, a1: 0.42, nu: 8, nv: 7, top: (a) => NECK_Y(a) - 0.01, bot: (a) => HEM_Y(a) + 0.01, gap: 0.036, c: (a, t) => mix(T(P.trim), T(0xb5a06a), Math.abs(Math.sin(t * 16)) ** 3) }),
    ...[-1, 1].flatMap((s) => [[0.63, 0.75], [0.5, 1.0], [0.4, 0.65], [0.57, 1.45], [0.36, 1.35], [0.62, 2.1], [0.5, 2.3]].flatMap(([y, a], i) => accent(...F.point(y, s * a, 0.032).toArray(), 0.65 + 0.4 * hash(i + s)))),
    ...[-1, 1].flatMap((s) => [0, 1].map((k) => lay(F, leaf('scale', T(k ? 0x5f8f38 : 0x79ad48), 0.2, 0.2, { curl: -0.15, dish: 0.12 }), 0.74 - k * 0.035, s * (1.2 + k * 0.45), { gap: 0.044 + k * 0.006, tilt: 0.3 }))),
    band(F, (a) => 0.345 + 0.1 * near(a, PI, 1), 0.05, T(P.dark), { gap: 0.045 }), band(F, NECK_Y, 0.05, T(P.main), { gap: 0.038 }), ball(T(P.trim), ...F.point(0.345, 0, 0.056).toArray(), 0.03, 1, 1, 0.6)],
  bramblevest: ({ T, P, F, accent }) => [   // living briar woven over a green coat, thorns out, one rose
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: (a, t, y) => mix(T(P.light), T(P.main), (Math.sin(a * 14 + y * 60) * Math.sin(a * 14 - y * 60)) > 0 ? 0.75 : 0.3) }),
    ...[0, 1, 2, 3, 4, 5].map((i) => rod(T(i % 2 ? 0xc09a62 : 0x8a6a3c), arc(10, (t) => { const a = i / 6 * TAU + (i % 2 ? 1 : -1) * t * 2.5; return F.point(lerp(NECK_Y(a) - 0.01, HEM_Y(a) + 0.03, t), a, 0.026 + 0.008 * Math.sin(t * 14 + i)).toArray(); }), (t) => 0.026 - 0.006 * t, 6, 22)),
    ...Array.from({ length: 16 }, (_, i) => { const a = i / 16 * TAU + 0.2, y = [0.62, 0.45, 0.54, 0.37][i % 4]; if (near(a, PI, 0.7) > 0 && y < 0.5) return []; const p = F.point(y, a, 0.045), n = F.normal(y, a); return accent(p.x, p.y, p.z, 1.5, aimAt(n.x, n.y + 0.35, n.z)); }).flat(), ...[[0.66, 0.75], [0.63, 0.9], [0.4, -0.7], [0.375, -0.55], [0.64, 2.35], [0.61, 2.5], [0.6, -2.3]].map(([y, a]) => ball(T(0xd23a4a), ...F.point(y, a, 0.045).toArray(), 0.024)),
    ...[0.3, -0.55, 1.5, -1.6, 2.3, -2.4].map((a, i) => lay(F, leaf('leaf', T(i % 2 ? 0x6fa544 : 0x58913a), 0.1, 0.065, { curl: -0.2 }), 0.5 + 0.12 * hash(i), a, { gap: 0.035, tilt: 0.3, roll: (i % 2 ? 1 : -1) * 0.9 })),
    ...[0, 1, 2, 3, 4].map((k) => { const p = F.point(0.62, -0.42, 0.055), q = k / 5 * TAU; return ball(T(k % 2 ? 0xd8537c : 0xe87a9c), p.x + Math.cos(q) * 0.022, p.y + Math.sin(q) * 0.022, p.z, 0.024, 1, 1, 0.7, 7); }), ball(T(0xffc4d4), ...F.point(0.62, -0.42, 0.072).toArray(), 0.016), band(F, NECK_Y, 0.045, T(P.main), { gap: 0.034 })],
  silkweave: ({ T, P, F, accent }) => [   // wound silk, a web over the chest, the brood's eyes for buttons
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: (a, t) => 0.02 + 0.007 * Math.sin(t * 30 + a * 1.5), nv: 14, c: (a, t) => mix(T(P.light), T(P.main), clamp(0.5 + 0.5 * Math.sin(t * 30 + a * 1.5))) }),
    ...[0, 1, 2, 3, 4, 5, 6].map((k) => { const q = k / 7 * TAU; return rod(T(0x8f86a6), arc(4, (t) => F.point(0.52 + Math.cos(q) * t * 0.17, Math.sin(q) * t * 0.72, 0.036).toArray()), [0.007, 0.006], 4, 6); }),
    ...[0.35, 0.65, 0.95].map((R) => rod(T(0xa79fbc), arc(21, (t) => { const q = t * TAU, k = R * (1 - 0.09 * Math.sin(t * 7 * PI) ** 2); return F.point(0.52 + Math.cos(q) * k * 0.17, Math.sin(q) * k * 0.72, 0.037).toArray(); }), [0.0055, 0.0055], 4, 42)),
    band(F, (a) => 0.33 + 0.11 * near(a, PI, 1), 0.06, T(0x3a3444), { gap: 0.042 }), ...accent(...F.point(0.52, 0, 0.048).toArray(), 1.4), ...accent(...F.point(0.33, 0, 0.054).toArray(), 1.0), ...accent(...F.point(0.655, 0, 0.046).toArray(), 0.8), band(F, (a) => NECK_Y(a) - 0.01, 0.07, T(P.light), { gap: 0.046 })],
  thunderplume: ({ T, P, F, accent }) => [   // the eagle's regalia: gold gorget over storm-blue feathers
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: T(0x2c4466) }),
    ...[0.31, 0.41, 0.51].flatMap((y, r) => row(F, 14, (a) => Math.max(y + 0.05, HEM_Y(a) + 0.09 + r * 0.055), (i) => leaf('feather', T(mix(P.trim, 0x86a8d8, r / 3 + 0.2 * hash(i + r))), 0.18, 0.125, { curl: -0.12, dish: 0.25, tip: T(0xe8f2ff), rib: T(0x2c4466) }), { gap: 0.024 + r * 0.004, tilt: 0.14, half: r % 2 })),
    shell(F, { a0: -PI, a1: PI, nu: 40, nv: 5, top: (a) => NECK_Y(a) + 0.005, bot: (a) => 0.63 - 0.13 * near(a, 0, 0.6) - 0.05 * near(a, PI, 0.8), gap: (a) => 0.042 + 0.014 * near(a, 0, 0.2), c: (a, t) => mix(T(P.main), T(P.light), clamp(t + 0.3 * Math.sin(a * 9))), lip: T(P.light) }),
    ...accent(...F.point(0.545, 0, 0.066).toArray(), 1.0, [PI, 0, 0]), ...[-1, 1].flatMap((s) => accent(...F.point(0.585, s * 0.32, 0.056).toArray(), 0.8, [PI, 0, s * -0.4])), band(F, (a) => 0.335 + 0.11 * near(a, PI, 1), 0.045, T(P.main), { gap: 0.05 }), ...buckle(F, 0.335, T, 1.1)],
  shroudmantle: ({ T, P, F, accent }) => [   // the badger's shroud: ash fur, a rib cage of bone, the eye at the heart
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.014, c: (a, t, y) => mix(T(P.main), T(P.dark), clamp(0.5 + 0.6 * Math.sin(a * 8 + 2 * Math.sin(y * 20)))) }),
    ...row(F, 13, (a) => HEM_Y(a) + 0.075, (i) => leaf('leaf', T(i % 2 ? P.main : P.trim), 0.15, 0.1, { curl: -0.1, tip: T(0x9a9488) }), { gap: 0.026, tilt: 0.18, half: true }),
    rod(T(P.light), arc(5, (t) => F.point(lerp(0.665, 0.4, t), 0, 0.042).toArray()), [0.021, 0.015], 6, 8),
    ...[-1, 1].flatMap((s) => [0.64, 0.575, 0.51, 0.45].map((y, i) => rod(T(P.light), arc(6, (t) => F.point(y + 0.045 * Math.sin(t * PI * 0.8) - 0.06 * t, s * t * (1.35 - i * 0.12), 0.04 + 0.01 * Math.sin(t * PI)).toArray()), (t) => 0.018 - 0.0115 * t, 6, 10))),
    ...[0.69, 0.635, 0.58, 0.525, 0.47].map((y, i) => ball(T(P.light), ...F.point(y, PI, 0.04).toArray(), 0.026 - i * 0.002, 1.25, 0.8, 0.9)), ...[-1, 1].flatMap((s) => [0.655, 0.59, 0.525].map((y, i) => rod(T(P.light), arc(6, (t) => F.point(y + 0.03 * Math.sin(t * PI) - 0.06 * t, PI + s * t * (1.2 - i * 0.12), 0.036 + 0.01 * Math.sin(t * PI)).toArray()), (t) => 0.018 - 0.011 * t, 6, 10))),
    ...Array.from({ length: 13 }, (_, i) => { const a = (i + 0.5) / 13 * TAU; return lay(F, leaf('leaf', T(i % 2 ? 0x8d877b : P.trim), 0.13, 0.1, { curl: -0.3, tip: T(P.light) }), NECK_Y(a) + 0.015, a, { gap: 0.046, tilt: 0.4 }); }), ...accent(...F.point(0.6, 0, 0.068).toArray(), 1.35)],
};
Object.assign(B, {
  rangerCoat: ({ T, F }) => [   // a woodsman's coat: moss wool, a leather yoke, a bandolier of seeds, a leaf-edged hem
    shell(F, { top: NECK_Y, bot: (a) => HEM_Y(a) - 0.015, gap: (a, t) => 0.018 + 0.01 * (1 - t) ** 2 * (1 + Math.sin(a * 9)), c: (a, t, y) => mix(T(0x4d7a3a), T(0x3d6530), clamp(0.5 + 0.5 * Math.sin(a * 9))), lip: T(0xe79ad6) }),
    shell(F, { a0: -0.1, a1: 0.1, nu: 3, nv: 6, top: (a) => NECK_Y(a) - 0.005, bot: (a) => HEM_Y(a), gap: 0.028, c: T(0x7a4d2a), lip: T(0xd9b05c) }), ...[0.64, 0.55, 0.46].map((y) => ball(T(0xe0b85a), ...F.point(y, 0, 0.034).toArray(), 0.015)),
    shell(F, { top: (a) => NECK_Y(a) + 0.003, bot: (a) => 0.61 + 0.02 * Math.cos(a * 6), gap: 0.036, nv: 4, c: grain(T, 0x7a4d2a, 0x93602f, 6), lip: T(0x57351c) }),
    rod(T(0x57351c), arc(12, (t) => F.point(lerp(0.68, 0.33, t), lerp(-0.75, 0.95, t), 0.046).toArray()), [0.02, 0.02], 6, 14), ...[0.25, 0.42, 0.59, 0.76].flatMap((t) => { const p = F.point(lerp(0.68, 0.33, t), lerp(-0.75, 0.95, t), 0.066); return [ball(T(0xc98a42), p.x, p.y, p.z, 0.021, 0.85, 1.25, 0.85), ball(T(0x6a4424), p.x, p.y + 0.017, p.z, 0.02, 1, 0.55, 1)]; }),
    band(F, (a) => 0.33 + 0.11 * near(a, PI, 1), 0.05, T(0x57351c), { gap: 0.046 }), ...buckle(F, 0.33, T, 1.0)],
  sunpetalPlate: ({ T, F }) => [   // a sunflower's own armour: the seed head for a breastplate, petals for a collar and skirts
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.013, c: (a, t) => mix(T(0x5f9438), T(0x4a7a2c), clamp(0.5 + 0.5 * Math.sin(a * 12))) }),
    ...row(F, 15, (a) => HEM_Y(a) + 0.1, (i) => leaf('leaf', T(i % 2 ? 0xf5b52a : 0xffce48), 0.19, 0.125, { curl: -0.1, tip: T(0xffe48a), rib: T(0xd98a1c) }), { gap: 0.03, tilt: 0.17, half: true }), band(F, (a) => HEM_Y(a) + 0.11, 0.05, T(0x8a5a2a), { gap: 0.04 }),
    ...Array.from({ length: 13 }, (_, i) => { const q = i / 13 * TAU, y = 0.52 + Math.cos(q) * 0.095, a = Math.sin(q) * 0.36, p = F.point(y, a, 0.035), g = leaf('leaf', T(i % 2 ? 0xf5b52a : 0xffd04e), 0.115, 0.08, { curl: 0.12, tip: T(0xffe890), rib: T(0xe09a20) }); return g.applyMatrix4(new THREE.Matrix4().makeRotationZ(-q)).applyMatrix4(new THREE.Matrix4().makeRotationY(a)).translate(p.x, p.y, p.z); }),
    dye(put(new THREE.SphereGeometry(0.1, 14, 8).scale(1, 1, 0.42), ...F.point(0.52, 0, 0.034).toArray(), -0.1), (x, y, z, i) => mix(T(0x4a2c16), T(0x8a5426), hash(i * 3) * 0.9)), ring(T(0xb06f24), ...F.point(0.52, 0, 0.05).toArray(), 0.082, 0.012, -0.1),
    ...Array.from({ length: 15 }, (_, i) => { const a = (i + 0.5) / 15 * TAU; return near(a, 0, 0.35) > 0.2 ? null : lay(F, leaf('leaf', T(i % 2 ? 0xf5b52a : 0xffce48), 0.15, 0.1, { curl: -0.28, tip: T(0xffe890), rib: T(0xe09a20) }), NECK_Y(a) + 0.012, a, { gap: 0.036, tilt: 0.42 }); }).filter(Boolean)],
  emberPlate: ({ T, F }) => [   // dragon-black scales with the fire showing between them
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.012, c: (a, t, y) => mix(T(0xff7a22), T(0xd8401a), clamp(0.5 + 0.5 * Math.sin(a * 5 + y * 22))) }),
    ...[0.31, 0.4, 0.49, 0.58, 0.66].flatMap((y, r) => row(F, 13, (a) => Math.max(y + 0.045, HEM_Y(a) + 0.065 + r * 0.045), (i, a) => near(a, 0, 0.5) > 0.12 ? leaf('scale', T(0), 0.001, 0.001) : leaf('scale', T(r % 2 ? 0x43302c : 0x382624), 0.125, 0.155, { curl: -0.16, dish: 0.3, tip: T(0xc2502a), rib: T(0x241614) }), { gap: 0.024 + r * 0.002, tilt: 0.17, half: r % 2 })),
    ...[0.655, 0.575, 0.495, 0.415, 0.335].map((y, i) => shell(F, { a0: -0.5, a1: 0.5, nu: 10, nv: 2, top: (a) => y + 0.036 - 0.03 * Math.abs(a), bot: (a) => y - 0.032 + 0.045 * Math.abs(a), gap: (a) => 0.036 + 0.012 * near(a, 0, 0.4), c: (a) => mix(T(0xffc65a), T(0xe07a26), Math.abs(a) * 1.7), lip: T(0x8a3a1c) })),
    band(F, (a) => 0.725 + 0.02 * near(a, PI, 1.4) - 0.04 * near(a, 0, 0.7), 0.07, T(0x382624), { gap: 0.044 }), ...Array.from({ length: 9 }, (_, i) => { const a = PI + (i - 4) * 0.36, p = F.point(0.735, a, 0.05); return dye(put(new THREE.ConeGeometry(0.024, 0.1 + 0.03 * near(a, PI, 1), 5).translate(0, 0.04, 0), 0, 0, 0, 0.7).applyMatrix4(new THREE.Matrix4().makeRotationY(a)).translate(p.x, p.y, p.z), (x, y) => mix(T(0x382624), T(0xff9a3a), clamp((y - 0.74) * 12))); })],
});
Object.assign(B, {
  knightPlate: ({ T, F }) => [   // a full steel cuirass: a keeled breastplate, a gorget, lames to the hip, a royal blue sash
    shell(F, { top: NECK_Y, bot: HEM_Y, gap: 0.016, c: T(0x59636e) }),
    shell(F, { top: (a) => NECK_Y(a) - 0.01, bot: (a) => 0.47 - 0.05 * near(a, 0, 0.7), gap: (a, t) => 0.036 + 0.03 * near(a, 0, 0.35) * Math.sin(t * PI * 0.9) + 0.012 * Math.sin(t * PI), c: (a, t) => mix(mix(T(0x74828f), T(0xe6edf2), clamp(0.25 + 0.6 * near(a, 0.35, 0.7) - 0.3 * t)), 0xffffff, 0.8 * Math.max(near(a, -0.4 + 0.1 * t, 0.12), near(a, 2.6, 0.12))), lip: T(GOLD) }),
    ...[0, 1, 2].map((k) => shell(F, { nv: 3, top: (a) => 0.46 - k * 0.062, bot: (a) => Math.max(0.385 - k * 0.062, HEM_Y(a) + 0.0), gap: (a, t) => 0.032 + k * 0.007 + 0.014 * t, c: (a, t) => mix(T(0xc4ced6), T(0x6a7784), t), lip: k === 2 ? T(GOLD) : T(0x5d6771) })),
    band(F, (a) => NECK_Y(a) + 0.012, 0.075, T(0xb4bfc8), { gap: 0.05 }), band(F, (a) => NECK_Y(a) + 0.045, 0.016, T(GOLD), { gap: 0.058 }),
    band(F, 0.462, 0.05, T(0x2a4fb0), { gap: 0.052 }), ...buckle(F, 0.462, T, 1.15),
    ...[-1, 1].flatMap((s) => [0.62, 0.54].map((y) => ball(T(GOLD), ...F.point(y, s * 0.95, 0.052).toArray(), 0.0135)))],
});
export const hasBody = (arch) => !!B[arch];
export function bodyParts(arch, ctx, rarity = null) {
  const out = B[arch](ctx);
  if (rarity !== null) out.push(...gem(rarity, ...ctx.F.point(arch === 'mossCloak' ? 0.72 : 0.69, arch === 'mossCloak' ? 0.3 : 0.24, 0.062).toArray(), 1.0));
  return out;
}

// ---- hats: laid on the skull (the hat's own frame: the skull's centre is (0,-0.18,0.02)) ------------------------------
const SK = { y: -0.18, z: 0.02, x: 0.2266, h: 0.2153, d: 0.2379 };
const onHead = (a, p, g = 0) => V(Math.sin(a) * Math.sin(p) * (SK.x + g), SK.y + Math.cos(p) * (SK.h + g), SK.z + Math.cos(a) * Math.sin(p) * (SK.d + g));   // a: 0 = the nose; p: 0 = the crown
function cap({ rim, gap = 0.016, c, nu = 32, nv = 7, lip = null, from = 0 }) {
  const pos = [], cs = [], idx = [], K = new THREE.Color(), m = nv + 2, fn = (v, ...q) => typeof v === 'function' ? v(...q) : v;
  for (let i = 0; i <= nu; i++) { const a = i / nu * TAU - PI, P = fn(rim, a); for (let j = 0; j <= nv + 1; j++) { const t = Math.min(1, j / nv), p = from + (P - from) * t, q = onHead(a, p, j > nv ? -0.004 : fn(gap, a, t)); pos.push(q.x, q.y, q.z); K.set(j > nv ? shade(fn(c, a, 1), 0.6) : lip && t === 1 ? lip : fn(c, a, t)); cs.push(K.r, K.g, K.b); } }
  for (let i = 0; i < nu; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = geo(pos, idx); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
  const q = g.attributes.normal; for (let j = 0; j < m; j++) { const a = j, b = nu * m + j, x = q.getX(a) + q.getX(b), y = q.getY(a) + q.getY(b), z = q.getZ(a) + q.getZ(b), l = Math.hypot(x, y, z) || 1; q.setXYZ(a, x / l, y / l, z / l); q.setXYZ(b, x / l, y / l, z / l); } return g;
}
const BROW = (a) => 0.8 + 0.42 * near(a, PI / 2, 0.8) + 0.42 * near(a, -PI / 2, 0.8) + 0.95 * near(a, PI, 1.9);   // clear of the eyes, round the ears, down the nape
const SKULLCAP = (a) => 0.8 + 0.1 * near(a, PI, 1.6);
const layHead = (g, a, p, { gap = 0.02, tilt = 0.12, down = true, roll = 0 } = {}) => { const c = onHead(a, p, gap), n = onHead(a, p, gap + 0.05).sub(c).normalize(), up = onHead(a, p + (down ? 0.05 : -0.05), gap).sub(c).normalize().addScaledVector(n, tilt).normalize(), x = up.clone().cross(n).normalize(), z = x.clone().cross(up); return g.applyMatrix4(new THREE.Matrix4().makeRotationZ(roll)).applyMatrix4(new THREE.Matrix4().makeBasis(x, up, z).setPosition(c)); };
const hoop = (c, rim, r, gap = 0.02, n = 26) => rod(c, arc(n, (t) => { const a = t * TAU; return onHead(a, typeof rim === 'function' ? rim(a) : rim, gap).toArray(); }), [r, r], 6, n * 2);
function slab({ a0, a1, top, bot, gap = 0.05, thick = 0.02, c, lip = null, nu = 14, nv = 5 }) {
  const fn = (v, ...q) => (typeof v === 'function' ? v(...q) : v), pos = [], cs = [], idx = [], K = new THREE.Color(), w = nv + 3;
  for (let i = -1; i <= nu + 1; i++) for (let j = -1; j <= nv + 1; j++) {
    const u = clamp(i / nu), t = clamp(j / nv), a = a0 + (a1 - a0) * u, p0 = fn(top, a, u), p1 = fn(bot, a, u), out = i < 0 || j < 0 || i > nu || j > nv, q = onHead(a, p0 + (p1 - p0) * t, fn(gap, a, t, u) - (out ? thick : 0));
    pos.push(q.x, q.y, q.z); K.set(out ? shade(fn(c, a, t), 0.55) : lip !== null && (i === 0 || j === 0 || i === nu || j === nv) ? lip : fn(c, a, t)); cs.push(K.r, K.g, K.b);
  }
  for (let i = 0; i < nu + 2; i++) for (let j = 0; j < w - 1; j++) { const a = i * w + j, b = a + w; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const inner = []; for (let i = 0; i <= 1; i++) for (let j = 0; j <= 1; j++) inner.push((i ? nu + 2 : 0) * w + (j ? w - 1 : 0)); idx.push(inner[0], inner[2], inner[1], inner[1], inner[2], inner[3]);
  const g = geo(pos, idx); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3)); return g;
}
// AN EAR GUARD: a sqwirl's ear in the helm's own stuff, over each real one, soft pink inside. The helm takes the ears in to a
// sliver, and a sqwirl without its ears is no sqwirl. `cut`: point | round | fin; h how tall, r how wide.
const EAR_CUT = { point: [[0, -0.3], [0.8, -0.2], [1, 0.06], [0.98, 0.3], [0.8, 0.55], [0.5, 0.78], [0.2, 0.94], [0, 1]], round: [[0, -0.3], [0.8, -0.2], [1, 0.1], [1.04, 0.4], [0.94, 0.66], [0.7, 0.86], [0.36, 0.97], [0, 1]], fin: [[0, -0.3], [0.9, -0.2], [1, 0.05], [0.74, 0.3], [0.86, 0.42], [0.5, 0.66], [0.58, 0.74], [0, 1.15]] };
// How a helmet's ear swings about its root as the face lays an ear back: the swing of the ear it stands in for (sculpt.js earGeo)
const EAR_ROOT = [0.152, 0.045, -0.025];
export const earSwing = (s) => new THREE.Matrix4().makeTranslation(s * EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2]).multiply(new THREE.Matrix4().makeRotationZ(s * 0.25)).multiply(new THREE.Matrix4().makeRotationX(-0.6)).multiply(new THREE.Matrix4().makeTranslation(-s * EAR_ROOT[0], -EAR_ROOT[1], -EAR_ROOT[2]));
export function earGuards({ main, light, trim, cut = 'point', h = 0.27, r = 0.1, inside = 0xe59a86, lean = 0.34 }) {
  return [-1, 1].flatMap((s) => {
    const M = new THREE.Matrix4().makeTranslation(s * 0.152, 0.045, -0.025).multiply(new THREE.Matrix4().makeRotationZ(-s * lean)).multiply(new THREE.Matrix4().makeRotationX(-0.16)).multiply(new THREE.Matrix4().makeRotationY(s * 0.5));
    const cup = (k, q, sq, z, c) => dye(new THREE.LatheGeometry(EAR_CUT[cut].map(([a, b]) => new THREE.Vector2(a * r * k, b * h * q)), 14).scale(1, 1, sq).translate(0, 0, z), c), edge = EAR_CUT[cut].slice(2);
    const out = [cup(1, 1, 0.5, 0, (x, y) => mix(main, light, clamp(y / h))), cup(0.66, 0.78, 0.3, r * 0.42, (x, y) => mix(shade(inside, 0.7), inside, clamp(y / h * 1.6))),
      rod(trim, [...edge.map(([a, b]) => [-a * r * 1.02, b * h, r * 0.1]), ...edge.slice(0, -1).reverse().map(([a, b]) => [a * r * 1.02, b * h, r * 0.1])], [0.0135, 0.0135], 5, 22), rod(trim, arc(12, (t) => [Math.cos(t * TAU) * r * 1.06, 0.03, Math.sin(t * TAU) * r * 0.6]), [0.018, 0.018], 5, 16)].map((g) => g.applyMatrix4(M));
    for (const g of out) g.userData.ear = s;   // (the wearer's own ears are put away, and these move for them: actors.js wearEars)
    return out;
  });
}
// spec: main / light / trim / dark metal; `g` how far it stands off; brow(a) an extra dip of the rim; pattern(a,t) => 0..1 light
function greatHelm({ main, light, trim, dark, g = 0.07, brow = () => 0, pattern = (a, t) => 0.5 + 0.5 * Math.cos(a * 2) * (1 - t), visor = true, slits = 3, cheeks = true, nape = 2, comb = true, rivets = true, shine = false, metal = false, ears = {}, dip = 0, jut = 0 }) {
  const rim = (a) => BROW(a) - 0.05 + brow(a), out = [];
  const gleam = (a, t) => (metal ? 0.8 * Math.max(near(Math.abs(a > PI ? a - TAU : a), 0.75 + 0.25 * t, 0.13), near(Math.abs(a > PI ? a - TAU : a), 2.5 - 0.2 * t, 0.1)) * (1 - 0.4 * t) : 0);   // (steel: a hard bright streak)
  if (ears) out.push(...earGuards({ main, light, trim, ...ears }));
  out.push(cap({ rim, gap: (a, t) => g + 0.012 * near(a, 0, 0.16) * t, c: (a, t) => mix(mix(main, light, clamp(pattern(a, t))), 0xffffff, gleam(a, t)), nu: metal ? 60 : 48, nv: 9 }), hoop(trim, rim, 0.0185, g + 0.004, 34));
  if (comb) out.push(rod(trim, arc(12, (t) => { const q = -0.62 + t * 2.0; return onHead(q < 0 ? 0 : PI, Math.abs(q), g + 0.012 + 0.02 * Math.sin(t * PI)).toArray(); }), (t) => 0.014 + 0.02 * Math.sin(t * PI), 7, 22));
  if (visor) {
    const top = (a) => 0.24 + 0.24 * (a / 1.12) ** 2, bot = (a) => 0.8 - 0.05 * near(a, 0, 0.5) - 0.06 * (a / 1.12) ** 2 + dip * near(a, 0, 0.3), off = (a, t) => g + 0.03 + (0.05 * near(a, 0, 0.75) + 0.03) * Math.sin(t * 2.2) + jut * near(a, 0, 0.32) * t;
    out.push(slab({ a0: -1.12, a1: 1.12, top, bot, gap: off, c: (a, t) => mix(main, light, clamp(0.35 + 0.65 * near(a, 0, 0.6))), lip: trim, nu: 18 }));
    for (let k = 0; k < slits; k++) for (const s of [-1, 1]) { const q = 0.32 + 0.4 * (slits > 1 ? k / (slits - 1) : 0.5); out.push((shine ? glow : (g) => g)(rod(dark, arc(3, (t) => { const a = s * (0.13 + 0.42 * t); return onHead(a, lerp(top(a), bot(a), q), off(a, q) + 0.001).toArray(); }), [0.0125, 0.0125], 5, 4))); }
    for (const s of [-1, 1]) { const c = onHead(s * 1.13, 0.6, g + 0.02); out.push(ball(trim, c.x, c.y, c.z, 0.042, 0.6, 1, 1, 9), ball(dark, c.x + s * 0.018, c.y, c.z + 0.006, 0.017)); }
  }
  if (cheeks) for (const s of [-1, 1]) {
    const A = s > 0 ? [1.03, 2.05] : [-2.05, -1.03];
    out.push(slab({ a0: A[0], a1: A[1], top: (a) => rim(a) + 0.015, bot: (a) => 2.08 - 0.3 * near(Math.abs(a), 1.05, 0.5), gap: (a, t) => 0.058 + 0.024 * Math.sin(t * PI), c: (a, t) => mix(main, light, clamp(0.65 - 0.5 * t)), lip: trim, nu: 9 }));
    if (rivets) for (const [a, p] of [[1.2, 1.42], [1.88, 1.42], [1.5, 1.9]]) out.push(ball(trim, ...onHead(s * a, p, 0.082).toArray(), 0.0115, 1, 1, 1, 6));
  }
  for (let k = 0; k < nape; k++) out.push(slab({ a0: PI - 1.16 + k * 0.05, a1: PI + 1.16 - k * 0.05, top: k ? 1.52 + k * 0.17 : (a) => Math.min(1.52, rim(a) - 0.04), bot: 1.76 + k * 0.17, gap: (a, t) => 0.05 + k * 0.016 + 0.03 * t, c: (a, t) => mix(main, light, clamp(0.7 - 0.6 * t)), lip: trim, nu: 14, nv: 3 }));
  return out;
}
const plume = (cs, n, len, from = 0.5, to = -1.35, g = 0.09) => Array.from({ length: n }, (_, i) => { const q = from + (to - from) * i / (n - 1); return layHead(leaf('feather', cs[i % cs.length], len * (0.8 + 0.35 * Math.sin((i + 0.5) / n * PI)), 0.17, { curl: 0.55, dish: 0.35, tip: mix(cs[i % cs.length], 0xffffff, 0.2) }), q > 0 ? 0 : PI, Math.abs(q), { gap: g, tilt: 1.0, down: q <= 0 }); });

// a four-pointed star in the air over a helm
const star = (y, z, r, c) => dye(new THREE.OctahedronGeometry(r, 0).scale(0.55, 1.25, 0.4).translate(0, y, z), (a, b) => mix(c, 0xffffff, clamp(1 - Math.abs(b - y) * 14)));
const H = {
  leafCap: ({ T }) => [   // one big leaf for a hat, its stem in the air, turned up over the brow
    cap({ rim: (a) => 0.86 + 0.3 * near(a, 0, 0.5) * 0.4 + 0.16 * near(a, PI, 1), gap: (a, t) => 0.018 + 0.05 * t ** 4 + 0.007 * Math.cos(a * 8) * t, c: (a, t) => mix(T(0x4f8c30), T(0xa6d060), clamp(t * 0.5 + 0.55 * Math.max(0, Math.cos(a * 8)) ** 6)), lip: T(0xb8dc70) }),
    rod(T(0x6b8a34), [[0, 0.04, 0.02], [0.01, 0.1, 0.0], [0.05, 0.15, -0.02]], [0.017, 0.009], 6), layHead(leaf('leaf', T(0x7fbb42), 0.13, 0.08, { curl: 0.3 }), 0.9, 0.25, { gap: 0.03, tilt: 0.8 }), ball(T(0xd8433c), 0.045, 0.04, 0.1, 0.034), ball(T(0xe8605a), 0.1, 0.026, 0.085, 0.028), ball(T(0xc8342e), 0.075, 0.066, 0.075, 0.026),
    ...[-1, 1].flatMap((s) => [0, 1].map((k) => layHead(leaf('leaf', T(k ? 0x9ccb58 : 0x6fae3c), 0.27 - k * 0.05, 0.15, { curl: 0.25, dish: 0.2, tip: T(0xd0e890) }), s * (1.35 + k * 0.45), 0.72, { gap: 0.05 + k * 0.012, tilt: 0.55, down: false, roll: s * (-1.1 - k * 0.3) })))],   // (two pairs of leaves swept back like wings)
  mossHood: ({ T }) => [   // a mossy hood with a toadstool growing on it
    cap({ rim: BROW, gap: (a, t) => 0.024 + 0.008 * Math.sin(a * 9 + t * 11), c: (a, t) => mix(T(0x3f6f2c), T(0x7ea544), clamp(0.5 + 0.5 * Math.sin(a * 7 + 5 * t) * Math.cos(a * 3 - 9 * t))) }), hoop(T(0x5d8a38), BROW, 0.021, 0.022),
    rod(T(0xf0e2c0), [[0.1, 0.0, 0.03], [0.115, 0.055, 0.03]], [0.017, 0.013], 6), ball(T(0xd9503c), 0.117, 0.06, 0.03, 0.05, 1, 0.66, 1, 10), ...[[0.1, 0.09, 0.05], [0.14, 0.085, 0.04], [0.117, 0.082, 0.0]].map((p) => ball(T(0xfff2dc), ...p, 0.0105)), rod(T(0xf0e2c0), [[0.06, 0.01, 0.0], [0.055, 0.05, -0.005]], [0.011, 0.009], 5), ball(T(0xe07a4a), 0.055, 0.052, -0.005, 0.028, 1, 0.66, 1),   // (and one grown as big as a hat)
    rod(T(0xf0e2c0), [[-0.03, 0.02, 0.03], [-0.04, 0.12, 0.03], [-0.03, 0.17, 0.02]], [0.036, 0.024], 8), dye(put(new THREE.SphereGeometry(0.135, 16, 8, 0, TAU, 0, PI * 0.52).scale(1, 0.8, 1), -0.03, 0.15, 0.02, 0.12), (x, y) => mix(T(0xb8342a), T(0xe8604a), clamp((y - 0.15) * 9))), ...[[0.0, 1.1], [1.3, 0.8], [2.6, 1.0], [-1.2, 0.95], [-2.4, 0.75], [0.5, 0.3]].map(([a, p], i) => ball(T(0xfff2dc), -0.03 + Math.sin(a) * Math.sin(p) * 0.132, 0.15 + Math.cos(p) * 0.108, 0.02 + Math.cos(a) * Math.sin(p) * 0.132, 0.021 - 0.002 * i, 1, 0.7, 1)), layHead(leaf('leaf', T(0x9cc85a), 0.09, 0.05), -0.7, 0.55, { tilt: 0.5 })],
  moonscaleHood: ({ T, P, accent }) => [   // the moon's own helm: silver steel, scales down the nape, and the crescent itself for a crest
    ...greatHelm({ main: T(0x7f9cc4), light: T(0xf0f7ff), trim: T(0x4a5aa8), dark: 0xbfe4ff, comb: false, visor: false, nape: 0, metal: true, ears: { cut: 'point', h: 0.29, inside: 0x8f9be0 }, pattern: (a, t) => 0.35 + 0.65 * Math.abs(Math.cos(a * 4 + t * 3)) * (1 - 0.4 * t) }),
    ...[1.42, 1.66, 1.9].flatMap((p, r) => Array.from({ length: 7 - (r % 2) }, (_, i, n = 7 - (r % 2)) => layHead(leaf('scale', T(mix(P.main, 0xffffff, 0.2 + r * 0.25)), 0.13, 0.13, { dish: 0.2, curl: -0.12, tip: T(0xf6fbff), rib: T(0x4a5aa8) }), PI + (i / (n - 1) - 0.5) * 1.9, p - 0.12, { gap: 0.06 + r * 0.01, tilt: 0.14 }))),
    ...[0, 1].map((k) => rod(k ? T(0x4a5aa8) : T(0xf4faff), arc(22, (t) => { const q = PI * (1.2 - 1.4 * t); return [Math.cos(q) * 0.165, 0.275 - Math.sin(q) * -0.18 * -1, 0.07 - k * 0.022 - 0.03 * Math.abs(Math.cos(q))]; }), (t) => (0.006 + 0.04 * Math.sin(t * PI) ** 0.8) * (k ? 1.12 : 1), 8, 30)),
    glow(star(0.3, 0.09, 0.055, 0xbfe8ff)), ...accent(...onHead(0, 0.62, 0.1).toArray(), 1.5, [-0.45, 0, PI]), rod(T(0x4a5aa8), [[0, 0.05, 0.07], [0, 0.13, 0.07]], [0.045, 0.03], 7),
    ...[-1, 1].map((s) => rod(T(0x4a5aa8), arc(8, (t) => onHead(s * 1.1 * t, 0.36 + 0.26 * t * t, 0.085).toArray()), [0.026, 0.008], 6, 12))],   // (a brow of midnight silver, swept back from it)
  rootscaleHood: ({ T, P, accent }) => [   // a helm of living root, the heart's fire in its slits, grown up into a stag's antlers
    ...greatHelm({ main: T(0x2f2015), light: T(0x7a5c3a), trim: T(0xc09a62), dark: 0xff8a2e, comb: false, visor: false, ears: { cut: 'point', h: 0.25, inside: 0xd8702a }, pattern: (a, t) => 0.5 + 0.5 * Math.sin(a * 11 + 5 * Math.sin(t * 4 + a)) }),
    ...[0, 1, 2, 3].map((k) => rod(T(k % 2 ? 0xa3835a : 0x6a543a), arc(10, (t) => onHead(-1.4 + k * 0.5 + t * 2.4, 0.25 + 0.5 * Math.sin(t * PI + k), 0.085).toArray()), (t) => 0.024 - 0.012 * t, 6, 16)),
    dye(put(new THREE.SphereGeometry(0.1, 10, 8).scale(1.25, 0.9, 0.7), ...onHead(0, 0.52, 0.08).toArray(), -0.6), (x, y, z, i) => mix(T(0x2f2015), T(0x8a6a42), clamp(0.5 + 0.5 * Math.sin(i * 1.3)))), ...[-1, 1].map((s) => glow(rod(0xff9a2e, arc(5, (t) => onHead(s * (0.25 + 0.75 * t), 0.62 - 0.12 * Math.sin(t * PI), 0.082).toArray()), [0.016, 0.004], 5, 8))),   // (a knot in the wood for a brow, and the fire in its cracks)
    ...[-1, 1].flatMap((s) => { const A = [[s * 0.05, 0.05, 0.08], [s * 0.085, 0.19, 0.06], [s * 0.15, 0.33, 0.0], [s * 0.26, 0.47, -0.04]], tips = [A[3], [s * 0.21, 0.29, 0.13], [s * 0.05, 0.46, 0.04], [s * 0.37, 0.42, -0.06]];
      return [rod(T(0x7d6040), A, [0.044, 0.01], 7), rod(T(0x7d6040), [A[1], [s * 0.14, 0.22, 0.11], tips[1]], [0.03, 0.008], 6), rod(T(0x7d6040), [A[2], [s * 0.09, 0.38, 0.03], tips[2]], [0.026, 0.008], 6), rod(T(0x7d6040), [[s * 0.2, 0.39, -0.02], [s * 0.29, 0.38, -0.05], tips[3]], [0.022, 0.007], 6),
        ...tips.map((q) => glow(dye(new THREE.OctahedronGeometry(0.027, 0).scale(0.8, 1.6, 0.8).translate(q[0], q[1] + 0.015, q[2]), (x, y) => mix(0xff5a1e, 0xffd870, clamp((y - q[1] + 0.02) * 16)))))]; }),
    ...accent(...onHead(0, 0.36, 0.13).toArray(), 0.75, [-0.35, 0, 0])],
  wartcrown: ({ T, P, accent }) => [   // a toad for a hat: two sleepy eyes on top of your own
    cap({ rim: (a) => BROW(a) - 0.04, gap: (a, t) => 0.026 + 0.03 * t ** 5 + 0.006 * Math.sin(a * 7 + t * 8), c: (a, t) => mix(T(P.light), T(P.main), clamp(0.4 + 0.5 * Math.sin(a * 5 + 6 * t))), lip: T(P.trim) }),
    ...[-1, 1].flatMap((s) => [ball(T(P.light), s * 0.105, 0.07, 0.1, 0.082, 1, 1, 1, 12), ball(T(0xf6d85a), s * 0.11, 0.078, 0.134, 0.063, 1, 1, 1, 12), ball(T(0x1c1a10), s * 0.113, 0.076, 0.186, 0.03, 1.35, 0.6, 0.6), ball(T(P.main), s * 0.107, 0.102, 0.128, 0.073, 1.03, 0.62, 1.03, 12)]),
    rod(T(P.dark), arc(12, (t) => onHead(lerp(-0.85, 0.85, t), 0.78 + 0.07 * Math.sin(t * PI), 0.075).toArray()), [0.012, 0.012], 5, 16),   // (his mouth, along the brim)
    ...[[0.0, 0.25], [1.2, 0.55], [-1.2, 0.6], [2.4, 0.5], [-2.3, 0.75], [PI, 0.95]].flatMap(([a, p], i) => accent(...onHead(a, p, 0.034).toArray(), 0.55 + 0.35 * hash(i)))],
  briarhelm: ({ T, P, accent }) => [   // a crown of briar with roses, the ears coming up through it
    ...[-1, 1].flatMap((s) => [rod(T(P.trim), [onHead(s * 0.75, 0.7, 0.03).toArray(), [s * 0.21, 0.13, 0.06], [s * 0.2, 0.25, 0.02], [s * 0.29, 0.36, -0.03]], [0.03, 0.006], 7), rod(T(P.light), [[s * 0.205, 0.18, 0.045], [s * 0.29, 0.22, 0.06], [s * 0.34, 0.29, 0.05]], [0.018, 0.004], 6), rod(T(P.light), [[s * 0.21, 0.27, 0.01], [s * 0.15, 0.32, 0.02], [s * 0.14, 0.39, 0.0]], [0.015, 0.004], 6), ball(T(0xf08aa8), s * 0.29, 0.37, -0.03, 0.024), ball(T(0xe0567e), s * 0.34, 0.3, 0.05, 0.02)]),   // (two briar stems grown up into horns, in bud)
    ...[0, 1, 2].map((k) => hoop(T([P.main, P.trim, P.light][k]), (a) => 0.79 + 0.12 * near(a, PI, 1.6) + 0.055 * Math.sin(a * 4 + k * 2.1), 0.0165, 0.024 + 0.006 * Math.sin(k * 2))),
    ...Array.from({ length: 11 }, (_, i) => { const a = i / 11 * TAU + 0.28, p = onHead(a, 0.77, 0.05), n = onHead(a, 0.77, 0.1).sub(p); return accent(p.x, p.y, p.z, 0.85, aimAt(n.x, n.y * 1.4 + 0.02, n.z)); }).flat(),
    ...[[0, 0.052, 0xe0567e], [0.66, 0.04, 0xf08aa8], [-0.64, 0.041, 0xd8486e], [1.25, 0.03, 0xe0567e], [-1.22, 0.03, 0xf08aa8]].flatMap(([a, r, c]) => { const p = onHead(a, 0.78, 0.045); return [...[0, 1, 2, 3, 4].map((k) => ball(T(k % 2 ? c : mix(c, 0xffffff, 0.2)), p.x + Math.cos(k * 1.257) * r * 0.75, p.y + Math.sin(k * 1.257) * r * 0.75, p.z, r * 0.8, 1, 1, 0.8, 7)), ball(T(0xffd9a0), p.x, p.y, p.z + r * 0.55, r * 0.5)]; }), ...[0.33, -0.33, 1.0, -1.0].map((a) => layHead(leaf('leaf', T(0x6fa544), 0.085, 0.05), a, 0.84, { gap: 0.03, tilt: 0.5, down: false, roll: a > 0 ? 0.5 : -0.5 }))],
  broodmask: ({ T, P, accent }) => [   // a silk cowl with the brood mother sat on it, her eight legs for a crown
    cap({ rim: BROW, gap: (a, t) => 0.03 + 0.007 * Math.sin(t * 24 + a), nv: 14, c: (a, t) => mix(T(P.light), T(P.main), clamp(0.5 + 0.5 * Math.sin(t * 24 + a))) }), hoop(T(0x3a3444), BROW, 0.021, 0.03),
    ...[[0, 0.62, 1.6], [0, 0.42, 1.2]].flatMap(([a, p, s]) => accent(...onHead(a, p, 0.05).toArray(), s, [-0.6, 0, 0])), dye(put(new THREE.SphereGeometry(0.105, 12, 8).scale(1, 0.72, 1.2), 0, 0.06, -0.05), (x, y, z, i) => mix(T(0x2a2432), T(0x5a4a78), clamp(y * 6 - 0.2))),
    ...[-1, 1].flatMap((s) => [glow(ball(0xc48af0, ...onHead(s * 0.42, 0.6, 0.045).toArray(), 0.026)), glow(ball(0xc48af0, ...onHead(s * 0.26, 0.4, 0.05).toArray(), 0.018)),
      ...[0, 1, 2, 3].map((k) => { const a = 0.55 + k * 0.52, X = Math.sin(a) * s, Z = Math.cos(a), L = 1 - 0.1 * Math.abs(k - 1.5); return rod(T(k % 2 ? 0x3a3444 : 0x4a4058), [[X * 0.06, 0.07, Z * 0.06 - 0.03], [X * 0.24 * L, 0.27 * L, Z * 0.22 - 0.03], [X * 0.41 * L, 0.12, Z * 0.36 - 0.03], [X * 0.46 * L, -0.03, Z * 0.4 - 0.03]], (t) => 0.024 - 0.02 * t + 0.008 * Math.max(0, Math.sin(t * PI * 3)), 6, 14); })])],
  galehood: ({ T, P, accent }) => [   // the storm eagle: a great gold beak over the brow, lightning in its eyes, wings swept back from the temples
    ...greatHelm({ main: T(0xb9c7dc), light: T(0xffffff), trim: T(P.main), dark: T(P.dark), visor: false, comb: false, metal: true, ears: { cut: 'point', h: 0.24, r: 0.085, inside: 0x6fa0e0 }, pattern: (a, t) => 0.45 + 0.55 * Math.abs(Math.sin(a * 6 + (Math.floor(t * 5) % 2) * 1.57)) * (1 - 0.3 * t) }),
    dye(rod(0, [onHead(0, 0.12, 0.08).toArray(), onHead(0, 0.42, 0.13).toArray(), onHead(0, 0.68, 0.17).toArray(), onHead(0, 0.88, 0.17).toArray(), onHead(0, 0.98, 0.11).toArray()], (t) => 0.082 * (1 - t) ** 0.55 * (0.7 + 0.3 * Math.min(1, t * 4)) + 0.004, 10, 14), (x, y, z) => mix(T(P.main), T(P.light), clamp(0.5 + x * 5 + y * 2))),
    ...[-1, 1].flatMap((s) => [ball(T(0x1d2a40), ...onHead(s * 0.46, 0.55, 0.075).toArray(), 0.05, 1.1, 0.8, 0.8), glow(ball(0x9be4ff, ...onHead(s * 0.45, 0.57, 0.1).toArray(), 0.03, 1.2, 0.75, 0.8)), rod(T(P.main), [onHead(s * 0.2, 0.62, 0.12).toArray(), onHead(s * 0.45, 0.45, 0.13).toArray(), onHead(s * 0.85, 0.4, 0.1).toArray()], [0.03, 0.008], 6),
      ...[0, 1, 2, 3, 4].map((k) => layHead(leaf('feather', T(k % 2 ? P.trim : 0x6a90c4), 0.5 - k * 0.055, 0.14, { curl: 0.22, dish: 0.3, tip: T(k ? 0xe8f2ff : P.light), rib: T(0x2c4466) }), s * (1.12 + k * 0.13), 0.62 + k * 0.13, { gap: 0.1, tilt: 0.62, down: false, roll: s * (-0.62 - k * 0.27) })), ball(T(P.main), ...onHead(s * 1.2, 0.78, 0.1).toArray(), 0.05, 0.7, 1, 1, 9)]),
    ...plume([T(P.accent), T(0xf4f8ff), T(P.trim)], 9, 0.24, 0.05, -1.4)],
  shroudhelm: ({ T, P, accent }) => [   // a badger king's skull for a helm: horns curled round, teeth over your brow, and its eyes still lit
    ...greatHelm({ main: T(0xa39b8a), light: T(0xf4eedd), trim: T(0x5c564c), dark: T(P.dark), slits: 0, comb: false, nape: 0, rivets: false, ears: { cut: 'round', h: 0.2, r: 0.095, inside: 0x4a463e }, pattern: (a, t) => 0.72 + 0.28 * Math.sin(a * 5 + 7 * Math.sin(t * 4)) }),
    rod(T(P.dark), arc(8, (t) => onHead(t < 0.5 ? 0 : PI, Math.abs(t - 0.4) * 1.9, 0.088).toArray()), [0.011, 0.011], 5, 12),
    ...[-1, 1].flatMap((s) => [ball(T(P.dark), ...onHead(s * 0.46, 0.5, 0.135).toArray(), 0.062, 1.15, 0.8, 0.8, 10), glow(ball(P.accent, ...onHead(s * 0.45, 0.53, 0.165).toArray(), 0.03, 1.15, 0.8, 0.8)), ball(T(P.dark), ...onHead(s * 0.1, 0.66, 0.175).toArray(), 0.02, 0.7, 1.2, 0.7),
      ...[0.12, 0.3, 0.5, 0.7].map((a, i) => rod(T(0xfffbea), [onHead(s * a, 0.77, 0.15 - i * 0.012).toArray(), onHead(s * a, i === 1 ? 1.02 : 0.9, 0.15 - i * 0.012).toArray()], [i === 1 ? 0.026 : 0.017, 0.002], 6)),
      dye(rod(0, [[s * 0.17, 0.03, 0.0], [s * 0.33, 0.12, -0.05], [s * 0.45, 0.0, -0.09], [s * 0.42, -0.16, -0.03], [s * 0.35, -0.17, 0.1], [s * 0.4, -0.08, 0.17]], (t) => 0.068 * (1 - t) ** 0.8 * (1 + 0.1 * Math.sin(t * 45)) + 0.004, 7, 25), (x, y, z, i) => mix(T(0x4a443b), T(0xcfc7b4), clamp(0.35 + Math.abs(x) * 0.8 + 0.25 * Math.sin(i * 0.7))))]),
    ...[1.45, 1.72].flatMap((p, r) => Array.from({ length: 9 - r }, (_, i, n = 9 - r) => layHead(leaf('leaf', T((i + r) % 2 ? P.trim : P.main), 0.24, 0.12, { tip: T(0xb5ae9f), curl: -0.15 }), PI + (i / (n - 1) - 0.5) * 2.2, p - 0.12, { gap: 0.05 + r * 0.012, tilt: 0.25 })))],
};
Object.assign(H, {
  foxgloveHood: ({ T }) => [   // a foxglove bell for a hat, freckled inside the rim, its stalk still on
    cap({ rim: (a) => 0.88 + 0.045 * Math.cos(a * 6) + 0.12 * near(a, PI, 1.2), gap: (a, t) => 0.03 + 0.17 * (1 - t) ** 2 + 0.105 * t ** 5, c: (a, t) => (t > 0.8 && Math.sin(a * 13) * Math.sin(t * 60) > 0.35 ? T(0x8a2f78) : mix(T(0xe79ad6), T(0xb04aa0), clamp(1 - t * 1.1 + 0.18 * Math.cos(a * 6)))), lip: T(0xf8d4ee), nv: 9, nu: 40 }),
    rod(T(0x5f9438), [[0, 0.17, 0.02], [0.005, 0.25, 0.0], [0.06, 0.3, -0.04]], [0.021, 0.011], 6), ...[0, 1, 2, 3, 4].map((k) => put(leaf('leaf', T(0x6fa544), 0.13, 0.07, { curl: 0.5 }), 0, 0, 0, 0.95).applyMatrix4(new THREE.Matrix4().makeRotationY(k * 1.257)).translate(0, 0.19, 0.02)), layHead(leaf('feather', T(0xf2ead6), 0.22, 0.06, { tip: T(0xc97a3a), curl: 0.25 }), 1.0, 0.75, { gap: 0.05, tilt: 0.5, down: false, roll: -0.7 })],
  sunpetalHelm: ({ T }) => [   // the flower itself, and your face the middle of it
    cap({ rim: BROW, gap: 0.022, c: (a, t) => mix(T(0x7a4a22), T(0x5f9438), clamp((t - 0.35) * 3)) }), hoop(T(0x4a7a2c), BROW, 0.018, 0.026),
    ...[0, 1].flatMap((r) => Array.from({ length: 13 - r }, (_, i) => { const q = -1.86 + (i + r / 2) / 12 * 3.72, g = leaf('leaf', T(r ? 0xffd04e : 0xf5ad22), 0.29 - r * 0.07, 0.15, { curl: -0.22, dish: 0.2, tip: T(0xffe890), rib: T(0xe09a20) }); return g.applyMatrix4(new THREE.Matrix4().makeRotationX(r ? 0.42 : -0.12)).translate(0, 0.205, 0).applyMatrix4(new THREE.Matrix4().makeRotationZ(-q)).translate(0, SK.y, 0.0 + r * 0.026); })),   // (a mane of petals round the face, behind the ears)
    dye(put(new THREE.SphereGeometry(0.135, 14, 7).scale(1, 0.4, 1), 0, 0.045, 0.0, -0.05), (x, y, z, i) => mix(T(0x4a2c16), T(0x9a6230), hash(i * 5))), ball(T(0xd8433c), 0.06, 0.1, 0.05, 0.03, 1, 0.8, 1.15), ball(T(0x241614), 0.06, 0.103, 0.079, 0.018), ...[-1, 1].map((s) => ball(T(0x241614), 0.06 + s * 0.013, 0.122, 0.052, 0.008))],
});
// The knightly ones.
Object.assign(H, {
  knightHelm: ({ T }) => [   // polished steel, a gilt comb, and a royal blue plume down the back
    ...greatHelm({ main: T(0x8d9aa6), light: T(0xe6edf2), trim: T(GOLD), dark: T(0x2b3038), metal: true, ears: { cut: 'point', h: 0.26 } }), ...plume([T(0x2a4fb0), T(0x3f6fe0)], 13, 0.3, 0.3, -1.5)],
  nutshellHelm: ({ T }) => [   // half a great walnut, iron-bound, with a nose guard's knob and a strap under each cheek
    ...greatHelm({ main: T(0x86592a), light: T(0xdab070), trim: T(0x5b6068), dark: T(0x3a2614), visor: false, comb: false, nape: 2, g: 0.074, ears: { cut: 'round', h: 0.22, r: 0.1 }, pattern: (a, t) => 0.5 + 0.5 * Math.cos(a * 11 + 2 * Math.sin(t * 6)) }),
    ...[0, PI / 2].map((q) => rod(T(0x5b6068), arc(14, (t) => { const p = lerp(-0.74, q ? 0.74 : 1.5, t); return onHead(p < 0 ? q : q + PI, Math.abs(p), 0.084).toArray(); }), [0.02, 0.02], 6, 24)), ball(T(0x6d737c), ...onHead(0, 0, 0.09).toArray(), 0.042, 1, 0.8, 1), rod(T(0x6d737c), [onHead(0, 0, 0.09).toArray(), onHead(0, 0, 0.19).toArray()], [0.027, 0.003], 7),
    ...[0.42, -0.42, 1.05, -1.05, 2.2, -2.2].map((a) => ball(T(0x8b929b), ...onHead(a, BROW(a) - 0.05, 0.094).toArray(), 0.0135, 1, 1, 1, 6))],
  oakenHelm: ({ T, P, accent }) => [   // a great helm carved from the heart of an oak, gilt at the edge, oak leaves for a plume
    ...greatHelm({ main: T(0x4f3418), light: T(0xa87a44), trim: T(GOLD), dark: T(0x33220f), visor: false, ears: { cut: 'round', h: 0.23, r: 0.1 }, pattern: (a, t) => 0.5 + 0.5 * Math.sin(a * 6 + 3 * Math.sin(t * 5)) }),
    ...arc(8, (t) => { const q = 0.42 - 1.6 * t; return layHead(leaf('oak', T(mix(0x86b84a, 0xd08a34, t)), 0.2 - 0.05 * Math.abs(t - 0.4), 0.13, { curl: 0.4, tip: T(0xe0c060) }), q > 0 ? 0 : PI, Math.abs(q), { gap: 0.08, tilt: 1.15, down: q <= 0 }); }), ...accent(...onHead(0, 0.5, 0.15).toArray(), 0.8, [0.9, 0, 0]),
    ...[-1, 1].flatMap((s) => [0, 1].map((k) => layHead(leaf('oak', T(k ? 0x5f9438 : 0x86b84a), 0.27 - k * 0.05, 0.16, { curl: 0.1, tip: T(0xd8d070) }), s * (0.16 + k * 0.1), 0.56 + k * 0.08, { gap: 0.1 + k * 0.012, tilt: 0.25, down: false, roll: -s * (1.35 - k * 0.35) }))),   // (oak leaves laid along the brow, either side of an acorn)
    dye(put(new THREE.SphereGeometry(0.056, 10, 8).scale(1, 1.25, 1), ...onHead(0, 0.6, 0.125).toArray(), 0.5), (x, y) => mix(T(0x9a5a24), T(0xe0a050), clamp((y - onHead(0, 0.6, 0.125).y) * 9 + 0.5)))],
  shadescaleHood: ({ T, P, accent }) => [   // a black knight's helm, winged, cold light along every edge
    ...greatHelm({ main: T(P.dark), light: T(P.main), trim: T(P.light), dark: 0xd89aff, shine: true, slits: 1, dip: 0.2, jut: 0.07, ears: { cut: 'fin', h: 0.3, r: 0.095, inside: 0x7a4ab0 }, brow: (a) => 0.16 * near(a, 0, 0.22), pattern: (a, t) => Math.abs(Math.sin(a * 2.5 + t * 2)) }),
    ...[-1, 1].flatMap((s) => [0, 1, 2, 3].map((k) => layHead(leaf('leaf', T(k % 2 ? P.trim : P.main), 0.54 - k * 0.075, 0.15, { curl: 0.2, dish: 0.35, tip: T(P.light), rib: T(P.light) }), s * (1.05 + k * 0.2), 0.62 + k * 0.12, { gap: 0.09, tilt: 0.6, down: false, roll: s * (-0.6 - k * 0.24) }))), ...accent(...onHead(0, 0.5, 0.17).toArray(), 1.2, [-0.6, 0, 0])],
  emberHelm: ({ T }) => [   // a dragon's head for a helm: black plate with the fire behind it, a snout for a visor, great horns
    ...greatHelm({ main: T(0x2e1f1d), light: T(0x58403a), trim: T(0xe0702a), dark: 0xffb23e, shine: true, comb: false, slits: 0, jut: 0.1, ears: { cut: 'fin', h: 0.29, r: 0.1, inside: 0xe0702a }, pattern: (a, t) => 0.5 + 0.5 * Math.sin(a * 9) * Math.sin(t * 16) }),
    ...[-1, 1].flatMap((s) => [dye(rod(0, [onHead(s * 0.95, 0.42, 0.04).toArray(), [s * 0.24, 0.12, 0.02], [s * 0.34, 0.27, -0.05], [s * 0.27, 0.46, -0.02]], [0.068, 0.005], 9), (x, y) => mix(T(0x3a2826), T(0xffb04a), clamp((y - 0.08) * 3.6))), glow(ball(0xffd860, ...onHead(s * 0.42, 0.46, 0.15).toArray(), 0.046, 1.3, 0.75, 0.8)), rod(T(0x241614), [onHead(s * 0.18, 0.5, 0.18).toArray(), onHead(s * 0.42, 0.38, 0.175).toArray(), onHead(s * 0.72, 0.36, 0.14).toArray()], [0.03, 0.012], 6), ball(T(0x43302c), ...onHead(s * 0.13, 0.7, 0.2).toArray(), 0.042, 1, 0.8, 1, 9), glow(ball(0xff8a2e, ...onHead(s * 0.14, 0.72, 0.236).toArray(), 0.015)), rod(T(0xfff0d0), [onHead(s * 0.34, 0.77, 0.13).toArray(), onHead(s * 0.35, 0.92, 0.14).toArray()], [0.02, 0.002], 5)]),
    ...[0, 1, 2, 3, 4].map((k) => layHead(leaf('leaf', T(0xff8a2e), 0.17 - 0.015 * k, 0.07, { tip: T(0xffd86a), curl: 0.2 }), PI, 0.02 + k * 0.29, { gap: 0.06, tilt: 1.2 }))],
});
export const hasHat = (arch) => !!H[arch];
export function hatParts(arch, ctx, rarity = null) { const out = H[arch](ctx); if (rarity !== null) { const p = onHead(0.62, 0.5, 0.044); out.push(...gem(rarity, p.x, p.y, p.z, 0.85, -0.5)); } return out; }

// ---- shoulder guards and cuffs: they ride the arm, so a swing lifts them and nothing cuts through ------------------------
// The guard sits on the shoulder's pivot, the cuff on the forearm between the elbow (0,0,0) and the paw F.
const dome = (T, c, s, r0, lip) => { const r = r0 * 1.12; const g = new THREE.SphereGeometry(r, 12, 6, 0, TAU, 0, PI * 0.5); return [dye(put(g, s * 0.05, 0.006, 0, 0, 0, -s * 0.72), typeof c === 'function' ? c : T(c)), ring(T(lip), s * 0.05, 0.006, 0, r, 0.011, PI / 2, 0, -s * 0.72)]; };
const fan = (T, kind, s, n, len, w, c, tip) => Array.from({ length: n }, (_, i) => put(leaf(kind, T(typeof c === 'function' ? c(i) : c), len * (1 - i * 0.06), w, { curl: -0.22, tip: T(tip) }), 0, 0, 0, 0, 0, 0).applyMatrix4(new THREE.Matrix4().makeRotationX(PI)).applyMatrix4(new THREE.Matrix4().makeRotationY(PI)).applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, 0.1)).applyMatrix4(new THREE.Matrix4().makeRotationX(-0.5)).applyMatrix4(new THREE.Matrix4().makeRotationY(s * (PI / 2 + (i - (n - 1) / 2) * 0.62))).translate(s * 0.045, 0.07, 0));
// three plates, each over the last: a real shoulder for a knight
const pauldron = (T, s, c, hi, lip) => [...dome(T, (x, y) => mix(T(c), T(hi), clamp(0.2 + y * 6)), s, 0.165, lip), ...[0, 1].flatMap((k) => { const g = new THREE.SphereGeometry(0.186 + k * 0.006, 14, 4, 0, TAU, PI * 0.36, PI * 0.2); return [dye(put(g, s * (0.056 + k * 0.034), -0.012 - k * 0.052, 0, 0, 0, -s * (0.78 + k * 0.12)), (x, y, z, i) => mix(T(c), T(hi), 0.6 - 0.3 * k))]; })];
const G = {
  knightPlate: (s, { T }) => pauldron(T, s, 0x74828f, 0xe6edf2, GOLD),
  nutshellPlate: (s, { T }) => dome(T, (x, y, z) => mix(T(0x86592a), T(0xdab070), clamp(0.5 + 0.5 * Math.cos(Math.atan2(z, x) * 7))), s, 0.145, 0x5a3820),
  oakenPlate: (s, { T, P }) => [...dome(T, P.light, s, 0.15, GOLD), ...fan(T, 'oak', s, 4, 0.25, 0.17, (i) => (i % 2 ? 0x6fa23c : 0x86b84a), 0xc8c860)],
  moonscaleMantle: (s, { T, P }) => [...dome(T, P.main, s, 0.15, 0x4a5aa8), ...fan(T, 'scale', s, 5, 0.2, 0.16, (i) => (i % 2 ? P.main : P.trim), 0xf2faff)],
  rootscaleMantle: (s, { T, P }) => [...dome(T, P.light, s, 0.145, 0x5a4630), ...[-0.5, 0.1, 0.7].map((k, i) => rod(T(0x6a543a), [[s * 0.04, 0.09, k * 0.09], [s * 0.16, 0.19, k * 0.16], [s * 0.2, 0.31 - i * 0.03, k * 0.24]], [0.036, 0.005], 5))],
  shadescaleMantle: (s, { T, P }) => [...dome(T, P.main, s, 0.155, P.light), ...fan(T, 'leaf', s, 4, 0.28, 0.17, P.main, P.light), put(leaf('leaf', T(P.trim), 0.34, 0.14, { tip: T(P.light), curl: 0.2, dish: 0.35 }), s * 0.06, 0.1, 0, 0, 0, -s * 0.6), ...[-1, 1].map((k) => put(leaf('leaf', T(P.main), 0.27, 0.12, { tip: T(P.light), curl: 0.2, dish: 0.35 }), s * 0.07, 0.09, k * 0.06, k * 0.5, 0, -s * 0.85))],
  thunderplume: (s, { T, P }) => [...dome(T, P.main, s, 0.15, P.light), ...fan(T, 'feather', s, 6, 0.36, 0.14, (i) => (i % 2 ? P.trim : 0x6a90c4), 0xe8f2ff)],
  shroudmantle: (s, { T, P }) => [...dome(T, P.trim, s, 0.145, P.light), ...fan(T, 'leaf', s, 5, 0.25, 0.14, (i) => (i % 2 ? P.main : 0x8d877b), P.light), rod(T(P.light), [[s * 0.05, 0.12, 0.05], [s * 0.16, 0.2, 0.06], [s * 0.17, 0.33, 0.0]], [0.04, 0.003], 7), rod(T(P.light), [[s * 0.05, 0.12, -0.05], [s * 0.15, 0.18, -0.08], [s * 0.18, 0.27, -0.14]], [0.034, 0.003], 7)],
  rangerCoat: (s, { T }) => dome(T, 0x7a4d2a, s, 0.13, 0xe79ad6),
  sunpetalPlate: (s, { T }) => [...dome(T, 0x5f9438, s, 0.125, 0x8a5a2a), ...fan(T, 'leaf', s, 6, 0.27, 0.15, (i) => (i % 2 ? 0xf5b52a : 0xffce48), 0xffe890)],
  emberPlate: (s, { T }) => [...dome(T, 0x43302c, s, 0.15, 0xff8a2e), ...[-0.6, 0, 0.6].map((k) => dye(rod(0, [[s * 0.07, 0.1, k * 0.11], [s * 0.17, 0.19, k * 0.17], [s * 0.18, 0.32 - 0.05 * Math.abs(k), k * 0.22]], [0.044, 0.003], 6), (x, y) => mix(T(0x43302c), T(0xffa23e), clamp((y - 0.1) * 9))))],
  bramblevest: (s, { T, P }) => fan(T, 'leaf', s, 3, 0.16, 0.12, (i) => (i % 2 ? 0x6fa544 : P.light), 0xa8c868),
};
export const guardParts = (arch, side, ctx) => (G[arch] ? G[arch](side, ctx) : null);
const CUFF = { knightPlate: [0xb4bfc8, GOLD], rangerCoat: [0xb04aa0, 0xf4b4e6], sunpetalPlate: [0x5f9438, 0xffce48], emberPlate: [0x382624, 0xff8a2e], barkVest: [0x7a5530, 0xb79a68], nutshellPlate: [0x9a6a34, 0x5a3820], oakenPlate: ['main', GOLD], moonscaleMantle: ['trim', 0x4a5aa8], rootscaleMantle: ['light', 0x6a543a], shadescaleMantle: ['main', 'light'], wallowhide: ['main', 'trim'], bramblevest: ['main', 'trim'], silkweave: ['light', 0x3a3444], thunderplume: ['main', 'light'], shroudmantle: ['trim', 'light'] };
// the sleeve a raised arm shows: the garment's own cloth, shoulder to elbow (U)
const SLEEVE = { knightPlate: 0x59636e, rangerCoat: 0x4d7a3a, sunpetalPlate: 0x5f9438, emberPlate: 0x6a2c1c, barkVest: 0xd8c69a, nutshellPlate: 0x9a5834, oakenPlate: 0x3f5a2c, moonscaleMantle: 'dark', rootscaleMantle: 'dark', shadescaleMantle: 'dark', wallowhide: 'main', bramblevest: 'light', silkweave: 'main', thunderplume: 0x2c4466, shroudmantle: 'main' };
export function sleeveParts(arch, U, { T, P }) {
  const c = SLEEVE[arch]; if (c === undefined) return null; const k = T(typeof c === 'string' ? P[c] : c), at = (t) => [U.x * t, U.y * t, U.z * t];
  return [rod(k, [at(-0.1), at(0.5), at(0.98)], (t) => 0.098 - 0.014 * t, 9, 4), rod(shade(k, 0.7), [at(0.9), at(1.02)], [0.09, 0.089], 9)];
}
export function cuffParts(arch, F, { T, P }) {
  const c = CUFF[arch]; if (!c) return null; const k = (v) => T(typeof v === 'string' ? P[v] : v), A = V(F.x, F.y, F.z), at = (t) => A.clone().multiplyScalar(t).toArray();
  return [rod(k(c[0]), [at(0.3), at(0.55), at(0.8)], (t) => 0.071 - 0.012 * t, 9, 3), ...[0.31, 0.79].map((t) => rod(k(c[1]), [at(t - 0.035), at(t + 0.035)], [t < 0.5 ? 0.079 : 0.066, t < 0.5 ? 0.079 : 0.066], 9))];
}
