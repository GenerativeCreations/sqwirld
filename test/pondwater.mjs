
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

const { pondFootprint, isPondCell, WATER_Y, WATER_TILE_KEYS } = await import('../public/js/world.js');
const {
  generateZone, ZONE_DEFS, TILE, tileToWorld, hasFloorGeometry, heightAt, tileTypeAt,
} = await import('../shared/dungeon.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// buildZoneMeshes' own wall rule, restated here so the test fails if the renderer and the
// footprint ever disagree about what a "wall block" is (world.js floor/wall classification).
function rendersAsWall(d, tx, ty) {
  if (hasFloorGeometry(d, tx, ty)) return false;
  if (d.bridges && d.bridges[ty * d.W + tx] >= 0) return false;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) if (hasFloorGeometry(d, tx + dx, ty + dy)) return true;
  }
  return false;
}
// A cell the water must never be drawn over: solid ground that isn't liquid, or a wall block.
function isTerrain(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return true; // off-map counts as blocked
  if (rendersAsWall(d, tx, ty)) return true;
  if (!hasFloorGeometry(d, tx, ty)) return false;              // open basin
  const def = tileTypeAt(d, tx, ty);
  if (def && WATER_TILE_KEYS.has(def.key) && heightAt(d, tx, ty) + (def.heightDelta || 0) <= WATER_Y) return false;
  return true;
}

// The geometry that USED to ship: a disc of radius (pond.r * TILE * 0.95) centred on the POI.
// A tile is covered if any part of its square falls inside that disc.
function legacyDiscTiles(d, pond) {
  const r = (pond.r || 5) * TILE * 0.95;
  const c = tileToWorld(pond.tx, pond.ty);
  const out = [];
  const span = Math.ceil(r / TILE) + 2;
  for (let ty = pond.ty - span; ty <= pond.ty + span; ty++) {
    for (let tx = pond.tx - span; tx <= pond.tx + span; tx++) {
      const w = tileToWorld(tx, ty);
      const dx = Math.max(0, Math.abs(w.x - c.x) - TILE / 2);
      const dz = Math.max(0, Math.abs(w.z - c.z) - TILE / 2);
      if (Math.hypot(dx, dz) <= r) out.push([tx, ty]);
    }
  }
  return out;
}

// ── 1-3. Every shipping zone with a pond ────────────────────────────────────────────────
const SEED = 12345;
const ponded = [];
for (const zoneId of Object.keys(ZONE_DEFS)) {
  const d = generateZone(zoneId, SEED);
  if (d.pois && d.pois.pond) ponded.push([zoneId, d, d.pois.pond]);
}
ok(ponded.length >= 3, `found ${ponded.length} zones with a pond POI (meadow / glade / sunlessroot at minimum)`);
ok(ponded.some(([z]) => z === 'meadow') && ponded.some(([z]) => z === 'glade') && ponded.some(([z]) => z === 'sunlessroot'),
  'the reported zone (meadow), its sibling generator (glade) and the painted mirror lake (sunlessroot) are all covered');

