// THE TOWN'S STATIONS: the benches, bells, shrines and doors you walk up to and use.
//
// They were a box and a ball each, in one flat colour, standing among painted props. Each is now a small scene
// that says what it is for from across the lawn: an anvil on a stump with the hammer left on it, a mirror in a
// carved frame, an acorn in a stone cup among candles. Painted per vertex like propkit.js, and folded to at most
// three meshes, so a station still costs what it did. Origin on the ground, front toward +z.
import * as THREE from 'three';
import { brush } from './propkit.js';
import { buildHalo } from './flame.js';

const { FLAT, SOFT, LIT, ink, paint, join, beam, bent, lathe, plain, stoneGeo, barkGeo, mossGeo } = brush;
const OAK = 0x7a5330, DARK = 0x523620, PALE = 0xa67c4c, STONE = 0x8a857a, BRASS = 0xd8a63c, IRON = 0x5b6470, MOSS = 0x5f8438, ROPE = 0xc2a468;

// ── the parts bin ──────────────────────────────────────────────────────
class Bench {
  constructor() { this.by = new Map([[FLAT, []], [SOFT, []], [LIT, []]]); }
  add(mat, g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
    const S = Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), S);
    this.by.get(mat).push(plain(g.clone()).applyMatrix4(m)); return this;
  }
  // a squared, worn-edged timber along x
  beam(len, h, d, hex, ...at) { return this.add(FLAT, beam(len, h, d, hex), ...at); }
  post(h, w, hex, x, y, z, ...r) { return this.add(FLAT, beam(h, w, w, hex), x, y + h / 2, z, r[0] || 0, r[1] || 0, Math.PI / 2 + (r[2] || 0)); }
  ball(r, hex, x, y, z, s = 1, k = 0.35) { return this.add(SOFT, paint(new THREE.SphereGeometry(r, 12, 9), (a, b) => ink(hex, 0.85 + k * b / r)), x, y, z, 0, 0, 0, s); }
  // turned metal: a bright streak down one side and a shade down the other
  turn(pts, hex, ...at) { const top = pts[pts.length - 1][1] || 1; return this.add(SOFT, paint(lathe(pts, 16), (x, y, z) => { const a = Math.atan2(z, x); return ink(hex, 0.72 + 0.22 * y / top + 0.55 * Math.pow(Math.max(0, Math.cos(a - 0.9)), 8), 0.18 * Math.pow(Math.max(0, Math.cos(a - 0.9)), 12)); }), ...at); }
  ring(R, r, hex, ...at) { return this.add(SOFT, paint(new THREE.TorusGeometry(R, r, 7, 22), (x, y, z) => ink(hex, 0.85 + 0.5 * (z / r) * 0.5 + 0.25 * y / R)), ...at); }
  limb(pts, hex, o) { return this.add(SOFT, bent(pts, hex, o)); }
  stone(seed, x, y, z, ry, s, hex = STONE) { return this.add(FLAT, stoneGeo(hex, seed), x, y, z, 0, ry, 0, s); }
  moss(x, y, z, s, hex = MOSS) { return this.add(SOFT, mossGeo(hex), x, y, z, 0, x * 7, 0, s); }
  glow(g, hex, ...at) { return this.add(LIT, paint(g, () => ink(hex)), ...at); }
  sheet(w, h, hex, ...at) { // a sheet of paper or cloth, a little curled, with lines written on it
    const g = new THREE.PlaneGeometry(w, h, 6, 9), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, 0.05 * w * Math.pow(Math.abs(p.getX(i) / w * 2), 3) + 0.10 * h * Math.pow(Math.max(0, -p.getY(i) / h * 2), 3));
    return this.add(FLAT, paint(g, (x, y, z, f) => { const row = Math.floor((y / h + 0.5) * 9); return ink(hex, row % 2 === 1 && row > 1 && Math.abs(x) < w * 0.34 ? 0.62 : 1); }), ...at);
  }
  gear(R, d, teeth, hex, ...at) {
    const s = new THREE.Shape(), n = teeth * 4;
    for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, r = (i % 4 === 1 || i % 4 === 2) ? R : R * 0.8; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    for (let k = 0; k < 4; k++) { const h = new THREE.Path(), a = k * Math.PI / 2 + 0.4; h.absarc(Math.cos(a) * R * 0.45, Math.sin(a) * R * 0.45, R * 0.17, 0, Math.PI * 2, true); s.holes.push(h); }
    const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: R * 0.04, bevelThickness: d * 0.2, bevelSegments: 1, curveSegments: 6 });
    return this.add(FLAT, paint(g, (x, y, z) => ink(hex, 0.8 + 0.3 * y / R + (z > d ? 0.15 : 0))), ...at);
  }
  acorn(k, x, y, z, rx = 0, rz = 0, gold = false) {
    const nut = gold ? 0xf0b640 : 0xa8692f, cap = gold ? 0x8a5a24 : 0x5e3d22;
    this.add(SOFT, paint(lathe([[0.001, -0.62], [0.05, -0.56], [0.2, -0.44], [0.36, -0.2], [0.41, 0.05], [0.38, 0.22]], 14), (a, b, c) => ink(nut, 0.75 + 0.45 * (b + 0.6) + 0.5 * Math.pow(Math.max(0, Math.cos(Math.atan2(c, a) - 0.9)), 10))), x, y, z, rx, 0, rz, k);
    const g = lathe(gold ? [[0.38, 0.2], [0.44, 0.22], [0.42, 0.31], [0.3, 0.43], [0.12, 0.5], [0.05, 0.52], [0.045, 0.68], [0.001, 0.7]] : [[0.4, 0.12], [0.49, 0.16], [0.48, 0.3], [0.36, 0.46], [0.14, 0.55], [0.06, 0.57], [0.05, 0.74], [0.001, 0.76]], 14);
    return this.add(FLAT, paint(g, (a, b, c) => ink(cap, 0.8 + 0.35 * ((Math.floor(b * 16) + Math.floor((Math.atan2(c, a) / Math.PI + 1) * 7)) % 2) + 0.3 * b)), x, y, z, rx, 0, rz, k);
  }
  candle(x, y, z, h = 0.16) {
    this.add(SOFT, paint(new THREE.CylinderGeometry(0.035, 0.045, h, 8), (a, b) => ink(0xf0e2bc, 0.8 + 0.3 * (b / h + 0.5))), x, y + h / 2, z);
    return this.glow(new THREE.SphereGeometry(0.03, 7, 6), 0xffc860, x, y + h + 0.045, z, 0, 0, 0, [1, 1.9, 1]);
  }
  lantern(x, y, z, k = 1) { // a small brass one with a warm pane
    this.glow(new THREE.CylinderGeometry(0.075, 0.09, 0.2, 6), 0xffcf74, x, y, z, 0, 0, 0, k);
    for (let i = 0; i < 6; i++) this.beam(0.24 * k, 0.018 * k, 0.018 * k, DARK, x + Math.cos(i * 1.047) * 0.088 * k, y, z + Math.sin(i * 1.047) * 0.088 * k, 0, 0, Math.PI / 2);
    return this.turn([[0.12, 0], [0.125, 0.02], [0.05, 0.1], [0.015, 0.13]], BRASS, x, y + 0.1 * k, z, 0, 0, 0, k).turn([[0.11, 0], [0.12, 0.03], [0.09, 0.05]], BRASS, x, y - 0.14 * k, z, 0, 0, 0, k);
  }
  done() {
    const g = new THREE.Group();
    for (const [mat, geos] of this.by) if (geos.length) { const m = new THREE.Mesh(join(geos), mat); m.geometry.userData.shared = true; m.castShadow = mat !== LIT; m.receiveShadow = mat !== LIT; g.add(m); }
    return g;
  }
}
const planks = (b, w, d, y, n, hex) => { for (let i = 0; i < n; i++) b.add(FLAT, beam(w * (1 - 0.02 * (i % 3)), 0.09, d / n * 0.97, hex, 0.9 + 0.13 * ((i * 7) % 3)), 0.01 * ((i * 5) % 3 - 1), y + 0.006 * (i % 2), -d / 2 + d / n * (i + 0.5)); };

