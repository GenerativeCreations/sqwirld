
// ---------------------------------------------------------------------------
// Context. music.js owns the AudioContext (live) or the offline one (renderer) and hands
// it over; this module never creates one, so there is exactly one clock in the process.
// ---------------------------------------------------------------------------
let ctx = null;
export function setOrchestraContext(c) { ctx = c; }

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const cents = (c) => Math.pow(2, c / 1200);

// ---------------------------------------------------------------------------
// PALETTE TRIM — one gain over the whole orchestra, so the balance BETWEEN its sections is
// authored once (in the per-voice numbers below) and its level against the rest of the game
// is a separate, single decision. Every voice's peak is scaled by it, the choir's included,
// so moving it cannot disturb CHOIR_REL_DB.
//
// 1.4 (+2.9 dB) is measured, not chosen: at 1.0 the three pieces rendered 1-4 dB A-weighted
// UNDER the shipped zone score (`music-render.mjs --orchestra` vs `--only hearth`), which
// would have made an A/B audition unfair to the orchestra — quieter reads as worse before it
// reads as anything else. At 1.4 they land either side of it, the Descent deliberately
// lowest, and the loudest peak is 0.14 against the 1.0 that clips.
// ---------------------------------------------------------------------------
export const PALETTE_GAIN = 1.4;

export const CHOIR_REL_DB = -18;
export const CHOIR_REL = Math.pow(10, CHOIR_REL_DB / 20);
const CHOIR_UNITY = 0.034;      // matched to STRING_REGS.viola.gain — "relative to strings"
export const CHOIR_VOICES = 4;  // detuned voices per choir note
// CHIPMUNK. Two independent shifts make a sqwirl choir rather than a small adult choir:
// the NOTES are written an octave or two above the strings' melody (the score does that),
// and the VOWEL FORMANTS are shifted up 35% here — which is the part that actually reads as
// "small creature" rather than "same choir, higher part". A soprano singing a high C still
// has adult formants; a chipmunk's vocal tract is shorter, so its formants move with it.
export const CHOIR_FORMANT_SHIFT = 1.35;
// Bandpass formant sets: [centreHz, Q, relative amplitude]. Roughly the first three
// formants of each vowel for a small voice, before the shift above.
export const FORMANTS = {
  ah: [[780, 8, 1.00], [1180, 9, 0.50], [2860, 11, 0.20]],   // open — the climax vowel
  oo: [[320, 7, 1.00], [830, 9, 0.30], [2260, 13, 0.09]],    // closed, breathy — the entry
  mm: [[290, 6, 1.00], [1080, 10, 0.16], [2380, 14, 0.05]],  // hummed — the Descent's dread
};
// Empirical makeup for the bandpass bank: a Q-8 bandpass passes a small slice of a saw's
// harmonic series, so the bank's output is far below its input. Calibrated by rendering a
// choir-only take against a strings-only take (see the levels table in the PR notes) so
// that CHOIR_REL_DB means what it says.
const CHOIR_MAKEUP = 5.6;

// ---------------------------------------------------------------------------
// STRING SECTIONS — the sweep. Each section is N detuned sawtooth oscillators through one
// slow lowpass with a long attack, and each oscillator's pitch DRIFTS a few cents over the
// note (scheduled ramps, no audio-rate LFO). That drift is the ensemble/chorus effect: a
// string section is not one player louder, it is N players who never quite agree, and
// slow independent disagreement is exactly what a BBD chorus was faking. Doing it at the
// oscillator keeps the node count flat — no delay lines, which matters on mobile Safari.
// On top of that each note has a section-wide SWELL: the envelope crests ~60% of the way
// through rather than holding flat, which is the "sweeping" in the brief.
// ---------------------------------------------------------------------------
export const STRING_REGS = {
  //        oscs  detune  filter sweep    attack window   peak    release
  violin: { n: 5, det: 8,  cut: [1500, 5200], atk: [0.40, 0.75], gain: 0.030, rel: 0.9 },
  viola:  { n: 4, det: 10, cut: [1000, 3200], atk: [0.45, 0.85], gain: 0.034, rel: 1.0 },
  cello:  { n: 4, det: 11, cut: [600, 1900],  atk: [0.50, 0.90], gain: 0.038, rel: 1.2 },
  dbass:  { n: 3, det: 13, cut: [260, 850],   atk: [0.55, 0.90], gain: 0.042, rel: 1.4 },
};

// A sustained envelope WITH a swell. music.js's `ramp` is attack-then-decay with no
// sustain, which is right for a pluck and wrong for a bowed section — a string note has to
// hold, breathe up, and ease off. `crest` is how much of the peak is withheld from the
// attack so the note can still grow after it has spoken.
function swellEnv(g, t0, peak, atk, dur, rel, crest = 0.28) {
  const p = Math.max(0.0002, peak);
  const body = Math.max(0.03, dur - atk);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(p * (1 - crest), t0 + atk);
  g.gain.linearRampToValueAtTime(p, t0 + atk + body * 0.62);
  g.gain.linearRampToValueAtTime(p * 0.80, t0 + atk + body);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + body + rel);
}

function drift(osc, f, baseCents, t0, span, rnd) {
  osc.frequency.setValueAtTime(f * cents(baseCents), t0);
  const steps = Math.max(1, Math.min(7, Math.round(span / 0.85)));
  for (let k = 1; k <= steps; k++) {
    osc.frequency.linearRampToValueAtTime(f * cents(baseCents + (rnd() * 2 - 1) * 4.5), t0 + span * k / steps);
  }
}
// Vibrato as a triangle wave of scheduled ramps (two events per cycle). Same reason as
// above: it has to be on `frequency` to survive the offline render.
function vibrato(osc, f, baseCents, t0, span, hz, depth) {
  osc.frequency.setValueAtTime(f * cents(baseCents), t0);
  const half = 0.5 / hz;
  const n = Math.min(48, Math.floor(span / half));
  for (let k = 1; k <= n; k++) {
    osc.frequency.linearRampToValueAtTime(f * cents(baseCents + (k % 2 ? depth : -depth)), t0 + k * half);
  }
  if (n * half < span) osc.frequency.linearRampToValueAtTime(f * cents(baseCents), t0 + span);
}

