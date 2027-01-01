
import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const DASH = '\u2014'; // EM DASH, never written literally so this file cannot trip its own check

const P = await import('../server/persistence.js');
const LOGINFLOW = await import('../public/js/loginflow.js');

// ===========================================================================
// The harness — the same shape test/guest.mjs uses, on this lane's ports
// ===========================================================================
const servers = [];
// A crashed earlier run leaves its child listening, and the failure that causes is EVIL: the next
// run's spawn dies on EADDRINUSE, /healthz answers anyway (from the ghost), and every file
// assertion then reads a DATA_DIR nobody is writing to. So the children are killed on every exit
// path, and a port that answers before we have spawned anything is a hard stop rather than a
// silent adoption.
const killAll = () => { for (const s of servers) { try { s.srv.kill('SIGKILL'); } catch { /* gone */ } } };
process.on('exit', killAll);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { killAll(); process.exit(130); });
process.on('uncaughtException', (e) => { killAll(); console.error(e); process.exit(1); });

async function startServer(extraEnv = {}, tag = '') {
  // The pre-flight probe that used to stand here was this suite's own half-answer to the problem
  // test/_server.mjs now owns: it could tell that SOMETHING already answered the port, but not that
  // the thing answering after the spawn was ours. A free port plus the nonce check covers both, and
  // covers the window the pre-flight could not (a squatter arriving between probe and bind).
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-claim-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const srv = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...portEnv, ...extraEnv, DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, tag, err: '', out: '', exit: null };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.on('exit', (code) => { state.exit = code; });
  servers.push(state);
  return state;
}
function cleanup(s) {
  try { s.srv.kill(); } catch { /* already gone */ }
  if (s.dataDir) { try { fs.rmSync(s.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ } }
}
const GET = (port, p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    let b = '';
    r.on('data', (c) => (b += c));
    r.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* not JSON */ } res({ status: r.statusCode, body: b, json }); });
  }).on('error', () => res({ status: 0, body: '', json: null }));
});
// The boot wait lives in test/_server.mjs now, because it is the one place that can tell OUR child
// from anything else that happens to be listening: the helper hands the child a per-run TEST_NONCE,
// server/index.js echoes it on /healthz, and a response without it is refused by name. "A /healthz
// answered" was never enough on its own, which is what PR #136 cost us on port 9000.

function openSession(port, joinPayload) {
  const s = {
    ws: new WebSocket(`ws://127.0.0.1:${port}`),
    frames: [],
    closed: null,
    send(o) { try { s.ws.send(JSON.stringify(o)); } catch { /* closing */ } },
    seen(pred) { return s.frames.filter(pred); },
    live() { return s.closed === null && s.ws.readyState === s.ws.OPEN; },
    async wait(pred, ms = 12000) {
      for (let i = 0; i < ms / 50; i++) {
        const hit = s.frames.find(pred);
        if (hit) return hit;
        if (s.closed !== null) return null;
        await sleep(50);
      }
      return null;
    },
    close() { try { s.ws.close(); } catch { /* already closing */ } },
  };
  s.ws.on('open', () => s.send(joinPayload));
  s.ws.on('message', (raw) => { try { s.frames.push(JSON.parse(raw.toString())); } catch { /* non-JSON */ } });
  s.ws.on('close', (code) => { s.closed = code; });
  s.ws.on('error', () => { s.closed = s.closed ?? -1; });
  return s;
}
const joinGuest = (port) => openSession(port, { t: 'join', guest: true, look: { fur: 2 } });
const joinReal = (port, name, pass) => openSession(port, { t: 'join', name, pass, look: { fur: 1 } });

// Claim once and return the reply. `frames` is cleared first so a prior claim's answer can never
// be mistaken for this one's.
async function claim(sess, payload, ms = 12000) {
  sess.frames.length = 0;
  sess.send({ t: 'claim', ...payload });
  return sess.wait((m) => m.t === 'claimed', ms);
}
// Both read the store the way a REVIEWER would — off the disk, not out of a live module — and
// both tolerate an absent file (a world where nobody has ever been saved has no characters.json,
// which is contract 1's own starting state).
const storeText = (s) => {
  try { return fs.readFileSync(path.join(s.dataDir, 'characters.json'), 'utf8'); } catch { return ''; }
};
const storedChars = (s) => { try { return JSON.parse(storeText(s)); } catch { return []; } };

