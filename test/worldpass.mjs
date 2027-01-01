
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

const SP = await import('../server/worldpass.js');
const CP = await import('../public/js/worldpass.js');

// ===========================================================================
// 1. THE CONFIG VERDICT — pure, so every branch is reachable in one process
// ===========================================================================
console.log('\n— the boot verdict (a lock that does not work must not boot) —');
{
  ok(SP.validateWorldPassConfig(undefined).ok === true && SP.validateWorldPassConfig(undefined).passworded === false,
    'unset ⇒ boots, open — the default for every world that exists today, prod included');
  ok(SP.validateWorldPassConfig('').ok === true && SP.validateWorldPassConfig('   ').passworded === false,
    'empty / whitespace-only ⇒ treated as unset, not as a zero-length password');
  ok(SP.validateWorldPassConfig('acorns').ok === true && SP.validateWorldPassConfig('acorns').passworded === true,
    'a real password ⇒ boots, locked');
  ok(SP.validateWorldPassConfig('a'.repeat(SP.WORLD_PASS_MIN)).ok === true,
    `exactly the minimum (${SP.WORLD_PASS_MIN}) is accepted — the boundary is inclusive, matching Valheim's ≥5`);

  const short = SP.validateWorldPassConfig('abc');
  ok(short.ok === false, 'THE POINT: a too-short password REFUSES the boot');
  ok(short.passworded === true,
    '…and reports that a password WAS configured, so the refusal can never be confused with "unset"');
  ok(/at least 5 characters/.test(short.reason) && /got 3/.test(short.reason),
    '…with a reason naming both the minimum and what was given (a host is at a terminal; one retry is the whole cost)');
  ok(/SERVER_PASSWORD/.test(short.reason) && /unset/.test(short.reason),
    '…and naming the variable plus the escape hatch, so the message is actionable without the docs');

  // PROVEN FAIL — the alternative that looks reasonable and is catastrophic.
  const ignoreShort = (raw) => ({ passworded: String(raw ?? '').trim().length >= SP.WORLD_PASS_MIN });
  ok(ignoreShort('abc').passworded === false,
    'PROVEN FAIL: the ADMIN_TOKEN-shaped rule (too weak ⇒ silently disabled) leaves SERVER_PASSWORD=abc as an OPEN world — a host who typed a password gets a public world and a silent log');
}

// ===========================================================================
// 2. THE GATE — the comparison itself
// ===========================================================================
console.log('\n— the gate —');
{
  const open = SP.makeWorldPassGate('');
  ok(open.passworded === false, 'an unconfigured gate reports itself open');
  ok(open.check(undefined) === true && open.check('') === true && open.check('anything at all') === true,
    'an OPEN world accepts everything, INCLUDING a spurious `wp` — a client that sends one must never be worse off than a silent one');

  const g = SP.makeWorldPassGate('acorns');
  ok(g.passworded === true, 'a configured gate reports itself locked');
  ok(g.check('acorns') === true, 'the exact password passes');
  ok(g.check(' acorns ') === true && g.check('acorns\n') === true,
    'both sides are TRIMMED — a password pasted out of a chat message with a trailing newline is not a mystery failure');
  ok(g.check('Acorns') === false, 'case matters — it is a secret, not a name');
  ok(g.check('acorn') === false && g.check('acornsx') === false,
    'a prefix and a superset both fail (a byte-by-byte compare with an early exit would leak which)');
  ok(g.check(undefined) === false && g.check('') === false && g.check(null) === false,
    'ABSENT is a failure on a locked world — the field being optional on the wire must not make the gate optional');

  // The length-independence claim, and the naive version that loses to it.
  let threw = false;
  try { g.check('x'); g.check('x'.repeat(10000)); g.check({ toString() { return 'acorns'; } }); } catch { threw = true; }
  ok(!threw, 'a 1-char guess, a 10k-char guess and a non-string all return cleanly — hashing first is what makes the compare length-independent');
  let naiveThrew = false;
  try {
    const crypto = await import('node:crypto');
    crypto.timingSafeEqual(Buffer.from('x'), Buffer.from('acorns'));
  } catch { naiveThrew = true; }
  ok(naiveThrew,
    'PROVEN FAIL: timingSafeEqual on the RAW strings THROWS on a length mismatch — and the throw itself is a length oracle, which is exactly why both sides are hashed to 32 bytes first');

  // The gate is a factory over its secret, so two worlds cannot share one.
  ok(SP.makeWorldPassGate('hazel').check('acorns') === false && SP.makeWorldPassGate('hazel').check('hazel') === true,
    'each gate is bound to its own secret');
}

