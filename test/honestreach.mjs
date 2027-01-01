// THE SAVE GATE THAT CLIMBS, JUMPS AND GLIDES (tree world v2, step 2; tree-world F20; editor-e2e P4).
//
// shared/reachability.js gained two move sets beside the walker: 'ground' (the walker plus a ground
// squirrel's honest climbs and jumps, now the SAVE GATE) and 'tree' (plus the glide, reported only).
// The edges live in shared/honestmoves.js. This file proves, in order:
//
//   1. THE NUMBERS are the engine's own: every constant honestmoves restates is pinned to the file
//      that owns it (server/game.js, public/js/main.js), so a retune cannot leave the check behind.
//   2. WHAT THE GATE NOW ALLOWS, on hand-built fixtures, each beside what the walker said: a limb
//      reached only by climbing, the stamina ceiling on a climb, gaps by hop and by leap and the gap
//      that is too far, a deck overhead you jump up onto and the one that is too high, and a glide
//      that only a tree squirrel makes.
//   3. WHAT IT STILL REFUSES (the sequence-break safety the walker gave): a walled room, a raised
//      plateau with no way up, a door behind either, a deck a full jump cannot reach. No verb moves
//      through a wall, and no portal is an edge.
//   4. HONEST, NOT GENEROUS: every jump and glide edge the fixtures produce is replayed, message for
//      message, into the REAL server (handleJump, handleMove, handleGlide, handleFell on a fake
//      clock), which must end the body on the same tile and layer the check claimed. And every
//      climb edge is climbed on the real server (latch, ticks, mantle).
//   5. EVERY SHIPPED ZONE AND COMMITTED LEVEL still passes the walker exactly as before, passes the
//      ground pass too, and the ground pass reaches a superset of what the walker does. The fast
//      path (walker first) gives the same verdict as the full honest walk.
//
// Run: node test/honestreach.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-honestreach-'));
let T = 1_700_000_000_000;
Date.now = () => T;

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const D = await import('../shared/dungeon.js');
const L = await import('../shared/locomotion.js');
const HM = await import('../shared/honestmoves.js');
const R = await import('../shared/reachability.js');
const { deserializeDungeon } = await import('../shared/levelformat.js');

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}
const ROOT = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8');

