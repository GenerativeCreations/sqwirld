// CLIMB AUDIT, PLAYED: real keys into the real client, one representative climb per zone.
//
// The machine inventory (scripts/climb-audit.mjs) says where every climb leads. This says whether
// the climb WORKS from a keyboard: walk into the bark, latch, climb, mantle, step off, wall-jump,
// dismount, leap and glide, in every zone, with the server's own position read back after each
// step so a client/server disagreement shows up as a number rather than a feeling.
//
// HOW IT RUNS. One process holds the game server (server/index.js imported in-process, its own
// DATA_DIR, PORT in 9920-9929) and one Playwright headless shell (never the Chrome app: the app
// layer plays the macOS alert sound for every key a page leaves unhandled). A small control API
// on the next port lets a driver (the scenario runner below, or curl while exploring) step it.
// The control API binds loopback only and exists while the harness runs; it is a dev tool, and
// `run` imports whatever scenario module it is handed, so never point it at anything but this repo.
//
// WHAT IS INPUT AND WHAT IS SETUP. Every move a player makes is a real key event, sent through the
// browser's own input pipeline (CDP Input.dispatchKeyEvent), the same path a keyboard takes: the
// walk to the bark, the push that latches, W to climb, Space to wall-jump or dismount, the charge
// and release of a leap, the held jump of a glide. What is NOT input, and is named as setup:
//   - placing the squirrel at the foot of a climb (game.travel, the level editor's own map-switch
//     path, with an authored tile), because no route crosses 27 zones for a level-1 guest;
//   - the edit-god flag (p.editing, HZ-EditGod) so the zone's mobs do not interrupt the test;
//   - a full stamina bar before each climb, so every climb is measured from the same start;
//   - the 'treeform' unlock for the glide test (Old Burr's Tree Calling grants it in play);
//   - dismissing a card (a DOM click), and turning the chase camera off (its button), so WASD
//     maps to fixed world directions (main.js camBasis at the boot yaw, pi/4).
//
//   node scripts/climb-audit-play.mjs serve            # control API only (explore with curl)
//   node scripts/climb-audit-play.mjs run OUT_DIR      # every scenario, trace.json + stills
//   node scripts/climb-audit-play.mjs fix OUT_DIR      # fix/climbing's proof: every climb tops out by the
//                                                      # pull-up, round the trunks, the strip and the stills
//   node scripts/climb-audit-play.mjs stills OUT_DIR   # only the stills (zoomed in, cards and banners hidden)
//
//   node scripts/climb-audit-play.mjs vis OUT_DIR      # the camera-visibility set only (runVisibility)
//   AUDIT_UNCAPPED=1 node scripts/climb-audit-play.mjs fps OUT_DIR   # the Drey frame-time check (runFrameTime)
//
// Env: AUDIT_PORT (game, default 9922), AUDIT_CDP (default 9923), AUDIT_CTL (default 9924),
//      CHROME (default: the newest Playwright headless shell).
//      AUDIT_RANGE (default 9920-9929): the port range this run may use; the three defaults above
//      become its low end + 2, 3 and 4. Another lane runs the same harness in its own range with
//      `AUDIT_RANGE=9930-9939`, and the defaults here are untouched.
//      AUDIT_UNCAPPED=1: no vsync and no frame-rate limit, for a frame-time measure (the rAF
//      interval is then the frame's real cost rather than the display's 16.7 ms).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { inputBrowser } from './input-browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
process.chdir(ROOT);
const require = createRequire(import.meta.url);
const WebSocket = require('ws');

const [RANGE_LO, RANGE_HI] = String(process.env.AUDIT_RANGE || '9920-9929').split('-').map(Number);
const GAME_PORT = Number(process.env.AUDIT_PORT || RANGE_LO + 2);
const CDP_PORT = Number(process.env.AUDIT_CDP || RANGE_LO + 3);
const CTL_PORT = Number(process.env.AUDIT_CTL || RANGE_LO + 4);
for (const p of [GAME_PORT, CDP_PORT, CTL_PORT]) if (!(p >= RANGE_LO && p <= RANGE_HI)) { console.error(`port ${p} is outside this lane's ${RANGE_LO}-${RANGE_HI}`); process.exit(2); }


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mode = process.argv[2] || 'serve';
const OUT = process.argv[3] || null;

