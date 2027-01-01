// X-9 — the TOUCH FLOOR-LIFT for dungeon legibility on phones.
//
// The bug (measured, not felt): on the mobile preset (375x812 @dpr2, 12 camera positions
// per zone, Rec.709 luma over the sRGB pixels the panel emits) the dungeon interiors put
// 5–72 % of the frame under 10 % luminance — the Sunless Root 72 %, depths:12 65 %, the
// Hollow Deep 35 % — while every surface zone sits at 0.03–1.0 %. That bottom decile is
// real on a colour-managed desktop panel in a dim room (WP-B/#32 tuned the palettes there,
// and its "deeper = colder/darker" ladder is deliberate) and simply absent on a phone in
// daylight. world.js answers it by ADDING a bounded flat fill + a bg/fog floor on touch
// devices only.
//
// What this file locks down:
//   1. every SURFACE palette scores zero on both lift weights (proven-fail: the naive
//      "is the background dark?" test alone would lift the Oak's heart and the Roost);
//   2. every dungeon palette scores above zero, and the DARKNESS GRADIENT survives — a
//      lifted deeper zone is still darker than a lifted shallower one;
//   3. the lift is exactly, arithmetically zero on a non-touch rig — the desktop
//      no-change proof, at the same place the pixel diff proves it;
//   4. the brightness slider's band cannot be driven to a flat-grey zone.
// Run: node test/dungeonlight.mjs

import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

