// THE SQWIRL'S SKIN: shared/sqwirlform.js drawn. Each rigid piece (trunk, head, hind leg) is skinned ONCE, with where its
// colours go, and kept; a sqwirl is those pieces in its own colours, spread by its chonk, so making one stays cheap.
// Then the fur: locks laid on by hand where a real one's coat breaks its outline (the ears and tail are drawn from both sides).
import * as THREE from 'three';
import { proportions } from '/shared/facegeom.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FORM, PIVOT, EYE_AT, EYE_K, ell, cap, chonkWarp, cheekShift, headSdf, headPartSdf, trunkSdf, legSdf, headPoint, skinZ, TAIL_LINES, TAIL_CURVES, tailWidth, tailAngle } from '/shared/sqwirlform.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), K = FORM.k, HK = FORM.h, HC = FORM.hc, TAU = Math.PI * 2;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const rnd = (s) => () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
const once = (fn) => { const kept = new Map(); return (key, ...a) => { if (!kept.has(key)) kept.set(key, fn(key, ...a)); return kept.get(key); }; };
const slope = (f, p, e = 0.0045) => { const g = [0, 1, 2].map((a) => { const u = p.slice(), v = p.slice(); u[a] += e; v[a] -= e; return f(u) - f(v); }), l = Math.hypot(...g) || 1; return g.map((v) => v / l); };

// surface nets: one vertex per cell the skin passes through, normals from the shape itself (so a coarse net still shades round)
function skin(f, lo, hi, h) {
  const [nx, ny, nz] = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / h) + 1), D = new Float32Array(nx * ny * nz), id = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) D[id(i, j, k)] = f([lo[0] + i * h, lo[1] + j * h, lo[2] + k * h]);
  const at = new Int32Array(nx * ny * nz).fill(-1), P = [], N = [], I = [], d = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let m = 0, x = 0, y = 0, z = 0; for (let c = 0; c < 8; c++) d[c] = D[id(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2))];
    for (let a = 0; a < 8; a++) for (let e = 1; e < 8; e <<= 1) if (!(a & e) && (d[a] < 0) !== (d[a | e] < 0)) { const t = d[a] / (d[a] - d[a | e]); x += (a & 1) + (e === 1 ? t : 0); y += (a >> 1 & 1) + (e === 2 ? t : 0); z += (a >> 2) + (e === 4 ? t : 0); m++; }
    if (!m) continue;
    const p = [lo[0] + (i + x / m) * h, lo[1] + (j + y / m) * h, lo[2] + (k + z / m) * h], n = slope(f, p), o = f(p);   // and onto the skin itself
    at[id(i, j, k)] = P.length / 3; P.push(p[0] - n[0] * o, p[1] - n[1] * o, p[2] - n[2] * o); N.push(...n);
  }
  const quad = (a, b, c, e, s) => { if (a < 0 || b < 0 || c < 0 || e < 0) return; s ? I.push(a, b, c, a, c, e) : I.push(a, c, b, a, e, c); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = D[id(i, j, k)] < 0;
    if (s !== D[id(i + 1, j, k)] < 0) quad(at[id(i, j - 1, k - 1)], at[id(i, j, k - 1)], at[id(i, j, k)], at[id(i, j - 1, k)], s);
    if (s !== D[id(i, j + 1, k)] < 0) quad(at[id(i - 1, j, k - 1)], at[id(i - 1, j, k)], at[id(i, j, k)], at[id(i, j, k - 1)], s);
    if (s !== D[id(i, j, k + 1)] < 0) quad(at[id(i - 1, j - 1, k)], at[id(i, j - 1, k)], at[id(i, j, k)], at[id(i - 1, j, k)], s);
  }
  return { P: new Float32Array(P), N: new Float32Array(N), I };
}
const geo = (P, N, C, I) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3 * 2), 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); return g; };

