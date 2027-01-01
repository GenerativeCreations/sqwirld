// W10-A WP-1 — the per-zone ART registry: grading / motes / emissive levers.
//
// This is the ANTI-CONFLICT SEAM the rest of the art wave stacks on. WP-2 (Rotheart),
// WP-3 (Sunless Root) and WP-4 (Depths banding) each ADD their own DISJOINT keys to
// ZONE_ART and their own tile-type `emissive` flags — they never co-edit one function
// body here, so the four work-packages merge cleanly.
//
// PURE CONFIG + MATH — this module imports NOTHING (no THREE, no /shared/). world.js owns
// every THREE object and calls into these helpers with plain numbers / typed arrays, so
// this file unit-tests headless under Node exactly like ambient.js's recipe table does.
//
// ─────────────────────────────────────────────────────────────────────────────────────
// ONE-HERO-LIGHT RULE (HZ-Perf — BINDING on WP-2/3/4):
//   • Glow is EMISSIVE. A glow cell is a self-illuminated MATERIAL that casts NOTHING.
//     NEVER add a PointLight/SpotLight per glow tile — that is the expensive primitive.
//   • The live-light budget per zone is the existing handful (torches, gate glows, the
//     knothole spot/fill) PLUS AT MOST ONE hero light per centerpiece: the Rotheart's
//     Heart, or Sunless Root's single warm sunbeam. Register that one light in
//     built.gradingLights so the grading hook can breathe it — do not add more.
//   • Motes are ONE THREE.Points buffer per zone, capped at MOTE_CAP points.
//   • The per-frame tick (stepMotes / gradingWave) allocates NOTHING: no `new`, no array
//     or object literals inside the loop — it only mutates the buffers built once at load
//     (the fx.js HZ-7 discipline). The grading modulator is a couple of bounded sines.
// ─────────────────────────────────────────────────────────────────────────────────────

// Perf cap: one Points buffer per zone, never more than this many live points.
export const MOTE_CAP = 150;

// Per-frame vertical drift is frame-based (matches the legacy meadow tick, which stepped
// speed*0.016 each call rather than by dt) so the meadow/glade regression stays byte-exact.
const DRIFT_STEP = 0.016;

// ── Mote behaviour axes (R7) ────────────────────────────────────────────────────────
// A mote PROFILE is `{ color, count, size, opacity, dir, drift, wanderX, wanderZ,
//   wanderSpeed, yLo, yHi, yInit, flicker, regions }`. Only `color`/`count` are usually
// worth setting per zone; every other field defaults to the legacy meadow pollen values
// via resolveMoteProfile, so `{ color, count }` alone reproduces today's motes in a new tint.
//
//   color       base tint (hex). Per-point color can be overridden by `regions` (R4) or
//               dimmed by `flicker` (R7) — both need the vertex-color buffer (see needsVertexColors).
//   count       point count, clamped to MOTE_CAP.
//   size,opacity  THREE.PointsMaterial size / opacity (whole-buffer).
//   dir         VERTICAL DIRECTION (R7): +1 = drift UP (spores of the canopy, pollen),
//               -1 = fall DOWN (spores settling in the roots band).
//   drift       [min, min+var] per-point vertical speed range (world units / frame-step).
//   wanderX/Z   WANDER (R7): sinusoidal horizontal sway amplitude per axis (0 = none).
//               Fireflies set both for a lazy 2-D drift; meadow pollen sets X only (0.004).
//   wanderSpeed temporal frequency of the wander sines.
//   yLo,yHi     vertical WRAP band: a riser past yHi respawns at yLo (and vice-versa when falling).
//   yInit       [lo,hi] initial vertical band (defaults to [yLo,yHi]).
//   flicker     FLICKER (R7): null, or `{ twinkle }` — a short-lifespan rise-and-DIE look
//               (embers): per-point brightness fades toward the band ends and twinkles, so
//               points appear to kindle, rise and burn out rather than march in lockstep.
//   regions     R4: null, or [{ x, z, r, color }] — a localized profile override. Any point
//               within radius r of world (x,z) takes `color` instead of the base tint (the
//               sunbeam's warm-gold motes inside the cold zone). Cheap: O(points × regions).

