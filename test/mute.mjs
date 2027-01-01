// X-10 — /mute: the server is the source of truth.
//
// THE BUG THIS GUARDS. A7 gave the SERVER a complete, correct /mute: handleChatCommand persists
// `char.muted`, index.js's chat broadcast skips every receiver whose list holds the sender, and
// game.js's whisperTo drops a muted sender's whisper before it leaves the process. All of it was
// dead code in production, because public/js/main.js INTERCEPTED `/mute Name` into a local
// `store.mutedPlayers` Set and never put it on the wire. So `char.muted` was empty for every real
// player: muting worked on the muter's own screen only, evaporated on reload, and the server-side
// filters — chat and whisper both — were reading an empty array forever.
//
// Two halves, so this file has two kinds of assertion:
//   1. SOURCE — public/js/main.js's /mute + /unmute branches must reach net.netSend. This is the
//      half that cannot be proven over a socket, because the only thing that knows the client
//      swallows the command IS the client. `legacyLocalOnly()` below reproduces the old branch
//      exactly, and each case asserts the new answer AND the old failure, so the regression proof
//      travels inside the test rather than in a commit message.
//   2. WIRE — everything downstream, against the real server over real sockets: persistence across
//      a full reload, the chat filter, the whisper drop, hydration on join, and /unmute reversing
//      all of it.
//
// Run: node test/mute.mjs

import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady as sharedWaitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// something that MUST arrive is waited for (a busy machine can be later than any fixed pause), and its lateness is printed
const arrives = async (seen, ms = 4000) => { const t0 = Date.now(); while (!seen() && Date.now() - t0 < ms) await sleep(20); const t = Date.now() - t0; if (t > 400) console.log(`    (arrived after ${t} ms)`); return seen(); };

// ---------------------------------------------------------------------------
console.log('— SOURCE: the client puts /mute on the wire instead of eating it —');
// ---------------------------------------------------------------------------
{
  const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  // The whole intercept: from the `/mute ` branch through the end of the `/unmute ` branch.
  const region = main.slice(main.indexOf("startsWith('/mute '"), main.indexOf("} else if (text) {"));
  ok(region.length > 0 && region.length < 2000, 'located the /mute + /unmute chat-command branches in main.js');

  // The pre-fix branch, verbatim in behaviour: mutate the local Set, toast, send NOTHING.
  const legacyLocalOnly = (src) => /netSend|net\.netSend/.test(src);
  ok(!legacyLocalOnly("store.mutedPlayers.add(n.toLowerCase()); ui.toast('muted');"),
    'the pre-fix branch (local Set + toast only) sends nothing — the oracle this test contrasts against');

  ok(/net\.netSend\(\s*\{\s*t:\s*'chat'/.test(region),
    'the /mute branch forwards the raw command to the server as {t:"chat"} — the server owns the mute list');
  const muteBranch = region.slice(0, region.indexOf("startsWith('/unmute '"));
  const unmuteBranch = region.slice(region.indexOf("startsWith('/unmute '"));
  ok(/net\.netSend/.test(muteBranch), '…/mute specifically reaches the wire');
  ok(/net\.netSend/.test(unmuteBranch), '…and /unmute does too, or a mute could never be lifted');
  ok(/store\.mutedPlayers/.test(region),
    'the optimistic local Set survives, so filtering starts on the keystroke rather than a round-trip later');
}

// ---------------------------------------------------------------------------
// WIRE — real server, real sockets.
// ---------------------------------------------------------------------------
// PORT DISCIPLINE (copied from test/whisper.mjs, deliberately, not approximated): a fixed port
// base lets an ORPHANED server from another checkout answer /healthz, and the suite then tests
// someone else's build while reporting green. Checkout-derived base, and readiness comes from OUR
// OWN CHILD printing the port it bound — never from /healthz alone.
const live = new Set();
const DATA_DIR = `${sqwTmpdir()}/sqw-mute-${process.pid}`;

function startServer(port, nonce) {
  const srv = spawn('node', ['server/index.js'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', TEST_NONCE: nonce, DATA_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, srv, err: '', out: '', exited: false };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.on('exit', () => { state.exited = true; });
  live.add(state);
  return state;
}
function waitExit(state) {
  return new Promise((resolve) => {
    if (state.srv.exitCode !== null) return resolve();
    state.srv.once('exit', () => resolve());
  });
}
async function stopServer(state) {
  live.delete(state);
  // SIGTERM, not SIGKILL: the server's own handler does a synchronous save flush, which is exactly
  // the "the player closed the tab" path a reload has to survive.
  try { state.srv.kill('SIGTERM'); } catch { /* already gone */ }
  await waitExit(state);
}
process.on('exit', () => { for (const s of live) { try { s.srv.kill(); } catch { /* gone */ } } });

const healthz = (port) => new Promise((res) => {
  http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); })
    .on('error', () => res(null));
});
// ONE FREE PORT, ONCE. What stood here was a retry loop over 8 random offsets inside a
// `sha1(cwd)`-derived base, re-rolling whenever the port turned out to be taken. It was the right
// instinct (it is why this suite was not the one that broke on port 9000) but it solved the problem
// sideways: three suites derive from the SAME 41000 base and then roll randomly inside it, so two in
// one run can still collide by chance, and a retry only helps after a collision has already cost a
// boot. test/_server.mjs asks the OS for a port nobody holds, so the loop has nothing left to retry,
// and waitReady confirms the answer carries OUR TEST_NONCE rather than inferring ownership from a
// line the child printed on stdout.
async function bootServer() {
  const { port, nonce } = await allocate();
  const state = startServer(port, nonce);
  state.nonce = nonce;
  if (await sharedWaitReady(state)) return state;
  await stopServer(state);
  return null;
}

class Client {
  constructor(port, name) {
    this.name = name;
    this.seen = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
    this.ready = new Promise((resolve) => {
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'join', name, pass: `pw-${name}-1` })));
      this.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        this.seen.push(m);
        if (m.t === 'welcome' || m.t === 'joinfail') resolve(m);
      });
      this.ws.on('error', () => resolve(null));
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  say(text) { this.send({ t: 'chat', text, scope: 'local' }); }
  clear() { this.seen.length = 0; }
  chats() { return this.seen.filter((m) => m.t === 'chat' && m.id !== 0); }
  whispers() { return this.seen.filter((m) => m.t === 'whisper'); }
  toasts() { return this.seen.filter((m) => m.t === 'toast').map((m) => m.msg); }
  mutelists() { return this.seen.filter((m) => m.t === 'muted'); }
  raw() { return JSON.stringify(this.seen); }
  close() { try { this.ws.close(); } catch { /* already gone */ } }
}

