// YOU, UNDER A PILE OF THEM. Three condors on you were a wall of feathers with a name floating over it. A big creature that
// stands between the lens and your squirrel turns to glass, all of it, for as long as it covers you, and is solid again
// the moment it does not. (Cutting a window in it was tried first: two critics saw broken birds.) A mouse never does it.
//
// ONE PANE, HOWEVER DEEP THE HEAP. Every faded creature lays down its depth first, unseen, and then its colour: only the
// nearest skin of the nearest one is painted, never the feathers behind it or the condor behind that.
//
// Whether it covers you is asked of its real, moving skin: a scatter of its own points, carried by its bones, tested
// against the shape of your body on screen. Two of them in front of you is cover. One point is a feather tip passing.
import * as THREE from 'three';

export const GHOST = { most: 6, solid: 0.34, inS: 0.14, outS: 0.32, hold: 0.25, points: 170, wide: 0.36, low: 0.12, high: 1.15, front: 0.45, reach: 11 };
let pool = [], free = [], veil = null;
const v = new THREE.Vector3(), view = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

// `make` hands out a material like the creatures' own. One hidden body wears it, so its program is built with the zone.
export function init(scene, make, body) {
  pool = Array.from({ length: GHOST.most }, () => { const m = make(); m.transparent = true; m.opacity = 1; m.userData.shared = true; return m; });
  veil = make(); veil.transparent = true; veil.colorWrite = false; veil.userData.shared = true;   // the same program as the colour, so the two depths agree exactly
  free = [...pool];
  if (body) { body.material = pool[0]; body.visible = false; body.castShadow = false; scene.add(body); }
}
const picks = new WeakMap();
function pick(geo) {
  let p = picks.get(geo);
  if (!p) { const n = geo.attributes.position.count, k = Math.min(n, GHOST.points); p = Uint16Array.from({ length: k }, (_, i) => Math.floor((i + 0.5) * n / k)); picks.set(geo, p); }
  return p;
}
export function covers(mesh, feet, lens) {
  view.set(lens.x - feet.x, lens.y - feet.y - 0.6, lens.z - feet.z).normalize(); side.crossVectors(Y, view).normalize(); up.crossVectors(view, side);
  let hits = 0;
  for (const i of pick(mesh.geometry)) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).sub(feet);
    const u = v.dot(up) / Math.max(0.2, up.y), t = v.dot(view) - u * view.y;   // its height on your body, and how far in front of it
    if (t > GHOST.front && u > GHOST.low && u < GHOST.high && Math.abs(v.dot(side)) < GHOST.wide && ++hits > 1) return true;
  }
  return false;
}
let turn = 0;
const worn = new Set();
export function tick(enemies, feet, lens, dt, off = false) {
  turn++;
  let n = 0;
  for (const en of enemies) {
    const e = en.entity, mesh = e?.body; n++;
    if (!mesh?.isSkinnedMesh || !(mesh.geometry.userData.bulk > 0.5 || e.size > 1.5)) continue;
    const g = e.group.position, near = !off && !en.data?.dead && e.group.visible && Math.hypot(g.x - feet.x, g.z - feet.z) < GHOST.reach;
    if (!near && !e.ghost) continue;
    const s = e.ghost || (e.ghost = { k: 0, left: 0, mat: null, own: null });
    s.seen = turn;
    if (near && (turn + n) % 3 === 0 && covers(mesh, feet, lens)) s.left = GHOST.hold;   // asked every third frame, in turns
    s.left -= dt;
    s.k = Math.max(0, Math.min(1, s.k + (s.left > 0 ? dt / GHOST.inS : -dt / GHOST.outS)));
    if (s.k > 0 && !s.mat && free.length && !en._flash) {   // not while it is white from a blow (strike.js): that is not its coat
      s.own = mesh.material; s.mat = free.pop(); worn.add(e); mesh.material = s.mat; mesh.renderOrder = 4;
      s.veil = new THREE.SkinnedMesh(mesh.geometry, veil); s.veil.bind(mesh.skeleton, mesh.bindMatrix); s.veil.boundingSphere = mesh.boundingSphere; s.veil.renderOrder = 3;
      mesh.parent.add(s.veil);
    }
    if (s.mat) s.mat.opacity = 1 - (1 - GHOST.solid) * s.k * s.k * (3 - 2 * s.k);
    if (s.k === 0) drop(e);
  }
  for (const e of worn) if (e.ghost.seen !== turn) drop(e);   // killed, or walked out of sight, with it on
}
// a new zone: whoever wore one is gone with the old
export function clear() { for (const e of worn) drop(e); }
// give the borrowed material back
function drop(e) {
  const s = e?.ghost; if (!s) return;
  if (s.mat) { s.veil.removeFromParent(); e.body.renderOrder = 0; e.body.material = s.own; s.mat.opacity = 1; free.push(s.mat); worn.delete(e); }
  e.ghost = null;
}
export const spare = () => free.length;
