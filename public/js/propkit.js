// THE PROP KIT: the small things of the world (crates, barrels, pots, mushrooms, crystals), modelled
// and painted rather than stacked from bare boxes and cones.
//
// WHY. A picture critic kept naming the same handful of shapes in every zone: a crate was a plain cube,
// a pot was a ball with corners, a glowing cap was a blown white dome, a crystal was a flat cone. Each is
// a primitive in one flat colour, and they are what stands nearest the lens.
//
// HOW IT STAYS CHEAP. world.js already folds every prop of a zone into one mesh whose colour is per
// vertex. So the paint here is per vertex too: a lit edge, a dark foot, a stave a shade off its
// neighbour. No texture, no light, no extra draw call. A shape is built once per colour and shared.
//
// The paint is a multiplier on the prop's own ink, so a zone's palette still decides what colour it is.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lump } from './bark.js';

const FLAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1, flatShading: true });
const SOFT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1 });
const LIT = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });

const memo = new Map();
const once = (key, make) => { let g = memo.get(key); if (!g) memo.set(key, (g = make())); return g; };
const tmp = new THREE.Color();
/** An ink taken `k` times brighter and `w` of the way to white (or to `to`). */
const ink = (hex, k = 1, w = 0, to = 0xffffff) => { const c = new THREE.Color(hex).multiplyScalar(k); return w ? c.lerp(tmp.setHex(to), w) : c; };

// Paint a geometry: `f(x, y, z, face)` answers a Color for every corner. Non-indexed, so two faces that
// meet may differ (a stave from its neighbour, a facet from the next).
function paint(geo, f) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = f(p.getX(i), p.getY(i), p.getZ(i), Math.floor(i / 3), i);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  return g;
}
const at = (g, x, y, z, rx = 0, ry = 0, rz = 0) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
// (only what every painted shape has, so that any of them can be joined)
const plain = (g) => { const o = g.index ? g.toNonIndexed() : g; for (const n of Object.keys(o.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'color') o.deleteAttribute(n); return o; };
const join = (...gs) => mergeGeometries(gs.flat());
function put(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.setScalar(s); m.castShadow = mat !== LIT; return m;
}
const group = (...kids) => { const g = new THREE.Group(); g.add(...kids.flat()); return g; };
const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);

// ── timber ─────────────────────────────────────────────────────────────
// A squared beam along x with its four long edges cut, and the cuts painted light: the worn edge is what
// makes a painted crate read as wood at arm's length.
function beam(len, h, d, hex, k = 1) {
  const b = Math.min(h, d) * 0.2, H = h / 2, D = d / 2, L = len / 2;
  const ring = [[H, -D + b], [H, D - b], [H - b, D], [-H + b, D], [-H, D - b], [-H, -D + b], [-H + b, -D], [H - b, -D]];
  const v = [], c = [], face = ink(hex, k), edge = ink(hex, k * 1.5, 0.1), end = ink(hex, k * 1.25, 0.08);
  const tri = (a, b2, c2, q) => { v.push(...a, ...b2, ...c2); for (let i = 0; i < 3; i++) c.push(q.r, q.g, q.b); };
  ring.forEach(([y0, z0], i) => {
    const [y1, z1] = ring[(i + 1) % 8], q = i % 2 ? edge : face;
    tri([-L, y0, z0], [-L, y1, z1], [L, y1, z1], q); tri([-L, y0, z0], [L, y1, z1], [L, y0, z0], q);
    tri([L, 0, 0], [L, y0, z0], [L, y1, z1], end); tri([-L, 0, 0], [-L, y1, z1], [-L, y0, z0], end);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals();
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
const SHADES = [0.92, 1.08, 0.84, 1.0, 0.95, 1.12, 0.88];
// A crate `s` across, resting on y = 0: boarded sides set back inside a frame, and a boarded lid.
const crateGeo = (hex, trim) => once(`crate|${hex}|${trim}`, () => {
  const parts = [], t = 0.13, i = 0.5 - t * 0.55;
  for (let side = 0; side < 5; side++) for (let k = 0; k < 4; k++) {   // four boards a face
    const w = (i * 2) / 4, g = new THREE.PlaneGeometry(i * 2, w * 0.97), sh = SHADES[(side * 3 + k) % 7];
    const q = paint(at(g, 0, -i + w * (k + 0.5), i), (x, y) => ink(hex, sh * (side === 4 ? 1.08 : 0.72 + 0.3 * (y + 0.5))));
    parts.push(side === 4 ? q.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2)) : q.applyMatrix4(new THREE.Matrix4().makeRotationY(side * Math.PI / 2)));
  }
  const core = paint(new THREE.BoxGeometry(i * 1.99, i * 1.99, i * 1.99), () => ink(hex, 0.35)); parts.push(core);
  const e = 0.5 - t / 2;
  for (const y of [-e, e]) for (const z of [-e, e]) { parts.push(at(beam(1, t, t, trim, y > 0 ? 1.12 : 0.9), 0, y, z)); parts.push(at(beam(1 - t * 2, t, t, trim, y > 0 ? 1.06 : 0.86), z, y, 0, 0, Math.PI / 2, 0)); }
  for (const x of [-e, e]) for (const z of [-e, e]) parts.push(at(beam(1 - t * 2, t, t, trim), x, 0, z, 0, 0, Math.PI / 2));
  for (const [ry, sg] of [[0, 1], [Math.PI / 2, -1], [Math.PI, 1], [-Math.PI / 2, -1]]) {      // a brace across each side
    const b = at(beam(1.04, 0.1, 0.05, trim, 1.02), 0, 0, i + 0.022, 0, 0, sg * 0.78); parts.push(b.applyMatrix4(new THREE.Matrix4().makeRotationY(ry)));
  }
  return at(join(parts), 0, 0.5, 0);
});
export function crate() { return group(put(crateGeo(0x8a6236, 0x9c7140), FLAT, 0, 0, 0, 0, 0, 0, 1.1)); }
export function cratestack(c1, c2) {
  const g = crateGeo(c1, c2);
  return group(put(g, FLAT, 0, 0, 0, 0, 0.2, 0, 0.98), put(g, FLAT, 0.14, 0.97, -0.12, 0, 0.9, 0, 0.82), put(g, FLAT, 1.05, 0, 0.45, 0, -0.5, 0, 0.87));
}

// A barrel: twelve staves with a belly, three hoops, a lid set down inside the rim.
const barrelGeo = (hex, hoop) => once(`barrel|${hex}|${hoop}`, () => {
  const N = 12, r = (y) => 0.4 + 0.1 * Math.sin(Math.PI * y), rows = [0, 0.25, 0.5, 0.75, 1];
  const body = paint(lathe(rows.map((y) => [r(y), y * 1.2]), N), (x, y, z, f) => ink(hex, SHADES[(Math.floor(f / 2 / (rows.length - 1)) * 5) % 7] * (0.7 + 0.42 * y / 1.2)));
  const rim = paint(lathe([[r(1), 1.2], [r(1) - 0.055, 1.2], [r(1) - 0.055, 1.12], [0, 1.12]], N), (x, y, z) => ink(hex, y > 1.19 ? 1.5 : 0.8 + 0.12 * Math.sign(Math.sin(x * 17))));
  const foot = paint(lathe([[0, 0.07], [r(0) - 0.05, 0.07], [r(0) - 0.05, 0], [r(0), 0]], N), (x, y, z) => ink(hex, y < 0.01 ? 1.5 : 0.75 + 0.12 * Math.sign(Math.sin(x * 17)))); // the other end: half of them lie on their sides
  const band = (y, h) => paint(lathe([[r(y) + 0.004, y * 1.2 - h], [r(y) + 0.028, y * 1.2 - h * 0.6], [r(y) + 0.028, y * 1.2 + h * 0.6], [r(y) + 0.004, y * 1.2 + h]], N), (x, yy) => ink(hoop, yy > y * 1.2 ? 1.5 : 1));
  return join(body, rim, foot, band(0.13, 0.05), band(0.5, 0.045), band(0.87, 0.05));
});
export function barrel() { return group(put(barrelGeo(0x7a5630, 0x5a5f68), FLAT, 0, 0, 0, 0, 0, 0, 1.1)); }
export function barrelpair(c1, c2) {
  const g = barrelGeo(c1, c2);
  return group(put(g, FLAT), put(g, FLAT, 1.55, 0.46, 0.35, 0, 0.35, Math.PI / 2, 0.92));
}
// Cut planks: four, not quite squared up, pale at the sawn ends.
export function planks(c1) {
  const g = (k) => once(`plank|${c1}|${k}`, () => beam(2.4, 0.16, 0.5, c1, SHADES[k]));
  return group(put(g(0), FLAT, 0, 0.08, 0.02), put(g(1), FLAT, 0.03, 0.08, 0.55, 0, 0.03, 0), put(g(2), FLAT, 0.06, 0.245, 0.2, 0, 0.06, 0), put(g(3), FLAT, -0.1, 0.41, 0.3, 0, -0.12, 0, 0.92));
}

// ── clay and cloth ─────────────────────────────────────────────────────
const potGeo = (hex) => once(`pot|${hex}`, () => paint(lathe([[0.2, 0], [0.3, 0.04], [0.45, 0.28], [0.485, 0.5], [0.44, 0.7], [0.3, 0.88], [0.2, 0.96], [0.19, 1.04], [0.27, 1.12], [0.28, 1.17], [0.22, 1.18], [0.15, 1.08], [0.13, 0.9]], 16),
  (x, y, z) => {
    if (Math.hypot(x, z) < 0.21 && y > 0.85 && y < 1.12) return ink(hex, 0.3);                 // down the neck
    if (y > 0.6 && y < 0.75) return ink(hex, 1.25, 0.35);                                       // a pale painted band
    return ink(hex, 0.62 + 0.55 * y, y > 1.1 ? 0.12 : 0);
  }));
export function urnpair(c1) { const g = potGeo(c1); return group(put(g, SOFT), put(g, SOFT, 0.8, 0.05, 0.3, 0.12, 0.6, -0.1, 0.72)); }

// A sack: gathered at the neck, creased, slumped to one side, tied with cord.
const sackGeo = (hex) => once(`sack|${hex}`, () => {
  const g = lathe([[0, 0], [0.4, 0.01], [0.53, 0.16], [0.56, 0.36], [0.5, 0.58], [0.34, 0.76], [0.16, 0.87], [0.15, 0.92], [0.24, 1.02], [0.29, 1.1], [0.12, 1.05]], 18), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), up = y / 1.1;
    const k = 1 + 0.075 * Math.sin(a * 6 + 1) * Math.min(1, up * 1.6) + 0.04 * Math.sin(a * 3 + y * 3);
    p.setXYZ(i, x * k + 0.07 * up * up, y, z * k);
  }
  g.computeVertexNormals();
  const cloth = paint(g, (x, y, z) => ink(hex, (0.66 + 0.45 * Math.min(1, y)) * (0.93 + 0.1 * Math.sin(Math.atan2(z, x) * 6 + 1)), y > 1.03 ? 0.12 : 0));
  const cord = at(paint(new THREE.TorusGeometry(0.165, 0.035, 5, 12), () => ink(0x7a4a2c)), 0.05, 0.9, 0, Math.PI / 2);
  return join(cloth, cord);
});
export function sack(c1) { return group(put(sackGeo(c1), SOFT, 0, 0, 0, 0, 0.4, 0)); }

