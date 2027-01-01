// MORE THAN ONE PLATFORM PER TILE (feat/platform-layers, the tree world's P12).
//
// A tile used to hold its ground and at most one platform. shared/decklayers.js adds up to two more
// over the first (decks2), and every system that reads platforms reads them through layersAt. This
// test holds the model, the format, and each reader against the test map
// (test/fixtures/stacked-decks.json, a fixture the live server never builds: three ring decks on the same tiles round one trunk, and two
// bridges crossing at 3 and 6 over a path on the ground), and holds the promise that a zone with no
// stacked platform behaves exactly as before.
//
// Run: node test/platformlayers.mjs
import { register } from 'node:module';
import fs from 'node:fs';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const THREE = await import('../public/vendor/three/three.module.js');
const D = await import('../shared/dungeon.js');
const DL = await import('../shared/decklayers.js');
const LF = await import('../shared/levelformat.js');
const R = await import('../shared/reachability.js');
const HM = await import('../shared/honestmoves.js');
const RE = await import('../server/reach.js');
const world = await import('../public/js/world.js');
const SLW = await import('../public/js/sightline.js');
const { buildStackedDecks, STACK } = await import('../scripts/build-stacked-decks.mjs');

let failed = 0, passed = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (c) passed++; else failed++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

for (const f of fs.readdirSync('shared/levels')) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
const Z = 'm-stacked-decks';
D.registerBakedLevel(Z, JSON.parse(fs.readFileSync('test/fixtures/stacked-decks.json', 'utf8')));   // the loader every level passes
const d = D.generateZone(Z, 1);
const I = (x, y) => y * d.W + x;

console.log('the model: normal form, the gap, the cap');
{
  const t = { W: 4, H: 1, bridges: new Float32Array(4).fill(-1) };
  DL.writeDeckLayers(t, 1, [{ h: 6, s: 2 }, { h: 3, s: 0 }, { h: 9, s: 1 }, { h: 12, s: 0 }]);
  ok(t.bridges[1] === 3 && eq(DL.deckLayersOf(t, 1).map((L) => L.h), [3, 6, 9]), 'any order goes in; the lowest becomes bridges, the rest stack above it, at most three platforms');
  ok(DL.addDeckLayer(t, 1, 7.5) === null && DL.addDeckLayer(t, 2, 4) === 0, 'a platform inside the gap of another is refused; an empty cell takes one');
  ok(DL.addDeckLayer(t, 2, 4 + DL.DECK_LAYER_GAP - 0.01) === null && DL.addDeckLayer(t, 2, 4 + DL.DECK_LAYER_GAP) === 1, `the gap is ${DL.DECK_LAYER_GAP}, exactly`);
  DL.removeDeckLayer(t, 1, 3);
  ok(t.bridges[1] === 6 && eq(DL.deckLayersOf(t, 1).map((L) => L.h), [6, 9]) && DL.deckLayersOf(t, 1)[0].s === 2, 'erasing the lowest promotes the next one to bridges, style and all, never leaving a platform over nothing');
  DL.writeDeckLayers(t, 1, []);
  ok(t.bridges[1] === -1 && DL.deckLayersOf(t, 1).length === 0, 'erasing all leaves the cell with no platform');
  ok(DL.DECK_LAYER_GAP > HM.HONEST.APEX_FULL + D.STEP_MAX || DL.DECK_LAYER_GAP > 1.9 + D.STEP_MAX, 'the gap clears a full jump plus a step (1.9 + 0.75), so nobody comes up through the floor overhead');
}

