#!/usr/bin/env node
// music-journey.mjs — what a PLAYER hears when the zone changes under them.
//
// music-render.mjs renders one PIECE; nothing rendered what happens BETWEEN pieces: walking
// across a zone boundary, flipping back and forth over one, a portal, dying and waking in a town,
// a boss engaging and dying, a descent through the Endless Depths. Those moments are decided by
// music.js's ENGINE (setZoneMusic, the lookahead scheduler, the rotation, the rests, the fades),
// so this drives the REAL engine, unmodified, on a virtual clock, and renders what it scheduled:
//   * music.js is imported as the game imports it, on audio.js's real buses at the default
//     sliders, with scripts/audio-offline.mjs's OfflineCtx standing in for the AudioContext;
//   * the engine's own setInterval/setTimeout run on a VIRTUAL clock (fake timers), so its 250 ms
//     tick, its lookahead and its fade timers happen exactly as they would in a tab, only faster;
//   * a journey is a script of the calls the game makes (main.js loadZone -> setZoneMusic, the
//     boss bar's display that tick() reads, and the hooks the transition work adds);
//   * every piece instance the engine starts is tracked by its own per-piece gain, rendered on its
//     own as well as in the mix, so a fade, a cut, an overlap or a restart is a measured fact.
//
// TWO RENDERER NOTES, both spec-equivalences rather than approximations:
//   1. An AudioParam holds its intrinsic value until its first automation event. The renderer
//      instead holds the first event's value before it (see Param.at in audio-offline.mjs) and
//      refuses a chain whose param is first automated after its source starts. A journey is
//      exactly that case (a piece's gain is first automated when it fades, long after its notes
//      began), so here a param's FIRST event, if it lands after t=0, is preceded by an explicit
//      set of its intrinsic value at t=0: the spec's own semantics, written out.
//   2. The renderer's graph is static, so a GainNode.disconnect() would silence that node for the
//      WHOLE render, before the disconnect as well as after. The engine disconnects a piece's gain
//      only after fading it to 0.0001 (-80 dB), so here disconnect() is recorded and not applied.
//
// USAGE
//   node scripts/music-journey.mjs <outdir> [--journey <name>|all] [--src <dir with music.js>]
//                                   [--audio] [--gain-db N] [--sting <name>]
//   --journey   walk, flip, popback, teleport, death, dying, boss, bossdeep, bosshigh, flap, depths,
//               descent, worldtree, title (JOURNEYS below), a comma list, or all
//   --audio     also write <journey>.wav (the mix, at the game's level plus --gain-db)
//   --sting     the death sting a 'die' step plays (audio.js DEATH_STINGS; default: what
//               sfx.death() plays). A 'die' step plays the game's death sound, as net.js does,
//               then tells the music; an older --src plays its own death sound
//   --peaks     print the loudest individual voices of the mix
//   Writes <outdir>/<journey>.json (events, piece instances, level timeline, findings) and prints a
//   summary of every transition: fade times, silences, overlaps, hard starts, restarts.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const VALUED = new Set(['--journey', '--src', '--gain-db', '--rng', '--sting']);
const OUT = argv.find((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1]));
if (!OUT) { console.error('usage: node scripts/music-journey.mjs <outdir> [--journey name|all] [--src dir] [--audio]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const SR = 44100;

// Reproducible: the voices' small randomness comes from a seeded Math.random.
{
  let s = (Number(flag('--rng', 1)) >>> 0) || 1;
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const H = await import(pathToFileURL(path.join(ROOT, 'scripts', 'audio-offline.mjs')));
const { OfflineCtx, Param, GainNode, writeWav, meter } = H;

// --- the two spec-equivalences (see the header) --------------------------------------------
for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) {
  const orig = Param.prototype[m];
  Param.prototype[m] = function (v, t, ...rest) {
    if (!this.events.length && t > 0) {
      this.events.push({ k: 'set', v: this._v, t: 0 });
      // A note's envelope begins with a set AT its source's start, and the renderer's first sample
      // of that source can land a float's rounding before it: hold the set's value from two
      // samples earlier, so that sample reads the envelope and not the intrinsic 1 (a click).
      if (m === 'setValueAtTime') this.events.push({ k: 'set', v, t: Math.max(0, t - 2 / SR) });
      this._sorted = null;
    }
    return orig.call(this, v, t, ...rest);
  };
}
GainNode.prototype.disconnect = function () { this._disconnectedAt = this.ctx.currentTime; };

// --- the browser the engine expects ---------------------------------------------------------
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const bossBar = { style: { display: 'none' } };
const bossFill = { style: { width: '100%' } }; // hud.js draws the boss's health here
globalThis.window = globalThis.window || {};
globalThis.document = { hidden: false, getElementById: (id) => (id === 'boss-bar' ? bossBar : id === 'boss-fill' ? bossFill : null) };
let ctx = null;
globalThis.window.AudioContext = function JourneyAudioContext() { return ctx; };

const SRC = path.resolve(flag('--src', path.join(ROOT, 'public', 'js')));
const M = await import(pathToFileURL(path.join(SRC, 'music.js')));
const AUD = await import(pathToFileURL(path.join(SRC, 'audio.js')));

// --- fake timers on a virtual clock (installed AFTER the imports: module loading is untouched) ---
let vnow = 0, timerId = 1;
const timers = [];
globalThis.setInterval = (fn, ms) => { const t = { id: timerId++, fn, every: ms / 1000, next: vnow + ms / 1000 }; timers.push(t); return t.id; };
globalThis.setTimeout = (fn, ms = 0) => { const t = { id: timerId++, fn, every: 0, next: vnow + ms / 1000 }; timers.push(t); return t.id; };
globalThis.clearInterval = globalThis.clearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
function advanceTo(to, onTick) {
  for (;;) {
    let due = null;
    for (const t of timers) if (t.next <= to + 1e-9 && (!due || t.next < due.next)) due = t;
    if (!due) break;
    vnow = due.next; ctx.__setTime(vnow);
    if (due.every) due.next += due.every; else timers.splice(timers.indexOf(due), 1);
    due.fn();
    if (onTick) onTick(vnow);
  }
  vnow = to; ctx.__setTime(to);
}

// --- the journeys ---------------------------------------------------------------------------
// Each step is [time, action, arg]. 'zone' is main.js loadZone's setZoneMusic(z.id); 'boss' sets
// the boss bar's display, which tick() reads; 'die' / 'respawn' / 'travel' call the engine's
// moment hooks when this music.js has them (the transition work adds them) and are otherwise
// what the game does today: nothing until the respawn's zone load.
export const JOURNEYS = {
  walk: { title: 'Walking from the Meadow into the Drey', len: 80,
    steps: [[0, 'zone', 'meadow'], [42, 'zone', 'drey']] },
  flip: { title: 'Back and forth over the Meadow and Bramblewood boundary', len: 70,
    steps: [[0, 'zone', 'meadow'], [24, 'zone', 'bramblewood'], [30, 'zone', 'meadow'], [36, 'zone', 'bramblewood'], [44, 'zone', 'meadow']] },
  popback: { title: 'Stepping into the Drey and straight back out to the Meadow', len: 60,
    steps: [[0, 'zone', 'meadow'], [30, 'zone', 'drey'], [32.5, 'zone', 'meadow']] },
  teleport: { title: 'A portal: the Mossy Cellar, then home to the Drey', len: 70,
    steps: [[0, 'zone', 'cellar'], [30, 'travel', null], [31, 'zone', 'drey']] },
  death: { title: 'Dying in the Tangled Warren and waking in the Drey', len: 70,
    steps: [[0, 'zone', 'warren'], [24, 'die', null], [29, 'respawn', null], [29, 'zone', 'drey']] },
  boss: { title: 'A boss fight in the Mossy Cellar: it engages, then falls', len: 85,
    steps: [[0, 'zone', 'cellar'], [16, 'boss', true], [16.5, 'hurt', 92], [30, 'hurt', 55], [44, 'hurt', 12], [52, 'boss', false]] },
  flap: { title: 'Walking along the edge of a boss\'s notice (the bar flickers)', len: 50,
    steps: [[0, 'zone', 'cellar'], [14, 'boss', true], [15, 'boss', false], [16.5, 'boss', true], [17, 'boss', false], [19, 'boss', true], [20.5, 'boss', false], [22, 'boss', true], [22.75, 'boss', false]] },
  depths: { title: 'Descending the Endless Depths, a landing every 15 s', len: 70,
    steps: [[0, 'zone', 'depths:0'], [15, 'zone', 'depths:1'], [30, 'zone', 'depths:2'], [45, 'zone', 'depths:3']] },
  descent: { title: 'Down the Endless Depths: the Root, Fungal, Crystal and Ember Strata and the Dark Below, a landing every 12 s', len: 300,
    steps: Array.from({ length: 21 }, (_, i) => [i * 12, 'zone', `depths:${i + 1}`]) },
  worldtree: { title: 'Up the World Tree: the Summit Hold, the Roothold, the Underbough, the Spiral, Crownreach, the Sunthrone', len: 300,
    steps: [[0, 'zone', 'summithold'], [20, 'zone', 'elderwood1'], [75, 'zone', 'elderwood2'], [130, 'zone', 'elderwood3'], [185, 'zone', 'elderwood4'], [240, 'zone', 'elderwood5']] },
  bossdeep: { title: 'A boss fight in the Rotheart (the deep places\' boss track)', len: 85,
    steps: [[0, 'zone', 'rotheart'], [16, 'boss', true], [16.5, 'hurt', 92], [30, 'hurt', 55], [44, 'hurt', 12], [52, 'boss', false]] },
  bosshigh: { title: 'A boss fight in Crownreach (the heights\' boss track)', len: 85,
    steps: [[0, 'zone', 'elderwood4'], [16, 'boss', true], [16.5, 'hurt', 92], [30, 'hurt', 55], [44, 'hurt', 12], [52, 'boss', false]] },
  // the moment of a death, short: the Warren's music, the sting, the fade, the quiet
  dying: { title: 'The moment of a death in the Tangled Warren', len: 24,
    steps: [[0, 'zone', 'warren'], [14, 'die', null]] },
  title: { title: 'The title screen, then the First Hollow', len: 45,
    steps: [[0, 'title', null], [14, 'zone', 'firsthollow']] },
};

function run(name) {
  const J = JOURNEYS[name];
  ctx = new OfflineCtx(SR);
  timers.length = 0; vnow = 0; ctx.__setTime(0);
  bossBar.style.display = 'none';
  const { musicBus } = AUD.getAudioNodes();
  // instances: one per piece gain the engine creates (a gain connected into the duck stage)
  const instances = [];
  const events = [];
  // Every piece instance any player starts (the zone's, a fight's, one fading out), found by its
  // gain. An engine that predates __getEngine has one player, read through __getPlayer.
  const seenGains = new Set();
  const watch = (t) => {
    const E = M.__getEngine ? M.__getEngine() : { player: M.__getPlayer(), outgoing: [], fight: null };
    for (const p of [E.player, E.fight && E.fight.player, ...(E.outgoing || [])]) {
      if (!p || !p.piece || !p.gain || seenGains.has(p.gain)) continue;
      seenGains.add(p.gain);
      instances.push({ name: p.piece.name, id: p.piece.id || null, zone: p.zoneId, gain: p.gain, scheduledAt: +t.toFixed(3), firstNote: +p.nextStepTime.toFixed(3), fight: p.zoneId === 'fight' });
      events.push({ t: +t.toFixed(3), what: 'piece-start', name: p.piece.name, zone: p.zoneId });
    }
  };
  for (const [at, action, arg] of J.steps) {
    advanceTo(at, watch);
    events.push({ t: at, what: action, arg });
    if (action === 'zone') M.setZoneMusic(arg);
    else if (action === 'title') M.setTitleMusic();
    else if (action === 'boss') { bossBar.style.display = arg ? 'block' : 'none'; if (!arg) bossFill.style.width = '100%'; }
    else if (action === 'hurt') bossFill.style.width = `${arg}%`;
    else if (action === 'die') {
      // what net.js does on a death: the death sound in the effects mix, then the music's moment
      const sting = flag('--sting', null);
      if (sting && AUD.deathSting) AUD.deathSting(sting); else if (AUD.sfx && AUD.sfx.death) AUD.sfx.death();
      if (M.setMusicMoment) M.setMusicMoment('death');
    }
    else if (action === 'respawn' && M.setMusicMoment) M.setMusicMoment('respawn');
    else if (action === 'travel' && M.setMusicMoment) M.setMusicMoment('travel');
    watch(at);
  }
  advanceTo(J.len, watch);

  // --- render: the mix, then each instance on its own ---------------------------------------
  const all = ctx._sources.slice();
  const reaches = (node, target, seen = new Set()) => {
    if (node === target) return true;
    if (!node || seen.has(node) || !node.outs) return false;
    seen.add(node);
    return node.outs.some((n) => reaches(n, target, seen));
  };
  const renderLen = J.len + 0.5;
  const peaks = argv.includes('--peaks') ? [] : null;
  const mix = ctx.render(renderLen, peaks);
  if (peaks) { // the loudest individual voices: the fastest way to find a voice that misbehaves
    peaks.sort((a, b) => b.peak - a.peak);
    for (const v of peaks.slice(0, 6)) console.log(`   loudest voice ${v.peak} at ${v.t} s: ${v.kind} ${v.chain}`);
  }
  const WIN = 0.1, nWin = Math.floor(renderLen / WIN);
  const dbSeries = (buf) => Array.from({ length: nWin }, (_, w) => {
    let s = 0; const i0 = Math.floor(w * WIN * SR), i1 = Math.floor((w + 1) * WIN * SR);
    for (let i = i0; i < i1; i++) s += buf[i] * buf[i];
    return +(10 * Math.log10(s / (i1 - i0) + 1e-12)).toFixed(1);
  });
  const mixDb = dbSeries(mix);
  for (const inst of instances) {
    ctx._sources = all.filter((s) => s.outs.some((n) => reaches(n, inst.gain)));
    const buf = ctx.render(renderLen);
    inst.db = dbSeries(buf);
    const g = inst.gain.gain;
    inst.automation = g.events.map((e) => ({ k: e.k, v: +e.v.toPrecision(3), t: +e.t.toFixed(3) }));
    inst.disconnectedAt = inst.gain._disconnectedAt ?? null;
    delete inst.gain;
  }
  ctx._sources = all;
  return { name, title: J.title, len: J.len, steps: J.steps, events, instances, mixDb, win: WIN, mix };
}

// --- findings -------------------------------------------------------------------------------
// A piece instance is AUDIBLE in a window when it is within 30 dB of its own typical level.
function analyse(r) {
  const out = [];
  const typical = (db) => { const v = db.filter((x) => x > -100).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length * 0.7)] : -120; };
  for (const inst of r.instances) {
    const ty = typical(inst.db);
    inst.typicalDb = ty;
    const on = inst.db.map((x) => x > ty - 30);
    const first = on.indexOf(true), last = on.lastIndexOf(true);
    inst.audibleFrom = first < 0 ? null : +(first * r.win).toFixed(1);
    inst.audibleTo = last < 0 ? null : +((last + 1) * r.win).toFixed(1);
    // the fade-in: how long from the first note until within 3 dB of typical
    const near = inst.db.findIndex((x, i) => i >= first && x > ty - 3);
    inst.riseSec = first < 0 || near < 0 ? null : +((near - first) * r.win).toFixed(1);
    // the fade-out, if the engine faded it: the automation's ramp to near zero
    const ramp = inst.automation.find((e) => (e.k === 'lin' || e.k === 'exp' || e.k === 'tgt') && e.v <= 0.001);
    if (ramp) {
      const startEv = inst.automation.filter((e) => e.t <= ramp.t && e.k === 'set').pop();
      inst.fadeOut = { from: startEv ? startEv.t : null, to: ramp.t, sec: startEv ? +(ramp.t - startEv.t).toFixed(2) : null, shape: ramp.k };
    }
  }
  // restarts: a piece begun again from its top while (or soon after) an earlier instance played
  const byName = {};
  for (const inst of r.instances) (byName[inst.name] ||= []).push(inst);
  for (const [name, list] of Object.entries(byName)) {
    for (let i = 1; i < list.length; i++) {
      const gap = list[i].firstNote - (list[i - 1].audibleTo ?? list[i - 1].firstNote);
      if (gap < 30) out.push({ kind: 'restart', t: list[i].firstNote, msg: `${name} starts again from the top ${gap < 0 ? 'while the previous one is still sounding' : `${gap.toFixed(1)} s after it stopped`}` });
    }
  }
  // overlaps: two instances audible together, and how long
  for (let i = 0; i < r.instances.length; i++) {
    for (let j = i + 1; j < r.instances.length; j++) {
      const a = r.instances[i], b = r.instances[j];
      if (a.audibleFrom == null || b.audibleFrom == null) continue;
      const lo = Math.max(a.audibleFrom, b.audibleFrom), hi = Math.min(a.audibleTo, b.audibleTo);
      if (hi - lo > 0.25) out.push({ kind: 'overlap', t: lo, msg: `${a.name} and ${b.name} sound together for ${(hi - lo).toFixed(1)} s` });
    }
  }
  // hard starts and hard stops
  for (const inst of r.instances) {
    if (inst.riseSec != null && inst.riseSec < 0.3 && inst.firstNote > 0.5) out.push({ kind: 'hard-start', t: inst.firstNote, msg: `${inst.name} enters at full level (within 3 dB in ${inst.riseSec} s)` });
    if (inst.fadeOut && inst.fadeOut.sec != null && inst.fadeOut.sec < 1) out.push({ kind: 'cut', t: inst.fadeOut.from, msg: `${inst.name} is cut in ${inst.fadeOut.sec} s` });
  }
  // the silence each zone change leaves, and the boss layer's entry and exit
  const changes = r.steps.filter(([, a]) => a === 'zone' || a === 'title');
  for (const [at, , zone] of changes) {
    const next = r.instances.find((x) => x.scheduledAt >= at - 1e-6);
    const prev = r.instances.filter((x) => x.scheduledAt < at).pop();
    const nextChange = changes.find(([t2]) => t2 > at);
    // a piece faded at THIS change, or brought back up (its gain rising again within a second)
    // (a fade that was later reversed leaves no ramp to zero behind, but the engine's ramps always
    // begin with a set at the moment they start, and a piece that simply carries on gets none)
    const fadedHere = r.instances.find((x) => (x.fadeOut && Math.abs(x.fadeOut.from - at) < 0.3)
      || (x.scheduledAt < at && x.automation.some((e) => e.k === 'set' && Math.abs(e.t - at) < 0.3)));
    const revived = r.instances.find((x) => x.automation.some((e) => e.k === 'exp' && e.v > 0.01 && Math.abs(e.t - at - (x.reviveSec ?? 2)) < 1.5)
      && x.automation.some((e) => e.k === 'set' && Math.abs(e.t - at) < 0.05));
    if (!next || (nextChange && next.scheduledAt >= nextChange[0])) {
      const playing = r.instances.filter((x) => x.scheduledAt < at && (x.audibleTo ?? 0) > at + 1).pop();
      const what = revived ? `${revived.name} comes back up (revived mid-fade, no restart)`
        : fadedHere ? `${fadedHere.name} begins to fade; the next change comes before any new music`
          : playing ? `${playing.name} carries on (no fade, no restart)` : 'no new piece starts';
      out.push({ kind: 'transition', t: at, msg: `-> ${zone}: ${what}` });
      continue;
    }
    const prevEnd = prev ? Math.min(prev.audibleTo ?? at, prev.fadeOut ? prev.fadeOut.to : Infinity) : at;
    const gap = next.firstNote - prevEnd;
    out.push({ kind: 'transition', t: at, msg: `-> ${zone}: ${prev ? `${prev.name} ${prev.fadeOut ? `fades over ${prev.fadeOut.sec} s (${prev.fadeOut.shape})` : 'is not faded'}` : 'from silence'}, ${gap >= 0 ? `${gap.toFixed(1)} s of no music` : `${(-gap).toFixed(1)} s of overlap`}, then ${next.name} (${next.zone}) at ${next.firstNote} s, rising to its level in ${next.riseSec} s` });
  }
  const bossOn = r.steps.filter(([, a, v]) => a === 'boss' && v).map(([t]) => t);
  const bossOff = r.steps.filter(([, a, v]) => a === 'boss' && !v).map(([t]) => t);
  if (bossOn.length) {
    const w = (t) => Math.round(t / r.win);
    for (const t of bossOn) out.push({ kind: 'boss-on', t, msg: `boss bar up at ${t} s: mix ${r.mixDb.slice(w(t) - 10, w(t)).reduce((a, b) => a + b, 0) / 10 | 0} dB before, ${r.mixDb.slice(w(t) + 3, w(t) + 13).reduce((a, b) => a + b, 0) / 10 | 0} dB after` });
    for (const t of bossOff) out.push({ kind: 'boss-off', t, msg: `boss bar down at ${t} s: mix ${r.mixDb.slice(w(t) - 10, w(t)).reduce((a, b) => a + b, 0) / 10 | 0} dB before, ${r.mixDb.slice(w(t) + 3, w(t) + 13).reduce((a, b) => a + b, 0) / 10 | 0} dB after` });
  }
  return out.sort((a, b) => a.t - b.t);
}

