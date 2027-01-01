#!/usr/bin/env node
// THE STACKED DECKS: the test map for more than one platform per tile (feat/platform-layers, P12).
//
// Writes test/fixtures/stacked-decks.json, an editor-style custom map (gen 'custom'). It is a TEST
// FIXTURE, kept out of shared/levels so the live server never builds it; test/platformlayers.mjs loads
// it through the loader every level passes (registerBakedLevel), and scripts/stacked-decks-scenarios.mjs
// installs it on the harness's own server the way the editor's New map does. (Before: the server
// builds it at boot like any committed map, and nothing links to it). Built in code rather than by
// hand so the layout is readable and re-runnable; every platform goes in through writeDeckLayers,
// the same writer the editor uses, so the file is in the format's normal form by construction.
//
// What it holds, round one great trunk at (23, 23):
//   - THREE ROUND RING DECKS on the same tiles round the trunk, at 3, 6 and 9 (a ring-tree record
//     draws them round). The 3 is each cell's first platform (bridges); 6 and 9 are stacked (decks2).
//   - The trunk itself is climbable bark to 9: a climber comes out onto each ring as it passes
//     (each is a limb under its hands), latches again, and tops out onto the ring at 9.
//   - WAYS UP ON FOOT: a stair from the lawn to the ring at 3 (east); a switchback from 3 to 6
//     (north: up one file of treads, back along the next at 6); another from 6 to 9 (south).
//   - TWO ROPE BRIDGES THAT CROSS AT DIFFERENT HEIGHTS OVER A THIRD PATH: bridge A at 3 runs west from
//     the ring at 3 to a landing with a stair down; bridge B at 6 runs north to south along x = 12,
//     reached from the ring at 6 by a short plank span at 6 (along y = 22); and a trodden path runs along the ground
//     under B. At (12, 23) three walkways stand in one tile: the path at 0, A at 3, B at 6.
//
//   node scripts/build-stacked-decks.mjs        # writes the file
//   node scripts/build-stacked-decks.mjs --check  # exits 1 if the file is not what this builds
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeDungeon, stringifyLevel } from '../shared/levelformat.js';
import { writeDeckLayers, deckLayersOf } from '../shared/decklayers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test/fixtures/stacked-decks.json');
export const STACK = { W: 48, H: 48, cx: 23, cy: 23, rings: [3, 6, 9], crossing: [12, 23], ring: { bark: 1.5, deck: 3.5 } };
const ROPE = 4;   // public/js/world.js ROPE_STYLE: a rope bridge's planks, rails and sag

export function buildStackedDecks() {
  const { W, H, cx, cy } = STACK;
  const N = W * H;
  const d = {
    W, H,
    tiles: new Uint8Array(N).fill(1),
    heights: new Float32Array(N),
    bridges: new Float32Array(N).fill(-1),
    bridgeStyle: new Uint8Array(N),
    floorStyle: new Uint8Array(N),
    tileType: new Uint8Array(N),
    tileTypes: [{ id: 1, key: 'bark', label: '🌳 Great trunk bark, climbs to 9', walkable: false, heightDelta: 0, materialId: 0, hex: 0x4a3520, climbable: true, climbTop: 9 }],
    rooms: [],
    spawn: { tx: 36, ty: 38 },
    exits: [],
    pois: {},
    props: [],
  };
  const I = (x, y) => y * W + x;
  const add = (x, y, h, s = 0) => {
    const i = I(x, y);
    const cur = deckLayersOf(d, i);
    const kept = writeDeckLayers(d, i, [...cur, { h, s }]);
    if (!kept.some((L) => Math.abs(L.h - h) < 1e-6)) throw new Error(`platform ${h} at ${x},${y} refused beside ${cur.map((L) => L.h)}`);
  };
  // the lawn: grass everywhere, a trodden path under bridge B
  d.floorStyle.fill(1);
  for (let y = 4; y <= 44; y++) d.floorStyle[I(12, y)] = 2;
  // the trunk: 3 x 3 bark
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) d.tileType[I(x, y)] = 1;
  // the three rings on the same cells: a round walkway between radius 1.5 and 3.5 tiles, drawn round
  // by the ring-tree record below (pois.ringTrees), at 3, 6 and 9
  for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) {
    const r = Math.hypot(x - cx, y - cy);
    if (r <= STACK.ring.bark || r > STACK.ring.deck + 1e-6) continue;
    for (const h of STACK.rings) add(x, y, h);
  }
  d.pois.ringTrees = [{ cx, cy, core: 1.0, bark: STACK.ring.bark, deck: STACK.ring.deck, top: 14, name: 'The Stacked Oak' }];
  // east stair, lawn to the ring at 3: treads at 2.5 down to 0.5 going east
  for (let k = 0; k < 5; k++) add(cx + 4 + k, cy, 2.5 - 0.5 * k);
  // north switchback, 3 to 6: up x = 23 going north (3.5 ... 6), back south along x = 22 at 6
  for (let k = 0; k < 6; k++) add(cx, cy - 4 - k, 3.5 + 0.5 * k);
  for (let y = cy - 9; y <= cy - 4; y++) add(cx - 1, y, 6);
  // south switchback, 6 to 9: up x = 23 going south (6.5 ... 9), back north along x = 24 at 9
  for (let k = 0; k < 6; k++) add(cx, cy + 4 + k, 6.5 + 0.5 * k);
  for (let y = cy + 4; y <= cy + 9; y++) add(cx + 1, y, 9);
  // bridge A at 3, a ROPE bridge west from the ring along y = 23 to a landing, and a stair down from it
  for (let x = cx - 4; x >= 9; x--) add(x, cy, 3, ROPE);
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = 6; x <= 8; x++) add(x, y, 3);
  for (let k = 0; k < 5; k++) add(7, cy + 2 + k, 2.5 - 0.5 * k);
  // bridge B at 6, a ROPE bridge north to south along x = 12, crossing over A, a lookout at each end
  for (let y = 12; y <= 34; y++) add(12, y, 6, ROPE);
  for (let y = 9; y <= 11; y++) for (let x = 11; x <= 13; x++) add(x, y, 6);
  for (let y = 35; y <= 37; y++) for (let x = 11; x <= 13; x++) add(x, y, 6);
  // the span from the ring at 6 to bridge B, along y = 22 (plank)
  for (let x = 13; x <= cx - 4; x++) add(x, cy - 1, 6);
  // a few things to find up high
  d.props.push({ id: 'sd-lantern-9', kind: 'lantern', tx: cx + 2, ty: cy - 2, rot: 0, scale: 1, elev: 9 });
  d.props.push({ id: 'sd-nest-b', kind: 'twignest', tx: 12, ty: 10, rot: 0, scale: 1, elev: 6 });
  return d;
}

const doc = { id: 'm-stacked-decks', gen: 'custom', name: 'Stacked Decks', ...serializeDungeon(buildStackedDecks()) };
const text = stringifyLevel(doc);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const ok = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === text;
    console.log(ok ? 'stacked-decks.json is current' : 'stacked-decks.json differs from what this builds');
    process.exit(ok ? 0 : 1);
  }
  fs.writeFileSync(OUT, text);
  console.log(`wrote ${path.relative(ROOT, OUT)} (${text.length} bytes, ${doc.decks2 ? doc.decks2.length : 0} stacked platforms)`);
}