// ── the game server, in-process ─────────────────────────────────────────────────────────────
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'climb-audit-'));
process.env.PORT = String(GAME_PORT);
process.env.HOST = '127.0.0.1';
process.env.DATA_DIR = DATA_DIR;
const serverLog = fs.createWriteStream(path.join(DATA_DIR, 'server.log'));
const realLog = console.log;
console.log = (...a) => serverLog.write(a.join(' ') + '\n');
console.warn = (...a) => serverLog.write('[warn] ' + a.join(' ') + '\n');
await import('../server/index.js');
const { S } = await import('../server/state.js');
const game = await import('../server/game.js');
const dg = await import('../shared/dungeon.js');
const cp = await import('../shared/climbpath.js'); // fix/climbing: the lip and the path round the trunk, read on the server's own state
const out = (...a) => realLog(...a);
for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${GAME_PORT}/healthz`); if (r.ok) break; } catch { /* booting */ } await sleep(250); }

// ── the browser ─────────────────────────────────────────────────────────────────────────────
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'climb-audit-prof-'));
const chrome = spawn(inputBrowser(), [
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`, '--mute-audio',
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--window-size=1280,800',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', // the real GPU: SwiftShader runs the client at ~10 fps, and main.js clamps dt at 0.1
  ...(process.env.AUDIT_UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  'about:blank',
], { stdio: 'ignore' });
let dead = false;
function shutdown(code = 0) {
  if (dead) return; dead = true;
  try { chrome.kill('SIGKILL'); } catch { /* gone */ }
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch { /* best effort */ }
  try { serverLog.end(); } catch { /* */ }
  setTimeout(() => { try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* best effort */ } process.exit(code); }, 200);
}
process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));

let targets = null;
for (let i = 0; i < 60; i++) { await sleep(250); try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); if (targets && targets.length) break; } catch { /* starting */ } }
const pageT = targets.find((t) => t.type === 'page');
const ws = new WebSocket(pageT.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
await new Promise((r) => ws.on('open', r));
let mid = 0; const pending = new Map();
ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const cdp = (method, params = {}) => new Promise((r) => { const i = ++mid; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  return r.result && r.result.result ? r.result.result.value : undefined;
};
await cdp('Runtime.enable'); await cdp('Page.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
await cdp('Page.setWebLifecycleState', { state: 'active' });
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  window.__sentClimb = []; window.__fps = 0;
  const orig = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try { const m = JSON.parse(typeof data === 'string' ? data : ''); if (m && (m.t === 'climb' || m.t === 'glide' || m.t === 'jump' || m.t === 'fell')) window.__sentClimb.push({ at: Date.now(), m }); } catch {}
    return orig.apply(this, arguments);
  };
  let n = 0, t0 = performance.now();
  // fix/climbing: a per-frame recorder of the local squirrel (position, climbing, pull-up), switched
  // on and off by the harness, so "no teleport" is measured frame by frame in the real client.
  window.__rec = false; window.__recBuf = [];
  let st = null;
  const loop = () => {
    n++; const t = performance.now(); if (t - t0 >= 1000) { window.__fps = Math.round(n * 1000 / (t - t0)); n = 0; t0 = t; }
    if (window.__rec && st && st.store.me) { const m = st.store.me; window.__recBuf.push({ t, x: m.x, y: (m.y || 0) + (m.jumpY || 0), z: m.z, c: m.climbing ? 1 : 0, p: m.climbPull ? 1 : 0 }); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  const grab = () => import('/js/state.js').then((m) => { st = m; }).catch(() => setTimeout(grab, 500));
  setTimeout(grab, 500);
})()` });
await cdp('Page.navigate', { url: `http://127.0.0.1:${GAME_PORT}/?door=guest` });
let joined = false;
for (let i = 0; i < 80 && !joined; i++) {
  await sleep(500);
  joined = !!(await evalJs(`(async () => { try { const s = await import('/js/state.js'); return !!(s.store.joined && s.store.me && s.store.dungeon); } catch { return false; } })()`).catch(() => false));
}
if (!joined) { out('guest never joined'); shutdown(2); }
const me = () => [...S.players.values()][0];
await evalJs(`(() => { const fb = document.getElementById('btn-followcam'); if (fb && fb.classList.contains('on')) fb.click(); return 1; })()`);
// Presentation only: the tutorial coach card and the guest banner sit over the middle of every
// still (a fresh guest is mid-tutorial), so they are hidden. Nothing a climb reads is touched.
await evalJs(`(() => { const st = document.createElement('style'); st.textContent = '#coach, #guest-badge, #titlecard { display: none !important; }'; document.head.appendChild(st); return 1; })()`);

// ── input: real key events through the browser's input pipeline ─────────────────────────────
const KEYS = {
  W: ['KeyW', 'w', 87], A: ['KeyA', 'a', 65], S: ['KeyS', 's', 83], D: ['KeyD', 'd', 68], F: ['KeyF', 'f', 70],
  SPACE: ['Space', ' ', 32], SHIFT: ['ShiftLeft', 'Shift', 16],
};
const held = new Set();
async function key(name, down) {
  const [code, k, vk] = KEYS[name];
  await cdp('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, location: name === 'SHIFT' ? 1 : 0 });
  if (down) held.add(name); else held.delete(name);
}
async function setKeys(want) {
  for (const k of [...held]) if (!want.includes(k)) await key(k, false);
  for (const k of want) if (!held.has(k)) await key(k, true);
}
// The iso basis at the boot yaw (chase camera off): S+D is +x, W+A is -x, W+D is -z, A+S is +z.
const toward = (dx, dz) => (Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? ['S', 'D'] : ['W', 'A']) : (dz < 0 ? ['W', 'D'] : ['A', 'S']));
const DIR_KEYS = { '+x': ['S', 'D'], '-x': ['W', 'A'], '-z': ['W', 'D'], '+z': ['A', 'S'] };

// ── observation ─────────────────────────────────────────────────────────────────────────────
const CLIENT = `(async () => { const s = await import('/js/state.js'); const m = s.store.me;
  return { zone: s.store.currentZoneId, x: +m.x.toFixed(2), z: +m.z.toFixed(2), y: +(m.y || 0).toFixed(2), climbing: !!m.climbing, jumping: !!m.jumping, gliding: !!m.gliding, leaping: !!m.leaping, dead: !!m.dead, fps: window.__fps,
    prompt: (() => { const e = document.getElementById('climb-prompt'); return e && e.style.display === 'flex' ? (e.classList.contains('is-ready') ? 'lit' : 'shown') : null; })() }; })()`;
const server = () => { const p = me(); return { zone: p.zone, x: +p.x.toFixed(2), z: +p.z.toFixed(2), elev: +(p.elev || 0).toFixed(2), climbing: !!p.climbing, col: p.climbCol ? `${p.climbCol.tx},${p.climbCol.ty}` : null, stamina: Math.round(p.stamina), gliding: !!p.gliding }; };
async function snap() { const c = await evalJs(CLIENT); const s = server(); const t = dg.worldToTile(s.x, s.z); return { c, s, tile: `${t.tx},${t.ty}` }; }
async function sweepCards() {
  return evalJs(`(() => { let n = 0; for (const b of document.querySelectorAll('button')) { const t = (b.textContent || '').trim(); if (/^(got it|ok|okay|close|continue|let's go|lets go|not now|later|skip)\s*[✕×]?$/i.test(t) && b.offsetParent) { b.click(); n++; } } return n; })()`).catch(() => 0);
}
async function shot(file, q = 72) {
  const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: q });
  if (r.result && r.result.data) fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  return file;
}