// ---------------------------------------------------------------------------------------------
console.log('1. the numbers the honest moves are built from are the engine\'s own');
{
  const main = read('public/js/main.js');
  const server = read('server/game.js');
  const loot = read('server/loot.js');
  const has = (src, re) => re.test(src);
  check(has(main, /const BASE_SPEED = 7;/) && HM.HONEST.WALK === 7, 'WALK 7 = main.js BASE_SPEED');
  check(has(server, /const CLIMB_SPEED = 3\.2;/) && HM.HONEST.CLIMB_SPEED === 3.2, 'CLIMB_SPEED 3.2 = server/game.js');
  check(has(server, /const CLIMB_DRAIN = 10;/) && HM.HONEST.CLIMB_DRAIN === 10, 'CLIMB_DRAIN 10 = server/game.js');
  check(has(loot, /const newMaxStamina = 100 \+ 4 \* \(p\.char\.level - 1\);/) && HM.HONEST.STAMINA_L1 === 100, 'a level-1 bar is 100 (server/loot.js recompute)');
  check(has(main, /const GLIDE_DRIFT = 7\.0;/) && HM.HONEST.GLIDE_DRIFT === 7.0, 'GLIDE_DRIFT 7 = main.js');
  check(has(main, /const GLIDE_SINK_BASE = 1\.4;/) && HM.HONEST.GLIDE_SINK === 1.4, 'GLIDE_SINK_BASE 1.4 = main.js (the neutral pitch)');
  check(has(main, /store\.me\.jumpVel <= 0\.5 && meStamina > 0/) && HM.HONEST.GLIDE_ENTRY_VEL === 0.5, 'the wings open at jumpVel <= 0.5 (main.js)');
  check(has(main, /airSurface\(store\.dungeon, store\.me\.x, store\.me\.z, Math\.max\(foot \+ 0\.25, prevFoot\), airOver \?\? store\.me\.y\)/) && HM.HONEST.LAND_SWEEP === 0.25, 'the landing test sweeps 0.25 over the feet (main.js)');
  check(has(main, /const v = Math\.max\(leapSpeed\(0\), lastRunSpeed\);/), 'a leap launches at max(a walk, the run it came off) (main.js), restated off a walk');
  check(has(main, /const step = runSpeed \* \(inLeap \? \(store\.me\.hop \? 0 : LEAP_AIR_STEER\) : 1\) \* dt;/), 'the air steer is the run speed, LEAP_AIR_STEER of it on a leap (main.js)');
  check(has(main, /me\.jumpVel = JUMP_V;/) && has(main, /me\.jumpVel \+= HOLD_V \* dc;/) && L.ARC_JUMP_V === 5.4 && L.ARC_CHARGE_BOOST === 0.30, 'a jump leaves at JUMP_V and a hold brings it to the top a launch at JUMP_V * (1 + boost) has (main.js; leapcheck.mjs measures the two)');
  // fix/climbing: the server's climb tick IS shared/climbpath.js climbAdvance, and its ways off are
  // climbLipExit and climbSideStep; climbEdges (through climbReach) steps the same functions tick by tick.
  check(has(server, /const r = climbAdvance\(d, trunk, climbStateOf\(p\), dir, dt, CLIMB_SPEED, p\.climbRound \? ROUND_SPEED : undefined\);/)
    && has(server, /return climbLipExit\(d, climbTrunkAt\(d, p\.climbCol\.tx, p\.climbCol\.ty, p\.zone\), climbStateOf\(p\)\);/)
    && has(server, /return climbSideStep\(d, climbStateOf\(p\), climbTrunkAt\(d, p\.climbCol\.tx, p\.climbCol\.ty, p\.zone\)\);/)
    && has(read('shared/climbpath.js'), /const r = climbAdvance\(d, trunk, cur, 'up', tickDt, speed\);/),
    'the server\'s climb moves and leaves by the functions climbEdges steps (climbAdvance, climbLipExit, climbSideStep), tick for tick');
  check(has(server, /const TICK_MS = 100;/) && HM.HONEST.TICK === 0.1, 'a climb is stepped and billed a server tick (100 ms) at a time');
  check(HM.MARGIN.CLIMB_BUDGET === 85 && HM.MARGIN.LIP_SLACK === 0.5 && HM.MARGIN.DT === 1 / 30, 'the margins are the documented ones: 85 of 100 stamina a climb, half a unit of take-off slack, 30 fps');
  check(R.SAVE_GATE_MOVES === 'ground', 'the save gate is the ground squirrel\'s pass, never the glide');
}

// ---------------------------------------------------------------------------------------------
// FIXTURES: a 40 by 40 lawn with a bark type, each case built on it.
const N = 40;
const I = (x, y) => y * N + x;
const BARK = { id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true };
function lawn() {
  return {
    W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1),
    spawn: { tx: 3, ty: 20 }, exits: [], pois: {}, rooms: [], props: [],
    tileType: new Uint8Array(N * N), tileTypes: [{ ...BARK }],
  };
}
const deck = (d, x0, x1, y0, y1, h) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) d.bridges[I(x, y)] = h; };
const stair = (d, x0, y, n, rise) => { for (let k = 0; k < n; k++) d.bridges[I(x0 + k, y)] = rise * (k + 1); };
const bark = (d, x0, x1, y0, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) d.tileType[I(x, y)] = 1; };
const at = (res, tx, ty, h) => [...(res.states.get(`${tx},${ty}`) || [])].some((v) => Math.abs(v - h) < 0.02);
const verdicts = (d) => ({ walk: R.checkZoneReachable(d), ground: R.checkZoneReachable(d, { moves: 'ground' }), tree: R.checkZoneReachable(d, { moves: 'tree' }) });

// The cases, kept for the replay in part 4: [name, dungeon].
const CASES = [];

