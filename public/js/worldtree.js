// THE WORLD TREE over the Summit Hold, and the six roots the town lies between. The level has always been shaped for
// it (generateSummitHold: the uncarved north band is its bark, each root a ramp half a step a tile), and until now
// nothing drew it: the roots were plank steps and the north was sky. Picture only: no height, wall or door moves.
import { clearFloor } from './clearfloor.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tileToWorld, TILE } from '/shared/dungeon.js';

const TOP = 8; // floorStyle of a root's tiles (BARK_FLOOR)
const h1 = (x) => { const s = Math.sin(x * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const soft = (x, s) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return h1(i + s) * (1 - u) + h1(i + 1 + s) * u; };

// The roots as the level has them: runs of bark tiles along a row, followed south row by row.
export function rootsOf(d) {
  const { W, H } = d, open = [], done = [];
  const at = (tx, ty) => (d.floorStyle && d.floorStyle[ty * W + tx] === TOP ? d.heights[ty * W + tx] : 0);
  for (let ty = 0; ty < H; ty++) {
    const runs = [];
    for (let tx = 0; tx < W; tx++) if (at(tx, ty) > 0) { const l = tx, h = at(tx, ty); while (tx + 1 < W && at(tx + 1, ty) === h) tx++; runs.push({ ty, l, r: tx, h }); }
    for (const r of runs) { const k = open.find((q) => q.at(-1).ty === ty - 1 && q.at(-1).l <= r.r && q.at(-1).r >= r.l); if (k) k.push(r); else { const q = [r]; open.push(q); done.push(q); } }
  }
  return done.filter((q) => q.length > 2);
}

// BARK THAT FOLLOWS THE GRAIN. `aGrain` says how far across the wood and how far along it a point lies, so the same long
// plates run up the trunk and out along a root lying on its side. `size` is a plate's width. Moss lies in patches on what
// faces up; where paws go (`worn`, the middle of a root) the wood is rubbed smooth and pale.
export function grainPaint(mat, size, worn, also, moss = [0.135, 0.20, 0.045]) {
  mat.userData.paintKey = 'grain' + size + worn + !!also + moss;
  mat.userData.paint = (sh) => {
    if (also) also(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aGrain;\nvarying vec3 vGrain;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGrain = aGrain;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nvarying vec3 vGrain;')
      .replace('#include <lights_physical_fragment>', `
  {
    vec3 gn = transpose(mat3(viewMatrix)) * normal;
    vec2 q = vGrain.xy / ${size.toFixed(2)}, big = q * vec2(0.35, 0.12);
    float col = q.x + (lkNoise(q * vec2(0.5, 0.13)) - 0.5) * 1.1 + (lkNoise(q * vec2(1.3, 0.35) + 9.0) - 0.5) * 0.3, ci = floor(col), cf = col - ci, h = lkHash(vec2(ci, 3.0));
    float v = q.y * (0.16 + 0.1 * h) + h * 11.0 + 0.3 * (cf - 0.5) * (h > 0.5 ? 1.0 : -1.0) + 0.16 * lkNoise(q * vec2(4.0, 1.0)), vi = floor(v), vf = v - vi, id = lkHash(vec2(ci + 0.5, vi * 1.7));
    float px = clamp(fwidth(q.x), 0.0, 1.0), e = min(min(cf, 1.0 - cf), min(vf, 1.0 - vf) * 3.0), wide = 0.06 + 0.08 * lkNoise(vec2(ci * 3.1, q.y * 0.5));
    float crack = mix(smoothstep(wide * 0.3, wide + 0.02 + px, e), 0.8, smoothstep(0.25, 0.9, px)), lit = smoothstep(wide, wide + 0.06, cf) * smoothstep(wide + 0.26, wide + 0.08, cf) * (1.0 - px);
    float grain = lkNoise(vec2(cf * 7.0 + ci * 5.0, q.y * 0.7 + 2.0 * id)), fine = lkNoise(vec2(cf * 22.0 + ci * 9.0, q.y * 2.0)), path = ${worn ? 'smoothstep(0.9, 0.25, abs(vGrain.z) + 0.35 * (lkNoise(vGrain.xy * 0.5) - 0.5)) * smoothstep(0.55, 0.9, gn.y)' : '0.0'};
    vec3 c = diffuseColor.rgb * (0.84 + 0.42 * id) * (0.80 + 0.34 * grain) * mix(1.0, 0.86 + 0.28 * fine, 1.0 - px) * (1.0 + 0.30 * lit);
    c *= mix(vec3(1.0), id < 0.3 ? vec3(0.88, 0.98, 1.18) : vec3(1.07, 1.0, 0.88), 0.7);
    c *= mix(vec3(0.42, 0.36, 0.34), vec3(1.0), mix(crack, 1.0, 0.45 * path));
    c = mix(c, c * 1.25 + vec3(0.055, 0.036, 0.016), path);
    float rib = abs(fract(q.x * 0.31 + (lkNoise(q * vec2(0.3, 0.1) + 4.0) - 0.5) * 1.2) - 0.5) * 2.0;
    c *= 0.82 + 0.30 * smoothstep(0.1, 0.75, rib) * (1.0 - 0.4 * path);   // broad ridges under the plates, so it holds its shape from afar
    float ms = lkNoise(big * 2.2 + 5.0) * 0.62 + lkNoise(q * vec2(0.9, 0.5) + 2.0) * 0.30 + 0.16 * lkNoise(q * 3.0) - 0.62 + 0.20 * smoothstep(0.3, 0.9, gn.y) - 0.30 * path + ${worn ? '0.0' : '0.20 * smoothstep(9.0, -2.0, vGrain.y) - 0.03'};
    float moss = smoothstep(0.0, 0.035, ms);
    c = mix(c * mix(1.0, 0.72, smoothstep(-0.07, 0.0, ms)), vec3(${moss.map((v) => v.toFixed(3)).join(', ')}) * (0.72 + 0.55 * lkNoise(vGrain.xy * 3.1) + 0.4 * smoothstep(0.0, 0.25, ms)), 0.9 * moss * mix(0.72, 1.0, crack));
    diffuseColor.rgb = c;
  }
  #include <lights_physical_fragment>`);
  };
}

// One root's skin. Along it, every tile keeps its own flat tread and the bark swells up to the next one just past the
// joint (over the lower tile, so no tread ever shows through); across it, a rounded shoulder, a bulging flank, a foot.
function rootSkin(rows, seed, reach, touch) {
  const T = TILE, X = (t) => tileToWorld(t, 0).x - T / 2, Z = (t) => tileToWorld(0, t).z - T / 2, sta = [];
  const first = rows[0], last = rows.at(-1), e = Z(last.ty + 1);
  for (const [b, w, u] of [[1, -0.3, 6], [0.75, -0.2, 3.6], [0.5, -0.08, 1.9], [0.28, 0.02, 0.8], [0.1, 0.02, 0.2]]) { const wide = X(first.r + 1) - X(first.l); sta.push({ z: Z(first.ty) - 0.4 - b * reach, l: X(first.l) - w * wide, r: X(first.r + 1) + w * wide, y: first.h + u }); }   // it climbs, narrowing, until it is lost in the trunk
  rows.forEach((q, i) => {
    const p = rows[i - 1] || q, n = rows[i + 1] || q, L = X(q.l), R = X(q.r + 1);
    for (const [s, up] of touch ? [[0.02, 0.94], [0.24, 0.45], [0.44, 0.07], [0.98, 0]] : [[0.02, 0.94], [0.15, 0.66], [0.29, 0.34], [0.43, 0.09], [0.6, 0], [0.98, 0]]) {
      const a = Math.max(0, 1 - s / 0.5), b = Math.max(0, (s - 0.5) / 0.5);   // where a neighbour reaches further out, this row swells to meet it
      const l = L + Math.min(0, X(p.l) - L) * a + Math.min(0, X(n.l) - L) * b, r = R + Math.max(0, X(p.r + 1) - R) * a + Math.max(0, X(n.r + 1) - R) * b;
      sta.push({ z: Z(q.ty) + s * T, l, r, y:  q.h + 0.045 + (p.h - q.h) * up });
    }
  });
  const lx = X(last.l), rx = X(last.r + 1);
  const wide = rx - lx; for (const [b, w, y] of [[0.3, 0.05, last.h * 0.62], [0.9, 0.13, last.h * 0.4], [1.7, 0.23, 0.14], [2.6, 0.34, 0.05], [3.3, 0.44, -0.1]]) sta.push({ z: e + b, l: lx + wide * w, r: rx - wide * w, y });   // and goes to ground in a blunt toe
  // [how far out past the tread's edge, how far down the flank]
  const side = [[-0.9, 0], [0.06, 0], [0.26, 0.05], [0.42, 0.18], [0.46, 0.42], [0.54, 0.7], [0.78, 0.9], [1.05, 1.02]], M = side.length, C = M * 2 + 1, pos = [], idx = [], grain = [];
  sta.forEach((s, i) => {
    const h = Math.max(0.05, s.y), out = Math.min(1, 0.35 + h / 2.4);
    const pt = (k, dir) => {
      const [o, dn] = side[k], drop = k < 2 ? 0 : k === 2 ? Math.min(0.12, h * 0.2) : dn * h, y = s.y - drop;
      const lump = k < 2 ? 0 : (soft(s.z * 0.55 + y * 0.35, seed + dir * 7) - 0.45) * 0.42 * Math.min(1, h / 2) * (k === M - 1 ? 1.5 : 1);
      return [(dir < 0 ? s.l : s.r) + dir * (o * (k < 2 ? 1 : out) + lump), k === M - 1 ? Math.min(y, -0.06) : y, s.z];
    };
    const ring = []; for (let k = M - 1; k >= 0; k--) ring.push(pt(k, -1)); ring.push([(s.l + s.r) / 2, s.y, s.z]); for (let k = 0; k < M; k++) ring.push(pt(k, 1));
    // the grain runs the way the root as a whole runs: straight through the steps and the sideways jogs
    const t = Math.max(0, Math.min(1, (s.z - Z(first.ty)) / (e - Z(first.ty)))), midX = X((first.l + first.r + 1) / 2) * (1 - t) + X((last.l + last.r + 1) / 2) * t, topY = first.h * (1 - t), half = (first.r - first.l + 1) * T / 2;
    ring.forEach((p, k) => { const dir = Math.sign(k - M), on = Math.abs(k - M) <= 2; pos.push(...p); grain.push((on ? p[0] - midX : dir * (half + 0.6 + Math.max(0, topY + 0.4 - p[1]))) + seed * 40, s.z, (p[0] - (s.l + s.r) / 2) / Math.max(1, (s.r - s.l) / 2)); });
    if (i) for (let k = 0; k < C - 1; k++) { const a = (i - 1) * C + k, b = i * C + k; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); g.setIndex(idx); g.computeVertexNormals();
  // the top is lit as the one long slope it stands for, or every tread draws a line across it and the root reads as roof tiles
  const N = g.attributes.normal, fall = first.h / (e - Z(first.ty)), len = Math.hypot(1, fall);
  for (let i = 4; i < sta.length - 4; i++) for (let k = M - 1; k <= M + 1; k++) N.setXYZ(i * C + k, 0, 1 / len, fall / len);
  return g;
}

// The tree's near face: too wide to see round, folded deep between the roots and proud where each one leaves it.
function face(roots, cx, front) {
  const R = 96, cz = front - R, ridge = roots.map((q) => ((q[0].l + q[0].r + 1) / 2) * TILE + tileToWorld(0, 0).x - TILE / 2);
  const at = (a, y, lift = 0) => {
    const x = Math.sin(a) * R, near = Math.max(0, ...ridge.map((r) => Math.exp(-(((x + cx - r) / 6) ** 2)))), up = Math.max(0, y);
    const fold = (1 - near * Math.exp(-up / 46)) * (5.5 + 3 * soft(a * 21, 3)) + 1.6 * soft(a * 46 + up * 0.02, 9), rr = R - fold - up * 0.045 + lift;
    return new THREE.Vector3(cx + Math.sin(a) * rr, y, cz + Math.cos(a) * rr);
  };
  const nA = 150, ys = [-60, -20, -4, 0, 3, 6, 9, 13, 18, 24, 32, 42, 55, 72, 95, 125, 165], A = 1.9, pos = [], idx = [], grain = [];
  for (const y of ys) for (let i = 0; i <= nA; i++) { const a = (i / nA * 2 - 1) * A, p = at(a, y); pos.push(p.x, p.y, p.z); grain.push(a * R, y, 0); }
  for (let j = 1; j < ys.length; j++) for (let i = 0; i < nA; i++) { const a = (j - 1) * (nA + 1) + i, b = a + nA + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); g.setIndex(idx); g.computeVertexNormals();
  return { g, at, R, cz };
}

const dyed = (g, hex) => { const q = g.index ? g.toNonIndexed() : g, k = new THREE.Color(hex), n = q.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set([k.r, k.g, k.b], i * 3); q.setAttribute('color', new THREE.BufferAttribute(c, 3)); q.deleteAttribute('uv'); return q; };
const DOORS = [0x3f7f5c, 0xb0483a, 0x3a6a94, 0xc98a2e, 0x7a4f8c, 0x4d8a8a];

// A round front door in a round frame, facing +z, its foot at 0; the lit things go to `lit`.
function door(wood, lit, m, k) {
  const put = (to, g, hex) => to.push(dyed(g, hex).applyMatrix4(m));
  put(wood, new THREE.TorusGeometry(1.24, 0.3, 6, 16, Math.PI * 1.16).rotateZ(-0.08 * Math.PI).scale(1, 1, 1.5).translate(0, 0.96, 0.02), 0x4e3826);   // the bark has grown round it
  put(wood, new THREE.TorusGeometry(1.16, 0.12, 5, 14, Math.PI * 0.7).rotateZ(0.13 * Math.PI).scale(1, 1, 2.6).translate(0, 1.12, 0.16), 0x5f7a2a);   // and moss sits on its brow
  put(wood, new THREE.TorusGeometry(0.98, 0.17, 5, 18).translate(0, 0.98, 0.2), 0x9a6b3c);
  put(wood, new THREE.CylinderGeometry(0.93, 0.93, 0.16, 18).rotateX(Math.PI / 2).translate(0, 0.98, 0.04), DOORS[k % DOORS.length]);
  for (const x of [-0.5, 0, 0.5]) put(wood, new THREE.BoxGeometry(0.035, 2 * Math.sqrt(0.85 - x * x), 0.02).translate(x, 0.98, 0.13), 0x3a2414);
  put(wood, new THREE.IcosahedronGeometry(0.08, 0).translate(0.34, 0.9, 0.2), 0xf0c456);
  put(lit, new THREE.CircleGeometry(0.2, 14).translate(0, 1.42, 0.132), 0xffcf78); put(wood, new THREE.TorusGeometry(0.21, 0.045, 4, 12).translate(0, 1.42, 0.13), 0x9a6b3c);
  put(wood, new THREE.CylinderGeometry(0.85, 0.95, 0.14, 9).scale(1, 1, 0.62).translate(0, 0.03, 0.72), 0x9c978a);
  // a lamp on a bracket, and a pot by the step
  put(wood, new THREE.BoxGeometry(0.09, 0.09, 0.8).translate(1.22, 1.78, 0.22), 0x3a2414); put(lit, new THREE.SphereGeometry(0.13, 7, 5).translate(1.22, 1.52, 0.36), 0xffc25c); put(wood, new THREE.ConeGeometry(0.19, 0.14, 8).translate(1.22, 1.69, 0.36), 0x3a2414);
  put(wood, new THREE.CylinderGeometry(0.24, 0.17, 0.34, 9).translate(-1.24, 0.17, 0.5), 0xb5653c); for (const [x, y, z, c] of [[-1.34, 0.46, 0.5, 0x5d8f36], [-1.12, 0.5, 0.56, 0x76a644], [-1.24, 0.62, 0.46, 0xe8788a], [-1.38, 0.6, 0.6, 0xf2c14e]]) put(wood, new THREE.IcosahedronGeometry(0.15, 0).translate(x, y, z), c);
}
// A window in the bark: an arched frame, warm panes, a sill box of flowers, sometimes a little balcony.
function casement(wood, lit, m, k, balcony) {
  const put = (to, g, hex) => to.push(dyed(g, hex).applyMatrix4(m)), arch = new THREE.Shape(); arch.moveTo(-0.6, -0.8); arch.lineTo(0.6, -0.8); arch.lineTo(0.6, 0.3); arch.absarc(0, 0.3, 0.6, 0, Math.PI, false);
  put(wood, new THREE.ExtrudeGeometry(arch, { depth: 0.3, bevelEnabled: false, curveSegments: 6 }).scale(1.32, 1.24, 1).translate(0, 0, -0.1), 0x8a5e34); put(lit, new THREE.ShapeGeometry(arch, 6).translate(0, 0, 0.215), k % 3 ? 0xffca70 : 0xffb050);
  put(wood, new THREE.BoxGeometry(0.08, 1.7, 0.05).translate(0, 0.05, 0.24), 0x5a3a1e); put(wood, new THREE.BoxGeometry(1.2, 0.08, 0.05).translate(0, 0.1, 0.24), 0x5a3a1e);
  if (!balcony) { put(wood, new THREE.BoxGeometry(1.7, 0.3, 0.42).translate(0, -1.08, 0.3), 0x6f4826); for (let i = 0; i < 7; i++) put(wood, new THREE.IcosahedronGeometry(0.19, 0).translate(-0.7 + i * 0.235, -0.84 + 0.06 * (i % 2), 0.36), [0x5d8f36, 0xe8788a, 0x76a644, 0xf2c14e][(i + k) % 4]); return; }
  put(wood, new THREE.CylinderGeometry(1.75, 1.45, 0.22, 14, 1, false, -Math.PI / 2, Math.PI).translate(0, -1.0, 0), 0x8a5e34);
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + i / 8 * Math.PI; put(wood, new THREE.BoxGeometry(0.09, 0.75, 0.09).translate(Math.sin(a) * 1.6, -0.52, Math.cos(a) * 1.6), 0x6f4826); }
  put(wood, new THREE.TorusGeometry(1.6, 0.07, 4, 10, Math.PI).rotateX(Math.PI / 2).translate(0, -0.14, 0), 0xa8743f);
  put(wood, new THREE.ConeGeometry(1.7, 0.95, 9, 1, false, -Math.PI / 2, Math.PI).translate(0, 1.75, 0), DOORS[(k + 1) % DOORS.length]);
}

// Where the front doors go: along a root's flanks where it stands tall, clear of stations and ways out.
export function doorsOf(d, roots = rootsOf(d)) {
  const X = (t) => tileToWorld(t, 0).x - TILE / 2, out = [], near = (x, z) => Object.values(d.pois.stations || {}).concat(d.exits || []).some((p) => { const c = tileToWorld(p.tx, p.ty); return Math.hypot(c.x - x, c.z - z) < 5; });
  roots.forEach((q, i) => { for (const side of [-1, 1]) for (const row of q) {
    if (row.h < 2.6 || (row.ty + i * 2 + (side > 0 ? 2 : 0)) % 5 !== 1) continue;
    const x = side < 0 ? X(row.l) : X(row.r + 1), z = tileToWorld(0, row.ty).z; if (!near(x, z)) out.push({ x, z, side, tx: side < 0 ? row.l - 0.5 : row.r + 0.5, ty: row.ty });
  } });
  return out;
}

// The way through town: flat stones from the south door past the hearth, and on to the foot of every root.
export function stonesOf(d, roots = rootsOf(d)) {
  const out = [], hearth = d.pois.hearth || d.spawn, foot = roots.map((q) => ({ tx: (q.at(-1).l + q.at(-1).r) / 2, ty: q.at(-1).ty + 1.3 })), door = (d.exits || []).find((x) => !x.elev) || d.spawn;
  const lay = (a, b, wide, n0) => { const L = Math.hypot(b.tx - a.tx, b.ty - a.ty), ux = (b.tx - a.tx) / L, uy = (b.ty - a.ty) / L; for (let s = 0, i = n0; s < L; s += 0.62, i++) for (const o of wide ? [-0.62, 0.02, 0.66] : [(i % 2 - 0.5) * 0.5]) { if (h1(i * 3.1 + o * 7) < (wide ? 0.12 : 0.08)) continue;
    const bend = Math.sin(s / L * Math.PI) * 1.6 * (wide ? 0.4 : 1) * (n0 % 2 ? 1 : -1); out.push({ tx: a.tx + ux * s - uy * (o + bend) + (h1(i + o) - 0.5) * 0.18, ty: a.ty + uy * s + ux * (o + bend) + (h1(i * 1.7 + o) - 0.5) * 0.18, r: (wide ? 0.62 : 0.66) * (0.78 + 0.4 * h1(i * 2.3 + o)), turn: i * 1.9 + o }); } };
  const ring = 3.1; lay(door, { tx: hearth.tx, ty: hearth.ty + ring }, true, 0);
  for (let k = 0; k < 3; k++) { const R = ring - 0.1 + k * 0.66, n = Math.round(R * 6.283 / 0.68); for (let i = 0; i < n; i++) if (h1(i * 5.3 + k * 17) > 0.1) { const a = i / n * 6.283 + k; out.push({ tx: hearth.tx + Math.cos(a) * R, ty: hearth.ty + Math.sin(a) * R, r: 0.64 * (0.8 + 0.36 * h1(i + k * 9)), turn: a }); } }
  foot.forEach((f, i) => { const a = Math.atan2(f.ty - hearth.ty, f.tx - hearth.tx); lay({ tx: hearth.tx + Math.cos(a) * (ring + 1.6), ty: hearth.ty + Math.sin(a) * (ring + 1.6) }, f, false, 100 * (i + 1) + i); });
  doorsOf(d, roots).forEach((o, i) => { for (let k = 0; k < 4; k++) out.push({ tx: o.tx + o.side * (1.25 + k * 0.62), ty: o.ty + (h1(i * 9 + k) - 0.5) * 0.5 + k * 0.14, r: 0.5 * (0.85 + 0.3 * h1(i + k * 3)), turn: i + k }); });
  // (only where the lawn is level: never up a ledge or under a wall)
  return out.filter((q) => { const tx = Math.round(q.tx), ty = Math.round(q.ty), i = ty * d.W + tx; return d.tiles[i] === 1 && !(d.heights[i] > 0); });
}
const STONES = [0x9a958a, 0x8b8880, 0xa7a08f, 0x7f8078, 0x948b7c];
function paving(stones) {
  const pos = [], col = [];
  stones.forEach((q, i) => {
    const c = tileToWorld(q.tx, q.ty), k = new THREE.Color(STONES[Math.floor(h1(i * 7.7) * 5)]), n = 5 + Math.floor(h1(i * 4.9) * 4), long = 0.8 + 0.4 * h1(i * 6.1), lie = i * 2.4, y = 0.035 + 0.02 * h1(i), edge = (rr, yy) => Array.from({ length: n }, (_, j) => { const a = q.turn + j / n * 6.2832 + (h1(i * 3 + j) - 0.5) * 0.35, w = q.r * rr * (0.82 + 0.3 * h1(i + j * 5.1)), u = Math.cos(a) * w * long, t = Math.sin(a) * w / long; return [c.x + u * Math.cos(lie) - t * Math.sin(lie), yy, c.z + u * Math.sin(lie) + t * Math.cos(lie)]; });
    // the earth paws have worn between them: ragged pads that run together, and thin out to nothing at the edges
    const pad = Array.from({ length: 7 }, (_, j) => { const a = -j / 7 * 6.2832 + i, w = q.r * (1.0 + 0.75 * h1(i * 2 + j * 3.7)); return [c.x + Math.cos(a) * w, 0.012 + 0.006 * h1(i * 9.1), c.z + Math.sin(a) * w]; }), dirt = new THREE.Color(0x4c4730);
    for (let j = 0; j < 7; j++) for (const w of [[c.x, pad[0][1], c.z], pad[j], pad[(j + 1) % 7]]) { pos.push(...w); const v = 0.85 + 0.25 * h1(i); col.push(dirt.r * v, dirt.g * v, dirt.b * v); }
    const A = edge(0.9, y), B = edge(1, y - 0.075), tri = (p, v) => { for (const w of p) { pos.push(...w); col.push(k.r * v, k.g * v, k.b * v); } };
    for (let j = 0; j < n; j++) { const m = (j + 1) % n; tri([[c.x, y + 0.012, c.z], A[m], A[j]], 1); tri([A[j], A[m], B[j]], 0.7); tri([A[m], B[m], B[j]], 0.7); }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })); m.name = 'worldtreePath'; m.receiveShadow = true; return m;
}

export function buildWorldTree(d, { tone, touch = false }) {
  const roots = rootsOf(d); if (roots.length < 2) return null;
  const group = new THREE.Group(); group.name = 'worldtree';
  const cx = tileToWorld(d.pois.worldtree.cx, 0).x, front = tileToWorld(0, roots[0][0].ty).z - TILE / 2 - 0.5, tree = face(roots, cx, front);
  const barked = (g, name, size, worn) => {
    const mat = new THREE.MeshStandardMaterial({ color: tone, roughness: 0.95 }); grainPaint(mat, size, worn);
    const m = new THREE.Mesh(g, mat); m.name = name; m.receiveShadow = true; group.add(m); return m;
  };
  // how far behind a root's crown the trunk stands (it curves away from the outer ones)
  const reachOf = (q) => { const x = ((q[0].l + q[0].r + 1) / 2) * TILE + tileToWorld(0, 0).x - TILE / 2, a = Math.asin(Math.max(-1, Math.min(1, (x - cx) / tree.R))); return Math.max(3, tileToWorld(0, q[0].ty).z - TILE / 2 - tree.at(a, q[0].h + 5).z + 4); };
  barked(tree.g, 'worldtreeFace', 2.6, false);
  const skins = mergeGeometries(roots.map((q, i) => rootSkin(q, i * 13 + 5, reachOf(q), touch))); clearFloor(d, skins, (i) => Math.abs(i % 17 - 8) <= 2);   // (a flank may swell over its foot, not over the path)
  barked(skins, 'worldtreeRoots', 0.8, true).castShadow = true;
  // ── the people who live in it ──
  const wood = [], lit = [];
  doorsOf(d, roots).forEach((o, k) => door(wood, lit, new THREE.Matrix4().makeRotationY(o.side * Math.PI / 2).scale(new THREE.Vector3(1.2, 1.2, 1.2)).setPosition(o.x + o.side * 0.74, 0, o.z), k));
  for (let i = 0; i < (touch ? 11 : 26); i++) {
    const a = ((i * 0.618 + 0.13) % 1 - 0.5) * 0.92, y = 11 + ((i * 0.377) % 1) * 46, p = tree.at(a, y), u = tree.at(a + 0.012, y).sub(tree.at(a - 0.012, y)), turn = Math.atan2(-u.z, u.x);
    casement(wood, lit, new THREE.Matrix4().makeRotationY(turn).scale(new THREE.Vector3().setScalar(1.35)).setPosition(p.x, y, p.z), i, i % 3 === 0);
  }
  const w = new THREE.Mesh(mergeGeometries(wood), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true })); w.name = 'worldtreeDoors'; w.castShadow = w.receiveShadow = true;
  const l = new THREE.Mesh(mergeGeometries(lit), new THREE.MeshBasicMaterial({ vertexColors: true })); l.name = 'worldtreeLights';
  const stones = stonesOf(d, roots); group.add(w, l, paving(stones));
  group.userData.paved = new Set(stones.map((q) => Math.round(q.ty) * d.W + Math.round(q.tx)));   // no grass grows through these
  return group;
}