// ── setup (not input) ───────────────────────────────────────────────────────────────────────
async function place(zone, tx, ty, elev, { tree = false } = {}) {
  const p = me();
  // A latched body is let go through the server's own release (it broadcasts the unlatch, so the
  // client's latch state follows); the same for a glide.
  if (p.climbing) { game.handleClimb(p, 'off'); await sleep(300); }
  if (p.gliding) { game.handleGlide(p, 0); await sleep(200); }
  const family = (id) => String(id || '').split('#')[0];
  if (family(p.zone) !== zone) {
    // Arrive at the zone's spawn the way the editor's map picker does (game.travel). The two
    // endless ladders have story gates; a guest is let through them as setup.
    if (zone.startsWith('depths:')) { p.char.quests = p.char.quests || {}; p.char.quests.done = [...new Set([...(p.char.quests.done || []), 'main10'])]; }
    if (zone.startsWith('climb:')) { p.char.highest = Number(zone.split(':')[1]) + 5; } // travel enters at max(1, highest - 5)
    game.travel(p, zone);
    for (let i = 0; i < 60; i++) {
      await sleep(150);
      const c = await evalJs(CLIENT).catch(() => null);
      if (c && c.zone === p.zone) break;
    }
    await sleep(800);
  }
  if (tx != null) {
    // …then the exact tile: the /unstick shape, a same-zone move the client snaps to.
    const { broadcastZone } = await import('../server/state.js');
    const w = dg.tileToWorld(tx, ty);
    p.x = w.x; p.z = w.z; p.elev = elev;
    p.jumpArc = null; p.airborneUntil = 0;
    broadcastZone(p.zone, { t: 'ev', k: 'respawn', p: game.publicPlayer(p) });
  }
  // the view comes round behind a climber and stays there; every scenario starts from the boot view, so
  // DIR_KEYS below keep meaning fixed world directions
  await evalJs('window.__camYaw && window.__camYaw(Math.PI / 4)').catch(() => null);
  p.editing = true;
  p.stamina = p.maxStamina || 100;
  // …and the CLIENT's bar too, by waiting for it: main.js predicts stamina on its own (meStamina is not
  // on the wire), so a server refilled by setup beside a client still running dry has the client
  // predict the forced slide the server never makes, and every frame of it is then a correction.
  for (let i = 0; i < 80; i++) {
    const w = await evalJs(`(() => { const e = document.getElementById('stam-fill'); return e ? parseFloat(e.style.width) || 0 : 100; })()`).catch(() => 100);
    if (w >= 99.5) break;
    await sleep(100);
  }
  if (tree && !(p.char.unlocks || []).includes('treeform')) { p.char.unlocks = [...(p.char.unlocks || []), 'treeform']; }
  for (let i = 0; i < 40; i++) {
    await sleep(120);
    const c = await evalJs(CLIENT).catch(() => null);
    if (c && c.zone === p.zone && Math.hypot(c.x - p.x, c.z - p.z) < 0.6) break;
  }
  await sleep(500);
  await sweepCards();
  return snap();
}