console.log('2. what the gate now allows, each beside the walker');
// (a) A limb at 6 off a 2 by 2 trunk, reached only by climbing the bark from the ground under it.
{
  const d = lawn();
  bark(d, 9, 10, 19, 20);
  deck(d, 11, 15, 20, 20, 6);
  const v = verdicts(d);
  check(!v.walk.ok && v.ground.ok && v.tree.ok, `a climb-only limb: the walker refuses it (${v.walk.failures.map((f) => f.kind).join(',')}), the ground squirrel saves it`);
  check(v.ground.byVerb.climb > 0 && v.ground.via.get(`11,20,${D.layerKey(6)}`) === 'climb', 'and it was the CLIMB that opened the limb');
  check(v.ground.walkOnly && v.ground.walkOnly.ok === false && v.ground.walkOnly.pct <= v.ground.pct, `the walk-only report rides alongside (on foot ${v.ground.walkOnly.pct}%, honest ${v.ground.pct}%)`);
  CASES.push(['climb-only limb', d]);
}
// (a2) Limbs a climb passes (step 4): one under the climber's own tile (taken on the way up) and one
// beside its hands (stepped onto with a jump), on a trunk that climbs on to a crown at 9.
{
  const d = lawn();
  bark(d, 9, 11, 19, 21);
  d.tileTypes[0] = { ...BARK, climbTop: 9 };
  deck(d, 10, 10, 22, 23, 4);                  // under the south face's middle column: an own-tile limb
  d.bridges[I(12, 22)] = 6; d.bridges[I(13, 23)] = 6; // diagonal to the south-east column: a side limb
  deck(d, 12, 13, 20, 20, 9);                  // the crown, off the east face
  const v = verdicts(d);
  check(!v.walk.ok && v.ground.ok, 'a trunk with a limb under the climber, a limb beside its hands and a crown: all three saved by climbing');
  CASES.push(['limbs on the way', d]);
}
// (a3) fix/climbing — ONLY BY GOING ROUND. A 2 by 2 trunk standing in the south edge of a pond, its
// only foothold the lawn to its south; a plank at 2 hangs over the water off its NORTH face. A walker
// cannot cross the water, no jump crosses it either, and the old climb (straight up the column you
// grabbed, off by that column's own neighbours) never stood beside the plank. A climber now goes
// round the trunk at the plank's height and steps onto it from the north face, inside a level-1 bar.
{
  const d = lawn();
  d.tileTypes[0] = { ...BARK, climbTop: 9 };
  d.tileTypes.push({ id: 2, key: 'water', label: 'Water', walkable: false, heightDelta: 0, materialId: 0, hex: 0x2f6f9f });
  for (let y = 13; y <= 20; y++) for (let x = 15; x <= 24; x++) d.tileType[I(x, y)] = 2;   // the pond
  bark(d, 19, 20, 19, 20);                                                                  // the trunk on its south shore
  deck(d, 18, 21, 17, 18, 2);                                                               // the plank off the north face
  const v = verdicts(d);
  check(!v.walk.ok && v.ground.ok, `a plank only a climber going ROUND the trunk reaches: the walker refuses it (${v.walk.failures.map((f) => f.kind).join(',')}), the ground squirrel saves it`);
  check([...v.ground.via].some(([k, verb]) => verb === 'climb' && k.endsWith(`,${D.layerKey(2)}`) && Number(k.split(',')[1]) <= 18), 'and it was the CLIMB that opened it');
  const south = [[19, 21], [20, 21]];
  const onto = south.flatMap(([tx, ty]) => HM.climbEdges(d, tx, ty, 0)).filter((e) => Math.abs(e.h - 2) < 0.02);
  check(onto.length > 0 && onto.every((e) => e.round && e.plan.round > 0), `every climb edge onto it goes round the trunk first (${onto.length}: ${onto.map((e) => `${e.plan.round} ticks round, ${e.cost} stamina`).join('; ')})`);
  // PROVEN-FAIL: v44's rule, straight up the grabbed column and off by that column's neighbours, offered nothing up there.
  const old = south.flatMap(([tx, ty]) => { const col = D.climbColumnAt(d, tx, ty - 1); const c = D.tileToWorld(tx, ty); return D.climbExitsUp(d, tx, ty - 1, col, c.x, c.z, 0); });
  check(!old.some((e) => Math.abs(e.elev - 2) < 0.02), 'PROVEN-FAIL: the old climb rule (no way round) offered no exit onto the plank from any foothold');
  CASES.push(['only by going round', d]);
}
// (b) The stamina ceiling: 85 of a 100 bar is 27.2 u of bark. A limb at 27 is climbable from the
// ground, one at 28 is not (the bar would run dry and slide you down).
for (const [H, ok] of [[27, true], [28, false]]) {
  const d = lawn();
  bark(d, 9, 10, 19, 20);
  deck(d, 11, 15, 20, 20, H);
  d.tileTypes[0] = { ...BARK, climbTop: H };
  const v = verdicts(d);
  check(v.ground.ok === ok, `a ${H} u climb in one go is ${ok ? 'within' : 'beyond'} the stamina budget (ground ${v.ground.ok})`);
}
// (c) Gaps between two decks at 3, lip to lip: a 2-tile gap is a hop, 4 a half leap, 5 a full leap,
// 6 is too far for anyone without wings. Deck A is walked up to by a 0.5 stair.
for (const [gap, ok, verb] of [[2, true, 'hop'], [3, true, 'half leap'], [4, true, 'half leap'], [5, true, 'full leap'], [6, false, 'nobody']]) {
  const d = lawn();
  stair(d, 4, 20, 6, 0.5);
  deck(d, 10, 14, 18, 22, 3);
  deck(d, 15 + gap, 19 + gap, 18, 22, 3);
  const v = verdicts(d);
  check(!v.walk.ok && v.ground.ok === ok, `a ${gap}-tile gap at 3: ${ok ? 'jumped' : 'refused'} (${verb}; ground ${v.ground.ok})`);
  if (gap === 2 || gap === 5) CASES.push([`${gap}-tile gap`, d]);
}
// (d) A walk-under limb overhead: 1.5 is a full jump's reach (apex 1.9), 2.0 is not.
for (const [H, ok] of [[1.0, true], [1.5, true], [2.0, false]]) {
  const d = lawn();
  deck(d, 10, 12, 18, 22, H);
  const v = verdicts(d);
  check(!v.walk.ok && v.ground.ok === ok, `a deck ${H} u over the lawn: ${ok ? 'jumped up onto' : 'out of reach'} (ground ${v.ground.ok})`);
  if (H === 1.5) CASES.push(['jump-up 1.5', d]);
}
// (e) A glide: a perch at 9 up a 0.75 stair, a landing pad at 2 eleven tiles out over the lawn with
// its own way down. Only the tree pass reaches it from the perch; the ground pass reports it.
{
  const d = lawn();
  stair(d, 3, 25, 12, 0.75);                   // 0.75 .. 9.0 along y = 25, x = 3..14
  deck(d, 15, 17, 23, 27, 9);                  // the perch
  deck(d, 29, 31, 23, 27, 2);                  // the pad
  // The pad also needs its underside reached and its top reached: only the glide reaches its top.
  const v = verdicts(d);
  check(!v.ground.ok && v.tree.ok && v.tree.byVerb.glide > 0, `a pad only a glide reaches: the ground pass refuses it, the tree pass reaches it (tree glide ${v.tree.byVerb.glide})`);
  CASES.push(['glide pad', d]);
}

