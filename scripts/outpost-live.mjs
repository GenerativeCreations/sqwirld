#!/usr/bin/env node
// outpost-live.mjs: the Meadow's crown outpost (Oakrest) PLAYED in the real game (cozy treehouses lane).
//
// The real server (server/index.js, in this process, on a private DATA_DIR) and the real page in Playwright's
// headless shell. One guest is set down on the grass beside the outpost oak (server side, the way a test
// harness skips the walk from the Drey) and from then on everything is KEYS, sent through the browser's own
// input pipeline (CDP Input.dispatchKeyEvent): walk into the bark, climb (W), top out onto the deck, walk to
// Thimble and press F (her shop window opens), walk to the Glide Perch and press F (the perch is found and the
// survey opens), pick the Great Drey and press Travel twice (you glide out of the unsafe wild). Then, from the
// Drey (safe), a periscope trip back to the Meadow lands on the perch's deck instead of the Meadow's gate.
// Stills of each step go to --out. Console errors and exceptions are collected and printed.
//
// outposts 2: --zone picks the camp (meadow, bramblewood, canopy, elderwood4); --to the perch it flies to
// (default: the Drey from the Meadow, Oakrest from anywhere else, found 'earlier' so the flight lands on it),
// and the run then flies back and lands on this camp's perch. A ledge camp (the Elderwood's) is walked onto,
// not climbed: the run sets you down at the camp's far end.
// Usage: node scripts/outpost-live.mjs --out DIR [--zone meadow] [--to meadow] [--port 9884] [--data DIR]
// The server on --port, Chrome's debugger on port + 1 (one lane's 10-port window). Everything it starts it stops.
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
if (!OUT) { console.error('usage: node scripts/outpost-live.mjs --out DIR [--zone meadow] [--to meadow] [--port 9884] [--data DIR]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const PORT = Number(flag('--port', 9884)), CDP = PORT + 1;
const ZONE = flag('--zone', 'meadow');
const TO = flag('--to', ZONE === 'meadow' ? 'drey' : 'meadow');
if (!(PORT >= 9800 && PORT <= 9998 && PORT % 10 <= 8)) { console.error(`ports ${PORT}/${CDP} are not inside one lane's window`); process.exit(2); }
const CHROME = inputBrowser();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mine = (d, pre) => { if (d) { fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, pre)); } return fs.mkdtempSync(path.join(os.tmpdir(), pre)); };
const data = mine(flag('--data'), 'outpost-data-');
const profile = mine(flag('--data'), 'outpost-chrome-');

