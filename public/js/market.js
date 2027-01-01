import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const h01 = (a, b = 0, k = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
export const CLOTH = Object.freeze([0xc8483c, 0x2f8fa0, 0xe0a030, 0x7a4a9e, 0x5a963c, 0x3a6cb4]);
const CREAM = 0xf2e4c2, WOOD = 0x7a5230, WOOD_D = 0x55371f, ROPE = 0xb09058, LAMP = 0xffcf66;
export const GOODS = Object.freeze(['fruit', 'cloth', 'pots', 'lamps', 'nuts', 'bakes']);
// which way the customer stands: yaw of the stall's front (+z)
export const FACE_YAW = Object.freeze({ s: 0, e: Math.PI / 2, n: Math.PI, w: -Math.PI / 2 });

// A bag of coloured geometry: put() pieces in a local frame, build() one mesh's worth.
function bag() {
  const parts = [], lamps = [], M = new THREE.Matrix4(), base = new THREE.Matrix4(), c = new THREE.Color();
  return {
    parts, lamps,   // lamps: where a lantern hangs, for the zone's one glow pass (world.js)
    frame(x, y, z, yaw = 0) { base.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1)); return this; },
    at(x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(base); },
    put(g0, hex, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
      const g = g0.index ? g0.toNonIndexed() : g0;
      g.applyMatrix4(M.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)).premultiply(base));
      const n = g.attributes.position.count, col = new Float32Array(n * 3); c.set(hex);
      for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); parts.push(g); return g;
    },
    build() { return parts.length ? mergeGeometries(parts) : null; },
  };
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (a, b, h, n = 7) => new THREE.CylinderGeometry(a, b, h, n);
const ball = (r, d = 1) => new THREE.IcosahedronGeometry(r, d);
const post = (B, x, z, h, r = 0.075) => { B.put(cyl(r * 0.85, r, h, 6), WOOD_D, x, h / 2, z); };

