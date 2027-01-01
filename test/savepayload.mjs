// A level save must never fail SILENTLY at the WebSocket payload cliff.
//
// THE BUG (pre-existing). server/index.js capped WS frames at 96 KB, and the comment sized that
// against "the Drey is ~12KB". The estimate went 4x stale: hollowdeep serializes to 50,952
// compact bytes today — 52% of that cap, unedited, before anyone adds anything. And the failure
// mode is the worst one available: `ws` drops an over-cap frame BEFORE any handler runs (close
// 1009), so handleSaveZone never sees it and no 'zonesaved' reply is ever sent. The owner
// presses Save on an hour of work and nothing happens. No error, no toast, no rejection — just
// a button that quietly does nothing, and a zone that did not save.
//
// THE FIX IS BOTH HALVES, WHICH IS WHY THEY LAND TOGETHER:
//   · the cap goes 96 KB → 256 KB (WS_MAX_PAYLOAD, one shared constant so the server and the
//     editor cannot drift apart), and
//   · doSave measures the frame it is about to send and REFUSES with a legible message above
//     85% of it (savePayloadRefusal).
// The raise alone just moves the cliff; the pre-flight is what converts a silent failure into a
// refusal, at any cap, for every zone.
//
// SECURITY NOTE, stated here because it is the reviewable half: raising maxPayload raises the
// bytes one connection can make the server buffer per frame. It is not the DoS primitive — the
// rate defence is the 50 msg/s token bucket plus the per-IP connection cap, and the decode
// bound is MAX_LEVEL_CELLS, checked before a byte is allocated regardless of frame size — but
// it is security-adjacent and wants a reviewer's eye, not a rubber stamp.
//
// Run: node test/savepayload.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import { WS_MAX_PAYLOAD, SAVE_PAYLOAD_LIMIT, SAVE_PAYLOAD_WARN, savePayloadRefusal, sizeMeterLevel, kb } from '../shared/levelformat.js';

const OWNER = 'Payloadowner';
const OLD_CAP = 96 * 1024; // what shipped before this fix — the number the regression is measured against

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('save payload: the cliff is legible, not silent');

// ---------------------------------------------------------------------------
// The constants, and the measurement that says the old one was stale.
// ---------------------------------------------------------------------------
{
  ok(WS_MAX_PAYLOAD === 256 * 1024, `the WS ceiling is 256 KB (${WS_MAX_PAYLOAD} bytes)`);
  ok(SAVE_PAYLOAD_LIMIT < WS_MAX_PAYLOAD,
    `the editor refuses BELOW the transport cap (${SAVE_PAYLOAD_LIMIT} < ${WS_MAX_PAYLOAD}) — a refusal that fires after the frame is already dropped is worth nothing`);
  ok(SAVE_PAYLOAD_LIMIT > OLD_CAP,
    'and it refuses above the OLD cap, so the zones this bug was about can now actually be saved');

  ok(savePayloadRefusal('drey', 1024) === null, 'an ordinary save is not refused');
  ok(savePayloadRefusal('drey', SAVE_PAYLOAD_LIMIT) === null, 'exactly at the limit is still allowed (no off-by-one panic)');
  const msg = savePayloadRefusal('hollowdeep', SAVE_PAYLOAD_LIMIT + 1);
  ok(typeof msg === 'string', 'one byte over is refused');
  ok(/hollowdeep/.test(msg || ''), '…the message names the ZONE, so the owner knows which one to trim');
  ok(/KB/.test(msg || '') && /\d/.test(msg || ''), '…and names the numbers, so they know how much has to come out');
  ok(/save again|Remove/.test(msg || ''), '…and says what to do about it');
}

// Every shipped level, measured as the compact frame doSave would actually send.
{
  const dir = 'shared/levels';
  const rows = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const zone = f.replace(/\.json$/, '');
    const { _meta, ...canonical } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    rows.push({ zone, bytes: JSON.stringify({ t: 'savezone', zone, dungeon: canonical, mode: 'save' }).length });
  }
  rows.sort((a, b) => b.bytes - a.bytes);
  const biggest = rows[0];
  ok(rows.length > 0, `measured ${rows.length} shipped levels; biggest is ${biggest.zone} at ${biggest.bytes} bytes`);
  ok(biggest.bytes > OLD_CAP / 2,
    `THE STALENESS, QUANTIFIED: ${biggest.zone} already sits at ${(biggest.bytes / OLD_CAP * 100).toFixed(1)}% of the OLD 96 KB cap, unedited — a few thousand more heights entries reached the cliff`);
  ok(rows.every((r) => savePayloadRefusal(r.zone, r.bytes) === null),
    '…and no shipped level is refused by the new pre-flight — the guard bites on runaway documents, not on the game');
}

