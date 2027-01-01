// THE BIG THINGS ON A DECK (`pois.furniture`): one to a deck, so each deck is somewhere. Tea under a parasol, a hammock,
// a workbench, a hoist, a telescope, an oven, a swing. How much room each takes is shared/solids.js FURNITURE's to say.
// Built round (0, 0, 0) with its front to +z, then turned and set down. Plain colours, so world.js folds them all together.
import * as THREE from 'three';
import { middleOf } from '/shared/solids.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), WOOD = 0xa87646, DARK = 0x6d4727, PALE = 0xd2a86c, ROPE = 0xd9be8a, CREAM = 0xf3e6c8, STONE = 0x9a9284, BRASS = 0xd9a441, LEAF = 0x6d9e3c, IRON = 0x4c4a4e;
export function furniture(rec) {
  const g = new THREE.Group(), C = rec.c || 0xb5432e, mats = new Map();
  const mat = (hex, glow) => { const k = hex + (glow ? 'g' : ''); if (!mats.has(k)) mats.set(k, glow ? new THREE.MeshBasicMaterial({ color: hex }) : new THREE.MeshStandardMaterial({ color: hex, roughness: 1 })); return mats.get(k); };
  const put = (geo, hex, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, glow) => { const m = new THREE.Mesh(geo, mat(hex, glow)); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; g.add(m); return m; };
  const box = (w, h, d, hex, ...at) => put(new THREE.BoxGeometry(w, h, d), hex, ...at), cyl = (a, b, h, hex, ...at) => put(new THREE.CylinderGeometry(a, b, h, 10), hex, ...at), ball = (r, hex, ...at) => put(new THREE.SphereGeometry(r, 9, 7), hex, ...at);
  const rod = (a, b, r, hex) => { const d = b.clone().sub(a), m = put(new THREE.CylinderGeometry(r, r * 1.08, d.length(), 7), hex); m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); return m; };
  const acorn = (x, y, z, s = 1) => { ball(0.11 * s, 0xc58a3e, x, y, z).scale.y = 1.25; put(new THREE.SphereGeometry(0.125 * s, 8, 4, 0, 6.3, 0, 1.6), DARK, x, y + 0.03 * s, z); };
  const mug = (x, y, z) => { cyl(0.09, 0.08, 0.17, CREAM, x, y, z); put(new THREE.TorusGeometry(0.06, 0.018, 5, 8), CREAM, x + 0.1, y, z); };
  // a striped cloth: segments in two colours, scalloped at its edge
  const stripes = (n, at) => { for (let i = 0; i < n; i++) at(i, i % 2 ? CREAM : C); };
  ({
    table() {   // tea for three, on a stump, under a parasol
      cyl(0.5, 0.62, 0.72, DARK, 0, 0.36, 0); cyl(0.92, 0.9, 0.12, PALE, 0, 0.78, 0); put(new THREE.TorusGeometry(0.9, 0.06, 6, 24), DARK, 0, 0.78, 0, Math.PI / 2);
      for (const a of [0.5, 2.6, 4.7]) { const x = Math.sin(a) * 1.35, z = Math.cos(a) * 1.35; cyl(0.3, 0.34, 0.42, WOOD, x, 0.21, z); cyl(0.31, 0.31, 0.09, C, x, 0.46, z); mug(Math.sin(a) * 0.6, 0.93, Math.cos(a) * 0.6); }
      cyl(0.26, 0.16, 0.14, C, 0.1, 0.9, 0.12); for (const [x, z] of [[0.02, 0.08], [0.2, 0.1], [0.1, 0.24]]) acorn(x, 1.0, z);
      rod(V(-0.12, 0.8, -0.2), V(-0.12, 3.05, -0.2), 0.06, DARK);
      stripes(10, (i, hex) => put(new THREE.ConeGeometry(1.75, 0.75, 2, 1, true, i * Math.PI / 5, Math.PI / 5), hex, -0.12, 2.78, -0.2).material.side = THREE.DoubleSide);
      ball(0.1, BRASS, -0.12, 3.2, -0.2);
    },
    stall() {   // a counter of fruit under an awning
      box(2.6, 0.85, 0.9, WOOD, 0, 0.42, 0); box(2.8, 0.12, 1.1, PALE, 0, 0.9, 0); for (let i = -2; i <= 2; i++) box(0.08, 0.8, 0.05, DARK, i * 0.6, 0.42, 0.48);
      for (const x of [-1.3, 1.3]) { rod(V(x, 0, -0.45), V(x, 2.6, -0.45), 0.07, DARK); rod(V(x, 0, 0.45), V(x, 2.15, 0.55), 0.07, DARK); }
      stripes(8, (i, hex) => { box(0.355, 0.05, 1.5, hex, (i - 3.5) * 0.355, 2.42, 0.12, 0.36); put(new THREE.CylinderGeometry(0.178, 0.178, 0.05, 10, 1, false, Math.PI / 2, Math.PI), hex, (i - 3.5) * 0.355, 2.16, 0.82, Math.PI / 2); });
      [[-0.85, 0xc8402f], [0, 0xe0a030], [0.85, 0x7a4f9c]].forEach(([x, hex], k) => { box(0.72, 0.2, 0.7, DARK, x, 1.05, 0, 0.15); for (let i = 0; i < 9; i++) ball(0.12, hex, x + (i % 3 - 1) * 0.21, 1.18 + (i % 2) * 0.03 + (k ? 0 : 0.01), (Math.floor(i / 3) - 1) * 0.2); });
    },
    hammock() {
      for (const s of [-1, 1]) { rod(V(s * 1.65, -0.1, 0), V(s * 1.8, 1.75, 0), 0.11, DARK); ball(0.15, C, s * 1.81, 1.82, 0); rod(V(s * 1.76, 1.45, 0), V(s * 1.15, 0.92, 0), 0.03, ROPE); }
      const y = (u) => 0.45 + 0.5 * u * u, n = 9; stripes(n, (i, hex) => { const u = ((i + 0.5) / n) * 2 - 1, w = 2.4 / n; box(w * 1.12, 0.06, 0.85 - 0.25 * u * u, hex, u * 1.2, y(u), 0, 0, 0, Math.atan(u * 0.85)); });
      ball(0.24, CREAM, -0.85, 0.92, 0).scale.set(1, 0.6, 1.3); box(0.32, 0.05, 0.24, 0x4f7fa0, 0.35, 0.56, 0.1, 0, 0.4);
    },
    workbench() {
      box(2.6, 0.14, 0.95, PALE, 0, 0.9, 0); for (const x of [-1.1, 1.1]) for (const z of [-0.36, 0.36]) box(0.16, 0.85, 0.16, DARK, x, 0.43, z); box(2.3, 0.08, 0.7, WOOD, 0, 0.3, 0);
      box(2.5, 1.25, 0.08, WOOD, 0, 1.6, -0.48); box(2.7, 0.12, 0.24, C, 0, 2.27, -0.44);
      rod(V(-0.95, 1.35, -0.4), V(-0.95, 1.95, -0.4), 0.035, PALE); box(0.36, 0.14, 0.12, IRON, -0.95, 1.95, -0.38); box(0.62, 0.2, 0.03, 0xb9bec2, -0.3, 1.75, -0.41, 0, 0, 0.12); box(0.18, 0.16, 0.06, C, -0.66, 1.7, -0.4);
      for (let i = 0; i < 3; i++) { rod(V(0.4 + i * 0.3, 1.45, -0.4), V(0.4 + i * 0.3, 1.8, -0.4), 0.03, C); rod(V(0.4 + i * 0.3, 1.8, -0.4), V(0.4 + i * 0.3, 2.02, -0.4), 0.02, 0xb9bec2); }
      for (let i = 0; i < 4; i++) box(1.5 - i * 0.1, 0.07, 0.22, i % 2 ? PALE : WOOD, 0.3, 0.38 + i * 0.08, 0.1 - i * 0.03, 0, 0.05 * i); box(0.34, 0.26, 0.3, IRON, 0.95, 1.1, 0.25); box(0.9, 0.1, 0.3, 0xc99a5a, -0.3, 1.02, 0.1, 0, 0.3); ball(0.1, 0xe7c88f, 0.3, 1.0, 0.2); ball(0.08, 0xe7c88f, 0.42, 0.99, 0.05);
      rod(V(1.75, 0, 0.1), V(1.75, 0.65, 0.1), 0.38, DARK); put(new THREE.CircleGeometry(0.37, 14), PALE, 1.75, 0.66, 0.1, -Math.PI / 2);
    },
    hoist() {   // a crane over the rim, with a crate on its rope
      box(1.2, 0.24, 1.2, DARK, 0, 0.12, 0); rod(V(0, 0, 0), V(0, 3.4, 0), 0.16, WOOD); rod(V(0, 1.7, 0.1), V(0, 3.05, 1.35), 0.09, DARK); rod(V(0, 3.2, -0.8), V(0, 3.2, 2.7), 0.13, WOOD); ball(0.18, C, 0, 3.5, 0);
      put(new THREE.TorusGeometry(0.2, 0.06, 6, 14), IRON, 0, 3.0, 2.45, 0, Math.PI / 2); rod(V(0, 2.9, 2.62), V(0, 0.9, 2.62), 0.03, ROPE); rod(V(0, 3.05, 2.3), V(0, 0.95, 0.35), 0.025, ROPE);
      put(new THREE.CylinderGeometry(0.22, 0.22, 0.8, 10), ROPE, 0, 0.8, 0.32, 0, 0, Math.PI / 2); rod(V(0.4, 0.8, 0.32), V(0.55, 1.15, 0.32), 0.04, IRON);
      box(0.85, 0.7, 0.85, PALE, 0, 0.35, 2.62); for (const s of [-1, 1]) { box(0.1, 0.74, 0.9, DARK, s * 0.4, 0.35, 2.62); rod(V(s * 0.38, 0.7, 2.62), V(0, 1.1, 2.62), 0.025, ROPE); } for (let i = 0; i < 5; i++) acorn(-0.24 + i * 0.12, 0.76, 2.5 + (i % 2) * 0.22, 1.2);
    },
    garden() {
      box(2.4, 0.42, 1.1, WOOD, 0, 0.21, 0); box(2.2, 0.1, 0.92, 0x4a3422, 0, 0.42, 0); for (const x of [-1.2, 1.2]) box(0.14, 0.55, 1.16, DARK, x, 0.27, 0); box(2.5, 0.1, 0.1, C, 0, 0.44, 0.55);
      for (const [x, z, r] of [[-0.8, 0.1, 0.27], [-0.35, -0.15, 0.2]]) { for (let i = 0; i < 6; i++) ball(r * 0.62, 0xe08a2e, x + Math.cos(i) * r * 0.45, 0.5 + r * 0.5, z + Math.sin(i) * r * 0.45); cyl(0.03, 0.05, 0.16, LEAF, x, 0.6 + r, z); }
      for (let i = 0; i < 5; i++) { const x = 0.1 + i * 0.22, z = (i % 2 - 0.5) * 0.4; for (let k = 0; k < 4; k++) put(new THREE.ConeGeometry(0.07, 0.42, 4), i % 2 ? 0x86b84a : LEAF, x + Math.cos(k * 1.6) * 0.07, 0.64, z + Math.sin(k * 1.6) * 0.07, Math.sin(k * 1.6) * 0.5, 0, -Math.cos(k * 1.6) * 0.5); cyl(0.06, 0.03, 0.12, 0xe2702c, x, 0.49, z); }
      rod(V(1.0, 0.4, -0.35), V(1.0, 1.75, -0.35), 0.04, DARK); for (let i = 0; i < 6; i++) { ball(0.17, i % 2 ? LEAF : 0x86b84a, 1.0 + Math.sin(i * 2.2) * 0.12, 0.7 + i * 0.19, -0.35 + Math.cos(i * 2.2) * 0.12); if (i % 2) ball(0.075, 0xd63d30, 1.0 + Math.sin(i * 2.2 + 1) * 0.24, 0.66 + i * 0.19, -0.35 + Math.cos(i * 2.2 + 1) * 0.24); }
      cyl(0.16, 0.13, 0.26, 0x7f9aa8, 1.5, 0.13, 0.35); rod(V(1.62, 0.14, 0.35), V(1.86, 0.3, 0.35), 0.03, 0x7f9aa8);
    },
    telescope() {
      for (const a of [0.5, 2.6, 4.7]) rod(V(Math.sin(a) * 0.6, 0, Math.cos(a) * 0.6), V(0, 1.35, 0), 0.055, DARK); ball(0.13, BRASS, 0, 1.4, 0);
      const d = V(0, 0.42, 1).normalize(), p = (t) => V(0, 1.5, 0).addScaledVector(d, t); rod(p(-0.75), p(0.25), 0.13, C); rod(p(0.2), p(1.0), 0.17, C); rod(p(0.95), p(1.1), 0.22, BRASS); rod(p(0.17), p(0.24), 0.19, BRASS); rod(p(-0.95), p(-0.72), 0.09, BRASS);
      cyl(0.34, 0.38, 0.4, WOOD, 0.1, 0.2, -1.05); cyl(0.35, 0.35, 0.08, CREAM, 0.1, 0.43, -1.05);
    },
    stove() {   // a clay oven with a fire in it, and a pot
      cyl(0.78, 0.84, 0.5, STONE, 0, 0.25, 0); put(new THREE.SphereGeometry(0.72, 12, 7, 0, 6.3, 0, 1.6), 0xc07a50, 0, 0.5, 0); put(new THREE.CylinderGeometry(0.31, 0.31, 0.2, 14), DARK, 0, 0.68, 0.6, Math.PI / 2); put(new THREE.CircleGeometry(0.27, 14), 0xffa03a, 0, 0.68, 0.71, 0, 0, 0, true);
      cyl(0.15, 0.18, 0.95, STONE, 0, 1.45, -0.25); cyl(0.22, 0.22, 0.1, C, 0, 1.95, -0.25); rod(V(-0.95, 0, 0.35), V(-0.95, 0.35, 0.35), 0.3, DARK); cyl(0.28, 0.22, 0.32, IRON, -0.95, 0.5, 0.35); cyl(0.25, 0.25, 0.03, 0xd98c3f, -0.95, 0.66, 0.35);
      for (let i = 0; i < 6; i++) put(new THREE.CylinderGeometry(0.09, 0.09, 0.6, 7), i % 2 ? WOOD : DARK, 1.0 + (i % 3) * 0.18 - 0.1, 0.09 + Math.floor(i / 3) * 0.17, 0.1, Math.PI / 2);
    },
    swing() {   // a log across two forks, and a seat on ropes
      for (const s of [-1, 1]) { rod(V(s * 1.55, -0.1, 0.55), V(s * 1.3, 3.1, 0), 0.11, DARK); rod(V(s * 1.55, -0.1, -0.55), V(s * 1.3, 3.1, 0), 0.11, DARK); ball(0.17, C, s * 1.75, 3.1, 0); }
      rod(V(-1.75, 3.1, 0), V(1.75, 3.1, 0), 0.15, WOOD); for (const s of [-1, 1]) { rod(V(s * 0.5, 3.0, 0), V(s * 0.5, 0.75, 0.28), 0.035, ROPE); put(new THREE.TorusGeometry(0.17, 0.045, 5, 10), ROPE, s * 0.5, 3.1, 0, 0, Math.PI / 2); } box(1.25, 0.1, 0.42, C, 0, 0.72, 0.28);
      for (let i = 0; i < 7; i++) ball(0.13, i % 3 ? LEAF : 0xe88fb6, -1.5 + i * 0.5, 3.22 + (i % 2) * 0.07, 0.08);
    },
    mast() {   // the top of the tallest climb: a pole you can see from the lawn
      cyl(0.42, 0.5, 0.35, STONE, 0, 0.17, 0); rod(V(0, 0, 0), V(0, 7.2, 0), 0.1, WOOD); ball(0.2, BRASS, 0, 7.3, 0); put(new THREE.CylinderGeometry(0.62, 0.45, 0.5, 10, 1, true), DARK, 0, 4.6, 0).material.side = THREE.DoubleSide; cyl(0.5, 0.45, 0.08, WOOD, 0, 4.4, 0); put(new THREE.TorusGeometry(0.62, 0.05, 5, 16), ROPE, 0, 4.86, 0, Math.PI / 2);
      for (let i = 0; i < 6; i++) box(0.36, 1.0 - i * 0.15, 0.04, i % 2 ? CREAM : C, 0.26 + i * 0.36, 6.55 - i * 0.03, Math.sin(i * 0.9) * 0.1, 0, Math.cos(i * 0.9) * 0.35);
      for (const s of [-1, 1]) rod(V(0, 4.3, 0), V(s * 1.0, 0, -0.9), 0.025, ROPE);
    },
    books() {
      box(2.2, 1.9, 0.12, DARK, 0, 0.95, -0.3); for (const x of [-1.1, 1.1]) box(0.12, 1.9, 0.6, WOOD, x, 0.95, 0); for (const y of [0.08, 0.7, 1.3, 1.88]) box(2.3, 0.09, 0.66, WOOD, 0, y, 0);
      const hues = [C, 0x4f7fa0, 0xd9a336, 0x5b8a48, 0x7a5aa0, CREAM]; for (let r = 0; r < 3; r++) for (let i = 0; i < 11; i++) { if ((i * 7 + r * 5) % 9 === 0) continue; const h = 0.34 + ((i * 5 + r * 3) % 4) * 0.04; box(0.13, h, 0.36, hues[(i * 3 + r) % 6], -0.92 + i * 0.18, [0.13, 0.75, 1.35][r] + h / 2, 0.02, 0, 0, (i * 7 + r) % 5 ? 0 : 0.14); }
      acorn(0.6, 2.05, 0, 1.6); cyl(0.12, 0.1, 0.2, C, -0.6, 2.02, 0); ball(0.2, LEAF, -0.6, 2.24, 0);
    },
  })[rec.kind]?.();
  const at = middleOf(rec); g.position.set(at.x, rec.h || 0, at.z); g.rotation.y = rec.yaw || 0;
  return g;
}
