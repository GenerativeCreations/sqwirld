// #19 generative per-zone audio: assert the recipe table covers every zone.
// ambient.js + audio.js read localStorage/window/document at import — shim them so
// this pure-data check runs headless (recipeFor/AMBIENCE never touch WebAudio).
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = {};
globalThis.document = { hidden: false };

const { ZONE_DEFS } = await import('../shared/dungeon.js');
const { AMBIENCE, recipeFor, depthsRecipe, climbRecipe } = await import('../public/js/ambient.js');

let problems = 0;
const fail = (m) => { console.log('  ✗ ' + m); problems++; };

// Every static zone must have an EXPLICIT recipe (never silently fall to DEFAULT) —
// this is the guard that a newly-added ZONE_DEFS zone ships with its own soundscape.
for (const id of Object.keys(ZONE_DEFS)) {
  if (!AMBIENCE[id]) { fail(`ZONE_DEFS zone '${id}' has no explicit ambience recipe`); continue; }
  const r = recipeFor(id);
  if (!r || !Array.isArray(r.layers) || r.layers.length === 0) fail(`'${id}' recipe has no layers`);
  if (!(r.gain > 0)) fail(`'${id}' recipe has no positive gain`);
}

// Every layer must be a known kind with sane params.
const KINDS = new Set(['wind', 'drone', 'event']);
for (const [id, r] of Object.entries(AMBIENCE)) {
  for (const L of r.layers) {
    if (!KINDS.has(L.t)) fail(`'${id}' has unknown layer kind '${L.t}'`);
    if (L.t === 'drone' && !(Array.isArray(L.freqs) && L.freqs.length)) fail(`'${id}' drone has no freqs`);
    if (L.t === 'event' && !(L.max > L.min)) fail(`'${id}' event '${L.kind}' has bad interval`);
  }
}

// Depths landings synthesize by prefix and must deepen (lower drone base) with landing.
const shallow = depthsRecipe(0).layers.find((l) => l.t === 'drone').freqs[0];
const deep = depthsRecipe(10).layers.find((l) => l.t === 'drone').freqs[0];
if (!(deep < shallow)) fail(`depths drone does not deepen with landing (${shallow} -> ${deep})`);
if (!recipeFor('depths:3').layers.length) fail('recipeFor("depths:3") returned no layers');

// Climb boughs synthesize by prefix, and must THIN AND RISE with the bough — the exact
// inverse of the Depths' deepening drone, and the reason the family needs a case here at all:
// without one a climb: id falls silently to DEFAULT and nothing fails.
{
  const wind = (n) => climbRecipe(n).layers.find((l) => l.t === 'wind');
  const drone = (n) => climbRecipe(n).layers.find((l) => l.t === 'drone');
  const low = climbRecipe(1), high = climbRecipe(30);
  if (!(wind(30).freq > wind(1).freq)) fail(`climb wind does not rise with the bough (${wind(1).freq} -> ${wind(30).freq})`);
  if (!(drone(30).freqs[0] > drone(1).freqs[0])) fail(`climb drone does not rise with the bough (${drone(1).freqs[0]} -> ${drone(30).freqs[0]})`);
  if (!(drone(30).gain < drone(1).gain)) fail('climb drone does not thin out as the bough rises');
  if (!(drone(30).gain > 0)) fail('climb drone fades to silence — a missing layer reads as a bug, not as altitude');
  if (!(wind(30).q > wind(1).q && wind(30).lfoDepth > wind(1).lfoDepth)) fail('climb wind does not sharpen and gust harder with height');
  // …and it is the mirror of the Depths, not a copy of them: theirs goes DOWN on the same knob.
  const dDrone = (n) => depthsRecipe(n).layers.find((l) => l.t === 'drone').freqs[0];
  if (!(dDrone(10) < dDrone(0) && drone(10).freqs[0] > drone(1).freqs[0])) fail('climb and depths move their drone the same way — one of them is not a mirror');
  // The canopy's own life leaves; the wood working under load takes over and gets busier.
  const has = (r, k) => r.layers.some((l) => l.t === 'event' && l.kind === k);
  if (!has(low, 'leaf') || !has(low, 'chirp')) fail('the first bough has lost the canopy life it is supposed to still have');
  if (has(high, 'leaf') || has(high, 'chirp')) fail('a bough past the canopy still carries leaf/chirp events');
  const creak = (n) => climbRecipe(n).layers.find((l) => l.t === 'event' && l.kind === 'creak');
  if (!creak(1) || !creak(30)) fail('the climb bed has no creak — nothing is making a noise up there');
  else if (!(creak(30).max < creak(1).max)) fail('the creak does not get more frequent with height');
  // Bounded at both ends: an absurd bough is still a real recipe, never a sine sweep.
  for (const n of [1, 2, 400]) {
    const r = climbRecipe(n);
    if (!(r.gain > 0) || !r.layers.length) fail(`climbRecipe(${n}) is not a playable recipe`);
    for (const L of r.layers) {
      if (!KINDS.has(L.t)) fail(`climb:${n} has unknown layer kind '${L.t}'`);
      if (L.t === 'wind' && !(L.freq > 0 && L.freq <= 3000)) fail(`climb:${n} wind centre ${L.freq} Hz is outside the audible bed`);
      if (L.t === 'drone' && !(L.freqs.length && L.freqs.every((f) => f >= 28))) fail(`climb:${n} drone sinks into inaudible mud`);
      if (L.t === 'event' && !(L.max > L.min)) fail(`climb:${n} event '${L.kind}' has bad interval`);
    }
  }
  if (!recipeFor('climb:3').layers.length) fail('recipeFor("climb:3") returned no layers');
  if (recipeFor('climb:7') === recipeFor('climb:7#2')) { /* same shape by value, not identity — fine */ }
  if (!recipeFor('climb:7#2').layers.length) fail('a sharded bough id did not resolve to a recipe');
}

// Unknown ids never crash and never go silent — they hit DEFAULT.
if (!recipeFor('some-future-zone').layers.length) fail('unknown zone did not fall back to a DEFAULT recipe');

console.log(problems ? `\nAMBIENCE FAIL (${problems})` : `\n✓ ambience recipes cover all ${Object.keys(ZONE_DEFS).length} zones + depths + climb + default`);
process.exit(problems ? 1 : 0);