const LEGACY_POLLEN = {
  color: 0xfff2c0, count: 90, size: 0.16, opacity: 0.5,
  dir: 1, drift: [0.12, 0.28], wanderX: 0.004, wanderZ: 0, wanderSpeed: 0.5,
  yLo: 0.4, yHi: 6.2, yInit: [0.5, 5.5], flicker: null, regions: null,
};

// Fill a partial profile with the legacy meadow defaults. `drift`/`yInit` are [min, span]
// pairs (yInit = [base, span]) so a profile can override just the axes it cares about.
export function resolveMoteProfile(p) {
  if (!p) return null;
  const d = LEGACY_POLLEN;
  const prof = {
    color: p.color ?? d.color,
    count: Math.max(0, Math.min(MOTE_CAP, p.count ?? d.count)),
    size: p.size ?? d.size,
    opacity: p.opacity ?? d.opacity,
    dir: (p.dir ?? d.dir) < 0 ? -1 : 1,
    drift: p.drift ?? d.drift,
    wanderX: p.wanderX ?? d.wanderX,
    wanderZ: p.wanderZ ?? d.wanderZ,
    wanderSpeed: p.wanderSpeed ?? d.wanderSpeed,
    yLo: p.yLo ?? d.yLo,
    yHi: p.yHi ?? d.yHi,
    yInit: p.yInit ?? d.yInit,
    flicker: p.flicker ?? d.flicker,
    regions: p.regions ?? d.regions,
  };
  return prof;
}

// Whether a profile needs a per-point (vertex) color buffer: flicker fades per point and
// regions recolor per point. A plain up/down-drift profile (meadow/glade) does NOT, so it
// keeps rendering with a single whole-buffer material color — byte-identical to before.
export function needsVertexColors(prof) {
  return !!(prof && (prof.flicker || (prof.regions && prof.regions.length)));
}

// Build the mote buffers once at load. `geom` is `{ cx, cz, spread }` in WORLD units
// (world.js computes it from the zone center + extent). Returns a state object whose typed
// arrays stepMotes mutates in place. `col` is present only when needsVertexColors(prof).
//
// The X/Y/Z init formula is the exact legacy meadow distribution so meadow/glade reproduce
// byte-for-byte; the axis fields (dir/drift/y*) just parameterize what was hard-coded.
export function initMotes(prof, geom) {
  if (!prof || prof.count <= 0) return null;
  const N = prof.count;
  const { cx, cz, spread } = geom;
  const pos = new Float32Array(N * 3);
  const speed = new Float32Array(N);
  const phase = new Float32Array(N);
  const [yBase, ySpan] = prof.yInit;
  const [dMin, dVar] = prof.drift;
  for (let i = 0; i < N; i++) {
    pos[i * 3] = cx + (Math.sin(i * 53.7) * 0.5 + (i % 7) / 7 - 0.5) * 2 * spread;
    pos[i * 3 + 1] = yBase + ((i * 37) % 100) / 100 * ySpan;
    pos[i * 3 + 2] = cz + (Math.cos(i * 17.3) * 0.5 + (i % 5) / 5 - 0.5) * 2 * spread;
    speed[i] = dMin + ((i * 13) % 100) / 100 * dVar;
    phase[i] = i;
  }
  const state = { N, prof, pos, speed, phase, col: null };
  if (needsVertexColors(prof)) {
    const col = new Float32Array(N * 3);
    state.col = col;
    paintMoteColors(state, 0); // seed initial per-point colors
  }
  return state;
}

// Decompose a hex into the r/g/b unit triple (no allocation beyond the caller's out array).
function hexR(h) { return ((h >> 16) & 255) / 255; }
function hexG(h) { return ((h >> 8) & 255) / 255; }
function hexB(h) { return (h & 255) / 255; }

