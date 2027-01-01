import * as THREE from 'three';
import { TILE, tileToWorld, hasFloorGeometry, heightAt } from '/shared/dungeon.js';
import { terraceCells } from '/shared/terraces.js';

const h3 = (x, y, z) => { let h = Math.imul(Math.round(x * 53) * 374761393 + Math.round(y * 53) * 668265263 + Math.round(z * 53) * 1440662683 | 0, 1274126177); h ^= h >>> 13; h = Math.imul(h, 1103515245); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// rock: [r,g,b]; turf(tx, ty): [r,g,b] of the ground at the brink; open: what lies past a cell with no
// floor (a number: how far the face hangs there; 0 = down to the zone's base, behind its wall)
// timber: true for a zone built of logs, or (tx, ty) => the wood's [r,g,b] where that one cell is boarded, else null
export function buildCliffs(dungeon, { rock: stone, turf, hang = 0, lip = true, timber = false, skip = null }) {
  const { W, H } = dungeon, high = terraceCells(dungeon);   // (a terrace over the drop: its face runs down past the zone's own edge)
  let rock = stone;
  const pos = [], col = [], tp = [], tc = [];
  const wob = (x, y, z) => [x + (h3(x, y, z) - 0.5) * 0.46, y + (h3(z, x, y) - 0.5) * 0.2, z + (h3(y, z, x) - 0.5) * 0.46];
  const tint = (x, y, z, topY, botY) => {
    const band = 0.86 + 0.22 * h3(1, Math.floor(y * 1.35 + 0.2 * Math.sin(x * 0.4) + 0.2 * Math.sin(z * 0.5)), 2);
    const foot = 0.72 + 0.28 * Math.min(1, (y - botY) / 1.1), v = band * foot * (0.92 + 0.16 * h3(x, y, z));
    return [rock[0] * v, rock[1] * v, rock[2] * v];
  };
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    if (!hasFloorGeometry(dungeon, tx, ty) || (skip && skip(tx, ty))) continue;
    const wood = typeof timber === 'function' ? timber(tx, ty) : null, built = timber === true || !!wood; rock = wood || stone;
    const top = heightAt(dungeon, tx, ty), c = tileToWorld(tx, ty), R = TILE / 2;
    // the ground a raised cell stands on, so the ragged foot of a face never shows sky behind it
    let under = top;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (hasFloorGeometry(dungeon, tx + dx, ty + dy)) under = Math.min(under, heightAt(dungeon, tx + dx, ty + dy)); else if (!hang) under = Math.min(under, 0);
    if (top - under >= 0.3) {
      const y = under - 0.03, a = [c.x - R, y, c.z - R], b = [c.x + R, y, c.z - R], e = [c.x - R, y, c.z + R], f = [c.x + R, y, c.z + R];
      for (const v of [a, e, b, b, e, f]) { pos.push(...v); col.push(rock[0] * 0.5, rock[1] * 0.5, rock[2] * 0.5); }
    }
    for (const [dx, dy] of SIDES) {
      const nx = tx + dx, ny = ty + dy, floor = nx >= 0 && ny >= 0 && nx < W && ny < H && hasFloorGeometry(dungeon, nx, ny);
      const bot = floor ? heightAt(dungeon, nx, ny) : hang ? (high.has(ty * W + tx) ? 0 : top) - hang : 0;
      if (top - bot < 0.3) continue;
      // along the brink, left to right as seen from outside
      const ax = c.x + dx * R + dy * R, az = c.z + dy * R - dx * R, ux = -dy, uz = dx;
      if (built) {   // a built platform, not a hill: a stockade of round logs under a squared beam
        const N = 5, w = TILE / N, S = 4, dark = [rock[0] * 0.42, rock[1] * 0.42, rock[2] * 0.42];
        const quad = (a, b, e, f, t) => { for (const v of [a, e, b, b, e, f]) { pos.push(v[0], v[1], v[2]); col.push(t[0], t[1], t[2]); } };
        for (let i = 0; i < N; i++) {
          const mx = ax + ux * w * (i + 0.5), mz = az + uz * w * (i + 0.5), n = h3(mx, top, mz), v = 0.8 + 0.42 * n, r = w * (0.5 + 0.06 * n);
          const q = (k) => { const a = Math.PI * (k / S - 0.5), al = Math.sin(a) * r, o = Math.cos(a) * r * 0.85 - 0.08; return [mx + ux * al + dx * o, mz + uz * al + dy * o]; };
          for (let k = 0; k < S; k++) { const [x0, z0] = q(k), [x1, z1] = q(k + 1), y1 = top - 0.05, y0 = bot - 0.05, ym = bot + Math.min(0.5, (top - bot) * 0.4), t = [rock[0] * v, rock[1] * v, rock[2] * v], f = t.map((c1) => c1 * 0.68);
            quad([x0, y1, z0], [x1, y1, z1], [x0, ym, z0], [x1, ym, z1], t); quad([x0, ym, z0], [x1, ym, z1], [x0, y0, z0], [x1, y0, z1], f); }
        }
        const beam = (o0, o1, y1, y0, t) => { const e = 0.14, P0 = (o, y) => [ax - ux * e + dx * o, y, az - uz * e + dy * o], P1 = (o, y) => [ax + ux * (TILE + e) + dx * o, y, az + uz * (TILE + e) + dy * o];
          quad(P0(o0, y1), P1(o0, y1), P0(o1, y1), P1(o1, y1), t.map((c1) => c1 * 1.12)); quad(P0(o1, y1), P1(o1, y1), P0(o1, y0), P1(o1, y0), t); quad(P0(o1, y0), P1(o1, y0), P0(o0, y0), P1(o0, y0), dark); };
        const warm = [rock[0] * 1.25, rock[1] * 1.22, rock[2] * 1.15];
        beam(-0.12, 0.24, top + 0.04, top - 0.2, warm); if (top - bot > 1.4) beam(-0.05, 0.2, bot + 0.62, bot + 0.44, warm);
        continue;
      }
      const cols = 3, ys = [top];
      // the courses lie at the same heights all over the zone, so two faces of different depths still meet
      for (let q = Math.ceil(top / 0.75 - 0.4) - 1; q * 0.75 > bot + 0.3; q--) if (q * 0.75 < top - 0.3) ys.push(q * 0.75);
      ys.push(bot);
      const rows = ys.length - 1;
      { // a dark backing a little way in: whatever chink the facets leave shows rock, never sky
        const s = R - 0.3, p0 = [c.x + dx * s + dy * R, c.z + dy * s - dx * R], p1 = [p0[0] + ux * TILE, p0[1] + uz * TILE], yt = top - 0.12, yb = bot - 0.05;
        for (const v of [[p0[0], yt, p0[1]], [p0[0], yb, p0[1]], [p1[0], yt, p1[1]], [p1[0], yt, p1[1]], [p0[0], yb, p0[1]], [p1[0], yb, p1[1]]]) { pos.push(...v); col.push(rock[0] * 0.5, rock[1] * 0.5, rock[2] * 0.5); }
      }
      const P = (i, k) => {
        const x = ax + ux * TILE * i / cols, z = az + uz * TILE * i / cols, y = ys[k];
        if (k === 0) return [x, y - 0.02, z];
        const w = wob(x, y, z); if (k === rows) w[1] = bot - 0.05;
        return w;
      };
      for (let k = 0; k < rows; k++) for (let i = 0; i < cols; i++) {
        const a = P(i, k), b = P(i + 1, k), e = P(i, k + 1), f = P(i + 1, k + 1);
        const flip = h3(a[0], a[1], a[2]) > 0.5;
        for (const tri of flip ? [[a, e, b], [b, e, f]] : [[a, e, f], [a, f, b]]) {
          const m = [0, 1, 2].map((q) => (tri[0][q] + tri[1][q] + tri[2][q]) / 3), t = tint(m[0], m[1], m[2], top, bot);
          for (const v of tri) { pos.push(v[0], v[1], v[2]); col.push(t[0], t[1], t[2]); }
        }
      }
      if (!lip) continue;
      const g = turf(tx, ty), n = 7, out = top - bot > 1 ? 0.17 : 0.1, drop = top - bot > 1 ? 0.42 : 0.2;
      for (let i = 0; i < n; i++) {
        const at = (s) => { const q = -out + (TILE + 2 * out) * s / n; return [ax + ux * q, az + uz * q]; };
        const [x0, z0] = at(i), [x1, z1] = at(i + 1), xm = (x0 + x1) / 2, zm = (z0 + z1) / 2;
        const d = drop * (0.15 + 1.25 * h3(xm, top, zm) ** 1.4), y = top + 0.015;
        // (it starts AT the brink: laid over the ground it drew a rim round every step)
        const A = [x0, top, z0], B = [x1, top, z1];
        const C = [x0 + dx * out, y - 0.07, z0 + dy * out], D = [x1 + dx * out, y - 0.07, z1 + dy * out], E = [xm + dx * (out - 0.02), y - 0.07 - d, zm + dy * (out - 0.02)];
        for (const [tri, v] of [[[A, C, B], 1], [[B, C, D], 1], [[C, E, D], 0.8]]) for (const p of tri) { tp.push(...p); tc.push(g[0] * v, g[1] * v, g[2] * v); }
      }
    }
  }
  if (!pos.length) return null;
  const group = new THREE.Group();
  group.name = 'cliffs';
  const add = (p, c2, name, side, shade) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c2, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side, transparent: true }));
    m.name = name; m.castShadow = shade; m.receiveShadow = true;
    group.add(m);
  };
  add(pos, col, 'cliffRock', THREE.DoubleSide, true);
  if (tp.length) add(tp, tc, 'cliffTurf', THREE.DoubleSide, false);
  return group;
}