// ── the stations ───────────────────────────────────────────────────────
// A workbench: tools racked on the back board, a vice, a big gear mid-repair, springs and a tray of cogs.
function tinker(grand) {
  const b = new Bench(), metal = grand ? 0xf0c04a : 0xc9a24a;
  planks(b, 1.75, 0.86, 0.82, 4, PALE);
  for (const [x, z] of [[-0.74, -0.3], [0.74, -0.3], [-0.74, 0.3], [0.74, 0.3]]) b.post(0.78, 0.13, OAK, x, 0, z);
  b.beam(1.5, 0.09, 0.07, DARK, 0, 0.24, 0.3).beam(1.5, 0.09, 0.07, DARK, 0, 0.24, -0.3).beam(1.36, 0.05, 0.56, OAK, 0, 0.3, 0);
  b.beam(0.44, 0.2, 0.05, OAK, -0.3, 0.66, 0.4).beam(0.44, 0.2, 0.05, OAK, 0.22, 0.66, 0.4).ball(0.035, BRASS, -0.3, 0.66, 0.45).ball(0.035, BRASS, 0.22, 0.66, 0.45);
  for (let i = 0; i < 4; i++) b.beam(1.66, 0.19, 0.05, OAK, 0, 1.0 + i * 0.2, -0.42, 0, 0, 0.004 * (i % 2 ? 1 : -1));
  b.post(1.75, 0.1, DARK, -0.82, 0, -0.43).post(1.75, 0.1, DARK, 0.82, 0, -0.43).beam(1.86, 0.1, 0.16, DARK, 0, 1.78, -0.42);
  b.gear(0.26, 0.07, 10, metal, -0.5, 1.36, -0.38).gear(0.16, 0.06, 8, 0xb87a48, -0.16, 1.16, -0.38, 0, 0, 0.3).gear(0.34, 0.08, 12, metal, 0.12, 0.94, 0.06, -1.35, 0, 0.2);
  b.post(0.5, 0.04, OAK, 0.3, 1.18, -0.36).beam(0.2, 0.1, 0.09, IRON, 0.3, 1.66, -0.36); // hammer
  b.post(0.42, 0.045, IRON, 0.52, 1.22, -0.36).ring(0.06, 0.022, IRON, 0.52, 1.66, -0.36);  // spanner
  b.limb([[0.7, 1.7, -0.36, 0.02], [0.66, 1.45, -0.34, 0.025], [0.72, 1.2, -0.36, 0.012]], IRON, { n: 5 });
  b.beam(0.2, 0.18, 0.16, IRON, -0.66, 0.95, 0.24).beam(0.05, 0.22, 0.2, IRON, -0.5, 0.98, 0.24).beam(0.05, 0.22, 0.2, IRON, -0.8, 0.98, 0.24).beam(0.3, 0.03, 0.03, metal, -0.66, 0.97, 0.38, 0, 1.57, 0);
  for (let i = 0; i < 6; i++) b.ring(0.05, 0.014, 0xaab4c0, 0.55 + 0.004 * i, 0.9 + i * 0.032, 0.2, Math.PI / 2 + 0.12, 0, 0);
  b.turn([[0.001, 0], [0.1, 0.01], [0.11, 0.17], [0.095, 0.18]], 0x7f9a6a, 0.68, 0.87, -0.1).acorn(0.13, -0.24, 0.96, 0.26, 0.2, 1.3);
  b.lantern(-0.95, 1.56, -0.3, 1);
  return b.done();
}
// The nutsmith's anvil: a real one, on a banded stump, with the hammer laid on it and a trough to quench in.
function anvil(grand) {
  const b = new Bench(), iron = grand ? 0x76808e : 0x5d6672, block = barkGeo(DARK, 0xb08a58, 0.48, 0.42, 0.55, 0.3);
  b.add(SOFT, block, 0, 0.275, 0).ring(0.45, 0.035, IRON, 0, 0.42, 0, Math.PI / 2);
  const s = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.26, 0.09], [0.13, 0.16], [0.13, 0.28], [0.34, 0.36], [0.34, 0.5], [-0.42, 0.5], [-0.42, 0.42], [-0.13, 0.3], [-0.13, 0.16], [-0.26, 0.09]].map((q) => new THREE.Vector2(...q)));
  const body = new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.03, bevelSegments: 1 });
  b.add(FLAT, paint(body, (x, y) => ink(iron, 0.7 + 0.5 * y + (y > 0.5 ? 0.55 : 0))), 0, 0.57, -0.11);
  const horn = new THREE.ConeGeometry(0.12, 0.46, 12); horn.rotateZ(-Math.PI / 2);
  b.add(SOFT, paint(horn, (x, y) => ink(iron, 0.9 + 3 * y)), 0.6, 0.98, 0);
  b.beam(0.62, 0.05, 0.05, PALE, -0.02, 1.14, 0.03, 0, 0.5, 0.06).beam(0.2, 0.13, 0.13, 0x8a94a2, 0.24, 1.17, -0.12, 0, 0.5 + Math.PI / 2, 0);
  b.glow(new THREE.BoxGeometry(0.2, 0.03, 0.06), 0xff8a3a, -0.22, 1.12, 0.02, 0, 0.2, 0);
  b.beam(0.72, 0.3, 0.05, OAK, -0.74, 0.2, 0.42, 0, 0.4, 0).beam(0.72, 0.3, 0.05, OAK, -0.86, 0.2, 0.12, 0, 0.4, 0).beam(0.3, 0.3, 0.05, OAK, -1.12, 0.2, 0.42, 0, 0.4 + Math.PI / 2, 0).beam(0.3, 0.3, 0.05, OAK, -0.48, 0.2, 0.13, 0, 0.4 + Math.PI / 2, 0).glow(new THREE.BoxGeometry(0.64, 0.02, 0.28), 0x5f97a8, -0.8, 0.3, 0.27, 0, 0.4, 0);
  b.post(0.95, 0.045, OAK, 0.6, 0, 0.5, 0.32, 0, 0.12).post(0.9, 0.04, IRON, 0.72, 0, 0.44, 0.3, 0, 0.2);
  if (grand) b.ring(0.47, 0.03, BRASS, 0, 0.16, 0, Math.PI / 2).acorn(0.16, -0.25, 0.72, 0.42, 0, 0, true);
  return b.done();
}
// The master forager's stall: an awning in leaf and cream stripes over baskets of berries, caps and greens.
function forager() {
  const b = new Bench();
  planks(b, 1.8, 0.8, 0.78, 4, PALE);
  b.beam(1.74, 0.34, 0.06, OAK, 0, 0.56, 0.36).beam(1.74, 0.3, 0.06, DARK, 0, 0.22, 0.36);
  for (const x of [-0.86, 0.86]) b.post(1.75, 0.09, DARK, x, 0, 0.34).post(2.05, 0.09, DARK, x, 0, -0.36);
  const n = 8, W = 2.1, v = [], c = [];
  for (let i = 0; i < n; i++) { const x0 = -W / 2 + W * i / n, x1 = x0 + W / n, k = ink(i % 2 ? 0xf2e6c4 : 0x5f9a48), q = ink(i % 2 ? 0xd8c8a0 : 0x4a7e38), xm = (x0 + x1) / 2;
    const row = [[2.12, -0.5], [2.02, 0], [1.76, 0.58]]; for (let r = 0; r < 2; r++) { const [y0, z0] = row[r], [y1, z1] = row[r + 1]; v.push(x0, y0, z0, x0, y1, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x1, y0, z0); for (let t = 0; t < 6; t++) c.push(k.r, k.g, k.b); }
    v.push(x0, 1.76, 0.58, xm, 1.56, 0.62, x1, 1.76, 0.58); for (let t = 0; t < 3; t++) c.push(q.r, q.g, q.b); }
  const cloth = (flip) => { const g = new THREE.BufferGeometry(), a = v.slice(); if (flip) for (let i = 0; i < a.length; i += 9) for (let t = 0; t < 3; t++) { const h = a[i + 3 + t]; a[i + 3 + t] = a[i + 6 + t]; a[i + 6 + t] = h; } g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(flip ? c.map((q) => q * 0.6) : c, 3)); g.computeVertexNormals(); return g; };
  b.add(FLAT, cloth(false)).add(FLAT, cloth(true), 0, -0.03, 0);
  const basket = (x, z, hex, r) => { b.turn([[0.14, 0], [0.2, 0.04], [0.24, 0.16], [0.26, 0.17], [0.22, 0.17]], ROPE, x, 0.83, z); for (let i = 0; i < 11; i++) { const a = i * 2.4, q = 0.055 * Math.sqrt(i); b.ball(r, hex, x + Math.cos(a) * q, 1.02 + 0.05 * (1 - q * 4), z + Math.sin(a) * q, 1, 0.5); } };
  basket(-0.58, 0.08, 0xd23a4e, 0.055); basket(-0.02, 0.1, 0x5a56b8, 0.05); basket(0.56, 0.06, 0xf0a030, 0.055);
  b.turn([[0.05, 0], [0.045, 0.1], [0.16, 0.12], [0.13, 0.2], [0.001, 0.25]], 0xc85a3a, 0.28, 0.83, -0.2).turn([[0.04, 0], [0.035, 0.08], [0.12, 0.1], [0.09, 0.16], [0.001, 0.19]], 0xd8a060, 0.42, 0.83, -0.24);
  for (let i = 0; i < 5; i++) b.limb([[-0.7 + i * 0.35, 1.95, -0.3, 0.012], [-0.69 + i * 0.35, 1.75, -0.28, 0.05], [-0.7 + i * 0.35, 1.52, -0.3, 0.012]], [0x7a9a3a, 0xb06a8a, 0x8a7a3a][i % 3], { n: 5 });
  return b.done();
}
// The preening mirror: a tall oval glass in a carved, leafed frame on lion-footed runners, a brush and a comb by it.
function mirror() {
  const b = new Bench(), Y = 1.12, rx = 0.46, ry = 0.72;
  const glass = new THREE.CircleGeometry(1, 28), p = glass.attributes.position, col = [];
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), band = Math.abs(((x + y * 0.55 + 3) * 1.15) % 1 - 0.5) < 0.12 && Math.abs(x) < 0.75 ? 0.5 : 0, k = ink(0x7fb8d4, 0.85 + 0.35 * y, band); col.push(k.r, k.g, k.b); }
  glass.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); b.add(LIT, glass, 0, Y, 0.03, -0.08, 0, 0, [rx, ry, 1]);
  const frame = new THREE.TorusGeometry(1, 0.13, 8, 40), q = frame.attributes.position;
  for (let i = 0; i < q.count; i++) { const a = Math.atan2(q.getY(i), q.getX(i)), k = 1 + 0.035 * Math.cos(a * 16); q.setXYZ(i, q.getX(i) * rx * k * 1.05, q.getY(i) * ry * k * 1.04, q.getZ(i) * 0.55); }
  frame.computeVertexNormals(); b.add(SOFT, paint(frame, (x, y, z) => ink(BRASS, 0.72 + 0.35 * y + 3 * Math.max(0, z))), 0, Y, 0, -0.08);
  b.beam(0.9, 1.2, 0.04, DARK, 0, Y, -0.05, -0.08, 0, 0);
  for (const s of [-1, 1]) {
    b.limb([[s * 0.62, 0.05, 0.36, 0.06], [s * 0.6, 0.14, 0.1, 0.07], [s * 0.6, 0.14, -0.12, 0.07], [s * 0.62, 0.05, -0.36, 0.06]], OAK, { n: 6 }).ball(0.08, BRASS, s * 0.62, 0.07, 0.38).ball(0.08, BRASS, s * 0.62, 0.07, -0.38);
    b.limb([[s * 0.6, 0.14, 0, 0.07], [s * 0.66, 0.6, 0, 0.055], [s * 0.56, 1.1, 0, 0.05], [s * 0.62, 1.42, 0, 0.03]], OAK, { n: 6 }).ball(0.07, BRASS, s * 0.62, 1.47, 0).ball(0.05, BRASS, s * 0.53, Y, 0.03);
    for (let i = 0; i < 3; i++) b.add(SOFT, paint(new THREE.SphereGeometry(0.13, 8, 6), (x, y) => ink(MOSS, 0.9 + 2 * y)), s * (0.12 + i * 0.13), Y + ry + 0.08 - i * 0.07, 0.05, 0, 0, s * (0.5 - i * 0.55), [1, 0.4, 0.35]);
  }
  b.beam(1.2, 0.08, 0.08, OAK, 0, 0.16, 0).acorn(0.24, 0, Y + ry + 0.16, 0.02, 0, 0, true);
  b.add(SOFT, barkGeo(OAK, 0xc09a66, 0.24, 0.22, 0.34), 0.95, 0.17, 0.3).beam(0.22, 0.05, 0.08, 0xc8788a, 0.93, 0.39, 0.28, 0, 0.6, 0).beam(0.18, 0.02, 0.09, 0xf0e2c0, 0.99, 0.37, 0.4, 0, -0.4, 0);
  return b.done();
}
// The lookout's spyglass: brass, drawn out in three lengths, on a wooden tripod.
function vista() {
  const b = new Bench();
  for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5, c = Math.cos(a), s = Math.sin(a); b.limb([[c * 0.08, 1.2, s * 0.08, 0.05], [c * 0.3, 0.6, s * 0.3, 0.045], [c * 0.52, 0, s * 0.52, 0.04]], OAK, { n: 6 }).ball(0.05, IRON, c * 0.52, 0.03, s * 0.52); }
  b.ring(0.3, 0.02, ROPE, 0, 0.58, 0, Math.PI / 2).turn([[0.13, 0], [0.15, 0.05], [0.09, 0.12], [0.07, 0.2]], BRASS, 0, 1.16, 0);
  const tube = [[0.17, -0.7], [0.21, -0.7], [0.21, -0.58], [0.17, -0.55], [0.165, -0.1], [0.19, -0.09], [0.19, -0.02], [0.135, 0], [0.13, 0.38], [0.15, 0.39], [0.15, 0.44], [0.1, 0.46], [0.095, 0.74], [0.12, 0.76], [0.12, 0.82], [0.05, 0.83]];
  b.add(SOFT, paint(lathe(tube, 18), (x, y, z) => { const wood = y > -0.55 && y < -0.1; return ink(wood ? 0x7a3d2a : BRASS, 0.75 + 0.7 * Math.pow(Math.max(0, z / Math.hypot(x, z)), 4)); }), 0, 1.5, 0, 0, 0, 1.15);
  b.glow(new THREE.CircleGeometry(0.165, 18), 0x9fd4ea, 0.625, 1.215, 0, 0, Math.PI / 2, -0.42);
  return b.done();
}
// The town bell in its little roofed frame, with a rope to pull.
function bell() {
  const b = new Bench();
  for (const s of [-1, 1]) { b.post(2.05, 0.15, OAK, s * 0.72, 0, 0).beam(0.62, 0.1, 0.1, DARK, s * 0.72, 0.32, 0, 0, Math.PI / 2, 0).stone(3 + s, s * 0.72, 0.05, 0.22, s, [0.24, 0.16, 0.2]).stone(5 + s, s * 0.74, 0.05, -0.22, s * 2, [0.22, 0.15, 0.2]); b.limb([[s * 0.7, 1.45, 0, 0.05], [s * 0.55, 1.72, 0, 0.045], [s * 0.34, 1.86, 0, 0.04]], DARK, { n: 5 }); }
  b.beam(1.95, 0.16, 0.16, OAK, 0, 1.94, 0);
  for (const s of [-1, 1]) for (let r = 0; r < 3; r++) for (let i = 0; i < 7; i++) b.add(FLAT, beam(0.29, 0.045, 0.24, [0xa84a34, 0xb85a3c, 0x983f2e][(i * 5 + r) % 3]), -0.9 + i * 0.3 + (r % 2) * 0.05, 2.46 - r * 0.13, s * (0.1 + r * 0.17), s * 0.66, 0, 0);
  b.beam(2.15, 0.09, 0.11, DARK, 0, 2.55, 0);
  b.turn([[0.001, 0.62], [0.12, 0.62], [0.2, 0.56], [0.24, 0.4], [0.27, 0.2], [0.35, 0.07], [0.41, 0], [0.38, -0.02], [0.33, 0.02]].reverse(), BRASS, 0, 1.18, 0).ring(0.27, 0.018, 0xa8752a, 0, 1.4, 0, Math.PI / 2).ring(0.07, 0.025, IRON, 0, 1.84, 0).ball(0.08, IRON, 0, 1.14, 0);
  b.limb([[0, 1.1, 0, 0.018], [0.04, 0.85, 0.05, 0.018], [0.02, 0.62, 0.08, 0.02]], ROPE, { n: 5 }).ball(0.05, 0xc84a3a, 0.02, 0.58, 0.08, [1, 1.5, 1]);
  return b.done();
}
// The lookout: a carved map table on a post, a weather vane shaped like a leaf above it.
function lookout() {
  const b = new Bench();
  b.post(1.05, 0.16, OAK, 0, 0, 0).beam(0.7, 0.1, 0.1, DARK, 0, 0.06, 0).beam(0.7, 0.1, 0.1, DARK, 0, 0.06, 0, 0, Math.PI / 2, 0);
  b.beam(1.15, 0.08, 0.72, PALE, 0, 1.12, 0.08, 0.5).beam(1.2, 0.07, 0.06, DARK, 0, 0.96, 0.4, 0.5).beam(1.2, 0.07, 0.06, DARK, 0, 1.29, -0.22, 0.5).sheet(0.95, 0.56, 0xeedcae, 0, 1.175, 0.1, -1.07, 0, 0);
  b.post(1.3, 0.06, DARK, 0, 1.05, -0.3).ring(0.16, 0.015, BRASS, 0, 2.2, -0.3, Math.PI / 2).beam(0.7, 0.035, 0.035, BRASS, 0, 2.34, -0.3, 0, 0.5, 0).acorn(0.12, 0, 2.5, -0.3, 0, 0, true);
  b.add(FLAT, paint(new THREE.SphereGeometry(0.2, 8, 6), (x, y) => ink(0x6fae4a, 0.9 + y * 2)), 0.32, 2.34, -0.47, 0, 0.5, 0, [1, 0.75, 0.12]);
  return b.done();
}
// The acorn shrine: a great gold acorn standing in a carved stone cup, on two mossy steps, among candles and gifts.
function shrine() {
  const b = new Bench(), slab = (r0, r1, h, y) => b.add(FLAT, paint(new THREE.CylinderGeometry(r1, r0, h, 9), (x, yy, z) => ink(STONE, 0.8 + 0.35 * (yy / h + 0.5) + 0.07 * Math.sin(Math.atan2(z, x) * 4 + y * 9))), 0, y, 0, 0, y * 3, 0);
  slab(1.0, 0.94, 0.16, 0.08); slab(0.76, 0.7, 0.16, 0.24);
  b.turn([[0.42, 0], [0.4, 0.05], [0.22, 0.14], [0.18, 0.3], [0.24, 0.4], [0.46, 0.5], [0.56, 0.62], [0.55, 0.68], [0.47, 0.66], [0.3, 0.58]], 0x9a9486, 0, 0.32, 0);
  for (let i = 0; i < 8; i++) { const a = i * 0.785; b.add(SOFT, paint(new THREE.SphereGeometry(0.1, 7, 5), (x, y) => ink(0xb0a996, 0.9 + 2 * y)), Math.cos(a) * 0.45, 0.86, Math.sin(a) * 0.45, 0, -a, 0.5, [0.5, 1.1, 0.8]); }
  b.acorn(0.86, 0, 1.42, 0, -0.62, 0.12, true);
  b.candle(0.62, 0.32, 0.22).candle(0.55, 0.32, 0.38, 0.1).candle(-0.6, 0.32, 0.3, 0.13).candle(-0.82, 0.16, 0.2, 0.18).candle(0.8, 0.16, -0.3, 0.12);
  b.moss(-0.7, 0.17, -0.42, [0.3, 0.07, 0.22]).moss(0.5, 0.33, -0.42, [0.24, 0.06, 0.16]).moss(0.2, 0.16, 0.86, [0.2, 0.05, 0.1]);
  b.acorn(0.14, -0.2, 0.42, 0.58, 0.3, 1.4).acorn(0.13, 0.05, 0.41, 0.62, 1.2, 0.3).acorn(0.12, 0.42, 0.24, 0.72, 0.4, -1.2);
  for (let i = 0; i < 5; i++) b.ball(0.035, 0xf4b0c4, -0.45 + Math.cos(i * 1.257) * 0.055, 0.2, 0.74 + Math.sin(i * 1.257) * 0.055); b.ball(0.03, 0xf6d050, -0.45, 0.215, 0.74);
  const g = b.done(); g.add(buildHalo(0, 1.35, 0, 2.2)); return g;
}
// The relic: the first acorn, in a cradle of living root.
function relic() {
  const b = new Bench();
  b.add(SOFT, barkGeo(DARK, 0xb08a58, 0.62, 0.5, 0.5, 0.3), 0, 0.25, 0);
  for (let i = 0; i < 5; i++) { const a = i * 1.257, c = Math.cos(a), s = Math.sin(a); b.limb([[c * 0.72, 0, s * 0.72, 0.11], [c * 0.5, 0.5, s * 0.5, 0.09], [c * 0.52, 0.95, s * 0.52, 0.06], [c * 0.3, 1.28, s * 0.3, 0.025]], OAK, { n: 6 }); }
  b.acorn(0.98, 0, 1.18, 0.04, -0.6, 0.1, true).moss(0.3, 0.5, 0.2, [0.22, 0.06, 0.18]).moss(-0.25, 0.5, -0.2, [0.25, 0.06, 0.2]);
  // A painted glow, never a lamp: this is hidden while you are on another floor, and a lamp going out makes the card
  // rebuild every material in the room. In the Oak that was three seconds of black, and a freeze on every stair.
  const g = b.done(); g.add(buildHalo(0, 1.25, 0, 3.2)); return g;
}
// The Answering Beacon, cold: an iron basket of unlit wood on a stone plinth. Nobody has lit it yet, so nothing glows.
function beacon() {
  const b = new Bench();
  for (let i = 0; i < 4; i++) b.add(FLAT, paint(new THREE.CylinderGeometry(0.4 - i * 0.03, 0.44 - i * 0.03, 0.36, 8), (x, y, z) => ink(STONE, 0.78 + 0.3 * (y / 0.36 + 0.5) + 0.1 * Math.sin(Math.atan2(z, x) * 4 + i * 2))), 0, 0.18 + i * 0.36, 0, 0, i * 0.35, 0);
  b.add(FLAT, paint(new THREE.CylinderGeometry(0.5, 0.42, 0.14, 8), (x, y) => ink(STONE, 1 + y)), 0, 1.5, 0);
  for (let i = 0; i < 9; i++) { const a = i * 0.698, c = Math.cos(a), s = Math.sin(a); b.limb([[c * 0.24, 1.55, s * 0.24, 0.025], [c * 0.5, 1.75, s * 0.5, 0.025], [c * 0.6, 2.08, s * 0.6, 0.02]], IRON, { n: 4 }); }
  b.ring(0.6, 0.03, IRON, 0, 2.06, 0, Math.PI / 2).ring(0.46, 0.025, IRON, 0, 1.72, 0, Math.PI / 2);
  for (let i = 0; i < 7; i++) { const a = i * 0.9, c = Math.cos(a), s = Math.sin(a); b.limb([[c * 0.34, 1.68, s * 0.34, 0.055], [c * 0.1, 2.0, s * 0.1, 0.05], [-c * 0.12, 2.32, -s * 0.12, 0.035]], DARK, { n: 5 }); }
  b.moss(0.3, 0.05, 0.3, [0.24, 0.08, 0.18]).moss(-0.38, 0.36, 0.1, [0.1, 0.1, 0.14]);
  return b.done();
}
// The Names Wall: a slab of the buttress root planed flat, every line of it cut by a different paw.
function nameswall() {
  const b = new Bench(), hash = (i) => { const v = Math.sin(i * 91.7) * 43758.5; return v - Math.floor(v); };
  for (let i = 0; i < 5; i++) b.add(FLAT, beam(1.9 + 0.12 * Math.sin(i * 2), 0.49, 0.5, 0x8a6238, 0.92 + 0.12 * (i % 2)), -0.96 + i * 0.48, 1.0, 0, 0, 0, Math.PI / 2);
  for (let r = 0; r < 9; r++) for (let c = 0; c < 4; c++) { let x = -1.02 + c * 0.54; for (let k = 0; k < 4; k++) { const q = hash(r * 31 + c * 7 + k), w = 0.05 + 0.06 * q; if (q > 0.14) b.add(FLAT, paint(new THREE.BoxGeometry(w, 0.05 + 0.03 * q, 0.012), () => ink(q > 0.9 ? 0xe0b050 : 0x2f1f12)), x + w / 2, 0.3 + r * 0.17, 0.262, 0, 0, (q - 0.5) * 0.25); x += w + 0.02; } }
  for (const s of [-1, 1]) b.limb([[s * 1.5, 0, 0.3, 0.16], [s * 1.3, 0.6, 0.1, 0.17], [s * 1.22, 1.5, 0, 0.14], [s * 0.9, 2.15, 0, 0.1], [s * 0.2, 2.2, 0.05, 0.05]], OAK, { n: 7 }).candle(s * 0.9, 0, 0.55, 0.2).candle(s * 0.72, 0, 0.62, 0.12);
  b.moss(-0.9, 2.12, 0.1, [0.32, 0.09, 0.2]).moss(1.25, 0.9, 0.1, [0.1, 0.24, 0.14]).acorn(0.2, 0, 0.12, 0.5, 0.2, 1.4);
  return b.done();
}
// Your Hollow: a stump of the world tree with a round door in it, a lit window, a step and a chimney of bent twig.
function hollowdoor() {
  const b = new Bench();
  b.add(SOFT, barkGeo(OAK, 0xc09a66, 0.86, 0.66, 1.5, 0.35), 0, 0.75, 0);
  const cap = new THREE.SphereGeometry(0.92, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2), p = cap.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)); p.setY(i, p.getY(i) * 0.55 - 0.12 * Math.pow(Math.hypot(p.getX(i), p.getZ(i)) / 0.92, 6) * (1 + 0.6 * Math.sin(a * 7))); }
  cap.computeVertexNormals(); b.add(SOFT, paint(cap, (x, y, z) => ink(MOSS, 0.72 + 0.8 * y + 0.12 * Math.sin(x * 9) * Math.sin(z * 8))), 0, 1.44, 0);
  b.glow(new THREE.CircleGeometry(0.34, 22), 0x2a170b, 0, 0.62, 0.86).ring(0.36, 0.075, PALE, 0, 0.62, 0.85, 0, 0, 0, [0.95, 1.1, 1]);
  for (let i = 0; i < 4; i++) b.add(FLAT, beam([0.44, 0.62, 0.62, 0.44][i], 0.145, 0.05, 0x9a5a34, 0.95 + 0.1 * (i % 2)), -0.225 + i * 0.15, 0.62, 0.88, 0, 0, Math.PI / 2);
  b.ball(0.035, BRASS, 0.17, 0.6, 0.93).beam(0.4, 0.05, 0.03, IRON, -0.08, 0.78, 0.915).beam(0.4, 0.05, 0.03, IRON, -0.08, 0.45, 0.915);
  b.glow(new THREE.CircleGeometry(0.11, 14), 0xffcc6a, 0.5, 0.98, 0.62, 0, 0.68, 0).ring(0.12, 0.028, PALE, 0.5, 0.98, 0.62, 0, 0.68, 0);
  b.stone(1, 0, 0.05, 1.12, 0.2, [0.42, 0.09, 0.24]).lantern(-0.5, 0.95, 0.84, 0.9);
  b.limb([[-0.3, 1.7, -0.2, 0.09], [-0.32, 2.05, -0.2, 0.08], [-0.22, 2.25, -0.2, 0.09]], DARK, { n: 6 });
  for (const [x, z, r] of [[0.75, 0.62, 0.3], [-0.8, 0.5, 0.26], [0.95, -0.3, 0.3], [-0.9, -0.4, 0.3]]) b.limb([[x * 0.75, 0.45, z * 0.75, 0.12], [x * 1.05, 0.14, z * 1.05, 0.1], [x * 1.45, -0.04, z * 1.45, 0.05]], OAK, { n: 6 });
  for (const [x, z] of [[0.62, 1.0], [0.74, 0.9]]) b.turn([[0.03, 0], [0.028, 0.09], [0.1, 0.1], [0.07, 0.16], [0.001, 0.18]], 0xd04a3c, x, 0, z);
  return b.done();
}
// An acorn cache: a woven basket heaped to the brim, a leaf laid over one side.
function cache() {
  const b = new Bench(), w = new THREE.CylinderGeometry(0.43, 0.32, 0.4, 24, 6, true);
  b.add(FLAT, paint(w, (x, y, z) => ink(ROPE, 0.72 + 0.4 * ((Math.floor((Math.atan2(z, x) / Math.PI + 1) * 12 + 0.01) + Math.floor((y + 0.2) * 15)) % 2))), 0, 0.2, 0).ring(0.43, 0.05, 0x9a7440, 0, 0.4, 0, Math.PI / 2).ring(0.33, 0.04, 0x9a7440, 0, 0.03, 0, Math.PI / 2);
  b.limb([[-0.43, 0.38, 0, 0.03], [-0.34, 0.78, 0, 0.03], [0, 0.95, 0, 0.032], [0.34, 0.78, 0, 0.03], [0.43, 0.38, 0, 0.03]], 0x9a7440, { n: 5, tip: 0.1 });
  for (let i = 0; i < 10; i++) { const a = i * 2.4, r = 0.095 * Math.sqrt(i); b.acorn(0.23, Math.cos(a) * r, 0.52 - r * 0.35, Math.sin(a) * r, 0.7 * Math.sin(a * 3), 1.1 * Math.cos(a * 2)); }
  b.add(SOFT, paint(new THREE.SphereGeometry(0.2, 8, 6), (x, y) => ink(0x6fae4a, 0.9 + 2 * y)), 0.36, 0.44, 0.2, 0.3, -0.5, -0.5, [1, 0.16, 0.6]).acorn(0.2, 0.55, 0.1, 0.3, 0.2, 1.4);
  return b.done();
}
// A glide perch: a springboard over the drop, a mast with a long pennant streaming, and a lamp to come home to.
function glideperch() {
  const b = new Bench();
  for (const s of [-1, 1]) b.post(0.52, 0.09, DARK, s * 0.2, 0, -0.15, 0, 0, s * 0.18).post(0.46, 0.09, DARK, s * 0.2, 0, 0.3, 0, 0, s * 0.18);
  for (let i = 0; i < 3; i++) b.add(FLAT, beam(1.9 - 0.1 * (i % 2), 0.075, 0.17, PALE, 0.95 + 0.1 * (i % 2)), -0.18 + i * 0.18, 0.56, 0.45, 0, Math.PI / 2, 0.1);
  for (const z of [0.05, 0.7]) b.beam(0.6, 0.06, 0.09, OAK, 0, 0.5 + z * 0.09, z);
  b.limb([[-0.42, 0, -0.3, 0.075], [-0.4, 1.1, -0.3, 0.06], [-0.44, 2.5, -0.3, 0.04]], OAK, { n: 7 }).acorn(0.17, -0.44, 2.62, -0.3, 0, 0, true);
  const n = 12, v = [], c = [], at = (i, s, o = 0) => { const t = i / n, x = -0.42 + 1.35 * t, w = 0.2 * (1 - 0.72 * t); return [x, 2.24 - 0.18 * t + 0.07 * Math.sin(t * 8) + s * w, -0.3 + 0.13 * t * Math.sin(t * 7) + o]; };
  for (let i = 0; i < n; i++) { const k = ink(i % 4 < 2 ? 0x6fae4a : 0xf0e4bc), q = [0.012, -0.012].flatMap((o) => [at(i, 1, o), at(i, -1, o), at(i + 1, -1, o), at(i + 1, 1, o)]); for (const f of [[0, 1, 2], [0, 2, 3], [6, 5, 4], [7, 6, 4]]) for (const j of f) { v.push(...q[j]); c.push(k.r, k.g, k.b); } }
  const flag = new THREE.BufferGeometry(); flag.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); flag.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); flag.computeVertexNormals(); b.add(FLAT, flag);
  b.limb([[-0.42, 1.68, -0.3, 0.025], [-0.42, 1.74, -0.12, 0.02], [-0.42, 1.68, 0, 0.012]], DARK, { n: 4 }).lantern(-0.42, 1.5, 0.0, 1);
  return b.done();
}
// The job board: planks under a shingled eave, papers pinned at every angle, one of them stamped with wax.
function board() {
  const b = new Bench();
  for (const s of [-1, 1]) b.post(2.0, 0.13, OAK, s * 0.86, 0, 0).stone(4 + s, s * 0.86, 0.04, 0.16, s, [0.22, 0.14, 0.18]);
  for (let i = 0; i < 5; i++) b.add(FLAT, beam(1.66, 0.22, 0.07, PALE, 0.82 + 0.1 * (i % 2)), 0, 0.82 + i * 0.225, 0);
  b.beam(1.8, 0.09, 0.12, DARK, 0, 0.68, 0.01).beam(1.8, 0.09, 0.12, DARK, 0, 1.86, 0.01);
  for (const s of [-1, 1]) for (let r = 0; r < 2; r++) for (let i = 0; i < 8; i++) b.add(FLAT, beam(0.27, 0.04, 0.24, [0x6a8a44, 0x7a9a4c, 0x5c7a3c][(i * 5 + r) % 3]), -0.96 + i * 0.275, 2.16 - r * 0.12, s * (0.09 + r * 0.16), s * 0.62, 0, 0);
  b.beam(2.3, 0.08, 0.1, DARK, 0, 2.24, 0);
  [[-0.55, 1.5, 0.3, 0.38, 0.06, 0xf4e8c8], [-0.12, 1.42, 0.34, 0.46, -0.05, 0xeeddb4], [0.36, 1.55, 0.3, 0.32, 0.1, 0xf4e8c8], [-0.45, 1.02, 0.36, 0.3, -0.08, 0xe8d6a8], [0.5, 1.08, 0.38, 0.46, -0.03, 0xf6ecd2], [0.04, 0.96, 0.28, 0.26, 0.12, 0xdce4c0]].forEach(([x, y, w, h, r, k], i) => b.sheet(w, h, k, x, y, 0.045, 0, 0, r).ball(0.028, [0xc8443a, BRASS, 0x4a78b0][i % 3], x, y + h * 0.42, 0.065));
  b.ball(0.05, 0xb8303a, 0.58, 0.92, 0.07, [1, 1, 0.4]).lantern(1.08, 1.55, 0.05, 1).beam(0.3, 0.05, 0.05, DARK, 1.0, 1.76, 0.03);
  return b.done();
}