console.log('the editor: older tools edit the first platform; the normalizer keeps every stack whole');
{
  const LE = await import('../shared/leveledit.js');
  const t = { W: 6, H: 6, tiles: new Uint8Array(36).fill(1), heights: new Float32Array(36), bridges: new Float32Array(36).fill(-1), rooms: [], spawn: { tx: 0, ty: 0 }, exits: [], pois: {}, props: [] };
  DL.writeDeckLayers(t, 8, [{ h: 3 }, { h: 6 }, { h: 9 }]);
  LE.clearDeckRect(t, 2, 1, 2, 1);                    // the eraser without stack: clears bridges[8]
  ok(DL.normalizeDeckStacks(t) === 0 && t.bridges[8] === 6 && eq(DL.deckLayersOf(t, 8).map((L) => L.h), [6, 9]), 'erasing a stacked cell\'s first platform the old way promotes the next one');
  LE.fillDeck(t, 2, 1, 2, 1, 8);                      // the deck tool without stack: bridges[8] = 8, inside the gap of 9
  const lost = DL.normalizeDeckStacks(t);
  ok(lost === 1 && eq(DL.deckLayersOf(t, 8).map((L) => L.h), [8]), 'a first platform drawn inside the gap of one over it keeps what was drawn and drops the clash');
  ok(LE.auditSlopes(d).length === 0, 'the save guard\'s slope audit reads every platform of the test map and finds none stranded');
  const iso = { ...d, bridges: d.bridges.slice(), bridgeStyle: d.bridgeStyle && d.bridgeStyle.slice(), decks2: d.decks2.map((r) => ({ ...r })) };
  DL.buildDeckIndex(iso);
  DL.writeDeckLayers(iso, I(19, 20), [{ h: 6 }, { h: 12 }]);
  ok(LE.auditSlopes(iso).some((c) => c.tx === 19 && c.ty === 20 && c.h === 12), 'an upper platform with nothing within a step beside it is stranded, by height');
}

console.log('the editor: Select and Move take one level of a stack with ⧉ on (feat/stacked-render)');
{
  const LE = await import('../shared/leveledit.js');
  const t = { ...d, bridges: d.bridges.slice(), bridgeStyle: d.bridgeStyle && d.bridgeStyle.slice(), tiles: d.tiles.slice(), decks2: d.decks2.map((r) => ({ ...r })) };
  DL.buildDeckIndex(t);
  const old = LE.selectDeck(t, 21, 23);
  ok(old.length > 20 && old.every((c) => c.h === 3), `without a height, selecting a ring tile grabs the first platform as before (${old.length} cells at 3)`);
  const at6 = LE.selectDeck(t, 21, 23, 0.1, 6.2);
  ok(at6.length > 20 && at6.every((c) => c.h === 6), `with the pick's height, it grabs the level nearest it: the ring at 6 (${at6.length} cells), the span to B joined on (${at6.some((c) => c.ty === 22 && c.tx < 20)})`);
  const ring6 = at6.filter((c) => Math.hypot(c.tx - 23, c.ty - 23) <= 3.5);
  const lost = LE.moveDeck(t, ring6, 0, 12, { stack: true });
  const left = DL.deckLayersOf(t, 23 * t.W + 21).map((L) => L.h), moved = DL.deckLayersOf(t, 35 * t.W + 21).map((L) => L.h);
  ok(eq(left, [3, 9]) && moved.includes(6), `moving that level 12 tiles south leaves the rings at 3 and 9 where they were (${left}) and lays the 6 down there (${moved}; ${lost} refused)`);
  const plain = { W: 6, H: 6, tiles: new Uint8Array(36).fill(1), heights: new Float32Array(36), bridges: new Float32Array(36).fill(-1), rooms: [], spawn: { tx: 0, ty: 0 }, exits: [], pois: {}, props: [] };
  LE.fillDeck(plain, 1, 1, 2, 1, 3); LE.fillDeck(plain, 1, 3, 2, 3, 5);
  LE.moveDeck(plain, LE.selectDeck(plain, 1, 1), 0, 2);
  ok(plain.bridges[3 * 6 + 1] === 3 && !plain.decks2, 'without ⧉, a move still overwrites what is at the target, as it always did');
}

