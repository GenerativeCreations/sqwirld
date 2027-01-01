// Generative per-zone ambience (#19). Each zone gets a synthesized soundscape — a
// small bed of looping filtered noise + low drones, plus sparse randomized one-shots
// (birdsong, drips, skitters) — all WebAudio, zero asset files, exactly like audio.js.
//
// Design goals from the plan:
//  - never obviously loops: continuous layers drift under slow LFOs at incommensurate
//    rates (all modulation runs in the audio thread — NO per-frame JS), and the sparse
//    events fire on randomized self-rescheduling timers (a handful, every several sec).
//  - trivial CPU: a zone bed is ~4–8 persistent nodes.
//  - crossfades ~2s on zone change; feeds audio.js's `master` so the existing volume
//    slider + mute already apply, gated behind a new "Zone soundscape" setting.
//  - starts only after the first user gesture: getAudioNodes() calls audio.js's
//    ensureCtx() which resumes a suspended context (same unlock path as every sfx).

import { getAudioNodes, isMuted, getAudioState } from './audio.js';

const CROSSFADE = 2.0; // seconds, per the plan
// The old 'Zone soundscape' checkbox is gone: the Ambience slider now governs the bed.
// We still gate bed CONSTRUCTION (no point running oscillators when inaudible) on the
// ambience level being > 0; the bus gain sets the actual loudness. main.js flips this
// via setAmbienceEnabled when the slider crosses zero.
let enabled = getAudioState().ambienceVol > 0;

