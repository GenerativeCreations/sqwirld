// THE STONEBOUGH, which is a bough: one limb of the great tree as broad as a road, still bark and leaf where it leaves
// Crownreach, going grey along its length, and stone by the time it reaches the mountain. It lies UNDER the walkway
// (every floor, edge and height is the level's own) and its side limbs go out over the drop: high on the far side, low on
// the side the camera looks in from, so none of them ever stands in front of a player. Picture only.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TILE, tileToWorld, hasFloorGeometry } from '/shared/dungeon.js';
import { grainPaint } from './worldtree.js';
import { leafPuff } from './foliage.js';

export const STONE_END = 9;   // the last of it, at the mountain, is broken rock (world.js edgeStrata): the wood stops short, under the floor
const h1 = (x) => { const s = Math.sin(x * 78.23 + 2.7) * 43758.5453; return s - Math.floor(s); };
const clamp = (v) => Math.max(0, Math.min(1, v)), ease = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
const BARK = new THREE.Color(0xc08a5c), STONE = new THREE.Color(0xd6cfc0);
const LEAF = [0x5f9a34, 0x7aa83a, 0xb8a03a, 0xc98a3a];   // green by the tree, turning as the wood goes to stone

// How far the floor reaches to either side, column by column, eased so the limb swells round the wide places.
export function spanOf(d) {
  const lo = [], hi = []; let x0 = d.W, x1 = 0;
  for (let tx = 0; tx < d.W; tx++) { let a = null, b = null; for (let ty = 0; ty < d.H; ty++) if (hasFloorGeometry(d, tx, ty)) { a ??= ty; b = ty; } lo.push(a); hi.push(b); if (a !== null) { x0 = Math.min(x0, tx); x1 = Math.max(x1, tx); } }
  const z = (ty) => tileToWorld(0, ty).z, wx = (tx) => tileToWorld(tx, 0).x, X0 = wx(x0) - TILE / 2, X1 = wx(x1) + TILE / 2;
  const at = (x) => { const c = Math.max(x0, Math.min(x1, (x - wx(0)) / TILE)); let a = 1e9, b = -1e9, A = 0, B = 0, n = 0; for (let k = Math.max(x0, Math.floor(c - 1)); k <= Math.min(x1, Math.ceil(c + 1)); k++) { a = z(lo[k]); b = z(hi[k]); const w = Math.max(0, 1.6 - Math.abs(k - c)); A += a * w; B += b * w; n += w; } return [A / n - TILE / 2, B / n + TILE / 2]; };
  return { X0, X1, at };
}
// 1 where it is living wood, 0 where it is stone
export const alive = (span, x) => ease((x - span.X0) / (span.X1 - span.X0) * 1.5 - 0.3);

