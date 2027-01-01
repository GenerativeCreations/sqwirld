#!/usr/bin/env node
// sqwirl-drey-bench.mjs: what a crowd of sqwirls costs to DRAW, in the Drey, at the game camera.
//
// The body lane's budget question ("at most +3 meshes per sqwirl; measure the Drey with 30 sqwirls on
// screen before and after, desktop and phone") answered as numbers, not a feeling: the real zone
// (shared/levels/drey.json through the real world.buildZoneMeshes and setupLighting, the zone's own
// palette), thirty real createSquirrel sqwirls standing around the spawn inside the play frame (a
// mix of looks, a third of them armed), the shipped play camera (orthographic, VIEW_SIZE 13 at
// PLAY_ZOOM 2, pitch asin(28/44), yaw pi/4) at 1280x800 (desktop) and 390x844 (the phone preset,
// built with the touch lighting). It renders the frame and reads three.js's own counters: draw
// calls (the colour pass; three resets them after the shadow map, so the shadow pass is reported
// as shadow-casting meshes per sqwirl), triangles, programs. Then it renders the
// SAME scene with no sqwirls, so the per-sqwirl cost is the difference, not an estimate.
//
// Before/after: point it at another checkout with --root (it serves that tree's public/ and shared/
// and imports ITS actors.js), e.g. a `git archive` of the base branch.
//
// Usage: node scripts/sqwirl-drey-bench.mjs [--root DIR] [--n 30] [--glide] [--json OUT]
// Ports: SQW_PORT_LO (default 9882) and +1, inside one lane's 10-port window (9870-9899).
//
// --glide (the leap-glide lane): the same thirty sqwirls GLIDING, a metre and a half up, each posed by
// the root tree's own animateSquirrel (sliced out of its main.js by scripts/sqwirl-rig.mjs, as the sheets
// are) for half a second of 60 Hz glide frames, so every membrane is fully open. The per-sqwirl delta
// against the standing run is the membrane's cost; against another tree's --glide run, the lane's.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { animModuleSource } from './sqwirl-rig.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const ROOT = path.resolve(flag('--root', HERE));
const N = Number(flag('--n', 30));
const PORT = Number(process.env.SQW_PORT_LO || 9882), CDP = PORT + 1;
if (!(PORT >= 9870 && PORT <= 9898 && PORT % 10 <= 8)) { console.error(`ports ${PORT}/${CDP} are not inside one lane's 10-port window (9870-9899)`); process.exit(2); }
const GLIDE = argv.includes('--glide');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/vendor/three/three.module.js","three/addons/":"/vendor/three/addons/"}}</${'script'}>
</head><body style="margin:0;background:#000"><script type="module">
import * as THREE from 'three';
import * as A from '/js/actors.js';
import * as world from '/js/world.js';
import * as D from '/shared/dungeon.js';
try {
  const q = new URLSearchParams(location.search);
  const W = +q.get('w'), H = +q.get('h'), touch = q.get('touch') === '1', n = +q.get('n');
  D.registerBakedLevel('drey', await fetch('/shared/levels/drey.json').then((r) => r.json()));
  const d = D.generateZone('drey', 810502026);
  const scene = new THREE.Scene();
  const lights = world.setupLighting(scene, { touch });
  const built = world.buildZoneMeshes(d, 'drey', scene, { touch });
  world.applyPalette(scene, lights, built.palette);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(1); renderer.setSize(W, H, false);
  document.body.appendChild(renderer.domElement);
  const sp = D.tileToWorld(d.spawn.tx, d.spawn.ty);
  const y0 = D.resolveHeight ? D.resolveHeight(d, sp.x, sp.z, 0) : 0;
  const VIEW = 13, ZOOM = 2, PITCH = Math.asin(28 / 44), YAW = Math.PI / 4;
  const hh = VIEW / ZOOM, hw = hh * W / H; // the play frame is 2*VIEW/ZOOM = 13 u tall (61.5 px/u at 800 px)
  const cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.1, 200);
  const target = new THREE.Vector3(sp.x, y0 + 0.6, sp.z);
  cam.position.copy(target).add(new THREE.Vector3(Math.sin(YAW) * Math.cos(PITCH), Math.sin(PITCH), Math.cos(YAW) * Math.cos(PITCH)).multiplyScalar(40));
  cam.lookAt(target); cam.updateMatrixWorld(true);
  lights.dir.position.copy(target).add(new THREE.Vector3(18, 30, 12)); lights.dir.target.position.copy(target); lights.dir.target.updateMatrixWorld();
  // thirty sqwirls on a jittered grid that fits inside the frame at this aspect
  const sqs = [];
  const cols = Math.max(3, Math.round(Math.sqrt(n * Math.min(2, W / H)))), rows = Math.ceil(n / cols);
  const spanX = Math.min(hw * 1.5, 11), spanZ = Math.min(hh * 1.4, 9);
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const sq = A.createSquirrel({ fur: i % 18, belly: i % 4, eyes: i % 4, ears: i % 4, tail: i % 6, chonk: (i * 3) % 11, cheeks: (i * 7) % 11 });
    if (i % 3 === 0) A.applyGear(sq, { w: ['twigSword', 1] });
    // lay the grid out in the camera's ground plane (right/forward of the view), centred on the spawn
    const u = (cols > 1 ? c / (cols - 1) - 0.5 : 0) * spanX, v = (rows > 1 ? r / (rows - 1) - 0.5 : 0) * spanZ;
    const rx = Math.cos(YAW), rz = -Math.sin(YAW), fx = -Math.sin(YAW), fz = -Math.cos(YAW);
    sq.group.position.set(sp.x + rx * u + fx * v, y0, sp.z + rz * u + fz * v);
    sq.group.rotation.y = i * 0.7;
    sqs.push(sq);
  }
  const frame = () => { renderer.render(scene, cam); renderer.render(scene, cam); return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, programs: renderer.info.programs.length }; };
  const empty = frame();
  if (q.get('glide') === '1') {
    // pose every sqwirl in a glide with the tree's own animateSquirrel (half a second of frames)
    const anim = await import('/__anim.js');
    for (const sq of sqs) {
      sq.group.position.y += 1.5;
      for (let f = 0; f <= 30; f++) { anim.setClock(200 + f / 60); anim.animateSquirrel(sq, { moving: true, jumping: true, gliding: true, jumpVel: -1.4, airGap: 3, attackAnimT: 1, abilityAnimT: 1 }, 200 + f / 60); }
    }
  }
  for (const sq of sqs) scene.add(sq.group);
  const full = frame();
  // three's info.render counts the COLOUR pass only (it resets after the shadow map is drawn), so
  // the shadow pass is counted here: one shadow-map draw per visible shadow-casting mesh.
  let casters = 0; for (const sq of sqs) sq.group.traverse((o) => { if (o.isMesh && o.castShadow && o.visible) casters++; });
  full.shadowCastersPerSqwirl = +(casters / n).toFixed(2);
  // how many of them the camera actually sees (a sqwirl outside the frame costs nothing and would flatter the number)
  const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const inView = sqs.filter((s) => fr.containsPoint(s.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)))).length;
  let meshes = 0; sqs[1].group.traverse((o) => { if (o.isMesh) meshes++; });
  let meshesArmed = 0; sqs[0].group.traverse((o) => { if (o.isMesh) meshesArmed++; });
  let visMembranes = 0; for (const sq of sqs) if (sq.patagium && (sq.patagium.skinOn || (sq.patagium.mesh && sq.patagium.mesh.visible))) visMembranes++; // the wing is in the trunk (glider-body lane) or its own mesh (a tree from before it)
  window.__out = { W, H, touch, n, inView, meshesPerBare: meshes, meshesPerArmed: meshesArmed, empty, full, glide: q.get('glide') === '1', visibleMembranes: visMembranes,
    perSqwirlCalls: +((full.calls - empty.calls) / n).toFixed(2), perSqwirlTris: Math.round((full.tris - empty.tris) / n) };
} catch (e) { window.__err = String((e && e.stack) || e); }
</${'script'}></body></html>`;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const send = (b, t) => { res.writeHead(200, { 'Content-Type': t, 'Cache-Control': 'no-store' }); res.end(b); };
  if (u === '/__bench.html') return send(PAGE, 'text/html');
  if (u === '/__anim.js') return send(animModuleSource(fs.readFileSync(path.join(ROOT, 'public/js/main.js'), 'utf8'), (sp) => (sp.startsWith('./') ? '/js/' + sp.slice(2) : sp)), 'text/javascript');
  const file = u.startsWith('/shared/') ? path.join(ROOT, 'shared', u.slice(8)) : path.join(ROOT, 'public', u.slice(1));
  fs.readFile(file, (err, buf) => { if (err) { res.writeHead(404); res.end(); return; } send(buf, MIME[path.extname(file)] || 'application/octet-stream'); });
});
await new Promise((r, j) => { server.once('error', j); server.listen(PORT, '127.0.0.1', r); });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwbench-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--no-first-run',
  '--no-default-browser-check', '--window-size=640,480', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill(); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} try { server.close(); } catch {} };
process.on('exit', cleanup);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tab;
for (let i = 0; i < 80 && !tab; i++) { try { tab = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: 'PUT' })).json(); } catch { await sleep(250); } }
const ws = new WebSocket(tab.webSocketDebuggerUrl, { perMessageDeflate: false });
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
let id = 0; const pend = new Map();
ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const k = ++id; pend.set(k, r); ws.send(JSON.stringify({ id: k, method, params })); });
const evalJs = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.result?.value;
const out = [];
for (const [name, w, h, touch] of [['desktop', 1280, 800, 0], ['phone', 390, 844, 1]]) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/__bench.html?w=${w}&h=${h}&touch=${touch}&n=${N}&glide=${GLIDE ? 1 : 0}` });
  let st = null;
  for (let i = 0; i < 600 && !st; i++) { st = await evalJs('window.__err ? {err: window.__err} : (window.__out || null)'); if (!st) await sleep(200); }
  if (!st || st.err) { console.error(name, st ? st.err : 'timed out'); process.exitCode = 1; continue; }
  out.push({ preset: name, ...st });
  console.log(`${name.padEnd(8)} ${w}x${h}  ${st.glide ? `GLIDING (${st.visibleMembranes} membranes open) ` : ''}sqwirls ${st.n} (${st.inView} in view)  meshes/sqwirl ${st.meshesPerBare} (armed ${st.meshesPerArmed})  ` +
    `draw calls ${st.empty.calls} empty -> ${st.full.calls} with sqwirls (+${st.perSqwirlCalls}/sqwirl)  tris +${st.perSqwirlTris}/sqwirl  shadow casters ${st.full.shadowCastersPerSqwirl}/sqwirl  programs ${st.full.programs}`);
}
if (flag('--json')) fs.writeFileSync(flag('--json'), JSON.stringify({ root: ROOT, out }, null, 1));
ws.close();
cleanup();
process.exit(process.exitCode || 0);
