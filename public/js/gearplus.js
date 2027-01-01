import * as THREE from 'three';
import { V, PI, TAU, clamp, ease, lerp, mix, shade, geo, rod, leaf, ball, dye, arc, glow, GOLD } from './gearcut.js';

// ---- the tail ------------------------------------------------------------------------------------------------------------
const RN = 26, SD = 14, UP = PI / 2;   // (sculpt.js tailGeo's grid, its first vertices; A = PI/2 is the side away from the back)
// HOW HIGH THE FUR STANDS over the tail's skin, by length and round it, at rest: the armour is laid over the fur, not in it
const furs = new WeakMap(), FT = 14, FA = 14;
function furOf(g) {
  let H = furs.get(g); if (H) return H;
  const p = g.attributes.position, n0 = (RN + 1) * (SD + 1), mid = [], at = (n) => V(p.getX(n), p.getY(n), p.getZ(n)), v = V(0, 0, 0); H = new Float32Array(FT * FA);
  for (let i = 0; i <= RN; i++) { const c = V(0, 0, 0); for (let j = 0; j < SD; j++) c.add(at(i * (SD + 1) + j)); mid.push(c.multiplyScalar(1 / SD)); }
  const skin = Array.from({ length: n0 }, (_, n) => at(n));
  for (let n = n0; n < p.count; n++) {
    v.set(p.getX(n), p.getY(n), p.getZ(n)); let b = 9, k = 0; for (let m = 0; m < n0; m++) { const d = skin[m].distanceToSquared(v); if (d < b) { b = d; k = m; } }
    const i = Math.floor(k / (SD + 1)), h = v.distanceTo(mid[i]) - skin[k].distanceTo(mid[i]), q = Math.round(i / RN * (FT - 1)) * FA + (k % (SD + 1)) % SD; if (h > H[q]) H[q] = h;
  }
  const G = (K, i, j) => K[clamp(i, 0, FT - 1) * FA + (j + FA) % FA];
  for (const how of [(a) => Math.max(...a), (a) => a.reduce((x, y) => x + y, 0) / a.length]) { const K = H.slice(); for (let i = 0; i < FT; i++) for (let j = 0; j < FA; j++) { const a = []; for (let e = -1; e <= 1; e++) for (let f = -1; f <= 1; f++) a.push(G(K, i + e, j + f)); H[i * FA + j] = how(a); } }
  furs.set(g, H); return H;
}
export function tailFit(tail, k = -1) {
  const g = tail.geometry, p = g.attributes.position, d = k < 0 ? null : g.morphAttributes.position[k];
  const at = (i, j) => { const n = i * (SD + 1) + j; return V(p.getX(n) + (d ? d.getX(n) : 0), p.getY(n) + (d ? d.getY(n) : 0), p.getZ(n) + (d ? d.getZ(n) : 0)); };
  const mid = Array.from({ length: RN + 1 }, (_, i) => { const c = V(0, 0, 0); for (let j = 0; j < SD; j++) c.add(at(i, j)); return c.multiplyScalar(1 / SD); });
  const skin = (t, A) => { const u = clamp((t + 0.07) / 1.07 * RN, 0, RN - 1e-3), v = ((A % TAU + TAU) % TAU) / TAU * SD, i = Math.floor(u), j = Math.floor(v), f = u - i, h = v - j; return at(i, j).lerp(at(i, j + 1), h).lerp(at(i + 1, j).lerp(at(i + 1, j + 1), h), f); };
  const axis = (t) => { const u = clamp((t + 0.07) / 1.07 * RN, 0, RN - 1e-3), i = Math.floor(u); return mid[i].clone().lerp(mid[i + 1], u - i); };
  // how far out the fur stands is smoothed round the tail, so a plate is a clean arch and not a bundle of hair
  // (the pieces are written in armour lengths: 0 the root, 0.45 where the last one lies, up where the tail stands and you see it)
  const FUR = furOf(g), fur = (t, A) => { const u = clamp((t + 0.07) / 1.07 * (FT - 1), 0, FT - 1.001), v = ((A % TAU + TAU) % TAU) / TAU * FA, i = Math.floor(u), j = Math.floor(v), f = u - i, q = v - j, S = (e, w) => FUR[e * FA + w % FA]; return lerp(lerp(S(i, j), S(i, j + 1), q), lerp(S(i + 1, j), S(i + 1, j + 1), q), f); };
  const style = tail.userData.style, far = style === 3 ? (t) => 0.13 + t * 1.3 : (t) => 0.02 + t * 1.42;   // (the fluffiest tail lies along the floor before it stands up)
  const point = (t, A, h = 0, tight = 0) => { t = far(t); h += Math.max(0, fur(t, A) - 0.03) * (1 - tight); const c = axis(t), s = skin(t, A).sub(c), r = s.length() || 1e-6; return c.add(s.multiplyScalar((r + h) / r)); };
  // (x across, y down the tail toward its tip, z out of it)
  const frame = (t, A, h = 0) => { const o = point(t, A, h); t = far(t); const y = axis(t + 0.03).sub(axis(t - 0.03)).normalize(), z = o.clone().sub(axis(t)); z.addScaledVector(y, -z.dot(y)).normalize(); return new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z).setPosition(o); };
  return { point, frame, style };
}
// THE OTHER SIDE OF THE TAIL. At a gallop the tail streams out behind and the side that lay against the back is the one you
// see, so every suit is laid down both.
// (Standing still that side is up against the back: there the pieces lie flat and carry no spikes, and on the curled tail,
// which stands closest, they stop half way.)
const over = (F) => { const k = F.style === 5 ? 0.5 : 1, lie = (h) => (h > 0 ? h * 0.5 : h); return { top: true, point: (t, A, h = 0) => F.point(t * k, A + PI, lie(h)), frame: (t, A, h = 0) => F.frame(t * k, A + PI, lie(h)) }; };
// Something each side that stands out past the brush, so that from straight behind, at a run, you still see what you wear.
const wings = (F, ts, make, lift = 0.75, turn = 0.35, low = 0.12) => (F.top ? [] : ts.flatMap((t, k) => [-1, 1].map((s) => on(F, lying(make(k, s).rotateZ(-s * turn), lift), t, UP + s * (PI / 2 - low), 0.02))));
// (a strap is drawn tight into the fur) a sleeve all the way round
function sleeve(F, { t0, t1, h = 0.012, c, nu = 26, nv = 8 }) {
  const pos = [], cs = [], idx = [], K = new THREE.Color();
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const t = j / nv, p = F.point(lerp(t0, t1, t), i / nu * TAU, h - (j === 0 || j === nv ? 0.04 : 0)); pos.push(p.x, p.y, p.z); K.set(c(i / nu * TAU, t)); cs.push(K.r, K.g, K.b); }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = geo(pos, idx); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3)); return g;
}
// polished steel: a hard bright streak, and dark toward the hem
const steel = (lo, hi) => (a, t) => mix(mix(lo, hi, clamp(0.85 - Math.abs(a - 0.15) * 0.8 - 0.45 * t)), 0xffffff, 0.85 * clamp(1 - Math.abs(a + 0.28 - 0.12 * t) / 0.09) * (1 - t * 0.5));
// an arched plate over the back of the tail, from t0 to t1, `half` round each side; its hem dips to a point by `dip`
function lame(F, { t0, t1, half = 1.2, h = 0.05, dip = 0, bulge = 0.03, c, lip, nu = 16, nv = 4 }) {
  const pos = [], cs = [], idx = [], K = new THREE.Color(), w = nv + 3;
  for (let i = -1; i <= nu + 1; i++) for (let j = -1; j <= nv + 1; j++) {
    const u = clamp(i / nu), t = clamp(j / nv), a = (u - 0.5) * 2, out = i < 0 || j < 0 || i > nu || j > nv, end = 1 - Math.abs(a) ** 3;
    const p = F.point(lerp(t0, t1 + dip * end, t), UP + a * half, h + bulge * t * end - (out ? 0.03 : 0)), q = typeof c === 'function' ? c(a, t) : c;
    pos.push(p.x, p.y, p.z); K.set(out ? shade(q, 0.5) : lip !== undefined && (j === nv || i === 0 || i === nu) ? lip : q); cs.push(K.r, K.g, K.b);
  }
  for (let i = 0; i < nu + 2; i++) for (let j = 0; j < w - 1; j++) { const a = i * w + j, b = a + w; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = geo(pos, idx); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3)); return g;
}
const strap = (F, t, c, h = 0.03, r = 0.022) => F.top ? null : rod(c, arc(18, (q) => F.point(t, q * TAU, h, 0.55).toArray()), [r, r], 6, 30);
const on = (F, g, t, A, h = 0) => (F.top && g.userData.spike ? null : g.applyMatrix4(F.frame(t, A, h)));
const spike = (c, tip, len, r, lean = 0.5) => { const g = dye(new THREE.ConeGeometry(r, len, 6).translate(0, len / 2 - 0.02, 0).applyMatrix4(new THREE.Matrix4().makeRotationX(PI / 2 - lean)), (x, y, z) => mix(c, tip, clamp(z / len * 1.5 - 0.3))); g.userData.spike = true; return g; };
const lying = (g, lift = 0.5) => g.applyMatrix4(new THREE.Matrix4().makeRotationX(lift));   // a leaf along +y, lifted off the tail
const fanOf = (F, n, t, spread, h, make) => Array.from({ length: n }, (_, i) => { const a = n > 1 ? (i / (n - 1) - 0.5) * 2 : 0; return on(F, make(i, a), t, UP + a * spread, h); });
const TAIL = {
  // the first suits: what a young sqwirl could tie on by itself
  mossCloak: ({ T, F }) => [strap(F, 0.24, T(0x5a7a2c), 0.03, 0.03), ...wings(F, [0.2, 0.32], (k) => leaf('leaf', T(k ? 0xa6d84e : 0x7fbb42), 0.5 - k * 0.06, 0.3, { curl: 0.2, dish: 0.2, tip: T(0xe0f09a) })),
    ...fanOf(F, 5, 0.26, 1.0, 0.03, (i, a) => lying(leaf('leaf', T(i % 2 ? 0x8fcb52 : 0x5f9e38), 0.34 - 0.06 * Math.abs(a), 0.19, { curl: -0.15, dish: 0.2, tip: T(0xc8e07a) }).rotateZ(-a * 0.5), 0.4)), ...[-0.13, 0.13].map((a) => on(F, ball(T(0xd8433c), 0, 0, 0, 0.048), 0.23, UP + a, 0.07))],
  wallowhide: ({ T, P, F }) => [strap(F, 0.2, T(0x8a7a4a), 0.03, 0.03),   // (lily pads, one in flower, and reeds)
    ...[[0.21, 0, 0.17], [0.3, 0.5, 0.13], [0.3, -0.5, 0.13]].map(([t, a, r], i) => on(F, dye(new THREE.CylinderGeometry(r, r * 0.92, 0.022, 14, 1, false, 0.25, TAU - 0.5).applyMatrix4(new THREE.Matrix4().makeRotationX(PI / 2 - 0.25)), (x, y) => mix(T(P.main), T(0x9fd05a), clamp(Math.hypot(x, y) / r))), t, UP + a, 0.015 + i * 0.012)),
    ...(F.top ? [] : Array.from({ length: 7 }, (_, k) => on(F, leaf('leaf', T(k % 2 ? 0xf8c8dc : 0xfff0f6), 0.13, 0.06, { curl: 0.5, tip: T(0xffffff) }).applyMatrix4(new THREE.Matrix4().makeRotationX(0.75)).applyMatrix4(new THREE.Matrix4().makeRotationZ(k / 7 * TAU)), 0.21, UP, 0.035))), on(F, ball(T(0xf6d85a), 0, 0, 0, 0.034), 0.21, UP, 0.065),
    ...wings(F, [0.22, 0.33], (k) => leaf('feather', T(k ? 0xb08a4a : 0x6f9a3a), 0.46, 0.09, { curl: 0.2, tip: T(0xd8c07a) }))],
  barkVest: ({ T, F }) => [...[[0.12, 0.22], [0.235, 0.33]].map(([t0, t1], i) => lame(F, { t0, t1, half: 1.15 - i * 0.12, h: 0.04, c: (a, t) => mix(T(0x4a3420), T(0x9a7a50), clamp(0.5 + 0.5 * Math.sin(a * 17 + 2 * Math.sin(t * 5)))), lip: T(0xe0cfa0) })),   // (toadstools on an old log)
    ...(F.top ? [] : [[0.2, 0.25, 0.1], [0.25, -0.3, 0.075], [0.31, 0.12, 0.06]].flatMap(([t, a, r]) => { const M = new THREE.Matrix4().makeRotationX(PI / 2 - 0.35); return [on(F, dye(new THREE.CylinderGeometry(r * 0.32, r * 0.42, r * 1.3, 8).applyMatrix4(M).translate(0, 0, r * 0.5), () => T(0xf0e2c0)), t, UP + a, 0.06),
      on(F, dye(new THREE.SphereGeometry(r, 12, 6, 0, TAU, 0, PI * 0.55).applyMatrix4(M).translate(0, r * 0.35, r), (x, y, z) => mix(T(0xb8342a), T(0xe8604a), clamp(z / r - 0.8))), t, UP + a, 0.06), ...[[0, 0.2], [0.55, 0.9], [-0.6, 0.8]].map(([x, u]) => on(F, ball(T(0xfff2dc), x * r, r * (0.35 + 0.8 * (1 - u) * 0.6), r * (1 + 0.95 * Math.sqrt(Math.max(0.1, 1 - x * x - 0.2))), r * 0.16, 1, 1, 0.7, 6), t, UP + a, 0.06))]; })),
    ...wings(F, [0.3], () => leaf('leaf', T(0x6f8f3a), 0.36, 0.17, { curl: 0.2, tip: T(0xb8c860) }))],
  bramblevest: ({ T, P, F }) => [...(F.top ? [] : [0, 1, 2].map((k) => rod(T([P.main, P.trim, P.light][k]), arc(30, (q) => F.point(0.12 + q * 0.27, k * TAU / 3 + q * TAU * 1.25, 0.05).toArray()), (q) => 0.034 - 0.014 * q, 6, 40))),
    ...[0.15, 0.22, 0.3, 0.37].flatMap((t, i) => [-1, 0, 1].map((s) => on(F, spike(T(0x6a4a2a), T(0xf0e0b0), 0.17, 0.034, 0.7), t, UP + s * 0.75 + 0.2 * (i % 2), 0.05))),
    ...[[0.2, 0, 0.085, 0xe0567e], [0.29, 0.5, 0.065, 0xf08aa8], [0.3, -0.45, 0.07, 0xd8486e]].flatMap(([t, a, r, c]) => [...[0, 1, 2, 3, 4].map((k) => on(F, ball(T(k % 2 ? c : mix(c, 0xffffff, 0.2)), Math.cos(k * 1.257) * r * 0.75, Math.sin(k * 1.257) * r * 0.75, 0, r * 0.8, 1, 1, 0.7, 7), t, UP + a, 0.08)), on(F, ball(T(0xffd9a0), 0, 0, r * 0.45, r * 0.5), t, UP + a, 0.08)]),
    ...wings(F, [0.24, 0.35], (k) => leaf('leaf', T(k ? 0x8fbf4e : 0x5f8f3a), 0.42 - k * 0.05, 0.18, { curl: 0.2, tip: T(0xd0e08a) }))],
  nutshellPlate: ({ T, F }) => [...wings(F, [0.24, 0.35], (k) => leaf('leaf', T(k ? 0xecc88a : 0xb98a4c), 0.46 - k * 0.05, 0.28, { curl: 0.1, dish: 0.35, tip: T(0xf0d8a0), rib: T(0x5b6068) })), ...[[0.15, 0.25], [0.255, 0.35]].map(([t0, t1], i) => lame(F, { t0, t1, half: 1.25 - i * 0.12, dip: 0.02, c: (a, t) => mix(T(0x86592a), T(0xdab070), clamp(0.5 + 0.5 * Math.cos(a * 13))), lip: T(0x5b6068) })), on(F, ball(T(0x6d737c), 0, 0, 0, 0.04, 1, 1, 0.7), 0.3, UP, 0.085)],
  silkweave: ({ T, P, F }) => [...wings(F, [0.2, 0.28, 0.36], () => rod(T(0x3a3444), [[0, 0, 0], [0, 0.2, 0.13], [0, 0.4, 0.05], [0, 0.52, -0.12]], (q) => 0.03 - 0.024 * q + 0.008 * Math.max(0, Math.sin(q * PI * 3)), 5, 10), 0.7, 0.5),   // (the brood mother has the brush in her arms)
    ...[0.16, 0.2, 0.24].map((t) => strap(F, t, T(P.light), 0.02, 0.026)), on(F, dye(new THREE.SphereGeometry(0.07, 10, 7).scale(1, 1.25, 0.7), (x, y, z, i) => mix(T(0x2a2432), T(0x5a4a78), clamp(z * 12))), 0.2, UP, 0.05), ...[-1, 1].flatMap((s) => [0, 1, 2].map((k) => on(F, rod(T(0x3a3444), [[s * 0.04, (k - 1) * 0.03, 0.02], [s * 0.13, (k - 1) * 0.1, 0.07], [s * 0.2, (k - 1) * 0.17, -0.02]], [0.014, 0.005], 5), 0.2, UP, 0.05)))],
  rangerCoat: ({ T, F }) => [...wings(F, [0.24, 0.36], (k) => leaf('leaf', T(k ? 0xe79ad6 : 0x6fa544), 0.52 - k * 0.05, 0.27, { curl: 0.15, dish: 0.2, tip: T(k ? 0xffe4f6 : 0xd9e08a) })), strap(F, 0.27, T(0x7a4d2a), 0.03, 0.03),   // a strap of foxglove bells
    ...fanOf(F, 3, 0.27, 0.75, -0.01, (i, a) => dye(new THREE.ConeGeometry(0.105, 0.25, 9, 3, true).translate(0, -0.11, 0).applyMatrix4(new THREE.Matrix4().makeRotationX(0.12)), (x, y, z, n) => mix(T(0xf4b4e6), T(0xb04aa0), clamp(1 + y * 5.5 + 0.12 * Math.sin(n))))),
    ...fanOf(F, 5, 0.285, 1.0, 0.045, (i, a) => lying(leaf('leaf', T(i % 2 ? 0x8fbf4e : 0x5f9438), 0.24, 0.13, { curl: -0.2, tip: T(0xd9e08a) }).rotateZ(-a * 0.5), 0.4))],
  oakenPlate: ({ T, P, F }) => [
    ...wings(F, [0.26, 0.38], (k) => leaf('oak', T(k ? 0xd08a34 : 0x86b84a), 0.46 - k * 0.05, 0.27, { curl: 0.15, tip: T(0xf0d070) })),
    ...[[0.10, 0.20], [0.21, 0.31]].map(([t0, t1], i) => lame(F, { t0, t1, half: 1.3 - i * 0.12, dip: 0.03, c: (a, t) => mix(T(0x8f6432), T(0xecc890), clamp(0.5 + 0.5 * Math.sin(a * 9 + 3 * Math.sin(t * 5)))), lip: T(GOLD) })),
    ...fanOf(F, 5, 0.33, 0.95, 0.05, (i, a) => lying(leaf('oak', T([0xd08a34, 0x86b84a, 0xe0b04a, 0x86b84a, 0xd08a34][i]), 0.3 - 0.05 * Math.abs(a), 0.2, { curl: -0.2, tip: T(0xf0d070) }).rotateZ(-a * 0.5), 0.35)), on(F, ball(T(GOLD), 0, 0, 0, 0.05, 1, 1.2, 0.8), 0.33, UP, 0.08)],
  knightPlate: ({ T, F }) => [
    ...[[0.09, 0.18], [0.185, 0.275], [0.28, 0.37]].map(([t0, t1], i) => lame(F, { t0, t1, half: 1.35 - i * 0.13, dip: 0.035, bulge: 0.04, c: steel(T(0x5f6e7c), T(0xdde6ee)), lip: T(GOLD) })),
    ...[0.16, 0.255, 0.35].map((t) => on(F, spike(T(0x9aa6b0), T(0xffffff), 0.24, 0.056, 0.6), t, UP, 0.06)),
    ...wings(F, [0.3, 0.42], (k) => leaf('feather', T(k ? 0x3f6fe0 : 0x2a4fb0), 0.5 - k * 0.06, 0.17, { curl: 0.15, dish: 0.25, tip: T(0xc8dcff), rib: T(GOLD) })),   // (his colours, flying)
    strap(F, 0.4, T(0x2a4fb0), 0.03, 0.03), ...[-1, 1].map((s) => on(F, lying(leaf('feather', T(0x3f6fe0), 0.3, 0.12, { curl: 0.2, tip: T(0xa8c8ff) }).rotateZ(-s * 0.55), 0.25), 0.4, UP + s * 0.16, 0.05)), on(F, ball(T(GOLD), 0, 0, 0, 0.055), 0.4, UP, 0.06)],
  moonscaleMantle: ({ T, P, F }) => [
    ...[0.38, 0.325, 0.27, 0.215, 0.16].flatMap((t, r) => fanOf(F, 5 - (r % 2), t, 1.08 - 0.22 * (r % 2), 0.03 + 0.006 * r, (i, a) => lying(leaf('scale', T(mix(P.main, 0xffffff, 0.75 - 0.15 * r)), 0.27, 0.27, { curl: -0.1, dish: 0.25, tip: T(0xf6fbff), rib: T(0x4a5aa8) }), 0.2))), strap(F, 0.15, T(0x4a5aa8), 0.045, 0.028),
    on(F, glow(rod(0xdff0ff, arc(12, (q) => { const a = -PI * 0.12 + q * PI * 1.24; return [Math.cos(a) * 0.14, Math.sin(a) * -0.14 + 0.05, 0.06 + 0.03 * Math.abs(Math.cos(a))]; }), (q) => 0.005 + 0.032 * Math.sin(q * PI), 6, 16)), 0.32, UP, 0.07)],
  sunpetalPlate: ({ T, F }) => [...wings(F, [0.26, 0.39], (k) => leaf('leaf', T(k ? 0xffd04e : 0xf5ad22), 0.46 - k * 0.05, 0.22, { curl: 0.12, dish: 0.2, tip: T(0xffee9a), rib: T(0xe09a20) })), strap(F, 0.17, T(0x5f9438), 0.03, 0.032), strap(F, 0.3, T(0x5f9438), 0.03, 0.028),
    ...[[0.18, 0.3, 0.5], [0.31, 0.27, 0.62]].flatMap(([t, L, lift], r) => fanOf(F, 6, t, 1.32, 0.035, (i, a) => lying(leaf('leaf', T((i + r) % 2 ? 0xf5b52a : 0xffd04e), L, 0.17, { curl: 0.15, dish: 0.2, tip: T(0xffee9a), rib: T(0xe09a20) }).rotateZ(-a * 0.25), lift))), on(F, dye(new THREE.SphereGeometry(0.075, 10, 6).scale(1, 1, 0.6), (x, y, z, i) => mix(T(0x4a2c16), T(0x9a6230), clamp(0.5 + 0.5 * Math.sin(i * 2.4)))), 0.31, UP, 0.07)],
  rootscaleMantle: ({ T, P, F }) => [...wings(F, [0.24, 0.38], (k) => dye(new THREE.OctahedronGeometry(0.075, 0).scale(0.9, 3.1 - k * 0.5, 0.7).translate(0, 0.2, 0), (x, y) => mix(0xff5a1e, 0xffd870, clamp(y * 2.6))), 0.9),   // the whole root of the tail grown over, the fire showing through the weave
    F.top ? null : sleeve(F, { t0: 0.09, t1: 0.41, c: (A, t) => mix(T(0x3a1408), 0xffa02e, clamp(0.55 + 0.5 * Math.sin(A * 3 + t * 9) * Math.cos(A * 2 - t * 7))), nu: 28 }),
    ...(F.top ? [] : [-1, 1].flatMap((s) => [0, 1, 2, 3].map((k) => rod(T([0x5a4028, 0x3f2c1c, 0x6e5234, 0x4a3420][k]), arc(16, (q) => F.point(0.075 + q * 0.36, k * TAU / 4 + s * q * 3.3, 0.04 + 0.012 * Math.sin(q * 22 + k * PI)).toArray()), (q) => 0.042 * (1 - q * 0.75) + 0.006, 6, 26)))),
    ...[[0.17, -0.42], [0.25, 0.42], [0.33, -0.36], [0.4, 0.25]].flatMap(([t, a], i) => [on(F, dye(new THREE.SphereGeometry(0.075 - 0.008 * i, 8, 6).scale(1, 1.1, 0.7), (x, y, z) => mix(T(0x33220f), T(0x7d6040), clamp(z * 14))), t, UP + a, 0.05), on(F, glow(dye(new THREE.OctahedronGeometry(0.075 - 0.008 * i, 0).scale(0.7, 0.7, 2.1).applyMatrix4(new THREE.Matrix4().makeRotationX(-0.7)), (x, y, z) => mix(0xff5a1e, 0xffe27a, clamp(z * 7 + 0.3)))), t, UP + a, 0.12)])],
  thunderplume: ({ T, P, F }) => [
    lame(F, { t0: 0.13, t1: 0.22, half: 1.35, c: (a, t) => mix(T(P.main), T(P.light), clamp(0.7 - Math.abs(a) + 0.2 * t)), lip: T(0xfff0b0) }), on(F, glow(dye(new THREE.OctahedronGeometry(0.055, 0).scale(0.9, 1.3, 0.6), (x, y, z) => mix(0x4aa8f0, 0xe0f8ff, clamp(z * 14)))), 0.18, UP, 0.075),
    ...[0.36, 0.29, 0.22].flatMap((t, r) => fanOf(F, 5 + (r % 2), t, 1.2, 0.035 + 0.008 * r, (i, a) => lying(leaf('feather', T((i + r) % 2 ? 0x8fb4e8 : 0x4f7cc0), 0.44 - 0.1 * Math.abs(a), 0.19, { curl: -0.12, dish: 0.3, tip: 0xffffff, rib: T(0x2c4466) }).rotateZ(-a * 0.55), 0.3)))],
  emberPlate: ({ T, F }) => [   // the dragon's own spine, down to where the fur takes over
    ...[[0.07, 0.16], [0.155, 0.245], [0.24, 0.33], [0.325, 0.41]].map(([t0, t1], i) => lame(F, { t0, t1, half: 1.25 - i * 0.16, dip: 0.04, bulge: 0.05, c: (a, t) => mix(T(0x2e1f1d), T(0x5a403a), clamp(t * 1.2 - 0.6 * Math.abs(a))), lip: T(0xe0702a) })),
    ...wings(F, [0.26, 0.38], (k) => leaf('leaf', T(0x43302c), 0.5 - k * 0.08, 0.15, { curl: 0.25, dish: 0.35, tip: T(0xffa83e), rib: T(0xff8a2e) }), 0.85),   // (a drake's side fins)
    ...[0.13, 0.215, 0.3, 0.385, 0.46].map((t, i) => on(F, spike(T(0x43302c), T(0xffa83e), 0.27 - 0.034 * i, 0.055 - 0.006 * i, 0.55), t, UP, i < 4 ? 0.07 : 0.02)),
    ...[0.16, 0.245, 0.33].flatMap((t) => [-1, 1].map((s) => glow(rod(0xff9a2e, arc(5, (q) => F.point(t + 0.004, UP + s * (0.12 + 0.75 * q), 0.052).toArray()), [0.012, 0.004], 5, 8))))],
  shadescaleMantle: ({ T, P, F }) => [
    ...[[0.08, 0.18], [0.175, 0.275], [0.27, 0.36]].map(([t0, t1], i) => lame(F, { t0, t1, half: 1.3 - i * 0.17, dip: 0.05, bulge: 0.05, c: (a, t) => mix(T(P.dark), T(P.main), clamp(0.3 + 0.7 * t)), lip: T(P.light) })),
    ...[0.12, 0.21, 0.3].flatMap((t, i) => [-1, 1].map((s) => on(F, lying(leaf('leaf', T(P.trim), 0.36 - i * 0.06, 0.12, { curl: 0.1, dish: 0.35, tip: T(P.light), rib: T(P.light) }).rotateZ(-s * 0.75), 0.6), t, UP + s * 0.55, 0.06))),
    ...[0.15, 0.24, 0.33].map((t, i) => on(F, glow(dye(new THREE.OctahedronGeometry(0.058 - 0.008 * i, 0).scale(0.75, 1.5, 1.1).rotateX(0.5), (x, y, z) => mix(0xb05ae8, 0xffd8ff, clamp(z * 11 + 0.1)))), t, UP, 0.095))],
  shroudmantle: ({ T, P, F }) => [...wings(F, [0.22, 0.34], (k) => rod(T(P.light), [[0, 0, 0], [0, 0.24, 0.1], [0, 0.46 - k * 0.05, 0.02]], (q) => 0.04 - 0.036 * q, 4, 5), 0.8),   // the badger king's backbone, laid down the brush on a strip of his hide, and still lit
    lame(F, { t0: 0.07, t1: 0.43, half: 0.72, h: 0.03, bulge: 0.0, c: (a, t) => mix(T(0x25231f), T(0x4a463e), clamp(0.3 + 0.7 * Math.abs(a))), nu: 6, nv: 5 }),
    ...(F.top ? [0.12, 0.2, 0.28, 0.36] : [0.1, 0.17, 0.24, 0.31, 0.38]).flatMap((t, i) => { const k = 1 - i * 0.1; return [
      on(F, dye(new THREE.SphereGeometry(0.115 * k, 8, 5).scale(1.3, 0.8, 0.75), (x, y, z) => mix(T(0x8d877b), T(0xfffbea), clamp(z * 12 + 0.1))), t, UP, 0.055), on(F, spike(T(P.light), T(0xfffbea), 0.3 * k, 0.055 * k, 0.6), t + 0.005, UP, 0.1), ...[-1, 1].map((s) => on(F, glow(ball(P.accent, s * 0.075 * k, -0.01, 0.075 * k, 0.03 * k, 1, 0.8, 0.7, 6)), t, UP, 0.055)),
      ...[-1, 1].map((s) => rod(T(mix(P.light, 0x8d877b, 0.15)), arc(7, (q) => F.point(t + 0.06 * q, UP + s * (0.12 + q * (1.3 - i * 0.1)), 0.06 + 0.03 * Math.sin(q * PI) - 0.02 * q).toArray()), (q) => (0.046 - 0.034 * q) * k, 5, 7))]; })],
};
export const hasTail = (arch) => !!TAIL[arch];
export const tailParts = (arch, ctx) => [ctx.F, over(ctx.F)].flatMap((F) => TAIL[arch]({ ...ctx, F })).filter(Boolean);

