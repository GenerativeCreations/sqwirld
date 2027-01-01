// WHICH DRAW MAKES THE BEST SECOND STOREY (shared/terraces.js `pick`). For each zone, hundreds of layouts of its trees and
// terraces, scored: as many terraces as asked for, joined by bridges, none tiny, each with a heap of leaves to jump down to
// and a tree not far from where you arrive. Prints the best few; put the winner in TERRACES by hand.
//   node scripts/terrace-pick.mjs [tries] [zone…]
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
const D = await import('../shared/dungeon.js'), { TERRACES, TUNE } = await import('../shared/terraces.js');
const SEED = 810502026;
export function score(d, high) {
  const T = d.pois.terraces || [], id = d.id;
  if (!T.length) return -1;
  const planks = d.pois.highPlanks || [], seen = new Set(planks); let spans = 0;      // planks in one piece are one bridge
  for (const s of planks) { if (!seen.delete(s)) continue; spans++; const q = [s]; while (q.length) { const i = q.pop(); for (const j of [i + 1, i - 1, i + d.W, i - d.W]) if (seen.delete(j)) q.push(j); } }
  const near = Math.min(...(d.pois.canopyTrees || []).filter((t) => t.ups).map((t) => Math.hypot(t.tx - d.spawn.tx, t.ty - d.spawn.ty)));
  return Math.min(T.length, high.count) + 2 * Math.min(spans, high.bridges || 0) + 0.4 * Math.min(1, (d.pois.leafPiles || []).length / T.length) + 0.5 * Math.min(1, Math.min(...T.map((t) => t.n)) / 30) + 0.5 * Math.min(1, 14 / near);
}
if (!isMainThread) {
  const { z, n } = workerData, out = [];
  for (let k = 1; k <= n; k++) { TUNE.pick = k; const d = D.generateZone(z, SEED); out.push([Math.round(score(d, TERRACES[z]) * 100) / 100, k, (d.pois.terraces || []).map((t) => t.n).join('/')]); }
  parentPort.postMessage({ z, top: out.sort((a, b) => b[0] - a[0]).slice(0, 5) });
} else {
  const n = Number(process.argv[2]) || 200, q = process.argv.length > 3 ? process.argv.slice(3) : Object.keys(TERRACES);
  await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) { const z = q.shift(); await new Promise((done, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { z, n } }); w.on('message', ({ top }) => console.log(z, `want ${TERRACES[z].count}+${TERRACES[z].bridges}`, top.map((t) => t.join(' ')).join(' | '))); w.on('error', no); w.on('exit', done); }); } }));
}
