
import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// shared by every checkout, so two worktrees running tests at once bind the same port — the second
// server fails to bind and its assertions silently run against the FIRST checkout's build, or the
// run hangs forever. Derive this suite's base from THIS checkout's path instead: parallel
// worktrees get disjoint ports by construction.
const pathHash = crypto.createHash('sha256').update(process.cwd()).digest();

const servers = [];
async function startServer(extraEnv = {}, seedFiles = {}) {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-adminui-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  // Seed boot-time facts (devs.json / founder.json) BEFORE the server reads them.
  for (const [name, body] of Object.entries(seedFiles)) fs.writeFileSync(`${dataDir}/${name}`, JSON.stringify(body));
  const srv = spawn('node', ['server/index.js'], {
    env: { ...process.env, ...portEnv, DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, err: '', out: '' };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; }); // HZ-A: watched for an accidental code leak
  servers.push(state);
  return state;
}
function cleanup(state) {
  try { state.srv.kill(); } catch { /* already gone */ }
  try { fs.rmSync(state.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}

// W12-D, ported from smoke.mjs. The old poll counted ITERATIONS around an UNBOUNDED probe, and
// that shape has two independent holes:
//   1. `http.get` has NO default timeout, so a server that completes the TCP handshake and then
//      never answers leaves the probe pending forever — the loop never advances and the iteration
//      cap bounds NOTHING. A socket that has stopped talking must read as "not ready".
//   2. N x 100 ms is only N x 100 ms of WALL CLOCK when every probe returns instantly. Under
//      parallel load both the probe and the sleep run long, so the budget actually granted to a
//      booting server SHRINKS exactly when that server — competing for the same cores — needs it
//      most. Measured with a 4-way parallel suite underneath, the sibling attackdispatch suite
//      failed 2 runs in 30 on precisely this poll, cascading into 5 red checks each time.
// So: bound the probe, measure WALL CLOCK, and fail LOUDLY with what is known about the child.
const HEALTHZ_TIMEOUT_MS = 2000;
const READY_TIMEOUT_MS = Number(process.env.ADMINUI_READY_TIMEOUT_MS || 15000);
const healthz = (port) => new Promise((res) => {
  const rq = http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); });
  rq.setTimeout(HEALTHZ_TIMEOUT_MS, () => { rq.destroy(); res(null); });
  rq.on('error', () => res(null));
});
function reap(state) {
  if (!state || !state.srv || state.srv.exitCode !== null || state.srv.signalCode) return;
  try { state.srv.kill('SIGTERM'); } catch { /* already gone */ }
  setTimeout(() => { try { state.srv.kill('SIGKILL'); } catch { /* already gone */ } }, 1000).unref();
}
// The boot wait is test/_server.mjs's: the one place that can tell OUR child from anything else
// listening, because the helper hands it a per-run TEST_NONCE that server/index.js echoes on
// /healthz. "A /healthz answered 200" was never proof of ownership, and on port 9000 it cost this
// repo five red assertions against Docker Desktop (PR #136).

// One request, headers + body, any method. Returns { status, headers, body, json }.
const req = (port, method, path, { headers = {}, body = null } = {}) => new Promise((res) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (r2) => {
    let b = '';
    r2.on('data', (c) => (b += c));
    r2.on('end', () => {
      let json = null; try { json = JSON.parse(b); } catch { /* not JSON */ }
      res({ status: r2.statusCode, headers: r2.headers, body: b, json });
    });
  });
  r.on('error', () => res({ status: 0, headers: {}, body: '', json: null }));
  if (body) r.write(body);
  r.end();
});
const GET = (port, path, headers) => req(port, 'GET', path, { headers });
const bearer = (token) => ({ authorization: `Bearer ${token}` });

// W12-D gave every one of smoke.mjs's HTTP probes its own timeout for one reason: `http.get` has
// no default one, so a server that accepts the socket and then stalls hangs the run forever. A
// WebSocket has exactly the same hole, and this helper had exactly the same bug: it settled only
// on a welcome/joinfail frame or an 'error' event, so a connect that never completes — a real
// occurrence on a loaded machine — left the promise pending and the suite sat there until somebody
// found it and killed it by PID, 13+ minutes in. Bound the wait and fail LOUDLY, naming who
// stalled: a red assertion is diagnosable from the log alone, a hang is not.
const WS_TIMEOUT_MS = Number(process.env.ADMINUI_WS_TIMEOUT_MS || 15000);