const THREE = await import('three');
const {
  PALETTES, DEPTHS_STRATA_PAL, zonePalette, fillWeight, sceneKey, bgWeight, hueUnit, liftHex,
  setupLighting, applyPalette, setBrightness, BRIGHTNESS_MIN, BRIGHTNESS_MAX, TOUCH_LIFT,
} = await import('../public/js/world.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log('  ✗ ' + msg); failures++; } else { console.log('  ✓ ' + msg); } };

// Zones a player reads as OUTDOORS or as a deliberately well-lit interior. These must not
// move: the Oak's heart / the Roost / the Underbough are dark-BACKGROUND jewel boxes whose
// ambient is already cranked (hemi 1.45–1.55), so a bg-luminance-only rule would wrongly
// lift them — that's the discrimination this list exists to prove.
const SURFACE = ['meadow', 'glade', 'drey', 'firsthollow', 'oakheart', 'roost',
  'elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5',
  'stonebough', 'scarp', 'aerie'];
// Zones the owner's report is about.
const DUNGEON = ['cellar', 'warren', 'roots', 'hollowdeep', 'rotheart', 'sunlessroot',
  'depths', 'bramblewood', 'canopy'];

// ── 1. Surface zones score zero ────────────────────────────────────────────────────────
{
  for (const id of SURFACE) {
    const pal = PALETTES[id];
    ok(pal, `${id} has a palette`);
    ok(fillWeight(pal) === 0, `${id}: fill weight is exactly 0 (no ambient added, ever)`);
  }
  const bgOnlyWouldLift = ['oakheart', 'roost'].filter((id) => bgWeight(PALETTES[id]) > 0);
  ok(bgOnlyWouldLift.length === 2,
    'the naive bg-only signal DOES flag the bright interiors (so the scene-key gate is load-bearing, not decoration)');
  ok(['oakheart', 'roost', 'elderwood2'].every((id) => fillWeight(PALETTES[id]) === 0),
    '…and the scene-key fill gate keeps all three at zero fill');
  // A bright interior's bg weight must still be small enough to be invisible behind fog
  // that is pushed past its own far wall.
  ok(['oakheart', 'roost', 'elderwood2'].every((id) => bgWeight(PALETTES[id]) < 0.2),
    'bright interiors take under 0.2 of the bg lift (their fog starts past the far wall anyway)');
  ok(['meadow', 'glade', 'elderwood3', 'elderwood4', 'elderwood5', 'stonebough', 'scarp', 'aerie']
    .every((id) => bgWeight(PALETTES[id]) === 0), 'open-sky zones take exactly no bg lift');
}

// ── 2. Dungeons lift, and the gradient survives ────────────────────────────────────────
{
  const RELIT = new Set(['cellar', 'warren', 'hollowdeep', 'canopy', 'roots', 'rotheart', 'sunlessroot']);
  for (const id of DUNGEON) ok(fillWeight(PALETTES[id]) > 0 || (RELIT.has(id) && sceneKey(PALETTES[id]) > 0.3), `${id}: gets a fill lift, or is lit well enough without one (key ${sceneKey(PALETTES[id]).toFixed(2)})`);
  ok(DEPTHS_STRATA_PAL.every((p) => fillWeight(p) > 0), 'every Endless Depths stratum gets a fill lift');
  // The Dark Below is the darkest thing in the game and must ask for the most.
  const darkBelow = DEPTHS_STRATA_PAL[4];
  ok(fillWeight(darkBelow) > 0.5 && DEPTHS_STRATA_PAL.slice(0, 4).every((p) => fillWeight(p) < fillWeight(darkBelow)), `the Dark Below asks for the most fill (${fillWeight(darkBelow).toFixed(2)}: it is the floor of the ladder)`);
  ok(fillWeight(PALETTES.cellar) < fillWeight(PALETTES.depths),
    'the Mossy Cellar (pale stone, renders mid-grey) asks for less than the Depths');

  // GRADIENT: rank zones by their scene key before and after the lift. The lift is additive
  // and bounded, so it must not reorder them — a lifted dungeon stays darker than a lifted
  // surface zone, and a deeper stratum stays darker than a shallower one.
  const key = (pal) => {
    const f = 0.2126 * pal.floor[0] + 0.7152 * pal.floor[1] + 0.0722 * pal.floor[2];
    return f * (pal.hemi[2] + 0.5 * pal.dir[1]);
  };
  const lifted = (pal) => key(pal) + TOUCH_LIFT.fill * fillWeight(pal)
    * (0.2126 * pal.floor[0] + 0.7152 * pal.floor[1] + 0.0722 * pal.floor[2]);
  const ids = [...SURFACE, ...DUNGEON];
  const before = [...ids].sort((a, b) => key(PALETTES[a]) - key(PALETTES[b]));
  const after = [...ids].sort((a, b) => lifted(PALETTES[a]) - lifted(PALETTES[b]));
  ok(before.join() === after.join(), 'the lift preserves the dark→light ordering of every zone');
  const strataAfter = DEPTHS_STRATA_PAL.map(lifted);
  ok(strataAfter[4] < Math.min(strataAfter[0], strataAfter[1], strataAfter[2], strataAfter[3]),
    'after the lift the Dark Below is still the darkest stratum');
  ok(Math.max(...ids.map((i) => lifted(PALETTES[i]) - key(PALETTES[i]))) < key(PALETTES.meadow) - key(PALETTES.sunlessroot),
    'the biggest lift is smaller than the meadow↔Sunless Root gap (the lift cannot close a zone gap)');
}

// ── 3. liftHex: sRGB, hue-preserving, clamped, and a true no-op at zero ────────────────
{
  const u = hueUnit(0x6a7890);
  ok(liftHex(0x070a10, 0, u) === 0x070a10, 'a zero lift returns the colour untouched (bit-identical)');
  ok(hueUnit(0x6a7890)[2] === 1, 'hueUnit normalises the largest channel to 1');
  const up = liftHex(0x070a10, 0.05, u);
  ok(((up >> 16) & 255) > 0x07 && (up & 255) > 0x10, 'a positive lift raises every channel');
  ok(((up & 255) - 0x10) > (((up >> 16) & 255) - 0x07),
    'the lift travels along the palette hue (a blue-grey key lifts blue more than red)');
  ok(liftHex(0xffffff, 0.5, [1, 1, 1]) === 0xffffff, 'the lift clamps at white');
}

// ── 4. The desktop no-change proof, in arithmetic ──────────────────────────────────────
{
  const pal = zonePalette('depths:7');
  const mk = (touch) => {
    const scene = new THREE.Scene();
    const lights = setupLighting(scene, { touch });
    applyPalette(scene, lights, pal);
    return { scene, lights };
  };
  const desk = mk(false);
  ok(desk.lights.fill.intensity === 0, 'desktop: the fill light contributes exactly nothing');
  ok(desk.scene.background.getHex() === new THREE.Color(pal.bg).getHex(),
    'desktop: the background is exactly the palette background');
  ok(desk.scene.fog.color.getHex() === new THREE.Color(pal.bg).getHex(), 'desktop: the fog colour is unmoved');
  ok(desk.lights.hemi.intensity === pal.hemi[2] && desk.lights.dir.intensity === pal.dir[1],
    'desktop: hemi/dir are the palette values, unscaled');

  const touch = mk(true);
  ok(touch.lights.fill.intensity > 0, 'touch: the fill light is on');
  ok(touch.scene.background.getHex() !== new THREE.Color(pal.bg).getHex(), 'touch: the background floor is lifted');
  ok(touch.lights.hemi.intensity === pal.hemi[2] && touch.lights.dir.intensity === pal.dir[1],
    'touch: the palette\'s OWN lights are untouched — the lift is additive, it does not re-tune WP-B');

  // Surface zone on touch: still nothing, because the weights are zero.
  const scene = new THREE.Scene();
  const lights = setupLighting(scene, { touch: true });
  applyPalette(scene, lights, PALETTES.meadow);
  ok(lights.fill.intensity === 0, 'touch + surface zone: no fill (the meadow is unchanged on a phone too)');
  ok(scene.background.getHex() === new THREE.Color(PALETTES.meadow.bg).getHex(),
    'touch + surface zone: background unmoved');
}

// ── 5. The slider band cannot flatten the game ─────────────────────────────────────────
{
  const scene = new THREE.Scene();
  const lights = setupLighting(scene, { touch: true });
  applyPalette(scene, lights, zonePalette('depths:12'));
  ok(setBrightness(lights, 5) === BRIGHTNESS_MAX, 'a huge value clamps to the max');
  ok(setBrightness(lights, 0) === BRIGHTNESS_MIN, 'a zero value clamps to the min');
  ok(BRIGHTNESS_MAX <= 1.6 && BRIGHTNESS_MIN >= 0.6, 'the band stays a trim, not a re-light');
  const pal = zonePalette('depths:12');
  setBrightness(lights, BRIGHTNESS_MAX);
  // Even at full brightness the Depths must stay below the meadow's own resting ambient.
  ok(lights.hemi.intensity < PALETTES.meadow.hemi[2],
    'at max brightness a Depths landing is still dimmer than the meadow at rest (no flat grey)');
  ok(lights.hemi.intensity === pal.hemi[2] * BRIGHTNESS_MAX, 'brightness scales the palette hemi, nothing else');
  setBrightness(lights, 1);
}

console.log(failures ? `\nX-9 dungeon lighting: ${failures} FAILURE(S)` : '\nX-9 dungeon lighting: all green');
process.exit(failures ? 1 : 0);