console.log('\n— the client half (pure) —');
{
  ok(CP.worldPassKey('world1') !== CP.worldPassKey('world2'),
    'the cache key is WORLD-QUALIFIED — handing world B the key cached for world A is a "wrong password" the player cannot act on');
  ok(CP.worldPassKey(undefined) === CP.worldPassKey('world1'), 'an absent world id falls back to the same default the server uses');
  ok(CP.normalizeWorldPass('  acorns \n') === 'acorns', 'the client trims exactly as the server does, so the two can never disagree about what was sent');
  ok(CP.normalizeWorldPass('x'.repeat(9999)).length === CP.WORLD_PASS_MAX, 'and caps at the same bound the server truncates to');
  ok(CP.promptCopy(true) !== CP.promptCopy(false) && /not right/i.test(CP.promptCopy(true)),
    'the retry prompt says the last attempt was wrong — a prompt that repeats itself reads as a UI that ignored you');

  const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  ok(CP.readCachedWorldPass(throwing, 'world1') === '' && CP.writeCachedWorldPass(throwing, 'world1', 'x') === false,
    'a blocked storage (Safari private mode) degrades to "no cache" rather than taking the title screen down');
  ok(CP.readCachedWorldPass(null, 'world1') === '', 'an ABSENT storage (Node, this very test) is also just "no cache"');

  const map = new Map();
  const store = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  CP.writeCachedWorldPass(store, 'world1', 'acorns');
  ok(CP.readCachedWorldPass(store, 'world1') === 'acorns', 'a working storage round-trips');
  ok(CP.readCachedWorldPass(store, 'world2') === '', '…and world2 sees nothing of world1\'s key');
  CP.clearCachedWorldPass(store, 'world1');
  ok(CP.readCachedWorldPass(store, 'world1') === '', 'clearing works — the challenge handler relies on it to stop re-sending a known-wrong key forever');

  ok(CP.showWorldPassPrompt({}) === null,
    'showWorldPassPrompt() returns null in NODE, where `document` does not exist — proof the DOM guard is on the FIRST line and not merely somewhere in the function');
}

// ===========================================================================
// 5. BOTH PRE-AUTH DOORS — asserted against the source, by enumeration
// ===========================================================================
console.log('\n— the gate covers every pre-auth surface (enumerated, not assumed) —');
{
  const src = read('server/index.js');
  // Every branch that acts on a message from a socket that has not joined.
  const preAuth = [...src.matchAll(/msg\.t === '([a-z]+)' && !playerId/g)].map((m) => m[1]).sort();
  ok(preAuth.length === 2 && preAuth[0] === 'join' && preAuth[1] === 'resetpass',
    `there are exactly two pre-auth message branches (found: ${preAuth.join(', ')}) — if a third is ever added, this line fails and whoever added it has to decide whether the world gate covers it`);
  const gated = (src.match(/WORLD_PASSWORDED && !checkWorldPass\(msg\.wp\)/g) || []).length;
  ok(gated === preAuth.length,
    `…and every one of them is gated (${gated} gates for ${preAuth.length} doors)`);
  ok(/if \(!chargePreAuthAttempt\(nowMs, 'joinfail'\)\) return;/.test(src) && /if \(!chargePreAuthAttempt\(nowMs, 'resetfail'\)\) return;/.test(src),
    'both doors charge the ONE shared pre-auth attempt budget — three separate counters would be three separate free brute-force allowances');
  // Scoped to the gate's own block rather than to a proximity window: what matters is that the
  // refusal RETURNS before any account-keyed bookkeeping, not how far apart two identifiers sit.
  const gateBlocks = [...src.matchAll(/if \(WORLD_PASSWORDED && !checkWorldPass\(msg\.wp\)\) \{([\s\S]*?)\n      \}/g)].map((m) => m[1]);
  ok(gateBlocks.length === 2 && gateBlocks.every((b) => /return;/.test(b) && !/noteLoginFailure/.test(b) && !/persistence\.authenticate/.test(b)),
    'each gate RETURNS out of the branch without touching noteLoginFailure or scrypt — SEC-4 is keyed on the account, and a stranger outside the door must not be able to lock out a named squirrel (names are public)');
}

