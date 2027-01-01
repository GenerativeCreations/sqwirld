// TREE COLLISION AUDIT — which drawn trees can a squirrel stand inside or walk through?
//
// The owner, playing: "lots of trees are missing collision objects so it's almost impossible to
// even get in position to climb." Collision in this game is the shared TILE grid and nothing else:
// the server validates every move with shared/dungeon.js canMoveTo (a 0.45 body half-width whose
// four corners must each land on a tile with a walkable layer), and a tree mesh has no collision
// of its own. So a walk-through tree is a trunk drawn over tiles that stay walkable, and this
// script finds every one of them.
//
// WHAT COUNTS AS "EVERY TREE THE CLIENT DRAWS". Five sources, each read through the client's own
// code rather than re-stated here, so the audit cannot drift from the renderer:
//   1. decor records     public/js/decor.js extractDecor (or a baked `dungeon.decor`), exactly as
//                        world.js buildZoneMeshes reads them: greatTree, groveTree, framingTree,
//                        climbTree (and canopyTree when that lane lands).
//   2. generator props   `dungeon.props` of a tree kind (tree, pine, sapling, snag), placed by the
//                        shared generators and drawn by props.js buildProp at the tile centre.
//   3. zone dressing     decor.js extractDressing, called with the same ctx world.js hands it
//                        (groundPatch, the pond footprint, trailTiles): sapling, snag, and the
//                        Warren's lmBrood landmark, which stands on two leaning trunks.
//   4. instanced passes  world.js draws two tree passes inline (the Drey's deck-corner trees and
//                        the Bramblewood's cave-edge thicket). Their positions exist only inside
//                        buildZoneMeshes, so the audit BUILDS the zone headless and reads the
//                        instance matrices back out of the scene it returns.
//   5. the great bole    world.js's buttressed trunk (the Drey's Great Oak, the Elderwood and the
//                        Bough Market's world tree), read from the real bole mesh's vertices.
// Trunk footprints are measured off the built geometry too: every near-vertical CylinderGeometry
// that rises from the object's foot is a trunk, and its bottom radius times its world scale is the
// footprint. Stumps and fallen logs are not trees (both under 1.1 units tall) and are not counted.
//
// WHAT COUNTS AS "WALKABLE". For each trunk the audit samples body centres on a fine lattice
// around it. A body at centre P on layer h is STANDABLE when h is a walkable layer of P's tile and
// each of the four body corners lands on a tile with any walkable layer: canMoveTo's rule for a
// player (allowDrop = true). It OVERLAPS the trunk when the trunk spans that height and the body
// square intersects the trunk's footprint. Two numbers come out:
//   inside  a standable body centre lies inside the trunk footprint (you stand inside the tree)
//   pen     the deepest the footprint reaches into a standable body square, in world units
// and a trunk is WALK-THROUGH when `inside` or when pen > CLIP_TOL. The tolerance exists because
// tiles are 2 units square and trunks are round: a trunk a hair wider than its tile, standing on a
// blocked tile, still grazes a body pressed against that tile's edge, and blocking the next tile
// over would put an invisible wall a tile out from the bark, which is the worse defect.
// `reached` repeats both tests on tiles the reachability BFS actually reaches from the spawn.
//
//   node scripts/tree-collision-audit.mjs                 # every zone, text table
//   node scripts/tree-collision-audit.mjs --zones glade   # a subset
//   node scripts/tree-collision-audit.mjs --md FILE       # also write the markdown tables
//   node scripts/tree-collision-audit.mjs --list glade    # every tree in a zone, one per line
//
// Run from the repo root (the resolver hook maps `three` and `/shared/...` against the cwd).

import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');

export const SEED = 810502026;   // server/index.js: the production WORLD_SEED default, and the bake seed
export const BODY_R = 0.45;      // canMoveTo's body half-width (shared/dungeon.js)
export const BODY_H = 1.0;       // a squirrel is about a unit tall: a trunk must span [h, h + BODY_H) to touch it
export const CLIP_TOL = 0.25;    // world units of graze allowed where a round trunk meets a square tile

