// Prop catalog — game-content registry of placeable decor. The engine (world.js
// renderer + the editor) is agnostic; it only asks this catalog to build a `kind`.
// Each builder returns a THREE.Object3D centred at the origin, resting on y=0; the
// caller positions it at the tile + surface height and applies rotation/scale. Keep
// these cheap (a few merged primitives) — many can be placed per zone.
import * as THREE from 'three';
import * as kit from './propkit.js'; // the crates, pots, mushrooms, crystals, logs and stones

const mat = (color, rough = 1, flat = false) => new THREE.MeshStandardMaterial({ color, roughness: rough, flatShading: flat });
const TRUNK = mat(0x523c26);
const ROCK = mat(0x6f6a63, 1, true);

function leafBall(r, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 9, 7), mat(color));
  m.position.set(x, y, z);
  return m;
}

function broadleaf() {
  const g = new THREE.Group();
  const th = 7;
  const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, th, 8), TRUNK);
  tk.position.y = th / 2; tk.castShadow = true;
  g.add(tk, leafBall(3.2, 0x3a6a2e, 0, th + 1.2), leafBall(2.2, 0x437a34, 1.4, th + 2.2, 0.6), leafBall(2.0, 0x336028, -1.3, th + 1.8, -0.5));
  return g;
}
function pine() {
  const g = new THREE.Group();
  const th = 4.5;
  const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.5, th, 7), TRUNK);
  tk.position.y = th / 2; tk.castShadow = true;
  g.add(tk);
  const cm = mat(0x2f5a30, 1, true);
  for (const [y, r] of [[th, 2.6], [th + 1.8, 2.0], [th + 3.4, 1.3]]) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(r, 2.4, 7), cm); c.position.y = y; c.castShadow = true; g.add(c);
  }
  return g;
}
// The decor bush's three leaf balls, [radius, colour, x, y, z], exported because a FORAGE NODE that
// stands in one wears its berries on these very balls (actors.js createNodeMesh, entities.js
// spawnNode): the First Hollow's berry patch puts a decor bush on each pinned node's tile, and the
// node's own small bush used to sit INSIDE it, berries and all, where nobody could see them.
export const BUSH_LEAVES = [[1.1, 0x3f7331, 0, 0.7, 0], [0.8, 0x357330, 0.8, 0.5, 0.3], [0.75, 0x468238, -0.7, 0.55, -0.3]];
function bush() {
  const g = new THREE.Group();
  g.add(...BUSH_LEAVES.map(([r, hex, x, y, z]) => leafBall(r, hex, x, y, z)));
  return g;
}
function boulder() { return kit.boulder(ROCK.color.getHex()); }
// The legacy editor mushroom. It gains the same `color`/`color2` override every kind added
// since the dressing pass carries (C1/C2 below), because the First Hollow needs ITS caps tan:
// the shipped 0xc0503e sits 11 L* and 8 a*b* units from the default squirrel fur, i.e. it is a
// squirrel-sized, squirrel-coloured object at eye level in the frame where a new player is
// learning what a mob looks like (§5.0 H2). Every prop that does not ask for a colour is
// byte-identical to what it was.
function mushroom(p) { return kit.mushroom(C1(p, 0xc0503e), C2(p, 0xe8dcc0)); }
function lamp() {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.0, 6), mat(0x40342a));
  pole.position.y = 1.5;
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd870 }));
  glow.position.y = 3.0;
  const light = new THREE.PointLight(0xffd07a, 0.7, 9, 2);
  light.position.y = 3.0;
  g.add(pole, glow, light);
  return g;
}
function crate() { return kit.crate(); }
function barrel() { return kit.barrel(); }
function flowers() { return kit.posy(); }
function signpost() {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6), TRUNK);
  post.position.y = 1.1;
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 0.1), mat(0x8a6038));
  board.position.set(0.3, 1.7, 0);
  g.add(post, board);
  return g;
}

// --- primitives: parametric building blocks for "drawing" custom assets ----
// Each takes the prop record so it can honour an optional prop.color. Centred, resting
// on y=0; the caller positions + rotates + scales. Compose several to sketch a shape.
const PRIM = (c) => new THREE.MeshStandardMaterial({ color: c || 0xb9b2a4, roughness: 0.92, flatShading: true });
const wrap = (m) => { const g = new THREE.Group(); g.add(m); return g; };
const prBox = (p) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), PRIM(p && p.color)); m.position.y = 0.75; return wrap(m); };
const prSlab = (p) => { const m = kit.oldStone((p && p.color) || 0xb0a894, 2.6, 0.4, 2.6); m.position.y = 0.2; return wrap(m); }; // (an old cut stone: it stands as a bench, a throne, a cairn)
const prPost = (p) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 2.8, 8), PRIM(p && p.color)); m.position.y = 1.4; return wrap(m); };
const prPlank = (p) => { const m = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.28, 0.8), PRIM(p && p.color)); m.position.y = 0.14; return wrap(m); };
const prCyl = (p) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.7, 14), PRIM(p && p.color)); m.position.y = 0.85; return wrap(m); };
const prSphere = (p) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.95, 14, 10), PRIM(p && p.color)); m.position.y = 0.95; return wrap(m); };
const prCone = (p) => { const m = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.9, 16), PRIM(p && p.color)); m.position.y = 0.95; return wrap(m); };
const prPyramid = (p) => { const m = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.7, 4), PRIM(p && p.color)); m.position.y = 0.85; m.rotation.y = Math.PI / 4; return wrap(m); };

// kind -> { build, label, category } — the editor builds its palette from this map.
// category: 'decor' (themed props) | 'primitive' (shapes you compose into custom assets).
// ── W-Q2 · THE ZONE PROP VOCABULARY ───────────────────────────────────────────────────
// Four blind critics, judging the loop-1 build against the Monument Valley / Tunic /
// Dorfromantik class, all landed on the same first sentence: 15 of the 24 hero shots are
// 70–90 % bare ground plane, and no amount of lighting or palette fixes an empty room. The
// zones had exactly TEN decor kinds between them (tree/pine/bush/boulder/mushroom/lamp/
// crate/barrel/flowers/sign) and — outside the Drey's authored market — essentially none of
// them placed. The Boughmarket, a MARKET, shipped with one cylinder in frame.
//
// So this block is the missing half of the art: an identity VOCABULARY, 6–10 themed kinds
// per zone (see decor.js's DRESSING table, which does the placing). The rules every kind
// below obeys, because they are the constraints that made the old catalog unusable at scale:
//
//   • NO LIGHTS. A prop is geometry. The one-hero-light rule (zoneart.js) is binding, and a
//     scattered prop is exactly the primitive that would blow it — `lamp` above already
//     carries a PointLight, which is why it can never be a scatter kind. Glow here is an
//     unlit MeshBasicMaterial, which costs nothing and batches with everything else.
//   • FEW PARTS, FEW COLOURS. world.js merges the whole dressing set into one mesh PER
//     COLOUR, so the draw-call bill is the size of the zone's palette, not the prop count.
//     A kind that invents a bespoke shade adds a draw call to every zone that uses it;
//     a kind that reuses `p.color` / `p.color2` adds none.
//   • READ AT THE GAMEPLAY RIG. The camera is orthographic at zoom 2 — the frame is ~26×41
//     world units, and a tile is 2. Under 0.6 units tall is a speck; that is why the old
//     `flowers` never registered. Scatter kinds are 0.8–2.6 units; landmarks 5–10.
//   • FLAT-SHADED, ROUGHNESS 1. Same faceting as the terrain, so a prop reads as part of
//     the world rather than a smooth blob imported into it.
const dress = (c, flat = true) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: flat });
const glow = (c) => new THREE.MeshBasicMaterial({ color: c });
// One primitive, placed. (geo, material, position, rotation) — the whole builder grammar.
function pc(geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  o.scale.set(sx, sy, sz);
  return o;
}
const grp = (...kids) => { const g = new THREE.Group(); for (const k of kids) g.add(k); return g; };
const C1 = (p, d) => (p && p.color != null ? p.color : d);
const C2 = (p, d) => (p && p.color2 != null ? p.color2 : d);