// ===========================================================================
// The client flow, asserted against net.js's source
// ===========================================================================
// The challenge/retry flow lives in a DOM handler, so it is pinned the way loginflow.mjs and
// worldsscreen.mjs pin their client contracts: against the source. Each of these is a specific
// way the flow breaks silently — a wrong branch here does not throw, it just strands a player on
// a title screen that blames their internet for a locked door.
console.log('\n— the client challenge/retry flow (net.js contracts) —');
{
  const net = read('public/js/net.js');
  ok(/function withWorldPass\(payload\) \{[\s\S]*?return worldPass \? \{ \.\.\.payload, wp: worldPass \} : payload;/.test(net),
    '`wp` is OMITTED, not sent empty, when we have nothing — every join to every OPEN world (which is all of them today) carries exactly the bytes it carried before');
  const wrapped = (net.match(/withWorldPass\(\{ t: '(join|resetpass)'/g) || []).length;
  ok(wrapped === 2,
    `both pre-auth sockets carry it (${wrapped}/2) — the reset socket is the one HZ-TWO-SOCKETS says gets forgotten, and a reset that cannot reach a locked world is a player with no way back in`);
  ok(!/JSON\.stringify\(\{ t: 'join'/.test(net) && !/JSON\.stringify\(\{ t: 'resetpass'/.test(net),
    '…and NEITHER is built inline any more, so a future edit cannot reintroduce an ungated payload beside the wrapped one');

  const branch = (net.match(/if \(msg\.code === 'worldpass'\) \{[\s\S]*?\n        break;\n      \}/) || [''])[0];
  ok(branch.length > 200, 'the joinfail handler has a dedicated worldpass branch, ahead of the generic refusal');
  ok(/clearCachedWorldPass/.test(branch),
    '…which CLEARS the cached key first — if we are here it is wrong or missing, and leaving it cached would re-send the same wrong key on every reconnect forever');
  ok(/const retryCreds = creds;/.test(branch) && /startConnection\(retryCreds\)/.test(branch),
    '…KEEPS the credentials and retries with them: the name and passphrase were never even looked at, so making the player retype them to answer a question about the DOOR would be a bug, not a precaution');
  ok(/authFailed = true;/.test(branch),
    '…sets authFailed like the generic refusal does, so the close it causes does not fall through onclose\'s last branch and overwrite the reason with "Couldn\'t reach SQWIRLD" — blaming the network for a locked door');
  ok(/onCancel/.test(branch),
    '…and is REFUSABLE: cancelling returns a usable title screen rather than trapping the player in a modal');
  ok(net.indexOf("if (msg.code === 'worldpass')") < net.indexOf("// wrong passphrase / bad name"),
    'the worldpass branch is checked BEFORE the generic one — the generic one drops creds and latches an auth failure, which is the wrong response to "we have not asked you for the door key yet"');
  ok(/sessionStorage/.test(branch) && !new RegExp('localStorage\\.setItem\\(worldPassKey').test(net),
    'the key is cached in sessionStorage, never localStorage — this client persists no credential to disk and a world password must not be the first');
}

// ===========================================================================
// The real-server half
// ===========================================================================
// Ports 8970-8975 (this lane's allocation). Sequential, never concurrent with each other.
const servers = [];
async function startServer(extraEnv = {}, tag = '') {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = extraEnv.DATA_DIR || `${sqwTmpdir()}/sqw-worldpass-${process.pid}-${port}`;
  if (!extraEnv.DATA_DIR) {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const srv = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...portEnv, ...extraEnv, DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, tag, err: '', out: '', exit: null };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.on('exit', (code, sig) => { state.exit = code ?? sig; }); // a signal-ended child (every Windows kill) has code null
  servers.push(state);
  return state;
}
function cleanup(s, { keepData = false } = {}) {
  try { s.srv.kill(); } catch { /* already gone */ }
  if (!keepData) { try { fs.rmSync(s.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ } }
}
// The character store flushes on a 20s autosave loop OR synchronously in the SIGTERM handler, so
// the only way to read a settled characters.json in a test's lifetime is to shut the world down
// and wait for it — which is also the realistic shape of "the file as it stood before the change".
async function stopAndWait(s) {
  // Windows cannot deliver a catchable SIGTERM (kill() ends the process at once, no flush), so let the
  // 2s disconnect flush settle the store first. POSIX still relies on the SIGTERM flush.
  if (process.platform === 'win32') await sleep(2500);
  try { s.srv.kill(); } catch { /* already gone */ }
  for (let i = 0; i < 100 && s.exit === null; i++) await sleep(100);
  return s.exit !== null;
}
// characters.json is an ARRAY of records (persistence.js stringifies the whole store on every
// flush). Found by name rather than by index so this compat assertion is about the record's SHAPE
// and never about the store's ordering.
function recordFor(json, name) {
  const rows = Array.isArray(json) ? json : Object.values(json || {});
  return rows.find((r) => r && String(r.name || '').toLowerCase() === name.toLowerCase()) || null;
}
const GET = (port, p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    let b = '';
    r.on('data', (c) => (b += c));
    r.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* not JSON */ } res({ status: r.statusCode, headers: r.headers, body: b, json }); });
  }).on('error', () => res({ status: 0, headers: {}, body: '', json: null }));
});
// The boot wait lives in test/_server.mjs now, because it is the one place that can tell OUR child
// from anything else that happens to be listening: the helper hands the child a per-run TEST_NONCE,
// server/index.js echoes it on /healthz, and a response without it is refused by name. "A /healthz
// answered" was never enough on its own, which is what PR #136 cost us on port 9000.

// One pre-auth round trip. Returns the FIRST terminal frame, whatever it is, so a refusal and a
// success are compared on equal terms.
function preAuth(port, payload, { waitMs = 8000 } = {}) {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); try { ws.close(); } catch { /* closing */ } res(v); };
    const timer = setTimeout(() => done({ t: 'TIMEOUT' }), waitMs);
    ws.on('open', () => ws.send(JSON.stringify(payload)));
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'welcome' || m.t === 'joinfail' || m.t === 'resetfail' || m.t === 'resetok') done(m);
    });
    ws.on('close', (code) => done({ t: 'CLOSED', code }));
    ws.on('error', () => done({ t: 'ERROR' }));
  });
}

