// W10-A WP-3 — The Sunless Root re-dress. Covers the plan's WP-3 test block:
//   • deterministic regen (dressSunlessRoot is a pure geometry decorator)
//   • the base `roots` zone is byte-unchanged (the untouched-generator lock)
//   • reachability holds ACROSS THE LAKE — checkZoneReachable, post-tile-type-resolution
//   • the `pond` POI aligns with the `water` footprint; a crystal shaft strikes the lake
//   • the ONE warm sunbeam is the only warm beam (data contract) + it sits OFF the crit path
//   • the gold-mote region is locked to the sunbeam and the beam actually catches motes
// Pure data/geometry — headless under Node (zoneart.js imports nothing; no THREE).
// Run: node test/sunlessroot.mjs
import {
  generateZone, generateRoots, hashStr, isFloor, isClimbable, climbColumnAt, tileToWorld, TILE,
} from '../shared/dungeon.js';
import { checkZoneReachable, checkSaveGate, reachedNear } from '../shared/reachability.js';
import { serializeDungeon } from '../shared/levelformat.js';
import { terraceCells, walkFailures } from '../shared/terraces.js';
import { ZONE_ART, resolveMoteProfile, initMotes, needsVertexColors } from '../public/js/zoneart.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log('  ✗ ' + msg); failures++; } };
const SEEDS = [12345, 999, 2026, 7, 42];

// ── Determinism: regen twice → byte-identical serialized doc, every seed ──────────────
for (const s of SEEDS) {
  const a = serializeDungeon(generateZone('sunlessroot', s));
  const b = serializeDungeon(generateZone('sunlessroot', s));
  ok(JSON.stringify(a) === JSON.stringify(b), `sunlessroot regenerates identically (seed ${s})`);
}
// The dress is seed-INDEPENDENT geometry (rings + chambers), so the water/bridge/gallery
// footprint is the SAME across every world seed — the pond, sunbeam and shafts don't move.
{
  const ref = generateZone('sunlessroot', SEEDS[0]);
  for (const s of SEEDS.slice(1)) {
    const d = generateZone('sunlessroot', s);
    ok(d.pois.pond.tx === ref.pois.pond.tx && d.pois.pond.ty === ref.pois.pond.ty, `pond footprint is seed-stable (seed ${s})`);
    ok(d.pois.sunbeam.tx === ref.pois.sunbeam.tx && d.pois.sunbeam.ty === ref.pois.sunbeam.ty, `sunbeam alcove is seed-stable (seed ${s})`);
  }
}

// ── Base `roots` byte-lock: dressSunlessRoot must never touch the shared generator ────
for (const s of SEEDS) {
  const rootsZone = generateZone('roots', s);
  const bareSeed = (s ^ hashStr('roots')) >>> 0;
  const bare = generateRoots(bareSeed);
  const grown = terraceCells(rootsZone); for (const t of rootsZone.pois.canopyTrees || []) for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) grown.add((t.ty + y) * rootsZone.W + t.tx + x);
  let tilesEqual = rootsZone.tiles.length === bare.tiles.length;
  for (let i = 0; tilesEqual && i < bare.tiles.length; i++) if (rootsZone.tiles[i] !== bare.tiles[i] && !(grown.has(i) && !bare.tiles[i])) tilesEqual = false;
  ok(tilesEqual, `base roots tiles byte-identical to generateRoots (seed ${s})`);
  ok(!(rootsZone.tileTypes || []).some((t) => t.key === 'water' || t.key === 'glowmoss'), `base roots carries no Sunless Root ground (seed ${s})`);
  ok(!rootsZone.pois.pond && !rootsZone.pois.sunbeam && !rootsZone.pois.crystalShafts, `base roots carries no WP-3 POIs (seed ${s})`);
}

// ── Reachability ACROSS THE LAKE (post-resolution) — the shipped HZ-Reach gate ─────────
for (const s of SEEDS) {
  const d = generateZone('sunlessroot', s);
  const res = checkZoneReachable(d);
  const walk = walkFailures(d, res.failures), gate = checkSaveGate(d, { full: true });
  ok(!walk.length && gate.ok, `sunlessroot passes checkZoneReachable, and its boughs are honestly climbed to (seed ${s})${walk.length || !gate.ok ? ' — ' + JSON.stringify([walk, gate.failures]).slice(0, 400) : ''}`);
  ok(res.deck.plankTiles > 0 && res.deck.plankTop === res.deck.plankTiles - (d.pois.highPlanks || []).filter((i) => d.tiles[i] !== 1).length, `every rope-bridge plank is reachable on top (seed ${s})`);
}