// GROUND COVER — the low, dense kinds. These carry the "this floor is made of something"
// job that the two-tone checkerboard could not, so they are placed at high rates.
function tussock(p) { return kit.tussock(C1(p, 0x4e7c34)); } // a clump of long grass: meadow/glade/drey lawn
function fern(p) { return kit.fern(C1(p, 0x35592c)); } // broader, darker fronds: forest floor, cellar, elderwood
// Low domes and never flat discs: a wide flat patch of one green read as a hole in the picture, and hung out over ledges.
function mosspatch(p) { return kit.mosspatch(C1(p, 0x4a6b32)); }
function rubble(p) { return kit.rubble(C1(p, 0x6f6a63)); } // scattered chips — wall feet, quarried ledges, ruins
function reeds(p) { return kit.reeds(C1(p, 0x6f8a3e)); } // waterside stalks: pond rims only (see DRESSING's `shore` class)

// FOREST BODIES — the mid-height silhouettes that give a floor a horizon.
function stump(p) { return kit.stump(C1(p, 0x4a3624), C2(p, 0x6a5236)); } // a cut stump, ringed, with a shelf of fungus
function logfall(p) { return kit.logfall(C1(p, 0x4a3624), C2(p, 0x4a6b32)); } // a fallen mossy log — reads as a felled horizon line, not a blob
function snag(p) { return kit.snag(C1(p, 0x4a3c2c)); } // a dead standing trunk with two broken limbs — dread by silhouette
function sapling(p) { // a knee-high young tree: fills mid-ground without a canopy
  // the Drey's forty-one were saved bark first, leaf second, and stood as brown balls on sticks: the leaf is whichever is green
  const green = (h) => ((h >> 8) & 255) > (h >> 16), c1 = C1(p, 0x3f7331), c2 = C2(p, c1);
  const l = dress(!green(c1) && green(c2) ? c2 : c1);
  return grp(kit.saplingStem(0x4d3a26),
    pc(new THREE.IcosahedronGeometry(0.85, 0), l, 0, 2.35, 0),
    pc(new THREE.IcosahedronGeometry(0.6, 0), l, 0.5, 1.95, 0.3),
    pc(new THREE.IcosahedronGeometry(0.52, 0), l, -0.48, 2.0, -0.26),
  );
}
function bramble(p) { return kit.bramble(C1(p, 0x38301e), C2(p, 0x2c3a20), Math.abs(((p && p.tx) || 0) * 7 + ((p && p.ty) || 0) * 3) % 4); } // a thorn tangle — the Bramblewood's own noun
function vinehang(p) { return kit.vinehang(C1(p, 0x3d6a30), Math.abs(((p && p.tx) || 0) * 5 + ((p && p.ty) || 0) * 3) % 3); } // strands of ivy falling off a ledge lip: the one prop that reads DOWNWARD (decor.js `faceOut` turns it to the drop)

// FUNGAL / ROT — the Cellar, the Roots, the Rotheart, the Underbough.
function shroomcluster(p) { return kit.shroomcluster(C1(p, 0xb04a3a), C2(p, 0xe0d4b4)); } // three caps at three sizes; the size spread is what sells it
function shelffungus(p) { return kit.shelffungus(C1(p, 0xc0a860), C2(p, 0x6a5236)); } // brackets climbing a wall foot — placed on `edge` tiles only
function glowcap(p) { return kit.glowcap(C1(p, 0x7fe0c8)); } // a bioluminescent cap — UNLIT basic material, never a PointLight
function rootarch(p) { return kit.rootarch(C1(p, 0x4e3a24)); } // a root humping out of the ground and back in
function webveil(p) { return kit.webveil(C1(p, 0xd8d2c4)); } // an egg sac slung between two anchors — the Warren's noun

// STONE / BONE / CRYSTAL — the Scarp, the Aerie, the Crossing, the deep strata.
function cairn(p) { return kit.cairn(C1(p, 0x817a70)); } // stacked flat stones — the one prop that reads as MADE, not grown
function slabshard(p) { return kit.slabshard(C1(p, 0x7c766c)); } // a cracked slab heaved out of the ground at an angle
function bonepile(p) { return kit.bonepile(C1(p, 0xd6cdb6)); } // ribs on a spine and a long skull — the Aerie's kill floor
// THE DECLUTTER PASS · the Aerie's own kind, and the only one in the game. Two or three moulted
// feathers lodged where the wind left them — flat tapered vanes with a dark rachis down the
// middle, overlapping, all lying the same way. It says "a very large bird lives here" in a way
// thirty-eight bone piles cannot, which is what lets the bone come down to a dozen. Bone ink by
// default, so it costs the merge no new colour bucket; `h` 0.35, so it can never occlude.
function featherdrift(p) { const g = kit.featherdrift(C1(p, 0xd6cdb6), C2(p, 0x6a6458)); g.scale.setScalar(0.82); return grp(g); }
function crystalshard(p) { return kit.crystalshard(C1(p, 0x8fd8ea)); } // a shard cluster — the only vertical spike in the deep strata
function bracketstone(p) { return kit.hoodoo(C1(p, 0x8a8175), Math.abs(((p && p.tx) || 0) * 7 + ((p && p.ty) || 0) * 3) % 4); } // a wind-worn hoodoo: layered, thin waist, heavy cap