// Per-point color pass (flicker fade + region recolor). Mutates state.col in place; only
// called when the buffer exists. Allocation-free.
function paintMoteColors(state, t) {
  const { N, prof, pos, phase, col } = state;
  const regions = prof.regions;
  const br = hexR(prof.color), bg = hexG(prof.color), bb = hexB(prof.color);
  const yLo = prof.yLo, yHi = prof.yHi, span = (yHi - yLo) || 1;
  const flick = prof.flicker;
  for (let i = 0; i < N; i++) {
    let r = br, g = bg, b = bb;
    // R4 localized region override — any point inside a region radius takes its color.
    if (regions) {
      const x = pos[i * 3], z = pos[i * 3 + 2];
      for (let k = 0; k < regions.length; k++) {
        const rg = regions[k];
        const dx = x - rg.x, dz = z - rg.z;
        if (dx * dx + dz * dz <= rg.r * rg.r) { r = hexR(rg.color); g = hexG(rg.color); b = hexB(rg.color); break; }
      }
    }
    // R7 flicker — rise-and-die: brightness fades toward the band ends (kindle low, burn
    // out high) and twinkles per point, so embers appear to be born, rise and gutter.
    if (flick) {
      const frac = (pos[i * 3 + 1] - yLo) / span; // 0 at bottom, 1 at top
      const rise = Math.min(1, frac * 3);          // quick kindle off the floor
      const die = Math.min(1, (1 - frac) * 3);     // gutter out near the top
      const twinkle = 0.6 + 0.4 * Math.sin(t * 6 + phase[i] * 1.7);
      const bexp = Math.max(0, rise) * Math.max(0, die) * twinkle;
      r *= bexp; g *= bexp; b *= bexp;
    }
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
  }
}

// Per-frame mote tick. Mutates state.pos (and state.col when present) IN PLACE — no
// allocation. world.js flags the geometry attributes dirty after calling. Honors the R7
// axes: dir (up/down), wanderX/Z (sinusoidal), and flicker (via the color pass).
export function stepMotes(state, t) {
  if (!state) return;
  const { N, prof, pos, speed, phase } = state;
  const dir = prof.dir, yLo = prof.yLo, yHi = prof.yHi;
  const wx = prof.wanderX, wz = prof.wanderZ, ws = prof.wanderSpeed;
  for (let i = 0; i < N; i++) {
    pos[i * 3 + 1] += dir * speed[i] * DRIFT_STEP; // DIRECTION: rise or fall
    if (wx) pos[i * 3] += Math.sin(t * ws + phase[i]) * wx;         // WANDER x
    if (wz) pos[i * 3 + 2] += Math.cos(t * ws + phase[i]) * wz;     // WANDER z
    // vertical wrap: a riser past the ceiling respawns at the floor; a faller vice-versa.
    if (dir > 0) { if (pos[i * 3 + 1] > yHi) pos[i * 3 + 1] = yLo; }
    else { if (pos[i * 3 + 1] < yLo) pos[i * 3 + 1] = yHi; }
  }
  if (state.col) paintMoteColors(state, t);
}

// ── Grading (1D + R2) ─────────────────────────────────────────────────────────────────
// A GRADING config is `{ type, bpm, min, max, anchor, speed }`:
//   type    'none' | 'sine' | 'heartbeat'. heartbeat (R2) is a slow lub-dub double pulse.
//   bpm     pulses per minute (R2 Rotheart ≈ 26). Period = 60/bpm seconds.
//   min,max emissive-intensity (or hero-light-intensity fraction) the wave lerps between.
//   anchor  {tx,ty} the pulse RADIATES from (R2). world.js turns it into per-glow-cell
//           phase offsets via buildGlowPhases so the light washes OUTWARD from the organ.
//   speed   phase-delay speed (world units / cycle) for that radiation; higher = faster wash.
// The math is pure and bounded; the wave is evaluated per glow cell (with its phase offset)
// and per hero light, allocation-free, each frame.