// ── mushrooms ──────────────────────────────────────────────────────────
// One cap: a rounded dome that rolls over at its lip, gills under it, pale spots, a stem that leans and
// thickens at the foot with a frill below the cap. Unit size: 1.25 tall, 1.1 across.
function capShape(paintCap, paintStem, spots) {
  const N = 14, tilt = 0.12;
  const cap = paint(lathe([[0, 1.27], [0.2, 1.24], [0.38, 1.13], [0.5, 0.97], [0.545, 0.84], [0.52, 0.775], [0.46, 0.77], [0.13, 0.86]].reverse(), N), paintCap);
  const stem = lathe([[0.235, 0], [0.19, 0.1], [0.135, 0.34], [0.12, 0.6], [0.2, 0.63], [0.125, 0.7], [0.13, 0.9]], 9), p = stem.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) - 0.1 * Math.sin(Math.min(1, p.getY(i) / 0.9) * Math.PI));
  stem.computeVertexNormals();
  const out = [cap, paint(stem, paintStem)];
  if (spots) {
    const R = [[0, 0, 0.15], [0.95, 0.4, 0.1], [0.85, 1.7, 0.12], [1.0, 2.9, 0.09], [0.8, 4.0, 0.12], [1.02, 5.2, 0.1]];
    for (const [t, a, r] of R) {                                                              // laid on the dome, facing out
      const px = Math.sin(t) * 0.46, y = 0.84 + Math.cos(t) * 0.42, n = new THREE.Vector3(Math.cos(a) * Math.sin(t) * 0.9, Math.cos(t) + 0.12, Math.sin(a) * Math.sin(t) * 0.9).normalize();
      const s = paint(new THREE.SphereGeometry(r, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.34, 1), () => spots);
      out.push(s.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * px, y, Math.sin(a) * px), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n), new THREE.Vector3(1, 1, 1))));
    }
  }
  return at(join(out), 0, 0, 0, tilt * 0.4, 0, -tilt * 0.4);
}
const under = (y, r) => (y < 0.9 && r < 0.5 && y > 0.74) || (y < 0.8);
const toadGeo = (cap, stem) => once(`toad|${cap}|${stem}`, () => capShape(
  (x, y, z) => { const r = Math.hypot(x, z); return under(y, r) ? ink(stem, 0.55 + 0.4 * r) : ink(cap, 0.62 + 0.62 * (y - 0.8) / 0.47, 0.06 * (y - 0.8)); },
  (x, y) => ink(stem, 0.6 + 0.45 * Math.min(1, y / 0.6)), ink(cap, 1.1, 0.5, 0xfff2dc)));
export function shroomcluster(c1, c2) {
  const g = toadGeo(c1, c2);
  return group(put(g, SOFT), put(g, SOFT, 0.62, 0, 0.3, 0.08, 2.0, -0.1, 0.64), put(g, SOFT, -0.45, 0, 0.48, -0.06, 4.1, 0.1, 0.45));
}
export function mushroom(c1, c2) { return group(put(toadGeo(c1, c2), SOFT, 0, 0, 0, 0, 0, 0, 1.3)); }
// The glowing one is unlit, so its form has to be painted on: light pools in the gills and the lip and
// thins toward the crown, as it does in a lampshade.
const glowGeo = (hex) => once(`glowcap|${hex}`, () => capShape(
  (x, y, z) => { const r = Math.hypot(x, z); return under(y, r) ? ink(hex, 0.98, 0.25 * r) : ink(hex, 0.94 - 0.62 * Math.pow((y - 0.8) / 0.47, 0.8)); },
  (x, y) => ink(hex, 0.13 + 0.5 * Math.pow(Math.min(1, y / 0.85), 2)), ink(hex, 0.9, 0.2)));
export function glowcap(c1) { const g = glowGeo(c1); return group(put(g, LIT), put(g, LIT, 0.44, 0, 0.22, 0.1, 2.2, -0.14, 0.55)); }

// ── crystal ────────────────────────────────────────────────────────────
// A six-sided point with an uneven tip, dark where it roots and bright toward the end, each facet its own
// value: an unlit cone has no facets at all. Unit: 1 tall, `w` across the shoulder.
const crystalGeo = (hex, w, seed) => once(`crystal|${hex}|${w}|${seed}`, () => {
  const N = 6, v = [], c = [], F = [1.0, 0.56, 0.8, 0.42, 0.68, 0.9];
  const ringAt = (r, y, j) => Array.from({ length: N }, (_, i) => { const a = (i / N) * Math.PI * 2 + 0.2; return [Math.cos(a) * r, y + j * Math.sin(i * 2.4 + seed) * 0.07, Math.sin(a) * r]; });
  const lo = ringAt(w * 0.36, 0, 0), hi = ringAt(w * 0.5, 0.66, 1), tip = [Math.cos(seed) * w * 0.12, 1, Math.sin(seed) * w * 0.12];
  const col = (y, k) => ink(hex, k * (0.16 + 0.8 * Math.pow(Math.max(0, y), 0.75)), 0.14 * Math.max(0, y - 0.55) * k);
  const tri = (k, ...ps) => { for (const p of ps) { v.push(...p); const q = col(p[1], k); c.push(q.r, q.g, q.b); } };
  for (let i = 0; i < N; i++) {
    const n = (i + 1) % N, k = F[(i + seed) % N];
    tri(k, lo[i], hi[i], hi[n]); tri(k, lo[i], hi[n], lo[n]); tri(Math.min(1.08, k * 1.18), hi[i], tip, hi[n]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals();
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
});
const spike = (hex, w, seed, h, x, z, rx, ry, rz) => put(crystalGeo(hex, w, seed), LIT, x, -0.05 * h, z, rx, ry, rz, h);
export function crystalshard(c1) {
  return group(spike(c1, 0.25, 0, 2.25, 0, 0, 0.1, 0.4, 0.07), spike(c1, 0.29, 1, 1.5, 0.3, 0.16, 0.16, 1.2, -0.34), spike(c1, 0.3, 2, 1.1, -0.27, -0.12, -0.12, 2.0, 0.42),
    spike(c1, 0.34, 3, 0.7, 0.05, 0.36, 0.55, 0.3, 0.05), spike(c1, 0.36, 4, 0.52, -0.3, 0.3, 0.4, 2.6, 0.5));
}
export function shardspire(c1, base) {
  return group(put(once(`plinth|${base}`, () => { const g = new THREE.IcosahedronGeometry(1.75, 1).scale(1.05, 0.42, 1.05); return paint(g, (x, y) => ink(base, 0.7 + 0.5 * Math.max(0, y))); }), FLAT, 0, 0.15, 0),
    spike(c1, 0.21, 0, 6.6, 0, 0, 0.05, 0.4, 0.04), spike(c1, 0.23, 1, 4.0, 0.95, 0.4, 0.16, 1.1, -0.24), spike(c1, 0.24, 2, 2.9, -0.85, -0.5, -0.14, 2.0, 0.3),
    spike(c1, 0.27, 3, 2.0, 0.1, 1.0, 0.5, 0.2, 0.06), spike(c1, 0.3, 4, 1.4, -0.9, 0.7, 0.35, 2.4, 0.5));
}

// ── stone and wood lying about ─────────────────────────────────────────
// A worn stone: a rounded lump with flats knocked on it, light on top, dark where it meets the ground.
const stoneGeo = (hex, seed) => once(`stone|${hex}|${seed}`, () => {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, v = new THREE.Vector3();
  const cuts = Array.from({ length: 7 }, (_, i) => new THREE.Vector3(Math.sin(i * 2.4 + seed), Math.cos(i * 1.7 + seed * 2) * 0.8, Math.cos(i * 2.4 + seed)).normalize());
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); for (const n of cuts) { const o = v.dot(n) - 0.8; if (o > 0) v.addScaledVector(n, -o); } p.setXYZ(i, v.x, v.y, v.z); }
  return paint(g, (x, y, z, f) => ink(hex, (0.74 + 0.34 * (y + 0.4)) * (0.96 + 0.08 * ((f * 7) % 3) / 2)));
});
const stone = (hex, seed, x, y, z, ry, sx, sy, sz, rz = 0) => { const m = put(stoneGeo(hex, seed), FLAT, x, y, z, 0, ry, rz); m.scale.set(sx, sy, sz); return m; };
export const rubble = (c1) => group(stone(c1, 1, 0, 0.2, 0, 0.7, 0.52, 0.34, 0.42), stone(c1, 2, 0.62, 0.13, 0.34, 1.9, 0.31, 0.24, 0.28), stone(c1, 3, -0.5, 0.11, -0.45, 0.4, 0.27, 0.2, 0.25), stone(c1, 4, 0.2, 0.05, 0.62, 2.4, 0.15, 0.12, 0.13));
export const cairn = (c1) => group(stone(c1, 1, 0, 0.17, 0, 0, 0.7, 0.21, 0.64), stone(c1, 2, 0.05, 0.49, -0.04, 0.6, 0.55, 0.19, 0.5, 0.05), stone(c1, 3, -0.05, 0.78, 0.04, 1.4, 0.42, 0.17, 0.38, -0.07), stone(c1, 4, 0.03, 1.03, 0, 2.2, 0.27, 0.15, 0.24, 0.05));

// A hoodoo: a pillar the wind has cut out of layered rock. Hard beds stand proud, soft ones are eaten back, and a
// broad hard slab sits on top that kept the rain off the rest. Four shapes; the beds are the zone's stone, warmed.
const HOODOO = [[0, 0.72, 0.62], [0.16, 0.6, 0.7], [0.42, 0.5, 0.86], [0.52, 0.57, 1.12], [0.72, 0.55, 1.08], [0.8, 0.41, 0.74], [1.12, 0.36, 0.84], [1.2, 0.46, 1.2], [1.36, 0.45, 1.14], [1.44, 0.31, 0.7], [1.86, 0.27, 0.86],
  [1.94, 0.37, 1.1], [2.06, 0.36, 1.05], [2.13, 0.28, 0.66], [2.28, 0.33, 0.6], [2.34, 0.64, 0.8], [2.5, 0.7, 1.16], [2.68, 0.6, 1.3], [2.76, 0.42, 1.36]];
const hoodooGeo = (hex, seed) => once(`hoodoo|${hex}|${seed}`, () => {
  const N = 10, v = [], c = [], h = (a, b) => { const q = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453; return q - Math.floor(q); };
  const lean = (y) => [0.09 * Math.sin(y * 1.5 + seed * 2), 0.09 * Math.cos(y * 1.2 + seed * 3)];
  const pt = (l, i) => { const [y, r] = HOODOO[l], a = (i % N) / N * Math.PI * 2, k = r * (0.86 + 0.26 * h(i % N, 3) + 0.12 * h(i % N, l + 9)) * (l > 14 ? 1 + 0.14 * Math.cos(a - seed) : 1), [x, z] = lean(y); return [x + Math.cos(a) * k, y + 0.035 * (h(i % N, l + 50) - 0.5) * (l ? 1 : 0), z + Math.sin(a) * k]; };
  const warm = [0xd8a878, 0xc47e58, 0xe6c8a0], tri = (q, ...p) => { for (const o of p) { v.push(...o); c.push(q.r, q.g, q.b); } };
  for (let l = 0; l < HOODOO.length - 1; l++) for (let i = 0; i < N; i++) {
    const q = ink(hex, HOODOO[l][2] * (0.92 + 0.16 * h(i, l + 80)), 0.34, warm[(l + seed) % 3]);
    tri(q, pt(l, i), pt(l + 1, i), pt(l + 1, i + 1)); tri(q, pt(l, i), pt(l + 1, i + 1), pt(l, i + 1));
  }
  const L = HOODOO.length - 1, [tx, tz] = lean(2.8); for (let i = 0; i < N; i++) tri(ink(hex, 1.34, 0.3, warm[2]), [tx, 2.8, tz], pt(L, i + 1), pt(L, i));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals(); return g;
});
export const hoodoo = (c1, seed = 0) => group(put(hoodooGeo(c1, seed), FLAT), stone(c1, 1, 0.62, 0.1, 0.3, seed, 0.26, 0.2, 0.24), stone(c1, 3, -0.5, 0.08, 0.5, seed * 2, 0.2, 0.15, 0.18));

