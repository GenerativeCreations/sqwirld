// Regression: a brand-new player must NEVER fall into the Load path (#24 follow-up).
//
// The bug: startGame() used to write localStorage.squirrelName at *submit* time, before
// the server confirmed anything. Any abandoned or failed join left a stale "saved
// squirrel", and on the next visit the title screen booted straight into Load mode —
// customizer hidden, name pinned — skipping character creation, and the server then
// auto-created an uncustomized default character. This pins the fix: the name is saved
// ONLY on a confirmed 'welcome', and the boot decision routes anything but a confirmed
// saved squirrel to creation.
//
// Two layers: (1) the pure decision function for cases a/b/c; (2) a source-contract check
// that the persistence timing can't silently regress (startGame must not persist; the
// welcome handler must). Run: node test/loginflow.mjs

import fs from 'node:fs';
import { chooseBootMode, hasSavedCharacter, passwordError, passwordFloor, NEW_MIN_PASS, LOAD_MIN_PASS,
         worldKey, readWorldId, migrateLegacyIdentity, DEFAULT_WORLD_ID,
         chooseArrival, doorFromSearch, DOOR_GUEST, DOOR_CREATE } from '../public/js/loginflow.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// A tiny model of the client's persistence contract: squirrelName is set ONLY by a
// confirmed welcome (net.js), never by a submit attempt (startGame). bootMode() is the
// exact decision title.js makes at load.
function fakeClient() {
  const ls = new Map();
  return {
    submit() { /* per the fix, a submit attempt persists NOTHING */ },
    confirmWelcome(serverName) { ls.set('squirrelName', serverName); }, // net.js 'welcome'
    bootMode() { return chooseBootMode(ls.get('squirrelName') ?? ''); },
  };
}

console.log('login-flow: new player never falls into Load');

// --- (a) first-ever visitor, no stored/local state → creation ---
{
  const c = fakeClient();
  ok(c.bootMode() === 'new', '(a) first-ever visitor with no saved state boots into creation');
  ok(chooseBootMode('') === 'new' && chooseBootMode(null) === 'new' && chooseBootMode(undefined) === 'new',
    '(a) empty/missing saved name → new, never load');
}

// --- (b) a name/passphrase with NO existing character on the server → creation ---
// The client can only ever know a character exists by having received a welcome for it.
// A player who submits an unknown name but never gets a welcome (join failed / abandoned)
// must NOT have that name persisted, so the next boot is still creation — not a doomed load.
{
  const c = fakeClient();
  c.submit('Ghost', 'whatever'); // server has no such character; no welcome arrives
  ok(c.bootMode() === 'new', '(b) a submit that never yields a welcome leaves no saved squirrel → creation');
  // Contrast: once the server confirms a real character, and only then, Load becomes the default.
  const d = fakeClient();
  d.confirmWelcome('Acorna');
  ok(d.bootMode() === 'load', '(b) after a server-confirmed welcome, a returning squirrel defaults to Load');
}

// --- (c) blank/whitespace/garbage credential state → never load ---
{
  ok(chooseBootMode('   ') === 'new', '(c) whitespace-only saved name → new, never load');
  ok(chooseBootMode('a') === 'new', '(c) single-char saved name (below the 2-char floor) → new');
  ok(!hasSavedCharacter('') && !hasSavedCharacter('  ') && !hasSavedCharacter('x') && !hasSavedCharacter(null),
    '(c) hasSavedCharacter rejects blank/whitespace/too-short/non-string');
  ok(hasSavedCharacter('Nutkin'), '(c) a well-formed saved name is recognized');
}

