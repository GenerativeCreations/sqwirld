
let ctx = null;
// music.js owns the AudioContext (live) or the offline one (renderer) and hands it over, so
// there is exactly one clock, exactly as orchestra.js does.
export function setSongbookContext(c) { ctx = c; }

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ===========================================================================
// 1. NOTATION. Melodies are written as note names, chords as chord symbols, so the score reads
// like a lead sheet and a reviewer can check a note against the chord it sits on.
//   melody:  'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | r/2 D5/2 ...'   pitch/duration-in-steps, `r` a
//            rest, `|` a barline (each bar must add up to the bar, or the build throws),
//            `g:D5` a grace note before the next note, a trailing `!` an accent.
//   chords:  'Cmaj7 | Am7 | Dm7 G7 | Dm7:8 G7:4'   one bar per `|`; several chords in a bar
//            split it evenly unless `:steps` says otherwise; `/E` a slash bass.
// ===========================================================================
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function nameToMidi(name) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`songbook: bad note name '${name}'`);
  return 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
const QUALITIES = {
  '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
  6: [0, 4, 7, 9], m6: [0, 3, 7, 9], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10], sus2: [0, 2, 7],
  add9: [0, 4, 7, 2], dim: [0, 3, 6], m7b5: [0, 3, 6, 10], 9: [0, 4, 10, 2], maj9: [0, 4, 11, 2],
  dim7: [0, 3, 6, 9], // the danger family's diminished seventh (second pass)
};
export function parseChord(sym) {
  const [main, slash] = sym.split('/');
  const m = /^([A-G])(#|b)?(.*)$/.exec(main);
  if (!m || !(m[3] in QUALITIES)) throw new Error(`songbook: unknown chord '${sym}'`);
  const root = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  const tones = QUALITIES[m[3]].map((iv) => (root + iv) % 12);
  let bass = root;
  if (slash) {
    const b = /^([A-G])(#|b)?$/.exec(slash);
    if (!b) throw new Error(`songbook: bad slash bass in '${sym}'`);
    bass = (PC[b[1]] + (b[2] === '#' ? 1 : b[2] === 'b' ? -1 : 0) + 12) % 12;
  }
  return { sym, root, bass, tones, quality: m[3] };
}
// A bar of chords -> [{ chord, s0, s1 }] in steps.
function parseChordBar(bar, barSteps) {
  const toks = bar.trim().split(/\s+/).filter(Boolean);
  const explicit = toks.map((t) => { const [c, n] = t.split(':'); return { c, n: n ? Number(n) : null }; });
  const fixed = explicit.reduce((a, t) => a + (t.n || 0), 0);
  const free = explicit.filter((t) => t.n == null).length;
  const each = free ? (barSteps - fixed) / free : 0;
  let s = 0;
  return explicit.map((t) => {
    const len = t.n != null ? t.n : each;
    const seg = { chord: parseChord(t.c), s0: s, s1: s + len };
    s += len;
    return seg;
  });
}
// A melody string -> [{ step, midi, dur, accent, grace }], checked bar by bar.
function parseLine(text, barSteps, where) {
  const bars = text.split('|');
  const out = [];
  let grace = null;
  bars.forEach((bar, bi) => {
    let pos = 0;
    for (const tok of bar.trim().split(/\s+/).filter(Boolean)) {
      if (tok.startsWith('g:')) { grace = nameToMidi(tok.slice(2)); continue; }
      const m = /^([A-Gr][#b]?-?\d?)\/(\d+(?:\.\d+)?)(!?)$/.exec(tok);
      if (!m) throw new Error(`songbook: bad token '${tok}' in ${where}`);
      const dur = Number(m[2]);
      if (m[1] !== 'r') out.push({ step: bi * barSteps + pos, midi: nameToMidi(m[1]), dur, accent: !!m[3], grace });
      grace = null;
      pos += dur;
    }
    if (Math.abs(pos - barSteps) > 1e-9) throw new Error(`songbook: ${where} bar ${bi + 1} adds up to ${pos} steps, not ${barSteps}`);
  });
  return { notes: out, bars: bars.length };
}

// ===========================================================================
// 2. VOICE-LEADING. A chord is voiced inside a register as the inversion nearest the voicing
// before it, so the pad and the mallets move by step instead of jumping in root position.
// ===========================================================================
function voice(chord, [lo, hi], prev, max = 4) {
  let pcs = chord.tones.slice();
  if (pcs.length > max) pcs = pcs.filter((_, i) => i !== 2).slice(0, max); // drop the fifth first
  const cands = [];
  for (let base = lo - 12; base <= hi; base++) {
    // close position starting on `base`: every chord tone once, stacked upward
    const start = pcs.indexOf(base % 12);
    if (start < 0) continue;
    const v = [];
    let cur = base;
    for (let k = 0; k < pcs.length; k++) {
      const pc = pcs[(start + k) % pcs.length];
      while (((cur % 12) + 12) % 12 !== pc) cur++;
      v.push(cur);
      cur++;
    }
    if (v[0] >= lo && v[v.length - 1] <= hi) cands.push(v);
  }
  if (!cands.length) throw new Error(`songbook: cannot voice ${chord.sym} in [${lo},${hi}]`);
  const centre = (lo + hi) / 2;
  const cost = (v) => (prev && prev.length === v.length
    ? v.reduce((a, x, i) => a + Math.abs(x - prev[i]), 0)
    : Math.abs(v.reduce((a, x) => a + x, 0) / v.length - centre) * v.length);
  cands.sort((a, b) => cost(a) - cost(b));
  return cands[0];
}
// Fold a pitch class into a bass register.
function bassNote(pc, lo = 38, hi = 50) {
  let m = lo + ((pc - lo) % 12 + 12) % 12;
  if (m > hi) m -= 12;
  return m;
}

// ===========================================================================
// 3. ACCOMPANIMENT PATTERNS, by meter. Each returns [step-in-segment, voicing index, dur, vel].
// Voicing index -1 is "the top two notes together" (a dyad), -2 "the whole chord".
// ===========================================================================
const COMP = {
  // 4/4 — the "chick": a light dyad on the & of every beat. With the swing, a bounce.
  chick: (len) => [2, 6, 10, 14].filter((s) => s < len).map((s) => [s, -1, 1.5, 0.9]),
  // 4/4 — rolling eighths through the chord
  arp8: (len) => [0, 2, 4, 6, 8, 10, 12, 14].filter((s) => s < len).map((s, i) => [s, [0, 1, 2, 3, 2, 1, 2, 1][i], 2, i % 2 ? 0.8 : 1]),
  // 4/4 — the chord rolled upward on beats 1 and 3, left to ring
  roll: (len) => [0, 8].filter((s) => s < len).flatMap((s) => [[s, 0, 6, 0.9], [s + 1, 1, 5, 0.8], [s + 2, 2, 4, 0.75]]),
  // 3/4 — oom-pah-pah: the bass has beat 1, the mallets beats 2 and 3
  waltz: (len) => [4, 8].filter((s) => s < len).map((s) => [s, -1, 2, s === 4 ? 1 : 0.8]),
  // 6/8 — flowing eighths, up and back
  arp68: (len) => [0, 2, 4, 6, 8, 10].filter((s) => s < len).map((s, i) => [s, [0, 1, 2, 3, 2, 1][i], 2, i % 3 ? 0.75 : 1]),
  // 6/8 — a sparer lilt: four notes a bar
  lilt68: (len) => [[0, 0], [4, 2], [6, 1], [10, 3]].filter(([s]) => s < len).map(([s, v]) => [s, v, 2, s % 6 ? 0.8 : 1]),
  strum: (len) => [4, 12].filter((s) => s < len).map((s) => [s, -3, 3, s === 4 ? 0.85 : 0.8]),
  // 4/4 — the tresillo, 3+3+2 eighths: a lazy, skipping strum
  tresillo: (len) => [0, 6, 12].filter((s) => s < len).map((s, i) => [s, -3, i === 2 ? 3 : 4, [0.75, 0.85, 0.7][i]]),
  // 4/4 — bossa: on 1, the & of 2 held over 3, and the & of 3 (the bass holds 1 and 3)
  bossa: (len) => [[0, 0.7, 4], [6, 0.85, 4], [10, 0.75, 5]].filter(([s]) => s < len).map(([s, v, d]) => [s, -3, d, v]),
  // 4/4 — a tiptoe: short off-beat dyads, plucked, nothing on the beat
  tiptoe: (len) => [2, 6, 10, 14].filter((s) => s < len).map((s) => [s, -1, 1, s % 8 === 2 ? 0.85 : 0.7]),
  // 3/4 — flowing eighths through the chord, up and back
  arp34: (len) => [0, 2, 4, 6, 8, 10].filter((s) => s < len).map((s, i) => [s, [0, 1, 2, 3, 2, 1][i], 2, i ? 0.75 : 0.95]),
  // 2/4 — the polka's "pah": a dyad on beat 2 and a lighter one on its &
  polka: (len) => [[4, 0.9, 2], [6, 0.55, 1]].filter(([s]) => s < len).map(([s, v, d]) => [s, -1, d, v]),
  // 5/4 grouped 3+2 — "boom chk chk, boom chk": dyads on beats 2, 3 and 5
  five: (len) => [4, 8, 16].filter((s) => s < len).map((s) => [s, -1, 2, s === 16 ? 0.75 : 0.85]),
  // 5/4 — quarter notes up the chord and back, the 3+2 felt by where it turns
  arp5: (len) => [[0, 0], [4, 1], [8, 2], [12, 1], [16, 2]].filter(([s]) => s < len).map(([s, v], i) => [s, v, 4, i === 0 || i === 3 ? 0.9 : 0.75]),
  // 6/8 — the barcarolle: dyads on the third and sixth eighths, the bass rocking under them
  barc68: (len) => [4, 10].filter((s) => s < len).map((s) => [s, -1, 2, s === 4 ? 0.85 : 0.75]),
  // 6/8 — a scurry: single short notes on the eighths after each beat (the beat is the bass's)
  scurry68: (len) => [[2, 1], [4, 2], [8, 1], [10, 2]].filter(([s]) => s < len).map(([s, v]) => [s, v, 1, s % 6 === 2 ? 0.8 : 0.65]),
  baiao: (len) => [[3, 0.75], [6, 0.9], [11, 0.75], [14, 0.9]].filter(([s]) => s < len).map(([s, v]) => [s, -1, 1.5, v]),
  // 4/4 — the danger family's stabs: the whole chord, strummed hard, on the & of 2 and 4
  stab: (len) => [6, 14].filter((s) => s < len).map((s) => [s, -3, 1.5, s === 6 ? 0.9 : 1]),
  shuffle: (len) => [[3, 0.85, 2], [5, 0.5, 1], [9, 0.8, 2], [11, 0.5, 1]].filter(([s]) => s < len).map(([s, v, d]) => [s, -1, d, v]),
  // 3/4 — the oom-pah-pah's pah-pah as single rolled chords (a heavier waltz than 'waltz')
  pahpah: (len) => [4, 8].filter((s) => s < len).map((s) => [s, -3, 2, s === 4 ? 0.9 : 0.8]),
  // 6/8 — a jig's chop: dyads on the second and fifth eighths
  jig68: (len) => [[2, 0.8], [8, 0.75]].filter(([s]) => s < len).map(([s, v]) => [s, -1, 1.5, v]),
};
// Bass patterns: [step-in-segment, 'root'|'fifth'|'third'|'approach', dur, vel]
const BASS = {
  root5: (len) => (len >= 12 ? [[0, 'root', 6, 1], [8, 'fifth', 6, 0.8]] : [[0, 'root', Math.max(2, len - 1), 1]]),
  // quarter-note walk: root, third, fifth, and a chromatic step into the next chord's root
  walk: (len) => (len >= 16 ? [[0, 'root', 3.5, 1], [4, 'third', 3.5, 0.78], [8, 'fifth', 3.5, 0.85], [12, 'approach', 3.5, 0.78]]
    : len >= 8 ? [[0, 'root', 3.5, 1], [4, 'approach', 3.5, 0.78]] : [[0, 'root', 3, 1]]),
  half: (len) => [[0, 'root', Math.max(2, len - 1), 1]],
  waltz: () => [[0, 'root', 3.5, 1]],
  dotted: (len) => (len >= 12 ? [[0, 'root', 5, 1], [6, 'fifth', 5, 0.75]] : [[0, 'root', Math.max(2, len - 1), 1]]),
  // ---- the second pass ----
  // bossa: the root held from 1, the fifth from 3, each anticipated by an eighth
  bossa: (len) => (len >= 16 ? [[0, 'root', 5.5, 1], [6, 'fifth', 1.5, 0.55], [8, 'fifth', 5.5, 0.85], [14, 'root', 1.5, 0.5]] : [[0, 'root', Math.max(2, len - 1), 1]]),
  // tiptoe: short quarter notes, root, fifth, root, and a step into the next chord
  tiptoe: (len) => (len >= 16 ? [[0, 'root', 1.5, 1], [4, 'fifth', 1.5, 0.7], [8, 'root', 1.5, 0.9], [12, 'approach', 1.5, 0.7]]
    : len >= 8 ? [[0, 'root', 1.5, 1], [4, 'approach', 1.5, 0.7]] : [[0, 'root', 1.5, 1]]),
  // polka (2/4): the "oom", once a bar
  polka: (len) => [[0, 'root', Math.min(3, len - 1), 1]],
  // 5/4 grouped 3+2: the root on 1, the fifth on 4
  five: (len) => (len >= 20 ? [[0, 'root', 7, 1], [12, 'fifth', 6, 0.8]] : [[0, 'root', Math.max(2, len - 1), 1]]),
  // 6/8 rocking: root on the beat, fifth on the next beat's eighth before it
  rock68: (len) => (len >= 12 ? [[0, 'root', 4, 1], [6, 'fifth', 3, 0.7], [10, 'third', 1.5, 0.55]] : [[0, 'root', Math.max(2, len - 1), 1]]),
  baiao: (len) => (len >= 16 ? [[0, 'root', 2.5, 1], [3, 'root', 4.5, 0.75], [8, 'fifth', 2.5, 0.9], [11, 'fifth', 4.5, 0.7]]
    : [[0, 'root', 2.5, 1], [3, 'root', Math.max(1.5, len - 4), 0.75]]),
  // gallop (the danger family): the tresillo on the root, 3+3+2, twice a bar's worth of push
  gallop: (len) => (len >= 16 ? [[0, 'root', 2.5, 1], [3, 'root', 2.5, 0.8], [8, 'root', 2.5, 0.95], [11, 'root', 2.5, 0.8]]
    : [[0, 'root', 2.5, 1], [3, 'root', Math.max(1.5, len - 4), 0.8]]),
};

export const SONG_PERC = { k: 'kick', s: 'brush', h: 'shaker', t: 'tok', a: 'tap', n: 'snap', b: 'bongo', o: 'conga', j: 'jingle', d: 'drum' };

// ===========================================================================
// 5. THE BUILDER. A song spec -> the flat { notes[] } shape music.js's engine plays, plus the
// harmony per bar and the section map the tests read.
// ===========================================================================
export function rngFor(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Swing, written into each note as a fraction-of-a-step offset (never into the grid, so the
// engine's lookahead scheduler cannot drift): the off-beat eighth of every beat lands `swing8`
// of an eighth late and the sixteenths either side of it are stretched to match.
function swingOff(step, spb, swing8) {
  if (!swing8 || spb !== 4) return 0;
  const p = step % 4;
  const s = 2 * swing8;
  const q = p <= 2 ? p * (2 + s) / 2 : 2 + s + (p - 2) * (2 - s) / 2;
  return q - p;
}

export function buildSong(spec, seed = 1) {
  const rnd = rngFor(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
  const { beats, spb } = spec;
  const barSteps = beats * spb;
  // the per-play choices, made once up front so they are one record
  const variant = {};
  for (const [k, opts] of Object.entries(spec.variants || {})) variant[k] = pick(opts);
  const V = (v) => (typeof v === 'string' && v.startsWith('$') ? variant[v.slice(1)] : v);

  const notes = [];
  const harmony = [];
  const arc = [];
  let bar0 = 0;
  let prevPad = null, prevComp = null;
  for (const sec of spec.sections) {
    const off = bar0 * barSteps;
    const dyn = sec.dyn;
    const chordBars = sec.chords.split('|');
    if (chordBars.length !== sec.bars) throw new Error(`songbook: ${spec.name}/${sec.tag} has ${chordBars.length} chord bars, not ${sec.bars}`);
    const segs = chordBars.map((b) => parseChordBar(b, barSteps));
    segs.forEach((s, i) => { harmony[bar0 + i] = s.map((x) => ({ ...x.chord, s0: x.s0, s1: x.s1 })); });

    for (const [role, part] of [['mel', sec.mel], ['counter', sec.counter], ['ost', sec.ost]]) {
      if (!part) continue;
      const inst = V(part.inst);
      const line = parseLine(part.notes, barSteps, `${spec.name}/${sec.tag}/${role}`);
      if (line.bars !== sec.bars) throw new Error(`songbook: ${spec.name}/${sec.tag} ${role} has ${line.bars} bars, not ${sec.bars}`);
      const graces = part.graces === undefined ? true : V(part.graces);
      for (const n of line.notes) {
        const vel = Math.min(1, (part.vel || 0.8) * dyn * (n.accent ? 1.15 : 1));
        const st = off + n.step;
        if (n.grace != null && graces) {
          notes.push({ inst, role, step: st, midi: n.grace, dur: 0.5, vel: vel * 0.7, off: swingOff(n.step, spb, spec.swing8) - 0.45, grace: true });
        }
        notes.push({ inst, role, step: st, midi: n.midi, dur: n.dur, vel, off: swingOff(n.step, spb, spec.swing8) });
      }
    }

    // harmony parts, chord by chord
    segs.forEach((segsOfBar, bi) => {
      const barOff = off + bi * barSteps;
      segsOfBar.forEach((seg, si) => {
        const len = seg.s1 - seg.s0;
        const next = si + 1 < segsOfBar.length ? segsOfBar[si + 1].chord
          : (segs[bi + 1] ? segs[bi + 1][0].chord : null);
        if (sec.pad) {
          const v = voice(seg.chord, sec.pad.reg || [53, 74], prevPad, 3);
          prevPad = v;
          for (const m of v) notes.push({ inst: 'pad', role: 'pad', step: barOff + seg.s0, midi: m, dur: len, vel: (sec.pad.vel || 0.5) * dyn, off: 0 });
        }
        const comp = sec.comp && V(sec.comp.pattern);
        if (comp && comp !== 'none') {
          const v = voice(seg.chord, sec.comp.reg || [55, 79], prevComp, sec.comp.max || 4);
          prevComp = v;
          for (const [s, idx, dur, vv] of COMP[comp](len)) {
            const ms = idx === -1 ? v.slice(-2) : idx <= -2 ? v : [v[idx % v.length]];
            // -3 strums: each string a sixteenth of a step after the one below it (11-16 ms at
            // these tempos), so the chord rolls instead of landing as one block
            // ...and a comp note never rings on into the next chord as WRITTEN (a guitar's own ring
            // past the change is the instrument; a held dyad of the old chord is a wrong note)
            const d = Math.min(dur, len - s);
            ms.forEach((m, k) => notes.push({ inst: V(sec.comp.inst), role: 'comp', step: barOff + seg.s0 + s, midi: m, dur: d, vel: (sec.comp.vel || 0.5) * dyn * vv * (idx === -3 ? 1 - k * 0.06 : 1), off: swingOff(seg.s0 + s, spb, spec.swing8) + (idx === -3 ? k * 0.09 : 0) }));
          }
        }
        if (sec.bass) {
          const pat = V(sec.bass.pattern);
          const root = sec.bass.pedal != null ? nameToMidi(sec.bass.pedal) : bassNote(seg.chord.bass);
          const fifth = bassNote((seg.chord.root + 7) % 12, 36, 52);
          const third = bassNote(seg.chord.tones[1], 36, 52);
          const nxt = next ? bassNote(next.bass) : root;
          for (const [s, what, dur, vv] of BASS[pat](len)) {
            let m = root;
            if (sec.bass.pedal == null) {
              if (what === 'fifth') m = Math.abs(fifth - root) > 7 ? fifth - 12 * Math.sign(fifth - root) : fifth;
              else if (what === 'third') m = third < root ? third + 12 : third;
              else if (what === 'approach') m = nxt + (nxt > root ? -1 : 1);
            }
            while (m < 36) m += 12;
            while (m > 55) m -= 12;
            notes.push({ inst: V(sec.bass.inst || 'pizzbass'), role: 'bass', step: barOff + seg.s0 + s, midi: m, dur, vel: (sec.bass.vel || 0.8) * dyn * vv, off: swingOff(seg.s0 + s, spb, spec.swing8) });
          }
        }
      });
    });

    // percussion, one bar string per bar, cycled
    const percSrc = V(sec.perc);
    if (percSrc) {
      const pbars = percSrc.split('|').map((b) => b.replace(/\s/g, ''));
      for (let b = 0; b < sec.bars; b++) {
        const pat = pbars[b % pbars.length];
        if (pat.length !== barSteps) throw new Error(`songbook: ${spec.name}/${sec.tag} perc bar '${pat}' is ${pat.length} steps, not ${barSteps}`);
        [...pat].forEach((ch, i) => {
          const kind = SONG_PERC[ch.toLowerCase()];
          if (!kind) return;
          notes.push({ inst: 'perc', role: 'perc', step: off + b * barSteps + i, midi: null, kind, dur: 1, vel: (ch === ch.toUpperCase() ? 1 : 0.72) * dyn * (sec.percVel || 1), off: swingOff(i, spb, spec.swing8) });
        });
      }
    }
    arc.push({ tag: sec.tag, bar: bar0, bars: sec.bars, dyn });
    bar0 += sec.bars;
  }
  const totalSteps = bar0 * barSteps;
  notes.sort((a, b) => a.step - b.step || (a.off - b.off));
  const piece = {
    id: spec.id, name: spec.name, songbook: true, danger: !!spec.danger, seed, variant,
    intensity: spec.danger ? 'danger' : (spec.intensity || 'calm'),
    // a piece that carries the Rotheart's heartbeat (one kick a bar, locked to ambient.js's pulse)
    pulse: spec.pulse || null,
    bpm: spec.bpm, beats, spb, swing: 0, swing8: spec.swing8 || 0,
    meter: spb % 3 === 0 ? `${beats * 3}/8` : `${beats}/4`,
    key: spec.key, bars: bar0, sections: spec.sections.length, form: spec.sections.map((s) => s.tag),
    arc, harmony, totalSteps, stepDur: 60 / spec.bpm / spb,
    melodyInst: [...new Set(notes.filter((n) => n.role === 'mel').map((n) => n.inst))],
    instruments: [...new Set(notes.map((n) => n.inst))],
    notes, trim: spec.trim || 1,
  };
  piece.rebuild = () => buildSong(spec, (Math.random() * 1e9) | 0);
  return piece;
}

// ===========================================================================
// 6. THE VOICES. Each is (dest, note, t0, durSec) and builds a small Web Audio graph. Every
// oscillator is counted in OSC_PER_NOTE and every voice's real lifetime in voiceLifeSec, so the
// CPU budget below is measured from the score, the way orchestra.js measures its own.
// ===========================================================================
const NOISE_SEC = 1.0;
let noiseBuf = null;
function noiseSrc(t0, dur) {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    const len = Math.ceil(ctx.sampleRate * NOISE_SEC);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const span = Math.min(NOISE_SEC, dur + 0.05);
  src.start(t0, Math.random() * Math.max(0, NOISE_SEC - span));
  src.stop(t0 + span);
  return src;
}
// A struck/plucked envelope: a short rise, then an exponential fall.
function pluckEnv(g, t0, peak, atk, decay) {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + decay);
}
// A blown envelope: rise, settle, hold for the written length, release. Event times are kept
// strictly increasing however short the note, so the timeline means the same thing everywhere.
function windEnv(g, t0, peak, atk, dur, rel) {
  const a = Math.min(atk, dur * 0.5);
  const settle = t0 + a + Math.min(0.12, dur * 0.3);
  const hold = Math.max(settle + 0.001, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak * 0.82), settle);
  g.gain.setValueAtTime(Math.max(0.0002, peak * 0.82), hold);
  g.gain.exponentialRampToValueAtTime(0.0001, hold + rel);
  return hold + rel;
}
// Delayed vibrato for held notes: a slow sine on the pitch that fades in after the attack,
// the thing that makes a sine wave sound played rather than generated.
function vibrato(osc, f, t0, end, depth = 0.0045, rate = 5.2) {
  if (end - t0 < 0.4) return 0;
  const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = rate;
  const amt = ctx.createGain();
  amt.gain.setValueAtTime(0, t0);
  amt.gain.linearRampToValueAtTime(0, t0 + 0.22);
  amt.gain.linearRampToValueAtTime(f * depth, t0 + 0.55);
  lfo.connect(amt).connect(osc.frequency);
  lfo.start(t0); lfo.stop(end + 0.05);
  return 1;
}
function osc(type, f, t0, end, dest, detune = 0) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
  if (detune) o.detune.value = detune;
  o.connect(dest); o.start(t0); o.stop(end + 0.03);
  return o;
}

// FLUTE — a sine with a quiet octave, a breath at the front of the note, a delayed vibrato.
function voiceFlute(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain();
  const end = windEnv(g, t0, 0.085 * v, 0.045, dur, 0.16);
  g.connect(dest);
  const o = osc('sine', f, t0, end, g);
  const h = ctx.createGain(); h.gain.value = 0.16; h.connect(g);
  const o2 = osc('sine', f * 2, t0, end, h);
  vibrato(o, f, t0, end); vibrato(o2, f * 2, t0, end);
  const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = Math.min(4000, f * 3); b.Q.value = 1.2;
  const bg = ctx.createGain(); pluckEnv(bg, t0, 0.011 * v, 0.02, 0.09);
  noiseSrc(t0, 0.12).connect(b).connect(bg).connect(dest);
}
// OCARINA — rounder still: almost a pure sine, a trace of the third partial, a softer breath.
function voiceOcarina(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain();
  const end = windEnv(g, t0, 0.09 * v, 0.06, dur, 0.18);
  g.connect(dest);
  const o = osc('sine', f, t0, end, g);
  const h = ctx.createGain(); h.gain.value = 0.06; h.connect(g);
  osc('sine', f * 3, t0, end, h);
  vibrato(o, f, t0, end, 0.004, 4.8);
  const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = Math.min(3000, f * 2); b.Q.value = 1;
  const bg = ctx.createGain(); pluckEnv(bg, t0, 0.007 * v, 0.03, 0.1);
  noiseSrc(t0, 0.14).connect(b).connect(bg).connect(dest);
}
// REED — a soft clarinet: a square (odd harmonics, the clarinet's own spectrum) through a
// lowpass at 3.5x the note so only the first few survive, over a sine body. The one square wave
// in the palette, and it never reaches the 2-5 kHz band with any weight.
function voiceReed(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain();
  const end = windEnv(g, t0, 0.058 * v, 0.05, dur, 0.14);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0; lp.frequency.value = Math.min(2600, f * 3.5);
  lp.connect(g); g.connect(dest);
  const sq = ctx.createGain(); sq.gain.value = 0.55; sq.connect(lp);
  const o = osc('square', f, t0, end, sq);
  const o2 = osc('sine', f, t0, end, lp);
  vibrato(o, f, t0, end, 0.0035, 4.6); vibrato(o2, f, t0, end, 0.0035, 4.6);
}
// MARIMBA — a struck bar: the fundamental and the bar's tuned fourth partial (which decays
// three times faster), a soft mallet knock. Low bars ring longer than high ones.
function voiceMarimba(dest, n, t0) {
  const f = mtof(n.midi), v = n.vel;
  const ring = Math.max(0.28, Math.min(0.9, 1.1 - (n.midi - 48) * 0.02));
  const g = ctx.createGain(); pluckEnv(g, t0, 0.18 * v, 0.003, ring); g.connect(dest);
  osc('sine', f, t0, t0 + ring + 0.01, g);
  const g2 = ctx.createGain(); pluckEnv(g2, t0, 0.05 * v, 0.002, ring / 3); g2.connect(dest);
  osc('sine', f * 3.93, t0, t0 + ring / 3 + 0.01, g2);
  const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = Math.min(2500, f * 2.5); b.Q.value = 2;
  const bg = ctx.createGain(); pluckEnv(bg, t0, 0.028 * v, 0.001, 0.02);
  noiseSrc(t0, 0.03).connect(b).connect(bg).connect(dest);
}
// KALIMBA — a plucked tine: a long, soft fundamental, a bright inharmonic overtone that dies in
// a blink, and a tiny click of the thumb. The "sqwirl" colour of the palette.
function voiceKalimba(dest, n, t0) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain(); pluckEnv(g, t0, 0.2 * v, 0.002, 1.1); g.connect(dest);
  osc('sine', f, t0, t0 + 1.11, g);
  const g2 = ctx.createGain(); pluckEnv(g2, t0, 0.036 * v, 0.001, 0.07); g2.connect(dest);
  osc('sine', f * 5.95, t0, t0 + 0.08, g2);
  const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = 2200; b.Q.value = 3;
  const bg = ctx.createGain(); pluckEnv(bg, t0, 0.02 * v, 0.001, 0.012);
  noiseSrc(t0, 0.02).connect(b).connect(bg).connect(dest);
}
// MUSIC BOX — a glockenspiel tine: the fundamental and the bell's 2.76 partial, long decay.
function voiceMusicBox(dest, n, t0) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain(); pluckEnv(g, t0, 0.12 * v, 0.002, 1.3); g.connect(dest);
  osc('sine', f, t0, t0 + 1.31, g);
  const g2 = ctx.createGain(); pluckEnv(g2, t0, 0.028 * v, 0.001, 0.35); g2.connect(dest);
  osc('sine', f * 2.76, t0, t0 + 0.36, g2);
}
// PIZZICATO BASS — a plucked upright: a sine body and a sawtooth through a lowpass that closes
// fast, with the tiny downward bend a plucked string makes. The sawtooth is there for the
// harmonics: a 65-150 Hz sine alone is a bass line headphones hear and a laptop speaker does not,
// and the filtered saw puts the line's pitch where a small speaker can find it.
function voicePizzBass(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const d = Math.min(0.75, Math.max(0.3, dur));
  const g = ctx.createGain(); pluckEnv(g, t0, 0.24 * v, 0.004, d); g.connect(dest);
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(f * 1.012, t0); o.frequency.exponentialRampToValueAtTime(f, t0 + 0.05);
  o.connect(g); o.start(t0); o.stop(t0 + d + 0.03);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0;
  lp.frequency.setValueAtTime(Math.min(3000, f * 10), t0); lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 5), t0 + 0.2);
  const tg = ctx.createGain(); pluckEnv(tg, t0, 0.14 * v, 0.003, d * 0.7);
  lp.connect(tg).connect(dest);
  osc('sawtooth', f, t0, t0 + d * 0.7, lp);
}
// PAD — two slightly detuned triangles under a warm lowpass, slow in and slow out: the room.
function voicePad(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain();
  const atk = Math.min(0.6, dur * 0.35);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(0.021 * v, t0 + atk);
  g.gain.setValueAtTime(0.021 * v, t0 + Math.max(atk + 0.001, dur));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(atk + 0.001, dur) + 0.7);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0; lp.frequency.value = 1100;
  g.connect(lp).connect(dest);
  const end = t0 + Math.max(atk + 0.001, dur) + 0.7;
  osc('triangle', f, t0, end, g, -6);
  osc('triangle', f, t0, end, g, 6);
}