export const TREE_PROP_KINDS = new Set(['tree', 'pine', 'sapling', 'snag']);
export const TREE_LANDMARK_KINDS = new Set(['lmBrood']);
export const TREE_DECOR_TYPES = new Set(['greatTree', 'groveTree', 'framingTree', 'climbTree', 'canopyTree']);
// world.js's inline instanced tree passes, named by their trunk material. A pass the table does not
// know still gets audited, under `instancedTree:<hex>`, so a new one cannot hide.
const INSTANCED_NAMES = { 0x5a4028: 'deckCornerTree', 0x3a2c1c: 'thicketTree' };

// ── loading ────────────────────────────────────────────────────────────────────────────────
let loaded = null;
export async function loadAudit() {
  if (loaded) return loaded;
  if (process.cwd() !== ROOT) process.chdir(ROOT);
  if (!globalThis.__treeAuditHook) {
    register(new URL('../test/_threehook.mjs', import.meta.url).href, import.meta.url);
    globalThis.__treeAuditHook = true;
  }
  if (!globalThis.localStorage) globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  // file:// URLs, not bare absolute paths: the hook reads any specifier starting with `/` as a
  // browser root-absolute import and would prefix the repo root a second time.
  const at = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
  const THREE = await import(at('public/vendor/three/three.module.js'));
  const dg = await import(at('shared/dungeon.js'));
  const reach = await import(at('shared/reachability.js'));
  const world = await import(at('public/js/world.js'));
  const decor = await import(at('public/js/decor.js'));
  const props = await import(at('public/js/props.js'));
  loaded = { scatterOf: (await import(at('shared/dressing.js'))).scatterOf, THREE, dg, reach, world, decor, props };
  return loaded;
}

// The committed baked levels, registered exactly as server/levels.js loadBakedLevels does.
export function registerCommittedLevels(dg) {
  const dir = path.join(ROOT, 'shared', 'levels');
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    dg.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  }
}

// ── trunk measurement ──────────────────────────────────────────────────────────────────────
function trunksOfObject(env, obj) {
  const { THREE } = env;
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const foot = box.min.y;
  const out = [];
  const s = new THREE.Vector3(), q = new THREE.Quaternion(), p = new THREE.Vector3();
  obj.traverse((m) => {
    if (!m.isMesh || m.isInstancedMesh) return;
    const g = m.geometry;
    // a modelled trunk (propkit.js `trunks`) is no cylinder, so it says where it stands and how thick it is
    for (const t of (g && g.userData.trunks) || []) {
      const bot = new THREE.Vector3(...t.foot).applyMatrix4(m.matrixWorld), top = new THREE.Vector3(...t.top).applyMatrix4(m.matrixWorld);
      m.matrixWorld.decompose(p, q, s);
      const rs = Math.max(Math.abs(s.x), Math.abs(s.z));
      out.push({ x: bot.x, z: bot.z, r: t.r * rs, rTop: t.rTop * rs, y0: bot.y, y1: top.y });
    }
    if (!g || g.type !== 'CylinderGeometry') return;
    const { radiusTop, radiusBottom, height } = g.parameters;
    const bot = new THREE.Vector3(0, -height / 2, 0).applyMatrix4(m.matrixWorld);
    const top = new THREE.Vector3(0, height / 2, 0).applyMatrix4(m.matrixWorld);
    const ax = top.clone().sub(bot);
    if (ax.y <= 0 || ax.y / ax.length() < 0.9) return;   // a limb or a strand, not a trunk
    if (bot.y > foot + 0.35) return;                      // a trunk rises from the foot of the tree
    m.matrixWorld.decompose(p, q, s);
    const rs = Math.max(Math.abs(s.x), Math.abs(s.z));
    out.push({ x: bot.x, z: bot.z, r: radiusBottom * rs, rTop: radiusTop * rs, y0: bot.y, y1: top.y });
  });
  return out;
}