export const AMBIENCE = {
  // Hubs / safe zones — warm and alive.
  drey: { gain: 0.85, layers: [
    { t: 'wind', freq: 360, q: 0.5, gain: 0.098, lfoRate: 0.055, lfoDepth: 150 },
    { t: 'drone', freqs: [110, 165.5], type: 'sine', gain: 0.035, lfoRate: 0.045 },
    { t: 'event', kind: 'chirp', min: 4.5, max: 12, gain: 0.55 },
    { t: 'event', kind: 'creak', min: 8, max: 18, gain: 0.6 },
  ] },
  // SECOND TOWN P1 — the Boughmarket: a warm, alive canopy market, higher and airier than the
  // Drey (brighter wind like the Roost) but with the same busy market chirp/creak life.
  boughmarket: { gain: 0.85, layers: [
    { t: 'wind', freq: 620, q: 0.55, gain: 0.089, lfoRate: 0.06, lfoDepth: 280 },
    { t: 'drone', freqs: [110, 174.6], type: 'sine', gain: 0.03, lfoRate: 0.05 },
    { t: 'event', kind: 'chirp', min: 3.5, max: 10, gain: 0.58 },
    { t: 'event', kind: 'creak', min: 9, max: 19, gain: 0.55 },
  ] },
  // P13-2 WP-3E — the Summit Hold: town three sits IN the roots of the world tree, so its bed is
  // the market's warmth with the tree underneath it. A three-note drone an octave BELOW the
  // Boughmarket's (the bole itself), a lower and slower wind, and CREAK ahead of chirp — this is a
  // quiet hold at the foot of something enormous, not a busy market. The one zone whose ambience
  // is meant to make you look up.
  summithold: { gain: 0.85, layers: [
    { t: 'wind', freq: 470, q: 0.5, gain: 0.092, lfoRate: 0.04, lfoDepth: 210 },
    { t: 'drone', freqs: [55, 82.4, 110], type: 'sine', gain: 0.045, lfoRate: 0.03 },
    { t: 'event', kind: 'creak', min: 6, max: 14, gain: 0.62 },
    { t: 'event', kind: 'chirp', min: 8, max: 20, gain: 0.42 },
  ] },
  oakheart: { gain: 0.8, layers: [
    { t: 'wind', freq: 240, q: 0.4, gain: 0.089, lfoRate: 0.04, lfoDepth: 90 },
    { t: 'drone', freqs: [98, 147], type: 'sine', gain: 0.045, lfoRate: 0.038 },
    { t: 'event', kind: 'creak', min: 9, max: 20, gain: 0.5 },
  ] },
  roost: { gain: 0.85, layers: [
    { t: 'wind', freq: 900, q: 0.6, gain: 0.071, lfoRate: 0.07, lfoDepth: 400 },
    { t: 'drone', freqs: [130.8], type: 'sine', gain: 0.025, lfoRate: 0.05 },
    { t: 'event', kind: 'chirp', min: 3, max: 9, gain: 0.6 },
  ] },
  glade: { gain: 0.85, layers: [
    { t: 'wind', freq: 700, q: 0.5, gain: 0.08, lfoRate: 0.06, lfoDepth: 260 },
    { t: 'event', kind: 'chirp', min: 5, max: 13, gain: 0.5 },
    { t: 'event', kind: 'insect', min: 2.5, max: 6, gain: 0.4 },
  ] },
  firsthollow: { gain: 0.75, layers: [
    { t: 'wind', freq: 300, q: 0.4, gain: 0.071, lfoRate: 0.035, lfoDepth: 70 },
    { t: 'drone', freqs: [131, 196], type: 'sine', gain: 0.04, lfoRate: 0.03 },
    { t: 'event', kind: 'chirp', min: 7, max: 16, gain: 0.4 },
  ] },

  // Open, danger-tinged outdoors.
  meadow: { gain: 0.85, layers: [
    { t: 'wind', freq: 1100, q: 0.7, gain: 0.089, lfoRate: 0.08, lfoDepth: 500 },
    { t: 'event', kind: 'insect', min: 1.6, max: 4.5, gain: 0.5 },
    { t: 'event', kind: 'chirp', min: 8, max: 18, gain: 0.35 },
  ] },
  bramblewood: { gain: 0.8, layers: [
    { t: 'wind', freq: 620, q: 0.8, gain: 0.107, lfoRate: 0.065, lfoDepth: 300 },
    { t: 'drone', freqs: [92], type: 'triangle', gain: 0.03, lfoRate: 0.04 },
    { t: 'event', kind: 'skitter', min: 5, max: 13, gain: 0.4 },
    { t: 'event', kind: 'insect', min: 6, max: 15, gain: 0.3 },
  ] },
  canopy: { gain: 0.85, layers: [
    { t: 'wind', freq: 1700, q: 0.6, gain: 0.107, lfoRate: 0.09, lfoDepth: 800 },
    { t: 'drone', freqs: [123.5], type: 'sine', gain: 0.02, lfoRate: 0.06 },
    { t: 'event', kind: 'leaf', min: 3, max: 8, gain: 0.5 },
    { t: 'event', kind: 'chirp', min: 9, max: 20, gain: 0.3 },
  ] },

  // Enclosed / underground — damp and low.
  cellar: { gain: 0.8, layers: [
    { t: 'wind', freq: 110, q: 0.5, gain: 0.107, lfoRate: 0.03, lfoDepth: 40, lp: true },
    { t: 'drone', freqs: [70, 74], type: 'sine', gain: 0.05, lfoRate: 0.025 },
    { t: 'event', kind: 'drip', min: 2.5, max: 7, gain: 0.55 },
  ] },
  warren: { gain: 0.8, layers: [
    { t: 'wind', freq: 130, q: 0.5, gain: 0.098, lfoRate: 0.032, lfoDepth: 50, lp: true },
    { t: 'drone', freqs: [65, 97.5], type: 'sine', gain: 0.05, lfoRate: 0.028 },
    { t: 'event', kind: 'drip', min: 3.5, max: 9, gain: 0.45 },
    { t: 'event', kind: 'skitter', min: 4, max: 11, gain: 0.4 },
  ] },

  // Deep roots — droning dread with things moving in the dark.
  roots: { gain: 0.82, layers: [
    { t: 'wind', freq: 90, q: 0.4, gain: 0.089, lfoRate: 0.026, lfoDepth: 35, lp: true },
    { t: 'drone', freqs: [55, 82.5], type: 'sine', gain: 0.06, lfoRate: 0.022 },
    { t: 'event', kind: 'skitter', min: 4, max: 12, gain: 0.45 },
  ] },
  hollowdeep: { gain: 0.82, layers: [
    { t: 'wind', freq: 100, q: 0.45, gain: 0.089, lfoRate: 0.028, lfoDepth: 40, lp: true },
    { t: 'drone', freqs: [58, 87], type: 'sine', gain: 0.06, lfoRate: 0.02 },
    { t: 'event', kind: 'skitter', min: 3.5, max: 10, gain: 0.45 },
    { t: 'event', kind: 'drip', min: 6, max: 16, gain: 0.35 },
  ] },
  rotheart: { gain: 0.82, layers: [
    // a soured tritone (49 → 69.3 Hz) makes the drone read as "rotten", not merely deep.
    { t: 'wind', freq: 80, q: 0.4, gain: 0.089, lfoRate: 0.024, lfoDepth: 30, lp: true },
    { t: 'drone', freqs: [49, 69.3], type: 'sawtooth', gain: 0.045, lfoRate: 0.019 },
    // W10-A R6 — the zone breathes from ONE organ: a low sub-heartbeat under the drone, tuned
    // to R2's ~26 bpm visual pulse (period 60/26 ≈ 2.3 s, held near-steady so it reads as a
    // pulse, not a random event). One identity across eye (the amber wash) and ear.
    { t: 'event', kind: 'heartbeat', min: 2.15, max: 2.5, gain: 0.9 },
    { t: 'event', kind: 'skitter', min: 4, max: 12, gain: 0.4 },
    { t: 'event', kind: 'omen', min: 12, max: 26, gain: 0.35 },
  ] },
  sunlessroot: { gain: 0.82, layers: [
    // W10-A WP-3 · R6 — the bioluminescent re-dress reaches the ear: sparse CRYSTAL CHIMES
    // ringing off the shafts + WATER DRIPS near the mirror lake, over the deep cold bed.
    { t: 'wind', freq: 70, q: 0.35, gain: 0.089, lfoRate: 0.02, lfoDepth: 25, lp: true },
    { t: 'drone', freqs: [44, 66], type: 'sine', gain: 0.06, lfoRate: 0.016 },
    { t: 'event', kind: 'chime', min: 7, max: 18, gain: 0.4 },
    { t: 'event', kind: 'drip', min: 4, max: 11, gain: 0.4 },
    { t: 'event', kind: 'omen', min: 12, max: 26, gain: 0.35 },
    { t: 'event', kind: 'skitter', min: 8, max: 18, gain: 0.3 },
  ] },

  // THE ELDERWOOD (W10-B / E7): the ambience CLIMBS with the palette — forest hush drops
  // away and the wind sharpens/thins as you rise. Roothold still hears the forest floor
  // (birds, leaves); the Underbough is a warm hushed interior (low wind + a knothole
  // drone + wood creak); the Spiral is nearly all wind and high air, birds thinning to
  // rare — the airiest tier in the MVP, leaning toward the eventual Sunthrone dawn.
  elderwood1: { gain: 0.85, layers: [
    { t: 'wind', freq: 900, q: 0.55, gain: 0.089, lfoRate: 0.07, lfoDepth: 340 },
    { t: 'drone', freqs: [130.8, 196], type: 'sine', gain: 0.025, lfoRate: 0.05 },
    { t: 'event', kind: 'chirp', min: 5, max: 13, gain: 0.5 },
    { t: 'event', kind: 'leaf', min: 4, max: 10, gain: 0.45 },
  ] },
  elderwood2: { gain: 0.82, layers: [
    { t: 'wind', freq: 300, q: 0.45, gain: 0.08, lfoRate: 0.045, lfoDepth: 110 },
    { t: 'drone', freqs: [110, 165], type: 'sine', gain: 0.04, lfoRate: 0.038 },
    { t: 'event', kind: 'creak', min: 8, max: 18, gain: 0.5 },
    { t: 'event', kind: 'chirp', min: 10, max: 22, gain: 0.3 },
  ] },
  elderwood3: { gain: 0.85, layers: [
    { t: 'wind', freq: 1900, q: 0.6, gain: 0.11, lfoRate: 0.1, lfoDepth: 900 },
    { t: 'drone', freqs: [123.5], type: 'sine', gain: 0.016, lfoRate: 0.06 },
    { t: 'event', kind: 'leaf', min: 3, max: 8, gain: 0.5 },
    { t: 'event', kind: 'chirp', min: 14, max: 28, gain: 0.22 },
  ] },
  // Level 4 Crownreach (E7): nearly ALL wind — the forest hush is gone, only high storm-bare
  // air whistling through the branches; birds now vanishingly rare.
  elderwood4: { gain: 0.88, layers: [
    { t: 'wind', freq: 2400, q: 0.7, gain: 0.113, lfoRate: 0.12, lfoDepth: 1200 },
    { t: 'drone', freqs: [98], type: 'sine', gain: 0.012, lfoRate: 0.05 },
    { t: 'event', kind: 'chirp', min: 22, max: 44, gain: 0.16 },
  ] },
  // Level 5 The Sunthrone (E7): the one place permanent dawn warrants its own bed — the wind
  // gentles above the cloud sea into a warm radiant drone, and a sparse dawn chorus returns.
  elderwood5: { gain: 0.85, layers: [
    { t: 'wind', freq: 700, q: 0.4, gain: 0.089, lfoRate: 0.04, lfoDepth: 240 },
    { t: 'drone', freqs: [174.6, 261.6], type: 'sine', gain: 0.03, lfoRate: 0.03 },
    { t: 'event', kind: 'chirp', min: 7, max: 16, gain: 0.4 },
    { t: 'event', kind: 'leaf', min: 6, max: 14, gain: 0.3 },
  ] },
  // THE STONEBOUGH SPUR (E9): WIND-ONLY — treeless, mineral, no birds, no leaves. Just cold wind
  // over bare stone, thinning and hardening as you climb. A low grey drone; the occasional dislodged
  // pebble (skitter) is the only life. The texture inversion, in sound.
  stonebough: { gain: 0.82, layers: [
    { t: 'wind', freq: 520, q: 0.4, gain: 0.107, lfoRate: 0.045, lfoDepth: 200 },
    { t: 'drone', freqs: [82.4], type: 'sine', gain: 0.02, lfoRate: 0.03 },
    { t: 'event', kind: 'skitter', min: 12, max: 26, gain: 0.22 },
  ] },
  scarp: { gain: 0.85, layers: [
    { t: 'wind', freq: 1500, q: 0.6, gain: 0.112, lfoRate: 0.09, lfoDepth: 700 },
    { t: 'drone', freqs: [73.4], type: 'sine', gain: 0.018, lfoRate: 0.028 },
    { t: 'event', kind: 'skitter', min: 8, max: 18, gain: 0.28 },
  ] },
  aerie: { gain: 0.88, layers: [
    { t: 'wind', freq: 2100, q: 0.7, gain: 0.116, lfoRate: 0.11, lfoDepth: 1000 },
    { t: 'drone', freqs: [65.4], type: 'sine', gain: 0.016, lfoRate: 0.025 },
    { t: 'event', kind: 'skitter', min: 14, max: 30, gain: 0.2 },
  ] },
  // ACT IV — THE SHADE. The Spur's mineral wind palette, taken the other way. Those three are the
  // ALTITUDE ladder and their wind brightens as it climbs (520 < 1500 < 2100 Hz, gains rising);
  // these three go west and DOWN into a mountain's shadow, so the ladder inverts and the wind
  // DARKENS instead (900 -> 340 -> 620 Hz), with the drone taking over from it. Deliberately not a
  // continuation of the Spur's numbers: reading these as rungs 4, 5 and 6 of one climb is exactly
  // the wrong mental model, and the soundscape is the cheapest place to say so.
  //
  // The Shade Gate still has sky, so it keeps a real wind bed and the Spur's skitter.
  shadegate: { gain: 0.84, layers: [
    { t: 'wind', freq: 900, q: 0.5, gain: 0.104, lfoRate: 0.05, lfoDepth: 320 },
    { t: 'drone', freqs: [69.3], type: 'sine', gain: 0.026, lfoRate: 0.024 },
    { t: 'event', kind: 'skitter', min: 10, max: 22, gain: 0.24 },
  ] },
  // Inside the mountain there is no wind to speak of: the bed drops to a low filtered hush and the
  // drone becomes the loudest thing in the room, which is what "no sky" sounds like.
  coldmarrow: { gain: 0.8, layers: [
    { t: 'wind', freq: 340, q: 0.35, gain: 0.062, lfoRate: 0.022, lfoDepth: 90 },
    { t: 'drone', freqs: [55.0, 82.4], type: 'sine', gain: 0.038, lfoRate: 0.018 },
    { t: 'event', kind: 'skitter', min: 6, max: 16, gain: 0.3 },
  ] },
  // Out again, but under a starless sky: the wind returns thinner than the Gate's and the drone
  // does not leave. The Throne is the only recipe in the table where the two sit level.
  watchthrone: { gain: 0.86, layers: [
    { t: 'wind', freq: 620, q: 0.45, gain: 0.086, lfoRate: 0.035, lfoDepth: 180 },
    { t: 'drone', freqs: [49.0, 65.4], type: 'sine', gain: 0.042, lfoRate: 0.015 },
    { t: 'event', kind: 'skitter', min: 12, max: 26, gain: 0.22 },
  ] },
};