// A single heartbeat over phase p∈[0,1): a big "lub" then a smaller "dub", then rest.
// Returns 0..1. Two Gaussian bumps — cheap, bounded, and unmistakably a pulse not a sine.
export function heartbeat(p) {
  const q = ((p % 1) + 1) % 1;
  const lub = Math.exp(-((q - 0.10) * (q - 0.10)) / (2 * 0.055 * 0.055));
  const dub = 0.6 * Math.exp(-((q - 0.28) * (q - 0.28)) / (2 * 0.06 * 0.06));
  const v = lub + dub;
  return v > 1 ? 1 : v;
}

// Gentle sine pulse over phase p∈[0,1): 0..1, one swell per cycle.
export function sinePulse(p) {
  return 0.5 - 0.5 * Math.cos(((p % 1) + 1) % 1 * Math.PI * 2);
}

// The 0..1 waveform value at time t, offset by a per-cell phase (in CYCLES). Farther cells
// pulse LATER (subtract their phase) so the wash radiates outward from the anchor.
export function gradingWave(cfg, t, phaseCycles = 0) {
  if (!cfg || cfg.type === 'none' || !cfg.type) return 1;
  const period = 60 / (cfg.bpm || 60);
  const p = t / period - phaseCycles;
  return cfg.type === 'heartbeat' ? heartbeat(p) : sinePulse(p);
}

// Map a grading wave value (0..1) to an intensity between cfg.min and cfg.max.
export function gradingIntensity(cfg, wave) {
  const lo = cfg && cfg.min != null ? cfg.min : 0.35;
  const hi = cfg && cfg.max != null ? cfg.max : 1.0;
  return lo + (hi - lo) * wave;
}

// PHASE-DELAY-BY-DISTANCE (R2), computed ONCE at build (no per-frame cost). For each glow
// cell, phase = distance(cell, anchor) / speed — the number of cycles the pulse lags by
// the time it reaches that cell. `cells` is an array of {x,z} world points; `anchor` is
// {x,z}; returns a Float32Array of per-cell phase offsets (in cycles).
export function buildGlowPhases(cells, anchor, speed) {
  const out = new Float32Array(cells.length);
  if (!anchor || !(speed > 0)) return out; // no anchor → uniform pulse (all phase 0)
  for (let i = 0; i < cells.length; i++) {
    const dx = cells[i].x - anchor.x, dz = cells[i].z - anchor.z;
    out[i] = Math.sqrt(dx * dx + dz * dz) / speed;
  }
  return out;
}

// ── Emissive tiles (1C) ─────────────────────────────────────────────────────────────────
// Which tile TYPES render as glow cells. A cell glows when its resolved tile-type def is
// emissive. WP-2/3/4 opt a type in by adding its key here OR setting `emissive: true` on
// the type's registry entry (shared/tiletypes.js). glow-moss glows out of the box.
export const EMISSIVE_TILE_KEYS = new Set(['glowmoss']);

// Pure predicate on a tile-type def (from tileTypeAt) — safe on null/plain cells.
export function isEmissiveTile(def) {
  return !!(def && (def.emissive === true || EMISSIVE_TILE_KEYS.has(def.key)));
}

// The default glow look (whole-material base; per-cell pulse rides the instanceGlow attr).
export const GLOW_DEFAULTS = { color: 0x2a3a24, emissive: 0x6fd08a, baseIntensity: 0.85 };

