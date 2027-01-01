
// A part descriptor mirrors a `part()` call:
//   { prim, dims:[…], pos:[x,y,z], rot:[rx,ry,rz], scale:[sx,sy,sz], color }
// `dims` are the RAW geometry constructor args for the prim (see ENEMY_PRIMS). `scale` is the
// per-part non-uniform squash (part()'s sx,sy,sz) — distinct from a recipe's uniform model `scale`.
//
// ENEMY_PRIMS documents the vocabulary AND which `dims` indices are LENGTHS (scaled by a recipe's
// uniform model scale) vs segment counts / angles (left alone). Extends the prop SPEC_GEO set with
// `torus` and full per-part non-uniform scale, which enemy meshes need and props don't.
export const ENEMY_PRIMS = {
  box:      { dims: 'w, h, d',                        lens: [0, 1, 2] },
  sphere:   { dims: 'radius, widthSeg, heightSeg',    lens: [0] },
  cone:     { dims: 'radius, height, radialSeg',      lens: [0, 1] },
  cylinder: { dims: 'radiusTop, radiusBottom, height, radialSeg', lens: [0, 1, 2] },
  torus:    { dims: 'radius, tube, radialSeg, tubularSeg, arc', lens: [0, 1] },
};

const DEF_POS = [0, 0, 0];
const DEF_ROT = [0, 0, 0];
const DEF_SCALE = [1, 1, 1];

// repeat(n, fn) — the leg/stripe loop helper a flat list can't express. Spread it into a
// recipe's `parts`: `...repeat(3, (i) => ({ … }))`. Returns a flat array.
export function repeat(n, fn) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(fn(i));
  return out;
}

// Which `dims` index of each prim is its LENGTH along the local +Y axis — the one `limb` overwrites.
const LEN_IDX = { box: 1, cone: 1, cylinder: 2 };

// limb(prim, dims, from, to, color) — A SPOKE THAT GOES WHERE YOU POINT IT.
//
// Four of the CX-ART-1 recipes are "spokes radiating from a hub": root legs splaying to the floor,
// cage-fangs curving up around a core, crack-lines spidering out of a glowing wound. Hand-solving
// part()'s rotation order for each spoke is precisely where this kind of mesh goes wrong — the
// shipped gnarl branch (actors.js:1099) writes `rx = -sin(a)·1.15, rz = -cos(a)·1.15` for its ring
// of seven roots, which splays them OUTWARD in x but INWARD in z. It reads as an acceptable tangle
// only because roots are chaotic; on a radially symmetric cage it would be obvious. So solve it
// once, here, and let a recipe say where a limb STARTS and where it ENDS.
//
// part() bakes rotateX(rx) then rotateY(ry) then rotateZ(rz) into the geometry, so a +Y-axis prim
// (every one of box/cone/cylinder is built along +Y) ends up pointing at
//     axis = ( -cos(rx)·sin(rz),  cos(rx)·cos(rz),  sin(rx) )      [ry is unused here]
// Inverting that for a desired unit direction d:  rx = asin(d.z),  rz = atan2(-d.x, d.y).
// cos(rx) = +sqrt(1 - d.z²) is never negative, so the atan2 branch is unambiguous — no quadrant
// special-casing, and it is exact for straight-up (d = +Y → rx = rz = 0) and straight-down alike.
//
// The part is centred on the midpoint of from→to and its length dim is REPLACED by |to - from|, so
// the caller passes a placeholder there. Everything stays in unscaled recipe units, which keeps a
// recipe's uniform `scale` a pure multiplier over the result (expandRecipe scales that length dim
// and the midpoint by the same factor, so a scaled limb still spans the scaled from→to).
// Pure data in, pure descriptor out — no THREE, so the Node suite can assert the geometry.
export function limb(prim, dims, from, to, color) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const out = dims.slice();
  const li = LEN_IDX[prim];
  if (li != null) out[li] = len;
  return {
    prim,
    dims: out,
    pos: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
    rot: [Math.asin(Math.max(-1, Math.min(1, uz))), 0, Math.atan2(-ux, uy)],
    color,
  };
}

// Normalise + expand a recipe into a flat list of part descriptors with defaults filled and the
// recipe's uniform model `scale` folded into every part's length-dims + position (NEVER its segment
// counts or its per-part squash). Pure — the geometry is built in actors.js. Returns
// { parts, flying, stationary }.
export function expandRecipe(recipe) {
  const s = recipe && recipe.scale != null ? recipe.scale : 1;
  const parts = ((recipe && recipe.parts) || []).map((p) => {
    const meta = ENEMY_PRIMS[p.prim];
    const lens = meta ? meta.lens : [];
    const dims = (p.dims || []).map((v, i) => (s !== 1 && lens.includes(i) ? v * s : v));
    const pos = (p.pos || DEF_POS).map((v) => (s !== 1 ? v * s : v));
    return {
      prim: p.prim,
      dims,
      pos,
      rot: p.rot || DEF_ROT,
      scale: p.scale || DEF_SCALE,
      color: p.color,
    };
  });
  return { parts, flying: !!(recipe && recipe.flying), stationary: !!(recipe && recipe.stationary) };
}

// ---------------------------------------------------------------------------
// The recipes. Each is a faithful data encoding of what createEnemy already did for these mobs
// (the regression-lock: same part count / geometry). Add a new simple mob by copying one of these.
// ---------------------------------------------------------------------------

// fieldmouse — the meadow's ratParts(0x9a7a52, 0.62): a small tan rodent. Model-scaled 0.62.
const RAT_GREY = 0x9a7a52;
const RAT_PINK = 0xc9a0a8;
const RAT_EYE = 0xe03030;