function skin(rings, sides, tint, seed, round = 0) {   // (round: the bark keeps one width all along, so it never bunches where a limb narrows)   // rings: {c:[x,y,z], ring:(angle)=>[y,z]…}
  const pos = [], col = [], grain = [], idx = []; let run = 0, last = null; const C = new THREE.Color();
  rings.forEach((r, i) => {
    if (last) run += r.c.distanceTo(last); last = r.c; let arc = 0, was = null;
    for (let k = 0; k <= sides; k++) { const p = r.at(k / sides * Math.PI * 2); if (was) arc += p.distanceTo(was); was = p; pos.push(p.x, p.y, p.z); grain.push((round ? k / sides * round : arc) + seed * 31, run + 40, 0); tint(C, p.x); col.push(C.r, C.g, C.b); }
    if (i) for (let k = 0; k < sides; k++) { const a = (i - 1) * (sides + 1) + k, b = a + sides + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function limb(pts, fat, end, seed, tint, sides) {
  const curve = new THREE.CatmullRomCurve3(pts), n = Math.ceil(curve.getLength() / 1.1), N = new THREE.Vector3(), B = new THREE.Vector3(), up = new THREE.Vector3(0.2, 1, 0.1).normalize(), rings = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, c = curve.getPointAt(t), T = curve.getTangentAt(t), w = (fat + (end - fat) * t ** 0.8) * (1 + 0.12 * Math.sin(t * 13 + seed * 5)) * (i === n ? 0.05 : 1);
    B.crossVectors(T, up).normalize(); N.crossVectors(B, T); const b = B.clone(), m = N.clone();
    rings.push({ c, at: (a) => { const q = w * (1 + 0.1 * Math.sin(a * 3 + seed * 9 + t * 5)); return c.clone().addScaledVector(m, Math.sin(a) * q).addScaledVector(b, Math.cos(a) * q); } });
  }
  return skin(rings, sides, tint, seed);
}

export function buildBough(d, { touch = false } = {}) {
  const span = spanOf(d), wood = [], leaves = [], sides = touch ? 14 : 22, L = span.X1 - span.X0;
  const tint = (C, x) => C.copy(STONE).lerp(BARK, alive(span, x));
  // the limb itself, from the tree away in the east to its broken stone end
  const rings = [], step = touch ? 2 : 1.3;
  const xs = []; const tip = span.X0 + STONE_END; for (let q = 0; q <= 8; q++) xs.push(tip - 7 * Math.cos(q / 8 * Math.PI / 2)); for (let x = tip + step; x <= span.X1 + 46; x += step) xs.push(x);   // (close rings round the blunt stone end)
  for (const x of xs) {
    const west = clamp((tip - x) / 7), blunt = Math.sqrt(Math.max(0.0004, 1 - west * west)), east = clamp((x - span.X1) / 46), out = clamp((x - span.X1) / 7);
    const [a, b] = span.at(x), zc = (a + b) / 2, hw = (b - a) / 2 * blunt * (1 + 0.5 * east), deep = ((b - a) * 0.4 * (1 + 0.5 * east) + 1.8) * blunt;
    const crown = 0.7 * hw * ease((out - 0.2) * 1.4), top = -0.42 - crown - 1.4 * ease(out) - 1.2 * west - 7 * east ** 1.4;   // (past the walkway it rounds over, and never stands above it)
    rings.push({ c: new THREE.Vector3(x, top, zc), at: (t) => {
      const s = Math.sin(t), under = s < 0, k = Math.abs(s), knot = 0.45 * Math.sin(x * 0.21 + t * 3) + 0.3 * Math.sin(x * 0.53 - t * 5) + 0.22 * Math.sin(t * 11 + x * 0.12);
      const bulge = (under ? 0.15 + 0.95 * Math.sqrt(k) + knot * k : 0.15) * blunt;
      return new THREE.Vector3(x + (under ? 0.35 * knot : 0), top + (under ? -(k ** 0.8) * (deep + knot * blunt) : k * crown), zc + Math.cos(t) * (hw + bulge));
    } });
  }
  wood.push(skin(rings, sides, tint, 1, 34));
  // the limbs that leave it: [how far along from the stone end, which side, how long, how high it climbs]
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  [[0.12, -1, 13, 5], [0.24, -1, 17, 9], [0.42, -1, 15, 6], [0.58, -1, 21, 11], [0.76, -1, 18, 8], [0.93, -1, 24, 12], [0.18, 1, 12, -3], [0.38, 1, 15, -4], [0.62, 1, 17, -3], [0.86, 1, 19, -4]].forEach(([f, side, len, up], i) => {
    const x = span.X0 + L * f, [a, b] = span.at(x), edge = side < 0 ? a : b, lean = (h1(i) - 0.5) * 12, live = alive(span, x);
    const at = (t) => V(x + lean * t * t, -3.2 + (up + 3.2) * t ** 1.5 + 0.5 * Math.sin(t * 6 + i), edge + side * (-2 + (len + 2) * t));
    const fat = 1.5 + len * 0.045; wood.push(limb([0, 0.25, 0.5, 0.75, 1].map(at), fat, 0.32, i + 2, tint, touch ? 6 : 9));
    const tips = [[at(1), 1]];
    for (let k = 0; k < 3; k++) {   // it forks on the way out
      const t = 0.5 + k * 0.17, p = at(t), turn = (k % 2 ? 1 : -1) * (3.5 + 3 * h1(i * 7 + k)), rise = side < 0 ? 2 + 2.6 * h1(i * 5 + k) : 0.6, q = V(p.x + turn, p.y + rise, p.z + side * (2 + 2.4 * h1(i + k * 3)));
      wood.push(limb([p, V((p.x + q.x) / 2, (p.y + q.y) / 2 - 0.5, (p.z + q.z) / 2), q], fat * 0.42 * (1.2 - t * 0.5), 0.14, i * 4 + k + 20, tint, touch ? 5 : 7)); tips.push([q, 0.8]);
    }
    // leaves where the wood is alive, fewer and more golden toward the stone, and none on the stone
    for (const [k, [p, size]] of tips.entries()) {
      if (live < 0.12 || h1(i * 13 + k) > live * 1.5) continue;
      const r = (2.5 + 1.9 * h1(i + k * 11)) * size * (0.65 + 0.35 * live), c = LEAF[Math.min(3, Math.floor((1 - live) * 3.2 + h1(i * 3 + k) * 0.9))];
      leaves.push(leafPuff(new THREE.IcosahedronGeometry(r, 1).scale(1.4, 0.7, 1.25).translate(p.x, p.y + r * 0.2, p.z), new THREE.Color(c), touch ? { most: 240 } : { fine: 0.6 }));
    }
  });
  const group = new THREE.Group(); group.name = 'bough';
  const bark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }); grainPaint(bark, 1.5, false);
  const body = new THREE.Mesh(mergeGeometries(wood), bark); body.name = 'boughWood'; group.add(body);
  if (leaves.length) { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }); m.userData.leafy = true; const top = new THREE.Mesh(mergeGeometries(leaves), m); top.name = 'boughLeaves'; group.add(top); }
  for (const m of group.children) { m.castShadow = m.receiveShadow = true; m.raycast = () => {}; }
  return group;
}