// ── The mirror lake: water footprint + pond alignment + a shaft striking it ───────────
{
  const d = generateZone('sunlessroot', SEEDS[0]);
  const waterId = d.tileTypes.find((t) => t.key === 'water').id;
  const pond = d.pois.pond;
  ok(!!pond, 'a pond POI exists over the lake');
  // The pond core is water underneath (POI radius kept in sync with the painted footprint).
  let core = 0, coreWater = 0;
  for (let ty = pond.ty - 3; ty <= pond.ty + 3; ty++) for (let tx = pond.tx - 3; tx <= pond.tx + 3; tx++) {
    if (Math.hypot(tx - pond.tx, ty - pond.ty) <= 3) { core++; if (d.tileType[ty * d.W + tx] === waterId) coreWater++; }
  }
  ok(core > 0 && coreWater === core, `the pond core is entirely water (${coreWater}/${core})`);
  // Water is non-walkable (isFloor honors walkable:false) — it really can sever a zone.
  ok(!isFloor(d, pond.tx, pond.ty), 'lake water is non-walkable (the reachability risk is real)');
  // A rope-bridge (bridgeStyle 4) spans the water at low height — both banks stay reachable.
  let ropePlanks = 0;
  for (let i = 0; i < d.W * d.H; i++) if (d.bridges[i] >= 0 && d.bridgeStyle && d.bridgeStyle[i] === 4) ropePlanks++;
  ok(ropePlanks > 0, `a rope-bridge (bridgeStyle 4) spans the lake (${ropePlanks} planks)`);
  // At least one crystal shaft strikes the lake center (the look-down-from-the-bridge beat).
  ok(d.pois.crystalShafts.some((c) => c.tx === pond.tx && c.ty === pond.ty), 'a crystal shaft is positioned to strike the lake');
  ok(d.pois.crystalShafts.length >= 2, 'the gallery carries additional crystal shafts');
}

// ── The ONE warm sunbeam — and, since P13-2 WP-1A, THE DOOR ────────────────────────────
//
// RE-BASELINED, deliberately. This block used to assert "no zone exit sits in the alcove
// (it is a dead-end, not a through-route)". That assertion was pinning the bug in place: the
// warmest, only sunlit room in the darkest zone in the game, holding the only living green
// in it, guaranteed to lead nowhere. WP-1A opens it as the Rootstair, so the assertion
// INVERTS — the alcove must now carry exactly the surfacing exit, on the sunbeam tile
// itself, because that fixed tile is what keeps the ZONE_ART gold-mote region locked to it.
{
  const d = generateZone('sunlessroot', SEEDS[0]);
  const sb = d.pois.sunbeam;
  ok(!!sb, 'a single sunbeam POI exists (the one warm beam)');
  const res = checkZoneReachable(d);
  ok(reachedNear(d, res.seenTiles, sb.tx, sb.ty), 'the sunbeam alcove is reachable (found, not walled off)');
  // Still FOUND, not passed: nowhere near the spawn or the boss, so the surfacing is a place
  // you walk to rather than a door you trip over on the way in.
  ok(Math.hypot(sb.tx - d.spawn.tx, sb.ty - d.spawn.ty) > 10, 'the alcove is well away from spawn');
  ok(Math.hypot(sb.tx - d.pois.boss.tx, sb.ty - d.pois.boss.ty) > 10, 'the alcove is well away from the boss');
  const inAlcove = d.exits.filter((e) => Math.hypot(e.tx - sb.tx, e.ty - sb.ty) <= 4);
  ok(inAlcove.length === 1, `exactly one exit sits in the alcove — the Rootstair (${inAlcove.length})`);
  ok(inAlcove[0] && inAlcove[0].tx === sb.tx && inAlcove[0].ty === sb.ty,
    'the Rootstair is ON the sunbeam tile, not merely near it (the beam IS the door)');
  ok(inAlcove[0] && inAlcove[0].to === 'boughmarket', `the Rootstair surfaces into the Boughmarket (got ${inAlcove[0]?.to})`);
  // THE FORK, asserted. W10-B put the way down and the way up two tiles apart on one apron;
  // the whole point of moving the ascent here is that they are now forty tiles and two moods
  // apart, so a L33 player makes a choice instead of picking a door at random.
  const depths = d.exits.find((e) => String(e.to).startsWith('depths:'));
  ok(!!depths && Math.hypot(depths.tx - sb.tx, depths.ty - sb.ty) > 30,
    'the Depths hatch and the Rootstair are far apart — the L33 fork reads as a fork');
  ok(!d.exits.some((e) => e.to === 'elderwood1'), 'the Sunless Root no longer opens straight into the Roothold');
  // The living green: two sapling props FLANKING the mouth, one either side of the walk-in.
  //
  // RE-BASELINED by fix/tree-collision, and for the same reason the block above this one was:
  // the old assertions pinned a bug in place. They required a sapling ON the stair tile and
  // both saplings on walkable floor — so the only way through the one door in this zone was to
  // walk through a tree, because a prop carries no collision and the trunk stood exactly where
  // the player had to stand (measured at 0.0 units from the trunk axis). The trees moved off
  // the line onto its shoulders and their tiles are solid now, so what is pinned is what the
  // generator's own note always claimed: a threshold you step BETWEEN, with the door clear.
  const trees = d.props.filter((p) => p.kind === 'tree');
  ok(trees.length === 2, `two living-green saplings frame the Rootstair mouth (${trees.length})`);
  ok(!trees.some((t) => t.tx === sb.tx && t.ty === sb.ty), 'no sapling stands ON the stair tile — the door is walkable');
  ok(isFloor(d, sb.tx, sb.ty) && isFloor(d, sb.tx - 1, sb.ty), 'the stair tile and the approach lane into it stay walkable');
  ok(trees.every((t) => Math.hypot(t.tx - sb.tx, t.ty - sb.ty) <= 2), 'both saplings stand inside the alcove, at the door');
  ok(trees.every((t) => !isFloor(d, t.tx, t.ty)), 'and both are SOLID: a squirrel leans on the sapling instead of standing inside it');
}

