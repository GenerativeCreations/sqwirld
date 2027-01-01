
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  pickTopSqwirl, refreshTopSqwirl, setTopSqwirl, topSqwirlName, crownFlag, eligibleForCrown,
} from '../server/topsqwirl.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const DASH = String.fromCharCode(0x2014); // EM DASH, never written literally so this file passes itself

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// A character record with only the fields the ranking reads.
const ch = (name, level, xp, extra = {}) => ({ name, level, xp, createdAt: 1000, ...extra });

// ===== 1. who wins =====
console.log('\n— the ranking —');
setTopSqwirl(null);

ok(pickTopSqwirl([]) === null, 'an empty world has no Top Sqwirl');
ok(pickTopSqwirl(null) === null, 'a missing roster is null, not a crash');

ok(pickTopSqwirl([ch('Hazel', 12, 30), ch('Bramble', 14, 0), ch('Pip', 14, 900)]) === 'Pip',
  'level first, then xp: the higher-xp half of the top level wins');
ok(pickTopSqwirl([ch('Hazel', 40, 0), ch('Bramble', 14, 9999)]) === 'Hazel',
  'a level always beats an xp bar, however full');

// The 🏆 board's own exclusion. If these two rules ever disagree the nameplate would crown
// somebody the leaderboard does not even list.
ok(pickTopSqwirl([ch('Cheat', 90, 0, { usedCustom: true }), ch('Hazel', 5, 0)]) === 'Hazel',
  'a usedCustom character is excluded, exactly as the leaderboard excludes it');
ok(pickTopSqwirl([ch('Cheat', 90, 0, { usedCustom: true })]) === null,
  'a world of only usedCustom characters crowns nobody');

// A guest never holds the title: the record vanishes when the socket closes, so a crowned guest
// would leave the world with an owner nobody can see and nobody can take it from.
ok(pickTopSqwirl([ch('Guest Hazel47', 60, 0, { guest: true }), ch('Bramble', 3, 0)]) === 'Bramble',
  'a guest is never Top Sqwirl, however high its level');
ok(pickTopSqwirl([ch('Guest Hazel47', 60, 0, { guest: true })]) === null,
  'a world of only guests crowns nobody');
ok(eligibleForCrown({ name: 'Hazel', level: 3 }) === true, 'an ordinary character is eligible');
ok(eligibleForCrown(null) === false && eligibleForCrown({ level: 3 }) === false,
  'a junk / nameless record is never eligible');

// ===== 2. the tie rule =====
console.log('\n— ties: earliest to the value keeps it —');
const tieA = ch('Alder', 20, 500, { createdAt: 5000 });
const tieB = ch('Birch', 20, 500, { createdAt: 9000 });

ok(pickTopSqwirl([tieB, tieA]) === 'Alder',
  'cold start: dead level on both numbers goes to the OLDER account (the createdAt stand-in for "got there first")');
ok(pickTopSqwirl([tieA, tieB]) === 'Alder',
  'and the answer does not depend on iteration order');
ok(pickTopSqwirl([tieB, tieA], 'Birch') === 'Birch',
  'the INCUMBENT keeps a tie: a challenger who merely draws level does not take the crown');
ok(pickTopSqwirl([tieB, tieA], 'Alder') === 'Alder',
  'and the incumbent rule works in the other direction too');
ok(pickTopSqwirl([ch('Alder', 20, 500), ch('Birch', 20, 501)], 'Alder') === 'Birch',
  'but a challenger who genuinely BEATS the holder takes it, incumbency notwithstanding');
ok(pickTopSqwirl([ch('Zed', 7, 0, { createdAt: 100 }), ch('Ash', 7, 0, { createdAt: 100 })]) === 'Ash',
  'identical createdAt still resolves deterministically (by name), never by map order');

// ===== 3. one announcement per change =====
console.log('\n— the handoff fires exactly once per change —');
setTopSqwirl(null);
const calls = [];
const announce = (from, to) => calls.push([from, to]);
const world = [ch('Alder', 20, 0), ch('Birch', 12, 0)];

refreshTopSqwirl(world, announce);
ok(calls.length === 1 && calls[0][0] === null && calls[0][1] === 'Alder',
  'the first crowning announces once, from null');