// MADE THINGS — the market, the cellar, the hub floors.
function sack(p) { return kit.sack(C1(p, 0xa08a5e)); } // a grain sack, tied
function cratestack(p) { return kit.cratestack(C1(p, 0x7a5630), C2(p, 0x5e4224)); } // three crates askew — a market's actual furniture
function barrelpair(p) { return kit.barrelpair(C1(p, 0x6a4a2a), C2(p, 0x3e2c18)); } // one upright, one on its side — cellar / market
function bannerpole(p) { return kit.bannerpole(C1(p, 0xb0503e)); } // a pole with hanging cloth — vertical colour above the plane
function lanternpost(p) { return kit.lanternpost(C2(p, C1(p, 0xffd06a))); } // a lantern on a hook — GLOW ONLY, no light (HZ-Perf)
function urnpair(p) { return kit.urnpair(C1(p, 0x8e5f42)); } // two clay urns, one chipped — hub interiors, the Oak's heart
function planks(p) { return kit.planks(C1(p, 0x8a6038)); } // a stack of cut planks — timber decks, the Boughmarket, workshops
function twignest(p) { return kit.twignest(C1(p, 0x6a5236), C2(p, 0xe8e0cc)); } // a nest with eggs — the Roost, the Aerie
function firepit(p) { // stones round a banked fire — camp, not architecture
  const g = new THREE.Group();
  g.add(...kit.firestones(C1(p, 0x6f6a63)));
  const log = dress(0x4a3222);   // split logs leaned together over a bed of embers; the fire itself is flame.js's, at userData.fires
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + 0.4;
    g.add(pc(new THREE.CylinderGeometry(0.075, 0.1, 0.86, 6), log, Math.cos(a) * 0.24, 0.26, Math.sin(a) * 0.24, Math.sin(a) * 0.95, 0, -Math.cos(a) * 0.95));
  }
  g.add(pc(new THREE.SphereGeometry(0.42, 9, 5), glow(C2(p, 0xff9a3c)), 0, -0.24, 0));
  g.userData.fires = [{ y: 0.12, h: 1.35 }];
  return g;
}