function guitarRing(n, dur) { return Math.max(0.35, Math.min(1.7 - (n.midi - 48) * 0.025, dur + 0.3)); }
function voiceGuitar(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const ring = guitarRing(n, dur);
  const g = ctx.createGain(); pluckEnv(g, t0, 0.12 * v, 0.003, ring); g.connect(dest);
  osc('triangle', f, t0, t0 + ring + 0.01, g);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5;
  lp.frequency.setValueAtTime(Math.min(3600, f * 7), t0);
  lp.frequency.exponentialRampToValueAtTime(Math.max(240, f * 1.6), t0 + 0.25);
  const sg = ctx.createGain(); pluckEnv(sg, t0, 0.06 * v, 0.002, ring * 0.55);
  lp.connect(sg).connect(dest);
  osc('sawtooth', f, t0, t0 + ring * 0.55 + 0.01, lp);
}
// PIZZ — a violin's pizzicato, the high sister of the plucked bass: a sine that lands a hair
// sharp and settles, over a triangle through a closing lowpass. Short, and shorter the higher
// it goes: the tiptoe of the cellar and the scurry of the warren.
function pizzDecay(n) { return Math.max(0.18, Math.min(0.42, 0.55 - (n.midi - 55) * 0.012)); }
function voicePizz(dest, n, t0) {
  const f = mtof(n.midi), v = n.vel;
  const d = pizzDecay(n);
  const g = ctx.createGain(); pluckEnv(g, t0, 0.16 * v, 0.003, d); g.connect(dest);
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(f * 1.01, t0); o.frequency.exponentialRampToValueAtTime(f, t0 + 0.04);
  o.connect(g); o.start(t0); o.stop(t0 + d + 0.02);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4;
  lp.frequency.setValueAtTime(Math.min(3000, f * 5), t0); lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2), t0 + 0.1);
  const tg = ctx.createGain(); pluckEnv(tg, t0, 0.06 * v, 0.002, d * 0.6);
  lp.connect(tg).connect(dest);
  osc('triangle', f, t0, t0 + d * 0.6 + 0.01, lp);
}
// BASSOON — the low comic reed: a saw (every harmonic, the double reed's own spectrum) through a
// lowpass over a sine body. The lowpass opens with the register, four times the note in the bass
// and wider up the tenor, capped at 1.5 kHz: a tune at A3 needs its reed formant (around 1 kHz)
// to be heard on a laptop speaker at all, and a bass line under a polka does not want the buzz.
// Played short it is a tiptoe in a cellar; held it is a grandparent humming. Vibrato only on
// held notes.
function voiceBassoon(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain();
  const end = windEnv(g, t0, 0.12 * v, 0.03, dur, 0.09);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
  lp.frequency.value = Math.min(1500, f * (4 + Math.max(0, n.midi - 45) * 0.12));
  lp.connect(g); g.connect(dest);
  const sw = ctx.createGain(); sw.gain.value = 0.45; sw.connect(lp);
  const o = osc('sawtooth', f, t0, end, sw);
  const o2 = osc('sine', f, t0, end, lp);
  vibrato(o, f, t0, end, 0.003, 4.4); vibrato(o2, f, t0, end, 0.003, 4.4);
}
// VIBES — a vibraphone: a sine bar and its fourth partial (which dies in a quarter of a second),
// through the motor's tremolo (a slow sine on the level, 72-128%). Dappled light in a voice.
function vibesRing(dur) { return Math.max(0.6, Math.min(2.2, dur + 0.7)); }
function voiceVibes(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const ring = vibesRing(dur);
  const trem = ctx.createGain(); trem.gain.value = 1; trem.connect(dest);
  const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 4.6;
  const amt = ctx.createGain(); amt.gain.value = 0.28;
  lfo.connect(amt).connect(trem.gain);
  lfo.start(t0); lfo.stop(t0 + ring + 0.02);
  const g = ctx.createGain(); pluckEnv(g, t0, 0.12 * v, 0.002, ring); g.connect(trem);
  osc('sine', f, t0, t0 + ring + 0.01, g);
  const g2 = ctx.createGain(); pluckEnv(g2, t0, 0.025 * v, 0.001, 0.25); g2.connect(trem);
  osc('sine', f * 4, t0, t0 + 0.26, g2);
}
// ACCORDION — the market's squeezebox: two saws a few cents apart (the musette's two reeds,
// beating against each other) under a lowpass at three times the note, a quick bellows attack.
// Kept for chords and short answers; it is the brightest new voice, so it never sings the tune.
function voiceAccordion(dest, n, t0, dur) {
  const f = mtof(n.midi), v = n.vel;
  const g = ctx.createGain();
  const end = windEnv(g, t0, 0.045 * v, 0.025, dur, 0.08);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6; lp.frequency.value = Math.min(2200, f * 3);
  lp.connect(g); g.connect(dest);
  osc('sawtooth', f, t0, end, lp, -8);
  osc('sawtooth', f, t0, end, lp, 8);
}
// HAND PERCUSSION
function voicePerc(dest, n, t0) {
  const v = n.vel;
  const burst = (dur, vol, type, freq, q, atk = 0.002) => {
    const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.value = freq; flt.Q.value = q;
    const g = ctx.createGain(); pluckEnv(g, t0, vol, atk, dur);
    noiseSrc(t0, dur + atk).connect(flt).connect(g).connect(dest);
  };
  switch (n.kind) {
    case 'kick': { // a felt heartbeat, not a club kick
      const g = ctx.createGain(); pluckEnv(g, t0, 0.3 * v, 0.004, 0.24); g.connect(dest);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(120, t0); o.frequency.exponentialRampToValueAtTime(52, t0 + 0.09);
      o.connect(g); o.start(t0); o.stop(t0 + 0.27);
      return;
    }
    case 'brush': burst(0.16, 0.09 * v, 'bandpass', 2600, 0.7, 0.012); return;
    case 'shaker': burst(0.055, 0.07 * v, 'highpass', 5200, 0.5, 0.008); return;
    case 'snap': burst(0.03, 0.1 * v, 'bandpass', 2100, 1.6); return;
    case 'tok': case 'tap': { // a wood tok / an acorn tapped on a branch
      const f = n.kind === 'tok' ? 880 : 300;
      const g = ctx.createGain(); pluckEnv(g, t0, (n.kind === 'tok' ? 0.13 : 0.2) * v, 0.001, n.kind === 'tok' ? 0.05 : 0.11); g.connect(dest);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f * 1.08, t0); o.frequency.exponentialRampToValueAtTime(f, t0 + 0.02);
      o.connect(g); o.start(t0); o.stop(t0 + 0.13);
      return;
    }
    case 'bongo': case 'conga': { // a skin under the fingers: a pitched thump and a slap of air
      const hi = n.kind === 'bongo';
      const f = hi ? 410 : 215, dec = hi ? 0.12 : 0.2;
      const g = ctx.createGain(); pluckEnv(g, t0, (hi ? 0.16 : 0.2) * v, 0.002, dec); g.connect(dest);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f * 1.12, t0); o.frequency.exponentialRampToValueAtTime(f, t0 + 0.03);
      o.connect(g); o.start(t0); o.stop(t0 + dec + 0.02);
      burst(0.02, (hi ? 0.03 : 0.025) * v, 'bandpass', hi ? 1900 : 1200, 1.2);
      return;
    }
    case 'jingle': burst(0.09, 0.035 * v, 'bandpass', 6800, 1.4, 0.003); return;
    case 'drum': { // the danger family's big hand drum: a frame drum's low thump and its skin
      const g = ctx.createGain(); pluckEnv(g, t0, 0.3 * v, 0.003, 0.32); g.connect(dest);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(150, t0); o.frequency.exponentialRampToValueAtTime(68, t0 + 0.12);
      o.connect(g); o.start(t0); o.stop(t0 + 0.35);
      burst(0.05, 0.035 * v, 'bandpass', 700, 0.8);
      return;
    }
    default: // an unknown kind is silent rather than impersonating another drum
  }
}
const VOICES = {
  flute: voiceFlute, ocarina: voiceOcarina, reed: voiceReed, marimba: voiceMarimba,
  kalimba: voiceKalimba, musicbox: voiceMusicBox, pizzbass: voicePizzBass, pad: voicePad, perc: voicePerc,
  guitar: voiceGuitar, pizz: voicePizz, bassoon: voiceBassoon, vibes: voiceVibes, accordion: voiceAccordion,
};
export const SONG_INSTRUMENTS = Object.keys(VOICES);
// The registers each voice is written for (MIDI). Pinned by test/music.mjs.
export const SONG_RANGES = {
  flute: [60, 86], ocarina: [60, 84], reed: [52, 81], marimba: [48, 84], kalimba: [57, 86],
  musicbox: [67, 91], pizzbass: [33, 55], pad: [48, 76], perc: [0, 0],
  guitar: [40, 76], pizz: [55, 84], bassoon: [34, 72], vibes: [53, 89], accordion: [53, 81],
};
export function scheduleSongNote(dest, n, when, stepDur) {
  const fn = VOICES[n.inst];
  if (!fn) return;
  fn(dest, n, Math.max(0, when + (n.off || 0) * stepDur), n.dur * stepDur);
}