// Several pre-auth messages down ONE socket — the shape a brute-force actually takes, and the
// only way to observe the per-socket budget.
function preAuthBurst(port, payloads, { waitMs = 12000 } = {}) {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const frames = [];
    let closeCode = null;
    let settled = false;
    const done = () => { if (settled) return; settled = true; clearTimeout(timer); try { ws.close(); } catch { /* closing */ } res({ frames, closeCode }); };
    const timer = setTimeout(done, waitMs);
    ws.on('open', () => { for (const p of payloads) ws.send(JSON.stringify(p)); });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'ratelimit') return;
      frames.push(m);
      if (frames.length >= payloads.length) setTimeout(done, 250);
    });
    ws.on('close', (code) => { closeCode = code; done(); });
    ws.on('error', () => done());
  });
}

// ===========================================================================
// 1b. THE BOOT REFUSAL, for real
// ===========================================================================
console.log('\n— a short SERVER_PASSWORD refuses to start (the real process) —');
{
  const bad = await startServer({ SERVER_PASSWORD: 'abc' }, 'short');
  const up = await waitReady(bad);
  ok(up === false && bad.exit === 1,
    'THE POINT: the process EXITS 1 rather than binding a port — the alternative is a world the host believes is private, serving strangers');
  ok(/at least 5 characters/.test(bad.err + bad.out),
    '…having said why, in one sentence, on the way out');
  cleanup(bad);
}

