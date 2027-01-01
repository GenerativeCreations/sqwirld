// THE WAYS, DRAWN: limbs you run along, stairs pegged into the trunk, rope bridges, round decks (shared/treepath.js has
// where they go and what you stand on). Picture only. Every part takes its height from the same line the floor does, so a
// paw is always on the wood. Each way is its own mesh, so one that hangs between the lens and you can turn to glass.
import { clearFloor } from './clearfloor.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TILE } from '/shared/dungeon.js';
import { waysOf, onArc } from '/shared/treepath.js';
import { grainPaint } from './worldtree.js';
import { leafPuff } from './foliage.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), h1 = (x) => { const s = Math.sin(x * 78.23 + 2.7) * 43758.5453; return s - Math.floor(s); };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ease = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
export const LEAVES = [0x5f9a34, 0x74ab3c, 0x8fbd48, 0x4f8a35];
let leafSet = LEAVES;   // the colours of the tree being built
// A BOUGH OF THE ENDLESS CLIMB, reach by reach: green, turning, in the cloud, under snow, and past everything
export const REACH_WOOD = [
  {},
  { tone: 0xa58a62, moss: [0.24, 0.19, 0.06], leaves: [0xb98a35, 0xcf9a3a, 0x9a8a3a, 0xb0702f] },
  { tone: 0x7f8184, moss: [0.15, 0.23, 0.17], leaves: [0x7f9a86, 0x93ac98, 0x6f8c80, 0xa3b8a4] },
  { tone: 0x8a8286, moss: [0.68, 0.76, 0.86], leaves: [0xdfeaf4, 0xcfe0ee, 0xeef4fa, 0xbcd2e4] },
  { tone: 0xcdbd9e, moss: [0.34, 0.29, 0.46], leaves: [0xa898c8, 0xbaa6d8, 0x8f84b8, 0xcabfe4] },
];
const PLANK = [0xd29f62, 0xc48c50, 0xdfb274, 0xb97f48], ROPE = 0xe3cb98, POST = 0x8d6139;