// Sparse ominous depths — pitch deepens with the landing number, chosen so even a
// short descent is audibly darker. Landing 0 ≈ sunlessroot; each landing drops ~1 Hz.
export function depthsRecipe(landing) {
  const n = Math.max(0, landing | 0);
  const base = Math.max(28, 44 - n); // never sub-28 Hz (inaudible mud on small speakers)
  return { gain: 0.82, layers: [
    { t: 'wind', freq: Math.max(48, 68 - n * 1.5), q: 0.35, gain: 0.089, lfoRate: 0.018, lfoDepth: 22, lp: true },
    { t: 'drone', freqs: [base, base * 1.5], type: 'sine', gain: 0.06, lfoRate: 0.014 },
    { t: 'event', kind: 'omen', min: Math.max(6, 16 - n * 0.4), max: Math.max(14, 30 - n * 0.6), gain: 0.42 },
    { t: 'event', kind: 'skitter', min: 6, max: 16, gain: 0.3 },
  ] };
}

// THE ENDLESS CLIMB — a wind bed that THINS AND RISES with the bough, the exact inverse of
// depthsRecipe's deepening drone above. Four knobs move together, and every one of them moves
// the opposite way to the Depths' (which drop the drone ~1 Hz per landing and open the omen
// interval as you go down):
//
//   CENTRE FREQUENCY rises 620 -> 2600 Hz. The wind-led zones already encode altitude this
//     way (stonebough 520 < scarp 1500 < aerie 2100, elderwood3 1900 < elderwood4 2400), so a
//     bough is simply the next rung on a ladder the score already has. Capped at 2600, one
//     step above the Aerie: past that a band-passed noise bed stops being wind and starts
//     being hiss on a laptop speaker.
//   Q sharpens 0.42 -> 0.74 and lfoDepth widens 260 -> 1300. Thin air is a NARROWER, more
//     tonal wind that gusts harder, which is the difference between a rustle and a whistle.
//   THE DRONE LIFTS AND FADES. The Depths' drone is the loudest layer in their bed and gets
//     lower; the Climb's rises 87.3 -> 174.6 Hz (an octave over sixteen boughs) while its gain
//     decays toward a floor, so the ground note the tree gave you literally thins out from
//     under you. It never reaches zero: silence under the wind would read as a bug, not as
//     altitude, and 0.006 is audibly present without being a pitch.
//   THE LIFE LEAVES, AND WHAT IS LEFT IS NOT ALIVE. `leaf` (canopy litter) fires often at
//     bough 1 and stops entirely past bough 10; `chirp` goes with it by bough 6. `creak` —
//     wood working under load — takes over and gets MORE frequent the higher you go, because
//     up here the only thing making a noise is the branch you are standing on.
//
// Total for every N >= 1 and bounded at both ends, so bough 400 is a real recipe and not a
// silent zone or a sine sweep off the top of the register.
export function climbRecipe(bough) {
  const n = Math.max(1, bough | 0);
  const t = Math.min(1, (n - 1) / 16);            // 0 at the first bough, 1 from bough 17 up
  const windGain = 0.094 + 0.022 * t;             // the wind-LED band: loud, and it grows
  const droneGain = Math.max(0.006, 0.030 - 0.026 * t);
  const layers = [
    { t: 'wind', freq: Math.round(620 + 1980 * t), q: 0.42 + 0.32 * t, gain: windGain, lfoRate: 0.05 + 0.08 * t, lfoDepth: Math.round(260 + 1040 * t) },
    { t: 'drone', freqs: [87.3 + 87.3 * t], type: 'sine', gain: droneGain, lfoRate: 0.035 + 0.02 * t },
    // Wood under load, and the one event that gets BUSIER with height.
    { t: 'event', kind: 'creak', min: Math.max(4, 11 - n * 0.3), max: Math.max(10, 24 - n * 0.6), gain: 0.5 + 0.12 * t },
  ];
  if (n <= 10) layers.push({ t: 'event', kind: 'leaf', min: 4 + n * 0.7, max: 11 + n * 1.4, gain: Math.max(0.14, 0.52 - n * 0.04) });
  if (n <= 6) layers.push({ t: 'event', kind: 'chirp', min: 10 + n * 1.5, max: 22 + n * 3, gain: Math.max(0.12, 0.4 - n * 0.05) });
  return { gain: 0.88, layers };
}

