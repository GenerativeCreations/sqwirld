// THE RIDES: the zip line and the slide (feat/zip-slide). Holds the path model both sides read
// (shared/rides.js), the server's verb (on, the tick, the end, the drop, one rider a line, the slide's
// gap, letting go on a death, a placement or a disconnect), the client's prediction (the same function
// of time the server ticks), the Drey's placement (both ends reachable, the top at its layer), that a
// ride is never a way UP in the save check, that neither adds a walkable surface (a glide passes
// through), and the drawing (one mesh a ride, built from the path).
//
// Run: node test/rides.mjs
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-rides-'));
let T = 1_700_000_000_000;
Date.now = () => T;

const THREE = await import('../public/vendor/three/three.module.js');
const D = await import('../shared/dungeon.js');
const R = await import('../shared/rides.js');
const RE = await import('../shared/reachability.js');
const world = await import('../public/js/world.js');

let passed = 0, failed = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (c) passed++; else failed++; };
const r2 = (v) => Math.round(v * 100) / 100;

for (const f of fs.readdirSync('shared/levels')) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
const drey = D.generateZone('drey', 810502026);
const zipR = R.rideById(drey, 'canopyZip'), slideR = R.rideById(drey, 'climbSlide');

console.log('the path model (shared/rides.js)');
{
  ok(zipR && zipR.kind === 'zip' && r2(zipR.top.y) === 18 && r2(zipR.end.y) === 0, `the zip line runs from the Canopy Ring at 18 to the lawn at 0 (${zipR && r2(zipR.len)} u)`);
  ok(slideR && slideR.kind === 'slide' && r2(slideR.top.y) === 14 && r2(slideR.end.y) === 0, `the slide runs from the Climbing Tree's lookout at 14 to the lawn (${slideR && r2(slideR.len)} u)`);
  ok(zipR.duration > 2.5 && zipR.duration < 5 && slideR.duration > 3 && slideR.duration < 6, `a fun, readable ride: ${r2(zipR.duration)} s down the line, ${r2(slideR.duration)} s down the chute`);
  let mono = true, prevS = -1, prevY = Infinity;
  for (let t = 0; t <= zipR.duration + 0.5; t += 0.05) { const st = R.rideAt(zipR, t); if (st.s < prevS - 1e-9 || st.y > prevY + 1e-6) mono = false; prevS = st.s; prevY = st.y; }
  ok(mono, 'down the line the rider only ever goes forward and down');
  const mid = R.rideAt(zipR, zipR.duration / 2), c = R.cableAt(zipR, (mid.x - zipR.cable.A.x) / (zipR.cable.B.x - zipR.cable.A.x));
  ok(Math.abs(mid.y + R.RIDE.HANG - c.y) < 0.2, `the rider hangs HANG (${R.RIDE.HANG}) under the cable it is drawn on (${r2(c.y - mid.y)} at the middle)`);
  const lin = zipR.top.y + (zipR.end.y - zipR.top.y) * 0.5, sag = R.cableAt(zipR, 0.5).y - R.RIDE.HANG;
  ok(sag < lin - 1, `the cable sags at its middle (${r2(lin - sag)} under the straight line)`);
  ok(R.rideAt(zipR, 99).done && R.rideAt(slideR, 99).done && !R.rideAt(zipR, 0.5).done, 'a ride is done at its end and not before');
  ok(R.canBoard(zipR, zipR.top.x + 1, zipR.top.z, 18) && !R.canBoard(zipR, zipR.top.x, zipR.top.z, 12) && !R.canBoard(zipR, zipR.top.x + 4, zipR.top.z, 18), 'you get on only at the top, on its layer (not from the deck under it, not from across the ring)');
}