refreshTopSqwirl(world, announce);
refreshTopSqwirl(world, announce);
refreshTopSqwirl(world, announce);
ok(calls.length === 1, 'three more refreshes over an unchanged world announce NOTHING');

world[1].level = 40; // Birch overtakes
refreshTopSqwirl(world, announce);
ok(calls.length === 2 && calls[1][0] === 'Alder' && calls[1][1] === 'Birch',
  'a real overtake announces once, and carries both names');
refreshTopSqwirl(world, announce);
ok(calls.length === 2, 'and re-refreshing the same result stays silent');

refreshTopSqwirl([], announce);
ok(calls.length === 3 && calls[2][1] === null,
  'losing the last eligible character announces the crown going away (to: null)');
ok(refreshTopSqwirl([], announce) === null && calls.length === 3,
  'refreshTopSqwirl returns null when nothing moved');

// ===== 4. the flag is present only on the holder =====
console.log('\n— top:1 rides only the holder —');
setTopSqwirl('Alder');
ok(topSqwirlName() === 'Alder', 'the module reports its holder');
ok(crownFlag('Alder').top === 1, 'the holder gets top:1');
ok(!('top' in crownFlag('Birch')), 'everybody else gets NO KEY (absent, not top:0 — the frame bytes are unchanged)');
ok(!('top' in crownFlag(null)) && !('top' in crownFlag('')), 'a missing name never gets the flag');
ok(JSON.stringify({ name: 'Birch', ...crownFlag('Birch') }) === '{"name":"Birch"}',
  'a non-holder payload serializes byte-identically to the pre-feature frame');
setTopSqwirl(null);
ok(!('top' in crownFlag('Alder')), 'with nobody crowned, nobody carries the flag');

// ===== 5. the wire stayed additive =====
console.log('\n— the wire —');
const game = read('server/game.js');
const net = read('public/js/net.js');
ok((game.match(/\.\.\.crownFlag\(/g) || []).length === 3,
  'all three payloads (publicPlayer, leaderboard row, 👁 roster) spread the one crownFlag helper');
ok(/t: 'topsqwirl'/.test(game), "the server sends the {t:'topsqwirl'} handoff");
ok(/quiet: 1/.test(game), 'the join sync is marked quiet, so a login never fires a handoff toast');
ok(/case 'topsqwirl':/.test(net), 'the client dispatches the new type');
// The whole no-PROTO-bump argument rests on this: an unknown `t` must fall off the end of the
// switch, not hit a handler that throws or a default that warns.
const dispatch = net.slice(net.indexOf('switch (msg.t)'), net.indexOf("case 'pong'"));
ok(!/\n\s*default:/.test(dispatch),
  "the server->client dispatch still has no default: case, so an old client drops {t:'topsqwirl'} silently");
ok(!read('shared/proto.js').includes('topsqwirl'), 'shared/proto.js is untouched by this feature');

// ===== 6. no em dashes in anything a player reads =====
console.log('\n— player-facing strings —');
// Curated rather than scraped: this repo's comments are long and deliberately dash-heavy, so a
// grep for U+2014 over the source cannot tell an authored line from prose about it. Each entry is
// asserted to EXIST verbatim in its file, so the list cannot rot into a check of nothing.
const STRINGS = [
  ['public/js/topsqwirl.js', "const TOP_TITLE = 'Top Sqwirl';"],
  ['public/js/topsqwirl.js', '`${TOP_CROWN} ${to} is the Top Sqwirl!`'],
  ['public/js/fx.js', "c.title = 'Top Sqwirl';"],
  ['public/js/ui.js', '<span title="Top Sqwirl">'],
  ['public/js/ui.js', '>Top Sqwirl</span>'],
];
for (const [file, literal] of STRINGS) {
  const src = read(file);
  ok(src.includes(literal), `${file} still carries ${JSON.stringify(literal)}`);
  ok(!literal.includes(DASH), `${JSON.stringify(literal)} is dash-free`);
}
ok(!'Top Sqwirl'.includes(DASH) && !'is the Top Sqwirl!'.includes(DASH),
  'the title and the toast copy carry no em dash');

console.log(failed ? `\nTOP SQWIRL FAIL (${failed})` : '\nTOP SQWIRL PASS');
process.exit(failed ? 1 : 0);