// a skin over rings of points; `aGrain` runs the bark along it, its third value is how far from the worn middle
function skin(rings, sides, color, seed, round, inside = false) {
  const pos = [], col = [], grain = [], idx = [], C = new THREE.Color(color); let run = 0, last = null;
  rings.forEach((r, i) => {
    if (last) run += r.c.distanceTo(last); last = r.c;
    for (let k = 0; k <= sides; k++) { const a = k / sides * Math.PI * 2, p = r.at(a), t = 0.9 + 0.2 * h1(seed + Math.floor(i / 3)) * 0.5; pos.push(p.x, p.y, p.z); col.push(C.r * t, C.g * t, C.b * t); grain.push(k / sides * round + seed * 31, run + 40, r.worn ? r.worn(a) : 2); }
    if (i) for (let k = 0; k < sides; k++) { const a = (i - 1) * (sides + 1) + k, b = a + sides + 1; if (inside) idx.push(a, a + 1, b, a + 1, b + 1, b); else idx.push(a, b, a + 1, a + 1, b, b + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); g.setIndex(idx); g.computeVertexNormals();
  const n = g.attributes.normal; for (let i = 0; i < rings.length; i++) { const a = i * (sides + 1), b = a + sides, q = V(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize(); n.setXYZ(a, q.x, q.y, q.z); n.setXYZ(b, q.x, q.y, q.z); }
  return g;
}
// a round branch through points, from `fat` to `end`
export function branch(pts, fat, end, seed, color, sides = 8) {
  const curve = new THREE.CatmullRomCurve3(pts), n = Math.max(3, Math.ceil(curve.getLength() / 0.9)), up = V(0.2, 1, 0.1).normalize(), rings = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, c = curve.getPointAt(t), T = curve.getTangentAt(t), w = lerp(fat, end, t ** 0.8) * (1 + 0.1 * Math.sin(t * 13 + seed * 5)) * (i === n ? 0.05 : 1), B = V(0, 0, 0).crossVectors(T, up).normalize(), N = V(0, 0, 0).crossVectors(B, T);
    rings.push({ c, at: (a) => { const q = w * (1 + 0.1 * Math.sin(a * 3 + seed * 9 + t * 5)); return c.clone().addScaledVector(N, Math.sin(a) * q).addScaledVector(B, Math.cos(a) * q); } });
  }
  return skin(rings, sides, color, seed, Math.max(2, fat * 5));
}
const paint = (g, hex, k = 1) => { const C = new THREE.Color(hex), n = g.attributes.position.count, c = new Float32Array(n * 3), q = new Float32Array(n * 3); for (let i = 0; i < n; i++) { c[i * 3] = C.r * k; c[i * 3 + 1] = C.g * k; c[i * 3 + 2] = C.b * k; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aGrain', new THREE.BufferAttribute(q, 3)); g.deleteAttribute('uv'); return g.index ? g : g; };
export const tint = (g, hex, k) => paint(g, hex, k);   // one flat colour, and no grain (treeroom.js)
const puff = (p, r, seed, touch) => leafPuff(new THREE.IcosahedronGeometry(r, 1).scale(1.35, 0.72, 1.25).translate(p.x, p.y, p.z), new THREE.Color(leafSet[Math.floor(h1(seed) * 4)]), touch ? { most: 200 } : { fine: 0.6, most: r > 4 ? 1500 : r > 1.9 ? 900 : 420 });

// the line in the world: where, which way it runs, and across it
function frames(line, step) {
  const F = [], L = line.at(-1).s; let i = 0; const n = Math.max(2, Math.ceil(L * TILE / step));
  for (let k = 0; k <= n; k++) {
    const s = L * k / n; while (i + 2 < line.length && line[i + 1].s < s) i++;
    const a = line[i], b = line[i + 1] || a, t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0, c = V((lerp(a.x, b.x, t) + 0.5) * TILE, lerp(a.h, b.h, t), (lerp(a.y, b.y, t) + 0.5) * TILE);
    F.push({ c, w: lerp(a.w, b.w, t), s: s * TILE, t: k / n });
  }
  F.forEach((f, k) => { const a = F[Math.max(0, k - 1)].c, b = F[Math.min(n, k + 1)].c; f.T = b.clone().sub(a).normalize(); f.B = V(-f.T.z, 0, f.T.x).normalize(); });
  return F;
}

// A LIMB. Broad and nearly flat on top where you run, round beneath; its free end thins away into leaves.
function limb(way, line, tone, touch, trunk, out, under = null) {
  const F = frames(line, touch ? 1.6 : 1.0), seed = 1 + (way.seed || way.id.length * 3.7 + way.p[0][0]), sides = touch ? 14 : 20, half = (w) => w * TILE + 0.75, rings = [];
  const ring = (c, B, W, deep, crown, k, worn) => ({ c, worn: (a) => (Math.sin(a) > 0 && worn ? Math.abs(Math.cos(a)) * 1.1 : 2), at: (a) => {
    const s = Math.sin(a), q = Math.cos(a), knot = 0.32 * Math.sin(k * 0.55 + a * 3 + seed) + 0.2 * Math.sin(k * 1.3 - a * 5);
    if (s >= 0) return c.clone().addScaledVector(B, q * W).add(V(0, crown * s - 0.05 - 0.5 * Math.abs(q) ** 5 + (Math.abs(q) > 0.75 ? 0.12 * knot : 0), 0));
    return c.clone().addScaledVector(B, Math.sign(q) * Math.abs(q) ** 0.8 * (W + 0.25 * knot)).add(V(0, -0.55 - (deep + knot * 0.6) * Math.abs(s) ** 0.8, 0)); } });
  const deepOf = (W) => (0.5 + W * 0.72) * (way.deep || 1), a = F[0], z = F.at(-1);
  // AN END. 'join' rounds off; 'bole' swells back into the trunk; 'tip' runs on past where you can stand, narrowing and
  // climbing into leaves; 'root' does the same down into the ground. Rings from the wood outward.
  const end = (how, f, dir, s0) => {
    const E = [], wide = half(f.w), D = f.T.clone().multiplyScalar(dir), side = (T) => V(-T.z * dir, 0, T.x * dir).normalize();
    if (how === 'bole' && trunk) { const to = V(trunk.x - f.c.x, 0, trunk.z - f.c.z).normalize(); for (let k = 1; k <= 4; k++) { const W = wide * (1 + 0.16 * k); E.push(ring(f.c.clone().addScaledVector(to, k * 1.6).add(V(0, -0.12 * k * k, 0)), f.B, W, deepOf(W) * (1 + 0.2 * k), 0, s0 + dir * k, false)); } return E; }
    if (how !== 'tip' && how !== 'root') { for (let k = 1; k <= 7; k++) { const q = k / 7 * Math.PI / 2, u = Math.cos(q) + 0.02; E.push(ring(f.c.clone().addScaledVector(D, wide * 0.8 * Math.sin(q)).add(V(0, -0.5 * (1 - u) ** 2, 0)), f.B, wide * u, deepOf(wide) * u ** 1.3, 0.04, s0 + dir * wide * 0.8 * Math.sin(q), false)); } return E; }
    // (you can stand a half circle past its last point, so it stays level that far before it climbs; and where it runs on over
    // another way's floor it passes beneath it, never up through the feet of whoever stands there)
    const root = how === 'root', stand = f.w * TILE, L = 5 + f.w * (root ? 3 : 3.6) + stand, N = 9, lift = 0.75 - 0.17 * Math.max(0, f.w - 1.2), turn = (h1(seed + dir) - 0.5) * 0.7; let c = f.c.clone(), T = D.clone();
    for (let k = 1; k <= N; k++) {
      const g = k / N * L, u = clamp((g - stand) / (L - stand)); T.applyAxisAngle(V(0, 1, 0), turn / N);
      if (g > stand) T.y = root ? clamp(T.y - 0.12, -0.8, 0.1) : clamp(T.y + 0.09, -0.2, lift); else T.y = Math.min(T.y, 0) * 0.6;
      T.normalize(); c = c.clone().addScaledVector(T, L / N);
      const W = wide * (1 - u) ** (f.w > 2 ? 1.15 : 0.75) + 0.12, B = side(T), crown = 0.5 * W * u, low = under ? under(way, c, B, W, crown) : null; if (low !== null) c.y = low;
      E.push(ring(c.clone().add(V(0, -0.35 * u, 0)), B, W, deepOf(W) * (1 - 0.4 * u), low === null ? crown : 0.04, s0 + dir * g, false));
    }
    if (!root && !way.bare) out.leaf.push(puff(c.clone().add(V(0, 0.6, 0)), 2.1 + f.w * 0.3, seed, touch), puff(c.clone().addScaledVector(f.B, 2.2).addScaledVector(D, -1.6), 1.6, seed + 1, touch), puff(c.clone().addScaledVector(f.B, -2.2).addScaledVector(D, -1.2).add(V(0, 0.5, 0)), 1.7, seed + 2, touch));
    return E;
  };
  rings.push(...end(way.a, a, -1, 0).reverse());
  for (const f of F) { const W = half(f.w); rings.push(ring(f.c, f.B, W, deepOf(W), 0.04, f.s, true)); }
  rings.push(...end(way.z, z, 1, z.s));
  out.wood.push(skin(rings, sides, tone, seed, 26));
  if (way.bare) return;   // (inside a tree nothing grows from it)
  // side shoots: up and out on the far side, down and away on the side the lens looks from
  const L = z.s, gap = touch ? 11 : 7.5;
  for (let s = 3 + 3 * h1(seed), n = 0; s < L - 2; s += gap * (0.8 + 0.5 * h1(seed + n)), n++) {
    const f = F[Math.min(F.length - 1, Math.round(s / L * (F.length - 1)))], side = n % 2 ? 1 : -1, D = f.B.clone().multiplyScalar(side), far = D.x + D.z < 0, W = half(f.w), len = 3.4 + 2.4 * h1(seed * 3 + n), lean = f.T.clone().multiplyScalar(1.4 + h1(n + seed));
    const p0 = f.c.clone().addScaledVector(D, W * 0.8).add(V(0, -0.9, 0)), p2 = p0.clone().addScaledVector(D, len).addScaledVector(lean, 1).add(V(0, far ? 1.6 + 1.6 * h1(n * 7 + seed) : -0.8, 0)), p1 = p0.clone().lerp(p2, 0.5).add(V(0, far ? -0.4 : 0.1, 0));
    out.wood.push(branch([p0, p1, p2], 0.5 + W * 0.09, 0.12, seed + n, tone, touch ? 5 : 7));
    // …and each forks: twigs of different lengths, every one with its own leaves, no two shoots alike
    const R = 1.0 + 0.6 * h1(n * 3 + seed); out.leaf.push(puff(p2.clone().add(V(0, 0.3, 0)), R, seed + n * 5, touch));
    const twigs = touch ? 1 : 2 + Math.floor(h1(n * 11 + seed) * 2);
    for (let k = 0; k < twigs; k++) {
      const q = h1(n * 13 + k * 5 + seed), from = p1.clone().lerp(p2, 0.1 + 0.3 * k), way2 = f.T.clone().multiplyScalar((k % 2 ? 1 : -1) * (1.5 + 1.3 * q)).addScaledVector(D, 0.5 + 1.4 * h1(q * 9)).add(V(0, far ? 0.9 * q : 0.2 - 0.7 * q, 0)), to = from.clone().add(way2);
      out.wood.push(branch([from, from.clone().addScaledVector(way2, 0.5).add(V(0, 0.2, 0)), to], 0.24, 0.07, seed + n + k, tone, 5));
      out.leaf.push(puff(to.clone().add(V(0, 0.2, 0)), 0.65 + 0.55 * h1(q * 17), seed + n * 5 + k + 1, touch));
    }
  }
}
// A KNOT HOLE the way runs through: a burl swollen round the limb with a hole in it, taller than you
function knotHole(f, tone, seed, touch, out) {
  const W = f.w * TILE + 1.1, H = 3.7, rings = [], n = touch ? 16 : 26, S = touch ? 7 : 10;
  for (let i = 0; i <= n; i++) {
    const a = -0.42 + (Math.PI + 0.84) * i / n, x = Math.cos(a), y = Math.sin(a), fat = 0.95 + 0.4 * Math.abs(x) + 0.22 * Math.sin(i * 1.7 + seed), c = f.c.clone().addScaledVector(f.B, x * (W + fat * 0.6)).add(V(0, y * (H + fat * 0.4), 0)), R = f.B.clone().multiplyScalar(x).add(V(0, y, 0)).normalize();
    rings.push({ c, at: (b) => c.clone().addScaledVector(R, Math.cos(b) * fat * (1 + 0.14 * Math.sin(b * 3 + i))).addScaledVector(f.T, Math.sin(b) * fat * 1.35) });
  }
  out.arch.push(skin(rings, S, tone, seed, 9, true));
}
// a board: which way its grain runs is written into aGrain (across it from -1 to 1, along it in units, 10 + a number of its own)
let boards = 0;
// (its three sides are made a right-handed set first: a mirrored one turns the board inside out, and it is lit from below.
// Every tread and bridge board in the game was one or the other, by which way its line happened to run.)
const box = (w, h, d, c, X, Y, Z, hex, k) => { if (V(0, 0, 0).crossVectors(X, Y).dot(Z) < 0) Z = Z.clone().negate(); const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position, id = 10 + (boards = (boards + 1) % 97), q = []; for (let i = 0; i < p.count; i++) q.push(w > d ? p.getZ(i) / d * 2 : p.getX(i) / w * 2, w > d ? p.getX(i) + w / 2 : p.getZ(i) + d / 2, id); paint(g.applyMatrix4(new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(c)), hex, k); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(q, 3)); return g; };
// THE WOOD OF THE BOARDS: long streaks and a knot or two, worn pale down the middle, dark and a little mossy at the edges,
// a pair of nail heads where each board crosses a beam. Bark that was folded in with them keeps a coarse grain.
function boardPaint(mat) {
  mat.userData.paintKey = 'boards';
  mat.userData.paint = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aGrain;\nvarying vec3 vGrain;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGrain = aGrain;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nvarying vec3 vGrain;').replace('#include <lights_physical_fragment>', `
  {
    vec3 c = diffuseColor.rgb;
    if (vGrain.z > 9.5) {
      float id = floor(vGrain.z + 0.5), u = vGrain.x, v = vGrain.y, px = clamp(fwidth(v) * 1.6, 0.0, 1.0), edge = abs(u);
      float bend = 0.5 * (lkNoise(vec2(v * 0.55 + id * 3.1, u * 1.2)) - 0.5), streak = lkNoise(vec2((u + bend) * 5.0 + id * 7.0, v * 0.45)), fine = lkNoise(vec2((u + bend) * 17.0 + id, v * 1.1));
      vec2 kp = vec2(u * 0.35 - 0.22 * sin(id * 2.4), mod(v + id * 1.37, 3.4) - 1.7); float kn = length(kp * vec2(1.0, 0.55)), knot = smoothstep(0.13, 0.05, kn) * step(0.45, fract(id * 0.377));
      c *= mix(1.0, (0.80 + 0.36 * streak) * (0.90 + 0.20 * fine), 1.0 - 0.6 * px);
      c = mix(c, c * vec3(0.55, 0.45, 0.40) * (1.0 + 0.5 * sin(kn * 130.0)), 0.75 * knot * (1.0 - px));
      c *= mix(1.10, 0.62, smoothstep(0.72, 1.0, edge));
      c = mix(c, vec3(0.20, 0.27, 0.07), 0.55 * smoothstep(0.62, 1.0, edge + 0.55 * (lkNoise(vec2(v * 0.8 + id, id)) - 0.62)) * step(0.55, fract(id * 0.613)));
      vec2 nl = vec2((edge - 0.62) * 0.4, mod(v + 0.9, 2.5) - 1.25); c = mix(c, vec3(0.10, 0.08, 0.07), 0.85 * smoothstep(0.05, 0.028, length(nl)) * (1.0 - px));
    } else if (vGrain.y != 0.0) c *= 0.66 + 0.62 * lkNoise(vec2(vGrain.x * 1.5, vGrain.y * 0.35)) + 0.16 * lkNoise(vGrain.xy * vec2(5.0, 1.2));
    diffuseColor.rgb = c;
  }
  #include <lights_physical_fragment>`);
  };
}
const rod = (a, b, r, hex, sides = 6) => { const d = b.clone().sub(a), L = d.length(); return paint(new THREE.CylinderGeometry(r, r, L, sides, 1).applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())).setPosition(a.clone().add(b).multiplyScalar(0.5))), hex); };
const line3 = (pts, r, hex, touch) => paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(4, pts.length * (touch ? 2 : 3)), r, touch ? 4 : 5), hex);
const post = (p, h, out, cap = POST) => { out.plank.push(rod(p.clone().add(V(0, -0.5, 0)), p.clone().add(V(0, h, 0)), 0.13, POST, 7), paint(new THREE.SphereGeometry(0.19, 8, 6).translate(p.x, p.y + h, p.z), cap, 1.15), paint(new THREE.TorusGeometry(0.15, 0.045, 4, 8).rotateX(Math.PI / 2).translate(p.x, p.y + h - 0.22, p.z), ROPE)); };

