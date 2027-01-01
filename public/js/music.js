
import { getAudioNodes, isMuted, getAudioState } from './audio.js';
// The ORCHESTRAL palette (public/js/orchestra.js) — string sections, brass, woodwind, harp,
// timpani and the sqwirl choir. One piece of it plays now: The Great Drey, the towns' guest.
import { setOrchestraContext, scheduleOrchNote, ORCH_PIECES, buildOrchPiece, ORCH_IDS } from './orchestra.js';
// The SONGBOOK (public/js/songbook.js): the builder and voices every other piece plays through.
import { setSongbookContext, scheduleSongNote, buildSong, SONG_SPECS, SONG_IDS } from './songbook.js';
import { FAMILY_SONG_SPECS, SURFACE_LEAD_SPEC, DANGER_SONG_SPECS } from './songbook-families.js';
import {
  LATER_FAMILY_SPECS, LATER_LEAD_SPECS, DEPTHS_SPECS, CLIMB_SPECS, GUEST_SPECS, LATER_DANGER_SPECS,
} from './songbook-later.js';

// Every piece is built ONCE at load with a fixed seed, so piecesForZone is a cheap lookup and two
// calls for one zone hand back the same objects (the engine memoizes a step index on a piece).
// Per-play variation still happens: startPiece calls the piece's own rebuild(), which re-seeds it.
const SONG_SEED = 0x5157524C; // 'SQWR'
const build = (spec) => buildSong(spec, SONG_SEED);

export const FAMILY_SPECS = { ...FAMILY_SONG_SPECS, ...LATER_FAMILY_SPECS };
export const FAMILIES = Object.fromEntries(Object.entries(FAMILY_SPECS).map(([fam, specs]) => [fam, specs.map(build)]));

export const KITS = Object.fromEntries(Object.entries(FAMILIES).map(([fam, pieces]) => [fam,
  [...new Set(pieces.flatMap((p) => p.notes.filter((n) => n.inst === 'perc').map((n) => n.kind)))].sort()]));

// Every ZONE_DEFS zone must appear here (the test asserts it) so a new zone can't silently ship
// without a soundtrack.
export const ZONE_MOODS = {
  drey: 'cozy', oakheart: 'cozy', roost: 'cozy',
  boughmarket: 'cozy', // SECOND TOWN P1: the master-crafting hub — a warm, alive town like the Drey
  // P13-2 WP-3E: town three is COZY too, and deliberately not a new family. The Hold is a hearth
  // one door below the climb, and its neighbour going up (elderwood1) is the WORLD TREE's — so the
  // soundtrack still changes the moment you leave town.
  summithold: 'cozy',

  meadow: 'pastoral', glade: 'pastoral', firsthollow: 'pastoral',
  canopy: 'grove', bramblewood: 'grove',
  cellar: 'dungeon', warren: 'dungeon',
  roots: 'deeproots', hollowdeep: 'deeproots',
  rotheart: 'corrupted', sunlessroot: 'corrupted',
  elderwood1: 'worldtree', elderwood2: 'underbough', elderwood3: 'worldtree',
  elderwood4: 'airy', elderwood5: 'dawn',
  // The Stonebough Spur (E9): all three mineral zones share the one STONECOLD family — cold stone,
  // wind and desolation, the texture inversion of the tree's warmth.
  stonebough: 'stonecold', scarp: 'stonecold', aerie: 'stonecold',
  // ACT IV — THE SHADE. The same STONECOLD family, and reusing it is the point rather than a
  // saving: the Shade is the far side of the same mountain the Spur climbs, and giving it a fourth
  // family would say "somewhere else" when the whole design says "the other face of here".
  shadegate: 'stonecold', coldmarrow: 'stonecold', watchthrone: 'stonecold',
};

// ---------------------------------------------------------------------------
// THE ENDLESS DEPTHS AND THE ENDLESS CLIMB. Each has two pieces of its own, and each changes with
// every stratum (the Depths: Root, Fungal, Crystal, Ember, The Dark Below) and every reach (the
// Climb: Leafwake, the Windward, the Cloudline, the Frostbough, the Empty Above), five landings or
// boughs to a band (shared/dungeon.js depthsBand / climbBand, re-derived by the test):
//   DEPTHS   band b plays DOWN min(b, 3) semitones and 2% quicker a band, a frame drum's pickup
//            leads into every bar from the Fungal Strata, and a soft kick marks the beat (a
//            heartbeat) from the Ember: lower, heavier and more urgent the deeper you go;
//   CLIMB    band b plays UP min(b, 4) semitones and 3% quicker a band, and a shaker joins the
//            off-beats from the Cloudline: higher, quicker and brighter the higher you go.
// Both cap at the last named band, so an endless run settles rather than sirens. A band's copy is
// its own piece (id `<piece>@<band>`), so crossing into a new stratum brings its music in with an
// arrival, while moving between landings of one stratum carries the music on (TRANSITIONS).
// ---------------------------------------------------------------------------
export const BAND_SIZE = 5;
export const BAND_CAP = 4; // the fifth named band, The Dark Below / The Empty Above
// Re-derived from shared/dungeon.js by test/music.mjs (this module stays importable without the
// server-side tree, as ambient.js's depthsRecipe does).
export function bandOf(n) { return Math.min(BAND_CAP, Math.max(0, Math.floor((Number(n) - 1) / BAND_SIZE))); }
export const DEPTHS_SHIFT = (b) => -Math.min(b, 3); // the bass sits at A1 (pizzbass's floor) by -3
export const CLIMB_SHIFT = (b) => Math.min(b, 4);
const DEPTHS_TEMPO = 0.02, CLIMB_TEMPO = 0.03;

