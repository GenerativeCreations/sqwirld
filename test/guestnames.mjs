// GUEST NAMES — the word tables and the "FirstWord + SecondWord + Number if necessary" rule.
//
// The owner's ask, verbatim: "as far as the guest names go, lets make them random based on words
// that would fit sqwirl world with a pattern like 'FirstWord'+'SecondWord'+'Number [if necessary
// to make sure no duplicate]'."
//
// Five contracts, in the order they can break:
//
//   1. THE TABLES     — every FIRST x SECOND combination, with every suffix on the ladder, passes
//                       server/namefilter.js. This is the check that cannot be done by eye: the
//                       filter normalizes and substring-matches, so two clean words can be dirty
//                       across the seam between them, and a digit suffix folds to a LETTER.
//   2. THE SHAPE      — CamelCase, no space, inside normalizeName's 16-char ceiling, and no NPC's
//                       name and no zone/place word used as a whole word.
//   3. THE NUMBER     — added ONLY on a collision, starting at 2. "If necessary" is the ask, and
//                       a gratuitous digit on an empty world is as much a bug as a duplicate.
//   4. THE COLLISIONS — a registered character's name is never minted (nor a look-alike of one),
//                       and an online guest's name is never minted twice.
//   5. DETERMINISM    — with a seeded RNG the minter is a pure function of (seed, free), so this
//                       whole file is reproducible and a flake here means a real bug.
//
// Run: node test/guestnames.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const G = await import('../shared/guestnames.js');
const { checkName } = await import('../server/namefilter.js');
const P = await import('../server/persistence.js');

const { GUEST_FIRST: FIRST, GUEST_SECOND: SECOND } = G;

// A seeded RNG, so every draw below is reproducible. mulberry32, the same generator shared/dungeon.js
// already uses for level layout — one PRNG idiom in the repo, not two.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===========================================================================
// 1. THE TABLES — every combination, every suffix, through the real filter
// ===========================================================================
console.log('\n— every FirstSecond[N] passes the name filter (the check nobody can do by eye) —');
{
  const dirtyBase = [];
  const dirtySuffixed = [];
  const tooLong = [];
  for (const a of FIRST) {
    for (const b of SECOND) {
      const base = a + b;
      if (!checkName(base).ok) dirtyBase.push(base);
      // The suffix ladder folds to LETTERS inside the filter (5 -> s, 7 -> t, 9 -> g, …), so a
      // clean base is not a clean name. Every rung, not a sample: the failures found while this
      // table was being written were at 17, 49 and nowhere else, and a sample would have missed them.
      for (let sfx = G.GUEST_SUFFIX_FIRST; sfx <= G.GUEST_SUFFIX_LAST; sfx++) {
        const name = `${base}${sfx}`;
        if (!checkName(name).ok) dirtySuffixed.push(name);
        if (name.length > G.GUEST_NAME_MAX) tooLong.push(name);
      }
    }
  }
  ok(dirtyBase.length === 0,
    `THE POINT: all ${FIRST.length * SECOND.length} FirstSecond combinations pass checkName${dirtyBase.length ? ` — got ${dirtyBase.length}, e.g. ${dirtyBase.slice(0, 5).join(', ')}` : ''}`);
  ok(dirtySuffixed.length === 0,
    `…and so does every one of them with every suffix on the ladder (${G.GUEST_SUFFIX_FIRST}-${G.GUEST_SUFFIX_LAST})${dirtySuffixed.length ? ` — got ${dirtySuffixed.length}, e.g. ${dirtySuffixed.slice(0, 5).join(', ')}` : ''}`);
  ok(tooLong.length === 0,
    `…and every suffixed name fits normalizeName's ${G.GUEST_NAME_MAX}-char ceiling, so the wire cannot truncate one into a different name${tooLong.length ? ` — got ${tooLong.slice(0, 3).join(', ')}` : ''}`);

  // PROVEN FAIL — the seam is REAL, not a hypothetical this test is being careful about for
  // nothing. These are the exact strings that pulled words out of the first draft of the table.
  ok(!checkName('MossyLeaf49').ok && !checkName('MossyDash17').ok && !checkName('RowanKnot').ok,
    'PROVEN FAIL: "…Leaf" + 49, "…Dash" + 17 and "Rowan" + "Knot" are all refused by the filter — clean words, dirty seams. That is why Leaf, Fluff, Ruff, Dash and Rowan are not in these tables');
}

