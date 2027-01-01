// Authored set-piece decor, migrated from hardcoded world.js blocks into data:
//  - extractDecor(dungeon, zoneId) computes the decor RECORDS (the exact positions
//    the old inline code used) — pure params, no meshes.
//  - DECOR_BUILDERS[type](rec) builds the mesh from a record, reusing the exact same
//    geometry as before.
// world.js renders `dungeon.decor` (baked) or, when absent, extractDecor() on the fly,
// so the output is byte-identical to the old hardcoded path — but now every piece is a
// record the editor can move or delete. The geometry code is unchanged; it's only been
// split into compute-then-build.

import * as THREE from 'three';
import { TILE, STEP_MAX, tileToWorld, worldToTile, topHeightAt, hasFloorGeometry, heightAt, tileTypeAt, bridgeAt, isClimbable, climbColumnAt, mantleTargetAt, layersAt, zoneDefOf } from '/shared/dungeon.js';

import { buildStall, buildMarketRow } from './market.js'; // THE MARKET: stalls, strings and lamplight
import { poiPoints } from '/shared/reachability.js';
import { dhash } from '/shared/dressing.js';
import { TREEHOUSE_SIZE, middleOf } from '/shared/solids.js';
import { furniture } from './furniture.js';

const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 1, ...extra });

// --- builders (record -> world-positioned Object3D) -------------------------
// ── THE PLAIN GREAT TREE, AND THE ONE TREE IT DRAWS ───────────────────────────────────
// Since E5 this builder draws exactly ONE tree in the whole game: the Drey's Lookout Oak, off
// `pois.trunk2`. Every other great trunk in every other zone is world.js's buttressed bole.
//
// fix/tree-collision phase 3 — IT NOW STANDS ON THE DISC THE LEVEL AUTHORED. Two legacy numbers
// put it somewhere else, and between them they made this the deepest walk-through trunk in the
// game at 1.98 units:
//   • the CENTRE was `c - TILE/2`, a whole world unit toward -x and -z, while the level's disc,
//     the bark face the generator paints and world.js's own buttressed bole are all on the tile
//     centre. The bole therefore overhung the Crown walkway on one side and left daylight on the
//     other, and seven of the Crown's ring cells fell inside it.
//   • the FLARE was `r * TILE * 1.15`, 10.35 units against a disc the level paints to 10.4 — but
//     treeDoor, three lines below, places its door at `r * TILE * 0.96` off the same centre, i.e.
//     it has always assumed the bark stands at `r * TILE`. The flare buried every tree door 1.7
//     units inside the trunk it was cut into.
// Both are now the level's numbers: the bole is centred on the POI tile and its bottom radius is
// `r * TILE`, so the door lands flush at 0.96 of the bark and the audit reports the Lookout Oak
// clean. The plan's other option — widening trunk2's solid disc by a tile ring — was built and
// measured too, and it does clear the collision (graze 0.21u); it was not taken because the ring
// it swallows is the CROWN. At face radius 6.2 the Drey Almanac (33,55), the Lookout's door
// (37,53) and the tile the Roost's gallery exit lands on (31,44) all become bark, and that last
// one lives in shared/levels/roost.json, so taking it would have meant rebaking a second zone.
function greatTree(rec) {
  const g = new THREE.Group();
  const c = tileToWorld(rec.cx, rec.cy);
  const baseX = c.x;
  const baseZ = c.z;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(rec.r * TILE * 0.92 / 1.15, rec.r * TILE, 30, 14), std(0x5a4028));
  trunk.position.set(baseX, 14.5, baseZ);
  trunk.castShadow = true;
  g.add(trunk);
  const leafMat = std(0x3a6a2e);
  for (const [ox, oy, oz, lr] of [[0, 26, 0, 13], [-8, 23, 4, 8], [7, 24, -5, 8], [3, 28, 7, 7], [-5, 28, -6, 7]]) {
    const leaves = new THREE.Mesh(new THREE.SphereGeometry(lr, 10, 8), leafMat);
    leaves.position.set(c.x + ox, oy, c.z + oz);
    // E6b · tagged so world.js can dissolve the crown for a player standing INSIDE it. The five
    // spheres share one material, so the fade is one opacity, and a tag is cheaper and far more
    // honest than world.js guessing which child of a decor group is foliage.
    leaves.userData.canopy = true;
    g.add(leaves);
  }
  return g;
}
// A tree door is placed off the POI RADIUS rather than off the drawn bark, at 0.96 of it, which
// is what makes it a cut in the trunk rather than a plaque beside one. It shares greatTree's
// centre for the same reason greatTree now uses the tile centre: the disc the level authored is
// the one thing both the plain bole and the buttressed bole agree on.
function treeDoor(rec) {
  const c = tileToWorld(rec.cx, rec.cy);
  const baseX = c.x;
  const baseZ = c.z;
  const pw = tileToWorld(rec.doorTx, rec.doorTy);
  const dx = pw.x - baseX;
  const dz = pw.z - baseZ;
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;
  const surf = rec.r * TILE * 0.96;
  const door = new THREE.Group();
  door.position.set(baseX + nx * surf, rec.doorY, baseZ + nz * surf);
  door.rotation.y = Math.atan2(nx, nz);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.42, 10, 18), std(0x3a2917));
  rim.scale.set(1.0, 1.5, 0.7); rim.position.y = 2.3;
  const hole = new THREE.Mesh(new THREE.SphereGeometry(1.2, 14, 12), std(0x0d0904));
  hole.scale.set(1.0, 1.5, 0.5); hole.position.set(0, 2.3, -0.1);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.7, 2.7),
    new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.42, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  glow.position.set(0, 2.3, 0.22);
  door.add(rim, hole, glow);
  return door;
}
const TOWN_LEAF = [0x3a6a2e, 0x336028, 0x437a34];
function groveTree(rec) {
  const g = new THREE.Group();
  const i = rec.i;
  const w = tileToWorld(rec.tx, rec.ty);
  const th = 7 + (i % 3) * 1.8;
  const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.75, th, 8), std(0x523c26));
  tk.position.set(w.x, th / 2, w.z); tk.castShadow = true;
  const lm = std(TOWN_LEAF[i % TOWN_LEAF.length]);
  const cr = 3.4 + (i % 3) * 0.8;
  const c1 = new THREE.Mesh(new THREE.SphereGeometry(cr, 10, 8), lm); c1.position.set(w.x, th + cr * 0.4, w.z);
  const c2 = new THREE.Mesh(new THREE.SphereGeometry(cr * 0.7, 9, 7), lm); c2.position.set(w.x + cr * 0.5, th + cr * 0.8, w.z + ((i % 2) ? 0.9 : -0.9));
  g.add(tk, c1, c2);
  return g;
}
const LEAF_SHADES = [0x35632a, 0x3f7331, 0x2e5a26, 0x4a7a36];
function framingTree(rec) {
  const g = new THREE.Group();
  const i = rec.i;
  const px = rec.x;
  const pz = rec.z;
  const th = rec.th;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35 + (i % 2) * 0.12, 0.55, th, 7), std(0x4f3a24));
  trunk.position.set(px, th / 2, pz); trunk.castShadow = true;
  const leafMat = std(LEAF_SHADES[i % LEAF_SHADES.length]);
  const r1 = 2.4 + (i % 3) * 0.7;
  const puff1 = new THREE.Mesh(new THREE.SphereGeometry(r1, 9, 7), leafMat);
  puff1.position.set(px, th + r1 * 0.5, pz);
  const puff2 = new THREE.Mesh(new THREE.SphereGeometry(r1 * 0.65, 8, 6), leafMat);
  puff2.position.set(px + r1 * 0.5, th + r1 * 0.9, pz + ((i % 2) ? 0.8 : -0.8));
  g.add(trunk, puff1, puff2);
  return g;
}


const CLIMB_TRUNK_ABOVE = 6.5;    // how far the trunk carries on above the platform it holds
const CLIMB_TRUNK_BARK = 0x533d25; // its bole colour, shared with any walkable bough leaving it
const CLIMB_CANOPY_CLEAR = 4.2;   // clear air over the top ring before the lowest leaf
const CLIMB_CANOPY_LEAN = 1.35;   // how far the canopy leans AWAY from the platform, in units
const VILLAGE_LEAF = [TOWN_LEAF[0], TOWN_LEAF[2]];   // two shades, so two merged leaf buckets

// A climbable trunk is a FOOTPRINT, not a cell. v2 authored one bark cell per small tree; v3
// authors 2 by 2 and 3 by 3 solid cores ringed by bark, and the great trunks are radius-4
// discs. So the body is sized from the TILES and never from a count: flood 8-connected over
// the climbable cells, take the centroid, and measure the half-width in CHEBYSHEV tiles, which
// is the footprint's own square half-width. The corner distance would inflate a square ring by
// 40 percent and grow a 2 by 2 trunk fatter than the ring that hugs it, and the ring hugs at
// Chebyshev distance 1, so the Chebyshev measure is the one that makes the bole meet the deck.
//
// Returns every cluster on the grid, great trunks included; extractDecor is what decides which
// of them get a tree body and which are drawn by the buttressed trunk pass (E5).
export function climbTrunkClusters(dungeon) {
  const W = dungeon.W, H = dungeon.H;
  const seen = new Uint8Array(W * H);
  const out = [];
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (seen[ty * W + tx] || !isClimbable(dungeon, tx, ty)) continue;
      seen[ty * W + tx] = 1;
      const comp = [[tx, ty]];
      const stack = [[tx, ty]];
      while (stack.length) {
        const [ux, uy] = stack.pop();
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = ux + dx, ny = uy + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            if (seen[ny * W + nx] || !isClimbable(dungeon, nx, ny)) continue;
            seen[ny * W + nx] = 1;
            comp.push([nx, ny]);
            stack.push([nx, ny]);
          }
        }
      }
      let sx = 0, sy = 0;
      for (const [ux, uy] of comp) { sx += ux; sy += uy; }
      const cx = sx / comp.length, cy = sy / comp.length;
      let cheb = 0, top = -Infinity, ground = Infinity, drawn = -Infinity;
      for (const [ux, uy] of comp) {
        cheb = Math.max(cheb, Math.abs(ux - cx), Math.abs(uy - cy));
        const col = climbColumnAt(dungeon, ux, uy);
        if (!col) continue;
        if (col.top > top) top = col.top;
        if (col.base < ground) ground = col.base;
        // TREE WORLD V2 (F15): a climbable type may say how tall its trunk is DRAWN (`trunkH`, world
        // units over the foot), apart from where its climb ends: a tall oak with a low first limb.
        const t = tileTypeAt(dungeon, ux, uy);
        if (t && Number.isFinite(t.trunkH)) drawn = Math.max(drawn, col.base + t.trunkH);
      }
      if (!Number.isFinite(ground)) ground = 0;
      if (!Number.isFinite(top)) top = ground + 3;
      // `h` is the drawn height: the climb's top, or the type's drawn height when that is taller
      // (never shorter: a trunk drawn below where its climb ends would be a climb up thin air).
      out.push({ cx, cy, r: cheb + 0.5, h: Math.max(top, drawn), ground, cells: comp.slice(), ...(drawn > top ? { climbTop: top } : {}) });
    }
  }
  return out;
}

// Which way the platform lies from a trunk, as a unit vector in world space, or null when the
// trunk carries nothing or carries a full ring. Read off the cells the footprint actually
// touches: a neighbour whose walkable top is within a step of the column top is deck this tree
// holds up. A full ring cancels to zero and gets no lean, which is right: there is no side to
// lean away from.
function platformDirFor(dungeon, cluster) {
  const own = new Set(cluster.cells.map(([x, y]) => x + ',' + y));
  let sx = 0, sz = 0, n = 0;
  for (const [ux, uy] of cluster.cells) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = ux + dx, ny = uy + dy;
      if (own.has(nx + ',' + ny)) continue;
      if (nx < 0 || ny < 0 || nx >= dungeon.W || ny >= dungeon.H) continue;
      if (Math.abs(topHeightAt(dungeon, nx, ny) - (Number.isFinite(cluster.climbTop) ? cluster.climbTop : cluster.h)) > STEP_MAX) continue; // the deck the climb tops out on, not the drawn height (F15)
      sx += dx; sz += dy; n++;
    }
  }
  if (!n) return null;
  const len = Math.hypot(sx, sz);
  return len < 1e-6 ? null : { x: sx / len, z: sz / len };
}

// E2 · THE TRUNK BODY. A bark cell is drawn by the floor band as a tint and nothing else, which
// is why a climbable tree in the shipped client is an invisible pole you can somehow scale. This
// is the body: a tapered cylinder sized from the footprint, and a three-puff canopy held clear
// above the highest platform the trunk carries.
//
// The bole never exceeds the footprint radius, so it cannot poke through the ring that hugs the
// footprint at Chebyshev distance 1, at any height, on any of the three footprint shapes the
// level may author (one cell, 2 by 2 plus bark, a radius-4 disc). It tapers INWARD going up
// rather than flaring outward at the foot for the same reason.
//
// The canopy is deliberately held clear of the top ring rather than sized by the plan's 3.5
// TILES. Merged buckets do not enter `bands`, so they never dissolve with the band fade, which
// is the whole point for a hut window and a trap for a canopy: a wide canopy sitting low over
// the very pad the player is standing on would hide the hut it was built to frame, permanently.
// Height is the fix, and the lean is the second half of it where the deck is one-sided.
function climbTree(rec) {
  // Outside the Drey the record carries a `style` and is drawn by the wild body below. A Drey
  // record has none, so this path, and every number in it, is exactly the village body it was
  // (plus the two crown variants below, which only a record that needs one carries).
  if (rec.style === 'wild' || rec.style === 'rooted') return wildClimbTree(rec);
  const g = new THREE.Group();
  const L = villageClimbLayout(rec);
  const t = L.trunk;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(t.r1, t.r0, t.len, 8), std(CLIMB_TRUNK_BARK));
  trunk.position.set(t.x, t.y0 + t.len / 2, t.z);
  trunk.castShadow = true;
  g.add(trunk);
  L.puffs.forEach((p, k) => {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(p.r, 0), std(VILLAGE_LEAF[k % VILLAGE_LEAF.length], { flatShading: true }));
    m.position.set(p.x, p.y, p.z);
    m.castShadow = true;
    g.add(m);
  });
  return g;
}

export function villageClimbLayout(rec) {
  const c = tileToWorld(rec.cx, rec.cy);
  const ground = Number.isFinite(rec.ground) ? rec.ground : 0;
  const lift = Number.isFinite(rec.lift) ? rec.lift : 0;
  const top = rec.h + CLIMB_TRUNK_ABOVE + lift;
  const len = Math.max(1, top - ground);
  const rr = Math.max(0.5, rec.r) * TILE;
  // The canopy scales with the trunk so a thick v3 bole is not wearing a small hat, and the
  // lean scales with it too so it still clears its own ring.
  const cr = Math.max(2.4, rr * 0.82) * (Number.isFinite(rec.crownK) ? rec.crownK : 1);
  const lean = CLIMB_CANOPY_LEAN + rr * 0.25;
  const placed = Number.isFinite(rec.crownX) && Number.isFinite(rec.crownZ);
  const bx = placed ? c.x + rec.crownX : c.x - (rec.leanX || 0) * lean;
  const bz = placed ? c.z + rec.crownZ : c.z - (rec.leanZ || 0) * lean;
  // Every puff's lowest leaf clears the top ring by CLIMB_CANOPY_CLEAR, whatever the taper did.
  const baseY = Math.max(top, rec.h + CLIMB_CANOPY_CLEAR + cr + lift);
  const puffs = [[0, 0, 0, 1], [-0.58 * cr, -0.16 * cr, 0.42 * cr, 0.77], [0.5 * cr, 0.27 * cr, -0.46 * cr, 0.65]].map(([px, py, pz, pk]) => {
    const pr = cr * pk;
    return { x: bx + px, y: Math.max(baseY + py, rec.h + CLIMB_CANOPY_CLEAR + pr + lift), z: bz + pz, r: pr };
  });
  return { trunk: { x: c.x, z: c.z, y0: ground, len, r0: rr, r1: rr * 0.78 }, puffs };
}
// The village crown's variants, most tree first. The owner's ask for this town was big trees at
// varied heights, so SIZE is kept longest: the crown as it was; then lifted on a taller trunk (to 6)
// at each placement (its own lean, over the trunk, the lean mirrored, or 2.5 or 3 u off the axis in
// eight directions, which is about the reach of the lean a thick village bole already has, 1.9-2.6 u); only then 0.9, 0.8 and 0.7 of the size, at the same
// lifts and placements. No village variant drops the crown: a bare pole holding up a hut is not a tree, and
// if none clears, the plan leaves the body as it was and test/climb.js names it.
const VILLAGE_CROWN_PLACES = [null, 'axis', 'mirror', ...[2.5, 3].flatMap((reach) => Array.from({ length: 8 }, (_, i) => ({ i, reach })))];
const VILLAGE_CROWN_VARIANTS = [1, 0.9, 0.8, 0.7].flatMap((crownK) => [0, 1.5, 3, 4.5, 6].flatMap((lift) => VILLAGE_CROWN_PLACES.map((place) => ({ crownK, lift, place }))));
function villageVariantFields(rec, { crownK, lift, place }) {
  const out = {};
  if (lift) out.lift = lift;
  if (crownK !== 1) out.crownK = crownK;
  if (place === null) return out;
  const rr = Math.max(0.5, rec.r) * TILE;
  const lean = CLIMB_CANOPY_LEAN + rr * 0.25;
  if (place === 'axis') { out.crownX = 0; out.crownZ = 0; }
  else if (place === 'mirror') { out.crownX = +((rec.leanX || 0) * lean).toFixed(3); out.crownZ = +((rec.leanZ || 0) * lean).toFixed(3); }
  else { const a = place.i * Math.PI / 4; out.crownX = +(Math.cos(a) * place.reach).toFixed(3); out.crownZ = +(Math.sin(a) * place.reach).toFixed(3); }
  return out;
}
// THE VILLAGE RULE (fix 6) asks one thing more than the wild one does, and it is the thing the rule is
// for. A village bole is the level's own solid core, up to 10 units thick, with its platform ring
// hugging it, so from the fixed camera it hides whatever stands on that ring's far side whatever its
// crown does: measured on the shipped Drey, the tinker station, hut 6 and hut 8 sit wholly behind their
// trunks (18 of 18 sight lines) and Cobb, the shrine and hut 7 mostly (13 to 15). Moving a crown off a
// sight line its own trunk already blocks changes nothing a player can see and costs the crown. So a
// village crown, and any bark a lift adds, may not cover a sample its SHIPPED trunk leaves open; the
// samples the trunk closes are the trunk's, and the trunk is exempt here exactly as a wild one is.
function clearVillageVariant(rec, markers) {
  // Only a marker a crown could stand in front of is worth testing: one below the highest leaf the
  // variants can reach, and no further out than a sight line climbing to that leaf can travel (the
  // camera's pitch is asin(28/44), so a line rises 0.83 per unit it runs). Keeps the search to a few
  // milliseconds on the editor's remesh path, and changes no answer.
  const c = tileToWorld(rec.cx, rec.cy);
  const rr = Math.max(0.5, rec.r) * TILE;
  const top = rec.h + CLIMB_TRUNK_ABOVE + CLIMB_CANOPY_CLEAR + 6 + 3.2 * Math.max(2.4, rr * 0.82);
  const reach = (y) => (top - y) / Math.tan(Math.asin(28 / 44)) + Math.max(2.4, rr * 0.82) * 1.6 + 4;
  const trunk0 = villageTrunkSpheres(villageClimbLayout(rec));
  const open = markers.filter((m) => m.y < top && Math.hypot(m.x - c.x, m.z - c.z) <= reach(m.y))
    .map((m) => ({ m, open: ~markerSamplesCovered(trunk0, m, -0.05) & 0x3ffff })).filter((o) => o.open);
  if (!open.length) return null;
  for (const v of VILLAGE_CROWN_VARIANTS) {
    const f = villageVariantFields(rec, v);
    const L = villageClimbLayout({ ...rec, ...f });
    // The bark a LIFT adds above the shipped top is new, so it is tested with the crown: a thick bole
    // carried four units higher stands in front of exactly the marker its crown was lifted off (Cobb's).
    const parts = f.lift ? [...L.puffs, ...villageTrunkSpheres(L, rec.h + CLIMB_TRUNK_ABOVE)] : L.puffs;
    if (open.every((o) => !(markerSamplesCovered(parts, o.m) & o.open))) return f;
  }
  return null;
}

