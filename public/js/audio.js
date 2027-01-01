// Procedural audio — every sound is synthesized with WebAudio at call time.
// No asset files, no CDN, consistent with the rest of the project.

let ctx = null;
let master = null;    // single output → destination; gates master level + mute
let sfxBus = null;    // every game sfx (combat, pickups, UI, town chitter) routes here
let ambienceBus = null; // ambient.js's generative per-zone bed
let musicBus = null;  // music.js's zone soundtrack sequencer

const clamp01 = (v) => Math.max(0, Math.min(1, v));
// Read a persisted 0..1 level, falling back to a default when absent/garbage.
function level(key, dflt) {
  const raw = localStorage.getItem(key);
  if (raw === null) return dflt;
  const v = parseFloat(raw);
  return Number.isFinite(v) ? clamp01(v) : dflt;
}

let muted = localStorage.getItem('squirrelMuted') === '1';

// The default slider positions, in one place. Exported so scripts/music-render.mjs renders at
// exactly these levels instead of a hand-copied mirror of them, and so test/audiomix.mjs can pin
// them. A default is only ever READ: nothing writes it to storage (the setters below run only
// when a player moves a slider), so changing a number here reaches every player who never
// touched that slider, and a player who did keeps theirs.
export const AUDIO_DEFAULTS = Object.freeze({ master: 0.7, music: 0.5, ambience: 0.35, sfx: 0.6 });
const D = AUDIO_DEFAULTS;

// --- Category levels (WA #-scope: four independent buses under master). --------
// Master carries over the legacy single 'squirrelVolume' if the new key is unset.
let masterVol = (() => {
  if (localStorage.getItem('squirrelVolMaster') !== null) return level('squirrelVolMaster', D.master);
  const legacy = parseFloat(localStorage.getItem('squirrelVolume'));
  return Number.isFinite(legacy) ? clamp01(legacy) : D.master;
})();
let musicVol = level('squirrelVolMusic', D.music);
// Ambience migrates the old 'Zone soundscape' checkbox: off → 0%, on/unset → default.
let ambienceVol = (() => {
  if (localStorage.getItem('squirrelVolAmbience') !== null) return level('squirrelVolAmbience', D.ambience);
  return localStorage.getItem('squirrelSoundscape') === '0' ? 0 : D.ambience;
})();
let sfxVol = level('squirrelVolSfx', D.sfx);

// Ambient town chittering — a CONTENT toggle (whether the town-squirrel one-shots fire
// at all), orthogonal to the SFX bus level they route through. Kept because no slider
// isolates it: a player wanting combat sfx but not constant background squirrels still
// needs this. Default on.
let ambient = localStorage.getItem('squirrelAmbient') !== '0';

function ensureCtx() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : masterVol;
    master.connect(ctx.destination);
    // three category buses feed the single master.
    sfxBus = ctx.createGain(); sfxBus.gain.value = sfxVol; sfxBus.connect(master);
    ambienceBus = ctx.createGain(); ambienceBus.gain.value = ambienceVol; ambienceBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = musicVol; musicBus.connect(master);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Browsers require a user gesture before audio can start.
export function unlockAudio() {
  ensureCtx();
}

export function toggleMute() {
  muted = !muted;
  localStorage.setItem('squirrelMuted', muted ? '1' : '0');
  if (master) master.gain.value = muted ? 0 : masterVol;
  return muted;
}

// Settings checkbox hook — set mute to an explicit state (vs. toggleMute's flip).
export function setMute(m) {
  muted = !!m;
  localStorage.setItem('squirrelMuted', muted ? '1' : '0');
  if (master) master.gain.value = muted ? 0 : masterVol;
  return muted;
}