const DEFAULT = { gain: 0.75, layers: [
  { t: 'wind', freq: 400, q: 0.5, gain: 0.08, lfoRate: 0.05, lfoDepth: 120 },
  { t: 'drone', freqs: [98], type: 'sine', gain: 0.03, lfoRate: 0.04 },
] };

// Resolve a zone id to a recipe. Named zones hit AMBIENCE; `depths:<N>` and `climb:<N>` are
// synthesized by landing and by bough; everything else falls to DEFAULT (so a new zone is
// never silent-by-bug).
export function recipeFor(zoneId) {
  if (AMBIENCE[zoneId]) return AMBIENCE[zoneId];
  const id = String(zoneId);
  const m = /^depths:(\d+)/.exec(id);
  if (m) return depthsRecipe(parseInt(m[1], 10));
  const c = /^climb:(\d+)/.exec(id);
  if (c) return climbRecipe(parseInt(c[1], 10));
  return DEFAULT;
}

// ---------------------------------------------------------------------------
// Engine. A `bed` is one built recipe: a gain node feeding master, its persistent
// nodes, and its event timers. Only browser-side code below this line touches WebAudio.
// ---------------------------------------------------------------------------
let currentZoneId = null;
let bed = null; // { gain, nodes:[], timers:[], target, stop() }