// Every tree trunk the client draws in this zone, with its source. Pure in (dungeon, zoneId).
export function treesOf(env, d, zoneId, { built = null } = {}) {
  const { THREE, dg, world, decor, props } = env;
  const out = [];
  const push = (kind, source, id, trunks, extra = {}) => {
    trunks.forEach((t, k) => out.push({ kind, source, id: trunks.length > 1 ? `${id}.${k}` : id, ...t, ...extra }));
  };

  // 1. decor records, read the way world.js buildZoneMeshes reads them
  const decorList = d.decor || decor.extractDecor(d, zoneId);
  for (const rec of decorList) {
    if (!TREE_DECOR_TYPES.has(rec.type)) continue;
    const build = decor.DECOR_BUILDERS[rec.type];
    if (!build) continue;
    const o = build(rec);
    if (Number.isFinite(rec.rot) && rec.rot) continue; // no shipped tree decor is rotated; a rotated one would need world.js's pivot
    push(rec.type, 'decor.js extractDecor', rec.id, trunksOfObject(env, o));
  }

  // 2. generator props (world.js: position at the tile centre, on p.elev or the top surface)
  for (const p of d.props || []) {
    if (!TREE_PROP_KINDS.has(p.kind)) continue;
    const o = props.buildProp(p);
    if (!o) continue;
    const w = dg.tileToWorld(p.tx, p.ty);
    o.position.set(w.x, p.elev != null ? p.elev : dg.topHeightAt(d, p.tx, p.ty), w.z);
    push(p.kind, 'generator prop', p.id, trunksOfObject(env, o), { tx: p.tx, ty: p.ty });
  }

  // 3. zone dressing, with the ctx world.js hands extractDressing
  const pondCells = new Set();
  if (d.pois && d.pois.pond) for (const [px, py] of world.pondFootprint(d, d.pois.pond).tiles) pondCells.add(py * d.W + px);
  const dressing = env.scatterOf(d, zoneId);
  for (const rec of dressing) {
    if (!TREE_PROP_KINDS.has(rec.kind) && !TREE_LANDMARK_KINDS.has(rec.kind)) continue;
    const o = props.buildProp(rec);
    if (!o) continue;
    o.position.set(rec.x, rec.y, rec.z);
    o.rotation.y = rec.rot || 0;
    if (rec.scale && rec.scale !== 1) o.scale.setScalar(rec.scale);
    push(rec.kind, 'decor.js dressing', rec.id, trunksOfObject(env, o), { tx: rec.tx, ty: rec.ty });
  }

  // 4 + 5. the scene world.js actually builds: instanced tree passes and the great bole
  const b = built || buildScene(env, d, zoneId);
  const kids = b.group.children;
  for (let i = 0; i + 1 < kids.length; i++) {
    const tr = kids[i], cn = kids[i + 1];
    if (!tr.isInstancedMesh || !cn.isInstancedMesh) continue;
    if (tr.geometry.type !== 'CylinderGeometry' || cn.geometry.type !== 'IcosahedronGeometry') continue;
    if (tr.count !== cn.count) continue;
    const hex = tr.material.color.getHex();
    const kind = INSTANCED_NAMES[hex] || `instancedTree:${hex.toString(16)}`;
    const { radiusBottom, radiusTop, height } = tr.geometry.parameters;
    const m4 = new THREE.Matrix4(), s = new THREE.Vector3(), q = new THREE.Quaternion(), pp = new THREE.Vector3();
    for (let k = 0; k < tr.count; k++) {
      tr.getMatrixAt(k, m4);
      m4.premultiply(tr.matrixWorld);
      const bot = new THREE.Vector3(0, -height / 2, 0).applyMatrix4(m4);
      const top = new THREE.Vector3(0, height / 2, 0).applyMatrix4(m4);
      m4.decompose(pp, q, s);
      const rs = Math.max(Math.abs(s.x), Math.abs(s.z));
      out.push({ kind, source: 'world.js instanced pass', id: `${kind}#${k}`, x: bot.x, z: bot.z, r: radiusBottom * rs, rTop: radiusTop * rs, y0: bot.y, y1: top.y });
    }
  }
  if (b.boleFade && b.boleFade.mesh) {
    const bole = boleShape(env, b.boleFade);
    out.push({ kind: 'greatBole', source: 'world.js great bole', id: 'bole', x: bole.x, z: bole.z, r: bole.rMax, rTop: bole.rTopMax, y0: bole.y0, y1: bole.y1, radiusAt: bole.radiusAt });
  }
  for (const t of out) {
    if (t.tx === undefined) { const tt = dg.worldToTile(t.x, t.z); t.tx = tt.tx; t.ty = tt.ty; }
  }
  return out;
}

