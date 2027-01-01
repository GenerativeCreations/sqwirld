globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = {};
globalThis.document = { hidden: false };

const { ZONE_DEFS } = await import('../shared/dungeon.js');
const MUSIC = await import('../public/js/music.js');
const {
  FAMILIES, ZONE_MOODS, SCHED,
  piecesForZone, depthsPieces, climbPieces, moodForZone, nextOrder, pumpSteps, swingOffset,
} = MUSIC;
const SB = await import('../public/js/songbook.js');
const { setMusicVolume, getAudioState } = await import('../public/js/audio.js');

let problems = 0;
const fail = (m) => { console.log('  ✗ ' + m); problems++; };

// An ORCHESTRAL GUEST in a zone's rotation (The Great Drey, music.js ZONE_GUEST). It is a
// different kind of object from a songbook piece — an arc of movements in the orchestral palette —
// so the songbook's rules do not apply to it. What DOES apply here is that it is a guest and not a
// takeover; the palette's own contracts (arc shape, choir level, oscillator budget, seeded
// variation) live in the ORCHESTRAL PALETTE section further down.
const ORCH_MOD = await import('../public/js/orchestra.js');
function checkOrchestralGuest(id, p) {
  if (!p.orchestral) fail(`${id} guest '${p.name}' is not flagged orchestral — scheduleStep would not voice it`);
  if (!(Array.isArray(p.arc) && p.arc.length >= 5)) fail(`${id} guest '${p.name}' has no movement arc`);
  if (typeof p.rebuild !== 'function') fail(`${id} guest '${p.name}' has no rebuild() — every play would be the identical take`);
  if (!(p.totalSteps > 0 && p.stepDur > 0)) fail(`${id} guest '${p.name}' has no playable grid`);
  for (const n of p.notes) {
    if (!(n.step >= 0 && n.step < p.totalSteps)) fail(`${id} guest '${p.name}' note step ${n.step} out of [0,${p.totalSteps})`);
    if (!(n.dur > 0)) fail(`${id} guest '${p.name}' note has non-positive dur`);
    const r = ORCH_MOD.ORCH_RANGES[n.inst];
    if (!r) { fail(`${id} guest '${p.name}' uses unknown instrument '${n.inst}'`); continue; }
    if (n.inst === 'cym') { if (n.midi != null) fail(`${id} guest '${p.name}' cymbal note should be pitchless`); continue; }
    if (!(n.midi >= r[0] && n.midi <= r[1])) fail(`${id} guest '${p.name}' ${n.inst} note ${n.midi} is outside [${r[0]},${r[1]}]`);
  }
}

for (const id of Object.keys(ZONE_DEFS)) {
  const mood = ZONE_MOODS[id];
  if (!mood || !FAMILIES[mood]) { fail(`ZONE_DEFS zone '${id}' has no mood family`); continue; }
  if (moodForZone(id) !== mood) fail(`moodForZone('${id}') disagrees with ZONE_MOODS`);
  const pieces = piecesForZone(id);
  const guest = MUSIC.ZONE_GUEST[id] ? MUSIC.GUEST_BY_ID[MUSIC.ZONE_GUEST[id]] : null;
  if (MUSIC.ZONE_GUEST[id] && !guest) fail(`zone '${id}' names guest '${MUSIC.ZONE_GUEST[id]}', which is not a piece`);
  if (MUSIC.SONG_ZONES[id]) {
    if (!(pieces.length >= 2 && pieces.length <= 4)) fail(`songbook zone '${id}' has ${pieces.length} pieces in rotation (want 2-4, so it still cycles)`);
    if (!(pieces[0] && pieces[0].songbook)) fail(`songbook zone '${id}' does not open on its own songbook piece`);
    if (MUSIC.leadIndexForZone(id) !== 0) fail(`songbook zone '${id}' would shuffle rather than lead with its own piece`);
  } else {
    const own = pieces.filter((p) => FAMILIES[mood].includes(p));
    const others = pieces.filter((p) => !FAMILIES[mood].includes(p) && p !== guest);
    if (!(own.length >= 2 && own.length <= 3)) fail(`zone '${id}' plays ${own.length} pieces of its own family (want 2-3)`);
    if (others.length > 1) fail(`zone '${id}' has ${others.length} pieces from outside its family besides its guest — one lead at most`);
    if (others.length && (pieces[0] !== others[0] || MUSIC.ZONE_LEADS[id] !== others[0])) fail(`zone '${id}' carries a lead piece that does not lead`);
    if (MUSIC.ZONE_LEADS[id] && MUSIC.leadIndexForZone(id) !== 0) fail(`zone '${id}' has a lead but would shuffle`);
    if (!MUSIC.ZONE_LEADS[id] && MUSIC.leadIndexForZone(id) !== -1) fail(`zone '${id}' has no lead but would not shuffle freely`);
    if (!(pieces.length >= 2 && pieces.length <= 4)) fail(`zone '${id}' has ${pieces.length} pieces (want 2-4)`);
  }
  if (guest && pieces[pieces.length - 1] !== guest) fail(`zone '${id}' does not carry its guest '${guest.name}' at the back of its rotation`);
  if (pieces.filter((p) => p.orchestral).length > 1) fail(`zone '${id}' has more than one orchestral piece — the orchestra is a guest, not the rotation`);
  const names = new Set(pieces.map((p) => p.name));
  if (names.size !== pieces.length) fail(`zone '${id}' has duplicate piece names`);
  for (const p of pieces) {
    if (p.orchestral) checkOrchestralGuest(id, p);
    else if (!p.songbook) fail(`zone '${id}' plays '${p.name}', which is neither a songbook nor an orchestral piece (the chiptune engine is gone)`);
  }
}
// Every lead and every guest belongs to a real zone.
for (const z of [...Object.keys(MUSIC.ZONE_LEADS), ...Object.keys(MUSIC.ZONE_GUEST)]) if (!ZONE_DEFS[z]) fail(`a lead or guest is wired to '${z}', which is not a ZONE_DEFS zone`);

// --- THE ENDLESS DEPTHS AND CLIMB, by stratum and reach -------------------------------------
// The band is shared/dungeon.js's (five landings or boughs to a band); music.js keeps its own copy
// so it imports without the server tree, and this pins the two together.
{
  const D = await import('../shared/dungeon.js');
  for (const n of [1, 4, 5, 6, 10, 11, 20, 21, 25, 26, 99, 400]) {
    const want = Math.min(MUSIC.BAND_CAP, D.depthsBand(n));
    if (MUSIC.bandOf(n) !== want || Math.min(MUSIC.BAND_CAP, D.climbBand(n)) !== want) fail(`music.js bandOf(${n}) is ${MUSIC.bandOf(n)} — shared/dungeon.js says band ${want}`);
  }
  if (MUSIC.BAND_CAP !== D.DEPTHS_STRATA.length - 1 || MUSIC.BAND_CAP !== D.CLIMB_REACHES.length - 1) fail(`BAND_CAP ${MUSIC.BAND_CAP} is not the last named stratum/reach`);
}
const lowOf = (pieces, inst) => Math.min(...pieces.flatMap((p) => p.notes.filter((n) => n.midi != null && (!inst || n.role === inst)).map((n) => n.midi)));
const highOf = (pieces) => Math.max(...pieces.flatMap((p) => p.notes.filter((n) => n.role === 'mel').map((n) => n.midi)));
const hitsPerSec = (pieces) => pieces.reduce((a, p) => a + SB.tuneStats(p).drumHitsPerSec, 0) / pieces.length;
const bpmOf = (pieces) => pieces.reduce((a, p) => a + p.bpm, 0) / pieces.length;
for (const [label, at, dir] of [['depths', depthsPieces, -1], ['climb', climbPieces, +1]]) {
  if (!(at(1).length >= 2)) fail(`${label}: fewer than 2 pieces at the first band`);
  // a band per five, capped: an endless run settles rather than sirens
  for (let n = 1; n <= 30; n++) {
    if (at(n) !== at(Math.min(n, 21)) && n >= 21) fail(`${label}: band copies keep changing past the last named band (landing ${n})`);
    if (at(n) !== at(1 + MUSIC.BAND_SIZE * MUSIC.bandOf(n))) fail(`${label}: landing ${n} does not play its band's pieces`);
  }
  if (at(400) !== at(21)) fail(`${label}: the transpose never stops — it must cap at the last named band`);
  // and it BUILDS, band by band, every knob in its direction (pitch, tempo, drums), with the
  // drums strictly heavier where a band adds a drum
  for (let b = 1; b <= MUSIC.BAND_CAP; b++) {
    const prev = at(1 + (b - 1) * MUSIC.BAND_SIZE), cur = at(1 + b * MUSIC.BAND_SIZE);
    if (dir < 0 ? lowOf(cur, 'bass') > lowOf(prev, 'bass') : lowOf(cur, 'bass') < lowOf(prev, 'bass')) fail(`${label}: band ${b}'s bass moves the wrong way (${lowOf(prev, 'bass')} -> ${lowOf(cur, 'bass')})`);
    if (!(bpmOf(cur) > bpmOf(prev))) fail(`${label}: band ${b} is not quicker than band ${b - 1}`);
    if (!(hitsPerSec(cur) >= hitsPerSec(prev))) fail(`${label}: band ${b} plays fewer drums than band ${b - 1}`);
  }
  if (!(dir < 0 ? lowOf(at(21), 'bass') < lowOf(at(1), 'bass') : highOf(at(21)) > highOf(at(1)))) fail(`${label}: the last band does not sit ${dir < 0 ? 'lower' : 'higher'} than the first`);
  if (!(hitsPerSec(at(21)) > hitsPerSec(at(1)) * 1.3)) fail(`${label}: the last band's drums (${hitsPerSec(at(21)).toFixed(2)}/s) are not clearly heavier than the first's (${hitsPerSec(at(1)).toFixed(2)}/s)`);
  // ...and EACH piece builds, not just the pair on average: a band's drums are added only where the
  // piece does not already play that drum, so a piece whose own groove covers those beats would
  // gain nothing (Deeper Still's first version did exactly that, hidden by Underdeep's average)
  at(1).forEach((p, i) => {
    const last = at(21)[i];
    const a = SB.tuneStats(p).drumHitsPerSec, b = SB.tuneStats(last).drumHitsPerSec;
    if (!(b >= a * 1.25)) fail(`${label}: '${p.name}' plays ${a}/s drums at the first band and only ${b}/s at the last — its band drums duplicate its own`);
  });
  // every band copy is its own piece, and stays playable: inside its voices' registers, under
  // the tune's register ceilings, inside its class's bounds (re-checked in the SONGBOOK section)
  for (let b = 0; b <= MUSIC.BAND_CAP; b++) {
    for (const p of at(1 + b * MUSIC.BAND_SIZE)) {
      if (p.band !== b || p.id !== `${p.baseId}@${b}`) fail(`${label}: band ${b}'s '${p.name}' is not that band's own piece (id ${p.id})`);
      for (const n of p.notes) {
        if (n.midi == null) continue;
        const r = SB.SONG_RANGES[n.inst];
        if (!(n.midi >= r[0] && n.midi <= r[1])) { fail(`${label} band ${b} '${p.name}' ${n.inst} note ${n.midi} left [${r[0]},${r[1]}] after the transpose`); break; }
      }
      if (typeof p.rebuild !== 'function' || p.rebuild().id !== p.id) fail(`${label}: band ${b}'s '${p.name}' rebuilds as another piece`);
    }
  }
}
// The Climb is the Depths' MIRROR, not a transposition of them: the Depths sit in minor modes and
// sink, the Climb in major ones and rises.
if (!depthsPieces(1).every((p) => /minor|phrygian|locrian/.test(p.key))) fail(`the Depths are not in dark modes (${depthsPieces(1).map((p) => p.key)})`);
if (!climbPieces(1).every((p) => /major|lydian/.test(p.key))) fail(`the Climb is not in bright modes (${climbPieces(1).map((p) => p.key)})`);
// The rotation: the band's two pieces plus exactly one guest, the deep zones' or the ascent's.
{
  for (const [z, guest] of [['depths:3', MUSIC.DEPTHS_GUEST], ['depths:23', MUSIC.DEPTHS_GUEST], ['climb:7', MUSIC.CLIMB_GUEST], ['climb:1#3', MUSIC.CLIMB_GUEST]]) {
    const ps = piecesForZone(z);
    if (ps.length !== 3 || ps[2].baseId !== guest || ps[2].name !== MUSIC.GUEST_BY_ID[guest].name) fail(`${z} rotation is [${ps.map((p) => p.name)}] — its band's two pieces and the guest '${guest}'`);
    // the guest is the band's own copy, so a new stratum brings its band in even over the guest
    if (ps[2].id !== `${guest}@${MUSIC.bandOf(parseInt(z.split(':')[1], 10))}` || ps[2].rebuild().id !== ps[2].id) fail(`${z}'s guest is not its band's own copy (${ps[2].id})`);
    if (ps[2].notes !== MUSIC.GUEST_BY_ID[guest].notes) fail(`${z}'s guest is not the same music as the guest`);
  }
  if (piecesForZone('depths:3')[2] !== piecesForZone('depths:4')[2] || piecesForZone('depths:3')[2] === piecesForZone('depths:8')[2]) fail('the Depths\' guest is not one copy per stratum');
  if (MUSIC.DEPTHS_GUEST !== MUSIC.ZONE_GUEST.hollowdeep) fail('the Depths do not take the guest of the deep zones they drop out of');
  if (MUSIC.CLIMB_GUEST !== MUSIC.ZONE_GUEST.elderwood5) fail('the Climb does not take the guest of the ascent it steps off the top of');
  if (moodForZone('climb:7') !== 'climb' || moodForZone('depths:7') !== 'depths') fail('a bough or landing resolves to a named family — the prefix branch is missing');
  if (moodForZone('climb:7') !== moodForZone('climb:1#3')) fail('a sharded bough id resolves to a different mood');
}