// A STAIR ROUND THE TRUNK: broad treads on two curved logs, held up from below: by legs on the floor it leaves while it is
// low, then by arms that reach in to the bark; a rope along the open side. (Inside a great tree the pegs run into the wall.)
function stair(way, line, tone, touch, trunk, out) {
  const F = frames(line, 0.78), Y = V(0, 1, 0), mid = trunk && (way.inside ? -1 : 1), side = trunk ? mid * Math.sign((F[1].c.x - trunk.x) * F[1].B.x + (F[1].c.z - trunk.z) * F[1].B.z) || 1 : 1, rail = [], under = [], inner = [], free = trunk && trunk.r && !way.inside, foot = F[0].c.y, rim = way.rim ? way.rim * TILE : 0;
  F.forEach((f, i) => {
    const W = f.w * TILE + 0.6, X = f.B, Z = V(f.T.x, 0, f.T.z).normalize(), c = f.c.clone().add(V(0, -0.13, 0));
    out.plank.push(box(W * 2 + 0.16 * (h1(i * 5.7) - 0.5), 0.22, 0.7, c, X, Y, Z, PLANK[Math.floor(h1(i * 3.3) * 4)], 0.94 + 0.12 * h1(i)));
    if (trunk && !free && i % 2 === 0) out.peg.push(branch([c.clone().addScaledVector(X, side * W * 0.7).add(V(0, -0.2, 0)), c.clone().addScaledVector(X, -side * W * 0.6).add(V(0, -0.75, 0)), c.clone().addScaledVector(X, -side * (W + 1.6)).add(V(0, -1.3, 0))], 0.26, 0.2, i + 3, tone, 5));
    under.push(c.clone().addScaledVector(X, side * W * 0.8).add(V(0, -0.3, 0))); inner.push(c.clone().addScaledVector(X, -side * W * 0.62).add(V(0, -0.3, 0)));
    if (free && i % 5 === 2 && i < F.length - 3) {
      const o = under.at(-1), n = inner.at(-1), up = c.y - foot, to = V(trunk.x - c.x, 0, trunk.z - c.z), far = to.length(); to.normalize();
      out.plank.push(rod(o.clone().addScaledVector(X, side * 0.3).add(V(0, -0.14, 0)), n.clone().addScaledVector(X, -side * 0.4).add(V(0, -0.14, 0)), 0.16, POST, 7));   // a crosspiece under the treads
      if (up < 3.4) { if (!foot) for (const q of [o, n]) out.plank.push(rod(V(q.x, -0.4, q.z), q, 0.17, POST, 7)); else if (rim) { const e = c.clone().addScaledVector(to, Math.max(1, far - rim + 0.7)); e.y = foot - 0.4; out.plank.push(rod(e, o, 0.17, POST, 7), rod(e, n, 0.14, POST, 7)); } }
      else out.peg.push(branch([o, n.clone().addScaledVector(to, 0.6).add(V(0, -0.55, 0)), c.clone().addScaledVector(to, far - trunk.r + 0.7).add(V(0, foot ? -1.3 : -Math.min(3, up * 0.6), 0))], 0.24, 0.36, i + 3, tone, 7));
    }
    if (i % 4 === 0 || i === F.length - 1) { const p = f.c.clone().addScaledVector(X, side * (W - 0.12)); post(p, 1.15, out, way.c); rail.push(p.add(V(0, 0.98, 0))); }
  });
  for (const u of trunk && !free ? [under] : [under, inner]) out.plank.push(line3(u.filter((_, i) => i % 3 === 0 || i === u.length - 1), free ? 0.24 : 0.17, POST, touch));
  const sag = []; rail.forEach((p, i) => { sag.push(p); if (rail[i + 1]) sag.push(p.clone().lerp(rail[i + 1], 0.5).add(V(0, -0.2, 0))); }); if (sag.length > 1) out.plank.push(line3(sag, 0.05, ROPE, touch));
}
// A ROPE BRIDGE: boards on two ropes, two more to hold
function rope(way, line, touch, out) {
  const F = frames(line, 0.62), Y = V(0, 1, 0), L = F.at(-1).s, top = [[], []], low = [[], []];
  F.forEach((f, i) => {
    const W = f.w * TILE + 0.35, Zz = f.T, Yy = V(0, 0, 0).crossVectors(Zz, f.B).normalize(); if (Yy.y < 0) Yy.negate();
    out.plank.push(box(W * 2 * (0.94 + 0.08 * h1(i * 7)), 0.13, 0.5, f.c.clone().add(V(0, -0.07, 0)), f.B, Yy, V(0, 0, 0).crossVectors(f.B, Yy), PLANK[Math.floor(h1(i * 5.1 + L) * 4)], 0.92 + 0.14 * h1(i + 9)));
    for (const s of [0, 1]) { const e = f.c.clone().addScaledVector(f.B, (s ? 1 : -1) * W * 0.96), t = e.clone().add(V(0, 1.12 - 0.32 * 4 * f.t * (1 - f.t), 0)); if (i % 3 === 0 || i === F.length - 1) { low[s].push(e.clone().add(V(0, -0.14, 0))); top[s].push(t); if (i && i < F.length - 1) out.plank.push(rod(e, t, 0.028, ROPE, 4)); } }
  });
  for (const s of [0, 1]) { out.plank.push(line3(top[s], 0.062, ROPE, touch), line3(low[s], 0.07, ROPE, touch)); for (const f of [F[0], F.at(-1)]) post(f.c.clone().addScaledVector(f.B, (s ? 1 : -1) * (f.w * TILE + 0.35)), 1.45, out, way.c); }
}

