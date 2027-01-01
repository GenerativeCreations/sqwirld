
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

import fs from 'node:fs';
const THREE = await import('../public/vendor/three/three.module.js');
const world = await import('../public/js/world.js');
const {
  generateZone, registerBakedLevel, ZONE_DEFS, TILE, tileToWorld, worldToTile,
  hasFloorGeometry, bridgeAt, topHeightAt,
} = await import('../shared/dungeon.js');
const {
  EDGE_TREATMENTS, EDGE_BUDGET, EDGE_FADE, EDGE_BEAM, BOLE_FADE_OPACITY, ELDERWOOD_OPEN_SKY,
  buildEdgeTreatment, edgeRingInfo, edgeTreatmentFor, zonePalette, pondFootprint, updateBoleFade,
} = world;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const SEED = 810502026;

// Baked levels first, exactly as the client registers them (net.js), so the Drey and the
// elderwood tiers are the shipped geometry and not the procedural fallback.
const ZONES = [...Object.keys(ZONE_DEFS).filter((z) => !z.startsWith('depths:')), 'climb:1', 'depths:12'];
for (const z of ZONES) {
  const f = new URL(`../shared/levels/${z}.json`, import.meta.url);
  if (fs.existsSync(f)) registerBakedLevel(z, JSON.parse(fs.readFileSync(f, 'utf8')));
}
const dungeons = new Map(ZONES.map((z) => [z, generateZone(z, SEED)]));
// A fingerprint of everything a level carries (typed arrays by their bytes, the rest as JSON),
// taken BEFORE anything below builds a mesh from it — see section 8.
const { createHash } = await import('node:crypto');
const fingerprint = (d) => {
  const h = createHash('sha256');
  for (const k of Object.keys(d).sort()) {
    const v = d[k];
    h.update(k);
    if (ArrayBuffer.isView(v)) h.update(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
    else h.update(JSON.stringify(v, (_, x) => (ArrayBuffer.isView(x) ? Array.from(x) : x)) || 'undefined');
  }
  return h.digest('hex');
};
const before = new Map(ZONES.map((z) => [z, fingerprint(dungeons.get(z))]));
// buildZoneMeshes draws a canvas label sprite per exit and Node has no canvas (the same trap
// test/decor-village.mjs and test/zonedress.mjs avoid), so the FULL build drops the exits. The
// clearance sweep below builds the edge pass on its own with the exits kept, because the low
// variant around a portal is part of what it checks.
const noPortals = (d) => ({ ...d, exits: [] });
const isVoid = (d, tx, ty) => tx < 0 || ty < 0 || tx >= d.W || ty >= d.H || (!hasFloorGeometry(d, tx, ty) && bridgeAt(d, tx, ty) < 0);
const openSkyZone = (z) => ELDERWOOD_OPEN_SKY.has(z) || String(z).startsWith('climb:');
// buildZoneMeshes' wall rule, restated so this file fails if the renderer's ring ever drifts.
function ringCount(d, z) {
  if (openSkyZone(z)) return 0;
  let n = 0;
  for (let ty = 0; ty < d.H; ty++) {
    for (let tx = 0; tx < d.W; tx++) {
      if (!isVoid(d, tx, ty)) continue;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) for (let dx = -1; dx <= 1 && !touch; dx++) if (hasFloorGeometry(d, tx + dx, ty + dy)) touch = true;
      if (touch) n++;
    }
  }
  return n;
}
const isRing = (d, tx, ty) => {
  if (!isVoid(d, tx, ty) || tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return false;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (hasFloorGeometry(d, tx + dx, ty + dy)) return true;
  return false;
};

// ── 1. THE ASSIGNMENT TABLE ───────────────────────────────────────────────────────────────
console.log('the assignment table (plan section 5, the seven zones approved from renders; the Bramblewood, 2026-12-23; the Boughmarket and the Drey, 2026-12-24):');
{
  const want = {
    firsthollow: { kind: 'hedge', regions: [{ kind: 'roots', minTx: 38 }] },
    meadow: 'hedge', drey: { kind: 'hedge', rim: true }, glade: 'hedge', bramblewood: 'hedge', canopy: 'canopy', boughmarket: 'canopy', elderwood1: 'roots', stonebough: 'strata', scarp: 'strata',
    warren: 'burrow', roots: 'coils', elderwood2: 'heartwood', cellar: 'logs', rotheart: 'fungus', sunlessroot: 'crystal',
    coldmarrow: 'ribs', shadegate: 'ruin', watchthrone: 'ruin', aerie: 'nest', hollowdeep: 'trunks',
  };
  ok(JSON.stringify(EDGE_TREATMENTS) === JSON.stringify(want), `EDGE_TREATMENTS is exactly ${Object.keys(want).join(', ')}`);
  ok(Object.isFrozen(EDGE_TREATMENTS), 'the table is frozen, so a render path cannot edit it at runtime');
  const fh = edgeTreatmentFor('firsthollow');
  ok(fh.kindAt(37, 11) === 'hedge' && fh.kindAt(38, 11) === 'roots' && fh.kindAt(43, 30) === 'roots',
    'the First Hollow is hedge on the lawn and roots from tx 38 east (behind the deck and the trunk)');
  ok(edgeTreatmentFor('drey').kindAt(1, 1) === 'hedge', "the Drey has the hedge its quests send you through");
  ok(edgeTreatmentFor('climb:1') === null && edgeTreatmentFor('depths:12') === null,
    'the climb and the Depths have no row (Lane C rolls those out)');
}

// ── 2. BUDGET + THE WALL RING, EVERY ZONE ─────────────────────────────────────────────────
console.log('\nevery zone: edge-pass budget, and the wall ring only where no treatment is assigned:');
const wallMeshes = (built) => {
  const out = [];
  built.group.traverse((o) => { if (o.isInstancedMesh && o.userData.wallRing) out.push(o); });
  return out;
};
const edgeMeshes = (built) => {
  const out = [];
  built.group.traverse((o) => { if (o.isMesh && o.userData && o.userData.edgeTreatment) out.push(o); });
  return out;
};
const builtByZone = new Map();
{
  const over = [], ringWrong = [], perZone = [];
  for (const z of ZONES) {
    const d = dungeons.get(z);
    const built = world.buildZoneMeshes(noPortals(d), z, new THREE.Scene(), { touch: false });
    builtByZone.set(z, built);
    const walls = wallMeshes(built);
    const edges = edgeMeshes(built);
    const assigned = !!edgeTreatmentFor(z);
    const wallN = walls.reduce((a, m) => a + m.count, 0);
    if (walls.length !== 1) ringWrong.push(`${z}: ${walls.length} wall meshes`);
    // `rim` (the Drey): only the map's outer edge is treated; every ring cell inside the town keeps its block.
    const inside = assigned && edgeTreatmentFor(z).rim ? edgeRingInfo(d).cells.filter((c) => c.enclosed && c.depth === 1 && !world.inOakFoot(d, z, c.tx, c.ty) && !world.underStand(d, z, c.tx, c.ty) && !(d.bridges && d.bridges[c.ty * d.W + c.tx] >= 0)).length : 0;
    if (z === 'drey' && inside < 20) ringWrong.push(`drey: only ${inside} ring cells inside the town`);
    if (assigned && wallN !== inside) ringWrong.push(`${z}: ${wallN} wall blocks under a treatment, want ${inside}`);
    const feet = [];
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) if (isRing(d, tx, ty) && !(d.bridges && d.bridges[ty * d.W + tx] >= 0) && world.inOakFoot(d, z, tx, ty)) feet.push([tx, ty]);
    const earth = new Set((built.group.userData.lawnUnder || []).map(([tx, ty]) => `${tx},${ty}`));
    if (feet.length !== 0) ringWrong.push(`${z}: ${feet.length} oak cells`);
    for (const [tx, ty] of feet) if (!earth.has(`${tx},${ty}`)) ringWrong.push(`${z}: a hole in the oak's foot at ${tx},${ty}`);
    const want = d.pois.hollow ? 0 : ringCount(d, z) - feet.length;   // (inside a tree the wall is the trunk's own wood, treeroom.js)
    if (!assigned && wallN !== want) ringWrong.push(`${z}: ${wallN} wall blocks, want ${want}`);
    if (!assigned && edges.length) ringWrong.push(`${z}: an edge mesh with no assignment`);
    if (assigned && edges.length !== 1) ringWrong.push(`${z}: ${edges.length} edge meshes`);
    for (const touch of [false, true]) {
      const r = buildEdgeTreatment(d, z, zonePalette(z), null, { touch });
      if (!r) continue;
      if (r.stats.meshes > EDGE_BUDGET.meshes || r.stats.triangles > (touch ? EDGE_BUDGET.touch : EDGE_BUDGET.triangles)) over.push(`${z}${touch ? ' (touch)' : ''} ${r.stats.meshes}/${r.stats.triangles}`);
      if (!touch) perZone.push(`${z} ${r.stats.triangles}`);
    }
  }
  ok(over.length === 0, `every zone's edge pass is at most ${EDGE_BUDGET.meshes} meshes and ${EDGE_BUDGET.triangles} triangles (${EDGE_BUDGET.touch} on touch)${over.length ? ' (' + over.join(', ') + ')' : ''}`);
  ok(ringWrong.length === 0, `the wall InstancedMesh is empty on the ${Object.keys(EDGE_TREATMENTS).length} assigned zones and draws exactly the old ring on the other ${ZONES.length - Object.keys(EDGE_TREATMENTS).length}${ringWrong.length ? ' (' + ringWrong.join('; ') + ')' : ''}`);
  console.log(`    triangles, desktop: ${perZone.join(', ')}`);
  // The touch preset thins the expensive back rows (plan section 3). The glade has a forest line.
  const gd = buildEdgeTreatment(dungeons.get('glade'), 'glade', zonePalette('glade'), null, { touch: false }).stats.triangles;
  const gt = buildEdgeTreatment(dungeons.get('glade'), 'glade', zonePalette('glade'), null, { touch: true }).stats.triangles;
  ok(gt < gd * 0.9, `touch thins the glade's forest line (${gd} → ${gt} triangles)`);
  const edge = edgeMeshes(builtByZone.get('canopy'))[0];
  ok(edge.castShadow === true && !builtByZone.get('canopy').bands.includes(edge),
    'the edge mesh casts (the canopy trees\' precedent, plan R3) and is not in `bands`');
}

