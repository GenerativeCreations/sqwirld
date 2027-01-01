globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = {};
globalThis.document = { hidden: false };

const { OfflineCtx, OscNode, BiquadNode, meter, median } = await import('../scripts/audio-offline.mjs');

let problems = 0;
const fail = (m) => { console.log('  ✗ ' + m); problems++; };

// --- 1. The defaults, pinned ------------------------------------------------------------
// Changing one of these is a deliberate act with a reason attached (and a re-run of --levels).
const EXPECT = { master: 0.7, music: 0.5, ambience: 0.35, sfx: 0.6 };
{
  const writes = [];
  globalThis.localStorage = { getItem: () => null, setItem: (k, v) => writes.push([k, v]) };
  const AUD = await import('../public/js/audio.js?defaults');
  const D = AUD.AUDIO_DEFAULTS;
  if (!D) fail('audio.js must export AUDIO_DEFAULTS');
  else {
    for (const [k, v] of Object.entries(EXPECT)) {
      if (D[k] !== v) fail(`AUDIO_DEFAULTS.${k} is ${D[k]}, pinned at ${v} — re-measure with music-render.mjs --levels and update this pin with a reason`);
    }
    for (const [k, v] of Object.entries(D)) {
      if (Math.abs(v * 20 - Math.round(v * 20)) > 1e-9) fail(`AUDIO_DEFAULTS.${k} ${v} is off the settings slider's 0.05 grid — the panel would show a percentage the slider cannot return to`);
      if (!(v > 0 && v < 1)) fail(`AUDIO_DEFAULTS.${k} ${v} leaves the slider no room above it (the sound effects used to default to 100%)`);
    }
    const st = AUD.getAudioState();
    if (st.masterVol !== D.master || st.musicVol !== D.music || st.ambienceVol !== D.ambience || st.sfxVol !== D.sfx) {
      fail(`a fresh player does not get the defaults (got ${JSON.stringify(st)})`);
    }
  }
  // 2a. Nothing writes a default. The only writes to squirrelVol* are the setters, which the
  // settings sliders call on `input`; loading audio.js and reading its state must write nothing,
  // or the old default would have been frozen into every player's storage on first run.
  if (writes.some(([k]) => /^squirrelVol/.test(k))) fail(`audio.js wrote ${writes.map(([k]) => k).join(', ')} without a slider moving — the defaults would be frozen per player`);
}
{
  // 2b. A player who moved a slider keeps it, including a player who chose exactly the OLD
  // default (sfx 100%).
  const mine = { squirrelVolSfx: '1', squirrelVolMusic: '0.6', squirrelVolAmbience: '0.25', squirrelVolMaster: '0.9' };
  globalThis.localStorage = { getItem: (k) => (k in mine ? mine[k] : null), setItem: () => {} };
  const AUD = await import('../public/js/audio.js?player');
  const st = AUD.getAudioState();
  if (st.sfxVol !== 1 || st.musicVol !== 0.6 || st.ambienceVol !== 0.25 || st.masterVol !== 0.9) {
    fail(`a player's own slider settings did not survive (got ${JSON.stringify(st)})`);
  }
}

// --- The measured mix: the real graph, offline -------------------------------------------
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const SR = 44100;
const ctx = new OfflineCtx(SR);
globalThis.window.AudioContext = function RenderAudioContext() { return ctx; };
const AUD = await import('../public/js/audio.js');
const MUSIC = await import('../public/js/music.js');
const AMB = await import('../public/js/ambient.js');
const { musicBus, ambienceBus } = AUD.getAudioNodes(); // builds master + buses at the defaults
MUSIC.__installRenderContext(ctx);
AMB.__installRenderContext(ctx);
const reset = () => { ctx._sources = []; ctx.__setTime(0); };

