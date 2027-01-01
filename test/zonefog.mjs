// The LIGHTING-FOG-PALETTE system contract: aerial perspective, and terrain-vs-sky separation.
//
// Two art defects were reported by four independent critics and turned out to be one bug and
// one missing rule. This file locks both down.
//
// 1. THE FOG CURVE WAS AUTHORED IN THE WRONG UNITS. The shipped rig (main.js) is an
//    ORTHOGRAPHIC camera parked CAM_RADIUS = 44 world units back, and three.js fog runs on
//    VIEW DEPTH — so the player's own tile sits at depth ≈ 44 and the visible floor spans
//    ≈ 36…52. The palettes' `fog` pairs read as if `near` were a radius around the player
//    (Sunless Root [19, 53]), which put the near plane ~25 units IN FRONT OF the player's
//    feet: the shader was replacing 83 % of the lit pixel at frame centre with the flat
//    near-black background, and 100 % of the top half of the screen. That is what made the
//    dark zones black — NOT crushed albedos, and NOT "darkness by multiplying toward black".
//    The measured correlation across the 24-zone hero-shot set is near-exact: fog factor at
//    depth 44 → share of frame under 10 % luminance ran 0.83→78 %, 0.79→57 %, 0.57→61 %,
//    0.37→18 %, 0.19→6 %, 0.00→0.2 %. The same mistake ran the other way in the open zones
//    (the Sunthrone's [120, 300] starts 70 units BEHIND its own far wall → zero atmospheric
//    perspective anywhere in the frame).
//
// 2. NO ZONE WAS REQUIRED TO SEPARATE ITS TERRAIN FROM ITS SKY, so several didn't: the
//    Sunthrone put tan terrain on a peach sky ~8° of hue apart, and the Crossing / Scarp /
//    Aerie were one grey image three times. skySeparation makes that judgement a number and
//    SKY_MIN_SEP makes it a rule.
//
// Run: node test/zonefog.mjs

import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