// ---- the coat ------------------------------------------------------------------------------------------------------------
// what a look's colours come to: the base coat, its darker back, the warmer limbs, the pale front
export function coat(furHex, bellyHex) {
  const base = new THREE.Color(furHex), lum = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b, warm = lum > 0.03 && base.r > base.b * 1.2;
  return { base, lum, cream: new THREE.Color(bellyHex), deep: base.clone().multiplyScalar(0.34), back: base.clone().multiplyScalar(0.36).lerp(new THREE.Color(0x5a4030), lum > 0.05 ? 0.25 : 0),
    limb: base.clone().lerp(new THREE.Color(0xff9a3c), warm ? 0.12 : 0) };
}
const THIGH = [[0.215, 0.225, 0.045], [0.118, 0.215, 0.200], -0.35], WHERE = 5;
// where each colour goes, for a point of the skin: [back, limb, pale, muzzle, round the eye (in eye radii)]
function where(p, n, piece) {
  const x = p[0] / K, y = p[1] / K, z = p[2] / K, ax = Math.abs(x), [nx, ny, nz] = n, hs = FORM.hs, hx = ax / hs, hy = (y - HC[1] / K) / hs, hz = (z - HC[2] / K) / hs;
  const isHead = piece === 'leg' ? 0 : ss(0.785, 0.865, y + 0.12 * z), back = 1 - (1 - 0.85 * ss(0.10, 0.85, -nz * 0.8 + ny * 0.35) * (1 - 0.5 * isHead)) * (1 - 0.55 * isHead * ss(0.55, 0.95, ny));
  const arm = piece === 'trunk' ? Math.max(0, 1 - Math.max(0, cap([ax, y, z], [0.15, 0.607, 0.056], [0.2, 0.492, 0.141], 0.08, 0.060)) / 0.02) : 0, foot = piece === 'leg' ? 1 - ss(0.075, 0.12, y) : 0;
  const thigh = piece === 'leg' ? 1 : 1 - ss(0.0, 0.02, ell([ax, y, z], ...THIGH));
  const limb = 0.9 * Math.max(arm, foot * ss(0.02, 0.1, z), 0.8 * thigh * ss(-0.10, 0.12, z)), w = 0.105 + 0.045 * ss(0.65, 0.35, y);
  const front = piece === 'leg' ? 0 : (1 - ss(w, w + 0.03, ax)) * ss(0.02, 0.10, nz * 0.7 + 0.1 + (y > 0.6 ? -ny * 0.5 : 0)) * ss(0.00, 0.07, z) * (1 - Math.max(arm, thigh)) * (1 - ss(0.775, 0.815, y) * ss(-0.15, 0.05, ny));
  const jaw = isHead * ss(-0.080, -0.098, hy + 0.10 * Math.max(0, hx - 0.02)) * ss(-0.02, 0.05, hz);
  const e = Math.hypot(Math.abs(p[0]) - EYE_AT[0], (p[1] - EYE_AT[1]) * 0.94, p[2] - EYE_AT[2]) / (0.067 * EYE_K);
  return [back, limb, Math.max(front, jaw), 0.60 * isHead * (1 - ss(0.028, 0.050, Math.hypot(hx - 0.022, hy + 0.088, hz - FORM.snout))), piece === 'head' ? e : 9];
}
const tmp = new THREE.Color();
function tint(c, w, side, patch) {
  tmp.copy(c.base).lerp(c.back, w[0]).lerp(c.limb, w[1]).lerp(c.cream, w[2]).lerp(c.cream, w[3]);
  if (patch && side === (patch === 1 ? -1 : 1)) tmp.lerp(c.cream, 1 - ss(1.52, 1.70, w[4]));
  return tmp;
}