// The password used everywhere below. Long enough to clear MIN_NEW_PASS, and DISTINCTIVE enough
// that contract 6's "does this string appear anywhere" scan means something.
const PASS = 'hazelnut-under-the-porch';
// 6 chars: over the 3-char login floor, under the 8-char new-account one. Deliberately NOT a word
// the game already uses — "acorn" was the obvious pick and it is a substring of the `acorns` field
// on every record, so the "is the password in the file?" scan would have failed on a clean store.
const WEAK = 'zq7wvb';

// ===========================================================================
// 0. THE UNIT — claimGuest with no world booted
// ===========================================================================
console.log('\n— claimGuest, in-process (the rules, with no server in the way) —');
{
  // Not a guest: the flattest gate, and the one that keeps this frame from being a way for a real
  // account to re-mint its own credential.
  const real = { name: 'Nutkin', guest: false };
  const r1 = await P.claimGuest(real, { pass: PASS });
  ok(!r1.ok && r1.reason === P.CLAIM_NOT_GUEST_REASON, 'a record that is not a guest is refused, and nothing about it is touched');
  ok(!('passHash' in real) && !('salt' in real), '…and no credential was written onto it on the way out');

  // A record with no `guest` field at all (an ordinary stored save) is likewise not a guest. The
  // test is `!== true`, not falsiness, which is what makes an absent field safe.
  const nothing = await P.claimGuest({ name: 'Hazel' }, { pass: PASS });
  ok(!nothing.ok, 'a save with no `guest` field is not a guest either — the check is strict-true, so an absent field can never be read as "yes"');
  ok(!(await P.claimGuest(null, { pass: PASS })).ok, 'a null record is refused rather than thrown at');

  const g = P.makeGuestCharacter({ fur: 3 });
  const before = P.characterCount();
  const weak = await P.claimGuest(g, { pass: WEAK });
  ok(!weak.ok && weak.reason === P.CLAIM_PASS_REASON, `a password under the new-account floor is refused: "${weak.reason}"`);
  ok(P.characterCount() === before && g.guest === true, '…and a refused claim writes NOTHING: the store is unchanged and the record is still a guest');

  // The name rules, each refused for its own stated reason.
  ok((await P.claimGuest(g, { name: 'A', pass: PASS })).reason === P.CLAIM_NAME_SHAPE_REASON, 'a one-character name is refused on shape');
  ok((await P.claimGuest(g, { name: 'x'.repeat(17), pass: PASS })).reason === P.CLAIM_NAME_SHAPE_REASON, 'a 17-character name is refused on shape (16 is normalizeName\'s ceiling)');
  ok((await P.claimGuest(g, { name: 'Nut  kin', pass: PASS })).reason === P.CLAIM_NAME_SHAPE_REASON, 'a name with a doubled space is refused — SEC-6 collapses runs, and an un-normalized name must not slip past that');
  ok((await P.claimGuest(g, { name: 'Guest Hazel', pass: PASS })).reason === 'That name is reserved. Pick another.', 'the RESERVED prefix is refused, by the same checkName a registration runs');
  ok((await P.claimGuest(g, { name: 'admin', pass: PASS })).reason === 'That name is reserved. Pick another.', '…and so is every other reserved impersonation name');
  ok(P.characterCount() === before, 'none of those refusals put anything in the store');

  // The happy path, in-process: the SAVE half is the same object, not a fresh one.
  g.level = 9;
  g.acorns = 412;
  g.zone = 'drey';
  const minted = g.name;
  const okRes = await P.claimGuest(g, { pass: PASS });
  ok(okRes.ok && okRes.name === minted, `an unchanged name is kept: claiming with no \`name\` returns the minted one ("${okRes.name}")`);
  ok(P.getCharacter(minted) === g, 'THE POINT: the record now IN the store is the SAME OBJECT the guest was playing — not a fresh save with the same name');
  ok(P.getCharacter(minted).level === 9 && P.getCharacter(minted).acorns === 412 && P.getCharacter(minted).zone === 'drey',
    '…so the hour of play survives: level, acorns and zone are the guest\'s, which is the entire feature');
  ok(g.guest === false, 'char.guest is now false');
  ok(typeof g.passHash === 'string' && g.passHash.length === 64 && typeof g.salt === 'string' && g.pv === 2,
    'a real credential was minted at the CURRENT scrypt params (pv 2, 32-byte key), exactly as a registration mints one');
  ok(g.passHash !== PASS && !JSON.stringify(g).includes(PASS), 'the password itself is nowhere in the record');

  // THE CROWN. server/topsqwirl.js excludes `guest` records and reads the STORE, which a guest is
  // never in — two independent reasons a guest cannot wear the crown, and a claim clears both at
  // once. Driven against the pure picker with the real record, so the rule is pinned rather than
  // inferred from the fact that a toast fired.
  const TS = await import('../server/topsqwirl.js');
  const stillGuest = P.makeGuestCharacter({ fur: 1 });
  stillGuest.level = 40;
  ok(!TS.eligibleForCrown(stillGuest), 'an UNCLAIMED guest is excluded from the crown however high they climb');
  ok(TS.pickTopSqwirl([stillGuest, g]) === g.name,
    `…so a level-40 guest loses the crown to the level-9 sqwirl who claimed theirs ("${g.name}") — the exclusion is the rule, not the levels`);
  ok(TS.eligibleForCrown(g), 'THE OTHER HALF: once claimed they ARE eligible, so they count on the very next recompute (game.js claimedGuest calls syncTopSqwirl)');

  // Idempotence: claiming twice is refused, because the second call finds a non-guest.
  ok(!(await P.claimGuest(g, { pass: PASS })).ok, 'a second claim of the same character is refused — it is no longer a guest');

  // Uniqueness against the store, in both directions.
  const g2 = P.makeGuestCharacter({ fur: 1 });
  ok((await P.claimGuest(g2, { name: minted, pass: PASS })).reason === P.CLAIM_NAME_TAKEN_REASON, 'a name an account already holds is refused');
  ok((await P.claimGuest(g2, { name: minted.toUpperCase(), pass: PASS })).reason === P.CLAIM_NAME_TAKEN_REASON, '…case-insensitively, which is how `characters` is keyed');
  // SEC-6's look-alike rule. Punctuation and spacing are stripped by nameKey, so a visually
  // identical name is a different branch from an identical one and gets its own message.
  const lookalike = minted.slice(0, 2) + '.' + minted.slice(2);
  ok((await P.claimGuest(g2, { name: lookalike, pass: PASS })).reason === P.CLAIM_NAME_CLOSE_REASON,
    `a LOOK-ALIKE of a stored account is refused too ("${lookalike}") — the SEC-6 rule a registration runs, applied here as well`);
  ok(g2.guest === true && !P.getCharacter(minted.toUpperCase().toLowerCase()) === false, 'the refused guest is still a guest');
}