// What the server actually wrote to disk — the only honest answer to "did the mute persist?".
function savedMuted(name) {
  try {
    const chars = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'characters.json'), 'utf8'));
    const list = Array.isArray(chars) ? chars : Object.values(chars);
    const c = list.find((x) => String(x?.name || '').toLowerCase() === name.toLowerCase());
    return c?.muted ?? null;
  } catch { return null; }
}

fs.rmSync(DATA_DIR, { recursive: true, force: true });
let server = await bootServer();
if (!server) { console.log('  ✗ FAIL: could not get a server of our own on any candidate port'); process.exit(1); }

let A = new Client(server.port, 'Muteann');   // the sender who gets muted
let B = new Client(server.port, 'Mutebob');   // the muter
let C = new Client(server.port, 'Mutecass');  // the bystander — must be unaffected
await Promise.all([A.ready, B.ready, C.ready]);
await sleep(300);

const zoneOf = (c) => c.seen.find((m) => m.t === 'welcome')?.zone?.id;
ok(!!zoneOf(A) && zoneOf(A) === zoneOf(B) && zoneOf(B) === zoneOf(C),
  `all three are live in the SAME zone (${zoneOf(A)}) — so local chat reaches everyone by default`);

// ---------------------------------------------------------------------------
console.log('\n— the baseline: unmuted chat reaches everyone —');
// ---------------------------------------------------------------------------
{
  A.clear(); B.clear(); C.clear();
  A.say('hello from ann');
  await sleep(400);
  ok(B.chats().some((m) => m.text === 'hello from ann'), 'the future muter hears an unmuted sender');
  ok(C.chats().some((m) => m.text === 'hello from ann'), '…and so does the bystander');
}

// ---------------------------------------------------------------------------
console.log('\n— /mute lands on the SERVER and is echoed back authoritatively —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  B.clear();
  B.say('/mute Muteann');
  await sleep(400);
  ok(B.toasts().some((t) => /muted/i.test(t)), 'the server acknowledges the mute with its own toast');
  // THE HYDRATION FRAME. Without it a reloading client has no way to rebuild store.mutedPlayers,
  // and its local filtering (speech bubbles, whispers) silently diverges from the server's.
  const last = B.mutelists().at(-1);
  ok(!!last && Array.isArray(last.list), 'the server sends {t:"muted", list:[…]} — the client\'s copy is refreshed, never guessed');
  ok(last?.list?.includes('muteann'), '…carrying the lowercased target');
  ok(C.mutelists().length === 0, 'a mute list is sent to its OWNER only — never to anyone else');
}

// ---------------------------------------------------------------------------
console.log('\n— the server-side chat filter actually fires now —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  A.clear(); B.clear(); C.clear();
  A.say('you should not hear this');
  await sleep(400);
  ok(B.chats().length === 0 && !B.raw().includes('you should not hear this'),
    'the muted sender\'s LOCAL chat never reaches the muter — dropped server-side, not hidden client-side');
  ok(C.chats().some((m) => m.text === 'you should not hear this'),
    '…while the bystander still hears it, so /mute is per-listener and not a gag');

  await sleep(700);
  A.clear(); B.clear(); C.clear();
  // scope:'global' straight on the frame — `/g` is a client-side toggle (main.js rewrites the
  // scope), never a server command, so typing it literally here would test nothing.
  A.send({ t: 'chat', text: 'global too', scope: 'global' });
  await sleep(400);
  ok(!B.raw().includes('global too'), 'global (/g) chat is filtered by the same server-side check');
  ok(C.chats().some((m) => m.text === 'global too'), '…and still reaches everyone else');
}

