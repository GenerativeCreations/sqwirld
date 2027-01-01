
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAudit, registerCommittedLevels, treesOf, buildScene, SEED } from './tree-collision-audit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const UPPER_MIN = 1.5;      // u above a column's foot that still counts as "up there"
export const SHORTCUT_MIN = 8;     // tile steps a walker needs before a climb counts as a shortcut
export const EXTRA_ZONES = ['depths:1', 'depths:12', 'climb:1', 'climb:12', 'climb:30'];

// ── the walker, from any start ─────────────────────────────────────────────────────────────
// shared/reachability.js reachable() always starts at the spawn. This is the same BFS (same
// canMoveTo, same resolveHeight, same layer key) from an arbitrary (tile, layer), with an optional
// height floor, and it records each state's step distance.
function walkFrom(dg, d, starts, minH = -Infinity) {
  const key = (tx, ty, h) => `${tx},${ty},${dg.layerKey(h)}`;
  const dist = new Map();
  const tiles = new Map(); // "tx,ty" -> max h reached there
  let q = [];
  for (const [tx, ty, h] of starts) {
    if (h < minH) continue;
    const k = key(tx, ty, h);
    if (dist.has(k)) continue;
    dist.set(k, 0); q.push([tx, ty, h]);
    const tk = tx + ',' + ty; tiles.set(tk, Math.max(tiles.get(tk) ?? -Infinity, h));
  }
  let step = 0;
  while (q.length) {
    const next = [];
    step++;
    for (const [tx, ty, h] of q) {
      const from = dg.tileToWorld(tx, ty);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
        const to = dg.tileToWorld(nx, ny);
        if (!dg.canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, h)) continue;
        const nh = dg.resolveHeight(d, to.x, to.z, h);
        if (nh == null || nh < minH) continue;
        const k = key(nx, ny, nh);
        if (dist.has(k)) continue;
        dist.set(k, step);
        const tk = nx + ',' + ny; tiles.set(tk, Math.max(tiles.get(tk) ?? -Infinity, nh));
        next.push([nx, ny, nh]);
      }
    }
    q = next;
  }
  return { dist, tiles, key };
}

// Every stand-here point in pois, with its path (area anchors included, flagged).
function poiList(pois) {
  const out = [];
  const walk = (node, p, depth) => {
    if (!node || typeof node !== 'object' || depth > 6) return;
    if (Array.isArray(node)) { node.forEach((v, i) => walk(v, `${p}[${i}]`, depth + 1)); return; }
    if (Number.isFinite(node.tx) && Number.isFinite(node.ty)) { out.push({ path: p, tx: node.tx, ty: node.ty, area: Number.isFinite(node.r), climbOnly: node.climbOnly === true }); return; }
    if (Number.isFinite(node.cx) && Number.isFinite(node.cy)) { out.push({ path: p, tx: Math.round(node.cx), ty: Math.round(node.cy), area: true }); return; }
    for (const k of Object.keys(node)) walk(node[k], p ? `${p}.${k}` : k, depth + 1);
  };
  walk(pois || {}, '', 0);
  return out;
}

// The verdict for one column, from the numbers. The first rule that fits wins.
//   nothing      no arrival at all: you climb, look around, slide back down ("a tree I can climb
//                with no canopy to explore", the owner's words, in its purest form)
//   lookout      climb-only and the upper region is under 6 tiles: a perch, left by the drop
//   climb-only   climb-only and bigger: a platform nobody can walk to
//   shortcut     walkable too, and the walker needs SHORTCUT_MIN+ steps from the foot to the same
//                tile: the climb saves the walk
//   redundant    walkable within a few steps of the foot (a stair or ramp right beside the bark)
// Whether the top is worth it is reported beside the verdict, not folded into it: `reward` is true
// when the upper region holds a POI, an exit, or another climb's top-out, and `upper.tiles` says
// how much there is to roam. A terrace zone's "upper region" is often the zone's own next tier
// (the Roothold, the Scarp, the Climb), which is a shortcut onto the walkway, not a canopy; the
// doc reads the stills to say which.
export function classify(c) {
  if (!c.arrivals.length) return 'nothing';
  if (!c.walkReachable) return c.upper.tiles < 6 ? 'lookout' : 'climb-only';
  if (c.walkSteps != null && c.walkSteps >= SHORTCUT_MIN) return 'shortcut';
  return 'redundant';
}