const CLIMB_LIMB_BARK = 0x6e5030;    // the fork and side limbs: the prototype's lighter bark
const CLIMB_CRAG_ROCK = 0x8a8790;    // a spur's rock, the crag tile type's own colour
const CLIMB_STEM_R = 0.54;           // a line stem's foot radius, in TILES: 0.08 of a unit past its cell
const CLIMB_STEM_MEET = 0.6;         // how far a line stem leans toward the centre by the trunk top
const CLIMB_ROOTED_ABOVE = 9;        // a root column runs on this far above its top: out of frame
// The fork limb leaves the trunk axis this far above the top-out and climbs outward at FORK_PITCH.
// Its UNDERSIDE is what has to be right: a squirrel standing on the top-out tile is about a unit
// tall, and the prototype's limb (4.4 to 6.0 over the 4.5 perch, lying across the seam between the
// perch's two cells) passed through the body of anyone walking from one perch cell to the other.
// At these numbers the underside is 1.38 above the top-out over a body standing as close to the
// trunk as the tile lets it, and 1.73 over the tile centre, and it still leaves the trunk low
// enough to read as the fork the perch sits in (test/climb.js measures the clearance).
const CLIMB_FORK_HEAD = 1.0;
const CLIMB_FORK_PITCH = 0.5;
const CLIMB_FORK_LEN = 3.6;
const CLIMB_PROP_TREE_KINDS = new Set(['tree', 'pine', 'sapling', 'snag']);   // props.js trees
const CLIMB_ROOTED_GENS = new Set(['roots']);   // the underground root caverns (shared/dungeon.js ZONE_DEFS)

// A tapered cylinder from p0 (its foot, radius r0) to p1 (radius r1). The audit reads a trunk off
// exactly this: a CylinderGeometry, its bottom radius, and where its bottom end stands.
function taperBetween(p0, p1, r0, r1, segs, mat) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = Math.max(0.01, dir.length());
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, segs), mat);
  m.position.copy(p0).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  return m;
}

// The wild body's whole layout, pure: every part as numbers, in world space. The builder draws
// exactly this, and climbTreeCrowns hands the crown spheres to world.js's canopy dissolve, so the
// volume the fade tests is the volume that was drawn.
//
// A record may carry the VARIANT climbBodyPlan chose so the body leaves every door, the spawn and
// every POI in plain view (see climbBodyCovers): `lift` raises the trunk top and everything on it,
// `crownK` shrinks the crown, `mirror` swings the side limb and the crown's spread to the other
// side of the fork, and `crown`, `side` and `fork` set false drop that part. Absent, the body is
// the full tree the owner approved.
export function wildClimbLayout(rec) {
  const c = tileToWorld(rec.cx, rec.cy);
  const ground = Number.isFinite(rec.ground) ? rec.ground : 0;
  const rooted = rec.style === 'rooted';
  const trunkTop = rec.h + (rooted ? CLIMB_ROOTED_ABOVE : CLIMB_TRUNK_ABOVE) + (Number.isFinite(rec.lift) ? rec.lift : 0);
  // THE TRUNK: one stem per cell of a line, or one centred bole on a compact footprint.
  const feet = Array.isArray(rec.stems) && rec.stems.length ? rec.stems.map(([tx, ty]) => tileToWorld(tx, ty)) : [c];
  const r0 = (feet.length > 1 ? CLIMB_STEM_R : Math.max(0.5, rec.r)) * TILE;
  // A line's stems lean in only part of the way, so the trunk stays wider along the line than
  // across it all the way up, the way the prototype's squashed ellipse did.
  const stems = feet.map((f) => ({
    from: [f.x, ground, f.z],
    to: [f.x + (c.x - f.x) * CLIMB_STEM_MEET, trunkTop, f.z + (c.z - f.z) * CLIMB_STEM_MEET],
    r0, r1: r0 * 0.74,
  }));
  // THE BEND (fix/small-batch-0927, fix 7): a one-stem body may carry `bendX`/`bendZ`, where its trunk
  // top stands off the axis. The column the level authored (ground to the top-out, where a climber
  // hangs on the cell faces) stays exactly as it was; only the bark ABOVE the top-out leans, and the
  // fork, the side limb and the crown ride the leaning axis. Absent, every number below is unchanged.
  const bent = feet.length === 1 && Number.isFinite(rec.bendX) && Number.isFinite(rec.bendZ) && (rec.bendX || rec.bendZ) && trunkTop > rec.h && rec.h > ground;
  const bx = bent ? rec.bendX : 0, bz = bent ? rec.bendZ : 0;
  const axis = (y) => { const t = bent ? Math.max(0, Math.min(1, (y - rec.h) / (trunkTop - rec.h))) : 0; return [c.x + bx * t, c.z + bz * t]; };
  if (bent) {
    const s0 = stems[0];
    const rH = s0.r0 + (s0.r1 - s0.r0) * ((rec.h - ground) / (trunkTop - ground));
    stems.splice(0, 1,
      { from: s0.from, to: [c.x, rec.h, c.z], r0: s0.r0, r1: rH },
      { from: [c.x, rec.h, c.z], to: [c.x + bx, trunkTop, c.z + bz], r0: rH, r1: s0.r1 });
  }
  // THE FORK: toward the advertised mantle, so the tile you step off onto sits in the crotch.
  let ux = Number.isFinite(rec.forkX) ? rec.forkX : 1, uz = Number.isFinite(rec.forkZ) ? rec.forkZ : 0;
  const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
  const m = rec.mirror ? -1 : 1;
  const vx = -uz * m, vz = ux * m;   // a quarter turn from the fork, for the side limb and the crown's spread
  const forkY = rec.h + CLIMB_FORK_HEAD;
  const fh = CLIMB_FORK_LEN * Math.cos(CLIMB_FORK_PITCH), fv = CLIMB_FORK_LEN * Math.sin(CLIMB_FORK_PITCH);
  const [fx0, fz0] = axis(forkY);
  const fork = rec.fork === false ? null : { from: [fx0, forkY, fz0], to: [fx0 + ux * fh, forkY + fv, fz0 + uz * fh], r0: 0.46, r1: 0.24 };
  // THE SIDE LIMB, back and to one side of the fork, high on the trunk, ending in a leaf tuft.
  const k = Math.min(1.35, Math.max(0.85, r0 / 1.1));
  const [sx0, sz0] = axis(trunkTop - 3.4), [sx1, sz1] = axis(trunkTop - 1.2);
  const sideTo = [sx1 + (-ux + vx) * 2.3 * k, trunkTop - 1.2, sz1 + (-uz + vz) * 2.3 * k];
  const side = rec.side === false ? null : { from: [sx0, trunkTop - 3.4, sz0], to: sideTo, r0: 0.42, r1: 0.22 };
  if (rooted) return { stems, fork, side, tuft: null, puffs: [] };
  const tuft = side ? { x: sideTo[0], y: sideTo[1] + 0.3, z: sideTo[2], r: 1.1 } : null;
  // THE CROWN: the prototype's three puffs, laid out in the fork's own frame so every tree wears
  // them the way the tutorial tree does relative to ITS perch.
  const kc = k * (Number.isFinite(rec.crownK) ? rec.crownK : 1);
  const puffs = rec.crown === false ? [] : [[0, 0, 1.2, 3.0, 0, 0.4], [-1.8, -1.2, 2.4, 2.3, 1, 1.1], [1.6, 1.5, 2.0, 2.1, 0, 2.0]].map(([pu, pv, py, pr, shade, spin]) => ({
    x: c.x + bx + (ux * pu + vx * pv) * kc, y: trunkTop + py * kc, z: c.z + bz + (uz * pu + vz * pv) * kc, r: pr * kc, shade, spin,
  }));
  return { stems, fork, side, tuft, puffs };
}

// ── A BOSS'S SPAWN IS NOT BEHIND A TRUNK EITHER (fix/small-batch-0927, fix 7) ─────────────
// The sight-line rule below exempts a body's trunk, because the trunk stands on the column the level
// authored. But only the column's own height is authored: everything above the top-out is decor, and
// on the Roothold that decor (the tree at 23,16) stood in front of the Coilmother's spawn at 23,15.
// A boss is drawn LARGE (the Coilmother's coils and head reach about 3.4 u), so her spawn is tested as
// a marker that tall. A one-stem body whose bark ABOVE the top-out closes a line to a boss spawn that
// its column leaves open leans that bark away: the smallest bend, then the direction nearest to
// straight away from the spawn, that closes no such line and still leaves every marker clear of its
// crown and limbs. The column is measured a shade small, so its exemption can only be too narrow.
const BOSS_MARKER_TALL = 3.4;
const BOSS_LINE_HEIGHTS = [0.1, 1.2, 2.3, BOSS_MARKER_TALL];
function linesClosed(spheres, mk, pad) {
  const out = new Set();
  const V = PLAY_VIEW;
  for (let j = 0; j <= 8; j++) {
    const a = (j / 8) * Math.PI * 2;
    const px = mk.x + (j === 8 ? 0 : Math.cos(a) * mk.r), pz = mk.z + (j === 8 ? 0 : Math.sin(a) * mk.r);
    for (const hy of BOSS_LINE_HEIGHTS) {
      const py = mk.y + hy;
      if (spheres.some((s) => { const wx = s.x - px, wy = s.y - py, wz = s.z - pz, t = wx * V.x + wy * V.y + wz * V.z; return t > 0 && wx * wx + wy * wy + wz * wz - t * t < (s.r + pad) ** 2; })) out.add(j + ':' + hy);
    }
  }
  return out;
}
function stemSpheres(stems, lo, hi) {
  const out = [];
  for (const s of stems) {
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, y = s.from[1] + (s.to[1] - s.from[1]) * t;
      if (y < lo - 1e-6 || y > hi + 1e-6) continue;
      out.push({ x: s.from[0] + (s.to[0] - s.from[0]) * t, y, z: s.from[2] + (s.to[2] - s.from[2]) * t, r: s.r0 + (s.r1 - s.r0) * t });
    }
  }
  return out;
}
export function bossClearBend(rec, markers) {
  if (Array.isArray(rec.stems) && rec.stems.length > 1) return {};
  const bosses = markers.filter((m) => m.kind === 'poi:boss');
  if (!bosses.length) return {};
  const L0 = wildClimbLayout(rec);
  const column = stemSpheres(L0.stems, -Infinity, rec.h);
  const open = [];
  for (const m of bosses) {
    const shut = linesClosed(column, m, -0.05);
    const want = [];
    for (let j = 0; j <= 8; j++) for (const hy of BOSS_LINE_HEIGHTS) if (!shut.has(j + ':' + hy)) want.push(j + ':' + hy);
    if (want.length) open.push({ m, want });
  }
  const parts = (L) => [...stemSpheres(L.stems, rec.h + 0.25, Infinity), ...L.puffs.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })), ...(L.tuft ? [L.tuft] : [])];
  const closesOpen = (L) => open.some((o) => { const shut = linesClosed(parts(L), o.m, MARKER_COVER_PAD); return o.want.some((l) => shut.has(l)); });
  if (!open.length || !closesOpen(L0)) return {};
  const c = tileToWorld(rec.cx, rec.cy);
  const b0 = open[0].m, away = Math.atan2(c.z - b0.z, c.x - b0.x);
  const dirs = Array.from({ length: 24 }, (_, i) => away + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 12));
  for (const B of [1, 1.5, 2, 2.5, 3, 3.5]) {
    for (const a of dirs) {
      const f = { bendX: +(Math.cos(a) * B).toFixed(3), bendZ: +(Math.sin(a) * B).toFixed(3) };
      const L = wildClimbLayout({ ...rec, ...f });
      if (!closesOpen(L) && !climbBodyCovers(L, markers).length) return f;
    }
  }
  return {};
}

export const PLAY_VIEW = (() => {
  const yaw = Math.PI / 4, pitch = Math.asin(28 / 44);   // main.js CAM_YAW, CAM_PITCH
  return { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
})();
const MARKER_TALL = 1.2;       // a squirrel standing in the ring
const MARKER_COVER_PAD = 0.1;  // world units of margin round every part
export function playMarkers(dungeon) {
  const out = [];
  const add = (tx, ty, y, r, kind) => {
    if (!Number.isFinite(y)) return;
    const w = tileToWorld(tx, ty);
    out.push({ kind, tx, ty, x: w.x, y, z: w.z, r });
  };
  for (const e of (dungeon && dungeon.exits) || []) add(e.tx, e.ty, e.elev !== undefined ? e.elev : topHeightAt(dungeon, e.tx, e.ty), 0.95, 'exit');
  if (dungeon && dungeon.spawn) add(dungeon.spawn.tx, dungeon.spawn.ty, topHeightAt(dungeon, dungeon.spawn.tx, dungeon.spawn.ty), 1.0, 'spawn');
  for (const p of poiPoints((dungeon && dungeon.pois) || {})) if (!p.exempt) add(p.tx, p.ty, topHeightAt(dungeon, p.tx, p.ty), 1.0, 'poi:' + p.path);
  return out;
}
// The parts of a wild layout a sight line can be blocked by, as spheres. A limb sample still
// inside the bark is left out: the trunk is drawn there whatever the limb does.
function coverSpheres(L) {
  const out = [];
  for (const p of L.puffs) out.push([p.x, p.y, p.z, p.r]);
  if (L.tuft) out.push([L.tuft.x, L.tuft.y, L.tuft.z, L.tuft.r]);
  const inBark = (x, y, z) => (L.stems || []).some((s) => {
    const t = (y - s.from[1]) / ((s.to[1] - s.from[1]) || 1);
    if (t < 0 || t > 1) return false;
    const ax = s.from[0] + (s.to[0] - s.from[0]) * t, az = s.from[2] + (s.to[2] - s.from[2]) * t;
    return Math.hypot(x - ax, z - az) < s.r0 + (s.r1 - s.r0) * t;
  });
  for (const l of [L.fork, L.side]) {
    if (!l) continue;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const x = l.from[0] + (l.to[0] - l.from[0]) * t, y = l.from[1] + (l.to[1] - l.from[1]) * t, z = l.from[2] + (l.to[2] - l.from[2]) * t;
      if (!inBark(x, y, z)) out.push([x, y, z, l.r0 + (l.r1 - l.r0) * t]);
    }
  }
  return out;
}
// The markers a layout covers from the play camera (empty = the body is clear).
export function climbBodyCovers(L, markers) {
  const S = coverSpheres(L);
  const V = PLAY_VIEW;
  const hit = [];
  for (const mk of markers) {
    let covered = false;
    for (let j = 0; j <= 8 && !covered; j++) {
      const a = (j / 8) * Math.PI * 2;
      const px = mk.x + (j === 8 ? 0 : Math.cos(a) * mk.r), pz = mk.z + (j === 8 ? 0 : Math.sin(a) * mk.r);
      for (const py of [mk.y + 0.1, mk.y + MARKER_TALL]) {
        for (const [cx, cy, cz, r] of S) {
          const wx = cx - px, wy = cy - py, wz = cz - pz;
          const t = wx * V.x + wy * V.y + wz * V.z;
          if (t <= 0) continue;   // the part is behind the marker, away from the lens
          const rr = r + MARKER_COVER_PAD;
          if (wx * wx + wy * wy + wz * wz - t * t < rr * rr) { covered = true; break; }
        }
        if (covered) break;
      }
    }
    if (covered) hit.push(mk);
  }
  return hit;
}
// The same test, per SAMPLE: a bitmask of which of a marker's 18 sight lines (centre and eight rim
// points, at its floor and at MARKER_TALL) pass through any of `spheres` ({x, y, z, r}), each grown by
// `pad` (the margin by default; a trunk that EXEMPTS lines is measured a shade SMALL instead, so the
// exemption can only ever be too narrow, never too wide).
export function markerSamplesCovered(spheres, mk, pad = MARKER_COVER_PAD) {
  const V = PLAY_VIEW;
  let mask = 0;
  for (let j = 0; j <= 8; j++) {
    const a = (j / 8) * Math.PI * 2;
    const px = mk.x + (j === 8 ? 0 : Math.cos(a) * mk.r), pz = mk.z + (j === 8 ? 0 : Math.sin(a) * mk.r);
    [mk.y + 0.1, mk.y + MARKER_TALL].forEach((py, hi) => {
      for (const s of spheres) {
        const wx = s.x - px, wy = s.y - py, wz = s.z - pz;
        const t = wx * V.x + wy * V.y + wz * V.z;
        const rr = s.r + pad;
        if (t > 0 && wx * wx + wy * wy + wz * wz - t * t < rr * rr) { mask |= 1 << (j * 2 + hi); return; }
      }
    });
  }
  return mask;
}
// A village body's trunk as spheres from `from` to its top (the whole bole, or the stretch a lift adds).
export function villageTrunkSpheres(L, from = -Infinity) {
  const t = L.trunk, out = [];
  for (let y = Math.max(t.y0, from); y <= t.y0 + t.len + 1e-6; y += 0.5) out.push({ x: t.x, y, z: t.z, r: t.r0 + (t.r1 - t.r0) * ((y - t.y0) / t.len) });
  return out;
}

// The variants tried in order, most tree first. The crown is most of the tree and the side limb
// with its tuft is a detail, so the order is: the approved body; the side limb swung to the other
// side of the fork; the side limb dropped; then the whole crown lifted clear on a taller trunk
// (each lift with the same three side-limb choices); then a smaller crown; then no crown at all
// (side limb kept, then dropped); then the trunk alone. The first that covers nothing is the body.
const CLIMB_SIDE_CHOICES = [{}, { mirror: true }, { side: false }];
const CLIMB_BODY_VARIANTS = [
  ...[0, 1.5, 3].flatMap((lift) => CLIMB_SIDE_CHOICES.map((c) => ({ ...(lift ? { lift } : {}), ...c }))),
  ...[0.8, 0.6].flatMap((crownK) => [0, 1.5].flatMap((lift) => CLIMB_SIDE_CHOICES.map((c) => ({ crownK, ...(lift ? { lift } : {}), ...c })))),
  { crown: false }, { crown: false, mirror: true }, { crown: false, side: false },
  { crown: false, side: false, fork: false },
];
function clearClimbVariant(rec, markers) {
  for (const v of CLIMB_BODY_VARIANTS) {
    const r = { ...rec, ...v };
    if (!climbBodyCovers(wildClimbLayout(r), markers).length) return v;
  }
  return CLIMB_BODY_VARIANTS[CLIMB_BODY_VARIANTS.length - 1];
}