// ---- the thigh -----------------------------------------------------------------------------------------------------------
const fits = new Map(), NP = 14, NQ = 24;
// how far the leg's skin is from the hip, by the angle from straight out (p) and round it (q: 0 up, + toward the front)
export function legFit(leg, side, key) {
  const id = key + ' ' + side; if (fits.has(id)) return fits.get(id);
  const p = leg.geometry.attributes.position; let R = new Float32Array(NP * NQ);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) * side, y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, y, z); if (r < 1e-4) continue; const a = Math.acos(clamp(x / r, -1, 1)) / (PI * 0.62) * (NP - 1), q = ((Math.atan2(z, y) + TAU) % TAU) / TAU * NQ; if (a > NP - 0.5) continue; const n = Math.round(a) * NQ + Math.round(q) % NQ; R[n] = Math.max(R[n], r); }
  const mean = R.reduce((a, b) => a + b, 0) / (R.filter((r) => r > 0).length || 1);
  for (let n = 0; n < 3; n++) { const S = R.slice(); for (let i = 0; i < NP; i++) for (let j = 0; j < NQ; j++) { let s = 0, w = 0; for (let e = -1; e <= 1; e++) for (let f = -1; f <= 1; f++) { const r = R[clamp(i + e, 0, NP - 1) * NQ + (j + f + NQ) % NQ]; if (r) { s += r; w++; } } S[i * NQ + j] = w ? Math.max(s / w, n ? 0 : R[i * NQ + j]) : 0; } R = S; }
  const out = (dir) => { const x = clamp(dir.x * side, -1, 1), a = clamp(Math.acos(x) / (PI * 0.62) * (NP - 1), 0, NP - 1.001), q = ((Math.atan2(dir.z, dir.y) + TAU) % TAU) / TAU * NQ, i = Math.floor(a), j = Math.floor(q), f = a - i, h = q - j, S = (e, g) => R[e * NQ + g % NQ] || mean; return lerp(lerp(S(i, j), S(i, j + 1), h), lerp(S(i + 1, j), S(i + 1, j + 1), h), f); };
  // about the plate's middle: u across it toward the front, v down it, both in radians seen from the hip
  const mid = V(side * 0.86, 0.5, 0.06).normalize(), front = V(0, 0, 1).addScaledVector(mid, -mid.z).normalize(), down = mid.clone().cross(front).multiplyScalar(side), F = {
    point(u, v, h = 0) { u *= 1.28; v *= 1.22; const l = Math.hypot(u, v) || 1e-6, d = mid.clone().multiplyScalar(Math.cos(l)).addScaledVector(front, Math.sin(l) * u / l).addScaledVector(down, Math.sin(l) * v / l); return d.multiplyScalar(out(d) + h); },
    frame(u, v, h = 0) { const o = F.point(u, v, h), z = o.clone().normalize(), y = F.point(u, v + 0.05, h).sub(o); y.addScaledVector(z, -y.dot(z)).normalize(); return new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z).setPosition(o); },
  };
  if (F.point(0, 0.3).y > F.point(0, 0).y) down.multiplyScalar(-1);
  fits.set(id, F); return F;
}
// a shield of a plate: straight across the top, down to a point
function cuisse(F, { w = 0.62, top = -0.5, bot = 0.62, h = 0.028, bulge = 0.03, point = 0.5, c, lip, nu = 12, nv = 6 }) {
  const pos = [], cs = [], idx = [], K = new THREE.Color(), m = nv + 3;
  for (let i = -1; i <= nu + 1; i++) for (let j = -1; j <= nv + 1; j++) {
    const a = (clamp(i / nu) - 0.5) * 2, t = clamp(j / nv), out = i < 0 || j < 0 || i > nu || j > nv, wide = w * (1 - 0.35 * t * t), hem = lerp(top + 0.08 * a * a, bot - point * Math.abs(a) ** 1.6 * (bot - top) * 0.5, t);
    const p = F.point(a * wide, hem, h + bulge * (1 - a * a) * Math.sin(PI * (0.25 + 0.6 * t)) - (out ? 0.03 : 0)), q = typeof c === 'function' ? c(a, t) : c;
    pos.push(p.x, p.y, p.z); K.set(out ? shade(q, 0.5) : lip !== undefined && (i === 0 || j === 0 || i === nu || j === nv) ? lip : q); cs.push(K.r, K.g, K.b);
  }
  for (let i = 0; i < nu + 2; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = geo(pos, idx); g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3)); return g;
}
const lay = (F, g, u, v, h = 0.03, lift = 0.2) => g.applyMatrix4(new THREE.Matrix4().makeRotationX(lift)).applyMatrix4(F.frame(u, v, h));
const scales = (F, rows, make) => rows.flatMap(([v, n, w], r) => Array.from({ length: n }, (_, i) => lay(F, make(i, r), n > 1 ? lerp(-w, w, i / (n - 1)) : 0, v, 0.022 + r * -0.002, 0.18)));
const LEG = {
  nutshellPlate: ({ T, F }) => [cuisse(F, { w: 0.55, bot: 0.45, c: (a, t) => mix(T(0x86592a), T(0xdab070), clamp(0.5 + 0.5 * Math.cos(a * 9))), lip: T(0x5b6068) })],
  oakenPlate: ({ T, P, F }) => [...[-0.5, 0, 0.5].map((u, i) => lay(F, leaf('oak', T(i === 1 ? 0x86b84a : 0x6fa23c), 0.26, 0.17, { curl: -0.1, tip: T(0xd8c060) }), u, 0.12, 0.022, 0.12)), cuisse(F, { w: 0.62, bot: 0.4, c: (a, t) => mix(T(0x8f6432), T(0xecc890), clamp(0.5 + 0.5 * Math.sin(a * 5 + 3 * Math.sin(t * 5)))), lip: T(GOLD) })],
  knightPlate: ({ T, F }) => [cuisse(F, { w: 0.6, top: -0.1, bot: 0.85, h: 0.02, c: (a, t) => mix(T(0x6f7d8a), T(0xb8c4ce), clamp(1 - Math.abs(a + 0.2) - 0.3 * t)), lip: T(0x5d6771) }), cuisse(F, { w: 0.68, bot: 0.42, h: 0.042, c: steel(T(0x5f6e7c), T(0xdde6ee)), lip: T(GOLD) }), lay(F, ball(T(GOLD), 0, 0, 0, 0.03, 1, 1, 0.6), 0, -0.2, 0.085, 0)],
  moonscaleMantle: ({ T, P, F }) => scales(F, [[0.32, 3, 0.36], [0.06, 4, 0.5], [-0.2, 5, 0.58], [-0.44, 4, 0.5]], (i, r) => leaf('scale', T(mix(P.main, 0xf2faff, r * 0.24)), 0.17, 0.17, { curl: -0.1, dish: 0.22, tip: T(0xf6fbff), rib: T(0x4a5aa8) })),
  sunpetalPlate: ({ T, F }) => scales(F, [[0.02, 4, 0.5], [-0.24, 5, 0.6]], (i, r) => leaf('leaf', T((i + r) % 2 ? 0xf5b52a : 0xffce48), 0.24 - 0.03 * r, 0.14, { curl: -0.12, tip: T(0xffee9a), rib: T(0xd98a1c) })),
  rootscaleMantle: ({ T, F }) => [cuisse(F, { w: 0.55, bot: 0.5, h: 0.014, bulge: 0.01, c: (a, t) => mix(T(0x3a1a10), T(0xff7a22), clamp(1.2 * Math.sin(a * 6 + t * 4) ** 4)) }), ...[-0.5, -0.17, 0.17, 0.5].map((u, i) => rod(T(i % 2 ? 0xa3835a : 0x7d6040), arc(6, (t) => F.point(u + 0.14 * Math.sin(t * 5 + i), lerp(-0.6, 0.62 - Math.abs(u) * 0.4, t), 0.036).toArray()), (t) => 0.026 - 0.018 * t, 6, 12))],
  thunderplume: ({ T, P, F }) => [...scales(F, [[0.0, 5, 0.6]], (i) => leaf('feather', T(i % 2 ? P.trim : 0x6a90c4), 0.3, 0.13, { curl: -0.1, dish: 0.25, tip: T(0xe8f2ff), rib: T(0x2c4466) })), cuisse(F, { w: 0.66, bot: 0.15, h: 0.04, c: (a, t) => mix(T(P.main), T(P.light), clamp(0.9 - Math.abs(a))), lip: T(0xfff0b0) })],
  emberPlate: ({ T, F }) => [cuisse(F, { w: 0.58, top: 0, bot: 0.86, h: 0.018, c: (a, t) => mix(T(0x241614), T(0x4a3530), clamp(1 - Math.abs(a))), lip: T(0xe0702a) }), cuisse(F, { w: 0.68, bot: 0.4, h: 0.042, c: (a, t) => mix(T(0x2e1f1d), T(0x5a403a), clamp(1 - Math.abs(a) - 0.2 * t)), lip: T(0xe0702a) }), ...[-0.3, 0.05].map((v, i) => lay(F, spike(T(0x43302c), T(0xffa83e), 0.15 - i * 0.03, 0.036, -0.1), 0, v, 0.07, 0))],
  shadescaleMantle: ({ T, P, F }) => [cuisse(F, { w: 0.6, top: -0.05, bot: 0.88, h: 0.018, c: (a, t) => mix(T(P.main), T(P.dark), t), lip: T(P.light) }), cuisse(F, { w: 0.7, bot: 0.44, h: 0.044, c: (a, t) => mix(T(P.dark), T(P.main), clamp(1 - Math.abs(a))), lip: T(P.light) }), lay(F, glow(dye(new THREE.OctahedronGeometry(0.036, 0).scale(0.8, 1.5, 0.7), (x, y, z) => mix(0xb05ae8, 0xffd8ff, clamp(z * 16)))), 0, -0.12, 0.09, 0)],
  shroudmantle: ({ T, P, F }) => [...scales(F, [[0.1, 4, 0.5]], (i) => leaf('leaf', T(i % 2 ? P.main : P.trim), 0.24, 0.13, { curl: -0.1, tip: T(0xb5ae9f) })), cuisse(F, { w: 0.6, bot: 0.34, h: 0.036, c: (a, t) => mix(T(P.light), T(0x9a9284), clamp(Math.abs(a) * 0.8 + 0.3 * t)), lip: T(P.dark) }), ...[-1, 1].map((s) => lay(F, ball(T(P.dark), 0, 0, 0, 0.034, 1, 1.25, 0.5), s * 0.2, -0.16, 0.066, 0))],
};
export const hasLeg = (arch) => !!LEG[arch];
export const legParts = (arch, ctx) => LEG[arch](ctx);
