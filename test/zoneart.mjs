// W10-A WP-1 — engine art levers (zoneart.js). Pure config + math, so this runs headless
// under Node with no THREE and no browser shims. Covers the plan's WP-1 test block:
//   • fall-through identity for a zone with no ZONE_ART entry
//   • meadow/glade mote regression-lock (byte-for-byte vs the legacy inline build+tick)
//   • emissive glow builds ONLY when glow cells exist (isEmissiveTile predicate)
//   • the per-frame tick is allocation-free (mutates the same buffers, no `new` in source)
//   • R7 axes: direction (up/down), wander (sinusoidal), flicker (rise-and-die fade)
//   • R4 localized mote regions recolor points inside the radius
//   • R2 heartbeat waveform (lub-dub double pulse) + phase-delay-by-distance
// Run: node test/zoneart.mjs

import {
  ZONE_ART, artFor, resolveMoteProfile, needsVertexColors, initMotes, stepMotes,
  isEmissiveTile, EMISSIVE_TILE_KEYS, MOTE_CAP, heartbeat, sinePulse, gradingWave,
  gradingIntensity, buildGlowPhases, depthsArtFor, depthsBandOf,
} from '../public/js/zoneart.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log('  ✗ ' + msg); failures++; } };
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── Fall-through: a zone with no entry gets null (renders as today) ──────────────────
ok(artFor('some-future-zone') === null, 'unknown zone falls through to null');
ok(artFor('drey') === null, 'drey (no ZONE_ART entry) falls through to null');
ok(artFor('meadow') && artFor('meadow').motes, 'meadow has a mote entry');
ok(resolveMoteProfile(null) === null, 'resolveMoteProfile(null) is null (no motes)');

// ── Meadow/glade regression: byte-for-byte vs the legacy inline formula ──────────────
// The exact code that shipped in world.js before WP-1 (init + per-frame tick).
function legacyBuild(cx, cz, spread) {
  const N = 90;
  const pos = new Float32Array(N * 3);
  const speed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = cx + (Math.sin(i * 53.7) * 0.5 + (i % 7) / 7 - 0.5) * 2 * spread;
    pos[i * 3 + 1] = 0.5 + ((i * 37) % 100) / 100 * 5.5;
    pos[i * 3 + 2] = cz + (Math.cos(i * 17.3) * 0.5 + (i % 5) / 5 - 0.5) * 2 * spread;
    speed[i] = 0.12 + ((i * 13) % 100) / 100 * 0.28;
  }
  return { pos, speed };
}
function legacyTick(pos, speed, t) {
  for (let i = 0; i < speed.length; i++) {
    pos[i * 3 + 1] += speed[i] * 0.016;
    pos[i * 3] += Math.sin(t * 0.5 + i) * 0.004;
    if (pos[i * 3 + 1] > 6.2) pos[i * 3 + 1] = 0.4;
  }
}

const geom = { cx: 31, cz: 31, spread: 25.2 };
const legacy = legacyBuild(geom.cx, geom.cz, geom.spread);
const prof = resolveMoteProfile(ZONE_ART.meadow.motes);
ok(prof.count === 90 && prof.color === 0xfff2c0 && prof.size === 0.16 && prof.opacity === 0.5, 'meadow profile matches legacy constants');
ok(prof.dir === 1, 'meadow drifts UP (dir +1)');
ok(!needsVertexColors(prof), 'plain drift profile needs NO vertex colors (byte-identical material)');
const state = initMotes(prof, geom);
let initExact = true;
for (let i = 0; i < 90 * 3; i++) if (!approx(state.pos[i], legacy.pos[i])) initExact = false;
ok(initExact, 'meadow initial positions are byte-identical to legacy');
let speedExact = true;
for (let i = 0; i < 90; i++) if (!approx(state.speed[i], legacy.speed[i])) speedExact = false;
ok(speedExact, 'meadow per-point speeds are byte-identical to legacy');