// ---------------------------------------------------------------------------------------------
console.log('3. what it still refuses: no verb goes through a wall, up a cliff or through a door');
{
  // A walled room (a ring of wall tiles) with a door inside: no pass gets in.
  const d = lawn();
  for (let x = 20; x <= 26; x++) { d.tiles[I(x, 15)] = 0; d.tiles[I(x, 21)] = 0; }
  for (let y = 15; y <= 21; y++) { d.tiles[I(20, y)] = 0; d.tiles[I(26, y)] = 0; }
  d.exits.push({ tx: 23, ty: 18, to: 'drey', label: 'the locked way', flagGate: 'tutorialDone' });
  const v = verdicts(d);
  check(!v.walk.ok && !v.ground.ok && !v.tree.ok, 'a door inside a walled room stays unreachable under every pass');
  check([v.ground, v.tree].every((r) => !r.seenTiles[I(23, 18)]), 'not one honest state lands inside the walls');
}
{
  const d = lawn();
  for (let y = 15; y <= 25; y++) for (let x = 20; x <= 30; x++) d.heights[I(x, y)] = 1.2;
  d.exits.push({ tx: 25, ty: 20, to: 'drey', label: 'up top' });
  check(verdicts(d).ground.byVerb.jump > 0 && verdicts(d).ground.ok, 'a terrace 1.2 u up is jumped onto: the feet clear it');
  for (let y = 15; y <= 25; y++) for (let x = 20; x <= 30; x++) d.heights[I(x, y)] = 3;
  const v = verdicts(d);
  check(!v.ground.ok && !v.tree.ok && !v.ground.seenTiles[I(25, 20)], 'a 3 u cliff with nothing to climb stays unreachable, door and all');
  // …and painted bark on its face makes it a climb, which is exactly what bark is for.
  bark(d, 19, 19, 20, 20);
  const v2 = verdicts(d);
  check(v2.ground.ok && v2.ground.byVerb.climb > 0, 'paint one bark cell on the cliff and the ground squirrel climbs it');
}
{
  // Portals are never edges: a door to another zone is a place, not a way across this one.
  const d = lawn();
  d.exits.push({ tx: 5, ty: 20, to: 'drey', label: 'out' });
  const before = R.checkZoneReachable(d, { moves: 'tree' });
  check(before.ok && before.byVerb.glide === 0 && before.byVerb.jump === 0, 'an open lawn with a door: nothing honest is even needed, and the door adds no edge');
}