// ── LANDMARKS ─────────────────────────────────────────────────────────────────────────
// Category 'landmark' so they stay OUT of the editor's Place picker (it filters on
// 'decor' / 'primitive'): these are one-per-zone set pieces the DRESSING table places, not
// stamps a designer scatters. The critics' loudest single note was that the endgame family
// (Aerie / Elderwood 5 / Scarp / Stonebough, with the Oak's heart and the Roost as a second
// pair) is ONE terrace template visibly recoloured — so what those zones need is not more
// scatter, it is a different SILHOUETTE at the skyline. Each of these owns one.
function lmArch(p) { // ⌒ THE BOUGHMARKET GATE — a timber arch you walk under, hung with lanterns
  const w = dress(C1(p, 0x6a4a2a)), c = dress(C2(p, 0xb0503e));
  const g = grp(
    pc(new THREE.BoxGeometry(0.6, 5.2, 0.6), w, -2.6, 2.6, 0),
    pc(new THREE.BoxGeometry(0.6, 5.2, 0.6), w, 2.6, 2.6, 0),
    pc(new THREE.BoxGeometry(6.6, 0.5, 0.8), w, 0, 5.4, 0),
    pc(new THREE.BoxGeometry(5.6, 0.3, 0.5), w, 0, 4.8, 0),
    pc(new THREE.BoxGeometry(4.4, 1.3, 0.16), c, 0, 4.05, 0.3),
  );
  for (const x of [-1.5, 1.5]) {
    g.add(pc(new THREE.CylinderGeometry(0.04, 0.04, 0.6, 4), w, x, 4.45, -0.3));
    g.add(pc(new THREE.BoxGeometry(0.38, 0.46, 0.38), glow(0xffd06a), x, 3.9, -0.3));
  }
  return g;
}
function lmObelisk(p) { // ▲ THE SCARP — a snapped monolith, its top half fallen at its foot
  const m = dress(C1(p, 0x7c766c)), d = dress(C2(p, 0x5c5750));
  return grp(
    pc(new THREE.BoxGeometry(1.5, 1.0, 1.5), d, 0, 0.5, 0),
    pc(new THREE.BoxGeometry(1.1, 5.4, 1.1), m, 0.1, 3.4, 0, 0, 0.3, 0.06),
    pc(new THREE.BoxGeometry(1.15, 0.5, 1.15), d, 0.25, 6.1, 0, 0.12, 0.3, 0.2),
    pc(new THREE.BoxGeometry(0.95, 3.2, 0.95), m, 2.5, 0.55, 1.2, 0.15, 0.9, 1.42),
  );
}
function lmRibcage(p) { // ⊓ THE AERIE — the ribs of something the wind picked clean
  const m = dress(C1(p, 0xd6cdb6));
  const g = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const t = (i - 2.5) * 0.9;
    const s = 1 - Math.abs(i - 2.5) * 0.13;
    g.add(pc(new THREE.TorusGeometry(2.3 * s, 0.16, 6, 14, Math.PI), m, t, 0, 0, 0, Math.PI / 2, 0.05 * (i - 2.5)));
  }
  g.add(pc(new THREE.CylinderGeometry(0.16, 0.2, 5.6, 7), m, 0, 0.3, 0, 0, 0, Math.PI / 2));
  g.add(pc(new THREE.SphereGeometry(0.9, 10, 8), m, -3.4, 0.8, 0, 0, 0.4, 0.3, 1.4, 0.9, 1));
  return g;
}
function lmKeystone(p) { // ⊏ THE CROSSING — a fallen bridge keystone, carved with rings
  const m = dress(C1(p, 0x817a70)), d = dress(C2(p, 0x5f594f));
  return grp(
    pc(new THREE.CylinderGeometry(2.4, 2.6, 0.6, 8), d, 0, 0.3, 0),
    pc(new THREE.CylinderGeometry(2.0, 2.2, 0.5, 8), m, 0, 0.8, 0, 0, 0.4, 0),
    pc(new THREE.TorusGeometry(1.5, 0.18, 6, 16), d, 0, 1.1, 0, Math.PI / 2, 0, 0),
    pc(new THREE.BoxGeometry(1.2, 3.6, 1.2), m, -0.3, 2.6, 0.2, 0.22, 0.5, 0.3),
    pc(new THREE.BoxGeometry(1.0, 1.4, 1.0), d, 2.7, 0.7, -1.6, 0.4, 1.1, 1.2),
  );
}
function lmCrown(p) { return kit.crown(C1(p, 0x6a5a48), C2(p, 0xffc36a)); } // ✳ ELDERWOOD 5 — a fungal crown, the beacon at the top of the tree
function lmHearthstone(p) { // ◎ THE OAK'S HEART — a carved hearth ring, the town's centre
  const m = dress(C1(p, 0x6e4a30)), e = glow(C2(p, 0xffa64a)), w = dress(0x4a3420);
  const g = grp(
    pc(new THREE.CylinderGeometry(2.2, 2.4, 0.5, 10), m, 0, 0.25, 0),
    pc(new THREE.TorusGeometry(1.7, 0.26, 6, 16), m, 0, 0.55, 0, Math.PI / 2, 0, 0),
    pc(new THREE.CylinderGeometry(1.5, 1.5, 0.12, 12), dress(0x2c211a), 0, 0.5, 0),   // ash, with the coals heaped in it
    pc(new THREE.SphereGeometry(0.95, 10, 5), e, 0, 0.02, 0),
  );
  g.userData.fires = [{ y: 0.6, h: 1.9 }];
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + 0.39;
    g.add(pc(new THREE.CylinderGeometry(0.13, 0.17, 2.4, 6), w, Math.cos(a) * 2.0, 1.2, Math.sin(a) * 2.0,
      Math.sin(a) * 0.1, 0, -Math.cos(a) * 0.1));
  }
  g.add(pc(new THREE.TorusGeometry(2.05, 0.1, 5, 16), w, 0, 2.35, 0, Math.PI / 2, 0, 0));
  return g;
}
function lmPerch(p) { // ⌇ THE ROOST — a lookout mast with a crossbar and a windsock
  const w = dress(C1(p, 0x5a4630)), c = dress(C2(p, 0xc07a3a));
  return grp(
    pc(new THREE.CylinderGeometry(0.22, 0.34, 6.4, 8), w, 0, 3.2, 0),
    pc(new THREE.CylinderGeometry(0.12, 0.12, 3.6, 6), w, 0, 5.2, 0, 0, 0.5, Math.PI / 2),
    pc(new THREE.ConeGeometry(0.5, 1.5, 6, 1, true), c, 1.55, 4.8, 0.85, 0, 0.5, 1.4),
    pc(new THREE.TorusGeometry(0.9, 0.14, 6, 12), w, 0, 2.2, 0, Math.PI / 2, 0, 0),
  );
}
function lmRootgate(p) { // ∩ THE ROOTS — ONE root meeting the ground twice: a doorway
  // THE DECLUTTER PASS. The blind critic's memory of both the Hollowed Roots and the Depths'
  // root band was "twin nested root arches / the arch duplicated at near-identical offset" —
  // and that was never two props. It was THIS builder: a 2.6 torus with a 2.1 torus set 0.4
  // across and 0.9 back, which at the arrival yaw reads as the same arch stamped twice. A
  // landmark may not repeat itself (§5.0 H3), and a threshold least of all.
  //
  // So there is one arch now and it is bigger — 2.95 radius on a 0.5 tube, 3.45 u to the crown,
  // wide enough that the doorway reads as a doorway from any yaw. `PLACEMENT_RULES.lmRootgate`
  // is re-measured to the new crown (3.02 → 3.45) and half-width (2.6 → 3.1).
  //
  // The two supporting pieces are deliberately NOT arcs. A first pass made the second piece a
  // quarter-torus buttress and the render showed exactly the failure this edit exists to fix:
  // a smaller curve standing under the big one still reads as "the arch, again, smaller". Any
  // curved member repeats the silhouette. So both supports are straight tapered roots — one
  // bracing the near leg into the ground, one the stub of the root that never made it over —
  // and the only curve in the piece is the doorway itself.
  const w = dress(C1(p, 0x4e3a24));
  return grp(
    pc(new THREE.TorusGeometry(2.95, 0.5, 8, 16, Math.PI), w, 0, 0, 0, 0, 0.4, 0.05),
    // the brace — a straight root off the near leg, driven back into the floor
    pc(new THREE.CylinderGeometry(0.20, 0.40, 2.7, 7), w, 2.15, 0.92, 1.15, 0.34, 0.5, -0.66),
    // and the stub of the root that did not make it over
    pc(new THREE.CylinderGeometry(0.26, 0.46, 1.7, 7), w, -2.9, 0.55, -1.0, 0.5, 0.4, 0.42),
  );
}
function lmVats(p) { // ⧉ THE CELLAR — a rack of vats gone over, one burst
  const w = dress(C1(p, 0x5c4024)), h = dress(C2(p, 0x3c2a16));
  return grp(
    pc(new THREE.BoxGeometry(5.4, 0.34, 1.6), w, 0, 1.5, 0),
    pc(new THREE.BoxGeometry(0.34, 1.6, 0.34), w, -2.4, 0.8, 0.5),
    pc(new THREE.BoxGeometry(0.34, 1.6, 0.34), w, 2.4, 0.8, 0.5),
    pc(new THREE.BoxGeometry(0.34, 1.6, 0.34), w, -2.4, 0.8, -0.5),
    pc(new THREE.BoxGeometry(0.34, 1.6, 0.34), w, 2.4, 0.8, -0.5),
    pc(new THREE.CylinderGeometry(0.72, 0.66, 1.7, 12), w, -1.5, 2.5, 0),
    pc(new THREE.CylinderGeometry(0.74, 0.74, 0.12, 12), h, -1.5, 3.1, 0),
    pc(new THREE.CylinderGeometry(0.72, 0.66, 1.7, 12), w, 0.4, 2.5, 0),
    pc(new THREE.CylinderGeometry(0.66, 0.6, 1.5, 12), w, 2.5, 0.75, 1.4, 0, 0, 1.35),
  );
}
function lmTrellis(p) { // ⌗ THE GLADE — a flowering trellis, the only built thing in a lawn
  const w = dress(C1(p, 0x8a6f42)), f = dress(C2(p, 0xe0709a)), l = dress(0x4a8038);
  const g = grp(
    pc(new THREE.BoxGeometry(0.24, 3.4, 0.24), w, -1.8, 1.7, 0),
    pc(new THREE.BoxGeometry(0.24, 3.4, 0.24), w, 1.8, 1.7, 0),
    pc(new THREE.BoxGeometry(4.2, 0.2, 0.24), w, 0, 3.4, 0),
    pc(new THREE.BoxGeometry(4.2, 0.16, 0.2), w, 0, 2.6, 0),
    pc(new THREE.BoxGeometry(4.2, 0.16, 0.2), w, 0, 1.8, 0),
  );
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.62;
    g.add(pc(new THREE.IcosahedronGeometry(0.4, 0), l, x, 2.9 - (i % 3) * 0.5, 0.1));
    g.add(pc(new THREE.IcosahedronGeometry(0.19, 0), f, x + 0.18, 3.2 - (i % 3) * 0.5, 0.22));
  }
  return g;
}
function lmStandingstones(p) { return kit.standingstones(C1(p, 0x6a655c), C2(p, 0xcfc8b6)); } // ⋮⋮ THE BRAMBLEWOOD — a raised stone, its ring fallen around it: a monument is a hierarchy, never a rhythm
function lmBeacon(p) { // ▲ THE MEADOW / FIRST HOLLOW — a waymark cairn under a signboard
  const m = dress(C1(p, 0x7c766c)), w = dress(C2(p, 0x8a6038));
  return grp(
    pc(new THREE.CylinderGeometry(0.9, 1.3, 0.7, 8), m, 0, 0.35, 0),
    pc(new THREE.CylinderGeometry(0.6, 0.9, 0.6, 8), m, 0.05, 0.98, 0, 0, 0.5, 0),
    pc(new THREE.CylinderGeometry(0.3, 0.55, 0.5, 7), m, 0, 1.5, 0, 0, 1.1, 0),
    pc(new THREE.CylinderGeometry(0.1, 0.12, 2.6, 6), w, 0, 2.6, 0),
    pc(new THREE.BoxGeometry(1.9, 0.6, 0.12), w, 0.4, 3.5, 0, 0, 0.16, 0.06),
    pc(new THREE.BoxGeometry(1.4, 0.45, 0.1), w, -0.3, 2.9, 0.06, 0, -0.3, -0.05),
  );
}
function lmChasmrig(p) { // ⌸ THE HOLLOW DEEP — a winch rig over the pit, its rope cut
  const w = dress(C1(p, 0x4a3624)), r = dress(C2(p, 0x8a7550));
  return grp(
    pc(new THREE.CylinderGeometry(0.18, 0.26, 4.4, 7), w, -1.5, 2.2, -0.6, 0, 0, 0.28),
    pc(new THREE.CylinderGeometry(0.18, 0.26, 4.4, 7), w, 1.5, 2.2, 0.6, 0, 0, -0.28),
    pc(new THREE.CylinderGeometry(0.14, 0.14, 3.8, 6), w, 0, 4.3, 0, 0, 0.38, Math.PI / 2),
    pc(new THREE.CylinderGeometry(0.34, 0.34, 0.7, 9), r, 0, 4.3, 0, 0, 0.38, Math.PI / 2),
    pc(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 4), r, 0.3, 3.1, 0.12),
    pc(new THREE.TorusGeometry(0.34, 0.07, 5, 10), r, 0.3, 1.9, 0.12, Math.PI / 2, 0, 0.3),
  );
}
function lmSporetower(p) { // ⑂ THE UNDERBOUGH — a spore tower, the flat tan field's one vertical
  const st = dress(C1(p, 0x7a6242));
  const cp = dress(C2(p, 0x9a6a8a));
  const g = grp(pc(new THREE.CylinderGeometry(0.34, 0.85, 4.6, 9), st, 0, 2.3, 0, 0.05, 0, 0.04));
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + 0.4, y = 1.4 + i * 0.8;
    g.add(pc(new THREE.CylinderGeometry(0.5 - i * 0.06, 0.5 - i * 0.06, 0.16, 10), cp,
      Math.cos(a) * 0.8, y, Math.sin(a) * 0.8, Math.sin(a) * 0.2, 0, -Math.cos(a) * 0.2));
  }
  g.add(pc(new THREE.SphereGeometry(1.05, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), cp, 0, 4.6, 0, 0, 0, 0, 1, 0.7, 1));
  return g;
}
function lmBrood(p) { return kit.brood(C1(p, 0x3e2c1c), C2(p, 0xd8d2c4)); } // ◍ THE TANGLED WARREN — the brood mass, slung between two leaning trunks: the Warren's own noun
function lmMoonperch(p) { // ☾ THE HIGH CANOPY — the Moonowl's forked bough, hung with feathers.
  // The canopy's floor IS boughs, so its landmark cannot be a thing standing on the ground
  // the way every other one is: it forks UP out of the deck, and everything on it hangs DOWN.
  //
  // THE DECLUTTER PASS — "the perch made to read" (§4.2). The blind critic said this piece
  // "does not read as anything at all — a dark stick", and it had two separate causes. The ink
  // is one and the table fixes it (0x4a3524 was one step of luminance off the Canopy's teal).
  // The other is HEIGHT, and it is a fact about the camera: the gameplay rig is orthographic
  // at VIEW_SIZE 13 / zoom 2, so a vertical of 5.8 u projects past the top edge of its own
  // arrival frame — every interesting thing on this piece (the fork, the moon ring, the
  // feathers) sat in the part that gets cropped, and all the player saw was the trunk. So the
  // whole head comes DOWN a metre: the bole is shorter, the fork springs at 3.1 instead of 4.0
  // and the ring rides at 4.3 instead of 5.3. Nothing is smaller — the fork, the ring and the
  // feathers are all the size they were; they are simply inside the frame now. Drawn height
  // 5.80 → 5.40 in PLACEMENT_RULES.
  const w = dress(C1(p, 0x4a3524));
  const f = dress(C2(p, 0xc8d8e8));
  const g = grp(
    pc(new THREE.CylinderGeometry(0.44, 0.66, 2.5, 8), w, 0, 1.25, 0),
    pc(new THREE.CylinderGeometry(0.24, 0.4, 3.2, 7), w, -1.0, 3.1, 0.2, 0, 0, 0.62),
    pc(new THREE.CylinderGeometry(0.22, 0.38, 3.0, 7), w, 1.1, 3.0, -0.3, 0, 0, -0.66),
    pc(new THREE.TorusGeometry(0.95, 0.15, 6, 14), w, 0, 4.3, 0, 1.5708, 0, 0),
    pc(new THREE.SphereGeometry(0.62, 10, 8), dress(0x161b12), 0, 4.3, 0, 0, 0, 0, 1, 0.8, 0.5),
  );
  for (let i = 0; i < 5; i++) { // feathers on cords — the only still thing in a zone of motion
    const a = i * 1.257 + 0.3, r = 1.6 + (i % 2) * 0.5, y = 3.7 - (i % 3) * 0.5;
    g.add(pc(new THREE.CylinderGeometry(0.02, 0.02, 1.1, 4), f, Math.cos(a) * r, y - 0.55, Math.sin(a) * r));
    g.add(pc(new THREE.ConeGeometry(0.16, 0.75, 4), f, Math.cos(a) * r, y - 1.45, Math.sin(a) * r, 0, a, 0.1, 1, 1, 0.35));
  }
  return g;
}