// ---- one lock of fur: a curved, ridged leaf from `o` along `d`, shaded as the coat it lies on ----------------------------
const LOCK_S = 4, LOCK_I = []; for (let i = 0; i < LOCK_S; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k, b = a + 3; LOCK_I.push(a, a + 1, b, b, a + 1, b + 1); }
class Fur {
  constructor() { this.P = []; this.N = []; this.C = []; this.I = []; this.T = []; }
  lock(o, d, n, len, w, bend, ca, cb, m = null) {
    const at = this.P.length / 3, s = V(0, 0, 0).crossVectors(d, n).normalize(), v = V(0, 0, 0), q = V(0, 0, 0);
    for (let i = 0; i <= LOCK_S; i++) {
      const t = i / LOCK_S, r = w * (i === LOCK_S ? 0 : Math.pow(Math.sin(Math.PI * Math.min(1, 0.16 + 0.84 * t)), 0.8)); q.copy(o).addScaledVector(d, len * t).addScaledVector(n, bend * t * t * len);
      for (const [k, u] of [[-1, 0], [0, 0.42], [1, 0]]) {
        v.copy(q).addScaledVector(s, k * r).addScaledVector(n, u * r); if (m) v.applyMatrix4(m); this.P.push(v.x, v.y, v.z);
        v.copy(n).addScaledVector(s, k * 0.2).addScaledVector(d, 0.25 * t).normalize(); if (m) v.transformDirection(m); this.N.push(v.x, v.y, v.z);
        tmp.copy(ca).lerp(cb, ss(0.15, 1, t)); this.C.push(tmp.r, tmp.g, tmp.b); this.T.push(t);
      }
    }
    for (const i of LOCK_I) this.I.push(at + i);
  }
  // the same, at its lightest: five points, for a brush of hundreds
  hair(o, d, n, len, w, bend, ca, cb) {
    const at = this.P.length / 3, s = V(0, 0, 0).crossVectors(d, n).normalize(), v = V(0, 0, 0);
    for (const [k, t, r] of [[-1, 0, 0.55], [1, 0, 0.55], [-1, 0.45, 1], [1, 0.45, 1], [0, 1, 0]]) {
      v.copy(o).addScaledVector(d, len * t).addScaledVector(n, bend * t * t * len).addScaledVector(s, k * r * w); this.P.push(v.x, v.y, v.z);
      v.copy(n).addScaledVector(s, k * 0.45).addScaledVector(d, 0.25 * t).normalize(); this.N.push(v.x, v.y, v.z); tmp.copy(ca).lerp(cb, ss(0.15, 1, t)); this.C.push(tmp.r, tmp.g, tmp.b); this.T.push(t);
    }
    for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4]) this.I.push(at + i);
  }
  add(g) { const at = this.P.length / 3; for (const [k, a] of [['P', 'position'], ['N', 'normal'], ['C', 'color']]) for (const v of g.attributes[a].array) this[k].push(v); for (let i = 0; i < g.attributes.position.count; i++) this.T.push(0); for (const i of g.index.array) this.I.push(at + i); }
  geo() { return geo(this.P, this.N, this.C, this.I); }
}
// a place for a lock: a point walked onto the skin of f, its normal, and the way the hair lies there
function lie(f, x, y, z, dir) {
  const p = [x, y, z]; for (let i = 0; i < 12; i++) { const n = slope(f, p), o = f(p); for (let k = 0; k < 3; k++) p[k] -= n[k] * o; }
  const n = V(...slope(f, p)), d = V(...dir); d.addScaledVector(n, -d.dot(n)).normalize().addScaledVector(n, 0.22).normalize(); return { p, n, d };
}
const TUFTS = {   // where they go, as [x, y, z, direction, length, width], in the sculpt's own units
  trunk: () => { const out = []; for (const s of [-1, 1]) for (let i = 0; i < 5; i++) out.push([s * 0.26, 0.50 - i * 0.05, -0.16 - i * 0.015, [0, -1, -0.6], 0.06, 0.017]);
    for (let r = 0; r < 3; r++) for (let i = -2; i <= 2; i++) out.push([(i + (r % 2) * 0.5) * 0.034, 0.715 - r * 0.075, 0.24, [i * 0.08, -1, 0.1], 0.070, 0.017]); return out; },
  head: () => { const out = [], u = (x, y, z) => headPoint(x, y, z).map((v) => v / K); for (const s of [-1, 1]) for (let i = 0; i < 7; i++) { const a = i / 6; out.push([...u(s * (0.150 - 0.05 * a), -0.03 - 0.085 * a, 0.03 + 0.03 * a), [s * 0.35, -0.8, -0.75], 0.055 * FORM.hs, 0.014 * FORM.hs]); } return out; },
  leg: () => [],
};

