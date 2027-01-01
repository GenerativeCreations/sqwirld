#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { animModuleSource } from './sqwirl-rig.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt; };
// --root DIR renders ANOTHER checkout's rig (its public/ and shared/) with this harness, so a
// before/after pair is the same sheet code over two trees (e.g. a `git archive` of the base).
const ROOT = path.resolve(flag('--root', HERE));

// ---- the sheet list: file name -> motion ids (see sqwirl-rig.mjs motions()) ----
const SHEETS = [
  ['rig', ['rig']],
  ['idle', ['idle']], ['walk', ['walk']], ['turn', ['turn']],
  ['jump', ['jump']], ['leap', ['leap']], ['glide', ['glide']], ['glide-bank', ['glide-bank']],
  ['climb', ['climb']], ['climb-stride', ['climb-stride']], ['climb-down', ['climb-down']], ['climb-round', ['climb-round']], ['climb-foot', ['climb-foot']], ['climb-back', ['climb-back']], ['mantle', ['mantle']],
  ['attack-melee', ['attack-melee']], ['attack-families', ['attack-families']], ['block', ['block']],
  ['tailsweep', ['ability-tailsweep']], ['bellyflop', ['ability-bellyflop']],
  ['bite-throw', ['ability-bite', 'ability-acorn-throw']],
  ['naps', ['nap-curl', 'nap-sprawl']],
  ['emote-sit-wave', ['emote-sit', 'emote-wave']], ['emote-bow-cheer', ['emote-bow', 'emote-cheer']],
  ['emote-dance-dance2', ['emote-dance', 'emote-dance2']], ['emote-dance3-flex', ['emote-dance3', 'emote-flex']],
  ['emote-point-shrug', ['emote-point', 'emote-shrug']], ['emote-pointleft-pointright', ['emote-pointleft', 'emote-pointright']],
  ['emote-pointfront-pointback', ['emote-pointfront', 'emote-pointback']], ['emote-joy-highfive', ['emote-joy', 'emote-highfive']],
  ['emote-airfive-facerub', ['emote-airfive', 'emote-facerub']], ['emote-frontflip-backflip', ['emote-frontflip', 'emote-backflip']],
  ['emote-sideflip-tailfluff', ['emote-sideflip', 'emote-tailfluff']], ['emote-earscratch-lookabout', ['emote-earscratch', 'emote-lookabout']],
  // the motion build's additions, numbered after the audit's 30 so the audit's file names hold
  ['scamper', ['scamper']], ['sprint', ['sprint']], ['stop', ['stop']], ['jump-full', ['jump-full']], ['landing', ['drop']],
  ['idle-startle', ['idle', 'startle']],
  ['glide-land', ['glide-land']],
  // the leap-glide lane's: the long leap's touchdown from the side at 1/60 s, and the landings compared
  ['leap-touch', ['leap-touch']], ['landings', ['landings']],
  ['glide-flight', ['glide-flight']],
  ['glide-tails', ['glide-tails']], ['glide-gear', ['glide-gear']],
  // the glider-body lane: the join up close, from above, below and the side
  ['join-above', ['join-above']], ['join-below', ['join-below']], ['join-side', ['join-side']], ['glide-furs', ['glide-furs']],
  // the body lane's close-ups: the shoulder join, the front paw in each of its shapes, the game camera
  ['body', ['body']],
  // the living face: each expression shape, a driven look to either side, the ears
  ['face', ['face']],
  // the shared actor material on busy ground: a sqwirl, a dark one, an NPC and two enemies
  ['shading', ['shading']],
  // every fur colour, with the belly and eye colours, ear and tail styles and chonk cycled through
  ['looks', ['looks']],
  // the cuteness pass: the baby-schema scorecard, every fur x eye colour at the game camera, and the
  // character creator at every chonk stop
  ['cute', ['cute']], ['eyes', ['eyes']], ['creator', ['creator']], ['headgear', ['headgear']], ['fixes', ['fixes']],
  // the cheeks lane: the pouch at every cargo level per fur, the chew, the determined face, the hats, the reference framing
  ['cheeks-light', ['cheeks-light']], ['cheeks-mid', ['cheeks-mid']], ['cheeks-dark', ['cheeks-dark']],
  ['cheeks-chew', ['cheeks-chew']], ['cheeks-face', ['cheeks-face']], ['cheeks-hats', ['cheeks-hats']], ['cheeks-ref', ['cheeks-ref']],
  ['cute-c0', ['cute-c0']], ['cute-c10', ['cute-c10']],
  // the cheeks lane's follow-up: leaner at rest (NPCs and an opted-out player)
  ['cheeks-rest', ['cheeks-rest']],
  // the tree-look lane: a tree squirrel's lean face and the acorn in its teeth (look.form 'tree')
  ['tree-levels', ['tree-levels']], ['tree-acorn', ['tree-acorn']], ['tree-pickup', ['tree-pickup']], ['tree-clear', ['tree-clear']],
  // the gallop lane: Shift is four legs, plain movement is upright, the tail tucks into an S at a stop
  ['gallop-side', ['gallop-side']], ['gait-strip', ['gait-strip']], ['stop-tuck', ['stop-tuck']],
  ['gallop-actions', ['gallop-attack', 'gallop-leap', 'gallop-glide']],
  // the animation lane: the turn at a gallop (and the scamper's, for comparison)
  ['gallop-turn', ['gallop-turn']], ['gallop-circle', ['gallop-circle']], ['scamper-turn', ['scamper-turn']],
  ['fore-stance', ['fore-stance']], ['gallop-tail', ['gallop-tail']], ['stop-four', ['stop-four']], ['four-phases', ['four-phases']], ['four-cancel', ['four-cancel']],
  // the weapons design pass (scripts/sqwirl-weapons.mjs): every archetype, NOW over PROPOSED, one sheet a family
  ['weapons-blade', ['weapons-blade']], ['weapons-dagger', ['weapons-dagger']], ['weapons-heavy', ['weapons-heavy']],
  ['weapons-pike', ['weapons-pike']], ['weapons-flail', ['weapons-flail']], ['weapons-bow', ['weapons-bow']],
  ['weapons-sling', ['weapons-sling']], ['weapons-launcher', ['weapons-launcher']], ['weapons-thrown', ['weapons-thrown']],
  ['weapons-flail-windup', ['weapons-flail-windup']], ['weapons-combo', ['weapons-combo']],
];
if (argv.includes('--list')) { SHEETS.forEach(([f, ids], i) => console.log(`${String(i).padStart(2, '0')}-${f}: ${ids.join(', ')}`)); process.exit(0); }
const OUT = flag('--out');
if (!OUT) { console.error('usage: node scripts/sqwirl-sheets.mjs --out DIR [--only a,b] [--stats FILE] [--quality 0.8] | --list'); process.exit(2); }
const ONLY = flag('--only') ? new Set(flag('--only').split(',')) : null;
const STATS = flag('--stats');
const QUALITY = Number(flag('--quality', 0.8));
fs.mkdirSync(OUT, { recursive: true });

const PORT_LO = Number(process.env.SQW_PORT_LO || 9870);
const PORT = PORT_LO, CDP = PORT_LO + 1;
if (!(PORT_LO >= 9870 && PORT_LO <= 9898 && PORT_LO % 10 <= 8)) { console.error(`ports ${PORT_LO}/${PORT_LO + 1} are not inside one lane's 10-port window (9870-9899)`); process.exit(2); }
const BEFORE = flag('--before');
// One 10-port window per lane: 9870 the audit, 9880 the body lane, 9890 the motion lane.
const LANE_LO = Math.floor(PORT_LO / 10) * 10;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MAIN_SRC = fs.readFileSync(path.join(ROOT, 'public/js/main.js'), 'utf8');
const CAM_SRC = fs.readFileSync(path.join(ROOT, 'public/js/camassist.js'), 'utf8');
const ANIM = animModuleSource(MAIN_SRC, (s) => (s.startsWith('./') ? '/js/' + s.slice(2) : s));
// --before: REV's files, straight out of git (public/js/* under /__before/js/, shared/* under
// /__before/shared/), and REV's animateSquirrel sliced by the SAME slicer with its imports pointed
// there. Only the rig modules move: anything REV's files import by absolute path (/shared/items.js,
// three) resolves to today's copy, which the motion lane does not change.
const gitShow = (rel) => { try { return execFileSync('git', ['-C', ROOT, 'show', `${BEFORE}:${rel}`], { maxBuffer: 64 << 20 }); } catch { return null; } };
const BEFORE_MAIN = BEFORE ? gitShow('public/js/main.js') : null;
if (BEFORE && !BEFORE_MAIN) { console.error(`--before ${BEFORE}: git show failed`); process.exit(2); }
const ANIM_BEFORE = BEFORE ? animModuleSource(BEFORE_MAIN.toString('utf8'), (s) => (s.startsWith('./') ? '/__before/js/' + s.slice(2) : '/__before' + s)) : null;