function lmHoist(p) { // ⌐ ELDERWOOD 1, THE ROOTHOLD — the supply derrick at the foot of the climb
  const w = dress(C1(p, 0x5c4530)), c = dress(C2(p, 0xbca877));
  const g = grp(
    pc(new THREE.CylinderGeometry(0.3, 0.44, 5.8, 8), w, 0, 2.9, 0),
    pc(new THREE.CylinderGeometry(0.18, 0.26, 4.6, 7), w, 1.7, 2.1, 0.7, 0, 0, -0.46),
    pc(new THREE.BoxGeometry(3.8, 0.3, 0.38), w, -1.3, 5.5, 0, 0, 0, 0.12),
    pc(new THREE.TorusGeometry(0.3, 0.09, 5, 10), w, -3.0, 5.2, 0, Math.PI / 2, 0, 0),
    pc(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 4), c, -3.0, 3.9, 0),
    pc(new THREE.BoxGeometry(1.15, 1.05, 1.15), w, -3.0, 2.05, 0, 0, 0.34, 0),
    pc(new THREE.BoxGeometry(2.8, 0.22, 2.0), w, 1.4, 0.11, -1.0, 0, 0.18, 0),
    pc(new THREE.BoxGeometry(2.4, 0.14, 1.9), c, 1.7, 1.55, -1.1, -0.52, 0.18, 0),
  );
  return g;
}
function lmLadder(p) { // ⌸ ELDERWOOD 3, THE SPIRAL — the lashed ladder rig the climb goes up
  const w = dress(C1(p, 0x5c4530)), c = dress(C2(p, 0xbca877));
  const g = grp(
    pc(new THREE.CylinderGeometry(0.4, 0.58, 3.0, 7), w, 0, 1.5, -0.55),
    pc(new THREE.BoxGeometry(0.18, 6.6, 0.18), w, -0.58, 3.3, 0, 0, 0, 0.05),
    pc(new THREE.BoxGeometry(0.18, 6.6, 0.18), w, 0.62, 3.3, 0, 0, 0, 0.05),
    pc(new THREE.BoxGeometry(2.1, 0.22, 1.3), c, 0.1, 6.7, -0.3),
    pc(new THREE.TorusGeometry(0.44, 0.13, 5, 10), c, 1.4, 0.14, 0.6, Math.PI / 2, 0.3, 0),
  );
  for (let i = 0; i < 7; i++) g.add(pc(new THREE.BoxGeometry(1.34, 0.14, 0.18), w, 0.02 + i * 0.04, 0.55 + i * 0.86, 0));
  return g;
}
function lmBell(p) { // ∩ ELDERWOOD 4, THE BRANCH DECKS — the climb's signal bell under a yoke
  const w = dress(C1(p, 0x5c4530)), b = dress(C2(p, 0xc8a24a));
  const g = grp(
    pc(new THREE.CylinderGeometry(0.22, 0.32, 3.9, 7), w, -1.3, 1.95, 0.15, 0, 0, 0.05),
    pc(new THREE.CylinderGeometry(0.22, 0.32, 3.9, 7), w, 1.3, 1.95, -0.15, 0, 0, -0.05),
    pc(new THREE.BoxGeometry(3.5, 0.32, 0.36), w, 0, 3.95, 0),
    pc(new THREE.CylinderGeometry(0.55, 0.95, 1.7, 10), b, 0, 2.85, 0),
    pc(new THREE.SphereGeometry(0.3, 8, 6), b, 0, 3.78, 0),
    pc(new THREE.CylinderGeometry(0.055, 0.055, 1.0, 4), b, 0, 1.65, 0),
    pc(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 4), b, 0.95, 1.4, 0.5, 0, 0, 0.24),
  );
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + 0.5;
    g.add(pc(new THREE.IcosahedronGeometry(0.36, 0), w, Math.cos(a) * 1.8, 0.2, Math.sin(a) * 1.5, 0.3, a, 0.2, 1.2, 0.6, 1));
  }
  return g;
}
function lmShardspire(p) { return kit.shardspire(C1(p, 0x9fd8f0), C2(p, 0x5a5c68)); } // ◈ THE DEEP CRYSTAL BAND — one spire the whole landing orients on