// One shared looping noise buffer (2s of white noise) — every wind layer reuses it.
let noiseBuf = null;
function loopNoise(ctx) {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    const len = ctx.sampleRate * 2;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  return src;
}

// A slow LFO (sine osc → gain) added onto a param's base value. Runs entirely in the
// audio thread, so modulation costs no JS after setup.
// `at` is when the layer starts: undefined in the game (a bare start(), "now"), an explicit time
// only in the offline render hook below, which lays a bed out part-way into a render.
function attachLFO(ctx, param, base, rate, depth, nodes, at) {
  const lfo = ctx.createOscillator();
  lfo.frequency.value = rate;
  lfo.type = 'sine';
  const amt = ctx.createGain();
  amt.gain.value = depth;
  param.value = base;
  lfo.connect(amt).connect(param);
  lfo.start(at);
  nodes.push(lfo, amt);
}

function buildWind(ctx, dest, L, nodes, at) {
  const src = loopNoise(ctx);
  const filt = ctx.createBiquadFilter();
  filt.type = L.lp ? 'lowpass' : 'bandpass';
  filt.Q.value = L.q;
  // filter cutoff drifts under a slow LFO — the "never obviously loops" motion.
  attachLFO(ctx, filt.frequency, L.freq, L.lfoRate, L.lfoDepth, nodes, at);
  const g = ctx.createGain();
  // gentle amplitude breathing on a second, incommensurate LFO rate.
  attachLFO(ctx, g.gain, L.gain, L.lfoRate * 1.7 + 0.011, L.gain * 0.5, nodes, at);
  src.connect(filt).connect(g).connect(dest);
  src.start(at);
  nodes.push(src, filt, g);
}

