// PORTRAITS: real models drawn into the menus. The bag shows your own sqwirl in what it is wearing, and
// the bestiary shows the creature you felled, built by the same code the world builds them with. One
// small renderer serves every portrait: it draws, the picture is copied onto the page's own 2D canvas,
// and it goes quiet. It is made the first time a menu asks, never at boot.
import * as THREE from 'three';
import { createSquirrel, applyGear, createEnemy } from './actors.js';
import { LOOK_UNIFORMS } from './look.js';
import { tickCreature } from './creatures.js';

let R = null, scene = null, cam = null;
function studio(w, h) {
  if (!R) {
    R = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    R.outputColorSpace = THREE.SRGBColorSpace;
    scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xfff2dc, 1.6));
    const key = new THREE.DirectionalLight(0xffe6bc, 1.5); key.position.set(2.5, 5, 4); scene.add(key);
    const rim = new THREE.DirectionalLight(0xbfd8ff, 0.7); rim.position.set(-3, 3, -4); scene.add(rim);
    cam = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
  }
  const s = R.domElement;
  if (s.width !== w || s.height !== h) R.setSize(w, h, false);
  cam.aspect = w / h; cam.updateProjectionMatrix();
}
function drop(root) {
  scene.remove(root);
  root.traverse((o) => { if (o.isSprite) o.material.map?.dispose?.(); });
}
function shoot(root, canvas) {
  scene.add(root);
  // the world's materials fade what stands close to ITS lens and pass cloud shadows over; a portrait has neither
  const u = LOOK_UNIFORMS.uLook.value, near = u.y, clouds = u.z;
  u.y = 0; u.z = 0;
  R.setClearColor(0, 0); R.render(scene, cam);
  u.y = near; u.z = clouds;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.drawImage(R.domElement, 0, 0, canvas.width, canvas.height);
}
const dpr = () => Math.min(2, globalThis.devicePixelRatio || 1);

// ── your own sqwirl: alive on the page, turned by a drag ──
let me = null, yaw = 0.55, looping = 0;
export function mountMe(canvas, look, equip, animate) {
  const key = JSON.stringify([look, equip]);
  try {
    studio(Math.round(canvas.clientWidth * dpr()) || 2, Math.round(canvas.clientHeight * dpr()) || 2);
    if (!me || me.key !== key) {
      if (me) drop(me.entity.group);
      const entity = createSquirrel(look || {});
      applyGear(entity, equip || {});
      me = { key, entity, t: 0 };
    }
  } catch { me = null; return; } // no second drawing context to be had: the page keeps its slots and loses only the picture
  me.canvas = canvas; me.animate = animate;
  let from = null;
  canvas.addEventListener('pointerdown', (e) => { from = { x: e.clientX, yaw }; canvas.setPointerCapture?.(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (from) yaw = from.yaw + (e.clientX - from.x) * 0.012; });
  for (const up of ['pointerup', 'pointercancel']) canvas.addEventListener(up, () => { from = null; });
  if (!looping) looping = requestAnimationFrame(tick);
}
let last = 0;
function tick(now) {
  if (!me || !me.canvas.isConnected || !me.canvas.offsetParent) { looping = 0; last = 0; if (me) scene.remove(me.entity.group); return; }
  looping = requestAnimationFrame(tick);
  if (last && now - last < 30) return; // thirty a second is plenty for a portrait
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.033; last = now;
  const cv = me.canvas, w = Math.round(cv.clientWidth * dpr()), h = Math.round(cv.clientHeight * dpr());
  if (w < 2 || h < 2) return;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  studio(w, h);
  me.t += dt;
  me.animate?.(me.entity, { moving: false }, me.t);
  me.entity.group.position.set(0, 0, 0); me.entity.group.rotation.y = yaw;
  cam.position.set(0, 1.15, 4.1); cam.lookAt(0, 0.72, 0);
  shoot(me.entity.group, cv);
  scene.remove(me.entity.group);
}

// ── a champion for the podium: one still, facing you with its chin up ──
export function champion(canvas, look, eq, turn = 0) {
  const w = 220, h = 240; canvas.width = w; canvas.height = h;
  try {
    studio(w, h);
    const e = createSquirrel(look || {}); applyGear(e, eq || {});
    e.group.rotation.y = turn; cam.position.set(0, 1.0, 3.5); cam.lookAt(0, 0.8, 0);
    shoot(e.group, canvas); drop(e.group);
    return true;
  } catch { return false; }
}

// ── a creature: one picture each, kept for the rest of the visit ──
const shots = new Map();
const box = new THREE.Box3(), size = new THREE.Vector3(), mid = new THREE.Vector3();
export function creature(canvas, type) {
  const n = 160;
  canvas.width = canvas.height = n;
  if (!shots.has(type)) {
    let shot = null;
    try {
      studio(n, n);
      const e = createEnemy(type), root = e.group || e;
      if (e.rig) tickCreature(e, { speed: 0.6, phase: 0.6 }, 0);
      root.rotation.y = 0.6; root.updateMatrixWorld(true);
      box.makeEmpty();
      root.traverse((o) => { if (o.isMesh && o.visible) box.expandByObject(o); });
      box.getSize(size); box.getCenter(mid);
      const r = Math.max(size.y, size.x * 0.92, size.z * 0.8) / 2;
      const d = (r * 0.94) / Math.tan(cam.fov * Math.PI / 360) + Math.min(size.z, size.x) * 0.2;
      cam.position.set(mid.x, mid.y + r * 0.45, mid.z + d); cam.lookAt(mid);
      shot = document.createElement('canvas'); shot.width = shot.height = n;
      shoot(root, shot); drop(root);
    } catch { shot = null; }
    shots.set(type, shot);
  }
  const s = shots.get(type);
  if (s) canvas.getContext('2d').drawImage(s, 0, 0);
  return !!s;
}
