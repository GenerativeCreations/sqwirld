#!/usr/bin/env node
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
if (!OUT) { console.error('usage: node scripts/tree-look-live.mjs --out DIR [--port 9884] [--data DIR]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PORT = Number(flag('--port', 9884)), CDP = PORT + 1;
if (!(PORT >= 9800 && PORT <= 9998 && PORT % 10 <= 8)) { console.error(`ports ${PORT}/${CDP} are not inside one lane's window`); process.exit(2); }
// Keys and clicks go to Playwright's headless shell, never the Chrome app (on macOS it beeps through
// the speakers for every unhandled key). $CHROME overrides; the Chrome app is refused.
const CHROME = inputBrowser();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mine = (d, pre) => { if (d) { fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, pre)); } return fs.mkdtempSync(path.join(os.tmpdir(), pre)); };
const data = mine(flag('--data'), 'treelive-data-');
const profile = mine(flag('--data'), 'treelive-chrome-');

// the server, in this process (so this script holds the same module instances the handlers use)
process.env.PORT = String(PORT); process.env.HOST = '127.0.0.1'; process.env.DATA_DIR = data;
const serverLog = [];
const origLog = console.log, origErr = console.error, origWarn = console.warn;
console.log = (...a) => serverLog.push(a.join(' ')); console.warn = console.log; console.error = (...a) => serverLog.push('ERR ' + a.join(' '));
await import(path.join(HERE, 'server/index.js'));
const { S, broadcastZone } = await import(path.join(HERE, 'server/state.js'));
const LOOT = await import(path.join(HERE, 'server/loot.js'));
const GAME = await import(path.join(HERE, 'server/game.js'));
console.log = origLog; console.error = origErr; console.warn = origWarn;
const say = (...a) => origLog(...a);