console.log('the save check: a ride is never a way up, and neither adds a surface');
{
  const g = RE.checkSaveGate(drey, { full: true });
  ok(g.ok, 'the Drey passes the climb-aware save check with both rides');
  const top = D.worldToTile(zipR.top.x, zipR.top.z), stop = D.worldToTile(slideR.top.x, slideR.top.z);
  ok(RE.reachedLayerNear(drey, g.states, top.tx, top.ty, 18) && RE.reachedLayerNear(drey, g.states, stop.tx, stop.ty, 14), 'both tops are reached by the ways UP (stairs, ladders, climbs) at their own layer');
  const bare = D.generateZone('drey', 810502026);
  delete bare.pois.zipLines; delete bare.pois.slides;
  const g2 = RE.checkSaveGate(bare, { full: true });
  const keys = (x) => [...x.states].map(([k, hs]) => k + ':' + [...hs].sort().join('/')).sort().join('|');
  ok(keys(g) === keys(g2), 'with the rides or without them, the save check reaches exactly the same places (they are never edges)');
  let same = true;
  for (let ty = 0; ty < drey.H && same; ty++) for (let tx = 0; tx < drey.W && same; tx++) if (JSON.stringify(D.layersAt(drey, tx, ty)) !== JSON.stringify(D.layersAt(bare, tx, ty))) same = false;
  ok(same, 'the cable and the chute add no walkable layer anywhere: a glide or a fall passes them, nothing catches on them');
}

console.log('the routes: clear of every other tree\'s crown and of every deck under the line');
{
  const decor = await import('../public/js/decor.js');
  const crowns = [];
  for (const r of decor.extractDecor(drey, 'drey')) {
    const who = `${r.type}@${r.cx ?? r.tx},${r.cy ?? r.ty}`;
    if (r.type === 'ringTree') for (const c of decor.ringTreeCrowns(r)) crowns.push({ ...c, who });
    if (r.type === 'canopyTree') for (const c of decor.canopyTreeLeaves(r)) crowns.push({ ...c, who });
  }
  // a ride starts INSIDE its own tree's crown (the Canopy Ring is in the Great Oak's leaves, the lookout in the Climbing Tree's)
  const own = { canopyZip: 'none', climbSlide: 'none' };
  const nearest = (id, pts) => { let w = { v: Infinity }; for (const p of pts) for (const c of crowns) { if (c.who === own[id]) continue; const v = ((p.x - c.x) ** 2 + (p.z - c.z) ** 2) / (c.r * c.r) + ((p.y - c.y) ** 2) / (c.ry * c.ry); if (v < w.v) w = { v, who: c.who }; } return w; };
  const cable = []; for (let k = 0; k <= 60; k++) cable.push(R.cableAt(zipR, k / 60));
  const body = (r) => { const o = []; for (let t = 0; t <= r.duration; t += 0.05) { const st = R.rideAt(r, t); o.push(st, { ...st, y: st.y + 1.2 }); } return o; };
  const wz = nearest('canopyZip', [...cable, ...body(zipR)]), ws = nearest('climbSlide', body(slideR));
  ok(wz.v > 1.2, `the cable and the hanging squirrel pass clear of every other tree's crown (nearest: ${wz.who}, ${r2(wz.v)} of its radius squared)`);
  ok(ws.v > 1.2, `the slide's rider passes clear of every other tree's crown (nearest: ${ws.who}, ${r2(ws.v)})`);
  const deckHit = (r) => { for (let t = 0; t <= r.duration; t += 0.02) { const st = R.rideAt(r, t); if (st.s < 1.5 || st.s > r.len - 2) continue; const tt = D.worldToTile(st.x, st.z); for (const h of D.layersAt(drey, tt.tx, tt.ty)) if (st.y < h + 0.1 && st.y + 1.3 > h - 0.45) return `${tt.tx},${tt.ty}@${h}`; } return null; };
  ok(!deckHit(zipR) && !deckHit(slideR), `no rider passes through a deck, a span or a stair on the way down (${deckHit(zipR) || deckHit(slideR) || 'none'})`);
}