function lmGreatcap(p) { return kit.greatcap(C1(p, 0xd8c9a4), C2(p, 0xb07a44)); } // ⊓ THE UNDERBOUGH — THE one mushroom, big enough to walk under
  // (the arrival frame was twenty-eight identical mushrooms: the answer to that is ONE at a size you cannot mistake)


// ═══════════════════════════════════════════════════════════════════════════════════════
// W2 · THREE KINDS THAT DO WHAT TWENTY GENERIC ONES COULD NOT
// Each belongs to exactly ONE zone, and each exists because that zone had nothing of its
// own: the Boughmarket had no overhead, the Summit Hold had no dressing at all, and the
// Meadow's pond — the thing its own table calls "the zone" — was a bare hole in the grass.
// Same contracts as every kind above: origin-centred, resting on y = 0, flat-shaded, a
// handful of primitives, NO lights (the glow discs are unlit MeshBasicMaterial, exactly as
// lanternpost's are), and every colour drawn from an ink the zone already authors so the
// merge path costs no extra bucket.
// ═══════════════════════════════════════════════════════════════════════════════════════

function lanternstring(p) { // ⸺ THE BOUGHMARKET'S AISLE, ROOFED. Two posts, one sagging line.
  // The only overhead element in the game. It can only exist where there is an aisle to span,
  // which is the one thing the Boughmarket's composition already had and never used: the zone
  // is built around a walked line with stock at its shoulder, and nothing said so from above.
  // Placed with `across: true` (see decor.js place()), so the span lies along the route normal
  // and the two posts land on the two verges rather than at a random yaw.
  const w = dress(C1(p, 0x6f4c28));
  const l = glow(C2(p, 0xffd06a)); // the ink lanternpost already uses — no new colour bucket
  const g = new THREE.Group();
  const SPAN = 2.05;                        // half-span: the posts sit ~4.1 units apart
  const yAt = (t) => 3.44 - 0.40 * Math.sin(Math.PI * t); // the sag, as a single arch
  for (const z of [-SPAN, SPAN]) {
    g.add(pc(new THREE.CylinderGeometry(0.085, 0.115, 3.5, 6), w, 0, 1.75, z));
    g.add(pc(new THREE.BoxGeometry(0.24, 0.14, 0.24), w, 0, 3.56, z));
  }
  for (let i = 0; i < 6; i++) { // the cord, as six short straight runs
    const t0 = i / 6, t1 = (i + 1) / 6;
    const z0 = -SPAN + t0 * SPAN * 2, z1 = -SPAN + t1 * SPAN * 2;
    const y0 = yAt(t0), y1 = yAt(t1);
    const len = Math.hypot(z1 - z0, y1 - y0);
    g.add(pc(new THREE.CylinderGeometry(0.022, 0.022, len, 4), w,
      0, (y0 + y1) / 2, (z0 + z1) / 2, Math.atan2(z1 - z0, y1 - y0)));
  }
  for (let i = 0; i < 6; i++) { // …and the paper lanterns hanging off it
    const t = (i + 0.5) / 6;
    const z = -SPAN + t * SPAN * 2, y = yAt(t) - 0.30;
    g.add(pc(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 4), w, 0, y + 0.2, z));
    g.add(pc(new THREE.CylinderGeometry(0.185, 0.185, 0.26, 6), l, 0, y, z));
    g.add(pc(new THREE.CylinderGeometry(0.09, 0.13, 0.07, 6), w, 0, y + 0.15, z));
  }
  return g;
}