const THREE = await import('three');
const {
  PALETTES, DEPTHS_STRATA_PAL, zonePalette, fogRange, skySeparation, SKY_MIN_SEP,
  CAM_FOG_DEPTH, FOG_NEAR, FOG_SPAN_MIN, setupLighting, applyPalette,
  skyStops, SKY_RAMP, hueUnit, liftHex, groundForm, shadeAxis, GROUND_AO, GROUND_RIM,
  sceneKey, fillWeight, hazeWeight, hazeColor, groundPatch, secondMaterial, GROUND_TEMP, PATCH_TEMP,
} = await import('../public/js/world.js');
const { ZONE_DEFS } = await import('../shared/dungeon.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log('  ✗ ' + msg); failures++; } else { console.log('  ✓ ' + msg); } };

const ALL = [...Object.entries(PALETTES), ...DEPTHS_STRATA_PAL.map((p, i) => [`strata${i}`, p])];

// three.js linear fog is `smoothstep(near, far, viewDepth)` — reproduced here so the
// assertions below are about the pixel the shader actually produces, not about the inputs.
const fogAt = (pal, depth) => {
  const [n, f] = fogRange(pal);
  const t = Math.max(0, Math.min(1, (depth - n) / (f - n)));
  return t * t * (3 - 2 * t);
};

// ── 1. Every zone id resolves to its OWN palette ───────────────────────────────────────
{
  // The Boughmarket had no entry and fell through zonePalette's `|| PALETTES.glade`, so the
  // game's market hub was silently wearing the Sunlit Glade's noon-green. A missing entry is
  // invisible at runtime — nothing throws, the zone just quietly becomes another zone — so it
  // needs a test or it comes back.
  const missing = Object.keys(ZONE_DEFS)
    .filter((z) => !z.startsWith('depths:'))
    .filter((z) => !PALETTES[z]);
  ok(missing.length === 0, `every static zone has its own palette entry (no silent glade fallback)${missing.length ? ' — missing: ' + missing.join(', ') : ''}`);
  ok(zonePalette('boughmarket') !== PALETTES.glade, 'the Boughmarket is not the Sunlit Glade wearing a different name');
}

// ── 2. The fog band is anchored to the camera, not to the origin ───────────────────────
{
  ok(FOG_NEAR < CAM_FOG_DEPTH, 'the fog near plane sits in FRONT of the player (a ramp starts inside the frame)');
  ok(CAM_FOG_DEPTH - FOG_NEAR <= 8, '…but only just — the player is never standing in thick fog');

  for (const [id, pal] of ALL) {
    // At the player: a few per cent. This is the assertion that would have caught the bug —
    // the Sunless Root used to score 0.83 here.
    const atPlayer = fogAt(pal, CAM_FOG_DEPTH);
    ok(atPlayer < 0.12, `${id}: fog at the player's own depth is ${(atPlayer * 100).toFixed(0)} % (never the majority of the pixel)`);
  }
  // Across the visible floor band the zone must stay readable end to end.
  for (const [id, pal] of ALL) {
    ok(fogAt(pal, 52) < 0.45, `${id}: the far edge of the play frame keeps most of its own colour`);
  }
}

// ── 3. …and there is real aerial perspective, in every zone ────────────────────────────
{
  // The other half of the bug: a fog band pushed past the far wall is not "no fog", it is a
  // missing depth cue. Distant geometry must read measurably hazier than near geometry.
  for (const [id, pal] of ALL) {
    const ramp = fogAt(pal, 60) - fogAt(pal, 40);
    ok(ramp > 0.05, `${id}: near→far haze ramp is ${(ramp * 100).toFixed(0)} points (depth is visible, not flat)`);
  }
  // The authored tight/open ORDER survives the remap: a dungeon still closes in faster than
  // a vista. (The Sunless Root is the tightest authored band; the Sunthrone the widest.)
  ok(fogAt(PALETTES.sunlessroot, 70) > fogAt(PALETTES.elderwood5, 70),
    'a tight dungeon still hazes out faster than an open vista (the authored ladder survives the remap)');
  ok(fogRange(PALETTES.elderwood5)[1] > fogRange(PALETTES.sunlessroot)[1],
    '…and the widest authored span is still the widest effective one');
  ok(fogRange(DEPTHS_STRATA_PAL[4])[1] - FOG_NEAR === FOG_SPAN_MIN,
    'the tightest palette lands exactly on the minimum span (the floor is reachable, not theoretical)');
}

// ── 4. The two-hue contract: terrain never dies against its own sky ────────────────────
{
  for (const [id, pal] of ALL) {
    const sep = skySeparation(pal);
    ok(sep >= SKY_MIN_SEP, `${id}: terrain/sky separation ${sep.toFixed(3)} ≥ ${SKY_MIN_SEP}`);
  }
  // Proven-fail: the metric must actually reject the frames the critics rejected. These are
  // the exact palettes that shipped, and every one of them scores under the bar.
  const WAS = {
    aerie: { bg: 0xa2acb6, floor: [0.46, 0.46, 0.48], hemi: [0xd0d8e0, 0x585c62, 1.2], dir: [0xe4eaf0, 1.4], fog: [95, 210] },
    stonebough: { bg: 0x8a94a0, floor: [0.42, 0.44, 0.48], hemi: [0xc8d0d8, 0x54585e, 1.15], dir: [0xdfe6ee, 1.3], fog: [80, 180] },
    scarp: { bg: 0x7c868f, floor: [0.4, 0.42, 0.46], hemi: [0xbcc4cc, 0x4a4e54, 1.1], dir: [0xd6dde4, 1.25], fog: [70, 165] },
    elderwood5: { bg: 0xf3c69a, floor: [0.58, 0.44, 0.36], hemi: [0xffe0c0, 0x9a7460, 1.6], dir: [0xffd9a0, 1.85], fog: [120, 300] },
  };
  for (const [id, pal] of Object.entries(WAS)) {
    ok(skySeparation(pal) < SKY_MIN_SEP,
      `proven-fail: the shipped ${id} palette scores ${skySeparation(pal).toFixed(3)} — the metric rejects what the critics rejected`);
  }
  // …and it must not be so blunt that it only measures brightness: the dark zones buy their
  // separation almost entirely with value, the bright ones almost entirely with hue, and both
  // are legitimate ways to pass.
  ok(skySeparation(PALETTES.meadow) >= SKY_MIN_SEP && skySeparation(PALETTES.hollowdeep) >= SKY_MIN_SEP,
    'both a bright zone (hue-separated) and a dark zone (value-separated) clear the bar');
}

// ── 5. The wiring: what applyPalette actually hands the renderer ───────────────────────
{
  for (const id of ['sunlessroot', 'elderwood5', 'boughmarket']) {
    const scene = new THREE.Scene();
    const lights = setupLighting(scene, { touch: false });
    applyPalette(scene, lights, zonePalette(id));
    const [n, f] = fogRange(zonePalette(id));
    ok(scene.fog.near === n && scene.fog.far === f, `${id}: applyPalette installs the camera-anchored range, not the authored literal`);
    ok(scene.fog.near !== PALETTES[id].fog[0], `${id}: …and it is genuinely different from the authored near plane`);
  }
}

// ── 6. THE SKY IS A RAMP, NOT A FILL ───────────────────────────────────────────────────
// Measured over the 24 hero shots, the palette's `bg` hex was the single most common pixel
// value in 15 of them (10–22 % of the frame in the Aerie / Sunthrone / Spiral / Warren).
// The ramp has to be REAL (a fill dressed up as a gradient buys nothing) and it has to be
// asymmetric — the first cut of it deepened the bottom of the frame by the same amount it
// hazed the top, which on the Hollow Deep's near-black void was straight back to the "hard
// black void" the fog pass had just paid to fix.
{
  const lum = (hex) => (0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255)) / 255;
  for (const [id, pal] of ALL) {
    const [lo, hi] = skyStops(pal.bg, pal);
    ok(lum(hi) > lum(pal.bg) && lum(lo) <= lum(pal.bg),
      `${id}: the ramp brackets its own background (haze above, depth below)`);
    ok(lum(hi) - lum(lo) > 0.02,
      `${id}: top→bottom span is ${((lum(hi) - lum(lo)) * 100).toFixed(1)} points — a gradient, not a fill`);
  }
  // The asymmetry, stated as the thing it protects: a void must not be pushed toward black.
  const voidPal = PALETTES.hollowdeep;
  const [vlo] = skyStops(voidPal.bg, voidPal);
  ok(lum(voidPal.bg) - lum(vlo) < 0.006,
    `a near-black void gives up under 1.5/255 to the down leg (it is ${((lum(voidPal.bg) - lum(vlo)) * 255).toFixed(2)}/255)`);
  const skyPal = PALETTES.elderwood3;
  const [slo] = skyStops(skyPal.bg, skyPal);
  ok(lum(skyPal.bg) - lum(slo) > 0.04,
    'a daylight sky takes the full down leg (there is somewhere for it to go)');
  // Proven-fail: the SYMMETRIC ramp this replaced would have deepened the void ~4× as far.
  ok((lum(voidPal.bg) - lum(vlo)) * 4 < SKY_RAMP * 0.9,
    'proven-fail: a symmetric ramp would have taken multiples of that out of the same void');
  // And it must ride X-9's touch lift rather than fight it: lift the background and the
  // whole ramp travels, so a phone's floor-lift is not silently painted over by the sky.
  const bgLifted = liftHex(voidPal.bg, 0.10, hueUnit(voidPal.hemi[0]));
  const [, hiLifted] = skyStops(bgLifted, voidPal);
  ok(lum(hiLifted) > lum(skyStops(voidPal.bg, voidPal)[1]),
    'the ramp is built from the EFFECTIVE background, so the touch bg-lift carries into it');
}