console.log('the format: version 5, the decks2 key, the load-time rail');
{
  const s = LF.serializeDungeon(d);
  ok(s.format === 5 && LF.LEVEL_FORMAT_VERSION === 5, 'LEVEL_FORMAT_VERSION is 5');
  ok(Array.isArray(s.decks2) && s.decks2.length > 40 && s.decks2.every((l) => /^\d+:[\d.]+:\d+$/.test(l)), `stacked platforms ride decks2 as "<i>:<h>:<style>" (${s.decks2.length})`);
  const back = LF.deserializeDungeon(JSON.parse(LF.stringifyLevel(s)));
  ok(LF.stringifyLevel(LF.serializeDungeon(back)) === LF.stringifyLevel(s), 'byte-stable across a round trip');
  const shuffled = { ...s, decks2: s.decks2.slice().reverse() };
  ok(LF.stringifyLevel(LF.serializeDungeon(LF.deserializeDungeon(shuffled))) === LF.stringifyLevel(s), 'the order they were added in does not change the file');
  const i0 = I(21, 23);
  const junk = { ...s, decks2: [...s.decks2, 'x', `${i0}:7:0`, `${I(40, 40)}:5:0`, `${i0}:NaN:0`, `999999:5:0`, `${I(30, 30)}:5:300`] };
  const j = LF.deserializeDungeon(junk);
  ok(eq(j.decks2, back.decks2), 'junk is dropped, never repaired: a malformed line, one inside the gap, one over a cell with no first platform, a non-finite height, one off the grid, a style past a byte');
  ok(!('decks2' in LF.serializeDungeon(D.generateZone('meadow', 1))), 'a zone with no stacked platform writes no decks2 key');
  const old4 = { ...s, format: 4 }; delete old4.decks2;
  ok(!LF.deserializeDungeon(old4).decks2, 'a format:4 file loads with no stacked platform');
}

console.log('collision: layersAt, stepping, landing, the body');
{
  ok(eq(D.layersAt(d, 21, 23), [0, 3, 6, 9]), 'a ring cell offers the ground and three platforms: [0, 3, 6, 9]');
  ok(eq(D.layersAt(d, ...STACK.crossing), [0, 3, 6]), 'the crossing offers the path, bridge A and bridge B: [0, 3, 6]');
  const w = D.tileToWorld(21, 23);
  ok([0, 3, 6, 9].every((h) => D.resolveHeight(d, w.x, w.z, h) === h), 'standing at each height, you stay on that height');
  ok(D.resolveHeight(d, w.x, w.z, 4.5) === 3 && D.resolveHeight(d, w.x, w.z, 6.7) === 6, 'between platforms you resolve onto the one under you (or a step up)');
  ok(D.groundBelow(d, w.x, w.z, 8.9) === 6 && D.groundBelow(d, w.x, w.z, 5.9) === 3 && D.groundBelow(d, w.x, w.z, 2) === 0, 'falling, you land on the first platform under your feet');
  const c = D.tileToWorld(12, 23), e = D.tileToWorld(13, 23);
  ok(D.canMoveTo(d, c.x, c.z, e.x, e.z, 0.45, 6, false) === false && D.canMoveTo(d, c.x, c.z, e.x, e.z, 0.45, 6, true) === true, 'off bridge B onto A: the ledge bumper holds a walker, a jump goes (allowDrop)');
  ok(D.canMoveTo(d, c.x, c.z, e.x, e.z, 0.45, 3, false) === true && D.canMoveTo(d, c.x, c.z, e.x, e.z, 0.45, 0, false) === true, 'along A under B, and along the path under both, a walker walks on');
  // a jump from the ring at 3, at its apex, into the next stacked cell: never onto 6
  const a = D.tileToWorld(25, 24), b2 = D.tileToWorld(25, 25);
  ok(D.resolveHeight(d, b2.x, b2.z, 3 + 1.9) === 3, 'a full jump off the ring at 3 resolves back onto 3 under the ring at 6, never up through it');
  ok(D.bodyFits(d, a.x, a.z, 6) && D.hasEscape(d, a.x, a.z, 6), 'the landing rescue sees a body on the ring at 6 as standing and free to leave');
}