// A log: bark in ridges, sawn ends with rings, a stub of a branch, moss along the back.
const ringsAt = (hex, r, y, up) => paint(at(new THREE.RingGeometry(0.001, r, 14, 4), 0, y, 0, up ? -Math.PI / 2 : Math.PI / 2), (x, yy, z) => ink(hex, 1.0 + 0.55 * (Math.round(Math.hypot(x, z) / r * 4) % 2), 0.12));
const barkGeo = (hex, cut, r0, r1, h, flare) => once(`bark|${hex}|${cut}|${r0}|${r1}|${h}`, () => {
  const N = 18, rows = 4, g = new THREE.CylinderGeometry(r1, r0, h, N, rows, true), p = g.attributes.position;
  const ridge = (a, y) => 1 + 0.05 * Math.cos(a * 9) + 0.03 * Math.sin(a * 4 + y * 3);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), t = 0.5 - y / h, k = ridge(a, y) * (1 + (flare || 0) * Math.pow(t, 3) * (1 + 0.5 * Math.cos(a * 5))); p.setXYZ(i, x * k, y, z * k); }
  const bark = paint(g, (x, y, z) => ink(hex, (0.82 + 0.3 * (y / h + 0.5)) * (1 + 0.24 * Math.cos(Math.atan2(z, x) * 9))));
  return join(bark, ringsAt(cut, r1 * 1.0, h / 2, true), ringsAt(cut, r0, -h / 2, false));
});
const mossGeo = (hex) => once(`moss|${hex}`, () => paint(new THREE.IcosahedronGeometry(1, 1), (x, y) => ink(hex, 0.75 + 0.45 * Math.max(0, y))));
const moss = (hex, x, y, z, ry, sx, sy, sz) => { const m = put(mossGeo(hex), SOFT, x, y, z, 0, ry, 0); m.scale.set(sx, sy, sz); return m; };
// A FALLEN LOG: its bark lies in long broken plates, and moss has grown over its upper side in ragged tongues
// that hang down between them, with a fringe of short blades. (`x` is up once the log lies down.)
const logGeo = (hex, green, r0, r1, h) => once(`log|${hex}|${green}|${r0}|${r1}|${h}`, () => {
  const N = 30, rows = 20, g = new THREE.CylinderGeometry(r1, r0, h, N, rows, true), p = g.attributes.position;
  const hash = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  const plate = (a, y) => { const col = Math.floor((a / Math.PI + 1) * 5 + 0.25 * Math.sin(y * 3)), off = hash(col, 1); return { id: hash(col, Math.floor(y * 1.5 + off * 5)), e: Math.min(1, 4 * Math.min((y * 1.5 + off * 5) % 1 + ((y * 1.5 + off * 5) < 0 ? 1 : 0), 1)), g: Math.abs(Math.sin(((a / Math.PI + 1) * 5 + 0.25 * Math.sin(y * 3)) * Math.PI)) }; };
  const grown = (a, y) => Math.cos(a) - 0.52 + 0.34 * Math.sin(y * 2.3 + 1) + 0.24 * Math.sin(y * 5.9 + a * 3) + 0.12 * Math.sin(y * 13 + a * 7);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), q = plate(a, y), m = Math.max(0, Math.min(1, grown(a, y) * 5));
    const k = 1 + (0.09 * Math.pow(q.g, 0.5) - 0.04 + 0.05 * q.id) * (1 - m) + m * (0.10 + 0.03 * Math.sin(y * 7 + a * 5));
    p.setXYZ(i, x * k, y, z * k);
  }
  const body = paint(g, (x, y, z) => { const a = Math.atan2(z, x), q = plate(a, y), m = grown(a, y); return m > 0.03 ? ink(green, 0.62 + 0.5 * Math.min(1, m) + 0.18 * Math.sin(y * 11 + a * 6)) : ink(hex, (0.55 + 0.75 * Math.pow(q.g, 0.6)) * (0.85 + 0.45 * q.id) * (m > -0.1 ? 0.75 : 1)); });
  const parts = [body, ringsAt(0x9a7a4e, r1 * 1.0, h / 2, true), ringsAt(0x9a7a4e, r0, -h / 2, false)];
  for (let k = 0; k < 40; k++) {
    const y = (hash(k, 7) - 0.5) * h * 0.94, a = (hash(k, 9) - 0.5) * 2.4, m = grown(a, y); if (m < 0.02) continue;
    const len = 0.05 + 0.07 * hash(k, 11), R = (r0 + (r1 - r0) * (y / h + 0.5)) * 1.08, b = new THREE.ConeGeometry(0.022, len, 3, 1, true);
    b.translate(0, len / 2, 0); b.rotateZ(-Math.PI / 2 + (hash(k, 13) - 0.5) * 0.9); b.rotateY(-a + (hash(k, 15) - 0.5) * 0.7); b.translate(Math.cos(a) * R, y, Math.sin(a) * R);
    parts.push(paint(b, () => ink(green, 0.95 + 0.4 * hash(k, 17))));
  }
  return join(...parts);
});
export const logfall = (c1, c2) => group(put(logGeo(c1, c2, 0.5, 0.43, 3.4), SOFT, 0, 0.46, 0, 0, 0, Math.PI / 2), put(barkGeo(c1, 0x9a7a4e, 0.15, 0.12, 0.6), SOFT, -0.35, 0.72, 0.42, 0.9, 0, 0.2));
export const stump = (c1, c2) => group(put(barkGeo(c1, c2, 0.8, 0.7, 1.0, 0.35), SOFT, 0, 0.5, 0), put(shelf(c2), SOFT, 0.66, 0.6, 0.3, 0, -0.4, 0, 0.7), put(shelf(c2), SOFT, 0.7, 0.36, 0.16, 0, -0.2, 0, 0.5));
// A bracket fungus: a half dome growing out of bark along +x, pale at its lip.
function shelf(hex) {
  return once(`shelf|${hex}`, () => paint(new THREE.SphereGeometry(0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.42, 1), (x, y, z) => { const r = Math.hypot(x, z) / 0.5; return ink(hex, 1.15 + 0.35 * r, r > 0.9 ? 0.45 : 0.05); }));
}

// ── a limb that bends ──────────────────────────────────────────────────
// `trunks` says which limbs of a shape are trunks, foot to top: scripts/tree-collision-audit.mjs asks whether you can stand in one.
const trunks = (g, ...list) => { g.userData.trunks = list.map(([foot, top, r, rTop]) => ({ foot, top, r, rTop })); return g; };
// Through [x, y, z, radius] points, smooth along its length; dark in the bark's grooves, paler toward the tip.
function bent(pts, hex, { n = 8, seg = 3, tip = 0.35, groove = 0.16 } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]))), S = (pts.length - 1) * seg;
  const fr = curve.computeFrenetFrames(S, false), v = [], ix = [], c = [], P = new THREE.Vector3();
  for (let j = 0; j <= S; j++) {
    const u = j / S, f = u * (pts.length - 1), i0 = Math.min(pts.length - 2, Math.floor(f)), r = pts[i0][3] + (pts[i0 + 1][3] - pts[i0][3]) * (f - i0);
    curve.getPoint(u, P);
    for (let i = 0; i <= n; i++) {
      const a = (i % n) / n * Math.PI * 2, w = Math.cos(a * 3 + u * 4), q = r * (1 + 0.08 * w), N = fr.normals[j], B = fr.binormals[j], x = Math.cos(a) * q, y = Math.sin(a) * q;
      v.push(P.x + N.x * x + B.x * y, P.y + N.y * x + B.y * y, P.z + N.z * x + B.z * y);
      const k = ink(hex, (0.82 + tip * u) * (1 + groove * w)); c.push(k.r, k.g, k.b);
    }
  }
  for (let j = 0; j < S; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; ix.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.computeVertexNormals();
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g.toNonIndexed();
}
// Brackets of fungus climbing a broken stub of wood: they grow out of something wherever it is placed.
export function shelffungus(c1, wood) {
  const s = shelf(c1);
  return group(put(barkGeo(wood, 0xb08a58, 0.34, 0.24, 1.7, 0.4), SOFT, 0, 0.82, -0.06, -0.05, 0.4, 0.04), put(s, SOFT, 0.2, 0.42, 0.16, 0.06, 0.2, -0.08, 1.05), put(s, SOFT, -0.16, 0.86, 0.2, 0.08, 1.1, 0.06, 0.8), put(s, SOFT, 0.16, 1.22, 0.1, 0.05, 2.0, -0.06, 0.6));
}
// An egg sac: a silk bag, fuller at the bottom, wound about, hung by a twist of thread between two sticks.
const sacGeo = (c1) => once(`sac|${c1}`, () => {
    const b = lathe([[0, 0.38], [0.3, 0.42], [0.52, 0.62], [0.6, 0.92], [0.52, 1.28], [0.32, 1.62], [0.13, 1.9], [0.05, 2.25], [0.03, 2.75]], 14), p = b.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.06 * Math.sin(Math.atan2(z, x) * 5 + y * 4); p.setXYZ(i, x * k, y, z * k); }
    b.computeVertexNormals();
    return paint(b, (x, y, z) => ink(c1, (0.62 + 0.36 * Math.min(1, y / 1.5)) * (0.86 + 0.2 * Math.sin(Math.atan2(z, x) * 5 + y * 7))));
  });