// --- source contract: the persistence timing can't silently regress ---
{
  const title = fs.readFileSync('public/js/title.js', 'utf8');
  const net = fs.readFileSync('public/js/net.js', 'utf8');

  // startGame() must NOT persist the name. Isolate the function body and assert it's clean.
  const sg = title.slice(title.indexOf('export async function startGame'));
  const sgBody = sg.slice(0, sg.indexOf('\nel(') >= 0 ? sg.indexOf('\nel(') : sg.length);
  const NAME_SETITEM = /setItem\(\s*(?:['"]squirrelName['"]|(?:net\.)?idKey\(\s*['"]squirrelName['"]\s*\))/;
  ok(!NAME_SETITEM.test(sgBody),
    'contract: startGame() never persists squirrelName (no optimistic save on submit)');

  // The confirmed-welcome handler in net.js MUST persist it.
  ok(NAME_SETITEM.test(net) && /case 'welcome'/.test(net),
    "contract: net.js persists squirrelName inside the 'welcome' handler");

  // The boot decision must route through the shared decision, not a raw truthiness ternary.
  // Since `?door=` that decision is chooseArrival(), which folds the door in and then falls
  // through to chooseBootMode — so the invariant is pinned in two halves that cannot be
  // satisfied separately: title.js calls chooseArrival, and chooseArrival ends at chooseBootMode.
  ok(/setMode\(\s*arrival\.mode\s*\)/.test(title) && /chooseArrival\(\s*linkDoor\s*,\s*savedName\s*\)/.test(title),
    'contract: title.js boots via chooseArrival(linkDoor, savedName)');
  const flow = fs.readFileSync('public/js/loginflow.js', 'utf8');
  ok(/return \{ mode: chooseBootMode\(savedName\), guest: false \};/.test(flow),
    'contract: chooseArrival falls through to chooseBootMode when no door applies — one boot rule, not two');
}

console.log('\nSTAGE 1/1F: saved identity is world-qualified');
{
  ok(worldKey('squirrelName', 'world1') === 'squirrelName@world1', 'worldKey builds <base>@<worldId>');
  ok(worldKey('squirrelName', 'world2') !== worldKey('squirrelName', 'world1'),
    'two worlds never collide on the same key — the whole mechanism in one line');
  ok(worldKey('squirrelName') === `squirrelName@${DEFAULT_WORLD_ID}`,
    'a missing world id falls back to the default rather than producing "squirrelName@undefined"');

  // (2) reading the world id out of the served document.
  const fakeDoc = (content) => ({ querySelector: (sel) => (sel === 'meta[name="sqwirld-world"]' && content !== null ? { content } : null) });
  ok(readWorldId(fakeDoc('world2')) === 'world2', 'readWorldId picks up the served <meta name="sqwirld-world">');
  ok(readWorldId(fakeDoc('  WORLD2 ')) === 'world2', '…normalized (trimmed + lowercased) the same way the server sanitizes it');
  ok(readWorldId(fakeDoc(null)) === DEFAULT_WORLD_ID,
    'no tag (a plain static host, or a server older than this change) ⇒ the default, because there is exactly one world in that case');
  ok(readWorldId(fakeDoc('')) === DEFAULT_WORLD_ID && readWorldId(fakeDoc('a b')) === DEFAULT_WORLD_ID
    && readWorldId(fakeDoc('x'.repeat(33))) === DEFAULT_WORLD_ID,
    'a blank / malformed / over-long tag is refused rather than becoming a junk storage namespace');
  ok(readWorldId(undefined) === DEFAULT_WORLD_ID, 'no document at all (a node import) does not throw');

  // (1) + (3) + (4): a fake storage, exercised through the real migration.
  const mkStore = (seed = {}) => {
    const m = new Map(Object.entries(seed));
    return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };

  // (3) THE MIGRATION — an existing player, upgraded mid-session, still boots into Load.
  const existing = mkStore({ squirrelName: 'Nutkin', squirrelLook: '{"fur":3}' });
  const moved = migrateLegacyIdentity(existing, 'world1');
  ok(moved.includes('squirrelName') && moved.includes('squirrelLook'), 'migration lifts the legacy unqualified keys');
  ok(existing.getItem('squirrelName@world1') === 'Nutkin', '…onto the world the device has been talking to all along');
  ok(chooseBootMode(existing.getItem(worldKey('squirrelName', 'world1'))) === 'load',
    'THE REGRESSION: an existing player still lands in Load after the upgrade — they are not greeted with "Create a sqwirl"');
  ok(existing.getItem('squirrelName') === 'Nutkin',
    'the legacy key is COPIED, not moved — a rollback or a cached older bundle still finds its key');

  // (4) idempotent + non-destructive.
  existing.setItem('squirrelName@world1', 'Hazel'); // as if a later login renamed it
  ok(migrateLegacyIdentity(existing, 'world1').length === 0 && existing.getItem('squirrelName@world1') === 'Hazel',
    're-running the migration never overwrites an existing qualified key (no "have I migrated?" flag to desync)');

  // (1) THE POINT OF THE WHOLE ITEM: world 2 does not inherit world 1's identity.
  ok(existing.getItem('squirrelName@world2') === null,
    'world 2 sees no saved name…');
  ok(chooseBootMode(existing.getItem(worldKey('squirrelName', 'world2')) ?? '') === 'new',
    '…so it routes to CREATE — the player is never offered "Continue as <name>" against a store that has never heard of them');

  // A storage that throws (Safari private mode, blocked cookies) must not take the title screen
  // down with it — the player just gets the no-saved-character path.
  const hostile = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  let threw = false;
  try { migrateLegacyIdentity(hostile, 'world1'); } catch { threw = true; }
  ok(!threw, 'a localStorage that throws is survived, not propagated');
}

// --- source contract: Stage 1/1F + HZ-TWO-SOCKETS ---
{
  const title = fs.readFileSync('public/js/title.js', 'utf8');
  const net = fs.readFileSync('public/js/net.js', 'utf8');

  // Every device-local identity access must be world-qualified. A raw 'squirrelName' /
  // 'squirrelLook' / 'squirrelLooks' string handed to getItem/setItem is precisely the bug.
  const rawAccess = /(?:get|set)Item\(\s*['"](?:squirrelName|squirrelLook|squirrelLooks)['"]/;
  ok(!rawAccess.test(net), 'contract: net.js has no unqualified identity key access left');
  ok(!rawAccess.test(title), 'contract: title.js has no unqualified identity key access left');

  // HZ-TWO-SOCKETS: net.js opens a WebSocket in two places (connect + startReset). Both must go
  // through the one target function, or a world-targeting change catches only the game socket and
  // password reset silently keeps talking to the origin.
  //
  // Matched against the CODE only. These assertions count occurrences, and the header comment
  // above worldSocketUrl() quotes the very template it is telling you not to re-inline — a
  // source-contract check that a comment can trip is a check that gets weakened to shut it up.
  const code = net.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  const opens = code.match(/new WebSocket\(([^)]*)\)/g) || [];
  ok(opens.length === 2, `contract: net.js still opens exactly two sockets (found ${opens.length}) — a third would need the same treatment`);
  ok(opens.every((o) => /worldSocketUrl\(\)/.test(o)),
    'contract: BOTH sockets target worldSocketUrl() — the game socket and the password-reset socket cannot diverge');
  // …and the URL itself is built in exactly ONE place. worldSocketUrl() legitimately contains the
  // template; a second occurrence anywhere in the file means a call site went back to building
  // its own, which is how the two sockets diverged in the first place.
  const inlineUrls = code.match(/\$\{proto\}:\/\/\$\{location\.host\}/g) || [];
  const fn = code.slice(code.indexOf('export function worldSocketUrl'), code.indexOf('export function worldSocketUrl') + 220);
  ok(inlineUrls.length === 1 && /\$\{proto\}:\/\/\$\{location\.host\}/.test(fn),
    `contract: the socket URL is built in exactly one place — inside worldSocketUrl() (found ${inlineUrls.length} occurrences)`);
}

// ---------------------------------------------------------------------------
// ONBOARDING P1 §11.1 — the 3-vs-8 password floor.
//
// The bug it pins: the client gated BOTH flows at 3 while the server's new-account floor is 8
// (persistence.MIN_NEW_PASS), and that floor is only applied AFTER the scrypt. A brand-new player
// typing 3-7 characters therefore passed the client, opened a socket, burned a scrypt, and got
// back a flat auth failure indistinguishable from "wrong password" — for a password they had
// invented seconds earlier. §1a step 3 is the highest-drop-off step in the whole funnel; this was
// a way to fail it while doing everything right.
//
// The asymmetry is the point, and is DELIBERATE (W-A): New gets 8, Load KEEPS 3. A Load gate of 8
// would lock out grandfathered accounts whose passwords predate MIN_NEW_PASS (SEC-5) — the exact
// players the higher floor exists to protect. Both halves are asserted, because a future "tidy
// this up, why are there two numbers here" change is precisely how the wrong one gets applied.
// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §11.1: the password floor is per-flow — New 8, Load 3');
{
  ok(passwordFloor('new') === NEW_MIN_PASS && NEW_MIN_PASS === 8,
    'New enforces 8 — the floor the server will actually apply to a new account');
  ok(passwordFloor('load') === LOAD_MIN_PASS && LOAD_MIN_PASS === 3,
    'Load keeps 3 = the shared pre-auth floor (server/index.js LOGIN_MIN_PASS)');

  // The regression proper: a 3-7 char password on the NEW flow must be refused BEFORE the socket.
  for (const pass of ['abc', 'abcd', 'abcde', 'abcdef', 'abcdefg']) {
    ok(passwordError('new', pass) !== null,
      `New refuses a ${pass.length}-character password client-side, instead of spending a scrypt to fail it`);
  }
  ok(passwordError('new', 'abcdefgh') === null, 'New accepts exactly 8 — the server floor, not one more');
  ok(/\b8\b/.test(passwordError('new', 'abc') || ''), '…and the message names the number, so the player knows what to type');

  // And the half that must NOT change: a grandfathered short password still logs in.
  for (const pass of ['abc', 'abcd', 'abcdefg']) {
    ok(passwordError('load', pass) === null,
      `Load still accepts a ${pass.length}-character password — a grandfathered account (SEC-5) can log in`);
  }
  ok(passwordError('load', 'ab') !== null, 'Load still refuses below the shared pre-auth floor of 3');
  ok(passwordError('new', '') !== null && passwordError('load', '') !== null, 'both flows refuse an empty password');
  ok(passwordError('new', undefined) !== null, 'a non-string password is refused, not thrown on');

  // Source contract: title.js must route through the shared rule, not re-inline a bare number.
  // The old code kept the 8 only in its PROSE while the gate said 3 — which is how they drifted.
  const title = fs.readFileSync('public/js/title.js', 'utf8');
  const sg = title.slice(title.indexOf('export async function startGame'), title.indexOf("el('play-btn').addEventListener"));
  ok(/passwordError\(\s*titleMode\s*,\s*pass\s*\)/.test(sg),
    'contract: startGame() gates on passwordError(titleMode, pass) — one rule, both flows');
  ok(!/pass\.length\s*<\s*\d/.test(sg),
    'contract: no bare pass.length < N literal left in startGame() to drift from the server again');
}

// ---------------------------------------------------------------------------
// ONBOARDING P1 §11.2 — the #play-btn double-tap, and the 4001 close cascade.
//
// The bug: submitOnEnter has always read `el('play-btn').disabled`, but NOTHING EVER SET IT. A
// double-tap on 🔒 Lock in look called startGame() twice and opened two sockets; the server closes
// the FIRST one with 4001 as a duplicate login; and that socket's onclose re-showed the title
// screen and hid the HUD — tearing down the session that had just joined successfully. The player
// is bounced out milliseconds after getting in, blaming another tab. On a laggy phone, where the
// button gives no feedback for a whole round trip, a second tap is the natural thing to do.
//
// Pinned here as source contracts; the behaviour itself is exercised end-to-end by the scripted
// repro in test/playbtn.mjs, which drives the real handler bodies against a fake socket.
//   1. the button is actually disabled for the duration of an attempt, and re-enabled on return;
//   2. a SUPERSEDED socket can no longer drive the UI — the cascade's actual kill.
// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §11.2: Play cannot be double-fired, and a stale socket cannot stomp the live session');
{
  const title = fs.readFileSync('public/js/title.js', 'utf8');
  const net = fs.readFileSync('public/js/net.js', 'utf8');

  ok(/el\('play-btn'\)\.disabled = true/.test(title),
    'contract: startGame() disables #play-btn — the flag submitOnEnter always read but nobody ever set');
  const sg = title.slice(title.indexOf('export async function startGame'));
  ok(sg.indexOf('disabled = true') < sg.indexOf('net.startConnection'),
    '…and disables it BEFORE opening the socket, the only ordering that actually prevents the second tap');
  ok(/play\.disabled = false/.test(net) && /function setConnStatus/.test(net),
    'contract: net.js re-enables it through setConnStatus — the chokepoint every back-to-title path passes through');

  ok(/const sock = ws;/.test(net) && /const superseded = \(\) => ws !== sock;/.test(net),
    'contract: connect() captures its own socket and knows when it has been superseded');
  // Scope the search to connect()'s own body — startReset() above it has its own `rws.onclose`,
  // a deliberately separate one-shot pre-auth socket that never joins and must NOT be conflated.
  const connectBody = net.slice(net.indexOf('export function connect(c)'));
  for (const handler of ['onclose', 'onerror', 'onmessage']) {
    const at = connectBody.indexOf(`ws.${handler} = `);
    ok(at !== -1 && /superseded\(\)/.test(connectBody.slice(at, at + 300)),
      `contract: ws.${handler} bails when superseded — a replaced socket has no claim on the UI`);
  }
}

// ---------------------------------------------------------------------------
// `?door=` — the landing site's two doors, honoured.
//
// sqwirld.com's hero has two buttons and they make two different promises:
//     "Jump in and play" → /?door=guest      "Make a login" → /?door=create
// Both used to land on the same chooser, which asked the visitor to make the choice they had
// just made. This section pins the three things that can go wrong once the game acts on it:
//
//   1. THE VALUE IS UNTRUSTED. It comes off a URL bar, so only the two known door names may
//      ever reach the decision; everything else is the no-parameter path, unchanged.
//   2. "JUMP IN AND PLAY" MUST PLAY. `door=guest` opens a socket with no click, for EVERY
//      device — including one with a server-confirmed squirrel saved on it. This used to
//      branch, on the theory that a disposable guest must not land "on top of" a saved
//      character; the theory was wrong on its central fact (a guest session writes nothing:
//      the `save` verb is dropped client-side, refused server-side, and `squirrelName` is
//      written only for a non-guest welcome), and the branch charged a second chooser to the
//      people most likely to press that button out of habit. What the removed screen did say
//      truthfully is now said in-world, on the guest badge, and that string is pinned below.
//   3. NO DOOR CHANGES NOTHING. Every no-door / unknown-door answer must be exactly
//      chooseBootMode's, for every saved-name shape the older sections care about.
// ---------------------------------------------------------------------------
console.log('\n?door=: the landing site\'s two doors');
{
  // --- 1. reading the parameter ---
  ok(doorFromSearch('?door=guest') === DOOR_GUEST, '?door=guest is read out of a search string');
  ok(doorFromSearch('door=create') === DOOR_CREATE, '…with or without the leading ?');
  ok(doorFromSearch('?look=1h2153050&door=guest&ref=x') === DOOR_GUEST,
    '…alongside other parameters (a site link carries look= and door= together), in any position');
  ok(doorFromSearch('?door=GUEST') === DOOR_GUEST && doorFromSearch('?door=  Create ') === DOOR_CREATE,
    '…trimmed and lower-cased, so a link mangled by a URL-uppercasing mail client still works');
  ok(doorFromSearch('?DOOR=guest') === null, 'the parameter NAME is case-sensitive (?DOOR= is not ?door=)');
  for (const s of ['', '?', '?door=', '?door=admin', '?door=load', '?door=guest2', '?ref=twitter', null, undefined]) {
    ok(doorFromSearch(s) === null, `no door: ${JSON.stringify(s)} → null, the pre-existing no-parameter path`);
  }
  ok(doorFromSearch('?door=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E') === null,
    'a URL-encoded XSS payload in door= is rejected like any other unknown value');
  ok([DOOR_GUEST, DOOR_CREATE, null].includes(doorFromSearch('?door=' + 'x'.repeat(5000))),
    'an absurd value cannot produce anything but a known door or null — nothing downstream sees an attacker string');

  // --- 2. door=guest: the auto-start, unconditionally ---
  {
    const fresh = chooseArrival(DOOR_GUEST, '');
    ok(fresh.guest === true, 'door=guest on a device with nothing saved: the guest join is requested, no click needed');
    ok(fresh.mode === 'select',
      '…on the chooser, so a failed join hands them back the screen the Just Play card is on (and focuses no field)');

    // THE PROMISE. Every shape of saved state — a real squirrel very much included — plays.
    for (const name of ['Nutkin', 'Acorna', 'Hazel Two', 'ab', '', '   ', 'a', null, undefined]) {
      const a = chooseArrival(DOOR_GUEST, name);
      ok(a.guest === true,
        `THE PROMISE: door=guest jumps straight in with saved name ${JSON.stringify(name)} — the button said "play", so the next thing is the world`);
      ok(a.mode === 'select',
        `…on the chooser behind it (${JSON.stringify(name)}), so a FAILED join lands on the screen the Just Play card is on`);
    }
    // Stated once more as the shape of the answer: the door decides it alone. If a saved name
    // ever changes this again, this is the line that says so.
    ok(['', '  ', 'a', 'ab', 'Nutkin', null, undefined]
      .every((n) => chooseArrival(DOOR_GUEST, n).guest === true),
    'door=guest is INDEPENDENT of hasSavedCharacter — the saved squirrel is not at risk (a guest session writes nothing), so it is not a reason to stop and ask');
    ok(chooseArrival(DOOR_GUEST, 'Nutkin').mode !== 'load',
      'and never the Load form: that screen has no Just Play card, so it would be a dead end for someone who pressed "Jump in and play"');
    // …while the returning player is still TOLD, in the one place they will actually read it.
    ok(hasSavedCharacter('Nutkin') && !hasSavedCharacter(''),
      'hasSavedCharacter is still the predicate the badge line below is gated on — it just no longer gates the door');
  }

  // --- 2b. THE BADGE LINE: what the removed chooser used to say, said in-world instead ---
  //
  // A returning player who takes the guest door lands as "Guest <something>". Nothing is lost
  // (their squirrel is untouched), but they must not have to WONDER that. The badge already on
  // screen for every guest session gains a second line naming the saved squirrel and where to
  // load it. It is the client's to say, not the server's: the name is in this device's
  // localStorage and has never been sent anywhere, so game.js's join toast literally cannot.
  {
    const title = fs.readFileSync('public/js/title.js', 'utf8');
    ok(/hasSavedCharacter\(savedName\)\)\s*\{[\s\S]{0,400}?el\('guest-badge'\)/.test(title),
      'contract: the saved-sqwirl line is added to #guest-badge only when this device HAS a saved character');
    ok(/You have a saved sqwirl, \$\{escapeHtml\(savedName\)\}\. Load it from the title screen any time\./.test(title),
      'contract: the exact line — it names the squirrel and says where to get it back, in one sentence');
    ok(/import \{ escapeHtml \} from '\.\/escape\.js';/.test(title),
      'contract: …with the name through escapeHtml, because it reaches innerHTML (test/xss.mjs\'s rule, applied before anyone needs it)');
    ok(!/—/.test((title.match(/You have a saved sqwirl[^`]*/) || [''])[0]),
      'contract: no em dash in the line (the owner\'s standing rule, pinned by test/noemdash.mjs for tables and here for this one string)');
    {
      const html = fs.readFileSync('public/index.html', 'utf8');
      ok(/#guest-badge \.gb-saved \{/.test(html),
        'contract: the second line has its own rule, so it can wrap on a phone while the badge above it stays one line');
    }
    // The server's toast is the OTHER half of the same message and must not have grown a
    // device-local claim it cannot support.
    {
      const game = fs.readFileSync('server/game.js', 'utf8');
      ok(/You’re playing as a guest\. Nothing is saved\./.test(game) && !/saved sqwirl,/.test(game),
        'contract: the server toast still says only what the SERVER knows — it has never seen this device\'s saved name');
    }
  }

  // --- door=create: the creator, always, and never a socket ---
  for (const name of ['', '  ', 'a', 'Nutkin', null, undefined]) {
    const a = chooseArrival(DOOR_CREATE, name);
    ok(a.mode === 'new', `door=create opens the creator regardless of saved state (${JSON.stringify(name)})`);
    ok(a.guest === false, '…and never opens a socket — nothing is submitted, the player still types a name');
  }
  ok(chooseArrival(DOOR_CREATE, 'Nutkin').mode === 'new' && chooseBootMode('Nutkin') === 'load',
    'door=create OVERRIDES a returning squirrel\'s default Load — "Make a login" asked for the creator');

  // --- 3. no door / unknown door: byte-for-byte the pre-`door` behaviour ---
  for (const door of [null, undefined, '', 'guest ', 'GUEST_', 'load', 'admin', 'new', 0, {}, [], true]) {
    for (const name of ['', '   ', 'a', 'ab', 'Nutkin', null, undefined]) {
      const a = chooseArrival(door, name);
      ok(a.mode === chooseBootMode(name) && a.guest === false,
        `no/unknown door ${JSON.stringify(String(door))} + ${JSON.stringify(name)} → chooseBootMode's answer, unchanged`);
    }
  }
  // The #24 invariant, restated through the new front door: no door value may route a
  // brand-new player into Load.
  for (const door of [null, DOOR_GUEST, DOOR_CREATE, 'junk']) {
    ok(chooseArrival(door, '').mode !== 'load',
      `#24 still holds through the door: a first-timer never lands in Load (door=${JSON.stringify(door)})`);
  }

  // --- source contract: title.js reads it, strips it, and reuses the real guest flow ---
  {
    const title = fs.readFileSync('public/js/title.js', 'utf8');
    ok(/const linkDoor = doorFromSearch\(location\.search\);/.test(title),
      'contract: title.js reads ?door= once, at load, through the shared parser');
    ok(/searchParams\.delete\('door'\)/.test(title),
      'contract: door= is stripped from the URL — a reload must not re-open a socket the player did not ask for');
    {
      const strip = title.slice(title.indexOf('const linkLook ='), title.indexOf('let titleLook ='));
      ok(/delete\('look'\)[\s\S]*delete\('door'\)[\s\S]*history\.replaceState/.test(strip),
        '…in the SAME guarded replaceState that strips look=, so the two params cannot grow two different strips');
    }
    ok(/if \(arrival\.guest\) startGuestGame\(\);/.test(title),
      'contract: the auto-start calls startGuestGame() itself, inheriting its one-attempt guard, levelsReady await and ?look= arrival look');
    ok(!/net\.startConnection\(\{ guest: true/.test(title.slice(title.indexOf('const arrival ='))),
      'contract: …rather than a second copy of the guest join beside it, which would be a second set of guards to forget');
  }
}

console.log(failed ? `\nLOGIN-FLOW FAIL (${failed})` : '\n✓ login flow airtight — new players always route to creation');
process.exit(failed ? 1 : 0);