// ── 7. GROUND FORM: the walkable plane is lit, not tinted ──────────────────────────────
// 60–90 % of every frame is floor, every top face of it shares the +Y normal, and so the
// hemisphere/directional pair resolves to ONE constant across all of them. Whatever variance
// that plane carries has to come from the per-instance colour — and before this pass that was
// a ±2 % checker plus a hash, i.e. a debug checkerboard at zone scale.
{
  // A synthetic zone: a 9×9 plateau of floor with one raised block, so every case the shader
  // has to distinguish is present — open plane, wall foot, ledge lip.
  const W = 9, H = 9;
  // groundForm reads only hasFloorGeometry/heightAt, which read `tiles`/`heights` off the
  // dungeon. Floor everywhere but the border ring; a 3-high step occupies the top-left
  // quadrant so the tiles beside it sit in its contact shade.
  const d = { W, H, tiles: new Uint8Array(W * H), heights: new Float32Array(W * H) };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inside = x >= 1 && y >= 1 && x < W - 1 && y < H - 1;
      d.tiles[y * W + x] = inside ? 1 : 0;
      d.heights[y * W + x] = (inside && x <= 2 && y <= 2) ? 3 : 0;
    }
  }
  const open = groundForm(d, 5, 5, 0);       // middle of the plain
  const foot = groundForm(d, 3, 2, 0);       // right against the 3-high step
  const lip = groundForm(d, 2, 2, 3);        // on top of the step, at its edge
  const edge = groundForm(d, 1, 5, 0);       // floor beside the border wall ring
  ok(open.occ === 0 && open.rim === 0, 'open ground takes neither term (the plain is still the plain)');
  ok(foot.occ > 0.25, `the foot of a 3-high step is occluded (${foot.occ.toFixed(2)}) — cliff feet read as cliff feet`);
  ok(lip.rim > 0.5, `a ledge lip catches the sky over the edge (rim ${lip.rim.toFixed(2)})`);
  ok(edge.occ > 0, 'ground beside a wall block picks up its contact shade');
  ok(foot.rim === 0 && lip.occ === 0, 'the two terms are exclusive — nothing is both crowded and exposed');
  // Bounded: the plane must never go so dark that the AO becomes the new crushed-black
  // complaint, and never so bright that a lip blows out.
  ok(GROUND_AO < 0.4 && GROUND_RIM < 0.2, 'the form terms stay a shading pass, not a re-light');

  // The TEMPERATURE axis must be a hue axis, not a second brightness axis: if it summed to
  // anything much off zero it would just be `v` again in disguise, and a monochrome value
  // ramp on one hue is the exact complaint this answers.
  for (const [id, pal] of ALL) {
    const a = shadeAxis(pal);
    const sum = a[0] + a[1] + a[2];
    ok(Math.abs(sum) < 1e-9, `${id}: the warm↔cool axis is achromatic-free (Σ = ${sum.toFixed(12)})`);
    ok(Math.max(Math.abs(a[0]), Math.abs(a[1]), Math.abs(a[2])) === 1,
      `${id}: …and normalised, so GROUND_TEMP means one swing everywhere`);
    // …and it points at the KEY, not at some fixed idea of "warm". This distinction is
    // load-bearing and non-obvious: in the three lantern-lit interiors (the Oak's heart, the
    // Underbough, the root stratum) the AMBIENT is the warm colour and the directional is the
    // cooler shaft cutting through it, so their axis is inverted — lit reads pale, pooled
    // reads honey. That is the zone as authored, and a "lit must be redder" rule would
    // silently flip all three. Assert the derivation instead of the taste.
    const key = hueUnit(pal.dir[0]), amb = hueUnit(pal.hemi[0]);
    const dot = a[0] * (key[0] - amb[0]) + a[1] * (key[1] - amb[1]) + a[2] * (key[2] - amb[2]);
    ok(dot > 0, `${id}: the axis points from the sky ambient toward the key`);
  }
  // The design intent still holds for the world at large: the outdoor and dungeon zones —
  // where the sky IS the ambient — put "lit" on the red side.
  const warmward = ['meadow', 'glade', 'drey', 'boughmarket', 'firsthollow', 'aerie', 'scarp',
    'stonebough', 'elderwood5', 'hollowdeep', 'sunlessroot', 'cellar', 'warren', 'rotheart', 'roots', 'elderwood2'];
  ok(warmward.every((id) => shadeAxis(PALETTES[id])[0] > shadeAxis(PALETTES[id])[2]),
    'every zone whose ambient IS its sky puts "lit" on the red side of the axis');
  const lanternLit = ['oakheart'];
  ok(lanternLit.every((id) => shadeAxis(PALETTES[id])[0] < shadeAxis(PALETTES[id])[2]),
    '…and the lantern-lit Oak inverts it on purpose (its warm colour is the ambient)');
  // Proven-fail: a palette whose key and sky are the SAME colour has no authored temperature
  // to amplify — it must take the canonical axis rather than a divide-by-zero direction.
  const flat = shadeAxis({ dir: [0xcccccc, 1], hemi: [0xcccccc, 0x222222, 1] });
  ok(flat[0] === 1 && flat[2] === -1, 'a zone with no authored temperature gets the canonical warm axis');
}