// ---- the pieces ----------------------------------------------------------------------------------------------------------
const PIECES = {
  trunk: [(p) => Math.max(trunkSdf(p), 0.006 - p[1]), [-0.40, -0.05, -0.46], [0.40, 1.02, 0.36], 0.034],
  head: [headPartSdf, [-0.30, 0.68, -0.20], [0.30, 1.38, 0.50], 0.0225],
  leg: [(p) => Math.max(legSdf(p), 0.004 - p[1]), [0.06, -0.02, -0.24], [0.42, 0.54, 0.44], 0.0245],   // (flat underfoot)
};
const pieceOf = once((name) => {
  const [f, lo, hi, h] = PIECES[name], m = skin(f, lo, hi, h), n = m.P.length / 3, w = [], tufts = TUFTS[name]().map(([x, y, z, dir, len, wd]) => { const q = lie(f, x * K, y * K, z * K, dir); return { ...q, len: len * K, w: wd * K, at: where(q.p, q.n.toArray(), name) }; });
  for (let i = 0; i < n; i++) w.push(where([m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]], [m.N[i * 3], m.N[i * 3 + 1], m.N[i * 3 + 2]], name));
  return { ...m, w, tufts };
});
// carry a shape by a warp, normals and all
function carry(P, N, warp) {
  const Q = new Float32Array(P.length), M = new Float32Array(P.length), e = 0.003, a = V(0, 0, 0), b = V(0, 0, 0), T = V(0, 0, 0), J = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  for (let i = 0; i < P.length; i += 3) {
    const o = [P[i], P[i + 1], P[i + 2]], w = warp(o); Q[i] = w[0]; Q[i + 1] = w[1]; Q[i + 2] = w[2];
    if (w === o) { M[i] = N[i]; M[i + 1] = N[i + 1]; M[i + 2] = N[i + 2]; continue; }
    for (let c = 0; c < 3; c++) { const u = o.slice(); u[c] += e; const v = warp(u); J[c].set((v[0] - w[0]) / e, (v[1] - w[1]) / e, (v[2] - w[2]) / e); }
    T.crossVectors(J[0], J[1]).multiplyScalar(N[i + 2]).add(a.crossVectors(J[1], J[2]).multiplyScalar(N[i])).add(b.crossVectors(J[2], J[0]).multiplyScalar(N[i + 1])).normalize(); M[i] = T.x; M[i + 1] = T.y; M[i + 2] = T.z;
  }
  return [Q, M];
}
const headSOf = (bodyW) => proportions(5 + (bodyW - 1) / 0.05, 0).headS;
const shapeOf = once((key) => {   // a piece with its tufts, spread by a chonk: 'trunk 1.25'
  const [name, bw] = key.split(' '), m = pieceOf(name), f = new Fur(), flat = new THREE.Color(1, 1, 1), W = m.w.slice(); let P = [...m.P], N = [...m.N]; const I = m.I.slice(), bodyW = +bw, body = P.length / 3;
  for (const t of m.tufts) { f.lock(V(...t.p).addScaledVector(t.n, -0.004), t.d, t.n, t.len, t.w, -0.12, flat, flat); for (let i = 0; i < (LOCK_S + 1) * 3; i++) W.push(t.at); }
  for (const i of f.I) I.push(i + body); P = P.concat(f.P); N = N.concat(f.N);
  const hip = PIVOT.hip, lift = name === 'leg' ? hipAt(bodyW) : null, warp = name === 'leg' ? (p) => { const w = chonkWarp(p, bodyW), k = ss(0.07, 0.22, p[1]); return p.map((v, i) => (v - hip[i]) * (1 - k) + (w[i] - lift[i]) * k); } : name === 'head' ? (p) => {   // a big body's head is drawn larger (its group's scale); the neck under it is not
    const w = chonkWarp(p, bodyW), k = 1 - (1 - 1 / headSOf(bodyW)) * (1 - ss(-0.02, 0.13, (p[1] / K - 0.775) * 0.94 + (p[2] / K - 0.01) * 0.34)); return w.map((v, i) => PIVOT.neck[i] + (v - PIVOT.neck[i]) * (i === 1 ? 1 : k)); } : (p) => chonkWarp(p, bodyW);
  if (bodyW !== 1 || name === 'leg') [P, N] = carry(P, N, warp);
  return { P: Float32Array.from(P), N: Float32Array.from(N), I, W, body, T: f.T };
});
export const hipAt = (bodyW) => [PIVOT.hip[0] * bodyW, PIVOT.hip[1], 0.05 * K * (bodyW - 1)];
function paintPiece(s, c, patch = 0) { const C = new Float32Array(s.P.length); for (let i = 0; i < s.W.length; i++) { tint(c, s.W[i], Math.sign(s.P[i * 3]), patch); const k = i < s.body ? 1 : 1 + 0.05 * s.T[i - s.body]; C[i * 3] = tmp.r * k; C[i * 3 + 1] = tmp.g * k; C[i * 3 + 2] = tmp.b * k; } return C; }
export function trunkGeo(c, bodyW) { const s = shapeOf(`trunk ${bodyW}`); return geo(s.P, s.N, paintPiece(s, c), s.I.slice()); }
// (in the leg's own frame: the hip is its origin)
export function legGeo(c, bodyW, side) {
  const s = shapeOf(`leg ${bodyW}`), g = geo(s.P, s.N, paintPiece(s, c), s.I.slice()); if (side > 0) return g;
  g.scale(-1, 1, 1); const i = g.index.array; for (let t = 0; t < i.length; t += 3) { const q = i[t]; i[t] = i[t + 1]; i[t + 1] = q; } return g;
}
// the head, and the same head with each cheek stuffed; in body units
const cheeksOf = once((key) => { const [side, bw] = key.split(' ').map(Number), s = shapeOf(`head ${bw}`); return carry(s.P, s.N, (p) => { const d = cheekShift(p, side); return d[0] || d[1] ? [p[0] + d[0], p[1] + d[1], p[2] + d[2]] : p; }); });
export function headGeos(c, patch, bodyW) {   // (the neck under it is as thick as the body's)
  const s = shapeOf(`head ${bodyW}`), C = paintPiece(s, c, patch), cheek = (side) => { const [P, N] = cheeksOf(`${side} ${bodyW}`); return geo(P, N, C, s.I.slice()); };
  return { lean: geo(s.P, s.N, C, s.I.slice()), cheekL: cheek(-1), cheekR: cheek(1) };
}