// A ROUND DECK: boards laid out from the trunk like the rays of the sun, a log rim, braces down into the bark, and a
// railing that opens wherever a stair, a limb or a bridge comes in. `gap(x, z, h)` says where that is.
// A LEDGE INSIDE A TREE: living wood grown out of the wall like a great bracket, its rings worn pale on top, its lip rolled
// over, thick underneath where it leaves the wall. A rope along the open side. (`hole`: how far in it reaches.)
function ledge(way, touch, gap, out) {
  const [tx, ty, h, R] = way.p[0], x = (tx + 0.5) * TILE, z = (ty + 0.5) * TILE, r1 = R * TILE + 1, seed = h * 1.7 + tx, a0 = (way.arc[0] - 2.5) * Math.PI / 180, a1 = (way.arc[1] + 2.5) * Math.PI / 180, n = Math.ceil((a1 - a0) * r1 / (touch ? 1.5 : 0.9));
  const inner = (a) => { const end = Math.min(a - a0, a1 - a) / 0.14, r = way.hole * TILE - 0.75 + 0.35 * Math.sin(a * 7 + seed) + 0.2 * Math.sin(a * 17 + seed * 2); return end >= 1 ? r : r1 - (r1 - r) * Math.sqrt(Math.max(0, 1 - (1 - end) ** 2)); };
  const at = (a, r, y) => V(x + Math.cos(a) * r, y, z + Math.sin(a) * r), C = new THREE.Color(out.tone), pos = [], col = [], grain = [], idx = [];
  // across it: [how far from the lip toward the wall (0..1) or past it (units), how far down, how worn, how bright]
  const S = [[1, 0.02, 0, 1.12], [0.7, 0.02, 0, 1.16], [0.4, 0.02, 0.1, 1.16], [0.16, 0.02, 0.3, 1.1], [0.05, 0.05, 0.7, 1.05], [0, 0.2, 2, 1], [-0.012, 0.5, 2, 0.9], [0.05, 0.95, 2, 0.8], [0.3, 1.7, 2, 0.68], [0.7, 2.9, 2, 0.6], [1, 4.6, 2, 0.55]], m = S.length;
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n, r0 = inner(a), thin = 0.35 + 0.65 * Math.min(1, (r1 - r0) / (r1 - way.hole * TILE)); for (const [u, down, worn, k] of S) { const r = r0 + (r1 - r0) * u, p = at(a, r, h - down * (down > 0.1 ? thin : 1)); pos.push(p.x, p.y, p.z); col.push(C.r * k, C.g * k, C.b * k); grain.push(worn < 2 ? r + 0.4 * Math.sin(a * 5 + seed) : r * 0.7 - down, a * r1 * 0.8 + 60, worn); } }
  for (let i = 0; i < n; i++) for (let k = 0; k + 1 < m; k++) { const p = i * m + k, q = p + m; idx.push(p, p + 1, q, p + 1, q + 1, q); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); g.setIndex(idx); g.computeVertexNormals(); out.wood.push(g);
  // the rope along it, open where a stair or a bough comes in
  let run = []; const close = () => { if (run.length > 1) out.plank.push(line3(run, 0.055, ROPE, touch)); run = []; }, N = Math.ceil((a1 - a0) * way.hole * TILE / 1.9);
  for (let k = 0; k <= N; k++) { const a = a0 + 0.12 + (a1 - a0 - 0.24) * k / N, p = at(a, inner(a) + 0.35, h); if (gap(p.x, p.z, h)) { close(); continue; } post(p, 1.12, out, way.c); if (run.length) run.push(run.at(-1).clone().lerp(p.clone().add(V(0, 0.95, 0)), 0.5).add(V(0, -0.18, 0))); run.push(p.clone().add(V(0, 0.95, 0))); }
  close();
  for (let k = 0; k < (touch ? 4 : 9); k++) { const a = a0 + (a1 - a0) * (0.08 + 0.84 * h1(k * 3 + seed)), p = at(a, inner(a) + 0.15, h - 0.62); if (!gap(p.x, p.z, h)) out.leaf.push(puff(p, 0.34 + 0.3 * h1(k + seed), seed + k, touch)); }
}
function deck(way, touch, gap, out) {
  if (way.inside) return ledge(way, touch, gap, out);
  if (!way.hole) return pad(way, touch, gap, out);
  const [tx, ty, h, R] = way.p[0], x = (tx + 0.5) * TILE, z = (ty + 0.5) * TILE, r1 = R * TILE + 0.55, r0 = (way.hole || 2) * TILE - 0.9, n = Math.round(r1 * 7), Y = V(0, 1, 0), seed = h * 3.1 + tx, there = (a) => onArc(way, Math.cos(a), Math.sin(a)), at = (a, r, y) => V(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
  const mid = r0 + (r1 - r0) * 0.52, wedge = (a, half, ra, rb, y, hex, k) => {
    const s = (a0, r) => [Math.cos(a0) * r, Math.sin(a0) * r], A = s(a - half, ra), B = s(a + half, ra), C = s(a + half, rb), D = s(a - half, rb), t = y, b = y - 0.2, v = [], q = (...p) => { for (const i of [0, 1, 2, 0, 2, 3]) v.push(...p[i]); };
    const T = (p, yy) => [x + p[0], yy, z + p[1]];
    q(T(A, t), T(B, t), T(C, t), T(D, t)); q(T(D, t), T(C, t), T(C, b), T(D, b)); q(T(A, b), T(D, b), T(C, b), T(B, b)); q(T(B, t), T(B, b), T(C, b), T(C, t)); q(T(A, t), T(D, t), T(D, b), T(A, b));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); paint(g, hex, k);
    const id = 10 + (boards = (boards + 1) % 97), n = v.length / 3, w = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const dx = v[i * 3] - x, dz = v[i * 3 + 2] - z, da = Math.atan2(dz, dx) - a; w[i * 3] = Math.atan2(Math.sin(da), Math.cos(da)) / half; w[i * 3 + 1] = Math.hypot(dx, dz) - ra; w[i * 3 + 2] = id; }
    g.setAttribute('aGrain', new THREE.BufferAttribute(w, 3)); return g;
  };
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2; if (!there(a)) continue; const u = h1(i * 3.7 + seed), half = Math.PI / n * 0.965;
    out.plank.push(wedge(a, half, mid + 0.02, r1 - 0.16 * u, h - 0.02 - 0.03 * u, PLANK[Math.floor(u * 4)], 0.92 + 0.14 * h1(i + seed)));
    if (i % 2 === 0) out.plank.push(wedge(a + Math.PI / n, half * 2, r0, mid - 0.02, h - 0.03 * h1(i * 1.9), PLANK[Math.floor(h1(i * 9.1 + seed) * 4)], 0.86 + 0.14 * h1(i * 2 + seed)));
  }
  const ring = (r, y, w, hex, sides = 6) => paint(new THREE.TorusGeometry(r, w, sides, touch ? 40 : 72, way.arc ? (way.arc[1] - way.arc[0]) * Math.PI / 180 : Math.PI * 2).rotateX(Math.PI / 2).rotateY(way.arc ? -way.arc[0] * Math.PI / 180 : 0).translate(x, y, z), hex);
  out.plank.push(ring(r1 - 0.3, h - 0.4, 0.26, POST, 7), ring(mid, h - 0.38, 0.2, POST)); if (way.c) out.plank.push(ring(r1 + 0.02, h - 0.17, 0.075, way.c));
  // WHAT HOLDS IT UP: living boughs that leave the trunk under the deck, run out beneath the boards and past the rim into
  // leaves (`way.boughs`: their bearings), and a few plain braces between them
  const boughs = (way.boughs || []).map((q) => q * Math.PI / 180), near = (a) => boughs.some((q) => Math.abs(Math.atan2(Math.sin(a - q), Math.cos(a - q))) < 0.34);
  boughs.forEach((a, k) => {
    const e = 1.5 + 1.1 * h1(k * 3 + seed), bend = 0.16 * (k % 2 ? 1 : -1), pts = [at(a - bend, r0 - 0.8, h - 3.1), at(a - bend * 0.4, r0 + (r1 - r0) * 0.38, h - 1.75), at(a + bend * 0.4, r1 - 0.7, h - 1.3), at(a + bend, r1 + e, h - 0.75)];
    out.peg.push(branch(pts, 1.15, 0.34, k * 5 + seed, out.tone, touch ? 7 : 10));
    for (const s of [-1, 1]) { const p = at(a + bend + s * 0.13, r1 + e + 0.5, h - 0.5 - 0.3 * h1(k + s)); out.peg.push(branch([pts[2], pts[2].clone().lerp(p, 0.5).add(V(0, -0.25, 0)), p], 0.3, 0.09, k + s + seed, out.tone, 5)); (out.tuft ||= []).push(puff(p, 0.95 + 0.35 * h1(k * 7 + s), seed + k * 3 + s, touch)); }
    (out.tuft ||= []).push(puff(pts[3], 1.15 + 0.3 * h1(k + seed), seed + k, touch));
  });
  const B = boughs.length ? 9 : touch ? 8 : 12; for (let k = 0; k < B; k++) { const a = (k + 0.5) / B * Math.PI * 2; if (!near(a) && there(a)) out.peg.push(branch([at(a, r0 - 0.5, h - 3), at(a, r0 + (r1 - r0) * 0.42, h - 1.9), at(a, r1 - 0.6, h - 0.5)], 0.36, 0.22, k + seed, out.tone, 6)); }
  // the railing
  const N = Math.round(r1 * Math.PI * 2 / 1.7), open = Array.from({ length: N }, (_, k) => { const p = at(k / N * Math.PI * 2, r1, h); return gap(p.x, p.z, h) || !there(k / N * Math.PI * 2); }), rail = (y, w) => { for (let k = 0; k < N; k++) { const j = (k + 1) % N; if (open[k] || open[j]) continue; const p = at(k / N * Math.PI * 2, r1 - 0.2, h + y), q = at(j / N * Math.PI * 2, r1 - 0.2, h + y); out.plank.push(rod(p, q, w, y > 0.8 ? PLANK[1] : POST, 5)); } };
  rail(1.02, 0.075); rail(0.52, 0.05);
  for (let k = 0; k < N; k++) { if (open[k]) continue; const end = open[(k + 1) % N] || open[(k + N - 1) % N], a = k / N * Math.PI * 2, p = at(a, r1 - 0.2, h); out.plank.push(rod(p.clone().add(V(0, -0.5, 0)), p.clone().add(V(0, end ? 1.35 : 1.1, 0)), end ? 0.13 : 0.085, POST, 6)); if (end) out.plank.push(paint(new THREE.SphereGeometry(0.17, 7, 5).translate(p.x, p.y + 1.38, p.z), POST, 1.2)); }
  // a deck that is not a whole ring is closed off at its two ends, unless something comes in there
  if (way.arc) for (const e of way.arc) { const a = e * Math.PI / 180, m = at(a, (r0 + r1) / 2 + 0.4, h); if (gap(m.x, m.z, h)) continue; const A = at(a, r0 + 0.9, h), B = at(a, r1 - 0.2, h); for (const q of [A, B]) out.plank.push(rod(q.clone().add(V(0, -0.5, 0)), q.clone().add(V(0, 1.3, 0)), 0.12, POST, 6)); for (const y of [0.52, 1.02]) out.plank.push(rod(A.clone().add(V(0, y, 0)), B.clone().add(V(0, y, 0)), 0.07, PLANK[1], 5)); }
  // ivy hanging from the rim
  for (let k = 0, m = Math.round(r1 * 2.4); k < m; k++) {
    const a = (k + h1(k * 5 + seed)) / m * Math.PI * 2, L = 2 + Math.floor(5 * h1(k * 11 + seed)), p = at(a, r1 + 0.02, h - 0.1); if (h1(k * 3.3 + seed) < 0.35 || gap(p.x, p.z, h) || !there(a)) continue;
    out.wood.push(rod(V(p.x, p.y, p.z), V(p.x + 0.1 * Math.sin(k), p.y - L * 0.36, p.z + 0.1 * Math.cos(k)), 0.025, 0x4a5a2a, 4));
    for (let j = 0; j < L * 3; j++) {   // three leaves to a joint, smaller toward the tip, each a folded kite
      const u = j / (L * 3), w = (0.27 - 0.13 * u) * (0.8 + 0.4 * h1(j * 7 + k)), side = (j % 3 - 1) * 0.9 + 0.5 * (h1(j * 5 + k) - 0.5), y = p.y - 0.05 - u * L * 0.38, q = at(a, r1 + 0.05, y), g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, w * 0.6, -w * 0.7, w * 0.3, 0, -w * 1.7, 0.02, 0, 0, 0, 0, -w * 1.7, 0.02, -w * 0.6, -w * 0.7, w * 0.3, 0, 0, 0, 0, -w * 1.7, 0.02, w * 0.6, -w * 0.7, w * 0.3, 0, 0, 0, -w * 0.6, -w * 0.7, w * 0.3, 0, -w * 1.7, 0.02], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(24).fill(0), 2)); g.computeVertexNormals();
      g.rotateZ(side * 0.8).rotateY(-a + Math.PI / 2 + side * 0.5).translate(q.x - Math.sin(a) * side * 0.16, q.y, q.z + Math.cos(a) * side * 0.16); out.leaf.push(paint(g, leafSet[Math.floor(h1(k + j * 2) * 4)], 0.8 + 0.4 * h1(j + k * 2)));
    }
  }
}
// A PLATFORM OUT ON A BOUGH: straight boards cut to a rough round, on a great limb that leaves the trunk below it, forks
// under the boards and comes up past the far edge in leaves. It carries a house. `off`: the ring round the trunk it joins.
function pad(way, touch, gap, out) {
  const [tx, ty, h, R] = way.p[0], x = (tx + 0.5) * TILE, z = (ty + 0.5) * TILE, r1 = R * TILE + 0.45, Y = V(0, 1, 0), seed = h * 2.3 + tx * 1.7 + ty;
  const [ox, oy, oR] = way.off || [tx, ty - 1, 0], O = V((ox + 0.5) * TILE, 0, (oy + 0.5) * TILE), D = V(x - O.x, 0, z - O.z), far = D.length() || 1; D.normalize(); const X = V(-D.z, 0, D.x), rOff = oR ? oR * TILE + 0.5 : 0, wide = 0.62;
  const P = (u, v, y) => V(x + D.x * u + X.x * v, y, z + D.z * u + X.z * v);   // u: out from the trunk, v: across
  for (let v = -r1 + wide / 2, i = 0; v < r1; v += wide, i++) {
    const q = h1(i * 3.1 + seed), end = Math.sqrt(Math.max(0, r1 * r1 - v * v)) - 0.22 * q, hid = rOff && Math.abs(v) < rOff ? Math.sqrt(rOff * rOff - v * v) - far : -99, from = Math.max(-Math.sqrt(Math.max(0, r1 * r1 - v * v)) + 0.2 * h1(i * 7 + seed), hid); if (end - from < 0.3) continue;
    out.plank.push(box(wide * 0.95, 0.2, end - from, P((from + end) / 2, v, h - 0.12 - 0.03 * q), X, Y, D, PLANK[Math.floor(q * 4)], 0.92 + 0.14 * h1(i + seed)));
  }
  for (const u of [-r1 * 0.45, r1 * 0.45]) { const e = Math.sqrt(r1 * r1 - u * u) - 0.3; out.plank.push(rod(P(u, -e, h - 0.38), P(u, e, h - 0.38), 0.2, POST, 7)); }
  // the bough: thick at the trunk, a fork each side, and the leader up past the rim
  const k0 = (way.hole0 || 1.4) * TILE, leaf = (p, r, s) => (out.tuft ||= []).push(puff(p, r, seed + s, touch)), lead = [P(k0 * 0.6 - far, 0, h - 4.6), P((k0 - far) * 0.45, 0.4, h - 2.5), P(r1 * 0.35, -0.3, h - 1.35), P(r1 + 1.3, 0.4, h - 0.9), P(r1 + 2.7, 0.9, h + 0.5)];
  out.peg.push(branch(lead, 1.45, 0.3, seed, out.tone, touch ? 8 : 11));
  leaf(lead[4], 1.5, 1); leaf(P(r1 + 1.9, -1.1, h - 0.3), 1.1, 2); leaf(P(r1 + 1.7, 2.3, h - 0.2), 1.2, 3);
  for (const s of [-1, 1]) { const t = [lead[1].clone(), P(-r1 * 0.1, s * r1 * 0.5, h - 1.5), P(r1 * 0.3, s * (r1 + 0.9), h - 0.9), P(r1 * 0.42, s * (r1 + 2), h + 0.1)]; out.peg.push(branch(t, 0.72, 0.2, seed + s * 3, out.tone, touch ? 6 : 8)); leaf(t[3], 1.25 + 0.3 * h1(seed + s), 5 + s); leaf(P(r1 * 0.05, s * (r1 + 1.5), h - 0.5), 0.95, 8 + s); }
  // the railing, open where the ring or a bridge comes in
  const N = Math.round(r1 * Math.PI * 2 / 1.6), at = (a, r, y) => V(x + Math.cos(a) * r, y, z + Math.sin(a) * r), open = Array.from({ length: N }, (_, k) => { const p = at(k / N * Math.PI * 2, r1, h); return gap(p.x, p.z, h); });
  for (let k = 0; k < N; k++) {
    if (open[k]) continue; const a = k / N * Math.PI * 2, p = at(a, r1 - 0.2, h), tall = open[(k + 1) % N] || open[(k + N - 1) % N];
    out.plank.push(rod(p.clone().add(V(0, -0.45, 0)), p.clone().add(V(0, tall ? 1.35 : 1.08, 0)), tall ? 0.13 : 0.09, POST, 6)); if (tall) out.plank.push(paint(new THREE.SphereGeometry(0.19, 7, 5).translate(p.x, p.y + 1.4, p.z), way.c || POST, 1.1));
    if (!open[(k + 1) % N]) { const q = at((k + 1) / N * Math.PI * 2, r1 - 0.2, h); out.plank.push(rod(p.clone().add(V(0, 1, 0)), q.clone().add(V(0, 1, 0)), 0.075, PLANK[1], 5), rod(p.clone().add(V(0, 0.5, 0)), q.clone().add(V(0, 0.5, 0)), 0.05, POST, 5)); }
  }
}
// THE CROWN of a tree a village lives in: arms that leave the trunk high over the top deck and carry a roof of leaves
function crown(b, tone, seed, touch, out) {
  const x = (b.x + 0.5) * TILE, z = (b.y + 0.5) * TILE, R = b.r * TILE, big = b.big || 1, n = big > 1 ? 11 : 8, spots = [];
  for (let k = 0; k < n; k++) {
    const a = (k + 0.6 * h1(seed + k)) / n * Math.PI * 2, y = b.h1 - 1 + 4 * h1(seed * 3 + k), L = (7 + 4.5 * h1(seed * 5 + k)) * big, p0 = V(x + Math.cos(a) * R * 0.5, y, z + Math.sin(a) * R * 0.5), p2 = V(x + Math.cos(a + 0.25) * (R + L), y + 3.4 + 1.8 * h1(k + seed), z + Math.sin(a + 0.25) * (R + L)), p1 = p0.clone().lerp(p2, 0.5).add(V(0, 0.9, 0));
    out.wood.push(branch([p0, p1, p2], 1.05 * big, 0.2, seed + k, tone, touch ? 5 : 7));
    for (const [u, r] of [[1, 3.3], [0.68, 2.9], [0.4, 2.5]]) { const p = p0.clone().lerp(p2, u).add(V((h1(k * 3 + u) - 0.5) * 2.6, 1.5 + u, (h1(k * 7 + u) - 0.5) * 2.6)), q = r * (0.6 + 0.4 * big) * (0.85 + 0.35 * h1(k + u * 9 + seed)); out.leaf.push(puff(p, q, seed + k * 3 + u * 5, touch)); spots.push({ x: p.x, y: p.y, z: p.z, r: q * 1.25 }); }
  }
  if (b.cap) for (let k = 0; k < 13; k++) { const a = k * 2.4, q = k ? 3 + 1.25 * k ** 0.75 * 2 : 0, r = 5.4 - 0.12 * k + h1(k + seed), p = V(x + Math.cos(a) * q, b.cap + 1.5 - q * 0.34, z + Math.sin(a) * q); out.leaf.push(puff(p, r, seed + k * 3, touch)); spots.push({ x: p.x, y: p.y, z: p.z, r: r * 1.2 }); }   // where the trunk itself ends
  return spots;
}