console.log('the save check and the honest moves');
{
  const g = R.checkSaveGate(d, { full: true });
  ok(g.ok && g.walkOnly.ok, 'the walker alone finishes the test map, and so does the ground squirrel');
  ok(g.deck.stackTiles > 40 && g.deck.stackTop === g.deck.stackTiles, `every stacked platform is walked on top (${g.deck.stackTop} of ${g.deck.stackTiles})`);
  const hs = g.states.get('21,23');
  ok(hs && [0, 3, 6, 9].every((h) => hs.has(h)), 'the walker stands on all four layers of one ring cell');
  const t = { ...d, bridges: d.bridges.slice(), bridgeStyle: d.bridgeStyle && d.bridgeStyle.slice(), decks2: d.decks2.map((r) => ({ ...r })) };
  DL.buildDeckIndex(t);
  DL.writeDeckLayers(t, I(19, 20), [{ h: 6 }, { h: 12 }]);   // an island at 12 over the span: nothing leads to it
  const g2 = R.checkZoneReachable(t);
  ok(!g2.ok && g2.failures.some((f) => f.kind === 'deck' && f.label === 'upper decks' && f.tx === 19 && f.ty === 20), 'an upper platform nobody can get onto fails the check by name, at its tile');
  const edges = HM.jumpEdges(d, 25, 25, 3, {});
  ok(edges.length > 0 && edges.every((e) => !(D.layersAt(d, e.tx, e.ty).includes(6) && e.h === 6)), `the save check's simulated jumps from the ring at 3 land on nothing at 6 (${edges.length} landings)`);
  const climbs = HM.climbEdges(d, 21, 23, 0);
  ok([3, 6, 9].some((h) => climbs.some((e) => Math.abs(e.h - h) < 1e-6)), `a climb from under the rings comes out on a ring (${[...new Set(climbs.map((e) => e.h))].join(', ')})`);
}

console.log('climbing: each ring is a platform under the hands, the top ring is the top');
{
  const col = D.climbColumnAt(d, 22, 23);
  ok(col && col.top === 9 && col.mantle && col.mantle.elev === 9, 'the trunk tops out onto the ring at 9');
  const ex = D.climbExitsUp(d, 22, 23, col, D.tileToWorld(21, 23).x, D.tileToWorld(21, 23).z, 0);
  ok(eq(ex.map((e) => e.at), [3, 6, 9]), `climbing from the lawn meets the rings at 3, 6 and then the top at 9 (${ex.map((e) => e.at)})`);
  const ex6 = D.climbExitsUp(d, 22, 23, col, D.tileToWorld(21, 23).x, D.tileToWorld(21, 23).z, 6);
  ok(eq(ex6.map((e) => e.at), [9]), 'climbing on from the ring at 6 meets only the top');
}

console.log('the AI path search: one visited bit per layer on a stacked cell');
{
  // Enemies are ground-anchored. A small map where the only way to a squirrel on a platform at 6 is
  // to walk UNDER it first (the ground of the stacked cells), climb a stair, and come back along the 6
  // over the same cells. With one bit for "the first platform" and one for everything else, the 6
  // reads as the ground already visited and the search gives up: the old two-bit map would say no.
  const W = 10, H = 12;
  const m = { W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), rooms: [], spawn: { tx: 1, ty: 6 }, exits: [], pois: {}, props: [] };
  for (let x = 2; x <= 5; x++) DL.writeDeckLayers(m, 2 * W + x, [{ h: 3 }, { h: 6 }]);
  for (let k = 0; k < 8; k++) DL.writeDeckLayers(m, (2 + k) * W + 6, [{ h: 6 - 0.75 * k }]);
  const at = (x, y, h) => ({ ...D.tileToWorld(x, y), elev: h });
  ok(RE.canEnemyReach(m, at(1, 6, 0), at(3, 2, 6)) === true, 'an enemy on the ground reaches a squirrel on the 6 by walking under it, up the stair and back along the 6');
  ok(RE.canEnemyReach(m, at(1, 6, 0), at(3, 2, 3)) === false, '...and is told the truth about the 3, which no stair reaches');
}