// A key's name moved by `semi` semitones ('F minor', -3 -> 'D minor').
const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KEY_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function moveKey(key, semi) {
  const m = /^([A-G])(#|b)?(.*)$/.exec(key || '');
  if (!m) return key;
  const pc = (KEY_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + semi + 120) % 12;
  return `${KEY_NAMES[pc]}${m[3]}`;
}
// Move a built piece by `semi` semitones: every pitched note, and the harmony with it (so the
// harmony lint still reads the right chord under the tune). A fresh object; the base is not touched.
function transposeSong(piece, semi) {
  if (!semi) return piece;
  const mv = (c) => ({ ...c, root: (c.root + semi + 120) % 12, bass: (c.bass + semi + 120) % 12, tones: c.tones.map((t) => (t + semi + 120) % 12) });
  return {
    ...piece,
    key: moveKey(piece.key, semi),
    notes: piece.notes.map((n) => (n.midi == null ? n : { ...n, midi: n.midi + semi })),
    harmony: piece.harmony.map((bar) => bar.map(mv)),
  };
}
// Add hand-drum hits to a built piece's body (every section but the first and the last, so the
// loop still starts and ends soft): `kind` at `beatsAt` (beat numbers, 0-based) of every bar,
// unless the bar already has a hit of that kind there.
function addDrums(piece, kind, beatsAt, vel) {
  const barSteps = piece.beats * piece.spb;
  const add = [];
  for (const a of piece.arc.slice(1, -1)) {
    for (let b = a.bar; b < a.bar + a.bars; b++) {
      for (const beat of beatsAt) {
        const step = b * barSteps + Math.round(beat * piece.spb);
        if (piece.notes.some((n) => n.inst === 'perc' && n.kind === kind && n.step === step)) continue;
        add.push({ inst: 'perc', role: 'perc', step, midi: null, kind, dur: 1, vel: vel * a.dyn, off: 0 });
      }
    }
  }
  return { ...piece, notes: [...piece.notes, ...add].sort((x, y) => x.step - y.step || (x.off - y.off)) };
}
// One band's copy of a Depths or Climb piece, built from `seed`. Its rebuild() re-seeds the base and
// re-applies the band, so every play is a fresh take of that band's arrangement.
function bandPiece(spec, band, dir, seed = SONG_SEED) {
  const quick = 1 + band * (dir < 0 ? DEPTHS_TEMPO : CLIMB_TEMPO);
  let p = buildSong({ ...spec, bpm: Math.round(spec.bpm * quick) }, seed);
  p = transposeSong(p, dir < 0 ? DEPTHS_SHIFT(band) : CLIMB_SHIFT(band));
  // the Depths: a frame drum's pickup into every bar (its last eighth) from the Fungal Strata, and a
  // soft kick, a heartbeat under everything, from the Ember: on every beat of a simple meter, on the
  // one of a slow compound bar (whose dotted beats are already long)
  const compound = p.spb % 3 === 0;
  if (dir < 0 && band >= 1) p = addDrums(p, 'drum', [p.beats - (compound ? 1 / 3 : 0.5)], 0.6);
  if (dir < 0 && band >= 3) p = addDrums(p, 'kick', compound ? [0] : [...Array(p.beats).keys()], 0.7);
  if (dir > 0 && band >= 2) p = addDrums(p, 'shaker', [...Array(p.beats).keys()].map((b) => b + (compound ? 2 / 3 : 0.5)), 0.5);
  const out = { ...p, id: `${spec.id}@${band}`, band, baseId: spec.id };
  delete out._byStep;
  out.rebuild = () => bandPiece(spec, band, dir, (Math.random() * 1e9) | 0);
  return out;
}
const DEPTHS_BANDS = Array.from({ length: BAND_CAP + 1 }, (_, b) => DEPTHS_SPECS.map((s) => bandPiece(s, b, -1)));
const CLIMB_BANDS = Array.from({ length: BAND_CAP + 1 }, (_, b) => CLIMB_SPECS.map((s) => bandPiece(s, b, +1)));
// Any band copy by its id ('depths-deeper@3'), from a given seed: for the tests and the renderer.
export function buildBandPiece(id, seed = SONG_SEED) {
  const [base, b] = String(id).split('@');
  const band = Math.min(BAND_CAP, Math.max(0, Number(b) | 0));
  const d = DEPTHS_SPECS.find((s) => s.id === base), c = CLIMB_SPECS.find((s) => s.id === base);
  return d ? bandPiece(d, band, -1, seed) : c ? bandPiece(c, band, +1, seed) : null;
}
// The Depths' pieces for landing N, and the Climb's for bough N.
export function depthsPieces(landing) { return DEPTHS_BANDS[bandOf(Math.max(1, landing | 0))]; }
export function climbPieces(bough) { return CLIMB_BANDS[bandOf(Math.max(1, bough | 0))]; }

const ORCH_BY_ID = Object.fromEntries(ORCH_IDS.map((id) => [id, buildOrchPiece(id, SONG_SEED)]));
const GUEST_PIECES = Object.fromEntries(Object.values(GUEST_SPECS).map((spec) => [spec.id, build(spec)]));
export const GUEST_BY_ID = { ...ORCH_BY_ID, ...GUEST_PIECES };
const DEEP_GUEST = GUEST_SPECS.deep.id, HIGH_GUEST = GUEST_SPECS.high.id;
export const ZONE_GUEST = {
  drey: 'drey-orchestral', boughmarket: 'drey-orchestral', summithold: 'drey-orchestral',
  oakheart: 'drey-orchestral', roost: 'drey-orchestral', glade: 'drey-orchestral',
  hollowdeep: DEEP_GUEST, rotheart: DEEP_GUEST, sunlessroot: DEEP_GUEST,
  elderwood1: HIGH_GUEST, elderwood2: HIGH_GUEST, elderwood3: HIGH_GUEST, elderwood4: HIGH_GUEST, elderwood5: HIGH_GUEST,
  stonebough: HIGH_GUEST, scarp: HIGH_GUEST, aerie: HIGH_GUEST,
  shadegate: HIGH_GUEST, coldmarrow: HIGH_GUEST, watchthrone: HIGH_GUEST,
};
// The Endless Depths take the guest of the deep zones they drop out of, the Endless Climb the guest
// of the ascent it steps off the top of.
export const DEPTHS_GUEST = DEEP_GUEST;
export const CLIMB_GUEST = HIGH_GUEST;
// ...and in a band's rotation the guest is that band's own copy (the same music, `<guest>@<band>`),
// so crossing into a new stratum or reach brings the new band in even while the guest is playing.
// (Shared across bands, the guest carried on through every crossing: a descent that met The Long
// Way Down in the Crystal Strata heard it, calm, all the way into the Dark Below.)
function bandGuest(guest, band) {
  const tag = (p) => Object.assign(p, { id: `${guest.id}@${band}`, band, baseId: guest.id });
  const copy = tag({ ...guest });
  copy.rebuild = () => tag(guest.rebuild());
  return copy;
}
const DEPTHS_GUESTS = DEPTHS_BANDS.map((_, b) => bandGuest(GUEST_BY_ID[DEPTHS_GUEST], b));
const CLIMB_GUESTS = CLIMB_BANDS.map((_, b) => bandGuest(GUEST_BY_ID[CLIMB_GUEST], b));

export const TITLE_ZONE = 'title';
export const MAIN_THEME_ID = 'main-theme';
export const SONG_BY_ID = Object.fromEntries(SONG_IDS.map((id) => [id, build(SONG_SPECS[id])]));
export const MAIN_THEME = SONG_BY_ID[MAIN_THEME_ID];
export const SONG_ZONES = {
  [TITLE_ZONE]: ['main-theme'],
  firsthollow: ['first-hollow', 'main-theme'],
  drey: ['drey'],
};
export const SURFACE_LEAD = build(SURFACE_LEAD_SPEC);
export const SURFACE_ZONES = ['meadow', 'bramblewood'];
const LATER_LEADS = Object.fromEntries(Object.entries(LATER_LEAD_SPECS).map(([zone, spec]) => [zone, build(spec)]));
export const ZONE_LEADS = { ...Object.fromEntries(SURFACE_ZONES.map((z) => [z, SURFACE_LEAD])), ...LATER_LEADS };

const DANGER_SPECS = [...DANGER_SONG_SPECS, LATER_DANGER_SPECS.deep, LATER_DANGER_SPECS.high];
export const DANGER_PIECES = DANGER_SPECS.map(build);
const DANGER_BY_REGION = {
  surface: DANGER_PIECES[0],
  deep: DANGER_PIECES.find((p) => p.id === LATER_DANGER_SPECS.deep.id),
  high: DANGER_PIECES.find((p) => p.id === LATER_DANGER_SPECS.high.id),
};
const DEEP_MOODS = new Set(['deeproots', 'corrupted', 'depths']);
const HIGH_MOODS = new Set(['worldtree', 'underbough', 'airy', 'dawn', 'stonecold', 'climb']);
export function bossRegionFor(zoneId) {
  const mood = moodForZone(zoneId);
  return DEEP_MOODS.has(mood) ? 'deep' : HIGH_MOODS.has(mood) ? 'high' : 'surface';
}
export function dangerPieceFor(zoneId) { return DANGER_BY_REGION[bossRegionFor(zoneId)]; }

// ---------------------------------------------------------------------------
// EVERY SONGBOOK PIECE BY ID (a band copy by its base piece), one instance each, so previewPiece
// and the render scripts can ask for any of them, and test/music.mjs holds every one to the rules.
// ---------------------------------------------------------------------------
export const SONGBOOK_SPECS = Object.fromEntries([
  ...Object.values(SONG_SPECS), ...Object.values(FAMILY_SPECS).flat(), SURFACE_LEAD_SPEC,
  ...Object.values(LATER_LEAD_SPECS), ...DEPTHS_SPECS, ...CLIMB_SPECS, ...Object.values(GUEST_SPECS), ...DANGER_SPECS,
].map((spec) => [spec.id, spec]));
export const SONGBOOK_PIECES = Object.fromEntries([
  ...Object.values(SONG_BY_ID), ...Object.values(FAMILIES).flat(), SURFACE_LEAD, ...Object.values(LATER_LEADS),
  ...DEPTHS_BANDS[0], ...CLIMB_BANDS[0], ...Object.values(GUEST_PIECES), ...DANGER_PIECES,
].map((p) => [p.baseId || p.id, p]));
// Every band copy of the Depths and the Climb, for the tests and the renderer.
export const BAND_PIECES = [...DEPTHS_BANDS.flat(), ...CLIMB_BANDS.flat()];

// Resolve any zone id to its pieces. `depths:<N>` synthesizes by landing and `climb:<N>` by
// bough; named zones hit their family; anything unmapped falls to cozy (never silent-by-bug).
export function moodForZone(zoneId) {
  const id = String(zoneId);
  if (/^depths:/.test(id)) return 'depths';
  if (/^climb:/.test(id)) return 'climb';
  return ZONE_MOODS[id] || 'cozy';
}
export function piecesForZone(zoneId) {
  const id = String(zoneId);
  if (SONG_ZONES[id]) {
    const songs = SONG_ZONES[id].map((sid) => SONG_BY_ID[sid]);
    const guest = ZONE_GUEST[id];
    return guest ? [...songs, GUEST_BY_ID[guest]] : songs;
  }
  const m = /^depths:(\d+)/.exec(id);
  if (m) return [...depthsPieces(parseInt(m[1], 10)), DEPTHS_GUESTS[bandOf(Math.max(1, parseInt(m[1], 10)))]];
  const c = /^climb:(\d+)/.exec(id);
  if (c) return [...climbPieces(parseInt(c[1], 10)), CLIMB_GUESTS[bandOf(Math.max(1, parseInt(c[1], 10)))]];
  const fam = FAMILIES[ZONE_MOODS[id] || 'cozy'];
  const lead = ZONE_LEADS[id];
  const guest = ZONE_GUEST[id];
  return [...(lead ? [lead] : []), ...fam, ...(guest ? [GUEST_BY_ID[guest]] : [])];
}
// Which piece of `piecesForZone(zoneId)` must play FIRST on arrival, or -1 to shuffle freely.
export function leadIndexForZone(zoneId) {
  const id = String(zoneId);
  return (SONG_ZONES[id] || ZONE_LEADS[id]) ? 0 : -1;
}
// The engine's identity for a piece: its id (a band copy's includes its band), else its name.
export const pieceKey = (p) => (p ? p.id || p.name : null);

// ---------------------------------------------------------------------------
// Shuffle with no immediate repeats. Returns a permutation of [0..count) whose FIRST
// element differs from `last` (the piece that just played), so back-to-back cycles never
// replay the same piece. Pure + rng-injectable so the test can exercise it headlessly.
// ---------------------------------------------------------------------------
export function nextOrder(count, last, rand = Math.random) {
  const idx = [...Array(count).keys()];
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  if (count > 1 && idx[0] === last) {
    const k = 1 + Math.floor(rand() * (count - 1));
    [idx[0], idx[k]] = [idx[k], idx[0]];
  }
  return idx;
}

// ===========================================================================
// Engine (browser-only below this line — the score/data above stays headless-safe,
// as do `pumpSteps` and `swingOffset`, which the tests drive directly).
// A single lookahead scheduler drives everything: note timing, piece end, rest, and the
// hop to the next piece, all measured against ctx.currentTime so a throttled background
// tab can't drift. The coarse TICK just tops up the schedule queue.
// ===========================================================================
export const SCHED = {
  TICK_MS: 250,       // scheduler wake interval (throttled to ~1s in background tabs)
  AHEAD: 2.0,         // seconds of notes kept scheduled ahead — > worst-case tick gap
  PIECE_MIN: 60, PIECE_MAX: 120,
  REST_MIN: 12, REST_MAX: 24,
  ARRIVAL_GAP: 1.2,   // from silence (the title, a first zone load), the pause before the first note
  CROSSFADE: 4.0,     // = TRANSITIONS.OUT, kept under its old name for music-render.mjs --intro
  DUCK: 0.82,         // music level during a fight (see BOSS below)
};
const { TICK_MS, AHEAD, PIECE_MIN, PIECE_MAX, REST_MIN, REST_MAX, ARRIVAL_GAP, DUCK } = SCHED;

export const TRANSITIONS = {
  OUT: 4.0,             // the outgoing zone's piece fades to -60 dB
  SILENCE: 1.0,         // after that fade, quiet before the new zone's first note
  IN: 2.5,              // the arriving piece rises from -60 dB to its level
  REVIVE: 2.0,          // a piece you walked back into rises from wherever its fade had reached
  LEAD_COOLDOWN: 1500,  // a zone's opening piece leads again only after 25 minutes (WoW's shortest common intro delay)
  RECENT: 180,          // a piece heard in the last 3 minutes does not open an arrival if another can
  BOSS_ENGAGE: 0.75,    // a HURT boss's bar must stay up this long before the fight's music starts
  BOSS_LINGER: 4.0,     // ...an unhurt (idle) boss's bar this long: you are standing by it
  BOSS_RELEASE: 4.0,    // ...and stay down this long before it ends
  BOSS_ZONE_OUT: 2.0,   // the zone's piece giving way to the fight
  BOSS_GAP: 0.3,        // ...and the beat before the danger piece's first note
  BOSS_IN: 1.5,         // the danger piece rising
  BOSS_SETTLE: 6.0,     // the danger piece settling out once the fight is over
  BOSS_AFTER: 3.0,      // quiet after the fight before the zone's music arrives again
  DEATH_OUT: 3.0,       // the music leaving when you die
  RESPAWN_WAIT: 0.8,    // after a respawn, how long to wait for a zone load before resuming here
  FLOOR: 0.001,         // -60 dB: where a fade ends and a rise begins
};
const T = TRANSITIONS;

let ctx = null, musicBus = null, duckGain = null;
let enabled = getAudioState().musicVol > 0;
let currentZoneId = null;
let player = null;    // the zone's music: { zoneId, pieces, order, state, piece, gain, env, ... }
let outgoing = [];    // players fading out, still scheduling until their fade is done
let fight = null;     // { player } while the danger piece plays
let bossSeenAt = null, bossGoneAt = null; // when the boss bar last came up / went down
let hushed = false, respawnAt = null;     // DEATH: silent while a ghost
const recentAt = new Map();               // piece name -> when it was last heard
const ledAt = new Map();                  // opening piece name -> when it last led
let tickTimer = null;
let ducking = false;

function ensureGraph() {
  const nodes = getAudioNodes();
  ctx = nodes.ctx; musicBus = nodes.musicBus;
  setOrchestraContext(ctx); // one clock in the process: orchestra.js never makes its own
  setSongbookContext(ctx);  // ...and neither does songbook.js
  if (!duckGain) {
    duckGain = ctx.createGain();
    // The duck's timeline starts with an explicit value, so its first ramp has something to ramp
    // FROM in every implementation (and in the offline renderer).
    duckGain.gain.setValueAtTime(1, ctx.currentTime);
    duckGain.connect(musicBus);
  }
}

// Swing: push the ODD subdivisions late by a fraction of a step. Applied to the note's
// sounding time only — never to the scheduler's accumulator — so swing can't drift.
export function swingOffset(piece, localStep) {
  if (!piece.swing || piece.spb % 3 === 0) return 0;
  return (localStep % 2) ? piece.swing * piece.stepDur : 0;
}

function scheduleStep(p, localStep, when) {
  const byStep = stepIndex(p.piece);
  // A SONGBOOK piece: its own voices (songbook.js), the same scheduler, per-piece gain, fades and
  // duck. Each note carries its own swing/grace offset, applied to its sounding time only, so the
  // grid (and pumpSteps' no-drift property) is untouched.
  if (p.piece.songbook) {
    for (const nt of byStep[localStep]) scheduleSongNote(p.gain, nt, when, p.piece.stepDur);
    return;
  }
  // An ORCHESTRAL piece (The Great Drey) uses orchestra.js's palette on the same engine.
  if (p.piece.orchestral) {
    for (const nt of byStep[localStep]) scheduleOrchNote(p.gain, nt, when, nt.dur * p.piece.stepDur);
  }
}
function stepIndex(piece) {
  if (!piece._byStep) {
    const b = Array.from({ length: piece.totalSteps }, () => []);
    for (const nt of piece.notes) b[nt.step].push(nt);
    piece._byStep = b;
  }
  return piece._byStep;
}

// ---------------------------------------------------------------------------
// pumpSteps — the pure core of the lookahead scheduler, extracted so the no-drift
// property is testable headlessly.
//
// `st` carries { stepDur, totalSteps, totalStepsToPlay, stepCounter, nextStepTime }.
// Given the current audio clock, it advances the queue and RETURNS the steps that should
// sound, each with an absolute time. The invariant that matters: the k-th step's time is
// always startTime + k * stepDur regardless of when — or how irregularly — this is
// called. A throttled background tab changes HOW OFTEN we top up, never WHEN a note lands.
// Steps whose time is already past (only reachable after a long suspend) are skipped, not
// re-timed, so the grid's phase survives even that.
// ---------------------------------------------------------------------------
export function pumpSteps(st, now, ahead = AHEAD) {
  const out = [];
  while (st.stepCounter < st.totalStepsToPlay && st.nextStepTime < now + ahead) {
    if (st.nextStepTime >= now - 0.05) out.push({ step: st.stepCounter % st.totalSteps, when: st.nextStepTime });
    st.nextStepTime += st.stepDur;
    st.stepCounter++;
  }
  return out;
}

// --- the player: one piece at a time, with its own gain and its own fade envelope ------------
const levelAt = (p, t) => {
  const e = p.env;
  if (!e) return 0;
  if (t <= e.t0) return e.v0;
  if (t >= e.t1) return e.v1;
  return e.v0 * Math.pow(e.v1 / e.v0, (t - e.t0) / (e.t1 - e.t0));
};
// An exponential ramp (straight in decibels) from wherever the gain is now to `to` over `sec`.
// The level is computed from the envelope the engine wrote, not read back from the param, so it
// is right in every browser (reading .value mid-automation is not) and in the offline renderer.
function rampGain(p, to, sec, now) {
  const from = Math.max(T.FLOOR, levelAt(p, now));
  const target = Math.max(T.FLOOR, to);
  const g = p.gain.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(from, now);
  g.exponentialRampToValueAtTime(target, now + sec);
  p.env = { v0: from, t0: now, v1: target, t1: now + sec };
}
function newPlayer(zoneId, pieces, startAt, fadeIn, extra = {}) {
  return { zoneId, pieces, order: [], orderIdx: 0, lastIdx: -1, first: true, state: 'waiting', restUntil: startAt, fadeIn, piece: null, gain: null, env: null, ...extra };
}
// Retarget a player at another zone's rotation without touching what it is playing.
function retarget(p, zoneId, pieces) {
  p.zoneId = zoneId;
  p.pieces = pieces;
  const cur = p.piece ? pieces.findIndex((x) => pieceKey(x) === pieceKey(p.piece)) : -1;
  p.lastIdx = cur;
  p.order = cur >= 0 ? nextOrder(pieces.length, cur) : [];
  p.orderIdx = 0;
}

// Begin one piece of player `p` at audio time `now`.
function startPiece(p, now, pieceIdx) {
  // A piece that carries `rebuild` regenerates itself with a fresh seed each time it comes
  // round, so two plays of the same orchestral piece differ (a different arpeggio shape, a
  // different theme carrier, a different ornament). The authored score is never mutated —
  // rebuild() returns a new piece — so the module-scope instance stays reproducible.
  const piece = p.pieces[pieceIdx].rebuild ? p.pieces[pieceIdx].rebuild() : p.pieces[pieceIdx];
  const loopDur = piece.totalSteps * piece.stepDur;
  const target = PIECE_MIN + Math.random() * (PIECE_MAX - PIECE_MIN);
  // a fight's piece loops for as long as the fight lasts
  const loops = p.loopForever ? Infinity : Math.max(1, Math.round(target / loopDur));
  p.piece = piece;
  p.stepDur = piece.stepDur;
  p.totalSteps = piece.totalSteps;
  p.stepCounter = 0;
  p.totalStepsToPlay = loops * piece.totalSteps;
  p.nextStepTime = now + 0.12;
  p.endTime = p.nextStepTime + p.totalStepsToPlay * piece.stepDur;
  p.state = 'playing';
  // fresh per-piece gain → duck → music bus, so a zone change can fade just this piece.
  // The gain this replaces is disconnected explicitly. It used to just be dropped, still wired to
  // duckGain, and stayed inaudible only because REST_MIN happens to outlast the longest voice
  // tail in the score — luck, not a contract. test/music.mjs now derives that floor from the score.
  if (p.gain) { try { p.gain.disconnect(); } catch (e) { /* already gone */ } }
  // A piece may carry its own loudness `trim` (songbook-later.js TRIMS and its kin) so the rotation does
  // not lurch when a heavier-scored piece comes round.
  const level = piece.trim || 1;
  const g = ctx.createGain();
  p.gain = g;
  if (p.fadeIn) {
    // an ARRIVAL: the piece rises from -60 dB over its first note's first seconds
    g.gain.setValueAtTime(T.FLOOR, now);
    g.gain.setValueAtTime(T.FLOOR, p.nextStepTime);
    g.gain.exponentialRampToValueAtTime(level, p.nextStepTime + p.fadeIn);
    p.env = { v0: T.FLOOR, t0: p.nextStepTime, v1: level, t1: p.nextStepTime + p.fadeIn };
    p.fadeIn = 0; // only the first piece of an arrival rises; the rotation's next ones begin from rest
  } else {
    g.gain.setValueAtTime(level, now);
    p.env = { v0: level, t0: now, v1: level, t1: now };
  }
  g.connect(duckGain);
}

// The FIRST piece of an arrival: the zone's opening piece if it has one and has not led within
// LEAD_COOLDOWN, else a shuffle that avoids anything heard in the last RECENT seconds.
// The zone's opening piece, if it has one and it is due (it has not led within LEAD_COOLDOWN).
function dueLead(zoneId, pieces, now) {
  const lead = leadIndexForZone(zoneId);
  if (lead < 0 || !pieces[lead]) return -1;
  const at = ledAt.get(pieces[lead].name);
  return at != null && now - at < T.LEAD_COOLDOWN ? -1 : lead;
}
function firstIndex(p, now) {
  const lead = dueLead(p.zoneId, p.pieces, now);
  if (lead >= 0) {
    ledAt.set(p.pieces[lead].name, now);
    return lead;
  }
  const all = p.pieces.map((_, i) => i);
  const heard = (i) => (recentAt.has(p.pieces[i].name) ? recentAt.get(p.pieces[i].name) : -Infinity);
  const fresh = all.filter((i) => !(now - heard(i) < T.RECENT));
  // when everything here was heard lately (a fast descent through the strata), the one heard longest
  // ago, so the piece that just ended does not start again from the top
  const oldest = Math.min(...all.map(heard));
  const pool = fresh.length ? fresh : all.filter((i) => heard(i) === oldest);
  return pool[Math.floor(Math.random() * pool.length) % pool.length];
}
// Pick the next piece in the shuffled order (reshuffling with no immediate repeat when
// the order is exhausted), then start it.
function advancePiece(p, now) {
  let idx;
  if (p.first) {
    idx = firstIndex(p, now);
    p.first = false;
    p.order = nextOrder(p.pieces.length, idx);
    p.orderIdx = 0;
  } else {
    if (p.orderIdx >= p.order.length) {
      p.order = nextOrder(p.pieces.length, p.lastIdx);
      p.orderIdx = 0;
    }
    idx = p.order[p.orderIdx++];
  }
  p.lastIdx = idx;
  startPiece(p, now, idx);
}

// Send a player away: fade it to FLOOR over `sec` (it keeps scheduling notes until then, so it
// fades rather than starves) and keep it in `outgoing` until its last voice has rung out.
// A piece's last notes are scheduled up to AHEAD seconds before it ends, so a player can be 'resting'
// (nothing left to schedule) while its last bars and their tails are still sounding: RING after its
// end. Until then it is still sounding, and leaving it is a fade, not a disconnect (which cut the
// last two seconds of a piece dead when a zone changed just as it ended; found rendering the descent).
const RING = 2.5;
const sounding = (p, now) => !!p && (p.state === 'playing' || (p.state === 'resting' && p.endTime != null && now < p.endTime + RING));
function retire(p, sec, now) {
  if (!p) return;
  if (!sounding(p, now)) { // nothing sounding: nothing to fade
    p.state = 'done';
    if (p.gain) { try { p.gain.disconnect(); } catch (e) { /* already gone */ } }
    return;
  }
  rampGain(p, T.FLOOR, sec, now);
  p.retiring = true;
  p.stopAt = now + sec;
  if (p.state === 'playing') recentAt.set(p.piece.name, now + sec);
  if (!outgoing.includes(p)) outgoing.push(p);
}

// One player's share of a tick: schedule its notes (up to its fade's end if it is retiring), and
// move it on to its rest or its next piece.
function pump(p, now) {
  if (p.state === 'playing') {
    // a retiring player schedules only up to the end of its fade, and consumes nothing beyond it,
    // so a REVIVE picks up exactly where the scheduling stopped
    const ahead = p.stopAt != null ? Math.max(0, Math.min(AHEAD, p.stopAt - now)) : AHEAD;
    for (const s of pumpSteps(p, now, ahead)) scheduleStep(p, s.step, s.when + swingOffset(p.piece, s.step));
    if (p.retiring && now >= p.stopAt) { p.state = 'done'; return; }
    if (p.stepCounter >= p.totalStepsToPlay) {
      if (p.retiring) { p.state = 'done'; return; }
      recentAt.set(p.piece.name, p.endTime);
      p.state = 'resting';
      p.restUntil = p.endTime + (REST_MIN + Math.random() * (REST_MAX - REST_MIN));
    }
  }
  if ((p.state === 'resting' || p.state === 'waiting') && !p.retiring && now >= p.restUntil) advancePiece(p, now);
}

// --- zones --------------------------------------------------------------------------------
// The CONTINUE / REVIVE / ARRIVE rule (see TRANSITIONS).
function changeZone(zoneId, now) {
  const pieces = piecesForZone(zoneId);
  // CONTINUE and REVIVE match a piece by its KEY (pieceKey: its id, which for a Depths or Climb band
  // copy includes the band), so crossing into a new stratum or reach brings that band's music in.
  // RECENT and LEAD ONCE remember a piece by its NAME, the tune itself, whatever band it was in.
  const keys = new Set(pieces.map(pieceKey));
  hushed = false; respawnAt = null; // a zone load means you are up and about
  if (fight) endFight(now, T.OUT, false);
  // CONTINUE: what is playing (or resting between pieces) belongs here too, unless this zone's
  // opening piece is due and is something else (then it arrives, as WoW's zone intro does)
  const lead = dueLead(zoneId, pieces, now);
  const leadOutranks = lead >= 0 && !!(player && player.piece) && pieceKey(player.piece) !== pieceKey(pieces[lead]);
  if (player && player.piece && player.state !== 'waiting' && !leadOutranks && keys.has(pieceKey(player.piece))) {
    retarget(player, zoneId, pieces);
    return;
  }
  // REVIVE: the zone you just left, while its piece is still fading (a pending arrival is dropped)
  const back = outgoing.find((x) => x.state === 'playing' && x.piece && keys.has(pieceKey(x.piece))
    && now < x.stopAt && (lead < 0 || pieceKey(x.piece) === pieceKey(pieces[lead])));
  if (back) {
    outgoing = outgoing.filter((x) => x !== back);
    if (player) retire(player, T.OUT, now);
    back.retiring = false;
    back.stopAt = null;
    rampGain(back, back.piece.trim || 1, T.REVIVE, now);
    retarget(back, zoneId, pieces);
    player = back;
    return;
  }
  // A PENDING arrival (nothing sounding from it yet) simply changes zone, keeping its timer
  if (player && player.state === 'waiting') {
    retarget(player, zoneId, pieces);
    player.first = true;
    return;
  }
  // ARRIVE: fade what is sounding, a breath of quiet, the new zone's piece rising
  const wasSounding = sounding(player, now);
  if (player) retire(player, T.OUT, now);
  const startAt = now + (wasSounding ? T.OUT + T.SILENCE : ARRIVAL_GAP);
  player = newPlayer(zoneId, pieces, startAt, T.IN);
}

// --- BOSS: the danger family's music, for as long as a fight lasts --------------------------
// The region's own boss track (dangerPieceFor, above): the deep places fight to Teeth in the Dark,
// the heights to Talons, everywhere else to Hackles Up.
function startFight(now) {
  const piece = dangerPieceFor(currentZoneId);
  if (!piece) return;
  if (player) { retire(player, T.BOSS_ZONE_OUT, now); player = null; }
  const fp = newPlayer('fight', [piece], now + T.BOSS_GAP, T.BOSS_IN, { loopForever: true });
  fp.first = false; fp.order = [0]; // a fight has one piece, no lead and no shuffle
  fight = { player: fp };
}
function endFight(now, settle, returnMusic) {
  const fp = fight.player;
  fight = null;
  retire(fp, settle, now);
  if (returnMusic && currentZoneId && !hushed) {
    player = newPlayer(currentZoneId, piecesForZone(currentZoneId), now + settle + T.BOSS_AFTER, T.IN);
  }
}
// The boss bar is the fight's only signal on the client (hud.js shows it for an engaged boss
// anywhere in the zone, or an idle one within 18 units, and draws its health in #boss-fill), so it
// is read here, debounced both ways: a hurt boss engages after BOSS_ENGAGE, an idle one only after
// BOSS_LINGER, and the fight ends after BOSS_RELEASE without a bar.
function watchBoss(now) {
  let bar = false, hurt = false;
  try {
    const b = document.getElementById('boss-bar');
    bar = !!(b && b.style.display === 'block');
    const f = bar && document.getElementById('boss-fill');
    hurt = !!(f && parseFloat(f.style.width) < 99.5);
  } catch (e) { /* headless */ }
  if (bar) { bossGoneAt = null; if (bossSeenAt == null) bossSeenAt = now; } else { bossSeenAt = null; if (bossGoneAt == null) bossGoneAt = now; }
  if (!fight && bar && !hushed && now - bossSeenAt >= (hurt ? T.BOSS_ENGAGE : T.BOSS_LINGER)) startFight(now);
  else if (fight && !bar && now - bossGoneAt >= T.BOSS_RELEASE) endFight(now, T.BOSS_SETTLE, true);
  // the duck follows the FIGHT (debounced), not the raw bar
  const want = !!fight;
  if (want !== ducking) { ducking = want; duckGain.gain.setTargetAtTime(want ? DUCK : 1, now, 0.25); }
}

// The lookahead scheduler tick. Everything below is measured against ctx.currentTime,
// so throttled wakes in a background tab only change HOW OFTEN we top up the queue, never
// WHEN a note sounds — no drift, no stutter.
function tick() {
  if (!enabled || !ctx || isMuted()) return;
  // Mobile Safari/Chrome SUSPEND the AudioContext when the tab backgrounds or the phone
  // locks. Bailing without asking for it back left the music dead until the next zone
  // change; ask, and the next tick picks up where it left off (the lookahead grid is
  // absolute, so no note is re-timed by the gap).
  if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { /* not resumable yet */ } return; }
  const now = ctx.currentTime;
  watchBoss(now);
  // DEATH: back from the dead in the same zone (no zone load came): the zone's music returns
  if (hushed && respawnAt != null && now >= respawnAt) {
    hushed = false; respawnAt = null;
    if (!player && !fight && currentZoneId) player = newPlayer(currentZoneId, piecesForZone(currentZoneId), now + T.SILENCE, T.IN);
  }
  if (player) pump(player, now);
  if (fight) pump(fight.player, now);
  for (const p of outgoing) pump(p, now);
  // a retired player leaves once its fade is done and its last voice has rung out
  outgoing = outgoing.filter((p) => {
    if (p.state === 'playing' || now < (p.stopAt ?? 0) + 2.5) return true;
    try { p.gain && p.gain.disconnect(); } catch (e) { /* already gone */ }
    return false;
  });
}