// ---- nose, mouth, whiskers -------------------------------------------------------------------------------------------------
const NOSE = 0x3a201c, onFace = (x, y, off = 0) => { const q = headPoint(x, y, 0); return V(q[0], q[1], skinZ(headSdf, q[0], q[1], HC[2]) + off); };
const plain = (g, hex) => { const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
const noseShape = once(() => { const g = new THREE.SphereGeometry(0.0215 * HK, 16, 12); g.scale(1.15, 0.80, 0.72); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 + 12 / K * p.getY(i))); g.computeVertexNormals(); g.rotateX(0.35); g.translate(...headPoint(0, -0.042, FORM.snout + 0.040)); return plain(g, NOSE); });
export const noseGeo = () => noseShape('nose').clone();
// a thin line drawn on the face through points of the head's own frame
function line(pts, r, off = 0.001) {
  const n = pts.length, P = [], N = [], I = [], q = pts.map(([x, y]) => onFace(x, y, off)), d = V(0, 0, 0), u = V(0, 0, 0), f = V(0, 0, 1), S = 5;
  for (let i = 0; i < n; i++) { d.subVectors(q[Math.min(n - 1, i + 1)], q[Math.max(0, i - 1)]).normalize(); u.crossVectors(f, d).normalize(); const w = r * (0.5 + 0.5 * Math.sin(Math.PI * (i + 0.4) / (n - 0.2))); for (let k = 0; k < S; k++) { const a = k / S * TAU, v = u.clone().multiplyScalar(Math.sin(a)).addScaledVector(f, Math.cos(a)); N.push(v.x, v.y, v.z); v.multiplyScalar(w).add(q[i]); P.push(v.x, v.y, v.z); } }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < S; k++) { const a = i * S + k, b = i * S + (k + 1) % S; I.push(a, b, a + S, b, b + S, a + S); }
  return plain(geo(P, N, P, I), NOSE);
}
// THE MOUTH: a small soft w under the nose. Firm when determined; glad, it spreads over an open mouth with a tongue in it.
const mouthShape = once((mood) => {
  const glad = mood === 'happy', firm = mood === 'focus', pts = [], out = [], open = glad ? 1 : 0.02;
  for (let i = 0; i <= 16; i++) { const u = i / 8 - 1, a = Math.abs(u); pts.push([u * (firm ? 0.031 : 0.038), firm ? -0.087 - 0.004 * a * a : -0.0815 - (glad ? 0.004 : 0.0125) * Math.sin(Math.PI * a * 0.82) + (glad ? 0.012 : 0.0095) * a ** 3]); }
  out.push(line(pts, 0.0044 * K), line([[0, -0.060], [0, -0.068], [0, -0.075], [0, -0.083]], 0.0040 * K));
  for (const [w, top, deep, off, col] of [[0.026, -0.086, 0.028, 0.0020, 0x5a1c22], [0.014, -0.103, 0.010, 0.0036, 0xe2707a]]) {
    const P = [], N = [], I = [], put = (x, y) => { const p = onFace(x * open, glad ? y : -0.083, glad ? off : -0.012); P.push(p.x, p.y, p.z); N.push(0, -0.2, 0.98); }; put(0, top - deep * 0.4);
    for (let i = 0; i <= 12; i++) { const a = i / 12 * TAU, q = Math.sin(a); put(Math.cos(a) * w, top - (q > 0 ? deep * q : -0.003 * q)); if (i) I.push(0, i + 1, i); }
    out.push(plain(geo(P, N, P, I), col));
  }
  return mergeGeometries(out);
});
export const mouthGeo = (mood) => mouthShape(mood === 'happy' || mood === 'focus' ? mood : 'rest').clone();
const whiskerShape = once(() => {
  const out = [];
  for (const s of [-1, 1]) for (const [y, up, len] of [[-0.058, 0.05, 0.15], [-0.066, 0.015, 0.17], [-0.074, -0.03, 0.15]]) {
    const q = onFace(s * 0.046, y), c = new THREE.QuadraticBezierCurve3(V(q.x, q.y, q.z - 0.004), V(q.x + s * len * 0.55 * K, q.y + (up + 0.012) * K, q.z + 0.03), V(q.x + s * len * K, q.y + (up - 0.012) * K, q.z - 0.01));
    const g = new THREE.TubeGeometry(c, 8, 0.0021, 3); const p = g.attributes.position, t = g.attributes.uv; for (let i = 0; i < p.count; i++) { const o = c.getPoint(t.getX(i)), k = 1 - 0.75 * t.getX(i); p.setXYZ(i, o.x + (p.getX(i) - o.x) * k, o.y + (p.getY(i) - o.y) * k, o.z + (p.getZ(i) - o.z) * k); } out.push(g);
  }
  return mergeGeometries(out);
});
export const whiskerGeo = (c) => plain(whiskerShape('whiskers').clone(), c.lum < 0.05 ? 0xcfc4b6 : 0x6a4a3a);