// Run several frames through both and compare.
let tickExact = true;
for (const t of [0.16, 1.0, 5.5, 12.34, 60.0]) {
  legacyTick(legacy.pos, legacy.speed, t);
  stepMotes(state, t);
  for (let i = 0; i < 90 * 3; i++) if (!approx(state.pos[i], legacy.pos[i], 1e-6)) tickExact = false;
}
ok(tickExact, 'meadow per-frame tick is byte-identical to legacy (drift + sway + wrap)');
ok(JSON.stringify(resolveMoteProfile(ZONE_ART.glade.motes)) === JSON.stringify(prof), 'glade motes identical to meadow');

// ── Cap: count clamps to MOTE_CAP ────────────────────────────────────────────────────
ok(resolveMoteProfile({ count: 9999 }).count === MOTE_CAP, `count clamps to MOTE_CAP (${MOTE_CAP})`);

// ── Emissive predicate: glow ONLY when a glow cell exists ────────────────────────────
ok(isEmissiveTile({ key: 'glowmoss' }) === true, 'glowmoss is emissive');
ok(isEmissiveTile({ key: 'water' }) === false, 'water is not emissive');
ok(isEmissiveTile({ key: 'amber', emissive: true }) === true, 'a type flagged emissive glows (WP-2/3/4 seam)');
ok(isEmissiveTile(null) === false, 'a plain/null cell never glows (no-glow zone builds no mesh)');
ok(EMISSIVE_TILE_KEYS.has('glowmoss'), 'EMISSIVE_TILE_KEYS is the documented opt-in seam');

// ── R7 DIRECTION: spores fall (dir -1) and wrap bottom→top ───────────────────────────
const downProf = resolveMoteProfile({ count: 4, dir: -1, drift: [5, 0], wanderX: 0, yLo: 1, yHi: 5, yInit: [3, 0] });
const down = initMotes(downProf, { cx: 0, cz: 0, spread: 1 });
const y0 = down.pos[1];
stepMotes(down, 0);
ok(down.pos[1] < y0, 'dir -1 drifts DOWN (y decreases)');
for (let n = 0; n < 200; n++) stepMotes(down, n * 0.1);
ok(down.pos[1] >= 1 && down.pos[1] <= 5, 'faller wraps within [yLo,yHi] (respawns at ceiling)');

// ── R7 WANDER: horizontal sinusoidal sway present when wanderX/Z set, absent otherwise ─
const wanderProf = resolveMoteProfile({ count: 1, dir: 1, drift: [0, 0], wanderX: 0.5, wanderZ: 0.5, wanderSpeed: 1, yLo: 0, yHi: 100, yInit: [10, 0] });
const wander = initMotes(wanderProf, { cx: 0, cz: 0, spread: 1 });
const wx0 = wander.pos[0], wz0 = wander.pos[2];
for (let n = 1; n <= 20; n++) stepMotes(wander, n * 0.3);
ok(wander.pos[0] !== wx0, 'wanderX moves the point horizontally (X)');
ok(wander.pos[2] !== wz0, 'wanderZ moves the point horizontally (Z)');
const noWander = initMotes(resolveMoteProfile({ count: 1, dir: 1, drift: [0, 0], wanderX: 0, wanderZ: 0, yInit: [10, 0] }), { cx: 0, cz: 0, spread: 1 });
const nwx = noWander.pos[0];
for (let n = 1; n <= 20; n++) stepMotes(noWander, n * 0.3);
ok(noWander.pos[0] === nwx, 'no wander → X is perfectly still');