function startTicker() { if (!tickTimer) { ensureGraph(); tickTimer = setInterval(tick, TICK_MS); } }
function stopTicker() { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } }

// Stop everything at once (the Music slider to zero, mute): a short fade, then the gains go.
// The ticker is stopped by the caller, so the disconnect is a timer rather than the tick's.
function fadeAllOut(sec) {
  const now = ctx.currentTime;
  for (const p of [player, fight && fight.player, ...outgoing]) {
    if (!p || !p.gain) continue;
    if (p.state === 'playing') rampGain(p, T.FLOOR, sec, now);
    const gn = p.gain;
    setTimeout(() => { try { gn.disconnect(); } catch (e) { /* already gone */ } }, (sec + 0.3) * 1000);
  }
  player = null; fight = null; outgoing = [];
  if (ducking) { ducking = false; duckGain.gain.setTargetAtTime(1, now, 0.25); }
}

// Public: called from main.js loadZone beside setZoneAmbience.
export function setZoneMusic(zoneId) {
  if (zoneId === currentZoneId) return;
  currentZoneId = zoneId;
  if (!enabled || isMuted()) { if (ctx) fadeAllOut(1.0); return; }
  startTicker();
  changeZone(zoneId, ctx.currentTime);
}

// THE TITLE SCREEN. Not a zone, so it does not come through loadZone: main.js calls this on
// the first user gesture (the same gesture that unlocks the AudioContext) while #title-screen
// is still up, and the first setZoneMusic() of the first zone load fades out of it.
// Safe to call twice — setZoneMusic's own early return handles that.
export function setTitleMusic() {
  return setZoneMusic(TITLE_ZONE);
}