const RING_BARK = 0x5b4129;
const RING_LEAF = [0x3f7031, 0x4b8238];   // two shades: two merged leaf buckets
const RING_TAPER = 0.34;          // the bole loses this share of its radius from foot to top
const RING_CROWN_CLEAR = 10.6;    // lowest leaf, world Y: the upper deck (6) plus a hut (3.7) and air
export function ringTreeRadiusAt(rec, y) {
  const top = Number.isFinite(rec.top) ? rec.top : 17;
  const t = Math.min(1, Math.max(0, y / top));
  return rec.r0 * (1 - RING_TAPER * t);
}
// The whole shape as numbers, so the builder, the canopy dissolve and a test read the same thing.
export function ringTreeShape(rec) {
  const c = tileToWorld(rec.cx, rec.cy);
  const top = Number.isFinite(rec.top) ? rec.top : 17;
  const u = (k) => dhash(Math.round(rec.cx), Math.round(rec.cy), 5100 + k);
  // The crown arches over the BACK of the tree, away from the play camera (which looks from +x +z):
  // the limbs fan round the far side, so from the street the front of the walkway, its hut and its
  // stair stay in the open and the crown stands up behind them, as it does in the reference art.
  const back = Math.atan2(-1, -1);
  const fan = [-118, -72, -26, 22, 68, 114];
  const limbs = [];
  const N = fan.length;
  for (let k = 0; k < N; k++) {
    const az = back + (fan[k] + (u(k) - 0.5) * 14) * Math.PI / 180;
    const y0 = 13.4 + u(10 + k) * 1.6;   // high: over the line of sight from the upper deck to the lens
    const reach = 7.5 + u(20 + k) * 3;
    const rise = 2.4 + u(30 + k) * 1.4;
    limbs.push({ az, y0, reach, rise, r: 0.75 + u(40 + k) * 0.25 });
  }
  const r0 = rec.r0;
  const puffs = [];
  for (const L of limbs) {
    const x = c.x + Math.cos(L.az) * (ringTreeRadiusAt(rec, L.y0) * 0.85 + L.reach);
    const z = c.z + Math.sin(L.az) * (ringTreeRadiusAt(rec, L.y0) * 0.85 + L.reach);
    const pr = 3.4 + u(50 + puffs.length) * 0.9;
    puffs.push({ x, y: Math.max(L.y0 + L.rise + 0.8, RING_CROWN_CLEAR + pr * 0.62), z, r: pr });
  }
  // the crown's heart over the bole, three big puffs, high
  const hx = c.x + Math.cos(back) * r0 * 0.45, hz = c.z + Math.sin(back) * r0 * 0.45;
  for (let k = 0; k < 3; k++) {
    const a = back + (k - 1) * 1.6;
    const pr = r0 * 0.95 + 1.2;
    puffs.push({ x: hx + Math.cos(a) * r0 * 0.7, y: top + 1.2 + k * 0.6, z: hz + Math.sin(a) * r0 * 0.7, r: pr });
  }
  puffs.push({ x: c.x, y: top + 3.6, z: c.z, r: r0 * 0.8 + 1 });
  // tree-art: a second layer between the limbs, so the crown is a full canopy of overlapping leaf
  // masses arched over the back rather than a ring of balls on sticks
  for (let k = 0; k < N - 1; k++) {
    const a1 = (limbs[k].az + limbs[k + 1].az) / 2;
    const rr = ringTreeRadiusAt(rec, 14) * 0.85 + 5.2;
    const pr = 3.6 + u(60 + k) * 0.8;
    puffs.push({ x: c.x + Math.cos(a1) * rr, y: Math.max(RING_CROWN_CLEAR + pr * 0.62 + 2.4, 17.2 + u(70 + k) * 1.2), z: c.z + Math.sin(a1) * rr, r: pr });
  }
  return { x: c.x, z: c.z, top, r0, limbs, puffs, flat: 0.62 };
}
export function ringTreeCrowns(rec) {
  const s = ringTreeShape(rec);
  return s.puffs.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r, ry: p.r * s.flat }));
}
// A flat wedge standing on the ground along azimuth `a`: from radius ri at the trunk (height hi)
// out to ro at the foot, `w` thick. Six vertices, eight triangles, non-indexed so it merges.
// A great root: it leaves the bole as a high rounded ridge, sweeps down in a hollow curve, bends a little on its way
// and dives into the lawn. Closed at the trunk end too: when the bole fades so you can see a player behind it, what
// is left standing has to be a root and not an open box.
function rootRidge(a, ri, ro, hi, w) {
  const N = 7, M = 6, v = [], ix = [], c = Math.cos(a), s = Math.sin(a), bend = 0.22 * Math.sin(a * 5 + 1);
  for (let j = 0; j <= N; j++) {
    const t = j / N, r = ri + (ro - ri) * t, h = hi * Math.pow(1 - t, 1.9) * 0.97 + 0.08 - 0.2 * t * t, W = w / 2 * (0.78 - 0.5 * t), off = bend * W * Math.sin(t * Math.PI) * 1.2;
    for (let k = 0; k <= M; k++) { const q = k / M * Math.PI, x = -Math.cos(q) * W * (1 + 0.25 * Math.pow(1 - Math.sin(q), 2)), y = Math.pow(Math.sin(q), 0.8) * h; v.push(c * r - s * (x + off), Math.max(-0.05, y), s * r + c * (x + off)); }
  }
  for (let j = 0; j < N; j++) for (let k = 0; k < M; k++) { const p = j * (M + 1) + k, n = p + M + 1; ix.push(p, n, p + 1, n, n + 1, p + 1); }
  const b = v.length / 3; for (let k = 0; k <= M; k++) v.push(v[k * 3], v[k * 3 + 1], v[k * 3 + 2]);
  for (let k = 1; k < M; k++) ix.push(b, b + k, b + k + 1);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
// (it was a flat wedge, wound inside out: all you saw was its far wall, and its underside flickering through the lawn)
// Six triangles (the forest's budget has no room for more), so the roundness is in the normals: a ridge that falls fast,
// bends once and runs out to a toe, with a foot either side.
function finGeometry(a, ri, ro, hi, w) {
  const bend = Math.sin(a * 7.3) * 0.3, rm = ri + (ro - ri) * 0.48;
  const P = (r, y, side, turn = 0) => new THREE.Vector3(Math.cos(a + turn) * r - Math.sin(a + turn) * side, y, Math.sin(a + turn) * r + Math.cos(a + turn) * side);
  const top = P(ri, hi, 0), mid = P(rm, hi * 0.27, 0, bend * 0.35), toe = P(ro, -0.04, 0, bend), v = [], n = [];
  for (const s of [-1, 1]) {
    const f0 = P(ri, -0.04, s * w * 0.95), f1 = P(rm, -0.04, s * w * 0.62, bend * 0.35), out = P(0, 0, s), up = new THREE.Vector3(Math.cos(a) * 0.45, 0.8, Math.sin(a) * 0.45);
    const N = new Map([[top, up.clone().addScaledVector(out, 0.35)], [mid, up.clone().addScaledVector(out, 0.35)], [toe, up], [f0, out.clone().addScaledVector(up, 0.25)], [f1, out.clone().addScaledVector(up, 0.25)]]);
    for (const t of [[f0, top, mid], [f0, mid, f1], [f1, mid, toe]]) for (const q of s < 0 ? t : [t[0], t[2], t[1]]) { v.push(q.x, q.y, q.z); n.push(...N.get(q).clone().normalize().toArray()); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(v.length / 3 * 2), 2)); // merges with the bole's bark
  return g;
}
function ringTree(rec) {
  const g = new THREE.Group();
  const s = ringTreeShape(rec);
  const bark = std(RING_BARK);
  const bole = new THREE.Mesh(knobBole(new THREE.CylinderGeometry(s.r0 * (1 - RING_TAPER), s.r0, s.top, 22, 8), 0.07, Math.round(rec.cx * 31 + rec.cy)), std(RING_BARK));
  bole.position.set(s.x, s.top / 2, s.z);
  bole.castShadow = true;
  // world.js lifts the bole out of the merge and dissolves it when it stands between the lens and
  // the player (the upper walkway is on the far side of the trunk from the play camera)
  bole.userData.ringBole = true;
  g.add(bole);
  // the top tapers away inside the crown, so no cut end shows between the leaves
  const crownTop = new THREE.Mesh(new THREE.CylinderGeometry(s.r0 * 0.22, s.r0 * (1 - RING_TAPER), 4, 14), bark);
  crownTop.position.set(s.x, s.top + 2, s.z);
  g.add(crownTop);
  const finMat = bark;   // one bark bucket for the fins and the crown top (a draw call, not a look)
  for (const f of rec.fins || []) {
    const m = new THREE.Mesh(rootRidge(f.a, s.r0 * 0.8, f.reach, 2.6, 1.1), finMat);
    m.position.set(s.x, 0, s.z);
    m.castShadow = true;
    g.add(m);
  }
  for (const L of s.limbs) {
    const rr = ringTreeRadiusAt(rec, L.y0);
    const ox = Math.cos(L.az), oz = Math.sin(L.az);
    const p0 = new THREE.Vector3(s.x + ox * rr * 0.85, L.y0, s.z + oz * rr * 0.85);
    const p1 = new THREE.Vector3(s.x + ox * (rr * 0.85 + L.reach * 0.55), L.y0 + L.rise * 0.8, s.z + oz * (rr * 0.85 + L.reach * 0.55));
    const p2 = new THREE.Vector3(s.x + ox * (rr * 0.85 + L.reach), L.y0 + L.rise, s.z + oz * (rr * 0.85 + L.reach));
    // The limbs ride the canopy layer, so they dissolve with the leaves when the crown is a lid
    // between the lens and a player on the walkway or the bridge under it (a separate bark bucket).
    for (const m of [taperBetween(p0, p1, L.r * 1.5, L.r * 0.7, 7, bark), taperBetween(p1, p2, L.r * 0.7, L.r * 0.3, 6, bark)]) {
      m.userData.canopy = true;
      m.userData.canopyTuft = true;
      g.add(m);
    }
  }
  s.puffs.forEach((p, k) => {
    const m = new THREE.Mesh(leafMassGeo(p.r, 7000 + k * 17, 0.17), std(RING_LEAF[k % RING_LEAF.length], { flatShading: true }));
    m.scale.set(1, s.flat, 1);
    m.position.set(p.x, p.y, p.z);
    m.castShadow = true;
    m.userData.canopy = true;
    g.add(m);
  });
  return g;
}
// The bole's foot radius and the fins, measured off the tiles (see the header). World units.
export function ringTreeFit(dungeon, t) {
  const c = tileToWorld(t.cx, t.cy);
  const reachR = (t.deck || t.bark + 2) + 1.5;
  // the nearest point of any cell a squirrel can stand on (a walkable layer), to the axis
  let clear = Infinity;
  const walkable = (x, y) => x >= 0 && y >= 0 && x < dungeon.W && y < dungeon.H && layersAt(dungeon, x, y).length > 0;
  for (let y = Math.floor(t.cy - reachR); y <= Math.ceil(t.cy + reachR); y++) {
    for (let x = Math.floor(t.cx - reachR); x <= Math.ceil(t.cx + reachR); x++) {
      if (!walkable(x, y)) continue;
      const w = tileToWorld(x, y);
      const nx = Math.max(w.x - TILE / 2, Math.min(c.x, w.x + TILE / 2));
      const nz = Math.max(w.z - TILE / 2, Math.min(c.z, w.z + TILE / 2));
      clear = Math.min(clear, Math.hypot(nx - c.x, nz - c.z));
    }
  }
  const r0 = Math.max(TILE, (Number.isFinite(clear) ? clear : t.bark * TILE) - 0.05);
  // a fin runs out along its line until the next step would put it over walkable ground
  const fins = [];
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    let r = r0;
    for (let step = r0; step < reachR * TILE; step += 0.05) {
      const px = c.x + Math.cos(a) * step, pz = c.z + Math.sin(a) * step;
      const tt = worldToTile(px, pz);
      // the fin is a wedge 1.1 wide, so both its faces must stay off walkable cells
      const side = [-0.55, 0.55].some((o) => { const q2 = worldToTile(px - Math.sin(a) * o, pz + Math.cos(a) * o); return walkable(q2.tx, q2.ty); });
      if (walkable(tt.tx, tt.ty) || side) break;
      r = step;
    }
    if (r > r0 + 0.3) fins.push({ a: +a.toFixed(4), reach: +(r - 0.1).toFixed(3) });
  }
  return { r0: +r0.toFixed(3), fins };
}

// The crown spheres of a climb tree, in the shape world.js's canopy dissolve takes. Empty for a
// village body (its canopy is held clear by construction) and for a rooted column (no crown).
export function climbTreeCrowns(rec) {
  if (!rec || (rec.style !== 'wild')) return [];
  return wildClimbLayout(rec).puffs.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r, ry: p.r }));
}

function wildClimbTree(rec) {
  const g = new THREE.Group();
  const L = wildClimbLayout(rec);
  const bark = std(CLIMB_TRUNK_BARK);
  const limbBark = std(CLIMB_LIMB_BARK);
  const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  for (const s of L.stems) g.add(taperBetween(v3(s.from), v3(s.to), s.r0, s.r1, 8, bark));
  for (const l of [L.fork, L.side]) if (l) g.add(taperBetween(v3(l.from), v3(l.to), l.r0, l.r1, 6, limbBark));
  // Over open sky the bark does not stop where the climb starts: it runs down past the limb to a point, and roots
  // spread from it onto the wood it grew out of.
  if (rec.hang) for (const { from: [x, y, z], r0 } of L.stems.slice(0, rec.stems?.length || 1)) {
    g.add(taperBetween(new THREE.Vector3(x, y - 2.6, z), new THREE.Vector3(x, y + 0.02, z), r0 * 0.16, r0, 8, bark));
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2 + dhash(rec.cx, rec.cy, 4410 + i) * 0.8, d = r0 * (1.5 + 0.5 * dhash(rec.cx, rec.cy, 4420 + i));
      g.add(taperBetween(new THREE.Vector3(x + Math.cos(a) * d, y - 0.25, z + Math.sin(a) * d), new THREE.Vector3(x + Math.cos(a) * r0 * 0.6, y + 0.95, z + Math.sin(a) * r0 * 0.6), r0 * 0.1, r0 * 0.34, 5, bark));
    }
  }
  // The crown and the tuft are tagged exactly as a canopy tree's are, so world.js folds them into
  // the canopy layer and dissolves them when one lies across the line from the player to the lens.
  // That is for a player standing under or behind a crown. A door, the spawn or a POI is kept out
  // from behind one in the first place: climbBodyPlan picks the variant that leaves them in view.
  if (L.tuft) {
    const tuft = new THREE.Mesh(new THREE.IcosahedronGeometry(L.tuft.r, 0), std(VILLAGE_LEAF[1], { flatShading: true }));
    tuft.position.set(L.tuft.x, L.tuft.y, L.tuft.z);
    tuft.castShadow = true;
    tuft.userData.canopy = true;
    tuft.userData.canopyTuft = true;
    g.add(tuft);
  }
  for (const p of L.puffs) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(p.r, 1), std(VILLAGE_LEAF[p.shade], { flatShading: true }));
    m.position.set(p.x, p.y, p.z);
    m.rotation.y = p.spin;
    m.castShadow = true;
    m.userData.canopy = true;
    g.add(m);
  }
  return g;
}

// A CRAG SPUR. The Scarp's crag cells are void wedged between a hold and the shelf five units above
// it, so the spur hangs a little way down the cliff below the column foot and stands a little proud
// of the shelf lip, and never leaves its own cell.
function climbSpur(rec) {
  const g = new THREE.Group();
  const c = tileToWorld(rec.cx, rec.cy);
  const base = Number.isFinite(rec.ground) ? rec.ground : 0;
  const top = Math.max(base + 1, rec.h);
  const span = top - base;
  const r = Math.max(0.5, rec.r) * TILE * 0.96;
  const rock = std(CLIMB_CRAG_ROCK, { flatShading: true });
  const twist = dhash(Math.round(rec.cx), Math.round(rec.cy), 4400) * Math.PI;
  const foot = base - Math.min(3, span * 0.6);
  const mid = base + span * 0.45;
  const drums = [
    [foot, mid, r, r * 0.9, 0, 0],
    [mid - 0.1, top - 0.15, r * 0.88, r * 0.72, 0.07, -0.05],
    [top - 0.3, top + 0.55, r * 0.7, r * 0.32, -0.05, 0.08],
  ];
  drums.forEach(([y0, y1, rb, rt, ox, oz], i) => {
    const m = taperBetween(new THREE.Vector3(c.x + ox, y0, c.z + oz), new THREE.Vector3(c.x + ox * 2, y1, c.z + oz * 2), rb, rt, 6, rock);
    m.rotateY(twist + i * 0.7);
    g.add(m);
  });
  return g;
}

// Who draws each climbable cluster's body. One entry per cluster:
//   { cluster, by, rec }   by: 'climbTree' | 'climbSpur' (rec is the decor record to emit, no id)
//                              'greatTrunk' | 'canopyTree' | 'propTree' (rec null: drawn elsewhere)
// Pure in (dungeon, zoneId), and the ONE place the rule lives: extractDecor emits the records,
// climbcue.js asks climbShellCells() for the prop-tree cells it still boxes, and test/climb.js and
// test/climbcue.mjs hold the two to each other.
// Which way a ladder or net faces: toward the walkable neighbour its climb tops out onto.
function rigFace(dungeon, cl) {
  let fx = 0, fz = 0;
  for (const [x, y] of cl.cells) {
    const col = climbColumnAt(dungeon, x, y);
    const m = col && (col.mantle || mantleTargetAt(dungeon, x, y, col.top));
    if (!m) continue;
    const w = tileToWorld(x, y);
    fx += m.x - w.x; fz += m.z - w.z;
  }
  const l = Math.hypot(fx, fz) || 1;
  return [fx / l, fz / l];
}
// THE ROPE LADDER AND THE CARGO NET (the Drey playground): drawn on the climbable cells' own
// squares, leaning against the deck they top out onto, from the foot to the top. Decoration over a
// climb the engine already gives; merged (DECOR_MERGED), two colours.
const RIG_ROPE = 0xc8b48a, RIG_WOOD = 0x8a6440;
function climbRig(rec) {
  const g = new THREE.Group();
  const rope = std(RIG_ROPE), wood = std(RIG_WOOD);
  const [fx, fz] = rec.face || [0, -1];
  const ax = -fz, az = fx;                         // across the face
  for (const [x, y] of rec.cells) {
    const w = tileToWorld(x, y);
    // the rig hangs at the far edge of its cell, against the deck it climbs to
    const cx = w.x + fx * (TILE / 2 - 0.25), cz = w.z + fz * (TILE / 2 - 0.25);
    const y0 = rec.base || 0, y1 = (rec.top || 3) + 0.15;
    if (rec.rig === 'ladder') {
      for (const s of [-0.42, 0.42]) g.add(cylBetween(new THREE.Vector3(cx + ax * s, y0, cz + az * s), new THREE.Vector3(cx + ax * s, y1 + 0.6, cz + az * s), 0.055, rope));
      for (let h = y0 + 0.35; h < y1 + 0.3; h += 0.42) {
        const r = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.07, 0.12), wood);
        r.position.set(cx, h, cz); r.rotation.y = Math.atan2(ax, az) + Math.PI / 2; r.castShadow = true; g.add(r);
      }
    } else {
      const half = TILE * 0.48;
      for (let k = 0; k <= 6; k++) {
        const s = -half + (2 * half) * k / 6;
        g.add(cylBetween(new THREE.Vector3(cx + ax * s - fx * 0.5, y0, cz + az * s - fz * 0.5), new THREE.Vector3(cx + ax * s, y1, cz + az * s), 0.03, rope));
      }
      for (let h = y0 + 0.3; h <= y1; h += 0.45) {
        const t = (h - y0) / Math.max(0.1, y1 - y0);
        const off = 0.5 * (1 - t);
        g.add(cylBetween(new THREE.Vector3(cx - ax * half - fx * off, h, cz - az * half - fz * off), new THREE.Vector3(cx + ax * half - fx * off, h, cz + az * half - fz * off), 0.03, rope));
      }
    }
  }
  return g;
}