// Triangles of the edge mesh, flattened: [[ax,ay,az,bx,by,bz,cx,cy,cz], …].
function trisOf(mesh) {
  const p = mesh.geometry.attributes.position.array;
  const out = [];
  for (let i = 0; i < p.length; i += 9) out.push(p.subarray(i, i + 9));
  return out;
}
// Clip a triangle to y >= yc and return the XZ polygon of what is left (Sutherland-Hodgman, one plane).
function clipAbove(t, yc) {
  const pts = [[t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]];
  const out = [];
  for (let i = 0; i < 3; i++) {
    const a = pts[i], b = pts[(i + 1) % 3];
    const ain = a[1] >= yc, bin = b[1] >= yc;
    if (ain) out.push([a[0], a[2]]);
    if (ain !== bin) { const k = (yc - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * k, a[2] + (b[2] - a[2]) * k]); }
  }
  return out;
}
// Distance in plan from point (px,pz) to a polygon (0 when inside).
function planDist(poly, px, pz) {
  if (!poly.length) return Infinity;
  let inside = false, best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
    const ex = xi - xj, ez = zi - zj, len2 = ex * ex + ez * ez;
    const k = len2 > 0 ? Math.max(0, Math.min(1, ((px - xj) * ex + (pz - zj) * ez) / len2)) : 0;
    best = Math.min(best, Math.hypot(px - (xj + ex * k), pz - (zj + ez * k)));
  }
  return inside ? 0 : best;
}