// MOMENTS the zone alone cannot tell the music: net.js calls this when your sqwirl dies and when
// it respawns. ('death' fades the music away and holds the quiet; 'respawn' brings it back unless
// a zone load does first. See TRANSITIONS.)
export function setMusicMoment(moment) {
  if (!ctx || !enabled || isMuted()) return;
  const now = ctx.currentTime;
  if (moment === 'death') {
    hushed = true; respawnAt = null;
    if (fight) endFight(now, T.DEATH_OUT, false);
    if (player) { retire(player, T.DEATH_OUT, now); player = null; }
  } else if (moment === 'respawn') {
    if (hushed) respawnAt = now + T.RESPAWN_WAIT;
  }
}

// Settings hook — driven by the Music slider. main.js calls this on EVERY slider `input`
// event (setMusicVolume: `setMusicEnabled(r > 0)`), so one drag of the Music slider calls it
// dozens of times with the same value. Acting unconditionally restarted the soundtrack on each
// of those calls. Turning the volume up must not restart the soundtrack, so this acts only on a
// real transition, matching setZoneMusic's early return.
export function setMusicEnabled(on) {
  const want = !!on;
  if (want === enabled) return enabled;
  enabled = want;
  if (enabled && !isMuted()) {
    startTicker();
    if (currentZoneId) { player = null; changeZone(currentZoneId, ctx.currentTime); }
  } else {
    if (ctx) fadeAllOut(1.0);
    stopTicker();
  }
  return enabled;
}