// ── THE REGISTRY ────────────────────────────────────────────────────────────────────────
// ZONE_ART[zoneId] = { motes?, grading?, emissive? }. A zone with NO entry renders exactly
// as it does today (fall-through — artFor returns null and world.js builds nothing extra).
//
// WP-1 seeds ONLY meadow + glade (the two zones that already had motes) as a regression
// lock. The keys WP-2/3/4 will ADD (documented here so the seam is explicit):
//   • WP-2  ZONE_ART.rotheart    — amber spore motes (dir up) + a HEARTBEAT grading pulse
//                                   (bpm≈26, anchor = the Heart tile) + amber emissive veins.
//   • WP-3  ZONE_ART.sunlessroot — cyan/violet FIREFLY motes (wanderX+wanderZ) + a slow glow
//                                   pulse + a warm-gold `regions` override inside the one
//                                   sunbeam column + cyan emissive glow clusters.
//   • WP-4  ZONE_ART.<band>      — per-strata profiles reached by the depths band function:
//                                   spores → fireflies → crystal-shimmer → EMBERS (flicker,
//                                   dir up, rise-and-die) → near-dark; each with its emissive.
//
// `emissive` here is the per-zone glow config: `{ color, emissive, baseIntensity }`
// overriding GLOW_DEFAULTS. `grading.anchor` is in TILE coords (world.js resolves it).
export const ZONE_ART = {
  meadow: {
    // regression lock: the exact legacy gold-pollen profile, drifting up. No glow, no grading.
    motes: { color: 0xfff2c0, count: 90 },
  },
  canopy: { // fireflies under the moon: slow, wandering, breathing gold-green
    motes: { color: 0xe6ff8a, count: 130, size: 0.24, opacity: 0.95, dir: 1, drift: [0.02, 0.06], wanderX: 0.016, wanderZ: 0.016, wanderSpeed: 0.7, yLo: 0.4, yHi: 4.6, flicker: { twinkle: 1 } },
    emissive: false,
  },
  glade: {
    // glade shared meadow's motes verbatim (same pal===meadow||glade gate); keep them identical.
    motes: { color: 0xfff2c0, count: 90 },
  },
  // ── W10-A WP-2 — THE ROTHEART (amber / alive). ────────────────────────────────────────
  rotheart: {
    // Amber SPORES drifting up off the living heartwood — warm, slow, sparse.
    motes: { color: 0xffb14d, count: 96, size: 0.15, opacity: 0.42, dir: 1, drift: [0.08, 0.2] },
    // R2 — the pulse is a HEARTBEAT, not a sine: a slow lub-dub (~26 bpm) anchored on the
    // Heart's tile (35,35 = center of the 70×70 roots grid) that RADIATES outward. world.js
    // turns `anchor` into per-vein phase offsets (buildGlowPhases): stand anywhere and the
    // amber washes out from the organ. The one hero PointLight at the Heart breathes on the
    // same beat (uniform phase). min/max bound the emissive-intensity + hero-light fraction.
    grading: { type: 'heartbeat', bpm: 26, min: 0.5, max: 1.55, anchor: { tx: 35, ty: 35 }, speed: 40 },
    // Amber emissive veins: the glow-moss `hex` in the zone's tileTypes reads warm; this glow
    // slab over each vein cell is amber (overriding the default green glow-moss look).
    emissive: { color: 0x3a2410, emissive: 0xff9a3c, baseIntensity: 0.9 },
  },
  // WP-3 — The Sunless Root: a bioluminescent underworld. Cyan/violet FIREFLIES that WANDER
  // (R7 sinusoidal sway on both axes) drifting gently up through the dark; a slow uniform
  // GLOW pulse breathing the emissive glow-moss clusters; and — R4 — a warm-GOLD `regions`
  // override locked to the one sunbeam alcove (tile 64,50 → world 129,101 via tileToWorld),
  // so the handful of motes inside the beam turn warm while the whole zone stays cold. The
  // region radius is generous (the alcove sits at the mote field's sparse corner) so the
  // beam GLITTERS — LEAD TASTE (W10-A funnel): widened r16→r24 so the alcove catches 8 gold
  // motes (was 2), enough sparkle to read as a real shaft of sun. (Counts vs the fixed init
  // distribution: r20→5, r22→7, r24→8 — 24 landed squarely in the intended 5–8 range.)
  //
  // P13-2 WP-1B — r24→r32. The alcove stopped being a dead end and became the Rootstair
  // mouth, so the beam has to read as something you walk INTO rather than a pocket you stand
  // in. r=32 reaches back along the connecting spur (~11 world units of corridor) as well as
  // over the door, so the gold leads the eye up the approach to the exit instead of pooling
  // on one tile. Measured against the same fixed init distribution: r24→8, r28→11, r32→12.
  sunlessroot: {
    motes: {
      color: 0x8fe6ff, count: 130, size: 0.13, opacity: 0.6,
      dir: 1, drift: [0.03, 0.10], wanderX: 0.010, wanderZ: 0.010, wanderSpeed: 0.5,
      yLo: 0.5, yHi: 5.5, yInit: [0.8, 4.5],
      regions: [{ x: 129, z: 101, r: 32, color: 0xffcf7a }],
    },
    grading: { type: 'sine', bpm: 15, min: 0.55, max: 1.0 }, // slow uniform glow pulse (no anchor)
    emissive: { color: 0x113044, emissive: 0x4fd8e4, baseIntensity: 0.85 }, // cyan glow clusters
  },
  // ── VERTICALITY PASS — THE HOLLOW DEEP (the chasm). ──────────────────────────────────
  // Rot-green spores rising off the abyss + the glow-moss rim veins breathing on a slow
  // pulse ANCHORED on the pit (36,36 = centre of the 72×72 grid), so the sick green light
  // washes UP and out of the void you descend around. Deeper, dirtier green than the
  // Sunless Root's clean bioluminescence — this is rot, not wonder.
  hollowdeep: {
    motes: { color: 0x7fc47a, count: 88, size: 0.15, opacity: 0.5, dir: 1, drift: [0.05, 0.14], wanderX: 0.008, wanderZ: 0.008, wanderSpeed: 0.5, yLo: 0.4, yHi: 6.5, yInit: [0.6, 5.0] },
    grading: { type: 'sine', bpm: 22, min: 0.5, max: 1.2, anchor: { tx: 36, ty: 36 }, speed: 34 },
    emissive: { color: 0x1c2a18, emissive: 0x62c46e, baseIntensity: 0.95 }, // rot-green rim veins
  },
};

