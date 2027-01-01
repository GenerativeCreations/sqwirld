// ?look= — the landing site's designer hands the game a sqwirl.
//
// sqwirld.com lets a visitor build a squirrel before they ever load the game, and every Play link
// it emits carries that squirrel as `?look=1h2153050`. This suite pins the game's half of that
// contract. It is a CROSS-REPO contract, which is the whole reason the encoder below is copied in
// verbatim rather than described: the site owns the encoder, this repo owns the decoder, and
// nothing but a test that runs both can notice the day one of them drifts.
//
// Five things are locked here:
//
//   1. ROUND TRIP        — the SITE's encoder (public/designer.js, copied verbatim) → the GAME's
//                          decoder gives back the look that went in, for every field, exhaustively
//                          across every legal index of every field.
//   2. THE FIELD TABLE   — the game's OWN ranges, parsed out of actors.js and ui.js source, match
//                          the ranges the site's format comment documents. This is the assertion
//                          that fails when someone appends a fur colour on one side only.
//   3. MALFORMED IN      — wrong version, wrong length, non-base-36, empty, absent, and every
//                          non-string a URL parser can hand back → null. Never a throw, never a
//                          half-applied look.
//   4. CLAMPING          — a digit past the end of a table (a token from a newer site build, or a
//                          hand-edited URL) lands on the nearest index the GAME actually has,
//                          because the game's tables are authoritative.
//   5. NO PARAM          — a plain URL yields null, and the caller's fallback (randomLook) rolls
//                          in range every time. Plus source contracts that title.js wires all of
//                          this to the two seed points, strips the parameter, and keeps the
//                          untrusted value out of every innerHTML sink.
//
// Run: node test/titlelook.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeLookToken, lookFromSearch, randomLook, LOOK_FIELDS, LOOK_TOKEN_VERSION }
  from '../public/js/looklink.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// ---------------------------------------------------------------------------------------------
// THE SITE'S ENCODER — copied VERBATIM from sqw-site/public/designer.js.
//
// Do not "clean this up", do not import it, do not re-derive it from LOOK_FIELDS. Its value is
// that it is a literal copy of the other repo's code: if the site ever reorders FIELDS or bumps
// LOOK_VERSION, this block stops matching what the game decodes and section 1 goes red. A tidied
// version that shares the game's constants would agree with the game by construction and would
// therefore prove nothing at all.
// ---------------------------------------------------------------------------------------------
const FIELDS = ['fur', 'belly', 'eyes', 'ears', 'tail', 'patch', 'chonk', 'cheeks'];
const LOOK_VERSION = '1';
const FIELDS2 = [...FIELDS, 'eyeShape', 'eyes2'];
const encodeLook2 = (look) => '2' + FIELDS2.map((f) => (look[f] ?? 0).toString(36)).join('');
function encodeLook(look) {
  return LOOK_VERSION + FIELDS.map((f) => (look[f] ?? 0).toString(36)).join('');
}

// The ranges the SITE believes in (designer.js's format comment / squirrel3d.js LOOK_RANGES),
// written out as counts. Section 2 checks these against what the game's source actually has.
const SITE_RANGES = { fur: 18, belly: 4, eyes: 12, ears: 4, tail: 6, patch: 3, chonk: 11, cheeks: 11 };

// ---------------------------------------------------------------------------------------------
// THE GAME'S ranges, read out of the real source files rather than typed here — actors.js and
// ui.js pull in three.js, so they cannot be imported from node, but their tables are plain
// literals and counting them is exact. A hardcoded expectation here would be a third copy of the
// table and would drift as happily as the site's.
// ---------------------------------------------------------------------------------------------
const actors = read('public/js/actors.js');
const uiSrc = read('public/js/ui.js');
const titleSrc = read('public/js/title.js');