let chrome = null;
const cleanup = () => {
  try { if (chrome) chrome.kill(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
};
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

const errors = [];
const results = [];
const check = (cond, msg) => { results.push([!!cond, msg]); say((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); };
try {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch {} await sleep(250); }
  // the real GPU, not SwiftShader (the game crawls on software GL); the renderer kept awake for both tabs
  chrome = spawn(CHROME, ['--headless', ...SILENT_ARGS, '--use-angle=metal', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--window-size=900,640', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
  let version = null;
  for (let i = 0; i < 80 && !version; i++) { try { version = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch { await sleep(250); } }
  const browser = new WebSocket(version.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 << 20 });
  await new Promise((r, j) => { browser.on('open', r); browser.on('error', j); });
  let mid = 0; const pend = new Map(), listeners = new Map();
  browser.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
    if (m.sessionId && listeners.has(m.sessionId)) listeners.get(m.sessionId)(m);
  });
  const call = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++mid; pend.set(id, { res, rej }); browser.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); });
  const open = async (name) => {
    const { browserContextId } = await call('Target.createBrowserContext');
    // (each in its own window: a second tab in one window is hidden, and a hidden tab's capture is a stale frame)
    const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    listeners.set(sessionId, (m) => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(`${name}: exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`${name}: console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${name}: log: ${m.params.entry.text}`);
    });
    const s = (method, params) => call(method, params, sessionId);
    await s('Page.enable'); await s('Runtime.enable'); await s('Log.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: 900, height: 640, deviceScaleFactor: 1, mobile: false });
    await s('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evalJs = async (expression) => { const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
    await s('Page.navigate', { url: `http://127.0.0.1:${PORT}/?door=guest` });
    let joined = false;
    for (let i = 0; i < 80 && !joined; i++) { await sleep(500); joined = !!(await evalJs(`(async () => { try { const s = await import('/js/state.js'); return !!(s.store.joined && s.store.me && s.store.dungeon); } catch { return false; } })()`).catch(() => false)); }
    if (!joined) throw new Error(`${name}: the guest never joined`);
    return { name, s, evalJs, targetId };
  };
  // the tutorial's cards (a fixed-position dialog has no offsetParent, so visibility is read off its rects)
  const sweep = `(() => { for (const b of document.querySelectorAll('button')) { const t = (b.textContent || '').trim(); if (/^(got it|ok|okay|close|continue|let's go|lets go|skip)$/i.test(t) && b.getClientRects().length) b.click(); } return 1; })()`;
  const carrier = await open('carrier');
  const watcher = await open('watcher');
  const frames = (c, n) => c.evalJs(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(1) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
  // THE ARRIVAL (arrival.js) plays the HUD in and then Burrnip's quest card ("A JOB FOR YOU"), on the page's
  // own clock, which a window nobody has looked at does not advance: show each window its arrival, then put
  // the card away the way a player does
  const front = async (c) => { await call('Target.activateTarget', { targetId: c.targetId }); await c.s('Page.bringToFront'); };
  const cardsUp = (c) => c.evalJs(`[...document.querySelectorAll('button')].filter((b) => b.getClientRects().length && /^got it$/i.test((b.textContent || '').trim())).length`);
  for (const c of [carrier, watcher]) {
    await front(c); await frames(c, 240);
    for (let i = 0; i < 10 && (await cardsUp(c)); i++) { await c.evalJs(sweep); await frames(c, 5); }
  }
  // (a background tab's capture can be its last composited frame: bring it to the front and let it draw)
  const shot = async (c, file) => { await front(c); await frames(c, 6); const r = await c.s('Page.captureScreenshot', { format: 'jpeg', quality: 84, captureBeyondViewport: true }); fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64')); return file; };
  const carrierId = await carrier.evalJs(`(async () => { const s = await import('/js/state.js'); return s.store.myId ?? s.store.me.id; })()`);
  const p = [...S.players.values()].find((x) => x.id === carrierId);
  if (!p) throw new Error('no server player for the carrier ' + carrierId);
  const w = [...S.players.values()].find((x) => x !== p);
  check(w && w.zone === p.zone, `(setup) the carrier (${p.id}) and the watcher (${w && w.id}) are in one zone (${p.zone})`);
  // the carrier steps a little away from the watcher so each is in frame for the other
  const input = (keysJs) => carrier.evalJs(`(() => { const KEYS = { W:['KeyW','w'], A:['KeyA','a'], S:['KeyS','s'], D:['KeyD','d'] }; const press = (n, down) => { const [code, key] = KEYS[n]; const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key, bubbles: true, cancelable: true }); window.dispatchEvent(ev); document.dispatchEvent(ev); }; ${keysJs}; return 1; })()`);
  await front(carrier);
  await input(`press('D', true)`); await frames(carrier, 14); await input(`press('D', false)`); await frames(carrier, 30);

  // what each client holds for the carrier: the entity object (to prove no rebuild), its form, its acorn weight
  const probe = (c, own) => c.evalJs(`(async () => { const s = await import('/js/state.js'); const e = ${own ? 's.store.me.entity' : `s.store.remotePlayers.get(${JSON.stringify(carrierId)})?.entity`};
    if (!e) return null; if (!e.__tag) e.__tag = Math.random().toString(36).slice(2);
    const fm = e.faceMesh, d = fm.morphTargetDictionary, hm = e.headMesh, hd = hm.morphTargetDictionary;
    return { tag: e.__tag, form: e.form, acorn: d.acorn === undefined ? null : +fm.morphTargetInfluences[d.acorn].toFixed(3), pouch: [+hm.morphTargetInfluences[hd.cheekL].toFixed(3), +hm.morphTargetInfluences[hd.cheekR].toFixed(3)] }; })()`);

  // 0. THE TREE CALLING, server side, as the calling lane does it: the unlock, the form on the look, one look event
  if (!Array.isArray(p.char.unlocks)) p.char.unlocks = [];
  if (!p.char.unlocks.includes('treeform')) p.char.unlocks.push('treeform');
  p.char.look.form = 'tree';
  LOOT.refreshCheekCargo(p, false);
  broadcastZone(p.zone, { t: 'ev', k: 'look', id: p.id, look: p.char.look });
  await frames(carrier, 40); await frames(watcher, 10);
  const c0 = await probe(carrier, true), w0 = await probe(watcher, false);
  check(c0 && c0.form === 'tree' && c0.acorn === 0 && w0 && w0.form === 'tree' && w0.acorn === 0,
    `the calling: both clients rebuild the carrier as a tree squirrel, lean and empty-mouthed (own ${JSON.stringify(c0)}, seen ${JSON.stringify(w0)})`);

  // 1. THE PACK TOPS OUT: fill it past 90% and settle the inventory the way every pickup does (sendInv)
  const cap = p.char.inv.length;
  while (p.char.inv.filter(Boolean).length < Math.ceil(cap * 0.9)) LOOT.addItem(p.char, LOOT.rollGear(1));
  GAME.sendInv(p);
  check(p.char.look.cheeks === 10, `a ${p.char.inv.filter(Boolean).length}/${cap} pack: the server sends the tree squirrel's cheeks as 10 (the top level), on the existing field`);
  await frames(carrier, 90); await frames(watcher, 10);
  const c1 = await probe(carrier, true), w1 = await probe(watcher, false);
  check(c1.tag === c0.tag && c1.acorn > 0.99 && c1.pouch.every((x) => x === 0), `your own screen: the acorn eased into its teeth on the sqwirl already drawn (no rebuild), the pouch still 0: ${JSON.stringify(c1)}`);
  check(w1.tag === w0.tag && w1.acorn > 0.99 && w1.pouch.every((x) => x === 0), `everyone else's: the same, on the remote sqwirl: ${JSON.stringify(w1)}`);
  // the stills: your own screen at the game's resting zoom (what "readable at the game camera" means), and
  // the watcher's with its camera wheeled in close on the pair (the remote view up close)
  await frames(carrier, 10);
  await shot(carrier, 'live-own-view.jpg');
  await front(watcher); await frames(watcher, 10);
  await watcher.s('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 450, y: 320, deltaX: 0, deltaY: -1900 });
  await frames(watcher, 60);
  await shot(watcher, 'live-remote-view.jpg');

  // 2. THE SETTING, clicked with the mouse, OFF then ON; the tab re-renders on the echo, so re-query each time
  await front(carrier);
  await carrier.evalJs(`(async () => { const ui = await import('/js/ui.js'); if (document.getElementById('win-menu').style.display !== 'block') ui.toggleWindow('win-menu', ui.renderMenu); const t = document.querySelector('.menu-tab[data-tab="settings"]'); if (t) t.click(); return 1; })()`);
  await frames(carrier, 10);
  const box = () => carrier.evalJs(`(() => { const b = document.querySelector('#set-cheekcargo'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { checked: b.checked, x: r.x + r.width / 2, y: r.y + r.height / 2, label: b.parentElement.textContent.trim(), note: b.parentElement.nextElementSibling ? b.parentElement.nextElementSibling.textContent.trim() : '' }; })()`);
  const click = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await carrier.s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
  const b0 = await box();
  check(b0 && b0.checked && b0.label === 'Show your haul (cheeks, or an acorn in your teeth)', `the one haul setting reads "${b0 && b0.label}", on`);
  check(b0 && b0.note.startsWith('A tree squirrel carries an acorn in its teeth'), `…its note follows your form: "${b0 && b0.note}"`);
  await click(b0.x, b0.y);
  let b1 = null;
  for (let i = 0; i < 40; i++) { await frames(carrier, 3); b1 = await box(); if (b1 && !b1.checked && p.char.hideCargo) break; }
  await frames(carrier, 90); await frames(watcher, 10);
  const c2 = await probe(carrier, true), w2 = await probe(watcher, false);
  b1 = await box();
  check(b1 && !b1.checked && p.char.hideCargo === true && p.char.look.cheeks === LOOT.CHEEK_RESTING, `OFF: the re-queried box is unchecked after the server's echo; the server parks the cheeks at the resting ${p.char.look.cheeks}`);
  // (the put-away is the pouch's critically damped deflate: 1.5 s in, it is a speck of a tenth of a percent)
  check(c2.tag === c0.tag && c2.acorn < 0.01 && w2.tag === w0.tag && w2.acorn < 0.01, `…and the acorn is put away on both screens, no rebuild (own ${c2.acorn}, seen ${w2.acorn})`);
  await shot(carrier, 'live-setting-off.jpg');
  await sleep(1200); // the handler's 1 s cooldown (server/game.js CHEEK_TOGGLE_COOLDOWN_MS)
  const b2 = await box();
  await click(b2.x, b2.y);
  let b3 = null;
  for (let i = 0; i < 40; i++) { await frames(carrier, 3); b3 = await box(); if (b3 && b3.checked && !p.char.hideCargo) break; }
  await frames(carrier, 90); await frames(watcher, 10);
  const c3 = await probe(carrier, true), w3 = await probe(watcher, false);
  b3 = await box();
  check(b3 && b3.checked && !p.char.hideCargo && p.char.look.cheeks === 10, `ON: the re-queried box is checked again; the cheeks are back at ${p.char.look.cheeks}`);
  check(c3.tag === c0.tag && c3.acorn > 0.99 && w3.tag === w0.tag && w3.acorn > 0.99, `…and the acorn is back in its teeth on both screens, no rebuild (own ${c3.acorn}, seen ${w3.acorn})`);
  await shot(carrier, 'live-setting-on.jpg');
  await carrier.evalJs(`(async () => { const ui = await import('/js/ui.js'); ui.toggleWindow('win-menu', ui.renderMenu); return 1; })()`);

  // 3. THE SPECS LINE
  const specs = await carrier.evalJs(`(async () => { const ui = await import('/js/ui.js'); ui.toggleWindow('win-specs', ui.renderSpecs); await new Promise((r) => requestAnimationFrame(r)); const t = document.getElementById('win-specs').textContent; ui.toggleWindow('win-specs', ui.renderSpecs); return t; })()`);
  check(/Tree squirrel\s*🌳 Answered the tree calling/.test(specs), 'the Specs sheet shows "Tree squirrel: 🌳 Answered the tree calling"');
  const wSpecs = await watcher.evalJs(`(async () => { const ui = await import('/js/ui.js'); ui.toggleWindow('win-specs', ui.renderSpecs); await new Promise((r) => requestAnimationFrame(r)); const t = document.getElementById('win-specs').textContent; ui.toggleWindow('win-specs', ui.renderSpecs); return t; })()`);
  check(!/Tree squirrel/.test(wSpecs), '…and a ground squirrel\'s does not');
} catch (e) {
  say('live check failed:', e.stack || e.message);
  process.exitCode = 1;
}
say(errors.length ? `console errors (${errors.length}):\n  ${errors.slice(0, 20).join('\n  ')}` : 'console errors: none');
const serverErrs = serverLog.filter((l) => /^ERR|error/i.test(l));
if (serverErrs.length) say('server log errors:\n  ' + serverErrs.slice(0, 10).join('\n  '));
const bad = results.filter(([c]) => !c).length;
say(bad ? `TREE LOOK LIVE: ${bad} FAILED` : `TREE LOOK LIVE: all ${results.length} checks passed`);
try { if (chrome) chrome.kill(); } catch {}
cleanup();
process.exit(process.exitCode || (bad ? 1 : 0));