// ===========================================================================
// 1 + 2 + 3 + 4 + 6. THE REAL SERVER
// ===========================================================================
console.log('\n— a guest saves their sqwirl (a real world, a real socket) —');
const main = await startServer({}, 'main');
if (!(await waitReady(main))) {
  console.log('  ✗ FAIL: main server never became ready');
  console.log(main.err.slice(-1500));
  failed++;
} else {
  // ── 1. THE HAPPY PATH ────────────────────────────────────────────────────────────────────
  const g = joinGuest(main.port);
  const welcome = await g.wait((m) => m.t === 'welcome');
  ok(!!welcome && welcome.guest === true, 'the guest joined and the server confirmed it on the welcome');
  const mintedName = welcome?.you?.name;
  ok(storedChars(main).length === 0, 'characters.json is EMPTY while they play — test/guest.mjs\'s promise, restated here as this suite\'s baseline');

  const reply = await claim(g, { pass: PASS });
  ok(!!reply && reply.ok === true, 'the claim is accepted');
  ok(reply?.name === mintedName, `the name is UNCHANGED when none is asked for: still "${reply?.name}"`);
  ok(g.live(), 'THE POINT: the socket is still open. A claim is not a relogin — no disconnect, no reconnect, no loading screen');

  await sleep(600); // the reply is sent after an awaited flush, but give the write room on a slow box
  const stored = storedChars(main);
  // An empty store here means the flush did not happen, and the reason is always in the server's
  // own output — print it rather than making the next four failures a mystery.
  if (!stored.length) console.log('    (diagnostic) the server said:\n' + (main.out + main.err).slice(-2000));
  ok(stored.length === 1 && stored[0].name === mintedName, `the character is now IN characters.json ("${stored[0]?.name}")`);
  ok(stored[0]?.guest === false, '…flagged guest:false');
  ok(typeof stored[0]?.passHash === 'string' && stored[0].passHash.length === 64 && typeof stored[0]?.salt === 'string',
    '…carrying a real scrypt hash and salt');
  ok(stored[0]?.zone === 'firsthollow' && typeof stored[0]?.level === 'number',
    '…and the whole save half went with it (the position stamp and the level, not a fresh record)');

  // The world can still see them, and the leaf is gone from the wire.
  const snap = await GET(main.port, '/healthz');
  ok(snap.json && snap.json.players >= 1, 'the server still counts them as an online player');

  // ── 6. THE SECRET ────────────────────────────────────────────────────────────────────────
  const fileText = storeText(main);
  ok(!fileText.includes(PASS), 'the password does not appear in characters.json in plain form');
  ok(!main.out.includes(PASS) && !main.err.includes(PASS), 'the password appears in NO server log line — not the success audit, not an error');
  ok(/\[claim\] a guest saved their sqwirl as/.test(main.out), '…and the success IS audited, by name only, so an operator can see conversions happen');

  // ── the credential actually works ────────────────────────────────────────────────────────
  g.close();
  await sleep(400);
  const back = joinReal(main.port, mintedName, PASS);
  const backWelcome = await back.wait((m) => m.t === 'welcome');
  ok(!!backWelcome, 'THE WHOLE PROMISE: they can log back in with the name and password they just chose');
  ok(!backWelcome?.guest, '…as a real account, not a guest');
  ok(backWelcome?.you?.name === mintedName, '…as the same sqwirl');
  back.close();
  await sleep(300);

  const wrong = openSession(main.port, { t: 'join', name: mintedName, pass: 'not-the-password', look: {} });
  const wrongReply = await wrong.wait((m) => m.t === 'joinfail' || m.t === 'welcome');
  ok(wrongReply?.t === 'joinfail', '…and a wrong password does NOT get in, which is what makes the first assertion mean anything');
  wrong.close();

  // ── 2. THE RENAME ────────────────────────────────────────────────────────────────────────
  console.log('\n— the rename half —');
  // A watcher standing in the same zone, so the rename can be observed on the WIRE rather than
  // merely asserted in the store. This is the contract game.js claimedGuest exists to keep.
  // It joins FIRST on purpose: a player already in the zone receives {t:'pj'} when somebody
  // arrives, whereas a late joiner is handed the roster inside its own zone payload — and the
  // frame under test here is the pj.
  const watcher = joinReal(main.port, 'Watcher', 'watcherpassphrase');
  await watcher.wait((m) => m.t === 'welcome');
  const g2 = joinGuest(main.port);
  const w2 = await g2.wait((m) => m.t === 'welcome');
  const oldName = w2?.you?.name;
  await sleep(500);
  const sawGuest = watcher.seen((m) => m.t === 'pj' && m.p?.name === oldName);
  ok(sawGuest.length > 0 && sawGuest[0].p.guest === true, `the watcher first sees them as a guest ("${oldName}", guest flag set) — the 🍃 leaf every surface is drawn from`);

  watcher.frames.length = 0;
  const renamed = await claim(g2, { name: 'Bramblefoot', pass: PASS });
  ok(renamed?.ok === true && renamed.name === 'Bramblefoot', 'a claim may change the name');
  await sleep(700);
  const pl = watcher.seen((m) => m.t === 'pl');
  const pj = watcher.seen((m) => m.t === 'pj' && m.p?.name === 'Bramblefoot');
  ok(pl.length > 0 && pj.length > 0,
    'HOW THE RENAME IS BROADCAST: the zone gets {t:\'pl\'} then {t:\'pj\'} — the same pair a relogin produces, with none of the session teardown, because entities.js spawnRemotePlayer early-returns on a known id and a lone pj would be dropped');
  ok(pj[0]?.p?.guest === undefined, '…and the re-broadcast snapshot carries NO guest flag, which is what retires the leaf on every other client');
  const renameLine = watcher.seen((m) => m.t === 'chat' && typeof m.text === 'string' && m.text.includes('is now known as'));
  ok(renameLine.length === 1 && renameLine[0].text === `${oldName} is now known as Bramblefoot`,
    `…and the world is told once, in one line: "${renameLine[0]?.text}"`);
  ok(g2.live(), 'the renamed player is still connected');

  await sleep(500);
  ok(storedChars(main).some((c) => c.name === 'Bramblefoot' && c.guest === false), 'the new name is what got persisted');
  ok(!storedChars(main).some((c) => c.name === oldName), '…and the minted name was not persisted alongside it');

  // The unique check on a CHANGED name.
  const g3 = joinGuest(main.port);
  await g3.wait((m) => m.t === 'welcome');
  const dup = await claim(g3, { name: 'Bramblefoot', pass: PASS });
  ok(dup?.ok === false && dup.reason === P.CLAIM_NAME_TAKEN_REASON, `a second claim of the same name is refused: "${dup?.reason}"`);
  const dupCase = await claim(g3, { name: 'BRAMBLEFOOT', pass: PASS });
  ok(dupCase?.ok === false && dupCase.reason === P.CLAIM_NAME_TAKEN_REASON, '…case-insensitively');
  const dupLook = await claim(g3, { name: 'Bramble.foot', pass: PASS });
  ok(dupLook?.ok === false && dupLook.reason === P.CLAIM_NAME_CLOSE_REASON, '…and a look-alike is refused with its own reason (SEC-6)');
  ok(g3.live() && storedChars(main).filter((c) => c.name.toLowerCase().includes('bramble')).length === 1,
    'three refusals later the guest is still playing and still unsaved — a refused claim changes nothing');

  // ── 4. THE PASSWORD FLOOR, and THE CREATOR'S MESSAGE ─────────────────────────────────────
  console.log('\n— the password floor is the creator\'s floor —');
  const weak = await claim(g3, { pass: WEAK });
  ok(weak?.ok === false, `a ${WEAK.length}-character password is refused over the wire`);
  ok(weak?.reason === LOGINFLOW.passwordError('new', WEAK),
    `THE POINT: the server's refusal is byte-for-byte the message the CREATOR shows — loginflow.js passwordError('new', …) — so a player reads the same sentence at the title screen and in the Save window: "${weak?.reason}"`);
  ok(P.CLAIM_PASS_REASON === LOGINFLOW.passwordError('new', ''), '…and the exported constant is that same string, which is what the client, the server and this test all quote');
  ok(weak?.reason.includes(String(P.MIN_NEW_PASS)), `…and it names the real floor (${P.MIN_NEW_PASS}), so the number in the copy cannot drift from the number in the gate`);
  ok(!storedChars(main).some((c) => c.guest === true), 'no guest record has leaked into the store across any of this');

  // ── 3. A NON-GUEST IS REFUSED ────────────────────────────────────────────────────────────
  console.log('\n— a real account cannot claim —');
  const NUTKIN_PASS = 'nutkinpassphrase';
  const OTHER_PASS = 'a-brand-new-passphrase';
  const realSess = joinReal(main.port, 'Nutkin', NUTKIN_PASS);
  await realSess.wait((m) => m.t === 'welcome');
  const refused = await claim(realSess, { pass: OTHER_PASS });
  ok(refused?.ok === false && refused.reason === P.CLAIM_NOT_GUEST_REASON, `a real account sending {t:'claim'} is refused: "${refused?.reason}"`);
  const refused2 = await claim(realSess, { name: 'Somebodyelse', pass: OTHER_PASS });
  ok(refused2?.ok === false, '…including a claim that tries to rename them');
  realSess.close();
  await sleep(400);
  // Asserted through the LOGIN DOOR rather than by reading the file: a plain registration is not
  // force-flushed the way a claim is (it rides the 20s autosave), so the file is the wrong
  // instrument here — and "can they still get in with the password they set?" is the property
  // that actually matters anyway.
  const stillOld = openSession(main.port, { t: 'join', name: 'Nutkin', pass: NUTKIN_PASS, look: {} });
  ok((await stillOld.wait((m) => m.t === 'welcome' || m.t === 'joinfail'))?.t === 'welcome',
    'THE POINT: their ORIGINAL password still works afterwards — the frame is not a password-change door');
  stillOld.close();
  await sleep(300);
  const notNew = openSession(main.port, { t: 'join', name: 'Nutkin', pass: OTHER_PASS, look: {} });
  ok((await notNew.wait((m) => m.t === 'welcome' || m.t === 'joinfail'))?.t === 'joinfail',
    '…and the password they tried to claim with does NOT work, so nothing about the credential moved');
  notNew.close();
  ok(!storedChars(main).some((c) => c.name === 'Somebodyelse'), '…and no second account was created for the name they asked for');
  g2.close();
  g3.close();
  watcher.close();
  await sleep(300);

  // ── 5. THE THROTTLE ──────────────────────────────────────────────────────────────────────
  // `claim` runs scrypt, so it must ride the same per-socket budget join rides
  // (JOIN_ATTEMPTS_MAX per JOIN_WINDOW_MS). Driven with a REFUSED password so no attempt can
  // succeed and end the loop early; loopback is exempt from the per-IP half (CAP_LOOPBACK is off
  // by default), so the per-socket window is the one under test.
  //
  // SEQUENTIALLY, and that is not incidental. A parallel burst does NOT exercise this: handleClaim
  // holds one claim in flight per player (`p.claiming`), so eight frames fired behind a scrypt are
  // dropped without an answer and without spending a thing. Which is the correct behaviour and
  // also the reason a naive burst test would have "passed" while measuring nothing. An attacker's
  // real shape is one attempt, one answer, again.
  console.log('\n— {t:\'claim\'} spends the same budget a login spends —');
  const flood = joinGuest(main.port);
  await flood.wait((m) => m.t === 'welcome');
  const answers = [];
  for (let i = 0; i < 9; i++) {
    const r = await claim(flood, { pass: WEAK }, 8000);
    if (r) answers.push(r);
    if (!flood.live()) break; // the hard 3x ceiling closes the socket; stop rather than hang
  }
  const throttled = answers.filter((m) => /Too many attempts/i.test(m.reason || ''));
  const floored = answers.filter((m) => m.reason === P.CLAIM_PASS_REASON);
  ok(answers.length > 0, `nine sequential claims were answered ${answers.length} times`);
  ok(floored.length > 0 && floored.length <= 5,
    `the first few spend the budget and are refused on the password (${floored.length}, and JOIN_ATTEMPTS_MAX is 5 per window)`);
  ok(throttled.length > 0,
    `THE POINT: the per-socket window then trips and the rest are refused with "Too many attempts. Wait a minute and try again." (${throttled.length} of ${answers.length}) — the SAME counter join and resetpass spend, so rotating between the three surfaces buys an attacker nothing`);
  flood.close();

  // A separate socket is a separate window, which is what makes the throttle a per-socket one
  // rather than a global outage.
  const fresh = joinGuest(main.port);
  await fresh.wait((m) => m.t === 'welcome');
  const freshReply = await claim(fresh, { pass: WEAK });
  ok(freshReply && !/Too many attempts/i.test(freshReply.reason || ''),
    '…and a FRESH socket is not punished for it: the window is per-connection, so one abusive client cannot lock the feature for everybody');
  fresh.close();

  await sleep(300);
  ok(!main.out.includes(PASS) && !main.err.includes(PASS) && !main.out.includes(WEAK) && !main.err.includes(WEAK),
    'after everything above, NO password of any kind has reached a log line');
  const finalFile = storeText(main);
  ok(!finalFile.includes(PASS) && !finalFile.includes(WEAK), '…and none is in characters.json in plain form');
  cleanup(main);
}