// ANOTHER TRUNK (`pois.boles`): one of the great limbs that goes on up from a fork, or a tree of its own. { x, y, r } in
// tiles, from h0 to h1 in units, and past it into its own leaves; `from` [x, y, h] is where it leaves the trunk below.
function bole(b, tone, seed, touch, out) {
  const x = (b.x + 0.5) * TILE, z = (b.y + 0.5) * TILE, R = b.r * TILE, pts = [];
  if (b.from) { const f = V((b.from[0] + 0.5) * TILE, b.from[2], (b.from[1] + 0.5) * TILE), to = V(x, b.h0, z), dip = f.distanceTo(to) * 0.22; pts.push(f, f.clone().lerp(to, 0.45).add(V(0, -dip, 0)), f.clone().lerp(to, 0.85).add(V(0, -dip * 0.4, 0))); } else pts.push(V(x, b.h0 - 6, z), V(x, b.h0 - 3, z));
  const top = b.h1 + (b.over ?? 9); for (let k = 0, n = Math.max(3, Math.ceil((top - b.h0) / 9)); k <= n; k++) { const u = k / n, free = Math.max(0, (b.h0 + (top - b.h0) * u - b.h1) / 9); pts.push(V(x + (h1(seed + k) - 0.5) * (0.5 + free * 5), b.h0 + (top - b.h0) * u + (k ? 0 : 1), z + (h1(seed * 3 + k) - 0.5) * (0.5 + free * 5))); }
  const curve = new THREE.CatmullRomCurve3(pts), n = Math.ceil(curve.getLength() / (touch ? 1.8 : 1.2)), up = V(0.3, 0.1, 1).normalize(), rings = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, c = curve.getPointAt(t), T = curve.getTangentAt(t), B = V(0, 0, 0).crossVectors(T, up).normalize(), N = V(0, 0, 0).crossVectors(B, T);
    const past = clamp((c.y - b.h1) / (top - b.h1)), w = R * (b.from ? 1 + 0.35 * (1 - clamp(t * 4)) : 1) * (1 - 0.12 * clamp((c.y - b.h0) / (b.h1 - b.h0))) * (1 - 0.72 * past) * (b.crown ? 1 + 0.24 * Math.exp(-Math.max(0, c.y) / 1.3) * (1 + 0.5 * Math.sin(seed)) : 1);
    rings.push({ c, at: (a) => { const q = w * (1 + 0.06 * Math.sin(a * 5 + seed + c.y * 0.16) + 0.035 * Math.sin(a * 11 - c.y * 0.3) + 0.03 * Math.sin(c.y * 0.9 + a * 2)); return c.clone().addScaledVector(N, Math.sin(a) * q).addScaledVector(B, Math.cos(a) * q); } });
  }
  out.wood.push(skin(rings, touch ? 18 : 30, tone, seed, Math.round(R * 7)));
  const e = curve.getPointAt(1); for (let k = 0; k < 9; k++) { const a = k * 2.4, q = k ? R * 1.1 + 3.4 * h1(k + seed) : 0; out.leaf.push(puff(e.clone().add(V(Math.cos(a) * q, 1 - k * 0.35, Math.sin(a) * q)), R * 0.55 + 1.6 + h1(k * 3 + seed), seed + k, touch)); }
  return rings.map((r) => r.c).filter((_, i) => i % 2 === 0).map((c) => ({ x: c.x, y: c.y, z: c.z, r: R + 0.2 }));
}