export function buildScene(env, d, zoneId) {
  // world.js draws a canvas label sprite per exit and Node has no canvas; the exits are irrelevant
  // to every tree question (test/decor-village.mjs drops them for the same reason).
  return env.world.buildZoneMeshes({ ...d, exits: [], doorways: d.exits }, zoneId, new env.THREE.Scene());
}

// The bole is not round: its radius is a per-sector profile, swept up the height with a taper.
// Read it back off the real mesh so the audit tests the bark the player sees.
function boleShape(env, bf) {
  const pos = bf.mesh.geometry.attributes.position;
  const S = bf.profile.length;
  const rings = [];
  for (let r = 0; (r + 1) * S <= pos.count; r++) {
    const y = pos.getY(r * S);
    if (Math.abs(pos.getY(r * S + S - 1) - y) > 1e-4) break;
    if (rings.length && y <= rings[rings.length - 1].y) break;
    const rad = new Float32Array(S);
    for (let s = 0; s < S; s++) rad[s] = Math.hypot(pos.getX(r * S + s), pos.getZ(r * S + s));
    rings.push({ y, rad });
  }
  const cx = bf.mesh.position.x, cz = bf.mesh.position.z; // the mesh is positioned at the bole centre
  let rMax = 0, rTopMax = 0;
  for (const v of rings[0].rad) rMax = Math.max(rMax, v);
  for (const v of rings[rings.length - 1].rad) rTopMax = Math.max(rTopMax, v);
  const radiusAt = (theta, y) => {
    let a = theta % (Math.PI * 2); if (a < 0) a += Math.PI * 2;
    const f = a / (Math.PI * 2) * S;
    const s0 = Math.floor(f) % S, s1 = (s0 + 1) % S, u = f - Math.floor(f);
    let k = 0;
    while (k + 1 < rings.length && rings[k + 1].y < y) k++;
    const r0 = rings[k], r1 = rings[Math.min(k + 1, rings.length - 1)];
    const t = r1.y > r0.y ? Math.max(0, Math.min(1, (y - r0.y) / (r1.y - r0.y))) : 0;
    const at = (ring) => ring.rad[s0] * (1 - u) + ring.rad[s1] * u;
    return at(r0) * (1 - t) + at(r1) * t;
  };
  return { x: cx, z: cz, rMax, rTopMax, y0: rings[0].y, y1: rings[rings.length - 1].y, radiusAt };
}