export const DRONE_TRIM = 0.4; // -8 dB

function buildDrone(ctx, dest, L, nodes, at) {
  const g = ctx.createGain();
  const level = L.gain * DRONE_TRIM;
  attachLFO(ctx, g.gain, level, L.lfoRate, level * 0.55, nodes, at);
  g.connect(dest);
  for (const f of L.freqs) {
    const osc = ctx.createOscillator();
    osc.type = L.type || 'sine';
    osc.frequency.value = f;
    osc.detune.value = (Math.random() - 0.5) * 6; // slight per-voice drift
    osc.connect(g);
    osc.start(at);
    nodes.push(osc);
  }
  nodes.push(g);
}

// --- one-shot event synths (routed to the bed, so they crossfade with it) ---
// `at` is the time base: undefined in the game ("now"), explicit only in the render hook.
function evToneAt(ctx, dest, { freq, end = freq, dur, type = 'sine', vol, delay = 0 }, at) {
  const t0 = (at === undefined ? ctx.currentTime : at) + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (end !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, end), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.05, dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(dest);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}
function evNoiseAt(ctx, dest, { freq, end = freq, dur, q = 1, vol, delay = 0, lp = false }, at) {
  const t0 = (at === undefined ? ctx.currentTime : at) + delay;
  const src = loopNoise(ctx); // reuse the loop buffer; we stop it quickly
  const filt = ctx.createBiquadFilter();
  filt.type = lp ? 'lowpass' : 'bandpass';
  filt.Q.value = q;
  filt.frequency.setValueAtTime(freq, t0);
  if (end !== freq) filt.frequency.exponentialRampToValueAtTime(Math.max(40, end), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filt).connect(g).connect(dest);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
}