const countHexArray = (src, name) => {
  const at = src.indexOf(`export const ${name} = [`);
  if (at === -1) return -1;
  const body = src.slice(at, src.indexOf('];', at));
  return (body.match(/0x[0-9a-f]+/gi) || []).length;
};
const countStringArray = (src, name) => {
  const at = src.indexOf(`export const ${name} = [`);
  if (at === -1) return -1;
  const body = src.slice(at, src.indexOf('];', at));
  return (body.match(/'[^']*'/g) || []).length;
};
// lookpicker.js's chonk slider is the single definition of the body-shape range.
const sliderMax = Number((read('public/js/lookpicker.js').match(/type: 'range', min: '0', max: '(\d+)'/) || [])[1]);
const GAME_RANGES = {
  fur: countHexArray(actors, 'FUR_COLORS'),
  belly: countHexArray(actors, 'BELLY_COLORS'),
  eyes: countHexArray(actors, 'EYE_COLORS'),
  ears: countStringArray(uiSrc, 'EARS_OPTIONS'),
  tail: countStringArray(uiSrc, 'TAIL_OPTIONS'),
  patch: countStringArray(uiSrc, 'PATCH_OPTIONS'),
  chonk: sliderMax + 1,
  cheeks: sliderMax + 1,
};

// ===== 1. THE FIELD TABLE: site vs game, field by field =====
console.log('\n— the field table: the site and the game agree —');
ok(LOOK_FIELDS.join(',') === FIELDS.join(','),
  `field ORDER matches the site's, exactly and in order (${FIELDS.join(' ')})`);
ok(LOOK_TOKEN_VERSION === LOOK_VERSION, `version digit matches the site's ('${LOOK_VERSION}')`);
ok(LOOK_FIELDS.length === 8, 'eight fields — the token is 1 version digit + 8, fixed width 9');
for (const f of FIELDS) {
  ok(GAME_RANGES[f] > 0, `game source yields a real range for '${f}' (parsed ${GAME_RANGES[f]})`);
  ok(GAME_RANGES[f] === SITE_RANGES[f],
    `'${f}': game ${GAME_RANGES[f]} === site ${SITE_RANGES[f]} — the two repos are in step`);
}
ok(Object.keys(SITE_RANGES).every((f) => FIELDS.includes(f)) && Object.keys(SITE_RANGES).length === FIELDS.length,
  'no field exists on one side and not the other');
// The picker's largest index must still fit in ONE base-36 digit, or the fixed-width token breaks.
for (const f of FIELDS) {
  ok(GAME_RANGES[f] - 1 <= 35, `'${f}' max index ${GAME_RANGES[f] - 1} still fits one base-36 digit`);
}

// ===== 2. ROUND TRIP: site encoder → game decoder =====
console.log('\n— round trip: everything the site can encode, the game decodes back —');
const R = GAME_RANGES;
const eq = (a, b) => FIELDS.every((f) => a[f] === b[f]);

// Every legal index of every field, one field varied at a time against a fixed base.
let rtFails = 0, rtCount = 0;
const base = { fur: 0, belly: 0, eyes: 0, ears: 0, tail: 0, patch: 0, chonk: 5, cheeks: 0 };
for (const f of FIELDS) {
  for (let i = 0; i < R[f]; i++) {
    const look = { ...base, [f]: i };
    const back = decodeLookToken(encodeLook(look), R);
    rtCount++;
    if (!back || !eq(look, back)) { rtFails++; if (rtFails < 4) console.log(`      ${f}=${i} → ${encodeLook(look)} → ${JSON.stringify(back)}`); }
  }
}
ok(rtFails === 0, `every legal index of every field round-trips (${rtCount} single-field looks)`);

// And a spread of full random looks, so a field-ORDER swap (which single-field walks with a
// zero base would survive) cannot hide.
let mixFails = 0;
for (let n = 0; n < 500; n++) {
  const look = {};
  for (const f of FIELDS) look[f] = Math.floor(Math.random() * R[f]);
  const back = decodeLookToken(encodeLook(look), R);
  if (!back || !eq(look, back)) { mixFails++; if (mixFails < 4) console.log(`      ${JSON.stringify(look)} → ${encodeLook(look)} → ${JSON.stringify(back)}`); }
}
ok(mixFails === 0, '500 fully-random looks round-trip — every field distinct, so the order is pinned');

// A worked example, spelled out, so the format is legible in the test output too.
{
  const look = { fur: 17, belly: 2, eyes: 1, ears: 3, tail: 5, patch: 0, chonk: 10, cheeks: 0 };
  const token = encodeLook(look);
  ok(token === '1h21350a0', `the site encodes it as '1h21350a0' (got '${token}')`);
  ok(token.length === 9, 'a token is exactly 9 characters — fixed width, no delimiter');
  ok(/^1[0-9a-z]{8}$/.test(token), 'a worked token is lower-case alphanumeric — nothing needs escaping');
  ok(eq(decodeLookToken(token, R), look), 'a maxed-out sqwirl (fur 17 / tail 5 / chonk 10) survives the trip');
}

// VERSION 2: the new eyes. Old links must go on meaning what they meant.
{
  const R2 = { ...R, eyeShape: 6, eyes2: 13 };
  let bad = 0;
  for (let n = 0; n < 500; n++) { const l = {}; for (const f of FIELDS2) l[f] = Math.floor(Math.random() * R2[f]); const back = decodeLookToken(encodeLook2(l), R2); if (!back || FIELDS2.some((f) => back[f] !== l[f])) bad++; }
  ok(bad === 0, '500 random version 2 looks round-trip, eye shape and second colour included');
  const v1 = decodeLookToken('1h2350a50', R2);
  ok(v1 && v1.eyes === 3 && !('eyeShape' in v1), 'a version 1 link still reads, keeps its eye colour, and leaves the shape to the default (the button)');
  ok(decodeLookToken('2h2350a50', R2) === null && decodeLookToken('1h2350a5000', R2) === null, 'each version has its own length: a cut or padded link is refused');
  const z = decodeLookToken('2zzzzzzzzzz', R2);
  ok(z && z.eyeShape === 5 && z.eyes2 === 12, 'and the new digits are clamped like the rest');
  ok(/eyeShape: EYE_STYLES\.length/.test(titleSrc) && /eyes2: EYE_COLORS\.length \+ 1/.test(titleSrc), 'title.js clamps them against the pickers\' own tables');
}

// VERSION 3: the ear tufts, a choice of their own on any ear shape.
{
  const F3 = [...FIELDS2, 'tufts'], R3 = { ...R, eyeShape: 6, eyes2: 13, tufts: countStringArray(uiSrc, 'TUFT_OPTIONS') };
  const encode3 = (l) => '3' + F3.map((f) => (l[f] ?? 0).toString(36)).join('');
  let bad = 0;
  for (let n = 0; n < 500; n++) { const l = {}; for (const f of F3) l[f] = Math.floor(Math.random() * R3[f]); const back = decodeLookToken(encode3(l), R3); if (!back || F3.some((f) => back[f] !== l[f])) bad++; }
  ok(R3.tufts === 2 && bad === 0, '500 random version 3 looks round-trip, tufts included');
  ok(!('tufts' in decodeLookToken('2h2350a5000', R3)) && decodeLookToken('3h2350a5000', R3) === null, 'an older link says nothing about tufts, and a cut version 3 link is refused');
  const { sanitizeLook } = await import('../server/persistence.js'), { sanitizeCustomNpc } = await import('../server/npcs.js');
  ok([0, 1, 2, 3].map((ears) => sanitizeLook({ ears }).tufts).join('') === '0010', 'a sqwirl saved before the tufts looks as it did: the tall ears keep theirs, nobody else gains any');
  ok([0, 1, 2, 3].every((ears) => [0, 1].every((tufts) => sanitizeLook({ ears, tufts }).tufts === tufts)), '...and the choice holds on every ear shape, on and off');
  ok(sanitizeLook({ ears: 1, tufts: 'x' }).tufts === 0 && sanitizeLook({ tufts: 99 }).tufts === 1, 'junk is off and too much is on');
  ok(sanitizeCustomNpc({ name: 'Rowan', look: { ears: 0, tufts: 1 } }).look.tufts === 1 && sanitizeCustomNpc({ name: 'Rowan', look: { ears: 2 } }).look.tufts === 1, 'an editor-made neighbour keeps the same rule');
  ok(/tufts: ui\.TUFT_OPTIONS\.length/.test(titleSrc), 'title.js clamps them against the picker\'s own list');
}

// PROVEN-FAIL sibling: an encoder with the field order shuffled must NOT round-trip, or the
// assertions above are vacuous.
{
  const shuffled = ['belly', 'fur', 'eyes', 'ears', 'tail', 'patch', 'chonk', 'cheeks'];
  const wrongEncode = (l) => LOOK_VERSION + shuffled.map((f) => (l[f] ?? 0).toString(36)).join('');
  const look = { fur: 9, belly: 1, eyes: 2, ears: 3, tail: 4, patch: 1, chonk: 7, cheeks: 0 };
  ok(!eq(decodeLookToken(wrongEncode(look), R), look),
    'PROVEN-FAIL: an encoder with fur/belly swapped does NOT round-trip (the check has teeth)');
}

// ===== 3. MALFORMED INPUT → null, never a throw =====
console.log('\n— malformed input is indistinguishable from no input —');
const bad = [
  ['2h2153050', 'a version digit this build does not know'],
  ['0h2153050', 'version 0'],
  ['h2153050', 'no version digit at all (8 chars)'],
  ['1h215305', 'one char short — a truncated link'],
  ['1h21530500', 'one char long'],
  ['', 'the empty string'],
  ['1h21530_0', 'an underscore where a digit belongs'],
  ['1h2153-50', 'a hyphen'],
  ['1h2153 50', 'a space'],
  ['1h2153.50', 'a dot'],
  ['1........', 'punctuation throughout'],
];
for (const [tok, why] of bad) {
  ok(decodeLookToken(tok, R) === null, `rejected: ${JSON.stringify(tok)} — ${why}`);
}
for (const v of [null, undefined, 42, {}, [], true, () => {}, Symbol('x'), 12345678n]) {
  let threw = false, out;
  try { out = decodeLookToken(v, R); } catch { threw = true; }
  ok(!threw && out === null, `non-string ${String(typeof v)} returns null without throwing`);
}
ok(decodeLookToken('1h2153050', null) === null, 'a missing range table returns null rather than exploding');
ok(decodeLookToken('1h2153050', { ...R, fur: 0 }) === null, 'an empty picker table returns null (no 0..-1 range)');

// Upper case is accepted — a link shouted through a URL-uppercasing mail client still works —
// and decodes identically. This is strictly more permissive than the site's own decoder, which
// can only ever turn a link that would have failed into one that works.
ok(eq(decodeLookToken('1H2153050', R), decodeLookToken('1h2153050', R)),
  'an UPPER-CASED token decodes identically (a mangled-in-transit link still works)');

// ===== 4. CLAMPING against the GAME's tables =====
console.log('\n— out-of-range digits clamp to what this build actually has —');
{
  const maxed = decodeLookToken('1zzzzzzzz', R); // 35 in every field: past the end of all of them
  ok(!!maxed, 'a token of all-z decodes rather than being rejected — it is well-formed, just too big');
  for (const f of FIELDS) {
    ok(maxed[f] === R[f] - 1, `'${f}' clamped to the last real index (${maxed[f]} of 0..${R[f] - 1})`);
  }
}
{
  // The realistic case: the site adds an 19th fur colour and starts minting 'i' (=18) before the
  // game ships it. The visitor gets the closest fur the game has, not a crash and not a hole.
  const future = decodeLookToken('1i0000000', R);
  ok(future && future.fur === R.fur - 1, `a fur index from a newer site build clamps to ${R.fur - 1}`);
  ok(future && FIELDS.every((f) => Number.isInteger(future[f]) && future[f] >= 0 && future[f] < R[f]),
    'every clamped field is an integer inside the game\'s own range');
}
{
  const allZero = decodeLookToken('100000000', R);
  ok(allZero && FIELDS.every((f) => allZero[f] === 0), 'the all-zero token is legal and decodes to all zeros');
}
ok(Object.keys(decodeLookToken('1h2153050', R)).length === 8,
  'the decoded object carries the eight look fields and nothing else — no strings, no passenger keys');
ok(Object.values(decodeLookToken('1h2153050', R)).every((v) => typeof v === 'number'),
  'every decoded value is a NUMBER — there is no path from the query string to a string sink');

// ===== 5. THE QUERY STRING, and the no-parameter fallback =====
console.log('\n— reading the query string —');
ok(lookFromSearch('?look=1h2153050', R)?.fur === parseInt('h', 36), '?look= is read out of a search string');
ok(lookFromSearch('look=1h2153050', R)?.fur === parseInt('h', 36), '…with or without the leading ?');
ok(!!lookFromSearch('?world=w2&look=1h2153050&ref=x', R), '…alongside other parameters, in any position');
ok(lookFromSearch('', R) === null, 'an empty search yields null — the no-parameter path');
ok(lookFromSearch('?', R) === null, 'a bare ? yields null');
ok(lookFromSearch('?ref=twitter&utm_source=x', R) === null, 'unrelated parameters yield null');
ok(lookFromSearch('?look=', R) === null, 'an empty look= yields null');
ok(lookFromSearch('?look=nonsense', R) === null, 'a garbage look= yields null');
ok(lookFromSearch('?LOOK=1h2153050', R) === null, 'the parameter NAME is case-sensitive (?LOOK= is not ?look=)');
ok(lookFromSearch(null, R) === null && lookFromSearch(undefined, R) === null, 'null/undefined search yields null');
ok(lookFromSearch('?look=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E', R) === null,
  'a URL-encoded XSS payload in look= is rejected like any other garbage');

console.log('\n— no parameter: the dice still roll, and always in range —');
{
  let out = 0;
  const seen = {};
  for (const f of FIELDS) seen[f] = new Set();
  for (let i = 0; i < 200; i++) {
    // Exactly the expression title.js evaluates on a plain URL: no token, so the dice.
    const look = lookFromSearch('?ref=direct', R) ?? randomLook(R);
    for (const f of FIELDS) {
      if (!Number.isInteger(look[f]) || look[f] < 0 || look[f] >= R[f]) out++;
      seen[f].add(look[f]);
    }
  }
  ok(out === 0, '200 rolls of the no-parameter fallback: every field an integer inside its picker\'s range');
  ok([...seen.chonk].every((v) => v >= 3 && v <= 7), 'chonk stays MODEST (3..7) — a random sqwirl is never grotesque');
  ok(seen.cheeks.size === 1 && seen.cheeks.has(0), 'cheeks is pinned to 0 — the empty-pack value the server would send back');
  ok(seen.fur.size > 1 && seen.tail.size > 1, 'the roll actually varies (fur and tail both move across 200 rolls)');
}

// ===== 6. SOURCE CONTRACTS: title.js wires it to both doors, and strips the param =====
console.log('\n— title.js wiring —');
ok(/from '\.\/looklink\.js'/.test(titleSrc), 'title.js imports the decoder rather than carrying its own copy');
ok(/const linkLook = lookFromSearch\(location\.search, LOOK_RANGES\)/.test(titleSrc),
  'it reads location.search once, at load, clamped against LOOK_RANGES');
ok(/LOOK_RANGES = \{[\s\S]*?FUR_COLORS\.length[\s\S]*?ui\.TAIL_OPTIONS\.length[\s\S]*?\}/.test(titleSrc),
  'LOOK_RANGES is built from the PICKERS\' own arrays — widening a picker widens the clamp for free');

// SEED POINT 1: the creator's starting look.
ok(/let titleLook = linkLook \? \{ \.\.\.linkLook \} : savedLook \? \{ \.\.\.savedLook \} : null;/.test(titleSrc),
  'seed 1: an arrival look becomes the creator\'s initial titleLook');
ok(/if \(!titleLook\) titleLook = randomLook\(\);/.test(titleSrc),
  '…and randomLook() still seeds a first-timer who arrived without one');
ok(/randomize-look'\)\.addEventListener[\s\S]{0,200}Object\.assign\(titleLook, randomLook\(\)\)/.test(titleSrc),
  '…and the 🎲 still re-rolls straight over it');

// SEED POINT 2: the Just Play door.
ok(/net\.startConnection\(\{ guest: true, look: linkLook \? \{ \.\.\.linkLook \} : randomLook\(\) \}\)/.test(titleSrc),
  'seed 2: the guest join sends the arrival look, else a fresh roll');
ok(/\{t:'join', guest:true, look\}/.test(titleSrc),
  'the join payload SHAPE is unchanged — a look object, exactly as before, so no PROTO bump');

// The strip, and the storage slot.
ok(/history\.replaceState\(/.test(titleSrc) && !/history\.pushState\(/.test(titleSrc),
  'the param is stripped with replaceState — no phantom Back step');
ok(/searchParams\.delete\('look'\)/.test(titleSrc), '…by deleting look= specifically, leaving other params alone');
{
  const strip = titleSrc.slice(titleSrc.indexOf('const linkLook ='), titleSrc.indexOf('let titleLook ='));
  ok(/try \{[\s\S]*history\.replaceState[\s\S]*\} catch/.test(strip),
    '…inside a try/catch, so a file:// open or a locked-down browser cannot take the title screen down');
}
{
  // One store, not two: the arrival look is written to the SAME key the customizer's own edits use.
  const writes = [...titleSrc.matchAll(/localStorage\.setItem\(net\.idKey\('(\w+)'\)/g)].map((m) => m[1]);
  ok(writes.filter((k) => k === 'squirrelLook').length === 2,
    'the arrival look is persisted to squirrelLook — the creator\'s existing draft slot, no second store');
  ok(!writes.includes('squirrelLooks'),
    'it never writes squirrelLooks — the per-name Load cache stays the server-confirmed record');
  ok(/if \(linkLook\) \{\s*try \{ localStorage\.setItem/.test(titleSrc),
    '…guarded, so blocked storage costs the look nothing');
}
{
  // savedLook must be read BEFORE the token is applied, or an arrival would overwrite the
  // read-only Load-mode preview of the character this device actually logged into.
  ok(titleSrc.indexOf("savedLook = JSON.parse") < titleSrc.indexOf('const linkLook ='),
    'savedLook is read BEFORE the token lands — a link can suggest a look, never overwrite a saved squirrel');
}

// XSS: the parameter is untrusted input from a URL bar and must never reach a markup sink.
console.log('\n— the parameter is XSS-inert —');
{
  // Comments stripped first: the module DISCUSSES innerHTML at length (it explains why the token
  // can never reach one), and a grep that can't tell prose from code would read that as the bug.
  const looklink = read('public/js/looklink.js')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(looklink),
    'looklink.js contains no markup sink in its actual code');
  ok(!/\bdocument\b|\bwindow\b|\blocalStorage\b/.test(looklink),
    '…and touches no DOM at all — which is what lets node run the decoder here');
  ok(!/textContent|innerHTML/.test(titleSrc.slice(titleSrc.indexOf('const linkLook ='), titleSrc.indexOf('// Live character-creation preview'))),
    'the seed block renders nothing — the token becomes numbers and never text');
  // The decoder's contract, restated as an executable one: nothing but numbers comes out.
  const payload = decodeLookToken('1h2153050', R);
  ok(Object.values(payload).every((v) => typeof v === 'number' && Number.isInteger(v)),
    'the only thing a caller can get out of a token is a bag of integers');
}

console.log(failed ? `\nTITLE-LOOK FAIL (${failed})` : '\n✓ ?look= decodes, clamps, seeds both doors and leaves no trace in the URL');
process.exit(failed ? 1 : 0);