// ── standability ───────────────────────────────────────────────────────────────────────────
export function probeTree(env, d, t, reached) {
  const { dg } = env;
  const R = t.r;
  const reach = R + BODY_R;
  const step = Math.max(0.05, Math.min(0.25, R / 40));
  let inside = false, pen = -Infinity, rInside = false, rPen = -Infinity;
  let worst = null;
  const cornerOk = (x, z) => {
    for (const [ox, oz] of [[-BODY_R, -BODY_R], [BODY_R, -BODY_R], [-BODY_R, BODY_R], [BODY_R, BODY_R]]) {
      const c = dg.worldToTile(x + ox, z + oz);
      if (!dg.layersAt(d, c.tx, c.ty).length) return false;
    }
    return true;
  };
  for (let px = t.x - reach; px <= t.x + reach + 1e-9; px += step) {
    for (let pz = t.z - reach; pz <= t.z + reach + 1e-9; pz += step) {
      const tile = dg.worldToTile(px, pz);
      const layers = dg.layersAt(d, tile.tx, tile.ty);
      if (!layers.length) continue;
      let p, ins;
      if (t.radiusAt) {
        // an irregular footprint: test the body square's centre, corners and edge midpoints
        p = -Infinity; ins = false;
        const hMid = layers[0];
        for (const [ox, oz] of [[0, 0], [-BODY_R, -BODY_R], [BODY_R, -BODY_R], [-BODY_R, BODY_R], [BODY_R, BODY_R], [0, -BODY_R], [0, BODY_R], [-BODY_R, 0], [BODY_R, 0]]) {
          const qx = px + ox - t.x, qz = pz + oz - t.z;
          const dd = Math.hypot(qx, qz);
          const rr = t.radiusAt(Math.atan2(qz, qx), hMid);
          if (rr - dd > p) p = rr - dd;
          if (!ox && !oz && dd < rr) ins = true;
        }
      } else {
        const cxq = Math.max(px - BODY_R, Math.min(t.x, px + BODY_R));
        const czq = Math.max(pz - BODY_R, Math.min(t.z, pz + BODY_R));
        p = R - Math.hypot(t.x - cxq, t.z - czq);
        ins = Math.hypot(px - t.x, pz - t.z) < R;
      }
      if (p <= 0) continue;
      let any = false, anyReached = false;
      for (const h of layers) {
        if (h + BODY_H <= t.y0 || h >= t.y1) continue;         // the trunk is not at this height
        any = true;
        if (reached) {
          const hs = reached.get(`${tile.tx},${tile.ty}`);
          if (hs) for (const rh of hs) if (Math.abs(rh - h) < 0.05) { anyReached = true; break; }
        }
      }
      if (!any || !cornerOk(px, pz)) continue;
      if (p > pen) { pen = p; worst = { x: +px.toFixed(2), z: +pz.toFixed(2), tx: tile.tx, ty: tile.ty }; }
      if (ins) inside = true;
      if (anyReached) { if (p > rPen) rPen = p; if (ins) rInside = true; }
    }
  }
  const walk = inside || pen > CLIP_TOL;
  const walkReached = rInside || rPen > CLIP_TOL;
  return { inside, pen: Number.isFinite(pen) ? pen : 0, walk, reachedInside: rInside, reachedPen: Number.isFinite(rPen) ? rPen : 0, walkReached, worst };
}

// Audit one zone. Returns every tree with its probe, plus a per-kind summary.
export function auditZone(env, d, zoneId, opts = {}) {
  const { reach } = env;
  const r = reach.reachable(d);
  const trees = treesOf(env, d, zoneId, opts);
  for (const t of trees) Object.assign(t, probeTree(env, d, t, r.states));
  const byKind = new Map();
  for (const t of trees) {
    const k = `${t.kind}|${t.source}`;
    if (!byKind.has(k)) byKind.set(k, { kind: t.kind, source: t.source, count: 0, rMin: Infinity, rMax: 0, hMin: Infinity, hMax: 0, inside: 0, walk: 0, walkReached: 0, worstPen: 0 });
    const s = byKind.get(k);
    s.count++;
    s.rMin = Math.min(s.rMin, t.r); s.rMax = Math.max(s.rMax, t.r);
    const hh = t.y1 - Math.max(t.y0, 0);
    s.hMin = Math.min(s.hMin, hh); s.hMax = Math.max(s.hMax, hh);
    if (t.inside) s.inside++;
    if (t.walk) s.walk++;
    if (t.walkReached) s.walkReached++;
    s.worstPen = Math.max(s.worstPen, t.pen);
  }
  const kinds = [...byKind.values()].sort((a, b) => b.walk - a.walk || b.count - a.count);
  const walk = trees.filter((t) => t.walk).length;
  const walkReached = trees.filter((t) => t.walkReached).length;
  return { zoneId, trees, kinds, count: trees.length, walk, walkReached };
}