// ── 3. RULE 7 · OPEN-SKY AND CLIMB ZONES KEEP THEIR VOID ──────────────────────────────────
console.log('\nrule 7: nothing at depth 1 or 2 on an open-sky or climb zone:');
{
  let checked = 0;
  const bad = [];
  for (const z of ZONES) {
    if (!openSkyZone(z)) continue;
    const d = dungeons.get(z);
    const r = buildEdgeTreatment(d, z, zonePalette(z), null, {});
    if (!r) continue;
    checked++;
    const info = edgeRingInfo(d);
    let n = 0;
    for (const t of trisOf(r.mesh)) {
      // each vertex, nudged a hair toward the centroid so a face lying exactly on a tile
      // boundary is judged by the side it is actually on
      const cx = (t[0] + t[3] + t[6]) / 3, cz = (t[2] + t[5] + t[8]) / 3;
      for (let v = 0; v < 9; v += 3) {
        const x = t[v] + (cx - t[v]) * 1e-3, zz = t[v + 2] + (cz - t[v + 2]) * 1e-3;
        const { tx, ty } = worldToTile(x, zz);
        if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) continue;
        const dep = info.depth[ty * d.W + tx];
        if (dep === 1 || dep === 2 || (dep === -1 && isVoid(d, tx, ty) && isRing(d, tx, ty))) { n++; break; }
      }
    }
    if (n) bad.push(`${z}: ${n} triangles`);
  }
  ok(checked >= 1, `the rule is exercised (${checked} open-sky zone(s) carry a treatment: the Scarp's strata)`);
  ok(bad.length === 0, `no treatment triangle touches a depth-1 or depth-2 cell${bad.length ? ' (' + bad.join(', ') + ')' : ''}`);
}