function playEvent(ctx, dest, kind, gain, at) {
  const evTone = (c, d, o) => evToneAt(c, d, o, at);
  const evNoise = (c, d, o) => evNoiseAt(c, d, o, at);
  switch (kind) {
    case 'chirp': { // a little descending birdsong flourish
      const n = 2 + Math.floor(Math.random() * 3);
      let base = 2400 + Math.random() * 1400, d = 0;
      for (let i = 0; i < n; i++) {
        evTone(ctx, dest, { freq: base, end: base * 0.86, dur: 0.06, type: 'sine', vol: 0.06 * gain, delay: d });
        base *= 0.9 + Math.random() * 0.14; d += 0.05 + Math.random() * 0.05;
      }
      break;
    }
    case 'creak': // wood settling — a low filtered groan sliding down
      evNoise(ctx, dest, { freq: 320, end: 180, dur: 0.5, q: 4, vol: 0.05 * gain });
      evTone(ctx, dest, { freq: 90, end: 70, dur: 0.5, type: 'triangle', vol: 0.03 * gain });
      break;
    case 'drip': { // water drop: a quick pitched blip + tiny plink of noise
      const f = 700 + Math.random() * 500;
      evTone(ctx, dest, { freq: f, end: f * 0.45, dur: 0.12, type: 'sine', vol: 0.07 * gain });
      evNoise(ctx, dest, { freq: f * 1.4, end: f * 0.6, dur: 0.05, q: 3, vol: 0.03 * gain });
      break;
    }
    case 'skitter': { // little claws — a burst of fast noise ticks
      const n = 3 + Math.floor(Math.random() * 4); let d = 0;
      for (let i = 0; i < n; i++) {
        evNoise(ctx, dest, { freq: 2600 + Math.random() * 1500, dur: 0.02, q: 4, vol: 0.035 * gain, delay: d });
        d += 0.03 + Math.random() * 0.04;
      }
      break;
    }
    case 'insect': { // dry cricket/grasshopper tick-buzz
      const n = 2 + Math.floor(Math.random() * 3); let d = 0;
      for (let i = 0; i < n; i++) {
        evNoise(ctx, dest, { freq: 5200 + Math.random() * 1200, dur: 0.03, q: 8, vol: 0.03 * gain, delay: d });
        d += 0.045;
      }
      break;
    }
    case 'leaf': // soft high rustle
      evNoise(ctx, dest, { freq: 3800, end: 2200, dur: 0.35, q: 0.8, vol: 0.045 * gain });
      break;
    case 'omen': // sparse dread swell — a slow low sine that rises and fades
      evTone(ctx, dest, { freq: 70 + Math.random() * 30, end: 55, dur: 2.2, type: 'sine', vol: 0.05 * gain });
      break;
    case 'heartbeat': // W10-A R6 — the Rotheart's sub-bass lub-dub, matched to R2's visual
      // ~26 bpm pulse (scheduled ≈2.3 s apart). A firm "lub" then a softer, lower "dub": two
      // short pitch-dropping sine thumps that sit under the drone as a felt-more-than-heard beat.
      evTone(ctx, dest, { freq: 62, end: 40, dur: 0.34, type: 'sine', vol: 0.09 * gain });
      evTone(ctx, dest, { freq: 52, end: 34, dur: 0.42, type: 'sine', vol: 0.06 * gain, delay: 0.26 });
      break;
    case 'chime': { // W10-A WP-3 · R6 — a crystal bell: a struck high tone + an inharmonic
      // bell partial (2.76×) + a fifth, all long soft decays (the shafts singing).
      const f = 1200 + Math.random() * 900;
      evTone(ctx, dest, { freq: f, dur: 1.6, type: 'sine', vol: 0.05 * gain });
      evTone(ctx, dest, { freq: f * 2.76, dur: 1.1, type: 'sine', vol: 0.02 * gain, delay: 0.004 });
      evTone(ctx, dest, { freq: f * 1.5, dur: 0.7, type: 'sine', vol: 0.015 * gain });
      break;
    }
  }
}

function scheduleEvent(ctx, dest, L, timers) {
  const delay = (L.min + Math.random() * (L.max - L.min)) * 1000;
  const id = setTimeout(() => {
    scheduleEvent(ctx, dest, L, timers); // reschedule first so a throw can't stall the layer
    if (!document.hidden) playEvent(ctx, dest, L.kind, L.gain);
  }, delay);
  timers.push(id);
}

