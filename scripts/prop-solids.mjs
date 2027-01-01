// PROP SOLIDS: works out, from the drawn models, the boxes that make each prop solid, and writes shared/propsolids.js.
// Run it after changing a prop's shape: node scripts/prop-solids.mjs   (test/solidprops.mjs fails when the table is stale)
//
// It stands each prop at scale 1 and asks, on a 0.1 grid, how high the prop is solid where a sqwirl's body would be
// (0.25 to 0.9 over the floor), so you still walk under an arch or a mushroom's cap. Then it covers those spots with as
// few turned boxes as it can.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadAudit } from './tree-collision-audit.mjs';
// what a body brushes through: plants, webs, cloth, water things, light
export const SOFT = new Set(['tussock', 'fern', 'mosspatch', 'reeds', 'vinehang', 'lilypad', 'featherdrift', 'webveil', 'lanternstring', 'bush', 'flower', 'flowers', 'grass', 'custom']);
const TREES = new Set(['tree', 'pine', 'sapling', 'snag']);   // (their trunks close the tile: shared/dungeon.js)
const G = 0.1, LOW = [0.25, 0.4, 0.55, 0.7, 0.9], TALL = 1.5;
export function solidColumns(THREE, obj) {
  obj.updateMatrixWorld(true);
  const col = new Map(), skin = new Map(), high = new Map(), v = [0, 1, 2].map(() => new THREE.Vector3());
  obj.traverse((m) => {
    if (!m.isMesh || m.geometry.type === 'PlaneGeometry' || (m.material.transparent && m.material.opacity < 0.95)) return;
    const p = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : p.count, leaf = m.geometry.attributes.aLeaf;
    for (let i = 0; i < n; i += 3) {
      const a0 = ix ? ix.getX(i) : i; if (leaf && (leaf.getX(a0) || leaf.getY(a0) || leaf.getZ(a0))) continue;
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, ix ? ix.getX(i + k) : i + k).applyMatrix4(m.matrixWorld);
      const [a, b, c] = v, den = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      // the skin itself, for what is thinner than the grid: a pole, a cane, a leaning slab
      const n1 = Math.min(400, Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c), b.distanceTo(c)) / 0.06));
      if (Math.max(a.y, b.y, c.y) > 0.3) for (let p1 = 0; p1 <= n1; p1++) for (let q1 = 0; q1 <= n1 - p1; q1++) {
        const s = p1 / n1, t = q1 / n1, y = a.y + (b.y - a.y) * s + (c.y - a.y) * t; if (y < 0.3) continue;
        const k = Math.floor((a.x + (b.x - a.x) * s + (c.x - a.x) * t) / G) + ',' + Math.floor((a.z + (b.z - a.z) * s + (c.z - a.z) * t) / G); if (!(high.get(k) >= y)) high.set(k, y); if (y <= 0.95 && !(skin.get(k) >= y)) skin.set(k, y);
      }
      if (Math.abs(den) < 1e-9) continue;
      const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) > 0;
      for (let gz = Math.ceil(Math.min(a.z, b.z, c.z) / G - 0.5); (gz + 0.5) * G <= Math.max(a.z, b.z, c.z); gz++) for (let gx = Math.ceil(Math.min(a.x, b.x, c.x) / G - 0.5); (gx + 0.5) * G <= Math.max(a.x, b.x, c.x); gx++) {
        const x = (gx + 0.5) * G, z = (gz + 0.5) * G, u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / den, w = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / den;
        if (u < 0 || w < 0 || u + w > 1) continue;
        const k = gx + ',' + gz; let l = col.get(k); if (!l) col.set(k, l = []); l.push([u * a.y + w * b.y + (1 - u - w) * c.y, up ? 1 : -1]);
      }
    }
  });
  // the top of the solid that a body at this spot would be in, or nothing
  const out = new Map();
  for (const [k, l] of col) {
    const inside = (y) => l.reduce((n, [h, s]) => n + (h > y ? s : 0), 0) > 0;
    const at = LOW.filter(inside); if (!at.length) continue;
    let y = at[at.length - 1]; for (const [h] of [...l].sort((p, q) => p[0] - q[0])) if (h > y && (inside(y + 0.01) || inside((y + h) / 2))) y = h;
    out.set(k, y);
  }
  for (const k of skin.keys()) if (!out.has(k)) out.set(k, high.get(k));   // (as tall as it really is: nobody stands half way up a noticeboard)
  return out;
}
const NEAR = 0.2;   // how far the top of a piece may be from the top that is drawn
export function fitBoxes(cols, max = 16) {
  const left = new Map([...cols].map(([k, h]) => { const [x, z] = k.split(',').map(Number); return [k, { k, x: (x + 0.5) * G, z: (z + 0.5) * G, h: Math.min(h, 9) }]; }));
  const total = left.size, boxes = [], whole = new Map(left);
  const thin = total < 14;   // (a pole: every cell of it counts)
  while (left.size > (thin ? 0 : Math.max(3, total * 0.06)) && boxes.length < max) {
    const pts = [...left.values()]; let best = null;
    for (let deg = 0; deg < 90; deg += 15) {
      const s = Math.sin(deg * Math.PI / 180), c = Math.cos(deg * Math.PI / 180), q = pts.map((p) => ({ a: p.x * c - p.z * s, b: p.x * s + p.z * c, h: p.h }));
      for (const seed of q.filter((_, i) => i % Math.max(1, Math.floor(q.length / 40)) === 0)) {
        const like = (h) => (seed.h > TALL ? h > TALL - 0.3 : Math.abs(h - seed.h) < NEAR), r = [seed.a - G / 2, seed.a + G / 2, seed.b - G / 2, seed.b + G / 2];
        const count = (R) => { let n = 0; for (const p of q) if (p.a > R[0] && p.a < R[1] && p.b > R[2] && p.b < R[3] && like(p.h)) n++; return n; };
        for (let grew = true; grew;) { grew = false; for (let e = 0; e < 4; e++) { const R = [...r]; R[e] += (e & 1 ? G : -G) * 2; const strip = [...R]; strip[e ^ 1] = r[e]; const cells = (strip[1] - strip[0]) * (strip[3] - strip[2]) / (G * G); if (count(strip) / Math.max(1, Math.abs(cells)) > 0.62) { r[e] = R[e]; grew = true; } } }
        const n = count(r); if (!best || n > best.n) best = { n, r, s, c, deg, like, seed: seed.h };
      }
    }
    const { r, s, c, deg, like } = best, hs = []; for (const [k, p] of left) { const a = p.x * c - p.z * s, b = p.x * s + p.z * c; if (a > r[0] - 0.12 && a < r[1] + 0.12 && b > r[2] - 0.12 && b < r[3] + 0.12) { if (like(p.h)) hs.push(p.h); left.delete(k); } }
    if (best.n < 3 && !thin) continue;
    // IS IT ROUND? The box grew until its sides ran out of wood. If the wood goes on past its sides and stops short of its
    // corners, it is an ellipse: measured again to where it really ends, and marked with a 1.
    let round = 0;
    if (!thin && r[1] - r[0] > 0.55 && r[3] - r[2] > 0.55 && Math.min(r[1] - r[0], r[3] - r[2]) / Math.max(r[1] - r[0], r[3] - r[2]) > 0.6) {
      const all = [...whole.values()].map((p) => ({ k: p.k, a: p.x * c - p.z * s, b: p.x * s + p.z * c, h: p.h })).filter((p) => like(p.h)), ma = (r[0] + r[1]) / 2, mb = (r[2] + r[3]) / 2, reach = 1.35, near = all.filter((p) => Math.abs(p.a - ma) < (r[1] - r[0]) / 2 * reach && Math.abs(p.b - mb) < (r[3] - r[2]) / 2 * reach);
      const E = [Math.min(...near.map((p) => p.a)) - G / 2, Math.max(...near.map((p) => p.a)) + G / 2, Math.min(...near.map((p) => p.b)) - G / 2, Math.max(...near.map((p) => p.b)) + G / 2], ea = (E[0] + E[1]) / 2, eb = (E[2] + E[3]) / 2, A = (E[1] - E[0]) / 2, B = (E[3] - E[2]) / 2, e = (p) => ((p.a - ea) / A) ** 2 + ((p.b - eb) / B) ** 2;
      const within = near.filter((p) => e(p) <= 1.02).length, beyond = near.length - within, full = Math.PI * A * B / (G * G);
      if (within / full > 0.86 && beyond / Math.max(1, near.length) < 0.08) { round = 1; [r[0], r[1], r[2], r[3]] = E; for (const p of near) if (e(p) <= 1.1) { hs.push(p.h); left.delete(p.k); } }
    }
    hs.sort((a, b) => a - b); const a = (r[0] + r[1]) / 2, b = (r[2] + r[3]) / 2, f = (n) => Math.round(n * 100) / 100;
    boxes.push([f(a * c + b * s), f(-a * s + b * c), f((r[1] - r[0]) / 2), f((r[3] - r[2]) / 2), deg, f(hs[Math.floor(hs.length * 0.6)]), ...(round ? [1] : [])]);
  }
  return boxes;
}
// How far the tops of the boxes are from the tops that are drawn: the share of the thing within 0.25 of right.
export function topsRight(cols, boxes) {
  let n = 0, good = 0;
  for (const [k, h] of cols) {
    const [gx, gz] = k.split(',').map(Number), x = (gx + 0.5) * G, z = (gz + 0.5) * G; let top = null;
    for (const [bx, bz, w, d, deg, up, round] of boxes) { const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), a = (x - bx) * c - (z - bz) * s, b = (x - bx) * s + (z - bz) * c; if (round ? (a / w) ** 2 + (b / d) ** 2 <= 1.1 : Math.abs(a) <= w + 0.05 && Math.abs(b) <= d + 0.05) top = Math.max(top ?? 0, up); }
    n++; if (top !== null && Math.abs(top - Math.min(h, 9)) < 0.25) good++;
  }
  return n ? good / n : 1;
}
// what you walk into and use: a door, a perch, a find
const OPEN = new Set(['hollowdoor', 'glideperch', 'cache', 'vista']);
export async function propTable(how = null) {
  const { THREE, props } = await loadAudit(), out = {}, put = (key, o) => { if (!o) return; const c = solidColumns(THREE, o), b = fitBoxes(c); if (b.length) { out[key] = b; if (how) how[key] = topsRight(c, b); } };
  for (const kind of Object.keys(props.PROP_CATALOG).sort()) if (!SOFT.has(kind) && !TREES.has(kind)) put(kind, props.buildProp({ kind, tx: 3, ty: 5, rot: 0, scale: 1 }));
  // (a station's glow is painted on a canvas: nothing to measure there, so a blank one will do)
  globalThis.document ??= { createElement: () => ({ getContext: () => new Proxy({}, { get: (o, k) => o[k] ?? (() => ({ addColorStop() {} })), set: (o, k, v) => { o[k] = v; return true; } }) }) };
  // the big furniture of a deck ('on:') and the town's stations ('at:'), measured the same way
  const { furniture } = await import('../public/js/furniture.js'), { buildStation, STATION_KEYS } = await import('../public/js/stations.js'), { FURNITURE } = await import('../shared/solids.js');
  for (const kind of Object.keys(FURNITURE).sort()) if (FURNITURE[kind].w) put('on:' + kind, furniture({ kind, x: 0, z: 0, h: 0, yaw: 0, c: 0x888888 }));
  const { DECOR_BUILDERS } = await import('../public/js/decor.js');
  put('on:well', DECOR_BUILDERS.marketWell({ tx: -0.5, ty: -0.5 })); put('on:counter', DECOR_BUILDERS.marketStall({ tx: -0.5, ty: -0.5, awning: 0 })); put('on:bench', DECOR_BUILDERS.marketBench({ tx: -0.5, ty: -0.5 }));
  for (const key of [...STATION_KEYS, 'board'].sort()) if (!OPEN.has(key)) put('at:' + key, buildStation(key));
  return out;
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const how = {}, t = await propTable(how);
  fs.writeFileSync('shared/propsolids.js', `// GENERATED by scripts/prop-solids.mjs from the drawn props: do not edit by hand.
// kind: boxes of [middle x, middle z, half width, half depth, turn in degrees, height], at scale 1, facing +z; a 1 at the end: it is round.
// 'on:' the furniture of a deck, 'at:' a station.
export const PROP_SOLIDS = Object.freeze({
${Object.entries(t).map(([k, b]) => `  ${/^\w+$/.test(k) ? k : `'${k}'`}: ${JSON.stringify(b)},`).join('\n')}
});
`);
  console.log('tops within 0.25 of the drawn ones:', Object.entries(how).sort((a, b) => a[1] - b[1]).slice(0, 14).map(([k, v]) => `${k} ${(v * 100) | 0}%`).join(', '));
  console.log(Object.keys(t).length, 'kinds,', Object.values(t).flat().length, 'boxes');
}
