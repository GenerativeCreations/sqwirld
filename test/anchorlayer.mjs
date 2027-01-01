// A CHEST IN A NEST SPAWNS IN THE NEST (tree world v2, step 5; tree-world F32; editor-e2e P11).
//
// A spawn anchor kept only a tile, and the server put every anchored chest and node on that tile's
// GROUND height: the chest a creator put in the nest at the top of the tree spawned on the forest
// floor under it, drawn there and openable only from there. An anchor now carries `elev`, the layer
// it was placed on (shared/leveledit.js addSpawn / moveSpawn, sparse: absent on the ground, so every
// shipped anchor is byte-identical), the server spawns it on that layer (server/zones.js), a node up a
// tree regrows up the tree, the client draws both on their layer (public/js/state.js anchorY), and the
// save check reaches a layered anchor only when it reaches its layer (shared/reachability.js).
//
// Run: node test/anchorlayer.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-anchorlayer-'));
let T = 1_700_000_000_000;
Date.now = () => T;

const D = await import('../shared/dungeon.js');
const E = await import('../shared/leveledit.js');
const R = await import('../shared/reachability.js');
const { serializeDungeon, deserializeDungeon } = await import('../shared/levelformat.js');

let passed = 0;
let failed = 0;
const check = (cond, label) => { if (cond) passed++; else { failed++; console.log(`  ✗ FAIL: ${label}`); } };

// The meadow's own size, so the fixture can stand in for it on the real server. A 2 by 2 nest at 12
// on (30..31, 30..31) over open lawn, a limb at 11 on (34, 30), a plank at 3 over a hole at (20, 20).
const N = D.MEADOW_SIZE;
const I = (x, y) => y * N + x;
function grove() {
  const d = {
    W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1),
    spawn: { tx: 10, ty: 10 }, exits: [], pois: {}, rooms: [], props: [],
  };
  for (let y = 30; y <= 31; y++) for (let x = 30; x <= 31; x++) d.bridges[I(x, y)] = 12;
  d.bridges[I(34, 30)] = 11; d.bridges[I(35, 30)] = 11;
  d.tiles[I(20, 20)] = 0; d.bridges[I(20, 20)] = 3;
  return d;
}

// ---------------------------------------------------------------------------------------------
console.log('1. the anchor keeps the layer it was placed on, and only when it is not the ground');
{
  const d = grove();
  const nest = E.addSpawn(d, { kind: 'chest', tx: 30, ty: 30, elev: 12.02 });   // the pick hit the nest's top
  const under = E.addSpawn(d, { kind: 'chest', tx: 31, ty: 31, elev: 0.01 });   // the pick hit the lawn under it
  const plain = E.addSpawn(d, { kind: 'node', type: 'berrybush', tx: 5, ty: 5 }); // no height at all (an old call)
  const plank = E.addSpawn(d, { kind: 'chest', tx: 20, ty: 20, elev: 3 });
  check(E.findSpawn(d, nest).elev === 12, 'placed on the nest: elev 12');
  check(!('elev' in E.findSpawn(d, under)) && !('elev' in E.findSpawn(d, plain)), 'placed on the ground (or with no height): no elev key at all, byte-identical to before');
  check(E.findSpawn(d, plank).elev === 3, 'on a plank over a hole (no ground at all): its layer, 3');
  E.moveSpawn(d, nest, 34, 30);
  check(E.findSpawn(d, nest).elev === 11, 'dragged from the nest onto the next limb: it stays up, on the limb (11)');
  E.moveSpawn(d, nest, 40, 40);
  check(!('elev' in E.findSpawn(d, nest)), 'dragged out over open lawn: down to the ground, and the key goes');
  E.moveSpawn(d, nest, 30, 31, 12);
  check(E.findSpawn(d, nest).elev === 12, 'dropped where the aim hit the nest: back in the nest');
  const rt = deserializeDungeon(JSON.parse(JSON.stringify(serializeDungeon(d))));
  check(JSON.stringify(rt.pois.spawns) === JSON.stringify(d.pois.spawns), 'the layer round-trips the level format');
  const fh = D.generateZone('firsthollow', 1);
  check((fh.pois.spawns || []).length > 0 && fh.pois.spawns.every((s) => !('elev' in s)), 'the shipped anchors (the First Hollow\'s) carry no elev: nothing shipped moves');
}