// A section's release scales with how long the note was held: a 0.3 s bow stroke does not
// ring for 0.9 s, and letting it try was stacking three statements of a melody on top of
// each other — five oscillators each — at exactly the moment the piece is already fullest.
// Physically right and the single biggest lever on the oscillator budget.
function stringRel(R, dur) { return R.rel * Math.max(0.30, Math.min(1, dur / 1.5)); }

// How long EVERY voice keeps its oscillators alive past the point its envelope has already
// ramped to 0.0001. One shared constant because it is a scheduling margin, not a musical
// one: it exists only so a stop() cannot land a hair before the last envelope event. Every
// millisecond of it is an inaudible oscillator counting against MAX_OSC at the climax, which
// is why it is 50 ms and not the 150 ms it started as.
const STOP_PAD = 0.05;

function voiceStrings(dest, midi, t0, dur, vel, regName, rnd) {
  const R = STRING_REGS[regName] || STRING_REGS.violin;
  const rel = stringRel(R, dur);
  const f = mtof(midi);
  // A short note can't have a 0.9 s attack or it never speaks; a long one gets the full
  // bloom. This is the one place the brief's "0.4-0.9 s attack" bends, and only downward.
  const atk = Math.max(0.07, Math.min(R.atk[1], R.atk[0] + (R.atk[1] - R.atk[0]) * Math.min(1, dur / 3), dur * 0.45));
  const life = dur + rel;
  const g = ctx.createGain();
  swellEnv(g, t0, R.gain * vel * PALETTE_GAIN, atk, dur, rel);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.Q.value = 0.7;
  lp.frequency.setValueAtTime(Math.max(140, Math.min(R.cut[0], f * 2.6)), t0);
  lp.frequency.linearRampToValueAtTime(Math.max(200, Math.min(R.cut[1], f * 7)), t0 + atk + (dur - atk) * 0.62);
  lp.frequency.linearRampToValueAtTime(Math.max(140, Math.min(R.cut[0], f * 3)), t0 + life);
  g.connect(lp).connect(dest);
  for (let i = 0; i < R.n; i++) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    drift(o, f, (i - (R.n - 1) / 2) * R.det, t0, life, rnd);
    o.connect(g); o.start(t0); o.stop(t0 + life + STOP_PAD);
  }
}

function voiceBrass(dest, midi, t0, dur, vel) {
  const f = mtof(midi);
  const atk = Math.max(0.05, Math.min(0.20, dur * 0.28));
  const rel = 0.42;
  const g = ctx.createGain();
  swellEnv(g, t0, 0.036 * vel * PALETTE_GAIN, atk, dur, rel, 0.20);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.Q.value = 2.4;
  lp.frequency.setValueAtTime(Math.max(200, Math.min(1400, f * 2)), t0);
  lp.frequency.linearRampToValueAtTime(Math.min(6800, f * 10), t0 + atk * 1.5);
  lp.frequency.linearRampToValueAtTime(Math.min(2800, f * 4.5), t0 + dur + rel);
  g.connect(lp).connect(dest);
  for (const [type, det] of [['sawtooth', -6], ['sawtooth', 7], ['square', 1]]) {
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f * cents(det - 34), t0);
    o.frequency.exponentialRampToValueAtTime(f * cents(det), t0 + Math.min(0.08, atk));
    o.connect(g); o.start(t0); o.stop(t0 + dur + rel + STOP_PAD);
  }
}

// ONE pooled noise buffer for the breath, the timpani skin and the cymbal swell — the same
// trick music.js's kit uses, for the same reason (a fresh AudioBuffer per hit is ~44k
// Math.random() calls on the audio thread's allocator). Long enough for the longest
// cymbal swell in the score.
const NOISE_SEC = 3.0;
let noiseBuf = null;
function poolNoise() {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    const len = Math.max(8, Math.ceil(ctx.sampleRate * NOISE_SEC));
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
function noiseVoice(dest, t0, dur, type, freq, q, envFn) {
  const buf = poolNoise();
  const span = Math.min(NOISE_SEC, dur + 0.05);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const filt = ctx.createBiquadFilter(); filt.type = type; filt.Q.value = q; filt.frequency.value = freq;
  const g = ctx.createGain();
  envFn(g);
  src.connect(filt).connect(g).connect(dest);
  src.start(t0, Math.random() * Math.max(0, NOISE_SEC - span));
  src.stop(t0 + dur + 0.02);
  return filt;
}

// WOODWIND — a triangle body with a quiet square for reediness, plus filtered breath noise
// under it. The quiet-passage voice: it speaks in ~80 ms and dies without a tail, so an
// intro can be one line and still feel played rather than held.
function voiceWood(dest, midi, t0, dur, vel) {
  const f = mtof(midi);
  const atk = Math.max(0.04, Math.min(0.14, dur * 0.2));
  const rel = 0.28;
  const g = ctx.createGain();
  swellEnv(g, t0, 0.040 * vel * PALETTE_GAIN, atk, dur, rel, 0.18);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.0;
  lp.frequency.setValueAtTime(Math.min(4200, f * 5), t0);
  lp.frequency.linearRampToValueAtTime(Math.min(5200, f * 6.5), t0 + dur + rel);
  g.connect(lp).connect(dest);
  const a = ctx.createOscillator(); a.type = 'triangle'; a.frequency.setValueAtTime(f, t0);
  a.connect(g); a.start(t0); a.stop(t0 + dur + rel + STOP_PAD);
  const b = ctx.createOscillator(); b.type = 'square'; b.frequency.setValueAtTime(f * cents(4), t0);
  const bg = ctx.createGain();
  swellEnv(bg, t0, 0.008 * vel * PALETTE_GAIN, atk, dur, rel, 0.18);
  b.connect(bg).connect(lp); b.start(t0); b.stop(t0 + dur + rel + STOP_PAD);
  // breath: a band of noise around the fundamental, loudest at the onset
  noiseVoice(dest, t0, Math.min(dur, 0.5), 'bandpass', Math.min(6000, f * 2.4), 1.6, (g2) => {
    g2.gain.setValueAtTime(0.0001, t0);
    g2.gain.linearRampToValueAtTime(0.014 * vel * PALETTE_GAIN, t0 + 0.03);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(dur, 0.5));
  });
}