// ── CLI ────────────────────────────────────────────────────────────────────────────────────
const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '-');
const range = (a, b, n = 2) => (Math.abs(a - b) < 1e-3 ? fmt(a, n) : `${fmt(a, n)}–${fmt(b, n)}`);

export function markdownTables(results) {
  const lines = [];
  lines.push('| Zone | Trees drawn | Walk-through | Of those, reached from spawn |');
  lines.push('|---|---:|---:|---:|');
  for (const z of results) lines.push(`| ${z.zoneId} | ${z.count} | ${z.walk} | ${z.walkReached} |`);
  lines.push('');
  for (const z of results) {
    if (!z.count) continue;
    lines.push(`#### ${z.zoneId}`);
    lines.push('');
    lines.push('| Kind | Source | Count | Trunk radius (u) | Trunk height (u) | Stand inside | Walk-through | Reached | Deepest graze (u) |');
    lines.push('|---|---|---:|---|---|---:|---:|---:|---:|');
    for (const k of z.kinds) {
      lines.push(`| ${k.kind} | ${k.source} | ${k.count} | ${range(k.rMin, k.rMax)} | ${range(k.hMin, k.hMax, 1)} | ${k.inside} | ${k.walk} | ${k.walkReached} | ${fmt(k.worstPen)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const env = await loadAudit();
  registerCommittedLevels(env.dg);
  const seed = Number(opt('--seed')) || SEED;
  const only = opt('--zones') ? opt('--zones').split(',') : null;
  const list = opt('--list');
  const zones = list ? [list] : (only || Object.keys(env.dg.ZONE_DEFS));
  const results = [];
  for (const zoneId of zones) {
    const d = env.dg.generateZone(zoneId, seed);
    const t0 = Date.now();
    const res = auditZone(env, d, zoneId);
    res.ms = Date.now() - t0;
    results.push(res);
    if (list) {
      for (const t of res.trees) {
        console.log(`${t.kind.padEnd(16)} ${t.id.padEnd(22)} tile ${String(t.tx).padStart(3)},${String(t.ty).padEnd(3)} r ${fmt(t.r)} y ${fmt(t.y0, 1)}..${fmt(t.y1, 1)} inside ${t.inside ? 'Y' : '.'} pen ${fmt(t.pen)} walk ${t.walk ? 'WALK' : 'ok  '} reached ${t.walkReached ? 'Y' : '.'}${t.worst ? ` worst@${t.worst.tx},${t.worst.ty}` : ''}`);
      }
    }
  }
  results.sort((a, b) => b.walkReached - a.walkReached || b.walk - a.walk || b.count - a.count);
  console.log(`tree collision audit · seed ${seed} · BODY_R ${BODY_R} · BODY_H ${BODY_H} · CLIP_TOL ${CLIP_TOL}`);
  console.log('zone          trees  walk  reached   kinds (kind: walk/count)');
  for (const z of results) {
    const kinds = z.kinds.map((k) => `${k.kind}: ${k.walk}/${k.count}`).join(', ');
    console.log(`${z.zoneId.padEnd(13)} ${String(z.count).padStart(5)} ${String(z.walk).padStart(5)} ${String(z.walkReached).padStart(8)}   ${kinds}`);
  }
  const total = results.reduce((a, z) => a + z.walk, 0);
  console.log(`total walk-through trunks: ${total} (reached from spawn: ${results.reduce((a, z) => a + z.walkReached, 0)}) across ${results.length} zones`);
  if (opt('--md')) fs.writeFileSync(opt('--md'), markdownTables(results) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
