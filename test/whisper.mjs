// X-2 WHISPERS — the wire suite.
//
// A private message is only private if you can PROVE the third person in the room got nothing.
// Everything else about /w (aliases, /r, the offline toast, the filter) is ordinary feature
// testing; the load-bearing assertion in this file is the one with THREE live sockets in the same
// zone, where a naive `broadcastZone`/`broadcastAll` delivery passes every other test in the file
// and fails only here. That's the proven-fail: with whisperTo's two direct sends swapped for a
// broadcast, the "a third player in the same zone receives NOTHING" block goes red and the rest
// stays green (see scratchpad wave115/x2/proven-fail.txt).
//
// The other three gates, all end-to-end over real sockets against the real server:
//   · offline target → the friendly toast, and no delivery anywhere
//   · mute in BOTH directions — they muted you (silent drop, no oracle) and you muted them
//     (out-loud refusal, since that's the sender's own state)
//   · the 600ms chat budget is SHARED — a public line and a whisper spend the same one, through
//     both the {t:'chat'} slash door and the {t:'whisper'} wire door
//
// Run: node test/whisper.mjs

import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Wait for something that must arrive, for as long as a busy machine may take (the checks that something must NOT arrive keep
// their fixed waits). Says how late it was, so a slow run can be told from a lost message.
const arrives = async (seen, ms = 4000) => { const t0 = Date.now(); while (!seen() && Date.now() - t0 < ms) await sleep(20); const t = Date.now() - t0; if (t > 400) console.log(`    (arrived after ${t} ms)`); return seen(); };

// PORT DISCIPLINE — this cost an hour of chasing a ghost, so it is spelled out.
// A fixed port base means an ORPHANED server from an earlier run (or another checkout) answers
// /healthz on that port, and a suite that treats "something answered" as "my server is up" then
// runs every assertion against SOMEONE ELSE'S BUILD. That failure is invisible and it lies in the
// dangerous direction: the sabotaged proven-fail run passed, because the code under test was never
// the code being exercised. Two rules follow:
//   1. Pick a port that is unlikely to be squatted — checkout-derived base + a per-run offset.
//   2. Never infer readiness from /healthz alone. Wait for OUR OWN CHILD to print its own boot
//      line naming the port it bound. Only that ties the socket to this process's build.
const live = new Set(); // every child we spawned, so an early exit can't orphan one

function startServer(port, nonce, extraEnv = {}) {
  const dataDir = `${sqwTmpdir()}/sqw-whisper-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  const srv = spawn('node', ['server/index.js'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', TEST_NONCE: nonce, DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, dataDir, srv, err: '', out: '', exited: false };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.on('exit', () => { state.exited = true; });
  live.add(state);
  return state;
}
function cleanup(state) {
  live.delete(state);
  try { state.srv.kill(); } catch { /* already gone */ }
  try { fs.rmSync(state.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}
process.on('exit', () => { for (const s of live) { try { s.srv.kill(); } catch { /* gone */ } } });

const healthz = (port) => new Promise((res) => {
  http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); })
    .on('error', () => res(null));
});
// Boot a server on a port WE verified our own child bound. Returns null if every candidate is
// squatted, rather than silently testing against a stranger.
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
  if (await waitReady(state)) return state;
  cleanup(state);
  return null;
}

// A client that STAYS CONNECTED (smoke.mjs's session helper closes after 250ms, which can't hold
// three players in a zone at once — and "three players in a zone at once" is the whole point).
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
  say(text) { this.send({ t: 'chat', text, scope: 'local' }); }   // slash commands ride here too
  clear() { this.seen.length = 0; }
  whispers() { return this.seen.filter((m) => m.t === 'whisper'); }
  toasts() { return this.seen.filter((m) => m.t === 'toast').map((m) => m.msg); }
  // Everything this socket received, flattened to text — the honest way to ask "did ANY frame,
  // of any kind, carry the secret to this client?" rather than only checking the frames we expect.
  raw() { return JSON.stringify(this.seen); }
  close() { try { this.ws.close(); } catch { /* already gone */ } }
}

const server = await bootServer();
if (!server) { console.log('  ✗ FAIL: could not get a server of our own on any candidate port'); process.exit(1); }

const A = new Client(server.port, 'Whisperann');
const B = new Client(server.port, 'Whisperbob');
const C = new Client(server.port, 'Whispercass');
await Promise.all([A.ready, B.ready, C.ready]);
await sleep(300);

// The joining zone rides inside `welcome` (server/game.js: `zone: zonePayload(zone, p)`).
const zoneOf = (c) => c.seen.find((m) => m.t === 'welcome')?.zone?.id;
ok(A.seen.some((m) => m.t === 'welcome') && B.seen.some((m) => m.t === 'welcome') && C.seen.some((m) => m.t === 'welcome'),
  'three clients are joined and live at the same time');
ok(!!zoneOf(A) && zoneOf(A) === zoneOf(B) && zoneOf(B) === zoneOf(C),
  `…and all three are in the SAME zone (${zoneOf(A)}) — so a naive broadcast would reach the bystander`);

// ---------------------------------------------------------------------------
console.log('\n— THE PROVEN-FAIL: a whisper reaches the target and NOBODY else —');
// ---------------------------------------------------------------------------
const SECRET = 'acorn stash behind the third stump';
{
  A.clear(); B.clear(); C.clear();
  A.say(`/w Whisperbob ${SECRET}`);
  await sleep(400);

  const inbound = B.whispers();
  ok(inbound.length === 1, `the target received exactly one whisper frame (got ${inbound.length})`);
  ok(inbound[0]?.dir === 'in' && inbound[0]?.name === 'Whisperann' && inbound[0]?.text === SECRET,
    '…carrying dir:"in", the sender name, and the exact text');

  const echo = A.whispers();
  ok(echo.length === 1 && echo[0].dir === 'out' && echo[0].name === 'Whisperbob' && echo[0].text === SECRET,
    'the sender gets its own dir:"out" echo, so the chat log can show "To «Whisperbob»:"');

  // THE assertion. Against a broadcastZone/broadcastAll delivery this is the block that fails.
  ok(C.whispers().length === 0, 'the BYSTANDER in the same zone received no whisper frame at all');
  ok(!C.raw().includes(SECRET), '…and the secret text appears in NO frame of any kind on their socket');
  ok(!C.seen.some((m) => m.t === 'chat' && String(m.text || '').includes(SECRET)),
    '…specifically: the whisper never entered zone chat');
  ok(!C.seen.some((m) => m.t === 'ev' && String(JSON.stringify(m)).includes(SECRET)),
    '…and never rode out as a speech-bubble/event either');
}

// ---------------------------------------------------------------------------
console.log('\n— aliases, /r, and the multi-word-name split —');
// ---------------------------------------------------------------------------
{
  await sleep(700); // the shared 600ms budget — see the rate-budget block below
  B.clear(); A.clear();
  A.say('/whisper Whisperbob alias one');
  ok(await arrives(() => B.whispers().some((m) => m.text === 'alias one')), '/whisper is an alias for /w');
  await sleep(400);

  await sleep(700);
  B.clear();
  A.say('/msg Whisperbob alias two');
  ok(await arrives(() => B.whispers().some((m) => m.text === 'alias two')), '/msg is an alias for /w');
  await sleep(400);

  await sleep(700);
  A.clear(); C.clear();
  B.say('/r replying to ann');
  await sleep(400);
  ok(A.whispers().some((m) => m.dir === 'in' && m.name === 'Whisperbob' && m.text === 'replying to ann'),
    '/r replies to the last whisper RECEIVED, without naming the target');
  ok(C.whispers().length === 0, '…and the reply is just as private as the whisper that prompted it');

  await sleep(700);
  C.clear();
  C.say('/r nobody has whispered me');
  await sleep(300);
  ok(C.toasts().some((t) => /no one has whispered you/i.test(t)),
    '/r with no one to reply to explains itself instead of failing silently');

  // Spacing is prose, not tokens: parts.join(' ') would reflow this and a multi-word name would
  // be split down the middle.
  await sleep(700);
  B.clear();
  A.say('/w Whisperbob spaced   out   text');
  await sleep(400);
  ok(B.whispers().some((m) => m.text === 'spaced   out   text'), 'the message body keeps its own spacing');
}

// ---------------------------------------------------------------------------
console.log('\n— the offline target gets a friendly toast, not a void —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  A.clear(); B.clear(); C.clear();
  A.say('/w Nobodyhome are you there');
  await sleep(300);
  ok(A.toasts().some((t) => /isn.t in the oak right now/i.test(t)),
    'an offline/unknown target toasts "«name» isn\'t in the oak right now."');
  ok(A.whispers().length === 0, '…with no phantom "To «name»:" echo suggesting it landed');
  ok(!B.raw().includes('are you there') && !C.raw().includes('are you there'),
    '…and a misfired whisper is not broadcast to the zone as chat');
}

// ---------------------------------------------------------------------------
console.log('\n— the chat filter applies to whispers too —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  A.clear(); B.clear();
  A.say('/w Whisperbob you absolute fuck');
  await sleep(300);
  ok(A.toasts().some((t) => /keep it friendly/i.test(t)), 'a blocked word is refused with the SAME toast public chat uses');
  ok(B.whispers().length === 0, '…and nothing is delivered — index.js runs checkChat AFTER the parser, so a consumed command must filter itself');

  await sleep(700);
  B.clear();
  A.say('/w Whisperbob look at that peacock');
  await sleep(400);
  ok(B.whispers().some((m) => m.text === 'look at that peacock'),
    "…and the ALLOW rescue still works, so ordinary words aren't collateral");
}

// ---------------------------------------------------------------------------
console.log('\n— mute is respected in BOTH directions —');
// ---------------------------------------------------------------------------
{
  // Direction 1: the RECIPIENT muted the sender. Public chat drops the line for that receiver and
  // tells the sender nothing; a whisper must behave identically or /mute becomes a "who blocked
  // me" oracle.
  await sleep(700);
  B.say('/mute Whisperann');
  await sleep(400);
  ok(B.toasts().some((t) => /muted/i.test(t)), 'the recipient can /mute the sender (existing A7 command, unchanged)');

  await sleep(700);
  A.clear(); B.clear();
  A.say('/w Whisperbob you should not see this');
  await sleep(400);
  ok(B.whispers().length === 0 && !B.raw().includes('you should not see this'),
    'a muted sender\'s whisper is not delivered to the muter');
  ok(A.whispers().length === 1 && A.whispers()[0].dir === 'out',
    '…and the sender still sees their own echo — no "you have been blocked" oracle');

  await sleep(700);
  B.say('/unmute Whisperann');
  await sleep(400);

  // Direction 2: the SENDER muted the target. Refusing out loud is safe here (it's the sender's
  // own state) and silence would look exactly like a delivered whisper.
  await sleep(700);
  A.say('/mute Whisperbob');
  await sleep(400);
  await sleep(700);
  A.clear(); B.clear();
  A.say('/w Whisperbob i muted you but here goes');
  await sleep(400);
  ok(A.toasts().some((t) => /you.ve muted/i.test(t)), "whispering someone YOU muted is refused with an explanation");
  ok(A.whispers().length === 0, '…no "To «name»:" echo, because nothing was sent');
  ok(B.whispers().length === 0 && !B.raw().includes('i muted you but here goes'), '…and nothing reaches them');

  await sleep(700);
  A.say('/unmute Whisperbob');
  await sleep(400);
}

// ---------------------------------------------------------------------------
console.log('\n— the {t:"whisper"} wire message: the second door, same rules —');
// ---------------------------------------------------------------------------
{
  await sleep(700);
  A.clear(); B.clear(); C.clear();
  A.send({ t: 'whisper', to: 'Whisperbob', text: 'straight down the wire' });
  await sleep(400);
  ok(B.whispers().some((m) => m.dir === 'in' && m.name === 'Whisperann' && m.text === 'straight down the wire'),
    'a {t:"whisper", to, text} frame delivers exactly like the slash command');
  ok(C.whispers().length === 0 && !C.raw().includes('straight down the wire'),
    '…and is just as invisible to the bystander');

  await sleep(700);
  A.clear();
  A.send({ t: 'whisper', to: 'Nobodyhome', text: 'anyone home' });
  await sleep(300);
  ok(A.toasts().some((t) => /isn.t in the oak right now/i.test(t)), '…and shares the offline toast');
}

// ---------------------------------------------------------------------------
console.log('\n— one rate budget, shared with public chat —');
// ---------------------------------------------------------------------------
{
  // A whisper immediately after a public line must be dropped. If whispers had their own counter
  // (or none), /w would simply double a spammer's effective throughput.
  await sleep(700);
  A.clear(); B.clear();
  A.say('a public line');
  A.say('/w Whisperbob rate burst one');
  await sleep(400);
  ok(B.whispers().length === 0 && !B.raw().includes('rate burst one'),
    'a whisper fired inside the 600ms window right after a public line is dropped');

  // …and the reverse: a public line right after a whisper is dropped too.
  await sleep(700);
  A.clear(); B.clear(); C.clear();
  A.say('/w Whisperbob rate burst two');
  A.say('a public line that should be swallowed');
  await sleep(400);
  ok(B.whispers().some((m) => m.text === 'rate burst two'), 'the first of the pair (the whisper) goes through');
  ok(!C.raw().includes('a public line that should be swallowed'),
    '…and the public line inside its window is dropped — the budget is genuinely one pool');

  // The {t:'whisper'} door spends the same pool, not a second one.
  await sleep(700);
  A.clear(); B.clear();
  A.say('another public line');
  A.send({ t: 'whisper', to: 'Whisperbob', text: 'wire burst' });
  await sleep(400);
  ok(B.whispers().length === 0 && !B.raw().includes('wire burst'),
    'the wire door is gated by the SAME p.lastChatAt stamp the chat case sets');

  // Sanity: once the window passes, whispers flow again (the budget throttles, never bans).
  await sleep(800);
  B.clear();
  A.say('/w Whisperbob after the window');
  await sleep(400);
  ok(B.whispers().some((m) => m.text === 'after the window'), 'past the window the channel is open again');
}

// ---------------------------------------------------------------------------
console.log('\n— old-client degrade + no server-side content logging —');
// ---------------------------------------------------------------------------
{
  // A client compiled before this feature has no `case 'whisper'`. That is only SAFE because
  // net.js's handleMessage switch has no `default:` clause — an unknown `t` falls straight
  // through and the frame is ignored. Pin that, because adding a throwing default later would
  // turn every additive message kind into a client crash.
  const net = fs.readFileSync('public/js/net.js', 'utf8');
  const body = net.slice(net.indexOf('function handleMessage'));
  const switchBody = body.slice(0, body.indexOf('\n}\n'));
  ok(!/\n\s*default\s*:/.test(switchBody),
    'net.js handleMessage has no `default:` — an old client ignores an unknown `t` instead of throwing');
  ok(/case 'whisper'/.test(net), '…and the new client does have the case');
  ok(/try \{ handleMessage\(JSON\.parse\(ev\.data\)\)/.test(net),
    '…with the whole dispatch inside a try/catch as a second net');

  // Content logging must MIRROR public chat, and public chat logs nothing. The server's stdout
  // for this whole run must not contain a single whisper body.
  const leaked = [SECRET, 'replying to ann', 'straight down the wire', 'after the window'].filter((s) => server.out.includes(s) || server.err.includes(s));
  ok(leaked.length === 0, `no whisper body reached the server log (public chat logs none either); leaked: ${JSON.stringify(leaked)}`);
}

A.close(); B.close(); C.close();
await sleep(150);
cleanup(server);

console.log(failed ? `\n${failed} FAILED` : '\nAll whisper wire tests passed');
process.exit(failed ? 1 : 0);