// ── 4. ACCEPTANCE 7 · EXITS, THE SPAWN AND EVERY POI STAY CLEAR ───────────────────────────
// The tiles a player must see, collected HERE rather than borrowed from the builder, so a
// builder that stopped looking at some kind of POI would fail this rather than agree with it.
function mustSee(d) {
  const out = [];
  const add = (p, exit = false) => {
    if (!p || typeof p !== 'object') return false;
    const tx = Number.isFinite(p.tx) ? p.tx : p.cx, ty = Number.isFinite(p.ty) ? p.ty : p.cy;
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return false;
    out.push({ tx: Math.round(tx), ty: Math.round(ty), exit, elev: p.elev });
    return true;
  };
  for (const e of d.exits || []) add(e, true);
  add(d.spawn);
  for (const v of Object.values(d.pois || {})) {
    if (Array.isArray(v)) v.forEach((p) => add(p));
    else if (!add(v) && v && typeof v === 'object') Object.values(v).forEach((p) => add(p));
  }
  return out;
}
console.log('\nacceptance 7: no treatment geometry in a 1.5-unit cylinder above an exit, the spawn or a POI near the rim:');
{
  const R = 1.5, LIFT = 0.1;
  let swept = 0;
  const bad = [];
  for (const z of Object.keys(EDGE_TREATMENTS)) {
    const d = dungeons.get(z);
    const r = buildEdgeTreatment(d, z, zonePalette(z), null, {});
    const tris = trisOf(r.mesh);
    for (const p of mustSee(d)) {
      let nearRing = false;
      for (let dy = -2; dy <= 2 && !nearRing; dy++) for (let dx = -2; dx <= 2 && !nearRing; dx++) if (isRing(d, p.tx + dx, p.ty + dy)) nearRing = true;
      if (!nearRing) continue;
      swept++;
      let h = p.elev !== undefined ? p.elev : topHeightAt(d, p.tx, p.ty);
      if (!Number.isFinite(h)) h = 0;
      const { x, z: pz } = tileToWorld(p.tx, p.ty);
      let hits = 0;
      for (const t of tris) {
        if (Math.max(t[1], t[4], t[7]) <= h + LIFT) continue;
        if (Math.min(t[0], t[3], t[6]) > x + R || Math.max(t[0], t[3], t[6]) < x - R) continue;
        if (Math.min(t[2], t[5], t[8]) > pz + R || Math.max(t[2], t[5], t[8]) < pz - R) continue;
        if (planDist(clipAbove(t, h + LIFT), x, pz) < R) hits++;
      }
      if (hits) bad.push(`${z} ${p.exit ? 'exit' : 'tile'} (${p.tx},${p.ty}): ${hits}`);
    }
  }
  ok(swept >= 10, `the sweep reaches the rim (${swept} exits / spawns / POIs within two tiles of a ring cell)`);
  ok(bad.length === 0, `every one of them is clear${bad.length ? ' (' + bad.join('; ') + ')' : ''}`);
}
{
  // ON SCREEN. A tile is covered when a ray from it toward the review camera (main.js camYaw π/4,
  // pitch asin(28/44), orthographic, so one direction) hits a treatment triangle first. Checked
  // at the tile's middle and eight points at the portal ring's radius, just above the ground.
  const yaw = Math.PI / 4, pitch = Math.asin(28 / 44);
  const f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const hit = (o, t) => {
    const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
    const q = [f[1] * e2[2] - f[2] * e2[1], f[2] * e2[0] - f[0] * e2[2], f[0] * e2[1] - f[1] * e2[0]];
    const det = e1[0] * q[0] + e1[1] * q[1] + e1[2] * q[2];
    if (Math.abs(det) < 1e-9) return false;
    const s0 = [o[0] - t[0], o[1] - t[1], o[2] - t[2]];
    const u = (s0[0] * q[0] + s0[1] * q[1] + s0[2] * q[2]) / det;
    if (u < 0 || u > 1) return false;
    const rr = [s0[1] * e1[2] - s0[2] * e1[1], s0[2] * e1[0] - s0[0] * e1[2], s0[0] * e1[1] - s0[1] * e1[0]];
    const v = (f[0] * rr[0] + f[1] * rr[1] + f[2] * rr[2]) / det;
    if (v < 0 || u + v > 1) return false;
    return (e2[0] * rr[0] + e2[1] * rr[1] + e2[2] * rr[2]) / det > 1e-4;
  };
  const covered = (tris, d, p) => {
    const w = tileToWorld(p.tx, p.ty);
    let h = p.elev !== undefined ? p.elev : topHeightAt(d, p.tx, p.ty);
    if (!Number.isFinite(h)) h = 0;
    const pts = [[w.x, h + 0.15, w.z]];
    for (let a = 0; a < 8; a++) pts.push([w.x + Math.cos(a * Math.PI / 4) * 0.8, h + 0.15, w.z + Math.sin(a * Math.PI / 4) * 0.8]);
    return pts.filter((o) => tris.some((t) => hit(o, t))).length;
  };
  const tileOnly = (d) => mustSee(d).filter((p) => !(d.pois && Object.values(d.pois).some((v) => v && v.cx === p.tx && v.cy === p.ty && !Number.isFinite(v.tx))));
  let seen = 0;
  const bad = [];
  for (const z of Object.keys(EDGE_TREATMENTS)) {
    const d = dungeons.get(z);
    const tris = trisOf(buildEdgeTreatment(d, z, zonePalette(z), null, {}).mesh);
    for (const p of tileOnly(d)) { seen++; const n = covered(tris, d, p); if (n) bad.push(`${z} (${p.tx},${p.ty}) ${n}/9`); }
  }
  ok(bad.length === 0, `no treatment triangle covers any of the ${seen} exits, spawns and POIs on screen from the review camera${bad.length ? ' (' + bad.join('; ') + ')' : ''}`);
  const d = dungeons.get('elderwood1');
  const r = buildEdgeTreatment({ ...d, exits: [], spawn: { tx: -99, ty: -99 }, pois: {} }, 'elderwood1', zonePalette('elderwood1'), null, {});
  const ex = d.exits.find((e) => e.to === 'elderwood2');
  const n = covered(trisOf(r.mesh), d, ex);
  ok(n >= 3, `PROVEN-FAIL: without the clearance rules the edge covers the Roothold's door up to the Underbough (${n}/9 of its ring)`);
}