// ---------------------------------------------------------------------------------------------
console.log('2. the server spawns it there, it opens from there, and a node regrows there');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const zonesMod = await import('../server/zones.js');
const game = await import('../server/game.js');
const prof = await import('../server/professions.js');
persistence.load();
{
  const d = grove();
  E.addSpawn(d, { kind: 'chest', tx: 30, ty: 30, elev: 12 });
  E.addSpawn(d, { kind: 'node', type: 'berrybush', tx: 31, ty: 30, elev: 12 });
  E.addSpawn(d, { kind: 'node', type: 'berrybush', tx: 8, ty: 8 });
  D.registerBakedLevel('meadow', serializeDungeon(d));
  zonesMod.buildZones(4242);
  const zone = S.zones.get('meadow');
  const nestW = D.tileToWorld(30, 30);
  const chest = zone.chests.find((c) => Math.abs(c.x - nestW.x) < 0.01 && Math.abs(c.z - nestW.z) < 0.01);
  check(!!chest && chest.elev === 12, `the anchored chest spawns IN the nest (elev ${chest && chest.elev})`);
  check(zonesMod.publicChest(chest).elev === 12, 'and tells the client so');
  const nodeW = D.tileToWorld(31, 30);
  const node = zone.nodes.find((n) => Math.abs(n.x - nodeW.x) < 0.01 && Math.abs(n.z - nodeW.z) < 0.01);
  check(!!node && node.elev === 12 && node.home && node.home.elev === 12, 'the anchored berry bush grows in the nest, and is pinned there');
  check(prof.publicNode(node).elev === 12, 'its frame carries the layer (an additive field)');
  const ground = zone.nodes.find((n) => n !== node && Math.abs(n.x - D.tileToWorld(8, 8).x) < 0.01);
  check(!!ground && !('elev' in prof.publicNode(ground)), 'a ground node\'s frame is unchanged (no elev key)');

  class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send() {} close() {} }
  const auth = await persistence.authenticate('NestRobber', 'nestrobber9', { fur: 2 });
  const P = game.makeRuntimePlayer(auth.char);
  S.players.set(P.id, P);
  S.sockets.set(P.id, new FakeSock());
  game.joinWorld(P);
  const standAt = (x, z, elev) => { if (P.zone !== 'meadow') { P.portalLockUntil = 0; game.placeInZone(P, 'meadow'); } Object.assign(P, { x, z, elev, dead: false }); };
  standAt(nestW.x + 0.5, nestW.z, 0);
  game.openChest(P, chest.id);
  check(chest.active, 'from the lawn UNDER the nest it does not open (it is twelve units up)');
  standAt(nestW.x + 0.5, nestW.z, 12);
  game.openChest(P, chest.id);
  check(!chest.active, 'from IN the nest it opens');
  // The bush regrows where it was, in the nest, not on a random patch of lawn.
  node.active = false; node.respawnAt = T - 1;
  game.tick();
  check(node.active && node.elev === 12 && Math.abs(node.x - nodeW.x) < 0.01, `picked and regrown, the bush is back in the nest (elev ${node.elev})`);
  D.clearBakedLevels();
}

// ---------------------------------------------------------------------------------------------
console.log('3. the client draws it on its layer, and on the ground exactly as before');
{
  const st = await import('../public/js/state.js');
  const d = grove();
  st.store.dungeon = d;
  const nw = D.tileToWorld(30, 30), lw = D.tileToWorld(40, 40);
  check(st.anchorY(nw.x, nw.z, 12) === 12, 'a chest the server put in the nest is drawn in the nest');
  check(st.anchorY(nw.x, nw.z, 0) === st.entityY(nw.x, nw.z) && st.anchorY(lw.x, lw.z, 0) === st.entityY(lw.x, lw.z), 'one on the ground (under the nest or in the open) is drawn where it always was');
  check(st.anchorY(nw.x, nw.z, undefined) === st.entityY(nw.x, nw.z), 'and one with no layer at all, too');
  const ent = fs.readFileSync(new URL('../public/js/entities.js', import.meta.url), 'utf8');
  check(/mesh\.position\.set\(c\.x, anchorY\(c\.x, c\.z, c\.elev\), c\.z\);/.test(ent) && /mesh\.position\.set\(n\.x, anchorY\(n\.x, n\.z, n\.elev\), n\.z\);/.test(ent),
    'spawnChest and spawnNode draw through anchorY');
}

// ---------------------------------------------------------------------------------------------
console.log('4. the save check reaches a layered anchor only when it reaches the layer');
{
  // The nest is climb-only: a bark column west of it climbs to 12, with a limb at 6 on the way so
  // the climb fits a level-1 bar (the ground to 6, a rest, then 6 to 12).
  const d = grove();
  d.tileType = new Uint8Array(N * N);
  d.tileTypes = [{ id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true, climbTop: 12 }];
  d.tileType[I(29, 30)] = 1;
  d.bridges[I(29, 31)] = 6; d.bridges[I(29, 32)] = 5.5;
  // remove the plank and the far limb: only the nest matters here
  d.tiles[I(20, 20)] = 1; d.bridges[I(20, 20)] = -1; d.bridges[I(34, 30)] = -1; d.bridges[I(35, 30)] = -1;
  E.addSpawn(d, { kind: 'chest', tx: 30, ty: 30, elev: 12 });
  const walk = R.checkZoneReachable(d);
  const ground = R.checkZoneReachable(d, { moves: 'ground' });
  const chestFail = (r) => r.failures.some((f) => f.label && f.label.startsWith('spawns'));
  check(chestFail(walk), 'on foot alone the chest in the nest is NOT reached, though the lawn under it is (the old fuzzy check said it was)');
  check(!chestFail(ground), `climbing, it is (${ground.failures.map((f) => f.kind + ':' + f.label).join(', ') || 'no failures'})`);
}

console.log(failed ? `\nANCHORLAYER FAIL (${failed} failed, ${passed} passed)` : `\nANCHORLAYER PASS (${passed})`);
process.exit(failed ? 1 : 0);
