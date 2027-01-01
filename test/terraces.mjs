import fs from 'node:fs';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const D = await import('../shared/dungeon.js');
const { TERRACES } = await import('../shared/terraces.js');
const R = await import('../shared/reachability.js');
for (const f of fs.readdirSync('shared/levels')) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));

const { extractDecor } = await import('../public/js/decor.js'), dry = [];
let failed = 0, passed = 0, joined = 0, zonesN = 0, heaps = 0, lands = 0;
const ok = (c, m) => { console.log((c ? "  ✓ " : "  ✗ FAIL: ") + m); if (c) passed++; else failed++; return c; };
// every terrace has something on it, most are joined to another, and there is a heap of leaves to jump down into
const holds = (d, t) => [...(d.pois.spawns || []), ...(d.pois.furniture || [])].some((o) => t.cells.includes(o.ty * d.W + o.tx));
const cellsOf = (d) => (d.pois.terraces || []).flatMap((t, k) => t.cells.map((i) => ({ k, i })));
const reached = (d, r, i) =>  [...(r.states.get(`${i % d.W},${(i / d.W) | 0}`) || [])].some((h) => Math.abs(h - d.heights[i]) < 0.6);

for (const id of Object.keys(TERRACES)) {
  const d = D.generateZone(id, 810502026), cells = cellsOf(d), n = (d.pois.terraces || []).length;
  if (!ok(n >= 1 && (d.pois.canopyTrees || []).length >= 1, `${id}: ${n} terraces, ${(d.pois.canopyTrees || []).length} trees`) && !n) continue;
  const empty = d.pois.terraces.filter((t) => !holds(d, t)).length; ok(!empty, `${id}: something waits on every terrace${empty ? ` :: ${empty} bare` : ''}`);
  joined += d.pois.highPlanks ? 1 : 0; zonesN++; heaps += (d.pois.leafPiles || []).length; lands += n;
  const g = R.checkZoneReachable(d, { moves: 'ground' });
  const lost = cells.filter(({ i }) => !reached(d, g, i));
  ok(g.ok && !lost.length, `${id}: every one of its ${cells.length} terrace cells is reached by climbing and jumping${g.ok ? '' : ' :: ' + JSON.stringify(g.failures[0])}${lost.length ? ` :: ${lost.length} not, terrace ${lost[0].k} at ${lost[0].i % d.W},${(lost[0].i / d.W) | 0}` : ''}`);
  // 5. and nothing stands on a branch that leads to one: it is walked from the trunk to the land without a jump
  const shut = [];
  for (const t of d.pois.terraces || []) {
    const q = d.pois.canopyTrees.find((c) => c.id === t.tree), l = q && t.tip && q.limbs.find((b) => b[0] + b[2] * (b[4] - 1) === t.tip[0] && b[1] + b[3] * (b[4] - 1) === t.tip[1]);
    if (!l) continue;
    for (const side of [-0.5, 0, 0.5]) {   // …and a tile and a quarter on, on the land itself, wherever you come off it
    const c = D.tileToWorld(l[0], l[1]); let x = c.x + l[3] * side, z = c.z + l[2] * side, h = l[5];
    for (let s = 0; s < (l[4] - 1) * 8 + 10; s++) { const nx = x + l[2] * 0.25, nz = z + l[3] * 0.25; if (!D.canMoveTo(d, x, z, nx, nz, 0.45, h, false)) { shut.push(`${t.tree} at ${(x / 2).toFixed(1)},${(z / 2).toFixed(1)}`); break; } x = nx; z = nz; h = D.resolveHeight(d, x, z, h) ?? h; }
    }
  }
  ok(!shut.length, `${id}: every branch to a terrace is clear from the trunk to the land${shut.length ? ' :: ' + shut.join('; ') : ''}`);
  // 6. what is there is drawn: furniture nobody can see still stops you, and a heap nobody can see is no way down
  const plan = extractDecor(d, id), drawn = (t) => plan.filter((r) => r.type === t).length;
  ok(drawn('furniture') === (d.pois.furniture || []).length && drawn('leafPile') === (d.pois.leafPiles || []).length, `${id}: all its furniture (${drawn('furniture')}) and heaps of leaves (${drawn('leafPile')}) are drawn`);
  if (!(d.pois.leafPiles || []).length && id !== 'aerie') dry.push(id);   // (the Aerie is walks two and three tiles wide between its pools: a heap has nowhere to lie)
  const bare = D.generateZone(id, 810502026);
  bare.tileTypes = (bare.tileTypes || []).map((t) => (t.climbable ? { ...t, climbable: false } : t));
  for (let i = 0; i < bare.bridges.length; i++) if (bare.bridges[i] >= 0 && bare.bridgeStyle[i] === 255) bare.bridges[i] = -1;
  const b = R.reachable(bare, { moves: 'ground' });
  const cheat = cells.filter(({ i }) => reached(bare, b, i));
  ok(!cheat.length, `${id}: without the trees nobody gets up${cheat.length ? ` :: ${cheat.length} cells reached, terrace ${cheat[0].k} at ${cheat[0].i % d.W},${(cheat[0].i / d.W) | 0}` : ''}`);
  const w = R.checkZoneReachable(d), up = new Set(cells.map((c) => c.i));
  const road = w.failures.filter((f) => f.kind !== 'deck' && f.kind !== 'ramp' && f.kind !== 'floor' && !up.has(f.ty * d.W + f.tx));
  ok(!road.length, `${id}: a walker still reaches every door and marker on the ground${road.length ? ' :: ' + JSON.stringify(road.slice(0, 3)) : ''}`);
}
ok(joined >= 12, `${joined} of ${zonesN} zones have a bridge up there`);
ok(!dry.length, `every zone has a heap to jump into${dry.length ? ' :: none in ' + dry.join(', ') : ''}`);
ok(heaps >= lands * 0.7, `${heaps} heaps of leaves under ${lands} terraces`);
console.log(`\n${failed ? '✗' : '✓'} ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