// Is this climb cluster a ring tree's bark face? (pois.ringTrees, the village slice.)
export function ringTreeAt(pois, cx, cy) {
  return ((pois && pois.ringTrees) || []).some((t) => Math.hypot(cx - t.cx, cy - t.cy) <= (t.bark || 0) + 1)
    || ((pois && pois.boles) || []).some((t) => t.crown && Math.hypot(cx - t.x, cy - t.y) <= t.r + 1.3);   // …or a village tree's (ways.js draws it)
}
export function climbBodyPlan(dungeon, zoneId, clusters = climbTrunkClusters(dungeon)) {
  const pois = (dungeon && dungeon.pois) || {};
  const greats = [pois.trunk, pois.trunk2].filter(Boolean);
  const propTreeAt = new Set((dungeon.props || []).filter((p) => CLIMB_PROP_TREE_KINDS.has(p.kind)).map((p) => p.tx + ',' + p.ty));
  const village = zoneId === 'drey';
  let def = null;
  try { def = zoneDefOf(zoneId); } catch { def = null; }
  const rootedZone = !!(def && CLIMB_ROOTED_GENS.has(def.gen));
  let markers = null;   // built on the first wild body, so a zone without one never pays for it
  const out = [];
  let ci = 0;
  for (const cl of clusters) {
    let by = null;
    if (greats.some((a) => Math.hypot(cl.cx - a.cx, cl.cy - a.cy) <= (a.r || 0) + 2)) by = 'greatTrunk';   // the great bole's own bark ring
    else if (ringTreeAt(pois, cl.cx, cl.cy)) by = 'ringTree';                                            // a ring tree's bark: drawn by its ringTree record
    else if (canopyCovers(pois, cl.cx, cl.cy)) by = 'canopyTree';                                          // drawn as a canopy tree instead
    else if (cl.cells.some(([x, y]) => propTreeAt.has(x + ',' + y))) by = 'propTree';                      // the generator's prop IS the tree
    if (by) { out.push({ cluster: cl, by, rec: null }); continue; }
    // THE DREY PLAYGROUND: a cluster of the `ladder` or `net` tile type is drawn as what it is (a rope
    // ladder, a cargo net), never as a tree. The climb is the shipped climb of any climbable cell.
    {
      const t0 = tileTypeAt(dungeon, cl.cells[0][0], cl.cells[0][1]);
      if (t0 && (t0.key === 'ladder' || t0.key === 'net')) {
        out.push({ cluster: cl, by: 'climbRig', rec: { type: 'climbRig', rig: t0.key, cells: cl.cells.map(([x, y]) => [x, y]), base: cl.ground, top: cl.h, face: rigFace(dungeon, cl), i: ci++ } });
        continue;
      }
    }
    if (village) {
      // E2 · the village body, record for record what the Drey has always emitted, plus (fix 6)
      // the first crown variant that leaves every door, the spawn and every POI in view.
      const lean = platformDirFor(dungeon, cl);
      const vrec = { type: 'climbTree', cx: cl.cx, cy: cl.cy, r: cl.r, h: cl.h, ground: cl.ground, leanX: lean ? lean.x : 0, leanZ: lean ? lean.z : 0 };
      markers = markers || playMarkers(dungeon);
      out.push({ cluster: cl, by: 'climbTree', rec: { ...vrec, ...(clearVillageVariant(vrec, markers) || {}), i: ci++ } });
      continue;
    }
    // The column's type decides the body: crag is rock, bark and vine are wood. A mixed cluster
    // takes whichever type holds most of its cells (none is authored today; this only keeps the
    // answer deterministic if one ever is).
    const votes = new Map();
    for (const [x, y] of cl.cells) { const t = tileTypeAt(dungeon, x, y); const key = (t && t.key) || 'bark'; votes.set(key, (votes.get(key) || 0) + 1); }
    let kind = 'bark', best = -1;
    for (const [key, n] of votes) if (n > best) { best = n; kind = key; }
    if (kind === 'crag') {
      out.push({ cluster: cl, by: 'climbSpur', rec: { type: 'climbSpur', cx: cl.cx, cy: cl.cy, r: cl.r, h: cl.h, ground: cl.ground, i: ci++ } });
      continue;
    }
    // A one-tile-wide line of up to four cells grows one stem per cell (see the header).
    const xs = cl.cells.map(([x]) => x), ys = cl.cells.map(([, y]) => y);
    const spanX = Math.max(...xs) - Math.min(...xs) + 1, spanY = Math.max(...ys) - Math.min(...ys) + 1;
    const line = cl.cells.length > 1 && cl.cells.length <= 4 && Math.min(spanX, spanY) === 1;
    // The fork points at the advertised mantle: the mean of the direction from each cell to the
    // deck its column tops out onto. A free-standing column (the Sunless Root's pillars) has none,
    // and takes a direction off the tile hash so two such trees do not fork the same way.
    // fix/climbing: a trunk none of whose cells ADVERTISES a mantle can still top out DIAGONALLY
    // (the climb's own rule, mantleTargetAt: the First Hollow's tree, whose perch stands off its
    // corner so the climber can go all the way round it); then the fork points there, so the perch
    // still sits under the fork. A trunk that advertises one is drawn exactly as it was.
    let fx = 0, fz = 0;
    for (const [x, y] of cl.cells) {
      const col = climbColumnAt(dungeon, x, y);
      if (!col || !col.mantle) continue;
      const w = tileToWorld(x, y);
      fx += col.mantle.x - w.x; fz += col.mantle.z - w.z;
    }
    if (Math.hypot(fx, fz) < 1e-6) {
      for (const [x, y] of cl.cells) {
        const col = climbColumnAt(dungeon, x, y);
        const m = col && mantleTargetAt(dungeon, x, y, col.top);
        if (!m) continue;
        const w = tileToWorld(x, y);
        fx += m.x - w.x; fz += m.z - w.z;
      }
    }
    if (Math.hypot(fx, fz) < 1e-6) {
      const a = dhash(Math.round(cl.cx), Math.round(cl.cy), 4401) * Math.PI * 2;
      fx = Math.cos(a); fz = Math.sin(a);
    }
    const fl = Math.hypot(fx, fz);
    const base = {
      type: 'climbTree', style: rootedZone ? 'rooted' : 'wild', cx: cl.cx, cy: cl.cy, r: cl.r, h: cl.h, ground: cl.ground,
      ...(line ? { stems: cl.cells.map(([x, y]) => [x, y]) } : {}),
      forkX: +(fx / fl).toFixed(4), forkZ: +(fz / fl).toFixed(4),
      ...(pois.ways && zoneId !== 'elderwood2' ? { hang: true } : {}),
    };
    // The first variant that leaves every door, the spawn and every POI in view (see above), and
    // (fix 7) bark that leans off a boss's spawn if it stood in front of it.
    markers = markers || playMarkers(dungeon);
    const chosen = { ...base, ...clearClimbVariant(base, markers) };
    out.push({ cluster: cl, by: 'climbTree', rec: { ...chosen, ...bossClearBend(chosen, markers), i: ci++ } });
  }
  return out;
}