export function auditZoneClimb(env, d, zoneId) {
  const { dg, decor, reach } = env;
  let def = null;
  try { def = dg.zoneDefOf(zoneId); } catch { def = null; }
  const W = d.W, H = d.H;
  // ── surfaces ──
  let floor = 0, walkable = 0, deck = 0, typedSolid = 0, maxH = -Infinity, minH = Infinity;
  const climbCells = {};
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    const i = ty * W + tx;
    if (d.tiles[i]) floor++;
    const L = dg.layersAt(d, tx, ty);
    if (L.length) { walkable++; for (const h of L) { maxH = Math.max(maxH, h); minH = Math.min(minH, h); } }
    if (d.bridges[i] >= 0) deck++;
    const t = dg.tileTypeAt(d, tx, ty);
    if (t && t.climbable) climbCells[t.key] = (climbCells[t.key] || 0) + 1;
    else if (t && t.walkable === false && d.tiles[i]) typedSolid++;
  }
  const spawnH = dg.topHeightAt(d, d.spawn.tx, d.spawn.ty) || 0;
  let above = 0; // walkable tiles whose top layer stands 2.25+ u over the spawn (head height and a step)
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    const L = dg.layersAt(d, tx, ty);
    if (L.length && Math.max(...L) >= spawnH + 2.25) above++;
  }
  const r = reach.reachable(d);
  const footState = (tx, ty, h) => { const hs = r.states.get(`${tx},${ty}`); return !!hs && [...hs].some((v) => Math.abs(v - h) < 0.05); };

  // ── climb columns ──
  const clusters = decor.climbTrunkClusters(d);
  const plan = decor.climbBodyPlan(d, zoneId, clusters);
  const pois = poiList(d.pois);
  const arrivalOf = new Map(); // "tx,ty,h" -> cluster index, to count chains
  const columns = clusters.map((cl, ci) => {
    const kinds = {};
    let base = Infinity, top = -Infinity, authoredTop = null, advertised = 0;
    const arr = new Map();
    for (const [x, y] of cl.cells) {
      const t = dg.tileTypeAt(d, x, y); kinds[t.key] = (kinds[t.key] || 0) + 1;
      if (Number.isFinite(t.climbTop)) authoredTop = t.climbTop;
      const col = dg.climbColumnAt(d, x, y);
      if (!col) continue;
      base = Math.min(base, col.base); top = Math.max(top, col.top);
      if (col.mantle) advertised++;
      const ex = col.mantle || dg.mantleTargetAt(d, x, y, col.top);
      if (ex) {
        const tt = dg.worldToTile(ex.x, ex.z);
        const onDeck = Math.abs(dg.bridgeAt(d, tt.tx, tt.ty) - ex.elev) < 0.05; // stepping onto a deck or limb, not raised ground
        arr.set(`${tt.tx},${tt.ty},${ex.elev.toFixed(2)}`, { tx: tt.tx, ty: tt.ty, h: ex.elev, diag: !col.mantle, onDeck });
      }
    }
    const arrivals = [...arr.values()];
    for (const a of arrivals) arrivalOf.set(`${a.tx},${a.ty},${dg.layerKey(a.h)}`, ci);
    return { i: ci, cells: cl.cells.length, cx: +cl.cx.toFixed(1), cy: +cl.cy.toFixed(1), kinds, base: +base.toFixed(2), top: +top.toFixed(2), rise: +(top - base).toFixed(2), authoredTop, advertised, arrivals, body: plan[ci] ? plan[ci].by : null };
  });
  for (const c of columns) {
    const cl = clusters[c.i];
    const upper = walkFrom(dg, d, c.arrivals.map((a) => [a.tx, a.ty, a.h]), c.base + UPPER_MIN);
    const upTiles = [...upper.tiles.keys()];
    const inUpper = new Set(upTiles);
    let hiH = -Infinity, loH = Infinity;
    for (const v of upper.tiles.values()) { hiH = Math.max(hiH, v); loH = Math.min(loH, v); }
    const near = (tx, ty) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inUpper.has(`${tx + dx},${ty + dy}`)) return true; return false; };
    const upPois = pois.filter((p) => !p.area && near(p.tx, p.ty)).map((p) => p.path + (p.climbOnly ? ' (climbOnly)' : ''));
    const upExits = (d.exits || []).filter((e) => near(e.tx, e.ty)).map((e) => e.to);
    const upProps = (d.props || []).filter((p) => inUpper.has(`${p.tx},${p.ty}`)).map((p) => p.kind);
    // other climbs whose arrival lies inside this upper region
    const others = new Set();
    for (const [k, ci] of arrivalOf) { if (ci === c.i) continue; const [tx, ty, hk] = k.split(','); const h = Number(hk) / dg.LAYER_KEY_SCALE; if (upper.dist.has(`${tx},${ty},${hk}`) || (inUpper.has(`${tx},${ty}`) && Math.abs((upper.tiles.get(`${tx},${ty}`) ?? -99) - h) < 0.6)) others.add(ci); }
    const up = c.upper = { tiles: upTiles.length, hMin: Number.isFinite(loH) ? +loH.toFixed(2) : null, hMax: Number.isFinite(hiH) ? +hiH.toFixed(2) : null, pois: upPois, exits: upExits, props: upProps.length, otherClimbs: others.size };
    c.walkReachable = c.arrivals.some((a) => footState(a.tx, a.ty, a.h));
    // walk steps from the column's foot (a walkable tile beside it at about its base) to the arrival
    const feet = [];
    for (const [x, y] of cl.cells) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      for (const h of dg.layersAt(d, nx, ny)) if (Math.abs(h - c.base) <= dg.STEP_MAX && footState(nx, ny, h)) feet.push([nx, ny, h]);
    }
    c.footReachable = feet.length > 0;
    c.walkSteps = null;
    if (feet.length && c.walkReachable) {
      const w = walkFrom(dg, d, feet);
      let best = Infinity;
      for (const a of c.arrivals) { const s = w.dist.get(w.key(a.tx, a.ty, a.h)); if (s != null) best = Math.min(best, s); }
      c.walkSteps = Number.isFinite(best) ? best : null;
    }
    c.leads = classify(c);
    c.reward = !!(up.pois.length || up.exits.length || up.otherClimbs);
    // WHERE A CLIMB CAN START, and two latch oddities. For every walkable layer beside the column
    // that the server's latchClimb would accept (the column's top more than a step above it):
    //   fromDeck  the layer is a deck or limb (a bridge layer), i.e. a climb that starts up in the
    //             canopy rather than on the ground; none means every climb here starts at the foot
    //   pop       the most the latch lifts a body that grabs from BELOW the column's base
    //             (latchClimb sets p.elev = max(feet, col.base)): a free rise, in world units
    //   chimney   a face with another column 2 to 3 tiles straight out from it, where a wall-jump
    //             kick (2.8 u) can re-latch: the wall-jump's only use
    let fromDeck = false, pop = 0, chimney = false;
    const own = new Set(cl.cells.map(([x, y]) => x + ',' + y));
    for (const [x, y] of cl.cells) {
      const col = dg.climbColumnAt(d, x, y);
      if (!col) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (dg.isClimbable(d, nx, ny)) continue;
        for (const h of dg.layersAt(d, nx, ny)) {
          if (col.top <= h + dg.STEP_MAX) continue;
          if (Math.abs(dg.bridgeAt(d, nx, ny) - h) < 0.05) fromDeck = true;
          if (col.base - h > 0.3) pop = Math.max(pop, col.base - h);
        }
        for (const k of [2, 3]) { const X = x + dx * k, Y = y + dy * k; if (!own.has(X + ',' + Y) && dg.isClimbable(d, X, Y)) { chimney = true; break; } }
      }
    }
    c.fromDeck = fromDeck; c.pop = +pop.toFixed(2); c.chimney = chimney;
  }

  // ── trees ──
  const built = buildScene(env, d, zoneId);
  const trees = treesOf(env, d, zoneId, { built });
  const treeKinds = {};
  for (const t of trees) treeKinds[t.kind] = (treeKinds[t.kind] || 0) + 1;
  const tall = trees.filter((t) => t.y1 - Math.max(0, t.y0) >= 6).length;
  const canopyTrees = (d.pois && d.pois.canopyTrees) || [];
  // How many of the zone's authored canopy trees (the Drey's) carry bark, i.e. can be climbed at all.
  let canopyClimbable = 0;
  for (const t of canopyTrees) {
    let bark = false;
    for (let dy = -3; dy <= 3 && !bark; dy++) for (let dx = -3; dx <= 3 && !bark; dx++) if (Math.hypot(dx, dy) <= t.r + 0.5 && dg.isClimbable(d, t.tx + dx, t.ty + dy)) bark = true;
    if (bark) canopyClimbable++;
  }
  const leadCounts = {};
  for (const c of columns) leadCounts[c.leads] = (leadCounts[c.leads] || 0) + 1;
  return {
    zoneId, name: def ? def.name : zoneId, gen: def ? def.gen : null, level: def ? def.level : null, safe: !!(def && def.safe),
    W, H, floor, walkable, deck, typedSolid, above, spawnH: +spawnH.toFixed(2), hMin: +minH.toFixed(2), hMax: +maxH.toFixed(2),
    climbCells, climbTotal: Object.values(climbCells).reduce((a, b) => a + b, 0),
    columns, leadCounts,
    trees: trees.length, treesTall: tall, treeKinds, canopyTrees: canopyTrees.length, canopyClimbable,
    edge: (() => { const e = env.world.edgeTreatmentFor(zoneId); return e ? [...e.kinds].join('+') : null; })(),
    bodies: plan.reduce((m, p) => { m[p.by] = (m[p.by] || 0) + 1; return m; }, {}),
  };
}