// ---- ears: 0 round, 1 perky, 2 tall, 3 wide (a flying squirrel's: broad, thin and set to the sides), each with or without tufts (facegeom.js tuftsOf); at the back of the crown, close together --------------------------
const LEAF = [[0, -.3], [.75, -.2], [1, .06], [.98, .3], [.82, .55], [.55, .78], [.25, .94], [0, 1]], ROUND = [[0, -.3], [.8, -.2], [1, .1], [1.02, .38], [.9, .64], [.66, .84], [.34, .96], [0, 1]], WIDE = [[0, -.3], [.55, -.2], [.84, 0], [.98, .22], [1, .38], [.94, .56], [.78, .74], [.54, .88], [.27, .97], [0, 1]];
export const EAR_AT = Object.freeze([0.088, 0.128, -0.045]);
// `sweep` swings an ear about its root (1 = laid back)
export function earGeo(style, c, sweepL = 0, sweepR = 0, tufted = style === 2) {
  const f = new Fur(), R = rnd(77), blushed = new THREE.Color(0xc98570), t = style === 1 || style === 2, broad = style === 3;
  if (!(style >= 0 && style <= 3)) return null;
  for (const s of [-1, 1]) {
    const h = (style === 1 ? 0.108 : t ? 0.135 : broad ? 0.156 : 0.115) * HK, r = (broad ? 0.072 : style === 1 ? 0.056 : t ? 0.050 : 0.054) * HK, o = headPoint(s * (EAR_AT[0] + (broad ? 0.022 : 0)), EAR_AT[1] - (broad ? 0.022 : 0), EAR_AT[2]), w = s < 0 ? sweepL : sweepR;
    const M = new THREE.Matrix4().makeTranslation(...o).multiply(new THREE.Matrix4().makeRotationZ(s * 0.25 * w)).multiply(new THREE.Matrix4().makeRotationX(-0.6 * w))
      .multiply(new THREE.Matrix4().makeRotationZ(-s * (t ? 0.20 : broad ? 0.50 : 0.36))).multiply(new THREE.Matrix4().makeRotationX(-0.16)).multiply(new THREE.Matrix4().makeRotationY(s * (broad ? 0.30 : 0.62)));
    const leaf = (k, q, sq, z, fn) => { const g = new THREE.LatheGeometry((t ? LEAF : broad ? WIDE : ROUND).map(([a, b]) => new THREE.Vector2(a * r * k, b * h * q)), 14); g.scale(1, 1, sq); g.translate(0, z ? 0.004 : 0, z); g.computeVertexNormals(); const p = g.attributes.position, C = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) fn(p.getY(i) / h).toArray(C, i * 3); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); f.add(g.applyMatrix4(M)); };
    leaf(1, 1, broad ? 0.26 : 0.5, 0, (y) => tmp.copy(c.base).lerp(t ? c.deep : c.back, (t ? 0.8 : 0.5) * ss(0.25, 0.95, y)));
    leaf(broad ? 0.78 : 0.68, broad ? 0.86 : 0.80, broad ? 0.20 : 0.36, r * (t ? 0.26 : broad ? 0.125 : 0.34), (y) => tmp.copy(c.cream).lerp(blushed, 0.62).lerp(c.base, 0.25 + 0.35 * (1 - ss(-0.1, 0.4, y))));
    const dark = c.base.clone().lerp(c.deep, 0.8), up = V(0, 0.06, 1).normalize(), face = V(0, 0, 1);
    if (tufted) for (let i = 0; i < 11; i++) { const u = i / 10 * 2 - 1; f.lock(V(u * r * 0.72 * Math.sqrt(1 - 0.3 * u * u), h * (0.98 - 0.50 * u * u) - 0.02, i % 2 ? 0.006 : -0.008), V(u * 0.22, 1, -0.06).normalize(), up, (0.115 - 0.050 * Math.abs(u) + 0.012 * R()) * HK, 0.0135 * HK, -0.10, dark, c.deep, M); }
    const pale = c.cream.clone().lerp(c.base, 0.5);   // a little fluff at the root, which stays put
    for (let i = 0; i < 4; i++) f.lock(V(s * (o[0] * s - 0.012 + i * 0.008), o[1] - 0.006 - i * 0.007, o[2] + 0.012), V(s * (0.1 + i * 0.14), 1, 0.35).normalize(), face, 0.05 * HK, 0.011 * HK, 0, c.base, pale);
  }
  return f.geo();
}