const HARNESS = `<!doctype html>
<html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/vendor/three/three.module.js","three/addons/":"/vendor/three/addons/"}}</${'script'}>
<style>html,body{margin:0;background:#000}</style>
</head><body>
<script type="module">
import * as THREE from 'three';
import * as A from '/js/actors.js';
import * as world from '/js/world.js';
import * as G from '/js/grip.js';
import * as anim from '/__anim.js';
import * as R from '/scripts/sqwirl-rig.mjs';
const WEAP = await import('/scripts/sqwirl-weapons.mjs').catch(() => null); // the weapons design pass (absent in an older checkout)
const FACE = await import('/js/face.js').catch(() => null); // absent in a checkout from before the body lane
try {
  const q = new URLSearchParams(location.search);
  const ids = q.get('ids').split(',');
  const QUALITY = +q.get('quality');
  const [mainSrc, camSrc] = await Promise.all([fetch('/js/main.js').then((r) => r.text()), fetch('/js/camassist.js').then((r) => r.text())]);
  const C = R.gameConsts(mainSrc, camSrc);
  const REMOTE = R.remoteFields(mainSrc);
  const ALL = R.motions(C, anim.EMOTE_DUR).concat(WEAP ? WEAP.weaponMotions(C) : []);
  const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: REMOTE };
  env.A = A; env.FACE = FACE;
  let envBefore = null;
  if (q.get('before') === '1') {
    const [AB, GB, animB, mainB, FB] = await Promise.all([import('/__before/js/actors.js'), import('/__before/js/grip.js'), import('/__before/__anim.js'), fetch('/__before/js/main.js').then((r) => r.text()), import('/__before/js/face.js').catch(() => null)]);
    envBefore = { createSquirrel: AB.createSquirrel, applyGear: AB.applyGear, setWeaponThrown: GB.setWeaponThrown, anim: animB, remote: R.remoteFields(mainB), A: AB, FACE: FB };
  }
  // The still sheets (rig, face, looks, the scorecard, the eyes, the creator) draw one row per env:
  // BEFORE (REV's own modules) above AFTER (this tree) when --before is given, else just this tree.
  const ENVS = envBefore ? [['BEFORE', envBefore], ['AFTER', env]] : [['', env]];
  const envTag = (tag, label) => (tag ? tag + ': ' : '') + label;
  const envOf = (blk) => (blk.env === 'before' ? envBefore : env);
  const PX_PER_U = 800 / (2 * C.VIEW_SIZE / C.PLAY_ZOOM);    // 1:1 CSS px of an 800 px tall viewport at play zoom
  const GAME_DIR = new THREE.Vector3(Math.sin(Math.PI / 4) * Math.cos(C.PITCH_DEFAULT), Math.sin(C.PITCH_DEFAULT), Math.cos(Math.PI / 4) * Math.cos(C.PITCH_DEFAULT));
  const GAME_YAW = 3 * Math.PI / 4;                            // facing screen-right under camYaw pi/4

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(1);
  const idr = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  idr.setPixelRatio(1);
  const scene = new THREE.Scene();
  const lights = world.setupLighting(scene, { touch: false });
  const pal = world.zonePalette('glade');
  world.applyPalette(scene, lights, pal);
  scene.fog = null;
  world.setBrightness(lights, 1);
  const floorC = pal && pal.floor ? new THREE.Color().setRGB(pal.floor[0], pal.floor[1], pal.floor[2]) : new THREE.Color(0x3a4a28);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.MeshStandardMaterial({ color: floorC, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.001; ground.receiveShadow = true;
  scene.add(ground);
  // the bark the climb poses are held against: a vertical slab at the server's 0.45 latch contact
  const bark = new THREE.Mesh(new THREE.BoxGeometry(1.6, 5, 0.3), new THREE.MeshStandardMaterial({ color: 0x5e4630, roughness: 1 }));
  bark.receiveShadow = true;

  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -60, 60);
  const idMats = {
    body: new THREE.MeshBasicMaterial({ color: 0xffffff }), arm: new THREE.MeshBasicMaterial({ color: 0xff0000 }),
    leg: new THREE.MeshBasicMaterial({ color: 0x00ff00 }), tail: new THREE.MeshBasicMaterial({ color: 0x0000ff }),
    weapon: new THREE.MeshBasicMaterial({ color: 0xffff00 }),
    membrane: new THREE.MeshBasicMaterial({ color: 0xff00ff, side: THREE.DoubleSide }), // the leap-glide lane's patagium
  };
  const classOf = (ent, m) => {
    for (let o = m; o; o = o.parent) {
      const u = o.userData || {};
      if (u.isHeld || o === ent.gear) return 'weapon';
      if (u.isUpperArm || u.isForearm || u.isPaw) return 'arm';
      if (u.isHindLeg) return 'leg';
      if (o === ent.tail) return 'tail';
      if (o === ent.body) return 'body';
    }
    return 'body';
  };

  // ID pass: every mesh of the squirrel flat-coloured by part, everything else in the scene hidden
  // (ground, bark, the palette's backdrop), a flat background. Returns the undo.
  function idOn(ent, bgHex) {
    const saved = [], hidden = [];
    // the body lane's contact shadow is a decal on the ground, not a part of the sqwirl: hidden here
    ent.group.traverse((o) => { if (o.isMesh && o.userData.isContactShadow && o.visible) { hidden.push(o); o.visible = false; } else if (o.isMesh) { saved.push([o, o.material]); o.material = idMats[classOf(ent, o)]; } });
    for (const o of scene.children) if (o !== ent.group && o.visible && !o.isLight) { hidden.push(o); o.visible = false; }
    if (bark.parent === ent.group && bark.visible) { hidden.push(bark); bark.visible = false; }
    const bg = scene.background; scene.background = new THREE.Color(bgHex);
    return () => { scene.background = bg; for (const [o, m] of saved) o.material = m; for (const o of hidden) o.visible = true; };
  }
  const viewDir = (v) => new THREE.Vector3(Math.sin(v.yaw) * Math.cos(v.pitch), Math.sin(v.pitch), Math.cos(v.yaw) * Math.cos(v.pitch));
  const CLOSE = { yaw: Math.PI / 2 - 0.55, pitch: 0.22 };   // the +X side (armR, the weapon arm), 31 degrees toward the face
  const closeViewOf = (M) => M.closeView || (M.id === 'glide-bank' ? { yaw: Math.PI + 0.35, pitch: 0.35 } : CLOSE);
  const groundFor = (M) => M.groundOn || (!M.air && !M.bark);
  const _v = new THREE.Vector3();
  function project(ent, dir, acc) {
    cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
    ent.group.updateMatrixWorld(true);
    ent.group.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      let vis = true; for (let p = o.parent; p; p = p.parent) if (p.visible === false) vis = false;
      if (!vis) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 3) {
        _v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(cam.matrixWorldInverse);
        if (_v.x < acc.x0) acc.x0 = _v.x; if (_v.x > acc.x1) acc.x1 = _v.x;
        if (_v.y < acc.y0) acc.y0 = _v.y; if (_v.y > acc.y1) acc.y1 = _v.y;
      }
    });
  }
  // The close view is POSE ONLY (a treadmill on every axis, no ground under a vertical motion), so
  // the squirrel fills its cell; the game-camera row keeps the vertical travel, the way the game
  // frames it (the camera follows the layer, not the jump).
  function placeRender(ent, fr, M, which) {
    const follow = M.id === 'glide-bank' || (M.follow && which === 'close');
    ent.group.position.set(0, which === 'game' || M.closeY ? (fr.ry || 0) : 0, 0);
    ent.group.rotation.y = (follow ? 0 : (fr.yaw || 0)) + (which === 'game' ? (M.gameYaw ?? GAME_YAW) : 0);
  }
  function blocksOf(M) {
    const pre = [];
    if (envBefore && M.beforeBlocks) {
      for (const b of M.beforeBlocks) pre.push({ ...b, env: 'before', label: 'BEFORE: ' + (b.label || 'chonk ' + b.chonk) });
    } else if (envBefore) {
      const b0 = M.blocks ? M.blocks[0] : { chonk: 5 };
      pre.push({ ...b0, env: 'before', label: 'BEFORE: ' + (b0.label || 'chonk ' + b0.chonk) });
      if (M.remoteRow) pre.push({ chonk: 5, remote: true, env: 'before', label: 'BEFORE: chonk 5, REMOTE view' });
    }
    if (M.blocks) return pre.concat(M.blocks.map((b) => ({ ...b, label: (envBefore ? 'AFTER: ' : '') + (b.label || 'chonk ' + b.chonk) })));
    const out = [0, 5, 10].map((c) => ({ chonk: c, label: (envBefore ? 'AFTER: ' : '') + 'chonk ' + c }));
    if (M.tailContrast) out.push({ chonk: 5, look: { tail: 4 }, label: (envBefore ? 'AFTER: ' : '') + 'chonk 5, tail 4 plume' });
    if (M.remoteRow) out.push({ chonk: 5, remote: true, label: (envBefore ? 'AFTER: ' : '') + 'chonk 5, REMOTE view' });
    return pre.concat(out);
  }
  function cellRender(r, w, h) { r.setSize(w, h, false); r.render(scene, cam); return r.domElement; }
  function pixelStats(w, h) {
    const gl = idr.getContext();
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const n = { body: 0, arm: 0, leg: 0, tail: 0, weapon: 0, membrane: 0 };
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (r > 200 && g > 200 && b > 200) n.body++;
      else if (r > 200 && g > 200) n.weapon++;
      else if (r > 200 && b > 200) n.membrane++;
      else if (r > 200) n.arm++;
      else if (g > 200) n.leg++;
      else if (b > 200) n.tail++;
    }
    return n;
  }
  function renderGame(ent, fr, M, GW, GH, withIds) {
    placeRender(ent, fr, M, 'game');
    const hw = GW / 2 / PX_PER_U, hh = GH / 2 / PX_PER_U;
    // grounded: the ground point under the squirrel sits 22% up from the cell's bottom edge, the way
    // the game frames the player (the camera follows me.y, the LAYER, not the jump height)
    const target = new THREE.Vector3(0, M.air ? 0.35 : (0.5 - 0.22) * GH / PX_PER_U / Math.cos(C.PITCH_DEFAULT), 0);
    cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh; cam.updateProjectionMatrix();
    cam.position.copy(target).addScaledVector(GAME_DIR, 20); cam.lookAt(target); cam.updateMatrixWorld(true);
    lights.dir.position.copy(target).add(new THREE.Vector3(18, 30, 12).multiplyScalar(0.2));
    lights.dir.target.position.copy(target); lights.dir.target.updateMatrixWorld();
    const img = cellRender(renderer, GW, GH);
    let stats = null;
    if (withIds) {
      const restore = idOn(ent, 0x000000);
      idr.setSize(GW, GH, false); idr.render(scene, cam);
      stats = pixelStats(GW, GH);
      // THE WING (the glider-body lane) is part of the trunk's mesh, so it reads as body in the ID
      // render: its share is what the body loses when the trunk's draw range stops short of it
      const P = ent.patagium;
      if (P && P.skinOn) {
        P.geo.setDrawRange(0, P.base);
        idr.render(scene, cam);
        const s2 = pixelStats(GW, GH);
        P.geo.setDrawRange(0, P.base + P.skin);
        stats.membrane = stats.body - s2.body;
        stats.body = s2.body;
      }
      restore();
    }
    return { img, stats };
  }
  // closeY sheets (real heights in the close view, seen side-on): the ground plane is edge-on, so the
  // floor is drawn as a dark line at y = 0 instead, which makes the contact order readable
  const floorLine = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 12), new THREE.MeshBasicMaterial({ color: 0x2a2418 }));
  function renderClose(ent, fr, M, S, frame) {
    placeRender(ent, fr, M, 'close');
    const gv = ground.visible; ground.visible = gv && !M.vertical && !M.closeY;
    if (M.closeY) { floorLine.position.set(0, 0, 0); scene.add(floorLine); }
    const dir = viewDir(closeViewOf(M));
    cam.left = frame.x0; cam.right = frame.x1; cam.top = frame.y1; cam.bottom = frame.y0; cam.updateProjectionMatrix();
    cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
    lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
    const img = cellRender(renderer, S, S);
    ground.visible = gv;
    if (M.closeY) scene.remove(floorLine);
    return img;
  }

  // ================================================================================================
  // THE CUTENESS SCORECARD (the cuteness pass, 2026-09-27). The baby schema (Lorenz 1943; Glocker et
  // al. 2009) measured on the rig as the player sees it: each sqwirl is rendered with every part
  // flat-coloured by what it is (skull + cheeks, muzzle + nose, iris, catchlight, the pale eye-ring,
  // ears, trunk, arms, legs, tail, gear) and the pixels are counted. Parts inside the merged head and
  // face meshes are told apart by their vertex colours (the look's fur, belly, eye and nose colours),
  // so the same classifier reads REV's rig and this one. Numbers per view:
  //   headBody   head pixels (skull, muzzle, eyes, ring; no ears) over body pixels (trunk + limbs)
  //   eyeHead    iris + catchlight pixels over head pixels
  //   eyeY       the eyes' centroid height on the ON-SCREEN head, 0 at its lowest pixel, 1 at its top
  //   muzzleHead muzzle + nose pixels over head pixels
  //   round      circularity of the head + body silhouette (4 pi A / P^2, 1 = a disc; no ears, no tail)
  //   limbs      arm + leg pixels over body pixels
  //   eyeC       at 1:1 on the normal render: the contrast ratio (WCAG) of the iris against the pixels
  //              touching it (fur, eye-ring or muzzle), i.e. whether its outline reads at all; eyeC2
  //              the same against a 2 px surround
  //   eyePx      iris pixels at 1:1
  // Proportions are counted at 4x the game camera's pixel density (the same projection, less
  // quantisation); eyeC and eyePx at the game camera's own 1:1.
  const CLS_RGB = { skull: [2, 2, 2], muzzle: [2, 1, 0], eye: [0, 0, 2], catch: [0, 2, 2], ring: [2, 2, 1], ear: [1, 0, 1], trunk: [1, 1, 1], arm: [2, 0, 0], leg: [0, 2, 0], tail: [0, 0, 1], gear: [2, 2, 0] };
  const LV = [0, 0.5, 1];
  const KEY2CLS = {};
  for (const k of Object.keys(CLS_RGB)) { const c = CLS_RGB[k]; KEY2CLS[c[0] * 9 + c[1] * 3 + c[2]] = k; }
  const lvOf = (b) => (b < 64 ? 0 : b < 222 ? 1 : 2);
  const idVC = new THREE.MeshBasicMaterial({ vertexColors: true });
  const sameCol = (arr, i, c) => Math.abs(arr[i * 3] - c.r) < 2e-3 && Math.abs(arr[i * 3 + 1] - c.g) < 2e-3 && Math.abs(arr[i * 3 + 2] - c.b) < 2e-3;
  const HEADSET = new Set(['skull', 'muzzle', 'eye', 'catch', 'ring']);
  const BODYSET = new Set(['trunk', 'arm', 'leg']);
  const srgbLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lumAt = (lum, i) => 0.2126 * srgbLin(lum[i * 4]) + 0.7152 * srgbLin(lum[i * 4 + 1]) + 0.0722 * srgbLin(lum[i * 4 + 2]);
  // the views: three game-camera headings (the sqwirl facing the camera, three-quarters, and in
  // profile running screen-right, the sheets' default) and two close-ups
  const CUTE_VIEWS = [
    { id: 'game-toward', label: 'game cam: facing us', yaw: Math.PI / 4 },
    { id: 'game-34', label: 'game cam: 3/4', yaw: Math.PI / 2 },
    { id: 'game-profile', label: 'game cam: profile', yaw: 3 * Math.PI / 4 },
    { id: 'close-front', label: 'close: front', close: { yaw: 0, pitch: 0.1 } },
    { id: 'close-34', label: 'close: 3/4', close: { yaw: -0.45, pitch: 0.32 } },
  ];
  const CUTE_LOOKS = [
    { fur: 2, eyes: 0, belly: 0, ears: 1, tail: 0 }, { fur: 13, eyes: 2, belly: 1, ears: 3, tail: 1 },
    { fur: 11, eyes: 1, belly: 2, ears: 0, tail: 3 }, { fur: 5, eyes: 3, belly: 0, ears: 2, tail: 4 }, { fur: 14, eyes: 1, belly: 3, ears: 1, tail: 5 },
  ];
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  // ================================================================================================
  // THE CHEEKS LANE (2026-09-27): the pouches as the head's own skin. The six cargo levels (shared/
  // cheekcargo.js cheekValueForLevel: cheeks 0, 2, 4, 6, 8, 10) per fur and chonk; the chew and the
  // deflate a level change now plays on the mesh already drawn (and the rebuild it used to be); the
  // determined face's puff; the pouch under every hat; and the head in the reference photo's framing.
  const CHEEK_VALUES = [0, 2, 4, 6, 8, 10];
  const HEAD34 = { yaw: -0.45, pitch: 0.32 };
  function headCell(ent, view, half, S, at) {
    const dir = viewDir(view);
    cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
    ent.group.updateMatrixWorld(true);
    const a = at || [0, 0.15, 0.08];
    const hc = ent.head.localToWorld(new THREE.Vector3(a[0], a[1], a[2])).applyMatrix4(cam.matrixWorldInverse);
    cam.left = hc.x - half; cam.right = hc.x + half; cam.top = hc.y + half; cam.bottom = hc.y - half; cam.updateProjectionMatrix();
    lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
    return cellRender(renderer, S, S);
  }
  // the game camera at 1:1 on the head, blown up k times with no smoothing (the pixels a player gets)
  function gameHead(ent, yaw, S, k, at) {
    ent.group.rotation.y = yaw; ent.group.updateMatrixWorld(true);
    const n = Math.round(S / k), hw = n / 2 / PX_PER_U;
    cam.left = -hw; cam.right = hw; cam.top = hw; cam.bottom = -hw; cam.updateProjectionMatrix();
    const a = at || [0, 0.1, 0.16]; // head-local, or a function of the entity giving a world point
    const t = typeof a === 'function' ? a(ent) : ent.head.localToWorld(new THREE.Vector3(a[0], a[1], a[2]));
    cam.position.copy(t).addScaledVector(GAME_DIR, 20); cam.lookAt(t); cam.updateMatrixWorld(true);
    lights.dir.position.copy(t).add(new THREE.Vector3(18, 30, 12).multiplyScalar(0.2)); lights.dir.target.position.copy(t); lights.dir.target.updateMatrixWorld();
    renderer.setSize(n, n, false); renderer.render(scene, cam);
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const cg = c.getContext('2d'); cg.imageSmoothingEnabled = false; cg.drawImage(renderer.domElement, 0, 0, n, n, 0, 0, S, S);
    return c;
  }
  function sheetHead(W, H, title, note) {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle'; g.fillText(title, 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif'; g.fillText(note, 8, TITLE_H + NOTE_H / 2);
    return { cv, g };
  }
  const tagCol = (tag) => (tag === 'BEFORE' ? '#e0a080' : '#e8e8e8');
  // drive the face layer alone (no pose chain) so only the face and the pouches move: secs of 60 Hz frames
  const faceOnly = (E, ent, st, from, secs, each) => {
    const n = Math.round(secs * 60);
    for (let f = 0; f <= n; f++) {
      E.FACE.updateFace(ent, st, 0, from + f / 60);
      if (ent._face) { ent._face.nextBlink = 99; ent._face.idle.next = 99; }
      if (each) each(f / 60);
    }
  };

  // ---- the six levels, per fur: chonk 0 / 5 / 10, BEFORE over AFTER, close 3/4 over the game camera 1:1
  const CHEEK_FURS = { light: { fur: 11, belly: 2, eyes: 1, ears: 0, tail: 3, label: 'fur 11 (cream)' }, mid: { fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, label: 'fur 2 (brown)' }, dark: { fur: 13, belly: 1, eyes: 2, ears: 3, tail: 1, label: 'fur 13 (sable)' } };
  function cheekLevelsSheet(which) {
    const LK = CHEEK_FURS[which];
    const S = 160, GHc = 120;
    const { cv, g } = sheetHead(LABEL_W + CHEEK_VALUES.length * S, TITLE_H + NOTE_H + 3 * ENVS.length * (S + GHc + 18) + 10,
      'the cheek pouches at the six cargo levels (cheeks 0 / 2 / 4 / 6 / 8 / 10): ' + LK.label + ', chonk 0 / 5 / 10',
      'createSquirrel as built at each level (the pouch weight, cheeks / 10); close: the head from the front three-quarter, a little above; under it the game camera 1:1, the sqwirl turned three-quarters toward it');
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false, gameYaw: Math.PI / 2 };
    for (const chonk of [0, 5, 10]) for (const [tag, E] of ENVS) {
      g.fillStyle = tagCol(tag); g.font = 'bold 12px sans-serif'; wrap(g, envTag(tag, 'chonk ' + chonk), 6, y + 14, LABEL_W - 10, 14);
      CHEEK_VALUES.forEach((cheeks, i) => {
        const ent = E.createSquirrel({ ...LK, chonk, cheeks });
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.36, S), LABEL_W + i * S, y);
        g.drawImage(renderGame(ent, { ry: 0 }, M0, S, GHc, false).img, LABEL_W + i * S, y + S);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText('level ' + i + ', cheeks ' + cheeks, LABEL_W + i * S + 4, y + S + GHc + 8);
        scene.remove(ent.group);
      });
      y += S + GHc + 18;
    }
    return cv;
  }

  // ---- the chew and the settle, the deflate, and a stuffed sqwirl running home
  function cheekChewSheet() {
    const S = 132, TIMES = [-0.05, 0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.38, 0.46, 0.56, 0.7, 0.9];
    const rows = [
      { env: 'before', from: 4, to: 6, label: 'BEFORE: level 2 -> 3 (cheeks 4 -> 6), a REBUILD at t = 0' },
      { env: 'after', from: 4, to: 6, label: 'AFTER: level 2 -> 3, eased on the mesh: the chew and the settle' },
      { env: 'after', from: 8, to: 10, label: 'AFTER: level 4 -> 5 (stuffed)' },
      { env: 'after', from: 10, to: 4, label: 'AFTER: level 5 -> 2, the soft deflate (no chew)' },
    ].filter((r) => r.env === 'after' || envBefore);
    const RUN = 7;
    const { cv, g } = sheetHead(LABEL_W + TIMES.length * S, TITLE_H + NOTE_H + 16 + rows.length * (2 * S + 18) + (envBefore ? 3 : 2) * (S + 18) + 10,
      'a cheek level change: the pouch weight eased on the head already drawn, a chew (the pouches pulse in turn, the head bobs) and a settle',
      'fur 2, chonk 5; close: the head from the front three-quarter; under it the game camera 1:1 on the head, 2x (nearest). The face layer alone is driven (60 Hz), so only the face moves; the numbers are the two pouch weights');
    let y = TITLE_H + NOTE_H;
    g.fillStyle = '#8fb3d9'; g.font = '11px monospace';
    TIMES.forEach((t, i) => g.fillText('t=' + t.toFixed(2), LABEL_W + i * S + 4, y + 8));
    y += 16;
    for (const r of rows) {
      g.fillStyle = r.env === 'before' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, r.label, 6, y + 14, LABEL_W - 10, 14);
      const E = r.env === 'before' ? envBefore : env;
      const look = { fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, chonk: 5 };
      let ent = E.createSquirrel({ ...look, cheeks: r.from });
      if (E.FACE) faceOnly(E, ent, {}, 900, 0.5);
      let sec = 900.5, k = 0;
      const shoot = (t) => {
        ent.group.position.set(0, 0, 0); ent.group.rotation.y = 0;
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.34, S), LABEL_W + k * S, y);
        g.drawImage(gameHead(ent, Math.PI / 2, S, 2), LABEL_W + k * S, y + S);
        const m = ent.headMesh, d = m.morphTargetDictionary;
        if (d && d.cheekL !== undefined) { g.fillStyle = '#b8e0a0'; g.font = '10px monospace'; g.fillText(m.morphTargetInfluences[d.cheekL].toFixed(2) + ' / ' + m.morphTargetInfluences[d.cheekR].toFixed(2), LABEL_W + k * S + 3, y + 2 * S + 7); }
        scene.remove(ent.group);
        k++;
      };
      shoot(TIMES[0]);
      // t = 0: the look event
      let changed = false;
      const change = () => {
        if (changed) return; changed = true;
        if (r.env === 'before' || !(E.A.restyleCheeks && E.A.restyleCheeks(ent, { ...look, cheeks: r.from }, { ...look, cheeks: r.to }))) ent = E.createSquirrel({ ...look, cheeks: r.to });
      };
      for (let f = 0; k < TIMES.length; f++) {
        const t = f / 60;
        if (!changed) change();
        if (E.FACE) { E.FACE.updateFace(ent, {}, 0, sec + t); if (ent._face) { ent._face.nextBlink = 99; ent._face.idle.next = 99; } }
        if (t + 1e-6 >= TIMES[k]) shoot(t);
        if (f > 200) break;
      }
      y += 2 * S + 18;
    }
    // a stuffed sqwirl running home: the sprint's frames at the game camera 1:1 (2x, nearest), empty and stuffed
    const SP = ALL.find((m) => m.id === 'sprint');
    const runRows = [];
    if (envBefore) runRows.push([{ cheeks: 10 }, 'BEFORE: the sprint, cheeks 10', envBefore]);
    runRows.push([{ cheeks: 0 }, 'AFTER: the sprint, cheeks 0 (empty)', env], [{ cheeks: 10 }, 'AFTER: the sprint, cheeks 10 (stuffed)', env]);
    for (const [lk, label, E] of runRows) {
      g.fillStyle = E === envBefore ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, label + ' (game camera 1:1)', 6, y + 14, LABEL_W - 10, 14);
      let c = 0;
      R.runMotion({ ...SP, n: RUN }, E, { chonk: 5, look: { fur: 2, tail: 0, ears: 1, ...lk } }, (j, tm, e) => {
        if (c >= TIMES.length) return;
        const px = e.group.position.x, pz = e.group.position.z, ry = e.group.rotation.y;
        e.group.position.set(0, 0, 0);
        scene.add(e.group); ground.visible = true;
        g.drawImage(gameHead(e, GAME_YAW, S, 1, (en) => en.body.localToWorld(new THREE.Vector3(0, 0.5, 0.15))), LABEL_W + c * S, y);
        scene.remove(e.group);
        e.group.position.set(px, 0, pz); e.group.rotation.y = ry;
        c++;
      });
      y += S + 18;
    }
    return cv;
  }

  // ---- the determined face: rest and determined (driven), at three fills, BEFORE beside AFTER
  function cheekFaceSheet() {
    const S = 168;
    const looks = [
      [{ fur: 2, ears: 1, chonk: 5, cheeks: 0 }, 'fur 2, cheeks 0'], [{ fur: 2, ears: 1, chonk: 5, cheeks: 5 }, 'fur 2, cheeks 5'],
      [{ fur: 2, ears: 1, chonk: 5, cheeks: 10 }, 'fur 2, cheeks 10'], [{ fur: 13, ears: 3, eyes: 2, belly: 1, chonk: 10, cheeks: 5 }, 'fur 13, chonk 10'],
      [{ fur: 11, ears: 0, eyes: 3, belly: 2, chonk: 0, cheeks: 2 }, 'fur 11, chonk 0, cheeks 2'],
    ];
    const cols = looks.length * ENVS.length;
    const { cv, g } = sheetHead(LABEL_W + cols * S, TITLE_H + NOTE_H + 3 * (S + 30) + 10,
      'the determined face puffs the same pouch: rest, determined (attacking, 0.6 s of the face layer), and the game camera',
      (envBefore ? 'each look BEFORE (left) beside AFTER (right); ' : '') + 'close: the head from the front three-quarter; bottom row: the determined face at the game camera 1:1, 2x (nearest)');
    let y = TITLE_H + NOTE_H;
    const rowsDef = [['rest', {}], ['determined', { attackAnimT: 0.5 }], ['determined, game cam 2x', { attackAnimT: 0.5 }]];
    rowsDef.forEach(([name, st], ri) => {
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; g.fillText(name, 6, y + 14);
      looks.forEach(([lk, label], li) => {
        ENVS.forEach(([tag, E], k) => {
          const ent = E.createSquirrel({ tail: 0, ...lk });
          if (E.FACE) faceOnly(E, ent, st, 800, 0.6);
          ent.head.rotation.set(0, 0, 0);
          scene.add(ent.group); ground.visible = true;
          const x = LABEL_W + (li * ENVS.length + k) * S;
          g.drawImage(ri < 2 ? headCell(ent, HEAD34, 0.34, S) : gameHead(ent, Math.PI / 4, S, 2), x, y);
          g.fillStyle = tagCol(tag); g.font = '11px sans-serif'; g.fillText(tag || '', x + 3, y + S + 8); g.fillText(label, x + 3, y + S + 21);
          scene.remove(ent.group);
        });
      });
      y += S + 30;
    });
    return cv;
  }

  // ---- every hat on a stuffed pouch
  function cheekHatsSheet() {
    const S = 140;
    const HATS = ['leafCap', 'mossHood', 'nutshellHelm', 'oakenHelm', 'moonscaleHood', 'wartcrown', 'broodmask', 'shroudhelm', 'hood', 'monocle'];
    const rowsDef = [];
    for (const chonk of [0, 5, 10]) for (const [tag, E] of ENVS) rowsDef.push({ tag, E, chonk });
    const { cv, g } = sheetHead(LABEL_W + HATS.length * S, TITLE_H + NOTE_H + rowsDef.length * (2 * S + 18) + 10,
      'every head piece on a stuffed pouch (cheeks 10): eight gear hats and the NPC hood and monocle, chonk 0 / 5 / 10',
      'applyGear({ h: [base, 1] }) / applyNpcProps on createSquirrel({ fur 2, tail 0, ears 1, cheeks 10 }); top: the head from the front three-quarter; under it: straight from the front');
    let y = TITLE_H + NOTE_H;
    for (const r of rowsDef) {
      g.fillStyle = tagCol(r.tag); g.font = 'bold 12px sans-serif'; wrap(g, envTag(r.tag, 'chonk ' + r.chonk), 6, y + 14, LABEL_W - 10, 14);
      HATS.forEach((base, i) => {
        const ent = r.E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk: r.chonk, cheeks: 10 });
        if (base === 'hood' || base === 'monocle') r.E.A.applyNpcProps(ent, { hat: base }); else r.E.applyGear(ent, { h: [base, 1] });
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.42, S, [0, 0.2, 0.04]), LABEL_W + i * S, y);
        g.drawImage(headCell(ent, { yaw: 0, pitch: 0.12 }, 0.42, S, [0, 0.2, 0.04]), LABEL_W + i * S, y + S);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(base, LABEL_W + i * S + 4, y + 2 * S + 8);
        scene.remove(ent.group);
      });
      y += 2 * S + 18;
    }
    return cv;
  }

  // ---- LEANER AT REST (the owner, 2026-09-28): the faces that carry no cargo. Three NPCs (their looks as
  // server/npcs.js defines them, which carry no cheeks field, so each rig draws its own default) and a
  // player who opted out of cargo cheeks (the server parks them at CHEEK_RESTING: 5 before, 2 after), on
  // a light and a dark fur; the head up close over the game camera 1:1, BEFORE over AFTER.
  function cheekRestSheet() {
    const S = 170, GHc = 130;
    const cols = [
      ['Old Burr (NPC)', { fur: 5, belly: 0, eyes: 0, ears: 1, tail: 2, patch: 1 }, 'hood'],
      ['Nibbles (NPC)', { fur: 11, belly: 0, eyes: 0, ears: 0, tail: 0, patch: 0 }, 'monocle'],
      ['Tansy (NPC)', { fur: 4, belly: 1, eyes: 1, ears: 2, tail: 0, patch: 1 }, 'apron'],
      ['opted-out player, light fur', { fur: 11, belly: 2, eyes: 1, ears: 1, tail: 3, patch: 0, chonk: 5, rest: true }, null],
      ['opted-out player, dark fur', { fur: 13, belly: 1, eyes: 2, ears: 3, tail: 1, patch: 0, chonk: 5, rest: true }, null],
    ];
    const { cv, g } = sheetHead(LABEL_W + cols.length * S, TITLE_H + NOTE_H + ENVS.length * (S + GHc + 20) + 10,
      'leaner at rest: the faces that carry no cargo, NPCs and a player who opted out of cargo cheeks',
      "NPC looks from server/npcs.js (no cheeks field); the opted-out player at CHEEK_RESTING (5 before, 2 after); head 3/4 over the game camera 1:1");
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false, gameYaw: Math.PI / 2 };
    for (const [tag, E] of ENVS) {
      g.fillStyle = tagCol(tag); g.font = 'bold 12px sans-serif'; wrap(g, envTag(tag, tag === 'BEFORE' ? 'rest = cheeks 5' : 'rest = cheeks 2'), 6, y + 14, LABEL_W - 10, 14);
      cols.forEach(([name, look, hat], i) => {
        const lk = { ...look }; delete lk.rest;
        if (look.rest) lk.cheeks = tag === 'BEFORE' ? 5 : 2;
        const ent = E.createSquirrel(lk);
        if (hat && E.A.applyNpcProps) E.A.applyNpcProps(ent, { hat });
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.36, S), LABEL_W + i * S, y);
        g.drawImage(renderGame(ent, { ry: 0 }, M0, S, GHc, false).img, LABEL_W + i * S, y + S);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * S + 4, y + S + GHc + 8);
        scene.remove(ent.group);
      });
      y += S + GHc + 20;
    }
    return cv;
  }

  // ---- the reference photo's framing: a head-and-shoulders portrait, nearly face on, at eye level
  function cheekRefSheet() {
    const S = 330;
    const cells = [];
    if (envBefore) cells.push([envBefore, 10, 'BEFORE: cheeks 10 (stuffed)']);
    cells.push([env, 0, 'AFTER: cheeks 0 (lean)'], [env, 5, 'AFTER: cheeks 5'], [env, 10, 'AFTER: cheeks 10 (stuffed)']);
    const { cv, g } = sheetHead(LABEL_W + cells.length * S, TITLE_H + NOTE_H + 3 * (S + 18) + 10,
      "the stuffed pouch in the reference photo's framing: a portrait, nearly face on, the camera at eye level",
      "fur 2 (the chipmunk's warm brown), belly 0, chonk 5, as built; middle row: the front three-quarter from a little above; bottom row: the game camera 1:1 on the head, 3x (nearest), turned three-quarters toward it");
    let y = TITLE_H + NOTE_H;
    cells.forEach(([E, cheeks, label], i) => {
      const ent = E.createSquirrel({ fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, chonk: 5, cheeks });
      scene.add(ent.group); ground.visible = true;
      g.drawImage(headCell(ent, { yaw: 0.22, pitch: 0.06 }, 0.36, S, [0, 0.1, 0.1]), LABEL_W + i * S, y);
      g.drawImage(headCell(ent, HEAD34, 0.33, S, [0, 0.12, 0.1]), LABEL_W + i * S, y + S + 18);
      g.drawImage(gameHead(ent, Math.PI / 2, S, 3), LABEL_W + i * S, y + 2 * (S + 18));
      g.fillStyle = label.startsWith('BEFORE') ? '#e0a080' : '#b8e0a0'; g.font = '12px sans-serif'; g.fillText(label, LABEL_W + i * S + 4, y + S + 9);
      scene.remove(ent.group);
    });
    return cv;
  }


  // ================================================================================================
  // THE TREE LOOK (the tree-look lane, 2026-09-29). The owner: "Tree squirrels carry a nut in their teeth
  // instead of stuffed cheeks." A tree squirrel (look.form 'tree', which the server sets) has a lean face at
  // every cargo level and, at the top level (cheeks 10 on the wire), one acorn crosswise in its teeth.
  // The BEFORE rig knows nothing of the form field: it draws the same look as a ground squirrel, stuffed cheeks and all.
  const TREE_FURS = [[{ fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0 }, 'fur 2 (tan)'], [{ fur: 11, belly: 2, eyes: 1, ears: 0, tail: 3 }, 'fur 11 (cream)'], [{ fur: 13, belly: 1, eyes: 2, ears: 3, tail: 1 }, 'fur 13 (sable)']];
  const TREE = { form: 'tree' };
  // ---- ground vs tree at the six cargo levels: the server's cheeks per form (the tree's are 0 or 10)
  function treeLevelsSheet() {
    const S = 150, GHc = 112;
    const treeCheeks = (lv) => (lv === 5 ? 10 : 0);
    const rows = [];
    for (const [lk, label] of [TREE_FURS[0], TREE_FURS[2]]) {
      rows.push({ E: env, tag: envBefore ? 'AFTER' : '', look: lk, tree: false, label: label + ': GROUND squirrel' });
      // before this lane the server knew no form: a tree squirrel's cheeks were the ground ones, and so was its face
      if (envBefore) rows.push({ E: envBefore, tag: 'BEFORE', look: lk, tree: true, groundCheeks: true, label: label + ': TREE squirrel (no tree look yet)' });
      rows.push({ E: env, tag: envBefore ? 'AFTER' : '', look: lk, tree: true, label: label + ': TREE squirrel' });
    }
    const { cv, g } = sheetHead(LABEL_W + CHEEK_VALUES.length * S, TITLE_H + NOTE_H + rows.length * (S + GHc + 18) + 10,
      'ground vs tree at the six cargo levels: cheeks fill; a tree face stays lean, an acorn at the top',
      'chonk 5, built from the cheeks the server sends (ground 0-10; tree 0, or 10 at the top); head 3/4 over the game camera 1:1');
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false, gameYaw: Math.PI / 2 };
    for (const r of rows) {
      g.fillStyle = tagCol(r.tag); g.font = 'bold 12px sans-serif'; wrap(g, envTag(r.tag, r.label), 6, y + 14, LABEL_W - 10, 14);
      CHEEK_VALUES.forEach((gc, i) => {
        const cheeks = r.tree && !r.groundCheeks ? treeCheeks(i) : gc;
        const ent = r.E.createSquirrel({ ...r.look, chonk: 5, cheeks, ...(r.tree ? TREE : {}) });
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.36, S), LABEL_W + i * S, y);
        g.drawImage(renderGame(ent, { ry: 0 }, M0, S, GHc, false).img, LABEL_W + i * S, y + S);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText('level ' + i + ', cheeks ' + cheeks, LABEL_W + i * S + 4, y + S + GHc + 8);
        scene.remove(ent.group);
      });
      y += S + GHc + 18;
    }
    return cv;
  }
  // ---- the acorn up close from the front, three-quarter and side, per fur; and the game camera 1:1 (3x)
  function treeAcornSheet() {
    const S = 190, P = 300;
    const portraits = [['front', { yaw: 0, pitch: 0.06 }, 0], ['front 3/4', { yaw: -0.45, pitch: 0.2 }, 0], ['front 3/4, cap side', { yaw: 0.5, pitch: 0.2 }, 0], ['side', { yaw: Math.PI / 2, pitch: 0.08 }, 0]];
    const views = [['front', { yaw: 0, pitch: 0.08 }], ['front 3/4', HEAD34], ['side (cap end)', { yaw: Math.PI / 2, pitch: 0.1 }], ['side (tip end)', { yaw: -Math.PI / 2, pitch: 0.1 }], ['from above, ahead', { yaw: 0.35, pitch: 0.69 }], ['back 3/4', { yaw: Math.PI - 0.6, pitch: 0.3 }]];
    const heads = [['game cam: facing us', Math.PI / 4], ['game cam: 3/4', Math.PI / 2], ['game cam: profile', 3 * Math.PI / 4], ['game cam: 3/4 away', Math.PI], ['game cam: away', 5 * Math.PI / 4], ['game cam: other 3/4', 0]];
    const { cv, g } = sheetHead(Math.max(LABEL_W + views.length * S, LABEL_W + portraits.length * P), TITLE_H + NOTE_H + P + 18 + TREE_FURS.length * (2 * S + 36) + 10,
      'the acorn in the teeth: a tree squirrel at the top cargo level (form tree, cheeks 10), up close and at the game camera',
      'chonk 5, as built; first row: portraits of fur 2; then per fur: the head up close from six sides, and under it the game camera 1:1 on the head, 3x (nearest), the sqwirl turned six ways under it');
    let y = TITLE_H + NOTE_H;
    {
      const ent = env.createSquirrel({ ...TREE_FURS[0][0], chonk: 5, cheeks: 10, ...TREE });
      scene.add(ent.group); ground.visible = true;
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, 'portraits, ' + TREE_FURS[0][1], 6, y + 14, LABEL_W - 10, 14);
      portraits.forEach(([name, v], i) => {
        g.drawImage(headCell(ent, v, 0.24, P, [0, 0.04, 0.16]), LABEL_W + i * P, y);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * P + 4, y + P + 8);
      });
      scene.remove(ent.group);
      y += P + 18;
    }
    for (const [lk, label] of TREE_FURS) {
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, label, 6, y + 14, LABEL_W - 10, 14);
      const ent = env.createSquirrel({ ...lk, chonk: 5, cheeks: 10, ...TREE });
      scene.add(ent.group); ground.visible = true;
      views.forEach(([name, v], i) => {
        ent.group.rotation.y = 0;
        g.drawImage(headCell(ent, v, 0.3, S, [0, 0.06, 0.12]), LABEL_W + i * S, y);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * S + 4, y + S + 8);
      });
      heads.forEach(([name, yaw], i) => {
        g.drawImage(gameHead(ent, yaw, S, 3), LABEL_W + i * S, y + S + 18);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * S + 4, y + 2 * S + 26);
      });
      ent.group.rotation.y = 0;
      scene.remove(ent.group);
      y += 2 * S + 36;
    }
    return cv;
  }
  // ---- the pick-up and the put-away, on the mesh already drawn: the dip, the acorn springing into the teeth,
  // the lift; the soft put-away; the setting turned off and on again (the server parks an opted-out
  // sqwirl at the resting cheeks, 2); a ground squirrel's chew to compare; and a full pack running home,
  // as you see yourself and as everyone else sees you
  function treePickupSheet() {
    const S = 132, TIMES = [-0.05, 0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.38, 0.46, 0.56, 0.7, 0.9];
    const rows = [
      { env: 'before', tree: true, from: 8, to: 10, label: 'BEFORE: a tree squirrel today, level 4 -> 5 (the pouch chews full)' },
      { env: 'after', tree: true, from: 0, to: 10, label: 'AFTER: tree, the pack tops out (cheeks 0 -> 10): the dip, the acorn, the lift' },
      { env: 'after', tree: true, from: 10, to: 0, label: 'AFTER: tree, below the top level again (10 -> 0): put away' },
      { env: 'after', tree: true, from: 10, to: 2, label: 'AFTER: tree, the setting turned OFF at a full pack (10 -> 2, the resting cheeks)' },
      { env: 'after', tree: true, from: 2, to: 10, label: 'AFTER: tree, the setting turned back ON at a full pack (2 -> 10)' },
      { env: 'after', tree: false, from: 8, to: 10, label: 'AFTER: ground, level 4 -> 5, unchanged (the chew)' },
    ].filter((r) => r.env === 'after' || envBefore);
    const runRows = [[false, 'a full-pack tree squirrel sprinting, as you see yourself'], [true, 'the same, as everyone else sees it (REMOTE, posed from the wire)']];
    const { cv, g } = sheetHead(LABEL_W + TIMES.length * S, TITLE_H + NOTE_H + 16 + rows.length * (2 * S + 18) + runRows.length * (S + 18) + 10,
      'a tree squirrel cargo change, eased on the face already drawn: the pick-up (a dip, the acorn springs into the teeth, the lift) and the put-away',
      'fur 2, chonk 5; close: the head from the front three-quarter; under it the game camera 1:1 on the head, 2x (nearest). The face layer alone is driven (60 Hz); the numbers are the acorn weight and the neck dip (rad), or the two pouch weights');
    let y = TITLE_H + NOTE_H;
    g.fillStyle = '#8fb3d9'; g.font = '11px monospace';
    TIMES.forEach((t, i) => g.fillText('t=' + t.toFixed(2), LABEL_W + i * S + 4, y + 8));
    y += 16;
    for (const r of rows) {
      g.fillStyle = r.env === 'before' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, r.label, 6, y + 14, LABEL_W - 10, 14);
      const E = r.env === 'before' ? envBefore : env;
      const look = { fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, chonk: 5, ...(r.tree ? TREE : {}) };
      let ent = E.createSquirrel({ ...look, cheeks: r.from });
      if (E.FACE) faceOnly(E, ent, {}, 900, 0.5);
      const sec = 900.5;
      let k = 0;
      const shoot = () => {
        ent.group.position.set(0, 0, 0); ent.group.rotation.y = 0;
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.34, S), LABEL_W + k * S, y);
        g.drawImage(gameHead(ent, Math.PI / 2, S, 2), LABEL_W + k * S, y + S);
        const fm = ent.faceMesh, fd = fm && fm.morphTargetDictionary, m = ent.headMesh, d = m.morphTargetDictionary;
        g.fillStyle = '#b8e0a0'; g.font = '10px monospace';
        if (fd && fd.acorn !== undefined) g.fillText('acorn ' + fm.morphTargetInfluences[fd.acorn].toFixed(2) + ' dip ' + ent.head.rotation.x.toFixed(2), LABEL_W + k * S + 3, y + 2 * S + 7);
        else if (d && d.cheekL !== undefined) g.fillText(m.morphTargetInfluences[d.cheekL].toFixed(2) + ' / ' + m.morphTargetInfluences[d.cheekR].toFixed(2), LABEL_W + k * S + 3, y + 2 * S + 7);
        scene.remove(ent.group);
        k++;
      };
      shoot();
      let changed = false;
      for (let f = 0; k < TIMES.length; f++) {
        const t = f / 60;
        if (!changed) { changed = true; if (!(E.A.restyleCheeks && E.A.restyleCheeks(ent, { ...look, cheeks: r.from }, { ...look, cheeks: r.to }))) ent = E.createSquirrel({ ...look, cheeks: r.to }); }
        if (E.FACE) { E.FACE.updateFace(ent, {}, 0, sec + t); if (ent._face) { ent._face.nextBlink = 99; ent._face.idle.next = 99; } }
        if (t + 1e-6 >= TIMES[k]) shoot();
        if (f > 200) break;
      }
      y += 2 * S + 18;
    }
    const SP = ALL.find((m) => m.id === 'sprint');
    for (const [remote, label] of runRows) {
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, 'AFTER: ' + label + ' (game camera 1:1)', 6, y + 14, LABEL_W - 10, 14);
      let c = 0;
      R.runMotion({ ...SP, n: 7 }, env, { chonk: 5, remote, look: { fur: 2, tail: 0, ears: 1, cheeks: 10, ...TREE } }, (j, tm, e) => {
        if (c >= TIMES.length) return;
        const px = e.group.position.x, pz = e.group.position.z, ry = e.group.rotation.y;
        e.group.position.set(0, 0, 0);
        scene.add(e.group); ground.visible = true;
        g.drawImage(gameHead(e, GAME_YAW, S, 1, (en) => en.body.localToWorld(new THREE.Vector3(0, 0.5, 0.15))), LABEL_W + c * S, y);
        scene.remove(e.group);
        e.group.position.set(px, 0, pz); e.group.rotation.y = ry;
        c++;
      });
      y += S + 18;
    }
    return cv;
  }
  // ---- clear of everything round the mouth: head pieces, the paws at the chest, the nap curl's tail, a
  // face rub and the bite, on a full-pack tree squirrel
  function treeClearSheet() {
    const S = 150;
    const HATS = ['leafCap', 'mossHood', 'nutshellHelm', 'oakenHelm', 'wartcrown', 'broodmask', 'hood', 'monocle'];
    const MOT = [
      ['idle', 'idle: the paws curled at the chest', HEAD34, 0.42],
      ['nap-curl', 'nap curl: the tail round the face (seen from above)', { yaw: 0.4, pitch: 0.95 }, 0.55],
      ['emote-facerub', 'emote /facerub', HEAD34, 0.45],
      ['ability-bite', 'ability: bite', { yaw: Math.PI / 2 - 0.4, pitch: 0.2 }, 0.5],
      ['attack-melee', 'attack: the swing (the determined face)', HEAD34, 0.45],
    ];
    const NF = 8;
    const { cv, g } = sheetHead(LABEL_W + Math.max(HATS.length, NF) * S, TITLE_H + NOTE_H + 2 * (2 * S + 18) + MOT.length * (S + 18) + 10,
      'the acorn is clear of what is round the mouth: head pieces, the paws at the chest, the nap curl, a face rub, the bite, the swing',
      'a tree squirrel at the top level (fur 2, tail 0, ears 1, cheeks 10); hats: front three-quarter over straight on, chonk 5 and 10; motions: the shipped animateSquirrel, ' + NF + ' frames each, the head up close');
    let y = TITLE_H + NOTE_H;
    for (const chonk of [5, 10]) {
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, 'head pieces, chonk ' + chonk, 6, y + 14, LABEL_W - 10, 14);
      HATS.forEach((base, i) => {
        const ent = env.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk, cheeks: 10, ...TREE });
        if (base === 'hood' || base === 'monocle') env.A.applyNpcProps(ent, { hat: base }); else env.applyGear(ent, { h: [base, 1] });
        scene.add(ent.group); ground.visible = true;
        g.drawImage(headCell(ent, HEAD34, 0.42, S, [0, 0.16, 0.06]), LABEL_W + i * S, y);
        g.drawImage(headCell(ent, { yaw: 0, pitch: 0.12 }, 0.42, S, [0, 0.16, 0.06]), LABEL_W + i * S, y + S);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(base, LABEL_W + i * S + 4, y + 2 * S + 8);
        scene.remove(ent.group);
      });
      y += 2 * S + 18;
    }
    for (const [id, label, view, half] of MOT) {
      const M = ALL.find((m) => m.id === id);
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, label, 6, y + 14, LABEL_W - 10, 14);
      const pick = new Set(Array.from({ length: NF }, (_, i) => Math.round(i * (M.n - 1) / (NF - 1))));
      let c = 0;
      R.runMotion(M, env, { chonk: 5, look: { fur: 2, tail: 0, ears: 1, cheeks: 10, ...TREE } }, (i, tm, e, fr) => {
        if (!pick.has(i) || c >= NF) return;
        placeRender(e, fr, M, 'close');
        scene.add(e.group); ground.visible = !M.air;
        g.drawImage(headCell(e, view, half, S, [0, 0.02, 0.12]), LABEL_W + c * S, y);
        g.fillStyle = '#9a9a9a'; g.font = '10px monospace'; g.fillText('t=' + tm.toFixed(2), LABEL_W + c * S + 3, y + S + 8);
        scene.remove(e.group);
        c++;
      });
      y += S + 18;
    }
    return cv;
  }
  // ---------------- compose ----------------
  const STILL = ['rig', 'body', 'face', 'shading', 'looks', 'cute', 'cute-c0', 'cute-c10', 'eyes', 'creator', 'headgear', 'fixes', 'cheeks-light', 'cheeks-mid', 'cheeks-dark', 'cheeks-chew', 'cheeks-face', 'cheeks-hats', 'cheeks-ref', 'cheeks-rest', 'tree-levels', 'tree-acorn', 'tree-pickup', 'tree-clear'];
  const motionsOn = ids.filter((id) => !STILL.includes(id)).map((id) => { const m = ALL.find((x) => x.id === id); if (!m) throw new Error('no motion ' + id); return m; });
  const LABEL_W = 132, TITLE_H = 34, NOTE_H = 18, RULER_H = 16, BLOCK_GAP = 6;
  const layout = motionsOn.map((M) => {
    const S = M.cell || (M.kind === 'emote' ? 150 : 180);
    const GH = M.gameH || 150;
    const blocks = blocksOf(M);
    return { M, S, GH, blocks, h: TITLE_H + NOTE_H + RULER_H + blocks.length * (S + GH + BLOCK_GAP) + 10 };
  });
  const W = STILL.includes(ids[0]) ? 0 : Math.max(...layout.map((L) => LABEL_W + L.M.n * L.S));
  const stats = {};
  let sheet;
  if (ids[0] === 'rig') sheet = rigSheet();
  else if (ids[0] === 'body') sheet = bodySheet();
  else if (ids[0] === 'face') sheet = faceSheet();
  else if (ids[0] === 'shading') sheet = await shadingSheet();
  else if (ids[0] === 'looks') sheet = looksSheet();
  else if (ids[0] === 'cute') sheet = cuteSheet();
  else if (ids[0] === 'cute-c0') sheet = cuteSheet(0);
  else if (ids[0] === 'cute-c10') sheet = cuteSheet(10);
  else if (ids[0] === 'eyes') sheet = eyesSheet();
  else if (ids[0] === 'creator') sheet = creatorSheet();
  else if (ids[0] === 'headgear') sheet = headgearSheet();
  else if (ids[0] === 'fixes') sheet = fixesSheet();
  else if (ids[0].startsWith('cheeks-') && CHEEK_FURS[ids[0].slice(7)]) sheet = cheekLevelsSheet(ids[0].slice(7));
  else if (ids[0] === 'cheeks-chew') sheet = cheekChewSheet();
  else if (ids[0] === 'cheeks-face') sheet = cheekFaceSheet();
  else if (ids[0] === 'cheeks-hats') sheet = cheekHatsSheet();
  else if (ids[0] === 'cheeks-ref') sheet = cheekRefSheet();
  else if (ids[0] === 'cheeks-rest') sheet = cheekRestSheet();
  else if (ids[0] === 'tree-levels') sheet = treeLevelsSheet();
  else if (ids[0] === 'tree-acorn') sheet = treeAcornSheet();
  else if (ids[0] === 'tree-pickup') sheet = treePickupSheet();
  else if (ids[0] === 'tree-clear') sheet = treeClearSheet();
  else {
    sheet = document.createElement('canvas');
    sheet.width = W; sheet.height = layout.reduce((a, L) => a + L.h, 0);
    const g = sheet.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, sheet.width, sheet.height);
    let y = 0;
    for (const L of layout) {
      const { M, S, GH, blocks } = L;
      ground.visible = groundFor(M);
      // pass 1: one close framing for the whole motion (every block, every frame)
      const acc = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      const dir = viewDir(closeViewOf(M));
      for (const blk of blocks) R.runMotion(M, envOf(blk), blk, (i, tm, ent, fr) => { placeRender(ent, fr, M, 'close'); project(ent, dir, acc); });
      if (M.closeY) { // keep the floor line and a margin under it in the frame
        cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        const f = new THREE.Vector3(0, -0.12, 0).applyMatrix4(cam.matrixWorldInverse);
        acc.y0 = Math.min(acc.y0, f.y);
      }
      let cx = (acc.x0 + acc.x1) / 2, cy = (acc.y0 + acc.y1) / 2;
      let half = Math.max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 2 * 1.08;
      if (M.zoom) {
        // a close-up: centre on a body-local focus point (averaged over every frame of the first block)
        // and frame zoom.half world units round it
        let n = 0, fx = 0, fy = 0;
        cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        R.runMotion(M, envOf(blocks[blocks.length - 1]), blocks[blocks.length - 1], (i, tm, ent, fr) => {
          placeRender(ent, fr, M, 'close'); ent.group.updateMatrixWorld(true);
          const p = ent.body.localToWorld(new THREE.Vector3(M.zoom.focus[0] * (ent.bodyW || 1), M.zoom.focus[1], M.zoom.focus[2])).applyMatrix4(cam.matrixWorldInverse);
          fx += p.x; fy += p.y; n++;
        });
        cx = fx / n; cy = fy / n; half = M.zoom.half;
      }
      const frame = { x0: cx - half, x1: cx + half, y0: cy - half, y1: cy + half };
      // header
      g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
      g.fillText(M.title, 8, y + TITLE_H / 2);
      g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
      g.fillText(M.note + '   |   ' + M.n + ' frames, dt ' + M.dt.toFixed(3) + ' s', 8, y + TITLE_H + NOTE_H / 2);
      y += TITLE_H + NOTE_H;
      g.fillStyle = '#8fb3d9'; g.font = '11px monospace';
      for (let i = 0; i < M.n; i++) g.fillText('t=' + (M.times ? M.times[i] : M.t0 + i * M.dt).toFixed(2), LABEL_W + i * S + 4, y + RULER_H / 2);
      y += RULER_H;
      stats[M.id] = {};
      for (const blk of blocks) {
        const rowStats = [];
        const b = blk.label || ('chonk ' + blk.chonk);
        g.fillStyle = blk.env === 'before' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif';
        wrap(g, b, 6, y + 14, LABEL_W - 10, 14);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif';
        g.fillText('close 3/4', 6, y + S - 10);
        g.fillText('game cam 1:1', 6, y + S + 14);
        g.fillText('(800 px tall view)', 6, y + S + 28);
        R.runMotion(M, envOf(blk), blk, (i, tm, ent, fr) => {
          bark.visible = !!(M.bark && fr.barkOn !== false);
          if (bark.visible) { ent.group.add(bark); bark.position.set(0, 0.9, 0.45 + 0.15); } else if (bark.parent) bark.parent.remove(bark);
          scene.add(ent.group);
          g.drawImage(renderClose(ent, fr, M, S, frame), LABEL_W + i * S, y);
          const gm = renderGame(ent, fr, M, S, GH, true);
          g.drawImage(gm.img, LABEL_W + i * S, y + S);
          rowStats.push({ t: +tm.toFixed(3), ...gm.stats });
          if (bark.parent) bark.parent.remove(bark);
          scene.remove(ent.group);
        });
        // cell separators
        g.strokeStyle = '#000'; g.lineWidth = 1;
        for (let i = 0; i <= M.n; i++) { g.beginPath(); g.moveTo(LABEL_W + i * S + 0.5, y); g.lineTo(LABEL_W + i * S + 0.5, y + S + GH); g.stroke(); }
        stats[M.id][b] = rowStats;
        y += S + GH + BLOCK_GAP;
      }
      y += 10;
    }
  }
  function wrap(g, text, x, y, w, lh) {
    const words = text.split(' '); let line = '';
    for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (g.measureText(t).width > w && line) { g.fillText(line, x, y); line = wd; y += lh; } else line = t; }
    if (line) g.fillText(line, x, y);
  }

  // The RIG sheet: the rest pose from five sides, the same with each part flat-coloured (body+head
  // white, arms red, hind legs green, tail blue), and the game camera at 1:1, at chonk 0 / 5 / 10.
  function rigSheet() {
    const S = 190, GH = 150, views = [
      ['front', { yaw: 0, pitch: 0.1 }], ['side (+X)', { yaw: Math.PI / 2, pitch: 0.1 }], ['close 3/4', CLOSE],
      ['top', { yaw: 0.001, pitch: 1.5 }], ['back 3/4', { yaw: Math.PI - 0.6, pitch: 0.3 }], ['shoulder close-up', { yaw: Math.PI / 2 - 0.25, pitch: 0.15 }],
    ];
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + views.length * S + 2 * S; cv.height = TITLE_H + NOTE_H + 3 * ENVS.length * (2 * S + 14) + 20;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('the rig at rest: normal render (top row) and part ID (bottom row: body+head white, arms red, hind legs green, tail blue)', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('createSquirrel({fur 2, tail 0, ears 1}) as built, nothing animated (what the creator preview draws); last two columns: game cam 1:1, normal and ID' + (envBefore ? '; BEFORE and AFTER share one framing per cell' : ''), 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false };
    for (const chonk of [0, 5, 10]) {
      const ents = ENVS.map(([, E]) => E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk }));
      // one framing per view for every env's sqwirl, so a before/after pair is the same shot
      const frames = views.map(([name, v]) => {
        const dir = viewDir(v);
        const acc = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
        for (const ent of ents) project(ent, dir, acc);
        let cx = (acc.x0 + acc.x1) / 2, cy = (acc.y0 + acc.y1) / 2, half = Math.max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 2 * 1.08;
        if (name === 'shoulder close-up') {
          // centre on the +X shoulder pivot, 0.28 u half-width
          cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
          ents[0].group.updateMatrixWorld(true);
          const p = ents[0].armR.getWorldPosition(new THREE.Vector3()).applyMatrix4(cam.matrixWorldInverse);
          cx = p.x; cy = p.y - 0.06; half = 0.3;
        }
        return { dir, cx, cy, half };
      });
      ENVS.forEach(([tag], k) => {
        const ent = ents[k];
        scene.add(ent.group); ground.visible = true;
        g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; g.fillText(envTag(tag, 'chonk ' + chonk), 6, y + 14);
        views.forEach(([name], i) => {
          const f = frames[i];
          cam.left = f.cx - f.half; cam.right = f.cx + f.half; cam.top = f.cy + f.half; cam.bottom = f.cy - f.half; cam.updateProjectionMatrix();
          cam.position.copy(f.dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
          lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
          g.drawImage(cellRender(renderer, S, S), LABEL_W + i * S, y);
          const undo = idOn(ent, 0x202020);
          g.drawImage(cellRender(renderer, S, S), LABEL_W + i * S, y + S);
          undo();
          g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * S + 4, y + 2 * S + 7);
        });
        const gm = renderGame(ent, { ry: 0 }, M0, S, S, true);
        g.drawImage(gm.img, LABEL_W + views.length * S, y);
        const undo = idOn(ent, 0x202020);
        renderer.setSize(S, S, false); renderer.render(scene, cam);
        g.drawImage(renderer.domElement, LABEL_W + views.length * S + S, y);
        undo();
        g.fillStyle = '#9a9a9a'; g.fillText('game cam 1:1', LABEL_W + views.length * S + 4, y + 2 * S + 7);
        stats[(tag ? tag.toLowerCase() + '-' : '') + 'rig-chonk' + chonk] = gm.stats;
        scene.remove(ent.group);
        y += 2 * S + 14;
      });
    }
    return cv;
  }

  // THE BODY SHEET (body lane): per chonk, the rest pose from the front and the close 3/4, the
  // shoulder join up close, the right front paw up close in each of its shapes (rest, spread, and
  // the grip on a Twig Sword), and the game camera at 1:1, bare and armed. The paw shapes are the
  // paw mesh's morph targets set outright (face.js eases toward them in play); a rig without them
  // (a --root before) draws its one paw in every paw column, which is the honest before.
  function bodySheet() {
    const S = +q.get('cell') || 190;
    const cols = [
      ['front', { yaw: 0, pitch: 0.1 }], ['close 3/4', CLOSE],
      ['shoulder join', { yaw: Math.PI / 2 - 0.25, pitch: 0.15 }],
      ['paw: rest (curled)', 'rest'], ['paw: spread (brace, bark)', 'spread'], ['paw: grip (Twig Sword)', 'grip'],
    ];
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + (cols.length + 2) * S; cv.height = TITLE_H + NOTE_H + 3 * (S + 14) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('body close-ups: the shoulder join and the front paw (rest / spread / grip), and the game camera 1:1', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('createSquirrel({fur 2, tail 0, ears 1}) at rest; paw columns frame the right paw from the front; last two columns: game cam 1:1, bare and holding a Twig Sword', 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false };
    const setPaw = (ent, name) => {
      for (const arm of [ent.armL, ent.armR]) arm.traverse((o) => {
        if (!o.userData.isPaw || !o.morphTargetDictionary) return;
        o.morphTargetInfluences.fill(0);
        if (o.morphTargetDictionary[name] !== undefined) o.morphTargetInfluences[o.morphTargetDictionary[name]] = 1;
      });
    };
    for (const chonk of [0, 5, 10]) {
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; g.fillText('chonk ' + chonk, 6, y + 14);
      cols.forEach(([name, v], i) => {
        const ent = A.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk });
        if (v === 'grip') { A.applyGear(ent, { w: ['twigSword', 1] }); }
        if (typeof v === 'string') setPaw(ent, v);
        scene.add(ent.group); ground.visible = true;
        const view = typeof v === 'string' ? { yaw: -0.3, pitch: 0.28 } : v; // from the front, a touch from the left: the forearm does not hide the paw
        const dir = viewDir(view);
        cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        ent.group.updateMatrixWorld(true);
        let cx, cy, half;
        if (typeof v === 'string' || name === 'shoulder join') {
          const at = typeof v === 'string'
            ? (() => { const paw = []; ent.armR.traverse((o) => { if (o.userData.isPaw) paw.push(o); }); const b = new THREE.Box3().setFromObject(paw[0]); return b.getCenter(new THREE.Vector3()); })()
            : ent.armR.getWorldPosition(new THREE.Vector3());
          const p = at.applyMatrix4(cam.matrixWorldInverse);
          cx = p.x; cy = p.y - (typeof v === 'string' ? 0 : 0.06); half = typeof v === 'string' ? (v === 'grip' ? 0.2 : 0.13) : 0.3;
        } else {
          const acc = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
          project(ent, dir, acc);
          cx = (acc.x0 + acc.x1) / 2; cy = (acc.y0 + acc.y1) / 2; half = Math.max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 2 * 1.08;
        }
        cam.left = cx - half; cam.right = cx + half; cam.top = cy + half; cam.bottom = cy - half; cam.updateProjectionMatrix();
        lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
        g.drawImage(cellRender(renderer, S, S), LABEL_W + i * S, y);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * S + 4, y + S + 7);
        scene.remove(ent.group);
      });
      [[false, 'game cam 1:1'], [true, 'game cam 1:1, armed']].forEach(([armed, label], k) => {
        const ent = A.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk });
        if (armed) { A.applyGear(ent, { w: ['twigSword', 1] }); setPaw(ent, 'rest'); ent.armR.traverse((o) => { if (o.userData.isPaw && o.morphTargetDictionary && o.morphTargetDictionary.grip !== undefined) o.morphTargetInfluences[o.morphTargetDictionary.grip] = 1; }); }
        scene.add(ent.group);
        const gm = renderGame(ent, { ry: 0 }, M0, S, S, true);
        g.drawImage(gm.img, LABEL_W + (cols.length + k) * S, y);
        g.fillStyle = '#9a9a9a'; g.fillText(label, LABEL_W + (cols.length + k) * S + 4, y + S + 7);
        stats['body-chonk' + chonk + (armed ? '-armed' : '')] = gm.stats;
        scene.remove(ent.group);
      });
      y += S + 14;
    }
    return cv;
  }

  // THE FACE SHEET (body lane): the head up close and at the game camera, per look. Columns 2-5 and
  // 8-9 are the face mesh's SHAPES set outright at weight 1 (face.js blends them in play); the two
  // LOOK columns are DRIVEN: the real animateSquirrel + updateFace run for 0.8 s of 60 Hz frames with
  // a look target placed to the sqwirl's left or right, so the head turn and the leading eyes are
  // what the game computes. Rows are three looks, so every ear style but perky is seen as well.
  function faceSheet() {
    const S = +q.get('cell') || 170, GHc = 120;
    const cols = ['rest', 'blink', 'happy', 'focus', 'wince', 'look left', 'look right', 'ears back', 'ears alert'];
    const looks = [
      { label: 'chonk 5, fur 2, ears 1', look: { fur: 2, tail: 0, ears: 1, chonk: 5 } },
      { label: 'chonk 0, fur 14, ears 2, eyes 1', look: { fur: 14, tail: 4, ears: 2, eyes: 1, chonk: 0 } },
      { label: 'chonk 10, fur 13, ears 3, eyes 2, belly 1', look: { fur: 13, tail: 1, ears: 3, eyes: 2, belly: 1, chonk: 10 } },
    ];
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + cols.length * S; cv.height = TITLE_H + NOTE_H + looks.length * ENVS.length * (S + GHc + 20) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('the living face: expression shapes, a driven look-at, the ears; close-up and game camera 1:1 (the sqwirl turned three-quarters toward the camera)', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('shape columns set the face mesh morph weights to 1 (wince = blink 0.85 + focus 0.55 + the flinch); look columns run animateSquirrel + updateFace for 0.8 s toward a target 2 u to the side', 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false, gameYaw: Math.PI / 2 };
    const weights = { blink: { blink: 1 }, happy: { happy: 1 }, focus: { focus: 1 }, wince: { blink: 0.85, focus: 0.55 }, 'ears back': { earL: 1, earR: 1 }, 'ears alert': { earL: -0.5, earR: -0.5 } };
    for (const L of looks) {
      for (const [tag, E] of ENVS) {
        g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, envTag(tag, L.label), 6, y + 14, LABEL_W - 10, 14);
        cols.forEach((name, i) => {
          const ent = E.createSquirrel(L.look);
          if (name.startsWith('look') && E.FACE) {
            const side = name === 'look left' ? 1 : -1; // +x is the sqwirl's own left (it faces +z)
            const tgt = { x: side * 2, y: 0, z: 1.2 };
            E.FACE.setLookProvider(() => tgt);
            for (let f = 0; f <= 48; f++) { E.anim.setClock(500 + f / 60); E.anim.animateSquirrel(ent, { moving: false, attackAnimT: 1, abilityAnimT: 1 }, 500 + f / 60); }
            E.FACE.setLookProvider(null);
            if (ent._face) ent._face.idle.next = 99;
          } else if (ent.faceMesh) {
            const w = weights[name] || {};
            for (const [k, v] of Object.entries(w)) ent.faceMesh.morphTargetInfluences[ent.faceMesh.morphTargetDictionary[k]] = v;
            if (name === 'wince') ent.head.rotation.set(0.22, -0.12, 0);
          }
          scene.add(ent.group); ground.visible = true;
          // close: the head from the front-left three-quarter, a little above (the game camera's side)
          const dir = viewDir({ yaw: -0.45, pitch: 0.32 });
          cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
          ent.group.updateMatrixWorld(true);
          const hc = ent.head.localToWorld(new THREE.Vector3(0, 0.2, 0.06)).applyMatrix4(cam.matrixWorldInverse);
          const half = 0.36;
          cam.left = hc.x - half; cam.right = hc.x + half; cam.top = hc.y + half; cam.bottom = hc.y - half; cam.updateProjectionMatrix();
          lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
          g.drawImage(cellRender(renderer, S, S), LABEL_W + i * S, y);
          const gm = renderGame(ent, { ry: 0 }, M0, S, GHc, false);
          g.drawImage(gm.img, LABEL_W + i * S, y + S);
          g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(name, LABEL_W + i * S + 4, y + S + GHc + 8);
          scene.remove(ent.group);
        });
        y += S + GHc + 20;
      }
    }
    return cv;
  }

  // THE SHADING SHEET (body lane): the shared actor material in the places the owner named (the hedge
  // ring and the forest), at the game camera: a default sqwirl, a sable one (the hardest to separate
  // from dark ground), a hooded NPC and two enemies, standing in a row by the zone's edge. The real
  // zone (buildZoneMeshes on its baked level), its own palette and lighting, the shipped camera.
  // Row 1 is 1:1 (61.5 px per unit); row 2 is the same frame at 2x so the shading can be read.
  // Render it over a --root checkout for the before.
  async function shadingSheet() {
    const D = await import('/shared/dungeon.js');
    const Wc = 720, Hc = 300;
    const zones = [['meadow', 'the Meadow, by the hedge ring'], ['elderwood1', 'Elderwood, by the roots']];
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + Wc * 2; cv.height = TITLE_H + NOTE_H + zones.length * (Hc + 16) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('the actor material on busy ground: sqwirl, sable sqwirl, hooded NPC, fieldmouse, thornling', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('the zone as built (buildZoneMeshes, its palette and lights), the shipped play camera; left 1:1 at an 800 px tall view, right the same frame at 2x', 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const zr = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    zr.shadowMap.enabled = true; zr.shadowMap.type = THREE.PCFSoftShadowMap; zr.setPixelRatio(1);
    for (const [zid, label] of zones) {
      const lvl = await fetch('/shared/levels/' + zid + '.json').then((r) => (r.ok ? r.json() : null));
      if (lvl) D.registerBakedLevel(zid, lvl);
      const d = D.generateZone(zid, 810502026);
      const zs = new THREE.Scene();
      const zl = world.setupLighting(zs, { touch: false });
      const built = world.buildZoneMeshes(d, zid, zs, { touch: false });
      world.applyPalette(zs, zl, built.palette);
      zs.fog = null;
      // a spot on open floor (clear for a tile and a half around, so the row stands on ground and
      // nothing stands between it and the camera) with the zone's EDGE just behind it, away from
      // the camera, and away from the spawn's landmarks; the nearest such spot to the spawn
      const walk = (tx, ty) => tx >= 0 && ty >= 0 && tx < d.W && ty < d.H && D.layersAt(d, tx, ty).length > 0;
      let best = null, bd = Infinity;
      for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
        const dd = Math.hypot(tx - d.spawn.tx, ty - d.spawn.ty);
        if (dd < 6 || dd >= bd) continue;
        let clear = true;
        for (let dy = -2; dy <= 2 && clear; dy++) for (let dx = -2; dx <= 2; dx++) if (!walk(tx + dx, ty + dy)) { clear = false; break; }
        if (!clear) continue;
        let edge = false;
        for (let k = 3; k <= 4 && !edge; k++) if (!walk(tx - k, ty - k) || !walk(tx - k, ty - k + 1) || !walk(tx - k + 1, ty - k)) edge = true;
        if (!edge) continue;
        bd = dd; best = { tx, ty };
      }
      if (!best) best = { tx: d.spawn.tx, ty: d.spawn.ty };
      const at = D.tileToWorld(best.tx, best.ty);
      const y0 = D.resolveHeight(d, at.x, at.z, 0);
      const right = new THREE.Vector3(Math.cos(Math.PI / 4), 0, -Math.sin(Math.PI / 4));
      const actors = [
        A.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk: 5 }),
        A.createSquirrel({ fur: 13, tail: 1, ears: 3, eyes: 2, chonk: 7 }),
        (() => { const n = A.createSquirrel({ fur: 5, tail: 3, ears: 0, chonk: 4 }); A.applyNpcProps(n, { hat: 'hood' }); return n; })(),
        A.createEnemy('fieldmouse'), A.createEnemy('thornling'),
      ];
      actors.forEach((a, i) => {
        a.group.position.copy(new THREE.Vector3(at.x, y0, at.z)).addScaledVector(right, (i - 2) * 1.55);
        a.group.rotation.y = 3 * Math.PI / 4;
        zs.add(a.group);
      });
      const target = new THREE.Vector3(at.x, y0 + 0.6, at.z);
      const GD = new THREE.Vector3(Math.sin(Math.PI / 4) * Math.cos(C.PITCH_DEFAULT), Math.sin(C.PITCH_DEFAULT), Math.cos(Math.PI / 4) * Math.cos(C.PITCH_DEFAULT));
      zl.dir.position.copy(target).add(new THREE.Vector3(18, 30, 12)); zl.dir.target.position.copy(target); zl.dir.target.updateMatrixWorld();
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, label, 6, y + 14, LABEL_W - 10, 14);
      [1, 2].forEach((zoom, k) => {
        const ppu = PX_PER_U * zoom, hw = Wc / 2 / ppu, hh = Hc / 2 / ppu;
        const c2 = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.1, 200);
        const aim = target.clone().addScaledVector(right, zoom > 1 ? -1.55 : 0); // the 2x frame centres on the two sqwirls
        c2.position.copy(aim).addScaledVector(GD, 40); c2.lookAt(aim); c2.updateMatrixWorld(true);
        zr.setSize(Wc, Hc, false); zr.render(zs, c2);
        g.drawImage(zr.domElement, LABEL_W + k * Wc, y);
      });
      y += Hc + 16;
    }
    return cv;
  }

  // THE LOOKS SHEET (body lane): every fur colour the creator offers, each cell a different belly
  // colour, eye colour, ear style, tail style and chonk (cycled so every value of each appears), close
  // three-quarter over the game camera 1:1. The check the brief asks for: does the face, the paw and
  // the shading hold on every colour, not just the default brown.
  function looksSheet() {
    const S = 150, GHc = 110, PER = 9;
    const furs = A.FUR_COLORS.length;
    const rows = Math.ceil(furs / PER);
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + PER * S; cv.height = TITLE_H + NOTE_H + rows * ENVS.length * (S + GHc + 22) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('every fur colour, with belly, eyes, ears, tail and chonk cycled: close 3/4 over the game camera 1:1', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('cell label: fur / belly / eyes / ears / tail / chonk' + (envBefore ? '; each BEFORE cell shares its framing with the AFTER cell under it' : ''), 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false };
    for (let r = 0; r < rows; r++) {
      const lookAt = (c) => { const f = r * PER + c; return { fur: f, belly: f % 4, eyes: (f * 3) % 4, ears: f % 4, tail: f % 6, chonk: [0, 5, 10][f % 3], cheeks: [5, 8, 2][f % 3] }; };
      // one framing per cell across the envs (the union of their close-view boxes)
      const frames = [];
      for (let c = 0; c < PER && r * PER + c < furs; c++) {
        const dir = viewDir(CLOSE);
        const acc = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
        for (const [, E] of ENVS) project(E.createSquirrel(lookAt(c)), dir, acc);
        frames.push({ dir, cx: (acc.x0 + acc.x1) / 2, cy: (acc.y0 + acc.y1) / 2, half: Math.max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 2 * 1.06 });
      }
      for (const [tag, E] of ENVS) {
        if (tag) { g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; g.fillText(tag, 6, y + 14); }
        for (let c = 0; c < frames.length; c++) {
          const look = lookAt(c);
          const ent = E.createSquirrel(look);
          scene.add(ent.group); ground.visible = true;
          const fr = frames[c];
          cam.left = fr.cx - fr.half; cam.right = fr.cx + fr.half; cam.top = fr.cy + fr.half; cam.bottom = fr.cy - fr.half; cam.updateProjectionMatrix();
          cam.position.copy(fr.dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
          lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
          g.drawImage(cellRender(renderer, S, S), LABEL_W + c * S, y);
          const gm = renderGame(ent, { ry: 0 }, M0, S, GHc, false);
          g.drawImage(gm.img, LABEL_W + c * S, y + S);
          g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif';
          g.fillText([look.fur, look.belly, look.eyes, look.ears, look.tail, look.chonk].join(' / '), LABEL_W + c * S + 4, y + S + GHc + 9);
          scene.remove(ent.group);
        }
        y += S + GHc + 22;
      }
    }
    return cv;
  }

  function partClassOf(ent, m) {
    for (let o = m; o; o = o.parent) {
      const u = o.userData || {};
      if (u.isHeld || o === ent.gear || u.isHat) return 'gear';
      if (u.isUpperArm || u.isForearm || u.isPaw) return 'arm';
      if (u.isHindLeg) return 'leg';
      if (o === ent.tail) return 'tail';
      if (u.isHead) return 'HEAD';
      if (u.isFace) return 'FACE';
      if (u.isTrunk) return 'trunk';
      if (o === ent.body) return 'trunk';
    }
    return 'trunk';
  }
  function idColors(ent, E, look, m) {
    const pos = m.geometry.attributes.position, col = m.geometry.attributes.color, n = pos.count;
    const out = new Float32Array(n * 3);
    const put = (i, k) => { const c = CLS_RGB[k]; out[i * 3] = LV[c[0]]; out[i * 3 + 1] = LV[c[1]]; out[i * 3 + 2] = LV[c[2]]; };
    const whole = partClassOf(ent, m);
    if (whole !== 'HEAD' && whole !== 'FACE') { for (let i = 0; i < n; i++) put(i, whole); return out; }
    const AX = E.A;
    const fur = new THREE.Color(AX.FUR_COLORS[(look.fur ?? 2) % AX.FUR_COLORS.length]);
    const belly = new THREE.Color(AX.BELLY_COLORS[(look.belly ?? 0) % AX.BELLY_COLORS.length]);
    const eyeC = new THREE.Color(AX.EYE_COLORS[(look.eyes ?? 0) % AX.EYE_COLORS.length]);
    const nose = new THREE.Color(0x2a1a14), white = new THREE.Color(0xffffff);
    const a = col.array, st = col.itemSize;
    const at = (i, c) => Math.abs(a[i * st] - c.r) < 2e-3 && Math.abs(a[i * st + 1] - c.g) < 2e-3 && Math.abs(a[i * st + 2] - c.b) < 2e-3;
    if (whole === 'HEAD') {
      for (let i = 0; i < n; i++) put(i, at(i, fur) ? 'skull' : at(i, belly) || at(i, nose) ? 'muzzle' : 'ring');
      return out;
    }
    // FACE: the irises by colour; a white vertex is a catchlight inside an iris's box, an inner ear elsewhere
    const box = [new THREE.Box3(), new THREE.Box3()], v = new THREE.Vector3();
    for (let i = 0; i < n; i++) if (at(i, eyeC)) { v.fromBufferAttribute(pos, i); box[v.x < 0 ? 0 : 1].expandByPoint(v); }
    for (const b of box) b.expandByScalar(0.02);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i);
      if (at(i, eyeC)) put(i, 'eye');
      else if (at(i, white) && box[v.x < 0 ? 0 : 1].containsPoint(v)) put(i, 'catch');
      else if (at(i, fur)) put(i, 'skull');
      else put(i, 'ear');
    }
    return out;
  }
  // Render ent through cam at w x h twice: the ID pass (counts, masks) and the normal pass (lum).
  function cutePass(ent, E, look, w, h) {
    const saved = [], hidden = [];
    ent.group.traverse((o) => {
      if (!o.isMesh) return;
      if (o.userData.isContactShadow || o.userData.isPatagium || !o.geometry.attributes.color) { if (o.visible) { hidden.push(o); o.visible = false; } return; }
      saved.push([o, o.material, o.geometry.attributes.color]);
    });
    // normal first (with the contact shadow back on: it is part of the look)
    for (const o of hidden) if (o.userData.isContactShadow) o.visible = true;
    renderer.setSize(w, h, false); renderer.render(scene, cam);
    const gl = renderer.getContext(), lum = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, lum);
    for (const o of hidden) o.visible = false;
    for (const [o] of saved) { o.geometry.setAttribute('color', new THREE.BufferAttribute(idColors(ent, E, look, o), 3)); o.material = idVC; }
    const hideScene = [];
    for (const o of scene.children) if (o !== ent.group && o.visible && !o.isLight) { hideScene.push(o); o.visible = false; }
    const bg = scene.background; scene.background = new THREE.Color(0x000000);
    idr.setSize(w, h, false); idr.render(scene, cam);
    const gl2 = idr.getContext(), px = new Uint8Array(w * h * 4);
    gl2.readPixels(0, 0, w, h, gl2.RGBA, gl2.UNSIGNED_BYTE, px);
    scene.background = bg;
    for (const o of hideScene) o.visible = true;
    for (const [o, mat, colAttr] of saved) { o.geometry.setAttribute('color', colAttr); o.material = mat; }
    for (const o of hidden) o.visible = true;
    const cls = new Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2];
      cls[i] = r < 64 && gg < 64 && b < 64 ? null : KEY2CLS[lvOf(r) * 9 + lvOf(gg) * 3 + lvOf(b)] || null;
    }
    return { cls, lum, w, h };
  }
  function cuteMetrics(P) {
    const { cls, w, h } = P;
    const n = {};
    let eyeY = 0, eyeN = 0, hy0 = Infinity, hy1 = -Infinity, area = 0, trans = 0;
    const inSil = (k) => k && (HEADSET.has(k) || BODYSET.has(k));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, k = cls[i];
      if (!k) continue;
      n[k] = (n[k] || 0) + 1;
      if (HEADSET.has(k)) { if (y < hy0) hy0 = y; if (y > hy1) hy1 = y; }
      if (k === 'eye' || k === 'catch') { eyeY += y; eyeN++; }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, s = inSil(cls[i]);
      if (s) area++;
      if (x + 1 < w && s !== inSil(cls[i + 1])) trans++;
      if (y + 1 < h && s !== inSil(cls[i + w])) trans++;
    }
    const c = (k) => n[k] || 0;
    const head = c('skull') + c('muzzle') + c('eye') + c('catch') + c('ring'), body = c('trunk') + c('arm') + c('leg');
    const P2 = trans * Math.PI / 4;
    return {
      headBody: +(head / Math.max(1, body)).toFixed(3), eyeHead: +((c('eye') + c('catch')) / Math.max(1, head)).toFixed(4),
      eyeY: eyeN ? +((eyeY / eyeN - hy0) / Math.max(1, hy1 - hy0)).toFixed(3) : null,
      muzzleHead: +(c('muzzle') / Math.max(1, head)).toFixed(4), round: +(4 * Math.PI * area / Math.max(1, P2 * P2)).toFixed(3),
      limbs: +((c('arm') + c('leg')) / Math.max(1, body)).toFixed(3), ringHead: +(c('ring') / Math.max(1, head)).toFixed(4),
    };
  }
  // The iris against the pixels that touch it (r = 1, its outline: what makes a 5 px dark dot read as
  // an eye) and against a 2 px surround (r = 2: the eye region against the face). WCAG contrast ratios.
  function eyeRead(P) {
    const { cls, lum, w, h } = P;
    let irisL = 0, irisN = 0;
    for (let i = 0; i < w * h; i++) if (cls[i] === 'eye') { irisL += lumAt(lum, i); irisN++; }
    if (!irisN) return { eyeC: null, eyeC2: null, eyePx: 0 };
    const a = irisL / irisN;
    const around = (R) => {
      let sL = 0, sN = 0;
      const seen = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (cls[y * w + x] !== 'eye') continue;
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx, k = cls[j];
          if (seen[j] || !k || k === 'eye' || k === 'catch' || !HEADSET.has(k)) continue;
          seen[j] = 1; sL += lumAt(lum, j); sN++;
        }
      }
      if (!sN) return null;
      const b = sL / sN;
      return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2);
    };
    return { eyeC: around(1), eyeC2: around(2), eyePx: irisN, irisLum: +a.toFixed(4) };
  }
  // Frame ent for the game camera (GAME_DIR) turned to yaw, at mult times the game's pixel density,
  // on a FIXED window round the sqwirl's origin (2.6 u square, centred 0.55 u up), not its own box:
  // two rigs whose boxes differ (a raised paw, a bigger head) then rasterise on the same pixel grid,
  // so a 5 px eye is not counted 38 in one and 40 in the other for sub-pixel reasons alone.
  function gameFrame(ent, yaw, mult) {
    ent.group.position.set(0, 0, 0); ent.group.rotation.y = yaw;
    const ppu = PX_PER_U * mult, half = 1.3;
    const w = Math.round(2 * half * ppu), h = w;
    const t = new THREE.Vector3(0, 0.55, 0);
    cam.left = -w / 2 / ppu; cam.right = w / 2 / ppu; cam.top = h / 2 / ppu; cam.bottom = -h / 2 / ppu; cam.updateProjectionMatrix();
    cam.position.copy(t).addScaledVector(GAME_DIR, 20); cam.lookAt(t); cam.updateMatrixWorld(true);
    lights.dir.position.copy(t).add(new THREE.Vector3(18, 30, 12).multiplyScalar(0.2)); lights.dir.target.position.copy(t); lights.dir.target.updateMatrixWorld();
    return { w, h };
  }
  function closeFrame(ent, v, size) {
    ent.group.position.set(0, 0, 0); ent.group.rotation.y = 0;
    const dir = viewDir(v);
    const acc = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    project(ent, dir, acc);
    const cx = (acc.x0 + acc.x1) / 2, cy = (acc.y0 + acc.y1) / 2, half = Math.max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 2 * 1.06;
    cam.left = cx - half; cam.right = cx + half; cam.top = cy + half; cam.bottom = cy - half; cam.updateProjectionMatrix();
    cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
    lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
    return { w: size, h: size };
  }
  function scoreOne(E, look, view) {
    const ent = E.createSquirrel(look);
    scene.add(ent.group);
    const gv = ground.visible; ground.visible = false;
    let prop, read = null;
    if (view.close) { closeFrame(ent, view.close, 400); prop = cuteMetrics(cutePass(ent, E, look, 400, 400)); }
    else {
      const f4 = gameFrame(ent, view.yaw, 4); prop = cuteMetrics(cutePass(ent, E, look, f4.w, f4.h));
      ground.visible = true; // the 1:1 read is against the ground it stands on, as in play
      const f1 = gameFrame(ent, view.yaw, 1); read = eyeRead(cutePass(ent, E, look, f1.w, f1.h));
    }
    ground.visible = gv;
    scene.remove(ent.group);
    return { ...prop, ...(read || {}) };
  }
  // cheeks (the cheeks lane): score every look at that cheek value instead of the default (5)
  function cuteSheet(cheeks) {
    const out = {};
    for (const [tag, E] of ENVS) {
      const T = {};
      for (const chonk of [0, 5, 10]) for (const view of CUTE_VIEWS) {
        const rows = CUTE_LOOKS.map((lk) => scoreOne(E, cheeks === undefined ? { ...lk, chonk } : { ...lk, chonk, cheeks }, view));
        const agg = {};
        for (const k of ['headBody', 'eyeHead', 'eyeY', 'muzzleHead', 'round', 'limbs', 'ringHead']) {
          const vals = rows.map((r) => r[k]).filter((x) => x !== null && x !== undefined);
          agg[k] = vals.length ? +mean(vals).toFixed(4) : null;
        }
        if (!view.close) {
          const cs = rows.map((r) => r.eyeC).filter((x) => x !== null), c2 = rows.map((r) => r.eyeC2).filter((x) => x !== null);
          agg.eyeCmin = cs.length ? Math.min(...cs) : null; agg.eyeCmean = cs.length ? +mean(cs).toFixed(2) : null;
          agg.eyeC2min = c2.length ? Math.min(...c2) : null;
          agg.eyePxMean = +mean(rows.map((r) => r.eyePx || 0)).toFixed(1);
          agg.perLook = rows.map((r, i) => ({ fur: CUTE_LOOKS[i].fur, eyes: CUTE_LOOKS[i].eyes, eyeC: r.eyeC, eyeC2: r.eyeC2, eyePx: r.eyePx }));
        }
        T['chonk' + chonk + ':' + view.id] = agg;
      }
      out[tag || 'now'] = T;
    }
    stats[cheeks === undefined ? 'cute' : 'cute-c' + cheeks] = out;
    // the sheet: the numbers as a table, one block per env, a row per chonk, a column per view
    const keys = ['headBody', 'eyeHead', 'eyeY', 'muzzleHead', 'round', 'limbs', 'eyeCmin', 'eyeC2min', 'eyePxMean'];
    const CW = 172, RH = 16 * (keys.length + 1) + 8;
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + CUTE_VIEWS.length * CW; cv.height = TITLE_H + NOTE_H * 3 + ENVS.length * (3 * RH + 26) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('the cuteness scorecard: the baby schema measured at the game camera and close up (mean of five looks per cell)' + (cheeks === undefined ? '' : ', every look at cheeks ' + cheeks), 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('headBody head px / body px (up is cuter) · eyeHead iris px / head px (up) · eyeY eyes on the on-screen head, 0 chin 1 crown · muzzleHead (down) · round silhouette circularity (up)', 8, TITLE_H + NOTE_H / 2);
    g.fillText('limbs arm+leg px / body px (down) · eyeCmin the worst iris-vs-outline contrast at 1:1 over the five looks (eyeC2min: vs a 2 px surround) · eyePxMean iris px at 1:1', 8, TITLE_H + NOTE_H * 1.5);
    g.fillText('looks: fur 2 / 13 (sable, blue eyes) / 11 (cream) / 5 (charcoal, violet eyes) / 14 (ginger); proportions at 4x the game density, contrast at 1:1 on the glade floor', 8, TITLE_H + NOTE_H * 2.5);
    let y = TITLE_H + NOTE_H * 3;
    g.font = '11px monospace';
    CUTE_VIEWS.forEach((v, i) => { g.fillStyle = '#8fb3d9'; g.fillText(v.label, LABEL_W + i * CW + 4, y + 6); });
    y += 14;
    for (const [tag] of ENVS) {
      const T = out[tag || 'now'];
      for (const chonk of [0, 5, 10]) {
        g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif';
        g.fillText(envTag(tag, 'chonk ' + chonk), 6, y + 10);
        g.font = '11px monospace';
        CUTE_VIEWS.forEach((v, i) => {
          const a = T['chonk' + chonk + ':' + v.id];
          keys.forEach((k, j) => {
            if (a[k] === undefined || a[k] === null) return;
            g.fillStyle = '#d8d8d8';
            g.fillText(k.padEnd(11) + String(a[k]), LABEL_W + i * CW + 4, y + 10 + j * 16);
          });
        });
        y += RH;
      }
      y += 26;
    }
    return cv;
  }

  // THE EYES SHEET (the cuteness pass): every fur x every eye colour at the game camera 1:1, the
  // sqwirl three-quarters toward the camera, the head cropped out of the real 1:1 render and blown up
  // 3x with no smoothing (these ARE the pixels a player gets), with the iris-vs-surround contrast.
  function eyesSheet() {
    const furs = A.FUR_COLORS.length, EYES = A.EYE_COLORS.length;
    const CS = 3, CROP = 30, CELL = CROP * CS;
    const cols = EYES * ENVS.length;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1100, LABEL_W + cols * (CELL + 4) + 10); cv.height = TITLE_H + NOTE_H * 2 + furs * (CELL + 16) + 10;
    const g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('do the eyes read? every fur x every eye colour at the game camera 1:1, head crop at 3x (nearest)', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('chonk 5, ears 1, belly = fur % 4, three-quarters toward the camera, on the glade floor; the numbers are the contrast ratio of the iris against its outline (the pixels touching it) / a 2 px surround; red under 2.0', 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H * 2;
    g.font = '11px monospace';
    for (let e = 0; e < EYES; e++) ENVS.forEach(([tag], k) => { g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#8fb3d9'; g.fillText((tag ? tag[0] + ' ' : '') + 'eyes ' + e, LABEL_W + (e * ENVS.length + k) * (CELL + 4) + 2, y + 2); });
    y += 10;
    const res = {};
    for (let f = 0; f < furs; f++) {
      g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; g.fillText('fur ' + f, 6, y + CELL / 2);
      for (let e = 0; e < EYES; e++) {
        ENVS.forEach(([tag, E], k) => {
          const look = { fur: f, eyes: e, belly: f % 4, ears: 1, tail: 0, chonk: 5 };
          const ent = E.createSquirrel(look);
          scene.add(ent.group); ground.visible = true;
          const fr = gameFrame(ent, Math.PI / 2, 1);
          const P = cutePass(ent, E, look, fr.w, fr.h);
          const r = eyeRead(P);
          // crop: centred on the head pixels
          let sx = 0, sy = 0, sn = 0;
          for (let i = 0; i < P.cls.length; i++) if (P.cls[i] && HEADSET.has(P.cls[i])) { sx += i % fr.w; sy += Math.floor(i / fr.w); sn++; }
          const hx = sn ? sx / sn : fr.w / 2, hy = sn ? sy / sn : fr.h / 2;
          renderer.setSize(fr.w, fr.h, false); renderer.render(scene, cam);
          const x0 = Math.round(hx - CROP / 2), y0 = Math.round(fr.h - 1 - hy - CROP / 2);
          const dx = LABEL_W + (e * ENVS.length + k) * (CELL + 4);
          g.drawImage(renderer.domElement, x0, y0, CROP, CROP, dx, y, CELL, CELL);
          g.fillStyle = r.eyeC !== null && r.eyeC < 2 ? '#ff8a70' : '#b8e0a0'; g.font = '10px monospace';
          g.fillText(r.eyeC === null ? 'hidden' : r.eyeC + ' / ' + r.eyeC2, dx + 2, y + CELL + 7);
          (res[tag || 'now'] || (res[tag || 'now'] = [])).push({ fur: f, eyes: e, ...r });
          scene.remove(ent.group);
        });
      }
      y += CELL + 16;
    }
    stats.eyes = res;
    return cv;
  }

  // THE CREATOR SHEET (the cuteness pass): what the title screen's character creator shows, by its own
  // recipe (title.js rebuildPreview / animatePreview: createSquirrel as built, nothing animated, a 40
  // degree perspective camera at (0, 1.1, 4.2) on (0, 0.78, 0), the group at y -0.25 turned -0.5, an
  // ambient 1.75 + key 0.85 light), at every chonk slider stop, two looks.
  function creatorSheet() {
    const W0 = 176, H0 = 176;
    // two looks across the chonk slider, then the cheeks slider (0 .. 10) on a charcoal sqwirl at chonk 5
    const rowsL = [{ fur: 2, tail: 0, ears: 1, eyes: 0, belly: 0 }, { fur: 13, tail: 1, ears: 3, eyes: 2, belly: 1 }, { fur: 5, tail: 4, ears: 0, eyes: 3, belly: 2, chonk: 5, vary: 'cheeks' }];
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + 11 * W0; cv.height = TITLE_H + NOTE_H + rowsL.length * ENVS.length * (H0 + 16) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('the character creator at every chonk slider stop (0 .. 10), and every cheeks stop, by the recipe title.js uses for its preview', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('createSquirrel as built (the creator never animates it), perspective 40 deg from (0, 1.1, 4.2) on (0, 0.78, 0), yaw -0.5, the 440 x 400 canvas cropped to its middle; fur 2, fur 13 (sable, blue eyes), fur 5 (charcoal)', 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const ps = new THREE.Scene();
    ps.add(new THREE.AmbientLight(0xffffff, 1.75));
    const key = new THREE.DirectionalLight(0xffffff, 0.85); key.position.set(2.5, 6, 5); ps.add(key);
    ps.background = new THREE.Color(0x2a2533);
    const pc = new THREE.PerspectiveCamera(40, 440 / 400, 0.1, 50);
    pc.position.set(0, 1.1, 4.2); pc.lookAt(0, 0.78, 0);
    for (const L of rowsL) for (const [tag, E] of ENVS) {
      g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, envTag(tag, 'fur ' + L.fur + (L.vary ? ', chonk 5, the ' + L.vary + ' slider' : '')), 6, y + 14, LABEL_W - 10, 14);
      for (let c = 0; c <= 10; c++) {
        const ent = E.createSquirrel(L.vary ? { ...L, [L.vary]: c } : { ...L, chonk: c });
        ent.group.position.y = -0.25; ent.group.rotation.y = -0.5;
        ps.add(ent.group);
        // the canvas's own 440 x 400 backing store, cropped to the pedestal (a 220 px square round the sqwirl)
        renderer.setSize(440, 400, false); renderer.render(ps, pc);
        g.drawImage(renderer.domElement, 110, 125, 220, 220, LABEL_W + c * W0, y, W0, H0);
        ps.remove(ent.group);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText((L.vary || 'chonk') + ' ' + c, LABEL_W + c * W0 + 4, y + H0 + 7);
      }
      y += H0 + 16;
    }
    return cv;
  }

  // THE HEADGEAR SHEET (the cuteness pass): the head grows with chonk (shared/facegeom.js headS), and
  // everything worn on the head rides the head group; does each hat still sit on it? Eight head bases
  // across chonk 0 / 5 / 10: the head up close (the face sheet's framing) over the game camera 1:1.
  function headgearSheet() {
    const S = 150, GHc = 110;
    const HATS = ['leafCap', 'mossHood', 'nutshellHelm', 'oakenHelm', 'moonscaleHood', 'wartcrown', 'broodmask', 'shroudhelm'];
    const cv = document.createElement('canvas');
    cv.width = LABEL_W + HATS.length * S; cv.height = TITLE_H + NOTE_H + 3 * ENVS.length * (S + GHc + 20) + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('head gear on every body: eight head pieces at chonk 0 / 5 / 10, the head close up over the game camera 1:1', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('applyGear({ h: [base, 1] }) on createSquirrel({ fur 2, tail 0, ears 1 }) as built; the close view is the face sheet framing (0.72 u square on the head)', 8, TITLE_H + NOTE_H / 2);
    let y = TITLE_H + NOTE_H;
    const M0 = { id: 'rig', air: false, gameYaw: Math.PI / 2 };
    for (const chonk of [0, 5, 10]) for (const [tag, E] of ENVS) {
      g.fillStyle = tag === 'BEFORE' ? '#e0a080' : '#e8e8e8'; g.font = 'bold 12px sans-serif'; g.fillText(envTag(tag, 'chonk ' + chonk), 6, y + 14);
      HATS.forEach((base, i) => {
        const ent = E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk });
        E.applyGear(ent, { h: [base, 1] });
        scene.add(ent.group); ground.visible = true;
        const dir = viewDir({ yaw: -0.45, pitch: 0.32 });
        cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        ent.group.updateMatrixWorld(true);
        const hc = ent.head.localToWorld(new THREE.Vector3(0, 0.22, 0.04)).applyMatrix4(cam.matrixWorldInverse);
        const half = 0.42;
        cam.left = hc.x - half; cam.right = hc.x + half; cam.top = hc.y + half; cam.bottom = hc.y - half; cam.updateProjectionMatrix();
        lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
        g.drawImage(cellRender(renderer, S, S), LABEL_W + i * S, y);
        const gm = renderGame(ent, { ry: 0 }, M0, S, GHc, false);
        g.drawImage(gm.img, LABEL_W + i * S, y + S);
        g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; g.fillText(base, LABEL_W + i * S + 4, y + S + GHc + 8);
        scene.remove(ent.group);
      });
      y += S + GHc + 20;
    }
    return cv;
  }

  // THE FIXES SHEET (the cuteness pass): each finding up close, BEFORE beside AFTER, posed by each env's
  // own rig and (where the fix is motion) its own animateSquirrel and face layer.
  function fixesSheet() {
    const S = 190, GAP = 10, PAIRS = 5;
    const rows = [];
    const cv = document.createElement('canvas');
    const ROW_H = S + 30;
    const nRows = 6;
    cv.width = LABEL_W + PAIRS * (2 * S + GAP); cv.height = TITLE_H + NOTE_H + nRows * ROW_H + 10;
    const g = cv.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#f0d8a0'; g.font = 'bold 17px sans-serif'; g.textBaseline = 'middle';
    g.fillText('the cuteness pass, finding by finding: BEFORE (left of each pair) and AFTER (right)', 8, TITLE_H / 2);
    g.fillStyle = '#b8b8b8'; g.font = '12px sans-serif';
    g.fillText('close-ups at a fixed framing per pair; game-camera cells are the real 1:1 render blown up 2x without smoothing', 8, TITLE_H + NOTE_H / 2);
    const E0 = envBefore || env, E1 = env;
    let y = TITLE_H + NOTE_H;
    const bg = scene.background;
    const shot = (ent, view, half, center, S2) => {
      const dir = viewDir(view);
      cam.position.copy(dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
      ent.group.updateMatrixWorld(true);
      const c = center.clone().applyMatrix4(cam.matrixWorldInverse);
      cam.left = c.x - half; cam.right = c.x + half; cam.top = c.y + half; cam.bottom = c.y - half; cam.updateProjectionMatrix();
      lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
      return cellRender(renderer, S2 || S, S2 || S);
    };
    const headAt = (ent) => ent.head.localToWorld(new THREE.Vector3(0, 0.2, 0.06));
    const FRONT34 = { yaw: -0.45, pitch: 0.32 };
    // the game camera at 1:1 around a point, drawn 2x (nearest)
    const game2x = (ent, yaw, center) => {
      ent.group.rotation.y = yaw;
      ent.group.updateMatrixWorld(true);
      const hw = (S / 2) / 2 / PX_PER_U;
      cam.left = -hw; cam.right = hw; cam.top = hw; cam.bottom = -hw; cam.updateProjectionMatrix();
      const t = center(ent);
      cam.position.copy(t).addScaledVector(GAME_DIR, 20); cam.lookAt(t); cam.updateMatrixWorld(true);
      lights.dir.position.copy(t).add(new THREE.Vector3(18, 30, 12).multiplyScalar(0.2)); lights.dir.target.position.copy(t); lights.dir.target.updateMatrixWorld();
      renderer.setSize(S / 2, S / 2, false); renderer.render(scene, cam);
      return renderer.domElement;
    };
    const put = (img, col, k, label, pix) => {
      const x = LABEL_W + col * (2 * S + GAP) + k * S;
      g.imageSmoothingEnabled = !pix;
      g.drawImage(img, 0, 0, img.width, img.height, x, y, S, S);
      g.imageSmoothingEnabled = true;
      g.fillStyle = k ? '#b8e0a0' : '#e0a080'; g.font = '11px sans-serif'; g.fillText((k ? 'AFTER ' : 'BEFORE ') + label, x + 4, y + S + 9);
    };
    const rowTitle = (t1, t2) => { g.fillStyle = '#e8e8e8'; g.font = 'bold 12px sans-serif'; wrap(g, t1, 6, y + 14, LABEL_W - 10, 14); g.fillStyle = '#9a9a9a'; g.font = '11px sans-serif'; wrap(g, t2, 6, y + 64, LABEL_W - 10, 13); };
    const drive = (E, ent, st, secs, t0 = 700) => { for (let f = 0; f <= Math.round(secs * 60); f++) { E.anim.setClock(t0 + f / 60); E.anim.animateSquirrel(ent, st, t0 + f / 60); if (f === 1 && ent._face) ent._face.idle.next = 99; } };
    ground.visible = true;

    // 1. THE EYE-RING
    rowTitle('1. the eye-ring', 'dark furs, each eye colour; the head up close, then the game camera');
    [[13, 2, 1], [5, 3, 2], [3, 1, 0], [1, 2, 3]].forEach(([fur, eyes, belly], i) => {
      [E0, E1].forEach((E, k) => {
        const ent = E.createSquirrel({ fur, eyes, belly, ears: 1, chonk: 5 });
        scene.add(ent.group);
        put(shot(ent, FRONT34, 0.3, headAt(ent)), i, k, 'fur ' + fur + ', eyes ' + eyes);
        scene.remove(ent.group);
      });
    });
    [E0, E1].forEach((E, k) => {
      const ent = E.createSquirrel({ fur: 13, eyes: 2, belly: 1, ears: 1, chonk: 5 });
      scene.add(ent.group);
      put(game2x(ent, Math.PI / 2, (e) => headAt(e)), 4, k, 'fur 13, game cam 2x', true);
      scene.remove(ent.group);
    });
    y += ROW_H;

    // 2. THE HEAD GROWS WITH CHONK
    rowTitle('2. the head grows with chonk', 'chonk 10 (and 5 for scale), front and three-quarter, then the game camera');
    const frame2 = (ents, view) => { const acc = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }; const dir = viewDir(view); for (const e of ents) project(e, dir, acc); return { cx: (acc.x0 + acc.x1) / 2, cy: (acc.y0 + acc.y1) / 2, half: Math.max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 2 * 1.06, dir }; };
    [[10, { yaw: 0, pitch: 0.1 }, 'chonk 10, front'], [10, CLOSE, 'chonk 10, side 3/4'], [5, { yaw: 0, pitch: 0.1 }, 'chonk 5, front'], [10, { yaw: -0.6, pitch: 0.5 }, 'chonk 10, from above']].forEach(([chonk, view, label], i) => {
      const ents = [E0, E1].map((E) => E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk }));
      const f = frame2(ents, view);
      ents.forEach((ent, k) => {
        scene.add(ent.group);
        cam.left = f.cx - f.half; cam.right = f.cx + f.half; cam.top = f.cy + f.half; cam.bottom = f.cy - f.half; cam.updateProjectionMatrix();
        cam.position.copy(f.dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
        put(cellRender(renderer, S, S), i, k, label);
        scene.remove(ent.group);
      });
    });
    [E0, E1].forEach((E, k) => {
      const ent = E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk: 10 });
      scene.add(ent.group);
      put(game2x(ent, Math.PI / 2, () => new THREE.Vector3(0, 0.55, 0)), 4, k, 'chonk 10, game cam 2x', true);
      scene.remove(ent.group);
    });
    y += ROW_H;

    // 3. DETERMINED, NOT GRUMPY (driven: attacking, 0.6 s, the face layer's own weights and ears)
    rowTitle('3. the determined face', 'attacking, driven 0.6 s by the face layer of each rig: eyes, cheeks, ears');
    [[{ fur: 2, ears: 1, chonk: 5 }, 'fur 2'], [{ fur: 14, ears: 2, eyes: 1, chonk: 0 }, 'fur 14, chonk 0'], [{ fur: 13, ears: 3, eyes: 2, belly: 1, chonk: 10 }, 'fur 13, chonk 10'], [{ fur: 11, ears: 0, eyes: 3, belly: 2, chonk: 5, cheeks: 9 }, 'fur 11, cheeks 9']].forEach(([look, label], i) => {
      [E0, E1].forEach((E, k) => {
        const ent = E.createSquirrel({ tail: 0, ...look });
        if (E.FACE) for (let f = 0; f <= 36; f++) { E.FACE.updateFace(ent, { attackAnimT: 0.5 }, 0, 800 + f / 60); if (ent._face) { ent._face.idle.next = 99; ent._face.nextBlink = 99; } }
        ent.head.rotation.set(0, 0, 0);
        scene.add(ent.group);
        put(shot(ent, FRONT34, 0.34, headAt(ent)), i, k, label);
        scene.remove(ent.group);
      });
    });
    [E0, E1].forEach((E, k) => {
      const ent = E.createSquirrel({ fur: 2, ears: 1, chonk: 5, tail: 0 });
      if (E.FACE) for (let f = 0; f <= 36; f++) { E.FACE.updateFace(ent, { attackAnimT: 0.5 }, 0, 800 + f / 60); if (ent._face) { ent._face.idle.next = 99; ent._face.nextBlink = 99; } }
      ent.head.rotation.set(0, 0, 0);
      scene.add(ent.group);
      put(game2x(ent, Math.PI / 4, (e) => headAt(e)), 4, k, 'fur 2, game cam 2x', true);
      scene.remove(ent.group);
    });
    y += ROW_H;

    // 4. THE REST PAWS (driven: 1.2 s of the idle through each env's animateSquirrel)
    rowTitle('4. the resting paws', 'the idle, driven 1.2 s by the animateSquirrel of each rig');
    [[0, CLOSE], [5, CLOSE], [10, CLOSE], [5, { yaw: 0.35, pitch: 0.15 }]].forEach(([chonk, view], i) => {
      const ents = [E0, E1].map((E) => { const e = E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk }); drive(E, e, { moving: false, attackAnimT: 1, abilityAnimT: 1 }, 1.2); e.group.position.set(0, 0, 0); e.group.rotation.y = 0; return e; });
      const f = frame2(ents, view);
      ents.forEach((ent, k) => {
        scene.add(ent.group);
        cam.left = f.cx - f.half; cam.right = f.cx + f.half; cam.top = f.cy + f.half; cam.bottom = f.cy - f.half; cam.updateProjectionMatrix();
        cam.position.copy(f.dir).multiplyScalar(20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        lights.dir.position.set(18, 30, 12).multiplyScalar(0.2); lights.dir.target.position.set(0, 0.5, 0); lights.dir.target.updateMatrixWorld();
        put(cellRender(renderer, S, S), i, k, 'chonk ' + chonk + (i === 3 ? ', front' : ''));
        scene.remove(ent.group);
      });
    });
    [E0, E1].forEach((E, k) => {
      const ent = E.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk: 5 });
      drive(E, ent, { moving: false, attackAnimT: 1, abilityAnimT: 1 }, 1.2); ent.group.position.set(0, 0, 0);
      scene.add(ent.group);
      put(game2x(ent, Math.PI / 4, () => new THREE.Vector3(0, 0.5, 0)), 4, k, 'chonk 5, game cam 2x', true);
      scene.remove(ent.group);
    });
    y += ROW_H;

    // 5. THE HEAD STAYS UP IN THE SPRINT (the nod frames of the stride)
    rowTitle('5. the sprint keeps its head up', 'the sprint (11.2 u/s), frames 2-4 of its sheet, where the body nods onto its forepaws');
    const SP = ALL.find((m) => m.id === 'sprint');
    // the sprint sheet's own run (same start, same frames), rendered as each frame comes round
    [E0, E1].forEach((E, k) => {
      R.runMotion(SP, E, { chonk: 5 }, (j, tm, ent) => {
        const col = [2, 3, 4].indexOf(j);
        if (col < 0) return;
        const px = ent.group.position.x, pz = ent.group.position.z;
        ent.group.position.set(0, 0, 0); ent.group.rotation.y = 0;
        scene.add(ent.group);
        put(shot(ent, CLOSE, 0.72, new THREE.Vector3(0, 0.62, 0)), col, k, 't = ' + tm.toFixed(3) + ' s');
        if (j === 3) put(game2x(ent, GAME_YAW, () => new THREE.Vector3(0, 0.45, 0)), 3, k, 't = ' + tm.toFixed(3) + ', game cam 2x', true);
        scene.remove(ent.group);
        ent.group.position.set(px, 0, pz);
      });
    });
    [E0, E1].forEach((E, k) => {
      R.runMotion(SP, E, { chonk: 10 }, (j, tm, ent) => {
        if (j !== 3) return;
        const px = ent.group.position.x, pz = ent.group.position.z;
        ent.group.position.set(0, 0, 0);
        scene.add(ent.group);
        put(game2x(ent, GAME_YAW, () => new THREE.Vector3(0, 0.45, 0)), 4, k, 'chonk 10, t = ' + tm.toFixed(3) + ', game 2x', true);
        scene.remove(ent.group);
        ent.group.position.set(px, 0, pz);
      });
    });
    y += ROW_H;

    // 6. THE STANDING JUMP LANDS ON ITS FEET (side on, a floor line, touchdown at t = 0)
    rowTitle('6. the standing jump lands on its feet', 'side on at 1/60 s from touchdown (t = 0): the hind feet against the floor line');
    const LD = ALL.find((m) => m.id === 'landings');
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.012, 12), new THREE.MeshBasicMaterial({ color: 0x2a2418 }));
    const gv = ground.visible; ground.visible = false;
    [0, 1 / 60, 3 / 60, 6 / 60, 9 / 60].forEach((t, i) => {
      [E0, E1].forEach((E, k) => {
        let ent = null, ry = 0;
        R.runMotion({ ...LD, n: 1, t0: Math.round(t * 60) / 60 }, E, { chonk: 5, kind: 'stand' }, (j, tm, e, fr) => { ent = e; ry = fr.ry || 0; });
        ent.group.position.set(0, ry, 0); ent.group.rotation.y = 0;
        scene.add(ent.group); scene.add(line); line.position.set(0, -0.006, 0);
        put(shot(ent, { yaw: Math.PI / 2, pitch: 0.02 }, 0.5, new THREE.Vector3(0, 0.42, 0.02)), i, k, 't = ' + Math.round(t * 1000) + ' ms');
        scene.remove(ent.group); scene.remove(line);
      });
    });
    ground.visible = gv;
    scene.background = bg;
    return cv;
  }

  window.__jpg = sheet.toDataURL('image/jpeg', QUALITY);
  window.__stats = stats;
  window.__done = true;
} catch (e) { window.__err = String((e && e.stack) || e); }
</${'script'}>
</body></html>`;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const send = (body, type) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (urlPath === '/__sheet.html') return send(HARNESS, 'text/html');
  if (urlPath === '/__anim.js') return send(ANIM, 'text/javascript');
  if (ANIM_BEFORE && urlPath === '/__before/__anim.js') return send(ANIM_BEFORE, 'text/javascript');
  if (BEFORE && urlPath.startsWith('/__before/')) {
    const rel = urlPath.startsWith('/__before/shared/') ? 'shared/' + urlPath.slice(17) : 'public/' + urlPath.slice(10);
    let buf = gitShow(rel);
    if (!buf) { res.writeHead(404); res.end('nope: ' + urlPath); return; }
    // REV's modules import the shared geometry by absolute path (actors.js: '/shared/facegeom.js').
    // Served verbatim that is TODAY's copy, so a lane that changes shared/ would leak its change into
    // the before rows. REV's absolute /shared/ imports are pointed at REV's own shared/ instead.
    if (rel.endsWith('.js')) buf = Buffer.from(buf.toString('utf8').replace(/(from\s+|import\s*\(\s*)'\/shared\//g, "$1'/__before/shared/"));
    return send(buf, MIME[path.extname(rel)] || 'application/octet-stream');
  }
  let file;
  if (urlPath.startsWith('/shared/')) file = path.join(ROOT, 'shared', urlPath.slice(8));
  else if (urlPath === '/scripts/sqwirl-rig.mjs') file = path.join(HERE, 'scripts', 'sqwirl-rig.mjs');
  else if (urlPath === '/scripts/sqwirl-weapons.mjs') file = path.join(HERE, 'scripts', 'sqwirl-weapons.mjs');
  else file = path.join(ROOT, 'public', urlPath.slice(1));
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); res.end('nope: ' + urlPath); return; }
    send(buf, MIME[path.extname(file)] || 'application/octet-stream');
  });
});
await new Promise((r, j) => { server.once('error', j); server.listen(PORT, '127.0.0.1', r); });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwsheets-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--mute-audio', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--window-size=800,600',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--disable-gpu-sandbox', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });
const cleanup = () => { try { chrome.kill(); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} try { server.close(); } catch {} };
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cdpJson(pathname, method = 'GET') {
  let last;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${CDP}${pathname}`, { method }); return JSON.parse(await r.text()); }
    catch (e) { last = e.message; }
    await sleep(250);
  }
  throw new Error('chrome never came up: ' + last);
}
await cdpJson('/json/version');
const tab = await cdpJson('/json/new?about:blank', 'PUT');
const ws = new WebSocket(tab.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
let msgId = 0;
const pending = new Map();
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); }
});
const send = (method, params = {}) => new Promise((res, rej) => { const n = ++msgId; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); });
await send('Page.enable');
await send('Runtime.enable');
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};

let bad = 0;
const allStats = {};
for (let k = 0; k < SHEETS.length; k++) {
  const [name, ids] = SHEETS[k];
  if (ONLY && !ONLY.has(name)) continue;
  const url = `http://127.0.0.1:${PORT}/__sheet.html?ids=${encodeURIComponent(ids.join(','))}&quality=${QUALITY}${BEFORE ? '&before=1' : ''}&cell=${Number(flag('--cell', 0))}`;
  await send('Page.navigate', { url });
  let state = null;
  for (let i = 0; i < 1800; i++) { // the page renders synchronously; poll until it reports
    state = await evalJs('window.__err ? { err: window.__err } : (window.__done ? { done: true } : null)');
    if (state) break;
    await sleep(200);
  }
  if (!state) { console.error(`${name}: timed out`); bad++; continue; }
  if (state.err) { console.error(`${name}: harness error\n${state.err}`); bad++; continue; }
  const jpg = await evalJs('window.__jpg');
  allStats[name] = await evalJs('window.__stats');
  const file = path.join(OUT, `${String(k).padStart(2, '0')}-${name}.jpg`);
  fs.writeFileSync(file, Buffer.from(jpg.split(',')[1], 'base64'));
  console.log(`${file} (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
}
if (STATS) fs.writeFileSync(STATS, JSON.stringify(allStats, null, 1));
ws.close();
cleanup();
process.exit(bad ? 1 : 0);
