import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TILE } from '/shared/dungeon.js';
import { grainPaint } from './worldtree.js';
import { branch, tint } from './ways.js';

export const TREE_ROOM = { up: 40, down: 3, out: 0.95 };   // how high the wall goes, how deep, how far past the floor (units)
const LOOKS = {
  oak: { wood: 0xb97b46, glow: 0x4a2510, root: 0x9a6436, rim: 0xcf9659, day: 0xfff0c0, beam: 0xffe2a4, dark: 0x1a0f07, cloth: [0xb8452e, 0x5d7434, 0xd8a23c], lamp: 0xffc766, moss: [0.2, 0.13, 0.05],
    holes: [[232, 17.5, 2.5], [268, 13.2, 1.5], [196, 21, 1.7], [292, 22, 2.1], [165, 16.6, 1.8]], shelves: [[318, 1.1, 5], [342, 1.1, 5], [152, 1.1, 5]], banners: [[256, 9.2], [186, 8.6], [280, 12.6]] },
  look: { wood: 0xb08a62, glow: 0x33261c, root: 0x8a6c50, rim: 0xc7ab88, day: 0xe4f0ff, beam: 0xbfd6f2, dark: 0x0e141b, cloth: [0x34587f, 0xc9a25e, 0x4d7f8f], lamp: 0xffd58a, moss: [0.13, 0.15, 0.11],
    holes: [[152, 9.6, 3.1], [205, 13.5, 2.2], [262, 11, 2], [300, 16, 2.6], [232, 20, 1.6]], shelves: [[205, 1.1, 5], [322, 1.1, 5]], banners: [[282, 7.6], [226, 8.4], [318, 9.6], [190, 9.8]] },
};
// the wood of its ledges, stairs and bough (ways.js), and what grows on it: dry in here, so hardly any
export const ROOM_WOOD = { oak: { tone: 0x9c6c3e, moss: [0.24, 0.16, 0.06] }, look: { tone: 0x94775a, moss: [0.2, 0.17, 0.11] } };
const rad = (deg) => deg * Math.PI / 180, V = (x, y, z) => new THREE.Vector3(x, y, z), h1 = (x) => { const s = Math.sin(x * 78.23 + 2.7) * 43758.5453; return s - Math.floor(s); };

