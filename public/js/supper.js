// SOMEBODY HAD BAKED. The table for the ending: a stump with a cloth on it, a berry pie with a piece already gone, a round
// loaf, mugs, and the things people hold while they stand about a fire. Each is one mesh with its colours in its corners.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2, C = new THREE.Color();
let mat = null;
const material = () => (mat ||= Object.assign(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide }), { userData: { shared: true } }));
const tint = (g, hex, f) => { const p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { C.set(hex); if (f) C.multiplyScalar(f(p.getX(i), p.getY(i), p.getZ(i))); c[i * 3] = C.r; c[i * 3 + 1] = C.g; c[i * 3 + 2] = C.b; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
const lathe = (pts, hex, seg = 26, from = 0, len = TAU, f) => tint(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg, from, len), hex, f);
const ball = (x, y, z, r, hex, sy = 1) => tint(new THREE.SphereGeometry(r, 9, 7).scale(1, sy, 1).translate(x, y, z), hex);
const rope = (pts, r, hex, n = 12, f) => tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), n, r, 6), hex, f);
const mesh = (parts) => { const m = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g))), material()); m.castShadow = m.receiveShadow = true; return m; };

const CRUST = 0xecc07a, BAKED = 0xb9743a, JAM = 0x7a1730, BERRY = 0xa3213f;
// a pie of radius 1, from bearing `from` round through `len`: tin, filling, a woven top and a pinched edge
function pie(from, len) {
  const out = [lathe([[0.02, 0], [0.8, 0], [1.02, 0.34]], 0x8b8f98, 30, from, len), lathe([[1.0, 0.3], [0.7, 0.4], [0.02, 0.45]], JAM, 26, from, len)], P = (a, r, y) => [Math.sin(a) * r, y, Math.cos(a) * r];
  const inside = (x, z) => { const a = ((Math.atan2(x, z) - from) % TAU + TAU) % TAU; return a > 0.02 && a < len - 0.02 && Math.hypot(x, z) < 0.97; }, dome = (x, z, k) => 0.5 - 0.11 * (x * x + z * z) + k;
  for (const flip of [0, 1]) for (let i = -2; i <= 2; i++) {        // the strips go over and under one another
    let run = []; const c = i * 0.36, end = () => { if (run.length > 2) out.push(rope(run, 0.072, CRUST, run.length * 2, (x, y) => 0.8 + (y - 0.42) * 2.2)); run = []; };
    for (let s = -1; s <= 1.001; s += 0.09) { const x = flip ? s : c, z = flip ? c : s; if (inside(x, z)) run.push([x, dome(x, z, 0.03 * Math.cos((s / 0.36 + i + flip) * Math.PI)), z]); else end(); } end();
  }
  for (let i = 0; i < 40; i++) { const a = i * 2.4, r = 0.15 + 0.75 * Math.sqrt((i + 0.5) / 40), x = Math.sin(a) * r, z = Math.cos(a) * r; if (inside(x, z)) out.push(ball(x, 0.43 - 0.1 * r * r, z, 0.075, BERRY)); }
  const n = Math.round(len / TAU * 30); for (let i = 0; i < n; i++) { const a = from + (i + 0.5) / n * len; out.push(ball(...P(a, 1.02, 0.38), 0.115, i % 2 ? CRUST : BAKED, 0.8)); }
  if (len < TAU - 0.1) for (const a of [from, from + len]) {          // the cut faces
    const g = new THREE.BufferGeometry(), q = [P(a, 0, 0.02), P(a, 0.8, 0.02), P(a, 1.0, 0.34), P(a, 0, 0.02), P(a, 1.0, 0.34), P(a, 0, 0.47)].flat(); g.setAttribute('position', new THREE.Float32BufferAttribute(q, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(12), 2)); g.computeVertexNormals(); out.push(tint(g, JAM, (x, y) => 0.75 + y * 1.6));
  }
  return out;
}
const mug = () => [lathe([[0.02, 0], [0.5, 0], [0.56, 0.1], [0.5, 0.5], [0.56, 1], [0.47, 1], [0.44, 0.78]], 0x9a6b3e, 14, 0, TAU, (x, y) => (y > 0.1 && y < 0.24 || y > 0.72 && y < 0.88 ? 0.55 : 1)), lathe([[0.46, 0.84], [0.02, 0.84]], 0x5a2f1c, 14), rope([[0.5, 0.82, 0], [0.86, 0.76, 0], [0.86, 0.3, 0], [0.5, 0.24, 0]], 0.075, 0x7a5230, 10)];
const place = (parts, x, y, z, s, ry = 0) => parts.map((g) => g.scale(s, s, s).rotateY(ry).translate(x, y, z));