function windstreamer(p) { // ⸺ THE SUMMIT HOLD'S ELEMENT. Cloth, and all of it blowing one way.
  // The highest town, a plaza halfway up the climb, and the only zone in the game with no
  // dressing table at all. Its element is wind — and a streamer reads as wind only where
  // nothing else moves, which is exactly what an empty olive plaza is good for. Three ribbons
  // of different length at different heights, all leaning the SAME way: a cloth per pole says
  // "a flag"; every cloth in a frame agreeing about the direction says "it is blowing".
  return kit.streamer(C1(p, 0x6a5236), C2(p, 0xd9a441));
}

function lmWindmast(p) { // ⸺ …and the Summit Hold's SIGNATURE: three of them on one plinth.
  // H3 wants one silhouette a zone owns and no second copy of it in the arrival frame, so the
  // landmark is not "a bigger streamer" — it is the mast the streamers are a scattering of.
  const w = dress(C1(p, 0x6a5236));
  const s = dress(0x7d7261);
  const g = new THREE.Group();
  g.add(pc(new THREE.CylinderGeometry(1.25, 1.5, 0.42, 8), s, 0, 0.21, 0));
  [[0, 0, 1.30], [1.0, 0.55, 1.05], [-0.72, -0.86, 0.86]].forEach(([x, z, k], i) => {
    const m = windstreamer(p);
    m.position.set(x, 0.42, z);
    m.scale.setScalar(k);
    m.rotation.y = i * 0.22;   // a shared wind, three slightly different masts
    g.add(m);
  });
  g.add(pc(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 5), w, 0.5, 3.9, -0.4, 0, 0, Math.PI / 2));
  return g;
}

function lilypad(p) { // ⸺ THE MEADOW'S POND, made into the event its own table claims it is.
  // The first kind in the game allowed on the `water` surface. The Meadow's and the Glade's
  // signature `shore` rows have placed zero pieces since the pond footprint changed (see
  // decor.js pondBasin) and the pond has been a bare basin the whole time; reeds fix the bank,
  // and this is what goes on the water. It is also, deliberately, the shape the owner disliked
  // when it was scattered on rock as `mosspatch`: a lilypad, on a lily pond, where it belongs.
  const m = dress(C1(p, 0x4f7f3e));
  const b = dress(C2(p, 0xe8d6e4));
  const g = new THREE.Group();
  // world.js draws the pond surface at WATER_Y = 0.07 and a pond cell's topHeightAt is 0, so
  // the pads carry that lift themselves rather than teaching the placer about water.
  const Y = 0.075;
  [[0, 0, 0.60], [0.78, 0.32, 0.42], [-0.46, 0.70, 0.34]].forEach(([x, z, r], i) => {
    // A notched disc: the arc stops short of a full turn, which is the lily's split leaf.
    g.add(pc(new THREE.CylinderGeometry(r, r, 0.045, 9, 1, false, 0.5, Math.PI * 1.74), m,
      x, Y, z, 0, i * 2.1 + 0.4, 0));
  });
  g.add(pc(new THREE.CylinderGeometry(0.035, 0.045, 0.22, 4), m, -0.42, Y + 0.11, 0.64));
  g.add(pc(new THREE.SphereGeometry(0.135, 7, 5), b, -0.42, Y + 0.27, 0.64, 0, 0, 0, 1, 1.25, 1));
  return g;
}

export const PROP_CATALOG = {
  tree: { build: broadleaf, label: '🌳 Tree', category: 'decor' },
  pine: { build: pine, label: '🌲 Pine', category: 'decor' },
  bush: { build: bush, label: '🌿 Bush', category: 'decor' },
  boulder: { build: boulder, label: '🪨 Boulder', category: 'decor' },
  mushroom: { build: mushroom, label: '🍄 Mushroom', category: 'decor' },
  lamp: { build: lamp, label: '🏮 Lamp', category: 'decor' },
  crate: { build: crate, label: '📦 Crate', category: 'decor' },
  barrel: { build: barrel, label: '🛢 Barrel', category: 'decor' },
  flowers: { build: flowers, label: '🌷 Flowers', category: 'decor' },
  sign: { build: signpost, label: '🪧 Sign', category: 'decor' },
  box: { build: prBox, label: '⬛ Box', category: 'primitive' },
  slab: { build: prSlab, label: '▭ Slab', category: 'primitive' },
  post: { build: prPost, label: '┃ Post', category: 'primitive' },
  plank: { build: prPlank, label: '▬ Plank', category: 'primitive' },
  cylinder: { build: prCyl, label: '⬭ Cylinder', category: 'primitive' },
  sphere: { build: prSphere, label: '⬤ Sphere', category: 'primitive' },
  cone: { build: prCone, label: '▲ Cone', category: 'primitive' },
  pyramid: { build: prPyramid, label: '◮ Pyramid', category: 'primitive' },
  // W-Q2 zone vocabulary — placed by decor.js's DRESSING table, and also stampable by hand
  // from the editor's Place picker (category 'decor' is what that picker filters on).
  tussock: { build: tussock, label: '🌾 Grass tussock', category: 'decor' },
  fern: { build: fern, label: '🌿 Fern', category: 'decor' },
  mosspatch: { build: mosspatch, label: '🟢 Moss patch', category: 'decor' },
  rubble: { build: rubble, label: '🪨 Rubble', category: 'decor' },
  reeds: { build: reeds, label: '🎋 Reeds', category: 'decor' },
  stump: { build: stump, label: '🪵 Stump', category: 'decor' },
  logfall: { build: logfall, label: '🪵 Fallen log', category: 'decor' },
  snag: { build: snag, label: '🌵 Dead snag', category: 'decor' },
  sapling: { build: sapling, label: '🌱 Sapling', category: 'decor' },
  bramble: { build: bramble, label: '🥀 Bramble', category: 'decor' },
  vinehang: { build: vinehang, label: '🪢 Hanging vines', category: 'decor' },
  shroomcluster: { build: shroomcluster, label: '🍄 Mushroom cluster', category: 'decor' },
  shelffungus: { build: shelffungus, label: '🟡 Shelf fungus', category: 'decor' },
  glowcap: { build: glowcap, label: '💚 Glowcap', category: 'decor' },
  rootarch: { build: rootarch, label: '🌉 Root arch', category: 'decor' },
  webveil: { build: webveil, label: '🕸 Egg sac', category: 'decor' },
  cairn: { build: cairn, label: '🗿 Cairn', category: 'decor' },
  slabshard: { build: slabshard, label: '🧱 Broken slab', category: 'decor' },
  bonepile: { build: bonepile, label: '🦴 Bones', category: 'decor' },
  crystalshard: { build: crystalshard, label: '💎 Crystal shard', category: 'decor' },
  bracketstone: { build: bracketstone, label: '🪨 Hoodoo', category: 'decor' },
  sack: { build: sack, label: '🧺 Sack', category: 'decor' },
  cratestack: { build: cratestack, label: '📦 Crate stack', category: 'decor' },
  barrelpair: { build: barrelpair, label: '🛢 Barrel pair', category: 'decor' },
  bannerpole: { build: bannerpole, label: '🚩 Banner pole', category: 'decor' },
  lanternpost: { build: lanternpost, label: '🏮 Lantern post', category: 'decor' },
  urnpair: { build: urnpair, label: '🏺 Urns', category: 'decor' },
  planks: { build: planks, label: '🪚 Plank stack', category: 'decor' },
  twignest: { build: twignest, label: '🪹 Nest', category: 'decor' },
  firepit: { build: firepit, label: '🔥 Fire pit', category: 'decor' },
  // W2 — one new kind each for the three zones that owned nothing: the Boughmarket's overhead,
  // the Summit Hold's element, the Meadow's water. See the block above the catalogue.
  lanternstring: { build: lanternstring, label: '🎐 Lantern string', category: 'decor' },
  windstreamer: { build: windstreamer, label: '🎏 Wind streamer', category: 'decor' },
  lilypad: { build: lilypad, label: '🪷 Lily pads', category: 'decor' },
  featherdrift: { build: featherdrift, label: '🪶 Feather drift', category: 'decor' },
  // Landmarks — one per zone, placed by the DRESSING table. Category 'landmark' keeps them
  // out of the editor's palette: they are set pieces, not stamps.
  lmArch: { build: lmArch, label: 'Market gate', category: 'landmark' },
  lmObelisk: { build: lmObelisk, label: 'Snapped obelisk', category: 'landmark' },
  lmRibcage: { build: lmRibcage, label: 'Ribcage', category: 'landmark' },
  lmKeystone: { build: lmKeystone, label: 'Fallen keystone', category: 'landmark' },
  lmCrown: { build: lmCrown, label: 'Fungal crown', category: 'landmark' },
  lmHearthstone: { build: lmHearthstone, label: 'Hearthstone', category: 'landmark' },
  lmPerch: { build: lmPerch, label: 'Lookout mast', category: 'landmark' },
  lmRootgate: { build: lmRootgate, label: 'Root gate', category: 'landmark' },
  lmVats: { build: lmVats, label: 'Vat rack', category: 'landmark' },
  lmTrellis: { build: lmTrellis, label: 'Trellis', category: 'landmark' },
  lmWindmast: { build: lmWindmast, label: 'Wind mast', category: 'landmark' },
  lmStandingstones: { build: lmStandingstones, label: 'Standing stones', category: 'landmark' },
  lmBeacon: { build: lmBeacon, label: 'Waymark', category: 'landmark' },
  lmChasmrig: { build: lmChasmrig, label: 'Winch rig', category: 'landmark' },
  lmSporetower: { build: lmSporetower, label: 'Spore tower', category: 'landmark' },
  lmBrood: { build: lmBrood, label: 'Brood mass', category: 'landmark' },
  lmMoonperch: { build: lmMoonperch, label: 'Moon perch', category: 'landmark' },
  lmHoist: { build: lmHoist, label: 'Supply derrick', category: 'landmark' },
  lmLadder: { build: lmLadder, label: 'Ladder rig', category: 'landmark' },
  lmBell: { build: lmBell, label: 'Signal bell', category: 'landmark' },
  lmShardspire: { build: lmShardspire, label: 'Crystal spire', category: 'landmark' },
  lmGreatcap: { build: lmGreatcap, label: 'Great cap', category: 'landmark' },
};