// ---------------------------------------------------------------------------------------------
console.log('4. honest, not generous: the real server makes every jump, glide and climb the check claims');
persistence.load();
buildZones(4242);
class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send() {} close() {} }
const auth = await persistence.authenticate('HonestReach', 'honestreach9', { fur: 3 });
const P = game.makeRuntimePlayer(auth.char);
S.players.set(P.id, P);
S.sockets.set(P.id, new FakeSock());
game.joinWorld(P);
P.char.unlocks = [...(P.char.unlocks || []), 'treeform']; // the glide replays need wings; nothing else reads it
const ZONE = 'meadow';
const zone = S.zones.get(ZONE);
zone.enemies.length = 0;
zone.delayed.length = 0;
function standAt(x, z, elev) {
  if (P.zone !== ZONE) { P.portalLockUntil = 0; game.placeInZone(P, ZONE); }
  Object.assign(P, {
    x, z, elev, dead: false, climbing: false, climbCol: null, gliding: false, glideAnchorAt: 0, glideCeil: 0,
    airborneUntil: 0, leapUntil: 0, leapSpeed: 0, lastJumpAt: 0, sprinting: false, jumpArc: null, moveLag: 0,
    stamina: P.maxStamina, lastMoveAt: T, hp: P.maxHp,
  });
}
function replay(trace, lat = 40) {
  const t0 = T;
  for (const { t, msg } of trace) {
    T = Math.max(T, t0 + Math.round(t * 1000) + lat);
    if (msg.t === 'jump' && msg.more !== undefined) game.handleJumpHold(P, msg.more);
    else if (msg.t === 'jump') game.handleJump(P, msg.charge, msg.dx, msg.dz);
    else if (msg.t === 'm') game.handleMove(P, msg.d);
    else if (msg.t === 'glide') game.handleGlide(P, msg.on, msg.y);
    else if (msg.t === 'fell') game.handleFell(P, msg.drop, msg.y);
  }
  T += 1000;
}
let jumpReplays = 0, jumpAgree = 0, glideReplays = 0, glideAgree = 0, climbReplays = 0, climbAgree = 0, climbRound = 0;
const firstBad = [];
for (const [name, d] of CASES) {
  zone.dungeon = d;
  const res = R.checkZoneReachable(d, { moves: 'tree' });
  for (const [k, hs] of res.states) {
    const [tx, ty] = k.split(',').map(Number);
    for (const h of hs) {
      // Only the edges that opened something are the ones a creator leans on; replay all of those.
      const known = (x, y, hh) => res.via.get(`${x},${y},${D.layerKey(hh)}`) === 'walk';
      for (const e of [...HM.jumpEdges(d, tx, ty, h, { known }), ...HM.glideEdges(d, tx, ty, h, { known })]) {
        const len = Math.hypot(e.dir[0], e.dir[1]) || 1;
        const prof = e.jump === 'up' ? { id: 'up', charge: 1, leap: false, still: true } : HM.JUMPS.find((j) => j.id === e.jump);
        const trace = [];
        const sim = HM.simulateLaunch(d, e.from.x, e.from.z, h, e.dir[0] / len, e.dir[1] / len, prof, { glide: e.kind === 'glide', trace, releaseAt: e.releaseAt });
        const simTile = sim.land && D.worldToTile(sim.land.x, sim.land.z);
        const simOk = !!sim.land && simTile.tx === e.tx && simTile.ty === e.ty && Math.abs(sim.land.y - e.h) < 1e-6;
        standAt(e.from.x, e.from.z, h);
        replay(trace);
        const st = D.worldToTile(P.x, P.z);
        const ok = simOk && st.tx === e.tx && st.ty === e.ty && Math.abs(P.elev - e.h) < 0.021;
        if (e.kind === 'glide') { glideReplays++; if (ok) glideAgree++; } else { jumpReplays++; if (ok) jumpAgree++; }
        if (!ok && firstBad.length < 4) firstBad.push(`${name}: ${e.kind} ${e.jump} from ${tx},${ty}@${h} dir ${e.dir} claimed ${e.tx},${e.ty}@${e.h}; the replayed client ${simOk ? 'agreed' : `landed ${simTile && `${simTile.tx},${simTile.ty}`}@${sim.land && sim.land.y}`}; the server ended ${st.tx},${st.ty}@${P.elev}`);
      }
      for (const e of HM.climbEdges(d, tx, ty, h)) {
        if (res.via.get(`${e.tx},${e.ty},${D.layerKey(e.h)}`) !== 'climb') continue;
        const c = D.tileToWorld(tx, ty);
        const col = D.tileToWorld(e.col.tx, e.col.ty);
        standAt(c.x, c.z, h);
        P.rot = Math.atan2(col.x - c.x, col.z - c.z);
        // fix/climbing: play the edge's own plan on the real server: up for its ticks, round the trunk
        // for its ticks, then off the way it said (jump at a lip or a branch, or the pull that pushing
        // onto a platform started by itself), and let the pull-up play out.
        game.handleClimb(P, 'on');
        if (e.plan.up) { game.handleClimb(P, 'up'); for (let i = 0; i < e.plan.up; i++) { T += 50; game.tick(); } game.handleClimb(P, 'stop'); }
        if (e.plan.round) { game.handleClimb(P, e.plan.side > 0 ? 'left' : 'right'); for (let i = 0; i < e.plan.round; i++) { T += 50; game.tick(); } game.handleClimb(P, 'stop'); }
        if (e.plan.then === 'jump') game.handleClimb(P, 'jump');
        for (let i = 0; i < 40 && P.climbing; i++) { T += 50; game.tick(); }
        const st = D.worldToTile(P.x, P.z);
        climbReplays++;
        if (e.round) climbRound++;
        if (!P.climbing && st.tx === e.tx && st.ty === e.ty && Math.abs(P.elev - e.h) < 0.021) climbAgree++;
        else if (firstBad.length < 4) firstBad.push(`${name}: climb from ${tx},${ty}@${h} (${JSON.stringify(e.plan)}) claimed ${e.tx},${e.ty}@${e.h}; the server ${P.climbing ? 'is still climbing' : `landed on ${st.tx},${st.ty}@${P.elev}`}`);
      }
    }
  }
}
check(jumpReplays > 5 && jumpAgree === jumpReplays, `every jump edge that opened a place lands on the real server where the check said (${jumpAgree}/${jumpReplays})`);
check(glideReplays > 0 && glideAgree === glideReplays, `every glide edge too (${glideAgree}/${glideReplays})`);
check(climbReplays > 0 && climbAgree === climbReplays, `every climb edge is climbed, gone round and pulled up on the real server, landing where the check said (${climbAgree}/${climbReplays}, ${climbRound} of them round the trunk)`);
console.log(`    replays: jump ${jumpAgree}/${jumpReplays}, glide ${glideAgree}/${glideReplays}, climb ${climbAgree}/${climbReplays}`);
for (const b of firstBad) console.log('    ' + b);

