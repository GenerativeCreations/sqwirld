// End-to-end smoke test: boots the REAL server on a throwaway port + DATA_DIR and
// drives a live WebSocket client through the index.js routing layer that flows.js
// skips (async auth, the join sentinel, trade lock, every message route). Catches
// runtime/crash regressions the function-level suite can't. Never touches prod data.

import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady as sharedWaitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const has = (seen, type) => seen.some((m) => m.t === type);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A test spawns its OWN server with purpose-built env (the anti-abuse caps need tiny limits
// and CAP_LOOPBACK=1 to fire on loopback — see A1/A6). Each gets a fresh port + DATA_DIR.
//
// The port BASE is derived from this checkout's path, not fixed. Two waves of parallel
// worktrees proved a fixed 3990 is a machine-wide hazard: concurrent suites collide on the
// bind, and index.js's port-retry means a run can end up polling ANOTHER checkout's server —
// it then hangs forever, or worse, silently asserts against a stale build (a passing
// sabotage test in the whisper work was traced to exactly this). Hashing the path spreads
// checkouts across 3990..9790 in 200-port lanes, which startServer's sequential allocation
// never crosses in one run.
async function startServer(extraEnv = {}) {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-smoke-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  const srv = spawn('node', ['server/index.js'], {
    env: { ...process.env, ...portEnv, DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, err: '', out: '' };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; }); // WP-7/HZ-A: inspect stdout for accidental secret leaks
  return state;
}
function cleanup(state) {
  try { state.srv.kill(); } catch { /* already gone */ }
  try { fs.rmSync(state.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}

// W12-D: every probe carries its own timeout. `http.get` has NO default one — a server that
// completes the TCP handshake and then never writes a response leaves this promise pending
// forever, neither resolving nor rejecting, and `await healthz(port)` inside waitReady's loop
// then wedges the whole `npm test` process with no output, no failure and no exit code. That
// is the genuine-hang half of the port hazard documented above (the COLLISION half is fixed);
// a socket that has stopped talking must read as "not ready", not as "wait forever".
const HEALTHZ_TIMEOUT_MS = 2000;
const healthz = (port) => new Promise((res) => {
  const req = http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); });
  req.setTimeout(HEALTHZ_TIMEOUT_MS, () => { req.destroy(); res(null); });
  req.on('error', () => res(null));
});
const httpReq = (port, pathAndQuery, headers = {}) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: pathAndQuery, headers }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b })); })
    .on('error', () => res({ status: 0, body: '' }));
});
// PERF-1: the binary-safe variant — response headers plus the RAW bytes, so a compressed body can
// be decompressed and compared against the identity body byte-for-byte. `http.get` sends no
// Accept-Encoding of its own, so every existing test above keeps getting identity responses.
const httpRaw = (port, pathAndQuery, headers = {}) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: pathAndQuery, headers }, (r) => {
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
  }).on('error', () => res({ status: 0, headers: {}, body: Buffer.alloc(0) }));
});
// Pass the `state` from startServer to get the port-collision guard. Without it, a server that
// FAILED TO BIND is indistinguishable from a slow boot: /healthz answers anyway — from whoever
// already owns the port — and every later assertion then silently runs against SOMEONE ELSE'S
// build. That is exactly what a second checkout does (a git worktree running its own suite in
// parallel), because the base port above is a fixed constant shared by every checkout. The symptom
// is bizarre and misattributed — assertions failing against code that isn't in this tree — so turn
// it into one explicit, self-explaining failure instead.
//
// W12-D — HARD DEADLINE. The iteration count above was never a time bound: each `await
// healthz(port)` could itself hang forever (see HEALTHZ_TIMEOUT_MS), so "50 tries" bounded
// nothing and a wedged server took the whole run with it — silent, output-less, CI-hanging.
// waitReady now (a) measures WALL CLOCK, (b) fails LOUDLY with everything known about the
// child, and (c) REAPS it — SIGTERM, then SIGKILL for a process too wedged to handle a signal
// — so a returning `false` leaves no orphan holding the port for the next run to trip over.
const READY_TIMEOUT_MS = Number(process.env.SMOKE_READY_TIMEOUT_MS || 15000);
function reap(state) {
  if (!state || !state.srv || state.srv.exitCode !== null || state.srv.signalCode) return;
  try { state.srv.kill('SIGTERM'); } catch { /* already gone */ }
  setTimeout(() => { try { state.srv.kill('SIGKILL'); } catch { /* already gone */ } }, 1000).unref();
}
// The boot wait is test/_server.mjs's: the one place that can tell OUR child from anything else
// listening, because the helper hands it a per-run TEST_NONCE that server/index.js echoes on
// /healthz. "A /healthz answered 200" was never proof of ownership, and on port 9000 it cost this
// repo five red assertions against Docker Desktop (PR #136).
// Shimmed to smoke's historic `(port, state)` argument order so every call site below is untouched;
// the port is read off the state, which is the only place it was ever trustworthy.
async function waitReady(port, state = null) {
  if (!state) throw new Error('waitReady needs the server state (it carries the nonce that proves the child is ours)');
  return sharedWaitReady(state);
}

// One WS session: join, run actions on welcome, resolve the full message list.
const session = (port, name, pass, actions = []) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    seen.push(m);
    if (m.t === 'welcome') { for (const a of actions) ws.send(JSON.stringify(a)); setTimeout(() => { ws.close(); resolve(seen); }, 250); }
    if (m.t === 'joinfail') { setTimeout(() => { ws.close(); resolve(seen); }, 80); }
  });
  ws.on('error', () => resolve(seen));
});

// Fire `count` join attempts SEQUENTIALLY on ONE socket (the join sentinel drops a second
// concurrent join, so we await each reply before the next). Returns every reply. Used to
// prove the per-socket join throttle (H2) bounds scrypt without needing real timers.
const multiJoin = (port, name, pass, count) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const got = [];
  let sent = 0;
  const fire = () => { if (sent < count) { sent++; ws.send(JSON.stringify({ t: 'join', name, pass })); } else { ws.close(); resolve(got); } };
  ws.on('open', fire);
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    got.push(m);
    if (m.t === 'joinfail') fire();
    else if (m.t === 'welcome') { ws.close(); resolve(got); } // unexpected success — stop early
  });
  ws.on('error', () => resolve(got));
});

// H2b churn: open `sockets` FRESH sockets in sequence, each firing `perSocket` bad joins.
// Every socket resets the per-socket counter, so only the per-IP window can catch this.
async function churnJoins(port, name, pass, sockets, perSocket) {
  const all = [];
  for (let i = 0; i < sockets; i++) all.push(...(await multiJoin(port, name, pass, perSocket)));
  return all;
}

// A held session: join and STAY connected (so we can fill a world to capacity, test moderation,
// etc.) until close(). `ready` resolves with the welcome/joinfail; `closed` with the close code;
// `seen` collects every message; `send` pushes a client message.
function holdSession(port, name, pass) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  let settle; const ready = new Promise((r) => { settle = r; });
  let onClose; const closed = new Promise((r) => { onClose = r; });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); seen.push(m); if (m.t === 'welcome' || m.t === 'joinfail') settle(m); });
  ws.on('close', (code) => onClose(code));
  ws.on('error', () => settle({ t: 'error' }));
  return { ws, ready, closed, seen, send: (obj) => { try { ws.send(JSON.stringify(obj)); } catch { /* closed */ } }, close: () => { try { ws.close(); } catch { /* already closed */ } } };
}

// DOS-2: a socket that connects and NEVER joins — the shape of the attack this whole block is
// about. `closed` resolves with [code, reason]; `open` resolves once the socket is really up.
function idleSocket(port, headers = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  let onOpen; const open = new Promise((r) => { onOpen = r; });
  let onClose; const closed = new Promise((r) => { onClose = r; });
  ws.on('open', () => onOpen(true));
  ws.on('close', (code, reason) => { onOpen(false); onClose([code, String(reason || '')]); });
  ws.on('error', () => { onOpen(false); onClose([0, 'error']); });
  return { ws, open, closed, close: () => { try { ws.close(); } catch { /* already closed */ } } };
}
const raced = (p, ms, fallback) => Promise.race([p, sleep(ms).then(() => fallback)]);

