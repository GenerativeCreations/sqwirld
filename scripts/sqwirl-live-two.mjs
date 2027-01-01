#!/usr/bin/env node
// sqwirl-live-two.mjs: two REAL clients on a local server, one leaps and glides, the other watches.
//
// The sqwirl leap-glide lane's live check: nothing in the sqwirl program had been played in the real
// client, so this runs the actual game (server/index.js on a private DATA_DIR, the real page, two guests
// in two isolated browser contexts of ONE headless Chrome), drives the leaper through the client's own
// input path (synthetic keydown / keyup, exactly what a keyboard sends, as scripts/leap-proof.mjs does),
// and takes a still from each screen: the leaper's own view mid-glide, and the watcher's view of it
// (a remote glider, posed from the wire). No screencast, no frame dump. Console errors and uncaught
// exceptions from both pages are collected and printed.
//
// Usage: node scripts/sqwirl-live-two.mjs --out DIR [--port 9872]
// Ports: the server on --port (default 9872), Chrome's debugger on port + 1, inside the lane's window.
// Everything it starts it stops, by the handle it started it with.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { inputBrowser, SILENT_ARGS } from './input-browser.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const OUT = flag('--out');
if (!OUT) { console.error('usage: node scripts/sqwirl-live-two.mjs --out DIR [--port 9872]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PORT = Number(flag('--port', 9872)), CDP = PORT + 1;
if (!(PORT >= 9800 && PORT <= 9998 && PORT % 10 <= 8)) { console.error(`ports ${PORT}/${CDP} are not inside one lane's window`); process.exit(2); }
// Keys and clicks go to Playwright's headless shell, never the Chrome app (on macOS it beeps through
// the speakers for every unhandled key). $CHROME overrides; the Chrome app is refused.
const CHROME = inputBrowser();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwlive-data-'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwlive-chrome-'));
const server = spawn(process.execPath, [path.join(HERE, 'server/index.js')], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: data }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
let chrome = null;
let serverGone = false;
server.on('exit', () => { serverGone = true; });
const cleanup = () => {
  try { if (chrome) chrome.kill(); } catch {}
  try { if (!serverGone) server.kill(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
};
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

const errors = [];
try {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch {} await sleep(250); }
  // the real GPU, not SwiftShader (scripts/leap-proof.mjs: the game crawls on software GL); a small
  // viewport; the renderer kept awake for both tabs
  chrome = spawn(CHROME, ['--headless', ...SILENT_ARGS, '--use-angle=metal', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--window-size=800,600', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
  let version = null;
  for (let i = 0; i < 80 && !version; i++) { try { version = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch { await sleep(250); } }
  const browser = new WebSocket(version.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 << 20 });
  await new Promise((r, j) => { browser.on('open', r); browser.on('error', j); });
  let mid = 0; const pend = new Map();
  const listeners = new Map();
  browser.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
    if (m.sessionId && listeners.has(m.sessionId)) listeners.get(m.sessionId)(m);
  });
  const call = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++mid; pend.set(id, { res, rej }); browser.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); });
  // two isolated contexts: two guests with their own storage, in one Chrome
  const open = async (name) => {
    const { browserContextId } = await call('Target.createBrowserContext');
    const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    listeners.set(sessionId, (m) => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(`${name}: exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`${name}: console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${name}: log: ${m.params.entry.text}`);
    });
    const s = (method, params) => call(method, params, sessionId);
    await s('Page.enable'); await s('Runtime.enable'); await s('Log.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
    await s('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evalJs = async (expression) => { const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
    await s('Page.navigate', { url: `http://127.0.0.1:${PORT}/?door=guest` });
    let joined = false;
    for (let i = 0; i < 80 && !joined; i++) { await sleep(500); joined = !!(await evalJs(`(async () => { try { const s = await import('/js/state.js'); return !!(s.store.joined && s.store.me && s.store.dungeon); } catch { return false; } })()`).catch(() => false)); }
    if (!joined) throw new Error(`${name}: the guest never joined`);
    return { name, s, evalJs };
  };
  const sweep = `(() => { for (const b of document.querySelectorAll('button')) { const t = (b.textContent || '').trim(); if (/^(got it|ok|okay|close|continue|let's go|lets go|skip)$/i.test(t) && b.offsetParent) b.click(); } return 1; })()`;
  const leaper = await open('leaper');
  const watcher = await open('watcher');
  for (let i = 0; i < 6; i++) { await leaper.evalJs(sweep); await watcher.evalJs(sweep); await sleep(400); }
  // the frame clock, so a still is taken on a rendered frame rather than after a fixed sleep
  const frames = (c, n) => c.evalJs(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(1) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
  const where = (c) => c.evalJs(`(async () => { const s = await import('/js/state.js'); const m = s.store.me; return { id: s.store.myId ?? m.id, x: +m.x.toFixed(2), z: +m.z.toFixed(2), y: +m.y.toFixed(2), jumping: !!m.jumping, leaping: !!m.leaping, gliding: !!m.gliding }; })()`);
  // the leaper walks to the watcher, so the watcher's camera has it in frame
  const input = (keysJs) => leaper.evalJs(`(() => { const KEYS = { W:['KeyW','w'], A:['KeyA','a'], S:['KeyS','s'], D:['KeyD','d'], SP:['Space',' '] }; const press = (n, down) => { const [code, key] = KEYS[n]; const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key, bubbles: true, cancelable: true }); window.dispatchEvent(ev); document.dispatchEvent(ev); }; ${keysJs}; return 1; })()`);
  const a0 = await where(leaper), b0 = await where(watcher);
  console.log('leaper at', a0, 'watcher at', b0);
  // 1. A LEAP: hold a direction, tap jump (the leap launches on the release), keep the direction held
  await input(`press('D', true)`); await frames(leaper, 20);
  await input(`press('SP', true)`); await frames(leaper, 6); await input(`press('SP', false)`);
  let reach = null;
  for (let i = 0; i < 90; i++) { await frames(leaper, 1); const st = await where(leaper); if (st.leaping) reach = st; if (reach && !st.jumping) break; }
  await input(`press('D', false)`);
  await frames(leaper, 20);
  // 2. A GLIDE: tap jump, press it again and HOLD through the apex (the wings open at jumpVel <= 0.5),
  // steering back toward the watcher
  await input(`press('A', true)`); await frames(leaper, 10);
  await input(`press('SP', true)`); await frames(leaper, 5); await input(`press('SP', false)`); await frames(leaper, 8);
  await input(`press('SP', true)`);
  let glided = null;
  for (let i = 0; i < 90; i++) { await frames(leaper, 1); const st = await where(leaper); if (st.gliding) { glided = st; break; } }
  const shot = async (c, file) => { const r = await c.s('Page.captureScreenshot', { format: 'jpeg', quality: 82 }); fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64')); return file; };
  // the stills are kept from the glide frame nearest the watcher (its camera is centred on the
  // watcher): each check that is nearer than the last overwrites both files
  let best = Infinity;
  for (let i = 0; i < 40; i++) {
    const st = await where(leaper);
    if (!st.gliding) break;
    const d = Math.hypot(st.x - b0.x, st.z - b0.z);
    if (d < best) { best = d; glided = { ...st, fromWatcher: +d.toFixed(2) }; await shot(watcher, 'live-watcher-sees-glider.jpg'); await shot(leaper, 'live-leaper-gliding.jpg'); }
    await frames(leaper, 3);
  }
  // the watcher first (the remote glider is posed from snapshots ~100 ms behind), then the leaper
  const remoteSeen = await watcher.evalJs(`(async () => { const s = await import('/js/state.js'); const out = []; for (const [id, rp] of s.store.remotePlayers) out.push({ id, gliding: !!rp.gliding, membrane: !!(rp.entity && rp.entity.patagium && rp.entity.patagium.skinOn) }); return out; })()`).catch((e) => String(e));
  const f1 = 'live-watcher-sees-glider.jpg', f2 = 'live-leaper-gliding.jpg';
  const meMembrane = await leaper.evalJs(`(async () => { const s = await import('/js/state.js'); const ent = s.store.me.entity; return ent && ent.patagium ? ent.patagium.skinOn : 'n/a'; })()`).catch((e) => String(e));
  await input(`press('SP', false); press('A', false)`);
  await frames(leaper, 60);
  console.log(JSON.stringify({ leapSeen: !!reach, glided, remoteSeen, meMembrane, stills: [f1, f2] }, null, 1));
} catch (e) {
  console.error('live check failed:', e.message);
  process.exitCode = 1;
}
console.log(errors.length ? `console errors (${errors.length}):\n  ${errors.slice(0, 20).join('\n  ')}` : 'console errors: none');
if (/Error|error/.test(serverLog.split('\n').filter((l) => !/DATA_DIR|warn/i.test(l)).join('\n'))) console.log('server log mentions errors:\n' + serverLog.split('\n').filter((l) => /error/i.test(l)).slice(0, 10).join('\n'));
// stop the server and wait for it (it saves on SIGTERM), then make sure
try { if (chrome) chrome.kill(); } catch {}
if (!serverGone) { server.kill('SIGTERM'); for (let i = 0; i < 40 && !serverGone; i++) await sleep(250); if (!serverGone) server.kill('SIGKILL'); }
cleanup();
process.exit(process.exitCode || 0);