// ===========================================================================
// 3. THE PROBE CONTRACT — an open world
// ===========================================================================
console.log('\n— an OPEN world is unchanged (the regression half) —');
const OPEN = await startServer({ ADMIN_TOKEN: '' }, 'open');
if (!(await waitReady(OPEN))) { console.log('WORLDPASS FAIL (the open server never came up)'); servers.forEach((s) => cleanup(s)); process.exit(1); }
{
  const j = (await GET(OPEN.port, '/healthz')).json || {};
  ok(j.passworded === false, '/healthz reports passworded:false — stated in BOTH directions, so "open" is a fact the picker reads rather than a field it fails to find');
  ok(typeof j.proto === 'number' && typeof j.cap === 'number' && typeof j.players === 'number' && j.worldId === 'world1',
    '…beside every Stage-0/1 field, untouched (the probe contract only grew)');
  ok(!('password' in j) && !('serverPassword' in j) && !JSON.stringify(j).includes('acorns'),
    'the PASSWORD itself is nowhere on this public, unauthenticated, CORS-open route — only the boolean');

  const a = await preAuth(OPEN.port, { t: 'join', name: 'Openfern', pass: 'longenough1', look: { fur: 2 } });
  ok(a.t === 'welcome', 'a join with NO `wp` succeeds on an open world — today\'s every client, unchanged');
  const b = await preAuth(OPEN.port, { t: 'join', name: 'Openhazel', pass: 'longenough1', wp: 'irrelevant', look: { fur: 2 } });
  ok(b.t === 'welcome', 'a join WITH a spurious `wp` also succeeds — a client that guessed wrong about the world is not punished for it');
  ok(/World password: off/.test(OPEN.out), 'the boot log SAYS the world is open — "did my SERVER_PASSWORD take?" is answerable from the log, which a silent-when-off line could not do');
}

// ===========================================================================
// 3b / 4 / 5 — a private world
// ===========================================================================
console.log('\n— a PRIVATE world —');
const LOCK = await startServer({ SERVER_PASSWORD: 'acorn-hoard', ADMIN_TOKEN: '' }, 'locked');
if (!(await waitReady(LOCK))) { console.log('WORLDPASS FAIL (the locked server never came up)'); servers.forEach((s) => cleanup(s)); process.exit(1); }
let refusalForKnownName = null;
{
  const j = (await GET(LOCK.port, '/healthz')).json || {};
  ok(j.passworded === true, '/healthz reports passworded:true — this is the field the Worlds picker\'s 🔒 chip must be PROBED from, never trusted from a listing');
  ok(!JSON.stringify(j).includes('acorn-hoard'), 'and still never the password itself');
  ok(/World password: ON/.test(LOCK.out), 'the boot log says the lock is on');

  const none = await preAuth(LOCK.port, { t: 'join', name: 'Nutkin', pass: 'longenough1', look: { fur: 2 } });
  ok(none.t === 'joinfail' && none.code === 'worldpass',
    'a join with NO world password is refused with the machine-readable code the client re-prompts on');
  ok(typeof none.reason === 'string' && none.reason.length > 10,
    '…and a human sentence, which is the whole story for any client that has never heard of `code` (the stale-client degrade)');

  const wrong = await preAuth(LOCK.port, { t: 'join', name: 'Nutkin', pass: 'longenough1', wp: 'wrong-key', look: { fur: 2 } });
  ok(wrong.t === 'joinfail' && wrong.code === 'worldpass', 'a WRONG world password is refused the same way');
  ok(JSON.stringify(wrong) === JSON.stringify(none),
    'THE FLAT REFUSAL: "you sent nothing" and "you sent the wrong thing" are byte-identical — a gate that distinguishes its failure modes tells a stranger which half they got right');

  const right = await preAuth(LOCK.port, { t: 'join', name: 'Nutkin', pass: 'longenough1', wp: 'acorn-hoard', look: { fur: 2 } });
  ok(right.t === 'welcome' && right.you && right.you.name === 'Nutkin', 'the RIGHT world password lets the normal account flow run, and it creates/loads as it always did');
  refusalForKnownName = none;

  const padded = await preAuth(LOCK.port, { t: 'join', name: 'Nutkin', pass: 'longenough1', wp: '  acorn-hoard\n', look: { fur: 2 } });
  ok(padded.t === 'welcome', 'a password with the whitespace a copy-paste adds still works — trimmed on both sides of the wire');

  // 4. THE DOOR IS OPAQUE. 'Nutkin' now exists; 'Neverwasnut' never will.
  const unknown = await preAuth(LOCK.port, { t: 'join', name: 'Neverwasnut', pass: 'longenough1', look: { fur: 2 } });
  ok(JSON.stringify(unknown) === JSON.stringify(refusalForKnownName),
    'THE POINT: an EXISTING name and a never-seen name get byte-identical refusals from behind the closed door — the gate must not become the account-existence oracle that SEC-5 spent effort closing');
  const shortName = await preAuth(LOCK.port, { t: 'join', name: 'x', pass: 'longenough1', look: { fur: 2 } });
  ok(JSON.stringify(shortName) === JSON.stringify(refusalForKnownName),
    '…and so does a name that would have failed the LENGTH check — nothing behind the door answers differently, so name validation is not a side channel either');
  // PROVEN FAIL, and the reason the gate's POSITION in the handler is load-bearing rather than
  // stylistic: the very same message against an OPEN world gets a name-specific answer. If the
  // gate were placed after the name checks — the obvious spot, right beside the account throttles
  // — the locked world would answer this way too, and every name check in the join path would
  // become a probe a stranger could run from outside a world they cannot enter.
  const shortNameOpen = await preAuth(OPEN.port, { t: 'join', name: 'x', pass: 'longenough1', look: { fur: 2 } });
  ok(shortNameOpen.t === 'joinfail' && shortNameOpen.code !== 'worldpass' && /2-16 characters/.test(shortNameOpen.reason || ''),
    'PROVEN FAIL: an OPEN world answers that same short name with the specific "Pick a name (2-16 characters)" — which is exactly what a gate placed one step later would have leaked through the locked door');

  // 5. resetpass
  const rp = await preAuth(LOCK.port, { t: 'resetpass', name: 'Nutkin', code: 'ABC123', newPass: 'longenough2' });
  ok(rp.t === 'resetfail' && rp.code === 'worldpass',
    'the OTHER pre-auth door is gated too — leaving it open would leave a scrypt-backed (name, code) brute-force surface standing beside the locked one');
  const rp2 = await preAuth(LOCK.port, { t: 'resetpass', name: 'Nutkin', code: 'ABC123', newPass: 'longenough2', wp: 'acorn-hoard' });
  ok(rp2.t === 'resetfail' && rp2.code !== 'worldpass',
    '…and with the world password it proceeds to the NORMAL reset failure (a bogus code), not the world one — the gate is in front of the feature, not instead of it');
}