// ── 8. HAZE IS LIT AIR; THE VOID IS NOT ────────────────────────────────────────────────
// The pass above anchored the fog BAND to the camera and rescued seven dark zones. It left
// the fog COLOUR at the palette's `bg` — a field doing double duty as the colour of the empty
// void past the terrain edge AND the colour of the air in front of it. In a dungeon those are
// the same thing and the identity is free. In daylight they are opposites, and half the table
// authors a DARK bg for a BRIGHT zone (the First Hollow's dawn nook fades toward 0x24301e,
// the Great Drey toward 0x1a2418) — so for every lit zone in the game "further away" meant
// "darker and greyer", which is underexposure-with-distance: the exact defect this system
// exists to remove, re-introduced at the pixels furthest from the eye. Four blind judges
// scoring zone by zone put the OLD build ahead in twelve of the twelve zones too bright for
// the band fix to rescue, and this is a large part of why.
{
  const lum = (hex) => (0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255)) / 255;
  const chans = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

  // THE PARTITION. hazeWeight and fillWeight are the same expression mirrored about the same
  // pivot, so nothing is ever both. That is what makes this change free for every zone the
  // band fix already won: a zone dark enough that X-9's phone fill has work to do takes haze
  // weight exactly 0, i.e. a BIT-IDENTICAL fog colour.
  for (const [id, pal] of ALL) {
    const hw = hazeWeight(pal), fw = fillWeight(pal);
    ok(!(hw > 0 && fw > 0), `${id}: is a lit zone or a dark one, never both (haze ${hw.toFixed(2)} / fill ${fw.toFixed(2)})`);
    if (fw > 0) ok(hazeColor(pal, pal.bg) === pal.bg, `${id}: a dark zone's air IS its void — fog colour bit-identical`);
  }
  ok(ALL.filter(([, p]) => hazeWeight(p) > 0).length >= 14,
    'the lit half of the table really is half of it, not a special case for two zones');

  for (const [id, pal] of ALL) {
    if (hazeWeight(pal) <= 0) continue;
    const haze = hazeColor(pal, pal.bg);
    // The bug and the fix, as one number: in every lit zone the authored background sits
    // BELOW the value that zone's own lit surfaces reach. That gap is what distance was
    // falling into.
    ok(lum(pal.bg) < sceneKey(pal),
      `${id}: proven-fail — fogging toward bg took distance DOWN to ${lum(pal.bg).toFixed(2)} from a lit ${sceneKey(pal).toFixed(2)}`);
    ok(lum(haze) > lum(pal.bg),
      `${id}: …and the haze now sits above its own void (${lum(haze).toFixed(2)} > ${lum(pal.bg).toFixed(2)})`);
    // Monotone up, per channel, in range. X-9's lesson — a floor is raised with an addend and
    // lowered at your peril — applies to the fog colour too.
    const b = chans(pal.bg), h = chans(haze);
    ok(h.every((v, i) => v >= b[i] && v >= 0 && v <= 255), `${id}: no channel is pushed down or out of range`);
    // …and it must not out-run the thing it is hazing, or it is a white-out, not air.
    ok(lum(haze) <= Math.min(1, sceneKey(pal)) + 0.02, `${id}: the haze never out-runs the light that makes it`);
  }
  // It has to stay the ZONE's air, not a grey card. The all-sky version of this (no
  // raised-background term) flattened the Glade's powder blue to a neutral pale grey.
  const chroma = (hex) => { const c = chans(hex); return (Math.max(...c) - Math.min(...c)) / Math.max(1, Math.max(...c)); };
  for (const id of ['glade', 'elderwood1', 'elderwood3', 'aerie', 'oakheart', 'boughmarket']) {
    const c = chroma(hazeColor(PALETTES[id], PALETTES[id].bg));
    ok(c > 0.06, `${id}: the haze keeps a hue of its own (chroma ${c.toFixed(3)}) — air, not a grey card`);
  }
  // The wiring. They are different colours now and it matters which goes where: the void is
  // the hole behind the terrain, the haze is the air in front of it.
  {
    const scene = new THREE.Scene();
    const lights = setupLighting(scene, { touch: false });
    applyPalette(scene, lights, PALETTES.elderwood1);
    ok(scene.background.getHex() === new THREE.Color(PALETTES.elderwood1.bg).getHex(),
      'the BACKGROUND is still exactly the palette void');
    ok(scene.fog.color.getHex() === new THREE.Color(hazeColor(PALETTES.elderwood1, PALETTES.elderwood1.bg)).getHex(),
      '…and the FOG is the haze, not the void');
  }
}