// Carve a mark: half a great log stood on end, its flat face full of hearts, stars and initials, a knife stuck in the top.
function carve() {
  const b = new Bench(), g = new THREE.CylinderGeometry(0.62, 0.72, 1.7, 16, 6, false, -Math.PI / 2 - 0.25, Math.PI + 0.5), p = g.attributes.position;
  g.rotateY(Math.PI); for (let i = 0; i < p.count; i++) if (Math.hypot(p.getX(i), p.getZ(i)) > 0.5) { const a = Math.atan2(p.getZ(i), p.getX(i)), k = 1 + 0.06 * Math.cos(a * 11); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
  g.computeVertexNormals(); b.add(SOFT, paint(g, (x, y, z) => (y > 0.84 ? ink(PALE, 1.15) : ink(OAK, 0.7 + 0.25 * y + 0.2 * Math.cos(Math.atan2(z, x) * 11)))), 0, 0.85, 0);
  b.add(FLAT, paint(new THREE.BoxGeometry(1.16, 1.6, 0.1), (x, y) => ink(PALE, 0.95 + 0.1 * y)), 0, 0.84, 0.12);
  const cut = (shape, x, y, r, k = 1, hex = 0x4a2d17) => b.add(FLAT, paint(new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false, curveSegments: 6 }), () => ink(hex)), x, y, 0.17, 0, 0, r, k);
  const heart = new THREE.Shape(); heart.moveTo(0, -0.12); heart.bezierCurveTo(-0.2, 0.02, -0.12, 0.16, 0, 0.07); heart.bezierCurveTo(0.12, 0.16, 0.2, 0.02, 0, -0.12);
  const star = new THREE.Shape(); for (let i = 0; i <= 10; i++) { const a = i * Math.PI / 5 + Math.PI / 2, r = i % 2 ? 0.05 : 0.12; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  cut(heart, -0.26, 1.28, 0.1, 1.25, 0xa8382e); cut(star, 0.3, 1.36, 0.2, 1.1); cut(heart, 0.34, 0.6, -0.15, 0.8); cut(star, -0.36, 0.42, 0, 0.8, 0xd8a63c);
  const line = (x, y, l, r) => b.add(FLAT, paint(new THREE.BoxGeometry(l, 0.028, 0.02), () => ink(0x4a2d17)), x, y, 0.175, 0, 0, r);
  for (const [x, y] of [[-0.08, 1.3], [0.14, 1.0], [-0.4, 0.86], [0.02, 0.58]]) { line(x, y, 0.16, 1.2); line(x + 0.07, y, 0.16, -1.2); line(x + 0.035, y - 0.02, 0.07, 0); line(x + 0.17, y, 0.15, Math.PI / 2); line(x + 0.2, y - 0.065, 0.08, 0); }
  for (let i = 0; i < 4; i++) line(-0.12 + i * 0.05, 0.3, 0.13, 1.5); line(-0.045, 0.3, 0.24, 0.5);
  b.beam(0.26, 0.05, 0.05, DARK, 0.2, 1.93, -0.1, 0, 0, 1.3).beam(0.14, 0.05, 0.014, 0xb8c4d0, 0.15, 1.75, -0.1, 0, 0, 1.3);
  for (let i = 0; i < 5; i++) b.add(FLAT, paint(new THREE.TorusGeometry(0.05, 0.016, 4, 8, 4), () => ink(0xd8b27a)), -0.35 + i * 0.17, 0.03, 0.38 + 0.1 * Math.sin(i * 3), Math.PI / 2, 0, i);
  b.moss(-0.5, 1.68, -0.2, [0.2, 0.06, 0.16]).moss(0.62, 0.1, 0.1, [0.16, 0.12, 0.2]);
  return b.done();
}

const MAKE = { tinker: () => tinker(false), mastertinker: () => tinker(true), nutsmith: () => anvil(false), masternutsmith: () => anvil(true), masterforage: forager, mirror, vista, bell, lookout, shrine, relic, beacon, nameswall, hollowdoor, cache, glideperch, carve };
export const STATION_KEYS = Object.keys(MAKE);
const made = new Map();
/** The station's model, a fresh group each time over shared geometry. A key nobody has drawn is a job board. */
export function buildStation(key) {
  const k = MAKE[key] ? key : 'board';
  if (!made.has(k)) made.set(k, (MAKE[k] || board)());
  return made.get(k).clone(true);
}