const which = flag('--journey', 'all');
const names = which === 'all' ? Object.keys(JOURNEYS) : which.split(',');
const gainDb = Number(flag('--gain-db', 0));
// audio.js and music.js each hold ONE context and one engine state for the life of the module, as
// in a tab, so each journey runs in its own process: a fresh page load per journey.
if (names.length > 1) {
  const { execFileSync } = await import('node:child_process');
  for (const name of names) {
    const args = argv.filter((a, i) => a !== '--journey' && argv[i - 1] !== '--journey');
    process.stdout.write(execFileSync(process.execPath, [fileURLToPath(import.meta.url), ...args, '--journey', name], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  }
  process.exit(0);
}
for (const name of names) {
  if (!JOURNEYS[name]) { console.error(`unknown journey '${name}' (${Object.keys(JOURNEYS).join(', ')})`); process.exit(2); }
  const r = run(name);
  const findings = analyse(r);
  console.log(`\n== ${name}: ${r.title} (${path.relative(ROOT, SRC) || SRC})`);
  for (const inst of r.instances) console.log(`   piece ${inst.name.padEnd(18)} [${inst.zone}] first note ${String(inst.firstNote).padStart(6)} s, audible ${inst.audibleFrom}-${inst.audibleTo} s, rise ${inst.riseSec} s${inst.fadeOut ? `, fade-out ${inst.fadeOut.from}->${inst.fadeOut.to} s (${inst.fadeOut.shape})` : ''}`);
  for (const f of findings) console.log(`   ${String(f.t).padStart(6)} s  ${f.kind.padEnd(10)} ${f.msg}`);
  const json = { name, title: r.title, len: r.len, steps: r.steps, events: r.events, findings, win: r.win, mixDb: r.mixDb,
    instances: r.instances.map(({ db, ...rest }) => ({ ...rest, db })) };
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(json));
  if (argv.includes('--audio')) {
    const g = Math.pow(10, gainDb / 20);
    const buf = r.mix; for (let i = 0; i < buf.length; i++) buf[i] *= g;
    writeWav(path.join(OUT, `${name}.wav`), buf, SR);
    const m = meter(buf, SR, 0);
    console.log(`   wrote ${name}.wav (L50 ${m.l50}, peak ${m.peak} dBFS)`);
  }
}