export const ENEMY_VISUALS = {
  fieldmouse: {
    scale: 0.62,
    parts: [
      { prim: 'sphere', dims: [0.32, 10, 8], pos: [0, 0.28, 0], scale: [1, 0.8, 1.45], color: RAT_GREY },
      { prim: 'sphere', dims: [0.18, 8, 6], pos: [0, 0.32, 0.42], scale: [1, 0.85, 1.2], color: RAT_GREY },
      { prim: 'cone', dims: [0.09, 0.22, 6], pos: [0, 0.3, 0.62], rot: [Math.PI / 2, 0, 0], color: RAT_PINK },
      { prim: 'sphere', dims: [0.06, 6, 5], pos: [-0.1, 0.46, 0.42], color: RAT_PINK },
      { prim: 'sphere', dims: [0.06, 6, 5], pos: [0.1, 0.46, 0.42], color: RAT_PINK },
      // CX-ART-2: eyes moved onto the skull's upper-front SURFACE — they used to be buried inside
      // the head hull and were invisible from every angle. Mirrors ratParts() in actors.js exactly
      // (see the ellipsoid solve in the note there); test/enemyvisuals.js locks the two together.
      { prim: 'sphere', dims: [0.045, 6, 5], pos: [-0.085, 0.4, 0.585], color: RAT_EYE },
      { prim: 'sphere', dims: [0.045, 6, 5], pos: [0.085, 0.4, 0.585], color: RAT_EYE },
      { prim: 'cylinder', dims: [0.025, 0.045, 0.7, 5], pos: [0, 0.26, -0.72], rot: [Math.PI / 2.3, 0, 0], color: RAT_PINK },
    ],
  },

  // dungbeetle — a dark domed beetle: layered carapace, a small head, mandibles, six legs.
  dungbeetle: {
    parts: [
      { prim: 'sphere', dims: [0.32, 10, 8], pos: [0, 0.26, 0], scale: [1, 0.7, 1.25], color: 0x2c2418 },
      { prim: 'sphere', dims: [0.3, 10, 8], pos: [0, 0.3, -0.04], scale: [1, 0.62, 1.1], color: 0x3c3422 },
      { prim: 'sphere', dims: [0.12, 8, 6], pos: [0, 0.2, 0.4], color: 0x241e12 },
      { prim: 'cone', dims: [0.04, 0.2, 4], pos: [-0.07, 0.32, 0.52], rot: [-0.7, 0, 0], color: 0x241e12 },
      { prim: 'cone', dims: [0.04, 0.2, 4], pos: [0.07, 0.32, 0.52], rot: [-0.7, 0, 0], color: 0x241e12 },
      ...[-1, 1].flatMap((side) => repeat(3, (i) => (
        { prim: 'cylinder', dims: [0.022, 0.03, 0.4, 4], pos: [side * 0.3, 0.16, 0.2 - i * 0.2], rot: [0, 0, side * 1.0], color: 0x241e12 }
      ))),
    ],
  },

  // thornling — a skittering ball of brambles: a mossy body, two yellow eyes, a ring of 8 thorns,
  // four stubby legs.
  thornling: {
    parts: [
      { prim: 'sphere', dims: [0.36, 9, 7], pos: [0, 0.34, 0], scale: [1, 0.9, 1], color: 0x3a4a26 },
      { prim: 'sphere', dims: [0.055, 6, 5], pos: [-0.13, 0.42, 0.3], color: 0xe8d048 },
      { prim: 'sphere', dims: [0.055, 6, 5], pos: [0.13, 0.42, 0.3], color: 0xe8d048 },
      ...repeat(8, (i) => {
        const a = (i / 8) * Math.PI * 2;
        return { prim: 'cone', dims: [0.06, 0.3, 4], pos: [Math.cos(a) * 0.24, 0.42, Math.sin(a) * 0.24], rot: [-Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9], color: 0x7a6a44 };
      }),
      ...[-1, 1].flatMap((side) => repeat(2, (i) => (
        { prim: 'cylinder', dims: [0.02, 0.035, 0.32, 4], pos: [side * 0.28, 0.16, 0.16 - i * 0.3], rot: [0, 0, side * 0.85], color: 0x241c12 }
      ))),
    ],
  },

  // coilrun — an ambush rat-snake: a low coil of 6 tapering segments, a raised wedge head with
  // amber eyes and a forked tongue.
  coilrun: (() => {
    const bodyC = 0x5a4a2e, bellyC = 0x7a6a3e;
    return {
      parts: [
        ...repeat(6, (i) => {
          const a = i * 1.15;
          const r = 0.32 - i * 0.035;
          return { prim: 'sphere', dims: [r, 8, 6], pos: [Math.cos(a) * (0.28 + i * 0.03), 0.18, Math.sin(a) * (0.28 + i * 0.03)], scale: [1, 0.7, 1], color: i % 2 ? bellyC : bodyC };
        }),
        { prim: 'sphere', dims: [0.24, 9, 7], pos: [0.34, 0.34, 0.34], scale: [1.2, 0.75, 1], color: bodyC },
        { prim: 'sphere', dims: [0.05, 6, 5], pos: [0.26, 0.42, 0.5], color: 0xf0b030 },
        { prim: 'sphere', dims: [0.05, 6, 5], pos: [0.44, 0.42, 0.44], color: 0xf0b030 },
        { prim: 'sphere', dims: [0.028, 5, 4], pos: [0.26, 0.42, 0.56], color: 0x140c04 },
        { prim: 'sphere', dims: [0.028, 5, 4], pos: [0.44, 0.42, 0.5], color: 0x140c04 },
        { prim: 'cone', dims: [0.02, 0.22, 4], pos: [0.4, 0.32, 0.62], rot: [Math.PI / 2, 0, 0], color: 0xc03040 },
      ],
    };
  })(),

  // -------------------------------------------------------------------------------------------
  // CX-ART-1 — THE SEVEN THAT HAD NO MESH. Everything below rendered as the grey rat fallback
  // until now. Each one is designed for ONE test: does it read as its own name in the ~40 px the
  // gameplay camera actually gives it? That budget spends on SILHOUETTE and HUE and nothing else —
  // a 40 px mob has no room for a face, so every recipe here puts its identity in the outline
  // (a hole through the chest, a cap on a stalk, a rearing arc, a heart on legs) and backs it with
  // a hue no neighbour in the same zone owns. Detail that only survives at 256 px is decoration.
  // -------------------------------------------------------------------------------------------

  // hollowed — the Rotheart's plain melee-chaser (L22, 400 hp), and deliberately the zone's most
  // ordinary mob, so its READ has to come from the theme rather than a gimmick: a squirrel that
  // the rot has eaten out from the inside. It keeps a squirrel's upright stance, ears and rising
  // tail — the player's own silhouette, wrong — and then the chest is a literal RING with a dark
  // void behind it. That torus is the whole design: at 40 px a hole through a body is one of the
  // very few shapes that survives, because it is a change in TOPOLOGY, not in detail. Grey-green
  // (0x66735a) is the rot palette and belongs to nothing else in the Rotheart.
  // hollowed — the Rotheart's plain melee-chaser (L22, 400 hp), and deliberately the zone's most
  // ordinary mob, so its READ has to come from the theme rather than a gimmick: a squirrel the rot
  // has eaten out from the inside. It keeps a squirrel's upright stance, ears and rising tail —
  // the player's own silhouette, wrong — and then the chest is an actual HOLE. The torus is left
  // UNBACKED on purpose: nothing is drawn behind it, so the world shows through the ribcage, and a
  // hole through a body is one of the very few reads that survives at 40 px because it is a change
  // in TOPOLOGY rather than in detail. (The first pass put a dark sphere behind the ring to
  // suggest a cavity; it just filled the hole in and the mob read as an ordinary grey critter.)
  // The tail is the same idea a second time: three tufts on a bare thread with GAPS between them,
  // so even the plume is half eaten. Grey-green 0x66735a is the rot palette, unshared in the zone.
  hollowed: (() => {
    const FLESH = 0x66735a, DARK = 0x3c4636, VOID = 0x232a20, BONE = 0xb4b498;
    return {
      parts: [
        { prim: 'sphere', dims: [0.27, 9, 7], pos: [0, 0.34, -0.04], scale: [1, 1, 1.1], color: FLESH }, // pelvis
        { prim: 'sphere', dims: [0.21, 8, 6], pos: [0, 1.06, 0.02], scale: [1.25, 0.75, 1], color: FLESH }, // shoulder yoke
        // THE HOLLOW. There is no torso here — six bare ribs bow from the pelvis to the shoulders
        // and the world shows through the gaps between them. A forward-facing ring was tried first
        // and failed: the gameplay camera is 45° off the body's facing and 39.5° above it, so the
        // ring flattens to a slit and the haunches behind it plug the hole anyway. An open CAGE has
        // no privileged angle — every viewpoint sees through it, which is the entire point of the
        // mob. Bone-pale against the grey-green so the gaps read as gaps and not as shading.
        ...repeat(6, (i) => {
          const a = (i / 6) * Math.PI * 2;
          return limb('cylinder', [0.038, 0.038, 0, 5], [Math.cos(a) * 0.20, 0.50, Math.sin(a) * 0.18], [Math.cos(a) * 0.38, 0.76, Math.sin(a) * 0.34], BONE);
        }),
        ...repeat(6, (i) => {
          const a = (i / 6) * Math.PI * 2;
          return limb('cylinder', [0.038, 0.038, 0, 5], [Math.cos(a) * 0.38, 0.76, Math.sin(a) * 0.34], [Math.cos(a) * 0.20, 1.00, Math.sin(a) * 0.18], BONE);
        }),
        // A dark spine glimpsed THROUGH the cage — without it the gaps read as empty air and the
        // top and bottom halves of the mob look unattached.
        limb('cylinder', [0.05, 0.06, 0, 5], [0, 0.46, -0.14], [0, 1.06, -0.12], VOID),
        { prim: 'sphere', dims: [0.21, 9, 7], pos: [0, 1.28, 0.08], scale: [1, 0.95, 1.15], color: FLESH }, // head
        { prim: 'cone', dims: [0.075, 0.20, 6], pos: [0, 1.21, 0.27], rot: [Math.PI / 2, 0, 0], color: DARK }, // bared muzzle
        // Sunken sockets, not eyes: seated just INSIDE the head hull (its surface is z≈0.286 at
        // this x/y — see ratParts' note for the ellipsoid solve) so they read as holes, not beads.
        { prim: 'sphere', dims: [0.055, 6, 5], pos: [-0.09, 1.34, 0.27], color: VOID },
        { prim: 'sphere', dims: [0.055, 6, 5], pos: [0.09, 1.34, 0.27], color: VOID },
        { prim: 'cone', dims: [0.06, 0.20, 5], pos: [-0.12, 1.50, 0.04], rot: [0, 0, 0.2], color: FLESH }, // ragged ears
        { prim: 'cone', dims: [0.06, 0.20, 5], pos: [0.12, 1.50, 0.04], rot: [0, 0, -0.2], color: FLESH },
        { prim: 'cylinder', dims: [0.07, 0.09, 0.36, 5], pos: [-0.15, 0.16, 0.02], color: FLESH }, // legs
        { prim: 'cylinder', dims: [0.07, 0.09, 0.36, 5], pos: [0.15, 0.16, 0.02], color: FLESH },
        // The eaten tail: a bare dark thread with three surviving tufts strung along it, spaced so
        // the gaps read. A whole squirrel plume here would undo the entire silhouette.
        limb('cylinder', [0.028, 0.038, 0, 4], [0, 0.46, -0.20], [0, 1.42, -0.56], VOID),
        { prim: 'sphere', dims: [0.15, 7, 6], pos: [0, 0.64, -0.32], scale: [0.8, 1, 0.95], color: FLESH },
        { prim: 'sphere', dims: [0.13, 7, 6], pos: [0, 1.02, -0.46], scale: [0.8, 1.1, 0.95], color: FLESH },
        { prim: 'sphere', dims: [0.11, 6, 5], pos: [0, 1.38, -0.55], scale: [0.8, 1.05, 0.95], color: FLESH },
      ],
    };
  })(),

  // blightspawn (L23, 480 hp) and blightling (L22, 192 hp) are ONE creature at two sizes — the
  // blightling is literally what a blightspawn splits into on death (server/enemies.js:1356), so
  // building them from one factory is the honest encoding: the adds should read as pieces of the
  // thing the player just killed. The shape is a SAGGING pear — a heavy lower sac under a smaller
  // upper bulge — with ooze hanging off its widest point in pendant cones tipped with droplets.
  // The sag and the drips are the whole read; they are also the two things that keep it clear of
  // `thornling`, the bestiary's other lumpy green ball, which is spiky and upright where this one
  // slumps and runs. Deliberately NOT spotted: pale spots belong to `gravecap` two zones on, and
  // two spotted mobs at 40 px is one too many. The split product is 0.58 scale (hp 192/480 ≈ 0.4,
  // √0.4 ≈ 0.63, so mass reads honest) and shifted paler and more acid, so a screen holding both
  // parses as parent + brood rather than one mob at two zoom levels.
  ...(() => {
    const blight = (sac, dark, drip, drips) => ({
      parts: [
        { prim: 'sphere', dims: [0.40, 10, 8], pos: [0, 0.32, 0], scale: [1, 0.8, 0.92], color: sac },   // heavy lower sac
        { prim: 'sphere', dims: [0.30, 9, 7], pos: [0, 0.68, -0.04], scale: [1, 0.85, 1], color: sac },  // smaller upper bulge
        // Mottled blight over the back — asymmetric on purpose; a symmetric blob reads manufactured,
        // and the point of this thing is that it is a diseased accident.
        // Blotches are FLAT lenses half-sunk into the sac, not balls sitting on it — as spheres they
        // stood proud of the outline and read as nubs and ears rather than as diseased skin.
        ...repeat(4, (i) => ({
          prim: 'sphere', dims: [0.19, 7, 6],
          pos: [Math.sin(i * 2.3) * 0.24, 0.62 + Math.cos(i * 1.7) * 0.12, -0.06 + Math.cos(i * 2.9) * 0.20],
          scale: [1, 0.3, 1], color: dark,
        })),
        // The maw: a wide shallow LENS sunk into the sac, not a box. A box read as a letterbox slot
        // — a straight-edged manufactured shape on an organism, which is exactly wrong for a mob
        // whose whole premise is that it is a diseased accident.
        { prim: 'sphere', dims: [0.20, 8, 6], pos: [0, 0.33, 0.30], scale: [1.5, 0.3, 0.5], color: 0x1e2a0c },
        // Pustule eyes on the upper bulge, seated proud of its hull (surface z≈0.183 at this x/y).
        { prim: 'sphere', dims: [0.07, 6, 5], pos: [-0.13, 0.55, 0.20], color: drip },
        { prim: 'sphere', dims: [0.07, 6, 5], pos: [0.13, 0.55, 0.20], color: drip },
        // THE DRIP. Pendant cones off the sac's WIDEST point, so they hang outside the body outline
        // instead of disappearing under it, each finished with a droplet. They stop above y=0:
        // entities.js seats an enemy at entityY(x,z) with no per-mob lift, so anything authored
        // below zero is buried in the terrain rather than dripping off it.
        ...repeat(drips, (i) => {
          const a = (i / drips) * Math.PI * 2 + 0.5;
          const yTip = 0.03 + (i % 2) * 0.07;
          return limb('cone', [0.06, 0, 5], [Math.cos(a) * 0.34, 0.26, Math.sin(a) * 0.31], [Math.cos(a) * 0.42, yTip, Math.sin(a) * 0.39], drip);
        }),
        ...repeat(drips, (i) => {
          const a = (i / drips) * Math.PI * 2 + 0.5;
          return { prim: 'sphere', dims: [0.065, 6, 5], pos: [Math.cos(a) * 0.42, 0.03 + (i % 2) * 0.07, Math.sin(a) * 0.39], color: drip };
        }),
        ...[-1, 1].flatMap((side) => repeat(2, (i) => (
          { prim: 'cylinder', dims: [0.05, 0.07, 0.22, 5], pos: [side * 0.23, 0.12, 0.16 - i * 0.30], color: dark }
        ))), // stubby legs
      ],
    });
    return {
      blightspawn: blight(0xa8c040, 0x4a6a1a, 0xd8f060, 5),
      blightling: { ...blight(0xc4dc70, 0x6a8a2a, 0xecfa98, 3), scale: 0.58 },
    };
  })(),

  // gravecap (L28, 380 hp) — the game's first non-boss ranged/AoE caster (gravecapCast,
  // server/enemies.js:923), and the one mob whose behaviour a player MUST recognise before its
  // telegraph lands. That argues for the loudest silhouette in the file, and a fungus gives one
  // free: a wide flat CAP on a narrow pale STALK is a top-heavy outline no other actor in the game
  // owns, legible at any size from any angle. Pale spots are the second-order tell (nothing else
  // is spotted — see the blight note), and the bruised purple 0x7a4a5e is picked against the
  // Sunless Root's browns so it never sinks into the floor. Scaled 1.15 so a squat shape still
  // takes the same screen mass as its L28 neighbours; the stalk is long enough that the root-feet
  // show, because it WALKS (speed 2.8) and must not read as scenery.
  gravecap: (() => {
    const CAP = 0x7a4a5e, SPOT = 0xe4d6bc, STALK = 0xd2c6a8, GILL = 0xbfae90, SPORE = 0x9ce860, ROOT = 0x4a3a2a;
    return {
      scale: 1.15,
      parts: [
        { prim: 'cylinder', dims: [0.19, 0.17, 0.78, 8], pos: [0, 0.44, 0], color: STALK }, // stalk
        { prim: 'torus', dims: [0.17, 0.05, 5, 10, Math.PI * 2], pos: [0, 0.62, 0], rot: [Math.PI / 2, 0, 0], color: GILL }, // annulus skirt
        { prim: 'cylinder', dims: [0.42, 0.30, 0.10, 12], pos: [0, 0.86, 0], color: GILL }, // pale gill underside
        { prim: 'sphere', dims: [0.46, 12, 8], pos: [0, 0.93, 0], scale: [1, 0.48, 1], color: CAP }, // THE CAP
        ...repeat(6, (i) => { // spots — the second read, after the outline
          const a = (i / 6) * Math.PI * 2 + 0.4;
          return { prim: 'sphere', dims: [0.065, 6, 5], pos: [Math.cos(a) * 0.27, 1.09, Math.sin(a) * 0.27], scale: [1, 0.5, 1], color: SPOT };
        }),
        // Spore-lit eyes on the stalk (its hull is z≈0.170 for x = ±0.085) over a dark spore vent —
        // the "mouth" gravecapCast's telegraph reads as coming out of.
        { prim: 'sphere', dims: [0.065, 6, 5], pos: [-0.085, 0.52, 0.175], color: SPORE },
        { prim: 'sphere', dims: [0.065, 6, 5], pos: [0.085, 0.52, 0.175], color: SPORE },
        { prim: 'box', dims: [0.15, 0.06, 0.05], pos: [0, 0.38, 0.185], color: 0x3a2622 },
        ...repeat(3, (i) => { // root-feet
          const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
          return limb('cone', [0.085, 0, 5], [Math.cos(a) * 0.10, 0.20, Math.sin(a) * 0.10], [Math.cos(a) * 0.36, 0.01, Math.sin(a) * 0.36], ROOT);
        }),
      ],
    };
  })(),

  // rootwyrm (L30, 650 hp, 68 dmg) — the Sunless Root's "hits like a truck, no trick" brute, whose
  // whole job is to make the gravecap's telegraph feel like a mercy by comparison. So it REARS:
  // eight tapering segments swung through an S from a tail anchored on the floor up to a head held
  // high and thrown forward, which is the one outline in the bestiary that reads as a threat before
  // it has done anything. It deliberately does not reuse `coilrun`'s shape — coilrun is a flat coil
  // pressed to the ground and this is its vertical opposite, so the two serpents never trade
  // identities. Two things earn the "segmented" read at 40 px and both are load-bearing: the
  // segments are spaced so they only just touch (an earlier, fatter chain merged into one brown
  // blob and the whole rear vanished), and their colours alternate.
  rootwyrm: (() => {
    const WOOD = 0x5a4028, WOOD_L = 0x7c5c38, BARK = 0x362616, EYE = 0xffb020;
    // The spine as a function of t along the body: t=0 is the tail tip on the floor behind, t=1 the
    // neck. y climbs steadily; z bulges hard forward at ~55% then draws BACK under the head, which
    // is what makes this an S rather than an arc — an arc just reads as a bent stick.
    const spineY = (t) => 0.14 + 1.45 * t;
    const spineZ = (t) => -0.55 + 1.15 * Math.sin(t * 2.5);
    return {
      parts: [
        ...repeat(8, (i) => {
          const t = i / 7;
          // Thin tail, thick middle, drawn-in neck — a serpent's real mass distribution.
          const r = 0.09 + 0.17 * Math.sin(t * Math.PI * 0.85);
          return { prim: 'sphere', dims: [r, 8, 6], pos: [0, spineY(t), spineZ(t)], scale: [1, 1, 1.05], color: i % 2 ? WOOD_L : WOOD };
        }),
        // ROOT SPRIGS — a hairy fringe of rootlets off alternating flanks of the chain. Without
        // them the smooth segment chain reads as a caterpillar (it did): the fringe is what makes
        // the body say ROOT, and it also breaks the outline so the rear no longer looks like a
        // grub's abdomen. Sized off each segment's own radius so they thin out toward the tail.
        ...repeat(6, (i) => {
          const t = (i + 1) / 7;
          const side = i % 2 ? 1 : -1;
          const r = 0.09 + 0.17 * Math.sin(t * Math.PI * 0.85);
          return limb('cone', [0.03, 0, 4], [side * r * 0.6, spineY(t), spineZ(t)], [side * (r + 0.34), spineY(t) - 0.20, spineZ(t) - 0.12], BARK);
        }),
        { prim: 'sphere', dims: [0.27, 9, 7], pos: [0, 1.82, 0.30], scale: [1.05, 0.75, 1.45], color: WOOD_L }, // wedge head
        { prim: 'cone', dims: [0.13, 0.34, 6], pos: [0, 1.76, 0.62], rot: [Math.PI / 2, 0, 0], color: BARK },   // splitting snout
        { prim: 'sphere', dims: [0.075, 6, 5], pos: [-0.12, 1.93, 0.56], color: EYE }, // eyes, on the hull (z≈0.584 solve)
        { prim: 'sphere', dims: [0.075, 6, 5], pos: [0.12, 1.93, 0.56], color: EYE },
        // Root barbels sweeping back off the jaw — they break the head outline so it reads as a
        // root-thing and not a generic snake.
        ...[-1, 1].flatMap((side) => repeat(2, (i) => limb(
          'cone', [0.04, 0, 4], [side * 0.17, 1.78 - i * 0.10, 0.44], [side * 0.56, 1.44 - i * 0.26, 0.16], BARK,
        ))),
        // Anchor roots where the body meets the floor — it is heaving ITSELF out of the ground, not
        // balancing on a tail tip.
        ...repeat(5, (i) => {
          const a = (i / 5) * Math.PI * 2 + 0.3;
          return limb('cone', [0.07, 0, 5], [0, 0.20, -0.52], [Math.cos(a) * 0.56, 0.01, -0.52 + Math.sin(a) * 0.50], BARK);
        }),
      ],
    };
  })(),

  // heartofhollowing — "The Heart of the Hollowing" (L25 BOSS, 4000 hp), the Rotheart's chapter
  // boss and the thing every `hollowed` in the zone was hollowed BY. So it is the missing organ,
  // made huge: a black-maroon HEART — two lobes over a downward point, the one anatomical outline
  // that survives being 40 px of dark pixels — carried well clear of the floor on six long arching
  // root legs. That gap is the design. The first pass had short legs and the whole thing read as a
  // spiky dark ball; the heart has to be visibly HELD ALOFT, because that is what separates it from
  // the Gnarl (actors.js:1099), the game's other big root boss, which is a trunk rooted INTO the
  // ground. Its rot-green is also spent differently from the Gnarl's two eyes — one bright wound on
  // the front face with cracks radiating out of it — so the two never read as one silhouette
  // redressed. scale 1.4 puts its ~2.5-unit height beside the Gnarl's mass (bespoke boss convention:
  // gnarl/longshadow 1.9, stormcrown 2.5, applied to a recipe that is already tall in its own units).
  heartofhollowing: (() => {
    // The heart is a lifted maroon, not the near-black it started as: at 40 px a 0x3a1c26 heart on
    // 0x3c2e1c root legs was one undifferentiated dark mass and the boss read as a spider. Pushing
    // the organ two stops lighter and off the brown axis is what separates BODY from LIMB at size.
    const HEART = 0x5e2434, DARK = 0x1a1014, VEIN = 0x7aff70, ROOT_L = 0x3c2e1c, ROOT_D = 0x241a10;
    const CORE = [0, 1.42, 0.46]; // the wound, on the front face of the heart
    return {
      scale: 1.4,
      parts: [
        { prim: 'cone', dims: [0.64, 1.15, 9], pos: [0, 1.40, 0], rot: [Math.PI, 0, 0], color: HEART }, // apex-down point
        { prim: 'sphere', dims: [0.52, 11, 9], pos: [-0.29, 1.98, 0], scale: [1, 1, 0.92], color: HEART }, // lobes
        { prim: 'sphere', dims: [0.52, 11, 9], pos: [0.29, 1.98, 0], scale: [1, 1, 0.92], color: HEART },
        { prim: 'sphere', dims: [0.22, 8, 6], pos: [0, 2.30, 0], color: DARK }, // the cleft between the lobes
        { prim: 'sphere', dims: [0.21, 9, 7], pos: CORE, scale: [1, 1, 0.7], color: VEIN }, // THE WOUND
        // Cracks spidering out of the wound across the heart's face. limb() puts each exactly on its
        // ray; solved by hand this is the step that goes wrong (see limb's note on the gnarl).
        ...repeat(6, (i) => {
          const a = (i / 6) * Math.PI * 2 + 0.25;
          return limb('cone', [0.055, 0, 4], CORE, [Math.sin(a) * 0.50, 1.42 + Math.cos(a) * 0.50, 0.36], VEIN);
        }),
        // Six root legs carrying it — each with a KNEE, out and down to a shoulder and then in and
        // down to a foot. A single straight cone per leg (the first pass) made the whole boss read
        // as a spiky black ball: six spikes radiating from a hub is a starburst, and a starburst
        // has no up. The bend is what turns each spoke into a limb and the gap under the heart
        // into visible clearance. THIS is the boss read: a heart that walks.
        ...repeat(6, (i) => {
          const a = (i / 6) * Math.PI * 2 + 0.5;
          const knee = [Math.cos(a) * 0.86, 0.72, Math.sin(a) * 0.86];
          return limb('cone', [0.19, 0, 6], [0, 1.00, 0], knee, i % 2 ? ROOT_L : ROOT_D);
        }),
        ...repeat(6, (i) => {
          const a = (i / 6) * Math.PI * 2 + 0.5;
          const knee = [Math.cos(a) * 0.86, 0.72, Math.sin(a) * 0.86];
          return limb('cone', [0.12, 0, 5], knee, [Math.cos(a) * 1.02, 0.02, Math.sin(a) * 1.02], i % 2 ? ROOT_L : ROOT_D);
        }),
        // Root-horns curling up past the lobes — they cage the heart and give the top of the
        // silhouette a ragged edge instead of two clean domes.
        ...repeat(4, (i) => {
          const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
          return limb('cone', [0.10, 0, 5], [Math.cos(a) * 0.46, 1.40, Math.sin(a) * 0.46], [Math.cos(a) * 0.82, 2.48, Math.sin(a) * 0.82], ROOT_D);
        }),
        ...repeat(4, (i) => ({ prim: 'sphere', dims: [0.085, 6, 5], pos: [Math.cos(i * 1.9) * 0.48, 1.20 + i * 0.20, Math.sin(i * 1.9) * 0.42], color: VEIN })), // vein nodes
      ],
    };
  })(),

  // heartrot — "The Heartrot" (L31 BOSS, 5200 hp, 78 dmg), the deepest thing in Act II and the
  // biggest mesh in this file. Its one hard requirement is not to read as "heartofhollowing but
  // bigger", so it inverts that silhouette on every axis: the Heart of the Hollowing is a NARROW
  // lobed mass held high on legs; the Heartrot is a WIDE, low, eight-rooted crown gripping the
  // floor, out of which five fangs rise and then CURVE BACK IN over a single rot-red core. The
  // fangs are two segments each for exactly that reason — a straight cone splays and reads as a
  // starburst behind the core (which is what the first pass did); bending them inward at 2.3 is
  // what turns them into a cage the core sits inside. Tall-and-lobed versus wide-and-caged,
  // black-maroon versus rot-red: unique before the colour even lands. That red is the only
  // saturated red in the file (the rat's eyes aside) and it sits at the top of the shape, where a
  // 40 px silhouette has the most room to spend a hue. scale 1.45 — above heartofhollowing's 1.4
  // and comfortably under stormcrown's 2.5, so the ★2 superboss stays the largest actor in the game.
  heartrot: (() => {
    const WOOD = 0x2c1e14, WOOD_L = 0x453422, CORE = 0xff2a18, GLOW = 0xff8a48, VEIN = 0xc41c0e;
    return {
      scale: 1.45,
      parts: [
        { prim: 'sphere', dims: [0.75, 12, 8], pos: [0, 0.40, 0], scale: [1, 0.55, 1], color: WOOD }, // root-ball base
        // Six roots gripping outward — the wide, low half of the silhouette. Six thick ones, not
        // eight thin ones: at eight they merged into an undifferentiated black skirt and the base
        // stopped reading as roots at all. Alternating tones keep them countable at distance.
        ...repeat(6, (i) => {
          const a = (i / 6) * Math.PI * 2 + 0.2;
          return limb('cone', [0.24, 0, 6], [0, 0.50, 0], [Math.cos(a) * 1.55, 0.02, Math.sin(a) * 1.55], i % 2 ? WOOD_L : WOOD);
        }),
        { prim: 'cylinder', dims: [0.34, 0.60, 1.15, 8], pos: [0, 1.05, 0], color: WOOD }, // trunk to the core
        // Rot-red cracks up the trunk — they lead the eye from the base to the core.
        ...repeat(4, (i) => {
          const c = (i / 4) * Math.PI * 2 + 0.6;
          return limb('cylinder', [0.05, 0.07, 0, 4], [Math.cos(c) * 0.55, 0.52, Math.sin(c) * 0.55], [Math.cos(c) * 0.34, 1.55, Math.sin(c) * 0.34], VEIN);
        }),
        { prim: 'sphere', dims: [0.55, 12, 10], pos: [0, 2.10, 0], color: CORE }, // THE ROT-RED CORE
        ...repeat(6, (i) => { // blisters seated on the core, half in and half out
          const b = (i / 6) * Math.PI * 2;
          return { prim: 'sphere', dims: [0.12, 6, 5], pos: [Math.cos(b) * 0.53, 2.10 + Math.sin(b * 2) * 0.26, Math.sin(b) * 0.53], color: GLOW };
        }),
        // THE CAGE — five fangs, each in two segments: out and up to the shoulder, then back in
        // over the core. The inward return is what makes it a cage rather than a starburst.
        ...repeat(5, (i) => {
          const a = (i / 5) * Math.PI * 2 + 0.35;
          return limb('cone', [0.19, 0, 6], [Math.cos(a) * 0.45, 1.40, Math.sin(a) * 0.45], [Math.cos(a) * 0.92, 2.34, Math.sin(a) * 0.92], WOOD_L);
        }),
        ...repeat(5, (i) => {
          const a = (i / 5) * Math.PI * 2 + 0.35;
          return limb('cone', [0.12, 0, 5], [Math.cos(a) * 0.92, 2.34, Math.sin(a) * 0.92], [Math.cos(a) * 0.42, 3.05, Math.sin(a) * 0.42], WOOD_L);
        }),
      ],
    };
  })(),


  // stonewing (L47, 620 hp, 104 dmg, speed 5.0) — the band's opener and the one type that carries
  // all the way through to the Throne. A flier, so its whole silhouette is WING: two long swept
  // slabs either side of a small hard body, held forward of centre so the outline reads as an
  // arrowhead from above, which is the angle the gameplay camera actually sees it from.
  stonewing: (() => {
    const STONE = 0x6e6a63, STONE_D = 0x4a4740, MEMBRANE = 0x8a867c, EYE = 0x7fd4e0;
    return {
      flying: true,
      scale: 1.05,
      parts: [
        { prim: 'sphere', dims: [0.26, 10, 8], pos: [0, 0.12, 0], scale: [1, 0.85, 1.5], color: STONE }, // body
        { prim: 'cone', dims: [0.13, 0.34, 6], pos: [0, 0.10, 0.44], rot: [Math.PI / 2, 0, 0], color: STONE_D }, // beaked head, forward
        { prim: 'cone', dims: [0.10, 0.40, 5], pos: [0, 0.10, -0.46], rot: [-Math.PI / 2, 0, 0], color: STONE_D }, // tail
        // the wings: two swept slabs, tilted so they catch the key light rather than edge-on to it
        ...repeat(2, (i) => ({
          prim: 'box', dims: [0.62, 0.035, 0.30], pos: [i ? 0.46 : -0.46, 0.20, 0.04],
          rot: [0, i ? -0.22 : 0.22, i ? -0.18 : 0.18], color: MEMBRANE,
        })),
        // a second, shorter pair behind them reads as a folded joint and stops the wings looking
        // like two planks stuck on a ball
        ...repeat(2, (i) => ({
          prim: 'box', dims: [0.30, 0.04, 0.18], pos: [i ? 0.22 : -0.22, 0.24, -0.10],
          rot: [0, i ? -0.35 : 0.35, i ? -0.10 : 0.10], color: STONE_D,
        })),
        { prim: 'sphere', dims: [0.05, 6, 5], pos: [-0.09, 0.17, 0.30], color: EYE },
        { prim: 'sphere', dims: [0.05, 6, 5], pos: [0.09, 0.17, 0.30], color: EYE },
      ],
    };
  })(),

  // marrowgrub (L52, 720 hp, 114 dmg, speed 2.8) — the Cold Marrow's weight. A low, long, segmented
  // brute pressed to the floor, which is the exact inverse of the rootwyrm's rear: that one is
  // vertical menace, this one is a thing that does not need to rear because it is already on you.
  // Alternating segment colours are what earn the "segmented" read at 40 px (the rootwyrm note).
  marrowgrub: (() => {
    const BONE = 0xd8d0bc, BONE_D = 0xa89f8a, GUM = 0x6b5f52, EYE = 0x7fd4e0;
    const SEGS = 6;
    return {
      scale: 1.1,
      parts: [
        ...repeat(SEGS, (i) => {
          const t = i / (SEGS - 1);
          const r = 0.30 - 0.13 * t;                 // tapers toward the tail
          return {
            prim: 'sphere', dims: [r, 9, 7],
            pos: [0, 0.20 - 0.05 * t, 0.40 - t * 1.02],
            scale: [1.15, 0.8, 1],
            color: i % 2 ? BONE_D : BONE,
          };
        }),
        { prim: 'sphere', dims: [0.30, 10, 8], pos: [0, 0.22, 0.52], scale: [1.1, 0.9, 0.95], color: BONE }, // head
        { prim: 'box', dims: [0.30, 0.09, 0.10], pos: [0, 0.11, 0.72], color: GUM }, // maw
        // stubby chitin legs, three a side, splayed to the floor
        ...repeat(6, (i) => {
          const side = i % 2 ? 1 : -1;
          const z = 0.26 - Math.floor(i / 2) * 0.34;
          return limb('cylinder', [0.045, 0.03, 0, 5], [side * 0.22, 0.17, z], [side * 0.34, 0.01, z - 0.05], GUM);
        }),
        { prim: 'sphere', dims: [0.055, 6, 5], pos: [-0.13, 0.30, 0.68], color: EYE },
        { prim: 'sphere', dims: [0.055, 6, 5], pos: [0.13, 0.30, 0.68], color: EYE },
      ],
    };
  })(),

  // palewatch (L57, 820 hp, 125 dmg, speed 0, attackRange 0.1) — a ROOTED ranged turret, on the
  // peckwarden's pattern. `stationary: true` so the client never tries to walk it. The silhouette
  // has to say "this does not move and it is already looking at you" before the nameplate does, so
  // it is a tall pale column with one big eye and a ring of spines aimed outward, and no legs at
  // all: nothing on it reads as a thing that could take a step.
  palewatch: (() => {
    const PALE = 0xcfc7b4, PALE_D = 0x9c9481, BASE = 0x5a554c, EYE = 0x7fd4e0, LID = 0x3c3830;
    return {
      stationary: true,
      scale: 1.15,
      parts: [
        { prim: 'cylinder', dims: [0.30, 0.44, 0.26, 9], pos: [0, 0.13, 0], color: BASE }, // fused root-base
        { prim: 'cylinder', dims: [0.20, 0.30, 0.80, 9], pos: [0, 0.66, 0], color: PALE },  // the column
        { prim: 'sphere', dims: [0.27, 11, 9], pos: [0, 1.12, 0], scale: [1, 0.95, 1], color: PALE }, // head
        { prim: 'sphere', dims: [0.14, 9, 7], pos: [0, 1.13, 0.19], color: EYE },          // the one eye
        { prim: 'torus', dims: [0.15, 0.035, 5, 12, Math.PI * 2], pos: [0, 1.13, 0.18], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.6], color: LID }, // its lid
        // the spine ring: aimed outward and slightly up, so it reads as ordnance rather than fur
        ...repeat(7, (i) => {
          const a = (i / 7) * Math.PI * 2 + 0.3;
          return limb('cone', [0.055, 0, 5], [Math.cos(a) * 0.20, 0.78, Math.sin(a) * 0.20], [Math.cos(a) * 0.46, 0.94, Math.sin(a) * 0.46], PALE_D);
        }),
      ],
    };
  })(),

  // ★ flintmaw (L49 boss, 9800 hp) — the Shade Gate's keeper. Bosses take a uniform model `scale`
  // the way the bespoke branches do (gnarl 1.9, longshadow 1.9, stormcrown 2.5); 1.9 here, which
  // reads as the same weight class as Longshadow one zone down the mountain. The read is a low
  // wide JAW: a slab head carried out in front of a heavy shoulder line, because everything this
  // boss does is a lunge and the silhouette should promise that.
  flintmaw: (() => {
    const STONE = 0x77716a, STONE_D = 0x514b44, FLINT = 0x2e2a26, TOOTH = 0xe6dfcc, EYE = 0x7fd4e0;
    return {
      scale: 1.9,
      parts: [
        { prim: 'sphere', dims: [0.44, 12, 9], pos: [0, 0.46, -0.20], scale: [1.25, 0.95, 1.1], color: STONE }, // body
        { prim: 'sphere', dims: [0.40, 12, 9], pos: [0, 0.56, 0.26], scale: [1.35, 0.9, 1], color: STONE }, // shoulders, wider than the hips
        { prim: 'box', dims: [0.60, 0.40, 0.52], pos: [0, 0.54, 0.62], color: STONE_D }, // the slab head
        { prim: 'box', dims: [0.54, 0.15, 0.42], pos: [0, 0.36, 0.72], color: FLINT },   // the lower jaw, open
        ...repeat(6, (i) => { // teeth along the jawline
          const x = -0.20 + (i % 3) * 0.20;
          const y = i < 3 ? 0.46 : 0.34;
          return limb('cone', [0.045, 0, 5], [x, y, 0.84], [x, i < 3 ? 0.34 : 0.46, 0.90], TOOTH);
        }),
        { prim: 'sphere', dims: [0.075, 7, 6], pos: [-0.19, 0.66, 0.86], color: EYE },
        { prim: 'sphere', dims: [0.075, 7, 6], pos: [0.19, 0.66, 0.86], color: EYE },
        // four heavy legs, planted wide
        ...repeat(4, (i) => {
          const side = i % 2 ? 1 : -1;
          const z = i < 2 ? 0.34 : -0.44;
          return limb('cylinder', [0.10, 0.08, 0, 6], [side * 0.34, 0.44, z], [side * 0.46, 0.01, z], STONE_D);
        }),
        // the flint ridge down the spine — the one vertical cue on an otherwise horizontal animal
        ...repeat(5, (i) => {
          const z = 0.40 - i * 0.24;
          return limb('cone', [0.09, 0, 5], [0, 0.74, z], [0, 1.02 - Math.abs(i - 2) * 0.06, z], FLINT);
        }),
      ],
    };
  })(),

  // ★ marrowmother (L54 boss, 10800 hp) — the brood fight, and the only Shade boss that summons.
  // The silhouette has to promise the adds, so it is a swollen bone SAC carried high on thin legs
  // with the grubs' own segment colours already showing in it: you can see what is coming out.
  marrowmother: (() => {
    const BONE = 0xd8d0bc, BONE_D = 0xa89f8a, SAC = 0x8e8270, GUM = 0x6b5f52, EYE = 0x7fd4e0;
    return {
      scale: 1.9,
      parts: [
        { prim: 'sphere', dims: [0.58, 13, 10], pos: [0, 0.74, -0.30], scale: [1, 1.05, 1.15], color: SAC }, // the brood sac
        ...repeat(4, (i) => ({ // the grubs showing through it
          prim: 'sphere', dims: [0.13, 7, 6],
          pos: [(i % 2 ? 1 : -1) * 0.26, 0.62 + Math.floor(i / 2) * 0.30, -0.62],
          scale: [1.2, 0.8, 1], color: i % 2 ? BONE : BONE_D,
        })),
        { prim: 'sphere', dims: [0.34, 11, 9], pos: [0, 0.76, 0.34], scale: [1.1, 0.9, 1], color: BONE }, // thorax
        { prim: 'sphere', dims: [0.29, 11, 9], pos: [0, 0.72, 0.74], scale: [1.05, 0.9, 0.95], color: BONE }, // head
        { prim: 'box', dims: [0.30, 0.10, 0.12], pos: [0, 0.60, 0.92], color: GUM }, // maw
        { prim: 'sphere', dims: [0.075, 7, 6], pos: [-0.14, 0.82, 0.90], color: EYE },
        { prim: 'sphere', dims: [0.075, 7, 6], pos: [0.14, 0.82, 0.90], color: EYE },
        // six long thin legs, which is what makes the sac read as CARRIED rather than as a body
        ...repeat(6, (i) => {
          const side = i % 2 ? 1 : -1;
          const z = 0.44 - Math.floor(i / 2) * 0.46;
          const knee = [side * 0.52, 0.70, z];
          return limb('cylinder', [0.055, 0.045, 0, 5], [side * 0.18, 0.74, z], knee, BONE_D);
        }),
        ...repeat(6, (i) => {
          const side = i % 2 ? 1 : -1;
          const z = 0.44 - Math.floor(i / 2) * 0.46;
          return limb('cylinder', [0.045, 0.03, 0, 5], [side * 0.52, 0.70, z], [side * 0.64, 0.01, z - 0.06], BONE_D);
        }),
      ],
    };
  })(),

  // ★ GRAVECLAW (L60 boss, 12000 hp) — the capstone, and the biggest thing in the bestiary at
  // scale 2.5, which is Stormcrown's number: this is the fight meant to stand beside the old
  // superboss, one rung of gear later. The read is the one the zone name promises, a WATCHER:
  // hunched and still, wings folded high over its back like a mantle rather than spread, and the
  // eyes are the only colour on it. Every other Shade enemy carries the same spore-blue eye, so at
  // the end of the act the player meets the thing all of them have been looking with.
  graveclaw: (() => {
    const ASH = 0x4e4a45, ASH_D = 0x322f2b, BONE = 0xcfc7b4, CLAW = 0x1f1d1a, EYE = 0x7fd4e0;
    return {
      scale: 2.5,
      parts: [
        { prim: 'sphere', dims: [0.46, 13, 10], pos: [0, 0.58, -0.16], scale: [1.15, 1.25, 1.05], color: ASH }, // hunched body
        { prim: 'sphere', dims: [0.30, 11, 9], pos: [0, 1.02, 0.22], scale: [1, 0.95, 1.05], color: ASH }, // head, pulled DOWN into the shoulders
        { prim: 'cone', dims: [0.13, 0.40, 6], pos: [0, 0.98, 0.52], rot: [Math.PI / 2, 0, 0], color: BONE }, // beak
        { prim: 'sphere', dims: [0.085, 8, 7], pos: [-0.15, 1.10, 0.40], color: EYE },
        { prim: 'sphere', dims: [0.085, 8, 7], pos: [0.15, 1.10, 0.40], color: EYE },
        // the mantle: folded wings held HIGH over the back, four slabs a side stepping outward and
        // down, so the outline is a cowl rather than a wingspan. This is the whole silhouette.
        ...repeat(8, (i) => {
          const side = i % 2 ? 1 : -1;
          const k = Math.floor(i / 2);
          return {
            prim: 'box', dims: [0.10, 0.52 - k * 0.07, 0.34],
            pos: [side * (0.34 + k * 0.11), 1.02 - k * 0.13, -0.10 - k * 0.14],
            rot: [-(0.16 + k * 0.06), 0, side * (0.20 + k * 0.09)],
            color: k % 2 ? ASH_D : ASH,
          };
        }),
        // a bone spur at the crest of each folded wing — the only bright thing above the eyes
        ...repeat(2, (i) => limb('cone', [0.07, 0, 5],
          [(i ? 1 : -1) * 0.34, 1.24, -0.08], [(i ? 1 : -1) * 0.30, 1.52, 0.02], BONE)),
        // the claws it is named for: two heavy feet, toes splayed forward onto the stone
        ...repeat(2, (i) => {
          const side = i ? 1 : -1;
          return limb('cylinder', [0.10, 0.08, 0, 6], [side * 0.22, 0.52, -0.06], [side * 0.30, 0.03, 0.02], ASH_D);
        }),
        ...repeat(6, (i) => {
          const side = i < 3 ? -1 : 1;
          const a = -0.5 + (i % 3) * 0.5;
          return limb('cone', [0.045, 0, 5],
            [side * 0.30, 0.05, 0.02],
            [side * 0.30 + Math.sin(a) * 0.20, 0.01, 0.02 + Math.cos(a) * 0.22], CLAW);
        }),
      ],
    };
  })(),
};