// PIZZICATO STRINGS — a plucked string section, not a bowed one. The bowed voice above is
// built the other way round on purpose (a 0.4-0.9 s swell, because that is what a section
// bowing together sounds like), and an offbeat played with it arrives a third of a beat
// late. A pizzicato is the opposite gesture: the string is displaced and released, so it
// is all onset and then a decay with the body ringing under it.
//
// Sawtooth (the string's own bright, buzzy spectrum at the pluck) through a lowpass that
// slams shut in ~90 ms, over a triangle that carries the fundamental a little longer, plus
// a short noise tick for the fingernail. Two oscillators, like the harp — the offbeat
// pattern in the main theme is dense, so this had to stay cheap.
function voicePizz(dest, midi, t0, dur, vel) {
  const f = mtof(midi);
  const d = Math.min(Math.max(dur, 0.16), 0.55);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.052 * vel * PALETTE_GAIN), t0 + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2.2;
  lp.frequency.setValueAtTime(Math.min(7000, f * 7), t0);
  lp.frequency.exponentialRampToValueAtTime(Math.max(260, f * 1.8), t0 + Math.min(0.09, d));
  g.connect(lp).connect(dest);
  const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t0);
  o.connect(g); o.start(t0); o.stop(t0 + d + STOP_PAD);
  const b = ctx.createOscillator(); b.type = 'triangle'; b.frequency.setValueAtTime(f, t0);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0.0001, t0);
  bg.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.030 * vel * PALETTE_GAIN), t0 + 0.008);
  bg.gain.exponentialRampToValueAtTime(0.0001, t0 + d * 1.1);
  b.connect(bg).connect(dest); b.start(t0); b.stop(t0 + d * 1.1 + STOP_PAD);
  // the nail: a very short high tick, the part of a pizzicato you hear before the pitch
  noiseVoice(dest, t0, 0.03, 'highpass', Math.min(9000, f * 6), 0.9, (g2) => {
    g2.gain.setValueAtTime(Math.max(0.0002, 0.020 * vel * PALETTE_GAIN), t0);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.03);
  });
}

// HARP — a short-decay pluck: triangle fundamental plus a quiet sine octave, through a
// lowpass that shuts as it decays. Arpeggios only; it is the piece's motion, not its line.
function voiceHarp(dest, midi, t0, dur, vel) {
  const f = mtof(midi);
  const d = Math.min(Math.max(dur, 0.5), 1.6);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.050 * vel * PALETTE_GAIN), t0 + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.9;
  lp.frequency.setValueAtTime(Math.min(9000, f * 9), t0);
  lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2.2), t0 + d);
  g.connect(lp).connect(dest);
  const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(f, t0);
  o.connect(g); o.start(t0); o.stop(t0 + d + STOP_PAD);
  const p = ctx.createOscillator(); p.type = 'sine'; p.frequency.setValueAtTime(f * 2, t0);
  const pg = ctx.createGain();
  pg.gain.setValueAtTime(0.0001, t0);
  pg.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.014 * vel * PALETTE_GAIN), t0 + 0.004);
  pg.gain.exponentialRampToValueAtTime(0.0001, t0 + d * 0.45);
  p.connect(pg).connect(dest); p.start(t0); p.stop(t0 + d * 0.5 + STOP_PAD);
}

// TIMPANI — a pitched sine falling a fourth over 0.2 s (the skin's tension bend) with a
// short noise burst for the mallet. Low, and used as punctuation: the Descent's heartbeat
// and the climaxes' accents.
function voiceTimp(dest, midi, t0, dur, vel) {
  const f = mtof(midi);
  const d = Math.min(Math.max(dur, 0.6), 1.5);
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(f, t0);
  o.frequency.exponentialRampToValueAtTime(f * 0.76, t0 + 0.2);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.13 * vel * PALETTE_GAIN), t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  o.connect(g).connect(dest); o.start(t0); o.stop(t0 + d + STOP_PAD);
  noiseVoice(dest, t0, 0.05, 'lowpass', 420, 0.6, (g2) => {
    g2.gain.setValueAtTime(Math.max(0.0002, 0.030 * vel * PALETTE_GAIN), t0);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);
  });
}

// SUSPENDED CYMBAL SWELL — filtered noise that crescendos into the downbeat it precedes and
// stops dead there. Zero oscillators. This is Brower's contrast rule made into a node: the
// swell is what makes the movement after it sound bigger than it measures.
function voiceCym(dest, t0, dur, vel) {
  const d = Math.min(Math.max(dur, 0.8), NOISE_SEC - 0.1);
  const filt = noiseVoice(dest, t0, d, 'highpass', 2600, 0.6, (g2) => {
    g2.gain.setValueAtTime(0.0001, t0);
    g2.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.045 * vel * PALETTE_GAIN), t0 + d * 0.88);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  });
  // opens as it swells, so it brightens rather than just gets louder
  filt.frequency.setValueAtTime(2600, t0);
  filt.frequency.linearRampToValueAtTime(6800, t0 + d * 0.88);
  filt.frequency.linearRampToValueAtTime(4000, t0 + d);
}

// THE SQWIRL CHOIR — a formant synthesizer. One sawtooth per voice fans out into three
// parallel bandpass filters tuned to a vowel's formants (shifted up 35%, see
// CHOIR_FORMANT_SHIFT), summed back into one trim gain that carries CHOIR_REL. Four voices,
// detuned +/- ~10 cents, each with its own 5-6 Hz vibrato at a slightly different rate so
// they never lock into one voice.
//
// Node shape (the fan-out is the point — one source, three formants, coherent phase):
//   osc -> voiceGain -> [ bp(f1) -> g1, bp(f2) -> g2, bp(f3) -> g3 ] -> trim(CHOIR_REL) -> dest
function voiceChoir(dest, midi, t0, dur, vel, vowel, rnd) {
  const bands = FORMANTS[vowel] || FORMANTS.ah;
  const f = mtof(midi);
  const rel = 1.1;
  const life = dur + rel;
  const trim = ctx.createGain();
  trim.gain.value = CHOIR_REL;
  trim.connect(dest);
  const per = (CHOIR_UNITY * CHOIR_MAKEUP * vel * PALETTE_GAIN) / Math.sqrt(CHOIR_VOICES);
  for (let i = 0; i < CHOIR_VOICES; i++) {
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const det = (i - (CHOIR_VOICES - 1) / 2) * 9 + (rnd() * 2 - 1) * 3;
    vibrato(o, f, det, t0, life, 5.1 + i * 0.28, 8);
    const vg = ctx.createGain();
    // a choir breathes IN — a slower attack than the strings, no crest, so it can only ever
    // arrive underneath something already sounding
    swellEnv(vg, t0, per, Math.min(0.9, Math.max(0.25, dur * 0.35)), dur, rel, 0.12);
    o.connect(vg);
    for (const [fq, q, amp] of bands) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = fq * CHOIR_FORMANT_SHIFT;
      bp.Q.value = q;
      const bg = ctx.createGain(); bg.gain.value = amp;
      vg.connect(bp); bp.connect(bg); bg.connect(trim);
    }
    o.start(t0); o.stop(t0 + life + STOP_PAD);
  }
}

