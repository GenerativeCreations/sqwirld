// LEVEL SOLIDS: two short lists per level that no rule gives, written to shared/levelsolids.js.
//   drop   scatter pieces left out because, now that they are solid, they would close the only way to somewhere
//   boxes  what still stands at body height over a floor after every rule has had its say (a leaning rock, a stair's
//          underside, a door's frame), made solid where scripts/solid-audit.mjs found a body could stand inside it
// Run after changing a level or its scatter:  node scripts/level-solids.mjs [zone…]   (test/solidprops.mjs fails when stale)
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadAudit, registerCommittedLevels, SEED } from './tree-collision-audit.mjs';
import { auditZone } from './solid-audit.mjs';
import { builtOnly, propBoxes, levelKey } from '../shared/solids.js';
import { LEVEL_SOLIDS } from '../shared/levelsolids.js';
import { wayHeight, waysOf } from '../shared/treepath.js';
import { patrolLoopsOf } from '../shared/patrolpath.js';
const G = 0.5;
// every (tile, height) a walker gets to from the spawn and the exits, on a half-unit grid
export function walkFrom(dg, d) {
  const seen = new Set(), q = [], push = (i, j, h) => { const k = (Math.round(h * 8) + 400) * 1e6 + j * 1000 + i; if (!seen.has(k)) { seen.add(k); q.push(i, j, h); } }, tiles = new Set();
  for (const e of [d.spawn, ...(d.exits || [])]) for (const [a, b] of [[1, 1], [2, 2], [3, 3], [1, 3], [3, 1]]) { const i = e.tx * 4 + a, j = e.ty * 4 + b, h = dg.resolveHeight(d, i * G, j * G, 0); if (h !== null) push(i, j, h); }
  while (q.length) {
    const h = q.pop(), j = q.pop(), i = q.pop(); tiles.add((i >> 2) + ',' + (j >> 2) + ',' + Math.floor(h));
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (!dg.canMoveTo(d, i * G, j * G, (i + a) * G, (j + b) * G, 0.45, h, false)) continue; const n = dg.resolveHeight(d, (i + a) * G, (j + b) * G, h); if (n !== null) push(i + a, j + b, n); }
  }
  return tiles;
}
// the places the solids cut off: groups of three tiles or more
export function cutOff(dg, d, open = walkFrom(dg, builtOnly(d, dg.layersAt))) {
  const now = walkFrom(dg, d), flat = new Set([...now].map((k) => k.split(',').slice(0, 2).join())), lost = new Set([...open].filter((k) => !now.has(k)).map((k) => k.split(',').slice(0, 2).join()).filter((k) => !flat.has(k))), out = [];
  for (const s of lost) { const g = [], st = [s]; lost.delete(s); while (st.length) { const c = st.pop(), [x, y] = c.split(',').map(Number); g.push([x, y]); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = `${x + a},${y + b}`; if (lost.delete(n)) st.push(n); } } if (g.length > 2) out.push(g); }
  // (`edge`: the lost ground floor by floor, and what is still walked: under a bridge is not reached because the bridge is)
  return { groups: out, now: flat, lost3: [...open].filter((k) => !now.has(k)).map((k) => k.split(',').map(Number)), now3: [...now].map((k) => k.split(',').map(Number)) };
}
async function work(zone) {
  const env = await loadAudit(), { dg, scatterOf } = env, scatter = scatterOf; registerCommittedLevels(dg); console.warn = () => {};
  const L = LEVEL_SOLIDS[zone] = { drop: [], boxes: [], any: 1 }, make = () => dg.generateZone(zone, SEED);
  let d = make(); const open = walkFrom(dg, builtOnly(d, dg.layersAt));
  const nearBoth = (g, now, x, z, r) => { const tx = x / 2, ty = z / 2, by = (l) => l.some(([a, b]) => Math.hypot(a + 0.5 - tx, b + 0.5 - ty) < r); return by(g) && by([...now].map((k) => k.split(',').map(Number))); };
  const settle = (list, at) => { // take out, one at a time, what closes a way
    for (let round = 0; round < 40; round++) {
      d = make(); const { groups, now, lost3, now3 } = cutOff(dg, d, open); if (!groups.length) return;
      const g = groups.sort((a, b) => b.length - a.length)[0]; let cand = list().filter((r) => nearBoth(g, now, r.x, r.z, 2.2));
      // nothing by the group itself: what is shut may be a floor below it, so look all along the line between lost and walked
      if (!cand.length) { const near = (l, r) => l.filter(([a, b]) => Math.hypot(a + 0.5 - r.x / 2, b + 0.5 - r.z / 2) < 2.2); cand = list().filter((r) => { const lo = near(lost3, r); return lo.length && near(now3, r).some((n) => lo.some((l) => Math.abs(l[2] - n[2]) <= 1)); }); }
      if (!cand.length) return;
      let best = null; for (const r of cand.slice(0, 40)) { at(r, true); const left = cutOff(dg, make(), open).groups.reduce((n, q) => n + q.length, 0); if (!best || left < best.left) best = { r, left }; at(r, false); }
      at(best.r, true);
    }
  };
  settle(() => scatter(make()).filter((r) => propBoxes(r).length), (r, on) => { if (on) L.drop.push(r.id); else L.drop.pop(); });
  d = make(); const f = (n) => Math.round(n * 100) / 100, bad = auditZone({ ...env, scatter }, d, zone, (x, z, h) => wayHeight(d, x, z, h) ?? h).bad;
  // spots in a row, at one floor, are one box
  const rows = []; for (const b of bad.sort((a, c) => a.h - c.h || a.z - c.z || a.x - c.x)) { const l = rows.at(-1), top = b.h + Math.min(b.over, 2.6); if (l && l.h === b.h && l.z === b.z && b.x - l.x1 < 0.51 && Math.abs(l.top - top) < 0.5) { l.x1 = b.x; l.top = Math.max(l.top, top); } else rows.push({ h: b.h, z: b.z, x0: b.x, x1: b.x, top }); }
  L.boxes = rows.map((r) => [f((r.x0 + r.x1) / 2), f(r.z), f((r.x1 - r.x0) / 2 + 0.05), 0.05, f(r.h), f(r.top)]);
  const loops = patrolLoopsOf(d); // nor on a townsfolk's round
  L.boxes = L.boxes.filter((b) => !loops.some((l) => { const P = l.path.map((q) => (Array.isArray(q) ? q : [q.tx, q.ty])).map(([x, y]) => [x * 2 + 1, y * 2 + 1]); return P.some(([ax, az], i) => { const [bx, bz] = P[(i + 1) % P.length], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((b[0] - ax) * dx + (b[1] - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(ax + dx * t - b[0], az + dz * t - b[1]) < b[2] + 0.6 + (l.wander || 0); }); }));
  // nor out along a tree's branch: it is one body wide, and there is no going round anything on it
  const limbs = (d.pois.canopyTrees || []).flatMap((t) => (t.limbs || []).map(([x, y, dx, dy, n, h]) => ({ ax: x * 2 + 1, az: y * 2 + 1, bx: (x + dx * (n - 1)) * 2 + 1, bz: (y + dy * (n - 1)) * 2 + 1, h })).filter((l) => l.h === t.seat));
  L.boxes = L.boxes.filter((b) => !limbs.some((l) => Math.abs(b[4] - l.h) < 1.1 && Math.hypot(b[0] - Math.max(Math.min(l.ax, l.bx), Math.min(Math.max(l.ax, l.bx), b[0])), b[1] - Math.max(Math.min(l.az, l.bz), Math.min(Math.max(l.az, l.bz), b[1]))) < 0.9));
  // nor along the middle of a stair, a bridge or a bough: it is there to run up, and a box you cannot see on it is an invisible wall
  const runs = (waysOf(d)?.lines || []).filter(({ way }) => way.k !== 'deck');
  L.boxes = L.boxes.filter((b) => !runs.some(({ line }) => line.some((q) => b[4] < q.h + 1.4 && b[5] > q.h + 0.3 && Math.hypot(Math.max(0, Math.abs((q.x + 0.5) * 2 - b[0]) - b[2]), (q.y + 0.5) * 2 - b[1]) < 0.8)));
  settle(() => L.boxes.map((b) => ({ x: b[0], z: b[1], b })), (r, on) => { if (on) { r.i = L.boxes.indexOf(r.b); L.boxes.splice(r.i, 1); } else L.boxes.splice(r.i, 0, r.b); });
  delete L.any; d = make(); L.key = levelKey(d); d = make(); return { zone, L, left: cutOff(dg, d, open).groups.map((g) => g.length), bad: auditZone({ ...env, scatter }, d, zone, (x, z, h) => wayHeight(d, x, z, h) ?? h).bad.length };
}
if (!isMainThread && workerData?.levelSolids) parentPort.postMessage(await work(workerData.levelSolids));
else if (isMainThread && import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { dg } = await loadAudit(), zones = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(dg.ZONE_DEFS), out = process.argv.length > 2 ? { ...LEVEL_SOLIDS } : {}, q = [...zones];
  await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) { const z = q.shift(); await new Promise((done) => { const w = new Worker(new URL(import.meta.url), { workerData: { levelSolids: z }, stderr: true }); w.on('message', (r) => { if (r.L.drop.length || r.L.boxes.length) out[z] = r.L; else delete out[z]; console.log(z, 'dropped', r.L.drop.length, 'boxes', r.L.boxes.length, 'still cut off', r.left.join() || 0, 'still inside', r.bad); }); w.on('error', (e) => { console.log(z, 'skipped:', e.message); done(); }); w.on('exit', done); }); } }));
  fs.writeFileSync('shared/levelsolids.js', `// GENERATED by scripts/level-solids.mjs: do not edit by hand.
// drop: scatter ids left out, or they would close a way. boxes: [middle x, middle z, half width, half depth, floor, top].
export const LEVEL_SOLIDS = {
${Object.keys(out).sort().map((z) => `  ${z}: ${JSON.stringify(out[z])},`).join('\n')}
};
`);
}