console.log('the renderer: every platform drawn once, each in its own look at any level (feat/stacked-render)');
{
  const scene = new THREE.Scene();
  const dd = { ...d, exits: [] };
  const built = world.buildZoneMeshes(dd, Z, scene);
  const g = built.group || built;
  const SL = world.stackedLayouts(d, DL.allDeckLayers(d).map(([tx, ty, h, s2, L]) => [tx, ty, h, s2, L, 0]), { ROPE: world.ROPE_STYLE, BOUGH: world.BOUGH_STYLE });
  const ringLevels = SL.rings.map((R) => ({ L: R.layer, hs: [...new Set(R.segs.filter(Boolean).map((sg) => sg.h))] }));
  ok(ringLevels.length === 3 && eq(ringLevels.map((r) => r.hs), [[3], [6], [9]]) && SL.rings.every((R) => R.segs.filter(Boolean).length >= 40),
    `the ring tree draws three round walkways, one per level, every wedge at its own height (${JSON.stringify(ringLevels)})`);
  const rc = (L) => SL.rope.cells.get(`12,23,${L}`);
  ok(rc(0) && rc(1) && rc(0).y < 3.01 && rc(0).y > 2 && rc(1).y < 6.01 && rc(1).y > 5, `at the crossing two rope planks, one in each bridge: A at ${rc(0) && rc(0).y.toFixed(2)}, B at ${rc(1) && rc(1).y.toFixed(2)}`);
  const onA = SL.rope.posts.filter((p) => p.ty === 23 && p.tx >= 9 && p.tx <= 19), onB = SL.rope.posts.filter((p) => p.tx === 12 && p.ty !== 23 && p.ty >= 12 && p.ty <= 34);
  ok(onA.length > 0 && onB.length > 0 && onA.every((p) => p.y < 4) && onB.every((p) => p.y > 4.5), `each rope bridge carries its own posts at its own height (${onA.length} on A near 3, ${onB.length} on B near 6)`);
  let slabs = 0, ringDeckBands = new Set(), ropeRailBands = new Set(), stackRails = 0;
  g.traverse((o) => {
    if (o.isInstancedMesh && o.geometry && o.geometry.parameters && o.geometry.parameters.height === 0.4 && o.geometry.parameters.width === D.TILE) slabs += o.count - (o.userData.posts || 0);   // Lane O: posts ride in the slab mesh
    if (o.userData && o.userData.village === 'ringDeck') ringDeckBands.add(o.userData.bandHeight);
    if (o.userData && o.userData.village === 'ropeRail') ropeRailBands.add(o.userData.bandHeight);
    if (o.userData && o.userData.stackRail) stackRails += o.count;
  });
  const total = DL.allDeckLayers(d).length;
  const ringCells = SL.rings.reduce((n, R) => n + R.claimed3.size, 0);
  ok(slabs + ringCells === total, `every platform drawn exactly once: ${slabs} slabs (rope planks among them) and ${ringCells} round-ring cells, of ${total}`);
  // (Lane O: each band's rails ride in its deck mesh, and a stair rail's foot rides with the first storey)
  ok(eq([...ringDeckBands].sort(), [3, 6, 9]), `the round decks sit in the bands of 3, 6 and 9, so the band fade takes the ones over you (${[...ringDeckBands]})`);
  ok(ropeRailBands.has(3) && ropeRailBands.has(6), `the rope rails sit in their own bridges' bands (${[...ropeRailBands]})`);
  ok(stackRails === 0, 'no plank rail is drawn over a round ring or a rope bridge that brings its own');
  // THE FADES WITH A PLAYER UNDER AN UPPER DECK. Standing on the ring at 3 (south-east, the side
  // facing the camera): the rings at 6 and 9 dissolve (the ring fade: over your head, within its
  // reach), the one you stand on stays; and the sightline window opens, because the ring at 6 is
  // between the lens and you.
  const PITCH = Math.asin(28 / 44), YAW = Math.PI / 4;
  const V = new THREE.Vector3(Math.sin(YAW) * Math.cos(PITCH), Math.sin(PITCH), Math.cos(YAW) * Math.cos(PITCH));
  const fadeAt = (tx, ty, h) => {
    for (const f of built.ringFades) { f.mesh.material.opacity = 1; }
    const w = D.tileToWorld(tx, ty);
    for (let k = 0; k < 60; k++) world.updateBoleFade(built, w.x + V.x * 44, w.z + V.z * 44, w.x, w.z, h, h + V.y * 44);
    const by = {}; for (const f of built.ringFades) by[f.h] = Math.min(by[f.h] ?? 1, +f.mesh.material.opacity.toFixed(2));
    return by;
  };
  const on3 = fadeAt(25, 24, 3), on6 = fadeAt(25, 24, 6), on9 = fadeAt(25, 24, 9);
  ok(on3[3] === 1 && on3[6] < 0.5 && on3[9] < 0.5, `on the ring at 3, the rings at 6 and 9 over you dissolve and yours stays (${JSON.stringify(on3)})`);
  ok(on6[3] === 1 && on6[6] === 1 && on6[9] < 0.5, `on the ring at 6, only the ring at 9 dissolves (${JSON.stringify(on6)})`);
  ok(Object.values(on9).every((v) => v === 1), `on the ring at 9 nothing over you, nothing dissolves (${JSON.stringify(on9)})`);
  const w = D.tileToWorld(25, 24);
  ok(SLW.sightBlocked(built.sight, w.x, 3, w.z, V.x, V.y, V.z) > 0, 'on the ring at 3 the ring at 6 is between the lens and you, so the sightline window opens');
  const plain = D.generateZone('meadow', 1);
  const pb = world.buildZoneMeshes({ ...plain, exits: [] }, 'meadow', new THREE.Scene());
  let pr = 0; (pb.group || pb).traverse((o) => { if (o.userData && o.userData.stackRail) pr++; });
  ok(pr === 0, 'a zone with no stacked platform draws no stack rail');
}