// ---------------------------------------------------------------------------
// Dispatch + the CPU budget.
// OSC_PER_NOTE is the palette's cost model. It is not a comment: `peakOscillators()` uses
// it to measure a piece's worst simultaneous moment from the score alone, and test/music.mjs
// holds every orchestral piece under MAX_OSC with it. Change a voice's oscillator count and
// the table has to change with it or the measurement lies.
// ---------------------------------------------------------------------------
export const OSC_PER_NOTE = {
  violin: STRING_REGS.violin.n, viola: STRING_REGS.viola.n,
  cello: STRING_REGS.cello.n, dbass: STRING_REGS.dbass.n,
  brass: 3, wood: 2, harp: 2, pizz: 2, timp: 1, cym: 0, choir: CHOIR_VOICES,
  // The main theme's rhythm section is music.js's, not this palette's, but its BASS is two
  // real oscillators (voiceBass: a saw plus a sine sub) and it plays on every bar of every
  // driving movement, so it belongs in the oscillator budget or the budget is a fiction.
  // The KIT does not: voicePerc is buffer sources and filters, no oscillators at all.
  bass: 2, perc: 0,
};
// How long a voice actually keeps its oscillators running, in seconds — derived from each
// voice's own clamping above, not from a table of guesses. The harp and the timpani CLAMP
// their decay rather than adding a tail to it, so "written duration + a constant" over-counts
// a short pluck by a second and would have the budget failing on notes that are already gone.
export function voiceLifeSec(inst, durSec) {
  switch (inst) {
    case 'violin': case 'viola': case 'cello': case 'dbass':
      return durSec + stringRel(STRING_REGS[inst], durSec) + STOP_PAD;
    case 'brass': return durSec + 0.42 + STOP_PAD;   // voiceBrass's fixed 0.42 s release
    case 'wood': return durSec + 0.28 + STOP_PAD;    // voiceWood's fixed 0.28 s release
    case 'harp': return Math.min(Math.max(durSec, 0.5), 1.6) + STOP_PAD;
    // voicePizz's body oscillator outlives its filtered saw by 10%, and both clamp
    case 'pizz': return Math.min(Math.max(durSec, 0.16), 0.55) * 1.1 + STOP_PAD;
    case 'timp': return Math.min(Math.max(durSec, 0.6), 1.5) + STOP_PAD;
    case 'choir': return durSec + 1.1 + STOP_PAD;    // voiceChoir's fixed 1.1 s release
    case 'bass': return Math.min(durSec, 0.9) + 0.2;  // music.js voiceBass's own clamp + stop pad
    default: return durSec;
  }
}
// Mobile Safari's floor. The existing score peaks well under this; the orchestral pieces are
// the first thing in the project that could plausibly exceed it, which is why it is measured
// rather than assumed.
export const MAX_OSC = 48;

// Instrument registers, PINNED the way music.js pins INSTRUMENT_RANGES: the builder folds
// every note into its section's range by octave, so a transposed sequence can never put the
// double basses in the violins' register or vice versa.
export const ORCH_RANGES = {
  violin: [62, 96], viola: [50, 84], cello: [36, 72], dbass: [24, 55],
  brass: [46, 82], wood: [60, 93], harp: [45, 93], timp: [29, 50],
  // pizz spans violin-through-cello because a pizzicato section is written across the
  // desks; it is one voice here rather than four because it is a texture, not a line.
  pizz: [45, 88],
  choir: [72, 100], cym: [0, 0],
};

export const ORCH_INSTRUMENTS = Object.keys(ORCH_RANGES);

// Schedule ONE orchestral note. music.js's scheduleStep delegates here for orchestral
// pieces; everything else in the engine (the lookahead scheduler, the per-piece gain, the
// crossfade, the duck) is unchanged and shared.
//
// The randomness a voice uses at SCHEDULE time — a string section's per-oscillator drift, a
// choir voice's detune — comes from the note's own `jit`, drawn from the piece's seed when
// the score was built, and not from Math.random. Two renders of one seeded take are then
// bit-identical, which is what makes "here is the WAV, and here is how to re-render it"
// true; without it the same seed produced a measurably different file every time (the
// choir excerpt's peak moved 0.134 → 0.143 between two runs of the same command).
export function scheduleOrchNote(dest, nt, when, durSec, rnd = (nt.jit == null ? Math.random : rngFor(nt.jit))) {
  switch (nt.inst) {
    case 'violin': case 'viola': case 'cello': case 'dbass':
      return voiceStrings(dest, nt.midi, when, durSec, nt.vel, nt.inst, rnd);
    case 'brass': return voiceBrass(dest, nt.midi, when, durSec, nt.vel);
    case 'wood': return voiceWood(dest, nt.midi, when, durSec, nt.vel);
    case 'harp': return voiceHarp(dest, nt.midi, when, durSec, nt.vel);
    case 'pizz': return voicePizz(dest, nt.midi, when, durSec, nt.vel);
    case 'timp': return voiceTimp(dest, nt.midi, when, durSec, nt.vel);
    case 'cym': return voiceCym(dest, when, durSec, nt.vel);
    case 'choir': return voiceChoir(dest, nt.midi, when, durSec, nt.vel, nt.vowel || 'ah', rnd);
    default: return undefined; // unknown instrument: silent, never impersonate another
  }
}

