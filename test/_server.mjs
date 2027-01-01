
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The boot budget. Overridable per run because a 4-way parallel suite on a laptop genuinely needs
// longer than a quiet machine, and the alternative to a generous bound is a flaky one.
export const READY_TIMEOUT_MS = Number(process.env.SQW_TEST_READY_TIMEOUT_MS || 20000);
const HEALTHZ_TIMEOUT_MS = Number(process.env.SQW_TEST_HEALTHZ_TIMEOUT_MS || 2000);

// TEST-ONLY ESCAPE HATCH, and the reason it is permanent rather than a patch applied for one demo:
// the foreign-listener guard is the most important behaviour in this file and the hardest to reach
// by accident, since every real run picks a port nobody holds. With SQW_TEST_FORCE_PORT set, any
// suite can be aimed at a port a squatter is already on, and the refusal can be watched happening.
// A guard that cannot be exercised is a guard nobody trusts.
const FORCED_PORT = Number(process.env.SQW_TEST_FORCE_PORT || 0) || null;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A FREE port, not a chosen one: bind 0, read the number the OS handed out, release it.
//
// The release leaves a small window in which another process could take the number. That window is
// unavoidable without passing a live listening socket into the child (server/index.js binds its own
// port, by design), and it is exactly what the nonce check below exists to catch: a lost race shows
// up as a named refusal, never as a suite quietly testing somebody else's server.
export function freePort() {
  if (FORCED_PORT) return Promise.resolve(FORCED_PORT);
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// Port plus identity, in the shape a spawn's env wants. Suites spread `env` into their own env
// object and keep whatever else they were already setting (DATA_DIR, ADMIN_TOKEN, seeds).
export async function allocate() {
  const port = await freePort();
  const nonce = `t${process.pid}-${crypto.randomBytes(8).toString('hex')}`;
  return { port, nonce, env: { PORT: String(port), HOST: '127.0.0.1', TEST_NONCE: nonce } };
}

// The default spawn for suites that want no seeding of their own. Returns the STATE object the rest
// of this module takes: the child's stderr and exit code are what turn a boot timeout from
// "something went wrong" into a diagnosis, so they are captured from the first byte.
export async function startServer({ dataDir, env = {}, cwd = ROOT } = {}) {
  const a = await allocate();
  const srv = spawn('node', ['server/index.js'], {
    cwd,
    env: { ...process.env, ...a.env, ...(dataDir ? { DATA_DIR: dataDir } : {}), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const state = { port: a.port, nonce: a.nonce, dataDir, srv, err: '', out: '', exit: null };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.on('exit', (c, sig) => { state.exit = c ?? sig; }); // a signal-ended child (every Windows kill) has code null
  return state;
}

// One bounded `/healthz` probe. `http.get` has NO default timeout, so a server that completes the
// TCP handshake and then never writes a response would leave this promise pending forever and make
// every "N tries" loop above it bound nothing at all. A socket that has stopped talking must read
// as "not ready", never as "wait forever".
export const healthz = (port) => new Promise((res) => {
  const req = http.get(`http://127.0.0.1:${port}/healthz`, (r) => {
    let b = '';
    r.on('data', (c) => { b += c; });
    r.on('end', () => res({ status: r.statusCode, body: b }));
  });
  req.setTimeout(HEALTHZ_TIMEOUT_MS, () => { req.destroy(); res(null); });
  req.on('error', () => res(null));
});

// Never leave a wedged child holding a port for the next run to trip over.
export function reap(state) {
  if (!state || !state.srv) return;
  if (state.srv.exitCode !== null || state.srv.signalCode) return;
  try { state.srv.kill('SIGTERM'); } catch { /* already gone */ }
  setTimeout(() => { try { state.srv.kill('SIGKILL'); } catch { /* already gone */ } }, 1000).unref();
}

export function waitExit(state) {
  return new Promise((resolve) => {
    // A child ended by a signal has exitCode null and signalCode set (Windows always reports a
    // kill() this way), and its 'exit' event has already fired, so waiting for it would never end.
    if (!state || !state.srv || state.srv.exitCode !== null || state.srv.signalCode) return resolve();
    state.srv.once('exit', () => resolve());
  });
}

export async function stopServer(state) {
  try { state.srv.kill(); } catch { /* already gone */ }
  await waitExit(state);
}

// The refusal. Thrown, not returned: a foreign listener means the suite's subject was never under
// test, which is a different and worse thing than a failed assertion about it.
export class ForeignServerError extends Error {
  constructor(port, detail) {
    super(`port ${port} is answered by a foreign server`);
    this.name = 'ForeignServerError';
    this.port = port;
    this.detail = detail;
  }
}

function refuse(state, detail) {
  const port = state.port;
  console.log(`  ! port ${port} is answered by a foreign server (${detail})`);
  console.log('    This suite spawns its own server and identifies it by the TEST_NONCE it echoes');
  console.log('    on /healthz. Something else holds this port, so the run REFUSES it rather than');
  console.log('    asserting against a world it did not create. That is the coachcenter/9000 bug:');
  console.log('    Docker Desktop answered there, the child died on EADDRINUSE, and five checks');
  console.log('    went red against a stranger. Free the port (lsof -nP -iTCP:' + port + ' -sTCP:LISTEN)');
  console.log('    or unset SQW_TEST_FORCE_PORT and let the harness pick its own.');
  reap(state);
  throw new ForeignServerError(port, detail);
}

// Boot wait. Returns true once OUR child answers, false on an ordinary boot failure, and THROWS
// ForeignServerError when the port belongs to somebody else.
//
// Order inside the loop matters. EADDRINUSE is read FIRST, every iteration: if our child could not
// bind, then by definition whatever answers a probe is not it, and probing before reading stderr is
// how a suite adopts a stranger. A response that arrives with the wrong nonce (or none) is the same
// conclusion reached from the other side, and covers the case where a squatter answers before the
// child's stderr has flushed.
export async function waitReady(state, budgetMs = READY_TIMEOUT_MS) {
  const port = state.port;
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (/EADDRINUSE/.test(state.err)) {
      refuse(state, `our child could not bind it: ${(state.err.match(/EADDRINUSE[^\n]*/) || ['EADDRINUSE'])[0]}`);
    }
    const r = await healthz(port);
    if (r && r.status === 200) {
      let j = null;
      try { j = JSON.parse(r.body); } catch { /* not our server's JSON at all */ }
      if (j && j.nonce === state.nonce) return true;
      // A 200 from /healthz that is not ours. Re-read stderr first: if the child lost the bind, the
      // EADDRINUSE message is the more useful half of the diagnosis.
      if (/EADDRINUSE/.test(state.err)) {
        refuse(state, `our child could not bind it: ${(state.err.match(/EADDRINUSE[^\n]*/) || ['EADDRINUSE'])[0]}`);
      }
      refuse(state, j
        ? `/healthz answered with nonce ${JSON.stringify(j.nonce ?? null)}, not ours`
        : '/healthz answered with a body that is not this server\'s JSON');
    }
    // Only now is a dead child conclusive: a server that exited without ever answering is an
    // ordinary boot failure, and the suite's own assertion reports it with the stderr below.
    if (state.srv.exitCode !== null) {
      console.log(`  ! SERVER ON PORT ${port} EXITED (code ${state.srv.exitCode}) before answering /healthz.`);
      console.log(`    stderr: ${(state.err || '(empty)').slice(-500)}`);
      return false;
    }
    await sleep(100);
  }
  console.log(`  ! TIMEOUT: server on port ${port} did not answer /healthz within ${budgetMs}ms.`);
  console.log('    This is a HANG or a boot starved of CPU, not a slow-but-fine server, so the run');
  console.log('    fails here instead of blocking forever or cascading into every later assertion.');
  console.log(`    stderr: ${(state.err || '(none captured)').slice(-500)}`);
  reap(state);
  return false;
}

// Wait for a STATE, not for a duration.
//
// The second half of the flake this file was written for. A suite that sends a command and then
// sleeps a fixed 300ms before reading the frames it collected is asserting about the SCHEDULER, not
// about the server: under a parallel load the frame it wants arrives at 400ms and the assertion
// goes red with nothing wrong. Given a predicate and a deadline, the wait costs the same on an idle
// machine (it returns the instant the frame lands) and stops being load-sensitive on a busy one.
//
// `list` is the live array a socket handler is pushing into. Returns the matching entry, or null
// once the deadline passes, so callers keep asserting on the VALUE and lose nothing.
export async function waitForIn(list, pred, budgetMs = 10000, stepMs = 25) {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const hit = list.find(pred);
    if (hit) return hit;
    if (Date.now() >= deadline) return null;
    await sleep(stepMs);
  }
}