// Unknown zone never crashes and never goes silent — it falls back to a family.
if (!(piecesForZone('some-future-zone').length >= 2)) fail('unknown zone did not fall back to a family');

// No-immediate-repeat shuffle: over many trials the first piece of a fresh cycle never
// equals the piece that just played (unless there's only one), and it's a real permutation.
let rngState = 12345;
const rng = () => { rngState = (rngState * 1103515245 + 12345) & 0x7fffffff; return rngState / 0x7fffffff; };
for (const count of [2, 3, 4, 5]) {
  for (let last = 0; last < count; last++) {
    for (let t = 0; t < 400; t++) {
      const order = nextOrder(count, last, rng);
      if (order.length !== count) { fail(`nextOrder(${count}) wrong length`); break; }
      if (new Set(order).size !== count) { fail(`nextOrder(${count}) not a permutation`); break; }
      if (order[0] === last) { fail(`nextOrder(${count}) immediately repeated piece ${last}`); break; }
    }
  }
}
// Degenerate single-piece family: must not loop forever trying to avoid a repeat.
if (nextOrder(1, 0, rng)[0] !== 0) fail('nextOrder(1) should return [0]');

// --- Every piece in the score, once, for the cross-piece checks below -----------------------
const ALL = [];
for (const [fam, pieces] of Object.entries(FAMILIES)) for (const p of pieces) ALL.push([fam, p]);
for (const p of MUSIC.BAND_PIECES) ALL.push([p.baseId.split('-')[0], p]);

// THE ROTHEART'S HEART-KICK. ambient.js fires rotheart a `heartbeat` every 2.15-2.50 s and the
// corrupted music is tied to it: one kick on every bar downbeat, the bar itself lasting a
// heartbeat. Both halves are contract — the tempo AND the fact that no section may drop that
// downbeat. Keyed off `pulse === 'heart'`, not off the corrupted family: the contract belongs to
// any piece that claims the heartbeat. READ from ambient.js's own recipe rather than copied, so
// retuning the heartbeat cannot leave the music behind.
const { AMBIENCE } = await import('../public/js/ambient.js');
const hb = (AMBIENCE.rotheart.layers || []).find((L) => L.t === 'event' && L.kind === 'heartbeat');
if (!hb) fail('ambient.js rotheart no longer has a `heartbeat` event — the music contract has lost its anchor');
const HEART_LO = hb ? hb.min : 2.15, HEART_HI = hb ? hb.max : 2.5;
const HEARTS = ALL.filter(([, p]) => p.pulse === 'heart');
if (!HEARTS.length) fail('no piece claims the heart pulse — the rotheart contract has no subject');
if (!FAMILIES.corrupted.every((p) => p.pulse === 'heart')) fail('a corrupted piece does not carry the Rotheart\'s heart pulse');
for (const [fam, p] of HEARTS) {
  const barSteps = p.beats * p.spb;
  const barSec = barSteps * p.stepDur;
  if (!(barSec >= HEART_LO && barSec <= HEART_HI)) {
    fail(`${fam}/'${p.name}' bar is ${barSec.toFixed(3)}s (${(60 / barSec).toFixed(1)} bpm) — outside ambient.js's ${HEART_LO}-${HEART_HI}s heartbeat window`);
  }
  // every take, not just the fixed-seed one: a variant must not drop the kick either
  for (const q of [p, ...[1, 2, 3, 4, 5, 6, 7, 8].map((sd) => SB.buildSong(MUSIC.SONGBOOK_SPECS[p.id], sd))]) {
    const lost = [];
    for (let bar = 0; bar * barSteps < q.totalSteps; bar++) if (!q.notes.some((n) => n.inst === 'perc' && n.step === bar * barSteps && n.kind === 'kick')) lost.push(bar);
    if (lost.length) { fail(`${fam}/'${p.name}' drops the heart-kick on bar(s) ${lost.slice(0, 5)}`); break; }
  }
}

// --- THE KITS. Every family plays the songbook's hand percussion, and its kit is the set of drums
// its pieces play (music.js KITS, read from the score). Timbre carries zone identity alongside
// mode and tempo, so the map may not collapse onto a few kits, and every kind is one the voices
// know (an unknown kind is silent).
{
  const { KITS } = MUSIC;
  for (const fam of Object.keys(FAMILIES)) {
    if (!(KITS[fam] && KITS[fam].length >= 2)) fail(`family '${fam}' plays ${KITS[fam] ? KITS[fam].length : 0} kind(s) of drum — a kit is at least two`);
    for (const k of KITS[fam] || []) if (!Object.values(SB.SONG_PERC).includes(k)) fail(`family '${fam}' plays drum '${k}', which the songbook's kit does not voice`);
  }
  for (const fam of Object.keys(KITS)) if (!FAMILIES[fam]) fail(`KITS names '${fam}', which is not a family`);
  const distinct = new Set(Object.values(KITS).map((k) => k.join(','))).size;
  if (!(distinct >= 8)) fail(`the whole map shares only ${distinct} distinct kits across ${Object.keys(KITS).length} families`);
}

// --- Lookahead scheduler: no drift in a throttled background tab ----------------------
// This is the property the whole engine is shaped around, and it had no test. `pumpSteps`
// is the scheduler's pure core: given the audio clock it decides which steps to queue and
// exactly when they sound. A backgrounded tab throttles setInterval to ~1 s (and worse),
// so the wake pattern is irregular — the note times must not care.
// SWING IS PART OF THE PROPERTY. swingOffset's own comment says it is "applied to the
// note's sounding time only — never to the scheduler's accumulator — so swing can't drift",
// and the test used to schedule without swing at all, so it could not have caught the bug
// that comment names. drive() now returns exactly what tick() computes:
//   scheduleStep(..., s.when + swingOffset(piece, s.step))
// If swing ever leaked into the accumulator, the offsets would compound and the even-index
// (unswung) steps would walk off the grid — which is what the assertions below check.
const PIECE_116 = { swing: 0.15, spb: 4, stepDur: 60 / 116 / 4 }; // Hearthlight's grid
function drive(piece, totalSteps, plays, gaps, ahead = SCHED.AHEAD) {
  const stepDur = piece.stepDur;
  const st = { stepDur, totalSteps, totalStepsToPlay: plays, stepCounter: 0, nextStepTime: 10 };
  let now = 10 - 0.02, gi = 0, wakes = 0;
  const when = [];
  while (st.stepCounter < st.totalStepsToPlay && wakes < 200000) {
    for (const s of pumpSteps(st, now, ahead)) when.push(s.when + swingOffset(piece, s.step));
    now += gaps[gi++ % gaps.length];
    wakes++;
  }
  return when;
}
const STEP = PIECE_116.stepDur; // a real stepDur from the score (116 bpm, 16ths)
const PLAYS = 256 * 3;     // three passes of a 16-bar piece
// Wake patterns: the foreground 250 ms tick, Chrome's ~1 s background throttle, and a
// jittery pattern that never exceeds the 2 s lookahead.
let js = 999983;
const jitter = Array.from({ length: 97 }, () => { js = (js * 1103515245 + 12345) & 0x7fffffff; return 0.05 + (js / 0x7fffffff) * 1.85; });
const SWING_SEC = PIECE_116.swing * STEP;
for (const [label, gaps] of [['foreground 250ms', [SCHED.TICK_MS / 1000]], ['background 1s', [1.0]], ['jittered', jitter]]) {
  const when = drive(PIECE_116, 256, PLAYS, gaps);
  if (when.length !== PLAYS) { fail(`scheduler (${label}) dropped steps: ${when.length}/${PLAYS}`); continue; }
  let worst = 0, worstEven = 0;
  for (let k = 0; k < when.length; k++) {
    // even steps are unswung, odd steps sit exactly one swing offset late — and BOTH are
    // measured against the same absolute grid, never against the previous note.
    const want = 10 + k * STEP + (k % 2 ? SWING_SEC : 0);
    worst = Math.max(worst, Math.abs(when[k] - want));
    if (k % 2 === 0) worstEven = Math.max(worstEven, Math.abs(when[k] - (10 + k * STEP)));
  }
  // Pure float accumulation over 768 steps — anything above a microsecond would be drift.
  if (!(worst < 1e-6)) fail(`swung scheduler (${label}) drifted ${worst}s off the grid`);
  if (!(worstEven < 1e-6)) fail(`swung scheduler (${label}) let swing into the accumulator: unswung steps are ${worstEven}s off the grid`);
  for (let k = 1; k < when.length; k++) {
    if (!(when[k] > when[k - 1])) { fail(`swung scheduler (${label}) emitted non-increasing times at step ${k} (${when[k - 1]} → ${when[k]})`); break; }
  }
}
// A swing offset must be smaller than a step, or the swung note would overtake the next
// one — the reordering that the strictly-increasing check above would catch.
if (!(SWING_SEC > 0 && SWING_SEC < STEP)) fail(`swing offset ${SWING_SEC}s is not inside (0, ${STEP})`);
// A wake gap LONGER than the lookahead (a deeply throttled or suspended tab) must not be
// able to smear the grid: those steps are skipped, and everything after still lands on the
// same absolute beat as if nothing had happened.
{
  const when = drive({ ...PIECE_116, swing: 0 }, 256, PLAYS, [8.0]);
  if (when.length >= PLAYS) fail('a gap beyond the lookahead should have skipped steps');
  for (const w of when) {
    const k = Math.round((w - 10) / STEP);
    if (Math.abs(w - (10 + k * STEP)) > 1e-6) fail(`post-suspend step ${w} is off the beat grid`);
  }
  if (!(when.length > PLAYS * 0.1)) fail('a throttled tab lost essentially the whole piece');
}

