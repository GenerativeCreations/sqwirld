import * as THREE from 'three';
import { createSquirrel, disposeActor } from './actors.js';
import { studio } from './look.js';

// Where the camera stands for each part: the height it looks at, how far off, and the turn of the sqwirl.
export const STAGE_VIEW = Object.freeze({
  whole: { y: 0.44, d: 3.35, yaw: -0.5 }, fur: { y: 0.44, d: 3.35, yaw: -0.5 }, eyes: { y: 0.74, d: 1.85, yaw: -0.22 },
  ears: { y: 0.86, d: 2.2, yaw: -0.42 }, body: { y: 0.44, d: 3.35, yaw: -1.05 },
});
const EAR_LINE = 0.36;  // over the neck, in the head's own space: above it is ear
const TOUCH_SLOP = 8;   // px a finger moves before it means a turn and not a scroll
const HOP_S = 0.42;
const calm = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function createStage(canvas, { visible = () => true, wheelZoom = () => true, onPart = null } = {}) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch { canvas.style.visibility = 'hidden'; return { setLook() {}, tryOn() {}, focus() {}, turn() {}, start() {} }; }   // no picture to be had: the pickers still work
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.75));
  const key = new THREE.DirectionalLight(0xffffff, 0.85);
  key.position.set(2.5, 6, 5);
  scene.add(key);
  const shade = new THREE.Mesh(new THREE.CircleGeometry(0.52, 32), new THREE.MeshBasicMaterial({ color: 0x20300f, transparent: true, opacity: 0.28, depthWrite: false }));
  shade.rotation.x = -Math.PI / 2; shade.position.y = -0.262; scene.add(shade);
  const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  let half = 1, gaze = { x: 0, y: 0 }, look = { x: 0, y: 0 }, base = null, own = null, tried = false, flick = { ear: 0, at: 1.5, side: 0 }, glad = 0, swish = 0;
  let sq = null, raf = null, last = 0, size = '', hop = 0, nextBlink = 2.5, t = 0;
  let part = 'whole', yaw = STAGE_VIEW.whole.yaw, wantYaw = yaw, zoom = 1;
  const at = { y: STAGE_VIEW.whole.y, d: STAGE_VIEW.whole.d };

  const fit = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, own = canvas.parentElement?.clientWidth || w, dpr = Math.min(2, globalThis.devicePixelRatio || 1), s = `${w}x${h}x${own}x${dpr}`;
    if (!w || !h || s === size) return;
    size = s; renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    cam.aspect = w / h; half = own / h;
    if (own < w) cam.setViewOffset(w, h, (w - own) / 2, 0, w, h); else cam.clearViewOffset();   // the sqwirl stands in the middle of its own half
    cam.updateProjectionMatrix();
  };
  const face = (name, v) => { const f = sq?.faceMesh, i = f?.morphTargetDictionary?.[name]; if (i !== undefined) f.morphTargetInfluences[i] = v; };
  // the small life of it: breath, tail, ears, and the eyes of the room on your pointer
  function live(dt) {
    if (calm()) return;
    const k = 1 - Math.exp(-dt * 6), breath = Math.sin(t * 2.1);
    look.x += (gaze.x - look.x) * k; look.y += (gaze.y - look.y) * k;
    sq.head.rotation.set(base.head.x + look.y * 0.22, base.head.y + look.x * 0.5, base.head.z + look.x * 0.06 + Math.sin(t * 0.7) * 0.015);
    sq.head.position.y = base.headY + breath * 0.006;
    swish = Math.max(0, swish - dt / 0.9);
    sq.tail.rotation.z = base.tail.z + Math.sin(t * 1.3) * 0.05 + Math.sin(swish * 12) * swish * 0.22;
    sq.tail.rotation.x = base.tail.x + Math.sin(t * 0.9 + 1) * 0.03;
    if (t > flick.at) { flick.at = t + 2.5 + Math.random() * 4; flick.ear = 1; flick.side = Math.random() < 0.5 ? 0 : 1; }
    flick.ear = Math.max(0, flick.ear - dt / 0.28);
    const f = Math.sin(Math.PI * flick.ear);
    face('earL', flick.side !== 1 ? f : 0); face('earR', flick.side !== 0 ? f : 0);
    glad = Math.max(0, glad - dt); face('happy', part !== 'eyes' && glad > 0 ? 1 : 0);   // (never over the eyes you are choosing)
    if (glad > 0 && part !== 'eyes') face('blink', 0);
  }
  function build(l) {
    if (sq) { scene.remove(sq.group); disposeActor(sq.group); }
    sq = createSquirrel(l);
    base = { head: sq.head.rotation.clone(), headY: sq.head.position.y, tail: sq.tail.rotation.clone() };
    sq.group.position.y = -0.25; sq.group.rotation.y = yaw;
    scene.add(sq.group);
  }
  // which part of it is under the pointer, or null
  const ray = new THREE.Raycaster(), spot = new THREE.Vector2(), v3 = new THREE.Vector3();
  function partAt(e) {
    if (!sq) return null;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(spot.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), cam);
    const hit = ray.intersectObject(sq.group, true)[0];
    if (!hit) return null;
    if (hit.object === sq.tail) return 'body';
    if (hit.object !== sq.faceMesh && hit.object !== sq.headMesh) return 'body';
    sq.head.worldToLocal(v3.copy(hit.point));
    return v3.y > EAR_LINE ? 'ears' : 'eyes';
  }
  function frame(now) {
    if (!visible()) { raf = null; return; }
    const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now; t += dt;
    fit();
    const v = STAGE_VIEW[part], k = calm() ? 1 : 1 - Math.exp(-dt * 7);
    at.y += (v.y - at.y) * k; at.d += (v.d * zoom - at.d) * k; yaw += (wantYaw - yaw) * (drag.x !== null ? 1 : k);
    if (sq) {
      hop = Math.max(0, hop - dt / HOP_S);
      const up = calm() ? 0 : Math.sin(Math.PI * (1 - hop)) * (hop > 0 ? 1 : 0);
      sq.group.position.y = -0.25 + up * 0.09;
      sq.group.scale.set(1 - up * 0.03, 1 + up * 0.05, 1 - up * 0.03);
      sq.group.rotation.y = yaw;
      shade.material.opacity = 0.28 - up * 0.1;
      if (t > nextBlink + 0.16) nextBlink = t + 2.2 + Math.random() * 3;
      face('blink', !calm() && t > nextBlink ? 1 : 0);
      live(dt);
    }
    const far = at.d * Math.max(1, 0.86 / half);   // a narrow stage stands further back, so the face is never cut
    cam.position.set(0, at.y + far * 0.1, far); cam.lookAt(0, at.y, 0);
    studio(() => renderer.render(scene, cam));
    raf = requestAnimationFrame(frame);
  }

  // One pointer owns a turn. A finger must first move sideways: an up-and-down swipe is the page's own scroll
  // (the canvas has touch-action: pan-y), and a second finger never takes the turn over.
  const drag = { x: null, id: null, wait: null, far: 0 };
  const tap = (e) => { const p = onPart && partAt(e); if (!p) return; if (p === 'ears') { flick.ear = 1; flick.side = 2; } else if (p === 'body') swish = 1; hop = 1; onPart(p); };
  canvas.style.cursor = 'grab';
  const take = (e) => { drag.x = e.clientX; drag.id = e.pointerId; drag.wait = null; drag.far = 0; wantYaw = yaw; canvas.style.cursor = 'grabbing'; canvas.setPointerCapture(e.pointerId); };
  canvas.addEventListener('pointerdown', (e) => {
    if (drag.x !== null || drag.wait) return;
    if (e.pointerType === 'touch') drag.wait = { id: e.pointerId, x: e.clientX, y: e.clientY }; else take(e);
  });
  canvas.addEventListener('pointermove', (e) => {
    const w = drag.wait;
    if (w && e.pointerId === w.id) {
      const dx = Math.abs(e.clientX - w.x), dy = Math.abs(e.clientY - w.y);
      if (dx > TOUCH_SLOP && dx > dy) take(e); else if (dy > TOUCH_SLOP) drag.wait = null;
    } else if (drag.x !== null && e.pointerId === drag.id) { wantYaw += (e.clientX - drag.x) * 0.012; drag.far += Math.abs(e.clientX - drag.x); drag.x = e.clientX; }
    else if (onPart && e.pointerType === 'mouse') canvas.style.cursor = partAt(e) ? 'pointer' : 'grab';
  });
  const end = (e) => {
    if ((drag.id !== null && e.pointerId !== drag.id) || (drag.wait && e.pointerId !== drag.wait.id)) return;
    if (e.type === 'pointerup' && (drag.wait || drag.far < 5)) tap(e);
    drag.x = null; drag.id = null; drag.wait = null; canvas.style.cursor = 'grab';
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  // It watches the pointer, wherever on the screen that is.
  addEventListener('pointermove', (e) => {
    if (!raf || drag.x !== null) return;
    const r = canvas.getBoundingClientRect(), own = canvas.parentElement?.clientWidth || r.width;
    gaze = { x: Math.max(-1, Math.min(1, (e.clientX - r.left - own / 2) / 420)), y: Math.max(-1, Math.min(1, (e.clientY - r.top - r.height * 0.4) / 360)) };
  }, { passive: true });
  // A wheel zooms only where the page around the stage has nothing to scroll.
  canvas.addEventListener('wheel', (e) => {
    if (!wheelZoom()) return;
    zoom = Math.max(0.6, Math.min(1.8, zoom + Math.sign(e.deltaY) * 0.1));
    e.preventDefault();
  }, { passive: false });

  return {
    setLook(l, cheer = false) {
      const worn = tried && JSON.stringify(l) === tried;   // it is wearing it already: only be glad
      own = l; tried = false;
      if (!worn) build(l);
      if (cheer) { hop = 1; glad = 0.7; }
    },
    tryOn(l) {   // a look to wear while it is pointed at; null puts its own back
      if (!own || (!l && !tried)) return;
      build(l || own); tried = l ? JSON.stringify(l) : false;
    },
    focus(p) { if (!STAGE_VIEW[p] || p === part) return; part = p; zoom = 1; if (p === 'ears') { flick.ear = 1; flick.side = 2; } else if (p === 'body') swish = 1; else if (p === 'eyes') nextBlink = t; wantYaw = STAGE_VIEW[p].yaw; },
    turn(by) { wantYaw += by; },
    start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } },
  };
}