// ---------------------------------------------------------------------------
// SOURCE CONTRACT: one constant, and the pre-flight really runs before the send.
// ---------------------------------------------------------------------------
console.log('\nsource contract: one shared number, checked before the frame leaves');
{
  const index = fs.readFileSync('server/index.js', 'utf8');
  ok(/maxPayload:\s*WS_MAX_PAYLOAD/.test(index),
    'server/index.js sets maxPayload from the SHARED constant, not a local literal the editor can never see');
  ok(/import\s*\{[^}]*WS_MAX_PAYLOAD[^}]*\}\s*from\s*'\.\.\/shared\/levelformat\.js'/.test(index),
    '…imported from shared/levelformat.js — the module both sides already share');
  ok(!/maxPayload:\s*\d/.test(index), 'no numeric literal is left behind to drift');

  const editor = fs.readFileSync('public/js/editor.js', 'utf8');
  const ds = editor.slice(editor.indexOf('function doSave('));
  const body = ds.slice(0, ds.indexOf('\nexport function onServerSaved'));
  const pre = body.indexOf('savePayloadRefusal(');
  const send = body.indexOf('ctx.netSend(');
  ok(pre >= 0, 'doSave calls savePayloadRefusal');
  ok(pre >= 0 && send > pre, 'contract: the pre-flight runs BEFORE ctx.netSend — measuring after the send would measure nothing');
  ok(/if \(refusal\)/.test(body) && /return;/.test(body), 'contract: a refusal RETURNS instead of sending — it is a refusal, not a warning');

  // The toolbar SIZE METER (the ongoing-usage ask) must measure through the exact same
  // function doSave's pre-flight does — the whole point is that the meter can never read
  // "you're fine" for a save that's about to be refused. editor.js can't be imported here (it
  // pulls in three.js + a live DOM), so this pins the SOURCE contract the way the block above
  // does: one shape-building function, one measuring function, both call sites using it.
  ok((editor.match(/function buildSaveMsg\(/g) || []).length === 1,
    'buildSaveMsg (the savezone message shape) is defined exactly once');
  ok((editor.match(/function measureSaveBytes\(/g) || []).length === 1,
    'measureSaveBytes (the byte count) is defined exactly once — not re-implemented per call site');
  ok(/const msg = buildSaveMsg\(/.test(body), 'doSave builds its message via buildSaveMsg, not an inline literal that could drift from it');
  const meterStart = editor.indexOf('function updateSizeMeter(');
  const meterBody = editor.slice(meterStart, editor.indexOf('\nfunction tileInfo(', meterStart));
  ok(/measureSaveBytes\(/.test(meterBody), 'updateSizeMeter reads its number from measureSaveBytes — the SAME function doSave refuses on');
  ok(/sizeMeterLevel\(/.test(meterBody), 'updateSizeMeter classifies via the shared sizeMeterLevel, not a re-derived percentage');
  const afterEditBody = editor.slice(editor.indexOf('function afterEdit('), editor.indexOf('\nfunction validate('));
  ok(/updateSizeMeter\(\)/.test(afterEditBody), 'afterEdit() calls updateSizeMeter() — recomputed on every committed edit, per the ask');
  ok(!/requestAnimationFrame[\s\S]{0,400}updateSizeMeter\(/.test(editor), 'the meter is not wired to a per-frame loop — afterEdit only');
}

// ---------------------------------------------------------------------------
// SIZE METER: behavioral pins on the shared classifier (shared/levelformat.js) both doSave's
// pre-flight and the editor's toolbar meter read — the boundary values themselves, and the
// no-drift property that sizeMeterLevel === 'hot' exactly when savePayloadRefusal refuses.
// ---------------------------------------------------------------------------
console.log('\nsize meter: same numbers as the pre-flight, boundaries pinned');
{
  ok(SAVE_PAYLOAD_WARN < SAVE_PAYLOAD_LIMIT, `warn (${SAVE_PAYLOAD_WARN} B) sits below the refusal limit (${SAVE_PAYLOAD_LIMIT} B) — there is an actual warning window`);
  ok(SAVE_PAYLOAD_WARN === Math.floor(WS_MAX_PAYLOAD * 0.70), 'warn sits at 70% of the WS ceiling, matching "normal below 70%"');

  ok(sizeMeterLevel(0) === 'normal', 'an empty save reads normal');
  ok(sizeMeterLevel(SAVE_PAYLOAD_WARN) === 'normal', 'exactly at the warn threshold is still normal (no off-by-one)');
  ok(sizeMeterLevel(SAVE_PAYLOAD_WARN + 1) === 'warn', 'one byte past warn flips to warn');
  ok(sizeMeterLevel(SAVE_PAYLOAD_LIMIT) === 'warn', 'exactly at the refusal limit is still warn, not hot (no off-by-one)');
  ok(sizeMeterLevel(SAVE_PAYLOAD_LIMIT + 1) === 'hot', 'one byte past the refusal limit flips to hot');

  // THE NO-DRIFT PROPERTY (the actual point of this feature): 'hot' must fire exactly when
  // savePayloadRefusal would refuse, for any byte count — not just the boundary values above.
  // If the two ever disagreed the meter could read green for a save about to be rejected.
  const samples = [0, 1024, SAVE_PAYLOAD_WARN, SAVE_PAYLOAD_WARN + 1, SAVE_PAYLOAD_LIMIT, SAVE_PAYLOAD_LIMIT + 1, WS_MAX_PAYLOAD, WS_MAX_PAYLOAD * 2];
  ok(samples.every((b) => (sizeMeterLevel(b) === 'hot') === (savePayloadRefusal('drey', b) !== null)),
    'for every sampled byte count, sizeMeterLevel === \'hot\' iff savePayloadRefusal actually refuses');

  // Same invariant, exercised on real data: every shipped level, measured exactly as the meter
  // would measure it (measureSaveBytes' own shape — see the source-contract block above).
  const dir = 'shared/levels';
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const zone = f.replace(/\.json$/, '');
    const { _meta, ...canonical } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const bytes = JSON.stringify({ t: 'savezone', zone, dungeon: canonical, mode: 'save' }).length;
    ok((sizeMeterLevel(bytes) === 'hot') === (savePayloadRefusal(zone, bytes) !== null),
      `${zone}: meter classification and pre-flight refusal agree at its real measured size (${bytes} B)`);
  }

  ok(kb(1024) === '1.0 KB', 'kb() formats KB with one decimal — the unit both the meter and the refusal message use (KB-scale caps, deliberately no MB switching)');
  ok(kb(1536) === '1.5 KB', 'kb() rounds to one decimal, not a bare integer');
}

// ---------------------------------------------------------------------------
// THE WIRE PROVEN-FAIL: an over-96-KB savezone now reaches the handler and is answered.
// Under the old cap the socket is closed with 1009 and NO 'zonesaved' is ever sent — the whole
// bug in one observation. Real server, real socket (test/admintp.mjs's harness idiom).
// ---------------------------------------------------------------------------
console.log('\nwire: an oversized save is answered instead of vanishing');

const liveKids = new Set();
process.on('exit', () => { for (const s of liveKids) { try { s.srv.kill(); } catch { /* gone */ } } });
const healthz = (port) => new Promise((res) => {
  http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); }).on('error', () => res(null));
});
// PORT DISCIPLINE (test/whisper.mjs's): a fixed port means an ORPHANED server from another run
// answers /healthz and the suite silently tests someone else's build. Readiness is inferred
// ONLY from our own child printing the port it bound.
// ONE FREE PORT, ONCE. What stood here was a retry loop over 8 random offsets inside a
// `sha1(cwd)`-derived base, re-rolling whenever the port turned out to be taken. It was the right
// instinct (it is why this suite was not the one that broke on port 9000) but it solved the problem
// sideways: three suites derive from the SAME 41000 base and then roll randomly inside it, so two in
// one run can still collide by chance, and a retry only helps after a collision has already cost a
// boot. test/_server.mjs asks the OS for a port nobody holds, so the loop has nothing left to retry,
// and waitReady confirms the answer carries OUR TEST_NONCE rather than inferring ownership from a
// line the child printed on stdout.
async function bootServer() {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-payload-'));
  const srv = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, ...portEnv, DATA_DIR: dataDir, OWNER_NAMES: OWNER },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, out: '', err: '', exited: false };
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.on('exit', () => { state.exited = true; });
  liveKids.add(state);
  if (await waitReady(state)) return state;
  liveKids.delete(state);
  try { srv.kill(); } catch { /* gone */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  return null;
}
class Client {
  constructor(port, name) {
    this.seen = [];
    this.closed = null;
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`, { maxPayload: 4 * 1024 * 1024 });
    this.ready = new Promise((resolve) => {
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'join', name, pass: `pw-${name}-1` })));
      this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); this.seen.push(m); if (m.t === 'welcome' || m.t === 'joinfail') resolve(m); });
      this.ws.on('close', (code) => { this.closed = code; resolve(null); });
      this.ws.on('error', () => resolve(null));
    });
  }
  send(obj) { try { this.ws.send(JSON.stringify(obj)); } catch { /* socket already gone */ } }
  got(t) { return this.seen.filter((m) => m.t === t); }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

// A LEGITIMATE oversized save: the real hollowdeep document, grown past the old cap with
// ordinary cosmetic props (the same verbatim-cloned array the editor's Place-asset tool fills).
// Nothing about it is malformed — it is exactly the document the old cap silently ate.
function oversizedSave(targetBytes) {
  const { _meta, ...canonical } = JSON.parse(fs.readFileSync('shared/levels/hollowdeep.json', 'utf8'));
  const props = Array.isArray(canonical.props) ? canonical.props.slice() : [];
  const base = () => JSON.stringify({ t: 'savezone', zone: 'hollowdeep', dungeon: { ...canonical, props }, mode: 'save' }).length;
  let n = 0;
  while (base() < targetBytes) {
    for (let k = 0; k < 200; k++) props.push({ id: `pad${n++}`, kind: 'rock', tx: 2, ty: 2, rot: 0, scale: 1 });
  }
  return { t: 'savezone', zone: 'hollowdeep', dungeon: { ...canonical, props }, mode: 'save' };
}

const server = await bootServer();
if (!server) {
  ok(false, 'could not get a server of our own on any candidate port');
} else {
  // (1) Over the OLD cap, under the new one: it must be ANSWERED.
  {
    const A = new Client(server.port, OWNER);
    await A.ready;
    await sleep(300);
    const msg = oversizedSave(OLD_CAP + 24 * 1024);
    const bytes = JSON.stringify(msg).length;
    ok(bytes > OLD_CAP && bytes < SAVE_PAYLOAD_LIMIT,
      `the test frame is ${(bytes / 1024).toFixed(1)} KB — over the old 96 KB cap, under the new pre-flight limit`);
    ok(savePayloadRefusal('hollowdeep', bytes) === null, '…so the editor\'s own pre-flight would let it go');
    A.send(msg);
    await sleep(1500);
    const reply = A.got('zonesaved')[0];
    ok(!!reply,
      `THE PROVEN-FAIL: the server ANSWERS an oversized save (${reply ? `ok=${reply.ok}` : 'NO REPLY — the frame was dropped by the transport, exactly the silent failure this fixes'})`);
    ok(!!reply && reply.ok === true, `…and it actually saved (${reply ? reply.reason || 'ok' : 'n/a'})`);
    ok(A.closed === null, `…without the socket being torn down (close code ${A.closed})`);
    A.close();
    await sleep(100);
  }

  // (2) The cap was RAISED, not removed. A frame past 256 KB is still refused by the transport
  // — which is precisely why the client-side pre-flight has to exist.
  {
    const B = new Client(server.port, 'Payloadprobe');
    await B.ready;
    await sleep(300);
    const msg = oversizedSave(WS_MAX_PAYLOAD + 64 * 1024);
    const bytes = JSON.stringify(msg).length;
    ok(bytes > WS_MAX_PAYLOAD, `a ${(bytes / 1024).toFixed(1)} KB frame is over the new ceiling too`);
    ok(typeof savePayloadRefusal('hollowdeep', bytes) === 'string',
      'the editor refuses it locally with a message — the owner is TOLD, which is the whole point of the pre-flight');
    B.send(msg);
    await sleep(1200);
    ok(B.got('zonesaved').length === 0 && B.closed !== null,
      `…and if a client sends it anyway the transport still drops it (close code ${B.closed}) — the ceiling was raised, not removed`);
    B.close();
  }

  await sleep(100);
  liveKids.delete(server);
  try { server.srv.kill(); } catch { /* gone */ }
  try { fs.rmSync(server.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}

console.log(failed
  ? `\nSAVE PAYLOAD FAIL (${failed})`
  : '\n✓ the savezone cap is a shared constant, big enough for the levels we ship, and refused legibly before it is hit');
process.exit(failed ? 1 : 0);
