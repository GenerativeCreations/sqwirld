// audio-offline.mjs — the offline Web Audio renderer and the sound-level meter, as a library.
//
// scripts/music-render.mjs used to carry all of this inline. It moved here so a TEST can use it:
// test/audiomix.mjs renders the shipped sound effects, music and ambience at the shipped default
// levels and holds them to a loudness ceiling, and that needs the same renderer and the same
// meter the review tables come from, not a second copy of either. Nothing in the game imports
// this; it is Node-only tooling.
//
// See music-render.mjs's header for what the renderer is (and is not) faithful to.

import fs from 'node:fs';


const finite = (v, what) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`Failed to execute '${what}': The provided value is non-finite.`);
  return v;
};
const nonNegTime = (t, what) => {
  finite(t, what);
  if (t < 0) throw new RangeError(`Failed to execute '${what}': The time ${t} is negative.`);
  return t;
};
const domError = (msg, name) => new DOMException(msg, name);

// --- AudioParam: the spec's automation timeline, evaluated at an arbitrary time. --------
export class Param {
  // `mods` are nodes CONNECTED to this param — ambient.js's slow LFOs (`attachLFO`: a sine
  // oscillator through a gain, into the param). Per the spec such a connection is SUMMED
  // onto the param's own value, which is what makes a wind layer's filter cutoff and
  // amplitude drift so the bed never obviously loops. music.js uses no param modulation;
  // the ambient bed is built almost entirely out of it, so --mix needs it.
  // `_i` (the forward-scan cursor used by _automationAt) is declared HERE, not assigned
  // lazily on first use: adding a property to an object mid-loop transitions its hidden
  // class, and doing that to every Param in the graph part-way through a render deoptimises
  // the whole inner loop.
  constructor(v) { this._v = v; this._d = v; this.events = []; this._sorted = null; this.mods = []; this._i = 0; }
  get value() { return this._v; }
  set value(v) { this._v = finite(v, 'AudioParam.value'); }
  get defaultValue() { return this._d; }
  get minValue() { return -3.4028234663852886e38; }
  get maxValue() { return 3.4028234663852886e38; }
  // Sum of every modulator feeding this param at time t, evaluated in CLOSED FORM (see
  // Node.modValue) rather than by the stateful per-sample walk, so a param stays readable
  // at an arbitrary t — which everything else in this renderer assumes.
  modAt(t) { let s = 0; for (const m of this.mods) s += m.modValue(t); return s; }
  setValueAtTime(v, t) {
    finite(v, 'setValueAtTime'); nonNegTime(t, 'setValueAtTime');
    this.events.push({ k: 'set', v, t }); this._sorted = null; return this;
  }
  linearRampToValueAtTime(v, t) {
    finite(v, 'linearRampToValueAtTime'); nonNegTime(t, 'linearRampToValueAtTime');
    this.events.push({ k: 'lin', v, t }); this._sorted = null; return this;
  }
  exponentialRampToValueAtTime(v, t) {
    finite(v, 'exponentialRampToValueAtTime'); nonNegTime(t, 'exponentialRampToValueAtTime');
    if (v === 0) throw new RangeError("Failed to execute 'exponentialRampToValueAtTime': The float target value provided (0) should not be in the range (-1.40130e-45, 1.40130e-45).");
    this.events.push({ k: 'exp', v, t }); this._sorted = null; return this;
  }
  setTargetAtTime(v, t, tc) {
    finite(v, 'setTargetAtTime'); nonNegTime(t, 'setTargetAtTime'); finite(tc, 'setTargetAtTime');
    if (tc < 0) throw new RangeError(`Failed to execute 'setTargetAtTime': Time constant ${tc} is negative.`);
    this.events.push({ k: 'tgt', v, t, tc }); this._sorted = null; return this;
  }
  cancelScheduledValues(t) {
    nonNegTime(t, 'cancelScheduledValues');
    this.events = this.events.filter((e) => e.t < t); this._sorted = null; return this;
  }
  // A modulated param must go down the at() path even with an empty timeline, or its
  // modulation would be dropped in favour of the static `value`.
  get automated() { return this.events.length > 0 || this.mods.length > 0; }
  get firstEventTime() { const ev = this._prep(); return ev.length ? ev[0].t : Infinity; }
  _prep() {
    if (!this._sorted) this._sorted = this.events.slice().sort((a, b) => a.t - b.t);
    return this._sorted;
  }
  at(t) {
    return this._automationAt(t) + (this.mods.length ? this.modAt(t) : 0);
  }
  _automationAt(t) {
    const ev = this._prep();
    if (!ev.length) return this._v;
    // DEVIATION FROM THE SPEC, ASSERTED SAFE. Before the timeline's first event this holds
    // that event's value; the spec holds the node's intrinsic value. Holding the first value
    // keeps a half-sample of rounding at a voice's onset from reading back a gain node's
    // default of 1 as a click — but it is only harmless while every automated param's first
    // event is at or before its source's start time, which render() now checks per source
    // rather than leaving as a claim in a comment.
    if (t < ev[0].t) { this._i = 0; return ev[0].v; }
    // The automation timeline is walked FORWARD, one sample at a time, for the whole life of
    // a source — so resume the scan where it left off instead of restarting at event 0. The
    // orchestral palette's vibrato and per-oscillator drift schedule dozens of events per
    // note, which turned an O(1) read into an O(events) one on every sample. Falls back to a
    // full scan whenever time goes backwards (a second render path over the same node), so
    // it stays exact rather than merely fast.
    let i = this._i;
    if (i >= ev.length || ev[i].t > t) i = 0;
    while (i + 1 < ev.length && ev[i + 1].t <= t) i++;
    this._i = i;
    const cur = ev[i], next = ev[i + 1];
    if (next && (next.k === 'lin' || next.k === 'exp')) {
      const span = next.t - cur.t;
      if (span <= 0) return next.v;
      const f = (t - cur.t) / span;
      if (next.k === 'lin') return cur.v + (next.v - cur.v) * f;
      // (a ramp from 0, or across zero, is a jump in the spec; the clamp approximates that)
      const a = Math.max(1e-9, Math.abs(cur.v)) * Math.sign(cur.v || 1);
      const b = Math.max(1e-9, Math.abs(next.v)) * Math.sign(next.v || 1);
      return a * Math.pow(b / a, f);
    }
    if (cur.k === 'tgt') {
      const prev = i > 0 ? ev[i - 1].v : this._v;
      return cur.v + (prev - cur.v) * Math.exp(-(t - cur.t) / Math.max(1e-6, cur.tc));
    }
    return cur.v;
  }
}

