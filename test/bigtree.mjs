// THE BIG TREE, ONE EDITOR PIECE (tree world v2, step 3; tree-world F18 and F17; editor-e2e P9).
//
// The only big oak a creator could place was the Drey's Great Oak set-piece: render-only, one size,
// no collision, no climb, no branches. shared/leveledit.js addCanopyTree now plants a whole tree: a
// `pois.canopyTrees` record (the bole, its decorative limbs and its crown, drawn by decor.js), a bark
// footprint painted by generateDrey's corner rule (solid and climbable), and a crown of walkable
// boughs (bridgeStyle 255, drawn by world.js boughLayout) at one or two heights. This file proves:
//
//   1. THE CELLS: the footprint is exactly the corner rule, solid and climbable to the crown; every
//      bough is a straight run of 2 to 7 cells leaving the bark, arching as generateDrey's limbs do,
//      inside the walker's step, and no two boughs touch.
//   2. IT READS AS ONE TREE: the client's own decor and bough passes draw one canopy tree on that
//      footprint (no second, thinner climb tree inside it) and every bough ROOTED in its bole, with
//      a taper and a tuft, at every size, crown count and height the piece allows.
//   3. IT IS A CANOPY YOU CAN EXPLORE: the save gate's ground squirrel reaches the top of every bough
//      (and the walker reaches none of them: a tree, not a staircase).
//   4. IT IS ONE PIECE: removing it gives the lawn back byte for byte; moving and reshaping it keep it
//      whole, a refused move or reshape changes nothing, it pastes as a tree, and it round-trips the
//      level format.
//   5. THE EDITOR offers it and plans it before it pushes an undo step.
//
// Run: node test/bigtree.mjs
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

import fs from 'node:fs';

const world = await import('../public/js/world.js');
const decor = await import('../public/js/decor.js');
const D = await import('../shared/dungeon.js');
const E = await import('../shared/leveledit.js');
const R = await import('../shared/reachability.js');
const { serializeDungeon, deserializeDungeon } = await import('../shared/levelformat.js');

let passed = 0;
let failed = 0;
const check = (cond, label) => { if (cond) passed++; else { failed++; console.log(`  ✗ FAIL: ${label}`); } };

const N = 44;
const lawn = () => ({
  W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1),
  spawn: { tx: 3, ty: 3 }, exits: [{ tx: 40, ty: 40, to: 'drey', label: 'home' }], pois: {}, rooms: [], props: [],
});
const I = (x, y) => y * N + x;
const cornerDist = (dx, dy) => Math.hypot(Math.max(0, Math.abs(dx) - 0.5), Math.max(0, Math.abs(dy) - 0.5));
const COMBOS = [];
for (const size of ['oak', 'great']) for (const crowns of [1, 2]) for (const h of [E.CANOPY_TREE_SIZES[size].hMin, E.CANOPY_TREE_SIZES[size].h, E.CANOPY_TREE_H_MAX]) COMBOS.push({ size, crowns, h });