// ===========================================================================
// 2. THE SHAPE — CamelCase, no collisions with the cast
// ===========================================================================
console.log('\n— the words themselves —');
{
  ok(FIRST.length >= 50 && SECOND.length >= 50,
    `both tables are big enough to matter (${FIRST.length} x ${SECOND.length} = ${G.GUEST_BASE_COUNT} names before a single digit is spent)`);
  ok(new Set(FIRST).size === FIRST.length && new Set(SECOND).size === SECOND.length,
    'no duplicates inside either table — a repeat silently biases the draw');
  ok(FIRST.every((w) => !SECOND.includes(w)),
    'and no word appears in both, so nothing can mint as "MossyMossy"');
  ok([...FIRST, ...SECOND].every((w) => /^[A-Z][a-z]{1,6}$/.test(w)),
    'every word is a single capitalised token of 2-7 letters — that is what makes "FirstSecond" read as CamelCase and keeps the longest base at 14 characters');
  ok(Math.max(...FIRST.map((w) => w.length)) + Math.max(...SECOND.map((w) => w.length)) + 2 <= G.GUEST_NAME_MAX,
    'longest FIRST + longest SECOND + a two-digit suffix still fits the 16-char ceiling — the arithmetic, not a spot check');

  // No word may read as an NPC. Parsed out of server/npcs.js rather than pasted, so a new NPC
  // named "Mossy" fails THIS test instead of shipping a guest who looks like a quest giver.
  // The carve-out: names beginning "The " are places and stations ("The Acorn Shrine", "The Drey
  // Almanac"), not a squirrel's personal name — "Acorn" and "Drey" are ordinary world nouns and
  // are exactly the words the owner asked for ("MossyAcorn").
  // THE HOLLOW (lane H) widened the carve-out from the "The " spelling to what it stands for: a
  // STATION is an object, never a squirrel (entities.js spawnStationMesh draws it bodiless), so
  // its name cannot make a guest look like a quest giver. The Summit Hold's door is "Your Hollow".
  const { STATION_DEFS } = await import('../server/npcs.js');
  const stationNames = new Set(Object.values(STATION_DEFS).map((d) => d.name));
  const npcSrc = fs.readFileSync(path.join(ROOT, 'server/npcs.js'), 'utf8');
  const npcWords = new Set();
  for (const m of npcSrc.matchAll(/name: '([^']+)'/g)) {
    if (m[1].startsWith('The ') || stationNames.has(m[1])) continue;
    for (const w of m[1].split(/\s+/)) npcWords.add(w.toLowerCase());
  }
  const clash = [...FIRST, ...SECOND].filter((w) => npcWords.has(w.toLowerCase()));
  ok(npcWords.size > 20 && clash.length === 0,
    `no guest word is an NPC's name (checked against ${npcWords.size} name tokens parsed live out of server/npcs.js)${clash.length ? ` — got ${clash.join(', ')}` : ''}`);

  // And the reserved prefixes: nothing here may start a name the filter refuses outright.
  ok(FIRST.every((w) => checkName(w).ok),
    'every FIRST word is itself a registerable name — so no combination can be refused by the RESERVED prefix check');
}