// Master slider (0..1). Unmutes if you drag it up from silence.
export function setMasterVolume(v) {
  masterVol = clamp01(v);
  localStorage.setItem('squirrelVolMaster', String(masterVol));
  if (masterVol > 0 && muted) { muted = false; localStorage.setItem('squirrelMuted', '0'); }
  if (master) master.gain.value = muted ? 0 : masterVol;
  return masterVol;
}
// Per-category sliders (0..1). 0% is that category's mute; they don't touch master mute.
export function setMusicVolume(v) {
  musicVol = clamp01(v);
  localStorage.setItem('squirrelVolMusic', String(musicVol));
  if (musicBus) musicBus.gain.value = musicVol;
  return musicVol;
}
export function setAmbienceVolume(v) {
  ambienceVol = clamp01(v);
  localStorage.setItem('squirrelVolAmbience', String(ambienceVol));
  if (ambienceBus) ambienceBus.gain.value = ambienceVol;
  return ambienceVol;
}
export function setSfxVolume(v) {
  sfxVol = clamp01(v);
  localStorage.setItem('squirrelVolSfx', String(sfxVol));
  if (sfxBus) sfxBus.gain.value = sfxVol;
  return sfxVol;
}

// Settings checkbox hook — toggle ambient town chittering without touching mute.
export function setAmbient(on) {
  ambient = !!on;
  localStorage.setItem('squirrelAmbient', ambient ? '1' : '0');
  return ambient;
}

export function getAudioState() {
  return { muted, masterVol, musicVol, ambienceVol, sfxVol, ambient };
}

// Plumbing for the generative engines (ambient.js bed, music.js sequencer). They need
// the shared context and their own category bus so the matching slider + master mute
// apply for free, plus the live mute state to gate themselves.
export function getAudioNodes() {
  ensureCtx();
  return { ctx, master, sfxBus, ambienceBus, musicBus };
}
export function isMuted() {
  return muted;
}

// Optional stereo placement: returns the SFX bus for centered sounds, or a panner
// feeding the SFX bus when `pan` (-1..1) is given — used to scatter ambient chitters.
// Everything synthesized in this module (combat, pickups, UI, town chitter) routes here,
// so the "Sound Effects" slider controls it as one category under master.
function outFor(c, pan) {
  if (!pan) return sfxBus;
  const p = c.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  p.connect(sfxBus);
  return p;
}