export function buildTreeRoom(d, { touch = false } = {}) {
  const room = d.pois.hollow, look = LOOKS[room.tree] || LOOKS.oak, group = new THREE.Group(), R = room.r * TILE + TREE_ROOM.out; group.name = 'treeroom';
  group.position.set((room.cx + 0.5) * TILE, 0, (room.cy + 0.5) * TILE);
  // THE WALL. Nine great ribs; it leans in as it goes up, and spreads at the foot, where the ribs are roots.
  const rib = (a, y) => 0.75 * Math.cos(a * 9 + 0.5 * Math.sin(y * 0.11) + 0.4) + 0.32 * Math.sin(a * 21 - y * 0.07 + 2) + 0.4 * Math.sin(a * 4 + y * 0.09);
  const wallAt = (a, y, out = 0) => { const foot = Math.max(0, 1 - Math.max(0, y) / 2.6) ** 2, r = (R + 0.35 - 0.5 * rib(a, y) - foot * (0.75 + 0.45 * Math.cos(a * 9 + 0.4))) * (1 - 0.4 * Math.max(0, (y - 12) / TREE_ROOM.up) ** 1.4) - out; return V(Math.cos(a) * r, y, Math.sin(a) * r); };
  const A = touch ? 108 : 180, Y = touch ? 22 : 34, pos = [], grain = [], col = [], idx = [], wood = new THREE.Color(look.wood);
  for (let j = 0; j <= Y; j++) for (let i = 0; i <= A; i++) {
    const a = i / A * Math.PI * 2 + Math.PI / 4, y = -TREE_ROOM.down + (TREE_ROOM.up + TREE_ROOM.down) * (j / Y) ** 1.35, p = wallAt(a, y), deep = 0.74 + 0.26 * (0.5 + 0.5 * rib(a, y)), dark = 1 - 0.62 * Math.max(0, (y - 14) / (TREE_ROOM.up - 14));
    pos.push(p.x, p.y, p.z); grain.push(a * R * 0.8, y + 40, 1); col.push(wood.r * deep * dark, wood.g * deep * dark, wood.b * deep * dark);
  }
  for (let j = 0; j < Y; j++) for (let i = 0; i < A; i++) { const p = j * (A + 1) + i, q = p + A + 1; idx.push(p, p + 1, q, p + 1, q + 1, q); }   // wound to face inward
  const skin = new THREE.BufferGeometry(); skin.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); skin.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); skin.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); skin.setIndex(idx); skin.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: look.glow, roughness: 0.95, fog: false }); grainPaint(mat, 2.2, false, undefined, look.moss);
  const wall = new THREE.Mesh(skin, mat); wall.name = 'treeroomWall'; wall.receiveShadow = true;

  const lit = [], carved = [], beams = [], mossy = [];   // what shines, what is cut in the wall, the light that falls in, the roots
  const face = (a) => Math.atan2(-Math.cos(a), -Math.sin(a)), set = (g, a, y, out = 0.15) => { const p = wallAt(a, y, out); return g.rotateY(face(a)).translate(p.x, p.y, p.z); };
  // A KNOTHOLE: rolled lips of pale wood, one inside the other, round the light, and the light that comes in by it
  const hole = (a, y, s, tall = 1.15) => {
    for (const [r, w, k, out] of [[1.34, 0.3, 0.72, -0.1], [1.1, 0.22, 1, 0.12]]) carved.push(tint(set(new THREE.TorusGeometry(s * r, s * w, 7, touch ? 16 : 26).scale(0.86, tall, 0.8), a, y, out), look.rim, k));
    lit.push(outdoors(set(new THREE.CircleGeometry(s * 1.06, 24).scale(0.86, tall, 1), a, y, 0.1), y - s * tall * 1.5, s * tall * 2.6));
  };
  for (const [deg, y, s] of look.holes) {
    const a = rad(deg); hole(a, y, s); const p = wallAt(a, y, 0.3), to = V(p.x * 0.18, 0, p.z * 0.18), n = 10, v = [], c = [];
    const U = V(-Math.sin(a), 0, Math.cos(a)), W = V(0, 1, 0), at = (k, t) => { const q = k / n * Math.PI * 2, r = s * (0.8 + 1.1 * t); return p.clone().lerp(to, t).addScaledVector(U, Math.cos(q) * r).addScaledVector(W, Math.sin(q) * r * (1 - 0.5 * t)); };
    for (let k = 0; k < n; k++) { const P = [at(k, 0), at(k + 1, 0), at(k + 1, 1), at(k, 0), at(k + 1, 1), at(k, 1)], T = [1, 1, 0, 1, 0, 0]; P.forEach((q, i) => { v.push(q.x, q.y, q.z); const C = new THREE.Color(look.beam).multiplyScalar(T[i]); c.push(C.r, C.g, C.b); }); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); beams.push(g);
  }
  // A DOORWAY at every door: a tall arch grown round the way out, a sill, a lantern each side, and the day beyond
  for (const { deg, h } of room.doors) {
    const a = rad(deg), arch = (r, w, k, out) => { const pts = []; for (let i = 0; i <= 14; i++) { const t = i / 14 * Math.PI; pts.push(V(Math.cos(t) * r, 2 + Math.sin(t) * r * 1.35, 0)); } pts.unshift(V(r * 1.1, -0.2, 0)); pts.push(V(-r * 1.1, -0.2, 0)); return tint(set(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 26, w, 7), a, h, out), look.rim, k); };
    carved.push(arch(1.62, 0.36, 0.7, 0.05), arch(1.32, 0.22, 1, 0.3));
    const s = new THREE.Shape(); s.moveTo(-1.32, -0.1); s.lineTo(1.32, -0.1); s.lineTo(1.3, 2); for (let i = 0; i <= 12; i++) { const t = i / 12 * Math.PI; s.lineTo(Math.cos(t) * 1.3, 2 + Math.sin(t) * 1.75); } s.lineTo(-1.32, -0.1);
    lit.push(outdoors(set(new THREE.ShapeGeometry(s), a, h, 0.28), h)); carved.push(tint(set(new THREE.BoxGeometry(3.2, 0.24, 1.5), a, h - 0.06, 0.6), look.rim, 0.82));
    for (const k of [-1, 1]) lamp(a + k * 2.25 / R, h + 3.1);
  }
  // what you see through a doorway: leaves below, sky above
  function outdoors(g, h, tall = 3.7) { tint(g, 0xffffff, 1); const c = g.attributes.color, p = g.attributes.position, lo = new THREE.Color(0x86a544), mid = new THREE.Color(0xd9e39a), hi = new THREE.Color(look.day), q = new THREE.Color(); for (let i = 0; i < c.count; i++) { const t = Math.min(1, Math.max(0, (p.getY(i) - h) / tall)); q.copy(t < 0.5 ? lo : mid).lerp(t < 0.5 ? mid : hi, t < 0.5 ? t * 2 : t * 2 - 1); c.setXYZ(i, q.r, q.g, q.b); } return g; }
  // LANTERNS on pegs, up the wall beside the stairs
  function lamp(a, y) {
    const p = wallAt(a, y, 0.75), b = wallAt(a, y + 0.6, -0.2); carved.push(tint(rodAt(b, V(p.x, y + 0.5, p.z), 0.07), 0x5a3c22, 1), tint(new THREE.CylinderGeometry(0.2, 0.26, 0.09, 8).translate(p.x, y + 0.3, p.z), 0x5a3c22, 1), tint(new THREE.CylinderGeometry(0.24, 0.2, 0.08, 8).translate(p.x, y - 0.3, p.z), 0x5a3c22, 1));
    lit.push(tint(new THREE.CylinderGeometry(0.17, 0.17, 0.5, 8).translate(p.x, y, p.z), look.lamp, 1.1));
  }
  for (const w of d.pois.ways || []) if (w.k === 'stair') for (let i = 1; i < w.p.length - 1; i += 3) lamp(Math.atan2(w.p[i][1] - room.cy, w.p[i][0] - room.cx), w.p[i][2] + 2.9);
  // SHELVES cut into the wall, with what a household keeps
  for (const [n, [deg, y0, wide]] of look.shelves.entries()) for (let k = 0; k < 3; k++) {
    const a0 = rad(deg), y = y0 + k * 1.15, half = wide / 2 / R; for (let i = -2; i <= 2; i++) carved.push(tint(set(new THREE.BoxGeometry(wide / 5 + 0.06, 0.13, 0.95), a0 + i * half * 0.4, y, 0.55), look.rim, 0.9));
    for (let i = 0, u = -0.92; u < 0.9; i++) {
      const s = n * 31 + k * 13 + i, q = h1(s), a = a0 + u * half, hex = look.cloth[Math.floor(h1(s * 3) * 3)];
      if (q < 0.68) { const t = 0.5 + 0.3 * h1(s * 7); carved.push(tint(set(new THREE.BoxGeometry(0.17, t, 0.5).rotateZ(q < 0.1 ? 0.25 : 0), a, y + 0.07 + t / 2, 0.6), hex, 0.75 + 0.5 * h1(s * 5))); u += 0.21 / wide * 2; }
      else if (q < 0.86) { carved.push(tint(set(new THREE.CylinderGeometry(0.24, 0.2, 0.5, 9), a + 0.1 * half, y + 0.32, 0.65), 0xd9b98a, 1), tint(set(new THREE.CylinderGeometry(0.17, 0.2, 0.1, 9), a + 0.1 * half, y + 0.62, 0.65), 0x7a5230, 1)); u += 0.66 / wide * 2; }
      else { carved.push(tint(set(new THREE.SphereGeometry(0.22, 9, 7).scale(1, 1.2, 1), a + 0.08 * half, y + 0.3, 0.65), 0xc98a42, 1), tint(set(new THREE.SphereGeometry(0.25, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), a + 0.08 * half, y + 0.38, 0.65), 0x6b4424, 1)); u += 0.6 / wide * 2; }
    }
  }
  // CLOTH on the wall: a long pennant on a peg, with a band and a sewn acorn
  for (const [k, [deg, y]] of look.banners.entries()) {
    const a = rad(deg), hex = look.cloth[k % look.cloth.length], cut = new THREE.Shape([[-0.75, 0], [0.75, 0], [0.75, -2.9], [0, -3.5], [-0.75, -2.9]].map(([x, z]) => new THREE.Vector2(x, z)));
    carved.push(tint(set(new THREE.ShapeGeometry(cut), a, y, 0.62), hex, 0.95), tint(set(new THREE.PlaneGeometry(1.5, 0.2).translate(0, -0.5, 0), a, y, 0.64), 0xe6cf98, 1), tint(set(new THREE.CircleGeometry(0.36, 14).scale(0.85, 1.15, 1).translate(0, -1.75, 0), a, y, 0.64), 0xd9a044, 1), tint(set(new THREE.CircleGeometry(0.38, 14, 0, Math.PI).scale(1, 0.75, 1).translate(0, -1.62, 0), a, y, 0.66), 0x5d3a20, 1), tint(set(new THREE.CylinderGeometry(0.08, 0.08, 1.9, 6).rotateZ(Math.PI / 2), a, y, 0.6), 0x5a3c22, 1));
  }
  // BRACKET FUNGUS in steps up the wall, and roots: the ribs let go of the wall at the foot and run out over the floor
  const clear = (a, y, w = 0.3) => !room.doors.some((q) => Math.abs(Math.atan2(Math.sin(a - rad(q.deg)), Math.cos(a - rad(q.deg)))) < w && Math.abs(y - q.h - 1.8) < 4.4) && !look.shelves.some(([deg, y0]) => Math.abs(Math.atan2(Math.sin(a - rad(deg)), Math.cos(a - rad(deg)))) < 0.24 && y < y0 + 4.2);
  for (let k = 0; k < (touch ? 16 : 30); k++) {
    const a = k * 2.39996, y = 2 + 19 * h1(k * 3), s = 0.55 + 0.75 * h1(k * 7); if (!clear(a, y)) continue;
    for (let j = 0; j < 3; j++) { const q = s * (1 - 0.24 * j), b = a + (h1(k + j) - 0.5) * 0.09; carved.push(tint(set(new THREE.SphereGeometry(q, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(1, 0.34, 0.9), b, y + j * 0.62, -0.05), j % 2 ? 0xe7c98e : 0xd8a860, 0.95), tint(set(new THREE.CylinderGeometry(q * 0.98, q * 0.62, 0.12, 10).scale(1, 1, 0.9), b, y + j * 0.62 - 0.05, -0.05), 0xf4e4c0, 1)); }
  }
  for (let k = 0; k < 9; k++) {
    const a = (k * 2 * Math.PI - 0.4) / 9 + 0.06 * (h1(k) - 0.5), way = 0.22 * (h1(k * 5) - 0.5); if (!clear(a, 1.5, 0.26)) continue;
    const at = (t, y, out) => { const p = wallAt(t, Math.max(0, y), out); p.y = y; return p; };
    mossy.push(branch([at(a, 3.6, -0.5), at(a, 2.6, 0.05), at(a + way * 0.3, 1.2, 0.6), at(a + way, 0.12, 1.35), at(a + way * 1.9, -0.25, 2.6)], 0.62, 0.24, k + 3, look.root, touch ? 6 : 9));
  }
  // THE CUT EDGE: where you look in over the near side the trunk is sawn through at the floor: pale sapwood, then bark.
  // It covers the corners of the floor's squares, which stuck out past the wall like the teeth of a saw.
  { const N = touch ? 72 : 132, v = [], c = [], lay = [[-1.5, 0.045, look.rim, 0.62], [-1.05, 0.07, look.rim, 0.8], [0.9, 0.09, look.rim, 0.92], [1.35, 0.1, look.root, 0.8], [1.9, 0.02, look.root, 0.5], [2.1, -0.6, look.root, 0.38], [1.9, -3, look.root, 0.12]];
    const at = ([o, y], i) => { const a = i / N * Math.PI * 2, r = R + o + (o > 1 ? 0.3 * rib(a, 0) : o < -1.2 ? 0.16 * Math.sin(a * 13 + 1) : 0); return [Math.cos(a) * r, y, Math.sin(a) * r]; };
    for (let j = 0; j < lay.length - 1; j++) for (let i = 0; i < N; i++) for (const [q, k] of [[j, i], [j + 1, i + 1], [j + 1, i], [j, i], [j, i + 1], [j + 1, i + 1]]) { v.push(...at(lay[q], k)); const C = new THREE.Color(lay[q][2]).multiplyScalar(lay[q][3] * (0.94 + 0.12 * h1(k % N))); c.push(C.r, C.g, C.b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals(); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(new Float32Array(v.length), 3)); carved.push(g); }
  const add = (parts, m, name) => { const q = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false), m); q.name = name; q.raycast = () => {}; group.add(q); return q; };
  const plain = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: look.glow, emissiveIntensity: 0.5, roughness: 0.9, fog: false }), root = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: look.glow, emissiveIntensity: 0.6, roughness: 0.95 }); grainPaint(root, 1.3, true, undefined, look.moss);
  group.add(wall); add(carved, plain, 'treeroomCarved').castShadow = false; add(mossy, root, 'treeroomRoots').receiveShadow = true;
  add(lit, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), 'treeroomLight');
  add(beams, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false }), 'treeroomBeams').renderOrder = 2;
  // past the wall, where you look in over its near side, there is only the dark of the wood: no sky, no hills
  const dark = new THREE.Mesh(new THREE.SphereGeometry(120, 16, 10), new THREE.MeshBasicMaterial({ color: look.dark, side: THREE.BackSide, fog: false })); dark.name = 'treeroomDark'; dark.raycast = () => {}; group.add(dark);
  wall.raycast = () => {};
  return group;
}
const rodAt = (a, b, r) => { const v = b.clone().sub(a), L = v.length(); return new THREE.CylinderGeometry(r, r, L, 6).applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), v.normalize())).setPosition(a.clone().add(b).multiplyScalar(0.5))); };