// ── The gold-mote region is LOCKED to the sunbeam, and the beam catches motes (R4/WP-1) ─
{
  const d = generateZone('sunlessroot', SEEDS[0]);
  const art = ZONE_ART.sunlessroot;
  ok(art && art.motes && art.motes.regions && art.motes.regions.length === 1, 'ZONE_ART.sunlessroot carries one gold-mote region');
  const reg = art.motes.regions[0];
  const sbw = tileToWorld(d.pois.sunbeam.tx, d.pois.sunbeam.ty);
  ok(Math.abs(reg.x - sbw.x) < 0.001 && Math.abs(reg.z - sbw.z) < 0.001, 'the gold-mote region world coords are locked to the sunbeam tile');
  // The zone stays COLD except the beam: base tint is cyan, the region override is warm.
  const warm = (hex) => ((hex >> 16) & 255) > (hex & 255); // more red than blue = warm
  ok(!warm(art.motes.color), 'the base firefly tint is COLD (cyan/violet)');
  ok(warm(reg.color), 'the region override is WARM gold (the only warm motes)');
  // The beam actually catches a few motes: ≥1 initial mote position falls inside the region
  // (world.js builds motes around the map center with the same formula this replicates).
  const prof = resolveMoteProfile(art.motes);
  ok(needsVertexColors(prof), 'the sunbeam region forces a per-point color buffer');
  const cw = tileToWorld(Math.floor(d.W / 2), Math.floor(d.H / 2));
  const spread = Math.max(d.W, d.H) * TILE * 0.42;
  const st = initMotes(prof, { cx: cw.x, cz: cw.z, spread });
  let inRegion = 0;
  for (let i = 0; i < st.N; i++) {
    const dx = st.pos[i * 3] - reg.x, dz = st.pos[i * 3 + 2] - reg.z;
    if (dx * dx + dz * dz <= reg.r * reg.r) inRegion++;
  }
  ok(inRegion >= 1, `the beam catches at least one gold mote (${inRegion} inside the region)`);
}

// ── The gallery: bark climb columns are free-standing (no gated bypass) ────────────────
{
  const d = generateZone('sunlessroot', SEEDS[0]);
  let climb = 0, mantled = 0;
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
    if (isClimbable(d, tx, ty) && !(d.pois.canopyTrees || []).some((t) => Math.hypot(t.tx - tx, t.ty - ty) <= 2)) { climb++;
      const c = climbColumnAt(d, tx, ty); if (c && c.mantle) mantled++; }
  }
  ok(climb > 0, `the gallery carries bark climb columns (${climb})`);
  ok(mantled === 0, 'every climb column is free-standing (climb, look, drop — no sequence break)');
  // Colonnade rhythm: crystal props come in inner+outer PAIRS (an even count, not scatter).
  const crystals = d.props.filter((p) => p.kind === 'cone');
  ok(crystals.length >= 8 && crystals.length % 2 === 0, `crystal props are placed in colonnade pairs (${crystals.length})`);
}

console.log(failures ? `\nSUNLESSROOT (WP-3) FAIL (${failures})` : '\n✓ sunlessroot (WP-3 re-dress) — all checks pass');
process.exit(failures ? 1 : 0);