// The CPU budget, measured from the score: oscillators per note and how long each voice keeps
// them. The vibrato LFOs are counted (a held wind note is up to four oscillators).
export const SONG_OSC_PER_NOTE = {
  flute: 4, ocarina: 3, reed: 4, marimba: 2, kalimba: 2, musicbox: 2, pizzbass: 2, pad: 2, perc: 1,
  guitar: 2, pizz: 2, bassoon: 4, vibes: 3, accordion: 2,
};
export function songVoiceLifeSec(n, stepDur) {
  const dur = n.dur * stepDur;
  switch (n.inst) {
    case 'guitar': return guitarRing(n, dur) + 0.01;
    case 'pizz': return pizzDecay(n) + 0.02;
    case 'bassoon': return Math.max(dur, 0.06) + 0.12;
    case 'vibes': return vibesRing(dur) + 0.02;
    case 'accordion': return Math.max(dur, 0.05) + 0.11;
    case 'flute': return Math.max(dur, 0.12) + 0.2;
    case 'ocarina': return Math.max(dur, 0.12) + 0.22;
    case 'reed': return Math.max(dur, 0.12) + 0.18;
    case 'marimba': return 0.95;
    case 'kalimba': return 1.15;
    case 'musicbox': return 1.35;
    case 'pizzbass': return Math.min(0.75, Math.max(0.3, dur)) + 0.03; // the saw stops sooner, at 0.7 of it
    case 'pad': return dur + 0.75;
    case 'perc': return 0.3;
    default: return dur;
  }
}
export function songPeakOscillators(piece) {
  const ev = [];
  for (const n of piece.notes) {
    const cost = SONG_OSC_PER_NOTE[n.inst] || 0;
    const t0 = (n.step + (n.off || 0)) * piece.stepDur;
    ev.push([t0, cost], [t0 + songVoiceLifeSec(n, piece.stepDur), -cost]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0;
  for (const [, d] of ev) { cur += d; if (cur > peak) peak = cur; }
  return peak;
}

// ===========================================================================
// 7. THE MOTIF, and the tune's shape as numbers (the same measures the diagnosis used).
// ===========================================================================
// sol-la . do-re-mi: two quick notes, a breath, a scamper up to a held landing.
export const MOTIF = { intervals: [2, 3, 2, 2], rhythm: 'x x . x x X' };
export function hasMotif(piece) {
  const mel = piece.notes.filter((n) => (n.role === 'mel' || n.role === 'counter') && !n.grace).sort((a, b) => a.step - b.step);
  const byRole = {};
  for (const n of mel) (byRole[`${n.role}:${n.inst}`] ||= []).push(n);
  return Object.values(byRole).some((line) => {
    for (let i = 0; i + MOTIF.intervals.length < line.length; i++) {
      if (MOTIF.intervals.every((iv, k) => line[i + k + 1].midi - line[i + k].midi === iv)) return true;
    }
    return false;
  });
}
export function tuneStats(piece) {
  const mel = piece.notes.filter((n) => n.role === 'mel' && !n.grace);
  const dur = piece.totalSteps * piece.stepDur;
  const beats = Math.round(piece.totalSteps / piece.spb);
  const onBeat = new Array(beats).fill(false);
  for (const n of mel) onBeat[Math.floor(n.step / piece.spb) % beats] = true;
  let longest = 0, run = 0;
  for (let i = 0; i < beats * 2; i++) { if (!onBeat[i % beats]) { run++; longest = Math.max(longest, run); } else run = 0; }
  const midis = mel.map((n) => n.midi).sort((a, b) => a - b);
  return {
    melodyNotesPerSec: +(mel.length / dur).toFixed(2),
    melodyBreathPct: Math.round(100 * onBeat.filter((x) => !x).length / beats),
    longestBreathBeats: Math.min(longest, beats),
    melodyMedianMidi: midis[midis.length >> 1],
    melodyTopMidi: midis[midis.length - 1],
    notesPerSec: +(piece.notes.filter((n) => !n.grace).length / dur).toFixed(2),
    drumHitsPerSec: +(piece.notes.filter((n) => n.inst === 'perc').length / dur).toFixed(2),
  };
}

// ===========================================================================
// 8. THE SCORE.
// ===========================================================================

// NUTSHELL — the title theme and the game's main theme. C major, 4/4 with a light swing, 104
// bpm. The hook is the motif itself, stated by the flute over a bouncing marimba "chick" and a
// plucked bass; the answer climbs to the tune's one high note (A5) and scampers home. B hands
// the tune to the ocarina for a lyrical falling sequence over the IV; the bridge drops to the
// kalimba calling the motif from further off over a held G, and the return is the whole band.
const NUTSHELL = {
  id: 'main-theme', name: 'Nutshell', key: 'C major', bpm: 104, beats: 4, spb: 4, swing8: 0.2,
  variants: {
    aComp: ['chick', 'chick', 'arp8'],        // the first A: the bounce, or already rolling
    answer: ['kalimba', 'musicbox'],          // who answers the flute in A2 and A3
    backbeat: ['k.h.t.h...h.t.h.', 'k.h.n.h...h.n.h.'], // wood tok, or a finger snap
    graces: [true, false],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.55,
      chords: 'Cmaj7 | Am7 | Dm7 | G7sus4 G7',
      mel: { inst: 'kalimba', vel: 0.7, notes: 'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | r/16 | A4/2 B4/2 r/2 D5/2 E5/2 F5/6 | E5/2 D5/2 r/12' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.55 },
      bass: { pattern: 'root5', vel: 0.75 },
      perc: '..h...h...h...h.' },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'Cmaj7 | Am7 | Fmaj7 | G7sus4 G7 | Cmaj7 | E7 | Am7 D7 | Dm7 G7',
      mel: { inst: 'flute', vel: 0.85, graces: '$graces', notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | r/2 D5/2 C5/2 A4/2 C5/8 | A4/2 B4/2 r/2 D5/2 E5/2 F5/6 | E5/2 D5/2 C5/4 D5/8 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 g:F5 G5/6 | r/2 F5/2 E5/2 D5/2 B4/4 G#4/4 | A4/2 C5/2 E5/4 D5/2 F#5/2 g:G5 A5/4 | F5/4 E5/2 D5/2 C5/2 B4/2 r/4' },
      comp: { inst: 'marimba', pattern: '$aComp', vel: 0.52 },
      bass: { pattern: 'root5', vel: 0.8 },
      perc: '$backbeat' },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Cmaj7 | Am7 | Fmaj7 | G7sus4 G7 | Cmaj7 | E7 | Fmaj7 G7 | C6',
      mel: { inst: 'flute', vel: 0.85, graces: '$graces', notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | r/2 D5/2 C5/2 A4/2 C5/8 | A4/2 B4/2 r/2 D5/2 E5/2 F5/6 | E5/2 D5/2 C5/4 D5/8 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 g:F5 G5/6 | r/2 F5/2 E5/2 D5/2 B4/8 | C5/2 F5/2 g:G5 A5/4 G5/2 F5/2 E5/2 D5/2 | C5/8 r/8' },
      counter: { inst: '$answer', vel: 0.6, notes:
        'r/16 | r/8 E5/2 G5/2 A5/4 | r/16 | r/8 F5/2 G5/2 B5/4 | r/16 | r/8 E5/2 G#5/2 B5/4 | r/16 | r/8 G5/2 E5/2 C5/4' },
      comp: { inst: 'marimba', pattern: 'arp8', vel: 0.42 },
      bass: { pattern: 'walk', vel: 0.8 },
      pad: { vel: 0.5, reg: [55, 72] },
      perc: 'k.h.s.h.k.h.s.h.' },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'Fmaj7 | Em7 | Dm7 | G7 | Fmaj7 | Em7 A7 | Dm7 | G7sus4 G7',
      mel: { inst: 'ocarina', vel: 0.8, notes:
        'A5/6 G5/2 E5/8 | G5/6 F5/2 D5/8 | F5/6 E5/2 C5/8 | D5/4 E5/2 F5/2 G5/4 r/4 |'
        + ' A5/6 G5/2 E5/8 | G5/6 F5/2 E5/4 C#5/4 | D5/6 F5/2 A5/8 | G5/4 F5/4 D5/4 r/4' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42 },
      bass: { pattern: 'root5', vel: 0.75 },
      pad: { vel: 0.6, reg: [53, 70] },
      perc: '..h...h...h...h.' },
    { tag: 'bridge', bars: 4, dyn: 0.55,
      chords: 'Am7/G | Fmaj7/G | Dm7/G | G7',
      mel: { inst: 'kalimba', vel: 0.75, notes: 'A4/2 B4/2 r/2 D5/2 E5/2 G5/6 | r/16 | F4/2 G4/2 r/2 A4/2 C5/2 D5/6 | r/8 G5/2 F5/2 D5/2 B4/2' },
      bass: { pattern: 'root5', pedal: 'G2', vel: 0.7 },
      pad: { vel: 0.65, reg: [55, 74] },
      perc: '................|................|................|........a...a.a.' },
    { tag: 'A3', bars: 8, dyn: 0.9,
      chords: 'Cmaj7 | Am7 | Fmaj7 | G7sus4 G7 | Cmaj7 | E7 | Fmaj7 G7 | C6',
      mel: { inst: 'flute', vel: 0.85, graces: '$graces', notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | r/2 D5/2 C5/2 A4/2 C5/8 | A4/2 B4/2 r/2 D5/2 E5/2 F5/6 | E5/2 D5/2 C5/4 D5/8 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 g:F5 G5/6 | r/2 F5/2 E5/2 D5/2 B4/8 | C5/2 F5/2 g:G5 A5/4 G5/2 F5/2 E5/2 D5/2 | C5/8 r/8' },
      counter: { inst: '$answer', vel: 0.62, notes:
        'r/16 | r/8 E5/2 G5/2 A5/4 | r/16 | r/8 F5/2 G5/2 B5/4 | r/16 | r/8 E5/2 G#5/2 B5/4 | r/16 | r/8 G5/2 E5/2 C5/4' },
      comp: { inst: 'marimba', pattern: 'arp8', vel: 0.45 },
      bass: { pattern: 'walk', vel: 0.85 },
      pad: { vel: 0.5, reg: [55, 72] },
      perc: 'k.h.s.h.k.hks.h.|k.h.s.h.k.hks.h.|k.h.s.h.k.hks.h.|k.h.s.h.k.hks.h.|k.h.s.h.k.hks.h.|k.h.s.h.k.hks.h.|k.h.s.h.k.hks.h.|k...............' },
    // The turnaround: the band drops out and the kalimba hums the tail of the tune over the
    // marimba's bounce, landing on the dominant so the top of the piece is where it resolves.
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Cmaj7 | G7sus4',
      mel: { inst: 'kalimba', vel: 0.65, notes: 'r/8 G5/2 E5/2 D5/4 | C5/8 r/8' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.5 },
      bass: { pattern: 'root5', vel: 0.7 },
      perc: '..h...h...h...h.' },
  ],
};