// The climbable cells climbcue.js still stands its bark box over: the ones whose tree is a
// generator prop (see the header). Every other climbable cell has a body sized to it.
export function climbShellCells(dungeon, zoneId) {
  const out = new Set();
  for (const p of climbBodyPlan(dungeon, zoneId)) {
    if (p.by === 'propTree') for (const [x, y] of p.cluster.cells) out.add(x + ',' + y);
  }
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════════════════
// THE CANOPY TREES — the forest the town is built inside
// ═══════════════════════════════════════════════════════════════════════════════════════
// The owner's ask: "a bunch of big trees in town so it looks like a forest canopy... trees of
// various heights by large thicknesses." Neither shipped scenery tree does that. `groveTree` is
// a prop with a 0.5-to-0.75-unit bole, seven to eleven units tall; the twelve framing trees
// stand on ONE ring at the plaza RIM (see the declutter pass in extractDecor). So the town is
// ringed by a hedge and has nothing at all growing THROUGH it. A canopy tree is the missing
// third kind: a thick bole rising out of the ground the village is built on, carrying a crown
// wide enough and high enough to be a roof over the street.
//
// ── THE CONTRACT ───────────────────────────────────────────────────────────────────────
// `pois.canopyTrees` is an OPTIONAL array of `{ tx, ty, r, h }`:
//   tx, ty  the trunk centre, in TILE coordinates (integers).
//   r       the trunk radius in TILES, 1.0 to 3.0. This is the "large thickness" the owner
//           asked for; the shipped `groveTree` is four times thinner and stays as it is.
//   h       the height in WORLD units from the ground to the TOP of the canopy, 9 to 26.
//           Varied per entry: the placement lane supplies the spread, and every number below
//           is sized off `h` so the WHOLE range reads and not just the middle of it.
// Absent or empty draws nothing, so every zone that does not declare the list is byte-identical
// — which is every shipped level today. Out-of-range values are CLAMPED rather than refused, so
// no level can author a tree that breaks the clearance rule below.
//
// The FOOTPRINT is the placing lane's problem, not this file's: that lane guarantees each entry
// stands on solid non-walkable ground, so nothing here tests walkability and no bole has to
// dodge a deck it is standing in.
//
// ── THE BUDGET, AND THE NUMBER THE PLACEMENT LANE MUST RESPECT ─────────────────────────
// The plan's ceiling (section 2.6) at play zoom on the spawn tile is 55 draw calls, 160,000
// triangles and 240 scene meshes; the v3 town measures 40 / 116,842 / 210, so 43,158 triangles
// are free. One canopy tree costs, measured through the shipped build:
//     r 1.0   508 or 628 triangles      (bole 28, crown 320 or 400, limbs 160 or 200)
//     r 2.0   640 or 760 triangles      (bole 40, crown 400 or 480, limbs 200 or 240)
//     r 3.0   768 or 888 triangles      (bole 48, crown 480 or 560, limbs 240 or 280)
// The pair at each size is the spread the per-tree hash picks: 4 to 7 crown puffs at 80 each and
// 4 to 7 decorative limbs at 40 each (two open-ended tapered segments and a leaf tuft). Every
// canopy tree merges into FOUR zone-wide buckets (one bark, three leaf shades), and a zone-wide
// merged mesh is never frustum-culled, so the whole forest's triangles are drawn in every frame
// wherever the player stands. That makes the ceiling arithmetic rather than a guess:
//
//     43,158 free / 888 for the dearest tree  =  48 CANOPY TREES, MAXIMUM.
//
// (Before the decorative limbs the same arithmetic gave 70. Limbs cost about 45 percent of a
// tree's triangles and they are where most of the visual payoff is, so the trade is deliberate.)
//
// Draw calls and scene meshes are not the binding constraint: the forest is +4 of each whatever
// its size. 48 is derived from the WORST tree the contract allows rather than from an average,
// because the placement lane, not this file, picks the sizes.
//
// MEASURED ON THE REAL DREY (shared/levels/drey.json plus an illustrative 21-tree forest, spawn
// tile at play zoom, the shipped rig): 40 / 116,770 / 210 for the town as it ships, 42 / 130,942
// / 212 with the forest, 44 / 131,674 / 214 with three walkable boughs as well. The forest's four
// buckets cost four calls and the boughs two, and two of those six come back because the bark
// under a canopy tree stops the deck-corner tree pass drawing there. A walkable bough costs about
// 28 triangles per cell plus 28 for its butt and tip and 20 for its tuft, so a seven-cell bough is
// 244: a dozen of them is 3,000 triangles, which takes the ceiling from 48 trees to 45.
const CANOPY_TREE_R_MIN = 1.0, CANOPY_TREE_R_MAX = 3.0;   // trunk radius, TILES
const CANOPY_TREE_H_MIN = 9, CANOPY_TREE_H_MAX = 26;      // ground to the crown top, world units
export const CANOPY_TREE_MAX = 48;                        // the budget above, as a number
// E6, THE CONSTRUCTION HALF. Open air under the LOWEST leaf, in world units. A hut is 3.7 tall
// (HUT_WALL_H + HUT_RIDGE_H) and that is the town's own head-height datum, so a crown that
// clears a hut clears everything a squirrel walks past. A merged bucket cannot ride `bands`, so
// a crown that closed over the street would close over it permanently; starting every crown
// above the roofline is what makes that impossible whatever the level asks for.
const CANOPY_TREE_CLEAR = 3.8;
// The flattest a crown may get. A SHORT THICK tree wants a crown far wider than the room between
// the clearance and its own top, and a broad spreading canopy is the right answer to that — but
// past this it stops being foliage and becomes a plate, so beyond it the crown narrows instead.
const CANOPY_TREE_FLAT_MIN = 0.40;
const CANOPY_TILT_MAX = 0.075;        // the top of the bole's lean range, before the foot clamp below
const CANOPY_TREE_STREAM = 4100;      // dhash stream base, well clear of the dressing pass's
const CANOPY_BARK = 0x4a3520;         // one bark colour, so the whole forest's boles are one call
const CANOPY_LEAF = [0x35632a, 0x2e5a26, 0x437a34];   // three shades, so three merged leaf buckets
// feat/trees-into-crown: EACH ZONE'S TREES READ AS ITS OWN. A canopy tree may name a `species`; the
// shape is the same contract (shared/canopytree.js restates its vertical half), only the colours
// change, three leaf shades each so a species is still three merged buckets. No species is the
// Drey's oak, exactly as it was.
export const TREE_SPECIES = Object.freeze({
  oak: Object.freeze({ bark: CANOPY_BARK, leaf: CANOPY_LEAF }),
  meadowOak: Object.freeze({ bark: 0x5a4128, leaf: [0x4f7d32, 0x5c8a3a, 0x46722c] }),
  birch: Object.freeze({ bark: 0xd8d0bf, bough: 0x9a8e7a, leaf: [0x8dbd50, 0x7aae44, 0xa2c75c] }),       // the Glade's: white bark, bright small leaves
  // (cozy pass: the Bramblewood and the High Canopy read too dark, near black at the game camera; both lifted,
  // still the darkest two, still their own greens)
  bramble: Object.freeze({ bark: 0x5e4630, leaf: [0x5a7e3c, 0x688c46, 0x4f7038] }),
  root: Object.freeze({ bark: 0x7a5a3c, leaf: [0x6f8a48, 0x5f7a40, 0x80995a] }),
  pine: Object.freeze({ bark: 0x6e5a48, leaf: [0x4c7a5a, 0x3f6b50, 0x5c8a68] }),
  crystal: Object.freeze({ bark: 0x5c5a78, bough: 0x57607c, leaf: [0x3f9c9a, 0x358a92, 0x58b8a8] }),   // the Sunless Root's: no sun ever greened it
  shade: Object.freeze({ bark: 0x75688a, leaf: [0x6a5a8c, 0x7a6a9c, 0x5a4c7c] }),
  marrow: Object.freeze({ bark: 0xc9c3b4, bough: 0x9c968a, leaf: [0x8fb4bc, 0x7ea4ae, 0xa4c4ca] }),
  giant: Object.freeze({ bark: 0x6a5238, leaf: [0x4a7e3e, 0x417438, 0x568e48] }),       // the High Canopy's giant boles, deep and old
});
export const treeSpecies = (rec) => TREE_SPECIES[rec && rec.species] || TREE_SPECIES.oak;
// ── TIER 1 · THE DECORATIVE BOUGHS ────────────────────────────────────────────────────
// The owner's second note: "None of our trees have tree branches... we need lots of thick
// diagonal branches that arch up and down, with tufts of leaves at the ends of them. The green
// treetops can still be at the top of the tree, but the bottom of the tree trunks need more
// tree branches." A mature oak throws heavy limbs off its LOWER trunk at thirty to sixty
// degrees, thick where they leave the bark and tapering to a point, arching up and then dipping
// again, with the foliage carried in tufts at the outer ends rather than as one ball on top.
// That is what these are, and they are decoration only: nothing here is walkable, and nothing
// here changes a tile. The walkable branches are the BOUGH BRIDGE STYLE in world.js (tier 2),
// which is a second walkable surface the engine already has rather than a new collision system.
//
// Each limb is TWO tapered segments and one tuft: out and up at the springing angle, then out
// and DOWN again, which is the arch the reference photos have and a single straight cylinder
// does not. Open-ended cylinders, because a limb's butt end is inside the bole and its tip is
// inside its own tuft, and two caps a segment would be triangles nobody ever sees.
const CANOPY_LIMB_MIN_ANG = 0.52;     // 30 degrees off horizontal where the limb leaves the bark
const CANOPY_LIMB_MAX_ANG = 1.05;     // 60 degrees, the top of the owner's range
const CANOPY_LIMB_DROOP = 0.62;       // radians the second segment falls away from the first
const CANOPY_LIMB_LOW = 0.18;         // springs from between these two fractions of the bole, so
const CANOPY_LIMB_HIGH = 0.66;        // the LOWER trunk carries them, which is the whole ask
// The lowest a limb's leaf tuft may hang over the ground the tree stands on. A limb springing at
// a fifth of a tall bole and drooping its full share reaches BELOW the soil: measured, the worst
// in the contract range came out at -0.36, i.e. a branch that ends buried in the grass. It also
// hid the whole tree from scripts/tree-collision-audit.mjs, which measures a trunk from the foot
// of the object it belongs to and skips a cylinder that does not start there. The droop is
// clamped against this instead of the springing point being raised, because the owner asked for
// branches LOW on the trunk and raising them is the one thing that must not give.
const CANOPY_LIMB_FLOOR = 0.8;

// Every number the builder AND the fade need, derived from the record alone. Pure and
// deterministic (integer hash, never Math.random), and the one place the contract's clamps live,
// so world.js and the tests read the same crown the player sees.
export function canopyTreeShape(rec) {
  const w = tileToWorld(rec.tx, rec.ty);
  const r = Math.min(CANOPY_TREE_R_MAX, Math.max(CANOPY_TREE_R_MIN, Number(rec.r) || CANOPY_TREE_R_MIN));
  const h = Math.min(CANOPY_TREE_H_MAX, Math.max(CANOPY_TREE_H_MIN, Number(rec.h) || CANOPY_TREE_H_MIN));
  const u = (s) => dhash(rec.tx | 0, rec.ty | 0, CANOPY_TREE_STREAM + s);
  const rr = r * TILE;
  const room = Math.max(2.4, h - CANOPY_TREE_CLEAR);    // the vertical room the crown has
  // The crown scales with BOTH the thickness and the height, which is the whole of "a tall thick
  // tree is not wearing a small hat": the bole term makes a fat tree broad, the height term makes
  // a tall one broad as well, and the cap is what stops a squat one growing a plate.
  const cr = Math.min(rr * 1.18 + h * 0.13, room / (2 * CANOPY_TREE_FLAT_MIN));
  // A crown is an ELLIPSOID, not a ball: `flat` squashes it in y. Its natural value varies per
  // tree, and the second term is the clearance rule made structural — the crown's whole vertical
  // span is 2 * cr * flat, so capping flat at room / (2 * cr) is exactly "the lowest leaf never
  // comes below CANOPY_TREE_CLEAR", for every r and h the contract allows.
  const flat = Math.min(0.55 + 0.22 * u(0), room / (2 * cr));
  // The bole's lean, radians off vertical, CLAMPED so its foot stays planted. A leaning bole dips
  // its downhill base below the ground it stands on, and what measures that is the bounding BOX
  // of the tilted cylinder, whose lowest corner falls rr * sqrt(2) * sin(tilt) under the foot: on
  // a three-tile trunk that is nearly half a unit of bark hanging under the soil. It is also what
  // makes a tree invisible to scripts/tree-collision-audit.mjs, which takes the lowest point of
  // the object as the tree's foot and counts only a cylinder that RISES FROM that foot, within
  // 0.35 of it. A bole that dips further stops being measured as a trunk at all, so the tree goes
  // missing from the collision count entirely: measured on the real Drey, exactly that hid a
  // 2.8-tile trunk. 0.25 keeps a margin under the audit's 0.35.
  //
  // The whole RANGE is scaled rather than the value clipped, because clipping flattens every
  // thick tree onto the same lean and the forest reads as a row of copies again (the variation
  // test catches exactly that). Scaling keeps twenty trunks leaning twenty different ways, and a
  // massive trunk standing straighter than a slender one is what a wood looks like anyway. A thin
  // tree, whose lean can never reach the bound, keeps its full range untouched.
  const tiltMax = Math.asin(Math.min(1, 0.25 / (rr * Math.SQRT2)));
  const tilt = (0.02 + 0.055 * u(1)) * Math.min(1, tiltMax / CANOPY_TILT_MAX);
  const dir = u(2) * Math.PI * 2;       // and which way it leans
  const cy = h - cr * flat;             // the crown centre, placed so its TOP lands exactly on h
  const boleLen = cy + cr * flat * 0.25;      // so the bole's top ends up INSIDE the crown
  const lx = Math.sin(tilt) * boleLen * Math.cos(dir);   // where the lean has taken the bole top
  const lz = Math.sin(tilt) * boleLen * Math.sin(dir);
  // The puffs. k = 0 is the crown proper; the rest ride around and over it on the golden angle,
  // each with its own radius, reach and rise off the hash. Two bounds are deliberate and are what
  // make `cr`, `cy` and `base` below true of the DRAWN crown rather than of the main puff only:
  // a satellite's rise plus its own squashed radius never exceeds cr * flat (so nothing pokes out
  // of the top or hangs below the bottom), and its reach plus its own radius never exceeds cr (so
  // the crown's plan circle is cr, which is the circle the fade tests against).
  const puffs = [];
  const n = 4 + Math.min(3, Math.round((r - 1) + u(3)));
  const spin = u(4) * Math.PI * 2;
  for (let k = 0; k < n; k++) {
    if (!k) { puffs.push({ dx: 0, dy: 0, dz: 0, r: cr }); continue; }
    const f1 = u(10 + k * 3), f2 = u(11 + k * 3), f3 = u(12 + k * 3);
    const pr = cr * (0.50 + 0.28 * f1);
    const reach = (cr - pr) * (0.30 + 0.68 * f2);
    const a = spin + k * 2.39996;
    puffs.push({ dx: Math.cos(a) * reach, dy: cr * flat * (-0.22 + 0.44 * f3), dz: Math.sin(a) * reach, r: pr });
  }
  // TIER 1 · the decorative limbs, off the LOWER and middle bole. Each is a springing angle, a
  // length and a height up the trunk, all from the same per-tree hash, so no two trees carry the
  // same set. `out` is the horizontal unit vector the limb leaves on; the two segment ends are
  // resolved in world space by the builder, which is also what keeps this function pure numbers.
  const limbs = [];
  const nLimb = 4 + Math.min(3, Math.round((r - 1) + u(7)));
  const limbSpin = u(8) * Math.PI * 2;
  for (let k = 0; k < nLimb; k++) {
    const g1 = u(20 + k * 3), g2 = u(21 + k * 3), g3 = u(22 + k * 3);
    const a1 = CANOPY_LIMB_MIN_ANG + (CANOPY_LIMB_MAX_ANG - CANOPY_LIMB_MIN_ANG) * g1;
    const az = limbSpin + k * 2.39996;
    // A limb is THICK, and a thick limb springing a hand's width off the ground buries its own
    // underside in it: the butt cylinder's radius reaches that far below the springing point, so
    // on a short fat tree the first segment came out of the soil rather than out of the bark.
    // The springing point clears the limb's own radius, and `rBase` is settled HERE so the
    // builder and this function cannot disagree about how thick that limb is.
    const rOf = (y) => Math.max(0.16, rr * 0.3 * (1 - (y / Math.max(1, boleLen)) * 0.45));
    const raw = boleLen * (CANOPY_LIMB_LOW + (CANOPY_LIMB_HIGH - CANOPY_LIMB_LOW) * g2);
    const y0 = Math.max(raw, rOf(raw) + CANOPY_LIMB_FLOOR * 0.5);
    const rBase = rOf(y0);
    const len = cr * (0.62 + 0.36 * g3);
    const tuft = cr * (0.20 + 0.11 * g2);
    // The arch, clamped so the tip and its tuft clear the ground (see CANOPY_LIMB_FLOOR). The
    // second segment leaves at `ang - droop`, so the tip sits at y0 + sin(ang) * 0.56 * len +
    // sin(ang - droop) * 0.52 * len: solving that for the shallowest fall the floor allows gives
    // the most droop this limb may spend, and a limb still arches by at least a little.
    const needSin = (CANOPY_LIMB_FLOOR + Math.max(tuft, rBase * 0.62) - (y0 + Math.sin(a1) * len * 0.56)) / (len * 0.52);
    const room = needSin > 1 ? 0 : a1 - Math.asin(Math.max(-1, needSin));
    limbs.push({
      az, ang: a1, y0, len, tuft, rBase,
      droop: Math.max(0.12, Math.min(CANOPY_LIMB_DROOP * (0.7 + 0.6 * g1), room)),
    });
  }
  return {
    x: w.x, z: w.z, r, h, rr, cr, flat, tilt, dir, boleLen, puffs, limbs,
    taper: 0.42 + 0.16 * u(6),                  // how far the bole thins on the way up
    cx: w.x + lx, cy, cz: w.z + lz,             // the crown centre, over the leaning bole's top
    base: h - 2 * cr * flat,                    // the lowest leaf: never under CANOPY_TREE_CLEAR
    seg: 7 + Math.min(5, Math.round((r - 1) * 2.5)),      // 7, 10, 12 sides as the bole thickens
    shade: Math.floor(u(5) * CANOPY_LEAF.length) % CANOPY_LEAF.length,
  };
}

export const TREE_LOOK = Object.freeze({
  oak: Object.freeze({ lump: 0.16, knob: 0.06, boughLeaf: 1.0, roots: 5, rootH: 1.7, airy: false }),
  meadowOak: Object.freeze({ lump: 0.17, knob: 0.06, boughLeaf: 1.18, roots: 6, rootH: 1.6, airy: false }),   // broad and round
  birch: Object.freeze({ lump: 0.11, knob: 0.02, boughLeaf: 1.0, roots: 4, rootH: 0.9, airy: true }),        // slender, light, airy
  bramble: Object.freeze({ lump: 0.22, knob: 0.13, boughLeaf: 1.0, roots: 7, rootH: 2.3, airy: false }),      // gnarled, close, low
  giant: Object.freeze({ lump: 0.16, knob: 0.09, boughLeaf: 1.32, roots: 8, rootH: 2.9, airy: false }),       // huge, old, high
});
export const treeLook = (rec) => TREE_LOOK[rec && rec.species] || TREE_LOOK.oak;
// A position hash for the lumps and knobs, keyed on the rounded vertex so every copy of a shared
// vertex (a polyhedron repeats them per face) moves the same way and the skin never tears.
const posHash = (x, y, z, seed) => {
  let h = Math.imul(Math.round(x * 97) ^ Math.imul(Math.round(y * 89), 7919) ^ Math.imul(Math.round(z * 83), 104729) ^ seed, 2654435761) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
// A lumpy leaf mass: an icosphere whose every vertex sits a little in or out along its own ray.
// The lumps are then scaled back, axis by axis and side by side, so the mass's box is exactly the
// sphere's: a crown drawn from lumpy masses lands its top, its bottom and its plan circle exactly
// where the smooth one did (decor-village and treeheight hold those numbers).
export function leafMassGeo(r, seed, lump, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 - lump + 2 * lump * posHash(x / r, y / r, z / r, seed);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  const lo = [0, 0, 0], hi = [0, 0, 0];
  for (let i = 0; i < p.count; i++) for (let a = 0; a < 3; a++) { const v = p.getComponent(i, a); lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v); }
  for (let i = 0; i < p.count; i++) for (let a = 0; a < 3; a++) { const v = p.getComponent(i, a); p.setComponent(i, a, v >= 0 ? (hi[a] > 0 ? v * r / hi[a] : v) : (lo[a] < 0 ? v * r / -lo[a] : v)); }
  g.computeVertexNormals();
  return g;
}
// A bole's skin with a little form: pushed inward only, by up to `knob` of its radius.
export function knobBole(geo, knob, seed) {
  if (!(knob > 0)) return geo;
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 - knob * posHash(Math.atan2(z, x) * 3, y * 0.7, 0, seed);
    p.setXYZ(i, x * k, y, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}
// The leaf masses that ride out along a crown tree's walkable boughs (pois.canopyTrees[].limbs,
// `[x, y, dx, dy, n, H]`), above each bough's outer half: what makes a bough end IN the crown.
// Pure numbers in world space; the builder draws exactly these and world.js's canopy fade tests
// exactly these (canopyTreeLeaves).
export const BOUGH_LEAF_CLEAR = 1.45;   // the lowest leaf over a bough's walking surface: a squirrel and a hand
export function canopyBoughLeaves(rec) {
  const out = [];
  const look = treeLook(rec);
  const s = canopyTreeShape(rec);
  for (const [k, L] of (rec.limbs || []).entries()) {
    const [x0, y0, dx, dy, n, H] = L;
    // (an airy tree, the birch: a smaller mass over EVERY cell of the bough from the second on, so a long pale
    // bough is hung with leaves along its length rather than bare between two balls; cozy pass)
    const picks = look.airy ? [n - 1, ...Array.from({ length: Math.max(0, n - 2) }, (_, i) => n - 2 - i)] : [n - 1, Math.max(0, Math.round(n / 2) - 1)];
    for (const [j, i] of [...new Set(picks)].entries()) {
      const u = dhash(x0 + i * dx, y0 + i * dy, 4700 + k * 7 + j);
      const w = tileToWorld(x0 + i * dx, y0 + i * dy);
      const r = (look.airy ? (j ? 1.45 : 2.0) : 2.7) * look.boughLeaf * (0.88 + 0.24 * u);
      const flat = s.flat * 0.95;
      // the tip's mass swallows the end of the bough (which runs half a tile past its last cell), so
      // the bough goes INTO the leaves; the mass over its middle rides clear above the walkway
      // (a bough that leads up to a terrace: its end is the step onto the land, so the leaves stand back from it, smaller)
      if (j === 0 && rec.ups && rec.ups.includes(k)) { const q = r * 0.6, side = u > 0.5 ? 1 : -1; out.push({ x: w.x - dx * TILE * 1.4 + dy * side * 1.5, y: H + BOUGH_LEAF_CLEAR + q * flat, z: w.z - dy * TILE * 1.4 + dx * side * 1.5, r: q, flat }); }
      else if (j === 0) out.push({ x: w.x + dx * 1.6, y: H + r * flat * 0.55, z: w.z + dy * 1.6, r, flat });
      else out.push({ x: w.x, y: H + BOUGH_LEAF_CLEAR + r * flat, z: w.z, r, flat });
    }
  }
  return out;
}
// Every leaf volume of a canopy tree, as the canopy fade takes them: the crown's ellipsoid and the
// bough masses. A crown tree's boughs go far past its crown, so a lid test on the crown alone
// would let a bough's leaves stand between the lens and a squirrel on the next bough.
export function canopyTreeLeaves(rec) {
  const s = canopyTreeShape(rec);
  return [{ x: s.cx, y: s.cy, z: s.cz, r: s.cr, ry: s.cr * s.flat },
    ...canopyBoughLeaves(rec).map((m) => ({ x: m.x, y: m.y, z: m.z, r: m.r, ry: m.r * m.flat }))];
}
// A HEAP OF LEAVES to jump down into (shared/terraces.js): autumn colours, so it is seen from the brink above.
const PILE_LEAVES = [0xd9832b, 0xc8602a, 0xe0a83a, 0xb5482c];
function leafPile(rec) {
  const g = new THREE.Group(), w = tileToWorld(rec.tx, rec.ty), u = (k) => dhash(rec.tx | 0, rec.ty | 0, 5200 + k);
  for (const [dx, dz, r, hi, c] of [[0, 0, 1.75, 0.62, 0], [0.95, 0.5, 1.05, 0.42, 2], [-0.9, 0.65, 1.1, 0.4, 1], [0.1, -1.0, 1.1, 0.38, 3]]) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), std(PILE_LEAVES[c])), p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) { const n = 0.9 + 0.2 * dhash(Math.round(p.getX(i) * 9), Math.round(p.getZ(i) * 9), 5300 + Math.round(p.getY(i) * 9)); p.setXYZ(i, p.getX(i) * n, p.getY(i) * n, p.getZ(i) * n); }
    m.scale.set(r, hi, r); m.position.set(w.x + dx, 0.02, w.z + dz); m.castShadow = m.receiveShadow = true; g.add(m);
  }
  for (let k = 0; k < 34; k++) {   // loose ones over it and round about
    const a = u(k * 4) * 6.283, q = 0.3 + u(k * 4 + 1) * 2.3, m = new THREE.Mesh(new THREE.CircleGeometry(0.13 + 0.07 * u(k * 4 + 2), 5), std(PILE_LEAVES[k % 4], { side: THREE.DoubleSide }));
    m.position.set(w.x + Math.cos(a) * q, Math.max(0.05, 0.68 * (1 - (q / 1.7) ** 2)) + 0.04, w.z + Math.sin(a) * q);
    m.rotation.set(-Math.PI / 2 + (u(k * 4 + 3) - 0.5) * 1.3, 0, a); g.add(m);
  }
  return g;
}
const RIBBON = 0xd23b2e;
function ribbon(g, x, y, z, r, yaw, s = 1) {
  const cloth = std(RIBBON, { side: THREE.DoubleSide }), band = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.0, r * 1.03, 0.34 * s, 20, 1, true), cloth);
  band.position.set(x, y, z); g.add(band);
  for (let q = 0; q < 4; q++) {      // a knot on each side, so one shows from wherever you stand
    const a = yaw + q * Math.PI / 2, kx = x + Math.sin(a) * r * 1.04, kz = z + Math.cos(a) * r * 1.04;
    const knot = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17 * s, 1), cloth); knot.position.set(kx, y, kz); g.add(knot);
    for (const e of [-1, 1]) { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.2 * s, 0.95 * s, 1, 3), cloth); t.position.set(kx + Math.cos(a) * e * 0.14 * s + Math.sin(a) * 0.06, y - 0.52 * s, kz - Math.sin(a) * e * 0.14 * s + Math.cos(a) * 0.06); t.rotation.set(0.08, a, e * 0.2, 'YXZ'); g.add(t); }
  }
}
function canopyTree(rec) {
  const g = new THREE.Group();
  const s = canopyTreeShape(rec);
  const look = treeLook(rec);
  const seed = Math.round(rec.tx) * 131 + Math.round(rec.ty) * 7;
  // The bole leans about its own FOOT, so the foot never moves and the lean can never walk a
  // trunk off the solid footprint the placing lane guaranteed.
  const axis = new THREE.Vector3(Math.sin(s.tilt) * Math.cos(s.dir), Math.cos(s.tilt), Math.sin(s.tilt) * Math.sin(s.dir));
  const sp = treeSpecies(rec);
  const bole = new THREE.Mesh(knobBole(new THREE.CylinderGeometry(s.rr * s.taper, s.rr, s.boleLen, s.seg + 2, 1, true), look.knob, seed), std(sp.bark));   // open: its top is inside the crown, its foot on the soil
  bole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  bole.position.set(s.x + axis.x * s.boleLen / 2, axis.y * s.boleLen / 2, s.z + axis.z * s.boleLen / 2);
  bole.castShadow = true;
  g.add(bole);
  if (rec.ups && rec.ups.length) {
    const at = (y) => { const k = y / (axis.y * s.boleLen); return { x: s.x + axis.x * s.boleLen * k, z: s.z + axis.z * s.boleLen * k, r: s.rr * (1 + (s.taper - 1) * k) }; }, b = at(2.1);
    ribbon(g, b.x, 2.1, b.z, b.r * (1.005 + (look.knob || 0) * 0.35), Math.PI / 4);
    for (const k of rec.ups) { const [lx, ly, dx, dy, n, H] = rec.limbs[k]; for (const e of [-1, 1]) { const w = tileToWorld(lx + dx * (n - 1), ly + dy * (n - 1)), px = w.x - dy * e * 0.95, pz = w.z - dx * e * 0.95; const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.5, 6), std(0x6d4727)); post.position.set(px, H + 0.6, pz); g.add(post);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.34), std(RIBBON, { side: THREE.DoubleSide })); flag.position.set(px + 0.27, H + 1.15, pz); flag.rotation.set(0, 0.3, -0.12); g.add(flag); } }
  }
  const bark = std(sp.bark);
  // THE ROOT FLARE: wedges off the foot out to the edge of the trunk's own cells (the footprint is
  // every cell whose nearest point is within r + 0.15 tiles, so a root to r + 0.12 never reaches a
  // cell a squirrel can stand on).
  const reach = (s.r + 0.12) * TILE;
  for (let k = 0; k < look.roots; k++) {
    const a = dhash(rec.tx | 0, rec.ty | 0, 4800) * Math.PI * 2 + (k / look.roots) * Math.PI * 2 + (dhash(rec.tx | 0, rec.ty | 0, 4801 + k) - 0.5) * 0.5;
    const hi = look.rootH * (0.75 + 0.5 * dhash(rec.tx | 0, rec.ty | 0, 4810 + k));
    const m = new THREE.Mesh(finGeometry(a, s.rr * 0.7, reach, hi, s.rr * 0.42), bark);
    m.position.set(s.x, 0, s.z);
    m.castShadow = true;
    g.add(m);
  }
  // TIER 1 · the decorative limbs off the lower bole, on a tree you do NOT climb into (the Drey's
  // wood). A crown tree's branches are its walkable boughs; a second set of sticks under them was
  // the "pipes ending in puffs" the pass was asked to remove.
  if (!(rec.limbs && rec.limbs.length)) {
    for (const L of s.limbs) {
      const ox = Math.cos(L.az), oz = Math.sin(L.az);
      const up = axis.clone().multiplyScalar(L.y0);
      const barkR = s.rr * (1 - (1 - s.taper) * (L.y0 / Math.max(1, s.boleLen))) * 0.82;
      const p0 = new THREE.Vector3(s.x + up.x + ox * barkR, up.y, s.z + up.z + oz * barkR);
      const step = (p, ang, len) => new THREE.Vector3(
        p.x + ox * Math.cos(ang) * len, p.y + Math.sin(ang) * len, p.z + oz * Math.cos(ang) * len);
      const p1 = step(p0, L.ang, L.len * 0.56);
      const p2 = step(p1, L.ang - L.droop, L.len * 0.52);
      g.add(limbSeg(p0, p1, L.rBase * 0.62, L.rBase, bark));
      g.add(limbSeg(p1, p2, L.rBase * 0.16, L.rBase * 0.62, bark));
      // the tuft is a small leaf MASS now (two lumps), tagged as before: it rides the canopy layer
      // and is not part of the crown the fade tests
      for (let j = 0; j < 1; j++) {
        const tuft = new THREE.Mesh(leafMassGeo(L.tuft * (j ? 0.75 : 1.25), seed + 31 * j + Math.round(L.az * 100), look.lump, 0), std(sp.leaf[(s.shade + j) % sp.leaf.length], { flatShading: true }));
        tuft.position.set(p2.x + (j ? ox * L.tuft * 0.7 : 0), p2.y + (j ? L.tuft * 0.45 : 0), p2.z + (j ? oz * L.tuft * 0.7 : 0));
        tuft.castShadow = true;
        tuft.userData.canopy = true;
        tuft.userData.canopyTuft = true;
        g.add(tuft);
      }
    }
  }
  // THE CROWN: the ellipsoid's own masses (canopyTreeShape's puffs, the bounds test/treeheight.mjs
  // and the fade hold), lumpy, and a top layer between them so the crown is full rather than one
  // ball with satellites.
  const leafMesh = (r, flat, x, y, z, shade, sd) => {
    const m = new THREE.Mesh(leafMassGeo(r, sd, look.lump), std(sp.leaf[shade % sp.leaf.length], { flatShading: true }));
    m.scale.set(1, flat, 1);
    m.position.set(x, y, z);
    m.userData.canopy = true;
    m.castShadow = true;
    return m;
  };
  for (let k = 0; k < s.puffs.length; k++) {
    const p = s.puffs[k];
    g.add(leafMesh(p.r * (look.airy && k ? 0.85 : 1), s.flat, s.cx + p.dx, s.cy + p.dy, s.cz + p.dz, s.shade + k, seed + k * 13));
  }
  for (let k = 0; k < (rec.limbs && rec.limbs.length ? 3 : 0); k++) {
    const a = dhash(rec.tx | 0, rec.ty | 0, 4900) * 6.28 + k * 2.094;
    const r = s.cr * 0.5;
    g.add(leafMesh(r, s.flat, s.cx + Math.cos(a) * s.cr * 0.42, s.cy + s.cr * s.flat * 0.4, s.cz + Math.sin(a) * s.cr * 0.42, s.shade + k + 1, seed + 500 + k));
  }
  // …and the masses out along the walkable boughs, so each bough ends inside the leaves
  canopyBoughLeaves(rec).forEach((m, k) => g.add(leafMesh(m.r, m.flat, m.x, m.y, m.z, s.shade + k + 2, seed + 900 + k)));
  return g;
}

// Is this tile inside the footprint of a canopy tree the level authored? The placing lane makes a
// canopy tree's footprint SOLID NON-WALKABLE ground, and the natural way to make ground solid and
// climbable at once is the `bark` tile type: that is what the town's own trunks use, and it is
// what lets a squirrel climb a canopy trunk and mantle onto a walkable bough (tier 2, world.js).
// But bark is also exactly what climbTrunkClusters sweeps for, so without this rule a climbable
// canopy tree is drawn TWICE: a six-unit bole with a climbTree's thinner bole and its own canopy
// standing inside it. The canopy tree wins, because it is the authored body and the bigger one.
// The margin is a tile, so the ring of bark a thick trunk is usually drawn with counts as its own.
export function canopyCovers(pois, cx, cy, margin = 1) {
  for (const t of (pois && pois.canopyTrees) || []) {
    const r = Math.min(CANOPY_TREE_R_MAX, Math.max(CANOPY_TREE_R_MIN, Number(t.r) || CANOPY_TREE_R_MIN));
    if (Math.hypot(cx - t.tx, cy - t.ty) <= r + margin) return true;
  }
  return false;
}

// ── THE BARK A WALKABLE BOUGH LEAVES ───────────────────────────────────────────────────
// world.js draws a tier-2 bough as a limb whose butt is buried in the trunk it springs from, and
// "buried" has to be measured against the bole the builders in THIS file actually draw. A canopy
// tree's bole leans and tapers, a climb trunk's is 0.78 of its footprint by the top, and a great
// trunk is a disc. Getting it wrong is visible from the street: on a three-tile trunk a limb
// rooted at a fixed depth stops a metre short of the bark and hangs in the air with daylight
// behind it. So the anchors come from here, where those numbers live, instead of being restated
// in the renderer, and each one carries the bark and leaf colours its own tree is drawn in.
//
// A great trunk is anchored on its SOLID DISC (pois.trunk.r) rather than its drawn flare: the
// disc is what the level authored, both great-trunk builders (the plain greatTree here and E5's
// buttressed bole in world.js) draw wider than it, so a butt buried against the disc is inside
// the bark whichever one draws it.
export function boughAnchors(dungeon) {
  const pois = (dungeon && dungeon.pois) || {};
  const out = [];
  for (const t of (pois.canopyTrees || [])) {
    const s = canopyTreeShape(t);
    const lean = Math.tan(s.tilt);
    out.push({
      kind: 'canopyTree', leafy: !!(t.limbs && t.limbs.length), x: s.x, z: s.z, ground: 0, top: s.boleLen * Math.cos(s.tilt),
      lx: lean * Math.cos(s.dir), lz: lean * Math.sin(s.dir),   // how far the axis has leaned, per unit of height
      r0: s.rr, r1: s.rr * s.taper, bark: treeSpecies(t).bough || treeSpecies(t).bark, leaf: treeSpecies(t).leaf[s.shade],
    });
  }
  const greats = [pois.trunk, pois.trunk2].filter(Boolean);
  for (const cl of climbTrunkClusters(dungeon)) {
    if (greats.some((a) => Math.hypot(cl.cx - a.cx, cl.cy - a.cy) <= (a.r || 0) + 2)) continue;  // the great bole's own bark ring
    if (canopyCovers(pois, cl.cx, cl.cy)) continue;                                              // drawn as a canopy tree instead
    if (ringTreeAt(pois, cl.cx, cl.cy)) continue;                                                // a ring tree (no boughs authored on one yet)
    const w = tileToWorld(cl.cx, cl.cy);
    const rr = Math.max(0.5, cl.r) * TILE;
    out.push({
      kind: 'climbTree', x: w.x, z: w.z, ground: cl.ground, top: cl.h + CLIMB_TRUNK_ABOVE,
      lx: 0, lz: 0, r0: rr, r1: rr * 0.78, bark: CLIMB_TRUNK_BARK, leaf: VILLAGE_LEAF[0],
    });
  }
  for (const t of greats) {
    const w = tileToWorld(t.cx, t.cy);
    const rr = (t.r || 1) * TILE;
    out.push({ kind: 'greatTree', x: w.x, z: w.z, ground: 0, top: null, lx: 0, lz: 0, r0: rr, r1: rr, bark: 0x5a4028, leaf: TOWN_LEAF[0] });
  }
  return out;
}