let worstTail = 0;
// Every songbook piece and band copy, by the voices' own lifetime model (the pad releases over
// 0.7 s).
for (const p of [...Object.values(MUSIC.SONGBOOK_PIECES), ...MUSIC.BAND_PIECES]) {
  for (const n of p.notes) worstTail = Math.max(worstTail, SB.songVoiceLifeSec(n, p.stepDur));
}
const REST_FLOOR = Math.ceil(worstTail) + 1;
if (!(SCHED.REST_MIN >= REST_FLOOR)) {
  fail(`REST_MIN ${SCHED.REST_MIN}s does not clear the score's longest voice tail (${worstTail.toFixed(2)}s, want >= ${REST_FLOOR}s)`);
}
if (!(SCHED.REST_MIN >= 8 && SCHED.REST_MAX <= 30)) fail(`silence gap ${SCHED.REST_MIN}-${SCHED.REST_MAX}s should be 8-30s`);
if (!(SCHED.REST_MIN < SCHED.REST_MAX)) fail('rest window is inverted');
if (!(SCHED.PIECE_MIN >= 45 && SCHED.PIECE_MAX <= 180)) fail('piece length window is out of range');
// The lookahead has to exceed the worst normal background wake (~1 s) or a backgrounded
// tab drops notes.
if (!(SCHED.AHEAD > 1.5)) fail(`lookahead ${SCHED.AHEAD}s is too short for a throttled tab`);
if (!(SCHED.TICK_MS <= 500)) fail('scheduler tick is too coarse');