console.log('the drawing: one mesh a ride, from the path the rider follows');
{
  const meshes = world.buildRideMeshes(drey);
  const zm = meshes.find((m) => m.userData.village === 'zipLine'), sm = meshes.find((m) => m.userData.village === 'slideChute');
  ok(meshes.length === 2 && zm && sm, 'the zip line is one mesh (cable, posts, handle) and the slide one mesh (trough, rims, legs)');
  const tris = meshes.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0);
  ok(tris < 3000, `cheap: ${tris} triangles for both`);
  sm.geometry.computeBoundingBox();
  const bb = sm.geometry.boundingBox;
  ok(bb.max.y > 14 && bb.max.y < 15 && bb.min.y < 0.5, `the chute spans its path's heights (${r2(bb.min.y)} to ${r2(bb.max.y)})`);
  const built = world.buildZoneMeshes({ ...drey, exits: [] }, 'drey', new THREE.Scene());
  let n = 0; (built.group || built).traverse((o) => { if (o.userData && (o.userData.village === 'zipLine' || o.userData.village === 'slideChute')) n++; });
  ok(n === 2, 'the Drey draws both');
}

console.log('the server: on, the tick, off');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
persistence.load();
buildZones(810502026);
class FakeSock { constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; } send(m) { this.msgs.push(JSON.parse(m)); } close() {} }
async function player(name) {
  const auth = await persistence.authenticate(name, name.toLowerCase() + '99', { fur: 1 });
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p); S.sockets.set(p.id, sock);
  game.joinWorld(p);
  if (p.zone !== 'drey') { p.portalLockUntil = 0; game.placeInZone(p, 'drey'); }
  return { p, sock };
}
const A = await player('RideAlpha'), B = await player('RideBravo');
const zone = S.zones.get('drey');
zone.enemies.length = 0; zone.delayed.length = 0;
const atTop = (p, r) => Object.assign(p, { x: r.top.x, z: r.top.z, elev: r.top.y, dead: false, climbing: false, gliding: false, ride: null, airborneUntil: 0, stamina: 100, hp: p.maxHp, editing: true });
const tick = () => { T += 100; game.tick(); };
const evs = (s, from) => s.msgs.slice(from).filter((m) => m.t === 'ev' && m.k === 'ride');
{
  const zr = R.rideById(zone.dungeon, 'canopyZip');
  atTop(A.p, zr);
  const m0 = A.sock.msgs.length;
  game.handleRide(A.p, 'on', 'canopyZip');
  ok(A.p.ride && A.p.ride.id === 'canopyZip' && evs(A.sock, m0).some((e) => e.on === 1 && e.id === A.p.id && e.kind === 'zip'), 'F at the top gets you on, and the zone hears it ({ev,k:ride,on:1})');
  // the tick moves the body exactly where the shared function says (what the client predicts)
  let worst = 0;
  for (let k = 0; k < 10; k++) { tick(); const st = R.rideAt(zr, (T - A.p.ride.at) / 1000); worst = Math.max(worst, Math.hypot(A.p.x - st.x, A.p.z - st.z), Math.abs(A.p.elev - st.y)); }
  ok(worst < 1e-6, 'each tick puts the rider exactly on rideAt(ride, seconds since getting on): the prediction is the same function');
  const before = { x: A.p.x, z: A.p.z, elev: A.p.elev };
  game.handleMove(A.p, [before.x + 30, before.z + 30, 0, 1, 0, 0]);
  ok(A.p.x === before.x && A.p.z === before.z, 'a move frame mid-ride is ignored (the server owns the body, as on a wall)');
  game.handleJump(A.p, 0, 0, 0);
  ok(A.p.ride && !(A.p.airborneUntil > T), 'a raw jump mid-ride is ignored (Jump is the drop message)');
  // B grabs while A is on: refused, with a toast naming A
  atTop(B.p, zr);
  const b0 = B.sock.msgs.length;
  game.handleRide(B.p, 'on', 'canopyZip');
  ok(!B.p.ride && B.sock.msgs.slice(b0).some((m) => m.t === 'toast' && m.msg.includes(A.p.char.name)), 'one rider a line: a second grab is refused, and the toast says who is on it');
  for (let k = 0; k < 60 && A.p.ride; k++) tick();
  const end = D.worldToTile(A.p.x, A.p.z);
  ok(!A.p.ride && A.p.elev === 0 && `${end.tx},${end.ty}` === '60,78', `at the bottom you are let off on the arrival lawn (${end.tx},${end.ty}@${A.p.elev})`);
  ok(A.p.hp === A.p.maxHp, 'no fall at the end of the line');
  game.handleRide(B.p, 'on', 'canopyZip');
  ok(B.p.ride, 'and the line is free again for the next squirrel');
  // B drops partway
  for (let k = 0; k < 12; k++) tick();
  const h = B.p.elev;
  const b1 = B.sock.msgs.length;
  game.handleRide(B.p, 'drop');
  ok(!B.p.ride && B.p.elev === h && B.p.airborneUntil > T && evs(B.sock, b1).some((e) => e.on === 0 && e.how === 'drop'), `Jump lets go partway: held where it was (${r2(h)}) in an airborne window, for the client's fall and landing`);
  game.handleFell(B.p, h - 0, 0);
  ok(B.p.elev === 0 && B.p.hp < B.p.maxHp, `the landing is the ordinary one, with the ordinary fall damage (${B.p.maxHp - B.p.hp} for ${r2(h)} u)`);
  ok(!zone.rideRiders.get('canopyZip'), 'a drop frees the line');
}
{
  const sr = R.rideById(zone.dungeon, 'climbSlide');
  atTop(A.p, sr); atTop(B.p, sr);
  game.handleRide(A.p, 'on', 'climbSlide');
  game.handleRide(B.p, 'on', 'climbSlide');
  ok(A.p.ride && !B.p.ride, `the slide takes one squirrel at a time down its first ${R.RIDE.SLIDE_GAP_S} s`);
  tick(); tick(); tick(); tick(); tick(); tick(); tick(); tick(); tick(); tick();
  game.handleRide(B.p, 'on', 'climbSlide');
  ok(B.p.ride, 'then the next can go (a slide is a toy, not a line you hang from)');
  game.handleRide(A.p, 'drop');
  ok(A.p.ride, 'Jump does nothing on a slide: you cannot stop partway');
  for (let k = 0; k < 80 && (A.p.ride || B.p.ride); k++) tick();
  const e = D.worldToTile(A.p.x, A.p.z);
  ok(!A.p.ride && A.p.elev === 0 && `${e.tx},${e.ty}` === '83,69' && A.p.hp === A.p.maxHp, `off the bottom of the slide on the lawn (${e.tx},${e.ty}), no fall damage`);
}
{
  const zr = R.rideById(zone.dungeon, 'canopyZip');
  atTop(A.p, zr);
  game.handleRide(A.p, 'on', 'canopyZip');
  tick(); tick();
  game.placeInZone(A.p, 'meadow');
  ok(!A.p.ride && !zone.rideRiders.get('canopyZip'), 'any placement (a door, a teleport) lets go and frees the line');
  game.placeInZone(A.p, 'drey');
  atTop(A.p, zr);
  game.handleRide(A.p, 'on', 'canopyZip');
  tick();
  game.leaveWorld(A.p);
  ok(!zone.rideRiders.get('canopyZip'), 'so does a disconnect');
  atTop(B.p, zr);
  game.handleRide(B.p, 'on', 'canopyZip'); tick();
  B.p.hp = 1; B.p.editing = false; B.p.spawnShieldUntil = 0;
  game.damagePlayer(B.p, 500, null);
  ok(B.p.dead && !B.p.ride && !zone.rideRiders.get('canopyZip'), 'and so does a death');
  Object.assign(B.p, { dead: false, ride: null });
  atTop(B.p, zr);
  B.p.x += 5;
  game.handleRide(B.p, 'on', 'canopyZip');
  ok(!B.p.ride, 'a grab from away from the handle is refused');
  atTop(B.p, zr); B.p.climbing = true;
  game.handleRide(B.p, 'on', 'canopyZip');
  ok(!B.p.ride, 'and from a wall');
  B.p.climbing = false;
  game.handleRide(B.p, 'on', 'nonesuch');
  ok(!B.p.ride, 'and on a ride that does not exist');
}

console.log(failed ? `\nRIDES FAIL (${failed} failed, ${passed} passed)` : `\nRIDES PASS (${passed})`);
process.exit(failed ? 1 : 0);