// ---------------------------------------------------------------------------------------------
console.log('5. every shipped zone and committed level: the walker exactly as before, the ground pass too');
{
  const levelsDir = new URL('shared/levels/', ROOT);
  const files = fs.readdirSync(levelsDir).filter((f) => f.endsWith('.json') && f !== 'index.json');
  const subjects = [];
  for (const id of Object.keys(D.ZONE_DEFS)) subjects.push([id, D.generateZone(id, S.worldSeed)]);
  for (const f of files) {
    const id = f.replace(/\.json$/, '');
    if (D.ZONE_DEFS[id]) continue; // already above (generateZone serves the committed bake)
    subjects.push([f, deserializeDungeon(JSON.parse(fs.readFileSync(new URL(f, levelsDir), 'utf8')))]);
  }
  let zonesOk = 0, supersets = 0, fastAgrees = 0;
  for (const [id, d] of subjects) {
    const w = R.checkZoneReachable(d);
    const g = R.checkZoneReachable(d, { moves: 'ground' });
    let sup = true;
    for (let i = 0; i < w.seenTiles.length; i++) if (w.seenTiles[i] && !g.seenTiles[i]) sup = false;
    if (sup) supersets++;
    const editorMap = !D.ZONE_DEFS[id.replace(/\.json$/, '')];
    // feat/trees-into-crown: a shipped zone may now carry places only a climb reaches (a crown tree's
    // boughs), the climb-aware CI gate in test/flows.js. The walker must still reach every door and
    // marker; only its deck, ramp and floor-share clauses may fall short, and the ground pass must not.
    const walkerKeeps = w.failures.filter((f) => f.kind !== 'deck' && f.kind !== 'ramp' && f.kind !== 'floor').length === 0;
    if ((walkerKeeps || editorMap) && g.ok) zonesOk++;
    else console.log(`    ${id}: walker ${w.ok} ground ${g.ok} ${g.failures.map((f) => f.kind + ':' + f.label).join(',')}`);
    if (R.checkSaveGate(d).ok === g.ok) fastAgrees++;
  }
  check(zonesOk === subjects.length, `every shipped zone passes the ground pass with every door and marker still on the walker's map; every committed editor map passes the ground pass (${zonesOk}/${subjects.length})`);
  check(supersets === subjects.length, `the ground pass reaches every tile the walker does, in all ${subjects.length}`);
  check(fastAgrees === subjects.length, 'the save gate\'s fast path (walker first) gives the full honest verdict in every one');
  const fh = R.checkZoneReachable(D.generateZone('firsthollow', S.worldSeed), { moves: 'ground' });
  check(fh.ok && fh.byVerb.climb >= 1, 'the tutorial passes both; the ground pass also reaches its climb-only perch, by the climb it teaches');
}

console.log(failed ? `\nHONESTREACH FAIL (${failed} failed, ${passed} passed)` : `\nHONESTREACH PASS (${passed})`);
process.exit(failed ? 1 : 0);