// WHISKERS UP — the First Hollow, where a new sqwirl learns to hop. D major, a lilting 6/8 at a
// dotted-quarter of 66: the motif slowed into a skipping long-short rhythm on the kalimba, then
// handed to the ocarina, with a curious middle section that asks a question (to the IV and the
// iii, a secondary dominant) and a gentle return. Sparse on purpose: a tutorial's music should
// sit behind the lesson, so the melody moves at about a note a second and the percussion is a
// shaker you barely notice.
const WHISKERS = {
  id: 'first-hollow', name: 'Whiskers Up', key: 'D major', bpm: 66, beats: 2, spb: 6, swing8: 0,
  variants: {
    firstVoice: ['kalimba', 'musicbox'],       // who first sings the tune
    returnVoice: ['ocarina', 'flute'],         // who takes it for A2 and the return
    shaker: ['......h.....', '......h....h'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'D | Gmaj7/D',
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.45, reg: [57, 81] },
      bass: { pattern: 'dotted', vel: 0.7 } },
    { tag: 'A', bars: 8, dyn: 0.65,
      chords: 'D | Bm7 | Gmaj7 | A7sus4 A7 | D | F#m7 B7 | Em7 | A7',
      mel: { inst: '$firstVoice', vel: 0.85, notes:
        'A4/4 B4/2 D5/4 E5/2 | F#5/12 | B4/4 C#5/2 E5/4 F#5/2 | G5/6 E5/4 C#5/2 |'
        + ' A4/4 B4/2 D5/4 E5/2 | A5/6 F#5/4 D#5/2 | E5/4 G5/2 F#5/4 E5/2 | C#5/6 r/6' },
      comp: { inst: 'marimba', pattern: 'lilt68', vel: 0.42, reg: [57, 81] },
      bass: { pattern: 'dotted', vel: 0.75 },
      perc: '$shaker', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.72,
      chords: 'D | Bm7 | Gmaj7 | A7sus4 A7 | D | F#m7 B7 | Em7 A7 | D',
      mel: { inst: '$returnVoice', vel: 0.8, notes:
        'A4/4 B4/2 D5/4 E5/2 | F#5/12 | B4/4 C#5/2 E5/4 F#5/2 | G5/6 E5/4 C#5/2 |'
        + ' A4/4 B4/2 D5/4 E5/2 | A5/6 F#5/4 D#5/2 | G5/4 F#5/2 E5/4 C#5/2 | D5/12' },
      counter: { inst: 'kalimba', vel: 0.55, notes: 'r/12 | r/6 D5/2 F#5/2 A5/2 | r/12 | r/12 | r/12 | r/12 | r/12 | r/6 A4/2 D5/2 F#5/2' },
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.38, reg: [57, 81] },
      bass: { pattern: 'dotted', vel: 0.75 },
      pad: { vel: 0.42, reg: [54, 71] },
      perc: '..h.h...h.h.', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.68,
      chords: 'Gmaj7 | A7 | F#m7 | Bm7 | Em7 | F#7 | Bm7 E7 | A7sus4 A7',
      mel: { inst: '$returnVoice', vel: 0.78, notes:
        'F#5/6 E5/4 D5/2 | C#5/6 E5/6 | A5/6 F#5/4 E5/2 | D5/12 |'
        + ' G5/6 F#5/4 E5/2 | C#5/6 A#4/6 | B4/4 D5/2 G#4/4 B4/2 | D5/6 C#5/6' },
      counter: { inst: 'kalimba', vel: 0.5, notes: 'r/12 | r/12 | r/12 | r/6 F#5/2 A5/2 B5/2 | r/12 | r/12 | r/12 | r/12' },
      comp: { inst: 'marimba', pattern: 'lilt68', vel: 0.36, reg: [57, 81] },
      bass: { pattern: 'dotted', vel: 0.72 },
      pad: { vel: 0.5, reg: [54, 71] },
      perc: 'k.....h.....', percVel: 0.8 },
    { tag: 'A3', bars: 8, dyn: 0.8,
      chords: 'D | Bm7 | Gmaj7 | A7sus4 A7 | D | F#m7 B7 | Em7 A7 | D',
      mel: { inst: '$returnVoice', vel: 0.82, notes:
        'A4/4 B4/2 D5/4 E5/2 | F#5/12 | B4/4 C#5/2 E5/4 F#5/2 | G5/6 E5/4 C#5/2 |'
        + ' A4/4 B4/2 D5/4 E5/2 | A5/6 F#5/4 D#5/2 | G5/4 F#5/2 E5/4 C#5/2 | D5/12' },
      counter: { inst: '$firstVoice', vel: 0.55, notes: 'r/12 | r/6 D5/2 F#5/2 A5/2 | r/12 | r/12 | r/12 | r/12 | r/12 | r/6 A4/2 D5/2 F#5/2' },
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.4, reg: [57, 81] },
      bass: { pattern: 'dotted', vel: 0.78 },
      pad: { vel: 0.45, reg: [54, 71] },
      perc: 'k...h.t...h.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.52,
      chords: 'D | A7sus4',
      mel: { inst: 'kalimba', vel: 0.65, notes: 'r/6 A4/2 D5/2 F#5/2 | E5/6 r/6' },
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.4, reg: [57, 81] },
      bass: { pattern: 'dotted', vel: 0.7 } },
  ],
};