// Hold keys for up to `ms`, sampling client and server every `every` ms; `until(sample)` ends early.
async function hold(keys, ms, { every = 100, until = null, keep = false } = {}) {
  const trace = [];
  await setKeys(keys);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await sleep(every);
    const c = await evalJs(CLIENT); const s = server();
    const smp = { t: Date.now() - t0, cy: c.y, sy: s.elev, cc: c.climbing ? 1 : 0, sc: s.climbing ? 1 : 0, st: s.stamina, cx: c.x, cz: c.z, sx: s.x, sz: s.z, g: s.gliding ? 1 : 0 };
    trace.push(smp);
    if (until && until(smp)) break;
  }
  if (!keep) await setKeys([]);
  return trace;
}

// ── control API ─────────────────────────────────────────────────────────────────────────────
const handlers = {
  state: async () => snap(),
  place: async (b) => place(b.zone, b.tx, b.ty, b.elev, b),
  keys: async (b) => { await setKeys(b.keys || []); return snap(); },
  hold: async (b) => ({ trace: await hold(b.keys || [], b.ms || 1000, { every: b.every || 100 }), end: await snap() }),
  tap: async (b) => { await key(b.key, true); await sleep(b.ms || 60); await key(b.key, false); await sleep(b.after || 300); return snap(); },
  eval: async (b) => evalJs(b.js),
  shot: async (b) => shot(b.file, b.q || 72),
  sent: async () => evalJs('window.__sentClimb.splice(0)'),
  quit: async () => { setTimeout(() => shutdown(0), 50); return 'bye'; },
  // Run one exported scenario from a module, re-imported fresh each call so a scenario can be
  // edited and re-run against the same live browser and server.
  run: async (b) => {
    const mod = await import(pathToFileURL(path.resolve(b.file)).href + '?v=' + Date.now());
    return mod[b.fn || 'default'](API, b.args || {});
  },
};
// fix/climbing: the lip the server's climber is at right now (null if none), read with the server's
// own shared rule.
function lipNow() {
  const p = me();
  if (!p.climbing || !p.climbCol || p.climbPull) return null;
  const d = S.zones.get(p.zone).dungeon;
  const t = cp.climbTrunkAt(d, p.climbCol.tx, p.climbCol.ty, p.zone);
  return t ? cp.climbLipExit(d, t, { x: p.x, z: p.z, elev: p.elev, tx: p.climbCol.tx, ty: p.climbCol.ty, from: p.climbFrom }) : null;
}
// Watch the server's body every few ms while `fn` runs (each 100 ms tick is seen), and the client's
// every frame: the largest move in one server tick, and in one client frame.
async function watchMoves(fn) {
  const p = me();
  const sv = [{ x: p.x, z: p.z, e: p.elev || 0, c: p.climbing ? 1 : 0, pull: p.climbPull ? 1 : 0 }];
  const iv = setInterval(() => { const q = me(); const l = sv[sv.length - 1]; if (q.x !== l.x || q.z !== l.z || (q.elev || 0) !== l.e) sv.push({ x: q.x, z: q.z, e: q.elev || 0, c: q.climbing ? 1 : 0, pull: q.climbPull ? 1 : 0 }); }, 4);
  await evalJs('(window.__recBuf = [], window.__rec = true, 1)');
  let r;
  try { r = await fn(); } finally { clearInterval(iv); }
  const cl = await evalJs('(window.__rec = false, window.__recBuf.splice(0))');
  let serverMax = 0, clientMax = 0, clientSpeed = 0, worstDt = 0;
  for (let i = 1; i < sv.length; i++) serverMax = Math.max(serverMax, Math.hypot(sv[i].x - sv[i - 1].x, sv[i].z - sv[i - 1].z, sv[i].e - sv[i - 1].e));
  for (let i = 1; i < cl.length; i++) {
    const step = Math.hypot(cl[i].x - cl[i - 1].x, cl[i].z - cl[i - 1].z, cl[i].y - cl[i - 1].y), dt = (cl[i].t - cl[i - 1].t) / 1000;
    clientMax = Math.max(clientMax, step);
    worstDt = Math.max(worstDt, dt);
    if (dt > 1e-3) clientSpeed = Math.max(clientSpeed, step / dt);
  }
  return { r, serverMax: +serverMax.toFixed(3), clientMax: +clientMax.toFixed(3), clientSpeed: +clientSpeed.toFixed(2), worstFrameMs: Math.round(worstDt * 1000), serverTicks: sv.length - 1, clientFrames: cl.length, pullFrames: cl.filter((f) => f.p).length };
}
// Compose JPEG stills into one sheet in the page's own canvas (no image dependency here): each still
// is centre-cropped to cw x ch, laid out in `cols` columns with its label under it.
async function sheet(file, stills, { cols = 4, cw = 520, ch = 420, title = '', crop = 1 } = {}) {
  const imgs = stills.map((s) => ({ src: 'data:image/jpeg;base64,' + fs.readFileSync(s.file).toString('base64'), label: s.label }));
  const b64 = await evalJs(`(async () => {
    const imgs = ${JSON.stringify(imgs)};
    const cols = ${cols}, cw = ${cw}, ch = ${ch}, head = ${title ? 34 : 0}, foot = 30;
    const rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas'); c.width = cols * cw; c.height = head + rows * (ch + foot);
    const g = c.getContext('2d'); g.fillStyle = '#16120d'; g.fillRect(0, 0, c.width, c.height);
    g.font = '600 18px system-ui, sans-serif'; g.fillStyle = '#f3e3bd';
    ${title ? `g.fillText(${JSON.stringify(title)}, 10, 23);` : ''}
    for (let i = 0; i < imgs.length; i++) {
      const im = new Image(); im.src = imgs[i].src; await im.decode();
      const sw = Math.min(im.width, cw * ${crop}), sh = Math.min(im.height, ch * ${crop});
      const sx = Math.max(0, (im.width - sw) / 2), sy = Math.max(0, (im.height - sh) / 2 - 40);
      const x = (i % cols) * cw, y = head + Math.floor(i / cols) * (ch + foot);
      g.drawImage(im, sx, sy, sw, sh, x, y, cw, ch);
      g.font = '15px system-ui, sans-serif'; g.fillStyle = '#f3e3bd'; g.fillText(imgs[i].label, x + 8, y + ch + 20);
    }
    return c.toDataURL('image/jpeg', 0.82).split(',')[1];
  })()`);
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  return file;
}
// The mouse wheel over the canvas (real input, the game's own zoom): negative is in.
async function wheel(deltaY, times = 1) {
  for (let i = 0; i < times; i++) { await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: 0, deltaY }); await sleep(60); }
}
const API = { place, hold, setKeys, key, snap, shot, sweepCards, toward, DIR_KEYS, evalJs, server, me, sleep, out, S, game, dg, cp, cdp, CLIENT, lipNow, watchMoves, sheet, wheel };
const ctl = http.createServer(async (req, res) => {
  const name = req.url.split('?')[0].slice(1);
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    try {
      const h = handlers[name];
      if (!h) throw new Error('no such command: ' + name);
      const r = await h(body ? JSON.parse(body) : {});
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(r));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ err: String(e && e.stack || e) })); }
  });
});
ctl.listen(CTL_PORT, '127.0.0.1');
out(`climb-audit-play: game ${GAME_PORT}, cdp ${CDP_PORT}, control ${CTL_PORT}, data ${DATA_DIR}, browser pid ${chrome.pid}, node pid ${process.pid}`);
if (mode === 'run' || mode === 'vis' || mode === 'fps' || mode === 'fix' || mode === 'stills') {
  const mod = await import('./climb-audit-scenarios.mjs');
  try { await ({ run: mod.runScenarios, vis: mod.runVisibility, fps: mod.runFrameTime, fix: mod.runClimbFix, stills: mod.runClimbStills })[mode]({ ...API, OUT }); }
  catch (e) { out('scenario run failed: ' + (e && e.stack || e)); }
  shutdown(0);
}
