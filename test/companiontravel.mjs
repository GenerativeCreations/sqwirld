// W-D (#43 follow-through): a hired sqwarrior must survive EVERY zone-travel path its owner
// takes — portal/door, return-home scroll, the Greater scroll's temp return portal, periscope,
// Depths entry / hatch descent / surface exit, a fall-through, death-respawn and the editor's
// zone picker — arriving beside the owner in the DESTINATION (for the Depths: in the owner's own
// INSTANCE, never the shared landing), at the same tier and the same HP FRACTION. Never two of
// them, never one stranded in a zone the owner has left, and logout still ends it.
//
// Run: node test/companiontravel.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-comptravel-'));
process.env.DEPTHS_SHARD_CAP = '1'; // force parallel shards so "joins the OWNER's instance" is testable

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const { addItem, recompute } = await import('../server/loot.js');
const {
  companionOf, companionsPayload, companionSnapshot, dismissCompanion, tickCompanions, _allCompanions,
} = await import('../server/companions.js');
const { cullDepths } = await import('../server/depths.js');

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) { passed++; } else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  last(type) { const a = this.got(type); return a[a.length - 1]; }
  clear() { this.msgs = []; }
  close() {}
}

async function spawnPlayer(name, pass = 'hunter2') {
  const auth = await persistence.authenticate(name, pass, { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  return { p, sock };
}

// Hire at the Captain (proximity + layer are enforced by handleHire).
function hire(p, tier = 'veteran') {
  game.placeInZone(p, 'drey');
  const cap = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  p.x = cap.x; p.z = cap.z; p.elev = cap.elev;
  p.char.acorns = 5000;
  game.handleHire(p, tier);
  return companionOf(p);
}

// How many companions this owner has alive ANYWHERE — including one stranded in a zone the owner
// has left (or in a reaped depths shard), which no zone payload would ever show.
function liveCount(ownerId) {
  return _allCompanions().filter((c) => c.ownerId === ownerId).length;
}
// The companion as the WIRE sees it: how many zones list it in their payload / snapshot.
function payloadZones(id) {
  return [...S.zones.keys()].filter((zid) => companionsPayload({ id: zid }).some((c) => c.id === id));
}
function snapshotZones(id) {
  return [...S.zones.keys()].filter((zid) => companionSnapshot({ id: zid }).some((c) => c[0] === id));
}
function giveScroll(p, base) {
  addItem(p.char, { b: base, q: 1 });
  return p.char.inv.findIndex((it) => it && it.b === base);
}
function unlock(p) { p.portalLockUntil = 0; p.consumableCdAt = 0; }

buildZones();

// ---------------------------------------------------------------------------
console.log('W-D: a companion follows its owner through every travel path');
{
  const { p: OW } = await spawnPlayer('TravelLord');
  OW.char.level = 5;
  recompute(OW);
  const c = hire(OW, 'veteran');
  check(!!c, 'hired a veteran sqwarrior');

  // Wound it: the HP FRACTION (not flat hp, not a free heal) is what must survive travel.
  c.hp = Math.round(c.maxHp * 0.5);
  const frac0 = c.hp / c.maxHp;
  const tier0 = c.tier;
  const maxHp0 = c.maxHp;
  const id0 = c.id;

  // --- (a) portal / door travel -----------------------------------------
  c.moving = true; // mid-stride when the owner steps through the door
  unlock(OW);
  game.travel(OW, 'cellar');
  const c1 = companionOf(OW);
  check(!!c1 && c1.id === id0, 'portal travel: the SAME companion survives (not re-rolled)');
  check(!!c1 && c1.zoneId === 'cellar', 'portal travel: companion is in the destination zone');
  check(payloadZones(id0).join() === 'cellar', `portal travel: listed by the destination zone only (got [${payloadZones(id0)}])`);
  check(!!c1 && c1.tier === tier0 && c1.maxHp === maxHp0, 'portal travel: same tier, same maxHp');
  check(!!c1 && Math.abs(c1.hp / c1.maxHp - frac0) < 0.02,
    `portal travel: hp FRACTION preserved (${(frac0 * 100).toFixed(0)}% → ${c1 ? (100 * c1.hp / c1.maxHp).toFixed(0) : '-'}%)`);
  // ADJACENT, not ON TOP OF: arriving at the owner's exact x/z puts the companion inside them
  // (the follow AI's FOLLOW_STOP is 2.2u, so it never steps back out on its own).
  const dist = c1 ? Math.hypot(c1.x - OW.x, c1.z - OW.z) : 99;
  check(dist > 0.5 && dist <= 3, `portal travel: companion arrives ADJACENT to the owner, not inside them (${dist.toFixed(2)}u)`);
  check(c1 && c1.moving === false, 'portal travel: the companion arrives at rest (no stale run animation)');
  check(liveCount(OW.id) === 1, 'portal travel: exactly one companion exists world-wide');

  // --- (b) rapid repeat travel: never a duplicate, never a stray --------
  const hops = ['drey', 'cellar', 'meadow', 'drey', 'cellar', 'drey', 'cellar', 'meadow', 'drey', 'cellar'];
  for (const z of hops) { unlock(OW); game.travel(OW, z); }
  check(liveCount(OW.id) === 1, `10 rapid travels leave exactly ONE companion (found ${liveCount(OW.id)})`);
  const c2 = companionOf(OW);
  check(!!c2 && c2.zoneId === OW.zone, "10 rapid travels: the companion is in the owner's CURRENT zone");
  check(payloadZones(id0).length === 1, `10 rapid travels: in exactly one zone payload (found ${payloadZones(id0).length})`);
  check(snapshotZones(id0).length === 1, `10 rapid travels: in exactly one zone snapshot (found ${snapshotZones(id0).length})`);
  check(Math.abs(c2.hp / c2.maxHp - frac0) < 0.02, 'hp fraction still preserved after 10 hops');

  // --- (c) periscope fast-travel ----------------------------------------
  unlock(OW);
  game.travel(OW, 'drey'); // periscope only fires from somewhere safe
  unlock(OW);
  game.periTravel(OW, 'meadow');
  check(OW.zone === 'meadow' && companionOf(OW)?.zoneId === 'meadow', 'periscope travel carries the companion');
  check(liveCount(OW.id) === 1, 'periscope travel: still exactly one companion');
  check(payloadZones(id0).join() === 'meadow', 'periscope travel: listed by the destination only');

  // --- (d) return-home scroll (base.warp → Drey + a temp return portal) --
  unlock(OW);
  const slot = giveScroll(OW, 'returnScroll2');
  game.handleUseItem(OW, slot);
  check(OW.zone === 'drey', 'return scroll: the owner warped to the Drey');
  check(companionOf(OW)?.zoneId === 'drey', 'return scroll: the companion came along');
  check(liveCount(OW.id) === 1, 'return scroll: still exactly one companion');
  check(payloadZones(id0).join() === 'drey', 'return scroll: listed by the Drey only');

  // --- (e) back out through the temp return portal ------------------------
  const tp = S.zones.get('drey').portals.find((x) => x.temp && x.ownerId === OW.id);
  check(!!tp, 'the Greater scroll opened a temp return portal');
  if (tp) {
    OW.x = tp.x; OW.z = tp.z; OW.elev = tp.elev; unlock(OW);
    game.tick();
    check(OW.zone === 'meadow', 'temp return portal: the owner went back');
    check(companionOf(OW)?.zoneId === OW.zone, 'temp return portal: the companion came back too');
    check(liveCount(OW.id) === 1, 'temp return portal: still exactly one companion');
  }

  // --- (f) fall-through to the tier below (handleFellThrough → travel) ----
  // elderwood3 (The Spiral) is an authored fall edge: leaping off routes ONE tier down to the
  // Underbough's catch deck. Assert the zone actually changed, so a missing fall edge shows up
  // as a failure rather than a silently skipped case.
  unlock(OW);
  game.travel(OW, 'elderwood3');
  unlock(OW);
  const beforeFall = OW.zone;
  game.handleFellThrough(OW, 9);
  check(OW.zone === 'elderwood2' && OW.zone !== beforeFall, 'fall-through actually moved the owner one tier down');
  check(companionOf(OW)?.zoneId === OW.zone, 'fall-through: the companion tumbles along');
  check(liveCount(OW.id) === 1, 'fall-through: still exactly one companion');

  // --- (g) death → respawn in the Drey ----------------------------------
  unlock(OW);
  game.travel(OW, 'cellar');
  const cDead = companionOf(OW);
  cDead.hp = Math.round(cDead.maxHp * 0.5);
  const fracDeath = cDead.hp / cDead.maxHp;
  OW.hp = 0; OW.dead = true; OW.respawnAt = Date.now() - 1;
  game.tick();
  check(!OW.dead && OW.zone === 'drey', 'death respawn: the owner is back in the Drey');
  check(companionOf(OW)?.zoneId === 'drey', 'death respawn: the companion follows to the respawn zone');
  check(liveCount(OW.id) === 1, 'death respawn: still exactly one companion');
  check(Math.abs(companionOf(OW).hp / companionOf(OW).maxHp - fracDeath) < 0.02,
    'death respawn: the companion is NOT healed by the owner\'s respawn (hp fraction kept)');
  check(payloadZones(id0).join() === 'drey', 'death respawn: listed by the Drey only');

  // --- (g2) /unstick — the SAME-ZONE escape teleport ---------------------
  // The whole reason /unstick exists is that the owner is wedged in a geometry pocket no walk
  // can leave. Repositioning the owner without the companion leaves it wedged in that same
  // pocket, out of follow range and (under TELEPORT_DIST) with no snap to rescue it.
  {
    const zoneU = S.zones.get(OW.zone);
    OW.x = zoneU.spawnWorld.x + 14; OW.z = zoneU.spawnWorld.z + 14;
    const cu = companionOf(OW);
    cu.x = OW.x; cu.z = OW.z;
    cu.hp = Math.round(cu.maxHp * 0.4);
    const fracU = cu.hp / cu.maxHp;
    OW.unstickCdAt = 0;
    game.handleChatCommand(OW, '/unstick');
    const gap = Math.hypot(cu.x - OW.x, cu.z - OW.z);
    check(gap <= 3, `/unstick brings the companion along (gap ${gap.toFixed(1)}u)`);
    // …and the AI's TELEPORT_DIST snap (22u) is NO safety net here: an /unstick hop is shorter
    // than that, so a companion left behind stays left behind, walking into the same pocket wall.
    const zc = S.zones.get(OW.zone);
    let t = Date.now();
    for (let i = 0; i < 40; i++) { t += 150; tickCompanions(zc, t, 0.15); }
    check(Math.hypot(cu.x - OW.x, cu.z - OW.z) <= 3, '/unstick: the companion is with its owner after the AI settles');
    check(Math.abs(cu.hp / cu.maxHp - fracU) < 0.02, '/unstick preserves the companion\'s hp fraction');
    check(liveCount(OW.id) === 1, '/unstick: still exactly one companion');
  }

  // --- (g3) death respawn INSIDE a safe zone (no zone change at all) -----
  {
    game.placeInZone(OW, 'drey');
    const zoneD2 = S.zones.get('drey');
    OW.x = zoneD2.spawnWorld.x + 18; OW.z = zoneD2.spawnWorld.z + 18;
    const cs = companionOf(OW);
    cs.x = OW.x; cs.z = OW.z;
    OW.hp = 0; OW.dead = true; OW.respawnAt = Date.now() - 1;
    game.tick();
    const gap = Math.hypot(cs.x - OW.x, cs.z - OW.z);
    check(OW.zone === 'drey', 'safe-zone death respawns you in place (no zone change)');
    check(gap <= 3, `same-zone respawn brings the companion to the respawn spot (gap ${gap.toFixed(1)}u)`);
    check(liveCount(OW.id) === 1, 'same-zone respawn: still exactly one companion');
  }

  // --- (h) logout semantics unchanged ------------------------------------
  game.leaveWorld(OW);
  check(liveCount(OW.id) === 0 && OW.companionId === 0, 'logout despawns the companion (unchanged)');
  check(payloadZones(id0).length === 0, 'logout: no zone still lists it');
}

// ---------------------------------------------------------------------------
console.log("W-D: the Depths — the companion joins the OWNER'S instance, never the shared landing");
{
  const { p: OW } = await spawnPlayer('DeepDiver');
  OW.char.level = 30;
  recompute(OW);
  OW.char.quests = { done: ['main10'], active: [] };
  const c = hire(OW, 'recruit');
  c.hp = Math.round(c.maxHp * 0.25);
  const frac = c.hp / c.maxHp;
  const cid = c.id;

  // A second diver holds shard #0 of landing 1 so (cap=1) the owner is pushed onto a PARALLEL shard.
  const { p: HOG } = await spawnPlayer('ShardHog');
  HOG.char.level = 30;
  HOG.char.quests = { done: ['main10'], active: [] };
  HOG.char.deepest = 1;
  unlock(HOG);
  game.travel(HOG, 'depths:1');
  const hogShard = HOG.zone;
  check(hogShard.startsWith('depths:'), `the first diver is on a depths shard (${hogShard})`);

  OW.char.deepest = 1;
  unlock(OW);
  game.travel(OW, 'depths:1');
  const ownShard = OW.zone;
  check(ownShard.startsWith('depths:'), `the owner descended into the Depths (${ownShard})`);
  check(ownShard !== hogShard, 'shard cap pushed the owner onto a PARALLEL instance');
  const c2 = companionOf(OW);
  check(!!c2, 'the companion survived the descent');
  check(c2?.zoneId === ownShard, `companion joined the owner's INSTANCE (${c2?.zoneId} === ${ownShard})`);
  check(payloadZones(cid).join() === ownShard, `only the owner's shard lists it (got [${payloadZones(cid)}])`);
  check(!!c2 && Math.abs(c2.hp / c2.maxHp - frac) < 0.02, 'depths entry: hp fraction preserved');
  check(liveCount(OW.id) === 1, 'depths entry: exactly one companion');

  // Hatch descent: landing→landing keeps the companion in the NEW shard.
  OW.char.deepest = 2;
  unlock(OW);
  game.travel(OW, 'depths:2');
  const shard2 = OW.zone;
  check(companionOf(OW)?.zoneId === shard2 && shard2.startsWith('depths:2'), 'hatch descent carries the companion to the next landing');
  check(payloadZones(cid).join() === shard2, 'hatch descent: only the new shard lists it');
  check(liveCount(OW.id) === 1, 'hatch descent: exactly one companion');

  // Surface again, then reap the emptied shards: nothing may be stranded in a culled instance.
  const abandoned = [ownShard, shard2];
  unlock(OW);
  game.travel(OW, 'drey');
  check(companionOf(OW)?.zoneId === 'drey', 'depths exit carries the companion back to the surface');
  for (const sid of abandoned) check(!payloadZones(cid).includes(sid), `nothing left behind in the abandoned shard ${sid}`);
  cullDepths(Date.now() + 10 * 60 * 1000);
  check(liveCount(OW.id) === 1, 'depths exit: exactly one companion after the shards are reaped');
  check(companionOf(OW).zoneId === OW.zone, 'after culling, the companion is still with its owner');

  game.leaveWorld(OW); game.leaveWorld(HOG);
}

// ---------------------------------------------------------------------------
console.log('W-D: concurrent / re-entrant travel cannot duplicate or strand a companion');
{
  const { p: OW } = await spawnPlayer('SpamHopper');
  OW.char.level = 5;
  recompute(OW);
  const c = hire(OW, 'recruit');
  const id = c.id;

  // Two travel messages landing in the same tick (a laggy client can and does send them).
  unlock(OW); game.travel(OW, 'cellar');
  unlock(OW); game.travel(OW, 'meadow');
  check(liveCount(OW.id) === 1, 'back-to-back travels: exactly one companion');
  check(companionOf(OW).zoneId === 'meadow', 'back-to-back travels: it ends up in the LAST destination');
  check(payloadZones(id).length === 1, `back-to-back travels: listed in exactly one zone (found ${payloadZones(id).length})`);

  // Travelling to the zone you are already in must not double-add.
  unlock(OW); game.travel(OW, 'meadow');
  check(payloadZones(id).length === 1 && liveCount(OW.id) === 1, 'travelling to the zone you are already in does not duplicate');

  // A despawned (knocked-out / dismissed) companion must NOT be resurrected by travelling.
  dismissCompanion(OW);
  unlock(OW); game.travel(OW, 'drey');
  check(liveCount(OW.id) === 0 && !companionOf(OW), 'travel never resurrects a despawned companion');
  check(payloadZones(id).length === 0, 'a despawned companion is listed nowhere after travel');

  game.leaveWorld(OW);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