// ── R7 FLICKER: embers get a per-point color buffer that fades (rise-and-die) ─────────
const emberProf = resolveMoteProfile({ count: 8, color: 0xffffff, dir: 1, drift: [1, 0], flicker: { twinkle: 1 }, yLo: 0, yHi: 10, yInit: [0, 10] });
ok(needsVertexColors(emberProf), 'flicker profile needs a vertex-color buffer');
const ember = initMotes(emberProf, { cx: 0, cz: 0, spread: 1 });
ok(ember.col instanceof Float32Array && ember.col.length === 8 * 3, 'ember state carries a per-point color buffer');
// A point near the very bottom of the band (frac≈0) should be dim (kindling), not full white.
let sawDim = false;
for (let i = 0; i < 8; i++) {
  const frac = (ember.pos[i * 3 + 1] - 0) / 10;
  const bright = ember.col[i * 3];
  if (frac < 0.15 && bright < 0.9) sawDim = true;
}
ok(sawDim, 'flicker fades points toward the band ends (rise-and-die kindle)');

// ── R4 REGIONS: a point inside the region radius takes the region color ──────────────
const regionColor = 0xffd060;
const regProf = resolveMoteProfile({ count: 1, color: 0x2040ff, dir: 1, drift: [0, 0], wanderX: 0, yInit: [3, 0], regions: [{ x: 0, z: 0, r: 5, color: regionColor }] });
ok(needsVertexColors(regProf), 'regions profile needs a vertex-color buffer');
const reg = initMotes(regProf, { cx: 0, cz: 0, spread: 1 }); // point lands near (0,0) → inside r=5
const gold = ((regionColor >> 16) & 255) / 255;
ok(approx(reg.col[0], gold, 1e-6), 'a mote inside a region takes the region color (sunbeam gold)');

// ── R2 HEARTBEAT waveform: a lub-dub DOUBLE pulse, bounded 0..1 ──────────────────────
let maxima = 0, prev = heartbeat(-0.02), cur = heartbeat(0), inBounds = true;
for (let k = 1; k <= 100; k++) {
  const p = k / 100;
  const next = heartbeat(p);
  if (cur > prev && cur >= next && cur > 0.15) maxima++;
  if (next < 0 || next > 1) inBounds = false;
  prev = cur; cur = next;
}
ok(inBounds, 'heartbeat stays within [0,1]');
ok(maxima >= 2, `heartbeat has a double pulse (lub-dub) — found ${maxima} peaks`);
ok(heartbeat(0.7) < 0.2, 'heartbeat rests (quiet) between beats');
ok(sinePulse(0) < 0.01 && sinePulse(0.5) > 0.99, 'sinePulse swells once per cycle');

// ── gradingWave / gradingIntensity: bounded, phase-shiftable, honors bpm ─────────────
const cfg = { type: 'heartbeat', bpm: 26, min: 0.3, max: 1.2, speed: 10 };
const period = 60 / 26;
ok(approx(gradingWave(cfg, 0.10 * period, 0), heartbeat(0.10)), 'gradingWave maps t→phase by bpm');
ok(gradingWave({ type: 'none' }, 5) === 1, 'grading type none → flat 1 (no pulse)');
const gi = gradingIntensity(cfg, 0.5);
ok(gi === 0.3 + (1.2 - 0.3) * 0.5, 'gradingIntensity lerps min..max');
// A phase offset delays the same waveform (radiation): value at t with phase φ equals value at t-φ*period with phase 0.
ok(approx(gradingWave(cfg, 1.0, 0.25), gradingWave(cfg, 1.0 - 0.25 * period, 0)), 'phase offset delays the wave (outward radiation)');

// ── R2 PHASE-DELAY-BY-DISTANCE: phase = dist/speed, monotonic with distance ──────────
const anchor = { x: 0, z: 0 };
const cells = [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 0, z: 12 }, { x: 9, z: 12 }];
const phases = buildGlowPhases(cells, anchor, 6);
ok(phases[0] === 0, 'anchor cell has zero phase (pulse starts here)');
ok(approx(phases[1], 1) && approx(phases[2], 2), 'phase = distance / speed');
ok(phases[3] > phases[1], 'farther cell lags more (radiates outward)');
ok(buildGlowPhases(cells, null, 6).every((p) => p === 0), 'no anchor → uniform pulse (all phase 0)');