// HAZELNUT HEARTH — the Drey, home. F major, a 3/4 hearth waltz at 116: a reed sings a warm
// tune in the middle of its range over an oom-pah-pah of plucked bass and marimba, with the
// minor iv (Bbm6) for the one bittersweet moment a home tune is allowed. The middle section is
// the MOTIF, on the flute, over the IV: you came home, and home knows the title theme.
const HEARTH = {
  id: 'drey', name: 'Hazelnut Hearth', key: 'F major', bpm: 116, beats: 3, spb: 4, swing8: 0.1,
  variants: {
    homeVoice: ['reed', 'reed', 'ocarina'],   // who sings the hearth tune
    motifVoice: ['flute', 'kalimba'],         // who quotes the motif in B
    comp: ['marimba', 'marimba', 'kalimba'],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.55,
      chords: 'F | Bbmaj7/F | F | C7',
      mel: { inst: 'kalimba', vel: 0.65, notes: 'C5/2 D5/2 r/2 F5/2 G5/4 | A5/8 r/4 | r/12 | r/4 G4/4 Bb4/4' },
      comp: { inst: '$comp', pattern: 'waltz', vel: 0.5, reg: [57, 77] },
      bass: { pattern: 'waltz', vel: 0.8 },
      perc: 'k...s...s...', percVel: 0.8 },
    { tag: 'A', bars: 8, dyn: 0.72,
      chords: 'F | Dm7 | Gm7 | C7 | Am7 | D7 | Gm7 | C7',
      mel: { inst: '$homeVoice', vel: 0.85, notes:
        'g:B4 C5/8 A4/4 | D5/4 F5/4 E5/4 | D5/8 Bb4/4 | C5/12 | E5/8 C5/4 | F#5/4 D5/4 C5/4 | Bb4/4 D5/4 G5/4 | F5/8 E5/4' },
      counter: { inst: 'kalimba', vel: 0.55, notes: 'r/12 | r/12 | r/12 | r/4 E5/2 G5/2 Bb5/4 | r/12 | r/12 | r/12 | r/12' },
      comp: { inst: '$comp', pattern: 'waltz', vel: 0.48, reg: [57, 77] },
      bass: { pattern: 'waltz', vel: 0.85 },
      perc: 'k...s...s...' },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'F | Dm7 | Bbmaj7 | Bbm6 | F/C | D7 | Gm7 | C7',
      mel: { inst: '$homeVoice', vel: 0.85, notes:
        'g:B4 C5/8 A4/4 | D5/4 F5/4 g:G5 A5/4 | G5/8 F5/4 | Db5/8 C5/4 | A4/12 | F#4/4 A4/4 C5/4 | Bb4/4 A4/4 G4/4 | E4/4 G4/4 Bb4/4' },
      counter: { inst: 'kalimba', vel: 0.55, notes: 'r/12 | r/12 | r/12 | r/12 | r/4 C5/2 F5/2 A5/4 | r/12 | r/12 | r/12' },
      comp: { inst: '$comp', pattern: 'waltz', vel: 0.46, reg: [57, 77] },
      bass: { pattern: 'waltz', vel: 0.85 },
      pad: { vel: 0.45, reg: [53, 70] },
      perc: 'k...s...s...' },
    { tag: 'B', bars: 8, dyn: 0.66,
      chords: 'Bbmaj7 | F/A | Gm7 | C7 | Bbmaj7 | A7 | Dm7:8 G7:4 | C7',
      mel: { inst: '$motifVoice', vel: 0.8, notes:
        'C5/2 D5/2 r/2 F5/2 G5/4 | A5/12 | Bb4/2 C5/2 r/2 D5/2 F5/4 | G5/12 |'
        + ' C5/2 D5/2 r/2 F5/2 G5/4 | A5/6 G5/2 E5/4 | F5/4 E5/2 D5/2 B4/4 | C5/4 G4/4 Bb4/4' },
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.38, reg: [57, 77] },
      bass: { pattern: 'waltz', vel: 0.75 },
      pad: { vel: 0.55, reg: [53, 70] },
      perc: 'k.......s...', percVel: 0.8 },
    // The return: the FIRST phrase again, the tune everyone in the Drey knows, now coming home
    // to the tonic instead of stopping on the question it asked the first time.
    { tag: 'A3', bars: 8, dyn: 0.84,
      chords: 'F | Dm7 | Gm7 | C7 | Am7 | D7 | Gm7:8 C7:4 | F',
      mel: { inst: '$homeVoice', vel: 0.85, notes:
        'g:B4 C5/8 A4/4 | D5/4 F5/4 E5/4 | D5/8 Bb4/4 | C5/12 | E5/8 C5/4 | F#5/4 D5/4 C5/4 | Bb4/4 A4/4 G4/2 E4/2 | F4/12' },
      counter: { inst: 'flute', vel: 0.5, notes: 'r/12 | r/12 | r/12 | r/4 G5/2 E5/2 C5/4 | r/12 | r/12 | r/12 | r/4 A4/2 C5/2 F5/4' },
      comp: { inst: '$comp', pattern: 'waltz', vel: 0.48, reg: [57, 77] },
      bass: { pattern: 'waltz', vel: 0.9 },
      pad: { vel: 0.5, reg: [53, 70] },
      perc: 'k...s...s...|k...s...s...|k...s...s...|k...s...s...|k...s...s...|k...s...s...|k...s...s.s.|k...........' },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'F | C7',
      mel: { inst: 'kalimba', vel: 0.6, notes: 'r/12 | r/4 G4/4 Bb4/4' },
      comp: { inst: '$comp', pattern: 'waltz', vel: 0.45, reg: [57, 77] },
      bass: { pattern: 'waltz', vel: 0.8 },
      perc: 'k...........' },
  ],
};

export const SONG_SPECS = { 'main-theme': NUTSHELL, 'first-hollow': WHISKERS, drey: HEARTH };
export const SONG_IDS = Object.keys(SONG_SPECS);
// Loudness trims, measured with `music-render.mjs --levels` so the three pieces sit level with
// each other and with the rest of the intro's music (a louder piece reads as "better" before it
// reads as anything else, and a rotation that lurches is its own kind of annoying).
// At trim 1 they measured L50 -40.7 / -40.8 / -40.0 dB(A)FS at the default sliders, against the
// old intro score's -41.1..-43.9 (median -42.0) at the same sliders, so each is brought to about
// -42: level with what it replaces (the music bus itself is already 1.6 dB down on before), and
// Hazelnut Hearth a touch under, towards the Drey's orchestral guest (-43.9) it alternates with.
const TRIMS = { 'main-theme': 0.87, 'first-hollow': 0.85, drey: 0.77 };
for (const [id, spec] of Object.entries(SONG_SPECS)) spec.trim = TRIMS[id];
export function buildSongById(id, seed = 0x5157524C) {
  const spec = SONG_SPECS[id];
  return spec ? buildSong(spec, seed) : null;
}