// ── output ─────────────────────────────────────────────────────────────────────────────────
const kv = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ') || '-';

export function markdown(results) {
  const L = [];
  L.push('| zone | grid | walkable tiles | deck tiles | tiles 2.25 u over spawn | trees drawn (6 u+ tall) | edge | climbable cells | columns | where they lead |');
  L.push('|---|---|---:|---:|---:|---|---|---|---:|---|');
  for (const z of results) L.push(`| ${z.zoneId} | ${z.W}x${z.H} | ${z.walkable} | ${z.deck} | ${z.above} | ${z.trees} (${z.treesTall}) | ${z.edge || '-'} | ${kv(z.climbCells)} | ${z.columns.length} | ${kv(z.leadCounts)} |`);
  L.push('');
  for (const z of results) {
    if (!z.columns.length) continue;
    L.push(`#### ${z.zoneId} (${z.name})`);
    L.push('');
    L.push('| # | cells | at (tx,ty) | kind | body | foot to top (u) | arrivals | upper region: tiles, height | what is up there | walk | leads | reward | from a deck | latch pop (u) | chimney |');
    L.push('|---:|---:|---|---|---|---|---|---|---|---|---|---|---|---:|---|');
    for (const c of z.columns) {
      const up = c.upper;
      const shortPois = up.pois.length > 6 ? `${up.pois.length} POIs (${up.pois.slice(0, 4).join(' ')} ...)` : up.pois.join(' ');
      const what = [up.pois.length ? shortPois : '', up.exits.length ? 'exit to ' + up.exits.join(', ') : '', up.otherClimbs ? `${up.otherClimbs} other climbs' tops` : '', up.props ? `${up.props} props` : ''].filter(Boolean).join('; ') || 'nothing';
      const walk = !c.arrivals.length ? '-' : c.walkReachable ? (c.walkSteps != null ? `${c.walkSteps} steps` : 'yes') : 'climb only';
      L.push(`| ${c.i} | ${c.cells} | ${c.cx},${c.cy} | ${kv(c.kinds)} | ${c.body} | ${c.base} to ${c.top}${c.authoredTop != null ? ' (authored)' : ''} | ${c.arrivals.length}${c.arrivals.some((a) => a.diag) ? ' (diag)' : ''}${c.arrivals.some((a) => a.onDeck) ? ' (deck)' : ''} | ${up.tiles}, ${up.hMin ?? '-'}..${up.hMax ?? '-'} | ${what} | ${walk} | ${c.leads} | ${c.reward ? 'yes' : 'no'} | ${c.fromDeck ? 'yes' : 'no'} | ${c.pop || '-'} | ${c.chimney ? 'yes' : 'no'} |`);
    }
    L.push('');
  }
  return L.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const env = await loadAudit();
  registerCommittedLevels(env.dg);
  const zones = opt('--zones') ? opt('--zones').split(',') : [...Object.keys(env.dg.ZONE_DEFS), ...EXTRA_ZONES];
  const results = [];
  for (const z of zones) {
    const d = env.dg.generateZone(z, SEED);
    results.push(auditZoneClimb(env, d, z));
  }
  console.log(`climb audit · seed ${SEED} · UPPER_MIN ${UPPER_MIN} · SHORTCUT_MIN ${SHORTCUT_MIN}`);
  console.log('zone          walk  deck  over  trees(6u+)  climb cells            cols  leads');
  for (const z of results) {
    console.log(`${z.zoneId.padEnd(13)} ${String(z.walkable).padStart(4)} ${String(z.deck).padStart(5)} ${String(z.above).padStart(5)}  ${String(z.trees).padStart(4)} (${String(z.treesTall).padStart(3)})  ${kv(z.climbCells).padEnd(22)} ${String(z.columns.length).padStart(4)}  ${kv(z.leadCounts)}`);
  }
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ seed: SEED, UPPER_MIN, SHORTCUT_MIN, results }, null, 1) + '\n');
  if (opt('--md')) fs.writeFileSync(opt('--md'), markdown(results) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.chdir(ROOT);
  await main();
}