// ---------------------------------------------------------------------------------------------
console.log('1. the cells: a corner-rule footprint of climbable bark, and a crown of boughs');
for (const { size, crowns, h } of COMBOS) {
  const d = lawn();
  const res = E.addCanopyTree(d, 21, 21, { size, crowns, h });
  const tag = `${size} h${h} ${crowns} crown${crowns > 1 ? 's' : ''}`;
  if (res.error) { check(false, `${tag}: planted (${res.error})`); continue; }
  const rec = d.pois.canopyTrees[res.i];
  const S = E.CANOPY_TREE_SIZES[size];
  check(rec.r === S.r && rec.h === h && rec.tx === 21 && rec.ty === 21, `${tag}: the record says what decor.js draws (r ${rec.r}, h ${rec.h})`);
  // The footprint is EXACTLY the corner rule, solid, and climbable.
  let footOk = true;
  for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
    const inside = cornerDist(dx, dy) <= S.r + 0.15;
    const x = 21 + dx, y = 21 + dy;
    if (inside !== D.isClimbable(d, x, y) || (inside && D.isFloor(d, x, y))) footOk = false;
  }
  check(footOk, `${tag}: bark exactly where a body corner could reach the bole, and none of it walkable`);
  const type = d.tileTypes.find((t) => t.id === rec.bark);
  const limbs = res.plan.limbs;
  check(!!type && type.climbable && type.climbTop === rec.climbTop && rec.climbTop === Math.max(...limbs.map((l) => l.H)),
    `${tag}: the bark climbs to the crown's highest bough (${rec.climbTop})`);
  check(JSON.stringify([...new Set(limbs.map((l) => l.H))].sort((a, b) => a - b)) === JSON.stringify(E.canopyCrownHeights(h, crowns, size)) && new Set(limbs.map((l) => l.H)).size === crowns,
    `${tag}: boughs at exactly ${crowns} height${crowns > 1 ? 's' : ''} (${[...new Set(limbs.map((l) => l.H))].join(', ')})`);
  check(limbs.length === S.limbs, `${tag}: ${S.limbs} boughs on open ground (got ${limbs.length})`);
  let shapeOk = true, rootOk = true, apartOk = true;
  const owner = new Map();
  limbs.forEach((l, k) => l.cells.forEach(([x, y]) => owner.set(x + ',' + y, k)));
  for (const [k, l] of limbs.entries()) {
    if (l.n < 2 || l.n > 7) shapeOk = false;
    for (let i = 0; i < l.n; i++) {
      const [x, y, hh] = l.cells[i];
      if (d.bridges[I(x, y)] !== hh || d.bridgeStyle[I(x, y)] !== world.BOUGH_STYLE || !D.isFloor(d, x, y)) shapeOk = false;
      if (i && (x - l.cells[i - 1][0] !== l.dx || y - l.cells[i - 1][1] !== l.dy)) shapeOk = false;   // a straight run
      if (i && Math.abs(hh - l.cells[i - 1][2]) > world.BOUGH_SLOPE_MAX + 1e-9) shapeOk = false;    // inside the slope rule
      for (let ay = -1; ay <= 1; ay++) for (let ax = -1; ax <= 1; ax++) { const o = owner.get(`${x + ax},${y + ay}`); if (o !== undefined && o !== k) apartOk = false; }
    }
    const [bx, by] = l.cells[0];
    if (!D.isClimbable(d, bx - l.dx, by - l.dy)) rootOk = false;                                    // it leaves the bark
    const col = D.climbColumnAt(d, bx - l.dx, by - l.dy);
    if (!col || col.top !== rec.climbTop) rootOk = false;
  }
  check(shapeOk, `${tag}: every bough is a straight run of 2 to 7 bough cells over open ground, arching inside the slope rule`);
  check(rootOk, `${tag}: every bough's first cell sits against a bark column that climbs to the crown`);
  check(apartOk, `${tag}: no two boughs touch, so each draws as its own limb and not as a fork`);
}

// ---------------------------------------------------------------------------------------------
console.log('2. it reads as ONE tree: one canopy tree drawn on the bark, every bough rooted in its bole');
// The bole's lean and taper come off a hash of its tile, so every combination is planted at six
// places, and every bough of every one must root.
const SPOTS = [[21, 21], [20, 22], [23, 19], [15, 25], [25, 15], [18, 24], [12, 12], [30, 30], [13, 29], [29, 13], [22, 16], [16, 22]];
for (const { size, crowns, h } of COMBOS) for (const [tx, ty] of SPOTS) {
  const d = lawn();
  const res = E.addCanopyTree(d, tx, ty, { size, crowns, h });
  if (res.error) { check(false, `${size} h${h} ${crowns}c at ${tx},${ty}: planted (${res.error})`); continue; }
  const tag = `${size} h${h} ${crowns}c at ${tx},${ty}`;
  const recs = decor.extractDecor(d, 'm-bigtree');
  const canopy = recs.filter((r) => r.type === 'canopyTree');
  check(canopy.length === 1 && canopy[0].tx === tx && canopy[0].ty === ty && canopy[0].h === h,
    `${tag}: the decor pass draws one canopy tree, h ${h}, on its footprint`);
  check(!recs.some((r) => r.type === 'climbTree'), `${tag}: and no second, thinner climb tree inside it`);
  const plan = decor.climbBodyPlan(d, 'm-bigtree');
  check(plan.length >= 1 && plan.every((p) => p.by === 'canopyTree'), `${tag}: the bark's body is the canopy tree (${plan.map((p) => p.by).join(',')})`);
  const tiles = [];
  for (let i = 0; i < N * N; i++) if (d.bridgeStyle[i] === world.BOUGH_STYLE) tiles.push([i % N, (i / N) | 0, d.bridges[i]]);
  const lay = world.boughLayout(d, tiles);
  const rooted = lay.runs.filter((r) => r.rooted && r.root.kind === 'canopyTree');
  const worst = Math.max(...lay.runs.map((r) => r.gap));
  check(lay.runs.length === res.plan.limbs.length && rooted.length === lay.runs.length,
    `${tag}: every one of ${res.plan.limbs.length} boughs draws as a limb ROOTED in the bole (worst gap ${worst.toFixed(2)} of ${world.BOUGH_ATTACH_MAX})`);
  const rec = decor.extractDecor(d, 'm-bigtree').find((r) => r.type === 'canopyTree');
  const leaves = rec ? decor.canopyBoughLeaves(rec) : [];
  check(lay.tufts.length === 0 && rec && rec.limbs && rec.limbs.length === res.plan.limbs.length && leaves.length >= res.plan.limbs.length,
    `${tag}: each ends inside a leaf mass of its own tree (${leaves.length} masses over ${res.plan.limbs.length} boughs, no stray tufts)`);
}

