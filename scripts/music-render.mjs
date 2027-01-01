#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// music.js imports audio.js, which reads localStorage/window at module load.
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = globalThis.window || {};
globalThis.document = globalThis.document || { hidden: false };

import {
  OfflineCtx, BiquadNode, OscNode, writeWav, centroidSeries, aWeightedFrames, median,
  energyMean, aWeightedOffsetDb, rmsOf, peakOf, meter,
} from './audio-offline.mjs';

// Score-side measurements — no audio needed, so these are the numbers a reviewer can
// check against the source directly.
function scoreStats(piece) {
  const dur = piece.totalSteps * piece.stepDur;
  const pitched = piece.notes.filter((n) => n.midi != null);
  const midis = pitched.map((n) => n.midi);
  const drums = piece.notes.filter((n) => n.inst === 'perc');
  return {
    name: piece.name,
    bpm: piece.bpm,
    // Fallbacks let --src render an older revision of music.js, which predates the
    // meter/sections/form fields, so the A/B table can be produced from one harness.
    meter: piece.meter || (piece.spb % 3 === 0 ? `${piece.beats * 3}/8` : `${piece.beats}/4`),
    swing: piece.swing || 0,
    bars: piece.bars,
    sections: piece.sections || 1,
    form: (piece.form || []).join(' → '),
    loopSec: +dur.toFixed(1),
    notes: piece.notes.length,
    drumHits: drums.length,
    notesPerSec: +(piece.notes.length / dur).toFixed(2),
    melodyPerSec: +(pitched.length / dur).toFixed(2),
    pitchSpread: midis.length ? Math.max(...midis) - Math.min(...midis) : 0,
    lowest: midis.length ? Math.min(...midis) : null,
    highest: midis.length ? Math.max(...midis) : null,
    instruments: piece.instruments.join('+'),
    ...melodyStats(piece),
  };
}

function melodyNotesOf(piece) {
  if (piece.melodyInst) return piece.notes.filter((n) => n.inst === piece.melodyInst || (Array.isArray(piece.melodyInst) && piece.melodyInst.includes(n.inst)));
  if (piece.notes.some((n) => n.inst === 'lead')) return piece.notes.filter((n) => n.inst === 'lead');
  if (Array.isArray(piece.statements) && piece.statements.length) {
    const barSteps = piece.beats * piece.spb;
    const span = piece.motifBars || 4;
    const carrier = new Map();
    for (const st of piece.statements) for (let b = 0; b < span; b++) carrier.set(st.bar + b, st.inst);
    return piece.notes.filter((n) => n.midi != null && carrier.get(Math.floor(n.step / barSteps)) === n.inst && n.dur <= 8);
  }
  return [];
}
function melodyStats(piece) {
  if (piece.songbook && SB && SB.tuneStats) {
    const t = SB.tuneStats(piece);
    return { melodyNotesPerSec: t.melodyNotesPerSec, melodyBreathPct: t.melodyBreathPct, longestBreathBeats: t.longestBreathBeats,
      melodyMedianMidi: t.melodyMedianMidi, melodyTopMidi: t.melodyTopMidi, drumHitsPerSec: t.drumHitsPerSec };
  }
  const mel = melodyNotesOf(piece);
  const dur = piece.totalSteps * piece.stepDur;
  const beats = Math.round(piece.totalSteps / piece.spb);
  const onBeat = new Array(beats).fill(false);
  for (const n of mel) onBeat[Math.floor(n.step / piece.spb) % beats] = true;
  let longest = 0, run = 0;
  for (let i = 0; i < beats * 2; i++) { if (!onBeat[i % beats]) { run++; longest = Math.max(longest, run); } else run = 0; }
  const midis = mel.map((n) => n.midi).sort((a, b) => a - b);
  return {
    melodyNotesPerSec: +(mel.length / dur).toFixed(2),
    melodyBreathPct: beats ? Math.round(100 * onBeat.filter((x) => !x).length / beats) : 0,
    longestBreathBeats: Math.min(longest, beats),
    melodyMedianMidi: midis.length ? midis[midis.length >> 1] : null,
    melodyTopMidi: midis.length ? midis[midis.length - 1] : null,
    drumHitsPerSec: +(piece.notes.filter((n) => n.inst === 'perc').length / dur).toFixed(2),
  };
}

// ===========================================================================
// Main
// ===========================================================================
const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : dflt;
};
const VALUED = new Set(['--passes', '--sr', '--only', '--src', '--seed', '--inst', '--gain-db', '--seconds', '--name', '--from', '--piece', '--rng', '--intro', '--zones', '--also']);
const OUT = argv.find((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1]));
if (!OUT) {
  console.error('usage: node scripts/music-render.mjs <outdir> [--boss] [--passes N] [--sr 44100] [--only <substr>]');
  process.exit(2);
}
const SR = Number(flag('--sr', 44100));
const PASSES = Number(flag('--passes', 1));
const ONLY = flag('--only', null);
const WANT_BOSS = false;
if (argv.includes('--boss')) console.log('--boss is retired: fights play the danger family (--piece danger-hackles; scripts/music-journey.mjs --journey boss)');
const WANT_PEAKS = argv.includes('--peaks');
const WANT_MIX = argv.includes('--mix');
const WANT_ORCH = argv.includes('--orchestra');
// --piece <id>: render exactly one piece by id ('main-theme' or an ORCH_IDS entry). The
// main theme is not in ORCH_IDS — it is built by music.js, which layers its kit and its
// bass onto the orchestral arc — so this is the only way to ask for it by name.
const WANT_PIECE = flag('--piece', null);
const SEED = flag('--seed', null);
const INST = flag('--inst', null);
const GAIN_DB = Number(flag('--gain-db', 0));
const SECONDS = flag('--seconds', null);
const FROM = flag('--from', null);
const NAME = flag('--name', null);
fs.mkdirSync(OUT, { recursive: true });