// a paper lantern: wooden caps in the solid bag, the paper in the glowing one
function lamp(B, G, x, y, z, s = 1) {
  B.put(cyl(0.012, 0.012, 0.22 * s, 4), WOOD_D, x, y + 0.29 * s, z);
  B.put(cyl(0.09 * s, 0.13 * s, 0.06 * s, 7), WOOD_D, x, y + 0.17 * s, z);
  B.put(cyl(0.1 * s, 0.07 * s, 0.05 * s, 7), WOOD_D, x, y - 0.17 * s, z);
  G.put(ball(0.175 * s, 1), LAMP, x, y, z, 0, 0, 0, 1, 0.92, 1); const w = G.at(x, y, z); G.lamps.push({ x: w.x, y: w.y, z: w.z, s });
}
// striped cloth: strips front to back over a sagging profile, and a scalloped edge hanging off the front
function awning(B, w, hex, yb, yf, zb, zf) {
  const n = Math.max(5, Math.round(w / 0.42) | 1), sw = w / n, K = 5;
  const prof = (k) => { const t = k / K; return [zb + (zf - zb) * t, yb + (yf - yb) * t - 0.13 * Math.sin(Math.PI * t)]; };
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? CREAM : hex, x = -w / 2 + sw * (i + 0.5);
    for (let k = 0; k < K; k++) {
      const [z0, y0] = prof(k), [z1, y1] = prof(k + 1), l = Math.hypot(z1 - z0, y1 - y0);
      B.put(box(sw * 1.002, 0.05, l * 1.03), c, x, (y0 + y1) / 2, (z0 + z1) / 2, -Math.atan2(y1 - y0, z1 - z0));
    }
    B.put(box(sw * 1.002, 0.17, 0.04), c, x, yf - 0.09, zf + 0.01);
    B.put(cyl(sw / 2, sw / 2, 0.04, 8), c, x, yf - 0.17, zf + 0.01, Math.PI / 2);
  }
  B.put(cyl(0.05, 0.05, w + 0.3, 6), WOOD_D, 0, yb + 0.03, zb, 0, 0, Math.PI / 2);
  B.put(cyl(0.04, 0.04, w + 0.24, 6), WOOD_D, 0, yf - 0.03, zf - 0.05, 0, 0, Math.PI / 2);
}
const crate = (B, x, y, z, w, d, tilt = 0.32) => {
  for (const [bw, bh, bd, px, py, pz] of [[w, 0.05, d, 0, 0, 0], [w, 0.2, 0.05, 0, 0.09, d / 2], [w, 0.2, 0.05, 0, 0.09, -d / 2], [0.05, 0.2, d, w / 2, 0.09, 0], [0.05, 0.2, d, -w / 2, 0.09, 0]])
    B.put(box(bw, bh, bd), 0x9a6c3c, x + px, y + py * Math.cos(tilt) - pz * Math.sin(tilt), z + pz * Math.cos(tilt) + py * Math.sin(tilt), tilt);
};
const heap = (B, x, y, z, w, d, hex, r, seed, tilt = 0.32) => {
  const nx = Math.max(2, Math.floor(w / (r * 1.75))), nz = Math.max(2, Math.floor(d / (r * 1.75)));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const px = (i + 0.5 - nx / 2) * (w / nx) * 0.94, pz = (j + 0.5 - nz / 2) * (d / nz) * 0.92, up = 0.15 + 0.07 * h01(i, j, seed);
    B.put(ball(r * 1.06, 0), hex[Math.floor(h01(j, i, seed) * hex.length)], x + px, y + up * Math.cos(tilt) - pz * Math.sin(tilt), z + pz * Math.cos(tilt) + up * Math.sin(tilt));
  }
};
// What is for sale, along a counter `w` wide whose top is at `y`. One silhouette and one hue family each.
const STOCK = {
  fruit(B, G, w, y, z, s) {
    const P = [[0xd8402e, 0xe0602c], [0xf0b42c, 0xe89a24], [0x6a3c9c, 0x8450b4], [0x7fb43a, 0x9cc84c], [0xe0486c, 0xc83458]], n = Math.max(2, Math.round(w / 0.85)), cw = w / n;
    for (let i = 0; i < n; i++) { const x = -w / 2 + cw * (i + 0.5); crate(B, x, y + 0.14, z, cw * 0.88, 0.7); heap(B, x, y + 0.14, z, cw * 0.8, 0.62, P[(i + s) % 5], 0.105, s + i); }
  },
  cloth(B, G, w, y, z, s) {
    const n = Math.max(4, Math.round(w / 0.34));
    for (let i = 0; i < n; i++) { const x = -w / 2 + (w / n) * (i + 0.5), c = CLOTH[(i * 2 + s) % 6], up = i % 3 === 1 ? 0.24 : 0;
      B.put(cyl(0.13, 0.13, 0.74, 10), c, x, y + 0.13 + up, z, Math.PI / 2); B.put(cyl(0.05, 0.05, 0.78, 6), CREAM, x, y + 0.13 + up, z, Math.PI / 2); }
    for (let i = 0; i < 3; i++) B.put(box(w / 3.4, 0.72, 0.03), CLOTH[(i * 2 + s + 1) % 6], (i - 1) * w / 3.05, y - 0.42, z + 0.5); // rugs over the front
  },
  pots(B, G, w, y, z, s) {
    const C = [0x3f93a8, 0xe8d8b0, 0xb8503a, 0x5b7fc0], n = Math.max(3, Math.round(w / 0.5));
    for (let i = 0; i < n; i++) { const x = -w / 2 + (w / n) * (i + 0.5), k = 0.8 + 0.5 * h01(i, s), c = C[(i + s) % 4], zz = z + (i % 2 ? 0.16 : -0.14);
      B.put(new THREE.LatheGeometry([[0.09, 0], [0.19, 0.1], [0.21, 0.22], [0.12, 0.36], [0.08, 0.42], [0.13, 0.47]].map(([a, b]) => new THREE.Vector2(a * k, b * k)), 10), c, x, y, zz); B.put(cyl(0.2 * k, 0.2 * k, 0.045 * k, 10), CREAM, x, y + 0.21 * k, zz); }
  },
  lamps(B, G, w, y, z, s) {
    const n = Math.max(3, Math.round(w / 0.62));
    for (let i = 0; i < n; i++) { const x = -w / 2 + (w / n) * (i + 0.5); lamp(B, G, x, y + 0.2, z + (i % 2 ? 0.14 : -0.1), 1.05 + 0.3 * h01(i, s)); lamp(B, G, x, y + 1.02 + 0.16 * (i % 2), z + 0.05, 0.9); }
  },
  nuts(B, G, w, y, z, s) {
    const n = Math.max(2, Math.round(w / 0.9));
    for (let i = 0; i < n; i++) { const x = -w / 2 + (w / n) * (i + 0.5); // open sacks, acorns to the brim
      B.put(new THREE.LatheGeometry([[0.24, 0], [0.33, 0.14], [0.3, 0.34], [0.35, 0.42], [0.31, 0.44]].map(([a, b]) => new THREE.Vector2(a, b)), 10), 0xd8c49a, x, y, z);
      for (let k = 0; k < 9; k++) { const a = k * 2.4, r = 0.075 * Math.sqrt(k); B.put(ball(0.09, 0), 0xa8642c, x + Math.cos(a) * r * 1.3, y + 0.46 - r * 0.2, z + Math.sin(a) * r * 1.3, 0, 0, 0, 1, 1.25, 1); B.put(cyl(0.05, 0.095, 0.06, 7), 0x5c3a1c, x + Math.cos(a) * r * 1.3, y + 0.54 - r * 0.2, z + Math.sin(a) * r * 1.3); } }
  },
  bakes(B, G, w, y, z, s) {
    const n = Math.max(3, Math.round(w / 0.55));
    for (let i = 0; i < n; i++) { const x = -w / 2 + (w / n) * (i + 0.5);
      if (i % 2) { B.put(cyl(0.23, 0.23, 0.16, 14), 0xf0c050, x, y + 0.09, z); B.put(cyl(0.2, 0.2, 0.14, 14), 0xe8a838, x + 0.03, y + 0.24, z - 0.04); } // cheeses
      else for (let k = 0; k < 3; k++) B.put(ball(0.15, 1), 0xc88440, x + (k - 1) * 0.12, y + 0.11 + (k === 1 ? 0.15 : 0), z + (k === 1 ? -0.02 : 0.1 - k * 0.1), 0, 0.5 * k, 0, 1.5, 0.75, 0.95); } // loaves
  },
};
// One stall at the frame's origin, front toward +z, `w` world units wide.
function stall(B, G, P, w, hex, goods, s, flag) {
  const y = 0.92, D = 0.95;
  B.put(box(w, 0.09, D + 0.12), 0x9c7044, 0, y - 0.045, 0.1);
  const n = Math.max(5, Math.round(w / 0.36));
  for (let i = 0; i < n; i++) B.put(box(w / n * 0.94, y - 0.12, 0.06), i % 2 ? WOOD : 0x86592f, -w / 2 + (w / n) * (i + 0.5), (y - 0.1) / 2, D / 2 + 0.06);
  for (const sx of [-1, 1]) { B.put(box(0.07, y - 0.1, D), WOOD, sx * (w / 2 - 0.05), (y - 0.1) / 2, 0.08); post(B, sx * (w / 2 + 0.05), -0.62, 3.05); post(B, sx * (w / 2 + 0.05), 0.98, 2.5); }
  STOCK[goods](B, G, w * 0.94, y, 0.12, s);
  awning(B, w + 0.5, hex, 3.05, 2.52, -0.72, 1.2);
  lamp(B, G, -w * 0.3, 2.1, 0.75, 0.95); lamp(B, G, w * 0.3, 2.1, 0.75, 0.95);
  // stock on the floor at one end, so the row is not a line of tables
  const e = s % 2 ? 1 : -1; B.put(cyl(0.27, 0.24, 0.62, 10), WOOD, e * (w / 2 - 0.3), 0.31, -0.55); B.put(cyl(0.285, 0.285, 0.05, 10), 0x4a4a4c, e * (w / 2 - 0.3), 0.45, -0.55);
  if (flag) { post(B, 0, -0.72, 5.7, 0.09); B.put(ball(0.13, 1), 0xf0c050, 0, 5.78, -0.72); for (const [k, c] of [[0, hex], [1, CREAM], [2, hex]]) B.put(box(0.6 - k * 0.12, 0.3, 0.03), c, 0.36 - k * 0.06, 5.35 - k * 0.3, -0.72); }
  if (P) { pool(P, 0, 1.55, 2.5, 0.5); }
}
// a warm pool of lamplight on the ground: a fan whose colour runs out to nothing (drawn additive)
function pool(P, x, z, r, k) {
  const N = 20, pos = [], col = [], c = new THREE.Color(0xff9a3c).multiplyScalar(k);
  for (let i = 0; i < N; i++) { const a = i / N * TAU, b = (i + 1) / N * TAU;
    for (const [u0, u1, l0, l1] of [[0, 0.5, 1, 0.36], [0.5, 1, 0.36, 0]]) {
      const q = [[a, u0, l0], [b, u1, l1], [a, u1, l1], [a, u0, l0], [b, u0, l0], [b, u1, l1]];
      for (const [t, u, l] of q) { pos.push(x + Math.cos(t) * r * u, 0.06, z + Math.sin(t) * r * u); col.push(c.r * l, c.g * l, c.b * l); } } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  P.put(g, 0xffffff); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}
// a string between two world points, with flags and every third a lantern
function garland(B, G, a, b, sag, seed) {
  B.frame(0, 0, 0); G.frame(0, 0, 0);
  const L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(6, Math.round(L / 0.62)), at = (t) => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t], yaw = Math.atan2(b.x - a.x, b.z - a.z);
  for (let i = 0; i < n; i++) {
    const [x0, y0, z0] = at(i / n), [x1, y1, z1] = at((i + 1) / n), l = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    B.put(box(0.03, 0.03, l * 1.02), ROPE, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, -Math.asin((y1 - y0) / l), yaw, 0);
    if (i === 0) continue;
    if (i % 3 === 0) lamp(B, G, x0, y0 - 0.4, z0, 1.15);
    else { const f = new THREE.BufferGeometry(); f.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.2, 0, 0, 0.2, 0, -0.46, 0, 0, 0, 0.2, 0, 0, -0.2, 0, -0.46, 0], 3)); f.computeVertexNormals(); B.put(f, i % 2 ? CLOTH[(i + seed) % 6] : CREAM, x0, y0 - 0.02, z0, 0, yaw, 0.12 * Math.sin(i * 1.7)); }
  }
}
function rug(B, w, d, hex, x, z) {
  B.put(box(w, 0.05, d), hex, x, 0.03, z); B.put(box(w * 0.84, 0.05, d * 0.76), CREAM, x, 0.036, z); B.put(box(w * 0.76, 0.05, d * 0.64), hex, x, 0.042, z);
  for (let i = -1; i <= 1; i++) B.put(cyl(d * 0.17, d * 0.17, 0.05, 4), CREAM, x + i * w * 0.23, 0.048, z);
}
const solid = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.FrontSide });
function finish(B, G, P) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(B.build(), solid()); body.castShadow = true; body.receiveShadow = true; g.add(body);
  const lit = G.build(); if (lit) g.add(new THREE.Mesh(lit, new THREE.MeshStandardMaterial({ color: 0x3a2408, emissive: LAMP, emissiveIntensity: 0.95, roughness: 1 }))); // a lit material, so the window round your squirrel opens in a lantern too
  const glow = P && P.build();
  if (glow) { const m = new THREE.Mesh(glow, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2 })); m.renderOrder = 1; g.add(m); }
  return g;
}
// one stall by itself (the Drey, and any map the editor makes)
export function buildStall({ x, z, w = 2, awning: a = 0, face = 's', goods }) {
  const B = bag().frame(x, 0, z, FACE_YAW[face] || 0), G = bag().frame(x, 0, z, FACE_YAW[face] || 0);
  stall(B, G, null, w * 0.94, CLOTH[a % 6], goods || GOODS[a % 6], a, false);
  return finish(B, G, null);
}
// the whole market: { stalls: [{x, z, w, face, awning, goods, flag}], hub: {x, z, r, y}, rows: [[i, j]] (stalls strung to each other) }
export function buildMarketRow({ stalls, hub, rows = [] }) {
  const B = bag(), G = bag(), P = bag(), tip = [];
  stalls.forEach((s, i) => {
    const yaw = FACE_YAW[s.face] || 0;
    for (const b of [B, G, P]) b.frame(s.x, 0, s.z, yaw);
    stall(B, G, P, s.w - 0.5, CLOTH[s.awning % 6], s.goods, i, s.flag);
    if (s.rug) rug(B, s.w * 0.62, 1.25, CLOTH[(s.awning + 1) % 6], 0, 2.15);
    tip[i] = B.at(0, s.flag ? 5.55 : 3.1, -0.72);
  });
  if (hub) stalls.forEach((s, i) => { if (!s.flag || s.flag === 'street') return; const dx = s.x - hub.x, dz = s.z - hub.z, l = Math.hypot(dx, dz) || 1; garland(B, G, new THREE.Vector3(hub.x + dx / l * hub.r, hub.y, hub.z + dz / l * hub.r), tip[i], 0.8, i); });
  for (const [i, j] of rows) garland(B, G, tip[i], tip[j], 0.4, i);
  const g = finish(B, G, P); g.userData.lamps = G.lamps.filter((l) => l.s > 0.93); return g;   // (not the wares on the lamp seller's counter)
}