// Seeded Math.random, so a borderline number is the same number on every run.
{
  let s = 1;
  Math.random = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// THE REFERENCE: the music a new player hears first (the title screen, then the First Hollow's
// and the Drey's rotations), each read over a 12 s window a quarter of the way in, so an intro
// or a coda does not stand in for the piece. Their median L50 is what every other bus is held to.
const WINDOW = 12;
const musicRows = [];
{
  const seen = new Set();
  for (const zone of [MUSIC.TITLE_ZONE, 'firsthollow', 'drey']) {
    for (const piece of MUSIC.piecesForZone(zone)) {
      if (seen.has(piece.name)) continue;
      seen.add(piece.name);
      reset();
      const g = ctx.createGain();
      g.gain.value = piece.trim || 1;
      g.connect(musicBus);
      const steps = Math.ceil(WINDOW / piece.stepDur);
      MUSIC.__renderPiece(piece, g, 0, steps + Math.ceil(1.5 / piece.stepDur), { fromStep: Math.floor(piece.totalSteps / 4) });
      // 1.5 s of pre-roll is rendered and skipped, so notes sounding into the window are in it
      const s = ctx.render(WINDOW + 1.5);
      musicRows.push({ name: piece.name, ...meter(s, SR, 1.5, WINDOW + 1.5) });
    }
  }
}
const MUSIC_L50 = median(musicRows.map((r) => r.l50));
const MUSIC_LUFS = median(musicRows.map((r) => r.lk));
if (!(musicRows.length >= 3)) fail(`only ${musicRows.length} intro pieces measured`);
// The music itself is part of the mix: nothing in the intro may be a lot louder than the rest.
for (const r of musicRows) {
  if (r.l50 > MUSIC_L50 + 4) fail(`music '${r.name}' runs ${(r.l50 - MUSIC_L50).toFixed(1)} dB over the other intro pieces — the rotation would lurch`);
}

// --- 3. Every sound effect, against the music ---------------------------------------------
const SFX_CEIL = 6;    // no louder than the music's own peaks (its LAFmax runs ~+6 over its L50)
const SFX_FLOOR = -10; // and never so quiet it is lost under it
const sfxRows = [];
for (const name of Object.keys(AUD.sfx)) {
  reset();
  ctx.__setTime(0.05);
  AUD.sfx[name]();
  const made = ctx._sources.slice();
  ctx.__setTime(0);
  const s = ctx.render(2.2);
  const m = meter(s, SR, 0);
  sfxRows.push({ name, ...m });
  const over = m.lmax - MUSIC_L50;
  if (over > SFX_CEIL) fail(`sfx.${name} peaks ${over.toFixed(1)} dB over the music's typical level (ceiling +${SFX_CEIL}) — tame it in audio.js, do not lower the whole bus`);
  if (over < SFX_FLOOR) fail(`sfx.${name} peaks ${over.toFixed(1)} dB under the music's typical level (floor ${SFX_FLOOR}) — it will not be heard`);
  if (m.peak > -12) fail(`sfx.${name} sample peak ${m.peak} dBFS at default sliders (ceiling -12)`);
  // --- 5. No bare square/sawtooth: their fizz, not their thump, is what reads as harsh.
  for (const src of made) {
    if (!(src instanceof OscNode) || !['square', 'sawtooth'].includes(src.type)) continue;
    const first = src.outs[0];
    if (!(first instanceof BiquadNode && first.type === 'lowpass')) {
      fail(`sfx.${name} plays a bare ${src.type} wave — give it an lp: cutoff (see tone())`);
      break;
    }
  }
}
if (!(sfxRows.length >= 20)) fail(`only ${sfxRows.length} sound effects measured`);
// The order the game was written with survives the taming.
const L = Object.fromEntries(sfxRows.map((r) => [r.name, r.lmax]));
if (!(L.levelup >= L.chestOpen && L.chestOpen >= L.loot)) fail(`the ding (${L.levelup}) must stay over the chest (${L.chestOpen}), and the chest over a pickup (${L.loot})`);
if (!(L.crit > L.hitEnemy)) fail(`a crit (${L.crit}) must land harder than a hit (${L.hitEnemy})`);

{
  const stings = AUD.DEATH_STINGS || {};
  if (!AUD.DEATH_STINGS || !stings[AUD.DEATH_STING_DEFAULT]) fail('audio.js must export DEATH_STINGS and a DEATH_STING_DEFAULT that is one of them');
  if (!(Object.keys(stings).length >= 2 && Object.keys(stings).length <= 3)) fail(`${Object.keys(stings).length} death stings — the page offers the owner two or three`);
  for (const [name, d] of Object.entries(stings)) {
    if (!(d.notes.length === 3 && d.notes[0] > d.notes[1] && d.notes[1] > d.notes[2])) fail(`death sting '${name}' is not a falling three-note figure (${d.notes})`);
    if (!['ocarina', 'kalimba'].includes(d.voice)) fail(`death sting '${name}' is on '${d.voice}' — the brief is a rounded voice (ocarina or kalimba)`);
    reset();
    ctx.__setTime(0.05);
    AUD.deathSting(name);
    const made = ctx._sources.slice();
    ctx.__setTime(0);
    const s = ctx.render(2.2);
    const m = meter(s, SR, 0);
    const over = m.lmax - MUSIC_L50;
    if (over > SFX_CEIL || over < SFX_FLOOR) fail(`death sting '${name}' peaks ${over.toFixed(1)} dB against the music's typical level (window [${SFX_FLOOR}, +${SFX_CEIL}])`);
    if (m.peak > -12) fail(`death sting '${name}' sample peak ${m.peak} dBFS (ceiling -12)`);
    for (const src of made) if (src instanceof OscNode && !['sine', 'triangle'].includes(src.type)) { fail(`death sting '${name}' plays a ${src.type} wave — rounded voices only`); break; }
    // its length: from the first sample within 30 dB of its own peak to the last
    const thr = Math.pow(10, (m.peak - 30) / 20);
    let first = -1, last = -1;
    for (let i = 0; i < s.length; i++) if (Math.abs(s[i]) > thr) { if (first < 0) first = i; last = i; }
    const len = (last - first) / SR;
    if (!(first >= 0 && len >= 0.7 && len <= 1.3)) fail(`death sting '${name}' lasts ${len.toFixed(2)} s — the brief is about a second`);
    sfxRows.push({ name: `deathSting.${name}`, ...m, len });
  }
}

// --- 4. The ambience beds, against the music ----------------------------------------------
const BED_UNDER_A = 10, BED_UNDER_LUFS = 7;
for (const zone of ['firsthollow', 'drey']) {
  reset();
  AMB.__renderBed(zone, ambienceBus, { events: 24 });
  const m = meter(ctx.render(24), SR, 0);
  if (!(MUSIC_L50 - m.l50 >= BED_UNDER_A)) fail(`the ${zone} bed is only ${(MUSIC_L50 - m.l50).toFixed(1)} dB(A) under the music (want >= ${BED_UNDER_A})`);
  if (!(MUSIC_LUFS - m.lk >= BED_UNDER_LUFS)) fail(`the ${zone} bed is only ${(MUSIC_LUFS - m.lk).toFixed(1)} LU under the music K-weighted (want >= ${BED_UNDER_LUFS}) — on headphones it is a second soundtrack`);
}

const worst = sfxRows.reduce((a, r) => (r.lmax > a.lmax ? r : a));
console.log(problems ? `\nAUDIO MIX FAIL (${problems})`
  : `\n✓ audio mix: defaults pinned (${JSON.stringify(EXPECT)}), never written, a player's own kept; music L50 ${MUSIC_L50.toFixed(1)} dB(A)FS over ${musicRows.length} intro pieces; ${sfxRows.length} effects within [${SFX_FLOOR}, +${SFX_CEIL}] dB of it (loudest ${worst.name} ${(worst.lmax - MUSIC_L50 >= 0 ? '+' : '')}${(worst.lmax - MUSIC_L50).toFixed(1)}); beds >= ${BED_UNDER_A} dB(A) / ${BED_UNDER_LUFS} LU under; no bare square/saw on the sfx bus`);
process.exit(problems ? 1 : 0);