export function isMusicEnabled() { return enabled; }

// ---------------------------------------------------------------------------
// AUDITION. Hearing a piece in the game means walking to one of its zones and waiting for the
// rotation to come round. This is the audition hook —
//   music.previewPiece(<any songbook id> | '<depths or climb id>@<band>' | 'drey-orchestral')
// — which swaps the player onto one of them until the next setZoneMusic() call. It also hangs off
// `window.__music` so it can be driven from a live browser console without anything importing it.
// ---------------------------------------------------------------------------
export function previewPiece(id, seed) {
  const sd = seed === undefined ? (Math.random() * 1e9) | 0 : seed;
  const piece = String(id).includes('@') ? buildBandPiece(id, sd) : SONGBOOK_SPECS[id] ? buildSong(SONGBOOK_SPECS[id], sd) : buildOrchPiece(id, sd);
  if (!piece) return false;
  ensureGraph();
  enabled = true;
  startTicker();
  const now = ctx.currentTime;
  if (fight) endFight(now, 0.4, false);
  if (player) retire(player, 0.4, now);
  currentZoneId = `preview:${id}`;
  player = newPlayer(currentZoneId, [piece], now + 0.4, 0);
  player.first = false; player.order = [0];
  return true;
}
export function previewIds() { return [...Object.keys(SONGBOOK_SPECS), ...BAND_PIECES.map((p) => p.id), ...ORCH_IDS]; }
try {
  if (typeof window !== 'undefined' && window) {
    window.__music = { previewPiece, previewIds, setZoneMusic, setTitleMusic, setMusicMoment };
  }
} catch (e) { /* headless */ }
export { ORCH_PIECES };