// FAN-OUT. A Web Audio node may feed several destinations at once, and this renderer used to
// keep only the LAST connect() — so a fan-out rendered silently wrong rather than failing.
// The sqwirl choir's formant bank is exactly that shape (one oscillator into three parallel
// bandpass filters), so the fan-out is now modelled: every root-to-destination PATH is
// rendered independently and summed. The graph is linear and feedback-free, so summing
// per-path outputs is exact, not an approximation — the same property that makes
// per-source rendering exact in the first place.
export class Node {
  constructor(ctx) { this.ctx = ctx; this.outs = []; this.ins = []; }
  get context() { return this.ctx; }
  get numberOfInputs() { return 1; }
  get numberOfOutputs() { return 1; }
  // Every AudioParam this node owns, by name — the render's automation check walks these
  // (they are prototype getters, as in a browser, so they are not own enumerable fields).
  _params() { return []; }
  connect(dest) {
    // Connecting to an AudioParam MODULATES it rather than routing audio onward. Such a
    // branch never reaches the destination, so render()'s chain walk drops it — correctly:
    // an LFO is heard only through what it modulates, never directly. And like a browser it
    // returns undefined: only connect(node) chains.
    if (dest instanceof Param) { dest.mods.push(this); return undefined; }
    if (!dest || (!(dest instanceof Node) && !dest._isDest)) throw new TypeError("Failed to execute 'connect' on 'AudioNode': parameter 1 is not of type 'AudioNode'.");
    if (dest.ctx && dest.ctx !== this.ctx) throw domError("Failed to execute 'connect' on 'AudioNode': cannot connect to an AudioNode belonging to a different audio context.", 'InvalidAccessError');
    this.outs.push(dest);
    if (dest instanceof Node) dest.ins.push(this);
    return dest;
  }
  disconnect() { this.outs.length = 0; }
  // A modulator's own output at time t. Closed form and state-free (no phase accumulator),
  // which is exact for the constant-frequency LFOs ambient.js builds and lets a param be
  // sampled at any t, in any order.
  modValue() { return 0; }
}

export class GainNode extends Node {
  constructor(ctx) { super(ctx); this._gain = new Param(1); }
  get gain() { return this._gain; }
  _params() { return [['gain', this._gain]]; }
  // Linear scalar: state-free, so per-source evaluation is exact.
  process(x, t) { const g = this._gain; return x * (g.automated ? g.at(t) : g._v); }
  modValue(t) {
    let s = 0;
    for (const n of this.ins) s += n.modValue(t);
    const g = this._gain;
    return s * (g.automated ? g.at(t) : g._v);
  }
}