// ── WP-4C: Endless Depths per-band ART profiles ─────────────────────────────────────────
// Reached via the band function so EVERY landing (N≥1) resolves to a strata profile — total,
// mirroring the palette guarantee. R7 is BINDING: the bands must differ in MOTION, not just
// colour, or the five strata read as one place. Each band's motion axis (see zoneart.js R7
// notes above) is called out below. Kept import-free: the depths id is matched with a local
// regex and the band computed inline, so this whole file still unit-tests headless.
//
//   band 0 ROOT   — spores DRIFT DOWN (dir −1): settling motes, the roots exhaling dust.
//   band 1 FUNGAL — fireflies WANDER (wanderX+wanderZ, slow): lazy 2-D bioluminescent drift.
//   band 2 CRYSTAL— dust SHIMMERS in place (near-zero drift, FAST tiny jitter + twinkle).
//   band 3 EMBER  — embers RISE AND DIE (dir +1 + flicker): kindle low, gutter out high.
//   band 4+ DARK  — near-still: a few slow, dim motes barely stirring the void.
export function depthsBandOf(N) { return Math.max(0, Math.floor((Number(N) - 1) / 5)); }

const STRATA_ART = [
  { // 0 ROOT STRATA — spores FALL. Earthy tan, no glow, no grading.
    motes: { color: 0xc8a878, count: 70, size: 0.14, opacity: 0.42, dir: -1, drift: [0.05, 0.14], wanderX: 0, yLo: 0.4, yHi: 6.0, yInit: [1.0, 5.0] },
  },
  { // 1 FUNGAL — fireflies WANDER. Green bioluminescence + a slow breathing glow pulse.
    motes: { color: 0x9fe08a, count: 84, size: 0.15, opacity: 0.6, dir: 1, drift: [0.03, 0.08], wanderX: 0.014, wanderZ: 0.014, wanderSpeed: 0.6, yLo: 0.5, yHi: 5.5 },
    emissive: { color: 0x1e2a1a, emissive: 0x7fe088, baseIntensity: 0.9 },
    grading: { type: 'sine', bpm: 20, min: 0.55, max: 1.0 },
  },
  { // 2 CRYSTAL — dust SHIMMERS: fast tiny jitter + per-point twinkle, almost no vertical drift.
    motes: { color: 0x9fd8f0, count: 76, size: 0.13, opacity: 0.7, dir: 1, drift: [0.01, 0.03], wanderX: 0.006, wanderZ: 0.006, wanderSpeed: 1.7, yLo: 0.5, yHi: 5.5, flicker: { twinkle: 1 } },
  },
  { // 3 EMBER — embers RISE AND DIE (the WP-1 flicker axis) + an orange emissive glow flicker.
    motes: { color: 0xff8040, count: 80, size: 0.16, opacity: 0.72, dir: 1, drift: [0.10, 0.26], wanderX: 0.003, yLo: 0.4, yHi: 6.4, yInit: [0.4, 1.5], flicker: { twinkle: 1 } },
    emissive: { color: 0x2a1408, emissive: 0xff6a26, baseIntensity: 1.0 },
    grading: { type: 'sine', bpm: 54, min: 0.5, max: 1.0 },
  },
  { // 4 THE DARK BELOW — near-still: sparse, slow, dim. No glow — the light is nearly gone.
    motes: { color: 0x46506a, count: 26, size: 0.12, opacity: 0.34, dir: 1, drift: [0.01, 0.03], wanderX: 0.004, wanderZ: 0.004, wanderSpeed: 0.4, yLo: 0.4, yHi: 6.0 },
  },
];