// ===========================================================================
// 3. THE NUMBER — only when necessary, and starting at 2
// ===========================================================================
console.log('\n— the number, and the fact that there usually is not one —');
{
  const free = () => true; // nothing is taken
  const rand = seeded(1234);
  const names = [];
  for (let i = 0; i < 200; i++) names.push(G.mintGuestName(free, rand));
  ok(names.every((n) => /^[A-Z][a-z]+[A-Z][a-z]+$/.test(n)),
    'THE POINT: on a world where nothing collides, 200 mints in a row carry NO number at all — "if necessary" means the digit is the exception, not the format');

  // One base taken -> 2. Two taken -> 3. The ladder, one rung at a time.
  const taken = new Set(['MossyAcorn']);
  const pinned = () => 'MossyAcorn'; // force the same base every draw
  const forceMossy = () => (FIRST.indexOf('Mossy') * SECOND.length + SECOND.indexOf('Acorn')) / G.GUEST_BASE_COUNT;
  ok(G.guestBaseFrom(forceMossy()) === pinned(), 'guestBaseFrom maps a draw to a base deterministically (so the next three assertions can pin a collision)');
  ok(G.mintGuestName((n) => !taken.has(n), forceMossy) === 'MossyAcorn2',
    'THE POINT: the FIRST collision gets a "2" — not a "1" (which would imply the plain name was "MossyAcorn0") and not a random number');
  taken.add('MossyAcorn2');
  ok(G.mintGuestName((n) => !taken.has(n), forceMossy) === 'MossyAcorn3',
    '…and the next one gets a 3: the ladder is walked in order, so the shortest free name always wins');
  for (let i = 2; i <= G.GUEST_SUFFIX_LAST; i++) taken.add(`MossyAcorn${i}`);
  ok(G.mintGuestName((n) => !taken.has(n), forceMossy) === '',
    '…and a base whose whole ladder is exhausted, with the draw pinned to that base, returns "" rather than spinning — the caller falls back rather than hanging the join');

  // With the draw NOT pinned, one saturated base is invisible: another is drawn.
  const other = G.mintGuestName((n) => !taken.has(n), seeded(99));
  ok(other && !other.startsWith('MossyAcorn'),
    'with a real RNG a saturated base simply loses the draw — the minter moves to another base instead of climbing forever');
}

// ===========================================================================
// 4. THE COLLISIONS — the store, and who is online
// ===========================================================================
console.log('\n— a minted name never belongs to somebody else —');
{
  // A REGISTERED account. Created through the real authenticate() so it lands in the real store
  // this process owns, which is the map makeGuestName's `free` oracle actually reads.
  const rand = seeded(7);
  const target = G.guestBaseFrom(rand());
  const created = await P.authenticate(target, 'longenough1', { fur: 1 });
  ok(created.ok && created.created, `a real account is registered under a name from the guest pool ("${target}") — the exact overlap the decision allows`);

  // 600 mints: at 1-in-3600 per draw, a minter that ignored the store would surface it ~15% of
  // the time in one run and constantly across the suite. A clean 600 is the real assertion.
  const seen = new Set();
  for (let i = 0; i < 600; i++) { const n = P.makeGuestName(seen); if (n) seen.add(n); }
  ok(seen.size === 600, 'THE CONTROL: 600 mints against a growing `taken` set are all distinct — the online-collision half works');
  ok(!seen.has(target),
    `THE POINT: none of the 600 is "${target}" — a registered character's name is never handed to a guest, which is the impersonation direction that actually matters`);
  ok(![...seen].some((n) => n.toLowerCase() === target.toLowerCase()),
    '…case-insensitively, using the same lowercase key the store itself is keyed by');

  // The LOOK-ALIKE half: nameCollision() strips case, spacing and punctuation, so a spaced or
  // punctuated variant of a registered name is refused too. Asserted through the oracle rather
  // than by mining 3600 draws for a variant the tables cannot even produce.
  ok(P.nameCollision(`${target.slice(0, 5)} ${target.slice(5)}`) === true,
    `…and the same oracle refuses a LOOK-ALIKE of it ("${target.slice(0, 5)} ${target.slice(5)}"), so no spacing or punctuation trick gets a guest closer to a real account's name either`);

  // ONLINE guests: `taken` is index.js's live-player view, and it is honoured even for names that
  // are in no store at all.
  const busy = new Set([G.guestBaseFrom(seeded(3)())]);
  const mints = [];
  for (let i = 0; i < 300; i++) mints.push(P.makeGuestName(busy));
  ok(!mints.includes([...busy][0]),
    `THE POINT: a name held by a guest who is merely ONLINE ("${[...busy][0]}") is never minted a second time — the store is not the only collision surface`);

  // THE LEADERBOARD, recorded here because it is the surface the leaf deliberately does NOT need.
  // handleLeaderboard maps over allCharacters(), and a guest is never in that map — so a guest can
  // never appear on the board at all, marked or otherwise, and no client-side filter is required.
  const before = P.characterCount();
  const g = P.makeGuestCharacter({ fur: 2 });
  ok(g && P.characterCount() === before && ![...P.allCharacters()].some((c) => c.name === g.name),
    'and a guest is absent from allCharacters() — which is the leaderboard\'s ONLY source, so "🍃 beside the name in the leaderboard" is answered by a guest never reaching it');
}