function buildBed(zoneId) {
  const { ctx, ambienceBus } = getAudioNodes();
  const recipe = recipeFor(zoneId);
  const gain = ctx.createGain();
  gain.gain.value = 0; // fade in
  gain.connect(ambienceBus);
  const nodes = [];
  const timers = [];
  for (const L of recipe.layers) {
    if (L.t === 'wind') buildWind(ctx, gain, L, nodes);
    else if (L.t === 'drone') buildDrone(ctx, gain, L, nodes);
    else if (L.t === 'event') scheduleEvent(ctx, gain, L, timers);
  }
  const b = {
    gain, nodes, timers, target: recipe.gain,
    stop(fade) {
      for (const id of timers) clearTimeout(id);
      const now = ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0.0001, now + fade);
      for (const n of nodes) { try { if (n.stop) n.stop(now + fade + 0.05); } catch (e) { /* already stopped */ } }
      setTimeout(() => { try { gain.disconnect(); } catch (e) { /* noop */ } }, (fade + 0.2) * 1000);
    },
  };
  // fade in
  const now = ctx.currentTime;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(recipe.gain, now + CROSSFADE);
  return b;
}

// Public: called from main.js loadZone on every zone change. Crossfades the bed.
export function setZoneAmbience(zoneId) {
  if (zoneId === currentZoneId) return;
  currentZoneId = zoneId;
  if (!enabled || isMuted()) { // engine idle — remember the zone, start on re-enable
    if (bed) { bed.stop(CROSSFADE); bed = null; }
    return;
  }
  const old = bed;
  bed = buildBed(zoneId);
  if (old) old.stop(CROSSFADE);
}

// Settings hook — driven by the Ambience slider (main.js calls this when it crosses 0).
export function setAmbienceEnabled(on) {
  enabled = !!on;
  if (enabled) { if (currentZoneId && !bed && !isMuted()) bed = buildBed(currentZoneId); }
  else if (bed) { bed.stop(CROSSFADE); bed = null; }
  return enabled;
}

export function isAmbienceEnabled() {
  return enabled;
}

// ---------------------------------------------------------------------------
// Offline render hook — mirrors music.js's, and used ONLY by scripts/music-render.mjs
// --mix, which renders this bed alongside a zone's soundtrack so the balance between the
// two can be MEASURED rather than asserted. It installs its own offline context and builds
// the layers through the REAL buildWind/buildDrone above, so what gets measured is the
// shipped bed rather than a reimplementation of it. Nothing in the game calls these.
//
// `event` layers are not rendered by default: they are sparse one-shots on self-rescheduling
// setTimeouts (a bird every 4-12 s), an offline render is synchronous so no timer can fire
// during one, and they are not part of the SUSTAINED level that the bed-vs-music balance is
// about. Pass `events: <seconds>` to lay them out anyway, on the same min..max intervals the
// timers use (each one-shot is the real playEvent, given its time explicitly). That is the bed a
// player actually hears,
// and the one the audio-mix table measures. `only` restricts the render to one layer kind,
// which is how the wind layers' own contribution is measured apart from the drones.
// ---------------------------------------------------------------------------
let renderCtx = null;
export function __installRenderContext(offlineCtx) { renderCtx = offlineCtx; }
export function __renderBed(zoneId, dest, opts = {}) {
  const ctx = renderCtx;
  const recipe = recipeFor(zoneId);
  const gain = ctx.createGain();
  gain.gain.value = recipe.gain; // the steady post-crossfade level, not the fade-in ramp
  gain.connect(dest);
  const nodes = [];
  // A bed that joins a render part-way (the intro soundscape walks from the title screen into
  // the First Hollow) starts its layers at `at`, and each event at its own time. The time is
  // passed down explicitly: a context's currentTime is read-only (in a browser, and in the
  // faithful offline harness), so nothing here moves the clock.
  const t0 = opts.at || 0;
  for (const L of recipe.layers) {
    if (opts.only && L.t !== opts.only) continue;
    if (L.t === 'wind') buildWind(ctx, gain, L, nodes, t0);
    else if (L.t === 'drone') buildDrone(ctx, gain, L, nodes, t0);
    else if (L.t === 'event' && opts.events > 0) {
      for (let t = t0 + L.min + Math.random() * (L.max - L.min); t < t0 + opts.events; t += L.min + Math.random() * (L.max - L.min)) {
        playEvent(ctx, gain, L.kind, L.gain, t);
      }
    }
  }
  return recipe;
}
