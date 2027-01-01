import * as THREE from 'three';

const ROUND = new Set(['IcosahedronGeometry', 'DodecahedronGeometry', 'SphereGeometry']);
// Leaves are green (or an autumn or blossom tone a builder tagged as canopy); a boulder is not.
export function isLeafMass(geo, color, tagged = false) {
  if (!geo || !(ROUND.has(geo.type) || tagged)) return false;
  if (tagged) return ROUND.has(geo.type) || geo.type === 'BufferGeometry';
  return color.g > color.r * 1.12 && color.g > color.b * 1.3;
}
const rnd = (a) => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };

// The round core every mass is built on: one unit sphere, shared.
const CORE = (() => { const g = new THREE.IcosahedronGeometry(1, 2); return g.attributes.position.array; })();
const CORE_BIG = (() => { const g = new THREE.IcosahedronGeometry(1, 4); return g.attributes.position.array; })();
const CORE_TINY = (() => { const g = new THREE.IcosahedronGeometry(1, 0); return g.attributes.position.array; })();
const CORE_SMALL = (() => { const g = new THREE.IcosahedronGeometry(1, 1); return g.attributes.position.array; })();

// `src` is a leaf mass already standing in the world (any shape; its box is what is kept). Returns
// a non-indexed geometry with position, normal and colour. `fine` scales how many leaves it wears;
// `most` is a hard ceiling on its triangles: under one it wears fewer, larger leaves on a plainer core.
export function leafPuff(src, color, { fine = 1, most = 0, sprig = false } = {}) {
  const p = src.attributes.position, n = p.count;
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { const v = p.getComponent(i, a); if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, cz = (lo[2] + hi[2]) / 2;
  const rx = Math.max(0.02, (hi[0] - lo[0]) / 2), ry = Math.max(0.02, (hi[1] - lo[1]) / 2), rz = Math.max(0.02, (hi[2] - lo[2]) / 2);
  const R = (rx + ry + rz) / 3;
  let L = Math.min(0.62, 0.2 + R * 0.15);                   // a leaf's length
  const seed = Math.round(cx * 73 + cz * 911 + cy * 31);
  const ph = seed % 17;
  // the skin swells and dips in soft lobes, so no two masses are the same ball
  // (a big crown billows: deeper, rounder heaps, so it is a cloud of leaves and not one ball)
  const big = Math.min(1, Math.max(0, (R - 1.2) / 1.2)), f = 3.4 / Math.max(1, R * 0.45);
  const heap = (x, y, z) => Math.abs(Math.sin(x * f * 1.3 + ph) * Math.sin(y * f * 1.5 + ph * 1.7) * Math.sin(z * f * 1.3 + ph * 0.6));
  const lobe = (x, y, z) => (1 - 0.2 * big) + big * 0.3 * Math.sqrt(heap(x, y, z)) + 0.07 * Math.sin(x * 3.1 + ph) * Math.cos(z * 2.7 - ph) + 0.05 * Math.sin(y * 4.3 + x * 2.0 + ph * 2);
  let count = Math.round(Math.min(1100, 4 * Math.PI * R * R * ((1.15 + 1.1 * big) / (L * L)) * fine));
  let bold = 0;
  let core = R > 1.9 ? CORE_BIG : R > 0.9 ? CORE : CORE_SMALL;
  if (most) {
    // few triangles to spend: they go on LEAVES, few and bold, enough to cover the core, which is only the dark
    // between them. (Spent on the core they made a smooth green balloon with a few scraps stuck to it.)
    core = most < 260 ? CORE_TINY : CORE_SMALL;
    const n2 = Math.max(10, Math.min(count, Math.floor((most - core.length / 9) / 2)));
    if (n2 < count) { L = Math.max(L, Math.min(R * 0.72, Math.sqrt(1.5 * 4 * Math.PI * R * R / (0.35 * n2)))); count = n2; bold = 1; }
  }
  const verts = core.length / 3 + count * 6;
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), col = new Float32Array(verts * 3), card = sprig ? new Float32Array(verts * 3) : null;
  let o = 0;
  const put = (x, y, z, nx, ny, nz, k) => {
    // cool and deep below, warm and light on top
    const t = Math.min(1, Math.max(0, (y - cy) / (ry * 2) + 0.5)), v = (0.72 + 0.5 * t) * k;
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
    col[o] = color.r * v * (0.84 + 0.42 * t); col[o + 1] = color.g * v * (0.98 + 0.06 * t); col[o + 2] = color.b * v * (1.35 - 0.5 * t);
    o += 3;
  };
  for (let i = 0; i < core.length; i += 3) {
    const x = core[i], y = core[i + 1], z = core[i + 2], q = (0.9 - 0.2 * bold) * lobe(x, y, z);
    put(cx + x * rx * q, cy + y * ry * q, cz + z * rz * q, x, y, z, 0.74 - 0.2 * bold - big * 0.9 * (0.94 - q / 0.9 > 0 ? 0.94 - q / 0.9 : 0));
  }
  const N = new THREE.Vector3(), T = new THREE.Vector3(), D = new THREE.Vector3(), S = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    // evenly round the ball (a golden spiral), each nudged by its own hash
    const id = seed + i * 61, y = 1 - 2 * (i + 0.5) / count, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.3999632 + (rnd(id) - 0.5) * 0.9;
    N.set(Math.cos(a) * r, y, Math.sin(a) * r);
    const q = lobe(N.x, N.y, N.z) * (0.9 + 0.12 * rnd(id + 1)) * (bold ? 0.84 : 1); // (a bold leaf is long: it starts further in, so its tip stays inside the mass a builder placed)
    const px = cx + N.x * rx * q, py = cy + N.y * ry * q, pz = cz + N.z * rz * q;
    if (Math.abs(N.y) > 0.92) T.set(1, 0, 0); else T.set(0, 1, 0);
    T.cross(N).normalize(); S.crossVectors(N, T);
    // leaves hang: the tip leans down and out
    const w = -Math.PI / 2 + (rnd(id + 2) - 0.5) * (bold ? 1.5 : 2.6);
    D.copy(T).multiplyScalar(Math.cos(w)).addScaledVector(S, Math.sin(w));
    S.crossVectors(N, D);
    const l = L * (0.75 + 0.6 * rnd(id + 3)), up = l * (0.16 + 0.3 * rnd(id + 4)) * (bold ? 0.6 : 1), k = (0.88 + 0.26 * rnd(id + 5)) * (1 - big * Math.max(0, 1 - lobe(N.x, N.y, N.z)) * 1.3), h = l * (bold ? 0.31 : 0.33), wide = bold ? -0.08 * l : 0, tip = bold ? 0.72 : 0.65;
    const V = [[-0.4 * l, 0, 0], [wide, -h, up], [tip * l, 0, up * 1.25], [-0.4 * l, 0, 0], [tip * l, 0, up * 1.25], [wide, h, up]];
    if (card) { // a square card the shader cuts into a sprig (SPRIG below): the same two triangles, a dozen leaves
      const w = l * 0.46, b = -0.45 * l, t = 0.63 * l; V[0] = [b, -w, 0]; V[1] = [t, -w, up]; V[2] = [t, w, up]; V[3] = [b, -w, 0]; V[4] = [t, w, up]; V[5] = [b, w, 0];
      for (let j = 0; j < 6; j++) { const q = o + j * 3; card[q] = V[j][1] < 0 ? -1 : 1; card[q + 1] = V[j][0] < 0 ? -1 : 1; card[q + 2] = 1 + rnd(id + 6); }
    }
    for (let j = 0; j < 6; j++) { const [d, e, u] = V[j]; put(px + D.x * d + S.x * e + N.x * u, py + D.y * d + S.y * e + N.y * u, pz + D.z * d + S.z * e + N.z * u, N.x, N.y, N.z, j === 2 || j === 4 ? k * 1.2 : k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (card) g.setAttribute('aLeaf', new THREE.BufferAttribute(card, 3));
  return g;
}

// THE SPRIG: a card's own leaves, cut and painted in the shader. Three fans of rounded leaves stand one behind the
// other from the card's foot: the near ones short and light, the far ones long and in shade. `vLeaf` is across and
// along the card (-1..1) and 1 + a number of its own; 0 there means the surface is not a card at all.
export const SPRIG = `
varying vec3 vLeaf;
float sprigFan(float ang, float rr, float seed, float len, float stp, out float mid) {
  float k = floor(ang / stp + seed), da = ang - (k + 0.5 - seed) * stp;
  float h = fract(sin(k * 12.9898 + seed * 78.233) * 43758.5453), R = len * (0.82 + 0.3 * h);
  float a = R * 0.36, x = rr * cos(da) - (R - a), y = rr * sin(da);
  float b = R * 0.27 * (1.0 - 0.32 * clamp(x / a, -1.0, 1.0));
  mid = abs(y) / b + 0.35 * h;
  return (x * x) / (a * a) + (y * y) / (b * b);
}
// how light this point of the card is, or -1 where there is no leaf
float sprigShade(vec3 lf) {
  vec2 q = vec2(lf.x, lf.y + 1.0);
  float rr = length(q), ang = atan(q.x, q.y), s = fract(lf.z * 7.31), m, soft = 1.0 + 3.0 * max(fwidth(lf.x), fwidth(lf.y));
  if (sprigFan(ang, rr, s, 1.12, 0.62, m) < soft) return 1.2 - 0.16 * step(m, 0.16) + 0.16 * (rr - 0.6);
  if (sprigFan(ang, rr, s + 0.37, 1.55, 0.54, m) < soft) return 1.0 - 0.13 * step(m, 0.16) + 0.16 * (rr - 1.0);
  if (sprigFan(ang, rr, s + 0.71, 1.95, 0.46, m) < soft) return 0.8 + 0.14 * (rr - 1.4);
  return rr < 0.55 ? 0.62 : -1.0;
}`;
// Give a lit material's shader the sprigs (its geometry carries `aLeaf`).
export function leafCards(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aLeaf;\nvarying vec3 vLeaf;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLeaf = aLeaf;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + SPRIG)
    .replace('#include <color_fragment>', '#include <color_fragment>\n  if (vLeaf.z > 0.5) { float lfs = sprigShade(vLeaf); if (lfs < 0.0) discard; diffuseColor.rgb *= lfs; }');
}
