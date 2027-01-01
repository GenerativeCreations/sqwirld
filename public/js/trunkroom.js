// THE INSIDE OF THE GREAT TREE (the Underbough): one hollow of living wood round the whole floor, tall as a church,
// ridged like the bark outside, with knotholes where the day gets in. Only its far side is ever drawn (the faces look
// inward, so the side between you and the lens is not there). Picture only: no wall, floor or height moved.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TILE } from '/shared/dungeon.js';
import { grainPaint } from './worldtree.js';

export const ROOM = { over: 3.5, up: 46, down: 16 };   // how far past the map's edge it stands, how high, how deep
const ridge = (a, y) => 1.1 * Math.sin(a * 11 + y * 0.05) + 0.6 * Math.sin(a * 23 - y * 0.09 + 2) + 0.8 * Math.sin(a * 5 + y * 0.07);

export function buildTrunkroom(d) {
  const group = new THREE.Group(), R = Math.max(d.W, d.H) * TILE / 2 + ROOM.over; group.name = 'trunkroom'; group.position.set(d.W * TILE / 2, 0, d.H * TILE / 2);
  const at = (a, y) => { const r = (R + ridge(a, y)) * (1 - 0.3 * Math.max(0, y / ROOM.up) ** 1.8); return [Math.cos(a) * r, y, Math.sin(a) * r]; };
  // (the seam of the grain is on the side you look in from, where nothing is drawn)
  const A = 132, Y = 16, pos = [], grain = [], idx = [];
  for (let j = 0; j <= Y; j++) for (let i = 0; i <= A; i++) { const a = i / A * Math.PI * 2 + Math.PI / 4, y = -ROOM.down + (ROOM.up + ROOM.down) * j / Y; pos.push(...at(a, y)); grain.push(a * R, y, 1); }
  for (let j = 0; j < Y; j++) for (let i = 0; i < A; i++) { const p = j * (A + 1) + i, q = p + A + 1; idx.push(p, p + 1, q, p + 1, q + 1, q); }   // wound to face inward
  const wood = new THREE.BufferGeometry(); wood.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wood.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); wood.setIndex(idx); wood.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xb57a48, emissive: 0x4a2612, roughness: 0.95, fog: false }); grainPaint(mat, 2.6, false);
  const wall = new THREE.Mesh(wood, mat); wall.name = 'trunkroomWall';
  // knotholes: a ring of pale wood round a disc of daylight
  const rims = [], day = [];
  for (const [deg, y, s] of [[-128, 13, 3.6], [-162, 21, 2], [-96, 22, 2.4], [-60, 12, 2], [176, 10, 1.6], [-30, 20, 3]]) {
    const a = deg * Math.PI / 180, p = at(a, y), face = Math.atan2(-p[0], -p[2]), place = (g) => g.scale(0.8, 1.15, 1).rotateY(face).translate(p[0] * 0.965, y, p[2] * 0.965);
    rims.push(place(new THREE.TorusGeometry(s * 1.12, s * 0.26, 7, 20))); day.push(place(new THREE.CircleGeometry(s * 1.05, 20)));
  }
  const rim = new THREE.Mesh(mergeGeometries(rims), new THREE.MeshStandardMaterial({ color: 0xc98d55, emissive: 0x5a3012, roughness: 0.9, fog: false })), light = new THREE.Mesh(mergeGeometries(day), new THREE.MeshBasicMaterial({ color: 0xfff0c4, fog: false }));
  rim.name = 'trunkroomRims'; light.name = 'trunkroomDay';
  const under = new THREE.Mesh(new THREE.CircleGeometry(R, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2c1a14, fog: false })); under.position.y = 1 - ROOM.down; under.name = 'trunkroomUnder';   // dark wood far below, where the deck has gaps
  group.add(wall, rim, light, under);
  return group;
}