// The strata art for a landing N (total for all N≥1: band ≥ 5 clamps to The Dark Below).
export function depthsArtFor(N) {
  return STRATA_ART[Math.min(STRATA_ART.length - 1, depthsBandOf(N))];
}

// ── THE ENDLESS CLIMB per-reach ART profiles ─────────────────────────────────────────────
// STRATA_ART's mirror upward, under the identical contract: reached via the band function so
// EVERY bough (N≥1) resolves to a profile, total, and clamping past band 4 exactly as the five
// strata clamp to The Dark Below. Kept import-free the same way — a local regex and the band
// computed inline — so this file still unit-tests headless.
//
// R7 IS BINDING HERE TOO, and it is the whole reason this table is not five hexes: the bands
// must differ in MOTION, not just colour, or the five reaches read as one windy place. The
// Depths' five motions were authored as an answer to "what is the air doing down here"; the
// Climb's five are the answer to "what is the air doing to YOU", which on a branch in open sky
// is a different question and gives a different set:
//
//   band 0 LEAFWAKE    — leaf litter BLOWS ACROSS (strong wander, low vertical drift): still
//                        inside the canopy, so the air moves sideways through leaves.
//   band 1 WINDWARD    — seeds and chaff STREAM UP AND PAST (dir +1, the fastest drift on the
//                        Climb, wander on one axis only): everything leaning one way.
//   band 2 CLOUDLINE   — cloud HANGS (near-zero drift, a slow heavy sway, the densest count and
//                        the largest, softest motes): you are inside it and it is not going
//                        anywhere. The one band whose air is STILL, which is what makes the
//                        reach below and the reach above both read as wind.
//   band 3 FROSTBOUGH  — spindrift RIPS PAST AND GLITTERS (fast drift + twinkle, fine and
//                        sparse): above the weather, hard light on blown ice.
//   band 4+ EMPTY ABOVE— almost nothing, rising and not coming back (very sparse, slow, dim):
//                        no horizon, no ground, no top. The Dark Below's near-stillness, except
//                        that what little there is goes UP and out of frame forever.
//
// No `emissive` and no `grading` on any reach, and that is deliberate rather than unfinished:
// every band of the Depths that carries them is lit from WITHIN (glow-moss, crystal, embers),
// and a bough is lit by the sky. A breathing glow on open-air timber would be a light source
// with nothing making it.
export function climbBandOf(N) { return Math.max(0, Math.floor((Number(N) - 1) / 5)); }