export const PROP_KINDS = Object.keys(PROP_CATALOG);

// Build a mesh from a declarative asset spec (shared/assetspec.js) — the same primitive
// vocabulary, composed by data. Custom assets (hand-drawn, dev-loop, or AI) render here.
const SPEC_GEO = {
  box: (s) => new THREE.BoxGeometry(s[0], s[1], s[2]),
  slab: (s) => new THREE.BoxGeometry(s[0], s[1], s[2]),
  plank: (s) => new THREE.BoxGeometry(s[0], s[1], s[2]),
  post: (s) => new THREE.CylinderGeometry(s[0] * 0.5, s[0] * 0.5, s[1], 8),
  cylinder: (s) => new THREE.CylinderGeometry(s[0] * 0.5, s[0] * 0.5, s[1], 14),
  sphere: (s) => new THREE.SphereGeometry(s[0] * 0.5, 14, 10),
  cone: (s) => new THREE.ConeGeometry(s[0] * 0.5, s[1], 16),
  pyramid: (s) => new THREE.ConeGeometry(s[0] * 0.62, s[1], 4),
};
export function buildSpecMesh(spec) {
  const g = new THREE.Group();
  for (const part of (spec && spec.parts) || []) {
    const geoFn = SPEC_GEO[part.prim] || SPEC_GEO.box;
    const size = Array.isArray(part.size) ? part.size : [part.size || 1, part.size || 1, part.size || 1];
    const m = new THREE.Mesh(geoFn(size), PRIM(part.color));
    const p = part.pos || [0, 0, 0];
    m.position.set(p[0], p[1], p[2]);
    const r = part.rot || [0, 0, 0];
    m.rotation.set(r[0], r[1], r[2]);
    g.add(m);
  }
  return g;
}

// WP-3: the client half of the global custom-OBJECT store. Named objects are served at boot
// (/shared/assets-custom.json) and re-broadcast on edit (`assetsupdated`); applyCustomAssets merges
// the list into this id→spec map, from which a placed {kind:'custom',assetId} prop renders. This
// module (not materials.js) owns it because buildProp — the sole reader — lives here.
let ASSET_SPECS = new Map(); // id -> assetspec
export function applyCustomAssets(list) {
  ASSET_SPECS = new Map();
  for (const a of Array.isArray(list) ? list : []) {
    if (a && typeof a.id === 'number' && a.spec) ASSET_SPECS.set(a.id, a.spec);
  }
}
export function getAssetSpec(id) { return ASSET_SPECS.get(id); }
export function getCustomAssetCount() { return ASSET_SPECS.size; }

// Build the mesh for a placed prop record {kind,rot,scale,color?,spec?,assetId?}. kind 'custom'
// renders an inline prop.spec (the AI/dev-loop path) OR a named object by assetId (the WP-3 stamp).
// Returns null for an unknown kind OR an unresolvable assetId (forward-compat: a stale client
// missing a just-added object renders nothing — the HZ-Fallback safe visual degradation).
export function buildProp(prop) {
  let obj;
  if (prop.kind === 'custom') {
    const spec = prop.spec || getAssetSpec(prop.assetId);
    if (!spec) return null;
    obj = buildSpecMesh(spec);
  } else { const entry = PROP_CATALOG[prop.kind]; if (!entry) return null; obj = entry.build(prop); }
  if (prop.rot) obj.rotation.y = prop.rot;
  if (prop.scale && prop.scale !== 1) obj.scale.multiplyScalar(prop.scale);
  return obj;
}
