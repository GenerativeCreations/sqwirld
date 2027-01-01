globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = {};
globalThis.document = { hidden: false };

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const H = await import('../scripts/audio-offline.mjs');
const { OfflineCtx, AudioBuffer, Param } = H;

let problems = 0;
const fail = (m) => { console.log('  ✗ ' + m); problems++; };
const pass = (m) => console.log('  ✓ ' + m);
const peakOf = (a) => { let p = 0; for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i])); return p; };
const SR = 44100;

// Deterministic Math.random, so a borderline run is the same run every time.
{
  let s = 7;
  Math.random = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- 1. The harness refuses what a browser refuses ---------------------------------------
// [what, action, the error a browser raises (constructor name or DOMException name)]
{
  const c = new OfflineCtx(SR);
  const buf = c.createBuffer(1, 128, SR);
  const g = c.createGain(), o = c.createOscillator(), f = c.createBiquadFilter();
  const p = c.createStereoPanner(), src = c.createBufferSource();
  let checks = 0;
  const expectThrow = (what, fn, want) => {
    checks++;
    try { fn(); } catch (e) {
      const got = e instanceof DOMException ? e.name : e.constructor.name;
      if (got !== want) fail(`harness: ${what} threw ${got}, a browser throws ${want}`);
      return;
    }
    fail(`harness: ${what} did not throw — a browser throws ${want}; the harness is permissive again`);
  };
  // read-only attributes (getter-only accessors, as in a browser)
  expectThrow('AudioBuffer.sampleRate = x', () => { buf.sampleRate = 48000; }, 'TypeError');
  expectThrow('AudioBuffer.length = x', () => { buf.length = 1; }, 'TypeError');
  expectThrow('AudioBuffer.duration = x', () => { buf.duration = 1; }, 'TypeError');
  expectThrow('AudioBuffer.numberOfChannels = x', () => { buf.numberOfChannels = 2; }, 'TypeError');
  expectThrow('context.sampleRate = x', () => { c.sampleRate = 48000; }, 'TypeError');
  expectThrow('context.currentTime = x', () => { c.currentTime = 1; }, 'TypeError');
  expectThrow('context.destination = x', () => { c.destination = null; }, 'TypeError');
  expectThrow('GainNode.gain = x', () => { g.gain = 0.5; }, 'TypeError');
  expectThrow('OscillatorNode.frequency = x', () => { o.frequency = 440; }, 'TypeError');
  expectThrow('OscillatorNode.detune = x', () => { o.detune = 0; }, 'TypeError');
  expectThrow('BiquadFilterNode.frequency = x', () => { f.frequency = 1000; }, 'TypeError');
  expectThrow('BiquadFilterNode.Q = x', () => { f.Q = 1; }, 'TypeError');
  expectThrow('BiquadFilterNode.gain = x', () => { f.gain = 1; }, 'TypeError');
  expectThrow('StereoPannerNode.pan = x', () => { p.pan = 0; }, 'TypeError');
  expectThrow('AudioBufferSourceNode.playbackRate = x', () => { src.playbackRate = 1; }, 'TypeError');
  expectThrow('AudioNode.context = x', () => { g.context = null; }, 'TypeError');
  expectThrow('AudioParam.defaultValue = x', () => { g.gain.defaultValue = 1; }, 'TypeError');
  // WebIDL float/double rules and the spec's RangeErrors
  expectThrow('AudioParam.value = NaN', () => { g.gain.value = NaN; }, 'TypeError');
  expectThrow('setValueAtTime(NaN, t)', () => g.gain.setValueAtTime(NaN, 0), 'TypeError');
  expectThrow('linearRampToValueAtTime(v, Infinity)', () => g.gain.linearRampToValueAtTime(1, Infinity), 'TypeError');
  expectThrow('setValueAtTime(v, -1)', () => g.gain.setValueAtTime(1, -1), 'RangeError');
  expectThrow('exponentialRampToValueAtTime(0, t)', () => g.gain.exponentialRampToValueAtTime(0, 1), 'RangeError');
  expectThrow('setTargetAtTime(v, t, -1)', () => g.gain.setTargetAtTime(1, 0, -1), 'RangeError');
  // the spec's InvalidStateErrors
  const o2 = c.createOscillator();
  expectThrow('stop() before start()', () => o2.stop(1), 'InvalidStateError');
  o2.start(0);
  expectThrow('start() twice', () => o2.start(0), 'InvalidStateError');
  expectThrow('start(NaN)', () => c.createOscillator().start(NaN), 'TypeError');
  expectThrow('start(-1)', () => c.createOscillator().start(-1), 'RangeError');
  expectThrow("OscillatorNode.type = 'custom'", () => { o.type = 'custom'; }, 'InvalidStateError');
  src.buffer = buf;
  expectThrow('a second buffer on one source', () => { src.buffer = c.createBuffer(1, 8, SR); }, 'InvalidStateError');
  expectThrow('a plain object as a buffer', () => { c.createBufferSource().buffer = { length: 8 }; }, 'TypeError');
  expectThrow('createBuffer with 0 frames', () => c.createBuffer(1, 0, SR), 'NotSupportedError');
  expectThrow('createBuffer at 1 Hz', () => c.createBuffer(1, 8, 1), 'NotSupportedError');
  expectThrow('getChannelData past the last channel', () => buf.getChannelData(1), 'IndexSizeError');
  // ...and what a browser quietly allows, it allows
  o.type = 'no-such-wave';
  if (o.type !== 'sine') fail(`harness: an invalid OscillatorNode.type changed the type to '${o.type}' — WebIDL ignores an invalid enum value`);
  if (g.connect(g.gain) !== undefined) fail('harness: connect(AudioParam) returned something — a browser returns undefined, so nothing may chain off it');
  if (g.connect(f) !== f) fail('harness: connect(node) must return the node, so chains work');
  if (!(buf.duration === 128 / SR && buf.length === 128 && buf.sampleRate === SR && buf.numberOfChannels === 1)) fail('harness: AudioBuffer attributes read back wrong');
  // Unimplemented-but-valid features fail loudly instead of rendering as something else.
  {
    const c2 = new OfflineCtx(SR);
    const osc = c2.createOscillator(), pk = c2.createBiquadFilter();
    pk.type = 'peaking';
    if (pk.type !== 'peaking') fail('harness: a valid filter type was refused');
    osc.connect(pk).connect(c2.destination); osc.start(0);
    let threw = false;
    try { c2.render(0.01); } catch (e) { threw = /does not implement/.test(e.message); }
    if (!threw) fail('harness: rendering a peaking filter did not fail loudly — it would have rendered as a lowpass');
  }
  if (!problems) pass(`the harness refuses what a browser refuses (${checks} throws checked: read-only attributes, non-finite and negative times, ramps to 0, start/stop order, buffer rules), allows what a browser allows, and fails loudly on what it does not implement`);
}

// --- 2. Every orchestral voice, the noise voices by name -----------------------------------
const O = await import('../public/js/orchestra.js');
// Drive one instrument three times on ONE context (so the pooled noise buffer is built once and
// then REUSED, which is the path the bug was on) and render it.
function driveOrch(mod, ctx, inst) {
  mod.setOrchestraContext(ctx);
  const dest = ctx.createGain();
  dest.connect(ctx.destination);
  const r = O.ORCH_RANGES[inst];
  const midi = inst === 'cym' ? null : Math.round((r[0] + r[1]) / 2);
  for (const [i, when] of [0.1, 1.1, 2.1].entries()) {
    mod.scheduleOrchNote(dest, { inst, midi, vel: 0.8, dur: 4, vowel: 'oo', jit: 11 + i }, when, 0.9);
  }
}
const NOISE_VOICES = ['pizz', 'wood', 'timp', 'cym'];
{
  const noisy = [], threw = [];
  for (const inst of Object.keys(O.ORCH_RANGES)) {
    const ctx = new OfflineCtx(SR);
    let sources = 0;
    const make = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => { sources++; return make(); };
    try {
      driveOrch(O, ctx, inst);
    } catch (e) {
      fail(`orchestra: scheduling '${inst}' threw ${e.constructor.name}: ${e.message} — in a browser this note, and the rest of its step, is lost`);
      threw.push(inst);
      continue;
    }
    if (sources) noisy.push(inst);
    let out;
    try { out = ctx.render(3.4); } catch (e) { fail(`orchestra: rendering '${inst}' threw: ${e.message}`); continue; }
    if (!(peakOf(out) > 1e-4)) fail(`orchestra: '${inst}' rendered silence`);
  }
  for (const v of NOISE_VOICES) if (!noisy.includes(v) && !threw.includes(v)) fail(`orchestra: '${v}' made no noise source — it is meant to go through noiseVoice, so this check is not exercising the path the bug was on`);
  if (!problems) pass(`every orchestral voice schedules and renders three times on one context without a throw (${Object.keys(O.ORCH_RANGES).join(', ')}); the noise voices exercised: ${noisy.join(', ')}`);
}

// --- 3. PROVEN-FAIL: the old line, back in a copy of orchestra.js --------------------------
{
  const src = fs.readFileSync(path.join(ROOT, 'public/js/orchestra.js'), 'utf8');
  const anchor = /(function poolNoise\(\) \{[\s\S]*?\n)(  return noiseBuf;\n\})/;
  if (!anchor.test(src)) {
    fail('proven-fail: poolNoise() no longer ends in `return noiseBuf;` — update the anchor so this check still re-creates the old line');
  } else if (/noiseBuf\.sampleRate\s*=/.test(src)) {
    fail('orchestra.js assigns noiseBuf.sampleRate — a read-only attribute; this throws on every noise voice in a browser');
  } else {
    const old = src.replace(anchor, '$1  noiseBuf.sampleRate = ctx.sampleRate;\n$2');
    const load = (tag) => import('data:text/javascript;base64,' + Buffer.from(old + `\n// ${tag}\n`).toString('base64'));
    // In the faithful harness, the old line throws: exactly Chromium's TypeError.
    const oldMod = await load('faithful');
    let err = null;
    try { driveOrch(oldMod, new OfflineCtx(SR), 'pizz'); } catch (e) { err = e; }
    if (!(err instanceof TypeError && /sampleRate/.test(err.message))) {
      fail(`proven-fail: the old poolNoise line did NOT throw in the harness (got ${err ? err.message : 'no error'}) — the harness has gone permissive and would miss the bug again`);
    } else {
      pass(`PROVEN-FAIL: the old poolNoise line, put back, throws in the harness exactly as in Chromium ("${err.message}")`);
    }
    // ...and in the permissive stand-in the harness USED to be (createBuffer returning a plain
    // object), the same line passes silently. That is the gap this file closes.
    const oldMod2 = await load('permissive');
    const stubParam = () => ({ value: 0, setValueAtTime() { return this; }, linearRampToValueAtTime() { return this; }, exponentialRampToValueAtTime() { return this; }, setTargetAtTime() { return this; }, cancelScheduledValues() { return this; } });
    const stubNode = () => ({ connect(d) { return d; }, disconnect() {}, start() {}, stop() {}, gain: stubParam(), frequency: stubParam(), detune: stubParam(), Q: stubParam(), type: '' });
    const permissive = {
      sampleRate: SR, currentTime: 0, destination: stubNode(),
      createGain: stubNode, createBiquadFilter: stubNode, createOscillator: stubNode, createBufferSource: stubNode,
      createBuffer: (ch, len, sr) => { const d = new Float32Array(len); return { length: len, sampleRate: sr, getChannelData: () => d }; },
    };
    let permErr = null;
    try {
      oldMod2.setOrchestraContext(permissive);
      oldMod2.scheduleOrchNote(permissive.createGain(), { inst: 'pizz', midi: 60, vel: 0.8, dur: 4, jit: 1 }, 0.1, 0.5);
    } catch (e) { permErr = e; }
    if (permErr) fail(`proven-gap: the permissive stand-in threw (${permErr.message}) — this check no longer shows why the bug went unseen`);
    else pass('PROVEN-GAP: the same old line passes silently against a plain-object buffer, which is what the harness used to hand out, and why no test saw it');
  }
}

// --- 4. Every piece any zone can play, every bed, every effect -----------------------------
const MUSIC = await import('../public/js/music.js');
const AMB = await import('../public/js/ambient.js');
const { ZONE_DEFS } = await import('../shared/dungeon.js');
{
  const zones = [MUSIC.TITLE_ZONE || 'title', ...Object.keys(ZONE_DEFS), 'depths:0', 'depths:7', 'climb:1', 'climb:12'];
  const pieces = new Map();
  for (const z of zones) for (const p of MUSIC.piecesForZone(z)) if (!pieces.has(p)) pieces.set(p, z);
  for (const p of O.ORCH_PIECES) if (!pieces.has(p)) pieces.set(p, 'orchestra');
  // ...and the boss music (the danger family), which no zone's rotation lists: it plays when a fight
  // starts (music.js BOSS).
  for (const p of MUSIC.DANGER_PIECES || []) if (!pieces.has(p)) pieces.set(p, 'danger');
  for (const p of MUSIC.BAND_PIECES || []) if (!pieces.has(p)) pieces.set(p, `band ${p.band}`);
  let scheduledNotes = 0, n = 0;
  for (const [p, z] of pieces) {
    for (const boss of [false, true]) {
      const ctx = new OfflineCtx(SR);
      MUSIC.__installRenderContext(ctx);
      const g = ctx.createGain(); g.connect(ctx.destination);
      try {
        // The WHOLE pass is scheduled (every note's voice builds its graph now, which is where a
        // browser throws), then a 1.5 s window is rendered (where the render-side checks live).
        MUSIC.__renderPiece(p, g, 0, p.totalSteps, { boss });
        scheduledNotes += boss ? 0 : p.notes.length;
      } catch (e) {
        fail(`music: scheduling '${p.name}' (${z}${boss ? ', boss option' : ''}) threw ${e.constructor.name}: ${e.message}`);
        continue;
      }
      if (boss) continue;
      try { ctx.render(1.5); } catch (e) { fail(`music: rendering '${p.name}' threw: ${e.message}`); }
      n++;
    }
  }
  if (!problems) pass(`every piece any zone can play (${n} pieces, ${scheduledNotes} notes) schedules a whole pass without a throw, with and without the boss drive`);

  let beds = 0;
  for (const z of [...Object.keys(ZONE_DEFS), 'depths:3', 'climb:5', 'some-future-zone']) {
    const ctx = new OfflineCtx(SR);
    AMB.__installRenderContext(ctx);
    try {
      AMB.__renderBed(z, ctx.destination, { events: 30 });
      ctx.render(0.25);
      beds++;
    } catch (e) { fail(`ambience: the ${z} bed threw ${e.constructor.name}: ${e.message}`); }
  }
  if (!problems) pass(`every ambience bed (${beds}) builds with 30 s of its one-shot events and renders without a throw`);

  const ctx = new OfflineCtx(SR);
  globalThis.window.AudioContext = function RenderAudioContext() { return ctx; };
  const AUD = await import('../public/js/audio.js');
  AUD.getAudioNodes();
  let fx = 0;
  for (const name of Object.keys(AUD.sfx)) {
    ctx._sources = [];
    ctx.__setTime(0.05);
    try {
      AUD.sfx[name]();
      ctx.__setTime(0);
      if (!(peakOf(ctx.render(2)) > 1e-4)) fail(`sfx.${name} rendered silence`);
      fx++;
    } catch (e) { fail(`sfx.${name} threw ${e.constructor.name}: ${e.message}`); }
  }
  // ...and every take of the death sting the listening page offers, not only the default.
  for (const name of Object.keys(AUD.DEATH_STINGS || {})) {
    ctx._sources = [];
    ctx.__setTime(0.05);
    try {
      AUD.deathSting(name);
      ctx.__setTime(0);
      if (!(peakOf(ctx.render(2)) > 1e-4)) fail(`death sting '${name}' rendered silence`);
      fx++;
    } catch (e) { fail(`death sting '${name}' threw ${e.constructor.name}: ${e.message}`); }
  }
  if (!problems) pass(`every sound effect and death sting (${fx}) plays and renders without a throw`);
}

console.log(problems ? `\nAUDIO VOICES FAIL (${problems})`
  : '\n✓ audio voices: the harness refuses what a browser refuses; every orchestral voice (pizz, wood, timp, cym by name), every piece, bed and effect runs in it without a throw; the old poolNoise line is proven to throw');
process.exit(problems ? 1 : 0);