console.log('nothing else moves');
{
  const stacked = [], idx = [];
  for (const id of Object.keys(D.ZONE_DEFS)) {
    let z; try { z = D.generateZone(id, 810502026); } catch { continue; }
    if (z.decks2) stacked.push(id);
    if (DL.deckIndex(z)) idx.push(id);
  }
  ok(stacked.join() === 'drey,oakheart,elderwood5' && idx.join() === 'drey,oakheart,elderwood5', `only the Drey, the Great Oak's inside and the Sunthrone carry stacked platforms or builds an index (stacked: ${stacked.join(', ') || 'none'}; indexed: ${idx.join(', ') || 'none'})`);
  const z = D.generateZone('drey', 810502026);
  let same = true, extra = 0;
  for (let ty = 0; ty < z.H && same; ty++) for (let tx = 0; tx < z.W && same; tx++) {
    const L = D.layersAt(z, tx, ty), B = D.brickBasesAt(z, tx, ty);
    const g = D.hasFloorGeometry(z, tx, ty) || D.bridgeAt(z, tx, ty) >= 0;
    const more = DL.deckLayersOf(z, ty * z.W + tx).filter((l) => l.layer > 0).length; // over the first platform
    if (more) extra++;
    if (L.length > 2 + more || B.length > 2 + more || (!g && L.length)) same = false;
  }
  ok(same && extra > 0, `on the Drey a tile offers its ground and one platform, plus only the stacked layers it holds (${extra} cells stack)`);
  ok(!fs.readdirSync('shared/levels').some((f) => f.startsWith(Z)) && fs.readFileSync('test/fixtures/stacked-decks.json', 'utf8') === LF.stringifyLevel({ id: Z, gen: 'custom', name: 'Stacked Decks', ...LF.serializeDungeon(buildStackedDecks()) }), 'the test fixture is exactly what scripts/build-stacked-decks.mjs builds, and no committed level is it');
}

console.log(failed ? `\nPLATFORM LAYERS FAIL (${failed} failed, ${passed} passed)` : `\nPLATFORM LAYERS PASS (${passed})`);
process.exit(failed ? 1 : 0);
