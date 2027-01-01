// THE BOUGHMARKET'S STALLS: solid, each with its counter in reach, and none of them on top of anybody.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const { generateZone, isFloor: isWalkableTile } = await import("../shared/dungeon.js");
const { extractDecor, DECOR_BUILDERS } = await import('../public/js/decor.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const F = { s: [0, 1], n: [0, -1], e: [1, 0], w: [-1, 0] };
for (const seed of [1, 7, 810502026]) {
  const d = generateZone('boughmarket', seed), st = d.pois.market.stalls;
  const cells = st.map((s) => [0, 1].map((k) => (F[s.face][0] ? [s.tx, s.ty + k] : [s.tx + k, s.ty])));
  const all = new Set(cells.flat().map((c) => c.join()));
  ok(all.size === st.length * 2, `seed ${seed}: ${st.length} stalls, none on another`);
  ok(cells.flat().every(([x, y]) => !isWalkableTile(d, x, y)), 'every stall is solid');
  const seen = new Set([d.spawn.tx + ',' + d.spawn.ty]), q = [[d.spawn.tx, d.spawn.ty]];
  while (q.length) { const [x, y] = q.pop(); for (const [a, b] of Object.values(F)) { const n = [x + a, y + b], k = n.join(); if (seen.has(k) || !isWalkableTile(d, ...n) || Math.abs(d.heights[n[1] * d.W + n[0]] - d.heights[y * d.W + x]) > 0.75) continue; seen.add(k); q.push(n); } }
  ok(st.every((s, i) => cells[i].every(([x, y]) => seen.has([x + F[s.face][0], y + F[s.face][1]].join()))), 'you can walk up to every counter from the gate');
  ok(cells.flat().every(([x, y]) => !d.heights[y * d.W + x]), 'every stall stands on the flat deck');
  const people = [...Object.values(d.pois.npcs), ...Object.values(d.pois.stations), d.spawn, ...d.exits];
  ok(people.every((p) => cells.flat().every(([x, y]) => Math.hypot(p.tx - x, p.ty - y) >= 1.4)), 'nobody, no station and no door is inside or against one');
}
const { crowdPlan, openCrowd, tickCrowd, closeCrowd } = await import('../public/js/crowd.js');
const { createSquirrel, applyNpcProps } = await import('../public/js/actors.js');
const { Scene } = await import('three');
{ // the real rigs, opened, ticked and closed
  const d = generateZone('boughmarket', 7), sc = new Scene(), me = { x: 0, y: 0, z: 0 }; let animated = 0;
  const n = openCrowd(d, sc, createSquirrel, applyNpcProps), first = crowdPlan(d)[0]; me.x = first.x; me.z = first.z + 2;
  for (let i = 0; i < 200; i++) tickCrowd(1 / 30, me, () => { animated++; }, {});
  const shown = sc.children.filter((c) => c.visible), full = shown.filter((c) => !c.isMesh).length, far = shown.filter((c) => c.isMesh).length;
  ok(sc.children.length === n * 2 && full > 0 && far > 0 && full < n * 0.6 && animated > 0, `of ${n}, ${full} near ones are full rigs and ${far} far ones are a single mesh`);
  closeCrowd(); ok(sc.children.length === 0, 'and they all leave with the zone');
}
for (const seed of [1, 7, 810502026]) {
  const d = generateZone('boughmarket', seed), c = crowdPlan(d), n = (k) => c.filter((p) => p.kind === k).length;
  ok(n('keeper') === d.pois.market.stalls.length && n('shopper') >= 6 && n('friend') >= 4 && n('stroller') >= 2, `seed ${seed}: a crowd of ${c.length}: ${n('keeper')} keepers, ${n('shopper')} shoppers, ${n('friend')} friends, ${n('stroller')} strollers`);
  ok(c.every((p, i) => c.every((q, j) => j <= i || p.kind === 'stroller' || q.kind === 'stroller' || Math.hypot(p.x - q.x, p.z - q.z) > 0.9)), 'nobody stands inside anybody');
}
ok(crowdPlan(generateZone('meadow', 7)).length === 0, 'no crowd where there is no market');
const d = generateZone('boughmarket', 7), row = extractDecor(d, 'boughmarket').filter((r) => r.type === 'marketRow');
ok(row.length === 1, 'the market is one piece of scenery');
const g = DECOR_BUILDERS.marketRow(row[0]); let tris = 0, meshes = 0;
g.traverse((m) => { if (m.isMesh) { meshes++; const p = m.geometry.attributes.position; tris += p.count / 3; for (let i = 0; i < p.count * 3; i++) if (!Number.isFinite(p.array[i])) { fail++; console.log('  ✗ FAIL: a broken corner'); break; } } });
ok(meshes === 3 && tris < 80000, `drawn in ${meshes} meshes, ${Math.round(tris)} triangles`);
console.log(`${fail ? '✗' : '✓'} market: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