export function buildWays(d, { tone = 0x8a6238, touch = false, trunk = null, moss, leaves: set = LEAVES, fold = false } = {}) {
  leafSet = set;
  const k = waysOf(d); if (!k) return null;
  const group = new THREE.Group(); group.name = 'ways'; const fades = [];
  const boles = (d.pois.boles || []).map((b) => ({ b, x: (b.x + 0.5) * TILE, z: (b.y + 0.5) * TILE, r: b.r * TILE })), main = trunk;
  // the trunk a way belongs to: the one it stays nearest
  const trunkOf = (line) => { if (!boles.length) return main; const a = [line[0], line[line.length >> 1], line.at(-1)], far = (t) => a.reduce((n, q) => n + Math.hypot((q.x + 0.5) * TILE - t.x, (q.y + 0.5) * TILE - t.z), 0); return [main, ...boles].filter(Boolean).reduce((m, t) => (far(t) < far(m) ? t : m)); };
  const add = (parts, mat, name) => { if (!parts.length) return null; const m = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false), mat); if (name === 'wayBole') clearFloor(d, m.geometry); m.name = name; m.castShadow = m.receiveShadow = true; m.raycast = () => {}; group.add(m); mat.transparent = true; return m; };
  const bark = (mossy = moss) => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }); grainPaint(m, 1.3, true, undefined, mossy); m.userData.sightRise = 1.1; return m; };
  const planks = () => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }); boardPaint(m); m.userData.sightRise = 1.1; return m; };
  const leaves = () => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }); m.userData.leafy = true; return m; };
  // where a railing has to be open: any other way that comes to the rim at that height
  const gapFor = (own) => (x, z, h) => k.lines.some(({ way, line }) => way !== own && (way.k === 'deck' ? Math.abs(way.p[0][2] - h) < 0.2 && Math.hypot((way.p[0][0] + 0.5) * TILE - x, (way.p[0][1] + 0.5) * TILE - z) < way.p[0][3] * TILE + 0.1 && (!way.hole || Math.hypot((way.p[0][0] + 0.5) * TILE - x, (way.p[0][1] + 0.5) * TILE - z) > way.hole * TILE - 0.6) && onArc(way, x / TILE - 0.5 - way.p[0][0], z / TILE - 0.5 - way.p[0][1]) : line.some((q) => Math.abs(q.h - h) < 0.95 && Math.hypot((q.x + 0.5) * TILE - x, (q.y + 0.5) * TILE - z) < q.w * TILE + 0.55)));
  for (const [i, b] of (d.pois.crowns || []).entries()) { const top = { wood: [], leaf: [] }, s = crown(b, tone, i * 9 + 4, touch, top); fades.push({ meshes: [add(top.wood, bark(), 'wayWood'), add(top.leaf, leaves(), 'wayLeaf')], spots: [...s, ...Array.from({ length: Math.ceil(b.h1 / 2.5) }, (_, n) => ({ x: (b.x + 0.5) * TILE, z: (b.y + 0.5) * TILE, y: n * 2.5, r: b.r * TILE }))] }); }   // (over a trunk drawn elsewhere)
  boles.forEach(({ b }, i) => { const out = { wood: [], leaf: [] }, spots = bole(b, tone, i * 7 + 2, touch, out);
    if (b.crown) { const top = { wood: [], leaf: [] }, s = crown(b, tone, i * 5 + 1, touch, top); top.leaf.push(...out.leaf); out.leaf = [];   // (its last leaves are inside its crown)
      fades.push({ meshes: [add(top.wood, bark(), 'wayWood'), add(top.leaf, leaves(), 'wayLeaf')], spots: [...s, ...spots] }); }   // (with its trunk: arms left hanging where a trunk has faded are stumps in the sky)
    fades.push({ meshes: [add(out.wood, bark(), 'wayBole'), add(out.leaf, leaves(), 'wayLeaf')].filter(Boolean), spots, bole: true }); });
  // the highest a tip may lie at c so as to stay under every other way's floor there; null when none is near
  const under = (own, c, B, W, crown) => { let low = null; for (const { way, line } of k.lines) if (way !== own) for (const q of line) for (const e of [-0.8, 0, 0.8]) { const x = c.x + B.x * W * e, z = c.z + B.z * W * e; if (((q.x + 0.5) * TILE - x) ** 2 + ((q.y + 0.5) * TILE - z) ** 2 > (q.w * TILE + 0.5) ** 2) continue; const y = q.h - 0.45; if (c.y + crown > y && c.y < q.h + 2.2 && (low === null || y < low)) low = y; } return low; };
  k.lines.forEach(({ way, line }) => {
    const out = { wood: [], leaf: [], plank: [], arch: [], peg: [] }, trunk = way.inside ? { x: d.W * TILE / 2, z: d.H * TILE / 2 } : trunkOf(line);
    if (way.k === 'limb') limb(way, line, tone, touch, trunk, out, under); else if (way.k === 'stair') stair(way, line, tone, touch, trunk, out); else if (way.k === 'rope') rope(way, line, touch, out); else if (way.k === 'deck') { out.tone = tone; deck(way, touch, gapFor(way), out); }
    const F = way.knots && frames(line, 1.0); for (const [n, t] of (way.knots || []).entries()) knotHole(F[Math.round(t * (F.length - 1))], tone, n * 7 + 3, touch, out);
    if (fold && way.k !== 'limb') { out.plank.push(...out.peg, ...out.wood, ...out.leaf); out.peg = []; out.wood = []; out.leaf = []; }   // (a town has forty ways: one draw each)
    const meshes = [add(out.wood, bark(), 'wayWood'), add(out.plank, planks(), 'wayPlank'), add(out.leaf, leaves(), 'wayLeaf'), add(out.tuft || [], leaves(), 'wayLeaf')].filter(Boolean), arch = add(out.arch, bark(), 'wayKnot'), pegs = add(out.peg, bark(way.k === 'deck' ? [0.075, 0.085, 0.03] : moss), 'wayPeg');
    if (pegs) fades.push({ meshes: [pegs], spots: [], peg: true, x: trunk.x, z: trunk.z });
    const spots = way.k === 'deck' && !way.hole ? [{ x: (line[0].x + 0.5) * TILE, z: (line[0].y + 0.5) * TILE, y: line[0].h, r: line[0].w * TILE + 1.2 }] : way.k === 'deck' ? Array.from({ length: 16 }, (_, i) => { const q = line[0], r0 = way.hole || 2, a = i / 16 * Math.PI * 2, r = (r0 + q.w) / 2; return { x: (q.x + r * Math.cos(a) + 0.5) * TILE, z: (q.y + r * Math.sin(a) + 0.5) * TILE, y: q.h, r: (q.w - r0) / 2 * TILE + 1.4, on: onArc(way, Math.cos(a), Math.sin(a)) }; }).filter((q) => q.on) : line.filter((_, i) => i % 5 === 0).map((q) => ({ x: (q.x + 0.5) * TILE, z: (q.y + 0.5) * TILE, y: q.h, r: q.w * TILE + 0.9 }));
    fades.push({ meshes, spots, way });
    if (arch) fades.push({ meshes: [arch], spots: way.knots.map((t) => { const f = F[Math.round(t * (F.length - 1))]; return { x: f.c.x, z: f.c.z, y: f.c.y + 3.2, r: f.w * TILE + 1.6 }; }), low: true });
  });
  group.userData.fades = fades; return group;
}
// A way that hangs between the lens and you turns to glass; one you stand on, or beside, never does.
export function fadeWays(fades, cam, you, dt = 0.016) {
  const dx = cam.x - you.x, dy = cam.y - (you.y + 0.8), dz = cam.z - you.z, L2 = dx * dx + dy * dy + dz * dz;
  for (const f of fades) {
    let hide = false;
    if (f.peg) { const P2 = dx * dx + dz * dz || 1, t = ((f.x - you.x) * dx + (f.z - you.z) * dz) / P2; hide = t > 0 && Math.hypot(you.x + dx * t - f.x, you.z + dz * t - f.z) < 11; }   // behind the trunk, which is glass then: so are the pegs driven into it
    for (const s of f.spots) { if (s.y < you.y + (f.bole ? -1 : f.low ? 1 : 1.9)) continue; const t = ((s.x - you.x) * dx + (s.y - 0.6 - you.y - 0.8) * dy + (s.z - you.z) * dz) / L2; if (t <= 0 || t > 1) continue; const ex = you.x + dx * t - s.x, ey = you.y + 0.8 + dy * t - s.y + 0.6, ez = you.z + dz * t - s.z; if (ex * ex + ey * ey + ez * ez < (s.r + 0.5) ** 2) { hide = true; break; } }
    f.o = (f.o ?? 1) + ((hide ? (f.peg ? 0 : 0.12) : 1) - (f.o ?? 1)) * Math.min(1, dt * 9);
    for (const m of f.meshes) { m.material.opacity = f.o; m.material.depthWrite = f.o > 0.5; m.visible = f.o > 0.02; if (f.n > 60) m.material.transparent = f.o < 0.995; }
    f.n = (f.n || 0) + 1;   // (whole again, it is drawn with the solid things, front to back; its first second as glass, so that is the program it gets)
  }
}