// ---------------------------------------------------------------------------------------------
console.log('3. a canopy you can explore: the ground squirrel reaches every bough; the walker none');
for (const { size, crowns, h } of COMBOS) {
  const d = lawn();
  const res = E.addCanopyTree(d, 21, 21, { size, crowns, h });
  if (res.error) continue;
  const tag = `${size} h${h} ${crowns}c`;
  const g = R.checkZoneReachable(d, { moves: 'ground' });
  const w = R.checkZoneReachable(d);
  let reached = 0, walked = 0, total = 0;
  for (const l of res.plan.limbs) for (const [x, y, hh] of l.cells) {
    total++;
    if ([...(g.states.get(`${x},${y}`) || [])].some((v) => Math.abs(v - hh) < 0.02)) reached++;
    if ([...(w.states.get(`${x},${y}`) || [])].some((v) => Math.abs(v - hh) < 0.02)) walked++;
  }
  check(g.ok && reached === total, `${tag}: the save gate passes and a ground squirrel stands on all ${total} bough cells (${reached}; climbs ${g.byVerb.climb}, jumps ${g.byVerb.jump})`);
  check(!w.ok && walked === 0, `${tag}: the walker alone reaches none of them: the crown is climbed, not walked up to`);
}

// ---------------------------------------------------------------------------------------------
console.log('4. one piece: removed, moved, reshaped, refused, pasted and saved as a whole');
{
  const d = lawn();
  const before = JSON.stringify(serializeDungeon(d));
  const a = E.addCanopyTree(d, 21, 21, { size: 'great', crowns: 2 });
  const b = E.addCanopyTree(d, 10, 30, { size: 'great', crowns: 2 });
  check(!a.error && !b.error && d.tileTypes.length === 1, 'two great oaks of one height share ONE bark type in the palette');
  E.removeCanopyTree(d, 1);
  E.removeCanopyTree(d, 0);
  const after = serializeDungeon(d);
  delete after.pois.canopyTrees; // the emptied list
  check(JSON.stringify(after) === before || JSON.stringify({ ...after, bridgeStyle: undefined }) === JSON.stringify({ ...JSON.parse(before), bridgeStyle: undefined }),
    'removing both gives the lawn back: no bark, no boughs, no stray bark type');
  check(!d.tileType.some(Boolean) && !d.bridges.some((v) => v >= 0) && !(d.tileTypes || []).length, 'not one bark cell, bough cell or palette entry is left behind');
}
{
  const d = lawn();
  const a = E.addCanopyTree(d, 21, 21, { size: 'oak', crowns: 2, h: 15 });
  const r = E.moveCanopyTree(d, a.i, 22, 21);
  check(!r.error && d.pois.canopyTrees[0].tx === 22, 'moving a tree one tile over its own old footprint works (its own cells count as free)');
  const owned = new Set();
  for (const [x, y] of E.canopyFootprint(22, 21, 1.3)) owned.add(x + ',' + y);
  for (const l of r.plan.limbs) for (const [x, y] of l.cells) owned.add(x + ',' + y);
  let stray = 0;
  for (let i = 0; i < N * N; i++) {
    const k = `${i % N},${(i / N) | 0}`;
    if ((d.tileType[i] || d.bridges[i] >= 0) && !owned.has(k)) stray++;
  }
  check(stray === 0, 'and nothing of the old tree is left where it stood');
  const snap = JSON.stringify(serializeDungeon(d));
  const bad = E.moveCanopyTree(d, 0, 3, 3);
  check(!!bad.error && /spawn|door/.test(bad.error) && JSON.stringify(serializeDungeon(d)) === snap, `a move onto the spawn is refused in words ("${bad.error}") and changes nothing`);
  const edge = E.moveCanopyTree(d, 0, 0, 20);
  check(!!edge.error && /edge/.test(edge.error) && JSON.stringify(serializeDungeon(d)) === snap, 'a move off the edge of the map is refused and changes nothing');
  const tall = E.reshapeCanopyTree(d, 0, { h: 20 });
  check(!tall.error && d.pois.canopyTrees[0].h === 20 && d.pois.canopyTrees[0].climbTop > 6.25, `taller: the crown rises with it (climbs to ${d.pois.canopyTrees[0].climbTop})`);
  const big = E.reshapeCanopyTree(d, 0, { size: 'great', h: 22 });
  check(!big.error && d.pois.canopyTrees[0].r === 2.3 && d.tileType.filter(Boolean).length === E.canopyFootprint(22, 21, 2.3).length, 'an oak becomes a great oak in place, bark and all');
  const one = E.reshapeCanopyTree(d, 0, { crowns: 1 });
  check(!one.error && new Set(one.plan.limbs.map((l) => l.H)).size === 1, 'and two crowns become one');
  // A platform in the way is refused, never painted over.
  const d2 = lawn();
  E.fillDeck(d2, 18, 18, 19, 19, 3);
  const onDeck = E.addCanopyTree(d2, 21, 21, { size: 'great' });
  check(!!onDeck.error && /platform|open ground/.test(onDeck.error) && !d2.tileType, `planting over a platform is refused ("${onDeck.error}")`);
  // The level format keeps it whole.
  const d3 = lawn();
  E.addCanopyTree(d3, 21, 21, { size: 'oak', crowns: 2 });
  const rt = deserializeDungeon(JSON.parse(JSON.stringify(serializeDungeon(d3))));
  check(JSON.stringify(rt.pois.canopyTrees) === JSON.stringify(d3.pois.canopyTrees) && rt.tileTypes[0].oak === 1 && rt.tileTypes[0].climbTop === d3.tileTypes[0].climbTop,
    'it round-trips the level format: the record, its bark type and its climb top');
  // Reachability treats the record as the area anchor it is, never as a stand-here point.
  const pts = R.poiPoints(d3.pois).filter((p) => p.path.startsWith('canopyTrees'));
  check(pts.length === 1 && pts[0].exempt === 'area', 'the save check reads the record as an area anchor, not a place to stand');
  const hs = E.poiHandles(d3).filter((h) => h.path === 'canopyTrees');
  check(hs.length === 1 && hs[0].kind === 'tree', 'and the editor gets one handle for it, a tree handle');
}