// ── 5. THE POND, AND THE STONE CRUMBS ─────────────────────────────────────────────────────
console.log('\nthe pond (plan R5) and the crumbs:');
// The highest up-facing edge surface over a plan point, or null. "No void shows" means this.
function topAt(tris, x, z) {
  let best = null;
  for (const t of tris) {
    const ax = t[3] - t[0], ay = t[4] - t[1], az = t[5] - t[2], bx = t[6] - t[0], by = t[7] - t[1], bz = t[8] - t[2];
    const ny = az * bx - ax * bz;
    const nl = Math.hypot(ay * bz - az * by, ny, ax * by - ay * bx);
    if (nl === 0 || ny / nl < 0.9) continue;
    if (planDist([[t[0], t[2]], [t[3], t[5]], [t[6], t[8]]], x, z) > 1e-6) continue;
    const y = Math.max(t[1], t[4], t[7]);
    if (best === null || y > best) best = y;
  }
  return best;
}
for (const z of ['glade', 'meadow']) {
  const d = dungeons.get(z);
  const r = buildEdgeTreatment(d, z, zonePalette(z), null, {});
  const tris = trisOf(r.mesh);
  const water = new Set(pondFootprint(d, d.pois.pond).tiles.map(([tx, ty]) => ty * d.W + tx));
  // The bank, found independently: every ring cell touching the water, and the ring cells that
  // share a side with it (a copse that happens to reach a corner of the pond keeps its hedge).
  const bank = [], side = [];
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
    if (!isRing(d, tx, ty)) continue;
    let wet = false, wet4 = false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (water.has((ty + dy) * d.W + tx + dx)) { wet = true; if (!dx || !dy) wet4 = true; }
    if (wet) bank.push([tx, ty]);
    if (wet4) side.push([tx, ty]);
  }
  // Anything drawn inside a water cell (by more than a hair from its edge) above the bed.
  let onWater = 0;
  for (const t of tris) {
    const cx = (t[0] + t[3] + t[6]) / 3, cz = (t[2] + t[5] + t[8]) / 3;
    const { tx, ty } = worldToTile(cx, cz);
    const w = tileToWorld(tx, ty);
    if (Math.abs(cx - w.x) > TILE / 2 - 0.02 || Math.abs(cz - w.z) > TILE / 2 - 0.02) continue; // on a boundary
    if (water.has(ty * d.W + tx) && Math.max(t[1], t[4], t[7]) > -0.35) onWater++;
  }
  const bare = bank.filter(([tx, ty]) => { const w = tileToWorld(tx, ty); return topAt(tris, w.x, w.z) === null; });
  const puffs = side.filter(([tx, ty]) => { const w = tileToWorld(tx, ty); const y = topAt(tris, w.x, w.z); return y !== null && y > 0.05; });
  ok(onWater === 0, `${z}: nothing drawn on the water footprint (${water.size} cells)`);
  ok(bank.length > 10 && bare.length === 0, `${z}: every one of the ${bank.length} ring cells round the water is covered, so no sky shows at its corners${bare.length ? ' (bare: ' + bare.slice(0, 6).join(' ') + ')' : ''}`);
  ok(side.length > 10 && puffs.length === 0, `${z}: and the ${side.length} bank cells beside it stay LOW — no hedge planted round the water (the approved dark rim)${puffs.length ? ' (puffs: ' + puffs.slice(0, 8).join(' ') + ')' : ''}`);
}
{
  const decorSrc = fs.readFileSync(new URL('../shared/dressing.js', import.meta.url), 'utf8');
  ok(/const R = \(pond\.r \|\| 5\) \+ 1;/.test(decorSrc), 'the basin bound this pass restates is still dressing.js pondBasin\'s (r + 1)');
}
{
  // screen basis of the review camera (main.js camYaw π/4, pitch asin(28/44))
  const yaw = Math.PI / 4, pitch = Math.asin(28 / 44), cp = Math.cos(pitch);
  const f = new THREE.Vector3(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
  const sx = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const sy = new THREE.Vector3().crossVectors(f, sx);
  for (const z of ['stonebough', 'scarp']) {
    const d = dungeons.get(z);
    const { crumbs } = buildEdgeTreatment(d, z, zonePalette(z), null, {}).stats;
    let nearExit = 0, inBeam = 0;
    for (const c of crumbs) {
      for (const e of d.exits) {
        if (Math.max(Math.abs(c.tx - e.tx), Math.abs(c.ty - e.ty)) <= 2) nearExit++;
        const w = tileToWorld(e.tx, e.ty);
        const h = topHeightAt(d, e.tx, e.ty) || 0;
        const P = new THREE.Vector3(c.x, c.y, c.z);
        const reach = EDGE_BEAM.radius + c.r;
        const bx = new THREE.Vector3(w.x, h, w.z).dot(sx);
        const b0 = new THREE.Vector3(w.x, h, w.z).dot(sy), b1 = new THREE.Vector3(w.x, h + EDGE_BEAM.height, w.z).dot(sy);
        if (Math.abs(P.dot(sx) - bx) < reach && P.dot(sy) > Math.min(b0, b1) - reach && P.dot(sy) < Math.max(b0, b1) + reach) inBeam++;
      }
    }
    ok(crumbs.length >= 10, `${z}: the stone crumbs are kept (${crumbs.length}) — the owner liked them`);
    ok(nearExit === 0 && inBeam === 0, `${z}: none within two tiles of an exit (${nearExit}) and none over a portal beam on screen (${inBeam})`);
  }
}

// ── 6. ENCLOSED HOLES ─────────────────────────────────────────────────────────────────────
console.log('\nenclosed holes: filled by their treatment, the plate in its colour:');
{
  const d = dungeons.get('firsthollow');
  const info = edgeRingInfo(d);
  const holes = info.cells.filter((c) => c.enclosed);
  const r = buildEdgeTreatment(d, 'firsthollow', zonePalette('firsthollow'), info, {});
  const tris = trisOf(r.mesh);
  const bare = holes.filter((c) => { const w = tileToWorld(c.tx, c.ty); return topAt(tris, w.x, w.z) === null; });
  ok(holes.length > 150 && bare.length === 0, `the First Hollow's loop (${holes.length} enclosed cells) is covered wall to wall — a copse, not a flat green table`);
  const plateColour = (built) => {
    let m = null;
    built.group.traverse((o) => { if (o.isInstancedMesh && o.userData.canopyShade && !m) m = o; });
    if (!m) return null;
    const c = new THREE.Color();
    m.getColorAt(0, c);
    return c;
  };
  const fh = plateColour(builtByZone.get('firsthollow'));
  const pal = zonePalette('firsthollow');
  const lawn = fh && Math.abs(fh.g / (fh.r || 1e-6) - pal.floor[1] / pal.floor[0]) < 0.02;
  ok(!!fh && !lawn, 'the First Hollow\'s hole plate is the hedge\'s forest floor, not the lawn darkened');
  const plain = ZONES.find((z) => (!edgeTreatmentFor(z) || edgeTreatmentFor(z).rim) && plateColour(builtByZone.get(z)));
  const cellar = plain && plateColour(builtByZone.get(plain));
  const cp = plain && zonePalette(plain);
  ok(!!cellar && Math.abs(cellar.g / cellar.r - cp.floor[1] / cp.floor[0]) < 1e-3, 'a hole plate no treatment reaches is untouched (its own floor, darkened: ' + plain + ')');
  // A great tree's core is the bole's, not a hole: nothing in the Roothold's trunk.
  const e1 = dungeons.get('elderwood1');
  const tk = e1.pois.trunk;
  const inCore = edgeRingInfo(e1).cells.filter((c) => Math.hypot(c.tx - tk.cx, c.ty - tk.cy) < 3).length;
  ok(inCore === 0, 'no root mass is built inside the Roothold\'s trunk (the bole draws and dissolves it)');
}

// ── 7. THE CAMERA-SIDE DISSOLVE (plan R2) ─────────────────────────────────────────────────
console.log('\nthe camera-side dissolve:');
{
  ok(EDGE_FADE.min === BOLE_FADE_OPACITY, `it fades to the game's one dissolve level (${EDGE_FADE.min} = BOLE_FADE_OPACITY)`);
  const built = builtByZone.get('elderwood1');
  const mesh = edgeMeshes(built)[0];
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mesh.material.onBeforeCompile(shader);
  ok(/vEdgeW = \(modelMatrix \* vec4\(transformed, 1\.0\)\)\.xyz;/.test(shader.vertexShader), 'the vertex patch lands on the vendored three\'s <project_vertex> chunk');
  ok(/discard;/.test(shader.fragmentShader) && /uniform vec3 uEdgeP;/.test(shader.fragmentShader), 'the fragment patch lands on <clipping_planes_fragment> (a renamed chunk would silently drop the dissolve)');
  ok(shader.uniforms.uEdgeP && shader.uniforms.uEdgeV && shader.uniforms.uEdgeU && shader.uniforms.uEdgeK, 'and its four uniforms are handed to the program');
  // A player on the Roothold's south-east rim, the lens on its fixed rig vector.
  const tx = 36, ty = 36;
  const p = tileToWorld(tx, ty);
  const camX = p.x + Math.sin(Math.PI / 4) * Math.cos(Math.asin(28 / 44)) * 44;
  const camZ = p.z + Math.cos(Math.PI / 4) * Math.cos(Math.asin(28 / 44)) * 44;
  updateBoleFade(built, camX, camZ, p.x, p.z);
  const u = built.group.userData.edgeFade.uniforms;
  const h = topHeightAt(dungeons.get('elderwood1'), tx, ty) || 0;
  ok(Math.abs(u.uEdgeP.value.x - p.x) < 1e-6 && Math.abs(u.uEdgeP.value.y - (h + EDGE_FADE.chest)) < 1e-6 && Math.abs(u.uEdgeP.value.z - p.z) < 1e-6,
    'updateBoleFade (main.js already calls it every frame) aims the dissolve at the player');
  const v = u.uEdgeV.value;
  ok(v.x > 0.5 && v.z > 0.5 && v.y > 0.5 && Math.abs(v.length() - 1) < 1e-6 && Math.abs(v.dot(u.uEdgeU.value)) < 1e-6,
    'along the unit sightline up to the lens on the +x/+z side, with a screen-up axis square to it');
  ok(u.uEdgeK.value.x > 0 && u.uEdgeK.value.x < u.uEdgeK.value.y, 'and switched on (inner < outer radius)');
  // What it has to dissolve there: the root wall does stand between the lens and that player.
  const tris = trisOf(mesh);
  let occluders = 0;
  const P = u.uEdgeP.value;
  for (const t of tris) {
    for (let k = 0; k < 9; k += 3) {
      const w = new THREE.Vector3(t[k] - P.x, t[k + 1] - P.y, t[k + 2] - P.z);
      const along = w.dot(v);
      if (along > 0 && w.clone().addScaledVector(v, -along).length() < EDGE_FADE.inner && t[k + 1] > h + EDGE_FADE.floorHi) { occluders++; break; }
    }
  }
  ok(occluders > 0, `the SE-rim case is real: ${occluders} root triangles lie on the sightline, and those are what the shader dissolves`);
  const none = builtByZone.get('climb:1') || builtByZone.get([...builtByZone.keys()].find((z) => !edgeTreatmentFor(z)));
  updateBoleFade(none, 0, 0, 0, 0);
  ok(!none.group.userData.edgeFade, 'an unassigned zone carries no dissolve, and updateBoleFade on it is unchanged');
}

// ── 8. DRAWING ONLY ───────────────────────────────────────────────────────────────────────
// The integrator's First Hollow walk wedged on this branch and the question was whether the edge
// pass had changed what a squirrel collides with. It cannot have: every level in this file has
// by now been through buildZoneMeshes and (for the seven) buildEdgeTreatment several times, and
// the levels are compared byte for byte with the fingerprints taken before the first build.
// (The wedge itself was the proof harness re-planning from an off-centre spot at a concave corner
// of the void, on main as much as here: scripts/climb-proof.mjs carries the fix and the reason.)
console.log('\ndrawing only: the edge pass never writes to a level:');
{
  const moved = ZONES.filter((z) => fingerprint(dungeons.get(z)) !== before.get(z));
  ok(moved.length === 0, `all ${ZONES.length} levels are byte-identical after every build in this file${moved.length ? ' (moved: ' + moved.join(', ') + ')' : ''}`);
  // …and the gate has teeth: the smallest write the pass could make, one tile, is seen.
  const d = generateZone('firsthollow', SEED);
  const f0 = fingerprint(d);
  d.tiles[27 * d.W + 15] = 0;
  ok(fingerprint(d) !== f0, 'PROVEN-FAIL: turning one First Hollow floor tile into void changes the fingerprint');
}

// ── the wiring, stated once ───────────────────────────────────────────────────────────────
console.log('\nwiring:');
{
  const src = fs.readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  ok(/if \(touches && !openSky && zoneId !== 'elderwood2' && !dungeon\.pois\.hollow\) \{[^\n]*\n\s*if \(!edge \|\| \(inner && inner\.has\(ty \* W \+ tx\)\)\) wallTiles\.push\(\[tx, ty\]\);/.test(src), 'buildZoneMeshes skips the wall block exactly where a treatment is assigned (a `rim` one: on the outer edge)');
  ok(/buildEdgeTreatment\(dungeon, zoneId, pal, edgeRingInfo\(dungeon\), \{ touch \}\)/.test(src), 'and builds the edge pass in its place, with the touch preset');
  ok(/updateEdgeFade\(built, camX, camZ, playerX, playerZ, playerY, camY\);/.test(src), 'updateBoleFade drives the dissolve every frame');
}

// ── the squares: what is out of sight is not drawn, and nothing in sight is dropped ──
console.log('\nthe squares of the edge mesh:');
{
  const { cullEdge } = await import('../public/js/world.js');
  const { floorFor, FLOORS } = await import('../public/js/floors.js');
  const d = dungeons.get('cellar'), res = buildEdgeTreatment(d, 'cellar', zonePalette('cellar'), edgeRingInfo(d), {});
  const built = { group: { userData: { edgeMesh: res.mesh } } };
  const mesh = res.mesh, sq = mesh.geometry.userData.squares, all = mesh.geometry.attributes.position.count;
  let end = 0, tidy = true;
  for (const q of sq) { if (q.start !== end || q.big > q.count) tidy = false; end += q.count; }
  ok(tidy && end === all, `the ${sq.length} squares cover every vertex of the Cellar's edge once`);
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 400);
  const look = (x, y, z, tx, ty, tz) => { cam.position.set(x, y, z); cam.lookAt(tx, ty, tz); cam.updateMatrixWorld(); mesh.userData.sun = cam; cullEdge(built, cam); return mesh.geometry.groups; };
  look(d.W, 260, d.H, d.W, 0, d.H + 0.1);
  ok(mesh.geometry.groups.length === sq.filter((q) => q.big).length, 'from high above, every square is drawn');
  const g = look(d.W, 12, d.H, d.W, 400, d.H + 1);
  ok(g.length === 0, 'looking at the sky, none is');
  look(d.W, 12, d.H, d.W + 30, 0, d.H);
  ok(g.length > 0 && g.length < sq.length && g.every((q, i) => !i || q.dist >= g[i - 1].dist), 'looking across it, only the ones in view, nearest first');
  const lost = Object.keys(FLOORS).filter((z) => !floorFor(z, 40, 40, 2));
  ok(lost.length === 0 && !floorFor('drey', 40, 40, 2), 'every zone in the floor table gets its floor, and a zone outside it keeps its own');
}

console.log(failed ? `\nZONE EDGES FAIL (${failed})` : '\nZONE EDGES PASS');
process.exit(failed ? 1 : 0);