// ── 9. THE GROUND PATCH IS QUANTIZED, AND ITS CHROMA IS MATERIAL ───────────────────────
// The pass this replaces gave the walkable plane a CONTINUOUS low-frequency field driving
// both its value and its place on the warm↔cool axis. The blind result was unambiguous: every
// zone whose ONLY change was that field lost or tied — twelve for twelve — while every zone
// that also moved more than ±3 points of mean luminance won. So the field is not under-tuned,
// it is the wrong SHAPE. Nothing else in this game is continuous: every edge in frame is a
// tile edge, flat-shaded, under a fixed orthographic rig, so a gradient crossing tile
// boundaries has nothing to attach to and reads as a stain on the lens rather than as ground
// cover. And driving HUE off a MATERIAL field renders the plane as if it were lit by randomly
// coloured lamps — the First Hollow's grass going khaki in blotches.
{
  // Quantized: three levels and nothing between them. This is the assertion that would have
  // caught the old field, which returned a continuum.
  const seen = new Set();
  for (let y = -40; y < 40; y++) for (let x = -40; x < 40; x++) seen.add(groundPatch(x, y));
  ok(seen.size === 3 && seen.has(-1) && seen.has(0) && seen.has(1),
    `the patch field takes exactly the three levels {−1, 0, +1} (saw ${[...seen].sort().join(', ')})`);

  // Tile-aligned CLUSTERS: big enough to read as a region from 44 units up, small enough that
  // one frame holds several. Mean run length along a row of the level function.
  let runs = 0, cells = 0;
  for (let y = 0; y < 60; y++) {
    let prev = null;
    for (let x = 0; x < 60; x++) { const v = groundPatch(x, y); if (v !== prev) { runs++; prev = v; } cells++; }
  }
  const meanRun = cells / runs;
  ok(meanRun > 2.5 && meanRun < 12,
    `patches average ${meanRun.toFixed(1)} tiles across — a region, not a dither and not the whole zone`);
  const share = { '-1': 0, 0: 0, 1: 0 };
  for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) share[groundPatch(x, y)]++;
  ok(Object.values(share).every((n) => n / 3600 > 0.15),
    `all three ground levels carry real area (${Object.values(share).map((n) => (n / 36).toFixed(0) + '%').join(' / ')})`);

  // The second material is a HUE at the base's own VALUE. A patch that is merely darker is a
  // shadow, and "a ~2 % value alternation on a single hue" is the complaint being answered —
  // so the one thing this must not do is change the value.
  const rel = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (const [id, pal] of ALL) {
    const s = secondMaterial(pal.floor, pal.hemi[1]);
    ok(Math.abs(rel(s) - rel(pal.floor)) < 1e-9, `${id}: the second ground material matches the first in VALUE (hue only)`);
    ok(s.every((v) => v >= 0 && v <= 1.2), `${id}: …and stays a legal albedo`);
  }
  // Where a palette authors a ground bounce genuinely off its floor hue, that has to survive
  // into a visible material difference, or the whole term is decoration.
  const hueGap = (a, b) => Math.abs((a[0] - a[1]) - (b[0] - b[1])) + Math.abs((a[1] - a[2]) - (b[1] - b[2]));
  for (const id of ['meadow', 'glade', 'firsthollow', 'elderwood1', 'sunlessroot', 'roost']) {
    const pal = PALETTES[id];
    ok(hueGap(secondMaterial(pal.floor, pal.hemi[1]), pal.floor) > 0.02,
      `${id}: its authored ground bounce really is a second material, not a copy of the floor`);
  }
  // A degenerate bounce must fall through to the base albedo, not to a divide-by-zero.
  ok(secondMaterial([0.3, 0.2, 0.1], 0x000000).every((v, i) => v === [0.3, 0.2, 0.1][i]),
    'a black ground bounce degenerates to the base albedo, not to NaN');

  // Both temperature terms stay a shading pass. GROUND_TEMP rides FORM alone now and
  // PATCH_TEMP rides the quantized level, so neither can smear across a tile edge — but
  // together they still have to stay under the point where the plane reads as tinted.
  ok(PATCH_TEMP > 0 && GROUND_TEMP + PATCH_TEMP < 0.32,
    'form temperature + material temperature together stay a shading pass, not a re-tint');
}

console.log(failures ? `\nzone fog/palette contract: ${failures} FAILURE(S)` : '\nzone fog/palette contract: all green');
process.exit(failures ? 1 : 0);