for (const [zoneId, d, pond] of ponded) {
  const foot = pondFootprint(d, pond);
  ok(foot.tiles.length > 0, `${zoneId}: pond resolves to a real tile footprint (${foot.tiles.length} cells)`);

  const overdraw = foot.tiles.filter(([tx, ty]) => isTerrain(d, tx, ty));
  ok(overdraw.length === 0,
    `${zoneId}: water covers ZERO terrain/wall cells${overdraw.length ? ' — leaks at ' + overdraw.slice(0, 6).map((a) => a.join(',')).join(' ') : ''}`);

  // Every cell really is at or below the waterline.
  ok(foot.tiles.every(([tx, ty]) => isPondCell(d, tx, ty)), `${zoneId}: every footprint cell is a basin cell`);

  // 4-connected to the POI centre — no detached puddles across a ridge.
  const key = ([tx, ty]) => ty * d.W + tx;
  const set = new Set(foot.tiles.map(key));
  const seen = new Set([key([pond.tx, pond.ty])]);
  const stack = [[pond.tx, pond.ty]];
  while (stack.length) {
    const [tx, ty] = stack.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = (ty + dy) * d.W + (tx + dx);
      if (set.has(k) && !seen.has(k)) { seen.add(k); stack.push([tx + dx, ty + dy]); }
    }
  }
  ok(seen.size === set.size, `${zoneId}: footprint is one connected body (${seen.size}/${set.size})`);

  // The bug, quantified: the disc that used to ship DID cover terrain here.
  const legacyLeak = legacyDiscTiles(d, pond).filter(([tx, ty]) => isTerrain(d, tx, ty));
  ok(legacyLeak.length > 0, `${zoneId}: the legacy disc covered ${legacyLeak.length} terrain/wall cells (the reported artifact)`);

  // Ripples: peak radius is 0.4 + (inscribed - 0.4) = inscribed, and inscribed never reaches
  // a non-water cell.
  const peak = 0.4 + Math.max(0, foot.inscribed - 0.4);
  ok(peak <= foot.inscribed + 1e-9, `${zoneId}: ripple peak radius (${peak.toFixed(2)}) stays at the waterline`);
  ok(foot.inscribed <= foot.r + 1e-9, `${zoneId}: inscribed radius (${foot.inscribed.toFixed(2)}) never exceeds the POI radius (${foot.r.toFixed(2)})`);
  const c = tileToWorld(pond.tx, pond.ty);
  const blocked = legacyDiscTiles(d, pond).filter(([tx, ty]) => !set.has(key([tx, ty])));
  let nearestBlocked = Infinity;
  for (const [tx, ty] of blocked) {
    const w = tileToWorld(tx, ty);
    const dx = Math.max(0, Math.abs(w.x - c.x) - TILE / 2);
    const dz = Math.max(0, Math.abs(w.z - c.z) - TILE / 2);
    nearestBlocked = Math.min(nearestBlocked, Math.hypot(dx, dz));
  }
  ok(foot.inscribed <= nearestBlocked + 1e-9,
    `${zoneId}: inscribed radius stops short of the nearest non-water cell (${Number.isFinite(nearestBlocked) ? nearestBlocked.toFixed(2) : 'none'})`);
}

// ── 4. Fall-through: a pond POI over plain walkable ground keeps the legacy circle ───────
function flatMap(W, H) {
  const d = {
    W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H),
    bridges: new Float32Array(W * H).fill(-1), pois: {},
  };
  return d;
}
const flat = flatMap(24, 24);
const flatFoot = pondFootprint(flat, { tx: 12, ty: 12, r: 5 });
ok(flatFoot.tiles.length === 0, 'a pond POI on solid untyped ground yields NO tiled surface (legacy circle path)');
ok(Math.abs(flatFoot.inscribed - flatFoot.r) < 1e-9 && Math.abs(flatFoot.r - 5 * TILE * 0.95) < 1e-9,
  'the fall-through keeps the original radius, so an authored pond renders exactly as before');

// ── 5. Non-walkable ≠ water: a climbable bark column is terrain, not a pond ──────────────
const bark = flatMap(16, 16);
bark.tileType = new Uint8Array(16 * 16);
bark.tileTypes = [
  { id: 1, key: 'water', walkable: false, heightDelta: 0 },
  { id: 2, key: 'bark', walkable: false, climbable: true, heightDelta: 0 },
];
bark.tileType[8 * 16 + 8] = 1;
bark.tileType[8 * 16 + 9] = 2;
ok(isPondCell(bark, 8, 8), 'a painted `water` cell at ground level is a basin cell');
ok(!isPondCell(bark, 9, 8), 'a `bark` cell (non-walkable but climbable) is NOT a basin cell');
ok(!isPondCell(bark, 4, 4), 'plain untyped ground is NOT a basin cell');
// Painted water on a RAISED ledge is above the waterline, so it is not part of this basin.
bark.heights[8 * 16 + 7] = 2;
bark.tileType[8 * 16 + 7] = 1;
ok(!isPondCell(bark, 7, 8), 'painted water raised above the waterline is excluded (at-or-below rule)');

console.log(failed ? `\nPOND WATER FAIL (${failed})` : '\n✓ pond water footprint clips to the basin in every zone');
process.exit(failed ? 1 : 0);