// THE EDGE OF A WOODEN DECK in the high zones, whose floors are plain blocks: a worn beam along every brink,
// and the ends of the joists poking out from under it where the drop is a real one. One mesh a storey, so it
// clears with its deck. wood(tx, ty): the boards' [r,g,b], or null where the floor is not wood.
export function buildDeckEdges(dungeon, wood) {
  const { W, H } = dungeon, R = TILE / 2, by = new Map();
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    if (!hasFloorGeometry(dungeon, tx, ty)) continue;
    const w = wood(tx, ty); if (!w) continue;
    const top = heightAt(dungeon, tx, ty), c = tileToWorld(tx, ty), band = Math.min(3, Math.floor((top + 0.4) / 3));
    for (const [dx, dy] of SIDES) {
      const nx = tx + dx, ny = ty + dy, floor = nx >= 0 && ny >= 0 && nx < W && ny < H && hasFloorGeometry(dungeon, nx, ny), drop = floor ? top - heightAt(dungeon, nx, ny) : 9;
      if (drop < 0.3) continue;
      if (!by.has(band)) by.set(band, { pos: [], col: [] });
      const { pos, col } = by.get(band), ux = -dy, uz = dx, mx = c.x + dx * R, mz = c.z + dy * R, n = h3(mx, top, mz);
      // a box: along the brink a0..a1, out from it o0..o1, y0..y1, with its two outer edges cut
      const box = (a0, a1, o0, o1, y0, y1, k) => {
        const e = 0.05, V = (a, o, y) => [mx + ux * a + dx * o, y, mz + uz * a + dy * o], quad = (p, q, r, t, m) => { for (const v of [p, q, r, p, r, t]) { pos.push(...v); col.push(w[0] * k * m, w[1] * k * m, w[2] * k * m); } };
        const prof = [[o0, y1], [o1 - e, y1], [o1, y1 - e], [o1, y0 + e], [o1 - e, y0], [o0, y0]], M = [1.12, 1.45, 0.92, 0.7, 0.5];
        for (let i = 0; i < 5; i++) quad(V(a0, ...prof[i]), V(a1, ...prof[i]), V(a1, ...prof[i + 1]), V(a0, ...prof[i + 1]), M[i]);
        for (const [a, m] of [[a0, 0], [a1, 1]]) { const P = prof.map((q) => V(a, ...q)); if (m) P.reverse(); for (let i = 1; i < 5; i++) { for (const v of [P[0], P[i], P[i + 1]]) { pos.push(...v); col.push(w[0] * k * 1.2, w[1] * k * 1.2, w[2] * k * 1.2); } } }
      };
      box(-R - 0.1, R + 0.1, -0.16, 0.13 + 0.03 * n, top - 0.24, top + 0.045 + 0.012 * n, 0.92 + 0.2 * n);
      if (drop > 0.9) for (const a of [-0.55, 0.45]) box(a - 0.1, a + 0.1, -0.1, 0.24 + 0.16 * h3(mx + a, top, mz), top - 0.5, top - 0.27, 0.78);
    }
  }
  return [...by].map(([band, { pos, col }]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, transparent: true }));
    m.name = 'deckEdge'; m.castShadow = m.receiveShadow = true; m.userData.bandHeight = band * 3; m.raycast = () => {};
    return m;
  });
}