// REPRODUCIBLE RENDERS. The voices draw small amounts of randomness from Math.random (a noise
// buffer, a chitter's pitch, a bird's), so two renders of the same score used to differ in
// the last decimal of every level. --rng N (default 1) replaces Math.random with a seeded
// generator for the whole process, so a number in a table can be re-derived exactly.
{
  let s = (Number(flag('--rng', 1)) >>> 0) || 1;
  Math.random = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SRC = flag('--src', path.join(ROOT, 'public', 'js', 'music.js'));
// Everything the game loads beside music.js (audio.js, ambient.js, orchestra.js) is taken from
// the SAME directory, so `--src <an older checkout>/public/js/music.js` renders that revision's
// whole audio stack — the old mix as well as the old score — for an A/B.
const SRC_DIR = path.dirname(path.resolve(SRC));
// audio.js's graph is built lazily on the first sound, through `new window.AudioContext()`.
// For the modes that play sound effects it must land on the offline context, so the constructor
// hands back whichever context the current render installed.
let liveRenderCtx = null;
globalThis.window.AudioContext = function RenderAudioContext() { return liveRenderCtx; };
const M = await import(pathToFileURL(path.resolve(SRC)));
const AUD = await import(pathToFileURL(path.join(SRC_DIR, 'audio.js')));
// audio.js's shipped defaults, READ from audio.js (an older revision without the export falls
// back to the numbers it shipped with), so a WAV is as loud as the game at default sliders.
const DEF = AUD.AUDIO_DEFAULTS || { master: 0.7, music: 0.6, ambience: 0.6, sfx: 1.0 };
const MUSIC_VOL = DEF.music, MASTER_VOL = DEF.master;
// `--src` can point at an older music.js that predates SCHED — fall back to the shipped
// duck level rather than crashing the A/B.
const DUCK = (M.SCHED && M.SCHED.DUCK) || 0.82;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ===========================================================================
// --mix — the BALANCE between ambient.js's bed and this soundtrack.
//
// Both engines feed audio.js's master through their own category bus, so at default
// sliders the bed runs ambienceVol 0.6 × master 0.7 and the music musicVol 0.6 × master
// 0.7 — identical bus gain, which means the balance is entirely a property of the two
// scores. For every zone this renders the zone's own bed and the zone's own first piece
// separately (they are independent signals summed at the destination, so summing the two
// buffers IS what the graph does), and reports the A-weighted median level of each.
//
// The bed's `event` layers are not in this render — see ambient.js's __renderBed. The
// numbers are therefore the SUSTAINED bed, which is the thing "the bed sits under the
// music" is a claim about; a bird chirping over a rest is not.
// ===========================================================================
const A = await import(pathToFileURL(path.join(SRC_DIR, 'ambient.js')));
// The songbook, when this revision has one (an older --src does not).
const SB = fs.existsSync(path.join(SRC_DIR, 'songbook.js')) ? await import(pathToFileURL(path.join(SRC_DIR, 'songbook.js'))) : null;

// ===========================================================================
// THE AUDIO MIX — what a new player hears, bus by bus (--levels, --sfx, --intro).
//
// These three modes route through audio.js's REAL graph: the offline context is handed to
// audio.js through window.AudioContext, so every sound effect is the shipped `sfx.*` code
// through the shipped sfx bus and master at the shipped default levels, and the music and the
// ambience bed are rendered into audio.js's own music and ambience buses. Nothing is mirrored.
//
//   --sfx       every sound effect, one at a time: sample peak and A-weighted LAFmax.
//   --levels    the per-bus table: the music a new player hears (the title screen, then the
//               First Hollow's and the Drey's rotations), each zone's bed WITH its one-shot
//               events, and every sound effect, all on the same calibrated scale, plus each
//               effect's LAFmax against the music's L50. Writes levels.json. No WAVs.
//   --intro N   one continuous N-second render of the first minutes of the game (see
//               INTRO_SCRIPT): the title screen, into the First Hollow, into the Drey, with the
//               effects a tutorial fires. Writes intro.wav, the file the listening page plays.
// ===========================================================================
const WANT_LEVELS = argv.includes('--levels');
const WANT_SFX = argv.includes('--sfx');
const INTRO_SEC = flag('--intro', null);

// A fresh offline context with audio.js's buses built on it. audio.js keeps ONE context for
// the life of the module, so each render resets that context's clock and source list rather
// than making a new one; the bus and master gains it built stay, at their default values.
let mixCtx = null;
function freshMixCtx() {
  if (!mixCtx) {
    mixCtx = new OfflineCtx(SR);
    liveRenderCtx = mixCtx;
    AUD.getAudioNodes(); // builds master + the three buses on it, at the default levels
    M.__installRenderContext(mixCtx);
    A.__installRenderContext(mixCtx);
  }
  mixCtx._sources = [];
  mixCtx.__setTime(0);
  return mixCtx;
}
const SFX_NAMES = Object.keys(AUD.sfx);
function renderSfx(name, seconds = 2.2) {
  const c = freshMixCtx();
  c.__setTime(0.05);
  AUD.sfx[name]();
  c.__setTime(0);
  return c.render(seconds);
}
// One piece through audio.js's music bus, as startPiece plays it (its own trim as the
// per-piece gain). `seconds` of it, or one full pass.
function renderMusicBus(piece, seconds = null) {
  const c = freshMixCtx();
  const { musicBus } = AUD.getAudioNodes();
  const g = c.createGain();
  g.gain.value = piece.trim || 1;
  g.connect(musicBus);
  const pass = piece.totalSteps * piece.stepDur;
  const len = seconds == null ? pass : Math.min(seconds, pass);
  const steps = Math.ceil(len / piece.stepDur);
  M.__renderPiece(piece, g, 0.05, steps);
  return c.render(len + 0.05);
}
function renderBedBus(zone, seconds) {
  const c = freshMixCtx();
  const { ambienceBus } = AUD.getAudioNodes();
  A.__renderBed(zone, ambienceBus, { events: seconds });
  return c.render(seconds);
}

// The tutorial's effects, in the order a new player meets them. Times are seconds into the
// intro render; zone changes are where the title theme hands over to the First Hollow and the
// First Hollow to the Drey, each with the engine's own ARRIVAL_GAP and crossfades.
const INTRO_SCRIPT = {
  firstHollowAt: 18, dreyAt: 64,
  sfx: [
    [0.3, 'ui'], [7.5, 'ui'], [12.0, 'ui'], [16.5, 'ui'],                      // title screen, the world list, Play
    [22.0, 'jump'], [23.4, 'jump'],                                            // Burrnip: "hop!"
    [27.0, 'attack'], [27.1, 'hitEnemy'], [28.2, 'attack'], [28.3, 'hitEnemy'], // the training dummy
    [29.4, 'attack'], [29.5, 'crit'], [30.6, 'attack'], [30.7, 'kill'],
    [33.0, 'acorn'], [34.6, 'acorn'], [36.0, 'loot'],                          // forage
    [39.0, 'chestOpen'], [42.0, 'ui'], [44.0, 'levelup'],                      // the starter chest, a level
    [48.0, 'jump'], [50.5, 'hurt'], [51.0, 'attack'], [51.1, 'hitEnemy'],      // a field mouse
    [52.2, 'attack'], [52.3, 'hitEnemy'], [53.4, 'attack'], [53.5, 'kill'], [55.0, 'acorn'],
    [58.0, 'buff'], [60.5, 'ui'], [63.0, 'portal'],                            // on to the Drey
    [68.0, 'chitter'], [74.5, 'chitter'], [79.0, 'ui'], [83.0, 'chitter'],
  ],
};
function renderIntro(seconds) {
  const c = freshMixCtx();
  const { musicBus, ambienceBus } = AUD.getAudioNodes();
  const SCH = M.SCHED || { ARRIVAL_GAP: 1.2, CROSSFADE: 1.5 };
  const BED_FADE = 2.0; // ambient.js CROSSFADE
  const TITLE = M.TITLE_ZONE || 'title';
  const legs = [
    { zone: TITLE, from: 0, to: INTRO_SCRIPT.firstHollowAt },
    { zone: 'firsthollow', from: INTRO_SCRIPT.firstHollowAt, to: INTRO_SCRIPT.dreyAt },
    { zone: 'drey', from: INTRO_SCRIPT.dreyAt, to: seconds },
  ];
  for (const leg of legs) {
    // MUSIC: the zone's opening piece (leadIndexForZone, else the first in its rotation),
    // after the arrival gap, faded out over the engine's crossfade at the next zone change.
    const pieces = M.piecesForZone(leg.zone);
    const lead = M.leadIndexForZone ? M.leadIndexForZone(leg.zone) : 0;
    const piece = pieces[lead >= 0 ? lead : 0];
    const start = leg.from + (leg.from > 0 ? SCH.ARRIVAL_GAP : 0.05);
    const g = c.createGain();
    g.gain.setValueAtTime(piece.trim || 1, 0);
    if (leg.to < seconds) {
      g.gain.setValueAtTime(piece.trim || 1, leg.to);
      g.gain.linearRampToValueAtTime(0.0001, leg.to + SCH.CROSSFADE);
    }
    g.connect(musicBus);
    const steps = Math.ceil((Math.min(seconds, leg.to + SCH.CROSSFADE) - start) / piece.stepDur);
    // a piece shorter than the leg loops, exactly as startPiece's `loops` does
    M.__renderPiece(piece, g, start, steps);
    // BED: every zone but the title screen, faded in and out over ambient.js's crossfade.
    if (leg.zone !== TITLE) {
      const bg = c.createGain();
      bg.gain.setValueAtTime(0.0001, leg.from);
      bg.gain.linearRampToValueAtTime(1, leg.from + BED_FADE);
      if (leg.to < seconds) {
        bg.gain.setValueAtTime(1, leg.to);
        bg.gain.linearRampToValueAtTime(0.0001, leg.to + BED_FADE);
      }
      bg.connect(ambienceBus);
      A.__renderBed(leg.zone, bg, { at: leg.from, events: Math.min(seconds, leg.to + BED_FADE) - leg.from });
    }
  }
  for (const [t, name] of INTRO_SCRIPT.sfx) {
    if (t >= seconds || !AUD.sfx[name]) continue;
    c.__setTime(t);
    AUD.sfx[name]();
  }
  c.__setTime(0);
  const out = c.render(seconds);
  // 1.5 s fade at the end so the excerpt does not stop on a cut
  const f = Math.round(SR * 1.5);
  for (let i = 0; i < f && i < out.length; i++) out[out.length - 1 - i] *= i / f;
  return out;
}

if (WANT_SFX || WANT_LEVELS || INTRO_SEC) {
  const rows = [];
  const f = (v) => String(v).padStart(6);
  const row = (bus, source, m, extra = {}) => {
    const r = { bus, source, ...m, ...extra };
    rows.push(r);
    // A one-shot has no "typical" level (its L50 over a window is mostly silence), so an
    // effect's row is its loudest moment, its peak and its brightness; a bus's row is the lot.
    const vs = extra.overMusic != null ? `   vs music L50 ${extra.overMusic >= 0 ? '+' : ''}${extra.overMusic}` : '';
    if (bus === 'sfx') {
      console.log(`${bus.padEnd(9)} ${source.padEnd(36)} ${''.padStart(36)}LAFmax ${f(m.lmax)}  peak ${f(m.peak)} dBFS  centroid ${String(extra.centroid).padStart(5)} Hz${vs}`);
    } else {
      console.log(`${bus.padEnd(9)} ${source.padEnd(36)} L50 ${f(m.l50)}  Leq ${f(m.leq)}  LUFS ${f(m.lk)}  LAFmax ${f(m.lmax)}  peak ${f(m.peak)} dBFS${vs}`);
    }
    return r;
  };
  console.log(`defaults: master ${DEF.master}  music ${DEF.music}  ambience ${DEF.ambience}  sfx ${DEF.sfx}   (${path.relative(ROOT, SRC_DIR) || SRC_DIR})`);
  let musicL50 = null;
  if (WANT_LEVELS) {
    const seenPiece = new Set();
    const musicRows = [];
    for (const zone of [M.TITLE_ZONE || 'title', 'firsthollow', 'drey']) {
      for (const p of M.piecesForZone(zone)) {
        if (seenPiece.has(p.name)) continue;
        seenPiece.add(p.name);
        const secs = ONLY ? 30 : 180; // a whole pass (the orchestral arcs run ~3 min)
        const s = renderMusicBus(p, secs);
        musicRows.push(row('music', `${zone}: ${p.name}`, meter(s, SR, 0.05)));
      }
    }
    // The reference every other number is read against: the median L50 of the pieces a new
    // player hears first.
    musicL50 = +median(musicRows.map((r) => r.l50)).toFixed(1);
    for (const zone of ['firsthollow', 'drey']) {
      const m = meter(renderBedBus(zone, 60), SR, 0);
      row('ambience', `${zone} bed (wind+drone+events)`, m, { overMusic: +(m.l50 - musicL50).toFixed(1) });
    }
    // --zones: every other piece those zones play, a whole pass each, on the same meter and
    // read against the same reference (the intro's median L50), so a trim is one number.
    // (a piece is keyed by id here, so each band copy of the Depths or the Climb is its own row)
    const ZONES = flag('--zones', null);
    if (ZONES) {
      for (const zone of ZONES.split(',').map((z) => z.trim()).filter(Boolean)) {
        for (const p of M.piecesForZone(zone)) {
          if (seenPiece.has(p.id || p.name)) continue;
          seenPiece.add(p.id || p.name);
          const m = meter(renderMusicBus(p, 180), SR, 0.05);
          row('music', `${zone}: ${p.name}${p.band != null ? `@${p.band}` : ''}`, m, { overMusic: +(m.l50 - musicL50).toFixed(1), trim: p.trim || 1 });
        }
      }
    }
    // --also id,id: pieces no zone's rotation lists (the boss tracks), by id, on the same meter
    const ALSO = flag('--also', null);
    if (ALSO) {
      for (const id of ALSO.split(',').map((z) => z.trim()).filter(Boolean)) {
        const p = String(id).includes('@') && M.buildBandPiece ? M.buildBandPiece(id) : (M.SONGBOOK_SPECS && M.SONGBOOK_SPECS[id] && SB ? SB.buildSong(M.SONGBOOK_SPECS[id], 0x5157524C) : null);
        if (!p) { console.log(`--also: unknown piece '${id}'`); continue; }
        const m = meter(renderMusicBus(p, 180), SR, 0.05);
        row('music', `${id}: ${p.name}`, m, { overMusic: +(m.l50 - musicL50).toFixed(1), trim: p.trim || 1 });
      }
    }
  }
  if (WANT_SFX || WANT_LEVELS) {
    for (const name of SFX_NAMES) {
      const s = renderSfx(name);
      const m = meter(s, SR, 0);
      const centroid = centroidSeries(s, SR, 1).mean;
      row('sfx', name, m, musicL50 == null ? { centroid } : { centroid, overMusic: +(m.lmax - musicL50).toFixed(1) });
    }
  }
  if (WANT_LEVELS) {
    const sfxRows = rows.filter((r) => r.bus === 'sfx');
    const summary = {
      defaults: DEF,
      musicL50,
      bedOverMusicL50: rows.filter((r) => r.bus === 'ambience').map((r) => [r.source, r.overMusic]),
      sfxLAFmax_median: +median(sfxRows.map((r) => r.lmax)).toFixed(1),
      sfxLAFmax_max: Math.max(...sfxRows.map((r) => r.lmax)),
      sfxOverMusic_median: +median(sfxRows.map((r) => r.overMusic)).toFixed(1),
      sfxOverMusic_max: Math.max(...sfxRows.map((r) => r.overMusic)),
    };
    console.log(`\nmusic L50 (median of the intro pieces) ${musicL50} dB(A)FS`);
    console.log(`bed L50 vs music L50: ${summary.bedOverMusicL50.map(([s, d]) => `${s.split(' ')[0]} ${d}`).join(', ')} dB`);
    console.log(`sfx LAFmax: median ${summary.sfxLAFmax_median}, loudest ${summary.sfxLAFmax_max} dB(A)FS; over music L50: median +${summary.sfxOverMusic_median}, worst +${summary.sfxOverMusic_max} dB`);
    fs.writeFileSync(path.join(OUT, 'levels.json'), JSON.stringify({ summary, rows }, null, 2));
  }
  if (INTRO_SEC) {
    const secs = Number(INTRO_SEC);
    const s = renderIntro(secs);
    const m = meter(s, SR, 0);
    row('intro', `${secs}s soundscape`, m);
    for (const [label, a, b] of [['title screen', 0, INTRO_SCRIPT.firstHollowAt], ['First Hollow', INTRO_SCRIPT.firstHollowAt, INTRO_SCRIPT.dreyAt], ['the Drey', INTRO_SCRIPT.dreyAt, secs]]) {
      if (a < secs) row('intro', `  ${label}`, meter(s, SR, a, Math.min(b, secs))); // a short render may end before a leg
    }
    const pk = peakOf(s);
    if (pk > 0.99) console.log(`  (the render peaks at ${pk.toFixed(3)} — it clips; not normalised, so the file is the game's level)`);
    writeWav(path.join(OUT, NAME ? `${NAME}.wav` : 'intro.wav'), s, SR);
  }
  process.exit(0);
}

if (WANT_MIX) {
  const AMBIENCE_VOL = DEF.ambience; // audio.js's shipped default, like MUSIC_VOL above
  const BED_BUS = AMBIENCE_VOL * MASTER_VOL, MUSIC_BUS = MUSIC_VOL * MASTER_VOL;

  const renderBed = (zone, seconds, opts) => {
    const ctx = new OfflineCtx(SR);
    A.__installRenderContext(ctx);
    const bus = ctx.createGain();
    bus.gain.value = BED_BUS;
    bus.connect(ctx.destination);
    A.__renderBed(zone, bus, opts);
    return ctx.render(seconds);
  };
  const renderMusic = (piece, seconds, steps) => {
    const ctx = new OfflineCtx(SR);
    M.__installRenderContext(ctx);
    const bus = ctx.createGain();
    bus.gain.value = MUSIC_BUS;
    bus.connect(ctx.destination);
    M.__renderPiece(piece, bus, 0.05, steps);
    return ctx.render(seconds);
  };

  // Zones share families, so the 27 zones resolve to ~11 distinct first pieces. Render each
  // piece ONCE and reuse it: the piece is the same either way, and one take per piece keeps
  // every zone that shares a soundtrack measured against an identical reference.
  const musicCache = new Map();
  const musicFor = (piece, seconds, steps, musicalSec) => {
    const key = `${piece.name}|${steps}|${seconds}`;
    if (!musicCache.has(key)) {
      const mus = renderMusic(piece, seconds, steps);
      musicCache.set(key, { mus, frames: aWeightedFrames(mus, SR, musicalSec) });
    }
    return musicCache.get(key);
  };

  const zones = [...Object.keys(M.ZONE_MOODS), 'depths:0'];
  const rows = [];
  console.log('ZONE              MUSIC_A    BED_A   BED-MUSIC   WIND_A  WIND-MUSIC   '
    + 'peak(mus) peak(mix)  bedRMSdb windRMSdb');
  for (const zone of zones) {
    if (ONLY && !zone.toLowerCase().includes(ONLY.toLowerCase())) continue;
    const piece = M.piecesForZone(zone)[0];
    const steps = piece.totalSteps * PASSES;
    const musicalSec = steps * piece.stepDur;
    const seconds = musicalSec + 2.0;

    const cached = musicFor(piece, seconds, steps, musicalSec);
    const mus = cached.mus;
    const bed = renderBed(zone, seconds, {});
    const wind = renderBed(zone, seconds, { only: 'wind' });
    const mix = new Float32Array(mus.length);
    for (let i = 0; i < mix.length; i++) mix[i] = mus[i] + bed[i];

    // Median over frames, restricted to the musical span so the 2 s release tail (near
    // silence for the music, full level for the bed) can't skew either side.
    const mF = cached.frames;
    const bF = aWeightedFrames(bed, SR, musicalSec);
    const wF = aWeightedFrames(wind, SR, musicalSec);
    const mA = median(mF), bA = median(bF), wA = median(wF);
    // K-weighted (LUFS, ungated) too: A-weighting discounts the beds' low drones by 11-16 dB,
    // and on headphones those drones are most of what the bed is. See ambient.js DRONE_TRIM.
    const mK = meter(mus, SR, 0, musicalSec).lk, bK = meter(bed, SR, 0, musicalSec).lk;
    const mAe = energyMean(mF), bAe = energyMean(bF), wAe = energyMean(wF);
    const row = {
      zone, piece: piece.name, mood: M.moodForZone(zone),
      musicA: +mA.toFixed(2), bedA: +bA.toFixed(2), windA: +wA.toFixed(2),
      musicAmean: +mAe.toFixed(2), bedAmean: +bAe.toFixed(2), windAmean: +wAe.toFixed(2),
      bedMinusMusic: +(bA - mA).toFixed(2), windMinusMusic: +(wA - mA).toFixed(2),
      musicLufs: mK, bedLufs: bK, bedMinusMusicLufs: +(bK - mK).toFixed(2),
      bedMinusMusicMean: +(bAe - mAe).toFixed(2), windMinusMusicMean: +(wAe - mAe).toFixed(2),
      peakMusic: +peakOf(mus).toFixed(3), peakBed: +peakOf(bed).toFixed(3),
      peakMix: +peakOf(mix).toFixed(3),
      musicRmsDb: +(20 * Math.log10(rmsOf(mus) || 1e-9)).toFixed(2),
      bedRmsDb: +(20 * Math.log10(rmsOf(bed) || 1e-9)).toFixed(2),
      windRmsDb: +(20 * Math.log10(rmsOf(wind) || 1e-9)).toFixed(2),
    };
    rows.push(row);
    console.log(`${zone.padEnd(16)} ${String(row.musicA).padStart(7)} ${String(row.bedA).padStart(8)} `
      + `${String(row.bedMinusMusic).padStart(9)} ${String(row.windA).padStart(9)} `
      + `${String(row.windMinusMusic).padStart(9)}   ${String(row.peakMusic).padStart(7)} `
      + `${String(row.peakMix).padStart(8)}  ${String(row.bedRmsDb).padStart(7)} `
      + `${String(row.windRmsDb).padStart(8)}   LUFS bed-music ${String(row.bedMinusMusicLufs).padStart(6)}`);
    if (!argv.includes('--no-wav')) {
      writeWav(path.join(OUT, `mix-${slug(zone)}.wav`), mix, SR);
      writeWav(path.join(OUT, `bed-${slug(zone)}.wav`), bed, SR);
    }
  }

  const summary = {
    zones: rows.length,
    bedUnderMusicA_median: +median(rows.map((r) => -r.bedMinusMusic)).toFixed(2),
    bedUnderMusicA_min: +Math.min(...rows.map((r) => -r.bedMinusMusic)).toFixed(2),
    bedUnderMusicA_max: +Math.max(...rows.map((r) => -r.bedMinusMusic)).toFixed(2),
    bedUnderMusicA_energyMeanMedian: +median(rows.map((r) => -r.bedMinusMusicMean)).toFixed(2),
    bedUnderMusicLufs_median: +median(rows.map((r) => -r.bedMinusMusicLufs)).toFixed(2),
    bedUnderMusicLufs_min: +Math.min(...rows.map((r) => -r.bedMinusMusicLufs)).toFixed(2),
    windUnderMusicA_median: +median(rows.map((r) => -r.windMinusMusic)).toFixed(2),
    windUnderMusicA_min: +Math.min(...rows.map((r) => -r.windMinusMusic)).toFixed(2),
    windUnderMusicA_energyMeanMedian: +median(rows.map((r) => -r.windMinusMusicMean)).toFixed(2),
    peakMusic_max: +Math.max(...rows.map((r) => r.peakMusic)).toFixed(3),
    peakMix_max: +Math.max(...rows.map((r) => r.peakMix)).toFixed(3),
    // The wind bed alone with the music off (menus, the 12-24 s rest gap between pieces)
    // must not be louder than the music it is meant to sit under.
    windRmsDb_max: +Math.max(...rows.map((r) => r.windRmsDb)).toFixed(2),
    musicRmsDb_median: +median(rows.map((r) => r.musicRmsDb)).toFixed(2),
  };
  console.log('\n--- A-weighted balance, all zones, default sliders ---');
  console.log(`bed under music : median-frame ${summary.bedUnderMusicA_median} dB `
    + `(range ${summary.bedUnderMusicA_min}..${summary.bedUnderMusicA_max}), `
    + `energy-mean ${summary.bedUnderMusicA_energyMeanMedian} dB`);
  console.log(`bed under music, K-weighted (LUFS): median ${summary.bedUnderMusicLufs_median} dB, closest ${summary.bedUnderMusicLufs_min} dB`);
  console.log(`wind under music: median-frame ${summary.windUnderMusicA_median} dB `
    + `(closest ${summary.windUnderMusicA_min}), `
    + `energy-mean ${summary.windUnderMusicA_energyMeanMedian} dB`);
  console.log(`peak: music ${summary.peakMusic_max}, bed+music mix ${summary.peakMix_max} (1.0 clips)`);
  console.log(`wind-alone RMS max ${summary.windRmsDb_max} dB vs music median RMS ${summary.musicRmsDb_median} dB`);
  fs.writeFileSync(path.join(OUT, 'mix.json'), JSON.stringify({ summary, rows }, null, 2));
  console.log(argv.includes('--no-wav') ? `\nmix.json → ${path.resolve(OUT)}` : `\n${rows.length * 2} WAVs → ${path.resolve(OUT)}  (mix.json alongside)`);
  process.exit(0);
}

// The orchestral palette's own cost model, so the oscillator budget in the table is the
// palette's number rather than a second guess at it living in this script.
const ORCH = await import(pathToFileURL(path.join(SRC_DIR, 'orchestra.js')));

const seedArg = SEED == null ? undefined : Number(SEED);
// Piece ids across all three palettes. An older --src predates the songbook (its 'main-theme'
// is Tailwind, built by buildMainTheme), so each lookup falls back to what that revision has.
const buildById = (id) => {
  if (String(id).includes('@') && M.buildBandPiece) return M.buildBandPiece(id, seedArg == null ? 0x5157524C : seedArg);
  if (M.SONGBOOK_SPECS && M.SONGBOOK_SPECS[id] && SB) return SB.buildSong(M.SONGBOOK_SPECS[id], seedArg == null ? 0x5157524C : seedArg);
  if (M.SONG_BY_ID && M.SONG_BY_ID[id] && SB) return SB.buildSongById(id, seedArg == null ? 0x5157524C : seedArg);
  if (id === 'tailwind' && M.buildTailwind) return M.buildTailwind(seedArg);
  if ((id === 'main-theme' || id === 'tailwind') && M.buildMainTheme) return M.buildMainTheme(seedArg);
  return ORCH.buildOrchPiece(id, seedArg);
};

const targets = [];
if (WANT_PIECE) {
  const one = buildById(WANT_PIECE);
  if (!one) { console.error(`unknown piece '${WANT_PIECE}' (try: ${[...(M.SONGBOOK_SPECS ? Object.keys(M.SONGBOOK_SPECS) : SB ? SB.SONG_IDS : []), ...(M.BAND_PIECES ? M.BAND_PIECES.map((p) => p.id) : ['tailwind']), ...ORCH.ORCH_IDS].join(', ')})`); process.exit(2); }
  targets.push([one.songbook ? 'songbook' : one.orchestral && !one.id?.includes('orchestral') ? 'main' : 'orchestra', one]);
} else if (argv.includes('--songbook')) {
  // Every songbook piece (songbook.js's three and the second pass's), one take each at the fixed
  // seed (or --seed).
  for (const id of (M.SONGBOOK_SPECS ? Object.keys(M.SONGBOOK_SPECS) : SB.SONG_IDS)) targets.push(['songbook', buildById(id)]);
} else if (WANT_ORCH) {
  if (M.buildTailwind || M.buildMainTheme) targets.push(['main', M.buildTailwind ? M.buildTailwind(seedArg) : M.buildMainTheme(seedArg)]);
  for (const id of ORCH.ORCH_IDS) targets.push(['orchestra', ORCH.buildOrchPiece(id, seedArg)]);
} else {
  for (const [fam, pieces] of Object.entries(M.FAMILIES)) for (const p of pieces) targets.push([fam, p]);
  for (const p of M.depthsPieces(0)) targets.push(['depths', p]);
  if (M.climbPieces) for (const p of M.climbPieces(1)) targets.push(['climb', p]);
}

// Render only some instruments: the choir-solo excerpt is the whole piece with everything
// but the choir removed, so what a listener hears at +12 dB is exactly the signal that sits
// at -18 dB in the full mix — not a separate patch built to demo it.
function onlyInstruments(piece, list) {
  const keep = new Set(String(list).split(',').map((x) => x.trim()).filter(Boolean));
  const out = { ...piece, notes: piece.notes.filter((n) => keep.has(n.inst)) };
  out.instruments = [...new Set(out.notes.map((n) => n.inst))];
  delete out._byStep; // music.js memoizes its step index on the piece; this is a different score
  return out;
}

const stats = [];
const bossDone = new Set();

for (const [fam, piece0] of targets) {
  if (ONLY && !(`${fam} ${piece0.name}`.toLowerCase().includes(ONLY.toLowerCase()))) continue;
  const piece = INST ? onlyInstruments(piece0, INST) : piece0;
  if (!piece.notes.length) { console.log(`${fam}/${piece.name}: nothing left after --inst ${INST}`); continue; }
  const takes = [{ boss: false }];
  if (WANT_BOSS && !bossDone.has(fam)) { takes.push({ boss: true }); bossDone.add(fam); }

  if (argv.includes('--score-only')) {
    // No audio: the score-side numbers only (tempo, density, the tune's shape, the drums),
    // which is all the diagnosis table needs and takes milliseconds instead of minutes.
    const r = { family: fam, ...scoreStats(piece) };
    stats.push(r);
    console.log(`${(fam + '/' + piece.name).padEnd(30)} ${String(r.bpm).padStart(3)}bpm ${r.meter.padEnd(4)} ${String(r.loopSec).padStart(5)}s  `
      + `${String(r.notesPerSec).padStart(5)} n/s  tune ${String(r.melodyNotesPerSec).padStart(5)} n/s, breathes ${String(r.melodyBreathPct).padStart(2)}% `
      + `(longest ${r.longestBreathBeats} beats), median midi ${r.melodyMedianMidi}, top ${r.melodyTopMidi}; drums ${r.drumHitsPerSec}/s`);
    continue;
  }
  for (const take of takes) {
    const steps = piece.totalSteps * PASSES;
    // Orchestral tails are long (a double-bass release is 1.4 s and the choir's 1.1 s), so
    // the 2 s tail that fits the pluck score would clip them.
    const dur = steps * piece.stepDur + (piece.orchestral ? 4.0 : 2.0);
    const ctx = new OfflineCtx(SR);
    M.__installRenderContext(ctx);
    // One master gain standing in for the game's whole output chain at DEFAULT slider
    // positions: audio.js's music bus (musicVol 0.6) INTO its master (masterVol 0.7). The
    // master used to be left out, which made every WAV +3.1 dB hotter than the game.
    // A boss take also passes through SCHED.DUCK, exactly as duckGain does while the boss
    // bar is up — omitting it made the boss WAVs a further +1.7 dB hot on top of that.
    const BUS_GAIN = MUSIC_VOL * MASTER_VOL;
    const bus = ctx.createGain();
    // --gain-db is a REVIEW gain (the +12 dB choir-solo excerpt), applied on top of the
    // game's own bus so the take is still the shipped signal, just louder.
    // ...times the piece's own loudness trim, if it has one, so the WAV is the signal the
    // game plays rather than the score before its trim.
    bus.gain.value = BUS_GAIN * (take.boss ? DUCK : 1) * (piece.trim || 1) * Math.pow(10, GAIN_DB / 20);
    bus.connect(ctx.destination);
    M.__renderPiece(piece, bus, 0.05, steps, { boss: take.boss });

    const t0 = Date.now();
    const peaks = WANT_PEAKS ? [] : null;
    // An EXCERPT (--from / --seconds) is cut out of the whole take rather than rendered on
    // its own: a movement's sustained chords and the release of the note before it start
    // before the excerpt does, and rendering only the window would silently drop them.
    const from = FROM == null ? 0 : Number(FROM);
    const until = SECONDS == null ? dur : Math.min(dur, from + Number(SECONDS));
    let samples = ctx.render(until, peaks);
    if (from > 0 || SECONDS != null) {
      samples = samples.slice(Math.round(from * SR));
      // fade 80 ms at each cut so an excerpt neither starts nor ends on a click
      const f = Math.min(samples.length >> 1, Math.round(SR * 0.08));
      for (let i = 0; i < f; i++) { samples[i] *= i / f; samples[samples.length - 1 - i] *= i / f; }
    }
    if (peaks) {
      peaks.sort((a, b) => b.peak - a.peak);
      console.log(`  loudest voices in ${piece.name}:`);
      for (const v of peaks.slice(0, 8)) console.log(`    ${String(v.peak).padStart(8)}  t=${String(v.t).padStart(7)}s  ${v.kind.padEnd(22)} ${v.chain}`);
    }
    let peak = 0;
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    // Only ever attenuate — never boost — so loudness stays comparable across pieces.
    if (peak > 0.99) { const g = 0.99 / peak; for (let i = 0; i < samples.length; i++) samples[i] *= g; }
    let sq = 0;
    for (let i = 0; i < samples.length; i++) sq += samples[i] * samples[i];
    const rms = Math.sqrt(sq / samples.length);
    const rmsDb = 20 * Math.log10(rms || 1e-9);
    const rmsADb = rmsDb + aWeightedOffsetDb(samples, SR);

    // An orchestral piece is named by its ID (main-theme.wav, drey-orchestral.wav): that is
    // the name it is asked for by on the command line and in music.previewPiece, so it is
    // the name the file should carry. The zone score's pieces have no id and keep the
    // family-and-title form.
    const base = NAME || `${piece.id ? slug(piece.id) : `${slug(fam)}-${slug(piece.name)}`}${take.boss ? '-BOSS' : ''}`;
    const file = path.join(OUT, `${base}.wav`);
    writeWav(file, samples, SR);
    const cen = centroidSeries(samples, SR, (piece.sections || 1) * PASSES, steps * piece.stepDur);
    const row = {
      family: fam, ...scoreStats(piece), boss: take.boss, file: path.resolve(file),
      renderSec: +(samples.length / SR).toFixed(1), peak: +peak.toFixed(3),
      rmsDb: +rmsDb.toFixed(1), rmsADb: +rmsADb.toFixed(1),
      centroidHz: cen.mean, centroidPerSection: cen.perSection,
      gainDb: GAIN_DB || 0, inst: INST || null,
    };
    if (piece.songbook) {
      row.peakOscillators = SB.songPeakOscillators(piece);
      row.oscBudget = ORCH.MAX_OSC;
      row.seed = piece.seed;
      row.variant = piece.variant;
      row.arc = piece.arc.map((a) => ({ ...a, atSec: +(a.bar * piece.beats * piece.spb * piece.stepDur).toFixed(1) }));
    }
    if (piece.orchestral) {
      row.peakOscillators = ORCH.peakOscillators(piece);
      row.oscBudget = ORCH.MAX_OSC;
      row.seed = piece.seed;
      row.variant = piece.variant;
      row.arc = piece.arc;
      row.choirRelDb = ORCH.CHOIR_REL_DB;
    }
    stats.push(row);
    console.log(`${(fam + '/' + piece.name + (take.boss ? ' [BOSS]' : '')).padEnd(30)} `
      + `${String(row.bpm).padStart(3)}bpm ${row.meter.padEnd(4)} ${String(row.loopSec).padStart(5)}s  `
      + `${String(row.notesPerSec).padStart(5)} n/s  peak ${row.peak.toFixed(3)}  `
      + `rms ${String(row.rmsDb).padStart(6)}dB  rmsA ${String(row.rmsADb).padStart(6)}dB  `
      + `centroid ${String(row.centroidHz).padStart(4)}Hz`
      + (row.peakOscillators ? `  osc ${row.peakOscillators}/${row.oscBudget}` : '')
      + `  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log(`${''.padEnd(30)} tune ${String(row.melodyNotesPerSec).padStart(5)} n/s, breathes ${String(row.melodyBreathPct).padStart(2)}% of beats `
      + `(longest ${row.longestBreathBeats} beats), median midi ${row.melodyMedianMidi}, top ${row.melodyTopMidi}; drums ${row.drumHitsPerSec}/s`);
  }
}

fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(stats, null, 2));

// The arc, in seconds, for each orchestral take — the "does it go somewhere" table.
for (const r of stats) {
  if (!r.arc) continue;
  console.log(`\n${r.name}  ${r.bpm}bpm ${r.meter}  seed 0x${(r.seed >>> 0).toString(16)}  `
    + `variant ${JSON.stringify(r.variant)}`);
  console.log('  ' + r.arc.map((a) => `${a.tag}@${a.atSec}s(${a.bars}b,dyn ${a.dyn})`).join('  '));
}

// Family roll-up — the table the brief asks for.
const fams = [...new Set(stats.filter((s) => !s.boss).map((s) => s.family))];
console.log('\nFAMILY                pieces  bpm            notes/sec     sections  loop(s)');
for (const f of fams) {
  const rows = stats.filter((s) => s.family === f && !s.boss);
  const bpms = rows.map((r) => r.bpm);
  const nps = rows.map((r) => r.notesPerSec);
  console.log(`${f.padEnd(20)} ${String(rows.length).padStart(4)}    `
    + `${Math.min(...bpms)}-${Math.max(...bpms)}`.padEnd(14)
    + `${Math.min(...nps).toFixed(1)}-${Math.max(...nps).toFixed(1)}`.padEnd(14)
    + `${rows[0].sections}`.padEnd(10)
    + `${Math.min(...rows.map((r) => r.loopSec))}-${Math.max(...rows.map((r) => r.loopSec))}`);
}
console.log(argv.includes('--score-only') ? `\nstats.json → ${path.resolve(OUT)}` : `\n${stats.length} WAVs → ${path.resolve(OUT)}  (stats.json alongside)`);