// Join once to create/authenticate an account, then leave. Resolves the welcome/joinfail.
const join = (port, name, pass) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let settled = false;
  function done(m) { if (settled) return; settled = true; clearTimeout(timer); resolve(m); }
  const timer = setTimeout(() => {
    console.log(`  ! TIMEOUT: join(${name}) on port ${port} saw no welcome/joinfail within ${WS_TIMEOUT_MS}ms (ws.readyState ${ws.readyState}) — failing the assertion rather than hanging the run.`);
    try { ws.terminate(); } catch { /* socket already gone */ }
    done({ t: 'timeout' });
  }, WS_TIMEOUT_MS);
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.t === 'welcome' || m.t === 'joinfail') { setTimeout(() => { ws.close(); done(m); }, 120); }
  });
  ws.on('error', () => done({ t: 'error' }));
});

// A pre-auth socket that redeems a reset code and never joins (the existing HZ-H flow, untouched).
const redeem = (port, name, code, newPass) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  ws.on('open', () => ws.send(JSON.stringify({ t: 'resetpass', name, code, newPass })));
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'resetok' || m.t === 'resetfail') { ws.close(); resolve(m); } });
  ws.on('error', () => resolve({ t: 'error' }));
});

// ---------------------------------------------------------------------------------------------
// The redaction checker. ONE function, deliberately reused as its own negative control below: a
// checker with no teeth passes everything, so the suite also runs it against a REAL, deliberately
// unredacted character record (straight off /admin/export, passHash and salt intact) and requires
// it to FAIL there. Without that control, "no credential fields found" proves nothing.
// ---------------------------------------------------------------------------------------------
const ALLOWED_KEYS = ['name', 'level', 'lastSeen', 'online', 'dev', 'owner'];
// Every credential-adjacent field the character record has ever carried (persistence.js).
const CREDENTIAL_KEYS = ['passHash', 'salt', 'pv', 'resumeHash', 'resetCodeHash', 'resetCodeExpiresAt'];
function redactionViolations(rows) {
  const bad = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') { bad.push('row is not an object'); continue; }
    for (const k of CREDENTIAL_KEYS) if (k in row) bad.push(`credential field "${k}" present`);
    for (const k of Object.keys(row)) if (!ALLOWED_KEYS.includes(k)) bad.push(`unexpected field "${k}" outside the allowlist`);
  }
  return [...new Set(bad)];
}

const ADMIN_TOKEN = 'adminui-suite-token-abcdefghij'; // 30 chars — over ADMIN_TOKEN_MIN (24)
const WRONG_TOKEN = 'adminui-suite-token-WRONGWRONG';