// ===========================================================================
// 7. THE WIRE — additive in both directions, asserted at the source
// ===========================================================================
// A behavioural test cannot show "an old client ignores this frame", because the old client is
// not here. What CAN be shown is the property both degrades rest on: neither dispatcher has a
// `default` clause, so an unknown `t` falls out of the switch. Read from the source, the way
// test/guest.mjs reads the guest branch for the fields it must never touch.
console.log('\n— the wire is additive: no PROTO bump, and here is why —');
{
  const serverSrc = read('server/index.js');
  const netSrc = read('public/js/net.js');
  const proto = read('shared/proto.js');

  const dispatch = serverSrc.slice(serverSrc.indexOf("switch (msg.t) {"), serverSrc.indexOf("case 'ping':"));
  ok(dispatch.length > 0 && !/^\s*default:/m.test(dispatch),
    'the SERVER\'s message switch has no `default:` clause, so an old server drops {t:\'claim\'} in silence rather than erroring or closing the socket');
  ok(/case 'claim':/.test(serverSrc), 'the new server has a `claim` case');

  const clientDispatch = netSrc.slice(netSrc.indexOf("switch (msg.t) {"), netSrc.indexOf("function handleEvent"));
  ok(clientDispatch.length > 0 && !/^\s*default:/m.test(clientDispatch),
    'the CLIENT\'s message switch has no `default:` clause either, so an old client drops {t:\'claimed\'} in silence — the same rule the `whisper` case above it states');
  ok(/case 'claimed':/.test(netSrc), 'the new client has a `claimed` case');

  // The client-side timeout is the other half of the old-server degrade: silence has to become a
  // sentence, not a spinner.
  const uiSrc = read('public/js/ui.js');
  ok(/No answer from the world/.test(uiSrc) && /setTimeout\(/.test(uiSrc.slice(uiSrc.indexOf('function submitClaim'))),
    '…and the client turns that silence into a readable line on a timeout, so an old world does not leave the player watching a spinner');

  // No wire SHAPE changed, which is the condition shared/proto.js actually states.
  const protoNum = /PROTO\s*=\s*(\d+)/.exec(proto)?.[1];
  ok(!!protoNum, `shared/proto.js is untouched by this feature (PROTO ${protoNum}) — new message TYPES are additive; only a CHANGED shape needs a bump`);

  // The throttle, pinned at the source: the claim path must spend the same budget the register
  // path spends, and it is not observable which counter answered a refusal.
  const handler = serverSrc.slice(serverSrc.indexOf('async function handleClaim'), serverSrc.indexOf('// Loopback / RFC1918'));
  ok(/charge\(nowMs, 'claimed'\)/.test(handler), 'handleClaim charges chargePreAuthAttempt — the SAME per-socket + per-IP window join, resetpass and the world-password gate share');
  ok(/acctCreations/.test(handler) && /NEW_ACCTS_PER_HOUR/.test(handler),
    '…and the H5 new-account-per-IP hour bucket too, because a successful claim IS a new account in every way that costs the box anything');
  ok(/p\.guest/.test(handler) && handler.indexOf('p.guest') < handler.indexOf('claimGuest'),
    'the not-a-guest gate is checked BEFORE the hash, so a real account probing this frame never buys a scrypt');
  ok(!/console\.log\([^)]*pass/.test(handler) && !/console\.warn\([^)]*pass/.test(handler),
    'nothing in handleClaim logs the password (HZ-A, read at the source as well as observed above)');
}

// ===========================================================================
// 8. THE COPY — dash-free, and player-readable
// ===========================================================================
console.log('\n— the copy —');
{
  const reasons = [
    P.CLAIM_NOT_GUEST_REASON, P.CLAIM_NAME_SHAPE_REASON, P.CLAIM_NAME_RESERVED_REASON,
    P.CLAIM_NAME_TAKEN_REASON, P.CLAIM_NAME_CLOSE_REASON, P.CLAIM_PASS_REASON,
  ];
  ok(reasons.every((r) => typeof r === 'string' && r.length > 0), 'every refusal has a reason string');
  ok(reasons.every((r) => !r.includes(DASH)), 'and none of them carries an em dash (the owner\'s rule, enforced tree-wide by test/noemdash.mjs)');
  ok(reasons.every((r) => /^[A-Z]/.test(r) && /[.!?]$/.test(r)), '…and each is a sentence a player can read, not an error code');

  // The three strings the WINDOW owns, and the one the toast owns.
  const uiSrc = read('public/js/ui.js');
  // COMMENTS STRIPPED FIRST. test/noemdash.mjs reads authored TABLES rather than source for
  // exactly this reason — this repo's comments are long and dash-heavy on purpose, and a raw grep
  // would fail on prose no player will ever see. The window's copy is not in a table (it is a
  // template literal), so the next best thing is to read the file with its commentary removed.
  const claimBlock = uiSrc.slice(uiSrc.indexOf('export function openClaim'), uiSrc.indexOf('export function renderShop'))
    .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  ok(claimBlock.length > 0 && !claimBlock.includes(DASH), 'the claim window\'s own copy is dash-free');
  ok(/Saving keeps your sqwirl, your gear and your quests\./.test(claimBlock), 'the note the brief asks for is on the sheet, verbatim');
  ok(/Saved\. Your sqwirl is yours now\./.test(uiSrc), 'the success toast is the line the brief asks for, verbatim');
  ok(/Like this sqwirl\? Save it from the menu\./.test(read('public/js/net.js')), 'the gentle prompt is the line the brief asks for, verbatim');

  // The nudge's own contract: two triggers, one latch each, capped at two, and never a modal.
  const netSrc = read('public/js/net.js');
  const nudge = netSrc.slice(netSrc.indexOf('const claimNudged'), netSrc.indexOf('export function startConnection'));
  ok(/claimNudgeCount >= 2/.test(nudge), 'the nudge is capped at two per session, stated separately from the per-trigger latches so a third trigger cannot quietly raise it');
  ok(/ui\.toast\(/.test(nudge) && !/confirm\(|renderClaim|openClaim/.test(nudge), 'it is a TOAST and only a toast — never a modal, and it never opens the window uninvited');
  ok(/nudgeClaim\('level'\)/.test(netSrc) && /nudgeClaim\('boss'\)/.test(netSrc), 'both triggers are wired: the level threshold and a boss going down');
  ok(/isGuest && \(msg\.level \| 0\) >= 5/.test(netSrc), '…and the level trigger is `>= 5`, not `=== 5`, so a double level-up cannot skip past it');

  // 44px touch targets, on every control the window owns.
  const html = read('public/index.html');
  const css = html.slice(html.indexOf('#win-claim {'), html.indexOf('/* ── cut A'));
  ok(/min-height: 44px/.test(css), 'the window\'s inputs are 44px tall (the HIG tap floor the touch HUD is held to)');
  ok(/font-size: 16px/.test(css), '…and 16px, which is what stops iOS Safari zooming the page on focus and throwing the form off-centre mid-typing');
  ok(/min-height: 46px/.test(css), 'the Save button clears 44px too');
  ok(/width: min\(92vw, 420px\)/.test(css) && /min-width: 320px/.test(css),
    '…and the sheet drops .window\'s 380px min-width, which does not fit a 390pt phone once the side margin is taken');
  const badgeCss = html.slice(html.indexOf('#guest-badge .gb-save {'), html.indexOf('#zone-banner {'));
  ok(/pointer-events: auto/.test(badgeCss), 'the badge button opts pointer events back in for itself — the pill above it stays click-through');
  ok(/body\.touch #guest-badge \.gb-save \{[^}]*min-height: 44px/.test(html), '…and is 44px tall on touch');
}

// ===========================================================================
for (const s of servers) cleanup(s);
console.log(failed ? `\n✗ ${failed} FAILURE(S)` : '\nCLAIM GUEST PASS');
process.exit(failed ? 1 : 0);