// Where that trunk's bark stands at height y: the axis it has leaned to by then, and its radius
// there. Pure, so the renderer and the test ask the same question of the same numbers. `top` null
// means a bole with no taper to interpolate along (a great trunk's disc).
export function barkAt(a, y) {
  const span = Number.isFinite(a.top) ? Math.max(1, a.top - a.ground) : 0;
  const t = span ? Math.min(1, Math.max(0, (y - a.ground) / span)) : 0;
  return { x: a.x + a.lx * (y - a.ground), z: a.z + a.lz * (y - a.ground), r: a.r0 + (a.r1 - a.r0) * t };
}

export const CORNER_TREE_CLEAR = 4;   // tiles from a climb-trunk centre

export function cornerTreeExcluded(dungeon, tx, ty, clusters) {
  const pois = (dungeon && dungeon.pois) || {};
  if (layersAt(dungeon, tx, ty).length) return true;   // a trunk never stands where a squirrel can
  for (const t of [pois.trunk, pois.trunk2]) {
    if (t && Math.hypot(tx - t.cx, ty - t.cy) <= (t.r || 0)) return true;
  }
  for (const c of (clusters || [])) {
    if (Math.hypot(tx - c.cx, ty - c.cy) <= (c.r || 0) + CORNER_TREE_CLEAR) return true;
  }
  for (const h of (pois.huts || [])) {
    const { spanX, spanY } = hutFootprint(h);
    if (tx >= h.tx && tx < h.tx + spanX && ty >= h.ty && ty < h.ty + spanY) return true;
  }
  return false;
}

// ── E4 · THE HUT, AND E4b · THE LANTERN STRING ────────────────────────────────────────
// A tree top village is only a village because somebody lives in it, and the two pieces that
// say so are a lit window at head height above you and a line of lanterns strung between two
// trunks. Both are pure geometry on the merge path, and both put their warm colour in an UNLIT
// bucket, which is not a look choice: an unlit bucket never enters `bands`, so the band fade
// that dissolves every deck over your head at play zoom cannot dissolve the lights the eye is
// supposed to follow upward. That is E6's first half, satisfied by construction.

// A hut's footprint in cells. `w` runs along the ring the hut stands on and `d` is its depth,
// defaulting to `w` so the v2 prototype's `{w: 2}` is the 2 by 2 pad hut it was authored as;
// v3's ring strips author `d: 1` and, when the ring runs north to south there, `axis: 'z'`.
function hutFootprint(h) {
  const w = Math.max(1, h.w || 2);
  const dep = Math.max(1, h.d != null ? h.d : w);
  const alongX = (h.axis || 'x') === 'x';
  return { spanX: alongX ? w : dep, spanY: alongX ? dep : w };
}

const HUT_WALL = 0x8a6a42;
const HUT_TIMBER = 0x5d3c22;   // roof AND door: one colour is one bucket, and a door is trim
const WARM_LIGHT = 0xffd06a;   // the ink props.js lanternpost and lanternstring already use
const HUT_WALL_H = 2.2;
const HUT_RIDGE_H = 1.5;       // so a hut is 3.7 tall, which is what the canopy clearance assumes
const FACE_DIR = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };

function hut(rec) {
  if (rec.style === 'treehouse') return treehouseHut(rec);
  const g = new THREE.Group();
  const { spanX, spanY } = hutFootprint(rec);
  const a = tileToWorld(rec.tx, rec.ty);
  const cx = a.x + (spanX - 1) * TILE / 2;
  const cz = a.z + (spanY - 1) * TILE / 2;
  const h = Number.isFinite(rec.h) ? rec.h : 0;
  const wx = spanX * TILE * 0.92, wz = spanY * TILE * 0.92;
  const walls = new THREE.Mesh(new THREE.BoxGeometry(wx, HUT_WALL_H, wz), std(HUT_WALL));
  walls.position.set(cx, h + HUT_WALL_H / 2, cz);
  walls.castShadow = true;
  g.add(walls);
  const eaveX = spanX * TILE * 0.55, eaveZ = spanY * TILE * 0.55;   // a little proud of the wall
  let roof;
  if (rec.roof === 'cone') {
    roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(eaveX, eaveZ) * 1.36, 1.6, 6), std(HUT_TIMBER));
    roof.position.set(cx, h + HUT_WALL_H + 0.8, cz);
  } else {
    // A three-sided cylinder laid on its side IS a gable: one edge up, one face down. Build it
    // with the ridge along the hut's long axis, then squash it in y, because an equilateral
    // section on a 4-unit hut would put the ridge 3.8 units up and the hut would be all roof.
    const ridgeAlongX = spanX >= spanY;
    const r = (ridgeAlongX ? eaveZ : eaveX) / Math.sin(Math.PI / 3);
    const geo = new THREE.CylinderGeometry(r, r, (ridgeAlongX ? spanX : spanY) * TILE * 1.05, 3);
    geo.rotateZ(-Math.PI / 2);            // the cylinder axis lies down along x
    geo.rotateX(-Math.PI / 2);            // and its ridge edge comes to the top
    geo.scale(1, HUT_RIDGE_H / (1.5 * r), 1);
    if (!ridgeAlongX) geo.rotateY(Math.PI / 2);
    roof = new THREE.Mesh(geo, std(HUT_TIMBER));
    roof.position.set(cx, h + HUT_WALL_H + HUT_RIDGE_H / 3, cz);
  }
  roof.castShadow = true;
  g.add(roof);
  // The door faces the walking L of the pad (extractDecor works out which side that is), and
  // the window goes on a side face, so from the floor you read a lit hut side-on rather than
  // staring into a doorway that is never open.
  const dir = FACE_DIR[rec.face] || FACE_DIR.s;
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.5, 0.12), std(HUT_TIMBER));
  door.position.set(cx + dir[0] * (wx / 2 + 0.06), h + 0.75, cz + dir[1] * (wz / 2 + 0.06));
  if (dir[0]) door.rotation.y = Math.PI / 2;
  g.add(door);
  const wd = dir[0] ? [0, 1] : [1, 0];
  const win = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.6, 0.08), new THREE.MeshBasicMaterial({ color: WARM_LIGHT }));
  win.position.set(cx + wd[0] * (wx / 2 + 0.05), h + 1.4, cz + wd[1] * (wz / 2 + 0.05));
  if (wd[0]) win.rotation.y = Math.PI / 2;
  g.add(win);
  return g;
}

// TREE-ART · THE TREEHOUSE (a hut with `style: 'treehouse'`): the reference parks' cabin, made cute.
// Plank walls a little narrower than the strip, a steep roof with deep eaves and a curl of a
// ridge, a ROUND window glowing on the side, a framed door, and a little porch in front of the door
// (a step of planks, two posts, a short awning) with a lantern. Drawn on the strip the level
// authored and no further: the porch stands on the walkway cell in front of the door, which the
// door face rule (hutDoorFace) already chose because it walks on at the hut's height.
const HUT_PLANK = 0x9a7448;
const HUT_ROOF = 0x7a3b2a;      // a warm red-brown shingle, the colour the eye finds first
function treehouseHut(rec) {
  const g = new THREE.Group();
  const { spanX, spanY } = hutFootprint(rec);
  const a = tileToWorld(rec.tx, rec.ty);
  const cx = a.x + (spanX - 1) * TILE / 2, cz = a.z + (spanY - 1) * TILE / 2;
  const h = Number.isFinite(rec.h) ? rec.h : 0;
  const wx = spanX * TILE * 0.8, wz = spanY * TILE * 0.8, wallH = 2.0;
  const walls = new THREE.Mesh(new THREE.BoxGeometry(wx, wallH, wz), std(HUT_PLANK));
  walls.position.set(cx, h + wallH / 2, cz);
  walls.castShadow = true;
  g.add(walls);
  // the steep roof: a gable along the long axis, deep eaves, ridge 2.1 over the wall top
  const ridgeAlongX = spanX >= spanY;
  const half = (ridgeAlongX ? wz : wx) / 2 + 0.55;
  const len = (ridgeAlongX ? wx : wz) + 0.9;
  const rise = 2.1;
  const shape = new THREE.Shape([new THREE.Vector2(-half, 0), new THREE.Vector2(half, 0), new THREE.Vector2(0.12, rise), new THREE.Vector2(-0.12, rise)]);
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  roofGeo.translate(0, 0, -len / 2);
  if (ridgeAlongX) roofGeo.rotateY(Math.PI / 2);
  const roof = new THREE.Mesh(roofGeo, std(HUT_ROOF, { flatShading: true }));
  roof.position.set(cx, h + wallH - 0.05, cz);
  roof.castShadow = true;
  g.add(roof);
  const dir = FACE_DIR[rec.face] || FACE_DIR.s;
  const out = (k) => [cx + dir[0] * (wx / 2 + k), cz + dir[1] * (wz / 2 + k)];
  // the door and its frame
  const [dxp, dzp] = out(0.05);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.45, 0.1), std(HUT_TIMBER));
  door.position.set(dxp, h + 0.73, dzp);
  if (dir[0]) door.rotation.y = Math.PI / 2;
  g.add(door);
  // the round window on a side face, warm and unlit
  const wd = dir[0] ? [0, 1] : [1, 0];
  const win = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 14), new THREE.MeshBasicMaterial({ color: WARM_LIGHT }));
  win.rotation.set(Math.PI / 2, 0, wd[0] ? Math.PI / 2 : 0);
  win.position.set(cx + wd[0] * (wx / 2 + 0.04), h + 1.25, cz + wd[1] * (wz / 2 + 0.04));
  g.add(win);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.06, 5, 14), std(HUT_TIMBER));
  frame.rotation.copy(win.rotation); frame.rotateX(Math.PI / 2);
  frame.position.copy(win.position);
  g.add(frame);
  // the porch: a plank step in front of the door, two posts and an awning, a lantern by the door
  const [px, pz] = out(0.55);
  const across = dir[0] ? [0, 1] : [1, 0];
  const step = new THREE.Mesh(new THREE.BoxGeometry(dir[0] ? 1.0 : 1.5, 0.12, dir[0] ? 1.5 : 1.0), std(HUT_PLANK));
  step.position.set(px, h + 0.06, pz);
  g.add(step);
  const [ax2, az2] = out(0.95);
  for (const sd of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.75, 0.1), std(HUT_TIMBER));
    post.position.set(ax2 + across[0] * sd * 0.7, h + 0.88, az2 + across[1] * sd * 0.7);
    g.add(post);
  }
  const awn = new THREE.Mesh(new THREE.BoxGeometry(dir[0] ? 1.1 : 1.7, 0.1, dir[0] ? 1.7 : 1.1), std(HUT_ROOF, { flatShading: true }));
  awn.position.set(px, h + 1.8, pz);
  awn.rotation.set(dir[1] * 0.25, 0, -dir[0] * 0.25);
  g.add(awn);
  const lamp = new THREE.Mesh(acornLamp(0.46), new THREE.MeshBasicMaterial({ color: WARM_LIGHT, vertexColors: true }));
  lamp.position.set(ax2 + across[0] * 0.7, h + 1.45, az2 + across[1] * 0.7);
  g.add(lamp);
  return g;
}

// AN ACORN LANTERN, `h` tall, centred: a lit nut in dark ribs under a scaled cap with a stalk to hang by. All one
// unlit shape: its colours multiply the warm light it is made of, so the lamplight buckets and halos still know it.
const lampGeo = new Map();
export function acornLamp(h) {
  if (lampGeo.has(h)) return lampGeo.get(h);
  const v = [], c = [], N = 8, L = [[0.03, -0.56, 0], [0.2, -0.42, 0], [0.37, -0.12, 0], [0.4, 0.12, 0], [0.5, 0.13, 1], [0.47, 0.27, 1], [0.27, 0.43, 1], [0.06, 0.48, 1], [0.045, 0.66, 1]];
  const put = (k, ...ps) => { for (const p of ps) { v.push(p[0] * h, p[1] * h, p[2] * h); c.push(...k); } };
  const at = (l, a, o = 0) => [Math.cos(a) * (L[l][0] + o), L[l][1], Math.sin(a) * (L[l][0] + o)];
  for (let l = 0; l < L.length - 1; l++) for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, b = (i + 1) / N * Math.PI * 2, wood = L[l + 1][2], lit = [0.72, 1.02, 1.0][l], k = wood ? ((x) => [0.3 * x, 0.22 * x, 0.2 * x])((l === 3 ? 0.55 : 0.8 + 0.25 * ((i + l) % 2)) + 0.12 * (l - 4)) : [1, lit * 0.98, lit * 0.92];
    put(k, at(l, a), at(l + 1, b), at(l, b)); put(k, at(l, a), at(l + 1, a), at(l + 1, b));
    if (l < 3 && i % 2 === 0) { const w = 0.1; put([0.3, 0.2, 0.16], at(l, a - w, 0.02), at(l + 1, a + w, 0.02), at(l, a + w, 0.02)); put([0.3, 0.2, 0.16], at(l, a - w, 0.02), at(l + 1, a - w, 0.02), at(l + 1, a + w, 0.02)); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals(); lampGeo.set(h, g); return g;
}

// E4b · a catenary between two trunk tops: eight straight runs of cord with four lanterns hung
// under it. The dip is the shape props.js's lanternstring already uses, capped so a long span
// across the town does not sag into the deck below it.
const LANTERN_CORD = 0xa0824e;   // the E1 rail colour, so cord and rope share one bucket
function lanternString(rec) {
  const g = new THREE.Group();
  const a = tileToWorld(rec.ax, rec.ay);
  const b = tileToWorld(rec.bx, rec.by);
  const y0 = Number.isFinite(rec.ah) ? rec.ah : 0;
  const y1 = Number.isFinite(rec.bh) ? rec.bh : 0;
  const dip = Math.min(1.2, 0.09 * Math.hypot(b.x - a.x, b.z - a.z));
  const at = (t) => new THREE.Vector3(
    a.x + (b.x - a.x) * t,
    y0 + (y1 - y0) * t - dip * Math.sin(Math.PI * t),
    a.z + (b.z - a.z) * t,
  );
  const cord = std(LANTERN_CORD);
  for (let i = 0; i < 8; i++) g.add(cylBetween(at(i / 8), at((i + 1) / 8), 0.035, cord));
  const warm = new THREE.MeshBasicMaterial({ color: WARM_LIGHT, vertexColors: true });
  for (const t of [0.2, 0.4, 0.6, 0.8]) {
    const p = at(t);
    const m = new THREE.Mesh(acornLamp(0.62), warm);
    m.position.set(p.x, p.y - 0.3, p.z);
    g.add(m);
  }
  return g;
}

// Which face a hut's door goes on: the side where the pad continues at the hut's own height, so
// the door opens onto the walking L rather than onto a drop. Ties break in n, e, s, w order and
// a hut with no walkable side at all still gets a door, on the south face, rather than none.
export function hutDoorFace(dungeon, h) {
  const { spanX, spanY } = hutFootprint(h);
  const hh = Number.isFinite(h.h) ? h.h : 0;
  for (const [name, dx, dy] of [['n', 0, -1], ['e', 1, 0], ['s', 0, 1], ['w', -1, 0]]) {
    const cells = [];
    if (dx) { const x = dx > 0 ? h.tx + spanX : h.tx - 1; for (let y = h.ty; y < h.ty + spanY; y++) cells.push([x, y]); }
    else { const y = dy > 0 ? h.ty + spanY : h.ty - 1; for (let x = h.tx; x < h.tx + spanX; x++) cells.push([x, y]); }
    const ok = cells.every(([x, y]) => x >= 0 && y >= 0 && x < dungeon.W && y < dungeon.H
      && Math.abs(topHeightAt(dungeon, x, y) - hh) <= STEP_MAX);
    if (ok) return name;
  }
  return 's';
}

const WOOD = 0x6a4a2a;
const STONE = 0x7a756c;
function marketWell(rec) {
  const wp = tileToWorld(rec.tx, rec.ty);
  const well = new THREE.Group();
  well.position.set(wp.x, 0, wp.z);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 1.0, 12), std(STONE)); ring.position.y = 0.5;
  const a = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.6, 6), std(WOOD)); a.position.set(-0.9, 1.5, 0);
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.6, 6), std(WOOD)); b.position.set(0.9, 1.5, 0);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.6, 0.9, 4), std(0x8a5a30)); roof.position.set(0, 3.0, 0); roof.rotation.y = Math.PI / 4;
  well.add(ring, a, b, roof);
  return well;
}
function marketStall(rec) { const sp = tileToWorld(rec.tx, rec.ty); return buildStall({ x: sp.x, z: sp.z, w: 2, awning: rec.awning || 0, face: rec.face, goods: rec.goods }); }
// The Boughmarket's stalls, strings and lamplight in three meshes (market.js): `stalls` are the level's, in tiles.
function marketRow(rec) {
  const c = tileToWorld(rec.cx, rec.cy);
  return buildMarketRow({ hub: { x: c.x, z: c.z, r: rec.r * TILE, y: 9.8 }, rows: rec.rows || [], stalls: rec.stalls.map((s) => {
    const a = tileToWorld(s.tx, s.ty), along = s.face === 's' || s.face === 'n';
    return { ...s, x: a.x + (along ? TILE / 2 : 0), z: a.z + (along ? 0 : TILE / 2), w: 2 * TILE };
  }) });
}
function marketBench(rec) {
  const bp = tileToWorld(rec.tx, rec.ty);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.18, 0.5), std(WOOD));
  seat.position.set(bp.x, 0.55, bp.z);
  return seat;
}
function plazaBush(rec) {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7 + (rec.i % 3) * 0.25, 0), new THREE.MeshStandardMaterial({ color: 0x3f7331, roughness: 1, flatShading: true }));
  m.position.set(rec.x, 0.5, rec.z);
  return m;
}
// A TAPERED cylinder spanning two points: a tree limb, thick at p0 and thinner at p1. Open
// ended, because both ends of every limb this draws are buried (the butt in the bole, the tip
// in its own leaf tuft) and two caps a segment is triangles nobody ever sees.
function limbSeg(p0, p1, r1, r0, mat) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = Math.max(0.01, dir.length());
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 5, 1, true), mat);
  m.position.copy(p0).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  return m;
}
// A thin cylinder spanning two points (for cables / ropes / hangers).
function cylBetween(p0, p1, r, mat) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = Math.max(0.01, dir.length());
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 5), mat);
  m.position.copy(p0).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}