// ===========================================================================
// 6. THE ATTEMPT BUDGET
// ===========================================================================
console.log('\n— wrong world passwords are charged, and charged to the right place —');
{
  const wrongJoin = (i) => ({ t: 'join', name: 'Nutkin', pass: 'longenough1', wp: `guess-${i}`, look: { fur: 2 } });
  const burst = await preAuthBurst(LOCK.port, Array.from({ length: 9 }, (_, i) => wrongJoin(i)));
  const worldFails = burst.frames.filter((f) => f.code === 'worldpass').length;
  const throttled = burst.frames.filter((f) => /Too many attempts/.test(f.reason || '')).length;
  ok(worldFails > 0 && (throttled > 0 || burst.closeCode === 4029),
    `THE POINT: guessing the world password down one socket runs out of budget (${worldFails} refusals, ${throttled} throttled, close=${burst.closeCode}) — without this the OUTERMOST gate would be the one surface with unlimited free guesses`);
  ok(worldFails <= 6,
    `…and it runs out FAST — no more than JOIN_ATTEMPTS_MAX(5)+1 wrong keys were answered at all (got ${worldFails})`);

  // The other direction, and the more important one.
  const after = await preAuth(LOCK.port, { t: 'join', name: 'Nutkin', pass: 'longenough1', wp: 'acorn-hoard', look: { fur: 2 } });
  ok(after.t === 'welcome',
    'THE GRIEF LEVER, closed: nine wrong WORLD passwords aimed at "Nutkin" did not lock Nutkin out. A stranger who cannot open the door must not be able to lock a named squirrel out of their own world (SEC-4 is keyed on the ACCOUNT, and names are public)');
}

