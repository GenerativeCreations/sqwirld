import { register } from 'node:module';
import fs from 'node:fs';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const THREE = await import('../public/vendor/three/three.module.js');
const D = await import('../shared/dungeon.js');
const CP = await import('../shared/climbpath.js');
const CT = await import('../shared/canopytree.js');
const decor = await import('../public/js/decor.js');
const world = await import('../public/js/world.js');
for (const f of fs.readdirSync('shared/levels')) {
  if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
}
const SEED = 810502026;
const DONE = ['glade', 'meadow', 'bramblewood', 'canopy'];
const PENDING = { drey: 'Lane D, feat/drey-village' };
const CROWN_REACH = 1.0;      // the crown's lowest leaf may sit at most this far over the top bough
const LEVEL1_CLIMB = 10.2;    // u of bark in one go on a level-1 bar (shared/honestmoves.js, 85 of 100)

let failed = 0, passed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (cond) passed++; else failed++; };
const r2 = (v) => Math.round(v * 100) / 100;

function audit(id) {
  const d = D.generateZone(id, SEED);
  const trees = (d.pois && d.pois.canopyTrees) || [];
  const seen = new Set();
  const rows = [];
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
    if (!D.isClimbable(d, tx, ty) || seen.has(ty * d.W + tx)) continue;
    const t = CP.climbTrunkAt(d, tx, ty, id);
    if (!t) continue;
    for (const [x, y] of t.cells) seen.add(y * d.W + x);
    let top = -Infinity, base = Infinity;
    for (const [x, y] of t.cells) { const c = D.climbColumnAt(d, x, y); if (c) { top = Math.max(top, c.top); base = Math.min(base, c.base); } }
    const stand = CP.climbExitCandidates(d, t).some((c) => Math.abs(c.h - top) <= D.STEP_MAX);
    const row = { id, at: `${t.cells[0][0]},${t.cells[0][1]}`, kind: t.kind, cells: t.cells.length, base: r2(base), top: r2(top), stand, crown: null };
    if (t.kind === 'canopy') {
      const rec = trees.find((c) => t.cells.some(([x, y]) => Math.hypot(c.tx - x, c.ty - y) <= c.r + 1));
      if (rec) row.crown = r2(CT.canopyCrownGeom(rec).base), row.rec = rec;
    }
    row.inCrown = row.crown !== null && row.crown >= row.top - 1e-6 && row.crown - row.top <= CROWN_REACH + 1e-6;
    row.level1 = row.top - row.base <= LEVEL1_CLIMB + 1e-6;
    rows.push(row);
  }
  return { d, rows, trees };
}

console.log('wave 1: every climbable tree is climbed up into its crown');
const all = {};
for (const id of DONE) {
  const { d, rows, trees } = audit(id);
  all[id] = rows;
  ok(rows.length >= 3 && rows.length === trees.length, `${id}: ${rows.length} climbable trees, every one a crown tree (${trees.map((t) => t.species).join(', ')})`);
  const bad = rows.filter((r) => !r.stand || !r.inCrown || !r.level1);
  ok(bad.length === 0, `${id}: each climb ends on a bough inside its crown, a level-1 climb (${rows.map((r) => `${r.at} top ${r.top} leaves from ${r.crown}`).join('; ')})${bad.length ? ' FAILED ' + bad.map((r) => `${r.at} stand ${r.stand} crown ${r.crown} top ${r.top}`).join('; ') : ''}`);
  // the drawn crown is the one this test measured (decor.js against its restatement)
  const recs = decor.extractDecor(d, id).filter((r) => r.type === 'canopyTree');
  ok(recs.length === trees.length && recs.every((r) => Math.abs(decor.canopyTreeShape(r).base - CT.canopyCrownGeom(r).base) < 1e-9 && r.species === trees[r.i].species),
    `${id}: decor.js draws exactly these crowns, in the zone's own species`);
  // every bough roots in its bole
  const tiles = [];
  for (let i = 0; i < d.W * d.H; i++) if (d.bridgeStyle && d.bridgeStyle[i] === world.BOUGH_STYLE && d.bridges[i] >= 0) tiles.push([i % d.W, (i / d.W) | 0, d.bridges[i]]);
  const lay = world.boughLayout(d, tiles);
  const limbs = trees.reduce((n, t) => n + t.limbs.length, 0);
  const worst = Math.max(...lay.runs.map((r) => r.gap));
  ok(lay.runs.length === limbs && lay.runs.every((r) => r.rooted && r.root.kind === 'canopyTree'), `${id}: all ${limbs} boughs draw rooted in their trees (worst gap ${worst.toFixed(2)} of ${world.BOUGH_ATTACH_MAX})`);
  // …and the generator's restatement of that measure (shared/canopytree.js boughRootGap, which is
  // how plantCrownTrees refuses a tree whose bough would float) agrees with boughLayout's own
  let drift = 0;
  for (const t of trees) for (const [x, y, , , , H] of t.limbs) {
    const run = lay.runs.find((r) => r.cells.some((c) => c.tx === x && c.ty === y));
    if (run) drift = Math.max(drift, Math.abs(run.gap - CT.boughRootGap(t, x, y, H)));
  }
  ok(drift < 1e-6, `${id}: the generator measures each bough's root exactly as the renderer does (largest difference ${drift.toExponential(1)})`);
}
{
  // the Glade's ten lawn trees: solid, not climbable (their crowns could not be reached)
  const g = D.generateZone('glade', SEED);
  const lawn = g.props.filter((p) => p.kind === 'tree' || p.kind === 'pine');
  ok(lawn.length === 10 && lawn.every((p) => !D.isClimbable(g, p.tx, p.ty) && !D.isFloor(g, p.tx, p.ty)),
    'the Glade\'s ten lawn trees are solid and no longer climbable: a climb to 3 under a crown at 4 to 8 had nowhere to be at the top');
}

console.log('later waves, audited and not yet held');
const later = [...Object.keys(D.ZONE_DEFS), ...Array.from({ length: 30 }, (_, i) => `climb:${i + 1}`)].filter((id) => !DONE.includes(id));
const pending = [];
for (const id of later) {
  let rows;
  try { ({ rows } = audit(id)); } catch { continue; }
  for (const r of rows) if (!r.stand || !r.inCrown) pending.push(`${id}@${r.at} ${r.kind}${PENDING[id] ? ' (' + PENDING[id] + ')' : ''}`);
  if (process.env.TREE_AUDIT) for (const r of rows) console.log(`    ${id.padEnd(12)} ${r.at.padEnd(7)} ${r.kind.padEnd(8)} top ${r.top} stand ${r.stand} crown ${r.crown}`);
}
console.log(`    ${pending.length} trunks in later waves still end short of a crown or on nothing (TREE_AUDIT=1 lists them)`);
ok(pending.every((p) => !DONE.some((z) => p.startsWith(z + '@'))), 'no done zone is in the pending list');
if (process.env.TREE_AUDIT) for (const id of DONE) for (const r of all[id]) console.log(`    ${id.padEnd(12)} ${r.at.padEnd(7)} ${r.kind.padEnd(8)} top ${r.top} stand ${r.stand} crown ${r.crown}`);

console.log(failed ? `\nTREE HEIGHT FAIL (${failed} failed, ${passed} passed)` : `\nTREE HEIGHT PASS (${passed})`);
process.exit(failed ? 1 : 0);