export function webveil(c1) {
  const g = sacGeo(c1);
  const stick = once('sacstick', () => join(bent([[-0.75, 0, 0.1, 0.075], [-0.6, 1.4, 0.05, 0.06], [-0.15, 2.65, 0, 0.045], [0.25, 3.0, 0, 0.02]], 0x5a4028, { n: 5 }), bent([[0.72, 0, -0.12, 0.07], [0.6, 1.5, -0.05, 0.055], [0.1, 2.72, 0, 0.04], [-0.28, 2.95, 0, 0.02]], 0x5a4028, { n: 5 })));
  return group(put(g, SOFT), put(stick, SOFT));
}
// Thorn canes: they arch up, over and back to the ground, with thorns along them and leaves where they cross.
// `v` picks one of four thickets: how the canes fall, where the leaf is thick, whether it is in berry or in flower.
export function bramble(c1, c2, v = 0) {
  return group(put(once(`bramble|${c1}|${c2}|${v}`, () => {
    const R = (n) => { const q = Math.sin(n * 12.9898 + v * 78.233) * 43758.5453; return q - Math.floor(q); }, out = [], P = [], C = [], tone = [0x3f6a2c, 0x567f36, 0x2f5a30, 0x6f9440].map((h, k) => (k === 2 ? c2 : h));
    const leaf = (q, yaw, tilt, L, hex) => { // a creased, pointed leaf seen from both sides
      const m = new THREE.Matrix4().compose(q, new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ')), new THREE.Vector3(L, L, L)), at3 = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(m);
      const a = at3(0, 0, 0), b = at3(-0.3, 0.1, 0.45), t = at3(0, -0.12, 1), d = at3(0.3, 0.1, 0.45);
      for (const [x, y, z, k] of [[a, t, b, 0.86], [a, d, t, 1.12], [a, b, t, 0.7], [a, t, d, 0.8]]) for (const w of [x, y, z]) { P.push(w.x, w.y, w.z); const c = ink(hex, k * (w === t ? 1.2 : 1)); C.push(c.r, c.g, c.b); }
    };
    for (let k = 0; k < 6; k++) {
      const a = k * 1.047 + R(k) * 0.7, low = k > 3, h = low ? 0.5 + R(k + 9) * 0.35 : 1.15 + R(k + 9) * 0.75, L = low ? 1.25 + R(k + 5) * 0.4 : 0.85 + R(k + 5) * 0.5, c = Math.cos(a), z = Math.sin(a), sx = 0.18 * Math.cos(a + 2), sz = 0.18 * Math.sin(a + 2), wig = (R(k + 3) - 0.5) * 0.5;
      const pts = [[sx, -0.05, sz, 0.085], [sx + c * L * 0.25 - z * wig * 0.4, h * 0.75, sz + z * L * 0.25 + c * wig * 0.4, 0.07], [sx + c * L * 0.62 - z * wig, h, sz + z * L * 0.62 + c * wig, 0.05], [sx + c * L * 0.95 - z * wig, h * 0.55, sz + z * L * 0.95 + c * wig, 0.035], [sx + c * L * 1.12, 0.06, sz + z * L * 1.12, 0.018]];
      out.push(bent(pts, c1, { n: 5 }));
      const cv = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
      for (let i = 1; i < 6; i++) { const q = cv.getPoint(i / 6), b = i * 2.3 + k; out.push(at(paint(new THREE.ConeGeometry(0.035, 0.17, 3), (x, y) => ink(c1, y > 0 ? 2.6 : 1.3)), q.x + Math.cos(b) * 0.04, q.y + 0.07, q.z + Math.sin(b) * 0.08, Math.sin(b) * 1.2, 0, -0.6 * Math.cos(b))); }
      for (let i = 0; i < 11; i++) { const q = cv.getPoint(0.16 + i * 0.078), n = k * 17 + i; leaf(q, a + (i % 2 ? 1.1 : -1.1) + (R(n) - 0.5), 0.25 + R(n + 2) * 0.6, 0.26 + 0.16 * R(n + 4), tone[Math.floor(R(n + 6) * 4)]); }
      if (k % 2 === (v & 1)) { const q = cv.getPoint(0.6 + 0.12 * R(k + 30)); for (let i = 0; i < 4; i++) { const b = i * 2.4; out.push(at(paint(new THREE.IcosahedronGeometry(0.07, 0), (x, y) => ink(v < 2 ? (i ? 0x5a2458 : 0xa83a4a) : 0xf4d6e4, 1 + y * 3)), q.x + Math.cos(b) * 0.08, q.y - 0.07 - (i % 2) * 0.07 + (v < 2 ? 0 : 0.14), q.z + Math.sin(b) * 0.08)); } }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals();
    return join([...out, g].map(plain));
  }), SOFT));
}
// Ivy let down over a lip: strands of different lengths that sway in a slow S, leaves in pairs that shrink toward
// the tip, a thatch of bigger ones where it all takes hold, and here and there a bell of blossom.
export function vinehang(c1, v = 0) {
  return group(put(once(`vinehang|${c1}|${v}`, () => {
    const R = (n) => { const q = Math.sin(n * 12.9898 + v * 41.7 + 3.1) * 43758.5453; return q - Math.floor(q); }, P = [], C = [], out = [];
    const tri = (a, b, c, hex, k) => { for (const w of [a, b, c]) { P.push(...w); const q = ink(hex, k); C.push(q.r, q.g, q.b); } };
    // a leaf hangs from (x, y, z): shouldered, creased down the middle, its tip kicked out from the wall
    const leaf = (x, y, z, L, a, k) => { const c = Math.cos(a), s = Math.sin(a), at3 = (u, w, o) => [x + (u * c - w * s) * L, y + (u * s + w * c) * L, z + o * L];
      const q = at3(0, 0, 0), l = at3(-0.42, -0.34, 0.08), r = at3(0.42, -0.34, 0.08), t = at3(0, -1, 0.3), m = at3(0, -0.36, 0.2);
      tri(q, l, m, c1, k * 0.86); tri(l, t, m, c1, k * 0.98); tri(q, m, r, c1, k * 1.16); tri(m, t, r, c1, k * 1.34); tri(q, r, t, c1, k * 0.6); tri(q, t, l, c1, k * 0.6); };
    for (let i = 0; i < 6; i++) {
      const x0 = (i - 2.5) * 0.27 + (R(i) - 0.5) * 0.14, z0 = (R(i + 8) - 0.5) * 0.2, h = 1.1 + 2.0 * R(i + 16), sw = 0.09 + 0.1 * R(i + 24), n = Math.round(h * 3.2), at2 = (t) => [x0 + sw * Math.sin(t * 5 + i * 2), -t * h, z0 + 0.05 * Math.sin(t * 7 + i)];
      for (let s = 0; s < 5; s++) { const a = at2(s / 5), b = at2((s + 1) / 5), w = 0.028; tri([a[0] - w, a[1], a[2]], [b[0] - w, b[1], b[2]], [b[0] + w, b[1], b[2]], 0x5a4a26, 0.8); tri([a[0] - w, a[1], a[2]], [b[0] + w, b[1], b[2]], [a[0] + w, a[1], a[2]], 0x5a4a26, 0.95); }
      for (let s = 0; s <= n; s++) { const t = s / n, q = at2(t), e = s % 2 ? 1 : -1; leaf(q[0], q[1] + 0.05, q[2] + 0.03, (0.40 - 0.17 * t) * (0.85 + 0.3 * R(i * 9 + s)), s === n ? 0 : e * (0.75 + 0.35 * R(s + i)), 0.72 + 0.5 * t + 0.16 * R(s * 3 + i)); }
      if (R(i + 40) > 0.62) { const q = at2(0.55); out.push(at(paint(new THREE.ConeGeometry(0.085, 0.17, 5), (x, y) => ink(0xf0e6c8, y > 0 ? 0.62 : 1.02)), q[0] + 0.06, q[1] - 0.06, q[2] + 0.1, -0.35, 0, 0)); }
    }
    for (let i = 0; i < 11; i++) leaf((i / 10 - 0.5) * 1.5, 0.13 + 0.1 * R(i + 50), 0.05 + 0.14 * R(i + 60), 0.40 + 0.12 * R(i + 70), (R(i + 80) - 0.5) * 1.1, 0.78 + 0.35 * R(i + 90));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals();
    return join([...out, g].map(plain));
  }), SOFT));
}
// Low bramble: five arching canes and a scatter of toothed leaves with a few berries, knee high, one mesh.
export const thornClump = () => once('thornclump', () => {
  const out = [];
  for (let k = 0; k < 5; k++) {
    const a = k * 1.257 + 0.4, L = 0.5 + 0.12 * (k % 3), H = 0.42 + 0.13 * (k % 2), c = Math.cos(a), s = Math.sin(a), pts = [[-0.1 * c, 0, -0.1 * s, 0.035], [0.35 * L * c, H, 0.35 * L * s, 0.03], [0.8 * L * c, H * 0.85, 0.8 * L * s, 0.022], [1.15 * L * c, 0.05, 1.15 * L * s, 0.012]];
    out.push(bent(pts, 0x5a3f34, { n: 4, seg: 2 }));
    const cv = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    for (let i = 0; i < 4; i++) {
      const q = cv.getPoint(0.2 + i * 0.2), t = a + (i % 2 ? 1.2 : -1.2) + i, leaf = new THREE.ConeGeometry(0.1, 0.3, 4, 1, true).scale(1, 1, 0.25);
      leaf.translate(0, 0.15, 0); leaf.rotateX(1.1 + 0.2 * i); leaf.rotateY(t); leaf.translate(q.x, q.y + 0.02, q.z);
      out.push(paint(leaf, () => ink([0x3f6a2e, 0x56843a, 0x2f5530][(i + k) % 3], 1)));
    }
    if (k % 2 === 0) { const q = cv.getPoint(0.62); out.push(paint(new THREE.IcosahedronGeometry(0.05, 0).translate(q.x, q.y - 0.05, q.z), () => ink(0x6a2a5a, 1.1))); }
  }
  return join(...out.map((g) => (g.index ? g.toNonIndexed() : g)));
});
// A dead tree: it leans, thickens at the foot, and its limbs crook upward to a point.
export function snag(c1) {
  return group(put(once(`snag|${c1}`, () => trunks(join(
    bent([[-0.1, 0, 0, 0.62], [0, 0.6, 0, 0.42], [0.06, 2.0, 0.05, 0.32], [-0.08, 3.4, 0, 0.23], [0.14, 4.7, -0.05, 0.05]], c1, { n: 9 }),
    bent([[0.02, 2.7, 0.05, 0.17], [0.55, 3.1, 0.2, 0.13], [0.95, 3.75, 0.25, 0.08], [1.0, 4.4, 0.35, 0.015]], c1, { n: 6 }), bent([[0.7, 3.25, 0.2, 0.08], [1.2, 3.4, 0.1, 0.05], [1.5, 3.8, 0, 0.012]], c1, { n: 5 }),
    bent([[0.02, 2.0, 0, 0.16], [-0.55, 2.35, -0.2, 0.12], [-0.85, 3.0, -0.3, 0.07], [-0.8, 3.6, -0.4, 0.015]], c1, { n: 6 }),
    ...[0, 2.1, 4.2].map((a) => bent([[Math.cos(a) * 0.2, 0.5, Math.sin(a) * 0.2, 0.2], [Math.cos(a) * 0.6, 0.16, Math.sin(a) * 0.6, 0.15], [Math.cos(a) * 1.05, -0.06, Math.sin(a) * 1.05, 0.05]], c1, { n: 6, tip: 0 }))), [[0, 0, 0], [-0.08, 3.4, 0], 0.42, 0.23])), SOFT));
}
// A root that humps out of the ground and goes back in, thick at one end, with a runner off it.
export function rootarch(c1) {
  return group(put(once(`arch|${c1}`, () => join(
    bent([[-1.25, -0.1, 0.2, 0.36], [-0.95, 0.62, 0.05, 0.29], [-0.1, 1.16, -0.08, 0.23], [0.75, 0.78, 0.05, 0.2], [1.2, -0.1, 0.25, 0.17]], c1, { n: 9 }),
    bent([[0.4, 0.98, 0, 0.13], [1.0, 0.85, -0.5, 0.1], [1.6, 0.28, -0.85, 0.07], [1.95, -0.05, -0.95, 0.03]], c1, { n: 6 }))), SOFT, 0, 0, 0, 0, 0.5, 0));
}
// A nest: sticks laid round and round, a lining of down, two speckled eggs.
export function twignest(c1, c2) {
  const ring = once(`nest|${c1}`, () => {
    const out = [paint(new THREE.TorusGeometry(0.66, 0.2, 5, 14), (x, y, z) => ink(c1, 0.6)).rotateX(Math.PI / 2).translate(0, 0.2, 0), paint(new THREE.CircleGeometry(0.6, 12), () => ink(0xe9dfc8, 0.85)).rotateX(-Math.PI / 2).translate(0, 0.2, 0)];
    for (let i = 0; i < 26; i++) { const a = i * 2.4, r = 0.58 + (i % 5) * 0.06, k = 0.75 + (i % 4) * 0.22; out.push(at(paint(new THREE.CylinderGeometry(0.025, 0.045, 0.85 + (i % 3) * 0.2, 4), (x, y) => ink(c1, k + (y > 0 ? 0.2 : 0))), Math.cos(a) * r, 0.1 + (i % 6) * 0.065, Math.sin(a) * r, Math.PI / 2, 0, a + ((i % 3) - 1) * 0.25)); }
    return join(out);
  });
  const egg = once(`egg|${c2}`, () => paint(new THREE.SphereGeometry(0.23, 18, 13).scale(1, 1.3, 1), (x, y, z) => { const s = Math.sin(x * 31 + 2) * Math.sin(y * 27 + 1) * Math.sin(z * 29); return s > 0.5 ? ink(0xb08560, 0.9) : ink(0xf4e2c4, 0.94 + y * 0.35); }));
  return group(put(ring, SOFT), put(egg, SOFT, 0.17, 0.4, 0.1, 0.4, 0, 0.3), put(egg, SOFT, -0.19, 0.38, -0.12, -0.3, 1, 0.4, 0.92));
}
// A cut slab heaved out of the ground, its edges worn pale and a corner gone.
const slabGeo = (hex, w, h, d) => once(`slab|${hex}|${w}|${d}`, () => {
  const e = 0.06, s = new THREE.Shape([[-w / 2, -d / 2], [w / 2 - 0.3, -d / 2], [w / 2, -d / 2 + 0.24], [w / 2, d / 2], [-w / 2 + 0.12, d / 2], [-w / 2, d / 2 - 0.16]].map(([x, y]) => new THREE.Vector2(x * 0.94, y * 0.94)));
  const g = new THREE.ExtrudeGeometry(s, { depth: h - e * 2, bevelEnabled: true, bevelThickness: e, bevelSize: e, bevelSegments: 1, steps: 1 }).rotateX(-Math.PI / 2).translate(0, -h / 2 + e, 0), nn = g.toNonIndexed(), n = nn.attributes.normal;
  return paint(nn, (x, y, z, f, i) => { const ny = Math.abs(n.getY(i)); return ink(hex, ny > 0.95 ? 1.08 : ny > 0.2 ? 1.4 : 0.8); });
});
export const slabshard = (c1) => group(put(slabGeo(c1, 1.6, 0.28, 1.15), FLAT, 0, 0.5, 0, 0.34, 0.6, 0.16), put(slabGeo(c1, 0.95, 0.24, 0.8), FLAT, 0.9, 0.16, 0.5, -0.1, 1.4, 0.1), stone(c1, 5, -0.5, 0.1, 0.75, 0.4, 0.2, 0.15, 0.17));
/** A standing stone `h` tall: a monolith with worn edges, for the ring in the Bramblewood. */
export function monolith(hex, w, h, d) { return put(slabGeo(hex, h, d, w), FLAT, 0, 0, 0, 0, Math.PI / 2, Math.PI / 2); }
// A lantern on a crook: the post bends over and the lamp hangs under it, four panes in a cage.
export function lanternpost(c1) {
  const post = once('crook', () => join(bent([[0, 0, 0, 0.12], [0.02, 1.4, 0, 0.085], [-0.03, 2.7, 0, 0.075], [0.2, 3.22, 0, 0.065], [0.55, 3.18, 0, 0.05], [0.64, 3.0, 0, 0.03]], 0x5a4230, { n: 7 }), paint(new THREE.CylinderGeometry(0.2, 0.26, 0.2, 8).translate(0, 0.08, 0), (x, y) => ink(0x6f6a63, y > 0.1 ? 1.2 : 0.8)),
    ...[[0.27, 2.9, 0.14], [0.2, 2.36, 0.07]].map(([r, y, h]) => at(paint(new THREE.CylinderGeometry(r * 0.35, r, h, 6), () => ink(0x3a3230, 1.1)), 0.62, y, 0)),
    ...[0, 1, 2, 3, 4, 5].map((i) => at(paint(new THREE.CylinderGeometry(0.018, 0.018, 0.48, 4), () => ink(0x3a3230)), 0.62 + Math.cos(i * 1.047) * 0.2, 2.62, Math.sin(i * 1.047) * 0.2))));
  const pane = once(`pane|${c1}`, () => paint(new THREE.CylinderGeometry(0.19, 0.15, 0.44, 6), (x, y) => ink(c1, 1.0 - Math.abs(y + 0.04) * 0.9, 0.3 - Math.abs(y + 0.04))));
  return group(put(post, SOFT), put(pane, LIT, 0.62, 2.62, 0));
}
/** The Rotheart's heart: a lobed drop of lit amber `r` across, dark threads in it, held up in a claw of roots. */
export function amberHeart(r, up) {
  const heart = once(`amber|${r}`, () => {
    const g = new THREE.IcosahedronGeometry(r, 7), p = g.attributes.position;
    const deep = new THREE.Color(0x8a2a08), mid = new THREE.Color(0xf07a18), hot = new THREE.Color(0xffd46a), c = new Float32Array(p.count * 3), k = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / r, y = p.getY(i) / r, z = p.getZ(i) / r, a = Math.atan2(z, x);
      const taper = y < 0 ? 1 - 0.34 * y * y : 1 + 0.06 * y, lobe = 1 + 0.07 * Math.cos(a * 3 + 1) * (1 - y * y);
      p.setXYZ(i, x * r * taper * lobe, y * r * (y < 0 ? 1.25 : 0.95), z * r * taper * lobe);
      const v = Math.abs(Math.sin(a * 2.5 + Math.sin(y * 4.2 + a) * 1.1 + y * 1.6)), v2 = Math.abs(Math.sin(y * 5 + Math.sin(a * 3) * 1.4)), vein = Math.max(1 - v * 7, (1 - v2 * 9) * 0.7, 0);
      const h = Math.max(0, Math.min(1, 0.62 + 0.5 * y + 0.18 * Math.sin(a * 2 + y * 3)));
      k.copy(deep).lerp(mid, Math.min(1, h * 1.7)).lerp(hot, Math.max(0, h * 1.9 - 1.05)).lerp(deep, vein * 0.75); c.set([k.r, k.g, k.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
  });
  const legs = once(`claw|${r}|${up}`, () => join(...[0, 1, 2, 3, 4].flatMap((i) => {
    const a = i * 1.257 + 0.3, C = Math.cos(a), Z = Math.sin(a), R = r * 2.1, q = (d, y, w, t = 0) => [C * d - Z * t, y, Z * d + C * t, w];
    return [bent([q(R * 1.15, -0.3, 0.62), q(R, up * 0.42, 0.42, 0.3), q(r * 1.25, up * 0.86, 0.34, 0.1), q(r * 1.1, up + r * 0.35, 0.24, -0.35), q(r * 0.55, up + r * 1.02, 0.07, -0.7)], 0x6b4030, { n: 8 }),
      bent([q(R * 1.02, up * 0.3, 0.22), q(R * 1.35, up * 0.2, 0.16, 0.6), q(R * 1.6, -0.2, 0.1, 0.9)], 0x6b4030, { n: 6 })];
  })));
  return group(put(heart, LIT, 0, up, 0), put(legs, SOFT));
}

// ── growing things ─────────────────────────────────────────────────────
// Blades: each a strip that rises, arcs over and comes to a point, dark at the root and light at the tip.
// Their normals lean up, so a clump takes the light the way the ground under it does.
// rows: [turn, how far out it is rooted, height, width, how far it arcs over, shade]
function blades(rows, hex, steps = 3) {
  const v = [], n = [], c = [];
  for (const [a, out, h, w, arc, k] of rows) {
    const dx = Math.cos(a), dz = Math.sin(a), at2 = (t) => [dx * (out + arc * t * t), h * (t - 0.32 * (arc / h) * t * t), dz * (out + arc * t * t), w * (t > 0.99 ? 0 : 1 - 0.55 * t * t) * (0.7 + 0.6 * Math.min(1, t * 2.5) * (t < 0.99 ? 1 : 0))];
    const push = (t, side) => { const [x, y, z, q] = at2(t); v.push(x - dz * q * side, y, z + dx * q * side); n.push(dx * 0.35 - dz * side * 0.3, 0.88, dz * 0.35 + dx * side * 0.3); const col = ink(hex, k * (0.55 + 0.75 * t), 0.1 * t, 0xf4f0a0); c.push(col.r, col.g, col.b); };
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps, t1 = (i + 1) / steps, tip = i === steps - 1;
      const tri = (...p) => { for (const [t, s] of p) push(t, s); for (const [t, s] of [p[0], p[2], p[1]]) push(t, s); };
      tri([t0, -1], [t0, 1], [t1, -1]); if (!tip) tri([t0, 1], [t1, 1], [t1, -1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
const wisp = (g) => { g.userData.wisp = true; return g; };   // (sightline.js: it never hides you)
// A clump of long grass: a few tall blades in the middle, shorter ones falling away all round.
export function tussock(c1) {
  return group(put(wisp(once(`tuss|${c1}`, () => blades([...Array(11)].map((_, i) => { const a = i * 2.4, mid = i < 4; return [a, mid ? 0.05 : 0.16, mid ? 1.15 + (i % 3) * 0.16 : 0.72 + (i % 4) * 0.1, 0.075, mid ? 0.24 + (i % 2) * 0.12 : 0.5 + (i % 3) * 0.1, SHADES[i % 7]]; }), c1))), SOFT));
}
// A fern: fronds that arch out of one crown and droop at the tip. Each is a long tapering leaf, its two halves
// folded a little down from the stem and cut into rounded lobes that sweep forward; new growth is paler.
export function fern(c1) {
  return group(put(wisp(once(`fern|${c1}`, () => {
    const v = [], c = [], v3 = (a) => new THREE.Vector3(...a), n0 = new THREE.Vector3(), n1 = new THREE.Vector3();
    const tri = (a, b, d, ka, kb, kd) => { n0.subVectors(v3(b), v3(a)); n1.subVectors(v3(d), v3(a)); if (n0.cross(n1).y < 0) { [b, d] = [d, b]; [kb, kd] = [kd, kb]; } v.push(...a, ...b, ...d); for (const k of [ka, kb, kd]) c.push(k.r, k.g, k.b); };
    for (let i = 0; i < 8; i++) {
      const young = i > 5, a = i * 0.785 + (i % 3) * 0.16 + (young ? 0.4 : 0), L = young ? 0.62 : 1.0 + (i % 3) * 0.14, H = young ? 1.0 : 0.72 + (i % 2) * 0.2, dx = Math.cos(a), dz = Math.sin(a), N = 9;
      const stem = (t) => { const o = 0.05 + L * (0.35 * t + 0.75 * t * t), y = H * (1.75 * t - 1.05 * t * t * t); return [o, y]; };
      const at = (t, s, dip) => { const [o, y] = stem(t); return [dx * o - dz * s, y - dip, dz * o + dx * s]; };
      const wide = (t) => 0.34 * L * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.9)), 0.75) * (1.08 - 0.5 * t);
      const tone = (t, k) => ink(c1, SHADES[i % 7] * (0.74 + 0.5 * t) * k * (young ? 1.18 : 1), 0.12 * t + (young ? 0.1 : 0), 0xd8e88a);
      for (let q = 0; q < N; q++) for (const s of [-1, 1]) {   // a lobe: root on the stem, a rounded end thrown forward
        const t0 = 0.1 + 0.88 * q / N, t1 = 0.1 + 0.88 * (q + 1) / N, w = wide((t0 + t1) / 2), f = 0.5 * (t1 - t0), A = at(t0, 0, 0), B = at(t1, 0, 0);
        const C = at(Math.min(1, t0 + f * 1.1), s * w * 0.74, w * 0.2), D = at(Math.min(1, t1 + f * 1.0), s * w, w * 0.36), E = at(Math.min(1, t1 + f * 1.2), s * w * 0.66, w * 0.18), k = s > 0 ? 1.08 : 0.9;
        tri(A, C, E, tone(t0, k * 0.72), tone(t0, k), tone(t1, k)); tri(C, D, E, tone(t0, k), tone(t1, k * 1.24), tone(t1, k)); tri(A, E, B, tone(t0, k * 0.72), tone(t1, k), tone(t1, k * 0.8));
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g;
  })), SOFT));
}
// A cushion of moss: low soft mounds run together, lighter on their crowns, with spore stalks standing up.
export function mosspatch(c1) {
  return group(put(once(`cushion|${c1}`, () => {
    const dome = (r, h, x, z, k) => { const g = new THREE.SphereGeometry(r, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, h / r, 1); g.computeVertexNormals(); return paint(g, (px, py) => ink(c1, k * (0.62 + 0.6 * py / h), 0.08 * py / h, 0xf4f0a0)).translate(x, -0.03, z); };
    return join(dome(0.5, 0.32, -0.1, -0.12, 1), dome(0.36, 0.24, 0.52, -0.22, 1.16), dome(0.32, 0.2, -0.52, 0.3, 0.9), dome(0.27, 0.19, 0.22, 0.46, 1.1), dome(0.2, 0.13, 0.74, 0.22, 0.96), dome(0.17, 0.11, -0.2, 0.62, 1.05),
      blades([[0.4, 0.1, 0.62, 0.02, 0.08, 1.3], [2.4, 0.2, 0.56, 0.02, 0.1, 1.2], [4.1, 0.16, 0.6, 0.02, 0.07, 1.35], [5.3, 0.5, 0.42, 0.02, 0.06, 1.25]], c1, 2));
  }), SOFT));
}
// Reeds: straight stalks, a few long leaves falling from them, brown heads on the tallest.
export function reeds(c1) {
  return group(put(wisp(once(`reed|${c1}`, () => {
    const out = [blades([...Array(9)].map((_, i) => [i * 2.4, 0.12 + (i % 3) * 0.09, 1.25 + (i % 4) * 0.28, 0.05, 0.3 + (i % 3) * 0.16, SHADES[i % 7]]), c1)];
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + 0.5, x = Math.cos(a) * 0.2, z = Math.sin(a) * 0.2, h = 1.75 + (i % 3) * 0.28;
      out.push(paint(new THREE.CylinderGeometry(0.018, 0.028, h, 4), (px, y) => ink(c1, 0.8 + 0.2 * y / h)).translate(x, h / 2, z), paint(new THREE.CapsuleGeometry(0.06, 0.26, 2, 6), (px, y) => ink(0x6a4526, 0.95 + y)).translate(x, h - 0.05, z));
    }
    return join(out);
  })), SOFT));
}
// A young tree's stem, thin and crooked. Its leaves are props.js's own leaf balls, which world.js clothes in real leaves.
export function saplingStem(wood) {
  return put(once(`sapl|${wood}`, () => trunks(join(bent([[0, -0.05, 0, 0.2], [0.05, 0.7, 0.03, 0.13], [-0.04, 1.4, 0, 0.1], [0.05, 2.2, 0, 0.06]], wood, { n: 7 }), bent([[-0.02, 1.25, 0, 0.07], [0.3, 1.6, 0.18, 0.05], [0.5, 1.95, 0.3, 0.03]], wood, { n: 5 })), [[0, 0, 0], [0.05, 2.2, 0], 0.15, 0.06])), SOFT);
}
// A boulder: worn round, seamed, darker where it meets the ground, moss on its shoulder.
export function boulder(c1) {
  const m = put(once(`bould|${c1}`, () => {
    const g = lump(1.1, false, 0.62, true), p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color, moss = new THREE.Color(0x5c7a38);
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 1.1, q = ink(c1, c.getX(i) * (0.84 + 0.26 * y)), w = Math.max(0, Math.min(1, (n.getY(i) - 0.72 + 0.2 * Math.sin(p.getX(i) * 3 + 1)) * 4)); q.lerp(moss, w * 0.75); c.setXYZ(i, q.r, q.g, q.b); }
    return g;
  }), SOFT, 0, 0.7, 0);
  m.scale.set(1.2, 0.85, 1.0); return m;
}

// One tile of a wooden deck, its top at y = +h/2 and as deep as the plain slab it stands in for: four boards
// across the way you walk (x), their long edges worn, their ends not quite even, lying on two beams.
export function deckTile(t, h) {
  const v = [], c = [], H = h / 2, q = t / 4, HUE = [[0.98, 0], [1.1, 0.02], [0.88, -0.02], [1.04, 0.01]];
  const face = (a, b, d, e, k) => { v.push(...a, ...b, ...d, ...a, ...d, ...e); for (let i = 0; i < 6; i++) c.push(k[0], k[1], k[2]); };
  HUE.forEach(([k, w], i) => {
    const x0 = -t / 2 + i * q + 0.014, x1 = x0 + q - 0.028, e = 0.045, top = H - [0, 0.012, 0.004, 0.016][i], low = H - 0.15, z0 = -t / 2 - [0.02, -0.035, 0.03, -0.01][i], z1 = t / 2 + [-0.03, 0.025, -0.015, 0.035][i];
    const tone = (m) => [k * m * (1 + w), k * m, k * m * (1 - w)];
    face([x0 + e, top, z1], [x1 - e, top, z1], [x1 - e, top, z0], [x0 + e, top, z0], tone(1));
    face([x0, top - e, z1], [x0 + e, top, z1], [x0 + e, top, z0], [x0, top - e, z0], tone(1.3)); face([x1 - e, top, z1], [x1, top - e, z1], [x1, top - e, z0], [x1 - e, top, z0], tone(1.12));
    face([x0, low, z1], [x0, top - e, z1], [x0, top - e, z0], [x0, low, z0], tone(0.6)); face([x1, top - e, z1], [x1, low, z1], [x1, low, z0], [x1, top - e, z0], tone(0.6));
    face([x0, low, z1], [x1, low, z1], [x1 - e, top, z1], [x0 + e, top, z1], tone(1.22)); face([x1, low, z0], [x0, low, z0], [x0 + e, top, z0], [x1 - e, top, z0], tone(1.22));
    face([x0, low, z0], [x1, low, z0], [x1, low, z1], [x0, low, z1], tone(0.5));
  });
  for (const z of [-0.3, 0.3]) {   // the beams, end to end along the way you walk
    const a = z * t - 0.13, b = z * t + 0.13, T = H - 0.15, k = [0.62, 0.6, 0.58], K = [0.45, 0.44, 0.43], L = t / 2;
    face([-L, -H, b], [L, -H, b], [L, T, b], [-L, T, b], k); face([L, -H, a], [-L, -H, a], [-L, T, a], [L, T, a], k); face([-L, -H, a], [L, -H, a], [L, -H, b], [-L, -H, b], K);
    face([L, -H, b], [L, -H, a], [L, T, a], [L, T, b], k); face([-L, -H, a], [-L, -H, b], [-L, T, b], [-L, T, a], k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.type = 'BoxGeometry'; g.parameters = { width: t, height: h, depth: t };   // it fills the box it replaces, and sightline.js files it as one
  return g;
}

// ── treasure ───────────────────────────────────────────────────────────
// A chest, 0.74 wide and hinged at the back: staved sides that lean out a little, a lid like half a barrel,
// iron or gold bands with a worn edge, corner irons, and a lock. Two shapes, the box and the lid, so the lid
// can swing; the lid's own origin is its hinge. grade 0 (a cache) .. 3 (a hoard).
export function chestParts(grade, wood, metal, lidWood = wood) {
  const W = 0.37, D = 0.25, H = 0.43, quad = (v, c, a, b, d, e, k) => { v.push(...a, ...b, ...d, ...a, ...d, ...e); for (let i = 0; i < 6; i++) c.push(k.r, k.g, k.b); };
  const made = (v, c) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g; };
  // a slab with cut corners, for the irons
  const iron = (w, h, d, x, y, z, k = 1) => at(beam(w, h, d, metal, k), x, y, z);
  const box = once(`chest|${grade}|${wood}|${metal}`, () => {
    const v = [], c = [], lean = 0.93;
    for (const [sx, sz, L, O] of [[1, 0, W, D], [-1, 0, W, D], [0, 1, D, W], [0, -1, D, W]]) for (let i = 0; i < 4; i++) {   // four boards a side
      const y0 = i * H / 4 + 0.004, y1 = (i + 1) * H / 4 - 0.006, k0 = lean + (1 - lean) * i / 4, k1 = lean + (1 - lean) * (i + 1) / 4, tone = SHADES[(i * 3 + (sx + 2) * 2 + sz) % 7];
      const P = (a, o, y) => (sx ? [a * sx, y, o * sx] : [o * sz, y, -a * sz]);   // a along the side, o out from the middle
      quad(v, c, P(-L * k0, O * k0, y0), P(L * k0, O * k0, y0), P(L * k1, O * k1, y1), P(-L * k1, O * k1, y1), ink(wood, tone * (1.0 + 0.14 * i)));
      quad(v, c, P(-L * k1, O * k1, y1), P(L * k1, O * k1, y1), P(L * k1, O * k1 - 0.012, y1 + 0.01), P(-L * k1, O * k1 - 0.012, y1 + 0.01), ink(wood, 1.4, 0.08));
    }
    for (const [sx, sz, L, O] of [[1, 0, W, D], [-1, 0, W, D], [0, 1, D, W], [0, -1, D, W]]) { const q = (a, y) => (sx ? [a * sx, y, (O - 0.03) * sx] : [(O - 0.03) * sz, y, -a * sz]); quad(v, c, q(L, 0.1), q(-L, 0.1), q(-L, H), q(L, H), ink(wood, 0.55)); }
    const dark = ink(wood, 0.22);   // the inside, for when the lid is up
    quad(v, c, [-W + 0.03, H - 0.08, D - 0.03], [W - 0.03, H - 0.08, D - 0.03], [W - 0.03, H - 0.08, -D + 0.03], [-W + 0.03, H - 0.08, -D + 0.03], grade >= 1 ? ink(0xe8b83a, 0.9) : dark);
    const out = [made(v, c)];
    for (const z of [D + 0.004, -D - 0.004]) out.push(iron(2 * W + 0.05, 0.055, 0.035, 0, H - 0.03, z));
    for (const x of [W + 0.004, -W - 0.004]) out.push(at(beam(2 * D + 0.04, 0.055, 0.035, metal, 0.92), x, H - 0.03, 0, 0, Math.PI / 2, 0));
    if (grade >= 1) for (let i = 0; i < 11; i++) { const a = i * 2.4, q = i / 11; out.push(at(paint(new THREE.CylinderGeometry(0.055, 0.055, 0.016, 8), () => ink(0xffd24a, 0.8 + 0.4 * ((i * 5) % 7) / 7)), Math.cos(a) * 0.24 * q, H - 0.062 + 0.035 * (1 - q), Math.sin(a) * 0.13 * q, 0.5 * Math.sin(a * 3), 0, 0.5 * Math.cos(a * 2))); }   // coins
    if (grade >= 1) for (const x of [-0.2, 0.2]) out.push(at(beam(H - 0.03, 0.07, 0.03, metal, 0.95), x, H / 2, D - 0.006, 0, 0, Math.PI / 2));
    if (grade >= 1) out.push(iron(0.13, 0.15, 0.045, 0, H - 0.06, D + 0.02, 1.15), at(paint(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 8), () => ink(0x1a120a)), 0, H - 0.055, D + 0.046, Math.PI / 2, 0, 0), at(paint(new THREE.BoxGeometry(0.016, 0.045, 0.012), () => ink(0x1a120a)), 0, H - 0.085, D + 0.046));
    if (grade >= 2) for (const x of [-1, 1]) for (const z of [-1, 1]) { out.push(at(beam(H, 0.075, 0.075, metal, 0.9), x * (W - 0.01), H / 2, z * (D - 0.01), 0, 0, Math.PI / 2)); out.push(paint(new THREE.IcosahedronGeometry(0.05, 0), () => ink(metal, 1.15)).translate(x * (W - 0.02), 0.02, z * (D - 0.02))); }
    if (grade >= 3) for (const x of [-0.28, -0.1, 0.1, 0.28]) out.push(paint(new THREE.IcosahedronGeometry(0.022, 0), () => ink(metal, 1.5, 0.2)).translate(x, H - 0.03, D + 0.03));
    return join(out.map(plain));
  });
  const lid = once(`lid|${grade}|${lidWood}|${metal}`, () => {
    const N = 6, up = 0.17, v = [], c = [], arc = (i, r = 1) => { const a = Math.PI * i / N; return [0.012 + Math.sin(a) * up * r, D + Math.cos(a) * (D + 0.012) * r]; };   // [y, z], front to back
    for (let i = 0; i < N; i++) { const [y0, z0] = arc(i), [y1, z1] = arc(i + 1), g = 0.06, L = W + 0.012, l = (a, b) => a + (b - a) * g; quad(v, c, [-L, l(y0, y1), l(z0, z1)], [L, l(y0, y1), l(z0, z1)], [L, y1, z1], [-L, y1, z1], ink(lidWood, SHADES[(i * 2 + 1) % 7] * (0.95 + 0.25 * Math.sin(Math.PI * (i + 0.5) / N)))); }
    for (let i = 0; i < N; i++) { const [y0, z0] = arc(i, 0.975), [y1, z1] = arc(i + 1, 0.975), L = W; quad(v, c, [-L, y0, z0], [L, y0, z0], [L, y1, z1], [-L, y1, z1], ink(lidWood, 0.35)); quad(v, c, [L, y0, z0], [-L, y0, z0], [-L, y1, z1], [L, y1, z1], ink(lidWood, 0.5)); }   // the seams, and the inside
    for (const s of [-1, 1]) for (let i = 0; i < N; i++) { const [y0, z0] = arc(i), [y1, z1] = arc(i + 1), x = s * (W + 0.008), t = s > 0 ? [[x, 0, D], [x, y1, z1], [x, y0, z0]] : [[x, 0, D], [x, y0, z0], [x, y1, z1]], k = ink(lidWood, 0.85), dk = ink(lidWood, 0.4); for (const q of t) { v.push(...q); c.push(k.r, k.g, k.b); } for (const q of [t[0], t[2], t[1]]) { v.push(...q); c.push(dk.r, dk.g, dk.b); } }
    const hoop = (x, w) => { for (let i = 0; i < N; i++) { const [y0, z0] = arc(i, 1.07), [y1, z1] = arc(i + 1, 1.07), [a0, b0] = arc(i, 0.98), [a1, b1] = arc(i + 1, 0.98), k = 0.95 + 0.35 * Math.sin(Math.PI * (i + 0.5) / N);
      quad(v, c, [x - w, y0, z0], [x + w, y0, z0], [x + w, y1, z1], [x - w, y1, z1], ink(metal, k)); quad(v, c, [x + w, y0, z0], [x + w, a0, b0], [x + w, a1, b1], [x + w, y1, z1], ink(metal, k * 1.25, 0.05)); quad(v, c, [x - w, a0, b0], [x - w, y0, z0], [x - w, y1, z1], [x - w, a1, b1], ink(metal, k * 0.8)); } };
    if (grade >= 1) { hoop(-0.2, 0.035); hoop(0.2, 0.035); } if (grade >= 2) { hoop(-W + 0.01, 0.03); hoop(W - 0.01, 0.03); }
    const out = [made(v, c)];
    for (const z of [2 * D + 0.008]) out.push(at(beam(2 * W + 0.05, 0.05, 0.035, metal, 1.05), 0, 0.03, z));
    if (grade >= 1) out.push(at(beam(0.08, 0.09, 0.04, metal, 1.25), 0, 0.01, 2 * D + 0.035));
    if (grade >= 3) out.push(at(paint(new THREE.OctahedronGeometry(0.055, 0).scale(1, 1.2, 0.7), (x, y) => ink(0xd8344a, 0.9 + 6 * y)), 0, 0.12, 2 * D - 0.02));
    return join(out.map(plain));
  });
  return { box: put(box, FLAT), lid: put(lid, FLAT) };
}

// (a landmark keeps the footprint decor.js PLACEMENT_RULES measured for it)
const fit = (g, k) => { g.scale.setScalar(k); return group(g); };

// ── landmarks ──────────────────────────────────────────────────────────
// The fungal crown at the top of the tree: one crooked trunk forking into five boughs, each opening into a lit cap.
export function crown(wood, c2) {
  const W = once(`crownwood|${wood}`, () => { const L = [bent([[-0.1, -0.1, 0, 1.0], [0.05, 0.6, 0, 0.66], [-0.08, 1.7, 0.06, 0.5], [0.04, 2.9, 0, 0.42]], wood, { n: 10 })];
    for (let i = 0; i < 5; i++) { const a = i * 1.257 + 0.2, h = 3.0 + (i * 2 % 3) * 0.42, R2 = 1.35 + (i % 2) * 0.25; L.push(bent([[0, 1.5 + 0.2 * i, 0, 0.3], [Math.cos(a) * R2 * 0.55, 2.2 + 0.12 * i, Math.sin(a) * R2 * 0.55, 0.22], [Math.cos(a) * R2, h - 0.2, Math.sin(a) * R2, 0.17], [Math.cos(a) * R2 * 1.02, h + 0.2, Math.sin(a) * R2 * 1.02, 0.14]], wood, { n: 7 })); }
    for (let i = 0; i < 5; i++) { const a = i * 1.257 - 0.4; L.push(bent([[Math.cos(a) * 0.5, 0.55, Math.sin(a) * 0.5, 0.3], [Math.cos(a) * 1.05, 0.16, Math.sin(a) * 1.05, 0.2], [Math.cos(a) * 1.7, -0.08, Math.sin(a) * 1.7, 0.06]], wood, { n: 6, tip: 0 })); }
    return join(L); });
  const cap = glowGeo(c2), out = [put(W, SOFT), put(cap, LIT, 0.04, 2.45, 0, 0, 0.4, 0, 2.3)];
  for (let i = 0; i < 5; i++) { const a = i * 1.257 + 0.2, h = 3.0 + (i * 2 % 3) * 0.42, R2 = 1.35 + (i % 2) * 0.25; out.push(put(cap, LIT, Math.cos(a) * R2, h - 0.35, Math.sin(a) * R2, Math.sin(a) * 0.16, i, -Math.cos(a) * 0.16, 1.25 + (i % 3) * 0.2)); }
  return fit(group(out), 0.8);
}
// THE one mushroom, big enough to walk under: gills you look up into, and its young round its foot.
export function greatcap(stem, c2) {
  const g = toadGeo(c2, stem), big = put(g, SOFT, 0, 0, 0, 0, 0.6, 0); big.scale.set(4.1, 3.35, 4.1);
  return group(big, [[0.6, 1.5, 0.8], [2.5, 1.65, 1.05], [4.3, 1.55, 0.6], [4.75, 1.85, 0.42]].map(([a, d, k]) => put(g, SOFT, Math.cos(a) * d, 0, Math.sin(a) * d, 0.06, a * 2, 0.05, k)));
}
// The ring that used to stand here: one stone plainly the monument, a second that answers it, two stubs, a fifth on
// its face, and a votive cloth lashed round the great one. No interval repeats: hand set, on purpose.
export function standingstones(c1, c2) {
  const g = new THREE.Group(), up = (h, w, d, x, z, ry, rx, rz) => { const q = monolith(c1, w, h, d), h2 = new THREE.Group(); h2.add(q); q.position.y = h / 2 - 0.12; h2.position.set(x, 0, z); h2.rotation.set(rx, ry, rz); g.add(h2); };
  for (const [a, d, h, t] of [[0, 0, 5.4, 0.06], [1.32, 2.35, 3.6, 0.13], [2.71, 1.7, 1.5, 0.22], [4.98, 2.85, 2.2, 0.17]]) {
    const x = Math.cos(a) * d, z = Math.sin(a) * d, w = h > 4 ? 1.2 : 0.9; up(h, w, h > 4 ? 0.85 : 0.62, x, z, a * 0.7, Math.sin(a) * t, -Math.cos(a) * t);
    g.add(moss(0x6d8a3c, x - 0.1, 0.02, z + 0.12, a, w * 0.75, 0.24, w * 0.62), moss(0x7c9a44, x + Math.cos(a) * t * h, h - 0.16, z + Math.sin(a) * t * h, a, w * 0.3, 0.09, w * 0.24), stone(c1, 3, x + w * 0.8, 0.08, z + 0.4, a, 0.24, 0.17, 0.2));
  }
  const fall = monolith(c1, 0.9, 3.0, 0.5); const h3 = new THREE.Group(); h3.add(fall); h3.position.set(-1.6, 0.28, 1.95); h3.rotation.set(Math.PI / 2 - 0.05, 0, 0.8); g.add(h3, moss(0x6d8a3c, -1.9, 0.45, 1.9, 0.8, 0.6, 0.12, 0.35));
  const cloth = once(`votive|${c2}`, () => { const L = [], T = (y, tilt, k) => { const q = new THREE.CylinderGeometry(0.86, 0.9, 0.2, 9, 1, true); L.push(at(paint(q, (x, yy, z, f) => ink(c2, k * (0.82 + 0.1 * (f % 3)))).scale(1, 1, 0.74), 0, y, 0, tilt, 0, tilt)); };
    T(3.5, 0.05, 1); T(3.68, -0.04, 0.9); T(3.86, 0.03, 1.05);
    for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3, l = 0.6 + (i * 3 % 4) * 0.22; L.push(at(paint(new THREE.BoxGeometry(0.17, l, 0.025).translate(0, -l / 2, 0), (x, y) => (y < -l + 0.08 ? ink(0xb0503e) : ink(c2, 0.95))), Math.cos(a) * 0.87, 3.45, Math.sin(a) * 0.65, 0.08 * Math.sin(a), Math.PI / 2 - a, 0.06)); }
    return join(L.map(plain)); });
  g.add(put(cloth, FLAT));
  return g;
}
// The brood: a great silk mass and its young, slung between two leaning trunks on sagging lines.
export function brood(wood, silk) {
  const W = once(`broodwood|${wood}`, () => trunks(join(
    bent([[-2.75, -0.1, 0.4, 0.62], [-2.45, 0.8, 0.35, 0.44], [-2.2, 2.6, 0.3, 0.36], [-1.75, 4.6, 0.15, 0.24], [-1.1, 5.6, 0, 0.06]], wood, { n: 9 }), bent([[2.85, -0.1, -0.5, 0.6], [2.5, 0.8, -0.45, 0.42], [2.25, 2.4, -0.4, 0.34], [1.7, 4.3, -0.2, 0.22], [0.9, 5.3, 0, 0.05]], wood, { n: 9 }),
    bent([[-2.2, 2.9, 0.3, 0.2], [-2.9, 3.5, 0.5, 0.13], [-3.2, 4.3, 0.4, 0.02]], wood, { n: 6 }), bent([[2.2, 2.7, -0.4, 0.18], [2.9, 3.2, -0.6, 0.12], [3.3, 3.9, -0.5, 0.02]], wood, { n: 6 })), [[-2.6, 0, 0.35], [-1.75, 4.6, 0.15], 0.44, 0.24], [[2.65, 0, -0.45], [1.7, 4.3, -0.2], 0.42, 0.22]));
  const L = once(`broodline|${silk}`, () => { const o = [], line = (a, b, sag, w = 0.03) => o.push(bent([[...a, w], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - sag, (a[2] + b[2]) / 2, w * 0.8], [...b, w]], silk, { n: 4, seg: 5, groove: 0 }));
    for (const [y0, y1, z, q] of [[4.9, 4.4, 0.2, 0.5], [4.2, 3.7, 0.5, 0.2], [3.2, 3.0, -0.2, 0.3], [2.4, 2.2, 0.3, 0.25], [1.6, 1.8, 0.1, 0.15]]) { line([-2.15 + (y0 - 2) * 0.14, y0, 0.3], [-0.6, y1, z], q); line([2.2 - (y0 - 2) * 0.15, y0 - 0.2, -0.35], [0.6, y1, -z], q); }
    line([-1.9, 4.2, 0.2], [1.85, 3.9, -0.2], 0.25, 0.045); line([-2.4, 1.0, 0.3], [-0.3, 1.7, 0.4], 0.3); line([2.4, 1.0, -0.4], [0.4, 1.6, 0.2], 0.3); return join(o); });
  const s1 = sacGeo(silk), S = (x, y, z, k, ry, rz) => put(s1, SOFT, x, y, z, 0, ry, rz, k);
  return fit(group(put(W, SOFT), put(L, SOFT), S(0, 0.55, 0, 2.05, 0.3, 0.04), S(-1.25, 2.0, 0.35, 1.0, 1.4, -0.1), S(1.3, 1.5, -0.3, 0.92, 2.2, 0.12), S(-0.95, 1.1, 0.75, 0.6, 3, -0.2), S(0.95, 2.9, 0.3, 0.55, 0.8, 0.1)), 0.9);
}
// The Aerie's kill floor: a spine with its ribs still on it, and a long skull looking along it.
export function bonepile(c1) {
  return fit(group(put(once(`bones|${c1}`, () => { const o = [bent([[-0.75, 0.1, -0.05, 0.05], [-0.2, 0.19, 0, 0.085], [0.5, 0.15, 0.03, 0.075], [1.15, 0.04, 0.12, 0.03]], c1, { n: 6 })];
    for (let i = 0; i < 4; i++) { const x = -0.42 + i * 0.34, h = [0.62, 0.74, 0.66, 0.44][i]; for (const s2 of [-1, 1]) if (!(i === 2 && s2 > 0)) o.push(bent([[x, 0.18, 0, 0.055], [x + 0.03, h * 0.9, s2 * 0.34, 0.05], [x + 0.1, h * 0.95, s2 * 0.56, 0.04], [x + 0.2, h * 0.34, s2 * 0.62, 0.012]], c1, { n: 5 })); }
    o.push(at(paint(new THREE.IcosahedronGeometry(0.3, 1).scale(1.05, 0.82, 0.86), (x, y) => ink(c1, 0.85 + y)), -1.12, 0.24, 0.3, 0, 0.5, 0), at(paint(new THREE.ConeGeometry(0.17, 0.62, 6).rotateZ(Math.PI / 2), (x, y) => ink(c1, 0.95 + y)), -1.52, 0.17, 0.52, 0, 0.5, 0.18));
    for (const s2 of [-1, 1]) o.push(at(paint(new THREE.IcosahedronGeometry(0.085, 1), () => ink(0x2a221c)), -1.25 + 0.09 * s2, 0.3, 0.36 + 0.21 * s2));
    o.push(bent([[0.7, 0.05, 0.75, 0.075], [0.85, 0.07, 0.6, 0.04], [1.1, 0.07, 0.4, 0.04], [1.25, 0.05, 0.28, 0.08]], c1, { n: 6 })); return join(o.map(plain)); }), SOFT)), 0.76);
}
// A banner on a pole: cloth that hangs in folds to a swallowtail, a stripe across it, a gilt tip.
export function bannerpole(c1) {
  return group(put(once(`banner|${c1}`, () => {
    const pole = paint(new THREE.CylinderGeometry(0.055, 0.085, 3.5, 7), (x, y) => ink(0x5c4028, 0.8 + 0.08 * y)).translate(0, 1.72, 0), bar = at(paint(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 6), () => ink(0x6e4e30)), 0.05, 3.2, 0.42, Math.PI / 2, 0, 0), o = [pole, bar];
    o.push(paint(new THREE.OctahedronGeometry(0.13, 0).scale(1, 1.7, 1), (x, y) => ink(0xf0c040, 0.9 + 2 * y)).translate(0, 3.6, 0), paint(new THREE.IcosahedronGeometry(0.075, 0), () => ink(0xf0c040)).translate(0.05, 3.2, 0.99));
    const NX = 8, NY = 9, P = (i, j) => { const u = i / NX, w = j / NY, tail = 0.34 * (1 - Math.abs(u - 0.5) * 2) * w; return [0.07 + Math.sin(u * 9 + w * 2) * 0.06 * (0.3 + w) + 0.1 * w * w, 3.18 - (1.75 - tail) * w, -0.06 + u * 0.96]; };
    const v = [], c = []; for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) { const a = P(i, j), b = P(i + 1, j), d = P(i + 1, j + 1), e = P(i, j + 1), w = (j + 0.5) / NY, fold = 0.92 + 0.2 * Math.sin((i + 0.5) / NX * 9 + w * 2), k = j === 1 || j === NY - 2 ? ink(0xf2d9a0, fold) : i === 0 || i === NX - 1 ? ink(c1, fold * 0.75) : ink(c1, fold * 1.08);
      for (const q of [[a, b, d], [a, d, e]]) { for (const z of q) v.push(...z); for (const z of [q[0], q[2], q[1]]) v.push(z[0] - 0.012, z[1], z[2]); for (let n = 0; n < 6; n++) c.push(k.r, k.g, k.b); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); o.push(g);
    return join(o.map(plain)); }), FLAT));
}
/** A mast with three long ribbons on the wind, all blowing the one authored way (+x). About 4.3 u tall. */
export const streamer = (wood, cloth) => group(put(once(`streamer|${wood}|${cloth}`, () => {
  const o = [bent([[0.03, 0, 0, 0.1], [-0.03, 1.4, 0.02, 0.085], [0.03, 2.8, -0.02, 0.07], [0, 4.02, 0, 0.05]], wood, { n: 7 }), paint(new THREE.TorusGeometry(0.09, 0.03, 5, 10).rotateX(Math.PI / 2).translate(0, 3.86, 0), () => ink(0xf0c040)), paint(new THREE.OctahedronGeometry(0.11, 0).scale(1, 1.7, 1).translate(0, 4.14, 0), (x, y) => ink(0xf0c040, 0.9 + 0.1 * y))];
  const v = [], c = [];
  [[3.7, 2.7, 0.62, 0], [3.12, 2.15, 0.7, 2], [2.48, 1.7, 0.78, 4]].forEach(([top, len, lean, ph], k) => {
    const N = 14, at = (i, s, d) => { const t = i / N, l = len * t, w = 0.17 * (1 - 0.45 * t) * (t > 0.9 && s > 0 ? 0.4 : 1), wave = 0.16 * t * Math.sin(t * 9 + ph); return [0.05 + Math.sin(lean + 0.35 * t) * l + wave * 0.5, top - Math.cos(lean + 0.35 * t) * l + wave + s * w, 0.12 * t * Math.sin(t * 7 + ph) + d]; };
    for (let i = 0; i < N; i++) {
      const q = [0.01, -0.01].flatMap((d) => [at(i, 1, d), at(i, -1, d), at(i + 1, -1, d), at(i + 1, 1, d)]), hue = ink(k === 1 ? 0xf2e4c0 : k === 2 ? 0x5f9a86 : cloth, i % 5 === 4 ? 0.72 : 0.94 + 0.1 * Math.sin(i / N * 9 + ph));
      for (const f of [[0, 1, 2], [0, 2, 3], [6, 5, 4], [7, 6, 4]]) for (const j of f) { v.push(...q[j]); c.push(hue.r, hue.g, hue.b); }
    }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); o.push(g);
  return join(o.map(plain)); }), FLAT));
/** An old cut stone laid flat, `w` by `h` by `d` over its own centre: chipped edges, a carved spiral, moss at one corner. */
export const oldStone = (hex, w, h, d) => group(put(once(`oldstone|${hex}|${w}|${h}|${d}`, () => {
  const o = [plain(slabGeo(hex, w, h, d).clone())], T = h / 2 + 0.004, m = Math.min(w, d), P = [];
  for (let i = 0; i <= 26; i++) { const a = i * 0.46, r = 0.03 * m + 0.0095 * m * i; P.push([Math.cos(a) * r, Math.sin(a) * r]); }
  const v = [], c = [], k = ink(hex, 0.55); for (let i = 0; i < 26; i++) { const [x0, z0] = P[i], [x1, z1] = P[i + 1], L = Math.hypot(x1 - x0, z1 - z0) || 1, nx = -(z1 - z0) / L * 0.014 * m, nz = (x1 - x0) / L * 0.014 * m; v.push(x0 + nx, T, z0 + nz, x1 + nx, T, z1 + nz, x1 - nx, T, z1 - nz, x0 + nx, T, z0 + nz, x1 - nx, T, z1 - nz, x0 - nx, T, z0 - nz); for (let q = 0; q < 6; q++) c.push(k.r, k.g, k.b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(v.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); o.push(g);
  for (const [x, z, a, b] of [[-0.4, -0.36, 0.17, 0.13], [-0.24, -0.45, 0.13, 0.07], [0.42, 0.38, 0.1, 0.1]]) o.push(plain(mossGeo(0x5f8438).clone()).applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x * w, h / 2 - 0.01, z * d), new THREE.Quaternion(), new THREE.Vector3(a * w, 0.05, b * d))));
  return join(o); }), FLAT));
/** The ring of stones round a fire: no two the same size, sooted on the side that faces it. */
export const firestones = (c1) => Array.from({ length: 8 }, (_, i) => { const a = i * 0.785 + 0.1 * Math.sin(i * 3), k = 0.9 + 0.22 * Math.sin(i * 2.3); return stone(c1, i % 5, Math.cos(a) * 0.78, 0.12, Math.sin(a) * 0.78, -a, 0.24 * k, 0.21 * k, 0.33); });
// A clump of flowers: stems that lean out, a leaf or two, five petals round an eye.
export function posy() {
  return group(put(wisp(once('posy', () => { const o = [], C = [0xe85a7a, 0xf0c040, 0xd070e0, 0xffffff, 0xf08a5a, 0x8aa8f0];
    for (let i = 0; i < 6; i++) { const a = i * 2.4, d = 0.1 + 0.05 * i, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.42 + (i * 5 % 4) * 0.08, X = x * 1.7, Z = z * 1.7; o.push(bent([[x * 0.5, 0, z * 0.5, 0.022], [x, h * 0.5, z, 0.018], [X, h, Z, 0.014]], 0x4a8a34, { n: 4, groove: 0 }));
      o.push(at(paint(new THREE.OctahedronGeometry(0.13, 0).scale(1, 0.12, 0.38), (q) => ink(0x5a9a3c, 1 + q)), x * 1.2 + 0.07, h * 0.35, z * 1.2, 0, a, 0.5));
      const f = []; for (let q = 0; q < 5; q++) { const b = q * 1.2566; f.push(at(paint(new THREE.OctahedronGeometry(0.08, 0).scale(1, 0.22, 0.72), (xx) => ink(C[i], 0.95 + xx * 1.6)), Math.cos(b) * 0.075, 0, Math.sin(b) * 0.075, 0, -b, 0.35)); }
      f.push(paint(new THREE.IcosahedronGeometry(0.042, 0), () => ink(C[i] === 0xf0c040 ? 0x8a5a24 : 0xf6cf4a)).translate(0, 0.02, 0)); o.push(at(join(f.map(plain)), X, h, Z, Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5)); }
    return join(o.map(plain)); })), SOFT));
}

// ── what you gather ────────────────────────────────────────────────────
// A bush made of leaves: a dark heart in each ball with leaves standing off it, folded along the rib, dark low
// down and bright on the crown, and a few sprigs breaking the outline. `balls` is [{ c, r, hex }] in its own frame.
export function bushLeaves(balls, seed = 1) {
  return put(once(`bush|${seed % 5}|${balls.length}|${balls[0].r}`, () => {
    const v = [], c = [], X = new THREE.Vector3(), N = new THREE.Vector3(), T = new THREE.Vector3(), B = new THREE.Vector3(), nn = [];
    const push = (p, n, k) => { v.push(p.x, p.y, p.z); nn.push(n.x, n.y, n.z); c.push(k.r, k.g, k.b); };
    balls.forEach((b, bi) => {
      const count = Math.round(260 * b.r * b.r + 34);
      for (let i = 0; i < count; i++) {
        const y = 0.98 - (i + 0.5) * 1.62 / count, q = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + bi * 1.7 + (seed % 5), h = Math.abs(Math.sin(i * 12.9898 + bi * 4.1 + seed) * 43758.5) % 1;
        N.set(Math.cos(a) * q, y, Math.sin(a) * q); X.set(b.c[0], b.c[1], b.c[2]).addScaledVector(N, b.r * (0.8 + 0.08 * h));
        if (X.y < 0.03 || balls.some((o, oi) => oi !== bi && Math.hypot(X.x - o.c[0], X.y - o.c[1], X.z - o.c[2]) < o.r * 0.72)) continue;
        T.set(-Math.sin(a), 0, Math.cos(a)); B.set(0, -0.55, 0).addScaledVector(N, 0.3).addScaledVector(T, (h - 0.5) * 2.2); B.addScaledVector(N, 0.28 - B.dot(N)).normalize();   // a leaf lies along the ball, tip out and down, like tiles on a roof
        T.crossVectors(N, B).normalize();
        const L = (0.17 + 0.07 * h) * (0.7 + 0.6 * b.r), W = L * 0.52, up = Math.max(0, X.y) / 1.0, k = (0.62 + 0.75 * up) * (0.86 + 0.3 * h), base = ink(b.hex, k * 0.8), tipc = ink(b.hex, k * 1.55, 0.05, 0xe8f0a0);
        const A = X.clone().addScaledVector(B, -L * 0.35), E = X.clone().addScaledVector(B, L * 0.85).addScaledVector(N, L * 0.05), l = X.clone().addScaledVector(T, -W).addScaledVector(N, 0.03), r = X.clone().addScaledVector(T, W).addScaledVector(N, 0.03);
        const nl = N.clone().addScaledVector(T, -0.45).normalize(), nr = N.clone().addScaledVector(T, 0.45).normalize();
        for (const [p, n, col] of [[A, nl, base], [E, nl, tipc], [l, nl, base], [A, nr, base], [r, nr, base], [E, nr, tipc]]) push(p, n, col);
        for (const [p, n, col] of [[A, nl, base], [l, nl, base], [E, nl, base], [A, nr, base], [E, nr, base], [r, nr, base]]) push(p, n, col);
      }
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    return join(g, balls.map((b) => plain(paint(new THREE.IcosahedronGeometry(b.r * 0.84, 1), (x, y) => ink(b.hex, 0.42 + 0.3 * Math.max(0, y / b.r)))).translate(...b.c)));
  }), SOFT);
}
// Three red caps, the size you pick, and a tapped stub with the sap running out of it.
export function nodeCaps() { const g = toadGeo(0xc04038, 0xe8dcc4); return group(put(g, SOFT, 0, 0, 0, 0, 0.4, 0, 0.62), put(g, SOFT, 0.3, 0, 0.17, 0.08, 2, -0.12, 0.42), put(g, SOFT, -0.22, 0, 0.26, 0, 4, 0.12, 0.3)); }
export function sapStub() {
  return group(put(barkGeo(0x6a4a2c, 0xc99a60, 0.3, 0.24, 0.62, 0.4), SOFT, 0, 0.3, 0, 0.04, 0.5, -0.05), put(mossGeo(0x6d8a3c), SOFT, -0.2, 0.04, -0.1, 0, 0, 0, 0.17),
    put(once('sapdrip', () => { const am = (g, k = 1) => paint(g, (x, y) => ink(0xf09018, k * (0.75 + 1.6 * Math.max(0, y + 0.02)))); return join([am(new THREE.SphereGeometry(0.1, 10, 7).scale(1.1, 0.75, 0.7)).translate(0, 0.47, 0.21), am(new THREE.CapsuleGeometry(0.036, 0.2, 3, 7)).translate(0.02, 0.35, 0.255), am(new THREE.SphereGeometry(0.06, 9, 7).scale(1, 1.35, 1), 1.1).translate(0.02, 0.21, 0.275), am(new THREE.CapsuleGeometry(0.026, 0.09, 3, 6)).translate(-0.07, 0.4, 0.235), am(new THREE.SphereGeometry(0.13, 10, 5).scale(1.2, 0.22, 0.9), 0.9).translate(0.03, 0.03, 0.36)].map(plain)); }), LIT));
}

// Moulted feathers lying the way the wind left them: a rounded vane that curls up at its edges and its tip, barred
// darker toward the end, a pale quill down the middle, a tuft of down at the foot.
export function featherdrift(c1, quill) {
  const g = once(`feather|${c1}|${quill}`, () => {
    const N = 12, v = [], c = [], P = (i, s, k = 1) => { const t = i / N, w = 0.2 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + 0.9 * t)), 0.55) * (t > 0.86 ? Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.86) / 0.14, 2))) : 1) * k; const notch = s && (i === 5 || i === 9) ? 0.86 : 1; return [t * 2.1 - 1.05 - (s ? w * 0.35 : 0), 0.05 + 0.2 * t * t + 0.5 * w * w, s * w * notch + 0.22 * Math.sin(t * 2.2) - 0.1]; };
    for (let i = 0; i < N; i++) for (const s of [-1, 1]) { const a = P(i, 0), b = P(i + 1, 0), d = P(i + 1, s), e = P(i, s), t = (i + 0.5) / N, k = ink(c1, (s > 0 ? 1.05 : 0.88) * (t > 0.66 && t < 0.82 ? 0.55 : t > 0.9 ? 0.62 : 0.95 + 0.06 * (i % 2)));
      for (const q of s > 0 ? [[a, d, b], [a, e, d]] : [[a, b, d], [a, d, e]]) { for (const z of q) v.push(...z); for (const z of [q[0], q[2], q[1]]) v.push(z[0], z[1] - 0.012, z[2]); for (let n = 0; n < 6; n++) c.push(k.r, k.g, k.b); } }
    const vane = new THREE.BufferGeometry(); vane.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); vane.computeVertexNormals(); vane.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    const L = [vane, bent([[-1.4, 0.03, -0.16, 0.03], ...[0, 4, 8, 11].map((i) => { const q = P(i, 0); return [q[0], q[1] + 0.012, q[2], 0.026 - i * 0.0018]; })], quill, { n: 5, groove: 0 })];
    for (let i = 0; i < 5; i++) L.push(at(paint(new THREE.IcosahedronGeometry(0.075, 0).scale(1.5, 0.5, 0.8), () => ink(c1, 1.12)), -1.02 + i * 0.035, 0.07, -0.14 + (i - 2) * 0.07, 0, (i - 2) * 0.5, 0));
    return join(L.map(plain));
  });
  return group(put(g, SOFT, 0, 0, 0, 0, 0.2, 0, 0.72), put(g, SOFT, 0.25, 0.05, 0.4, 0.06, -0.55, 0.03, 0.55), put(g, SOFT, -0.45, 0.02, -0.45, -0.05, 0.95, 0, 0.42));
}

// The tools every painted shape is made with, for the files that paint their own (stations.js).
export const brush = { FLAT, SOFT, LIT, once, ink, paint, join, put, group, lathe, beam, bent, plain, stoneGeo, barkGeo, mossGeo };