// ===========================================================================
// 5. DETERMINISM — and the leaf
// ===========================================================================
console.log('\n— seeded, and marked —');
{
  const a = [];
  const b = [];
  const ra = seeded(42);
  const rb = seeded(42);
  for (let i = 0; i < 50; i++) { a.push(G.mintGuestName(() => true, ra)); b.push(G.mintGuestName(() => true, rb)); }
  ok(a.join(',') === b.join(','),
    'the same seed gives the same 50 names — mintGuestName is a pure function of (rand, free), so nothing in this file can flake');
  ok(new Set(a).size > 40,
    `…and the draw is spread rather than clustered (${new Set(a).size} distinct out of 50 uniform draws over ${G.GUEST_BASE_COUNT} bases)`);

  ok(G.guestLabel('MossyAcorn', true) === `${G.GUEST_MARK} MossyAcorn`,
    `THE MARKER: guestLabel puts the ${G.GUEST_MARK} leaf in front of a guest's name — the name itself no longer says "Guest", so this is what a human reads instead`);
  ok(G.guestLabel('Nutkin', false) === 'Nutkin' && G.guestLabel('Nutkin', undefined) === 'Nutkin',
    '…and leaves a real player alone, including when the flag is simply absent (the wire sends `guest: p.guest || undefined`)');

  // The leaf has to be RENDERED, not merely available. Pinned at the source, because "the plate
  // over a guest's head" is not reachable from node and an unrendered marker is the whole failure.
  const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  ok(/export const remoteTagText = \(d\) => `\$\{guestLabel\(d\.name, d\.guest\)\}/.test(src('public/js/entities.js')),
    'the remote nameplate is built through guestLabel(d.name, d.guest) — ONE template, so a guest cannot be marked on spawn and unmarked after a level-up');
  const net = src('public/js/net.js');
  ok((net.match(/entities\.remoteTagText\(/g) || []).length === 2,
    '…and net.js\'s two rebuild sites (look change, level-up) both call it rather than re-typing the template');
  ok(/createNameTag\(guestLabel\(store\.me\.name, isGuest\)/.test(net) && /createNameTag\(guestLabel\(store\.me\.name, net\.playingAsGuest\(\)\)/.test(src('public/js/main.js')),
    'the LOCAL player wears it too, on join and on every look rebuild — you learn the marker by seeing it over your own head');
  ok(/guest: p\.guest \|\| undefined,\n    \/\/ X-12/.test(src('server/game.js')),
    'publicPlayer carries the flag — that is the payload every OTHER client spawns a remote squirrel from, and without it the leaf would be missing on exactly the squirrels it marks');
  ok(/guest: p\.guest \|\| undefined/.test(src('server/index.js')),
    'the chat wire carries the sender\'s guest flag (the same `|| undefined` idiom as the player snapshot), so a global line marks its sender even for a receiver who never spawned them');
  ok(/nameSpan\.textContent = guestLabel\(name, guest\)/.test(src('public/js/fx.js')),
    '…and the chat log renders it into a TEXT node beside the name — never markup, so this stays clear of the XSS fence');
  ok(/guestLabel\(p\.char\.name, p\.guest\)\} scurried into the world/.test(src('server/game.js')),
    'and the arrival/departure system lines carry the leaf inline, since they have no name field for the client to decorate');
}

console.log(failed ? `\nGUESTNAMES FAIL (${failed})` : '\nGUESTNAMES PASS');
process.exit(failed ? 1 : 0);