// ── Allocation-free tick: same buffer identity across frames; no `new` in the hot path ─
const before = state.pos;
stepMotes(state, 99);
ok(state.pos === before, 'stepMotes reuses the same position buffer (no realloc)');
const src = stepMotes.toString();
ok(!/\bnew\b/.test(src), 'stepMotes source contains no `new` (allocation-free per frame)');
ok(!/\bnew\b/.test(gradingWave.toString()) && !/\bnew\b/.test(heartbeat.toString()), 'grading math is allocation-free');

// ── WP-4C: Endless Depths per-band mote profiles (R7 — bands differ in MOTION) ────────
// artFor resolves a depths:<N> id (with or without a shard suffix) to its strata band art.
ok(artFor('depths:1') === depthsArtFor(1), 'artFor resolves depths:1 to its band art');
ok(artFor('depths:16#7') === depthsArtFor(16), 'artFor ignores the shard suffix (depths:16#7 === depths:16)');
ok(artFor('drey') === null && artFor('some-future-zone') === null, 'non-depths ids still fall through unchanged');
// Totality: every landing N≥1 resolves to a real profile with motes (band ≥5 clamps to Dark).
let dTotal = true;
for (let N = 1; N <= 500; N++) { const a = depthsArtFor(N); if (!a || !a.motes) dTotal = false; }
ok(dTotal, 'depthsArtFor is total for N=1..500 (every landing has a mote profile)');
ok(depthsArtFor(26) === depthsArtFor(999), 'past the last band the profile clamps to The Dark Below');
// R7 BINDING — the five bands must differ in MOTION, not just colour:
const sRoot = resolveMoteProfile(depthsArtFor(1).motes);    // band 0
const sFungal = resolveMoteProfile(depthsArtFor(6).motes);  // band 1
const sCrystal = resolveMoteProfile(depthsArtFor(11).motes);// band 2
const sEmber = resolveMoteProfile(depthsArtFor(16).motes);  // band 3
ok(sRoot.dir === -1, 'ROOT spores DRIFT DOWN (dir −1) — the only falling band');
ok(sFungal.dir === 1 && sFungal.wanderX > 0 && sFungal.wanderZ > 0 && !sFungal.flicker, 'FUNGAL fireflies WANDER (both axes, no flicker)');
ok(sCrystal.flicker && sCrystal.wanderSpeed > sFungal.wanderSpeed && sCrystal.drift[1] < sFungal.drift[1], 'CRYSTAL SHIMMERS in place (twinkle + faster jitter, less drift than fireflies)');
ok(sEmber.dir === 1 && !!sEmber.flicker && sEmber.drift[1] > sCrystal.drift[1], 'EMBER embers RISE (dir +1) AND DIE (flicker), faster rise than the crystal shimmer');
// Distinct motion signatures across the four moving bands (dir, wander, flicker all differ).
const sig = (p) => `${p.dir}|${p.wanderX > 0}|${p.wanderZ > 0}|${!!p.flicker}|${p.drift[1] > 0.1}`;
ok(new Set([sig(sRoot), sig(sFungal), sig(sCrystal), sig(sEmber)]).size === 4, 'all four bands carry a DISTINCT motion signature (R7 satisfied)');
// Only the two emissive bands (fungal/ember) carry a glow + grading pulse.
ok(depthsArtFor(6).emissive && depthsArtFor(6).grading, 'FUNGAL carries an emissive glow + a breathing pulse');
ok(depthsArtFor(16).emissive && depthsArtFor(16).grading, 'EMBER carries an emissive glow + a flicker pulse');
ok(!depthsArtFor(1).emissive && !depthsArtFor(11).emissive && !depthsArtFor(21).emissive, 'ROOT / CRYSTAL / DARK carry no emissive glow');
ok(depthsBandOf(1) === 0 && depthsBandOf(21) === 4 && depthsBandOf(99) >= 5, 'depthsBandOf mirrors the shared band function');

console.log(failures ? `\nZONEART FAIL (${failures})` : '\n✓ zoneart (WP-1 engine levers) — all checks pass');
process.exit(failures ? 1 : 0);
