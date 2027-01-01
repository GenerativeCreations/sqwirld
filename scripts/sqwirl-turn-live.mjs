#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const OUT = flag('--out');
if (!OUT) { console.error('usage: node scripts/sqwirl-turn-live.mjs --out DIR [--port 9880] [--root DIR] [--phone]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(flag('--root', HERE));
const PHONE = argv.includes('--phone');
const LOOK = flag('--look', '120010050'), WATCH_LOOK = '150010050';
const PORT = Number(flag('--port', 9880)), CDP = PORT + 1;
if (!(PORT >= 9870 && PORT <= 9898 && PORT % 10 <= 8)) { console.error(`ports ${PORT}/${CDP} are not inside one lane's window`); process.exit(2); }
function headlessShell() {
  const base = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  let dirs = [];
  try { dirs = fs.readdirSync(base).filter((d) => /^chromium_headless_shell-\d+$/.test(d)); } catch { return null; }
  dirs.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) { const bin = path.join(base, d, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'); if (fs.existsSync(bin)) return bin; }
  return null;
}
const CHROME = process.env.CHROME || headlessShell();
if (!CHROME || /Google Chrome\.app/.test(CHROME)) { console.error('refusing to drive input through the full Chrome app (it beeps on macOS): set CHROME to Playwright\'s chrome-headless-shell'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwturn-data-'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwturn-chrome-'));
const server = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: data }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '', serverGone = false, chrome = null;
server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
server.on('exit', () => { serverGone = true; });
const cleanup = () => {
  try { if (chrome) chrome.kill('SIGKILL'); } catch {}
  try { if (!serverGone) server.kill(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
};
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
setTimeout(() => { console.error('WATCHDOG: the run outlived its budget'); process.exit(3); }, 8 * 60 * 1000).unref();

// The per-frame sampler, installed in each page. It reads the RUNNER's rig after the game has posed and
// drawn it (a microtask after the game's own frame callback), and the camera the game rendered with.
const SAMPLER = (who) => `(async () => {
  const THREE = await import('three');
  const s = await import('/js/state.js');
  // the game's camera: the renderer's methods are per instance, so it is caught where the renderer
  // updates it (an orthographic camera at the play zoom; the shadow cameras sit at zoom 1)
  if (!THREE.Camera.prototype.__sqwturn) {
    const orig = THREE.Camera.prototype.updateMatrixWorld;
    THREE.Camera.prototype.updateMatrixWorld = function (f) { if (this.isOrthographicCamera && this.zoom > 1.2) window.__sqwCam = this; return orig.call(this, f); };
    THREE.Camera.prototype.__sqwturn = true;
  }
  window.__sqwCanvas = document.getElementById('game');
  const log = window.__sqwLog = [];
  window.__sqwTag = '';
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const tagged = (root, tag) => { const r = []; if (root) root.traverse((o) => { if (o.userData && o.userData[tag]) r.push(o); }); return r[0] || null; };
  const lowY = (mesh) => { if (!mesh) return null; const p = mesh.geometry.attributes.position; let m = Infinity; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld); if (v.y < m) m = v.y; } return m; };
  const px = (p) => { const c = window.__sqwCam, cv = window.__sqwCanvas; if (!c || !cv) return null; const q = p.clone().project(c); return [(q.x + 1) / 2 * cv.clientWidth, (1 - q.y) / 2 * cv.clientHeight]; };
  const runner = () => {
    if (${JSON.stringify(who)} === 'runner') return s.store.me && s.store.me.entity;
    for (const rp of s.store.remotePlayers.values()) if (rp.entity) return rp.entity;
    return null;
  };
  const tick = () => {
    const e = runner();
    if (e && e.motion && e.motion.sp && window.__sqwTag) {
      const m = e.motion, gy = e.group.position.y;
      e.group.updateMatrixWorld(true);
      const paw = (el) => tagged(el, 'isPaw'), foot = (leg) => tagged(leg, 'isHindLeg');
      // a forearm's length on screen: the elbow pivot to the paw's centre (what is left of the limb to see)
      const fore = (el) => { const p = paw(el); if (!el || !p) return null; const a = px(el.getWorldPosition(v.clone())), b = px(p.getWorldPosition(w.clone())); return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : null; };
      const arm = (sh, el) => { const p = paw(el); if (!sh || !p) return null; const a = px(sh.getWorldPosition(v.clone())), b = px(p.getWorldPosition(w.clone())); return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : null; };
      const bx = new THREE.Vector3(1, 0, 0).applyQuaternion(e.body.getWorldQuaternion(new THREE.Quaternion()));
      const gq = e.group.getWorldQuaternion(new THREE.Quaternion());
      const gx = new THREE.Vector3(1, 0, 0).applyQuaternion(gq);
      log.push({ tag: window.__sqwTag, t: +(performance.now() / 1000).toFixed(4), key: m.key, speed: +m.speed.toFixed(2),
        roll: +Math.asin(Math.max(-1, Math.min(1, bx.y))).toFixed(3), rr: +(m.sp.rr ? m.sp.rr.x : 0).toFixed(3),
        yawLag: +(((m.visYaw.x - m.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI).toFixed(3), yawRate: +m.yawRate.toFixed(2),
        lift: +(m.lift || 0).toFixed(3),
        pawR: +(lowY(paw(e.elbowR)) - gy).toFixed(3), pawL: +(lowY(paw(e.elbowL)) - gy).toFixed(3),
        footR: +(lowY(foot(e.legR)) - gy).toFixed(3), footL: +(lowY(foot(e.legL)) - gy).toFixed(3),
        armR: +(arm(e.armR, e.elbowR) || 0).toFixed(1), armL: +(arm(e.armL, e.elbowL) || 0).toFixed(1),
        at: (() => { const q = px(e.group.position.clone().add(new THREE.Vector3(0, 0.4, 0))); return q ? [Math.round(q[0]), Math.round(q[1])] : null; })(),
        dt: +m.dt.toFixed(4) });
    }
    requestAnimationFrame(() => Promise.resolve().then(tick));
  };
  requestAnimationFrame(() => Promise.resolve().then(tick));
  return 1;
})()`;

const errors = [];
try {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch {} await sleep(250); }
  chrome = spawn(CHROME, ['--headless', '--mute-audio', '--use-angle=metal', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--window-size=1280,720', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion', 'about:blank'], { stdio: 'ignore' });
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
  const open = async (name, metrics, look) => {
    const { browserContextId } = await call('Target.createBrowserContext');
    const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    listeners.set(sessionId, (m) => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(`${name}: exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`${name}: console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    });
    const s = (method, params) => call(method, params, sessionId);
    await s('Page.enable'); await s('Runtime.enable');
    await s('Emulation.setDeviceMetricsOverride', metrics);
    await s('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evalJs = async (expression) => { const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
    await s('Page.navigate', { url: `http://127.0.0.1:${PORT}/?door=guest&look=${look}` });
    let joined = false;
    for (let i = 0; i < 80 && !joined; i++) { await sleep(500); joined = !!(await evalJs(`(async () => { try { const s = await import('/js/state.js'); return !!(s.store.joined && s.store.me && s.store.dungeon && s.store.me.entity); } catch { return false; } })()`).catch(() => false)); }
    if (!joined) throw new Error(`${name}: the guest never joined`);
    return { name, s, evalJs };
  };
  const desk = { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false };
  const phone = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
  const runner = await open('runner', PHONE ? phone : desk, LOOK);
  const watcher = await open('watcher', desk, WATCH_LOOK);
  const sweep = `(() => { for (const b of document.querySelectorAll('button')) { if (b.closest('#win-npc')) continue; const t = (b.textContent || '').trim(); if (/^(got it|ok|okay|close|continue|let'?s go|skip)\\s*[✕×✖x]?$/i.test(t) && b.offsetParent) b.click(); } return 1; })()`;
  // the act's title card dims the screen for its first seconds: wait it out, sweeping cards
  for (let i = 0; i < 24; i++) { await runner.evalJs(sweep); await watcher.evalJs(sweep); await sleep(400); }
  await runner.evalJs(SAMPLER('runner')); await watcher.evalJs(SAMPLER('watcher'));
  const frames = (c, n) => c.evalJs(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(1) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
  const keys = (js) => runner.evalJs(`(() => { const K = { W:['KeyW','w'], A:['KeyA','a'], S:['KeyS','s'], D:['KeyD','d'], SH:['ShiftLeft','Shift'], C:['KeyC','c'] }; const k = (n, down) => { const [code, key] = K[n]; window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key, shiftKey: n === 'SH' && down, bubbles: true, cancelable: true })); }; ${js}; return 1; })()`);
  const tag = (t) => Promise.all([runner.evalJs(`window.__sqwTag = ${JSON.stringify(t)}`), watcher.evalJs(`window.__sqwTag = ${JSON.stringify(t)}`)]);
  const shots = [];
  const shoot = async (c, file) => { const t = await c.evalJs('performance.now() / 1000'); const r = await c.s('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64')); shots.push({ file, t: +t.toFixed(4) }); };
  // shoot `who` as fast as it captures for `ms`
  const burst = async (c, prefix, ms) => { const end = Date.now() + ms; let i = 0; while (Date.now() < end) await shoot(c, `${prefix}-${String(i++).padStart(2, '0')}.jpg`); };
  const where = () => runner.evalJs(`(async () => { const s = await import('/js/state.js'); const m = s.store.me; return { x: +m.x.toFixed(2), z: +m.z.toFixed(2), rot: +m.rot.toFixed(2), moving: !!m.moving, sprinting: !!m.sprinting }; })()`);
  console.log('runner at', await where());
  // 1. FIXED CAMERA (the default): Shift + W, then A held (the heading snaps 45 degrees left), then D.
  await tag('fixed');
  await keys(`k('SH', true); k('W', true)`); await frames(runner, 30);
  await keys(`k('A', true)`); await burst(runner, 'fixed-A-runner', 700);
  await keys(`k('A', false); k('D', true)`); await burst(runner, 'fixed-D-runner', 700);
  await keys(`k('D', false); k('W', false); k('SH', false)`);
  await tag(''); await frames(runner, 30);
  console.log('after fixed', await where());
  await sleep(6000); // stamina back
  // 2. THE CHASE CAMERA: Shift + W, then A held: the camera trails the heading, so the runner circles.
  await keys(`k('C', true); k('C', false)`); await frames(runner, 40);
  await tag('chase');
  await keys(`k('SH', true); k('W', true)`); await frames(runner, 30);
  await keys(`k('A', true)`); await burst(runner, 'chase-A-runner', 900);
  await keys(`k('A', false); k('D', true)`); await burst(runner, 'chase-D-runner', 900);
  await keys(`k('D', false); k('W', false); k('SH', false)`);
  await tag(''); await frames(runner, 30);
  await sleep(6000);
  // 3. THE REMOTE VIEW: the runner circles beside the watcher (Shift + A alone, a tight circle) while
  // the watcher's screen is shot.
  await tag('remote');
  await keys(`k('SH', true); k('A', true)`); await frames(runner, 20);
  await burst(watcher, 'remote-A-watcher', 1600);
  await keys(`k('A', false); k('SH', false)`);
  await tag(''); await frames(runner, 30);
  for (const [who, c] of [['watcher', watcher], ['runner', runner]]) {
    await sleep(6000);
    await tag('stop-' + who);
    await keys(`k('SH', true); k('A', true)`); await frames(runner, 40);
    await keys(`k('A', false); k('SH', false)`);
    await burst(c, `stop-${who}`, 2200);
    await tag(''); await frames(runner, 10);
  }
  // 5. A STRAIGHT DASH on Shift + W past the watcher (the forepaws' stance, on both screens), and the stop out
  // of it on all fours in the middle of the watcher's screen; last because it carries the runner away
  await sleep(6000);
  await tag('dash');
  await keys(`k('SH', true); k('W', true)`);
  const dashEnd = Date.now() + 750;
  const dashShots = burst(watcher, 'dash-watcher', 2700);
  while (Date.now() < dashEnd) await sleep(20);
  await keys(`k('W', false); k('SH', false)`);
  await dashShots;
  await tag(''); await frames(runner, 10);
  const logs = { runner: await runner.evalJs('window.__sqwLog'), watcher: await watcher.evalJs('window.__sqwLog') };
  fs.writeFileSync(path.join(OUT, 'frames.json'), JSON.stringify({ phone: PHONE, root: ROOT, shots, logs }, null, 0));
  // the summary: per scenario, over the frames the runner was turning at a gallop
  const sum = (rows, label) => {
    const g = rows.filter((r) => r.key === 'gallop' || r.key === 'move');
    if (!g.length) return console.log(`  ${label}: no gait frames`);
    const mx = (k) => Math.max(...g.map((r) => Math.abs(r[k]))), mn = (k) => Math.min(...g.map((r) => r[k]));
    // a stride has each foot down at least once: the fraction of 0.3 s windows in which a foot never touched (< 0.025 u)
    const win = (k) => { let miss = 0, n = 0; for (let i = 0; i + 18 <= g.length; i += 6) { n++; if (!g.slice(i, i + 18).some((r) => r[k] < 0.025)) miss++; } return n ? +(miss / n).toFixed(2) : null; };
    const dts = g.map((r) => r.dt).filter((x) => x > 0).sort((a, b) => a - b);
    console.log(`  ${label.padEnd(16)} frames ${g.length} (median dt ${(dts[dts.length >> 1] * 1000).toFixed(1)} ms)  keys ${[...new Set(g.map((r) => r.key))].join('/')}  roll max ${mx('roll')}  yaw lag max ${mx('yawLag')}  lift max ${mx('lift')}`
      + `  never-down in 0.3 s: pawR ${win('pawR')} pawL ${win('pawL')} footR ${win('footR')} footL ${win('footL')}  min arm px R ${mn('armR')} L ${mn('armL')}`);
  };
  console.log(`\n${PHONE ? 'phone' : 'desktop'} runner, ${ROOT}`);
  for (const t of ['fixed', 'chase', 'remote']) { sum(logs.runner.filter((r) => r.tag === t), `runner ${t}`); sum(logs.watcher.filter((r) => r.tag === t), `watcher ${t}`); }
  // the dash: each forepaw's stance (frames within 8 mm of the floor in a row) and duty, at full speed
  for (const who of ['runner', 'watcher']) {
    const g = logs[who].filter((r) => r.tag === 'dash' && r.key === 'gallop' && r.speed > 9);
    const runs = (k) => { const out = []; let n = 0; for (const r of g) { if (r[k] < 0.008) n++; else if (n) { out.push(n); n = 0; } } return out.slice(1); };
    const avg = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '-');
    if (g.length) console.log(`  dash on the ${who.padEnd(7)} screen: ${g.length} gallop frames over 9 u/s, forepaw stance R ${avg(runs('pawR'))} / L ${avg(runs('pawL'))} frames, duty R ${(g.filter((r) => r.pawR < 0.008).length / g.length).toFixed(2)} / L ${(g.filter((r) => r.pawL < 0.008).length / g.length).toFixed(2)}, lift max ${Math.max(...g.map((r) => r.lift))}`);
  }
  // the stops: the branch the runner's rig played on each screen after the keys went up, as runs of
  // [key, seconds], and the four limbs' highest lowest point while it stood on all fours
  for (const t of ['stop-watcher', 'stop-runner', 'dash']) for (const who of ['runner', 'watcher']) {
    const rows = logs[who].filter((r) => r.tag === t);
    if (!rows.length) continue;
    const runs = []; for (const r of rows) { const last = runs[runs.length - 1]; if (last && last[0] === r.key) { last[2] = r.t; } else runs.push([r.key, r.t, r.t]); }
    const four = rows.filter((r) => r.key === 'four').slice(18); // from 0.3 s in: the blend down from the gallop has settled
    const limbs = four.length ? Math.max(...four.map((r) => Math.max(r.pawR, r.pawL, r.footR, r.footL))) : null;
    console.log(`  ${t.padEnd(13)} on the ${who.padEnd(7)} screen: ${runs.map(([k, a, b]) => `${k} ${(b - a).toFixed(2)} s`).join(' -> ')}; on all fours from 0.3 s in, every limb within ${limbs === null ? '-' : (limbs * 1000).toFixed(0)} mm of the floor, lift max ${four.length ? Math.max(...four.map((r) => r.lift)) : '-'}`);
  }
} catch (e) {
  console.error('live run failed:', e.message);
  process.exitCode = 1;
}
console.log(errors.length ? `console errors (${errors.length}):\n  ${errors.slice(0, 20).join('\n  ')}` : 'console errors: none');
try { if (chrome) chrome.kill('SIGKILL'); } catch {}
if (!serverGone) { server.kill('SIGTERM'); for (let i = 0; i < 40 && !serverGone; i++) await sleep(250); if (!serverGone) server.kill('SIGKILL'); }
cleanup();
process.exit(process.exitCode || 0);