// Suspension-bridge superstructure (the walkway itself is normal bridge planks): two end
// towers, a main cable sagging between their tops on each side, vertical hangers, side ropes.
function spanBridge(rec) {
  const g = new THREE.Group();
  const a = tileToWorld(rec.ax, rec.ay);
  const b = tileToWorld(rec.bx, rec.by);
  const wh = rec.h || 0;
  const towerH = 3.2;
  const topY = wh + towerH;
  const sag = towerH * 0.7;
  const rope = std(0x6b4f2a);
  const cable = std(0x241c12);
  const towerMat = std(0x4a3420);
  for (const p of [a, b]) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.4, towerH + 1, 0.4), towerMat);
    t.position.set(p.x, wh + (towerH + 1) / 2 - 0.2, p.z);
    g.add(t);
  }
  const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
  const len = Math.max(0.01, dir.length());
  const perp = new THREE.Vector3(-dir.z / len, 0, dir.x / len);
  const segs = Math.max(6, Math.min(40, Math.round(len / 1.4)));
  for (const side of [-1, 1]) {
    const ox = perp.x * side * 0.7, oz = perp.z * side * 0.7;
    const at = (t) => new THREE.Vector3(a.x + (b.x - a.x) * t + ox, topY - sag * (1 - (2 * t - 1) ** 2), a.z + (b.z - a.z) * t + oz);
    for (let i = 0; i < segs; i++) {
      const p0 = at(i / segs);
      const p1 = at((i + 1) / segs);
      g.add(cylBetween(p0, p1, 0.05, cable));
      g.add(cylBetween(p0, new THREE.Vector3(p0.x, wh + 0.4, p0.z), 0.03, rope)); // hanger
    }
    g.add(cylBetween(new THREE.Vector3(a.x + ox, wh + 0.45, a.z + oz), new THREE.Vector3(b.x + ox, wh + 0.45, b.z + oz), 0.04, rope)); // side rail
  }
  return g;
}

// Handrails along a stair/ramp — gives a laid stair a visual identity + a pickable mesh, so
// the whole stair selects + deletes as one object (the steps are cleared on delete).
function stairRail(rec) {
  const g = new THREE.Group();
  const a = tileToWorld(rec.ax, rec.ay);
  const b = tileToWorld(rec.bx, rec.by);
  const h0 = rec.h0 || 0;
  const h1 = rec.h1 || 0;
  const rail = std(0x6b4f2a);
  const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
  const len = Math.max(0.01, dir.length());
  const perp = new THREE.Vector3(-dir.z / len, 0, dir.x / len);
  for (const side of [-1, 1]) {
    const ox = perp.x * side * 0.6, oz = perp.z * side * 0.6;
    const top0 = new THREE.Vector3(a.x + ox, h0 + 0.7, a.z + oz);
    const top1 = new THREE.Vector3(b.x + ox, h1 + 0.7, b.z + oz);
    g.add(cylBetween(top0, top1, 0.05, rail));
    g.add(cylBetween(new THREE.Vector3(a.x + ox, h0, a.z + oz), top0, 0.05, rail));
    g.add(cylBetween(new THREE.Vector3(b.x + ox, h1, b.z + oz), top1, 0.05, rail));
  }
  return g;
}

export { TREEHOUSE_SIZE };
const TH_PLANK = 0x9a7448, TH_PLANK_DARK = 0x7d5a36, TH_TRIM = 0x5d3c22, TH_ROOF = 0x7a3b2a, TH_ROOF_ALT = 0x4f6b3a;
const TH_STONE = 0x8a8478, TH_ROPE = 0xa0824e, TH_SMOKE = 0xe8e2d6;
const TH_FLOWERS = [0xd8566b, 0xf0c04a, 0xe88fb6, 0xf4f0e8];
const TH_LEAF = 0x5c8a3a;
export function treehouseAnchor(rec) {
  if (Number.isFinite(rec.x) && Number.isFinite(rec.z)) return { x: rec.x, z: rec.z };
  return tileToWorld(rec.tx, rec.ty);
}
function treehouse(rec) {
  const g = new THREE.Group();
  const S = TREEHOUSE_SIZE[rec.size] || TREEHOUSE_SIZE.m;
  const { x: cx, z: cz } = treehouseAnchor(rec);
  const h = Number.isFinite(rec.h) ? rec.h : 0;
  const seed = Number.isFinite(rec.seed) ? rec.seed : Math.round(cx * 13 + cz * 7);
  const rnd = (k) => dhash(seed, k, 5100);
  const turned = Number.isFinite(rec.yaw);   // built looking to +z, then turned about its own middle (at the end)
  if (turned) { g.rotation.y = rec.yaw; g.position.set(cx - (cx * Math.cos(rec.yaw) + cz * Math.sin(rec.yaw)), 0, cz - (cz * Math.cos(rec.yaw) - cx * Math.sin(rec.yaw))); }
  const dir = (turned ? null : FACE_DIR[rec.face]) || FACE_DIR.s;
  const side = dir[0] ? [0, 1] : [1, 0];                     // across the door face
  // the house's own frame: `f` out of the door, `a` across it
  const P = (fx, y, ax) => [cx + dir[0] * fx + side[0] * ax, y, cz + dir[1] * fx + side[1] * ax];
  const along = !!dir[0];                                      // the door looks along x
  const wF = S.d, wA = S.w;                                    // depth (out of the door) and width
  const box = (sf, sy, sa, col, at, extra) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(along ? sf : sa, sy, along ? sa : sf), std(col, extra));
    m.position.set(...at); m.castShadow = true; g.add(m); return m;
  };
  // the deck it stands on, if it brings its own (a round plank platform; decoration over the walked floor)
  if (rec.deck) {
    const d = new THREE.Mesh(new THREE.CylinderGeometry(rec.deck, rec.deck * 0.96, 0.22, 16), std(TH_PLANK_DARK));
    d.position.set(cx, h - 0.11, cz); d.castShadow = true; g.add(d);
  }
  // THE STILT under a house that stands over open ground (an outpost's house cell is solid all the way
  // down: shared/dungeon.js plantCrownOutpost types its ground 'post'), braced to the floor beams
  if (rec.stilt) {
    const g0 = Number.isFinite(rec.ground) ? rec.ground : 0;
    g.add(cylBetween(new THREE.Vector3(cx, g0, cz), new THREE.Vector3(cx, h, cz), 0.32, std(TH_TRIM)));
    for (const [bx, bz] of [[1, 1], [-1, -1]]) {
      const s0 = new THREE.Vector3(cx, h - 2.2, cz), s1 = new THREE.Vector3(...P(bx * wF * 0.42, h - 0.15, bz * wA * 0.42));
      g.add(cylBetween(s0, s1, 0.1, std(TH_TRIM)));
    }
  }
  // walls: a box with a plinth band and corner posts
  box(wF, S.wall, wA, TH_PLANK, P(0, h + S.wall / 2, 0));
  box(wF + 0.12, 0.22, wA + 0.12, TH_PLANK_DARK, P(0, h + 0.11, 0));
  for (const [sf, sa] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) box(0.14, S.wall, 0.14, TH_TRIM, P(sf * wF / 2, h + S.wall / 2, sa * wA / 2));
  // the roof: pointed (a tall four-sided spire, cut square to the walls) or curved (a lathe swept like a
  // witch's hat, the tip leaning a little); deep eaves either way
  const roofCol = rec.c || (rnd(1) < 0.7 ? TH_ROOF : TH_ROOF_ALT);
  const eave = Math.max(wF, wA) / 2 + 0.45;
  let roof;
  if (rec.roof === 'curved') {
    const pts = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector2(eave * Math.pow(1 - t, 1.6) + 0.02, S.roof * 1.15 * t)); }
    pts.unshift(new THREE.Vector2(0.01, 0)); pts.splice(1, 0, new THREE.Vector2(eave, -0.08));
    roof = new THREE.Mesh(new THREE.LatheGeometry(pts, 10), std(roofCol, { flatShading: true }));
    roof.rotation.set((rnd(2) - 0.5) * 0.12, rnd(3) * 6.28, (rnd(4) - 0.5) * 0.12);
  } else {
    // courses of shingles: each row a little wider at its foot than the head of the row below it, and its own shade
    roof = new THREE.Group();
    const R = eave * Math.SQRT2 * 0.92, N = 5, slope = (t) => R * (1 - t) * (1 + 0.1 * t * (1 - t) * -4);
    for (let i = 0; i < N; i++) {
      const row = new THREE.Mesh(new THREE.CylinderGeometry(i === N - 1 ? 0.03 : slope((i + 1) / N), slope(i / N) + (i ? 0.09 : 0), S.roof / N + 0.03, 4, 1), std(new THREE.Color(roofCol).multiplyScalar(0.9 + 0.22 * rnd(30 + i)).getHex(), { flatShading: true }));
      row.position.y = S.roof * (i + 0.5) / N; row.castShadow = true; roof.add(row);
    }
    roof.rotation.y = Math.PI / 4;
  }
  const rg = new THREE.Group(); rg.add(roof); rg.position.set(cx, h + S.wall - 0.02, cz);
  roof.castShadow = true; g.add(rg);
  // a little finial ball on the tip
  const fin = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 5), std(TH_TRIM)); fin.position.set(cx, h + S.wall + S.roof * (rec.roof === 'curved' ? 1.12 : 0.98), cz); g.add(fin);
  // the door, framed, on the face
  box(0.1, S.wall * 0.72, 0.78, TH_TRIM, P(wF / 2 + 0.04, h + S.wall * 0.36, 0));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.05, 5, 4), std(TH_FLOWERS[1])); knob.position.set(...P(wF / 2 + 0.11, h + S.wall * 0.36, 0.25)); g.add(knob);
  // a house that keeps to its own walls: a step, a little roof over the door, a lamp each side of it
  if (turned) {
    box(0.42, 0.14, 1.1, TH_PLANK_DARK, P(wF / 2 + 0.22, h + 0.05, 0));
    const lid = box(0.62, 0.09, 1.25, roofCol, P(wF / 2 + 0.3, h + S.wall * 0.86, 0)); lid.rotation.x = 0.32;
    for (const sa of [-1, 1]) { box(0.3, 0.07, 0.07, TH_TRIM, P(wF / 2 + 0.16, h + S.wall * 0.74, sa * 0.66)); const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.2), new THREE.MeshBasicMaterial({ color: WARM_LIGHT })); lamp.position.set(...P(wF / 2 + 0.3, h + S.wall * 0.62, sa * 0.66)); g.add(lamp); }
  }
  // ROUND WINDOWS on the two side faces (and the back on a large one): warm, framed
  const warm = new THREE.MeshBasicMaterial({ color: WARM_LIGHT });
  const windows = [[0, wA / 2 + 0.04, 1], [0, -wA / 2 - 0.04, -1]];
  if (rec.size === 'l') windows.push([-wF / 2 - 0.04, 0, 0]);
  for (const [wf, wa, sg] of windows) {
    const r = rec.size === 's' ? 0.26 : 0.32;
    const win = new THREE.Mesh(new THREE.CircleGeometry(r, 14), warm);
    const fr = new THREE.Mesh(new THREE.TorusGeometry(r + 0.05, 0.05, 5, 14), std(TH_TRIM));
    const at = P(wf, h + S.wall * 0.6, wa);
    win.position.set(...at); fr.position.set(...at);
    // face outward: the normal along the window's own axis
    const nrm = new THREE.Vector3(wf ? dir[0] * Math.sign(wf) : side[0] * sg, 0, wf ? dir[1] * Math.sign(wf) : side[1] * sg);
    win.lookAt(win.position.clone().add(nrm)); fr.lookAt(fr.position.clone().add(nrm));
    g.add(win, fr);
    // a cross bar, so it reads as a window and not a hole
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, r * 2, 0.04), std(TH_TRIM)); bar.position.copy(win.position).addScaledVector(nrm, 0.02); bar.lookAt(bar.position.clone().add(nrm)); g.add(bar);
    // FLOWER BOXES under the windows
    if (rec.flowers) {
      const fb = new THREE.Mesh(new THREE.BoxGeometry(r * 2.6, 0.18, 0.22), std(TH_PLANK_DARK));
      fb.position.copy(win.position).addScaledVector(nrm, 0.12); fb.position.y -= r + 0.16;
      fb.lookAt(fb.position.clone().add(nrm)); g.add(fb);
      for (let k = 0; k < 5; k++) {
        const fl = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07 + 0.03 * rnd(10 + k), 0), std(k % 2 ? TH_LEAF : TH_FLOWERS[(seed + k) % TH_FLOWERS.length], { flatShading: true }));
        const t = (k / 4 - 0.5) * r * 2.2;
        const tang = new THREE.Vector3(-nrm.z, 0, nrm.x);
        fl.position.copy(fb.position).addScaledVector(tang, t); fl.position.y += 0.14 + 0.04 * rnd(20 + k);
        g.add(fl);
      }
    }
  }
  // THE CHIMNEY, a stone stack through the roof on the back half, and a wisp of smoke over it
  if (rec.chimney) {
    const at = P(-wF * 0.22, 0, wA * 0.24);
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.42, S.roof * 0.9, 0.42), std(TH_STONE, { flatShading: true }));
    ch.position.set(at[0], h + S.wall + S.roof * 0.45, at[2]); ch.castShadow = true; g.add(ch);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.1, 0.54), std(TH_TRIM)); cap.position.set(at[0], h + S.wall + S.roof * 0.9 + 0.05, at[2]); g.add(cap);
    for (let k = 0; k < 3; k++) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2 + 0.1 * k, 1), new THREE.MeshBasicMaterial({ color: TH_SMOKE, transparent: true, opacity: 0.42 - 0.1 * k, depthWrite: false }));
      puff.position.set(at[0] + 0.12 * k + 0.08 * Math.sin(seed + k), h + S.wall + S.roof * 0.9 + 0.35 + 0.42 * k, at[2] + 0.06 * k);
      puff.userData.smoke = true; puff.castShadow = false;
      g.add(puff);
    }
  }
  // THE PORCH: planks out from the door, a rail round it, a lamp on a post
  const pd = rec.porch ? 1.1 : 0;
  if (rec.porch) {
    box(pd, 0.14, wA * 0.9, TH_PLANK_DARK, P(wF / 2 + pd / 2, h - 0.07, 0));
    for (const sa of [-1, 1]) {
      box(0.1, 0.8, 0.1, TH_TRIM, P(wF / 2 + pd - 0.05, h + 0.4, sa * wA * 0.42));
      box(pd, 0.08, 0.08, TH_TRIM, P(wF / 2 + pd / 2, h + 0.78, sa * wA * 0.42));
    }
    const lampPost = box(0.08, 1.5, 0.08, TH_TRIM, P(wF / 2 + pd - 0.05, h + 0.75, wA * 0.42));
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.3, 0.24), warm); lamp.position.set(...P(wF / 2 + pd - 0.05, h + 1.6, wA * 0.42)); g.add(lamp);
    void lampPost;
  }
  // THE LADDER down from the porch's edge (or the door's) to `ladderTo`: two ropes and rungs, or two rails
  if (rec.ladder) {
    const top = h, bot = Number.isFinite(rec.ladderTo) ? rec.ladderTo : 0;
    const out = wF / 2 + pd + 0.12;
    const n = Math.max(2, Math.round((top - bot) / 0.45));
    const rope = rec.ladder === 'rope';
    for (const sa of [-0.28, 0.28]) {
      const a = P(out, top + (rope ? 0.1 : 0.5), sa), b = P(out + (rope ? 0.15 : 0.35), bot, sa);
      g.add(cylBetween(new THREE.Vector3(...a), new THREE.Vector3(...b), rope ? 0.03 : 0.06, std(rope ? TH_ROPE : TH_PLANK_DARK)));
    }
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const y = top - (top - bot) * t, f = out + (rope ? 0.15 : 0.35) * t;
      box(0.06, 0.06, 0.62, rope ? TH_PLANK : TH_PLANK, P(f, y, 0));
    }
  }
  // THE BUCKET ON A PULLEY: an arm off the side wall, a wheel, a rope down, a bucket
  if (rec.bucket) {
    const sa = -(wA / 2 + 0.55), y = h + S.wall + 0.05;
    box(0.1, 0.1, 0.7, TH_TRIM, P(wF * 0.2, y, -(wA / 2 + 0.3)));
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.04, 4, 10), std(TH_TRIM)); wheel.position.set(...P(wF * 0.2, y - 0.1, sa)); g.add(wheel);
    const drop = Math.min(2.4, Math.max(0.8, (h - (Number.isFinite(rec.ladderTo) ? rec.ladderTo : 0)) * 0.5));
    g.add(cylBetween(new THREE.Vector3(...P(wF * 0.2, y - 0.2, sa)), new THREE.Vector3(...P(wF * 0.2, y - drop, sa)), 0.02, std(TH_ROPE)));
    const bk = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.26, 8), std(TH_PLANK_DARK)); bk.position.set(...P(wF * 0.2, y - drop - 0.13, sa)); g.add(bk);
  }
  return g;
}
// BUNTING between two points: a sagging cord and little triangle flags in the four flower colours
function bunting(rec) {
  const g = new THREE.Group();
  const a = Number.isFinite(rec.ax) ? { x: rec.ax, z: rec.az } : tileToWorld(rec.atx, rec.aty);
  const b = Number.isFinite(rec.bx) ? { x: rec.bx, z: rec.bz } : tileToWorld(rec.btx, rec.bty);
  const y0 = rec.ah || 0, y1 = rec.bh || 0;
  const L = Math.hypot(b.x - a.x, b.z - a.z), dip = Math.min(1.0, 0.08 * L);
  const at = (t) => new THREE.Vector3(a.x + (b.x - a.x) * t, y0 + (y1 - y0) * t - dip * Math.sin(Math.PI * t), a.z + (b.z - a.z) * t);
  const cord = std(TH_ROPE);
  for (let i = 0; i < 8; i++) g.add(cylBetween(at(i / 8), at((i + 1) / 8), 0.025, cord));
  const n = Math.max(3, Math.round(L / 0.7));
  const yaw = Math.atan2(b.x - a.x, b.z - a.z);
  for (let i = 1; i < n; i++) {
    const p = at(i / n);
    const sh = new THREE.Shape([new THREE.Vector2(-0.16, 0), new THREE.Vector2(0.16, 0), new THREE.Vector2(0, -0.34)]);
    const fl = new THREE.Mesh(new THREE.ShapeGeometry(sh), std(TH_FLOWERS[i % TH_FLOWERS.length], { side: THREE.DoubleSide }));
    fl.position.copy(p); fl.rotation.y = yaw + Math.PI / 2;
    g.add(fl);
  }
  if (rec.lanterns) {
    const warm = new THREE.MeshBasicMaterial({ color: WARM_LIGHT, vertexColors: true });
    for (const t of [0.25, 0.5, 0.75]) { const p = at(t); const m = new THREE.Mesh(acornLamp(0.48), warm); m.position.set(p.x, p.y - 0.45, p.z); g.add(m); }
  }
  return g;
}

export const DECOR_BUILDERS = {
  greatTree, treeDoor, groveTree, framingTree, marketWell, marketStall, marketRow, marketBench, plazaBush, spanBridge, stairRail,
  leafPile, climbTree, climbSpur, hut, lanternString, canopyTree, ringTree, treehouse, furniture, bunting, climbRig,
};
// THE MERGE LIST. A kind in here is built once and folded into world.js's material buckets
// instead of being added to the scene as its own Group. That is not an optimisation detail,
// it is the admission price for the tree top village: the Drey is already the heaviest zone
// in the game at 184 scene meshes, and the town adds tree bodies, huts and lantern strings by
// the dozen. A merged kind costs one draw call per colour for the whole zone, and it gives up
// the per-record pick the editor uses, which is why only the new village kinds are in the set.
export const DECOR_MERGED = new Set(['leafPile', 'climbTree', 'climbSpur', 'hut', 'lanternString', 'canopyTree', 'ringTree', 'treehouse', 'furniture', 'bunting', 'climbRig']);
// Which decor kinds the editor lets you move (tile-addressed ones). World-positioned
// ambient pieces (framing trees, bushes) are placed but not individually picked in v1.
export const DECOR_MOVABLE = new Set(['greatTree', 'treeDoor', 'groveTree', 'marketWell', 'marketStall', 'marketBench']);

// Set-pieces the editor can CREATE (place a fresh one), with sane default params. The
// editor freezes dungeon.decor first, then pushes make(tx,ty). treeDoor is omitted — it
// needs a host trunk, so it's authored, not placed standalone.
export const DECOR_PLACEABLE = {
  greatTree: { label: '🌳 Great Oak', make: (tx, ty) => ({ type: 'greatTree', cx: tx, cy: ty, r: 2.2 }) },
  groveTree: { label: '🌲 Grove Tree', make: (tx, ty) => ({ type: 'groveTree', tx, ty, i: 0 }) },
  framingTree: { label: '🌴 Framing Tree', make: (tx, ty) => { const w = tileToWorld(tx, ty); return { type: 'framingTree', x: w.x, z: w.z, th: 6, i: 0 }; } },
  marketWell: { label: '⛲ Market Well', make: (tx, ty) => ({ type: 'marketWell', tx, ty }) },
  marketStall: { label: '🛖 Market Stall', make: (tx, ty) => ({ type: 'marketStall', tx, ty, awning: 0 }) },
  marketBench: { label: '🪑 Market Bench', make: (tx, ty) => ({ type: 'marketBench', tx, ty }) },
  plazaBush: { label: '🌿 Plaza Bush', make: (tx, ty) => { const w = tileToWorld(tx, ty); return { type: 'plazaBush', x: w.x, z: w.z, i: 0 }; } },
};