// ===========================================================================
// 7. COMPAT — a character from before the lock existed
// ===========================================================================
console.log('\n— MIGRATION/COMPAT: a character file written before this change loads and plays after it —');
{
  // Written by a world with NO SERVER_PASSWORD — i.e. by exactly the code path this change does
  // not touch, in exactly the state every existing world (prod included, 35 real characters) is
  // in right now. Then the SAME DATA_DIR is re-opened by a world that has since been locked.
  const before = await startServer({ ADMIN_TOKEN: '' }, 'before');
  if (!(await waitReady(before))) { ok(false, 'the pre-change world booted'); }
  else {
    const made = await preAuth(before.port, { t: 'join', name: 'Oldtimer', pass: 'acornbread7', look: { fur: 3, tail: 1 } });
    ok(made.t === 'welcome', 'a character is created on the pre-change (open) world');
    const beforeYou = made.you || {};
    // Shut the pre-change world down and WAIT: its SIGTERM handler does the synchronous flush, so
    // this is the file exactly as it stood before the lock ever existed.
    ok(await stopAndWait(before), 'the pre-change world shut down cleanly (its SIGTERM flush is what settles the store)');
    const charPath = path.join(before.dataDir, 'characters.json');
    const beforeBytes = fs.existsSync(charPath) ? fs.readFileSync(charPath, 'utf8') : '';
    ok(/Oldtimer/i.test(beforeBytes), 'and is on disk in characters.json');
    const beforeKeys = beforeBytes ? Object.keys(recordFor(JSON.parse(beforeBytes), 'Oldtimer') || {}).sort() : [];
    ok(beforeKeys.length > 10 && beforeKeys.includes('passHash') && beforeKeys.includes('salt'),
      `…as a ${beforeKeys.length}-field record carrying its scrypt credentials, which is the shape that must survive`);

    // Re-open that exact store behind a lock.
    const after = await startServer({ SERVER_PASSWORD: 'acorn-hoard', ADMIN_TOKEN: '', DATA_DIR: before.dataDir }, 'after');
    if (!(await waitReady(after))) { ok(false, 'the locked world re-opened the pre-change store'); }
    else {
      ok(true, 'the locked world BOOTS on a store written before the lock existed — no migration, no schema, nothing to convert');
      const blocked = await preAuth(after.port, { t: 'join', name: 'Oldtimer', pass: 'acornbread7', look: { fur: 3, tail: 1 } });
      ok(blocked.t === 'joinfail' && blocked.code === 'worldpass',
        'an EXISTING character is refused without the world password — the lock applies to everyone, not only to new names (and the refusal is the same flat one, so it does not confirm Oldtimer exists)');
      const back = await preAuth(after.port, { t: 'join', name: 'Oldtimer', pass: 'acornbread7', wp: 'acorn-hoard', look: { fur: 3, tail: 1 } });
      ok(back.t === 'welcome', 'THE POINT: with the world password, the ORIGINAL passphrase still logs the ORIGINAL character in');
      ok(back.you && back.you.name === 'Oldtimer', '…as themselves');
      const afterYou = back.you || {};
      const compare = ['name', 'lv', 'xp', 'hp', 'zone'].filter((k) => k in beforeYou || k in afterYou);
      ok(compare.length > 0 && compare.every((k) => JSON.stringify(beforeYou[k]) === JSON.stringify(afterYou[k])),
        `…with their save unchanged across the lock (${compare.join(', ')} identical)`);

      await stopAndWait(after);
      const afterKeys = Object.keys(recordFor(JSON.parse(fs.readFileSync(charPath, 'utf8')), 'Oldtimer') || {}).sort();
      ok(beforeKeys.length > 0 && JSON.stringify(beforeKeys) === JSON.stringify(afterKeys),
        'and the ON-DISK RECORD SHAPE is byte-for-byte the same set of keys — this change adds no field to characters.json, so there is nothing to roll back and nothing a downgrade would fail to read');
    }
    cleanup(after);
  }
}

servers.forEach((s) => cleanup(s));
console.log(failed ? `\nWORLDPASS FAIL (${failed} failing)` : '\nWORLDPASS PASS');
process.exit(failed ? 1 : 0);