// `lp` (Hz) runs the oscillator through a gentle lowpass. The hits, the lid and the roars are
// square and sawtooth waves because a thump wants their weight, but unfiltered those waves carry
// every odd harmonic up to the top of hearing, and it is that fizz (not the thump) that reads as
// harsh on a laptop speaker. Cutting it a few harmonics above the fundamental keeps the body.
function tone({ freq = 440, end = freq, dur = 0.15, type = 'sine', vol = 0.5, delay = 0, curve = 'exp', pan = 0, lp = 0 }) {
  if (muted) return;
  const c = ensureCtx();
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (end !== freq) {
    if (curve === 'exp') osc.frequency.exponentialRampToValueAtTime(Math.max(20, end), t0 + dur);
    else osc.frequency.linearRampToValueAtTime(end, t0 + dur);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  if (lp > 0) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass'; f.Q.value = 0; f.frequency.value = lp;
    osc.connect(f).connect(gain).connect(outFor(c, pan));
  } else {
    osc.connect(gain).connect(outFor(c, pan));
  }
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise({ dur = 0.15, vol = 0.3, freq = 1000, end = freq, q = 1, delay = 0, pan = 0 }) {
  if (muted) return;
  const c = ensureCtx();
  const t0 = c.currentTime + delay;
  const len = Math.ceil(c.sampleRate * dur);
  const buffer = c.createBuffer(1, len, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = q;
  filter.frequency.setValueAtTime(freq, t0);
  if (end !== freq) filter.frequency.exponentialRampToValueAtTime(Math.max(40, end), t0 + dur);
  const gain = c.createGain();
  // A 4 ms rise instead of a jump straight to `vol`: a noise burst that starts at full level
  // starts with a click, and every hit, swing and footfall of grit in the game began with one.
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(outFor(c, pan));
  src.start(t0);
}

// A GRAIN of noise, for the sounds that come many times a second (paws, claws, a crackling fire).
// noise() above makes itself a fresh buffer each time; at seven pawsteps a second that is a lot of
// rubbish to collect, so a grain is a window onto one second of noise made once.
let grainBuf = null;
function grit({ dur = 0.04, vol = 0.1, freq = 1000, end = freq, q = 0.8, delay = 0, pan = 0 }) {
  if (muted) return;
  const c = ensureCtx();
  const t0 = c.currentTime + delay;
  if (!grainBuf || grainBuf.sampleRate !== c.sampleRate) {
    grainBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = grainBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  src.buffer = grainBuf;
  f.type = 'bandpass'; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t0);
  if (end !== freq) f.frequency.exponentialRampToValueAtTime(Math.max(40, end), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(outFor(c, pan));
  src.start(t0, Math.random() * 0.8);
  src.stop(t0 + dur + 0.02);
}

// WHAT A SMALL PAW SOUNDS LIKE ON EACH GROUND (pawsteps.js names them): a grain for the surface and a
// soft note for the weight on it. [grain Hz, falling to, q, seconds, level], [note Hz, falling to, seconds, level]
const STEPS = {
  grass: { g: [2600, 1500, 0.7, 0.055, 0.2], n: [165, 105, 0.045, 0.07] },
  moss: { g: [1500, 800, 0.6, 0.06, 0.2], n: [150, 95, 0.055, 0.09] },
  earth: { g: [950, 480, 0.8, 0.05, 0.24], n: [150, 85, 0.05, 0.1] },
  sand: { g: [2000, 1100, 0.5, 0.08, 0.2], n: [130, 90, 0.04, 0.05] },
  snow: { g: [3000, 1700, 1.4, 0.085, 0.2], n: [140, 95, 0.05, 0.06] },
  stone: { g: [3200, 2200, 2.2, 0.024, 0.24], n: [620, 430, 0.028, 0.07] },
  wood: { g: [1500, 800, 1.6, 0.03, 0.18], n: [310, 205, 0.06, 0.13] },
  metal: { g: [3600, 2600, 4, 0.03, 0.2], n: [880, 840, 0.09, 0.05] },
};
export const STEP_GROUNDS = Object.keys(STEPS);

// WHAT EACH KIND OF WEAPON SOUNDS LIKE GOING THROUGH THE AIR (weaponpose.js FAMILY names them). They
// all used to be one puff of noise, so a dagger, a mace and a bow were the same thing to the ear.
const SWINGS = {
  paw() { noise({ dur: 0.1, vol: 0.24, freq: 1500, end: 420, q: 0.8 }); },
  blade() {
    noise({ dur: 0.15, vol: 0.24, freq: 1100, end: 3000, q: 1.6 });
    tone({ freq: 2300, end: 1900, dur: 0.16, vol: 0.018, delay: 0.05 }); // the edge, just
  },
  dagger() { noise({ dur: 0.07, vol: 0.27, freq: 2400, end: 3600, q: 1.8 }); },
  heavy() {
    noise({ dur: 0.24, vol: 0.32, freq: 260, end: 760, q: 0.9 });
    tone({ freq: 95, end: 150, dur: 0.2, vol: 0.09 });
  },
  pike() { noise({ dur: 0.13, vol: 0.44, freq: 800, end: 2100, q: 1.8 }); },
  // the whirl before the blow: three passes of the head, quickening, and the throw
  flail() {
    [0, 0.09, 0.165].forEach((d, i) => noise({ dur: 0.08, vol: 0.13 + i * 0.04, freq: 620 + i * 160, end: 980 + i * 200, q: 1.6, delay: d }));
    noise({ dur: 0.2, vol: 0.28, freq: 1000, end: 320, q: 0.9, delay: 0.23 });
  },
  bow() { // the string let go, and the arrow away
    tone({ freq: 210, end: 180, dur: 0.17, type: 'triangle', vol: 0.18, delay: 0.09 });
    tone({ freq: 420, end: 372, dur: 0.08, type: 'triangle', vol: 0.07, delay: 0.09 });
    noise({ dur: 0.13, vol: 0.14, freq: 2600, end: 1200, q: 1.4, delay: 0.1 });
  },
  sling() {
    tone({ freq: 190, end: 520, dur: 0.07, type: 'triangle', vol: 0.13, delay: 0.08 }); // boing
    noise({ dur: 0.09, vol: 0.18, freq: 1000, end: 2200, q: 1.4, delay: 0.09 });
  },
  launcher() {
    tone({ freq: 170, end: 70, dur: 0.13, vol: 0.26, delay: 0.08 }); // thoomp
    noise({ dur: 0.12, vol: 0.18, freq: 700, end: 260, q: 0.8, delay: 0.08 });
  },
  thrown() { // wup wup wup, going away
    [0, 0.1, 0.2, 0.3].forEach((d, i) => noise({ dur: 0.085, vol: 0.4 - i * 0.08, freq: 820, end: 1400, q: 1.5, delay: 0.08 + d }));
  },
};
export const SWING_FAMILIES = Object.keys(SWINGS);

export const DEATH_STINGS = {
  ocarina: { voice: 'ocarina', notes: [81, 79, 76], step: 0.13, last: 0.36, droop: -1, poof: 0.62 },
  kalimba: { voice: 'kalimba', notes: [88, 84, 81], step: 0.12, last: 0.5, droop: 0, poof: 0.6 },
  sigh: { voice: 'ocarina', notes: [79, 76, 72], step: 0.15, last: 0.38, droop: -1, poof: 0.7 },
};
export const DEATH_STING_DEFAULT = 'ocarina';
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
// A rounded wind note: a sine with a quiet octave over it, a soft 25 ms rise, held, a short
// release; `droop` bends it down that many semitones over its second half.
function windNote({ midi, dur, vol, delay = 0, droop = 0 }) {
  if (muted) return;
  const c = ensureCtx();
  const t0 = c.currentTime + delay, f = mtof(midi);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.025);
  g.gain.setValueAtTime(vol, t0 + Math.max(0.03, dur - 0.07));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  g.connect(outFor(c, 0));
  for (const [mult, level] of [[1, 1], [2, 0.12]]) {
    const o = c.createOscillator(), og = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f * mult, t0);
    if (droop) {
      o.frequency.setValueAtTime(f * mult, t0 + dur * 0.5);
      o.frequency.exponentialRampToValueAtTime(f * mult * Math.pow(2, droop / 12), t0 + dur);
    }
    og.gain.value = level;
    o.connect(og).connect(g);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
}
// A kalimba tine: a sine that rings down, and a quiet partial a twelfth up for the pluck.
function tineNote({ midi, dur, vol, delay = 0 }) {
  const f = mtof(midi);
  tone({ freq: f, dur, vol, delay });
  tone({ freq: f * 3, dur: 0.05, vol: vol * 0.18, delay });
}
// The soft cartoon poof: a puff of air (noise falling through a wide bandpass) over a small thump.
function poof(delay) {
  noise({ dur: 0.42, vol: 0.09, freq: 1300, end: 240, q: 0.7, delay });
  tone({ freq: 190, end: 95, dur: 0.16, type: 'sine', vol: 0.045, delay });
}
// Play one take of the sting (the listening page renders each by name).
export function deathSting(name = DEATH_STING_DEFAULT) {
  const d = DEATH_STINGS[name] || DEATH_STINGS[DEATH_STING_DEFAULT];
  d.notes.forEach((midi, i) => {
    const lastNote = i === d.notes.length - 1;
    const dur = lastNote ? d.last : d.step * 0.95;
    if (d.voice === 'kalimba') tineNote({ midi, dur: lastNote ? d.last : d.step * 2, vol: 0.09, delay: i * d.step });
    else windNote({ midi, dur, vol: 0.05, delay: i * d.step, droop: lastNote ? d.droop : 0 });
  });
  poof(d.poof);
}

export const sfx = {
  attack(family) { (SWINGS[family] || SWINGS.paw)(); },
  // `gain` and `pan` place it in the world: somebody else's fight across the meadow is over there.
  hitEnemy({ pan = 0, gain = 1 } = {}) {
    tone({ freq: 160, end: 90, dur: 0.09, type: 'square', vol: 0.28 * gain, lp: 1100, pan });
    noise({ dur: 0.06, vol: 0.16 * gain, freq: 700, end: 250, pan });
  },
  // One paw down. The caller sets how hard; nothing here is louder than the grass it treads on.
  step(ground = 'grass', { pan = 0, gain = 1 } = {}) {
    const v = STEPS[ground] || STEPS.earth, p = 0.88 + Math.random() * 0.24, k = gain * (0.8 + Math.random() * 0.3);
    grit({ freq: v.g[0] * p, end: v.g[1] * p, q: v.g[2], dur: v.g[3], vol: v.g[4] * k, pan });
    tone({ freq: v.n[0] * p, end: v.n[1] * p, dur: v.n[2], vol: v.n[3] * k, pan });
  },
  // All four down after a jump: the ground's own sound, fuller, over a round little thump.
  land(ground = 'grass', { pan = 0, gain = 1 } = {}) {
    const v = STEPS[ground] || STEPS.earth;
    grit({ freq: v.g[0] * 0.8, end: v.g[1] * 0.6, q: v.g[2], dur: v.g[3] * 2.4, vol: v.g[4] * 0.9 * gain, pan });
    tone({ freq: 150, end: 72, dur: 0.12, vol: 0.2 * gain, pan });
    tone({ freq: v.n[0], end: v.n[1], dur: v.n[2] * 1.6, vol: v.n[3] * 0.9 * gain, pan, delay: 0.012 });
  },
  // Claws taking hold of bark: two quick scratches.
  claw({ pan = 0, gain = 1 } = {}) {
    const p = 0.88 + Math.random() * 0.24;
    grit({ freq: 2700 * p, end: 1700 * p, q: 2.4, dur: 0.03, vol: 0.26 * gain, pan });
    grit({ freq: 2200 * p, end: 1300 * p, q: 2, dur: 0.045, vol: 0.2 * gain, delay: 0.026, pan });
    tone({ freq: 270 * p, end: 200 * p, dur: 0.035, vol: 0.06 * gain, pan });
  },
  // One spit of a fire. pawsteps' sibling: main.js calls it now and then, near a flame.
  crackle({ pan = 0, gain = 1 } = {}) {
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const f = 1400 + Math.random() * 2200;
      grit({ freq: f, end: f * 0.6, q: 3, dur: 0.012 + Math.random() * 0.02, vol: (0.3 + Math.random() * 0.25) * gain, delay: i * (0.02 + Math.random() * 0.06), pan });
    }
    grit({ freq: 340, end: 220, q: 0.7, dur: 0.3, vol: 0.16 * gain, pan });
  },
  // A quest handed in. It used to be the level-up ding, so the two best moments in the game could not
  // be told apart. This one is an answer, not a climb: up a fourth, a breath, and home.
  quest() {
    tineNote({ midi: 79, dur: 0.3, vol: 0.075 });
    tineNote({ midi: 84, dur: 0.34, vol: 0.08, delay: 0.11 });
    tineNote({ midi: 88, dur: 0.6, vol: 0.08, delay: 0.27 });
    tineNote({ midi: 84, dur: 0.7, vol: 0.04, delay: 0.27 });
  },
  crit() {
    tone({ freq: 320, end: 140, dur: 0.13, type: 'square', vol: 0.24, lp: 1600 });
    tone({ freq: 660, end: 880, dur: 0.09, type: 'triangle', vol: 0.15, delay: 0.02 });
    noise({ dur: 0.12, vol: 0.16, freq: 1200, end: 300 });
  },
  hurt() {
    tone({ freq: 120, end: 55, dur: 0.2, type: 'sawtooth', vol: 0.3, lp: 900 });
    noise({ dur: 0.12, vol: 0.16, freq: 400, end: 120 });
  },
  acorn() {
    tone({ freq: 880, dur: 0.07, vol: 0.14 });
    tone({ freq: 1320, dur: 0.1, vol: 0.12, delay: 0.06 });
  },
  loot() {
    tone({ freq: 660, dur: 0.08, vol: 0.13 });
    tone({ freq: 880, dur: 0.08, vol: 0.13, delay: 0.07 });
    tone({ freq: 1100, dur: 0.12, vol: 0.13, delay: 0.14 });
  },
  // ONBOARDING P2 (2.3): opening a chest used to borrow `loot()` — the same thin arpeggio a
  // coin pickup plays. A chest is a bigger moment than a pickup and the tutorial's anchored
  // starter chest is a scripted beat, so it gets its own cue: a wooden lid THUNK (the physical
  // event) with the pickup arpeggio riding on top of it (the reward), a touch louder than
  // `loot()` and still under `levelup()` — the ding must stay the loudest thing in the nook.
  chestOpen() {
    tone({ freq: 150, end: 70, dur: 0.16, type: 'square', vol: 0.22, lp: 900 }); // the lid coming up
    noise({ dur: 0.1, vol: 0.12, freq: 900, end: 240 });                          // hinge/creak grit
    tone({ freq: 660, dur: 0.08, vol: 0.15, delay: 0.06 });
    tone({ freq: 880, dur: 0.08, vol: 0.15, delay: 0.13 });
    tone({ freq: 1320, dur: 0.16, type: 'triangle', vol: 0.15, delay: 0.2 });
  },
  levelup() {
    [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, dur: 0.16, type: 'triangle', vol: 0.17, delay: i * 0.09 }));
  },
  // the death sting (see DEATH_STINGS above)
  death() { deathSting(DEATH_STING_DEFAULT); },
  kill({ pan = 0, gain = 1 } = {}) {
    tone({ freq: 220, end: 110, dur: 0.16, type: 'square', vol: 0.2 * gain, lp: 1300, pan });
    noise({ dur: 0.18, vol: 0.14 * gain, freq: 500, end: 100, pan });
  },
  gather() {
    tone({ freq: 520, end: 700, dur: 0.1, type: 'triangle', vol: 0.2 });
  },
  ui() { tone({ freq: 1100, dur: 0.04, type: 'triangle', vol: 0.12 }); },
  portal() {
    noise({ dur: 0.5, vol: 0.2, freq: 300, end: 2400, q: 2 });
    tone({ freq: 220, end: 660, dur: 0.45, type: 'sine', vol: 0.18 });
  },
  bossRoar() {
    tone({ freq: 75, end: 45, dur: 0.7, type: 'sawtooth', vol: 0.36, lp: 700 });
    tone({ freq: 110, end: 60, dur: 0.6, type: 'square', vol: 0.16, delay: 0.08, lp: 800 });
    noise({ dur: 0.6, vol: 0.18, freq: 250, end: 90, q: 0.6 });
  },
  buff() {
    tone({ freq: 440, end: 660, dur: 0.18, type: 'sine', vol: 0.2 });
  },
  jump() {
    tone({ freq: 380, end: 720, dur: 0.14, type: 'sine', vol: 0.16 });
  },
  // the somersault: a rounder, higher hop with the tail's swish going round after it
  flip() {
    tone({ freq: 520, end: 980, dur: 0.16, type: 'sine', vol: 0.15 });
    noise({ dur: 0.3, vol: 0.09, freq: 420, end: 1300, q: 0.8, delay: 0.03 });
  },
  // Locomotion P3: wings out — a soft sail-snap + a gentle sustained air-wash as the glide opens
  // (procedural like everything here; deliberately quieter than tumble's plunge).
  glideStart() {
    noise({ dur: 0.12, vol: 0.14, freq: 900, end: 500, q: 1.2 });          // the membrane snapping taut
    noise({ dur: 1.1, vol: 0.09, freq: 340, end: 260, q: 0.5, delay: 0.1 }); // the airstream settling under the sail
    tone({ freq: 460, end: 380, dur: 0.5, type: 'sine', vol: 0.06, delay: 0.08 });
  },
  // W10-B (E3): the tumble off an Elderwood edge — a rushing wind burst that swells as the
  // squirrel falls a tier, plus a low whoosh of air past the ears while it round-trips.
  tumble() {
    noise({ dur: 0.8, vol: 0.2, freq: 220, end: 900, q: 0.6 });
    tone({ freq: 520, end: 160, dur: 0.75, type: 'sine', vol: 0.12 });
  },
  telegraph() {
    // Still two squares 3 Hz apart (the beating IS the menace), under the same lowpass as the
    // hits so the menace is the throb and not the buzz.
    tone({ freq: 200, dur: 0.3, type: 'square', vol: 0.12, lp: 900 });
    tone({ freq: 203, dur: 0.3, type: 'square', vol: 0.12, lp: 900 }); // beat frequency = menace
  },
  // W10-B/E8 — the alarm-chirp of a shadow-pass: a sharp, urgent double bird-alarm (the whole
  // bough falling silent then crying out as Skyreaver's shadow crosses). Brighter + snappier than
  // the ambient chitter so it reads as a warning, not idle chatter — but no gameplay effect.
  // Triangles, not squares: a 2.6 kHz square puts its harmonics at 7.8 and 13 kHz, which is a
  // whistle in the ear rather than a bird. The double-chirp shape still carries the alarm.
  alarmChirp() {
    for (let i = 0; i < 2; i++) {
      const d = i * 0.13;
      tone({ freq: 2600, end: 1500, dur: 0.09, type: 'triangle', vol: 0.14, delay: d });
      tone({ freq: 2000, end: 900, dur: 0.11, type: 'triangle', vol: 0.1, delay: d + 0.05 });
      noise({ dur: 0.04, vol: 0.05, freq: 2400, end: 800, q: 3, delay: d });
    }
  },
  // The Founding Bell: an inharmonic struck-bell toll — a fundamental plus
  // bell-ratio partials with a long decay, and a soft strike transient.
  bell() {
    const base = 320;
    for (const [mult, vol, dur] of [[1, 0.104, 1.7], [2.0, 0.056, 1.3], [2.76, 0.04, 1.0], [3.95, 0.02, 0.7]]) {
      tone({ freq: base * mult, dur, type: 'sine', vol });
    }
    noise({ dur: 0.05, vol: 0.05, freq: 1800, end: 600, q: 1 });
  },
  // Squirrel chittering: a short burst of rodent-y chirps so the world feels alive.
  // Kept quiet (it plays often) and randomized per call. With no args it scatters
  // randomly across the field (global ambient); pass `{ pan, gain }` to place it on
  // a specific nearby squirrel — pan (-1..1) by their screen direction, gain (0..1)
  // by their distance. Triangle chirps rather than square ones: this is the sound the Drey
  // makes every 6-16 s and on every speech bubble, and a 2 kHz square wave that often is the
  // most tiring sound in the town.
  chitter({ pan, gain = 1 } = {}) {
    const n = 4 + Math.floor(Math.random() * 4); // 4–7 chirps
    const base = 1700 + Math.random() * 700;
    const p = pan === undefined ? Math.random() * 1.6 - 0.8 : Math.max(-1, Math.min(1, pan));
    let d = 0;
    for (let i = 0; i < n; i++) {
      const f = base * (0.82 + Math.random() * 0.5);
      tone({ freq: f, end: f * (0.78 + Math.random() * 0.22), dur: 0.03, type: 'triangle', vol: 0.09 * gain, delay: d, pan: p });
      noise({ dur: 0.016, vol: 0.03 * gain, freq: f, end: f * 0.6, q: 3, delay: d, pan: p });
      d += 0.038 + Math.random() * 0.035;
    }
  },
};