process.env.PORT = String(PORT); process.env.HOST = '127.0.0.1'; process.env.DATA_DIR = data;
const serverLog = [];
const origLog = console.log, origErr = console.error, origWarn = console.warn;
console.log = (...a) => serverLog.push(a.join(' ')); console.warn = console.log; console.error = (...a) => serverLog.push('ERR ' + a.join(' '));
await import(path.join(HERE, 'server/index.js'));
const { S } = await import(path.join(HERE, 'server/state.js'));
const GAME = await import(path.join(HERE, 'server/game.js'));
const DUN = await import(path.join(HERE, 'shared/dungeon.js'));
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
  chrome = spawn(CHROME, ['--headless', ...SILENT_ARGS, '--use-angle=metal', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--window-size=1100,720', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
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
  const { browserContextId } = await call('Target.createBrowserContext');
  const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
  listeners.set(sessionId, (m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
  });
  const s = (method, params) => call(method, params, sessionId);
  await s('Page.enable'); await s('Runtime.enable');
  await s('Emulation.setDeviceMetricsOverride', { width: 1100, height: 720, deviceScaleFactor: 1, mobile: false });
  await s('Emulation.setFocusEmulationEnabled', { enabled: true });
  const evalJs = async (expression) => { const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await s('Page.navigate', { url: `http://127.0.0.1:${PORT}/?door=guest` });
  let joined = false;
  for (let i = 0; i < 80 && !joined; i++) { await sleep(500); joined = !!(await evalJs(`(async () => { try { const s = await import('/js/state.js'); return !!(s.store.joined && s.store.me && s.store.dungeon); } catch { return false; } })()`).catch(() => false)); }
  if (!joined) throw new Error('the guest never joined');
  await call('Target.activateTarget', { targetId }); await s('Page.bringToFront');
  const frames = (n) => evalJs(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(1) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
  const sweep = `(() => { for (const b of document.querySelectorAll('button')) { const t = (b.textContent || '').trim(); if (/^(got it|ok|okay|close|continue|let's go|lets go|skip)$/i.test(t) && b.getClientRects().length) b.click(); } return 1; })()`;
  await frames(240);
  for (let i = 0; i < 10; i++) { await evalJs(sweep); await frames(5); }
  const shot = async (file) => { await frames(8); const r = await s('Page.captureScreenshot', { format: 'jpeg', quality: 84 }); fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64')); say('    still ' + file); };
  // REAL KEYS: through the browser's input pipeline, not synthetic DOM events
  const KC = { W: ['KeyW', 'w', 87], A: ['KeyA', 'a', 65], S: ['KeyS', 's', 83], D: ['KeyD', 'd', 68], F: ['KeyF', 'f', 70], SP: ['Space', ' ', 32] };
  const held = new Set();
  const key = async (n, down) => { const [code, k, vk] = KC[n]; await s('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); };
  const setKeys = async (want) => {
    for (const k of [...held]) if (!want.includes(k)) { await key(k, false); held.delete(k); }
    for (const k of want) if (!held.has(k)) { await key(k, true); held.add(k); }
  };
  const tap = async (n) => { await key(n, true); await sleep(90); await key(n, false); };
  const meNow = () => evalJs(`(async () => { const s = await import('/js/state.js'); const m = s.store.me; return { x: m.x, z: m.z, y: m.y, climbing: !!m.climbing, zone: s.store.currentZoneId, dead: !!m.dead }; })()`);
  // the chase camera off, so the keys map to the fixed iso basis (W = -x-z, D = +x-z, S = +x+z, A = -x+z)
  await evalJs(`(() => { const b = document.getElementById('btn-followcam'); if (b && b.classList.contains('on')) b.click(); return 1; })()`);
  const toward = (dx, dz) => {
    // the iso basis: screen-up (W) is world (-1,-1), screen-right (D) is (+1,-1)
    const u = -(dx + dz), r = dx - dz, out = [];
    if (u > 0.3 * Math.abs(r)) out.push('W'); else if (u < -0.3 * Math.abs(r)) out.push('S');
    if (r > 0.3 * Math.abs(u)) out.push('D'); else if (r < -0.3 * Math.abs(u)) out.push('A');
    return out;
  };
  const walkTo = async (tx, ty, ms = 8000) => {
    const c = DUN.tileToWorld(tx, ty);
    const until = Date.now() + ms;
    let me = await meNow();
    while (Date.now() < until && Math.hypot(c.x - me.x, c.z - me.z) > 0.3) { await setKeys(toward(c.x - me.x, c.z - me.z)); await sleep(50); me = await meNow(); }
    await setKeys([]);
    return me;
  };

  // 0. SET DOWN at the outpost (server side), with a deep pool of health so the wild is no story
  const myId = await evalJs(`(async () => { const s = await import('/js/state.js'); return s.store.myId ?? s.store.me.id; })()`);
  const p = [...S.players.values()].find((x) => x.id === myId);
  const dz = S.zones.get(ZONE).dungeon;
  const op = (dz.pois.outposts || [])[0];
  check(!!op, `${ZONE} has an outpost: ${op && `${op.name}${op.tree ? ` up ${op.tree}` : ' on a ledge'}, house at ${op.tx},${op.ty}, floor at ${op.h}`}`);
  const tree = op.tree ? dz.pois.canopyTrees.find((t) => t.id === op.tree) : null;
  const keeper = dz.pois.npcs[op.keeper], perch = dz.pois.stations[op.perch];
  const kdef = S.zones.get(ZONE).npcs.find((n) => n.key === op.keeper)?.def;
  const [sx, sy] = op.side;
  const deckSet = new Set(op.deck.map(([x, y]) => x + ',' + y));
  // the camp cell beside a target, nearest where we stand (never the target, never the house)
  // (and, of those, the one farthest from the camp's other interactable, so F reaches the one we mean)
  const nextTo = (t, me, other) => {
    const c = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [t.tx + dx, t.ty + dy]).filter(([x, y]) => deckSet.has(x + ',' + y) && !(other && x === other.tx && y === other.ty));
    const w = (q) => DUN.tileToWorld(q[0], q[1]);
    const far = (q) => (other ? Math.hypot(q[0] - other.tx, q[1] - other.ty) : 0);
    c.sort((a, b) => far(b) - far(a) || Math.hypot(w(a).x - me.x, w(a).z - me.z) - Math.hypot(w(b).x - me.x, w(b).z - me.z));
    return c[0];
  };
  // (a squirrel out here walked past the Drey, and found the perch at the other end of today's flight earlier)
  for (const z of ['drey', TO]) if (!p.char.visited.includes(z)) p.char.visited.push(z);
  if (TO !== 'drey') p.char.perches = [TO];
  let foot;
  if (tree) {
    // the foot: open ground on the deck side of the bole, under the deck
    for (let k = 2; k <= 4 && !foot; k++) for (const o of [0, 1, -1, 2, -2]) {
      const x = tree.tx + sx * k + (sx ? 0 : o), y = tree.ty + sy * k + (sy ? 0 : o);
      if (DUN.layersAt(dz, x, y).includes(0)) { foot = [x, y]; break; }
    }
    GAME.travel(p, ZONE, { tx: foot[0], ty: foot[1] }, 0);
  } else {
    // a ledge camp is walked onto: set down on the far end of the camp from its house
    const far = op.deck.slice().sort((a, b) => Math.hypot(b[0] - op.tx, b[1] - op.ty) - Math.hypot(a[0] - op.tx, a[1] - op.ty))[0];
    foot = far;
    GAME.travel(p, ZONE, { tx: far[0], ty: far[1] }, op.h);
  }
  const godly = setInterval(() => { p.maxHp = Math.max(p.maxHp, 50000); p.hp = p.maxHp; }, 100);
  for (let i = 0; i < 40; i++) { await frames(5); const m = await meNow(); if (m.zone === ZONE) break; }
  for (let i = 0; i < 6; i++) { await evalJs(sweep); await frames(5); }
  await frames(60);
  let me = await meNow();
  check(me.zone === ZONE, `set down in ${ZONE} at ${foot}, y=${me.y.toFixed(2)}`);
  await shot('01-start.jpg');

  if (tree) {
    // 1. THE CLIMB: walk into the bark, then hold W to go up; Space pulls up at the lip onto the deck
    const into = DUN.tileToWorld(tree.tx + sx * 1, tree.ty + sy * 1);
    me = await meNow();
    const keysIn = toward(into.x - me.x, into.z - me.z);
    await setKeys(keysIn);
    for (let i = 0; i < 80 && !(await meNow()).climbing; i++) { await sleep(50); me = await meNow(); await setKeys(toward(into.x - me.x, into.z - me.z)); }
    me = await meNow();
    check(me.climbing, `walking into the bark latches the climb`);
    await setKeys(['W']);
    let topY = 0, still = 0, pulled = false;
    const climbStart = Date.now();
    for (let i = 0; i < 300; i++) {
      await sleep(50); me = await meNow();
      if (me.y > topY + 0.01) { topY = me.y; still = 0; } else still++;
      if (!me.climbing && me.y > op.h - 0.5) break;
      if (i === 30) await shot('02-climbing.jpg');
      if (me.climbing && still >= 6 && me.y > op.h - 2.5 && !pulled) { await setKeys([]); await tap('SP'); pulled = true; }
      if (!me.climbing && me.y < 0.5 && i > 20) break;
    }
    await setKeys([]);
    await frames(30);
    me = await meNow();
    const onTile = DUN.worldToTile(me.x, me.z);
    const onDeck = deckSet.has(onTile.tx + ',' + onTile.ty) || DUN.layersAt(dz, onTile.tx, onTile.ty).some((h) => Math.abs(h - op.h) < 0.6);
    check(!me.climbing && Math.abs(me.y - op.h) < 0.6 && onDeck, `the climb tops out at ${onTile.tx},${onTile.ty}, y=${me.y.toFixed(2)} (${((Date.now() - climbStart) / 1000).toFixed(1)} s)`);
    await shot('03-on-the-deck.jpg');
  }

  // 2. THE KEEPER: walk to her and press F
  me = await meNow();
  const kTo = nextTo(keeper, me, perch);
  me = await walkTo(kTo[0], kTo[1]);
  check(Math.abs(me.y - op.h) < 0.6, `walked the camp to ${kdef.name} without falling (y=${me.y.toFixed(2)})`);
  await tap('F'); await frames(30);
  const shop = await evalJs(`(() => { const t = document.body.innerText; return { open: t.includes(${JSON.stringify(kdef.name.toUpperCase())}) && t.includes(${JSON.stringify(kdef.title)}), line: (t.match(new RegExp(${JSON.stringify(kdef.idle.slice(0, 18).replace(/[.?*+^$()[\]{}|\\]/g, '\\$&'))} + '[^\\n]*')) || [''])[0] }; })()`);
  check(shop.open, `F at ${kdef.name} opens her shop window: "${shop.line}" (her shelf: ${kdef.stock.map((x) => x.b).join(', ')})`);
  await shot('04-keeper-shop.jpg');
  await s('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
  await s('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
  await frames(20);
  const stillOpen = await evalJs(`(async () => { const ui = await import('/js/ui.js'); return ui.anyWindowOpen(); })()`);
  check(!stillOpen, 'Escape puts her window away');

  // 3. THE PERCH: walk to it and press F: found (char.perches), and the survey opens, found perches first
  me = await meNow();
  const pTo = nextTo(perch, me, keeper);
  me = await walkTo(pTo[0], pTo[1]);
  check(Math.abs(me.y - op.h) < 0.6, `walked the camp to the Glide Perch (y=${me.y.toFixed(2)})`);
  await tap('F'); await frames(40);
  const peri = await evalJs(`(() => { const o = document.getElementById('periscope'); return { open: !!o, tabs: o ? [...o.querySelectorAll('.peri-tab')].map((b) => b.textContent) : [] }; })()`);
  check((p.char.perches || []).includes(ZONE), `the perch is found: char.perches = ${JSON.stringify(p.char.perches)}`);
  check(peri.open, `…and the survey opens from the wild (${peri.tabs.slice(0, 6).join(' | ')} …)`);
  if (TO !== 'drey') check(/^🪶/.test(peri.tabs[1] || ''), `…found perches listed first: "${peri.tabs[1]}"`);
  await shot('05-perch-survey.jpg');

  // 4. FLY: the destination's tab, then Travel twice (arm, confirm)
  const clickSel = async (js) => { const r = await evalJs(js); if (!r) return false; for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }); return true; };
  const rectOf = (pick) => `(() => { const b = ${pick}; if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
  const toName = DUN.ZONE_DEFS[TO].name;
  const tabOk = await clickSel(rectOf(`[...document.querySelectorAll('#periscope .peri-tab')].find((b) => b.textContent.includes(${JSON.stringify(toName)}))`));
  check(tabOk, `${toName} is on the survey`);
  await frames(30);
  await clickSel(rectOf(`document.querySelector('#periscope .peri-travel')`)); await frames(10);
  await clickSel(rectOf(`document.querySelector('#periscope .peri-travel')`));
  for (let i = 0; i < 60 && p.zone !== TO; i++) await sleep(100);
  await frames(90);
  const toPerch = S.zones.get(TO).npcs.find((n) => n.def?.kind === 'flight');
  const at = DUN.worldToTile(p.x, p.z);
  if (TO === 'drey') check(p.zone === 'drey', `Travel, Travel: glided out of the wild to ${p.zone}`);
  else {
    const pt = DUN.worldToTile(toPerch.x, toPerch.z);
    check(p.zone === TO && at.tx === pt.tx && at.ty === pt.ty && Math.abs(p.elev - toPerch.elev) < 0.01, `Travel, Travel: glided to ${TO} and landed on its perch (${at.tx},${at.ty}) at elev ${p.elev}`);
  }
  for (let i = 0; i < 6; i++) { await evalJs(sweep); await frames(5); }
  await shot('06-landed.jpg');

  // 5. AND BACK: from there, a trip back to this zone lands on this camp's perch (server periTravel)
  p.portalLockUntil = 0;
  GAME.periTravel(p, ZONE);
  for (let i = 0; i < 60 && p.zone !== ZONE; i++) await sleep(100);
  await frames(90);
  const back = DUN.worldToTile(p.x, p.z);
  check(p.zone === ZONE && back.tx === perch.tx && back.ty === perch.ty && Math.abs(p.elev - op.h) < 0.01, `a trip back to ${ZONE} lands on its perch (${back.tx},${back.ty}) at elev ${p.elev}`);
  for (let i = 0; i < 6; i++) { await evalJs(sweep); await frames(5); }
  await shot('07-landed-back.jpg');
  clearInterval(godly);
} catch (e) {
  say('ERROR', e.stack || e);
  results.push([false, 'threw: ' + e.message]);
}
say('\nconsole errors: ' + (errors.length ? '\n  ' + errors.join('\n  ') : 'none'));
const fails = results.filter(([ok]) => !ok).length;
say(`${results.length - fails}/${results.length} checks passed`);
if (fails) say(serverLog.filter((l) => /ERR|error/i.test(l)).slice(-20).join('\n'));
process.exit(fails ? 1 : 0);