// ---------------------------------------------------------------------------------------------
console.log('5. the editor offers it, plans it first, and moves, deletes and pastes it as a tree');
{
  const ed = fs.readFileSync(new URL('../public/js/editor.js', import.meta.url), 'utf8');
  check(/\{ id: 'canopyTrees', label: '🌳 Big oak \(climbable, with a crown\)'/.test(ed), 'Village pieces lists "🌳 Big oak (climbable, with a crown)"');
  check(/const plan = canopyTreePlan\(d, tx, ty, opts\);\s*if \(plan\.error\) \{ ctx\.toast\(`🌳 No room for the tree here: \$\{plan\.error\}\.`\); return; \}\s*pushUndo\(\);/.test(ed),
    'placing plans the tree BEFORE the undo step, and a tree that cannot stand says why');
  check(/else if \(it\.path === 'canopyTrees'\) \{[\s\S]{0,200}addCanopyTree\(d, rec\.tx \+ dtx, rec\.ty \+ dty/.test(ed), 'a pasted tree is re-grown as a tree, not a bare record');
  check(/th\.addEventListener\('input', \(\) => \{ const v = Math\.round\(Number\(th\.value\)\);/.test(ed),
    'a typed tree height counts as it is typed (the planting click lands before the field loses focus)');
  const wd = fs.readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  check(!/limbs\.raycast = \(\) => \{\};/.test(wd) && /tufts\.raycast = \(\) => \{\};/.test(wd),
    'a walkable bough is a pick target (a chest placed on a branch lands on the branch); its leaf tuft is not');
  const le = fs.readFileSync(new URL('../shared/leveledit.js', import.meta.url), 'utf8');
  check(/if \(handle\.kind === 'tree'\) \{ return moveCanopyTree\(d, handle\.i, tx, ty\); \}/.test(le) && /if \(handle\.kind === 'tree'\) \{ removeCanopyTree\(d, handle\.i\); return; \}/.test(le),
    'the Move tool and Del act on the whole tree through its handle');
}

console.log(failed ? `\nBIGTREE FAIL (${failed} failed, ${passed} passed)` : `\nBIGTREE PASS (${passed})`);
process.exit(failed ? 1 : 0);