// The render is mono, so a StereoPanner cannot place a sound — but it still changes how
// LOUD it is. A mono source through an equal-power panner reaches each ear at cos(pi/4) at
// centre, i.e. half the power an unpanned (both-ears-at-1) source delivers: -3 dB. Modelled
// as that constant, so a panned chitter is not measured 3 dB hotter than the game plays it.
export class StereoPannerNode extends Node {
  constructor(ctx) { super(ctx); this._pan = new Param(0); }
  get pan() { return this._pan; }
  _params() { return [['pan', this._pan]]; }
  process(x) { return x * Math.SQRT1_2; }
  modValue(t) { let s = 0; for (const n of this.ins) s += n.modValue(t); return s * Math.SQRT1_2; }
}

// RBJ biquad with the Web Audio spec's Q conventions (dB resonance for low/highpass, a
// true quality factor for bandpass). Coefficients refresh every COEF_EVERY samples while a
// frequency is sweeping.
const COEF_EVERY = 16;
const BIQUAD_TYPES = ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'];
const BIQUAD_IMPLEMENTED = new Set(['lowpass', 'highpass', 'bandpass']);
export class BiquadNode extends Node {
  constructor(ctx) {
    super(ctx);
    this._type = 'lowpass';
    this._frequency = new Param(350);
    this._Q = new Param(1);
    this._gainP = new Param(0);
    this._detune = new Param(0);
  }
  get type() { return this._type; }
  set type(v) { if (BIQUAD_TYPES.includes(v)) this._type = v; } // WebIDL: an invalid enum value is ignored
  get frequency() { return this._frequency; }
  get Q() { return this._Q; }
  get gain() { return this._gainP; }
  get detune() { return this._detune; }
  _params() { return [['frequency', this._frequency], ['Q', this._Q], ['gain', this._gainP], ['detune', this._detune]]; }
  coefs(f, q, sr) {
    const w0 = 2 * Math.PI * Math.min(Math.max(f, 10), sr * 0.49) / sr;
    const cw = Math.cos(w0), sw = Math.sin(w0);
    let alpha, b0, b1, b2;
    if (this._type === 'bandpass') {
      // Web Audio's bandpass is the constant-0dB-peak form: Q is a true quality factor,
      // so a higher Q narrows the band (a Q-7 woodblock tick is a narrow ping).
      alpha = sw / (2 * Math.max(1e-4, q));
      b0 = alpha; b1 = 0; b2 = -alpha;
    } else {
      alpha = sw / (2 * Math.pow(10, q / 20)); // Q is dB resonance for low/highpass
      if (this._type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
      else { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
    }
    const a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }
  // Per-source filter state (the pad shares one filter between two oscillators; the graph
  // is linear, so independent states that both start at rest sum to the same result).
  newState() {
    if (!BIQUAD_IMPLEMENTED.has(this._type)) throw new Error(`audio-offline: BiquadFilterNode type '${this._type}' is valid Web Audio but this renderer does not implement it; implement it in coefs() before rendering it.`);
    if (this._detune.automated || this._detune._v !== 0) throw new Error('audio-offline: BiquadFilterNode.detune is not implemented by this renderer.');
    return { x1: 0, x2: 0, y1: 0, y2: 0, c: null, n: 0 };
  }
  process(x, t, st) {
    const fq = this._frequency;
    if (!st.c || (fq.automated && st.n % COEF_EVERY === 0)) {
      st.c = this.coefs(fq.automated ? fq.at(t) : fq._v, this._Q._v, this.ctx.sampleRate);
    }
    st.n++;
    const c = st.c;
    // indexed, not destructured: `const [b0,…] = st.c` allocates an iterator per sample,
    // which showed up as ~11% of the render in the GC line of a CPU profile.
    const y = c[0] * x + c[1] * st.x1 + c[2] * st.x2 - c[3] * st.y1 - c[4] * st.y2;
    st.x2 = st.x1; st.x1 = x; st.y2 = st.y1; st.y1 = y;
    return y;
  }
}

// PolyBLEP: cancels the first-order discontinuity of naive square/saw so a bright pluck
// lead doesn't fold aliasing back down into the melody.
function blep(tphase, dt) {
  if (tphase < dt) { const x = tphase / dt; return x + x - x * x - 1; }
  if (tphase > 1 - dt) { const x = (tphase - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

// start()/stop() as AudioScheduledSourceNode defines them: once each, in order, at a finite,
// non-negative time; a bare start() means "now" (currentTime).
class ScheduledSource extends Node {
  constructor(ctx) { super(ctx); this.t0 = 0; this.t1 = Infinity; this._started = false; }
  _start(t, what) {
    if (this._started) throw domError(`Failed to execute 'start' on '${what}': cannot call start more than once.`, 'InvalidStateError');
    nonNegTime(t, 'start');
    this._started = true;
    this.t0 = t;
    this.ctx._sources.push(this);
  }
  stop(t = this.ctx.currentTime) {
    if (!this._started) throw domError("Failed to execute 'stop' on 'AudioScheduledSourceNode': cannot call stop without calling start first.", 'InvalidStateError');
    this.t1 = nonNegTime(t, 'stop');
  }
  get numberOfInputs() { return 0; }
}

const OSC_TYPES = ['sine', 'square', 'sawtooth', 'triangle'];
export class OscNode extends ScheduledSource {
  constructor(ctx) {
    super(ctx);
    this._type = 'sine';
    this._frequency = new Param(440);
    this._detune = new Param(0);
    this.phase = 0;
  }
  get type() { return this._type; }
  set type(v) {
    if (v === 'custom') throw domError("Failed to set the 'type' property on 'OscillatorNode': 'type' cannot be set directly to 'custom'. Use setPeriodicWave() to create a custom Oscillator type.", 'InvalidStateError');
    if (OSC_TYPES.includes(v)) this._type = v; // WebIDL: an invalid enum value is ignored
  }
  get frequency() { return this._frequency; }
  get detune() { return this._detune; }
  _params() { return [['frequency', this._frequency], ['detune', this._detune]]; }
  // ambient.js starts its oscillators with a bare start() — the spec's "now", which for an
  // offline render is currentTime.
  start(t = this.ctx.currentTime) { this._start(t, 'OscillatorNode'); }
  // See Node.modValue. Valid only for an un-automated frequency, which is checked rather
  // than assumed: a swept modulator would need the phase INTEGRAL, not f·(t−t0).
  modValue(t) {
    if (t < this.t0) return 0;
    if (this._frequency.automated) {
      throw new Error('music-render: a modulator oscillator with an automated frequency '
        + 'needs an integrated phase; modValue() only implements the constant-frequency case.');
    }
    const f = this._frequency._v * Math.pow(2, (this._detune._v || 0) / 1200);
    let p = ((t - this.t0) * f) % 1;
    if (p < 0) p += 1;
    switch (this._type) {
      case 'square': return p < 0.5 ? 1 : -1;
      case 'sawtooth': return 2 * p - 1;
      case 'triangle': return 4 * Math.abs(p - 0.5) - 1;
      default: return Math.sin(2 * Math.PI * p);
    }
  }
  sample(t, sr) {
    const fq = this._frequency;
    const f = (fq.automated ? fq.at(t) : fq._v) * Math.pow(2, (this._detune._v || 0) / 1200);
    const dt = f / sr;
    const p = this.phase;
    this.phase += dt; if (this.phase >= 1) this.phase -= 1;
    switch (this._type) {
      case 'square': return (p < 0.5 ? 1 : -1) + blep(p, dt) - blep((p + 0.5) % 1, dt);
      case 'sawtooth': return 2 * p - 1 - blep(p, dt);
      case 'triangle': return 4 * Math.abs(p - 0.5) - 1;
      default: return Math.sin(2 * Math.PI * p);
    }
  }
}

export class BufferSourceNode extends ScheduledSource {
  // `offset` is the spec's second start() argument: where in the buffer playback begins.
  // music.js's kit pools ONE noise buffer and gives every hit its own random offset into
  // it, so honouring this is what keeps the rendered drums from being the same sample.
  constructor(ctx) {
    super(ctx);
    this._buffer = null; this._bufferSet = false; this.offset = 0; this._d = null;
    this.loop = false; // ambient.js's wind layers loop one 2 s noise buffer forever
    this._playbackRate = new Param(1);
    this._detune = new Param(0);
  }
  get buffer() { return this._buffer; }
  set buffer(b) {
    if (b !== null && !(b instanceof AudioBuffer)) throw new TypeError("Failed to set the 'buffer' property on 'AudioBufferSourceNode': The provided value is not of type 'AudioBuffer'.");
    if (b !== null && this._bufferSet) throw domError("Failed to set the 'buffer' property on 'AudioBufferSourceNode': Cannot set buffer to non-null after it has been already been set to a non-null buffer", 'InvalidStateError');
    if (b !== null) this._bufferSet = true;
    this._buffer = b; this._d = null;
  }
  get playbackRate() { return this._playbackRate; }
  get detune() { return this._detune; }
  _params() { return [['playbackRate', this._playbackRate], ['detune', this._detune]]; }
  start(t = this.ctx.currentTime, offset = 0) {
    finite(offset, 'start');
    if (offset < 0) throw new RangeError(`Failed to execute 'start' on 'AudioBufferSourceNode': The offset provided (${offset}) is less than the minimum bound (0).`);
    this._start(t, 'AudioBufferSourceNode');
    this.offset = offset;
  }
  sample(t, sr) {
    if (!this._buffer) return 0;
    if (!this._d) {
      if (this._playbackRate.automated || this._playbackRate._v !== 1 || this._detune.automated || this._detune._v !== 0) {
        throw new Error('audio-offline: AudioBufferSourceNode playbackRate/detune is not implemented by this renderer.');
      }
      this._d = this._buffer.getChannelData(0);
    }
    const d = this._d;
    let i = Math.round((t - this.t0 + this.offset) * sr);
    if (this.loop && d.length) { i %= d.length; if (i < 0) i += d.length; }
    return i >= 0 && i < d.length ? d[i] : 0;
  }
}

// AudioBuffer, as a browser has it: every attribute getter-only, so `buf.sampleRate = x` is a
// TypeError in strict code (the bug this class exists to catch), the constructor validates like
// createBuffer, and getChannelData refuses a channel the buffer does not have.
export class AudioBuffer {
  #ch; #len; #sr; #data;
  constructor({ numberOfChannels = 1, length, sampleRate } = {}) {
    if (!(Number.isInteger(numberOfChannels) && numberOfChannels >= 1 && numberOfChannels <= 32)) throw domError(`Failed to construct 'AudioBuffer': The number of channels provided (${numberOfChannels}) is outside the range [1, 32].`, 'NotSupportedError');
    if (!(Number.isInteger(length) && length >= 1)) throw domError(`Failed to construct 'AudioBuffer': The number of frames provided (${length}) is less than or equal to the minimum bound (0).`, 'NotSupportedError');
    if (!(sampleRate >= 3000 && sampleRate <= 768000)) throw domError(`Failed to construct 'AudioBuffer': The sample rate provided (${sampleRate}) is outside the range [3000, 768000].`, 'NotSupportedError');
    this.#ch = numberOfChannels; this.#len = length; this.#sr = sampleRate;
    this.#data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get sampleRate() { return this.#sr; }
  get length() { return this.#len; }
  get duration() { return this.#len / this.#sr; }
  get numberOfChannels() { return this.#ch; }
  getChannelData(c) {
    if (!(c >= 0 && c < this.#ch)) throw domError(`Failed to execute 'getChannelData' on 'AudioBuffer': channel index (${c}) exceeds number of channels (${this.#ch})`, 'IndexSizeError');
    return this.#data[c];
  }
}

export class OfflineCtx {
  #sr; #now = 0; #dest;
  constructor(sampleRate) {
    this.#sr = finite(sampleRate, 'OfflineCtx');
    this._sources = [];
    this.#dest = { _isDest: true, ctx: this, connect() {} };
  }
  get sampleRate() { return this.#sr; }
  get currentTime() { return this.#now; }
  get destination() { return this.#dest; }
  // HARNESS ONLY: move the clock, the way a fake timer moves a fake clock. A browser offers no
  // such thing (currentTime is read-only there and here); a test or a renderer drives it so a
  // sound effect that schedules itself at "now" lands where the script wants it.
  __setTime(t) { this.#now = nonNegTime(t, '__setTime'); }
  createGain() { return new GainNode(this); }
  createBiquadFilter() { return new BiquadNode(this); }
  createOscillator() { return new OscNode(this); }
  createBufferSource() { return new BufferSourceNode(this); }
  // `sampleRate` matters: ambient.js caches ONE noise buffer and rebuilds it whenever
  // buf.sampleRate !== ctx.sampleRate, so omitting it would rebuild (and re-randomize)
  // the buffer for every wind layer instead of sharing one, as the browser does.
  createBuffer(numberOfChannels, length, sampleRate) { return new AudioBuffer({ numberOfChannels, length, sampleRate }); }
  createStereoPanner() { return new StereoPannerNode(this); }

  // Render every registered source down its own chain, summed into one mono buffer.
  // `peaks` collects each source's own loudest output — the fastest way to find a voice
  // whose envelope or filter is misbehaving (see --peaks).
  render(seconds, peaks = null) {
    const sr = this.sampleRate;
    const n = Math.ceil(seconds * sr);
    const out = new Float32Array(n);
    for (const src of this._sources) {
      // ceil, not floor: a source must never be sampled at a time before its own start,
      // where its gain envelope has not begun and the node still reads its default value.
      const i0 = Math.max(0, Math.ceil(src.t0 * sr));
      const i1 = Math.min(n, Math.floor(Math.min(src.t1, seconds) * sr));
      if (i1 <= i0) continue;
      // Enumerate every path from this source to the destination (see the fan-out note on
      // Node). A source with no fan-out anywhere yields exactly one path, which is the
      // original behaviour.
      const chains = [];
      const walk = (node, acc) => {
        if (!node) return;
        if (node._isDest) { chains.push(acc.slice()); return; }
        if (!node.outs || !node.outs.length) return; // never reaches the destination
        acc.push(node);
        for (const nx of node.outs) walk(nx, acc);
        acc.pop();
      };
      for (const nx of src.outs) walk(nx, []);
      if (!chains.length) continue; // never reached the destination — silent by construction
      const phase0 = src.phase; // OscNode.sample() carries a phase accumulator…
      let mine = 0;
      for (const chain of chains) {
        src.phase = phase0; // …so each path replays the source from its own start, not the last path's
        // See Param.at(): the pre-first-event value we return is the first event's, not the
        // intrinsic one. That is indistinguishable from the spec ONLY while no automated
        // param in this chain has its first event AFTER the source starts sounding. Prove it
        // here instead of asserting it in prose.
        for (const c of chain) {
          for (const [pname, prm] of c._params()) {
            // Timeline events only. A param carrying nothing but modulation has no first
            // event, and its base value applies from t=0 — there is no gap to get wrong.
            if (!prm.events.length) continue;
            if (prm.firstEventTime > src.t0 + 1e-9) {
              throw new Error(`music-render: ${c.constructor.name}.${pname} is automated from `
                + `t=${prm.firstEventTime.toFixed(4)} but its source starts at t=${src.t0.toFixed(4)}; `
                + 'Param.at() would report the first event\'s value for the gap, not the intrinsic one. '
                + 'Either schedule the param from the note onset or implement the spec in Param.at().');
            }
          }
        }
        const states = chain.map((c) => (c instanceof BiquadNode ? c.newState() : null));
        for (let i = i0; i < i1; i++) {
          const t = i / sr;
          let x = src.sample(t, sr);
          for (let c = 0; c < chain.length; c++) x = chain[c].process(x, t, states[c]);
          out[i] += x;
          if (peaks && Math.abs(x) > mine) mine = Math.abs(x);
        }
      }
      if (peaks) {
        const chain = chains[0];
        peaks.push({
          peak: +mine.toFixed(4), t: +src.t0.toFixed(3),
          kind: src instanceof OscNode ? `osc:${src.type}@${Math.round(src.frequency.value)}Hz` : 'noise',
          chain: chain.map((c) => (c instanceof BiquadNode ? `${c.type}(Q${c.Q.value})` : 'gain')).join('>'),
        });
      }
    }
    return out;
  }
}

// ===========================================================================
// WAV + analysis
// ===========================================================================
export function writeWav(file, samples, sr) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

// Iterative radix-2 FFT (in place, real input packed as re/im arrays).
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}
// Spectral centroid (Hz) per window — a brightness proxy. Returns the mean plus the
// per-section means, which is how "does this piece EVOLVE?" shows up as a number.
export function centroidSeries(samples, sr, sections, musicalSec) {
  const N = 2048, hop = 1024;
  const win = Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  const vals = [], times = [];
  for (let s = 0; s + N < samples.length; s += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    let energy = 0;
    for (let i = 0; i < N; i++) { re[i] = samples[s + i] * win[i]; energy += re[i] * re[i]; }
    if (energy < 1e-7) continue; // silence contributes no brightness
    fft(re, im);
    let num = 0, den = 0;
    for (let k = 1; k < N / 2; k++) {
      const mag = Math.hypot(re[k], im[k]);
      num += mag * (k * sr / N); den += mag;
    }
    if (den > 0) { vals.push(num / den); times.push(s / sr); }
  }
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  const dur = musicalSec || samples.length / sr; // exclude the release tail from the split
  const per = Array.from({ length: sections }, (_, i) => {
    const lo = i * dur / sections, hi = (i + 1) * dur / sections;
    const inSec = vals.filter((_, k) => times[k] >= lo && times[k] < hi);
    return inSec.length ? Math.round(inSec.reduce((a, b) => a + b, 0) / inSec.length) : 0;
  });
  return { mean: Math.round(mean), perSection: per };
}

// --- A-weighted level, for the bed-vs-music balance (--mix) ------------------------------
// Comparing bed and music by raw RMS badly overstates the bed: the bed is mostly low
// rumble and the soundtrack mostly mid, and ears are far less sensitive down there. So the
// mix balance is measured A-WEIGHTED (IEC 61672), the standard "how loud does this actually
// sound" curve. Only the DIFFERENCE between two of these numbers is ever quoted, so the
// absolute reference cancels and no calibration constant is needed.
export function aWeight(f) {
  const f2 = f * f;
  const num = 12194 * 12194 * f2 * f2;
  const den = (f2 + 20.6 * 20.6) * Math.sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9))
    * (f2 + 12194 * 12194);
  return num / den;
}
export const A_1K = aWeight(1000); // normalize so A(1 kHz) = 1, i.e. 0 dB
// Per-frame A-weighted level in dB, one value per 2048-sample Hann window (hop 1024).
export function aWeightedFrames(samples, sr, upToSec = null) {
  const N = 2048, hop = 1024;
  const win = Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  const wA = new Float64Array(N / 2);
  for (let k = 1; k < N / 2; k++) wA[k] = aWeight(k * sr / N) / A_1K;
  const limit = upToSec ? Math.min(samples.length, Math.floor(upToSec * sr)) : samples.length;
  const out = [];
  for (let s = 0; s + N < limit; s += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = samples[s + i] * win[i];
    fft(re, im);
    let p = 0;
    for (let k = 1; k < N / 2; k++) p += (re[k] * re[k] + im[k] * im[k]) * wA[k] * wA[k];
    out.push(10 * Math.log10(Math.max(p, 1e-30)));
  }
  return out;
}
export const median = (a) => {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// Energy mean of a dB series. Reported next to the median because the two answer different
// questions and, for this pair of signals, differ a lot: the bed is stationary (mean ≈
// median) while the soundtrack is peaky, so its energy mean sits well ABOVE its median.
// "How loud is the bed against the music most of the time" is the median; "against the
// music's loud moments" is the mean. Quoting one without saying which is how a mix claim
// goes wrong.
export const energyMean = (a) => (a.length
  ? 10 * Math.log10(a.reduce((s, d) => s + Math.pow(10, d / 10), 0) / a.length)
  : NaN);
// A-WEIGHTED RMS, for the per-piece table. Same curve as above, but expressed as an OFFSET
// on the time-domain RMS: accumulate both the plain and the weighted power over the whole
// take and report their ratio. Doing it as a ratio sidesteps any window-normalisation
// constant — whatever scaling the Hann window applies cancels between numerator and
// denominator — so `rmsDb + offset` is directly comparable to the plain RMS beside it.
export function aWeightedOffsetDb(samples, sr) {
  const N = 2048, hop = 1024;
  const win = Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  const wA = new Float64Array(N / 2);
  for (let k = 1; k < N / 2; k++) { const w = aWeight(k * sr / N) / A_1K; wA[k] = w * w; }
  let pu = 0, pw = 0;
  for (let s = 0; s + N < samples.length; s += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = samples[s + i] * win[i];
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      pu += p; pw += p * wA[k];
    }
  }
  return pu > 0 ? 10 * Math.log10(pw / pu) : -Infinity;
}
export const rmsOf = (a) => { let q = 0; for (let i = 0; i < a.length; i++) q += a[i] * a[i]; return Math.sqrt(q / a.length); };
export const peakOf = (a) => { let p = 0; for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i])); return p; };

// --- A calibrated sound-level meter (--levels, --sfx, --intro) --------------------------
// The --mix numbers above are relative (only differences are quoted). Comparing a 90 ms UI
// blip with a three-minute piece of music needs an ABSOLUTE scale and a time constant, so this
// is a textbook sound-level meter run on the render:
//   * A-weighted (IEC 61672), the same curve as above;
//   * FAST time weighting, tau = 125 ms — the standard meter setting for short, impulsive
//     sounds, and close to the ear's own loudness integration (~100-200 ms), so a 40 ms click
//     does not read as loud as a sustained note of the same peak;
//   * calibrated to full scale: a full-scale 1 kHz sine reads -3.01 dB, i.e. the numbers are
//     A-weighted dBFS RMS, directly comparable to the peak column beside them.
// It reports the statistics acoustics uses for exactly this question: Leq (the energy mean,
// "how loud overall"), L50 (the median, "how loud most of the time") and LAFmax ("how loud the
// loudest moment is"). An effect's LAFmax against the music's L50 is the number that says
// whether an effect pokes out of the mix or sits in it.
export const METER_N = 2048, METER_HOP = 512, METER_TAU = 0.125;
const meterCache = new Map();
export function meterSetup(sr) {
  if (meterCache.has(sr)) return meterCache.get(sr);
  const win = Float64Array.from({ length: METER_N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (METER_N - 1)));
  const wA2 = new Float64Array(METER_N / 2);
  for (let k = 1; k < METER_N / 2; k++) { const w = aWeight(k * sr / METER_N) / A_1K; wA2[k] = w * w; }
  // K-weighting (ITU-R BS.1770, the curve LUFS is built on): a +4 dB shelf above ~1.5 kHz and
  // a high-pass at ~38 Hz, and otherwise FLAT — so unlike A-weighting it does not discount a
  // 130 Hz drone by 16 dB. The two disagree most on exactly the ambience bed, which is why both
  // are reported: A is what a laptop speaker at low volume delivers, K is closer to headphones.
  // The filter is the spec's 48 kHz biquad pair evaluated at each bin's frequency in Hz.
  const kMag2 = (f) => {
    const w = 2 * Math.PI * f / 48000;
    const h = (b, a) => {
      const cr = (c) => c[0] + c[1] * Math.cos(w) + c[2] * Math.cos(2 * w);
      const ci = (c) => -(c[1] * Math.sin(w) + c[2] * Math.sin(2 * w));
      return (cr(b) ** 2 + ci(b) ** 2) / (cr(a) ** 2 + ci(a) ** 2);
    };
    return h([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585])
      * h([1, -2, 1], [1, -1.99004745483398, 0.99007225036621]);
  };
  const wK2 = new Float64Array(METER_N / 2);
  for (let k = 1; k < METER_N / 2; k++) wK2[k] = kMag2(k * sr / METER_N);
  const s = { win, wA2, wK2, ref: 1, refK: 1 };
  meterCache.set(sr, s);
  // calibrate on a full-scale 1 kHz sine: -3.01 dB(A)FS, and -3.01 LUFS by BS.1770's definition
  const sine = new Float32Array(METER_N * 4);
  for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(2 * Math.PI * 1000 * i / sr);
  const p = framePowers(sine, sr);
  s.ref = p.a[Math.floor(p.a.length / 2)] / 0.5; // mean-square of a unit sine is 0.5 (-3.01 dB)
  s.refK = p.k[Math.floor(p.k.length / 2)] / 0.5;
  return s;
}
export function framePowers(samples, sr) {
  const { win, wA2, wK2 } = meterCache.get(sr) || meterSetup(sr);
  const a = [], kk = [];
  const re = new Float64Array(METER_N), im = new Float64Array(METER_N);
  for (let s = 0; s + METER_N <= samples.length; s += METER_HOP) {
    for (let i = 0; i < METER_N; i++) { re[i] = samples[s + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let p = 0, q = 0;
    for (let k = 1; k < METER_N / 2; k++) { const m = re[k] * re[k] + im[k] * im[k]; p += m * wA2[k]; q += m * wK2[k]; }
    a.push(p); kk.push(q);
  }
  return { a, k: kk };
}
export const dbOf = (p) => 10 * Math.log10(Math.max(p, 1e-20));
// Levels over [fromSec, toSec) of a render. The frame series is zero-padded at the front so a
// sound starting at t=0 is metered from its first sample.
export function meter(samples, sr, fromSec = 0, toSec = null) {
  const setup = meterSetup(sr);
  const i0 = Math.max(0, Math.floor(fromSec * sr));
  const i1 = Math.max(i0, Math.min(samples.length, toSec == null ? samples.length : Math.ceil(toSec * sr)));
  const seg = new Float32Array(METER_N + (i1 - i0) + METER_N);
  seg.set(samples.subarray(i0, i1), METER_N);
  const fp = framePowers(seg, sr);
  const raw = fp.a.map((p) => p / setup.ref);
  const rawK = fp.k.map((p) => p / setup.refK);
  const a = 1 - Math.exp(-(METER_HOP / sr) / METER_TAU);
  let y = 0, max = 0;
  const fast = raw.map((p) => { y += (p - y) * a; if (y > max) max = y; return y; });
  let pk = 0;
  for (let i = i0; i < i1; i++) pk = Math.max(pk, Math.abs(samples[i]));
  // Leq and L50 over the span itself (not the padding): frames whose centre lies inside it.
  const inner = fast.slice(Math.floor(METER_N / 2 / METER_HOP), fast.length - Math.floor(METER_N * 1.5 / METER_HOP));
  const innerRaw = raw.slice(Math.floor(METER_N / 2 / METER_HOP), raw.length - Math.floor(METER_N * 1.5 / METER_HOP));
  const leq = innerRaw.length ? innerRaw.reduce((s, p) => s + p, 0) / innerRaw.length : 0;
  const innerK = rawK.slice(Math.floor(METER_N / 2 / METER_HOP), rawK.length - Math.floor(METER_N * 1.5 / METER_HOP));
  const leqK = innerK.length ? innerK.reduce((s, p) => s + p, 0) / innerK.length : 0;
  return {
    leq: +dbOf(leq).toFixed(1),
    lk: +dbOf(leqK).toFixed(1), // K-weighted energy mean: ungated LUFS
    l50: +(inner.length ? median(inner.map(dbOf)) : -200).toFixed(1),
    lmax: +dbOf(max).toFixed(1),
    peak: +(20 * Math.log10(Math.max(pk, 1e-10))).toFixed(1),
  };
}