// Worst simultaneous oscillator count across a piece, from the score. A sweep line over
// [start, start + dur + tail) weighted by OSC_PER_NOTE.
export function peakOscillators(piece) {
  const ev = [];
  for (const n of piece.notes) {
    const cost = OSC_PER_NOTE[n.inst] || 0;
    if (!cost) continue;
    const t0 = n.step * piece.stepDur;
    const t1 = t0 + voiceLifeSec(n.inst, n.dur * piece.stepDur);
    ev.push([t0, cost], [t1, -cost]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0;
  for (const [, d] of ev) { cur += d; if (cur > peak) peak = cur; }
  return peak;
}

// ===========================================================================
// THE SCORE. Authored in scale degrees like music.js's, but the form is an ARC of named
// MOVEMENTS of unequal length rather than 4-bar cells with modifiers — which is the whole
// difference between a loop that evolves and a piece that goes somewhere and comes back.
// ===========================================================================
const SCALES = {
  major:    [0, 2, 4, 5, 7, 9, 11],
  lydian:   [0, 2, 4, 6, 7, 9, 11],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  dorian:   [0, 2, 3, 5, 7, 9, 10],
};
function degToMidi(root, S, d) {
  const len = S.length;
  const oct = Math.floor(d / len);
  return root + 12 * oct + S[d - oct * len];
}
// Fold a pitch into a section's register by octaves rather than clamping: a clamped note
// is a wrong note, an octave-folded one is the same note played by the right player.
function fit(inst, midi) {
  const [lo, hi] = ORCH_RANGES[inst];
  let m = midi;
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return Math.max(lo, Math.min(hi, m));
}
// mulberry32 — a small, well-distributed seeded PRNG so "two plays differ" is reproducible
// when a WAV has to be re-rendered for comparison.
export function rngFor(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];

// A triad (and optionally a seventh) on a scale degree, stacked in-scale so it is always
// diatonic — the chord quality comes from the mode, which is why phrygian sours by itself.
const triad = (d, seventh) => (seventh ? [d, d + 2, d + 4, d + 6] : [d, d + 2, d + 4]);

// The QUALITY of the triad on a scale degree, measured in semitones off the actual notes
// rather than looked up in a table of "in a major key, ii is minor". The mode is a
// parameter here — phrygian and lydian put major and minor triads in different places —
// and the main theme's "light and happy" contract is a claim about how much of the piece
// is genuinely major, so it has to be measured from the pitches that sound.
function triadQuality(rootMidi, S, deg) {
  const [a, b, c] = triad(deg).map((d) => degToMidi(rootMidi, S, d));
  const third = b - a, fifth = c - a;
  if (fifth === 7 && third === 4) return 'major';
  if (fifth === 7 && third === 3) return 'minor';
  if (fifth === 6) return 'dim';
  if (fifth === 8 && third === 4) return 'aug';
  return 'other';
}

// Harp arpeggio shapes. Which one a play uses is seeded, so the same piece has a different
// filigree every time it comes round — one of the three "lots of variability" levers.
export const ARP_SHAPES = {
  up:      (c) => [c[0], c[1], c[2], c[0] + 7],  // straight up and over the octave
  updown:  (c) => [c[0], c[1], c[2], c[1]],      // up and back into the middle
  broken:  (c) => [c[0], c[2], c[1], c[2]],      // the fifth before the third
  rolled:  (c) => [c[0], c[1], c[2], c[1] + 7],
  cascade: (c) => [c[0] + 7, c[2], c[1], c[0]],  // down from the octave, landing on the root
};

// Fill the theme's rests with a counter-line, the same idea as music.js's `answer()`: a
// second voice that ANSWERS rather than doubles. Sharing the principle rather than the code
// because the orchestral line wants long tones in the gaps, not one note per gap.
function counterLine(theme, spanSteps, chordDegs, minGap) {
  const busy = new Array(spanSteps).fill(false);
  for (const [st, , du] of theme) {
    for (let i = 0; i < Math.max(1, Math.ceil(du * 0.7)); i++) {
      const k = st + i; if (k >= 0 && k < spanSteps) busy[k] = true;
    }
  }
  const out = [];
  let i = 0, n = 0;
  while (i < spanSteps) {
    if (busy[i]) { i++; continue; }
    let j = i; while (j < spanSteps && !busy[j]) j++;
    if (j - i >= minGap) { out.push([i, chordDegs[n % chordDegs.length], j - i]); n++; }
    i = j;
  }
  return out;
}

// ---------------------------------------------------------------------------
// makeArc — render a movement list into one flat note list with the exact shape music.js's
// engine already consumes ({ bpm, beats, spb, stepDur, totalSteps, notes[] … }), plus
// `orchestral: true` so scheduleStep delegates, `arc` (the movement timings, for the render
// report) and `rebuild` (a fresh seeded variant, so the engine can make the next play
// differ without the score being regenerated at module scope).
// ---------------------------------------------------------------------------
export function makeArc(spec, seed) {
  const {
    id, name, root, scale, bpm, beats, spb, prog, chordBars, motif, motifBars, movements,
  } = spec;
  const S = SCALES[scale];
  const sd = seed === undefined ? (Math.random() * 1e9) | 0 : seed >>> 0;
  const rnd = rngFor(sd);
  const barSteps = beats * spb;
  const stepDur = 60 / bpm / spb;
  // A sustained note is written to END early enough that its release has finished before the
  // next chord speaks. Held to the bar line instead, every chord change had two chords'
  // worth of string sections alive at once — the whole overrun of the oscillator budget, and
  // a muddier chord change than a section that breathes between them.
  // +0.25 s covers the extra margin each voice keeps its oscillators alive past its own
  // release (see voiceLifeSec) — without it a note "ends" a hair after the next chord starts
  // and the whole section counts double.
  const relSteps = (inst) => Math.ceil(
    ((STRING_REGS[inst] ? STRING_REGS[inst].rel : (inst === 'choir' ? 1.1 : 0.42)) + 0.25) / stepDur);
  const sustain = (inst, len) => Math.max(spb, len - relSteps(inst));
  const totalBars = movements.reduce((a, m) => a + m.bars, 0);
  const totalSteps = totalBars * barSteps;
  const motifSteps = motifBars * barSteps;
  const notes = [];
  // Which of the motif's notes the brass doubles: its LONGEST THIRD, measured from the motif
  // itself rather than fixed at "one beat". A fixed beat threshold silently silenced the
  // Ascent's entire brass section — its motif is written in short compound-meter values, and
  // the one note long enough to qualify was the one the ornament splits in two. A percentile
  // adapts to any motif; 0.7 rather than the middle because a brass section doubles a
  // melody's BONES — the notes it would still be recognisable from — and doubling its
  // passing notes is both wrong (a horn section cannot articulate them cleanly) and three
  // oscillators each at precisely the fullest bar of the piece.
  const durs = motif.map((m) => m[2]).sort((a, b) => a - b);
  const doubleMin = Math.max(2, durs[Math.floor(durs.length * 0.7)]);

  // Seeded, per-play choices. These are the "two plays differ" levers, and each one is a
  // musical decision a human arranger makes fresh every take rather than a random jitter:
  const arpShape = pick(rnd, Object.keys(ARP_SHAPES));
  const ornament = rnd() < 0.6;              // a passing note before the motif's peak
  const altCarrier = rnd() < 0.5;            // the build movement's theme goes to the other voice
  const padInv = Math.floor(rnd() * 3);      // which inversion the sustained chord sits in
  const choirLift = rnd() < 0.45 ? 24 : 12;
  const timpFig = pick(rnd, ['plain', 'double', 'pickup']);

  // `jit` is the note's own seed for the small randomness its VOICE uses when it is
  // scheduled — the drift of each saw in a string section, the detune of each choir voice.
  // Drawn here, from the piece's seed, rather than from Math.random at schedule time, so a
  // take is reproducible: same seed, same WAV, every time.
  const push = (inst, step, midi, dur, vel, extra) => {
    if (step < 0 || step >= totalSteps || dur <= 0) return;
    notes.push({
      inst, step, midi: midi == null ? null : fit(inst, midi), dur, vel: Math.min(1, vel),
      jit: (rnd() * 4294967296) >>> 0, ...extra,
    });
  };

  // The motif, ornamented and transposed. `shift` is a scale-degree transposition (the
  // Ascent's rising sequence) and `oct` an octave one.
  function statement(shift, oct) {
    let line = motif.map(([st, d, du]) => [st, d + shift, du]);
    if (ornament && line.length > 2) {
      // a passing note a step below the highest written degree, just before it — the single
      // most idiomatic thing a player adds to a familiar tune on the third time round
      let hi = 0;
      for (let k = 1; k < line.length; k++) if (line[k][1] > line[hi][1]) hi = k;
      const [st, d, du] = line[hi];
      if (du >= 4 && st > 0) line = [...line.slice(0, hi), [st, d - 1, 2], [st + 2, d, du - 2], ...line.slice(hi + 1)];
    }
    return line.map(([st, d, du]) => [st, d + oct * S.length, du]);
  }

  let bar = 0;
  const arc = [];
  // THE HARMONY TABLE — one entry per bar, produced by the same `triad()` + `degToMidi()`
  // the notes come from, so it describes the chord that is actually sounding rather than
  // restating the spec. Two things read it: music.js layers the main theme's kit and bass
  // off it (a bass line has to know the bar's root), and test/music.mjs measures what
  // fraction of the piece is a MAJOR triad — the "light and happy" contract.
  const harmony = [];
  const statements = [];
  movements.forEach((mv) => {
    const m0 = bar;
    const start = bar * barSteps;
    arc.push({
      tag: mv.tag, bar: m0, bars: mv.bars, atSec: +(start * stepDur).toFixed(1), dyn: mv.dyn,
      // hints for music.js's kit/bass layer — see layerRhythmSection there
      kit: mv.kit || null, bassFig: mv.bass || null,
    });
    const dyn = mv.dyn;
    const theme = mv.theme === 'alt' ? (altCarrier ? 'wood' : 'violin') : mv.theme;
    const seq = mv.seq || [0];
    // KEY. `tonicShift` moves the progression inside the mode (the Descent's relative-major
    // uplift); `keyShift` moves the KEY ITSELF by semitones, which is a real modulation and
    // the thing the main theme's B section does. Written separately because they sound
    // different: one brightens within a key, the other leaves it.
    const kroot = root + (mv.keyShift || 0);

    for (let b = 0; b < mv.bars; b++, bar++) {
      const off = (m0 + b) * barSteps;
      // Brower's contrast rule, made structural: a movement can open on a bar of REST, so
      // the thing after the silence lands harder than its own dynamic marking.
      if (mv.restFirstBar && b === 0) { harmony.push(null); continue; }
      const slot = Math.floor((m0 + b) / chordBars);
      const rootDeg = prog[slot % prog.length] + (mv.tonicShift || 0);
      const ch = triad(rootDeg, !!mv.seventh);
      const chordOpen = (m0 + b) % chordBars === 0;
      const chordLen = chordBars * barSteps;
      harmony.push({
        bar: m0 + b, deg: rootDeg, root: degToMidi(kroot, S, rootDeg),
        pcs: [...new Set(triad(rootDeg).map((d) => degToMidi(kroot, S, d) % 12))],
        quality: triadQuality(kroot, S, rootDeg),
      });

      // --- sustained harmony (the bed every other line sits on) ---------------------
      if (chordOpen && mv.pad) {
        mv.pad.forEach((sec, k) => {
          // split the chord across the sections rather than doubling it: two voices per
          // section keeps the oscillator budget under MAX_OSC at the climax
          const a = ch[(k + padInv) % ch.length];
          const c = ch[(k + padInv + 2) % ch.length];
          push(sec, off, degToMidi(kroot, S, a), sustain(sec, chordLen), 0.52 * dyn);
          // `thick` divides only the LOWEST pad section, which is how a real string climax is
          // scored (cellos divisi under a single viola line) and half the oscillators of
          // dividing every section.
          if (mv.thick && k === mv.pad.length - 1) push(sec, off, degToMidi(kroot, S, c), sustain(sec, chordLen), 0.40 * dyn);
        });
      }
      // --- pedal: the root, one long note, holding the floor -------------------------
      if (chordOpen && mv.pedal) push(mv.pedal, off, degToMidi(kroot, S, rootDeg - 7), sustain(mv.pedal, chordLen), 0.60 * dyn);

      // --- the theme, every motifBars bars, in this slot's sequence step ---------------
      // Counted from the MOVEMENT's own start, not from the top of the piece. For the three
      // arcs this is the same number — every one of their movements begins on a multiple of
      // motifBars — but the main theme opens on a 4-bar intro under an 8-bar hook, and
      // counting globally started its hook four bars into the A section and then ran it
      // across the modulation into B.
      if (theme && b % motifBars === 0) {
        const shift = seq[Math.floor((m0 + b) / motifBars) % seq.length];
        statements.push({ bar: m0 + b, inst: theme, level: shift + (mv.oct || 0) * S.length, keyShift: mv.keyShift || 0 });
        const stmt = statement(shift, mv.oct || 0);
        for (const [st, d, du] of stmt) {
          push(theme, off + st, degToMidi(kroot, S, d), du, 0.72 * dyn);
          // the climax doubles the theme in brass an octave down — the "theme in full". Only
          // the LONG notes: a brass section doubles a melody's bones, never its ornaments,
          // and doubling every passing note is both wrong and three oscillators each.
          if (mv.double && du >= doubleMin) push(mv.double, off + st, degToMidi(kroot, S, d) - 12, du, 0.62 * dyn);
        }
        if (mv.counter) {
          for (const [st, d, du] of counterLine(stmt, motifSteps, ch, Math.max(2, spb))) {
            push(mv.counter, off + st, degToMidi(kroot, S, d), Math.min(du, spb * 3), 0.40 * dyn);
          }
        }
      }

      // --- harp: one arpeggio per bar, shape chosen per play ---------------------------
      // A note is written to last until the next one at most — never longer than a beat.
      // Written a fixed beat long, an arpeggio in a short compound bar had three notes of it
      // sounding at once, which is a blur rather than filigree (and six oscillators at the
      // summit). The voice's own 0.5 s minimum decay keeps the real harp's ring; this only
      // stops the SCORE from asking for more of it than the bar has room for.
      // ...and it yields to a RUN-OUT: the run already owns the movement's last bar, and
      // stacking an arpeggio under it was worth 4 oscillators at the exact bar where the
      // reprise is at its fullest (measured: it was the piece's peak).
      if (mv.arp && !(mv.runOut && b === mv.bars - 1)) {
        const shape = ARP_SHAPES[arpShape](ch);
        const n = shape.length;
        const span = Math.max(2, Math.min(spb, Math.round(barSteps / n)));
        for (let k = 0; k < n; k++) {
          push('harp', off + Math.round(k * barSteps / n), degToMidi(kroot, S, shape[k]) + 12, span, 0.42 * dyn);
        }
      }

      // --- timpani ---------------------------------------------------------------------
      if (mv.timp === 'heart') {
        // two hits a bar, the second close behind the first: a heartbeat, not a pulse
        push('timp', off, degToMidi(kroot, S, rootDeg) - 24, spb, 0.68 * dyn);
        push('timp', off + Math.round(spb * 0.9), degToMidi(kroot, S, rootDeg) - 24, spb, 0.34 * dyn);
      } else if (mv.timp === 'pulse') {
        push('timp', off, degToMidi(kroot, S, rootDeg) - 24, spb, 0.55 * dyn);
        // the per-play figure: 'plain' is the bare pulse this always was; 'double' answers it
        // on the second half of the bar; 'pickup' leans into the NEXT bar off the last beat.
        if (timpFig === 'double') push('timp', off + Math.round(barSteps / 2), degToMidi(kroot, S, rootDeg) - 24, spb, 0.30 * dyn);
        if (timpFig === 'pickup') push('timp', off + barSteps - spb, degToMidi(kroot, S, rootDeg - 4) - 24, spb, 0.26 * dyn);
      } else if (mv.timp === 'accent' && chordOpen) {
        push('timp', off, degToMidi(kroot, S, rootDeg) - 24, spb * 2, 0.80 * dyn);
        if (timpFig === 'double') push('timp', off + Math.round(barSteps / 2), degToMidi(kroot, S, rootDeg) - 24, spb, 0.34 * dyn);
        if (timpFig === 'pickup') push('timp', off + barSteps - spb, degToMidi(kroot, S, rootDeg - 4) - 24, spb, 0.30 * dyn);
      } else if (mv.timp === 'roll') {
        for (let k = 0; k < beats; k++) push('timp', off + k * spb, degToMidi(kroot, S, rootDeg) - 24, spb, (k === 0 ? 0.72 : 0.30) * dyn);
      }

      // --- OFFBEAT PIZZICATO: the engine room of an up-tempo piece --------------------
      // Chord tones plucked on every offbeat 8th. The downbeats belong to the kick and the
      // bass; this fills the half-beat between them, which is what makes a 156 bpm bar feel
      // like it is running rather than merely counted. One note per offbeat, cycling the
      // triad, so it is a texture and never a second melody.
      if (mv.pizz) {
        const half = Math.max(1, Math.round(spb / 2));
        let k = 0;
        for (let st = half; st < barSteps; st += spb, k++) {
          push('pizz', off + st, degToMidi(kroot, S, ch[k % ch.length]) + 12, Math.max(2, half), 0.46 * dyn);
        }
      }

      // --- BRASS STABS: short chords on the back half of beats 2 and 4 ------------------
      // The other half of the offbeat feel, an octave down and with weight behind it. Two
      // stabs a bar, not four: a stab on every offbeat is a rhythm section, a stab on the
      // ones that answer the snare is a horn line.
      // Two tones per stab, not the whole triad: the pad below is already spelling the
      // chord, a brass section costs three oscillators a note, and root-and-third is what a
      // horn stab is anyway.
      if (mv.stab && beats >= 4) {
        const half = Math.max(1, Math.round(spb / 2));
        for (const beat of [1, 3]) {
          for (const d of [ch[0], ch[1]]) {
            push(mv.stab, off + beat * spb + half, degToMidi(kroot, S, d), Math.max(2, half + 1), 0.42 * dyn);
          }
        }
      }

      // --- the sqwirl choir: sustained chord tones only, never a moving line -----------
      // `choirTail` holds the choir back to the LAST TWO BARS of each statement of the
      // hook, which is the one place a wordless choir belongs in an up-tempo piece: it
      // arrives as the phrase lands and is gone before the next one starts.
      const inTail = !mv.choirTail || (b % motifBars) >= motifBars - 2;
      const choirOpen = mv.choirTail ? ((b % motifBars) === motifBars - 2) : chordOpen;
      if (choirOpen && inTail && mv.choir) {
        const len = mv.choirTail ? barSteps * 2 : chordLen;
        // A tail choir sings ONE tone, not two. Four detuned voices per note is the single
        // most expensive thing in the palette, and the tail lands in the fullest bars of
        // the piece; measured, the second tone was 4 of the 5 oscillators the main theme
        // was over budget by. A held root under a brass-doubled hook is a texture either way.
        const tones = mv.choirTail ? [ch[0]] : [ch[0], ch[2]];
        tones.forEach((d, k) => {
          push('choir', off, degToMidi(kroot, S, d) + choirLift, sustain('choir', len), (0.62 - k * 0.14) * dyn, { vowel: mv.choir });
        });
      }
    }

    // --- a harp/chime RUN INTO the next movement --------------------------------------
    // A rising run over the last bar of this movement, landing on the downbeat of the next
    // one. Sections that simply abut sound like an edit; a run makes the seam an arrival.
    if (mv.runOut) {
      const at = bar * barSteps - barSteps;
      const rise = [0, 2, 4, 7, 9, 11, 14];
      const n = Math.min(rise.length, Math.max(4, beats * 2));
      const kOut = root + (mv.keyShift || 0);
      for (let k = 0; k < n; k++) {
        push('harp', at + Math.round(k * barSteps / n), degToMidi(kOut, S, rise[k]) + 12,
          Math.max(2, Math.round(barSteps / n)), (0.30 + 0.22 * (k / n)) * dyn);
      }
    }

    // --- a cymbal swell into whatever comes next -------------------------------------
    if (mv.swell) {
      const at = bar * barSteps - Math.round(barSteps * 1.2);
      push('cym', at, null, Math.round(barSteps * 1.2), 0.7 * dyn);
    }
  });

  const instruments = [...new Set(notes.map((n) => n.inst))];
  const meter = spb % 3 === 0 ? `${beats * 3}/8` : `${beats}/4`;
  const piece = {
    id, name, orchestral: true, seed: sd,
    bpm, beats, spb, swing: 0, meter,
    bars: totalBars, sections: movements.length,
    form: movements.map((m) => m.tag),
    arc, scale, root,
    variant: { arpShape, ornament, altCarrier, padInv, choirLift, timpFig },
    harmony, statements, motifBars,
    totalSteps, stepDur, instruments,
    notes: notes.sort((a, b) => a.step - b.step),
  };
  piece.rebuild = () => makeArc(spec, (Math.random() * 1e9) | 0);
  return piece;
}

// ---------------------------------------------------------------------------
// (a) THE GREAT DREY — home, warm, hopeful, the "main title" feel.
// D major in 7/4, which is the 2004 WoW main title's own meter and the one structural
// borrowing here: 7 beats is a bar you can't march to, so a hearth theme in it reads as
// broad and slightly mythic rather than as a jingle. 92 bpm makes a bar 4.57 s.
// Motif — the SQWIRL LEITMOTIF in its plain form: rise 0 → 2 → 4, sit on 4, fall home.
// `seq` [0, 0, 2] states it, states it again, then answers it a third higher: the hearth
// tune is meant to feel familiar, so it repeats — but never three times unchanged.
// ---------------------------------------------------------------------------
const DREY_SPEC = {
  id: 'drey-orchestral',
  name: 'The Great Drey',
  root: 62, scale: 'major', bpm: 92, beats: 7, spb: 4,
  chordBars: 1, motifBars: 2,
  //     I    vi   IV   V    I    vi   ii   V
  prog: [0,   5,   3,   4,   0,   5,   1,   4],
  motif: [
    [0, 0, 8], [8, 2, 6], [14, 4, 12], [26, 2, 2],
    [28, 4, 6], [34, 5, 6], [40, 4, 8], [48, 2, 4], [52, 0, 4],
  ],
  movements: [
    // sparse, one voice breathing — a cello and the floor under it
    { tag: 'intro',   bars: 6, dyn: 0.50, theme: 'cello', pedal: 'dbass', timp: 'none', seq: [0, 0, 2] },
    // layers add: the string sections open, the harp starts moving, the choir enters UNDER
    { tag: 'build',   bars: 8, dyn: 0.72, theme: 'alt', pad: ['viola', 'cello'], pedal: 'dbass', arp: true, choir: 'oo', seq: [0, 0, 2] },
    // the lift: a counter-line answers the theme, the timpani marks the bars, a swell out
    { tag: 'lift',    bars: 6, dyn: 0.86, theme: 'violin', counter: 'viola', pad: ['viola', 'cello'], pedal: 'dbass', arp: true, choir: 'oo', timp: 'pulse', swell: true, seq: [0, 0, 2] },
    // climax: the theme in full, doubled an octave down in brass, timpani accents, choir open
    { tag: 'climax',  bars: 8, dyn: 1.00, theme: 'violin', double: 'brass', counter: 'viola', pad: ['viola', 'cello'], pedal: 'dbass', arp: true, choir: 'ah', timp: 'accent', thick: true, seventh: true, seq: [0, 0, 2] },
    // the down-trend: strings alone, everything else gone, the choir left ringing
    { tag: 'release', bars: 6, dyn: 0.58, theme: 'violin', pad: ['viola', 'cello'], pedal: 'dbass', choir: 'oo', seq: [0, 0, 2] },
    // coda: back to the cello and the floor — bar-for-bar the intro's instrumentation, so
    // the loop point is inaudible ("the ear does not blink")
    { tag: 'coda',    bars: 4, dyn: 0.42, theme: 'cello', pedal: 'dbass', seq: [0, 0, 2] },
  ],
};

export const ORCH_SPECS = { 'drey-orchestral': DREY_SPEC };

export function buildOrchPiece(id, seed) {
  const spec = ORCH_SPECS[id];
  if (!spec) return null;
  return makeArc(spec, seed);
}
export const ORCH_IDS = Object.keys(ORCH_SPECS);
// A fixed-seed instance of each, built at load: this is what the test measures and what the
// renderer writes, so the numbers in the report describe a specific, reproducible take.
export const ORCH_PIECES = ORCH_IDS.map((id) => buildOrchPiece(id, 0x5157524C)); // 'SQWR'