try {
  console.log('X-1: owner admin console');

  // === World A — normal env-owner world ======================================================
  // ADMIN_MAX_PER_MIN is lifted well clear on the worlds that fire dozens of admin requests — the
  // general /admin/* per-IP throttle is not what these assertions are about (world B2 covers it).
  const A = await startServer({ ADMIN_TOKEN, OWNER_NAMES: 'Grantnut', ADMIN_MAX_PER_MIN: '500' });
  ok(await waitReady(A), 'A: server boots');
  ok((await join(A.port, 'Lostberry', 'oldpass123')).t === 'welcome', 'A: a plain account exists');
  ok((await join(A.port, 'Grantnut', 'grantpass123')).t === 'welcome', 'A: the env-owner account exists');
  ok((await join(A.port, 'Bystander', 'bypass12345')).t === 'welcome', 'A: a third account exists');

  // --- Auth: the SAME shape as /admin/export's tests ------------------------------------------
  console.log(' auth (mirrors the /admin/export contract)');
  for (const [path, method] of [['/admin/characters', 'GET'], ['/admin/audit', 'GET'], ['/admin/reset', 'POST']]) {
    const opts = method === 'POST' ? { body: JSON.stringify({ name: 'Lostberry' }) } : {};
    ok((await req(A.port, method, path, opts)).status === 403, `${method} ${path} refuses a missing token`);
    ok((await req(A.port, method, path, { ...opts, headers: bearer(WRONG_TOKEN) })).status === 403, `${method} ${path} refuses a wrong token`);
    ok((await req(A.port, method, `${path}?token=${ADMIN_TOKEN}`, opts)).status === 403, `${method} ${path} ignores the ?token= query form (A2)`);
  }
  const refusal = await GET(A.port, '/admin/characters');
  ok(refusal.body === 'Forbidden', 'the refusal body is the export endpoint\'s generic "Forbidden" — no oracle');
  ok(refusal.headers['x-content-type-options'] === 'nosniff', 'B6/M10: a console refusal carries the SECURITY_HEADERS too');
  ok(refusal.headers['content-security-policy'], 'B6/M10: …including the CSP');
  ok((await GET(A.port, '/admin/nope')).status === 404, 'an unknown /admin/* path is 404, same as before');
  ok((await GET(A.port, '/admin.html')).status === 404, 'the raw /admin.html static path is refused — /admin/ui is the only door');
  const uiPage = await GET(A.port, '/admin/ui');
  ok(uiPage.status === 200 && /owner console/i.test(uiPage.body), '/admin/ui serves the console shell');
  // Any USE of origin storage (the comment block naming them doesn't count) — the token must not
  // outlive the tab, and nothing that later gets a foothold in this origin should be able to read it.
  ok(!/(localStorage|sessionStorage|document\.cookie)\s*[.[=]/.test(uiPage.body), 'the shell never writes the token to browser storage or a cookie');
  ok(/nonce="/.test(uiPage.body), 'SEC-XSS: the shell\'s inline script is nonced like index.html');

  // --- Redaction ------------------------------------------------------------------------------
  console.log(' redaction');
  const listed = await GET(A.port, '/admin/characters', bearer(ADMIN_TOKEN));
  const rows = (listed.json || {}).characters || [];
  ok(listed.status === 200 && rows.length >= 3, 'the listing returns every character with a good token');
  const violations = redactionViolations(rows);
  ok(violations.length === 0, `the listing carries NO credential fields (${violations.join('; ') || 'clean'})`);
  ok(rows.every((r) => ALLOWED_KEYS.every((k) => k in r)), 'every row carries the full projection (name, level, lastSeen, online, dev, owner)');
  const ownerRow = rows.find((r) => r.name === 'Grantnut');
  ok(ownerRow && ownerRow.owner === true && ownerRow.dev === true, 'the env owner is flagged owner + dev');
  ok(rows.find((r) => r.name === 'Lostberry')?.owner === false, 'a plain account carries no privilege flags');
  // The negative control: the checker must REJECT a genuinely unredacted record.
  await sleep(2400); // exportAll() reads characters.json off the volume — wait out the save debounce
  const exported = await GET(A.port, '/admin/export', bearer(ADMIN_TOKEN));
  const rawRecord = ((exported.json || {}).characters || [])[0];
  ok(rawRecord && 'passHash' in rawRecord, 'control: /admin/export really does carry passHash (the unredacted fixture is unredacted)');
  const controlViolations = redactionViolations([rawRecord]);
  ok(controlViolations.some((v) => v.includes('passHash')) && controlViolations.some((v) => v.includes('salt')),
    `control: the SAME checker rejects the unredacted record (${controlViolations.length} violations) — so the pass above has teeth`);

  // --- Issuance + end-to-end redemption --------------------------------------------------------
  console.log(' issuance → redemption (end to end)');
  const minted = await req(A.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Lostberry' }) });
  const code = (minted.json || {}).code || '';
  ok(minted.status === 200 && /^[0-9A-F]{6}$/.test(code), `POST /admin/reset mints a 6-char hex code (${minted.status})`);
  const ttl = (minted.json || {}).expiresAt - Date.now();
  // +1s on the upper bound: the server stamps expiresAt from ITS clock and we subtract OURS; on Windows two
  // processes' Date.now() can differ by a few ms (coarse timer), which made the exact bound flaky.
  ok(ttl > 25 * 60_000 && ttl <= 30 * 60_000 + 1000, `the code carries the existing 30-minute expiry (ttl ${ttl}ms)`);
  const redeemed = await redeem(A.port, 'Lostberry', code, 'brandnewpass1');
  ok(redeemed.t === 'resetok', 'the HTTP-minted code redeems over the EXISTING {t:\'resetpass\'} socket flow');
  ok((await join(A.port, 'Lostberry', 'brandnewpass1')).t === 'welcome', 'the account logs in with the new passphrase');
  ok((await join(A.port, 'Lostberry', 'oldpass123')).t === 'joinfail', 'the old passphrase no longer works');
  ok((await redeem(A.port, 'Lostberry', code, 'yetanotherpass1')).t === 'resetfail', 'the code is single-use (HZ-C)');

  // The owner console may reset a PRIVILEGED account — because it issues as the env owner, and
  // SEC-1 layer 2 allows exactly that identity. (World C proves the refusal half.)
  const ownerMint = await req(A.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Grantnut' }) });
  ok(ownerMint.status === 200 && /^[0-9A-F]{6}$/.test((ownerMint.json || {}).code || ''), 'SEC-1: issuing as the env owner MAY reset a privileged account');

  const unknown = await req(A.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Nobodyhere' }) });
  ok(unknown.status === 409, 'an unknown name is refused (409), not minted');
  const noName = await req(A.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({}) });
  ok(noName.status === 400, 'a bodyless/nameless request is refused (400)');

  // --- Audit -----------------------------------------------------------------------------------
  console.log(' audit');
  const audit = await GET(A.port, '/admin/audit', bearer(ADMIN_TOKEN));
  const lines = (audit.json || {}).lines || [];
  ok(audit.status === 200 && lines.length >= 3, `the audit view returns the issuance log (${lines.length} lines)`);
  const auditText = lines.map((l) => l.line).join('\n');
  ok(/issued for "Lostberry"/.test(auditText) && /issuer=admin-ui/.test(auditText), 'the audit records issuer + target');
  ok(/expires \d{4}-/.test(auditText), 'the audit records the expiry');
  ok(/REFUSED for "Nobodyhere"/.test(auditText), 'a refused issuance is audited too');
  ok(!auditText.includes(code), 'HZ-A: the audit NEVER records the code itself');
  ok(lines.every((l) => typeof l.at === 'string'), 'every audit line is timestamped');
  await sleep(150);
  ok(!A.out.includes(code), 'HZ-A: the code never reaches stdout either');
  ok(/Owner console: http/.test(A.out), 'the boot log announces the console (it is linked from nowhere by design)');

  // === World B — no ADMIN_TOKEN: the console does not exist ===================================
  console.log(' a world with no ADMIN_TOKEN');
  const B = await startServer({});
  ok(await waitReady(B), 'B: server boots with no ADMIN_TOKEN');
  ok((await GET(B.port, '/admin/ui')).status === 404, 'B: /admin/ui is 404 — an unconfigured world does not advertise the console');
  ok((await GET(B.port, '/admin/characters', bearer(ADMIN_TOKEN))).status === 403, 'B: the listing refuses even a well-formed token');
  ok((await req(B.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Anyone' }) })).status === 403, 'B: issuance refuses too');
  const weak = await startServer({ ADMIN_TOKEN: 'tooshort', ADMIN_MAX_PER_MIN: '2' });
  ok(await waitReady(weak), 'B2: server boots with a too-short ADMIN_TOKEN');
  ok((await GET(weak.port, '/admin/ui')).status === 404, 'B2: a sub-24-char token disables the console exactly like an unset one (A2/H1)');
  ok((await GET(weak.port, '/admin/characters', { authorization: 'Bearer tooshort' })).status === 403, 'B2: …and the listing refuses the weak token itself');
  // Two /admin/* hits spent above; the existing per-IP throttle (A2) sits IN FRONT of the console's
  // auth, so the third is refused with 429 before any token is even looked at.
  ok((await GET(weak.port, '/admin/ui')).status === 429, 'B2: the existing per-IP /admin/* throttle fronts the console routes too');

  console.log(' SEC-1 layer 2 + issuance cap');
  const C = await startServer(
    { ADMIN_TOKEN, ADMIN_RESET_MAX_PER_MIN: '2', ADMIN_MAX_PER_MIN: '500' },
    { 'devs.json': ['devnut'], 'founder.json': { founder: null } },
  );
  ok(await waitReady(C), 'C: server boots with a dev roster and no grant authority');
  ok((await join(C.port, 'Devnut', 'devpass12345')).t === 'welcome', 'C: the privileged account exists');
  ok((await join(C.port, 'Plainnut', 'plainpass123')).t === 'welcome', 'C: a plain account exists');
  const cRows = ((await GET(C.port, '/admin/characters', bearer(ADMIN_TOKEN))).json || {}).characters || [];
  ok(cRows.find((r) => r.name === 'Devnut')?.dev === true, 'C: the dev roster shows up as a privilege flag in the listing');
  const refusedPriv = await req(C.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Devnut' }) });
  ok(refusedPriv.status === 409 && !(refusedPriv.json || {}).code,
    'SEC-1 layer 2: the console CANNOT mint a code for a privileged account when no grant authority exists');
  const allowedPlain = await req(C.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Plainnut' }) });
  ok(allowedPlain.status === 200 && /^[0-9A-F]{6}$/.test((allowedPlain.json || {}).code || ''), '…while a plain account on the same world still mints');
  // Two issuance ATTEMPTS have now been spent (the refusal counts — a name sweep must not get free
  // tries on the misses), so the cap of 2 trips on the next one.
  const capped = await req(C.port, 'POST', '/admin/reset', { headers: bearer(ADMIN_TOKEN), body: JSON.stringify({ name: 'Plainnut' }) });
  ok(capped.status === 429, 'the per-minute issuance cap trips (429) — a stolen token cannot sweep the roster');
  ok(capped.headers['retry-after'] === '60', '…with a Retry-After header');
  const capAudit = ((await GET(C.port, '/admin/audit', bearer(ADMIN_TOKEN))).json || {}).lines || [];
  ok(capAudit.some((l) => /issuance cap/.test(l.line)), 'a capped issuance is audited');
  ok((await GET(C.port, '/admin/characters', bearer(ADMIN_TOKEN))).status === 200, 'the cap bounds ISSUANCE only — the listing still answers');
} finally {
  for (const s of servers) cleanup(s);
}

console.log(failed ? `\n✗ ${failed} admin-console assertion(s) failed\n` : '\n✓ admin console OK\n');
process.exit(failed ? 1 : 0);