// Replicate the exact placement math the old world.js drey block used, emitting records.
// Deterministic per-zone ids (d0, d1, …) so a piece keeps the same id across re-meshes.
export function extractDecor(dungeon, zoneId) {
  const out = [];
  let seq = 0;
  const rec = (o) => ({ id: 'd' + (seq++), ...o });
  const pois = dungeon.pois || {};
  if (zoneId === 'drey' && pois.trunk) {
    const t = pois.trunk;
    const doors = (k, to) => { for (const e of dungeon.exits || []) if (e.to === to) out.push(rec({ type: 'treeDoor', cx: k.cx, cy: k.cy, r: k.r, doorTx: e.tx, doorTy: e.ty, doorY: e.elev ?? topHeightAt(dungeon, e.tx, e.ty) })); };
    doors(t, 'oakheart');
    if (pois.trunk2) { out.push(rec({ type: 'greatTree', cx: pois.trunk2.cx, cy: pois.trunk2.cy, r: pois.trunk2.r })); doors(pois.trunk2, 'roost'); }
    (pois.groveTrees || []).forEach((g, i) => out.push(rec({ type: 'groveTree', tx: g.tx, ty: g.ty, i })));
    const tw = tileToWorld(t.cx, t.cy);
    // THE DECLUTTER PASS · TWELVE TREES, HALF AGAIN AS TALL. Twenty-four trees on one ring at
    // one radius band is a palisade: from the arrival vantage they close the horizon at a
    // uniform height and the Great Oak — the thing this whole zone is built around — has to
    // compete with a hedge of its own children. Twelve of them at 1.5x the height read as a
    // canopy the town sits INSIDE, and the gaps between them are what let the Oak's own crown
    // and the sightline to its door come through. Same ring, same hash, every other tree.
    //
    // E3 · THE RING IS THE PLAZA'S RIM, NOT A LITERAL 35. The twelve framing trees stand AT the
    // edge of the town, which is what makes them read as the canopy the town sits inside rather
    // than as a hedge in the middle distance. On the shipped 84 by 84 Drey the plaza is 34 to 36
    // tiles and the hard-coded 35 happened to be that rim; on a 104 by 104 town with plazaR 44
    // it would plant the whole ring nine tiles INSIDE the built village, through the bridges.
    // So the radius is read from the level, with the shipped 35 as the fallback that keeps every
    // existing zone byte-identical. (The plan's `plazaR - 9` is wrong for that fallback: it would
    // pull the shipped ring in from 35 to 26. The ring radius IS plazaR, with the jitter on top.)
    const ringR = Number.isFinite(pois.plazaR) ? pois.plazaR : 35;
    // fix/tree-collision · A FRAMING TREE HAS TO STAND WHERE NOBODY CAN REACH IT. Decor is drawn
    // and never solid — collision in this game is the tile grid and only the tile grid — so a
    // framing trunk planted on walkable ground is a tree the player walks into and stands inside.
    // The ring is the plaza's RIM, and a rim is walkable: on the Treehouse Drey four of these
    // twelve trunks landed on tiles a squirrel walks over, each with its bark swallowing the
    // whole body. This ring is the one kind that must never be made solid instead — a tree the
    // town is framed BY is scenery, and a solid tile out at the rim is an invisible wall.
    //
    // So each tree slides OUTWARD along its own ray, a quarter tile at a time, until its trunk
    // stands clear of every walkable tile: no tile a body can stand on comes within the trunk's
    // own radius, less the 0.25 units of graze the audit allows where a round trunk meets a
    // square tile (scripts/tree-collision-audit.mjs). Outward rather than sideways, so the ring
    // keeps the spacing and the silhouette the declutter pass chose for it; measured from the
    // level rather than from a second hand-set number, so it re-solves itself when the town is
    // re-laid instead of needing to be re-tuned. The search gives up after ten tiles, which is
    // past the outer wall of any town this generator can draw.
    const FRAME_TRUNK_R = 0.55;                    // framingTree's trunk radiusBottom, above
    const FRAME_CLEAR = FRAME_TRUNK_R - 0.25;      // how far the bark must stay off walkable ground
    const standable = (tx, ty) => layersAt(dungeon, tx, ty).length > 0;
    const distToTile = (x, z, tx, ty) => {
      const dx = Math.max(tx * TILE - x, 0, x - (tx + 1) * TILE);
      const dz = Math.max(ty * TILE - z, 0, z - (ty + 1) * TILE);
      return Math.hypot(dx, dz);
    };
    const trunkClear = (x, z) => {
      const here = worldToTile(x, z);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = here.tx + dx, ty = here.ty + dy;
          if (!standable(tx, ty)) continue;        // a wall, the void or a solid trunk: nobody stands here
          if (distToTile(x, z, tx, ty) < FRAME_CLEAR) return false;
        }
      }
      return true;
    };
    for (let i = 0; i < 24; i += 2) {
      const a = (i / 24) * Math.PI * 2 + (i % 3) * 0.17;
      const r0 = (ringR + ((i * 7) % 5) * 1.5) * TILE;
      let r = r0;
      for (let k = 0; k <= 40; k++) {
        r = r0 + k * TILE * 0.25;
        if (trunkClear(tw.x + Math.cos(a) * r, tw.z + Math.sin(a) * r)) break;
      }
      out.push(rec({ type: 'framingTree', x: tw.x + Math.cos(a) * r, z: tw.z + Math.sin(a) * r, th: (5 + ((i * 5) % 4) * 1.6) * 1.5, i }));
    }
    const mk = pois.market;
    if (mk) {
      // EDITOR E2E: the editor can delete the well (or every stall) with its village-piece handle, and
      // this read `mk.well.tx` unguarded: after deleting the Drey's well, every later village-piece
      // edit threw here ("Cannot read properties of undefined (reading 'tx')"), and nothing drew.
      if (mk.well) out.push(rec({ type: 'marketWell', tx: mk.well.tx, ty: mk.well.ty }));
      for (const s of mk.stalls || []) out.push(rec({ type: 'marketStall', tx: s.tx, ty: s.ty, awning: s.awning }));
      for (const b of mk.benches || []) out.push(rec({ type: 'marketBench', tx: b.tx, ty: b.ty }));
    }
    // THE DECLUTTER PASS · EIGHT BUSHES, AT THE TWO PLACES A BUSH IS PLANTED. Twenty on a
    // golden-angle spiral round the trunk is the definition of scatter: no two of them are
    // near anything, and the frame reads as shrubs sprinkled on a lawn. A town green plants
    // things AT something — the gate you come in by and the well you draw from — so the
    // twenty become two groups of four, ringing those two anchors at a radius that leaves
    // their own tiles clear. Falls back to the old spiral if a zone has neither anchor.
    const clumpAnchors = [pois.meadowGate, mk && mk.well].filter(Boolean).map((a) => tileToWorld(a.tx, a.ty));
    if (clumpAnchors.length) {
      let bi = 0;
      for (const c of clumpAnchors) {
        for (let k = 0; k < 4; k++, bi++) {
          const a = k * 1.9 + bi * 0.31;
          const rr = 4.4 + (k % 2) * 1.7;   // 2.2-3.1 tiles out: clear of the anchor's own ring
          out.push(rec({ type: 'plazaBush', x: c.x + Math.cos(a) * rr, z: c.z + Math.sin(a) * rr, i: bi }));
        }
      }
    } else {
      // The same scaling, for the same reason: this spiral is in WORLD units off the trunk, so on
      // a bigger plaza it would huddle in the middle of a town it was written to ring.
      for (let i = 0; i < 8; i++) {
        const a = i * 2.39996;
        const rr = (32 + (i % 5) * 5) * (ringR / 35);
        out.push(rec({ type: 'plazaBush', x: tw.x + Math.cos(a) * rr, z: tw.z + Math.sin(a) * rr, i }));
      }
    }
  }
  // ── THE TREE TOP VILLAGE (E2, E4, E4b) ───────────────────────────────────────────────
  // A separate block from the Great Oak's, and gated only on the zone, because none of these
  // kinds depends on `pois.trunk`: a town can exist without a great tree in it, and the test's
  // synthetic village does exactly that. Every shipped level has zero climbable cells and no
  // `huts` or `lanternStrings`, so this block emits nothing anywhere but the new Drey.
  //
  // E2 · A BODY FOR EVERY CLIMBABLE TRUNK, and since the zone-walls Lane B pass, in EVERY zone
  // rather than only this one. The tiles are the source of truth, not a POI list: a bark cell
  // renders as a floor tint and nothing else, so without this pass every climbable tree is an
  // invisible pole. Sweeping the grid means the layout may author one bark cell (v2), a 2 by 2 or
  // 3 by 3 core ringed with bark (v3), a radius-4 disc or the First Hollow's two-cell line, and
  // none of them needs a matching entry in `pois`. `pois.climbTrees` is deliberately NOT read: a
  // body that disagreed with the climbable tiles would be a tree you cannot climb or a climb with
  // no tree, and the tiles are what the walker and the latch already believe. Which cluster gets
  // which body (and which is drawn by something else) is climbBodyPlan's one rule. Emitted here,
  // ahead of the village block, so the Drey's records keep their place and their ids.
  // EDITOR E2E: THE VILLAGE PIECES DRAW IN EDITOR-MADE MAPS TOO. The editor's 🛖 Village pieces
  // tool places huts, lantern strings, grove trees, market pieces and tree anchors in ANY map, but
  // every one of them was drawn only in the Drey (the block above, and the hut/lantern gate below),
  // so in a ＋ New map they placed a coloured handle and nothing else. Editor-made maps (ids minted
  // `m-…` by server/leveledit.js uniqueZoneId) now draw them from the same records. Only the pieces
  // the creator placed: the Drey's derived dressing (its framing-tree ring and plaza bushes) and its
  // buttressed Great Oak pass (world.js, keyed to the shipped zones) stay the Drey's. A tree anchor
  // draws the plain great tree the Drey's second oak uses. Every shipped zone is byte-identical.
  const customMap = typeof zoneId === 'string' && zoneId.startsWith('m-');
  if (zoneId === 'boughmarket' && pois.market && pois.trunk) {
    const mk = pois.market;
    if (mk.stalls && mk.stalls.length) out.push(rec({ type: 'marketRow', cx: pois.trunk.cx, cy: pois.trunk.cy, r: pois.trunk.r, stalls: mk.stalls, rows: [[0, 1], [2, 3]] }));
    if (mk.well) out.push(rec({ type: 'marketWell', tx: mk.well.tx, ty: mk.well.ty }));
    for (const b of mk.benches || []) out.push(rec({ type: 'marketBench', tx: b.tx, ty: b.ty }));
  }
  if (customMap) {
    const door = (trunkPoi, doorPoi) => {
      if (!doorPoi) return;
      out.push(rec({ type: 'treeDoor', cx: trunkPoi.cx, cy: trunkPoi.cy, r: trunkPoi.r, doorTx: doorPoi.tx, doorTy: doorPoi.ty, doorY: topHeightAt(dungeon, doorPoi.tx, doorPoi.ty) }));
    };
    for (const [t, dp] of [[pois.trunk, pois.oakdoor], [pois.trunk2, pois.oakdoor2]]) {
      if (t && Number.isFinite(t.cx) && Number.isFinite(t.cy)) { out.push(rec({ type: 'greatTree', cx: t.cx, cy: t.cy, r: t.r })); door(t, dp); }
    }
    (pois.groveTrees || []).forEach((g, i) => out.push(rec({ type: 'groveTree', tx: g.tx, ty: g.ty, i })));
    const mk = pois.market;
    if (mk) {
      if (mk.well) out.push(rec({ type: 'marketWell', tx: mk.well.tx, ty: mk.well.ty }));
      for (const st of mk.stalls || []) out.push(rec({ type: 'marketStall', tx: st.tx, ty: st.ty, awning: st.awning }));
      for (const b of mk.benches || []) out.push(rec({ type: 'marketBench', tx: b.tx, ty: b.ty }));
    }
  }
  const clusters = climbTrunkClusters(dungeon);
  for (const p of climbBodyPlan(dungeon, zoneId, clusters)) if (p.rec) out.push(rec(p.rec));
  // (in every zone: the high land of terraces.js is furnished, and has its heaps to jump into)
  (pois.leafPiles || []).forEach((f, i) => out.push(rec({ type: 'leafPile', tx: f.tx, ty: f.ty, i })));
  (pois.furniture || []).forEach((f, i) => out.push(rec({ type: 'furniture', ...f, i })));
  if (zoneId === 'drey' || customMap) {
    // E4 · the huts, read from `pois.huts` and NOT derived from tiles: which pad cells are a
    // dwelling is an authoring decision, unlike a trunk, which the climbable tiles already state.
    // The door face is the one thing the level does not say, and the dungeon does: it is the side
    // where the pad walks on at the hut's own height.
    // THE DREY PLAYGROUND: a hut with `style: 'kit'` is drawn by the treehouse kit (Lane K), centred on
    // its strip, its door on the face the hut rule picks; every other hut is drawn as it was.
    (pois.huts || []).forEach((hh, i) => {
      if (hh.style === 'kit') {
        if (Number.isFinite(hh.yaw)) { const m = middleOf(hh); out.push(rec({ type: 'treehouse', x: m.x, z: m.z, h: hh.h, yaw: hh.yaw, size: hh.size || 's', roof: hh.roof === 'curved' ? 'curved' : 'pointed', ...(hh.c ? { c: hh.c } : {}), seed: hh.tx * 31 + hh.ty * 7, chimney: true, flowers: true, porch: false, ladder: null, bucket: false, i })); return; }
        const { spanX, spanY } = hutFootprint(hh);
        const a = tileToWorld(hh.tx, hh.ty);
        out.push(rec({ type: 'treehouse', x: a.x + (spanX - 1) * TILE / 2, z: a.z + (spanY - 1) * TILE / 2, h: hh.h,
          size: hh.size || 's', roof: hh.roof === 'curved' ? 'curved' : 'pointed', face: hutDoorFace(dungeon, hh),
          seed: hh.tx * 31 + hh.ty * 7, chimney: true, flowers: true, porch: false, ladder: null, bucket: false, i }));
        return;
      }
      out.push(rec({
        type: 'hut', tx: hh.tx, ty: hh.ty, w: hh.w || 2, d: hh.d, axis: hh.axis,
        h: hh.h, roof: hh.roof || 'pitched', face: hutDoorFace(dungeon, hh), ...(hh.style ? { style: hh.style } : {}), i,
      }));
    });
    // the playground's special treehouses (the playhouse, the workshop lofts, the hidden treehouse)
    (pois.treehouses || []).forEach((t, i) => out.push(rec({ type: 'treehouse', ...(Number.isFinite(t.yaw) ? { ...middleOf(t), yaw: t.yaw } : { tx: t.tx, ty: t.ty }), ...(t.c ? { c: t.c } : {}), h: t.h, size: t.size || 'm',
      roof: t.roof || 'pointed', face: t.face || 's', seed: t.tx * 31 + t.ty * 7, chimney: t.chimney !== false, flowers: t.flowers !== false,
      porch: !!t.porch, ladder: t.ladder || null, ladderTo: t.ladderTo, bucket: !!t.bucket, i })));
    // bunting between trees along the Low Road and the Middle Ring (tile coordinates, heights)
    (pois.bunting || []).forEach((b, i) => out.push(rec({ type: 'bunting', atx: b.ax, aty: b.ay, ah: b.ah, btx: b.bx, bty: b.by, bh: b.bh, lanterns: !!b.lanterns, i })));
    // E4b · the lantern strings. `ah`/`bh` are authored world-Y trunk tops; when a generator
    // stops authoring them, fall back to the trunk cluster's own top plus five, so a string
    // still hangs between two trees rather than collapsing to the floor.
    const topNear = (tx, ty) => {
      let best = null, bestD = Infinity;
      for (const cl of clusters) {
        const dd = Math.hypot(tx - cl.cx, ty - cl.cy);
        if (dd < bestD) { bestD = dd; best = cl; }
      }
      return best && bestD <= (best.r || 0) + 2 ? best.h + 5 : topHeightAt(dungeon, tx, ty) + 5;
    };
    (pois.lanternStrings || []).forEach((s, i) => out.push(rec({
      type: 'lanternString', ax: s.ax, ay: s.ay, bx: s.bx, by: s.by,
      ah: Number.isFinite(s.ah) ? s.ah : topNear(s.ax, s.ay),
      bh: Number.isFinite(s.bh) ? s.bh : topNear(s.bx, s.by), i,
    })));
    // THE RING TREES (the village slice): the bole, its fins and its crown. The round walkway is
    // world.js's (ringDeckLayout); the fit is measured off the tiles here, where the dungeon is.
    // THE DREY PLAYGROUND: a ring record with `body: false` is a DECK-ONLY ring (the great oaks: their
    // boles are drawn by their own passes; world.js still draws the walkway round).
    (pois.ringTrees || []).filter((t) => t.body !== false).forEach((t, i) => out.push(rec({
      type: 'ringTree', cx: t.cx, cy: t.cy, core: t.core, bark: t.bark, deck: t.deck, top: t.top, ...ringTreeFit(dungeon, t), i,
    })));
  }
  // ── THE CANOPY TREES ─────────────────────────────────────────────────────────────────
  // Deliberately NOT gated on the zone, unlike the village block above: the contract is the
  // LIST, not the town. A zone that does not author `pois.canopyTrees` emits nothing and stays
  // byte-identical (which is every shipped level today); a zone that does author one gets its
  // forest wherever it is, and a wood outside the Drey never has to be special-cased in here.
  // Read straight through with no derivation: unlike a climb trunk, whose body must agree with
  // the climbable TILES or you get a tree you cannot climb, a canopy tree is pure scenery on
  // ground the placing lane has already made solid, so the authored entry IS the truth.
  // See canopyTreeShape above for the field meanings, the clamps and the 48-tree budget.
  (pois.canopyTrees || []).forEach((t, i) => out.push(rec({
    type: 'canopyTree', tx: t.tx, ty: t.ty, r: t.r, h: t.h, i,
    ...(t.species ? { species: t.species } : {}),   // feat/trees-into-crown: the look (TREE_SPECIES)
    ...(t.ups ? { ups: t.ups } : {}),
    ...(t.limbs ? { limbs: t.limbs } : {}),         // tree-art: the walkable boughs, so the leaves can ride out along them
  })));
  // ── THE CROWN OUTPOSTS (cozy treehouses) ─────────────────────────────────────────────
  // Not gated on the zone either: the list is the contract (shared/dungeon.js plantCrownOutpost).
  // The house stands on its own stilt over its solid cell at the deck's height; a string of bunting
  // runs from its eave to the bole, and a lantern string from its eave out to the perch's pole.
  for (const o of pois.outposts || []) {
    const S = TREEHOUSE_SIZE[o.size] || TREEHOUSE_SIZE.s;
    const seed = (o.tx * 73856093) ^ (o.ty * 19349663);
    out.push(rec({ type: 'treehouse', tx: o.tx, ty: o.ty, h: o.h, size: o.size, roof: o.roof, face: o.face, seed: Math.abs(seed) % 9973,
      chimney: true, flowers: true, porch: false, ladder: null, bucket: !o.ledge, stilt: !o.ledge }));
    const hw = tileToWorld(o.tx, o.ty);
    const tree = (pois.canopyTrees || []).find((t) => t.id === o.tree);
    if (tree) {
      const tw = tileToWorld(tree.tx, tree.ty);
      out.push(rec({ type: 'bunting', ax: hw.x, az: hw.z, ah: o.h + S.wall + 0.1, bx: tw.x, bz: tw.z, bh: o.h + 2.6 }));
    }
    const st = o.perch && pois.stations && pois.stations[o.perch];
    if (st) {
      const pw = tileToWorld(st.tx, st.ty);
      out.push(rec({ type: 'bunting', ax: hw.x, az: hw.z, ah: o.h + S.wall - 0.1, bx: pw.x, bz: pw.z, bh: o.h + 2.3, lanterns: true }));
    }
  }
  return out;
}

// (THE DRESSING TABLE and its placement pass live in shared/dressing.js: the server needs the same logs and stones.)
export { CREST_Y, CREST_MAX_SCALE, SURFACES, SURFACE_BIT, surfaceName, TIMBER_MIN_HEIGHT, PEDESTAL_REACH, PLACEMENT_RULES, placementRule, DRESSING, dressingFor, placementSurface, extractDressing } from '/shared/dressing.js';
export { LEAF_SHADES, CANOPY_LEAF, CANOPY_BARK };