// --- Engine contracts, driven through a fake AudioContext -----------------------------
// The engine below the score had no coverage at all, and three of its bugs are only
// reachable through it: the volume slider restarting the soundtrack, a suspended context
// never resuming, and startPiece leaking the outgoing piece's gain node. audio.js builds
// its graph lazily inside ensureCtx(), so a fake `window.AudioContext` installed now is
// the one the whole engine runs on.
const { AudioBuffer: AudioBufferShape } = await import('../scripts/audio-offline.mjs');
function makeFakeAudio(sampleRate) {
  const log = { buffers: 0, bufferSources: 0, gains: 0, resumes: 0, sources: [] };
  // Params RECORD their automation (the TRANSITIONS contracts below read it back), and
  // cancelScheduledValues drops what it cancels, as a browser does.
  class P {
    constructor(v) { this.value = v; this.ev = []; }
    setValueAtTime(v, t) { this.ev.push({ k: 'set', v, t }); return this; }
    linearRampToValueAtTime(v, t) { this.ev.push({ k: 'lin', v, t }); return this; }
    exponentialRampToValueAtTime(v, t) { this.ev.push({ k: 'exp', v, t }); return this; }
    setTargetAtTime(v, t, tc) { this.ev.push({ k: 'tgt', v, t, tc }); return this; }
    cancelScheduledValues(t) { this.ev = this.ev.filter((e) => e.t < t); return this; }
  }
  class N {
    constructor() { this.disconnected = false; }
    connect(d) { return d; }
    disconnect() { this.disconnected = true; }
  }
  // AudioParam attributes are getter-only in a browser, so they are here: `node.gain = x`
  // throws, as it would in Chromium, instead of quietly replacing the param.
  class Gain extends N { constructor() { super(); this._g = new P(1); } get gain() { return this._g; } }
  class Panner extends N { constructor() { super(); this._p = new P(0); } get pan() { return this._p; } }
  class Osc extends N {
    constructor() { super(); this.type = 'sine'; this._f = new P(440); this._d = new P(0); }
    get frequency() { return this._f; }
    get detune() { return this._d; }
    start() {} stop() {}
  }
  class Biquad extends N {
    constructor() { super(); this.type = 'lowpass'; this._f = new P(350); this._q = new P(1); }
    get frequency() { return this._f; }
    get Q() { return this._q; }
  }
  class Src extends N {
    constructor() { super(); this.buffer = null; this.starts = []; }
    start(...a) { this.starts.push(a); }
    stop() {}
  }
  const ctx = {
    sampleRate, currentTime: 0, state: 'running', destination: {},
    resume() { log.resumes++; return Promise.resolve(); },
    createGain() { log.gains++; return new Gain(); },
    createOscillator() { return new Osc(); },
    createBiquadFilter() { return new Biquad(); },
    createBufferSource() { log.bufferSources++; const s = new Src(); log.sources.push(s); return s; },
    // A REAL-SHAPED AudioBuffer (scripts/audio-offline.mjs): getter-only sampleRate, length,
    // duration and numberOfChannels. The plain object this used to return let orchestra.js's
    // `noiseBuf.sampleRate = ...` pass here while it threw on every note in Chromium.
    createBuffer(ch, len, sr) {
      log.buffers++;
      return new AudioBufferShape({ numberOfChannels: ch, length: len, sampleRate: sr });
    },
    createStereoPanner() { return new Panner(); },
  };
  return { ctx, log };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TICKS = (n) => sleep(SCHED.TICK_MS * n + 120);

const eng = makeFakeAudio(44100);
globalThis.window.AudioContext = class { constructor() { return eng.ctx; } };

if (typeof MUSIC.__getPlayer !== 'function') {
  fail('music.js must export __getPlayer() so the engine\'s player lifetime can be tested');
} else {
  // 1. THE VOLUME SLIDER MUST NOT RESTART THE SOUNDTRACK. ui.js binds the Music slider to
  // `input`, and main.js calls setMusicEnabled(r > 0) on every one of those events — so a
  // single drag calls setMusicEnabled(true) dozens of times. Each call used to run
  // beginZone(), fading the piece you were enjoying and shuffling in a new one 1.2 s later.
  // setMusicEnabled must act on the TRANSITION only, like setZoneMusic's early return.
  MUSIC.setMusicEnabled(false);
  MUSIC.setZoneMusic('drey');
  MUSIC.setMusicEnabled(true);
  const p1 = MUSIC.__getPlayer();
  if (!p1) fail('setMusicEnabled(true) with a current zone did not start a player');
  for (let i = 0; i < 8; i++) MUSIC.setMusicEnabled(true); // a slider drag
  const p2 = MUSIC.__getPlayer();
  if (p1 !== p2) fail('setMusicEnabled(true) is not idempotent — dragging the Music slider restarts the soundtrack');
  if (!MUSIC.isMusicEnabled()) fail('setMusicEnabled(true) did not leave music enabled');

  // 7. A SUSPENDED CONTEXT MUST BE RESUMED. Mobile Safari/Chrome suspend the AudioContext
  // when the tab backgrounds; tick() bailed on ctx.state === 'suspended' and nothing ever
  // resumed it, so the music stayed dead until the next zone change.
  eng.ctx.state = 'suspended';
  const before = eng.log.resumes;
  await TICKS(2);
  if (!(eng.log.resumes > before)) fail('tick() bails on a suspended AudioContext and never calls ctx.resume() — backgrounding a mobile tab kills the music until the next zone change');
  eng.ctx.state = 'running';

  // 8. startPiece MUST DISCONNECT THE GAIN IT REPLACES. It installs a fresh per-piece gain
  // on every piece; the old one was simply dropped, still wired to duckGain. It is only
  // inaudible because REST_MIN happens to outlast the longest tail — which is luck, not a
  // contract, so the disconnect is explicit and symmetric with beginZone's fade-out.
  const forceAdvance = async () => {
    const pl = MUSIC.__getPlayer();
    pl.state = 'resting'; pl.restUntil = -1;
    await TICKS(2);
  };
  await forceAdvance();
  const g1 = MUSIC.__getPlayer().gain;
  await forceAdvance();
  const g2 = MUSIC.__getPlayer().gain;
  if (!g1 || !g2) fail('the engine did not start a piece through the fake context');
  else if (g1 === g2) fail('the player did not advance to a second piece');
  else if (!g1.disconnected) fail('startPiece replaced player.gain without disconnecting the old one — every piece leaks a gain node onto duckGain');

  MUSIC.setMusicEnabled(false); // stop the ticker so the process can exit
}

{
  const ren = makeFakeAudio(48000); // a different sample rate, so a cached buffer must rebuild
  if (typeof MUSIC.__installRenderContext !== 'function' || typeof MUSIC.__renderPiece !== 'function') {
    fail('music.js no longer exports the render hooks');
  } else {
    MUSIC.__installRenderContext(ren.ctx);
    const piece = MUSIC.dangerPieceFor('cellar'); // the busiest hand kit in the score
    MUSIC.__renderPiece(piece, ren.ctx.createGain(), 0, piece.totalSteps);
    if (!(ren.log.bufferSources >= 20)) fail(`the render hook only made ${ren.log.bufferSources} noise voices — the pooling check is not exercising anything`);
    if (!(ren.log.buffers <= 1)) fail(`the songbook's voices allocated ${ren.log.buffers} AudioBuffers for ${ren.log.bufferSources} noise hits — pool one buffer and play it from a random offset`);
    const offsets = new Set(ren.log.sources.map((s) => (s.starts[0] ? s.starts[0][1] : undefined)));
    if (offsets.size < 2) fail('every pooled noise hit starts at the same buffer offset — each hit needs its own random start offset or they are all the same sample');
  }
}

{
  const T = MUSIC.TRANSITIONS;
  if (!T) fail('music.js must export TRANSITIONS (the fade and transition rules)');
  else {
    const realSI = globalThis.setInterval, realCI = globalThis.clearInterval, realST = globalThis.setTimeout, realCT = globalThis.clearTimeout;
    let vnow = Math.max(1000, eng.ctx.currentTime), tid = 1;
    const timers = [];
    globalThis.setInterval = (fn, ms) => { const t = { id: tid++, fn, every: ms / 1000, next: vnow + ms / 1000 }; timers.push(t); return t.id; };
    globalThis.setTimeout = (fn, ms = 0) => { const t = { id: tid++, fn, every: 0, next: vnow + ms / 1000 }; timers.push(t); return t.id; };
    globalThis.clearInterval = globalThis.clearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
    const run = (dt) => {
      const to = vnow + dt;
      for (;;) {
        let due = null;
        for (const t of timers) if (t.next <= to + 1e-9 && (!due || t.next < due.next)) due = t;
        if (!due) break;
        vnow = due.next; eng.ctx.currentTime = vnow;
        if (due.every) due.next += due.every; else timers.splice(timers.indexOf(due), 1);
        due.fn();
        const e = MUSIC.__getEngine();
        for (const q of [e.player, e.fight && e.fight.player, ...e.outgoing]) if (q && q.gain) pieceGains.add(q.gain);
      }
      vnow = to; eng.ctx.currentTime = to;
    };
    const pieceGains = new Set(); // every gain the engine used for a piece
    const bar = { style: { display: 'none' } }, fill = { style: { width: '100%' } };
    globalThis.document = { hidden: false, getElementById: (id) => (id === 'boss-bar' ? bar : id === 'boss-fill' ? fill : null) };
    const E = () => MUSIC.__getEngine();
    // every ramp to silence the engine ever schedules, for the no-cut contract at the end
    const fadesOut = [];
    const noteFades = (g) => {
      const ev = g.gain.ev;
      for (let i = 1; i < ev.length; i++) {
        if ((ev[i].k === 'exp' || ev[i].k === 'lin') && ev[i].v <= T.FLOOR * 1.0001 && ev[i - 1].k === 'set') fadesOut.push(ev[i].t - ev[i - 1].t);
      }
    };
    const rampUp = (g) => { const ev = g.gain.ev; const r = ev.filter((e) => e.k === 'exp' && e.v > T.FLOOR * 2); return r.length ? r[r.length - 1] : null; };

    // a fresh start in the Meadow, from silence
    eng.ctx.currentTime = vnow;
    MUSIC.setMusicEnabled(false);
    E().recentAt.clear(); E().ledAt.clear();
    MUSIC.setZoneMusic('meadow');
    MUSIC.setMusicEnabled(true);
    run(2.0);
    let p = E().player;
    if (!(p && p.state === 'playing' && p.piece.name === MUSIC.SURFACE_LEAD.name)) fail(`TRANSITIONS: a first visit to the Meadow does not open on its lead (${p && p.piece && p.piece.name})`);
    else {
      // ARRIVE from silence: the piece rises from FLOOR over IN from its first note
      const up = rampUp(p.gain);
      const first = p.gain.gain.ev[0];
      if (!(first && first.k === 'set' && first.v <= T.FLOOR * 1.0001)) fail('TRANSITIONS: an arriving piece does not start from silence (its gain is not set to FLOOR first)');
      if (!(up && up.t - p.env.t0 >= T.IN - 1e-6 && T.IN >= 1.5)) fail(`TRANSITIONS: an arriving piece does not rise over IN (${up && (up.t - p.env.t0).toFixed(2)} s, IN ${T.IN})`);
    }
    run(20);

    // CONTINUE: the Bramblewood also leads with Field Trip: the same instance plays on
    const before = E().player, beforePiece = before.piece, beforeEv = before.gain.gain.ev.length;
    MUSIC.setZoneMusic('bramblewood');
    run(3);
    if (E().player !== before || E().player.piece !== beforePiece) fail('TRANSITIONS: crossing into a zone that plays the same piece restarted it (CONTINUE)');
    if (before.gain.gain.ev.length !== beforeEv) fail('TRANSITIONS: crossing into a zone that plays the same piece touched its level');
    MUSIC.setZoneMusic('meadow');
    run(3);
    if (E().player !== before) fail('TRANSITIONS: flipping back over the boundary replaced the piece');

    // ARRIVE: into the Drey (its own opening piece is due): fade out, quiet, the new piece rising
    const t0 = vnow;
    MUSIC.setZoneMusic('drey');
    const old = before;
    if (!E().outgoing.includes(old)) fail('TRANSITIONS: the outgoing piece is not kept fading (outgoing)');
    const ev = old.gain.gain.ev, last = ev[ev.length - 1];
    if (!(last && last.k === 'exp' && last.v <= T.FLOOR * 1.0001 && Math.abs(last.t - (t0 + T.OUT)) < 1e-6)) fail(`TRANSITIONS: leaving a zone does not fade its piece exponentially over OUT (${JSON.stringify(last)})`);
    if (!(T.OUT >= 3)) fail(`TRANSITIONS: OUT is ${T.OUT} s — a zone's music leaves slowly (at least 3 s)`);
    run(T.OUT - 0.5);
    if (!(old.nextStepTime >= t0 + T.OUT - 0.6)) fail('TRANSITIONS: the outgoing piece stopped scheduling before its fade ended (it would starve, not fade)');
    if (!(old.nextStepTime <= t0 + T.OUT + old.stepDur + 1e-6)) fail('TRANSITIONS: the outgoing piece scheduled notes past the end of its fade');
    const waiting = E().player;
    if (!(waiting && waiting.state === 'waiting' && Math.abs(waiting.restUntil - (t0 + T.OUT + T.SILENCE)) < 1e-6)) fail('TRANSITIONS: the new zone\'s piece is not held until the fade and a short silence are over');

    // REVIVE: straight back out to the Meadow while Field Trip is still fading
    MUSIC.setZoneMusic('meadow');
    run(0.5);
    if (E().player !== old || E().outgoing.includes(old)) fail('TRANSITIONS: walking straight back did not revive the piece that was fading (REVIVE)');
    else {
      const up = rampUp(old.gain);
      if (!(up && Math.abs(up.v - (old.piece.trim || 1)) < 1e-6 && up.t - (vnow - 0.5) >= T.REVIVE - 1e-6)) fail('TRANSITIONS: a revived piece does not rise back to its level over REVIVE');
      if (old.state !== 'playing' || old.retiring) fail('TRANSITIONS: a revived piece is still marked as leaving');
    }
    run(T.OUT + 3);
    if (E().outgoing.some((x) => x.zoneId === 'drey' && x.state === 'playing')) fail('TRANSITIONS: the Drey\'s dropped arrival played anyway');

    // LEAD ONCE: back into the Drey for real, then home to the Meadow: Field Trip led minutes ago
    // and was just heard, so the Meadow's arrival opens on something else
    MUSIC.setZoneMusic('drey');
    run(T.OUT + T.SILENCE + 2);
    if (!(E().player && E().player.piece && E().player.piece.id === 'drey')) fail(`TRANSITIONS: the Drey's first visit does not open on Hazelnut Hearth (${E().player && E().player.piece && E().player.piece.name})`);
    run(20);
    MUSIC.setZoneMusic('meadow');
    run(T.OUT + T.SILENCE + 2);
    if (E().player && E().player.piece && E().player.piece.name === MUSIC.SURFACE_LEAD.name) fail('TRANSITIONS: the Meadow\'s lead led again within LEAD_COOLDOWN (it plays once, then joins the rotation)');
    // ...and once the cooldown has passed it leads again
    if (!(T.LEAD_COOLDOWN >= 600)) fail(`TRANSITIONS: LEAD_COOLDOWN is ${T.LEAD_COOLDOWN} s — an opening piece is an occasion, not every visit`);
    E().ledAt.set(MUSIC.SURFACE_LEAD.name, vnow - T.LEAD_COOLDOWN - 1);
    E().recentAt.clear();
    MUSIC.setZoneMusic('cellar');
    run(T.OUT + T.SILENCE + 2);
    MUSIC.setZoneMusic('meadow');
    run(T.OUT + T.SILENCE + 2);
    if (!(E().player && E().player.piece && E().player.piece.name === MUSIC.SURFACE_LEAD.name)) fail('TRANSITIONS: once LEAD_COOLDOWN has passed, the Meadow does not lead with its opening piece again');

    // A PENDING arrival follows you: meadow -> cellar -> warren before the cellar's piece begins
    run(10);
    MUSIC.setZoneMusic('cellar');
    const pend = E().player;
    run(1);
    MUSIC.setZoneMusic('warren');
    if (E().player !== pend || pend.zoneId !== 'warren' || pend.state !== 'waiting') fail('TRANSITIONS: a second change before the first arrival began started a second arrival');
    run(T.OUT + T.SILENCE + 1);
    if (!(E().player === pend && pend.state === 'playing')) fail('TRANSITIONS: the pending arrival never began');

    // RECENT, WHEN EVERYTHING IS RECENT: an arrival in a zone whose pieces were all heard lately opens
    // on the one heard longest ago, never the one that just ended (a fast descent used to restart it)
    run(5);
    for (let k = 0; k < 6; k++) { // six arrivals, each oldest a different piece: a shuffle passes all six 1 time in 729
      const zp = piecesForZone('depths:12');
      zp.forEach((x, i) => E().recentAt.set(x.name, vnow - 10 - 40 * ((i + 1 + k) % zp.length)));
      const oldest = zp.reduce((a, x) => (E().recentAt.get(x.name) < E().recentAt.get(a.name) ? x : a));
      MUSIC.setZoneMusic('depths:12');
      run(T.OUT + T.SILENCE + 2);
      if (!(E().player && E().player.piece && E().player.piece.name === oldest.name)) { fail(`TRANSITIONS: with every piece heard lately the arrival opened on '${E().player && E().player.piece && E().player.piece.name}', not the one heard longest ago ('${oldest.name}')`); break; }
      MUSIC.setZoneMusic('warren');
      run(T.OUT + T.SILENCE + 2);
    }

    // A ZONE CHANGE JUST AS A PIECE ENDS. Its last bars are scheduled AHEAD of time, so the player is
    // already 'resting' while they still sound; leaving then is a fade like any other, and the
    // arrival waits for it. (It used to count as silence: the gain was disconnected on the spot,
    // cutting the last two seconds dead. Found rendering the descent through the Depths.)
    run(5);
    {
      const pl = E().player;
      pl.stepCounter = pl.totalStepsToPlay; pl.state = 'resting'; pl.endTime = vnow + 1.0; pl.restUntil = vnow + 30;
      const tz = vnow;
      MUSIC.setZoneMusic('meadow');
      if (!(E().outgoing.includes(pl) && !pl.gain.disconnected)) fail('TRANSITIONS: a zone change as a piece ended cut its last bars (disconnected) instead of fading them');
      const rev = pl.gain.gain.ev, rl = rev[rev.length - 1];
      if (!(rl && rl.k === 'exp' && rl.v <= T.FLOOR * 1.0001 && Math.abs(rl.t - (tz + T.OUT)) < 1e-6)) fail('TRANSITIONS: the last bars of an ending piece are not faded over OUT when the zone changes');
      if (!(E().player.state === 'waiting' && Math.abs(E().player.restUntil - (tz + T.OUT + T.SILENCE)) < 1e-6)) fail('TRANSITIONS: the arrival does not wait for an ending piece\'s last bars to fade');
      run(T.OUT + T.SILENCE + 2);
      if (!pl.gain.disconnected && E().outgoing.includes(pl)) { run(3); }
      if (E().outgoing.includes(pl)) fail('TRANSITIONS: an ending piece faded out is never let go');
    }

    // THE DEPTHS: a landing is not a new soundtrack (the guest, shared by every band, is kept out of
    // the opening so the stratum check below has a band's own piece to hear change)
    E().recentAt.set(MUSIC.GUEST_BY_ID[MUSIC.DEPTHS_GUEST].name, vnow);
    MUSIC.setZoneMusic('depths:0');
    run(T.OUT + T.SILENCE + 2);
    const deep = E().player, deepPiece = deep && deep.piece;
    MUSIC.setZoneMusic('depths:1');
    run(2);
    MUSIC.setZoneMusic('depths:2');
    run(2);
    if (!(E().player === deep && deep.piece === deepPiece)) fail('TRANSITIONS: descending a landing restarted the Depths\' music');
    MUSIC.setZoneMusic('depths:5');
    run(2);
    if (E().player !== deep) fail('TRANSITIONS: the last landing of a stratum restarted the Depths\' music');
    MUSIC.setZoneMusic('depths:6');
    if (!E().outgoing.includes(deep)) fail('TRANSITIONS: crossing into the Fungal Strata did not fade the Root Strata\'s music out');
    run(T.OUT + T.SILENCE + 2);
    if (!(E().player && E().player.piece && (E().player.piece.band === 1 || E().player.piece.id === MUSIC.DEPTHS_GUEST))) fail(`TRANSITIONS: the Fungal Strata do not play their own band (${E().player && E().player.piece && E().player.piece.id})`);

    // BOSS: back to the Cellar for a fight
    MUSIC.setZoneMusic('cellar');
    run(T.OUT + T.SILENCE + 3);
    const zoneP = E().player;
    // an idle boss's bar flickering at the edge of its notice starts nothing
    for (let i = 0; i < 4; i++) { bar.style.display = 'block'; run(1.0); bar.style.display = 'none'; run(1.0); }
    if (E().fight) fail('TRANSITIONS: a flickering boss bar (an idle boss at the edge of its notice) started the fight music');
    // ...nor does a hurt boss's bar that is gone again within BOSS_ENGAGE
    bar.style.display = 'block'; fill.style.width = '80%'; run(T.BOSS_ENGAGE * 0.5); bar.style.display = 'none'; run(1);
    if (E().fight) fail('TRANSITIONS: a boss bar up for less than BOSS_ENGAGE started the fight music');
    // a real fight
    const tb = vnow;
    bar.style.display = 'block'; fill.style.width = '90%';
    run(T.BOSS_ENGAGE + 1.0);
    const F = E().fight;
    if (!F) fail('TRANSITIONS: a hurt boss with its bar up did not start the fight music');
    else {
      if (!MUSIC.DANGER_PIECES.includes(F.player.pieces[0])) fail('TRANSITIONS: the fight music is not the danger family');
      if (F.player.pieces[0] !== MUSIC.dangerPieceFor('cellar')) fail(`TRANSITIONS: a fight in the Cellar plays '${F.player.pieces[0].name}', not its region's boss track`);
      if (!E().outgoing.includes(zoneP)) fail('TRANSITIONS: the zone\'s music did not give way to the fight');
      run(2);
      const up = rampUp(F.player.gain);
      if (!(F.player.state === 'playing' && up && up.t - F.player.env.t0 >= T.BOSS_IN - 1e-6 && T.BOSS_IN >= 1)) fail('TRANSITIONS: the fight music does not rise over BOSS_IN');
      // the bar dropping for less than BOSS_RELEASE (a boss leaping out of range) keeps the fight
      bar.style.display = 'none'; run(T.BOSS_RELEASE * 0.5); bar.style.display = 'block'; run(1);
      if (E().fight !== F) fail('TRANSITIONS: the fight music ended (or restarted) when the bar dropped briefly');
      // the boss falls
      bar.style.display = 'none'; fill.style.width = '100%';
      const tr = vnow;
      run(T.BOSS_RELEASE + 0.5);
      if (E().fight) fail('TRANSITIONS: the fight music did not end after BOSS_RELEASE without a bar');
      const fev = F.player.gain.gain.ev, fl = fev[fev.length - 1];
      if (!(fl && fl.k === 'exp' && fl.v <= T.FLOOR * 1.0001 && fl.t - fev[fev.length - 2].t >= T.BOSS_SETTLE - 1e-6 && T.BOSS_SETTLE >= 4)) fail('TRANSITIONS: the fight music does not settle out over BOSS_SETTLE');
      const back = E().player;
      if (!(back && back.state === 'waiting' && back.restUntil >= tr + T.BOSS_RELEASE + T.BOSS_SETTLE + T.BOSS_AFTER - 0.5)) fail('TRANSITIONS: the zone\'s music does not wait for the fight music to settle before it returns');
      run(T.BOSS_SETTLE + T.BOSS_AFTER + 2);
      if (!(E().player === back && back.state === 'playing' && rampUp(back.gain))) fail('TRANSITIONS: the zone\'s music does not come back (rising) after the fight');
      if (!(vnow - tb > 0)) fail('unreachable');
    }

    // DEATH: the music leaves, holds the quiet, and comes back on a respawn in the same place
    run(10);
    const alive = E().player;
    MUSIC.setMusicMoment('death');
    if (!(E().hushed && !E().player && E().outgoing.includes(alive))) fail('TRANSITIONS: dying does not take the music away');
    else {
      const dev = alive.gain.gain.ev, dl = dev[dev.length - 1];
      if (!(dl.k === 'exp' && dl.t - dev[dev.length - 2].t >= T.DEATH_OUT - 1e-6 && T.DEATH_OUT >= 2)) fail('TRANSITIONS: dying cuts the music instead of fading it over DEATH_OUT');
    }
    run(5);
    if (E().player) fail('TRANSITIONS: music started while the sqwirl was dead');
    MUSIC.setMusicMoment('respawn');
    run(T.RESPAWN_WAIT + T.SILENCE + 1.5);
    if (!(E().player && E().player.state === 'playing' && !E().hushed && rampUp(E().player.gain))) fail('TRANSITIONS: respawning in the same zone does not bring the music back (rising)');
    // dying, then waking in a town: the zone load is the arrival
    run(10);
    MUSIC.setMusicMoment('death');
    run(5);
    MUSIC.setMusicMoment('respawn');
    MUSIC.setZoneMusic('drey');
    if (E().hushed) fail('TRANSITIONS: a zone load after a death leaves the music hushed');
    run(T.OUT + T.SILENCE + 2);
    if (!(E().player && E().player.zoneId === 'drey' && E().player.state === 'playing')) fail('TRANSITIONS: waking in a town does not bring that town\'s music');

    // NO CUTS: every fade to silence the engine scheduled across all of the above is at least 1 s
    for (const g of pieceGains) noteFades(g);
    if (!fadesOut.length) fail('TRANSITIONS: no fades were recorded — the no-cut contract is not exercising anything');
    const shortest = Math.min(...fadesOut);
    if (!(shortest >= 1.0 - 1e-6)) fail(`TRANSITIONS: a fade to silence lasted ${shortest.toFixed(2)} s — a cut (every fade is at least 1 s)`);

    MUSIC.setMusicEnabled(false);
    globalThis.setInterval = realSI; globalThis.clearInterval = realCI; globalThis.setTimeout = realST; globalThis.clearTimeout = realCT;
    globalThis.document = { hidden: false };
  }
}

{
  const O = await import('../public/js/orchestra.js');

  if (!(typeof O.CHOIR_REL_DB === 'number' && O.CHOIR_REL_DB <= -12)) {
    fail(`orchestra: CHOIR_REL_DB is ${O.CHOIR_REL_DB} — the sqwirl choir must sit at or below -12 dB relative to the strings, or it stops being a texture`);
  }
  if (Math.abs(O.CHOIR_REL - Math.pow(10, O.CHOIR_REL_DB / 20)) > 1e-9) {
    fail('orchestra: CHOIR_REL is not the linear form of CHOIR_REL_DB');
  }
  // The chipmunk shift is the other half of "for sqwirls": a high part sung with adult
  // formants is a soprano, not a squirrel.
  if (!(O.CHOIR_FORMANT_SHIFT >= 1.25 && O.CHOIR_FORMANT_SHIFT <= 1.5)) {
    fail(`orchestra: CHOIR_FORMANT_SHIFT ${O.CHOIR_FORMANT_SHIFT} is outside the 1.25-1.5 "chipmunk" window`);
  }
  for (const [v, bands] of Object.entries(O.FORMANTS)) {
    if (!(Array.isArray(bands) && bands.length >= 3)) fail(`orchestra: vowel '${v}' needs at least 3 formant bands`);
  }

  // (c) THE OSCILLATOR BUDGET. Measured from the score by the palette's own cost model, so
  // adding a section to a climax cannot silently blow past what mobile Safari will carry.
  for (const inst of Object.keys(O.ORCH_RANGES)) {
    if (O.OSC_PER_NOTE[inst] == null) fail(`orchestra: instrument '${inst}' has no OSC_PER_NOTE entry — peakOscillators() would under-count it`);
  }
  if (!(O.MAX_OSC >= 24 && O.MAX_OSC <= 64)) fail(`orchestra: MAX_OSC ${O.MAX_OSC} is not a plausible mobile budget`);

  const WANT_DREY = ['drey', 'boughmarket', 'summithold', 'oakheart', 'roost', 'glade'];
  if (O.ORCH_IDS.join() !== 'drey-orchestral') fail(`orchestra: the palette's pieces are [${O.ORCH_IDS}] — wave 2 keeps only The Great Drey`);
  for (const z of Object.keys(ZONE_DEFS)) {
    const has = piecesForZone(z).some((p) => p.id === 'drey-orchestral');
    if (has !== WANT_DREY.includes(z)) fail(`orchestra: zone '${z}' ${has ? 'plays' : 'does not play'} The Great Drey`);
  }
  // THE SONGBOOK GUESTS that replaced the Descent and the Ascent reach the same zones those did.
  const WANT_GUESTS = {
    [MUSIC.DEPTHS_GUEST]: ['hollowdeep', 'rotheart', 'sunlessroot'],
    [MUSIC.CLIMB_GUEST]: ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5', 'stonebough', 'scarp', 'aerie', 'shadegate', 'coldmarrow', 'watchthrone'],
  };
  for (const [gid, zones] of Object.entries(WANT_GUESTS)) {
    const g = MUSIC.GUEST_BY_ID[gid];
    if (!(g && g.songbook)) { fail(`guest '${gid}' is not a songbook piece`); continue; }
    for (const z of Object.keys(ZONE_DEFS)) {
      const has = piecesForZone(z).includes(g);
      if (has !== zones.includes(z)) fail(`guest '${g.name}' ${has ? 'plays in' : 'is missing from'} zone '${z}'`);
    }
  }
  for (const id of ['descent-orchestral', 'ascent-orchestral']) if (MUSIC.previewIds().includes(id)) fail(`'${id}' is still auditionable — wave 2 retired it`);

  const worstRun = (p) => {
    let worst = 1, cur = 1;
    for (let i = 1; i < p.statements.length; i++) {
      const a = p.statements[i - 1], b = p.statements[i];
      if (a.level === b.level && a.inst === b.inst && a.keyShift === b.keyShift) { cur++; if (cur > worst) worst = cur; } else cur = 1;
    }
    return worst;
  };
  const TEMPO_FLOOR = { 'drey-orchestral': 92 };
  for (const p of O.ORCH_PIECES) {
    const run = worstRun(p);
    if (run > 2) fail(`orchestra: '${p.name}' restates its motif unchanged ${run} times in a row — shorten the section or give it a seq`);
    if (!(p.statements.length >= 8)) fail(`orchestra: '${p.name}' states its motif only ${p.statements.length} times`);
    const floor = TEMPO_FLOOR[p.id];
    if (floor && !(p.bpm >= floor)) fail(`orchestra: '${p.name}' is back down to ${p.bpm} bpm (floor ${floor} — it was raised because Robin called these "a little slow")`);
  }
  // The harp's variation pool grew by one shape and the timpani gained a per-play figure,
  // so a take differs from a take in the percussion as well as the filigree.
  if (!(Object.keys(O.ARP_SHAPES).length >= 5)) fail(`orchestra: ${Object.keys(O.ARP_SHAPES).length} arpeggio shapes — the pool was widened to 5, do not narrow it`);
  if (new Set([1, 2, 3, 4, 5, 6, 7, 8].map((sd) => O.buildOrchPiece('drey-orchestral', sd).variant.timpFig)).size < 2) {
    fail('orchestra: the timpani figure never varies across takes — the second percussion variant is dead');
  }
  // The FAMILIES themselves hold no guest: the guest rides in piecesForZone, so a family a future
  // zone joins never silently inherits a guest it wasn't scored for.
  const guestNames = new Set(Object.values(MUSIC.GUEST_BY_ID).map((p) => p.name));
  for (const [fam, p] of ALL) {
    if (guestNames.has(p.name)) fail(`'${p.name}' is inside family '${fam}' — a guest belongs to zones, not to families`);
  }
  if (typeof MUSIC.previewPiece !== 'function') fail('music.js must export previewPiece() so any piece can be auditioned without walking to its zone');

  // --- per-piece contracts ------------------------------------------------------------
  for (const p of O.ORCH_PIECES) {
    const id = `orchestra/'${p.name}'`;
    if (!p.orchestral) fail(`${id} is not flagged orchestral — scheduleStep would voice it with the pluck lead`);

    // LONG-FORM, not a loop. The brief asks for 2.5-4 minutes with an arc.
    const sec = p.totalSteps * p.stepDur;
    if (!(sec >= 150 && sec <= 240)) fail(`${id} runs ${sec.toFixed(1)}s — the brief is 2.5-4 minutes (150-240s)`);

    // THE ARC. intro → build → climax → release → coda, in that order, with the climax
    // louder than everything and the coda quieter than everything, so "uplift and down
    // trends" is a property of the score rather than a claim about it.
    const tags = (p.form || []).map(String);
    if (!(tags.length >= 5)) fail(`${id} has ${tags.length} movement(s) — an arc needs at least intro/build/climax/release/coda`);
    if (tags[0] !== 'intro') fail(`${id} does not open on an 'intro' movement (opens on '${tags[0]}')`);
    if (tags[tags.length - 1] !== 'coda') fail(`${id} does not end on a 'coda' movement (ends on '${tags[tags.length - 1]}')`);
    const dyns = p.arc.map((a) => a.dyn);
    const loudest = dyns.indexOf(Math.max(...dyns));
    if (!(loudest > 0 && loudest < dyns.length - 1)) fail(`${id}'s loudest movement is at the very ${loudest === 0 ? 'start' : 'end'} — a climax needs something before and after it`);
    if (!(dyns[dyns.length - 1] === Math.min(...dyns))) fail(`${id}'s coda is not its quietest movement — it cannot hand back to the intro without a seam`);
    // Brower's contrast rule: the climax must be preceded by something quieter than itself
    // by a real margin, not merely by a slightly-less-loud movement.
    if (!(dyns[loudest] - dyns[loudest - 1] >= 0.12)) {
      fail(`${id}'s climax (dyn ${dyns[loudest]}) is only ${(dyns[loudest] - dyns[loudest - 1]).toFixed(2)} above the movement before it — a loud thing sounds louder after quiet`);
    }
    // The coda must use the intro's forces, or the loop point is a cut.
    const forcesIn = new Set(p.notes.filter((n) => n.step < p.arc[1].bar * p.beats * p.spb).map((n) => n.inst));
    const lastBar = p.arc[p.arc.length - 1].bar * p.beats * p.spb;
    const forcesOut = new Set(p.notes.filter((n) => n.step >= lastBar).map((n) => n.inst));
    for (const inst of forcesOut) {
      if (!forcesIn.has(inst)) fail(`${id}'s coda plays '${inst}', which its intro does not — the loop back to the intro is a seam`);
    }

    // Every note inside its section's register, and the register table complete.
    for (const n of p.notes) {
      if (!(n.step >= 0 && n.step < p.totalSteps)) fail(`${id} note step ${n.step} out of [0,${p.totalSteps})`);
      if (!(n.dur > 0)) fail(`${id} note has non-positive dur`);
      const r = O.ORCH_RANGES[n.inst];
      if (!r) { fail(`${id} uses unknown instrument '${n.inst}'`); continue; }
      if (n.inst === 'cym') { if (n.midi != null) fail(`${id} cymbal note should be pitchless`); continue; }
      if (!(n.midi >= r[0] && n.midi <= r[1])) fail(`${id} ${n.inst} note ${n.midi} is outside [${r[0]},${r[1]}]`);
    }
    // The choir only ever sustains — a choir that moves is a lead, whatever its level.
    for (const n of p.notes.filter((x) => x.inst === 'choir')) {
      if (!(n.dur * p.stepDur >= 1.5)) fail(`${id} has a ${(n.dur * p.stepDur).toFixed(2)}s choir note — the choir sustains under the strings, it does not phrase`);
      if (!O.FORMANTS[n.vowel]) fail(`${id} choir note has vowel '${n.vowel}', which FORMANTS does not define`);
    }

    // THE BUDGET, per piece.
    const osc = O.peakOscillators(p);
    if (!(osc <= O.MAX_OSC)) fail(`${id} peaks at ${osc} simultaneous oscillators (budget ${O.MAX_OSC}) — it will not hold up on mobile Safari`);
    if (!(osc >= 12)) fail(`${id} peaks at only ${osc} oscillators — that is not an orchestra`);

  }

  // SEEDED VARIATION. Two plays of the same piece must actually differ — a different
  // arpeggio shape, theme carrier, ornament or choir octave — or "lots of variability" is a
  // comment. Over many seeds the variant record must take more than one value.
  const variants = new Set();
  for (let sd = 1; sd <= 24; sd++) variants.add(JSON.stringify(O.buildOrchPiece('drey-orchestral', sd).variant));
  if (variants.size < 4) fail(`orchestra: 24 seeds produced only ${variants.size} distinct arrangements — the per-play variation is not varying`);
  // ...and a FIXED seed must be reproducible, or a WAV cannot be re-rendered for comparison.
  const a = O.buildOrchPiece('drey-orchestral', 7), b = O.buildOrchPiece('drey-orchestral', 7);
  if (JSON.stringify(a.notes) !== JSON.stringify(b.notes)) fail('orchestra: the same seed produced two different takes — the renders are not reproducible');
  // …and reproducible ALL THE WAY DOWN. The voices themselves use a little randomness when a
  // note is scheduled (each saw's drift in a string section, each choir voice's detune); if
  // that came from Math.random, two renders of one seeded take would differ, and "here is the
  // WAV and here is the command that made it" would be false. Every note carries its own
  // seed for it.
  for (const p of [a, ...O.ORCH_PIECES]) {
    const loose = p.notes.filter((n) => n.inst !== 'cym' && n.jit == null);
    if (loose.length) fail(`orchestra: ${loose.length} note(s) of '${p.name}' carry no per-note seed — their voice would draw from Math.random and the same seed would render a different WAV`);
  }
  if (typeof O.ORCH_PIECES[0].rebuild !== 'function') fail('orchestra: a piece carries no rebuild() — startPiece cannot make the next play differ');

  // THE BUDGET HOLDS FOR EVERY TAKE, not just the fixed-seed one measured above. startPiece()
  // calls rebuild() with a fresh random seed each time a piece comes round, so the take a
  // player actually hears is one this file has never seen. A budget that only held for the
  // seed in the report would be a budget in name only.
  for (const id of O.ORCH_IDS) {
    let worst = 0, worstSeed = 0;
    for (let sd = 1; sd <= 96; sd++) {
      const osc = O.peakOscillators(O.buildOrchPiece(id, sd));
      if (osc > worst) { worst = osc; worstSeed = sd; }
    }
    if (worst > O.MAX_OSC) fail(`orchestra: '${id}' peaks at ${worst} oscillators on seed ${worstSeed} (budget ${O.MAX_OSC}) — the fixed-seed take is under budget but a real play is not`);
  }
}

for (const gone of ['TAILWIND', 'buildTailwind', 'TAILWIND_ID', 'INSTRUMENT_RANGES', 'DRUM_MAP', 'PERC_KINDS', 'FAMILY_KIT', 'ZONE_ORCH']) {
  if (gone in MUSIC) fail(`music.js still exports ${gone} — retired in wave 2`);
}
if (MUSIC.previewIds().includes('tailwind')) fail('Tailwind is still auditionable — retired in wave 2');
if ('MAIN_THEME_SPEC' in ORCH_MOD) fail('orchestra.js still exports Tailwind\'s orchestral half (MAIN_THEME_SPEC)');
if (typeof MUSIC.setTitleMusic !== 'function') fail('music.js must export setTitleMusic() — main.js starts the title track on the first user gesture');
if (MUSIC.leadIndexForZone('oakheart') !== -1) fail('a zone with no lead piece should shuffle freely');
for (const p of Object.values(MUSIC.SONGBOOK_PIECES)) if ('kit' in p) fail(`'${p.name}' still carries a chiptune drum kit name`);

{
  const O = await import('../public/js/orchestra.js');
  const songs = Object.values(MUSIC.SONGBOOK_PIECES);
  for (const sid of SB.SONG_IDS) if (!(MUSIC.SONGBOOK_PIECES[sid] && MUSIC.SONGBOOK_PIECES[sid] === MUSIC.SONG_BY_ID[sid])) fail(`the approved songbook piece '${sid}' is missing from SONGBOOK_PIECES`);
  if (songs.some((p) => !p || !p.songbook)) fail('SONGBOOK_PIECES holds something that is not a songbook piece');
  // A piece's spec, and a take of it from any seed (a band copy re-applies its band).
  const specOf = (p) => MUSIC.SONGBOOK_SPECS[p.baseId || p.id];
  const take = (p, sd) => (p.baseId ? MUSIC.buildBandPiece(p.id, sd) : SB.buildSong(specOf(p), sd));
  // Every family is ALL songbook, every one of its pieces a SONGBOOK_PIECES entry (so it is held
  // to the rules below), and no family is one piece in two keys.
  for (const fam of Object.keys(MUSIC.FAMILY_SPECS)) {
    if (!FAMILIES[fam] || FAMILIES[fam].some((p) => !p.songbook || MUSIC.SONGBOOK_PIECES[p.id] !== p)) fail(`family '${fam}' is not all songbook pieces from SONGBOOK_PIECES`);
    const fp = FAMILIES[fam] || [];
    if (new Set(fp.map((p) => p.key)).size !== fp.length || new Set(fp.map((p) => p.bpm)).size !== fp.length) fail(`family '${fam}' has two pieces in one key or at one tempo (${fp.map((p) => `${p.key} ${p.bpm}`)})`);
    if (fp.length > 1 && new Set(fp.map((p) => p.meter)).size < 2) fail(`family '${fam}' is all in ${fp[0].meter}`);
  }
  for (const z of MUSIC.SURFACE_ZONES) if (MUSIC.ZONE_LEADS[z] !== MUSIC.SURFACE_LEAD) fail(`zone '${z}' does not lead with the surface lead`);
  if (!(MUSIC.ZONE_LEADS.elderwood3 && MUSIC.ZONE_LEADS.elderwood3.name === 'The Spiral')) fail('the Spiral (elderwood3) does not lead with The Spiral');
  for (const [z, lead] of Object.entries(MUSIC.ZONE_LEADS)) {
    if (!lead.songbook || MUSIC.SONGBOOK_PIECES[lead.id] !== lead) fail(`zone '${z}' leads with '${lead.name}', which is not a songbook piece in SONGBOOK_PIECES`);
    if (Object.values(FAMILIES).some((f) => f.includes(lead))) fail(`zone '${z}''s lead '${lead.name}' is inside a family — a lead belongs to its zone`);
    if (!(piecesForZone(z).length >= 3)) fail(`zone '${z}' has nothing to rotate to after ${lead.name}`);
  }
  if (MUSIC.ZONE_LEADS.firsthollow) fail('the First Hollow leads with a zone lead — it has its own piece (see SONG_ZONES)');

  // WHERE THEY PLAY. The title screen is the main theme's, alone; the Hollow and the Drey open
  // on their own piece; the family mapping underneath is untouched.
  const title = piecesForZone(MUSIC.TITLE_ZONE);
  if (!(title.length === 1 && title[0] === MUSIC.MAIN_THEME && MUSIC.MAIN_THEME.songbook)) fail(`the title screen plays [${title.map((p) => p.name).join(', ')}] — it is the (songbook) main theme's screen`);
  const hollow = piecesForZone('firsthollow').map((p) => p.id);
  if (hollow[0] !== 'first-hollow' || !hollow.includes('main-theme')) fail(`the First Hollow's rotation is [${hollow}] — its own piece first, the main theme in the rotation`);
  const drey = piecesForZone('drey');
  if (drey[0].id !== 'drey' || !drey.some((p) => p.orchestral)) fail(`the Drey's rotation is [${drey.map((p) => p.name)}] — its own piece first, its orchestral guest kept`);
  if (ZONE_MOODS.firsthollow !== 'pastoral' || ZONE_MOODS.drey !== 'cozy') fail('the songbook pass moved a zone between mood families — it must not');

  const meters = new Set(), keys = new Set(), tempos = new Set();
  for (const p of [...songs, ...MUSIC.BAND_PIECES.filter((x) => x.band > 0)]) {
    const id = `songbook/'${p.name}'${p.band ? `@${p.band}` : ''}`;
    meters.add(p.meter); keys.add(p.key); tempos.add(p.bpm);
    const barSteps = p.beats * p.spb;
    // --- the notes themselves
    for (const n of p.notes) {
      if (!(n.step >= 0 && n.step < p.totalSteps)) fail(`${id} note step ${n.step} out of [0,${p.totalSteps})`);
      if (!(n.dur > 0)) fail(`${id} note has non-positive dur`);
      if (!(Math.abs(n.off || 0) < 1)) fail(`${id} note offset ${n.off} is a step or more off its grid — swing and graces are fractions of a step`);
      if (!SB.SONG_INSTRUMENTS.includes(n.inst)) { fail(`${id} uses unknown voice '${n.inst}'`); continue; }
      if (n.inst === 'perc') { if (!Object.values(SB.SONG_PERC).includes(n.kind)) fail(`${id} plays unknown percussion '${n.kind}'`); continue; }
      const r = SB.SONG_RANGES[n.inst];
      if (!(n.midi >= r[0] && n.midi <= r[1])) fail(`${id} ${n.inst} note ${n.midi} is outside [${r[0]},${r[1]}]`);
    }
    const CLASS = {
      calm: { bpm: [60, 132], nps: 11, perc: 3, tune: 3 },
      stakes: { bpm: [84, 144], nps: 14, perc: 4.5, tune: 3.5 },
      danger: { bpm: [120, 152], nps: 18, perc: 6, tune: 4 },
    };
    const C = CLASS[p.intensity];
    if (!C) { fail(`${id} is in no intensity class ('${p.intensity}')`); continue; }
    const DANGER = p.intensity === 'danger';
    if (DANGER !== !!p.danger) fail(`${id}'s danger flag and intensity class disagree`);
    if (!(p.bpm >= C.bpm[0] && p.bpm <= C.bpm[1])) fail(`${id} runs at ${p.bpm} bpm — the ${p.intensity} class lives at ${C.bpm[0]}-${C.bpm[1]}`);
    const t = SB.tuneStats(p);
    if (!(t.notesPerSec <= C.nps)) fail(`${id} plays ${t.notesPerSec} notes/s — the ${p.intensity} ceiling is ${C.nps} (the old intro's 12-21 was the "annoying")`);
    if (!(t.drumHitsPerSec <= C.perc)) fail(`${id} hits percussion ${t.drumHitsPerSec} times/s — the ${p.intensity} ceiling is ${C.perc} (the old intro ran 5-8.5)`);
    if (DANGER) {
      // DANGER, MEASURED: the harmony is dark (at least half the bars' time on a minor, diminished
      // or half-diminished chord, and at least one diminished colour), and the drums BUILD (the
      // loudest section hits at least 1.5x as often as the first A).
      let dark = 0, total = 0, dim = false;
      for (const bar of p.harmony) for (const c of bar) {
        const len = c.s1 - c.s0; total += len;
        if (['m', 'm7', 'm6', 'dim', 'dim7', 'm7b5'].includes(c.quality)) dark += len;
        if (['dim', 'dim7', 'm7b5'].includes(c.quality)) dim = true;
      }
      if (!(dark / total >= 0.5)) fail(`${id} sits on minor or diminished harmony only ${(100 * dark / total).toFixed(0)}% of the time — danger is at least half dark`);
      if (!dim) fail(`${id} has no diminished or half-diminished chord — the danger class's tension colour is missing`);
      const rate = (tag) => { const a = p.arc.find((x) => x.tag === tag); if (!a) return 0; const bs = p.beats * p.spb; return p.notes.filter((n) => n.inst === 'perc' && n.step >= a.bar * bs && n.step < (a.bar + a.bars) * bs).length / a.bars; };
      const peakTag = p.arc[p.arc.map((a) => a.dyn).indexOf(Math.max(...p.arc.map((a) => a.dyn)))].tag;
      if (!(rate(peakTag) >= 1.5 * rate('A'))) fail(`${id}'s drums do not build: ${rate(peakTag).toFixed(1)} hits a bar at its peak against ${rate('A').toFixed(1)} in its first A`);
    }
    // --- THE TUNE FIRST: a singable pace, and phrases that end
    if (!(t.melodyNotesPerSec >= 0.8 && t.melodyNotesPerSec <= C.tune)) fail(`${id}'s tune moves ${t.melodyNotesPerSec} notes/s — hummable is 0.8-${C.tune} in the ${p.intensity} class`);
    if (!(t.melodyBreathPct >= 15)) fail(`${id}'s tune starts a note on ${100 - t.melodyBreathPct}% of beats — it has to breathe (>= 15% of beats free; the old intro's breathed 0-2%)`);
    if (!(t.longestBreathBeats >= 2)) fail(`${id}'s longest breath is ${t.longestBreathBeats} beat(s) — a phrase needs room to end`);
    // --- WARM REGISTER: the old leads sat at a median of D5-C#6 and climbed to C7
    if (!(t.melodyMedianMidi <= 77)) fail(`${id}'s tune sits at a median of midi ${t.melodyMedianMidi} (ceiling 77, F5)`);
    if (!(t.melodyTopMidi <= 84)) fail(`${id}'s tune climbs to midi ${t.melodyTopMidi} (ceiling 84, C6)`);
    // --- ROUND TIMBRES: every melody voice is a wind or a struck/plucked tine. The second pass
    // adds the struck bars (marimba, vibraphone), the plucked strings (nylon guitar, pizzicato) and
    // the bassoon, each sines/triangles or a saw only under a lowpass a few harmonics up; the
    // accordion, the brightest voice in the palette, stays off the tune.
    for (const inst of p.melodyInst) if (!['flute', 'ocarina', 'reed', 'kalimba', 'musicbox', 'marimba', 'vibes', 'guitar', 'pizz', 'bassoon'].includes(inst)) fail(`${id}'s tune is on '${inst}' — melodies belong to the rounded voices`);
    // --- A REAL FORM: sections, a contrast, a return
    if (!(p.sections >= 5)) fail(`${id} has ${p.sections} sections — intro, A, A', B and a return at least`);
    const melOf = (tag) => { const a = p.arc.find((x) => x.tag === tag); return a ? p.notes.filter((n) => n.role === 'mel' && !n.grace && n.step >= a.bar * barSteps && n.step < (a.bar + 2) * barSteps).map((n) => n.midi).join(',') : ''; };
    const aOpen = melOf('A');
    if (!aOpen) fail(`${id} has no 'A' section with a tune`);
    const later = p.arc.slice(p.arc.findIndex((x) => x.tag === 'A') + 2).map((x) => melOf(x.tag));
    if (!later.includes(aOpen)) fail(`${id}'s A theme never returns after its contrasting section — that is a medley, not a form`);
    if (!p.arc.some((x) => x.tag === 'B' && melOf('B') && melOf('B') !== aOpen)) fail(`${id} has no contrasting B section`);
    // --- DYNAMICS: the peak is inside the piece, the ends are soft (so the loop hands over quietly)
    const dyns = p.arc.map((a) => a.dyn);
    const loud = dyns.indexOf(Math.max(...dyns));
    if (!(loud > 0 && loud < dyns.length - 1)) fail(`${id}'s loudest section is at the ${loud === 0 ? 'start' : 'end'}`);
    if (!(dyns[0] <= Math.min(...dyns) + 0.1 && dyns[dyns.length - 1] <= Math.min(...dyns) + 0.1)) fail(`${id} does not start and end soft (dyns ${dyns})`);
    // --- THE LOOP JOINS HOME: the last chord is the first one's own chord or its dominant
    const firstRoot = p.harmony[0][0].root, lastBar = p.harmony[p.harmony.length - 1];
    const lastRoot = lastBar[lastBar.length - 1].root;
    if (!(lastRoot === firstRoot || (lastRoot - firstRoot + 12) % 12 === 7)) fail(`${id} ends on ${lastBar[lastBar.length - 1].sym}, which does not lead back to ${p.harmony[0][0].sym} at the top`);
    const overrun = p.notes.filter((n) => n.role === 'mel' && n.step + n.dur > p.totalSteps);
    if (overrun.length) fail(`${id} has ${overrun.length} melody note(s) written past the loop point`);
    // --- HARMONY LINT. A melody note on a bar's downbeat is a chord tone, a colour tone (9th,
    // 6th/13th, or a major 7th over a chord without a flat 7th), or an appoggiatura that resolves
    // by step to a chord tone on the very next note. Anything else is a wrong note nobody heard,
    // because this music is written by reading, not by ear, and this is the ear.
    const mel = p.notes.filter((n) => n.role === 'mel' && !n.grace).sort((a, b) => a.step - b.step);
    const chordAt = (step) => { const segs = p.harmony[Math.floor(step / barSteps)]; const w = step % barSteps; return segs.find((c) => w >= c.s0 && w < c.s1) || segs[0]; };
    const fits = (m, c) => {
      const pc = m % 12, rel = (pc - c.root + 12) % 12;
      return c.tones.includes(pc) || rel === 2 || rel === 9 || (rel === 11 && !c.tones.includes((c.root + 10) % 12));
    };
    mel.forEach((n, i) => {
      if (n.step % barSteps !== 0) return;
      const c = chordAt(n.step);
      if (fits(n.midi, c)) return;
      const nx = mel[i + 1];
      if (nx && Math.abs(nx.midi - n.midi) <= 2 && chordAt(nx.step).tones.includes(nx.midi % 12)) return;
      fail(`${id} bar ${Math.floor(n.step / barSteps) + 1}: midi ${n.midi} on the downbeat does not fit ${c.sym} and does not resolve`);
    });
    // --- THE MOTIF: every piece carries it (the leitmotif the later zones re-arrange)
    if (!SB.hasMotif(p)) fail(`${id} does not carry the sqwirl motif (intervals ${SB.MOTIF.intervals})`);
    // --- CPU: the budget holds for takes nobody has heard
    const spec = specOf(p);
    if (!spec) { fail(`${id} has no spec in SONGBOOK_SPECS`); continue; }
    let worstOsc = 0;
    for (let sd = 1; sd <= 32; sd++) worstOsc = Math.max(worstOsc, SB.songPeakOscillators(take(p, sd)));
    if (!(worstOsc <= O.MAX_OSC)) fail(`${id} peaks at ${worstOsc} simultaneous oscillators (budget ${O.MAX_OSC})`);
    // --- NO TWO PLAYS THE SAME, and a fixed seed is reproducible
    const vs = new Set();
    for (let sd = 1; sd <= 16; sd++) vs.add(JSON.stringify(take(p, sd).variant));
    if (vs.size < 3) fail(`${id}: 16 seeds produced only ${vs.size} arrangement(s)`);
    if (JSON.stringify(take(p, 7).notes) !== JSON.stringify(take(p, 7).notes)) fail(`${id}: one seed rendered two different takes`);
    if (typeof p.rebuild !== 'function') fail(`${id} has no rebuild() — every play would be the identical take`);
    if (!(p.trim > 0 && p.trim <= 1.5)) fail(`${id} has no sane loudness trim (${p.trim})`);
  }
  {
    const tier = (z) => piecesForZone(z).filter((x) => x.songbook && x !== MUSIC.GUEST_BY_ID[MUSIC.ZONE_GUEST[z]]);
    const EXTERIOR = ['elderwood1', 'elderwood3', 'elderwood4', 'elderwood5'];
    const FIVE = ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5'];
    for (const z of EXTERIOR) for (const x of tier(z)) if (x.intensity !== 'stakes') fail(`'${x.name}' plays on the outside of the World Tree (${z}) in the ${x.intensity} class — the climb is stakes`);
    if (!tier('elderwood2').some((x) => x.intensity === 'calm')) fail('the Underbough lost its calm breather');
    for (let i = 1; i < EXTERIOR.length; i++) {
      const lo = hitsPerSec(tier(EXTERIOR[i - 1])), hi = hitsPerSec(tier(EXTERIOR[i]));
      if (!(hi > lo)) fail(`the World Tree does not build: ${EXTERIOR[i]}'s drums (${hi.toFixed(2)}/s) are not busier than ${EXTERIOR[i - 1]}'s (${lo.toFixed(2)}/s)`);
    }
    const tempos = FIVE.map((z) => bpmOf(tier(z)));
    if (tempos[4] !== Math.max(...tempos)) fail(`the Sunthrone (${tempos[4].toFixed(0)} bpm) is not the quickest tier of the climb (${tempos.map((x) => x.toFixed(0))})`);
    if (tempos[1] !== Math.min(...tempos)) fail(`the Underbough (${tempos[1].toFixed(0)} bpm) is not the climb's breather (${tempos.map((x) => x.toFixed(0))})`);
    if (!(hitsPerSec(tier('elderwood1')) > hitsPerSec(FAMILIES.pastoral))) fail('the World Tree\'s first tier is no busier than the fields below it');
  }
  {
    const DEEP = ['roots', 'hollowdeep', 'rotheart', 'sunlessroot', 'depths:1', 'depths:24'];
    const HIGH = ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5', 'stonebough', 'scarp', 'aerie', 'shadegate', 'coldmarrow', 'watchthrone', 'climb:1', 'climb:30'];
    const region = (z) => (DEEP.includes(z) ? 'deep' : HIGH.includes(z) ? 'high' : 'surface');
    for (const z of [...Object.keys(ZONE_DEFS), ...DEEP, ...HIGH]) {
      if (MUSIC.bossRegionFor(z) !== region(z)) fail(`a fight in '${z}' is scored for the ${MUSIC.bossRegionFor(z)} region, not the ${region(z)}`);
      const b = MUSIC.dangerPieceFor(z);
      if (!(b && b.intensity === 'danger' && MUSIC.DANGER_PIECES.includes(b))) fail(`a fight in '${z}' plays no danger-class boss track`);
    }
    const bosses = ['meadow', 'rotheart', 'elderwood4'].map((z) => MUSIC.dangerPieceFor(z));
    if (new Set(bosses).size !== 3) fail('the three regions do not have three different boss tracks');
    if (new Set(bosses.map((x) => x.key)).size !== 3 || new Set(bosses.map((x) => x.bpm)).size !== 3) fail(`the boss tracks share a key or a tempo (${bosses.map((x) => `${x.key} ${x.bpm}`)})`);
    if (MUSIC.DANGER_PIECES.length !== 3) fail(`${MUSIC.DANGER_PIECES.length} boss tracks — one per region is three`);
  }
  // The first pass's three places, three pieces: not one piece in three keys.
  {
    const three = SB.SONG_IDS.map((sid) => MUSIC.SONG_BY_ID[sid]);
    const m3 = new Set(three.map((p) => p.meter)), k3 = new Set(three.map((p) => p.key)), t3 = new Set(three.map((p) => p.bpm));
    if (m3.size < 3 || k3.size < 3 || t3.size < 3) fail(`the first pass's three pieces share a meter, key or tempo (${[...m3]}, ${[...k3]}, ${[...t3]})`);
  }
  // THE FIRST TWO BARS ARE THE PIECE'S OWN (Yokota and Kondo: the identity is in the opening
  // measures). Every piece's A theme opens with its own two bars: no two pieces in the score may
  // share both the rhythm (onsets, in beats) and the contour (each step up, down or level) of
  // their first two bars of A, which is what a re-keyed copy of a tune would share.
  {
    const opening = (p) => {
      const a = p.arc.find((x) => x.tag === 'A');
      const barSteps = p.beats * p.spb, s0 = a.bar * barSteps;
      const mel = p.notes.filter((n) => n.role === 'mel' && !n.grace && n.step >= s0 && n.step < s0 + 2 * barSteps).sort((x, y) => x.step - y.step);
      const rhythm = mel.map((n) => +((n.step - s0) / p.spb).toFixed(3)).join(',');
      const contour = mel.slice(1).map((n, i) => Math.sign(n.midi - mel[i].midi)).join('');
      return `${p.beats}/${p.spb}|${rhythm}|${contour}`;
    };
    const seen = new Map();
    for (const p of songs) {
      const k = opening(p);
      if (seen.has(k)) fail(`'${p.name}' opens its A with the same two bars (rhythm and contour) as '${seen.get(k)}' — a re-keyed copy, not a new tune`);
      seen.set(k, p.name);
    }
  }
}

// --- Settings round-trip + migration mapping (headless localStorage) ------------------
// Fresh localStorage mock we can inspect.
const store = {};
globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };

// setMusicVolume persists to the new key and clamps.
setMusicVolume(0.42);
if (store.squirrelVolMusic !== '0.42') fail(`Music slider did not persist (got ${store.squirrelVolMusic})`);
setMusicVolume(5); // clamps to 1
if (store.squirrelVolMusic !== '1') fail(`Music slider did not clamp to 1 (got ${store.squirrelVolMusic})`);

// Migration: legacy 'squirrelVolume' → Master, and 'squirrelSoundscape'=0 → Ambience 0.
// audio.js reads these at import, so exercise the mapping in a child module import with a
// pre-seeded store.
const migStore = { squirrelVolume: '0.35', squirrelSoundscape: '0' };
globalThis.localStorage = { getItem: (k) => (k in migStore ? migStore[k] : null), setItem: (k, v) => { migStore[k] = String(v); } };
const audioMig = await import('../public/js/audio.js?mig=1');
const st = audioMig.getAudioState();
if (Math.abs(st.masterVol - 0.35) > 1e-9) fail(`legacy volume did not migrate to Master (got ${st.masterVol})`);
if (st.ambienceVol !== 0) fail(`legacy soundscape=off did not migrate to Ambience 0% (got ${st.ambienceVol})`);
if (!(st.musicVol > 0)) fail(`Music default should be > 0 (got ${st.musicVol})`);
if (st.sfxVol !== audioMig.AUDIO_DEFAULTS.sfx) fail(`SFX default should be AUDIO_DEFAULTS.sfx ${audioMig.AUDIO_DEFAULTS.sfx} (got ${st.sfxVol})`);

console.log(problems ? `\nMUSIC FAIL (${problems})` : `\n✓ music: ${Object.keys(ZONE_DEFS).length} zones × mood families (2 pieces, a lead, a guest), the Depths and Climb by stratum and reach (band per five, capped, building), the heart-pulse window, hand kits, swung lookahead no-drift, rest floor, engine lifecycle (slider idempotence, suspend/resume, gain disposal), pooled noise, transitions (continue, revive, arrive, a new stratum, lead once, boss by region, death), orchestral palette (choir <= -12dB, arc, oscillator budget, the Drey's zones), the songbook guests' zones, Tailwind and the chiptune engine retired, songbook (title/Hollow/Drey wiring, every family, lead and band copy, calm/stakes/danger bounds, tune pace + breaths, register, form with a return, soft ends, loop joins home, harmony lint, the motif, own opening bars, CPU, variation), the World Tree builds, a boss track per region, shuffle, settings round-trip + migration`);
process.exit(problems ? 1 : 0);