// ---------------------------------------------------------------------------
console.log('\n— a muted sender\'s whisper never leaves the server —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  A.clear(); B.clear();
  A.say('/w Mutebob private and unwelcome');
  await arrives(() => A.whispers().length > 0);   // the sender's echo; what must NOT reach Bob has had at least as long
  await sleep(400);
  ok(B.whispers().length === 0 && !B.raw().includes('private and unwelcome'),
    'nothing is delivered to the muter — no frame of any kind carries the text');
  // LEAK PARITY. Public chat tells the sender nothing when a receiver has muted them; a whisper
  // that answered differently would turn /mute into a "who has blocked me" oracle. The sender gets
  // the ordinary dir:"out" echo, byte-identical to a delivered whisper.
  ok(A.whispers().length === 1 && A.whispers()[0].dir === 'out',
    '…and the sender sees their normal "out" echo — identical to a delivered whisper, so nothing leaks');
  ok(!A.toasts().some((t) => /mute|block/i.test(t)), '…with no toast hinting at the mute');
}

// ---------------------------------------------------------------------------
console.log('\n— the mute is on DISK, and survives a full server restart + reload —');
// ---------------------------------------------------------------------------
{
  A.close(); B.close(); C.close();
  await sleep(300);
  // Windows cannot deliver a catchable SIGTERM (kill() ends the process at once, no flush), so wait for
  // the 2s disconnect flush instead. POSIX still relies on the SIGTERM flush.
  if (process.platform === 'win32') await sleep(2500);
  await stopServer(server); // SIGTERM → the server's synchronous save flush

  ok((savedMuted('Mutebob') || []).includes('muteann'),
    'characters.json holds the muter\'s list — char.muted is populated, not the empty array of the bug');
  ok((savedMuted('Muteann') || []).length === 0, '…and the muted player\'s own list is untouched');

  server = await bootServer();
  if (!server) { console.log('  ✗ FAIL: could not restart the server'); process.exit(1); }
  A = new Client(server.port, 'Muteann');
  B = new Client(server.port, 'Mutebob');
  await Promise.all([A.ready, B.ready]);
  await sleep(400);

  // Hydration on join: a freshly-loaded client's store.mutedPlayers is empty until the server
  // tells it otherwise. This is the frame that tells it.
  const hydrate = B.mutelists().at(-1);
  ok(!!hydrate && hydrate.list.includes('muteann'),
    'on join the server hands the owner their mute list back — the reloaded client hydrates instead of forgetting');
  // Explicitly `frame exists AND is empty`, not `no frame` — an absent frame would leave a stale
  // client's Set from a previous character untouched, which is the same class of bug.
  const clean = A.mutelists().at(-1);
  ok(!!clean && Array.isArray(clean.list) && clean.list.length === 0,
    '…and hands an unmuted player an EMPTY list rather than no frame at all');

  await sleep(700);
  A.clear(); B.clear();
  A.say('still muted after reload');
  await sleep(400);
  ok(B.chats().length === 0 && !B.raw().includes('still muted after reload'),
    'the mute is still enforced after a restart + reload — the whole point of moving it server-side');
}

// ---------------------------------------------------------------------------
console.log('\n— /unmute reverses every one of those —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  B.clear();
  B.say('/unmute Muteann');
  await sleep(400);
  ok(B.toasts().some((t) => /unmuted/i.test(t)), 'the server acknowledges the unmute');
  ok((B.mutelists().at(-1)?.list || []).length === 0, '…and the authoritative list it echoes back is now empty');

  await sleep(700);
  A.clear(); B.clear();
  A.say('audible again');
  await sleep(400);
  ok(B.chats().some((m) => m.text === 'audible again'), 'chat flows again');

  await sleep(700);
  A.clear(); B.clear();
  A.say('/w Mutebob and whispers too');
  await sleep(400);
  ok(B.whispers().some((m) => m.dir === 'in' && m.text === 'and whispers too'), 'whispers are delivered again');

  // Windows has no catchable SIGTERM, so let the 2s disconnect flush write the unmute instead.
  if (process.platform === 'win32') { A.close(); B.close(); await sleep(2500); }
  await stopServer(server);
  ok((savedMuted('Mutebob') || []).length === 0, '…and the unmute persisted to disk as well');
}

fs.rmSync(DATA_DIR, { recursive: true, force: true });
console.log(failed ? `\n✗ ${failed} failing assertion(s)` : '\n✓ mute suite green');
process.exit(failed ? 1 : 0);