/** The table, its foot at the origin: about a unit across and half a unit high. */
export function buildTable() {
  const top = 0.47, disc = new THREE.RingGeometry(0.001, 0.655, 56, 4).rotateX(-Math.PI / 2).translate(0, top + 0.012, 0), skirt = new THREE.CylinderGeometry(0.655, 0.72, 0.17, 72, 4, true).translate(0, top - 0.073, 0);
  { const p = skirt.attributes.position; for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getX(i), p.getZ(i)), k = (top + 0.012 - p.getY(i)) / 0.17, r = 1 + 0.07 * Math.sin(a * 9) * k; p.setXYZ(i, p.getX(i) * r, p.getY(i) - 0.05 * k * Math.cos(a * 4), p.getZ(i) * r); } skirt.computeVertexNormals(); }
  // the checks are a picture laid over it, straight across the top and straight down the hang, so every line stays sharp
  for (const [g, side] of [[disc, 0], [skirt, 1]]) { const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) side ? uv.setXY(i, uv.getX(i) * 18, (p.getY(i) - top) / 0.23) : uv.setXY(i, p.getX(i) / 0.23, p.getZ(i) / 0.23); }
  const c = document.createElement('canvas'); c.width = c.height = 64; const q = c.getContext('2d'); q.fillStyle = '#f6ecd6'; q.fillRect(0, 0, 64, 64); q.fillStyle = 'rgba(190,52,44,0.52)'; q.fillRect(0, 0, 32, 64); q.fillRect(0, 0, 64, 32);
  const map = new THREE.CanvasTexture(c); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const cloth = new THREE.Mesh(mergeGeometries([disc.toNonIndexed(), skirt.toNonIndexed()]), new THREE.MeshStandardMaterial({ map, roughness: 0.95, side: THREE.DoubleSide })); cloth.castShadow = cloth.receiveShadow = true;
  const y = top + 0.014, loaf = [tint(new THREE.SphereGeometry(1, 16, 9, 0, TAU, 0, Math.PI / 2).scale(1, 0.72, 0.78), 0xc98644, (x, h) => 0.72 + h * 0.6), ...[-0.4, 0, 0.4].map((x) => rope([[x - 0.12, 0.5, 0.48], [x, 0.7 - x * x * 0.4, 0], [x + 0.12, 0.5, -0.48]], 0.055, 0xf4dcae, 8))];
  const table = mesh([lathe([[0.02, 0], [0.62, 0], [0.55, 0.12], [0.52, top], [0.02, top]], 0x6b4a2e, 13, 0, TAU, (x, h, z) => 0.8 + 0.2 * Math.sin(Math.atan2(x, z) * 9)),
    ...place(pie(0.5, TAU - 0.8), 0, y, 0.06, 0.32), ...place(loaf, -0.36, y, -0.3, 0.16, 0.5), ...place(mug(), 0.42, y, -0.26, 0.15, 2), ...place(mug(), 0.2, y, -0.47, 0.15, 0.6)]);
  return new THREE.Group().add(table, cloth);
}
/** Something for a paw, sitting where the paw closes on it: 'mug' or 'slice'. */
// ...and where a paw takes each: the mug by its handle, the slice by its crust (weaponpose.js holdThing)
export const HELD_AT = { mug: { at: [0.135, 0.03, 0.077], dir: [0, 1, 0], r: 0.02, yaw: 0.75 }, slice: { at: [0, 0.075, -0.065], dir: [-1, 0, 0], r: 0.03, yaw: 0.35 } };
export function buildHeld(kind) {
  return mesh(kind === 'slice' ? pie(-0.36, 0.72).map((g) => g.translate(0, 0, -0.75).rotateY(Math.PI).scale(0.24, 0.24, 0.24)) : place(mug(), 0, -0.06, 0.02, 0.17, -0.4));
}

/** Steam off something hot: three soft ribbons that climb and thin out. */
export function buildSteam(h = 0.7) {
  const parts = [-0.12, 0.03, 0.14].map((x, i) => { const g = new THREE.PlaneGeometry(0.055, h, 1, 10).translate(x, h / 2, 0); const s = new Float32Array(g.attributes.position.count).fill(i); g.setAttribute('seed', new THREE.BufferAttribute(s, 1)); return g; });
  const m = new THREE.Mesh(mergeGeometries(parts), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uT: { value: 0 } },
    vertexShader: 'attribute float seed; uniform float uT; varying vec2 vU; varying float vS; void main(){ vU = uv; vS = seed; vec3 p = position; p.x += sin(uv.y * 5.0 - uT * 1.6 + seed * 2.1) * 0.05 * uv.y; vec4 c = modelViewMatrix * vec4(0.0, p.y, 0.0, 1.0); c.x += p.x; gl_Position = projectionMatrix * c; }',
    fragmentShader: 'uniform float uT; varying vec2 vU; varying float vS; void main(){ float a = sin(vU.x * 3.1416) * smoothstep(0.0, 0.2, vU.y) * (1.0 - vU.y) * (0.55 + 0.45 * sin(vU.y * 7.0 - uT * 1.9 + vS * 2.0)); gl_FragColor = vec4(1.0, 0.94, 0.84, a * 0.34); }' }));
  m.onBeforeRender = () => { m.material.uniforms.uT.value = (performance.now() / 1000) % 1000; }; m.renderOrder = 6; m.raycast = () => {};
  return m;
}