// ---------------------------------------------------------------------------
// Offline render hook — used ONLY by scripts/music-render.mjs, which renders every piece
// to a WAV so the soundtrack can actually be listened to (and measured) without a browser.
// It installs its own offline context and schedules a whole performance up front, so the
// WAVs come out of the REAL voice code above rather than a reimplementation of it.
// Nothing in the game calls these.
// ---------------------------------------------------------------------------
export function __installRenderContext(offlineCtx) { ctx = offlineCtx; setOrchestraContext(offlineCtx); setSongbookContext(offlineCtx); }
// Test-only: the engine's live player, so test/music.mjs can prove things about its
// LIFETIME (that the volume slider doesn't replace it, that advancing pieces disposes the
// gain it replaces). Nothing in the game reads this.
export function __getPlayer() { return player; }
// Test-only: the rest of the engine's live state (the fading players, the fight, the hush), so the
// TRANSITIONS contracts can be checked against what the engine actually holds.
export function __getEngine() { return { player, outgoing: outgoing.slice(), fight, hushed, recentAt, ledAt }; }
// `opts.fromStep` starts the take part-way into the piece (still on the piece's own grid, with
// the first rendered step at t0), so a meter can read a piece's body rather than its intro.
// (`opts.boss` used to add the boss drive layer; fights play the danger family now, so it is
// accepted and ignored.)
export function __renderPiece(piece, dest, t0, steps, opts = {}) {
  const p = { piece, gain: dest };
  const from = Math.max(0, opts.fromStep | 0);
  for (let i = 0; i < steps; i++) {
    const local = (from + i) % piece.totalSteps;
    scheduleStep(p, local, t0 + i * piece.stepDur + swingOffset(piece, local));
  }
}
