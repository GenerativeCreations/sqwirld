import * as THREE from 'three';
import { buildFires, buildHalo } from './flame.js';
import { tileToWorld, topHeightAt } from '/shared/dungeon.js';

export const LAST_CHAPTER = 25;
export const STAGE = { zone: 'drey', tx: 51, ty: 39 };   // the ending's green (finale.js)
export const CROWN_CHAPTER = 17;   // 'firstDrey': the summit's fire is lit as that chapter closes

/** Where a beacon burns for this player in this zone, or null. Pure, so test/storytalk.mjs can walk it. */
export function beaconFor(zoneId, dungeon, npcs, { chapter = 0, summited = false } = {}) {
  if (zoneId === 'elderwood5' && chapter >= CROWN_CHAPTER && dungeon?.pois?.beacon) {
    const { tx, ty } = dungeon.pois.beacon, w = tileToWorld(tx, ty);
    return { x: w.x, y: topHeightAt(dungeon, tx, ty) + 1.0, z: w.z, h: 5.2 };
  }
  if (zoneId === STAGE.zone && chapter >= LAST_CHAPTER) {   // they kept it in: the fire from the ending is still there afterwards
    const w = tileToWorld(STAGE.tx, STAGE.ty);
    return { x: w.x, y: topHeightAt(dungeon, STAGE.tx, STAGE.ty) + 0.1, z: w.z, h: 1.9, pit: true };
  }
  if (summited || chapter >= CROWN_CHAPTER) for (const n of npcs) if (n.key === 'beacon') return { x: n.x, y: n.y + 1.72, z: n.z, h: 2.6 };
  return null;
}

/** A ring of stones and a stack of split logs, centred on c. */
export function buildPit(c) {
  const g = new THREE.Group(), stone = new THREE.MeshStandardMaterial({ color: 0x7a746a, roughness: 1, flatShading: true }), wood = new THREE.MeshStandardMaterial({ color: 0x5a3d26, roughness: 1 });
  for (let i = 0; i < 11; i++) { const a = i * 0.571, m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 0), stone); m.position.set(c.x + Math.sin(a) * 1.15, c.y + 0.12, c.z + Math.cos(a) * 1.15); m.rotation.set(a, a * 2, 0); m.castShadow = true; g.add(m); }
  for (let i = 0; i < 6; i++) { const a = i * 1.047 + 0.3, m = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.5, 7), wood); m.position.set(c.x + Math.sin(a) * 0.4, c.y + 0.5, c.z + Math.cos(a) * 0.4); m.rotation.set(-Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62); m.castShadow = true; g.add(m); }
  return g;
}

let lit = null, litKey = '';
/** The story fire that is burning now, or null: main.js listens for it. */
export const litFire = () => (lit ? lit.userData.fire : null);
export function clearStoryFires(scene) { if (lit) { scene.remove(lit); lit.children[0].geometry.dispose(); lit = null; } litKey = ''; }
/** Called when a zone is up and on every quest or stats frame. Cheap when nothing has changed. */
export function syncStoryFires(scene, store, chapter) {
  const npcs = []; for (const r of store.npcs.values()) if (r.data.key === 'beacon') npcs.push({ key: 'beacon', x: r.data.x, z: r.data.z, y: r.entity.group.position.y });
  const f = store.dungeon ? beaconFor(store.currentZoneId, store.dungeon, npcs, { chapter: chapter || 0, summited: !!store.me?.summited }) : null;
  const key = f ? [store.currentZoneId, f.x, f.y, f.z].join() : '';
  if (key === litKey) return false;
  clearStoryFires(scene); litKey = key;
  if (!f) return false;
  lit = new THREE.Group(); lit.userData.fire = f;
  // no real light: one more lamp in the scene makes the graphics card rebuild every material it has, which is a second's freeze
  lit.add(buildFires([f, { ...f, x: f.x + f.h * 0.09, h: f.h * 0.72 }, { ...f, x: f.x - f.h * 0.1, z: f.z + 0.1, h: f.h * 0.6 }]), buildHalo(f.x, f.y + f.h * 0.42, f.z, f.h * 3.4));
  if (f.pit) lit.add(buildPit({ x: f.x, y: f.y - 0.1, z: f.z }));
  scene.add(lit);
  return true;
}