const REACH_ART = [
  { // 0 LEAFWAKE — leaf BLOWS ACROSS. Warm green, the last of the canopy's own litter.
    motes: { color: 0x9fd070, count: 82, size: 0.16, opacity: 0.46, dir: 1, drift: [0.02, 0.06], wanderX: 0.020, wanderZ: 0.016, wanderSpeed: 0.9, yLo: 0.5, yHi: 6.5, yInit: [0.8, 5.0] },
  },
  { // 1 THE WINDWARD — chaff STREAMS UP AND PAST. One wander axis only, so the field has a
    // direction instead of a shimmer: the palette's "everything leaning one way" in motion.
    motes: { color: 0xd8cba6, count: 94, size: 0.13, opacity: 0.5, dir: 1, drift: [0.22, 0.44], wanderX: 0.012, wanderSpeed: 1.3, yLo: 0.4, yHi: 7.0, yInit: [0.4, 2.0] },
  },
  { // 2 THE CLOUDLINE — cloud HANGS. The stillest, densest, largest, softest field on the
    // Climb, and the only band where the air is not moving you somewhere.
    motes: { color: 0xeae4d6, count: 132, size: 0.26, opacity: 0.34, dir: 1, drift: [0.005, 0.02], wanderX: 0.004, wanderZ: 0.004, wanderSpeed: 0.22, yLo: 0.3, yHi: 7.0, yInit: [0.4, 6.0] },
  },
  { // 3 THE FROSTBOUGH — spindrift RIPS PAST AND GLITTERS. Fine, fast, sparse, twinkling:
    //  hard blue light on blown ice is the reach's whole look and this is it moving.
    motes: { color: 0xe4f4ff, count: 72, size: 0.11, opacity: 0.72, dir: 1, drift: [0.30, 0.62], wanderX: 0.008, wanderSpeed: 2.1, yLo: 0.4, yHi: 7.0, yInit: [0.4, 3.0], flicker: { twinkle: 1 } },
  },
  { // 4+ THE EMPTY ABOVE — almost nothing, going up and not coming back.
    motes: { color: 0xcfc8b8, count: 22, size: 0.12, opacity: 0.3, dir: 1, drift: [0.04, 0.10], wanderX: 0.003, wanderZ: 0.003, wanderSpeed: 0.35, yLo: 0.4, yHi: 7.0 },
  },
];

// The reach art for a bough N (total for all N≥1: band ≥ 5 clamps to The Empty Above).
export function climbArtFor(N) {
  return REACH_ART[Math.min(REACH_ART.length - 1, climbBandOf(N))];
}

// A depths landing id, with or without a shard suffix (the shard never changes the profile).
const DEPTHS_ID = /^depths:(\d+)(?:#\d+)?$/;
// …and a climb bough id, same shape, same reason: every shard of bough N looks identical.
const CLIMB_ID = /^climb:(\d+)(?:#\d+)?$/;

// Look up a zone's art config, or null for a zone with no entry (fall-through to today's look).
// A depths:<N> landing resolves to its STRATA band profile (WP-4C) and a climb:<N> bough to its
// REACH band profile; every other id reads the static ZONE_ART table.
export function artFor(zoneId) {
  const id = String(zoneId);
  const m = DEPTHS_ID.exec(id);
  if (m) return depthsArtFor(Number(m[1]));
  const c = CLIMB_ID.exec(id);
  if (c) return climbArtFor(Number(c[1]));
  return ZONE_ART[id] || null;
}