const servers = [];
try {
  // --- Main server: full route barrage + admin export (A2: Bearer header, ≥24-char token) ---
  const ADMIN_TOKEN = 'smoke-secret-token-abcdefgh'; // 27 chars — over the ADMIN_TOKEN_MIN floor
  const main = await startServer({ ADMIN_TOKEN });
  servers.push(main);
  ok(await waitReady(main.port, main), 'server boots + answers /healthz');

  const s1 = await session(main.port, 'SmokeNut', 'pw123456', [
    { t: 'm', d: [3, 3, 0, 1, 1] }, { t: 'attack', aim: 1.2 }, { t: 'jump' },
    { t: 'openchest', id: 999999 }, { t: 'party', a: 'invite', name: 'ghost' },
    { t: 'party', a: 'accept' }, { t: 'trade', a: 'req', name: 'ghost' },
    { t: 'useitem', i: 0 }, { t: 'sell', i: 0 }, { t: 'equip', i: 0 }, { t: 'save' },
    { t: 'leaderboard' },
    { t: 'unknown-type', junk: 1 }, { t: 'm', d: 'not-an-array' }, { t: 'attack', aim: 'x' },
  ]);
  ok(has(s1, 'welcome'), 'new account joins + survives the full route + junk barrage');
  const lbRow = ((s1.find((m) => m.t === 'leaderboard') || {}).rows || [])[0];
  ok(lbRow && 'deepest' in lbRow, 'P7-6: the leaderboard reply carries the deepest field (PROTO 3 shape)');

  const s2 = await session(main.port, 'SmokeNut', 'pw123456', []);
  ok(has(s2, 'welcome'), 're-login with correct pass works (existing-account async verify)');

  const s3 = await session(main.port, 'SmokeNut', 'WRONGPASS', []);
  ok(has(s3, 'joinfail'), 'wrong pass is rejected, not crashed');

  const s4 = await session(main.port, 'Fuckface', 'pw123456', []);
  ok(has(s4, 'joinfail') && !has(s4, 'welcome'), 'a profane new name is rejected by the filter at join');

  // B5a (M7): a NEW account must choose an 8+ char passphrase (offline-cracking defense).
  const s5 = await session(main.port, 'ShortPassNut', 'abc', []);
  ok(has(s5, 'joinfail') && !has(s5, 'welcome') && /8\+ characters/.test((s5.find((m) => m.t === 'joinfail') || {}).reason || ''),
    'B5a: a new account with a <8-char passphrase is refused');

  // A1/H2: per-socket join throttle bounds scrypt. Fire 8 bad joins for an EXISTING name on one
  // socket → the first JOIN_ATTEMPTS_MAX (5) run scrypt, the rest get the throttle refusal.
  const flood = await multiJoin(main.port, 'SmokeNut', 'WRONGPASS', 8);
  const throttled = flood.filter((m) => m.t === 'joinfail' && /Too many attempts/.test(m.reason || ''));
  // SEC-5 collapsed the auth-failure copy into ONE flat string shared by "wrong passphrase" and
  // "new name under the passphrase floor" — the old text ("A sqwirl by that name exists — and that
  // passphrase is wrong") was itself a plain-language account-existence oracle. Match the new copy,
  // or this counts zero scrypt runs and passes vacuously.
  const scrypted = flood.filter((m) => m.t === 'joinfail' && /doesn't work for that name/.test(m.reason || ''));
  ok(throttled.length >= 1 && scrypted.length >= 1 && scrypted.length <= 5,
    `per-socket join throttle (H2) caps scrypt at 5 and refuses the rest (${scrypted.length} hashed, ${throttled.length} throttled)`);

  ok(!!(await healthz(main.port)), 'server still alive after the barrage');
  let hz = null; try { hz = JSON.parse(await healthz(main.port)); } catch { /* stays null */ }
  ok(hz && hz.ephemeral === false, '/healthz reports ephemeral:false on a persistent (DATA_DIR) store (A4)');
  ok(hz && hz.tick && typeof hz.tick.p95 === 'number' && typeof hz.tick.max === 'number', 'B10: /healthz includes numeric tick stats (p95, max)');

  // DOS-1: `{t:'save'}` (fired in the s1 barrage above) no longer performs a SYNCHRONOUS fsync'd
  // whole-store write on the event loop — it marks dirty and rides game.js's existing 2s
  // scheduleSave() coalescer. persistence.exportAll() reads characters.json off the volume, so
  // wait out that debounce before asserting on the export's contents. This sleep is itself part
  // of the regression: on the unpatched server the file was already there, synchronously, at a
  // measured ~11ms of blocked event loop per save request.
  await sleep(2400);
  ok((await httpReq(main.port, '/admin/export')).status === 403, 'admin export refuses a missing token');
  ok((await httpReq(main.port, '/admin/export', { authorization: 'Bearer nope' })).status === 403, 'admin export refuses a wrong token');
  ok((await httpReq(main.port, `/admin/export?token=${ADMIN_TOKEN}`)).status === 403, 'admin export ignores the old ?token= query form (A2)');
  const exp = await httpReq(main.port, '/admin/export', { authorization: `Bearer ${ADMIN_TOKEN}` });
  let expJson = null; try { expJson = JSON.parse(exp.body); } catch { /* stays null */ }
  ok(exp.status === 200 && expJson && 'characters' in expJson && 'devs' in expJson && 'levels' in expJson,
    'admin export returns characters+devs+levels JSON with the right Bearer token');
  const firstChar = expJson && Array.isArray(expJson.characters) ? expJson.characters[0] : null;
  ok(firstChar && !('resumeHash' in firstChar), 'export strips resumeHash from character records (A2/H1)');
  ok(firstChar && 'passHash' in firstChar && 'salt' in firstChar, 'export keeps passHash + salt for restore continuity');

  // --- PERF-1: conditional requests + compression on the static surface -----------------------
  // Before this, EVERY asset was served `Cache-Control: no-cache` with NO validator — no ETag, no
  // Last-Modified — so a revalidation could only ever be answered with a full 200 and there was no
  // 304 path at all. public/js/title.js alone fires ~18 requests at module top level on every page
  // load, so a newsletter's 2,000 clicks meant ~2.6 GB of egress out of the process running the
  // game tick. These checks lock the fix AND the three things it must not break: the per-response
  // CSP nonce, the /vendor + /fonts lifetimes, and byte-exact bodies.
  {
    const ident = await httpRaw(main.port, '/js/main.js');
    ok(ident.status === 200 && !!ident.headers.etag, 'PERF-1: a static asset now carries an ETag (there was no validator at all before)');
    ok((ident.headers['cache-control'] || '').includes('no-cache'), 'PERF-1: …while KEEPING no-cache, so a deploy still lands on a plain refresh');
    ok(!ident.headers['content-encoding'], 'PERF-1: a client that sent no Accept-Encoding gets an identity body');

    // (1) the 304 path
    const cond = await httpRaw(main.port, '/js/main.js', { 'if-none-match': ident.headers.etag });
    ok(cond.status === 304 && cond.body.length === 0, `PERF-1: a conditional request returns 304 with no body (got ${cond.status}, ${cond.body.length}B)`);
    ok(!!cond.headers['content-security-policy'] && cond.headers['x-content-type-options'] === 'nosniff',
      'PERF-1: the 304 still carries the SECURITY_HEADERS — a revalidation is not a hole in the CSP posture');
    const stale = await httpRaw(main.port, '/js/main.js', { 'if-none-match': 'W/"not-the-etag"' });
    ok(stale.status === 200 && stale.body.length === ident.body.length, 'PERF-1: a STALE validator still gets the full 200 (no false 304)');

    // (2) compression: both codings must decompress to exactly the identity bytes
    const br = await httpRaw(main.port, '/js/main.js', { 'accept-encoding': 'br' });
    ok(br.headers['content-encoding'] === 'br' && br.body.length < ident.body.length,
      `PERF-1: brotli is negotiated and smaller (${ident.body.length}B -> ${br.body.length}B)`);
    ok(zlib.brotliDecompressSync(br.body).equals(ident.body), 'PERF-1: the brotli body decompresses to the IDENTICAL bytes');
    const gz = await httpRaw(main.port, '/js/main.js', { 'accept-encoding': 'gzip' });
    ok(gz.headers['content-encoding'] === 'gzip' && zlib.gunzipSync(gz.body).equals(ident.body),
      'PERF-1: the gzip body decompresses to the IDENTICAL bytes');
    ok((br.headers.vary || '').includes('Accept-Encoding'), 'PERF-1: compressed responses Vary on Accept-Encoding (a shared cache can never cross the wires)');
    const refused = await httpRaw(main.port, '/js/main.js', { 'accept-encoding': 'gzip;q=0, br;q=0' });
    ok(!refused.headers['content-encoding'], 'PERF-1: a client that refuses both codings (q=0) still gets identity');

    // (3) only appropriate types — an already-compressed container must never be double-compressed
    const png = await httpRaw(main.port, '/icons/icon-192.png', { 'accept-encoding': 'gzip, br' });
    ok(png.status === 200 && !png.headers['content-encoding'], 'PERF-1: a PNG is NOT compressed (already-compressed container)');
    const font = await httpRaw(main.port, '/fonts/fredoka.woff2', { 'accept-encoding': 'gzip, br' });
    ok(font.status === 200 && !font.headers['content-encoding'], 'PERF-1: a woff2 is NOT compressed');
    const css = await httpRaw(main.port, '/shared/levels/drey.json', { 'accept-encoding': 'gzip, br' });
    ok(css.status === 200 && css.headers['content-encoding'] === 'br', 'PERF-1: a level JSON IS compressed (text-ish type)');

    // (4) /vendor/ + /fonts/ keep their long cache lifetimes AND gain a validator
    const three = await httpRaw(main.port, '/vendor/three/three.module.js', { 'accept-encoding': 'br' });
    ok(/max-age=86400/.test(three.headers['cache-control'] || ''), 'PERF-1: /vendor/ keeps its long-lived cache-control');
    ok(/max-age=86400/.test(font.headers['cache-control'] || ''), 'PERF-1: /fonts/ keeps its long-lived cache-control');
    ok(!!three.headers.etag && (await httpRaw(main.port, '/vendor/three/three.module.js', { 'if-none-match': three.headers.etag })).status === 304,
      'PERF-1: …and now also 304s once that max-age expires');
  }

  // --- SEC-XSS × PERF-1: the HTML document must NOT get a validator ---------------------------
  // index.html carries a fresh single-use CSP nonce in BOTH the header and the inline <script>
  // tags. A cached or revalidated body would outlive its nonce, and the page would silently stop
  // executing. So the document is the ONE thing deliberately excluded from ETag/304/body-caching.
  {
    const nonceOf = (r) => ((r.headers['content-security-policy'] || '').match(/'nonce-([A-Za-z0-9+/=]+)'/) || [])[1];
    const p1 = await httpRaw(main.port, '/');
    const p2 = await httpRaw(main.port, '/');
    ok(!!nonceOf(p1) && nonceOf(p1) !== nonceOf(p2), 'SEC-XSS: each HTML response still gets a FRESH per-response nonce');
    ok(p1.body.toString().includes(`nonce="${nonceOf(p1)}"`) && !p1.body.toString().includes(`nonce="${nonceOf(p2)}"`),
      'SEC-XSS: the body carries only its OWN nonce (header and body can never drift apart)');
    ok(!p1.headers.etag && !p1.headers['last-modified'], 'SEC-XSS × PERF-1: the HTML document carries NO ETag/Last-Modified — it must never be revalidated');
    ok((p1.headers['cache-control'] || '').includes('no-cache'), 'SEC-XSS: the document stays no-cache');
    const forced = await httpRaw(main.port, '/', { 'if-none-match': '*' });
    ok(forced.status === 200, 'SEC-XSS: even If-None-Match:* cannot make the document 304 (a nonce\'d body is never served from cache)');
    // …and it IS still compressed, since compression is per-response and caches nothing.
    const zHtml = await httpRaw(main.port, '/', { 'accept-encoding': 'br' });
    const zBody = zlib.brotliDecompressSync(zHtml.body).toString();
    ok(zHtml.headers['content-encoding'] === 'br' && zBody.includes(`nonce="${nonceOf(zHtml)}"`),
      'SEC-XSS × PERF-1: the compressed document decompresses to a body carrying THAT response\'s nonce');
  }

  // --- PERF-2: the three custom-content stores are memoized + conditional ----------------------
  // These ran a full JSON.stringify(store) on every unauthenticated request. Over HTTP the memo is
  // observable as a STABLE ETag across requests (a fresh stringify + hash of the same store would
  // still match, so the identity proof lives in test/palette.js|assets.js|items-store.js).
  for (const p of ['/shared/materials-custom.json', '/shared/assets-custom.json', '/shared/items-custom.json']) {
    const a = await httpRaw(main.port, p);
    const b = await httpRaw(main.port, p);
    ok(a.status === 200 && !!a.headers.etag && a.headers.etag === b.headers.etag, `PERF-2: ${p} carries a stable ETag across requests`);
    ok((await httpRaw(main.port, p, { 'if-none-match': a.headers.etag })).status === 304, `PERF-2: …and a repeat visitor 304s it away`);
  }
  ok((await httpRaw(main.port, '/shared/levels/index.json', { 'if-none-match': (await httpRaw(main.port, '/shared/levels/index.json')).headers.etag })).status === 304,
    'PERF-1: the level index (title.js\'s first request, which gates ~13 more) is conditional too');

  // B6/M10: /healthz and /admin/* used to answer with no security headers at all.
  const forbidden = await httpRaw(main.port, '/admin/export');
  ok(forbidden.status === 403 && forbidden.headers['x-content-type-options'] === 'nosniff', 'B6/M10: an /admin/* refusal now carries the SECURITY_HEADERS too');
  const hzRaw = await httpRaw(main.port, '/healthz');
  ok(hzRaw.headers['x-content-type-options'] === 'nosniff', 'B6/M10: /healthz now carries the SECURITY_HEADERS too');
  // CORS: sqwirld.com reads `players` from a browser to render its live count, so /healthz — and
  // ONLY /healthz — answers with a wildcard ACAO. The second assertion is the important one: it
  // fails loudly if that header is ever hoisted onto SECURITY_HEADERS and applied site-wide.
  ok(hzRaw.headers['access-control-allow-origin'] === '*',
    'CORS: /healthz is readable cross-origin so the marketing site can show a live player count');
  ok(!(await httpRaw(main.port, '/index.html')).headers['access-control-allow-origin']
    && !forbidden.headers['access-control-allow-origin'],
    'CORS: …and no other route leaks one — the wildcard is scoped to /healthz alone');

  // --- O4: /healthz surfaces the things that will actually break ------------------------------
  let hz2 = null; try { hz2 = JSON.parse(hzRaw.body.toString()); } catch { /* stays null */ }
  ok(hz2 && typeof hz2.characterCount === 'number' && hz2.characterCount > 0,
    `O4: /healthz reports characterCount (the number that drives the whole save cost) — got ${hz2 && hz2.characterCount}`);
  ok(hz2 && typeof hz2.rssMb === 'number' && hz2.rssMb > 0, `O4: /healthz reports process RSS in MB — got ${hz2 && hz2.rssMb}`);
  ok(hz2 && (hz2.disk === null || (typeof hz2.disk.freeMb === 'number' && typeof hz2.disk.pctFree === 'number')),
    `O4: /healthz reports volume free space (statfs, no dependency) — got ${JSON.stringify(hz2 && hz2.disk)}`);
  ok(hz2 && hz2.ok === true && typeof hz2.players === 'number' && hz2.tick, 'O4: …without dropping any pre-existing /healthz field');

  // --- PERF-2: the per-IP limiter must be INVISIBLE to a legitimate visitor --------------------
  // A cold page load is ~37 requests. On this server (no CAP_LOOPBACK) loopback is cap-exempt, the
  // same policy every other per-IP cap uses — so local dev and the rest of this suite can never
  // throttle themselves, and a TRUST_PROXY misconfig can't lock the player base out (AD-1).
  {
    const burst = [];
    for (let i = 0; i < 80; i++) burst.push((await httpRaw(main.port, '/js/escape.js')).status);
    ok(!burst.includes(429), `PERF-2: 80 rapid requests from a cap-exempt (loopback) address are never throttled (saw ${burst.filter((s) => s === 429).length} × 429)`);
  }

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(main.err), `no server-side crash/errors logged${main.err ? ` (saw: ${main.err.slice(0, 80)})` : ''}`);

  // --- PERF-2: the global per-IP HTTP bucket, with loopback forced INTO the caps ---------------
  // Everything except /admin/* was unbounded, including the routes that do real per-request work.
  // CAP_LOOPBACK=1 makes the loopback address subject to the caps (the same switch A1/A6 use), and
  // a small HTTP_MAX_PER_MIN drives the refusal without sleeping a real 60s window.
  const rate = await startServer({ CAP_LOOPBACK: '1', HTTP_MAX_PER_MIN: '60' });
  servers.push(rate);
  if (await waitReady(rate.port, rate)) {
    // A generous page load's worth of requests must pass untouched…
    const pageLoad = [];
    for (let i = 0; i < 40; i++) pageLoad.push((await httpRaw(rate.port, '/js/escape.js')).status);
    ok(!pageLoad.includes(429), `PERF-2: a normal page load (40 requests, limit 60/min) is never throttled (saw ${pageLoad.filter((s) => s === 429).length} × 429)`);
    // …and a flood past the limit is bounded.
    const flood = [];
    for (let i = 0; i < 60; i++) flood.push(await httpRaw(rate.port, '/js/escape.js'));
    const blocked = flood.filter((r) => r.status === 429);
    ok(blocked.length > 0, `PERF-2: a flood past the per-IP limit is refused with 429 (${blocked.length}/60 blocked)`);
    ok(blocked[0] && blocked[0].headers['retry-after'] === '60', 'PERF-2: the 429 tells the client when to come back (Retry-After)');
    ok(blocked[0] && blocked[0].headers['x-content-type-options'] === 'nosniff', 'PERF-2: the 429 carries the SECURITY_HEADERS');
    // The limiter is in front of EVERYTHING, including the free-work routes it exists to protect.
    ok((await httpRaw(rate.port, '/shared/items-custom.json')).status === 429, 'PERF-2: the custom-store JSON routes sit BEHIND the limiter (the CPU-amplification surface)');
    ok((await httpRaw(rate.port, '/shared/levels/drey.json')).status === 429, 'PERF-2: …as does the per-request level read (the disk-I/O surface)');
    ok(!/unhandledRejection|TypeError|ReferenceError/.test(rate.err), `PERF-2: no server error under the flood${rate.err ? ` (saw: ${rate.err.slice(0, 80)})` : ''}`);
  } else {
    ok(false, 'PERF-2 rate-limit server booted');
  }

  // --- A1/H2b: per-IP join churn window (loopback forced on) ---
  const churn = await startServer({ CAP_LOOPBACK: '1', JOIN_ATTEMPTS_PER_IP_MIN: '6' });
  servers.push(churn);
  if (await waitReady(churn.port, churn)) {
    await session(churn.port, 'Churny', 'rightpass', []); // create the account we'll fail-login against
    // 3 fresh sockets × 3 bad joins = 9 attempts; every socket resets the per-socket counter,
    // so anything caught past the 6th proves the per-IP window did it.
    const churnReplies = await churnJoins(churn.port, 'Churny', 'WRONGPASS', 3, 3);
    const churnThrottled = churnReplies.filter((m) => m.t === 'joinfail' && /Too many attempts/.test(m.reason || ''));
    ok(churnThrottled.length >= 1,
      `per-IP join window (H2b) catches socket-churn — throttled ${churnThrottled.length} of ${churnReplies.length} across fresh sockets`);
  } else {
    ok(false, 'H2b churn server booted');
  }

  // --- A1/H5: per-IP new-account cap (loopback forced on, generous per-IP join window) ---
  const acct = await startServer({ CAP_LOOPBACK: '1', NEW_ACCTS_PER_HOUR: '3', JOIN_ATTEMPTS_PER_IP_MIN: '1000' });
  servers.push(acct);
  if (await waitReady(acct.port, acct)) {
    const a1 = await session(acct.port, 'CapOne', 'pw123456', []);
    const a2 = await session(acct.port, 'CapTwo', 'pw123456', []);
    const a3 = await session(acct.port, 'CapThree', 'pw123456', []);
    const a4 = await session(acct.port, 'CapFour', 'pw123456', []);
    ok(has(a1, 'welcome') && has(a2, 'welcome') && has(a3, 'welcome'), 'first 3 new accounts from one IP are allowed (H5 cap = 3)');
    ok(has(a4, 'joinfail') && /Too many new sqwirls/.test((a4.find((m) => m.t === 'joinfail') || {}).reason || ''),
      'the 4th new account from the same IP is refused (H5)');
  } else {
    ok(false, 'H5 account-cap server booted');
  }

  // --- A6: global capacity cap / load shedding (MAX_PLAYERS=2) ---
  const capsrv = await startServer({ MAX_PLAYERS: '2' });
  servers.push(capsrv);
  if (await waitReady(capsrv.port, capsrv)) {
    const h1 = holdSession(capsrv.port, 'CapPlayerA', 'pw123456');
    const h2 = holdSession(capsrv.port, 'CapPlayerB', 'pw123456');
    const r1 = await h1.ready; const r2 = await h2.ready;
    ok(r1.t === 'welcome' && r2.t === 'welcome', 'A6: two players fill a MAX_PLAYERS=2 world');
    const h3 = holdSession(capsrv.port, 'CapPlayerC', 'pw123456');
    const r3 = await h3.ready;
    ok(r3.t === 'joinfail' && /world is full/i.test(r3.reason || ''), 'A6: the 3rd join is refused with a world-full message');
    h3.close();
    h1.close(); // free a slot
    await new Promise((r) => setTimeout(r, 400)); // let the server process the close (leaveWorld)
    const h4 = holdSession(capsrv.port, 'CapPlayerD', 'pw123456');
    const r4 = await h4.ready;
    ok(r4.t === 'welcome', 'A6: a fresh join succeeds after a player disconnects (slot recovered)');
    h2.close(); h4.close();
  } else {
    ok(false, 'A6 capacity server booted');
  }

  // --- A7: moderation kit e2e (owner /ban + mute filter through the real broadcast) ---
  const modsrv = await startServer({ OWNER_NAMES: 'BossSquirrel' });
  servers.push(modsrv);
  if (await waitReady(modsrv.port, modsrv)) {
    const boss = holdSession(modsrv.port, 'BossSquirrel', 'pw123456');
    ok((await boss.ready).t === 'welcome', 'A7: the owner session joins');

    // (1) mute filters the broadcast — BEFORE any IP ban poisons the shared loopback address.
    const quiet = holdSession(modsrv.port, 'Quietfan', 'pw123456');
    const loud = holdSession(modsrv.port, 'Loudmouth', 'pw123456');
    const listener = holdSession(modsrv.port, 'Listener', 'pw123456');
    await Promise.all([quiet.ready, loud.ready, listener.ready]);
    quiet.send({ t: 'chat', text: '/mute Loudmouth' });
    await sleep(150);
    loud.send({ t: 'chat', text: 'hello everyone' });
    await sleep(300);
    const gotChat = (s) => s.seen.some((m) => m.t === 'chat' && m.text === 'hello everyone' && m.name === 'Loudmouth');
    ok(gotChat(listener), 'A7: a normal chat reaches a bystander');
    ok(!gotChat(quiet), 'A7: mute filters the sender out of the muter\'s broadcast (real server)');
    quiet.close(); loud.close(); listener.close();

    // (2) name-ban of an OFFLINE target (no IP banned) → the name is refused at join.
    boss.send({ t: 'chat', text: '/ban GhostName' });
    await sleep(200);
    const ghost = await session(modsrv.port, 'GhostName', 'pw123456', []);
    ok(has(ghost, 'joinfail') && !has(ghost, 'welcome'), 'A7: a banned name is refused at join');

    // (3) online /ban boots the target with close code 4008 — LAST, since it also bans the
    // shared loopback IP (which would then 4003 every later connection on this single host).
    const victim = holdSession(modsrv.port, 'BadActor', 'pw123456');
    await victim.ready;
    await sleep(700); // clear the boss's 600ms chat cooldown left by the /ban GhostName above
    boss.send({ t: 'chat', text: '/ban BadActor' });
    const code = await Promise.race([victim.closed, sleep(2500).then(() => -1)]);
    ok(code === 4008, `A7: an owner /ban boots the online target with close code 4008 (got ${code})`);
    boss.close();
  } else {
    ok(false, 'A7 moderation server booted');
  }

  // --- WP-7 passphrase reset: the full wire drill through the REAL index.js router — owner issues
  //     a code, a locked-out player redeems it pre-auth, the old passphrase dies + the new works, a
  //     live session is booted with the reset-specific close code 4010, and the code is single-use.
  //     HZ-A: neither the code nor either passphrase may appear in the server's own stdout/stderr —
  //     the only place the plaintext code is ever visible is the one-time owner-toast (over WS). ---
  const rst = await startServer({ OWNER_NAMES: 'ResetBoss' });
  servers.push(rst);
  if (await waitReady(rst.port, rst)) {
    const OLD_PASS = 'oldpass-secret-1';
    const NEW_PASS = 'newpass-secret-2';
    // A pre-auth socket that sends ONE resetpass and resolves on resetok/resetfail (never joins).
    const resetAttempt = (name, rcode, newPass) => new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${rst.port}`);
      const seen = [];
      ws.on('open', () => ws.send(JSON.stringify({ t: 'resetpass', name, code: rcode, newPass })));
      ws.on('message', (d) => { const m = JSON.parse(d.toString()); seen.push(m); if (m.t === 'resetok' || m.t === 'resetfail') setTimeout(() => { ws.close(); resolve(seen); }, 80); });
      ws.on('error', () => resolve(seen));
    });

    // Create the locked-out account under the old passphrase, then disconnect.
    await session(rst.port, 'Lostnut', OLD_PASS, []);
    // Owner logs in and issues a reset code for Lostnut; the code is visible ONLY in the toast.
    const boss = holdSession(rst.port, 'ResetBoss', 'pw123456');
    await boss.ready;
    boss.send({ t: 'chat', text: '/resetpass Lostnut' });
    await sleep(300);
    const toast = boss.seen.find((m) => m.t === 'toast' && /Reset code for "Lostnut"/.test(m.msg || ''));
    const rcode = toast && (toast.msg.match(/"Lostnut": ([0-9A-F]{6}) /) || [])[1];
    ok(!!rcode, 'WP-7: the owner receives a reset-code toast carrying a 6-char code');

    // A live session of Lostnut on the OLD passphrase must be evicted when the reset completes.
    const live = holdSession(rst.port, 'Lostnut', OLD_PASS);
    await live.ready;

    const okReply = await resetAttempt('Lostnut', rcode, NEW_PASS);
    ok(has(okReply, 'resetok') && !has(okReply, 'resetfail'), 'WP-7: a valid code resets the passphrase (resetok, no auto-join)');
    // HZ-D: the live session is booted with the reset-specific close code 4010 (NOT 4008/4001).
    const lc = await Promise.race([live.closed, sleep(2500).then(() => -1)]);
    ok(lc === 4010, `WP-7/HZ-D: the live session is kicked with close code 4010 (got ${lc})`);

    // The OLD passphrase no longer logs in; the NEW one does.
    const oldTry = await session(rst.port, 'Lostnut', OLD_PASS, []);
    ok(has(oldTry, 'joinfail') && !has(oldTry, 'welcome'), 'WP-7: the OLD passphrase no longer authenticates');
    const newTry = await session(rst.port, 'Lostnut', NEW_PASS, []);
    ok(has(newTry, 'welcome'), 'WP-7: the NEW passphrase logs in');

    // Single-use: replaying the same code fails, with the flat generic reason (no oracle).
    const replay = await resetAttempt('Lostnut', rcode, 'thirdpass-secret-3');
    const rf = replay.find((m) => m.t === 'resetfail');
    ok(!!rf && !has(replay, 'resetok'), 'WP-7: the code is single-use (replay rejected)');
    // The contract under test is the FLATNESS (one reason for name-miss / code-miss / expiry alike),
    // not the exact wording. The copy pass reworded index.js's flat string from "Invalid or expired
    // reset code." to "That reset code isn't valid or has expired — ask the owner for a new one."
    // so the worst-moment message also says what to do next. Kept apostrophe-free so a straight-vs-
    // curly quote swap can never silently un-match this.
    ok(rf && /valid or has expired/i.test(rf.reason || ''), 'WP-7: a failed reset returns the flat generic reason');

    boss.close(); live.close();
    await sleep(200);

    // HZ-A: the code and BOTH passphrases must appear NOWHERE in the server's own logs.
    const logs = rst.out + rst.err;
    ok(!logs.includes(rcode), 'WP-7/HZ-A: the reset code never appears in the server log');
    ok(!logs.includes(OLD_PASS) && !logs.includes(NEW_PASS), 'WP-7/HZ-A: neither passphrase appears in the server log');
    ok(/\[reset\] ResetBoss issued a reset code for "Lostnut"/.test(logs), 'WP-7/HZ-A: the issuance audit line is present (without the code)');
    ok(/\[reset\] "Lostnut" completed a passphrase reset/.test(logs), 'WP-7/HZ-A: the completion audit line is present (without the passphrase)');
  } else {
    ok(false, 'WP-7 reset server booted');
  }

  // --- SEC-4: the per-ACCOUNT failed-login window, proven across DISTINCT source IPs. Every other
  //     throttle is keyed on the socket or the address, and neither is scarce to an attacker with a
  //     proxy pool — names are public (the leaderboard prints them), so one known name could absorb
  //     ~6000 guesses/minute. TRUST_PROXY=1 lets each socket present its own X-Forwarded-For, which
  //     is a real IP rotation as far as every pre-existing throttle is concerned. ---
  const acctThrottle = await startServer({ TRUST_PROXY: '1', LOGIN_FAILS_MAX: '4' });
  servers.push(acctThrottle);
  if (await waitReady(acctThrottle.port, acctThrottle)) {
    const PORT = acctThrottle.port;
    // One join attempt on a fresh socket presenting `ip` as the proxy-appended XFF entry.
    const joinFrom = (ip, name, pass) => new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { headers: { 'x-forwarded-for': ip } });
      const seen = [];
      ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        seen.push(m);
        if (m.t === 'welcome' || m.t === 'joinfail') setTimeout(() => { ws.close(); resolve(m); }, 60);
      });
      ws.on('error', () => resolve({ t: 'error' }));
    });

    const GOOD = 'targetpass-1';
    ok((await joinFrom('198.51.100.1', 'Targetnut', GOOD)).t === 'welcome', 'SEC-4 setup: the target account exists and logs in');
    // 4 wrong guesses, each from its OWN address — no per-socket window (one attempt per socket)
    // and no per-IP window (a new address every time) can see this pattern at all.
    const guesses = [];
    for (let i = 0; i < 4; i++) guesses.push(await joinFrom(`203.0.113.${10 + i}`, 'Targetnut', `WRONGPASS${i}`));
    ok(guesses.every((m) => m.t === 'joinfail'), 'SEC-4: four wrong guesses from four different IPs are all refused');
    ok(!guesses.some((m) => /Too many attempts/.test(m.reason || '')), 'SEC-4: …and none of them tripped a per-socket or per-IP window (nothing else was watching)');
    // The window has now tripped. The proof is behavioural: even the CORRECT passphrase, from a
    // fifth untouched address, is refused — the server is remembering the ACCOUNT.
    const afterTrip = await joinFrom('203.0.113.99', 'Targetnut', GOOD);
    ok(afterTrip.t === 'joinfail', 'SEC-4: past the limit, even the RIGHT passphrase from a fresh IP is refused');
    ok(afterTrip.reason === guesses[0].reason, 'SEC-4: the lockout reuses the flat auth-failure copy — tripping it tells the attacker nothing');
    // …and it is keyed on the NAME, not global: an untouched account still logs in normally.
    ok((await joinFrom('203.0.113.150', 'Bystandernut', 'bystanderpass')).t === 'welcome', 'SEC-4: a different account is unaffected (the window is per-account, not global)');
    await sleep(150);
    ok(/\[abuse\] per-account login throttle tripped for "targetnut"/.test(acctThrottle.out + acctThrottle.err),
      'SEC-4: the trip is logged once with the existing [abuse] prefix');
  } else {
    ok(false, 'SEC-4 account-throttle server booted');
  }

  // --- SEC-5 + SEC-6 on the wire: the login surface must not answer "does this account exist?",
  //     and a name must not be registrable in a form that RENDERS as somebody else's. ---
  const enumsrv = await startServer();
  servers.push(enumsrv);
  if (await waitReady(enumsrv.port, enumsrv)) {
    ok(has(await session(enumsrv.port, 'Realnut', 'realpass-11', []), 'welcome'), 'SEC-5 setup: a known account exists');
    // A 5-char passphrase: pre-fix the taken name went to scrypt and came back "…that passphrase is
    // wrong" while the free one was refused outright with "8+ characters" — a free, side-effect-free
    // existence oracle, and names are public.
    const taken = await session(enumsrv.port, 'Realnut', 'abcde', []);
    const free = await session(enumsrv.port, 'Unknownnut', 'abcde', []);
    const reasonOf = (s) => (s.find((m) => m.t === 'joinfail') || {}).reason;
    ok(!has(taken, 'welcome') && !has(free, 'welcome'), 'SEC-5: a 5-char passphrase is refused for both names');
    ok(reasonOf(taken) && reasonOf(taken) === reasonOf(free), 'SEC-5: a taken and a free name give the IDENTICAL response to a 5-char passphrase');
    // …and the refused attempt still created nothing, so the probe leaves no trace to read later.
    ok(has(await session(enumsrv.port, 'Unknownnut', 'brandnewpass-1', []), 'welcome'), 'SEC-5: the refused short passphrase created no account (the name is still free)');

    // SEC-6: "Sqwirl  One" (two spaces) used to survive trim() intact and register as a SECOND,
    // distinct account that HTML then rendered pixel-identically to "Sqwirl One".
    ok(has(await session(enumsrv.port, 'Sqwirl One', 'sqwirlpass-1', []), 'welcome'), 'SEC-6 setup: the real account exists');
    const dbl = await session(enumsrv.port, 'Sqwirl  One', 'sqwirlpass-1', []);
    const welcome = dbl.find((m) => m.t === 'welcome');
    ok(!!welcome, 'SEC-6: the double-spaced form normalizes and logs into the SAME account');
    ok(welcome && welcome.you && welcome.you.name === 'Sqwirl One', `SEC-6: …under the single-spaced name (got ${welcome && welcome.you && welcome.you.name})`);
    // A punctuation look-alike is refused as a NEW registration.
    const lookalike = await session(enumsrv.port, 'Sqwirl-One', 'lookalikepass-1', []);
    ok(has(lookalike, 'joinfail') && /too close to another/i.test(reasonOf(lookalike) || ''), 'SEC-6: a punctuation look-alike of an existing name is refused at registration');
  } else {
    ok(false, 'SEC-5/6 enumeration server booted');
  }

  const escsrv = await startServer({ OWNER_NAMES: 'Envboss' });
  servers.push(escsrv);
  if (await waitReady(escsrv.port, escsrv)) {
    const boss = holdSession(escsrv.port, 'Envboss', 'envbosspass-1');
    const bossWelcome = await boss.ready;
    ok(bossWelcome.t === 'welcome' && bossWelcome.editor && bossWelcome.editor.canGrant === true, 'SEC-2: the env owner is a grant-owner');
    // The owner grants the world's FIRST dev.
    boss.send({ t: 'grantdev', name: 'Helper' });
    await sleep(250);
    const helper = holdSession(escsrv.port, 'Helper', 'helperpass-1');
    const helperWelcome = await helper.ready;
    ok(helperWelcome.t === 'welcome' && helperWelcome.editor && helperWelcome.editor.owner === true, 'SEC-2: the granted dev does get editor access');
    ok(helperWelcome.editor.canGrant === false, 'SEC-2: the FIRST granted dev on an env-owner world is NOT a grant-owner (was devs.json[0] pre-fix)');

    helper.send({ t: 'grantdev', name: 'Interloper' });
    await sleep(250);
    const interloper = await session(escsrv.port, 'Interloper', 'interloperpass-1', []);
    const iw = interloper.find((m) => m.t === 'welcome');
    ok(iw && iw.editor && iw.editor.owner === false, 'SEC-2: the granted dev cannot grant editor access to anyone else');

    // SEC-1: …cannot mint a reset code for the owner's account.
    helper.send({ t: 'chat', text: '/resetpass Envboss' });
    await sleep(400);
    ok(!helper.seen.some((m) => m.t === 'toast' && /Reset code for/i.test(m.msg || '')), 'SEC-1: a granted dev CANNOT /resetpass an owner (no code comes back)');
    ok(helper.seen.some((m) => m.t === 'toast' && /only the world owner/i.test(m.msg || '')), 'SEC-1: …and is told the gate is owner-only');
    // The owner's passphrase still works, i.e. nothing was rewritten behind the scenes.
    ok(has(await session(escsrv.port, 'Envboss', 'envbosspass-1', []), 'welcome'), 'SEC-1: the owner’s passphrase is unchanged');

    // SEC-3: …and cannot ban the owner. Pre-fix this persisted to bans.json and the join-time ban
    // check runs before everything else, so the owner could never log back in.
    await sleep(700); // clear the 600ms chat cooldown left by the /resetpass above
    helper.send({ t: 'chat', text: '/ban Envboss' });
    await sleep(400);
    ok(boss.seen.every((m) => m.t !== 'close'), 'SEC-3: the owner session is still up after a dev’s /ban attempt');
    ok(has(await session(escsrv.port, 'Envboss', 'envbosspass-1', []), 'welcome'), 'SEC-3: a granted dev CANNOT /ban an owner — the owner still joins');
    boss.close(); helper.close();
    await sleep(150);
  } else {
    ok(false, 'SEC-1/2/3 escalation server booted');
  }

  // --- #18 emotes: the full wire path through index.js's chat route — a picker/typed /dance rides
  //     the SAME {t:'chat'} message as any command, so it inherits the 600ms chat throttle. Two live
  //     sessions: the emoter fires, the watcher hears the broadcast; a burst proves the throttle. ---
  const emo = await startServer();
  servers.push(emo);
  if (await waitReady(emo.port, emo)) {
    const dancer = holdSession(emo.port, 'Dancer', 'pw123456');
    const watcher = holdSession(emo.port, 'Bystander', 'pw123456');
    await Promise.all([dancer.ready, watcher.ready]);
    const emoteEvs = (s, kind) => s.seen.filter((m) => m.t === 'ev' && m.k === 'emote' && (kind === undefined || m.emote === kind));

    // (1) a /dance sent over the real chat route reaches a nearby watcher as an emote ev
    dancer.send({ t: 'chat', text: '/dance' });
    await sleep(250);
    ok(emoteEvs(watcher, 'dance').length === 1, '#18: a /dance over the wire broadcasts an emote ev to a nearby watcher');
    ok(!watcher.seen.some((m) => m.t === 'chat' && /dance/.test(m.text || '')), '#18: the /dance command is consumed, never shouted as chat text');

    // (2) spam throttle: a second emote inside the 600ms chat window is dropped (emotes ride the chat rate limit)
    dancer.send({ t: 'chat', text: '/wave' }); // immediate — inside the 600ms window from the /dance above
    await sleep(250);
    ok(emoteEvs(watcher, 'wave').length === 0, '#18: a second emote inside the 600ms chat window is throttled (rides the chat rate limit)');
    await sleep(500); // clear the window
    dancer.send({ t: 'chat', text: '/wave' });
    await sleep(250);
    ok(emoteEvs(watcher, 'wave').length === 1, '#18: once the chat window clears, the next emote goes through');

    // (3) sit persists then clears on movement — the watcher sees both the sit and its emote:null clear
    await sleep(650);
    dancer.send({ t: 'chat', text: '/sit' });
    await sleep(250);
    ok(emoteEvs(watcher, 'sit').length === 1, '#18: /sit broadcasts a sit emote');
    dancer.send({ t: 'm', d: [5, 5, 0, 1, 0] }); // a real move → server clears the sit
    await sleep(250);
    ok(watcher.seen.some((m) => m.t === 'ev' && m.k === 'emote' && m.emote === null), '#18: moving clears the sit and broadcasts an emote:null so remotes drop the pose');

    // (4) EMOTES 2.0 — the new commands ride the SAME index.js chat route. A /idle from a just-joined
    //     (non-idle: its lastMoveAt is fresh from the join) session is server-REJECTED, so no emote
    //     broadcast reaches the watcher — the anti-strobe gate, proven end-to-end over the wire.
    await sleep(650);
    watcher.seen.length = 0;
    dancer.send({ t: 'chat', text: '/idle' });
    await sleep(250);
    ok(emoteEvs(watcher).length === 0, 'EMOTES2: /idle from a non-idle client is server-rejected over the wire (anti-strobe)');
    ok(!watcher.seen.some((m) => m.t === 'chat' && /idle/.test(m.text || '')), 'EMOTES2: /idle is consumed, never shouted as chat');

    // (5) /dance CYCLES across invocations (server-owned index): two spaced sends land two DIFFERENT
    //     dance kinds on the watcher — the wire path + the cycle counter proven together.
    await sleep(650);
    watcher.seen.length = 0;
    dancer.send({ t: 'chat', text: '/dance' });
    await sleep(650);
    dancer.send({ t: 'chat', text: '/dance' });
    await sleep(250);
    const dk = emoteEvs(watcher).filter((m) => /^dance/.test(m.emote || '')).map((m) => m.emote);
    ok(dk.length === 2 && dk[0] !== dk[1], `EMOTES2: /dance cycles to a different move each invocation over the wire (saw ${dk.join('→') || 'none'})`);

    ok(!/unhandledRejection|TypeError|ReferenceError/.test(emo.err), `#18: no server-side crash during emotes${emo.err ? ` (saw: ${emo.err.slice(0, 80)})` : ''}`);
    dancer.close(); watcher.close();
  } else {
    ok(false, '#18 emote server booted');
  }

  // --- W9 smooth deploys (Tier 1): SIGTERM graceful drain. Boot a real server, join a player, send
  //     SIGTERM (Railway's redeploy signal), and assert the full sequence — the {t:'ev',k:'serverdown'}
  //     heads-up notice, the socket closed with the redeploy code 4100 (distinct from 4001/4003/4008/
  //     4010/4029), the character flushed to characters.json, and a clean exit(0) inside the grace
  //     window. This exercises the index.js SIGTERM handler flows.js/other tests can't reach. ---
  // SKIP on Windows: it cannot deliver a catchable SIGTERM (child.kill() ends the process at once, so the
  // handler under test never runs). The drain is a POSIX signal behaviour and cannot exist there.
  const deploy = process.platform === 'win32' ? null : await startServer();
  if (!deploy) {
    console.log('  - SKIP: W9 SIGTERM graceful drain (Windows has no catchable SIGTERM)');
  } else if (servers.push(deploy), await waitReady(deploy.port, deploy)) {
    let exitCode = 'pending'; let exitSignal = null;
    deploy.srv.on('exit', (c, s) => { exitCode = c; exitSignal = s; });

    const player = holdSession(deploy.port, 'DeployNut', 'pw123456');
    ok((await player.ready).t === 'welcome', 'W9: a player joins the soon-to-redeploy server');
    await sleep(200); // let the join settle so there's real character state to flush

    deploy.srv.kill('SIGTERM'); // Railway's deploy signal

    const code = await Promise.race([player.closed, sleep(3000).then(() => -1)]);
    ok(code === 4100, `W9: the live socket is closed with the redeploy code 4100 on SIGTERM (got ${code})`);
    ok(player.seen.some((m) => m.t === 'ev' && m.k === 'serverdown'),
      'W9: the client receives the {t:ev,k:serverdown} notice before its socket closes');

    // The process must exit cleanly (0), not hang until SIGKILL — poll briefly for the exit event.
    for (let i = 0; i < 30 && exitCode === 'pending'; i++) await sleep(100);
    ok(exitCode === 0, `W9: the server exits cleanly (code 0) after draining (got code=${exitCode}, signal=${exitSignal})`);

    // The character was flushed to the volume during shutdown (progress survives the restart).
    let chars = null;
    try { chars = JSON.parse(fs.readFileSync(`${deploy.dataDir}/characters.json`, 'utf8')); } catch { /* stays null */ }
    ok(Array.isArray(chars) && chars.some((c) => c.name === 'DeployNut'),
      'W9: characters.json was flushed to disk on SIGTERM (DeployNut persisted)');
    ok(!/unhandledRejection|TypeError|ReferenceError/.test(deploy.err),
      `W9: no server-side error logged during graceful shutdown${deploy.err ? ` (saw: ${deploy.err.slice(0, 80)})` : ''}`);
  } else {
    ok(false, 'W9 deploy server booted');
  }

  // --- DOS-2a (CRITICAL): nothing ever evicted an UNAUTHENTICATED socket -----------------------
  //     MAX_SOCKETS counts every socket, joined or not, and there was NO join deadline anywhere:
  //     the only timers in index.js are shutdown, the port walk-up and the 30s ping reaper — and
  //     that reaper only terminates sockets that fail to PONG, which browsers and the `ws` library
  //     answer automatically. So a silent, zero-CPU, zero-traffic socket lived forever, and 25
  //     addresses × 12 (MAX_CONN_PER_IP) = 300 = MAX_SOCKETS locked every real player out of the
  //     game — including the owner — with a "flood" that sent nothing at all.
  //     Driven with a 1s deadline so the test doesn't sleep for 20 real seconds.
  const deadline = await startServer({ JOIN_DEADLINE_MS: '1000' });
  servers.push(deadline);
  if (await waitReady(deadline.port, deadline)) {
    const idler = idleSocket(deadline.port);
    ok(await idler.open, 'DOS-2a: an unauthenticated socket connects (the server does accept it)');
    // Pre-fix this promise never settled — the socket simply lived forever, answering pings.
    const [code, reason] = await raced(idler.closed, 4000, [-1, 'still open']);
    ok(code === 4008, `DOS-2a: an unauthenticated socket is closed once the join deadline passes (got ${code} "${reason}")`);
    ok(/join timeout/i.test(reason), `DOS-2a: …with a join-timeout reason the client can tell apart from a moderator kick (got "${reason}")`);

    // The deadline must not touch a REAL player: a joined squirrel idling at a merchant, reading
    // chat or sitting in the editor sends nothing for minutes at a time.
    const real = holdSession(deadline.port, 'Patientnut', 'patientpass-1');
    ok((await real.ready).t === 'welcome', 'DOS-2a: a real player joins the same server');
    const stillUp = await raced(real.closed, 2500, 'open');
    ok(stillUp === 'open', `DOS-2a: a JOINED player idling well past the deadline is never closed (got ${stillUp})`);
    real.close();
  } else {
    ok(false, 'DOS-2a join-deadline server booted');
  }

  // --- DOS-2b: idle sockets can't consume the budget real players need ------------------------
  //     MAX_UNAUTH_SOCKETS is a separate, lower ceiling on sockets that are not players. Over
  //     budget the server reclaims the longest-idle non-player socket and admits the newcomer,
  //     rather than refusing the newcomer — refusing would just relocate the same lockout to a
  //     lower threshold. A long join deadline here so the RECLAIM is what's under test, not (a).
  const headroom = await startServer({ MAX_UNAUTH_SOCKETS: '2', JOIN_DEADLINE_MS: '60000', MAX_PLAYERS: '4' });
  servers.push(headroom);
  if (await waitReady(headroom.port, headroom)) {
    // one after the other: opened together, a busy machine may accept b first, and then b IS the oldest
    const a = idleSocket(headroom.port), aOpen = await a.open; await sleep(60);
    const b = idleSocket(headroom.port);
    ok(aOpen && (await b.open), 'DOS-2b: idle sockets are accepted up to the unauthenticated budget');
    await sleep(5200); // clear MIN_EVICT_AGE_MS so these two are genuinely "idle", not "mid-login"

    const c = idleSocket(headroom.port);
    ok(await c.open, 'DOS-2b: a THIRD idle socket over the budget is still admitted…');
    const [aCode] = await raced(a.closed, 2000, [-1, '']);
    ok(aCode === 4008, `DOS-2b: …by reclaiming the LONGEST-IDLE socket instead (a closed with ${aCode})`);
    ok((await raced(b.closed, 300, 'open')) === 'open', 'DOS-2b: the newer idle socket is left alone (oldest-first, not a cull)');

    // The property that matters: with the idle budget saturated, a real visitor still gets in.
    // Pre-fix, 300 silent sockets meant nobody ever did.
    await sleep(5200);
    const late = holdSession(headroom.port, 'Latecomer', 'latepass-1');
    ok((await raced(late.ready, 6000, { t: 'timeout' })).t === 'welcome',
      'DOS-2b: a fresh player still joins with the unauthenticated budget saturated (the lockout is closed)');
    late.close(); b.close(); c.close();
    ok(!/unhandledRejection|TypeError|ReferenceError/.test(headroom.err),
      `DOS-2b: no server-side error during socket reclaim${headroom.err ? ` (saw: ${headroom.err.slice(0, 120)})` : ''}`);
  } else {
    ok(false, 'DOS-2b headroom server booted');
  }

  // --- DOS-2c: the per-IP connection cap treats an IPv6 /64 as ONE client ----------------------
  //     clientIp() returns the full address, and MAX_CONN_PER_IP keyed on it directly. The
  //     smallest block an ISP hands a single customer is a /64 — 2^64 addresses, every one free
  //     to mint from the same machine — so one customer's real ceiling was 12 × 2^64. Proven over
  //     the wire: TRUST_PROXY=1 lets each socket present its own X-Forwarded-For, which is a real
  //     address rotation as far as every per-IP window is concerned.
  const v6 = await startServer({ TRUST_PROXY: '1', MAX_CONN_PER_IP: '2', JOIN_DEADLINE_MS: '60000' });
  servers.push(v6);
  if (await waitReady(v6.port, v6)) {
    const from = (ip) => idleSocket(v6.port, { 'x-forwarded-for': ip });
    // Three DIFFERENT addresses, all inside 2001:db8:aaaa:1::/64 — one customer, one machine.
    const s1v6 = from('2001:db8:aaaa:1::1');
    const s2v6 = from('2001:db8:aaaa:1::2');
    ok((await s1v6.open) && (await s2v6.open), 'DOS-2c: two connections from one /64 are allowed (MAX_CONN_PER_IP=2)');
    const s3v6 = from('2001:db8:aaaa:1:ffff:ffff:ffff:ffff');
    await s3v6.open;
    const [v6Code] = await raced(s3v6.closed, 2500, [-1, 'still open']);
    ok(v6Code === 4029, `DOS-2c: a THIRD address in the same /64 is refused by the per-IP cap (got ${v6Code}; pre-fix it was a free connection)`);

    // …and a genuinely different customer is unaffected — the cap must separate real /64s.
    const other = from('2001:db8:bbbb:2::1');
    ok(await other.open, 'DOS-2c: a different /64 gets its own budget (real customers are not collapsed together)');
    // IPv4 behaviour is unchanged: one address is still one bucket.
    const v4a = from('198.51.100.5');
    const v4b = from('198.51.100.5');
    ok((await v4a.open) && (await v4b.open), 'DOS-2c: IPv4 still allows MAX_CONN_PER_IP per address');
    const v4c = from('198.51.100.5');
    await v4c.open;
    const [v4Code] = await raced(v4c.closed, 2500, [-1, 'still open']);
    ok(v4Code === 4029, `DOS-2c: …and still refuses the one past the cap (got ${v4Code})`);
    for (const s of [s1v6, s2v6, other, v4a, v4b]) s.close();
  } else {
    ok(false, 'DOS-2c IPv6 cap server booted');
  }

  // --- DOS-1 on the wire: `{"t":"save"}` spam is coalesced + cooldowned ------------------------
  //     The exploit was one line in a devtools console: setInterval(() => ws.send('{"t":"save"}'), 0).
  //     Each message ran a SYNCHRONOUS fsync'd whole-store write (~11.4ms local, 20-60ms on a
  //     Railway network volume) on the event loop, so 50/s from ONE socket blocked ~570ms of every
  //     second. Driven here through the REAL index.js dispatch, which flows.js skips.
  const savespam = await startServer();
  servers.push(savespam);
  if (await waitReady(savespam.port, savespam)) {
    const masher = holdSession(savespam.port, 'Mashernut', 'mashpass-1');
    ok((await masher.ready).t === 'welcome', 'DOS-1: the save-masher joins');
    masher.seen.length = 0;
    const t0 = Date.now();
    for (let i = 0; i < 40; i++) masher.send({ t: 'save' });
    await sleep(600);
    const savedToasts = masher.seen.filter((m) => m.t === 'toast' && /Progress saved/.test(m.msg || ''));
    const cooledToasts = masher.seen.filter((m) => m.t === 'toast' && /Already saved/.test(m.msg || ''));
    ok(savedToasts.length === 1, `DOS-1: 40 save messages accept exactly ONE save (got ${savedToasts.length})`);
    ok(cooledToasts.length >= 30, `DOS-1: the rest are answered with a friendly cooldown toast (got ${cooledToasts.length})`);
    // The server must still be responsive: pre-fix this burst cost ~456ms of blocked event loop,
    // and a sustained one stopped /healthz answering at all (Railway's restart-loop trigger).
    ok(!!(await healthz(savespam.port)), 'DOS-1: /healthz still answers immediately after the save burst');
    ok(Date.now() - t0 < 3000, 'DOS-1: the whole burst + healthcheck round trip stays well inside a tick budget');
    masher.close();
  } else {
    ok(false, 'DOS-1 save-spam server booted');
  }
} finally {
  for (const s of servers) cleanup(s);
}

console.log(failed ? `\nSMOKE FAIL (${failed})` : '\nSMOKE PASS');
process.exit(failed ? 1 : 0);