// ---- the tail ---------------------------------------------------------------------------------------------------------------
// `bend(t)` is the angle it lies at, from root to tip (its own line by default); `slim` draws it in from side to side. The
// same style is always the same vertices in the same order, so every bend is a morph target of every other.
export function tailGeo(style, c, bend = null, slim = 0, sleek = 0) {
  const k = TAIL_LINES[style] ? style : 0, L = TAIL_LINES[k], len = TAIL_CURVES[k].len, th = bend || ((t) => tailAngle(k, t)), N = 48, pts = [[0, 0]], f = new Fur(), R = rnd(77), U = [];
  for (let i = 0; i < N; i++) { const a = th((i + 0.5) / N), d = len / N; pts.push([pts[i][0] + Math.cos(a) * d, pts[i][1] - Math.sin(a) * d]); }
  const at = (t) => { const a = th(Math.min(1, Math.max(0, t))), u = Math.min(N - 1e-4, Math.max(0, t * N)), i = Math.floor(u), q = u - i, o = t < 0 ? [Math.cos(a) * t * len, -Math.sin(a) * t * len] : [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * q, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * q]; return { o: V(0, o[0], o[1]), d: V(0, Math.cos(a), -Math.sin(a)), y: V(0, -Math.sin(a), -Math.cos(a)) }; };   // y: away from the back
  const gold = new THREE.Color(0xffd9a8).lerp(c.base, 0.35), tone = (t, g) => new THREE.Color().copy(c.base).lerp(c.deep, 0.72 * (1 - ss(0.10, 0.70, t))).lerp(c.cream, 0.66 * ss(0.52, 1.0, t)).lerp(gold, g * (0.10 + 0.42 * ss(0.35, 0.95, t)));
  const wide = 1 - 0.34 * slim, flat = 1 - sleek, out = (A) => [Math.cos(A) * wide, Math.sin(A) * flat], RN = 26, SD = 14, P = [], Nn = [], C = [], I = [];
  for (let i = 0; i <= RN; i++) { const t = -0.07 + 1.07 * i / RN, F = at(t), w = tailWidth(L, Math.max(0, t)) * Math.sqrt(1 - Math.max(0, (t - 0.9) / 0.1) ** 2) * (i ? 1 : 0.4), q = tone(Math.max(0, t), 0); for (let j = 0; j <= SD; j++) { const [x, y] = out(j / SD * TAU); P.push(x * w, F.o.y + F.y.y * y * w, F.o.z + F.y.z * y * w); Nn.push(x, F.y.y * y, F.y.z * y); C.push(q.r, q.g, q.b); U.push(j / SD, Math.max(0, t)); } }
  for (let i = 0; i < RN; i++) for (let j = 0; j < SD; j++) { const a = i * (SD + 1) + j, b = a + SD + 1; I.push(a, a + 1, b, b, a + 1, b + 1); }
  f.add(geo(P, Nn, C, I));
  const lock = (t, A, q, splay, ln, w, bd, m) => { const F = at(t), [x, y] = out(A), n = V(x, F.y.y * y, F.y.z * y), d = F.d.clone().addScaledVector(n, splay).normalize(), o = F.o.clone().addScaledVector(n, tailWidth(L, t) * q), nn = n.clone().normalize().addScaledVector(d, -n.dot(d)).normalize(); f.hair(o, d, nn, ln, w, bd, tone(t, 0).multiplyScalar(m), tone(t, 1).multiplyScalar(m)); for (const k of [0, 0, 0.45, 0.45, 1]) U.push(A / TAU, Math.min(1, t + ln / len * k)); };
  const rows = Math.round(30 * len / 1.46), per = 14;
  for (let i = 0; i < rows; i++) for (let j = 0; j < per; j++) {
    const t = Math.min(0.99, 0.05 + 0.93 * (i + 0.5 * R()) / rows), A = (j + (i % 2) * 0.5 + 0.4 * R()) / per * TAU, inner = Math.max(0, -Math.sin(A));   // (the side toward the back lies shorter)
    lock(t, A, 0.86, L.lie * (0.62 + 0.25 * Math.abs(Math.cos(A))) * (0.72 - 0.35 * ss(0.8, 1, t)), K * L.len * (0.08 + 0.14 * ss(0.05, 0.40, t) + 0.06 * R()) * (1 - 0.35 * inner * (t < 0.7 ? 1 : 0)), K * (0.021 + 0.008 * R()) * Math.sqrt(L.w), -0.10 + 0.1 * R(), 0.94 + 0.12 * R());
  }
  for (let i = 0; i < 44; i++) { const q = Math.sqrt((i + 0.5) / 44); lock(0.965, i * 2.39996, 0.8 * q, 0.75 * q, K * L.len * (0.16 + 0.06 * R()), K * 0.025 * Math.sqrt(L.w), 0, 0.97 + 0.06 * R()); }
  const g = f.geo(); g.attributes.uv.array.set(U); return g;
}
// where the tip of a tail lies under a bend, from its root
export function tailTip(style, bend) { const n = 48, len = TAIL_CURVES[style].len; let y = 0, z = 0; for (let i = 0; i < n; i++) { const a = bend((i + 0.5) / n); y += Math.cos(a) * len / n; z -= Math.sin(a) * len / n; } return [y, z]; }
