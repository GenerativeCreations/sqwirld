// End-to-end game-logic flows, driven in-process against the real server
// modules (no network): auth/persistence, movement, combat, loot, equipment,
// consumables, professions, crafting, shops, bank, mirror, quests (main +
// side + delivery), bosses (incl. the Magpie's thievery), adaptive respawn,
// trading, and the leaderboard. Run: node test/flows.js

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-test-'));
process.env.DEPTHS_SHARD_CAP = '1'; // P7-2: cap=1 lets the shard-overflow + cohesion-beats-cap tests mint parallel shards deterministically

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones, buildOneZone, publicNpc } = await import('../server/zones.js');
const { heightAtWorld, ZONE_DEFS, zoneDefOf, generateZone, registerBakedLevel } = await import('../shared/dungeon.js');
const game = await import('../server/game.js');
const quests = await import('../server/quests.js');
const profs = await import('../server/professions.js');
const { handleTrade } = await import('../server/trade.js');
const { handleParty } = await import('../server/party.js');
const social = await import('../server/social.js');       // DOS-6: the shared social-request throttle
const { ipBucket } = await import('../server/ipbucket.js'); // DOS-2c: the per-IP bucketing key
const { addItem, countOf, recompute, rollChest } = await import('../server/loot.js');
const { ENEMY_TYPES, onEnemyDeath, publicEnemy, makeEnemy, tickEnemies, bestiaryFor } = await import('../server/enemies.js');
const { companionOf, MERC_TIERS, tickCompanions } = await import('../server/companions.js');
const { maxStack, computeSpecs, BASE_SWING_SECS } = await import('../shared/items.js');
// NOTE: itemStats/gearTotals/armorMitigation/CRIT_MULT are imported once, further down (~L1096).
const { PROTO } = await import('../shared/proto.js');
// THE TREE CALLING: a fresh character is a ground squirrel and cannot glide. The glide suites below
// test the GLIDE, so their characters are made tree squirrels first (test/_treeform.mjs).
const { grantTreeform } = await import('./_treeform.mjs');
const { handleLiveLevelRequest, liveLevelIds, invalidateLiveLevelIdsCache } = await import('../server/livelevels.js');

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.log(`  ✗ FAIL: ${label}`);
  }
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
  if (!auth.ok) return { auth };
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  return { p, sock, auth };
}

function teleport(p, zoneId, x, z) {
  game.placeInZone(p, zoneId);
  p.x = x;
  p.z = z;
}

// CRAFT PROXIMITY: craft() now asks craftStationsNear(), because the bench window was the only
// thing in the path that ever checked where the player stood and it stayed live after they walked
// off. So a crafting test has to STAND AT A BENCH, the way a selling test already has to stand at
// a shop. The real zones carry real stations, so this finds one rather than fabricating it — and
// it asserts it found one, since a silent miss here would read as a craft bug ten lines later.
function standAtStation(p, zoneId, prof, { master = false } = {}) {
  teleport(p, zoneId, 0, 0);
  const st = S.zones.get(zoneId).npcs.find((n) => n.def?.kind === 'craft' && n.def.prof === prof && (!master || n.def.master));
  check(!!st, `${zoneId} has a${master ? ' master' : ''} ${prof} station to stand at`);
  if (st) { p.x = st.x; p.z = st.z; p.elev = st.elev || 0; }
  return st;
}

// DOS-3: periTravel now honors p.portalLockUntil (placeInZone sets it to now+2500 on EVERY
// placement, and the tick's portal-proximity check has always honored it). Tests that warp
// repeatedly with no wall-clock time between calls clear the lock first, so they keep testing
// what they were written to test — the visited / safe-zone GATING. The lock itself gets its own
// dedicated regression block ("DOS-3: periscope re-entry is rate-limited", below).
function periTravelUnlocked(p, zoneId) {
  p.portalLockUntil = 0;
  game.periTravel(p, zoneId);
}

// Stand next to the mob and swing until it drops. STANDS ON ITS LAYER, not on h = 0: the
// cross-layer reach gate (server/reach.js canEnemyReach) is deliberately symmetric — a mob you
// cannot path to takes no damage from you, which is what makes the ledge exploit worthless — so
// a helper that pins the attacker at elevation 0 silently stops working the moment a boss's
// arena has any height. Crownreach's hub is at 11 now and the Sunthrone's throne deck at 55, so
// three bosses became unkillable by this helper at once. Resolved off the geometry rather than
// hardcoded, so it survives the next re-bake too.
function whackUntilDead(p, e, zone, maxSwings = 400) {
  for (let i = 0; i < maxSwings && !e.dead; i++) {
    p.x = e.x - 1.5;
    p.z = e.z;
    p.elev = heightAtWorld(zone.dungeon, e.x, e.z) ?? p.elev;
    p.rot = Math.atan2(e.x - p.x, e.z - p.z);
    p.lastAttackAt = 0;
    p.hp = p.maxHp; // god-mode for tests
    p.dead = false;
    game.handleAttack(p);
    game.tick();
  }
  return e.dead;
}

persistence.load();
buildZones(12345);

// ---------------------------------------------------------------------------
console.log('auth + persistence');
const { p: A, sock: sockA, auth: authA } = await spawnPlayer('Hazelnut');
check(!!A, 'character created and joined');
check(sockA.got('welcome').length === 1, 'welcome received');
check(sockA.last('welcome').proto === PROTO, 'B9: the welcome payload carries proto matching shared/proto.js');
check(sockA.last('welcome').zone.id === 'firsthollow', 'a new squirrel wakes in The First Hollow (tutorial)');
// --- New-player tutorial nook
const hollow = S.zones.get('firsthollow');
check(!!hollow && hollow.def.safe === true, 'The First Hollow is a built, safe zone');
check(hollow.enemies.some((e) => e.type === 'dummy'), 'the nook has a practice dummy');
check(hollow.enemies.filter((e) => e.type === 'fieldmouse').length >= 1, 'the nook has field mice for the first kills');
check(hollow.dungeon.exits.some((e) => e.to === 'drey'), 'the nook has a portal down to the Great Drey');
// graduate to the Drey for the hub-dependent checks below
game.placeInZone(A, 'drey');
check(A.zone === 'drey', 'a squirrel graduates from the hollow into the Drey');
// TREEHOUSE DREY: 21 -> 20 because generateDrey no longer authors the `vista` station. The
// perch it stood on is gone with the old Crown, and dropping it from the GENERATOR (rather
// than from the bake, which is what DOCUMENTED_REMOVALS used to paper over) is decision D1.
check(S.zones.get('drey').npcs.filter((n) => n.key !== 'merchant').length === 20, 'drey has 12 NPCs (Captain Bracken + the 2 Drey Watch patrols + the 3 LIVING DREY strollers) + 8 stations (+ the merchant some days)'); // #43 + #3 + P12-3 union

const bad = await persistence.authenticate('Hazelnut', 'wrongpass');
check(!bad.ok, 'wrong passphrase rejected');
const good = await persistence.authenticate('Hazelnut', 'hunter2');
check(good.ok && good.char === A.char, 'right passphrase returns same character');

// A5 (M2): two concurrent creates for the same NEW name must never clobber. Fire both without
// awaiting the first — the sync reservation lets exactly one win; the loser is rejected (or, if
// it lost the post-hash race, logged in), and the winner's passphrase still authenticates.
{
  const nm = 'RaceNut';
  const [r1, r2] = await Promise.all([
    persistence.authenticate(nm, 'passphraseA', { fur: 1 }),
    persistence.authenticate(nm, 'passphraseB', { fur: 2 }),
  ]);
  const createdCount = [r1, r2].filter((r) => r.ok && r.created).length;
  check(createdCount === 1, 'A5: exactly one of two concurrent creates for a new name succeeds');
  check(!!persistence.getCharacter(nm), 'A5: the raced name exists exactly once after the race');
  const winnerPass = r1.ok && r1.created ? 'passphraseA' : 'passphraseB';
  const loserPass = winnerPass === 'passphraseA' ? 'passphraseB' : 'passphraseA';
  const relog = await persistence.authenticate(nm, winnerPass, {});
  check(relog.ok && !relog.created, 'A5: the winner still logs in with its passphrase (no clobber)');
  const loser = await persistence.authenticate(nm, loserPass, {});
  check(!loser.ok, 'A5: the losing passphrase does not authenticate (the record was not overwritten)');
}

// ---------------------------------------------------------------------------
console.log('movement validation');
const drey = S.zones.get('drey');
const sx = A.x;
A.lastMoveAt = Date.now() - 100;
game.handleMove(A, [A.x + 0.5, A.z, 0, 1]);
check(Math.abs(A.x - (sx + 0.5)) < 0.01, 'legal move accepted');
A.lastMoveAt = Date.now() - 100;
game.handleMove(A, [A.x + 50, A.z, 0, 1]); // teleport attempt
check(A.x < sx + 3, 'teleport-speed move clamped');
const trunk = drey.dungeon.pois.trunk;
A.lastMoveAt = Date.now() - 100;
const beforeTrunk = { x: A.x, z: A.z };
game.handleMove(A, [trunk.cx * 2 + 1, trunk.cy * 2 + 1, 0, 1]);
check(A.x === beforeTrunk.x || Math.hypot(A.x - trunk.cx * 2, A.z - trunk.cy * 2) > 8, 'cannot walk into the trunk');

// ---------------------------------------------------------------------------
console.log('combat, loot, XP, kill quests');
sockA.clear();
quests.refillBoard();
// New opening arc: 'Find Your Feet' (kill 8 field mice in the Meadow) is now chapter 1,
// so a fresh squirrel warms up in the meadow before being sent into the Cellar.
game.acceptQuest(A, 'meadow1');
check(!!A.char.quests.active.meadow1, 'meadow opening quest (Find Your Feet) accepted');
for (let i = 0; i < 8; i++) quests.onKill(A, 'fieldmouse');
check(A.char.quests.active.meadow1.n === 8, 'meadow1 progress tracked to 8/8');
teleport(A, 'oakheart', 0, 0); // Old Burr keeps to the Heart of the Oak
let burr = S.zones.get('oakheart').npcs.find((n) => n.key === 'oldburr');
A.x = burr.x + 1; A.z = burr.z; A.elev = burr.elev || 0;
check(quests.turnInQuest(A, 'meadow1', 'oldburr') === true, 'Find Your Feet turned in at Old Burr');
check(A.char.chapter === 1, 'meadow opening advances chapter to 1');
A.char.chapter = 2; // fast-forward past 'The Old Warthopper' (a boss beat; same mechanics as the Rat King below)

// chapter 3 'Rumblings Below' (kill 8 rats) — the classic cellar quest, now after the meadow
game.acceptQuest(A, 'main1');
check(!!A.char.quests.active.main1, 'cellar quest (Rumblings Below) accepted');

const cellar = S.zones.get('cellar');
teleport(A, 'cellar', 0, 0);
const rats = cellar.enemies.filter((e) => e.type === 'rat');
check(rats.length > 0, 'cellar has rats');
let killCount = 0;
for (const rat of rats) {
  if (killCount >= 8) break;
  if (whackUntilDead(A, rat, cellar)) killCount++;
}
check(killCount === 8, `killed 8 rats (got ${killCount})`);
check(A.char.quests.active.main1.n === 8, 'main1 progress tracked to 8/8');
check(A.char.xp > 0 || A.char.level > 1, 'kill XP awarded');
check(A.char.kills >= 8, 'kill counter tracked'); // arc swings can catch bystanders

// turn-in requires proximity to Old Burr
check(quests.turnInQuest(A, 'main1', 'oldburr') === false, 'main1 turn-in rejected from the cellar');
teleport(A, 'oakheart', 0, 0);
burr = S.zones.get('oakheart').npcs.find((n) => n.key === 'oldburr');
A.x = burr.x + 1;
A.z = burr.z;
A.elev = burr.elev || 0;
const acornsBefore = A.char.acorns;
check(quests.turnInQuest(A, 'main1', 'oldburr') === true, 'main1 turn-in accepted next to Old Burr');
check(A.char.chapter === 3, 'chapter advanced to 3 (Rumblings Below, after the meadow arc)');
check(A.char.acorns === acornsBefore + 50, 'acorn reward paid');

// save migration: the meadow-arc chapter shift is one-time + idempotent
const mFresh = { chapter: 0 }; persistence.migrateChar(mFresh);
// (questV lands on 2 rather than 1 because the ACT III FOLD's pass runs straight after v1's in
// the same call. The chapter is what this line is about, and it is still 0.)
check(mFresh.chapter === 0 && mFresh.questV === 2, 'migration: a fresh (chapter 0) save stays at chapter 0');
const mMid = { chapter: 3 }; persistence.migrateChar(mMid);
check(mMid.chapter === 5, 'migration: a mid-campaign save shifts +2 to stay aligned');
persistence.migrateChar(mMid);
check(mMid.chapter === 5, 'migration: runs exactly once (idempotent)');

// ACT III FOLD — the questV 2 pass. The fold APPENDED chapters 13-17, so unlike questV 1 there is
// nothing to renumber and this is a no-op for almost every save. The case it exists for is the
// soft lock: a character who finished an Elderwood beat back when it was an unnumbered chain holds
// its id in `done` while char.chapter still reads 12, so Old Mast would offer a quest they have
// already finished, questWindow would filter it straight back out, and the spine would stall with
// no glyph and no explanation.
{
  // HIGHEST COMPLETED, NOT HIGHEST CONTIGUOUS, and this fixture is exactly why: the old chain was
  // reachable WITHOUT main10 (its accept path never looked at char.chapter), so a save can hold
  // darkWindings while sitting at chapter 12, or even below it. A contiguous rule would strand
  // precisely the players this migration is for.
  const mFold = { chapter: 12, questV: 1, quests: { active: {}, done: ['legsBoughs', 'darkWindings'] } };
  persistence.migrateChar(mFold);
  check(mFold.chapter === 14 && mFold.questV === 2, 'questV 2: a save mid-Elderwood is raised to the HIGHEST completed chapter (darkWindings → 14)');
  persistence.migrateChar(mFold);
  check(mFold.chapter === 14, 'questV 2: idempotent — a second pass moves nothing');
  // It only ever RAISES. A save already past the fold is left exactly where it is.
  const mAhead = { chapter: 17, questV: 1, quests: { active: {}, done: ['legsBoughs'] } };
  persistence.migrateChar(mAhead);
  check(mAhead.chapter === 17, 'questV 2: never walks a story backwards (Math.max, not assignment)');
  // And the common case: a character who never met Old Mast is untouched, which is structural
  // rather than lucky — turnInQuest already sets char.chapter on every chapter turn-in.
  const mPlain = { chapter: 9, questV: 1, quests: { active: {}, done: ['main5', 'main6'] } };
  persistence.migrateChar(mPlain);
  check(mPlain.chapter === 9 && mPlain.questV === 2, 'questV 2: a no-op for a save that never touched the Elderwood chain');
  // An ancient save runs BOTH passes in one call, in order: v1 realigns the meadow renumbering,
  // then v2 raises the fold. (chapter 11 → +2 → 13, and firstDrey in `done` → 17.)
  const mAncient = { chapter: 11, quests: { active: {}, done: ['firstDrey'] } };
  persistence.migrateChar(mAncient);
  check(mAncient.chapter === 17 && mAncient.questV === 2, 'questV 1 then 2 both run on an ancient save, in that order');
  // A garbage `quests` block must not throw: migrateChar runs on every load, including a
  // hand-edited file, and a migration that crashes is a save that cannot be opened.
  const mJunk = { chapter: 3, questV: 1, quests: 'nope' };
  persistence.migrateChar(mJunk);
  check(mJunk.questV === 2, 'questV 2: a garbage quests block degrades to a no-op rather than throwing');
}

// save migration: WP-4C/HZ-4-D depths rescale (15+N → 33+N) resets a legacy diver's re-entry
// waypoint to landing 1 (one-shot char.reentry, consumed by game.js travel()) while leaving
// `deepest` — the leaderboard's permanent record — untouched. A diver who never touched the
// Depths (deepest 0) has nothing to reset.
const dFresh = { deepest: 0 }; persistence.migrateChar(dFresh);
check(dFresh.deepest === 0 && dFresh.reentry === undefined && dFresh.depthsV === 1,
  'depths rescale migration: a diver with no depths history gets no re-entry reset');
const dOld = { deepest: 8 }; persistence.migrateChar(dOld);
check(dOld.deepest === 8 && dOld.reentry === 1 && dOld.depthsV === 1,
  'depths rescale migration: a pre-rescale diver (deepest>0) keeps deepest but is armed for a landing-1 reset');
persistence.migrateChar(dOld);
check(dOld.deepest === 8 && dOld.reentry === 1,
  'depths rescale migration: runs exactly once (idempotent) — reentry stays armed until travel() consumes it, not re-cleared by a second migration pass');

// ---------------------------------------------------------------------------
// save migration: TUTORIAL ONBOARDING §2.8 — `tutorialV`, the one that must never bolt a veteran
// into a tutorial pen. The nook's exit grew `flagGate: 'tutorialDone'` this wave; every character
// stored before it earned their way out without ever touching a flag that did not exist, and the
// gate reads an absent flag as "not yet". Two tests decide, and NOTHING else does: the authoritative
// `leftHollow` latch, and — for graduates from before that latch shipped — a `visited` list naming
// any zone that is not the nook, which cannot be true of anyone still inside it (the nook is the
// spawn and its one edge is the only way on).
// ---------------------------------------------------------------------------
const tLeft = { leftHollow: true }; persistence.migrateChar(tLeft);
check(tLeft.tutorialDone === true && tLeft.tutorialV === 4, // v1, v2 (the dummy beat) and v3 (the chest + Hollow beats) run in one pass
  'tutorial migration: a character carrying leftHollow is a graduate — backfilled, never bolted in');
const tVisited = { visited: ['firsthollow', 'drey'] }; persistence.migrateChar(tVisited);
check(tVisited.tutorialDone === true,
  'tutorial migration: …and so is one whose `visited` names a zone beyond the nook, from before leftHollow existed');
const tInside = { visited: ['firsthollow'], quests: { active: { tutHunt: { n: 1 } }, done: ['tutMove', 'tutLook'] } };
persistence.migrateChar(tInside);
check(tInside.tutorialDone === undefined,
  'tutorial migration: a character still INSIDE the nook is not handed the flag — they run the chain');
check(!!tInside.quests.active.tutHunt && tInside.quests.active.tutHunt.n === 1,
  'tutorial migration: …and their live beat is untouched, so joinWorld resumes them at chain position');
const tBare = {}; persistence.migrateChar(tBare);
check(tBare.tutorialDone === undefined && tBare.tutorialV === 4, // v1, v2 and v3 run in one pass
  'tutorial migration: a record with neither latch nor visited list gets no flag — absent means false');
const tRetired = {
  visited: ['firsthollow'],
  quests: { active: { tutGreet: { n: 0 }, tutReturn: { n: 0 }, tutHunt: { n: 1 } }, done: ['tutGreet'] },
};
persistence.migrateChar(tRetired);
check(tRetired.quests.active.tutGreet === undefined && tRetired.quests.active.tutReturn === undefined,
  'tutorial migration: the two retired beats are deleted from `active` — a row with no def can never be finished');
check(tRetired.quests.done.includes('tutGreet'),
  'tutorial migration: …but left in `done`, which is a historical record and costs nothing to keep');
check(!!tRetired.quests.active.tutHunt, 'tutorial migration: …and nothing else in `active` is touched');
// Idempotence, and the one direction the migration must NEVER run: it only ever GRANTS. A second
// pass over a record that has since finished the chain must not re-derive (and clear) anything.
tInside.tutorialDone = true;
persistence.migrateChar(tInside);
check(tInside.tutorialDone === true,
  'tutorial migration: runs exactly once, and never clears a flag a real turn-in granted');

{
  const mid = { tutorialV: 1, visited: ['firsthollow'], xp: 40, acorns: 7,
    quests: { active: { tutHunt: { n: 1 } }, done: ['tutMove', 'tutLook'] } };
  persistence.migrateChar(mid);
  check(mid.quests.done.includes('tutDummy') && mid.tutorialV === 4,
    'dummy migration: a character mid-hunt has the dummy beat marked done — the walker can never send them back to it');
  check(mid.quests.active.tutHunt?.n === 1 && !mid.quests.active.tutDummy,
    'dummy migration: …their live beat is untouched (1 of 2 mice), and nothing is accepted for them');
  check(mid.xp === 40 && mid.acorns === 7, 'dummy migration: …and nothing is paid for a beat they never played');
  const later = { tutorialV: 1, visited: ['firsthollow'], quests: { active: { tutWear: { n: 0 } }, done: ['tutMove', 'tutLook', 'tutHunt', 'tutGuard'] } };
  persistence.migrateChar(later);
  check(later.quests.done.includes('tutDummy'), 'dummy migration: …and so does one further along the chain');
  const grad = { tutorialV: 1, leftHollow: true, chapter: 3, quests: { active: {}, done: ['tutMove', 'tutTrade'] } };
  persistence.migrateChar(grad);
  check(grad.quests.done.includes('tutDummy'), 'dummy migration: …and a graduate, so the chain reads complete for them');
  const atAccept = { tutorialV: 1, visited: ['firsthollow'], quests: { active: {}, done: ['tutMove', 'tutLook'] } };
  persistence.migrateChar(atAccept);
  check(!atAccept.quests.done.includes('tutDummy') && atAccept.tutorialV === 4,
    'dummy migration: a character who turned in Look Around but has not yet pressed Accept is NOT past it — Burrnip offers them the dummy like anybody new');
  const early = { tutorialV: 1, visited: ['firsthollow'], quests: { active: { tutLook: { n: 0 } }, done: ['tutMove'] } };
  persistence.migrateChar(early);
  check(!early.quests.done.includes('tutDummy'), 'dummy migration: …nor is one still on the camera beat');
  persistence.migrateChar(mid);
  check(mid.quests.done.filter((id) => id === 'tutDummy').length === 1, 'dummy migration: runs once — a second pass adds nothing');
}

// intro quest: Sprig's 'Seek the Elder' is a real journal quest, completed by
// talking to Old Burr (a 'talk' objective) — A is already next to Burr here.
quests.acceptQuest(A, 'seekElder');
check(!!A.char.quests.active.seekElder, 'Seek the Elder is tracked in the journal');
const acB4Elder = A.char.acorns;
game.handleInteract(A, burr.id);
check(A.char.quests.done.includes('seekElder') && !A.char.quests.active.seekElder, 'talking to Old Burr completes Seek the Elder');
check(A.char.acorns === acB4Elder + 15, 'intro quest reward paid');
check(A.char.inv.some((s) => s && s.b === 'twigSword' && s.r === 1), 'sturdy twig sword rewarded');

// ---------------------------------------------------------------------------
console.log('equipment');
const swordIdx = A.char.inv.findIndex((s) => s && s.b === 'twigSword');
check(game.equipFromSlot(A, swordIdx), 'equipped the twig sword');
check(A.char.equip.weapon?.b === 'twigSword', 'weapon slot filled');
const beforeMax = A.maxHp;
addItem(A.char, { b: 'nutshellPlate', r: 2, s: 42 });
game.equipFromSlot(A, A.char.inv.findIndex((s) => s && s.b === 'nutshellPlate'));
check(A.maxHp > beforeMax, 'armor raises max HP');
check(game.unequipSlot(A, 'body'), 'unequip works');
game.equipFromSlot(A, A.char.inv.findIndex((s) => s && s.b === 'nutshellPlate'));

// ---------------------------------------------------------------------------
console.log('consumables');
addItem(A.char, { b: 'redBerry', q: 3, s: 1 });
const berryCount = countOf(A.char, 'redBerry'); // rats may have dropped extras we looted
A.hp = 10;
A.consumableCdAt = 0;
game.handleUseItem(A, A.char.inv.findIndex((s) => s && s.b === 'redBerry'));
check(A.hp === 25, `red berry healed 15 (hp=${A.hp})`);
check(countOf(A.char, 'redBerry') === berryCount - 1, 'berry consumed');
addItem(A.char, { b: 'toadstoolNibble', q: 1, s: 1 });
A.consumableCdAt = 0;
game.handleUseItem(A, A.char.inv.findIndex((s) => s && s.b === 'toadstoolNibble'));
check(A.buffs.some((b) => b.k === 'dmg'), 'damage buff applied');
check(A.pendingFx.length === 1, 'toadstool backlash scheduled');

// ---------------------------------------------------------------------------
console.log('professions: forage + craft + salvage');
profs.pickProf(A, 'forage');
profs.pickProf(A, 'nutsmith');
const denied = profs.pickProf(A, 'tinker');
check(denied === false && A.char.profs.picked.length === 2, 'third profession denied');

teleport(A, 'cellar', 0, 0);
const node = cellar.nodes.find((n) => n.type === 'berrybush');
A.x = node.x + 1;
A.z = node.z;
const berriesBefore = countOf(A.char, 'redBerry');
game.handleInteract(A, node.id);
check(!node.active, 'node consumed');
check(countOf(A.char, 'redBerry') > berriesBefore, 'foraging yields berries');
check(A.char.profs.xp.forage > 0, 'forage profession XP granted');

addItem(A.char, { b: 'scrap', q: 10, s: 1 });
standAtStation(A, 'drey', 'nutsmith');
check(game.craft(A, 'nutsmith', 'twig') === true, 'crafted a twig sword');
check(A.char.profs.xp.nutsmith >= 12, 'crafting grants prof XP');
const craftedIdx = A.char.inv.findIndex((s) => s && s.b === 'twigSword' && (s.r || 0) === 0);
const scrapBefore = countOf(A.char, 'scrap');
check(game.salvage(A, craftedIdx) === true, 'salvaged the crafted sword');
check(countOf(A.char, 'scrap') === scrapBefore + 3, 'salvage yields scrap');

// ---------------------------------------------------------------------------
console.log('economy: shop, sell, bank, mirror');
const maple = drey.npcs.find((n) => n.key === 'maple');
A.x = maple.x + 1;
A.z = maple.z;
A.elev = maple.elev || 0;
A.char.acorns = 100;
sockA.clear();
game.handleInteract(A, maple.id);
const shop = sockA.last('shop');
check(!!shop && shop.stock.length === 7, 'shop opens with 7 wares (incl. torches + return scroll)');
game.handleBuy(A, maple.id, 0); // red berry
check(A.char.acorns < 100, 'buying costs acorns');
const sellIdx = A.char.inv.findIndex((s) => s && s.b === 'redBerry');
const acornsB4Sell = A.char.acorns;
game.handleSell(A, sellIdx);
check(A.char.acorns > acornsB4Sell, 'selling pays acorns');

const nibbles = drey.npcs.find((n) => n.key === 'nibbles');
A.x = nibbles.x + 1;
A.z = nibbles.z;
A.elev = nibbles.elev || 0;
const depIdx = A.char.inv.findIndex((s) => s !== null);
const depItem = A.char.inv[depIdx];
game.handleStash(A, 'dep', depIdx);
check(A.char.stash[0] === depItem, 'deposit to stash');
game.handleStash(A, 'wd', 0);
check(A.char.stash[0] === null && A.char.inv.includes(depItem), 'withdraw from stash');

const mirror = drey.npcs.find((n) => n.key === 'mirror');
A.x = mirror.x + 1;
A.z = mirror.z;
A.elev = mirror.elev || 0;
A.char.acorns = 30;
game.handleSetLook(A, { fur: 7, tail: 2 });
check(A.char.look.fur === 7 && A.char.acorns === 5, 'mirror restyles for 25 acorns');

// ---------------------------------------------------------------------------
console.log('side quests: board + delivery');
quests.refillBoard();
check(quests.board.length === quests.BOARD_SIZE, `noticeboard holds ${quests.BOARD_SIZE} quests`);
// ODDS-1: force-inject a deliver-to-NPC job so these checks ALWAYS run. Previously the block only
// asserted when refillBoard() randomly rolled a 'deliver' quest, so the flows count wobbled ±3.
let dq = quests.board.find((q) => q.kind === 'deliver');
if (!dq) {
  dq = { kind: 'deliver', npc: 'maple', xp: 70, acorns: 30, id: 'sideDeliverTest', name: 'Delivery for Maple', text: 't', repeatable: true };
  quests.board.push(dq); // maple is a confirmed drey NPC (the turn-in target below)
}
game.acceptQuest(A, dq.id);
check(countOf(A.char, 'parcel') === 1, 'delivery quest hands you a parcel');
const target = drey.npcs.find((n) => n.key === dq.npc);
A.x = target.x + 1;
A.z = target.z;
A.elev = target.elev || 0;
check(quests.turnInQuest(A, dq.id, dq.npc) === true, 'parcel delivered');
check(countOf(A.char, 'parcel') === 0, 'parcel consumed');

// Board side-jobs are REPEATABLE per player: finishing one lets you take it again
// so the noticeboard never dead-ends; story quests stay one-and-done; and a stale
// id (e.g. the board rolled new ids on a server restart) is rejected, not silent.
const bq = quests.board.find((q) => !A.char.quests.active[q.id]) || quests.board[0];
delete A.char.quests.active[bq.id];
if (!A.char.quests.done.includes(bq.id)) A.char.quests.done.push(bq.id); // simulate a finished side-job
check(quests.acceptQuest(A, bq.id) === true, 'a completed board side-job can be taken again (repeatable)');
check(quests.acceptQuest(A, 'main1') === false, 'a completed story quest cannot be re-accepted');
check(quests.acceptQuest(A, 'side_does_not_exist') === false, 'a stale/unknown job id is rejected (not silent)');

// ---------------------------------------------------------------------------
console.log('boss: Rat King (summons, drops, chapter 4)');
game.acceptQuest(A, 'main2');
teleport(A, 'cellar', 0, 0);
const ratking = cellar.enemies.find((e) => e.type === 'ratking');
check(!!ratking, 'Rat King exists');
addItem(A.char, { b: 'oakCrusher', r: 4, s: 7 });
game.equipFromSlot(A, A.char.inv.findIndex((s) => s && s.b === 'oakCrusher'));
const enemiesBefore = cellar.enemies.length;
const rareInPackBefore = A.char.inv.filter((s) => s && (s.r || 0) >= 1).length;
check(whackUntilDead(A, ratking, cellar), 'Rat King slain');
check(cellar.enemies.length > enemiesBefore || cellar.enemies.some((e) => e.temporary), 'Rat King summoned adds during the fight');
// the guaranteed boss drop may already have been auto-looted into the pack
const rareOnGround = [...cellar.loots.values()].some((l) => (l.item.r || 0) >= 1);
const rareInPackAfter = A.char.inv.filter((s) => s && (s.r || 0) >= 1).length;
check(rareOnGround || rareInPackAfter > rareInPackBefore, 'boss dropped rare-or-better loot');
teleport(A, 'oakheart', burr.x + 1, burr.z); // turn in to Old Burr in the Heart of the Oak
A.elev = burr.elev || 0;
check(quests.turnInQuest(A, 'main2', 'oldburr') === true, 'Rat King chapter complete');

// ---------------------------------------------------------------------------
console.log('adaptive respawn rates');
const lonely = cellar.respawnDelay(0, 0, 10000); // nobody near (0,0)... except A maybe
teleport(A, 'cellar', 10, 10);
const near1 = cellar.respawnDelay(A.x, A.z, 10000);
check(near1 < 20000 && near1 > 10000, `1 squirrel nearby → slower than base (${near1}ms)`);
// fake a crowd
const crowd = [];
for (let i = 0; i < 12; i++) {
  const fake = game.makeRuntimePlayer((await persistence.authenticate(`Crowd${i}`, 'pass123')).char);
  fake.x = A.x;
  fake.z = A.z;
  fake.dead = false;
  S.players.set(fake.id, fake);
  cellar.players.add(fake.id);
  crowd.push(fake);
}
const crowded = cellar.respawnDelay(A.x, A.z, 10000);
check(crowded <= 3500, `13 squirrels nearby → much faster respawn (${crowded}ms)`);
check(crowded >= 1800, `respawn floor respected (${crowded}ms >= 1800, the generous crowded floor)`);
for (const fake of crowd) {
  cellar.players.delete(fake.id);
  S.players.delete(fake.id);
}

// ---------------------------------------------------------------------------
console.log('the Magpie returns stolen gear to an OFFLINE owner (H4/A3)');
{
  const rootsZone = S.zones.get('roots');
  // Case 1: offline owner with room → the exact item lands in their PERSISTED inventory.
  const { p: off } = await spawnPlayer('Offliner', 'stashpass');
  const stolenItem = { b: 'twigSword', q: 1, r: 3 };
  for (let i = 0; i < off.char.inv.length; i++) off.char.inv[i] = null; // room in the persisted record
  game.leaveWorld(off); // logs off BEFORE the boss dies — the online lookup finds no one
  check(!S.players.has(off.id), 'A3: the owner is offline before the boss dies');
  const fakeBoss = { type: 'magpie', x: 0, z: 0, stolen: [{ ownerName: 'Offliner', item: stolenItem }] };
  onEnemyDeath(rootsZone, fakeBoss, null);
  const rec = persistence.getCharacter('Offliner');
  check(rec.inv.some((s) => s === stolenItem), 'A3: the exact stolen item is back in the offline owner\'s persisted inventory');
  check(fakeBoss.stolen.length === 0, 'A3: the boss no longer holds the returned item');
  check(![...rootsZone.loots.values()].some((l) => l.item === stolenItem), 'A3: the stolen item was NOT free-dropped on the floor (no ownerId:0)');

  // Case 2 (AD-3): offline owner whose inv is FULL → overflow goes to durable STASH, never dropped.
  const { p: off2 } = await spawnPlayer('Offliner2', 'stashpass');
  const stolenItem2 = { b: 'twigSword', q: 1, r: 2 };
  for (let i = 0; i < off2.char.inv.length; i++) off2.char.inv[i] = { b: 'scrap', q: 1, r: 0 }; // inv FULL
  for (let i = 0; i < off2.char.stash.length; i++) off2.char.stash[i] = null; // stash has room
  game.leaveWorld(off2);
  const fakeBoss2 = { type: 'magpie', x: 0, z: 0, stolen: [{ ownerName: 'Offliner2', item: stolenItem2 }] };
  onEnemyDeath(rootsZone, fakeBoss2, null);
  const rec2 = persistence.getCharacter('Offliner2');
  check(rec2.stash.some((s) => s === stolenItem2), 'A3: with a full inv, an offline owner\'s item overflows to durable stash (AD-3)');
  check(![...rootsZone.loots.values()].some((l) => l.item === stolenItem2), 'A3: the stash-overflow item was NOT free-dropped');
}

console.log('the Magpie steals, dies, returns the goods');
// make room: the magpie returns stolen gear via ground loot → inventory
for (let i = 4; i < 20; i++) A.char.inv[i] = null;
teleport(A, 'roots', 0, 0);
const roots = S.zones.get('roots');
const magpie = roots.enemies.find((e) => e.type === 'magpie');
check(!!magpie, 'Magpie exists');
A.x = magpie.x - 2;
A.z = magpie.z;
let stole = false;
for (let i = 0; i < 200 && !stole; i++) {
  magpie.nextAbilityAt = 0;
  magpie.targetId = A.id;
  A.hp = A.maxHp;
  A.dead = false;
  game.tick();
  stole = magpie.stolen.length > 0;
  A.x = magpie.x - 2; // stay close
  A.z = magpie.z;
}
check(stole, 'Magpie stole an equipped item');
const stolenBases = magpie.stolen.map((st) => st.item.b);
check(whackUntilDead(A, magpie, roots, 600), 'Magpie slain');
// vacuum the drops (stand on them through a few ticks)
for (let i = 0; i < 30; i++) {
  A.x = magpie.x;
  A.z = magpie.z;
  A.hp = A.maxHp;
  game.tick();
}
const hasBack = stolenBases.every((b) =>
  A.char.inv.some((s) => s && s.b === b) || Object.values(A.char.equip).some((s) => s && s.b === b) ||
  [...roots.loots.values()].some((l) => l.item.b === b));
check(!stole || hasBack, 'stolen gear recovered after the kill');

// ---------------------------------------------------------------------------
console.log('trading');
const { p: B } = await spawnPlayer('Chestnut');
teleport(A, 'drey', 30, 30);
teleport(B, 'drey', 31, 30);
addItem(A.char, { b: 'honeycomb', q: 2, s: 1 });
A.char.acorns = 50;
B.char.acorns = 10;
handleTrade(A, { a: 'req', name: 'chestnut' });
handleTrade(B, { a: 'accept' });
check(!!A.tradeId && A.tradeId === B.tradeId, 'trade session opened');
const honeyIdx = A.char.inv.findIndex((s) => s && s.b === 'honeycomb');
handleTrade(A, { a: 'offer', items: [honeyIdx], acorns: 20 });
handleTrade(B, { a: 'offer', items: [], acorns: 5 });
// EXPLOIT ATTEMPT: removing an offered item before the swap must be blocked, or
// you could give nothing and still receive the partner's goods (item-theft dupe).
game.handleDropItem(A, honeyIdx);
check(A.char.inv[honeyIdx]?.b === 'honeycomb', 'cannot DROP an offered item mid-trade (dupe fix)');
game.handleUseItem(A, honeyIdx);
check(A.char.inv[honeyIdx]?.b === 'honeycomb', 'cannot USE/consume an offered item mid-trade');
handleTrade(A, { a: 'confirm' });
handleTrade(B, { a: 'confirm' });
check(B.char.inv.some((s) => s && s.b === 'honeycomb'), 'item escrow-swapped to B');
check(A.char.acorns === 35 && B.char.acorns === 25, `acorns swapped (A=${A.char.acorns}, B=${B.char.acorns})`);
check(!A.tradeId && !B.tradeId, 'trade session closed');

// ---------------------------------------------------------------------------
console.log('C5: periscope fast-travel gating (visited + safe-zone)');
{
  const { p: T } = await spawnPlayer('Periwinkle');
  const sockT = S.sockets.get(T.id);
  T.char.visited = ['drey', 'meadow']; // discovered meadow, NOT warren
  teleport(T, 'drey', 10, 10); // start somewhere safe
  sockT.clear();
  periTravelUnlocked(T, 'warren');
  check(T.zone === 'drey' && /discovered/i.test(sockT.last('toast')?.msg || ''), 'C5: periscope to an unvisited zone is refused (zone unchanged)');
  periTravelUnlocked(T, 'meadow');
  check(T.zone === 'meadow', 'C5: periscope to a visited zone travels there');
  // meadow is safe:false → the periscope must refuse from an unsafe zone
  check(ZONE_DEFS.meadow.safe === false, 'C5: (precondition) meadow is an unsafe zone');
  sockT.clear();
  periTravelUnlocked(T, 'drey');
  check(T.zone === 'meadow' && /safe/i.test(sockT.last('toast')?.msg || ''), 'C5: periscope is refused from an unsafe zone');

  // The Vista zone list bug: periTravel itself always validated dynamically against
  // ZONE_DEFS + visited, but the periscope BROWSER (surveyZones) was a stale hardcode
  // that never grew past the original 5 zones, so nothing shipped since (Act II,
  // Elderwood, Stonebough...) was ever choosable in the UI. Prove a representative
  // zone from each of those later waves is both (a) listed in the survey and (b)
  // actually reachable via periTravel once visited.
  const surveyedIds = game.surveyZones().map((z) => z.id);
  for (const freshZoneId of ['bramblewood', 'hollowdeep', 'elderwood1', 'aerie']) {
    check(surveyedIds.includes(freshZoneId), `C5: '${freshZoneId}' is listed in the Vista periscope survey`);
  }
  teleport(T, 'drey', 10, 10); // back to somewhere safe before warping onward
  T.char.visited = ['drey', 'hollowdeep'];
  sockT.clear();
  periTravelUnlocked(T, 'hollowdeep');
  check(T.zone === 'hollowdeep', "C5: periscope travel to a newly-surveyed zone ('hollowdeep') works");
}

// ---------------------------------------------------------------------------
console.log('C6: disconnect mid-trade returns escrow, no dupe (leaveWorld)');
{
  const { p: Q } = await spawnPlayer('Quitter');
  const { p: R } = await spawnPlayer('Staylor');
  teleport(Q, 'drey', 40, 40);
  teleport(R, 'drey', 41, 40);
  addItem(Q.char, { b: 'redBerry', q: 3, s: 2 });
  addItem(R.char, { b: 'scrap', q: 5, s: 3 });
  handleTrade(Q, { a: 'req', name: 'staylor' });
  handleTrade(R, { a: 'accept' });
  check(!!Q.tradeId && Q.tradeId === R.tradeId, 'C6: trade opened');
  const qIdx = Q.char.inv.findIndex((s) => s && s.b === 'redBerry');
  handleTrade(Q, { a: 'offer', items: [qIdx], acorns: 0 });
  handleTrade(Q, { a: 'confirm' }); // Q confirms; R does NOT — trade is mid-flight
  const qInvBefore = JSON.stringify(Q.char.inv);
  const rInvBefore = JSON.stringify(R.char.inv);
  const tradeId = R.tradeId;
  game.leaveWorld(Q); // Q disconnects mid-trade
  check(R.tradeId === 0 && tradeId !== 0, 'C6: the staying partner\'s tradeId is cleared (no stale session)');
  check(!S.trades.has(tradeId), 'C6: the trade session is fully torn down');
  check(JSON.stringify(R.char.inv) === rInvBefore, 'C6: the staying partner\'s inventory is unchanged');
  check(JSON.stringify(Q.char.inv) === qInvBefore, 'C6: the quitter keeps their offered item (no dupe, no loss)');
}

// ---------------------------------------------------------------------------
console.log('SEC-1: concurrent-trade duplication / theft (double accept, stale escrow)');
{
  // THE EXPLOIT: `accept` overwrote p.tradeId with no "already trading?" guard (party.js has one),
  // and `pendingTradeWith` was never cleared, so Mallory could hold TWO invites, accept both, and
  // offer the SAME inventory slot to each. The first trade object stayed in S.trades with her side
  // already confirmed:true — so it settled a second time from a slot she no longer owned: victim #1
  // paid in full and received nothing, while Mallory banked both payments.
  const { p: M, sock: MS } = await spawnPlayer('Mallory');
  const { p: V1 } = await spawnPlayer('Victimone');
  const { p: V2 } = await spawnPlayer('Victimtwo');
  for (const [pl, x] of [[M, 60], [V1, 61], [V2, 62]]) teleport(pl, 'drey', x, 60);
  M.char.inv = new Array(20).fill(null);
  addItem(M.char, { b: 'honeycomb', q: 1, s: 4 });
  const mIdx = M.char.inv.findIndex((s) => s && s.b === 'honeycomb');
  M.char.acorns = 0;
  V1.char.acorns = 500;
  V2.char.acorns = 500;

  handleTrade(V1, { a: 'req', name: 'mallory' });
  handleTrade(V2, { a: 'req', name: 'mallory' });
  check(V1.pendingTradeWith === M.id && V2.pendingTradeWith === M.id, 'SEC-1: (setup) Mallory holds two pending trade invites');

  handleTrade(M, { a: 'accept' });            // trade #1 — with V1
  const trade1 = M.tradeId;
  check(!!trade1 && V1.tradeId === trade1, 'SEC-1: (setup) the first accept opens a session');
  handleTrade(M, { a: 'offer', items: [mIdx], acorns: 0 });
  handleTrade(V1, { a: 'offer', items: [], acorns: 500 });
  handleTrade(M, { a: 'confirm' });           // Mallory's side of trade #1 is now confirmed:true

  // THE ATTACK: a second accept while already mid-trade.
  MS.clear();
  handleTrade(M, { a: 'accept' });
  check(M.tradeId === trade1, 'SEC-1(a): a second accept while already trading does NOT overwrite tradeId');
  check(V2.tradeId === 0, 'SEC-1(a): the second requester is never pulled into a session');
  check(!S.trades.has(V2.tradeId), 'SEC-1(a): no second trade object is created');
  check(/already trading/i.test(MS.last('toast')?.msg || ''), 'SEC-1(a): the second accept is refused with a toast');
  check([...S.trades.values()].filter((t) => t.a.id === M.id || t.b.id === M.id).length === 1,
    'SEC-1(a): Mallory is party to exactly one trade session');

  // Settle trade #1 legitimately — it must pay out exactly once.
  handleTrade(V1, { a: 'confirm' });
  check(M.char.acorns === 500, `SEC-1: Mallory is paid exactly once (${M.char.acorns}, not 1000)`);
  check(V1.char.acorns === 0 && V1.char.inv.some((s) => s && s.b === 'honeycomb'), 'SEC-1: victim #1 pays 500 and RECEIVES the item (not robbed)');
  check(!M.char.inv.some((s) => s && s.b === 'honeycomb'), 'SEC-1: Mallory no longer holds the traded item (no dupe)');
  check(V2.char.acorns === 500, 'SEC-1: the bystander is untouched');
  check(!M.tradeId && !V1.tradeId && !S.trades.has(trade1), 'SEC-1: the session is torn down after settlement');

  // SEC-1(b): the invite pointers must not survive the session, or the next accept opens an
  // unrequested trade (and re-arms the double-accept race).
  check(M.pendingTradeWith === 0 && V1.pendingTradeWith === 0 && V2.pendingTradeWith === 0,
    'SEC-1(b): pendingTradeWith is cleared on every side once a trade settles');
  handleTrade(M, { a: 'accept' });
  check(!M.tradeId, 'SEC-1(b): an accept with no live invite opens nothing');

  // ...and on cancel, and on disconnect.
  handleTrade(V2, { a: 'req', name: 'mallory' });
  handleTrade(M, { a: 'accept' });
  check(!!M.tradeId, 'SEC-1(b): (setup) a fresh trade opens after the previous one closed');
  handleTrade(M, { a: 'cancel' });
  check(M.pendingTradeWith === 0 && V2.pendingTradeWith === 0, 'SEC-1(b): cancel clears pendingTradeWith on BOTH sides');
  handleTrade(V1, { a: 'req', name: 'mallory' });
  game.leaveWorld(V1);
  check(M.pendingTradeWith === 0 && !M.tradeId, 'SEC-1(b): disconnecting an inviter leaves no dangling pointer');
}

// ---------------------------------------------------------------------------
console.log('SEC-1(c/d): settlement aborts on an emptied offered slot; no item is ever dropped');
{
  // Confirm used to re-resolve the offered indices with `.filter(Boolean)` — a slot that emptied
  // between offer and settle silently contributed NOTHING while the swap completed anyway, so the
  // partner paid full price for a phantom item. TRADE_LOCKED is the front door; this is the
  // settlement backstop that has to hold even if some path slips past it.
  const { p: X, sock: XS } = await spawnPlayer('Escrowe');
  const { p: Y } = await spawnPlayer('Buyerly');
  teleport(X, 'drey', 70, 70);
  teleport(Y, 'drey', 71, 70);
  X.char.inv = new Array(20).fill(null);
  addItem(X.char, { b: 'honeycomb', q: 1, s: 6 });
  const xIdx = X.char.inv.findIndex((s) => s && s.b === 'honeycomb');
  X.char.acorns = 0;
  Y.char.acorns = 300;

  handleTrade(Y, { a: 'req', name: 'escrowe' });
  handleTrade(X, { a: 'accept' });
  const sessId = X.tradeId;
  handleTrade(X, { a: 'offer', items: [xIdx], acorns: 0 });
  handleTrade(Y, { a: 'offer', items: [], acorns: 300 });
  handleTrade(X, { a: 'confirm' });

  X.char.inv[xIdx] = null; // the offered slot empties out from under the confirmed offer
  const yInvBefore = JSON.stringify(Y.char.inv);
  XS.clear();
  handleTrade(Y, { a: 'confirm' });

  check(Y.char.acorns === 300, 'SEC-1(c): the buyer does NOT pay for a vanished item');
  check(X.char.acorns === 0, 'SEC-1(c): the seller is not paid for a vanished item');
  check(JSON.stringify(Y.char.inv) === yInvBefore, 'SEC-1(c): nothing lands in the buyer\'s pack');
  check(!S.trades.has(sessId) && !X.tradeId && !Y.tradeId, 'SEC-1(c): the trade is ABORTED and torn down, not silently settled');
  check(/no longer in the pack/i.test(XS.last('toast')?.msg || ''), 'SEC-1(c): both sides are told why the trade died');

  // SEC-1(d): a legitimate swap into a bag with exactly one free slot still lands the item —
  // place() now reports failure instead of dropping the incoming item on the floor.
  const { p: Z } = await spawnPlayer('Packedy');
  teleport(X, 'drey', 70, 70);
  teleport(Z, 'drey', 71, 70);
  X.char.inv = new Array(20).fill(null);
  addItem(X.char, { b: 'honeycomb', q: 1, s: 7 });
  const xIdx2 = X.char.inv.findIndex((s) => s && s.b === 'honeycomb');
  Z.char.inv = new Array(20).fill(null).map((_, i) => (i === 19 ? null : { b: 'scrap', q: 1, s: 100 + i }));
  const zFilled = Z.char.inv.filter(Boolean).length;
  X.char.acorns = 0; Z.char.acorns = 100;
  handleTrade(Z, { a: 'req', name: 'escrowe' });
  handleTrade(X, { a: 'accept' });
  handleTrade(X, { a: 'offer', items: [xIdx2], acorns: 0 });
  handleTrade(Z, { a: 'offer', items: [], acorns: 100 });
  handleTrade(X, { a: 'confirm' });
  handleTrade(Z, { a: 'confirm' });
  check(Z.char.inv.some((s) => s && s.b === 'honeycomb'), 'SEC-1(d): an item traded into the last free slot is SEATED, never dropped');
  check(Z.char.inv.filter(Boolean).length === zFilled + 1, 'SEC-1(d): the receiver keeps everything they already had');
  check(X.char.acorns === 100 && Z.char.acorns === 0, 'SEC-1(d): acorns settle through the guarded wallet');
  check(!X.char.inv[xIdx2], 'SEC-1(d): the sender\'s offered slot is emptied exactly once');
}

// ---------------------------------------------------------------------------
console.log('SEC-2: prototype-key hire cannot NaN the wallet (infinite free purchases)');
{
  // `MERC_TIERS[tierId]` with a client string resolved INHERITED keys: '__proto__' returned
  // Object.prototype — truthy, so `if (!tier)` passed — with `tier.cost === undefined`, so
  // `acorns -= undefined` made the wallet NaN. Every price gate is `acorns < price`, and NaN
  // compares false against everything, so from that moment on EVERYTHING in the game was free.
  const { p: W } = await spawnPlayer('Walleta');
  W.char.level = 5;
  recompute(W);
  W.char.acorns = 500;
  game.placeInZone(W, 'drey');
  const capt = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  W.x = capt.x; W.z = capt.z; W.elev = capt.elev;

  for (const evil of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
    game.handleHire(W, evil);
    check(Number.isFinite(W.char.acorns), `SEC-2: hire('${evil}') leaves the wallet FINITE`);
    check(W.char.acorns === 500, `SEC-2: hire('${evil}') does not move acorns (${W.char.acorns})`);
    check(!companionOf(W), `SEC-2: hire('${evil}') spawns no companion`);
  }

  // The wallet still gates real purchases afterwards (the whole point of the exploit).
  W.char.acorns = 10;
  game.handleHire(W, 'recruit');
  check(!companionOf(W) && W.char.acorns === 10, `SEC-2: price gates still bite after the attack (${MERC_TIERS.recruit.cost} 🌰 hire refused with 10)`);
  W.char.acorns = 500;
  game.handleHire(W, 'veteran');
  check(!!companionOf(W) && W.char.acorns === 500 - MERC_TIERS.veteran.cost, 'SEC-2: a legitimate hire still debits the correct amount');

  // The wallet helper itself refuses a poisoned debit rather than propagating it.
  const { spendAcorns, adjustAcorns } = await import('../server/loot.js');
  const purse = { name: 'Purse', acorns: 100 };
  check(spendAcorns(purse, undefined) === false && purse.acorns === 100, 'SEC-2: spendAcorns refuses an undefined cost');
  check(spendAcorns(purse, NaN) === false && purse.acorns === 100, 'SEC-2: spendAcorns refuses a NaN cost');
  check(spendAcorns(purse, 500) === false && purse.acorns === 100, 'SEC-2: spendAcorns refuses a debit you cannot afford');
  check(spendAcorns(purse, 40) === true && purse.acorns === 60, 'SEC-2: spendAcorns applies an affordable debit');
  check(adjustAcorns(purse, -100) === false && purse.acorns === 60, 'SEC-2: adjustAcorns never lets a balance go negative');
  const poisoned = { name: 'Poisoned', acorns: NaN };
  check(adjustAcorns(poisoned, 5) === false && poisoned.acorns === 0, 'SEC-2: an already-NaN wallet is healed to 0, not compounded');
}

// ---------------------------------------------------------------------------
console.log('SEC-3: slot 20+ of an upgraded (Cheek Pouch) bag can be equipped');
{
  // equipFromSlot called invSlot(i) with the DEFAULT size (INV_SIZE=20) instead of the pack's real
  // length, so after a Cheek Pouch upgrade (24–36 slots) `{t:'equip',i:21}` returned -1 and the
  // equip silently no-opped — gear in the new slots was unusable.
  const { applyPouchUpgrade } = await import('../server/loot.js');
  const { p: Ch } = await spawnPlayer('Cheeksy');
  check(applyPouchUpgrade(Ch.char), 'SEC-3: (setup) a Cheek Pouch upgrade applies');
  check(Ch.char.inv.length >= 24, `SEC-3: (setup) the pack grew past 20 slots (${Ch.char.inv.length})`);
  Ch.char.equip.weapon = null;
  Ch.char.inv[21] = { b: 'twigSword', r: 0, s: 21 };
  check(game.equipFromSlot(Ch, 21) === true, 'SEC-3: an item in slot 21 of an upgraded bag CAN be equipped');
  check(Ch.char.equip.weapon?.b === 'twigSword', 'SEC-3: the sword actually landed in the weapon slot');
  check(Ch.char.inv[21] === null, 'SEC-3: the source slot is cleared (nothing duplicated)');
  // The bound still holds at the real pack size — one past the end is still refused.
  check(game.equipFromSlot(Ch, Ch.char.inv.length) === false, 'SEC-3: a slot past the real pack size is still refused');
  check(game.equipFromSlot(Ch, -1) === false, 'SEC-3: a negative slot is still refused');
}

// ---------------------------------------------------------------------------
console.log('PB-1: in-combat consumable cooldown (4.5s in combat, 1s out)');
{
  const { p: H } = await spawnPlayer('Healer');
  H.char.inv = new Array(20).fill(null);
  addItem(H.char, { b: 'redBerry', q: 5, s: 9 });
  const berryIdx = () => H.char.inv.findIndex((s) => s && s.b === 'redBerry');
  // in combat → 4.5s cd, and a second use inside the window is rejected
  H.hp = 10;
  H.lastCombatAt = Date.now(); H.consumableCdAt = 0;
  const bIdx = berryIdx();
  game.handleUseItem(H, bIdx);
  const inCd = H.consumableCdAt - Date.now();
  check(H.hp > 10, 'PB-1: a berry heals');
  check(inCd > 4000 && inCd <= 4500, `PB-1: in-combat cooldown is ~4.5s (got ${inCd}ms)`);
  const qtyAfterFirst = H.char.inv[bIdx]?.q ?? 0;
  game.handleUseItem(H, bIdx); // immediate second use — should be refused
  check((H.char.inv[bIdx]?.q ?? 0) === qtyAfterFirst, 'PB-1: a second berry inside the in-combat window is rejected (not consumed)');
  // out of combat → 1s cd
  H.hp = 10; H.lastCombatAt = Date.now() - 10000; H.consumableCdAt = 0;
  game.handleUseItem(H, berryIdx());
  const outCd = H.consumableCdAt - Date.now();
  check(outCd > 500 && outCd <= 1000, `PB-1: out-of-combat cooldown is ~1s (got ${outCd}ms)`);
}

// ---------------------------------------------------------------------------
console.log('PB-6: first-kill-of-day boss drop stamp');
{
  const { p: BK } = await spawnPlayer('Bosswhacker');
  const zone = S.zones.get('warren');
  const today = new Date().toISOString().slice(0, 10);
  check(BK.char.bossDaily === undefined || BK.char.bossDaily.broodmother === undefined, 'PB-6: a fresh char has no boss-daily stamp');
  onEnemyDeath(zone, { type: 'broodmother', x: 0, z: 0, stolen: [] }, BK); // first kill of the day
  check(BK.char.bossDaily?.broodmother === today, 'PB-6: first boss kill stamps bossDaily[type] = today (generous table)');
  const stamp = BK.char.bossDaily.broodmother;
  onEnemyDeath(zone, { type: 'broodmother', x: 0, z: 0, stolen: [] }, BK); // same-day repeat
  check(BK.char.bossDaily.broodmother === stamp, 'PB-6: a second same-day kill keeps the stamp (standing tight table)');
}

// ---------------------------------------------------------------------------
console.log('PB-7: party boss loot (>=15% damage earns an own drop; killer excluded)');
{
  const { p: P1 } = await spawnPlayer('Raider1');
  const { p: P2 } = await spawnPlayer('Raider2');
  handleParty(P1, { a: 'invite', name: 'raider2' });
  handleParty(P2, { a: 'accept' });
  check(!!P1.partyId && P1.partyId === P2.partyId, 'PB-7: two-member party formed');
  // The whack loop runs game.tick() with REAL-clock attack cooldowns, so on a slow run the
  // magpie gets enough wall-time to kill the level-1 bystander — and a dead member is
  // (correctly) excluded from party loot. The test's subject is presence+contribution, not
  // boss-tanking, so make the bystander unkillable for the fight (the killer is already
  // god-moded per swing by whackUntilDead).
  P2.maxHp = 1e6; P2.hp = 1e6;
  const rz = S.zones.get('roots');
  const boss = rz.enemies.find((e) => e.type === 'magpie');
  // Determinism (PB-7 flake fix, part 2): count P2's bonus drop WHEREVER it lands — owner-locked
  // on the floor OR already vacuumed into P2's pack. The nextAbilityAt freeze below killed the
  // fast, SWOOP-blink drift toward P2, but plain CHASE movement remains: whackUntilDead keeps P1
  // at boss.x - 1.5, so the boss walks the -x way — toward P2's fixed spot at boss.x - 4 — swoop
  // or no swoop. On a slow run the real-clock fight lasts long enough for the boss to die inside
  // P2's ~1.4-unit auto-pickup reach, and the freshly-minted bonus drop is instantly sucked into
  // P2's PACK, so a floor-only count never ticks and (a) fails spuriously (machine-speed flake,
  // same family as layercombat.mjs's perf budgets). The sub-test's subject is "did a >=15%
  // contributor earn an owner-locked drop", not where it came to rest — and this floor+pack sum
  // is invariant under auto-pickup (a vacuum moves one item floor → pack), so (b)'s equality
  // check stays exactly as strict. Nothing else can touch the sum during the controlled fight:
  // P2 never acts, P1's kill drops stay owner-locked well past the fight, and stale unowned loot
  // sits at the boss's spot, outside P2's reach.
  const p2LootCount = () =>
    [...rz.loots.values()].filter((l) => l.ownerId === P2.id).length +
    P2.char.inv.reduce((n, s) => n + (s ? s.q || 1 : 0), 0);
  const reviveNear = () => {
    boss.dead = false; boss.hp = boss.maxHp; boss.respawnAt = 0; boss.stolen = []; boss.dmgBy = {};
    // Determinism (PB-7 flake fix): freeze the Magpie's telegraphed-ability timer for the whole
    // controlled fight. whackUntilDead drives game.tick() with REAL-clock ability cooldowns, so on a
    // slow/contended run the boss gets wall-time to SWOOP — and each swoop blinks it onto P1 (who
    // whackUntilDead keeps at boss.x - 1.5), marching the boss the -x way, toward P2's fixed spot.
    // After ~2 swoops the boss dies within ~1 unit of P2, so P2's freshly-minted bonus drop lands
    // inside P2's 1.4-unit auto-pickup radius and is instantly vacuumed into P2's PACK — off the
    // floor — so p2LootCount() (floor loots only) never ticks up and sub-test (a) fails spuriously.
    // (The earlier maxHp=1e6 guard only stopped the OTHER slow-run symptom, the bystander death; it
    // does nothing for this drift-into-pickup one — the live test still flaked ~1 in 4 without this.)
    // A frozen ability timer keeps the boss from BLINKING toward P2, so the drop usually lands the
    // full ~4 units away and stays on the floor. Nothing about the loot RULE is touched. (Ordinary
    // CHASE movement can still walk the boss to P2 on a slow run — the p2LootCount sum above
    // covers that residual drift by counting the drop wherever it lands, floor or pack.)
    boss.nextAbilityAt = Infinity;
    teleport(P1, 'roots', boss.x - 1.5, boss.z);
    teleport(P2, 'roots', boss.x - 4, boss.z); // in SHARE_RANGE (40) but clear of auto-pickup (~1.4)
    P1.char.bossDaily = { magpie: '1970-01-01' }; P2.char.bossDaily = { magpie: '1970-01-01' };
  };
  // (a) member dealt >15% → gets their own owner-locked bonus drop
  reviveNear();
  boss.dmgBy[P2.id] = boss.maxHp * 0.3; // P1's contribution accrues during the whack
  let before = p2LootCount();
  whackUntilDead(P1, boss, rz, 800);
  check(boss.dead, 'PB-7: the party boss is slain');
  check(p2LootCount() > before, 'PB-7: a party member over 15% damage gets their OWN owner-locked drop');
  // (b) member dealt <15% → no bonus
  reviveNear();
  boss.dmgBy[P2.id] = boss.maxHp * 0.05;
  before = p2LootCount();
  whackUntilDead(P1, boss, rz, 800);
  check(boss.dead && p2LootCount() === before, 'PB-7: a party member under 15% damage gets no bonus drop');
}

// ---------------------------------------------------------------------------
console.log('P6a-fix: T4/T5 profession recipes gated on level');
{
  const { p: Smith } = await spawnPlayer('Nutsmithy');
  Smith.char.profs.picked = ['nutsmith', 'forage'];
  Smith.char.profs.xp.nutsmith = 6000; // ~level 12 (cap is now 20)
  const lv = profs.profLevel(6000);
  check(lv >= 11 && lv < 14, `P6a: prof cap extended past 10 — level ${lv} at 6000 xp`);
  addItem(Smith.char, { b: 'scrap', q: 50, s: 1 });
  addItem(Smith.char, { b: 'sapGlob', q: 20, s: 1 });
  addItem(Smith.char, { b: 'shinyButton', q: 10, s: 1 });
  addItem(Smith.char, { b: 'fiber', q: 20, s: 1 });
  Smith.char.acorns = 500;
  standAtStation(Smith, 'drey', 'nutsmith');
  check(game.craft(Smith, 'nutsmith', 'oakenhelm') === true, 'P6a: an Oaken Helm (T4, lv11) crafts at level 12');
  check(Smith.char.inv.some((s) => s && s.b === 'oakenHelm'), 'P6a: the crafted T4 helm lands in the pack');
  check(game.craft(Smith, 'nutsmith', 'moonpiercer') === false, 'P6a: the T5 Moonpiercer recipe (lv14) is refused at level 12');
}

// ---------------------------------------------------------------------------
console.log('P6a-fix: gloom-crawler burrow ambush');
{
  const { p: Diver } = await spawnPlayer('Diver');
  game.placeInZone(Diver, 'hollowdeep'); // walkable spawn
  const hd = S.zones.get('hollowdeep');
  const gc = hd.enemies.find((e) => e.type === 'gloomcrawler');
  check(!!gc, 'P6a: a gloom-crawler prowls the Deep');
  const surfaceX = Diver.x, surfaceZ = Diver.z; // the spot it should telegraph + surface at
  // 10 units away: within the aggro leash (~16) but past the 6-unit burrow trigger; aggro locked
  gc.x = Diver.x + 10; gc.z = Diver.z; gc.dead = false; gc.burrowed = false; gc.burrowCdAt = 0; gc.targetId = Diver.id;
  const hpBefore = gc.hp;
  game.tick(); // distant target → submerge
  check(gc.burrowed === true, 'P6a: a distant target makes the gloom-crawler submerge');
  // unhittable while under — an attack from right on top does nothing
  Diver.x = gc.x; Diver.z = gc.z; Diver.rot = 0; Diver.lastAttackAt = 0;
  game.handleAttack(Diver, 0);
  check(gc.hp === hpBefore, 'P6a: the burrowed gloom-crawler is unhittable');
  // fast-forward the telegraphed resurface
  for (const d of hd.delayed) d.at = Date.now() - 1;
  game.tick();
  check(gc.burrowed === false, 'P6a: it resurfaces after the telegraph');
  check(Math.hypot(gc.x - surfaceX, gc.z - surfaceZ) < 3, 'P6a: it surfaces at the telegraphed spot (where the target was)');
}

// ---------------------------------------------------------------------------
console.log('leaderboard + persistence round-trip');
const sockA2 = S.sockets.get(A.id);
sockA2.clear();
game.handleLeaderboard(A);
const lb = sockA2.last('leaderboard');
check(lb && lb.rows.length >= 2 && lb.rows[0].level >= lb.rows[lb.rows.length - 1].level, 'leaderboard sorted by level');

persistence.markDirty();
persistence.saveAll();
const fileData = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'characters.json'), 'utf8'));
const savedA = fileData.find((c) => c.name === 'Hazelnut');
// the Magpie may have stolen the equipped weapon; after the kill it comes back
// as inventory loot — so accept the crusher in either place
const hasCrusher = savedA && (savedA.equip.weapon?.b === 'oakCrusher' || savedA.inv.some((s) => s && s.b === 'oakCrusher'));
check(!!savedA && savedA.level === A.char.level && hasCrusher, 'character persisted with gear and level');

// ---------------------------------------------------------------------------
console.log('GDD fidelity: dummies, boss rarity, tinker acorns, torches');
// training dummies (GDD 3.3): attackable, indestructible, harmless
const dummies = drey.enemies.filter((e) => e.type === 'dummy');
check(dummies.length === 3, 'three training dummies stand in the Drey');
const dummy = dummies[0];
const killsBefore = A.char.kills;
dummy.maxHp = 5000; // deep pool: A one-shots 80hp by now, which triggers the reset
dummy.hp = 5000;
teleport(A, 'drey', dummy.x - 1.5, dummy.z);
A.rot = Math.atan2(dummy.x - A.x, dummy.z - A.z);
A.lastAttackAt = 0;
game.handleAttack(A);
check(dummy.hp < dummy.maxHp, 'dummy takes damage');
for (let i = 0; i < 60; i++) {
  A.lastAttackAt = 0;
  game.handleAttack(A);
  game.tick();
}
check(!dummy.dead && dummy.hp > 0, 'dummy never dies (resets instead)');
check(A.char.kills === killsBefore, 'dummy kills grant no kill credit');
check(A.hp === A.maxHp || A.hp > 0, 'dummy never fights back');

// P0: the apex Moon-Owl finally has a quest, and tier-5 gear can drop (dead chest row filled)
check(quests.MAIN_QUESTS[8].goal.type === 'moonowl', 'Ch9 hooks the apex Moon-Owl (Legendary Moonpiercer reward)');
// Act II zone 1: The Hollow Deep — chapter 10 + a populated L15-21 zone with its boss
check(quests.MAIN_QUESTS[9].goal.type === 'rotgrub', 'Ch10 "Into the Deep" opens Act II');
// WP-4D: Ch11 "The Rotheart" + Ch12 "The Heartrot" close out Act II.
check(quests.MAIN_QUESTS[10].id === 'main9' && quests.MAIN_QUESTS[10].goal.type === 'hollowed', 'Ch11 "The Rotheart" hooks the new zone\'s fodder');
check(quests.MAIN_QUESTS[11].id === 'main10' && quests.MAIN_QUESTS[11].goal.type === 'heartrot', 'Ch12 "The Heartrot" hooks the Act II finale boss');

// ACT III FOLD — the spine reaches the top of the tree. Old Mast's five Elderwood beats are
// chapters 13-17, and the ONE contract the whole offer path rests on (`chapter` === index + 1) is
// asserted over the entire array rather than spot-checked, because it is what MAIN_QUESTS[chapter]
// means. The length pin moved from 12 to 17 with the fold, then to 21 when chapters 18-21 carried
// the spine off the tree and onto the Stonebough Spur, and ACT IV's own region takes it to 25:
// chapters 22-25 run west into the Shade and finish on Graveclaw at L60, so the journal counts a
// player across every zone the game ships.
check(quests.MAIN_QUESTS.length === 25, 'ACT IV: the spine is 25 chapters (12 before the fold, 17 after it, 21 onto the Spur, and now out to the capstone at L60)');
check(quests.MAIN_QUESTS.every((q, i) => q.chapter === i + 1), 'ACT III FOLD: `chapter` still equals array index + 1 for every entry (the MAIN_QUESTS[char.chapter] contract)');
{
  const folded = [['legsBoughs', 13, 'deliverzone'], ['darkWindings', 14, 'kill'], ['honeyedRoad', 15, 'kill'], ['larderThorns', 16, 'kill'], ['firstDrey', 17, 'kill']];
  for (const [id, ch, kind] of folded) {
    const q = quests.MAIN_QUESTS[ch - 1];
    check(q.id === id && q.chapter === ch && q.giver === 'oldmast' && q.goal.kind === kind,
      `ACT III FOLD: chapter ${ch} is "${id}", Old Mast's, goal kind ${kind}`);
  }
  // Chapters 1-12 are Old Burr's by DEFAULT, not by a field: the absence of `giver` is what the
  // turn-in gate reads to keep its `where === 'oldburr'` string check on them.
  check(quests.MAIN_QUESTS.slice(0, 12).every((q) => q.giver === undefined), 'ACT III FOLD: chapters 1-12 carry no `giver` at all, so their Old Burr turn-in is untouched');
  // ACT IV, chapters 18-21, the Stonebough Spur. Same three facts per row (id, giver, goal kind),
  // because those three are what every rung downstream reads: the offer rung and the marker rung
  // key on `giver`, and turnInQuest's routing keys on `chapter` plus `giver`. Chapter 18 is Old
  // Mast's last word (he names the crossing and hands you to Rowan); 19-21 are Rowan's, at the
  // Crossing, because the Spur has no safe zone and three walks back to the Summit Hold would be
  // the whole act.
  const spur = [['spur1', 18, 'oldmast', 'deliverzone'], ['spur2', 19, 'rowan', 'kill'], ['spur3', 20, 'rowan', 'kill'], ['spur4', 21, 'rowan', 'kill']];
  for (const [id, ch, giver, kind] of spur) {
    const q = quests.MAIN_QUESTS[ch - 1];
    check(q.id === id && q.chapter === ch && q.giver === giver && q.goal.kind === kind,
      `ACT IV: chapter ${ch} is "${id}", ${giver}'s, goal kind ${kind}`);
  }
  // THE ONE GOAL KIND A CHAPTER MAY NEVER CARRY. completeTalkQuest does not touch char.chapter, so
  // a `talk` chapter would complete, be recorded done, and leave the spine frozen on that number
  // forever: no next offer, no journal progress, no way out without a migration. Asserted over
  // the whole spine rather than over the new rows, because the trap is not specific to Act IV.
  check(quests.MAIN_QUESTS.every((q) => q.goal.kind !== 'talk'), 'ACT IV: NO chapter carries a `talk` goal (completeTalkQuest never advances char.chapter, so a talk chapter freezes the spine)');
  // Chapter 21 pays no ITEM on purpose: Stormcrown already drops the Stormfeather at 100%, so an
  // item reward here would hand the same trophy out twice for one corpse.
  check(quests.MAIN_QUESTS[20].rewards.item === undefined && quests.MAIN_QUESTS[20].rewards.xp === 26000,
    'ACT IV: the finale pays 26000 xp and NO item (the Stormfeather is already a guaranteed Stormcrown drop)');
  // The derived view really is a view: the same objects, not a second table to drift from.
  // ACT IV widened it by one. ELDERWOOD_QUESTS is defined as "the chapters whose giver is Old
  // Mast", and chapter 18 is his: he is the one who names the old crossing and sends you west. The
  // filter is left alone rather than narrowed to 13-17, because every importer reads it either
  // id-keyed (the store's catalogue, which overwrites) or as a monotone reward envelope (the band
  // curve, which max()es), so a sixth Warden row cannot move either one. The name is now one
  // chapter wider than the zone it was named after; the DEFINITION is unchanged.
  check(quests.ELDERWOOD_QUESTS.length === 6 && quests.ELDERWOOD_QUESTS.every((q, i) => q === quests.MAIN_QUESTS[12 + i]),
    'ACT III FOLD: ELDERWOOD_QUESTS is a DERIVED VIEW of the spine (identical objects): Old Mast\'s six chapters, 13-17 and 18');
  check(quests.GIVER_CHAINS.oldmast.length === 0 && 'oldmast' in quests.GIVER_CHAINS,
    'ACT III FOLD: Old Mast\'s code chain is empty but the KEY survives, so an owner can still author onto the Warden');
  check(quests.GIVER_CHAINS.rowan.length === 0 && 'rowan' in quests.GIVER_CHAINS,
    'ACT IV: Rowan gets the same empty-chain KEY: her chapters ride the spine, and the key is what lets an owner author onto her');
  // The hand-off breadcrumbs (§3.2, §3.4). Short, the drill-pointer discipline.
  check(quests.questDef('main10').pointer === 'Old Mast waits at the Summit Hold.', 'ACT III FOLD: main10 points the player at Old Mast (the Act II to Act III hand-off)');
  check(quests.questDef('firstDrey').pointer === 'Something on the mountain answered.', 'ACT III FOLD: firstDrey points at the mountain (the Act III to Act IV hand-off)');
  // The Spur's last chapter now CLOSES ACT III rather than the story, so its pointer names Old Burr
// (who narrated the whole thing and never leaves the bottom of the tree) AND then Rowan, who is
// standing on the mountain Act IV happens on. The capstone's own pointer is asserted below.
check(/Old Burr/.test(quests.questDef('spur4').pointer) && /Rowan/.test(quests.questDef('spur4').pointer),
  'ACT III: chapter 21 points back down to Old Burr and then on to Rowan, so the curtain is not the end of the story');
check(quests.questDef('theWatcher').pointer === 'Go home. Old Burr is waiting.', 'ACT IV: the CAPSTONE points back down to Old Burr, where the story started');
}
const deep = S.zones.get('hollowdeep');
check(!!deep && deep.def.level[0] === 15, 'The Hollow Deep is built (L15-21)');
check(deep.enemies.some((e) => e.type === 'rotgrub') && deep.enemies.some((e) => e.type === 'gloomcrawler'), 'rotgrubs + gloom-crawlers prowl the Deep');
check(deep.enemies.some((e) => e.type === 'gnarl'), 'The Gnarl waits at the bottom');
check(deep.chests.length === 3 && deep.chests[0].tier === 5, 'tier-5 chests seed the Deep');
// ZONE REORDER D4 re-baseline: the descent into Act II moved OFF the Hollowed Roots and onto
// the far end of the High Canopy, so the Roots' cracked burrow is gone on purpose. Asserting
// both halves rather than just retargeting the old line — that the Canopy opens it, and that the
// Roots no longer do — because "the descent exists somewhere" was never the point; "you cannot
// cross the L15 frontier without climbing first" is. Walked end to end in travelgates.mjs ZR-3.
check(S.zones.get('canopy').dungeon.exits.some((e) => e.to === 'hollowdeep'), 'the descent opens from the High Canopy (D4)');
check(!S.zones.get('roots').dungeon.exits.some((e) => e.to === 'hollowdeep'), 'and no longer from the Hollowed Roots — no skipping the climb');
const t5bases = new Set(['moonpiercer', 'moonscaleHood', 'moonscaleMantle', 'lunarCharm']);
let sawT5 = false;
for (let i = 0; i < 400 && !sawT5; i++) for (const it of rollChest(5).items) if (t5bases.has(it.b)) sawT5 = true;
check(sawT5, 'a tier-5 chest can roll tier-5 gear (the reserved row is no longer dead)');

// boss drops are guaranteed Fine+ (GDD 3.4)
const { rollGear } = await import('../server/loot.js');
let allFinePlus = true;
for (let i = 0; i < 60; i++) {
  if (rollGear(2, true).r < 2) allFinePlus = false;
}
check(allFinePlus, 'boss gear rolls are always Fine or better');

// tinkering costs acorns (GDD 3.8)
profs.pickProf(A, 'tinker'); // should fail, already has 2 — use B instead
const { p: C } = await spawnPlayer('Tinker');
profs.pickProf(C, 'tinker');
C.char.profs.xp.tinker = 1000; // plenty of levels
addItem(C.char, { b: 'fiber', q: 10, s: 1 });
addItem(C.char, { b: 'shinyButton', q: 3, s: 1 });
C.char.acorns = 5;
// AT THE BENCH before the refusal below, or it would be refused for PROXIMITY and the assertion
// would pass without ever exercising the acorn check it is named for.
standAtStation(C, 'drey', 'tinker');
check(game.craft(C, 'tinker', 'tuft') === false, 'tinker craft rejected without acorns');
C.char.acorns = 50;
check(game.craft(C, 'tinker', 'tuft') === true, 'tinker craft works with acorns');
check(C.char.acorns === 35, `acorn cost deducted (${C.char.acorns}/35)`);

// Maple sells torches; using one grants the light buff (GDD 3.3)
const torchIdx = drey.npcs.find((n) => n.key === 'maple').def.stock.findIndex((s) => s.b === 'torch');
check(torchIdx !== -1, 'Maple stocks Pocket Torches');
C.x = maple.x + 1;
C.z = maple.z;
C.elev = maple.elev || 0;
C.char.acorns = 50;
game.handleBuy(C, maple.id, torchIdx);
const tIdx = C.char.inv.findIndex((s) => s && s.b === 'torch');
check(tIdx !== -1, 'torch purchased');
C.consumableCdAt = 0;
game.handleUseItem(C, tIdx);
check(C.buffs.some((b) => b.k === 'light'), 'torch grants the light buff');

// ---------------------------------------------------------------------------
console.log('true bridges: walkable across AND underneath (server-validated)');
// TREEHOUSE DREY: the old NE deck (x47-51, y30-32 at height 6) is gone with the slabs. Its
// replacement is the Roots Tree's Watch ring, whose north row (x69-74, y43) and south row
// (x69-74, y48) are both walk-under deck at exactly height 6 over ground 0, which is the same
// two-layer shape this section needs: a top to walk across and a floor to walk under.
const bx = (71 + 0.5) * 2;
const bz = (43 + 0.5) * 2;
teleport(A, 'drey', bx, bz);
A.elev = 0; // squirrel on the ground UNDER the bridge
A.lastMoveAt = Date.now() - 100;
game.handleMove(A, [bx + 0.6, bz, 0, 1]);
check(Math.abs(A.x - (bx + 0.6)) < 0.01 && A.elev === 0, 'walked along the ground beneath the bridge');
A.x = bx;
A.z = bz;
A.elev = 6; // squirrel ON the bridge slab
A.lastMoveAt = Date.now() - 100;
game.handleMove(A, [bx + 0.6, bz, 0, 1]);
check(Math.abs(A.x - (bx + 0.6)) < 0.01 && A.elev === 6, 'walked across the top of the bridge');
A.x = bx;
A.z = (48 + 0.5) * 2; // the Watch ring's southern row, elev 6, with open ground at y49 below it
A.elev = 6;
A.lastMoveAt = Date.now() - 100;
const edgeZ = A.z;
game.handleMove(A, [A.x, A.z + 2.2, 0, 1]); // try to RUN off the south edge
check(A.elev === 6 && Math.abs(A.z - edgeZ) < 0.01, 'running off the bridge edge is blocked (the bumper holds)');
game.handleJump(A); // deliberate leap
A.lastMoveAt = Date.now() - 100;
game.handleMove(A, [A.x, A.z + 2.2, 0, 1]);
// (the 2.2 ask is clamped to speed·dt·1.5 ≈ 1.05 — what matters is that the leap MOVED, where
// the grounded attempt above did not)
check(A.z > edgeZ + 0.5, 'jumping off the bridge edge is allowed (leaps clear the bumper)');
// ...and the LAYER now waits for the landing, instead of re-grounding the instant the leap
// clears the slab (HZ-PlatformFall). This assertion used to read `A.elev === 0` — i.e. the
// server declared the squirrel to be standing on the plaza while it was still at the top of
// its arc. That was the bug: the march applied resolveHeight, a grounded rule, to an airborne
// body, and nothing ever corrected it because {t:'fell'} carried no layer. A body in the air
// keeps its take-off layer; handleFell's `y` is what puts it down. See test/platformfall.mjs.
check(A.elev === 6, 'mid-arc the server holds the take-off layer (a projectile is not standing on anything)');
game.handleFell(A, 6, 0); // touchdown on the plaza — the layer the client's arc actually reached
check(A.elev === 0, 'the landing report puts the leaper on the ground below (a non-lethal fall)');
// layer invariant: walking under the Crown (L3) stays on the ground — you can't
// be walked up onto the third story (you must climb a ramp or arrive there).
{
  const { resolveHeight, tileToWorld } = await import('../shared/dungeon.js');
  const dd = S.zones.get('drey').dungeon;
  // TREEHOUSE DREY: the Crown is now the Lookout Oak's own ring, so the walk-under sample
  // moves from the old slab to (33,55), the Almanac cell on the Crown's south arc.
  const cw = tileToWorld(33, 55); // a walk-under Crown tile (ground + L3 ring)
  check(resolveHeight(dd, cw.x, cw.z, 0) === 0, 'a grounded squirrel under the Crown stays on the ground, not L3');
  check(resolveHeight(dd, cw.x, cw.z, 9) === 9, 'a squirrel already on the Crown stays on L3');
}

console.log('explicit pickup + seeded equip summary + deliver-to-zone');
// explicit pickup message (GDD 3.1)
const { dropLoot } = await import('../server/loot.js');
const { equipSummary } = await import('../server/loot.js');
teleport(A, 'drey', 40, 40);
const dropped = dropLoot(drey, { b: 'redBerry', q: 2, s: 1 }, 60, 60, 0); // far away
const berriesB4 = countOf(A.char, 'redBerry');
game.handlePickup(A, dropped.id);
check(countOf(A.char, 'redBerry') === berriesB4, 'pickup rejected when out of reach');
A.x = dropped.x;
A.z = dropped.z;
game.handlePickup(A, dropped.id);
check(countOf(A.char, 'redBerry') === berriesB4 + 2, 'explicit pickup grabs the loot');
check(!drey.loots.has(dropped.id), 'loot removed from the ground');

// equip summary carries the seed for palette variation (GDD 3.11)
const eqSum = equipSummary(A.char);
check(Object.values(eqSum).every((v) => v.length === 3), 'equip summary is [base, rarity, seed]');

// deliver-to-zone side quest (GDD 3.9)
quests.board.length = 0;
quests.board.push({ kind: 'deliverzone', zone: 'cellar', n: 1, xp: 90, acorns: 40, id: 'sideDZ', name: 'Supply run: The Mossy Cellar', text: 't' });
const { p: D } = await spawnPlayer('Courier');
game.placeInZone(D, 'drey'); // graduate past the tutorial hollow for the portal-travel test
game.acceptQuest(D, 'sideDZ');
check(countOf(D.char, 'parcel') === 1, 'supply run hands over a parcel');
// walk through the actual portals: full travel wiring including the zone-enter hook.
//
// ZONE REORDER re-baseline: this used to step straight onto the Drey's cellar door. That door
// is now the bolted HATCH (D3) — a fresh courier is refused by portal.flagGate, which is the
// gate working, not a break. The courier walks the real spine instead
// (Drey → Meadow → Bramblewood → Cellar), which is both honest and strictly more wiring than
// the single hop it replaces. The hatch's own behaviour is covered in test/travelgates.mjs ZR-2
// against the committed baked levels; this fixture is about deliver-to-zone.
for (const leg of ['meadow', 'bramblewood', 'cellar']) {
  const door = S.zones.get(D.zone).portals.find((pt) => pt.to === leg && !pt.temp);
  check(!!door, `courier finds the ${D.zone} → ${leg} door`);
  if (!door) break;
  D.x = door.x;
  D.z = door.z;
  D.elev = door.elev || 0;
  D.portalLockUntil = 0;
  game.tick();
}
check(D.zone === 'cellar', 'courier traveled the spine through the actual portals');
check(D.char.quests.active.sideDZ.n === 1, 'entering the zone with the parcel completes the leg');
teleport(D, 'drey', 0, 0);
const board2 = drey.npcs.find((n) => n.key === 'noticeboard');
D.x = board2.x + 1;
D.z = board2.z;
D.elev = board2.elev || 0;
check(quests.turnInQuest(D, 'sideDZ', 'board') === true, 'supply run turned in at the board');
check(countOf(D.char, 'parcel') === 0, 'parcel consumed');
quests.refillBoard();

console.log('carvings: spend acorns to leave a mark on the Great Oak');
teleport(A, 'drey', 0, 0);
const carveStation = drey.npcs.find((n) => n.key === 'carve');
A.x = carveStation.x;
A.z = carveStation.z;
A.elev = carveStation.elev || 0;
A.char.acorns = 10;
const beforeCarves = persistence.getWorld().carvings.length;
game.handleCarveDo(A, '  hello   oak!!  ');
check(A.char.acorns === 5, 'carving deducted 5 acorns');
const wc = persistence.getWorld().carvings;
check(wc.length === beforeCarves + 1, 'carving was recorded');
check(wc[wc.length - 1].text === 'hello oak!!' && wc[wc.length - 1].by === A.char.name, 'carving normalized + attributed');
A.char.acorns = 10;
game.handleCarveDo(A, 'fuck this');
check(A.char.acorns === 10 && persistence.getWorld().carvings.length === beforeCarves + 1, 'profane carving rejected, not charged');

console.log('acorn shrine: communal world goal + blessing on completion');
teleport(A, 'drey', 0, 0);
const shrineStation = drey.npcs.find((n) => n.key === 'shrine');
A.x = shrineStation.x;
A.z = shrineStation.z;
A.elev = shrineStation.elev || 0;
game.handleInteract(A, shrineStation.id);
check(!!sockA.last('shrine'), 'the shrine opens its panel on interact (F)');
game.maybeDailyReset(Date.now());
const shrine0 = persistence.getWorld().shrine;
shrine0.progress = 0;
shrine0.donors = {};
shrine0.goal = 30; // small goal so the test can complete it
A.char.acorns = 100;
A.buffs = [];
game.handleShrineDonate(A, 20);
check(persistence.getWorld().shrine.progress === 20 && A.char.acorns === 80, 'offering adds to the shrine + deducts acorns');
check(persistence.getWorld().shrine.donors[A.char.name] === 20, 'donor total is tracked');
game.handleShrineDonate(A, 20); // crosses the goal (40 >= 30)
check(persistence.getWorld().shrine.progress === 40, 'overflow still counts toward the goal');
check(A.buffs.some((b) => b.k === 'dmg'), 'completing the shrine blesses online squirrels');

console.log('heart of the oak: the First Acorn relic gives a one-time gift');
teleport(A, 'oakheart', 0, 0);
const oakZone = S.zones.get('oakheart');
const relicStation = oakZone.npcs.find((n) => n.key === 'relic');
A.x = relicStation.x;
A.z = relicStation.z;
A.elev = relicStation.elev || 0;
A.char.relicSeen = false;
const acornsB4Relic = A.char.acorns;
game.handleInteract(A, relicStation.id);
check(!!sockA.last('relic'), 'the relic opens its lore panel on interact');
check(A.char.acorns === acornsB4Relic + 40 && A.char.relicSeen, 'first visit grants the founder gift');
game.handleInteract(A, relicStation.id);
check(A.char.acorns === acornsB4Relic + 40, 'no second gift on revisit');

console.log('portals carry their layer so doors only fire on the right floor');
{
  const drey = S.zones.get('drey');
  const byTo = (to) => drey.portals.find((p) => p.to === to);
  check(byTo('meadow').elev === 0 && byTo('oakheart').elev === 0, 'ground doors sit at elev 0');
  check(byTo('roost').elev >= 8, 'the Lookout Oak door sits up on the Crown (L3), not the ground');
  const elevs = (id) => S.zones.get(id).portals.map((p) => p.elev).sort((a, b) => a - b);
  check(elevs('oakheart').join() === '0,6,12', 'Heart of the Oak: ground, middle and top doors');
  check(elevs('roost').join() === '0,3', 'Roost: lower and upper doors');
  const dreyRoost = drey.portals.filter((p) => p.to === 'roost').map((p) => p.elev).sort((a, b) => a - b);
  check(dreyRoost.join() === '9,12', 'Drey reaches the Roost from the Crown (L3) and the perch (L4)');
}

console.log('fall damage: scales with the drop, stings but never kills');
{
  A.dead = false;
  A.hp = A.maxHp;
  game.handleFell(A, 12); // a plunge from the highest perch in the Drey
  check(A.hp < A.maxHp, 'a big fall takes a real chunk of HP');
  check(A.hp >= 1, 'a fall never kills outright');
  const hpAfterBig = A.hp;
  game.handleFell(A, 3); // a short hop off a low deck
  check(A.hp === hpAfterBig, 'a short drop (<=3) is harmless');
  A.hp = 1;
  game.handleFell(A, 12);
  check(A.hp >= 1, 'even at 1 HP a fall cannot kill you');
  A.hp = A.maxHp;
}

console.log('resync: a desynced client can pull a fresh entity roster');
{
  teleport(A, 'cellar', 0, 0);
  game.handleResync(A);
  const rs = sockA.last('resync');
  check(!!rs && rs.zone && Array.isArray(rs.zone.enemies) && Array.isArray(rs.zone.players),
    'resync resends the full zone roster (players + enemies) so missed spawns self-heal');
}

console.log('traveling merchant: rotating stock, here on merchant-days only');
teleport(A, 'drey', 0, 0);
const merch = drey.npcs.find((n) => n.key === 'merchant');
A.x = merch.x;
A.z = merch.z;
A.elev = merch.elev || 0;
A.char.inv = new Array(20).fill(null);
A.char.acorns = 9999;
S.daily = S.daily || {};
S.daily.merchantHere = true;
S.daily.merchant = [{ b: 'wandererCharm', r: 0 }]; // a merchant-exclusive item
game.handleBuy(A, merch.id, 0);
check(countOf(A.char, 'wandererCharm') === 1, 'bought a merchant-exclusive item from the rotating stock');
S.daily.merchantHere = false;
const acornsBeforeGone = A.char.acorns;
game.handleBuy(A, merch.id, 0);
check(A.char.acorns === acornsBeforeGone, 'nothing can be bought once the merchant has moved on');

console.log('world expansion: roaming respawns, grey mobs, new zones');
// a player must be present or the zone is skipped by interest management
const { p: G } = await spawnPlayer('Greybeard');
teleport(G, 'cellar', 999, 999); // far corner: present but not near spawns

// roaming enemy respawn: comes back somewhere else
const roamRat = cellar.enemies.find((e) => e.type === 'rat' && !e.dead);
const oldHome = { x: roamRat.homeX, z: roamRat.homeZ };
roamRat.hp = 0;
roamRat.dead = true;
roamRat.respawnAt = 0;
game.tick();
check(!roamRat.dead, 'rat respawned');
check(Math.hypot(roamRat.homeX - oldHome.x, roamRat.homeZ - oldHome.z) > 0.01, 'rat respawned at a NEW location (anti-farming)');

// roaming acorn respawn
const roamAcorn = cellar.acorns[0];
const oldSpot = { x: roamAcorn.x, z: roamAcorn.z };
roamAcorn.active = false;
roamAcorn.respawnAt = 0;
game.tick();
check(roamAcorn.active, 'acorn respawned');
check(Math.hypot(roamAcorn.x - oldSpot.x, roamAcorn.z - oldSpot.z) > 0.01, 'acorn relocated on respawn');

// bosses keep their lairs
const lairBoss = cellar.enemies.find((e) => e.type === 'ratking');
const lairSpot = cellar.roamSpot(lairBoss);
check(lairSpot.x === lairBoss.homeX && lairSpot.z === lairBoss.homeZ, 'bosses do not roam');

const { hasFloorGeometry: hfg7, heightAt: hat7, hasLineOfSight: los7, worldToTile: w2t7 } = await import("../shared/dungeon.js");
const sees7 = (e) => { const D = cellar.dungeon, t = w2t7(e.x, e.z), u = w2t7(e.x - 7, e.z); return hfg7(D, t.tx, t.ty) && hfg7(D, u.tx, u.ty) && Math.abs(hat7(D, t.tx, t.ty) - hat7(D, u.tx, u.ty)) < 0.1 && los7(D, e.x, e.z, e.x - 7, e.z); };
const aggroRat = cellar.enemies.find((e) => e.type === 'rat' && !e.dead && sees7(e)) || cellar.enemies.find((e) => e.type === 'rat' && !e.dead);
aggroRat.targetId = 0;
G.x = aggroRat.x - 7;
G.z = aggroRat.z;
G.char.level = 20; // 17 levels above: effective aggro 5 < 7 away
game.tick();
check(aggroRat.targetId !== G.id, 'grey mob ignores a high-level squirrel at 7 units');
G.char.level = 3; // even level: full aggro 10 > 7
G.x = aggroRat.x - 7;
G.z = aggroRat.z;
aggroRat.targetId = 0;
game.tick();
check(aggroRat.targetId === G.id, 'same rat aggros an appropriate-level squirrel at 7 units');
teleport(G, 'drey', 0, 0);

// new zones exist, populated, with bosses
const meadow = S.zones.get('meadow');
const canopy = S.zones.get('canopy');
check(!!meadow && !!canopy, 'meadow + canopy zones built');
check(meadow.enemies.some((e) => e.type === 'fieldmouse') && meadow.enemies.some((e) => e.type === 'toadking'), 'meadow has mice and Old Warthopper');
check(canopy.enemies.some((e) => e.type === 'hornet') && canopy.enemies.some((e) => e.type === 'moonowl'), 'canopy has hornets and The Moonowl');
const mouse = meadow.enemies.find((e) => e.type === 'fieldmouse');
check(ENEMY_TYPES[mouse.type].aggro <= 6, 'lowbie enemies have short aggro ranges');

// walk the new drey->meadow portal
const { p: H } = await spawnPlayer('Wanderer');
game.placeInZone(H, 'drey'); // graduate past the tutorial hollow
const meadowPortal = drey.portals.find((pt) => pt.to === 'meadow');
check(!!meadowPortal, 'the Drey has a meadow gate');
H.x = meadowPortal.x;
H.z = meadowPortal.z;
H.portalLockUntil = 0;
game.tick();
check(H.zone === 'meadow', 'walked from the Drey into the Sunlit Meadow');

// boss-fight zone lockdown: portals refuse exit while a boss is engaged
H.x = meadowPortal ? meadow.portals[0].x : 0; // meadow's own gate (back to the Drey)
const meadowExit = meadow.portals[0];
H.x = meadowExit.x; H.z = meadowExit.z; H.portalLockUntil = 0;
const warthopper = meadow.enemies.find((e) => e.type === 'toadking');
meadow.bossLock = warthopper.id; // seal the zone
game.tick();
check(H.zone === 'meadow', 'a boss seal traps players in the zone (portal refused)');
meadow.bossLock = 0; // boss falls
H.x = meadowExit.x; H.z = meadowExit.z; H.portalLockUntil = 0;
game.tick();
check(H.zone === meadowExit.to, 'the portal works again once the seal lifts');

// return-home scroll: warps you to the Drey, but the boss seal blocks it too
teleport(H, 'meadow', meadow.spawnWorld.x, meadow.spawnWorld.z);
H.char.inv[H.char.inv.findIndex((s) => s === null)] = { b: 'returnScroll' };
const scrollIdx = H.char.inv.findIndex((s) => s && s.b === 'returnScroll');
meadow.bossLock = warthopper.id;
game.handleUseItem(H, scrollIdx);
check(H.zone === 'meadow', 'return scroll is blocked while the zone is boss-sealed');
check(!!H.char.inv[scrollIdx], 'a blocked scroll is NOT consumed');
meadow.bossLock = 0;
game.handleUseItem(H, scrollIdx);
check(H.zone === 'drey', 'return scroll warps home to the Drey once the seal lifts');
check(!H.char.inv.some((s) => s && s.b === 'returnScroll'), 'the scroll is consumed on a successful warp');

console.log('ranged weapons (Acorn Slingshot)');
const { p: RS } = await spawnPlayer('Slinger');
teleport(RS, 'meadow', meadow.spawnWorld.x, meadow.spawnWorld.z);
const targetMouse = meadow.enemies.find((e) => e.type === 'fieldmouse' && !e.dead);
// Pin the mouse to the (always-clear, carved-disc) spawn area before aiming — mice
// wander with an unseeded RNG (zone.roamSpot), so by this point in the suite one could
// have drifted behind a tree copse. That's now a legitimate blocked shot (Fix 1: LOS),
// which would make THIS test — which wants a guaranteed-open 6u shot — flaky.
targetMouse.x = meadow.spawnWorld.x;
targetMouse.z = meadow.spawnWorld.z - 3;
addItem(RS.char, { b: 'acornSling', r: 0, s: 1 });
game.equipFromSlot(RS, RS.char.inv.findIndex((s) => s && s.b === 'acornSling'));
check(RS.char.equip.weapon?.b === 'acornSling', 'equipped the Acorn Slingshot');
// stand 6u south of the mouse (well past the 2.8u melee range), same layer, and fire
RS.x = targetMouse.x;
RS.z = targetMouse.z + 6;
RS.elev = heightAtWorld(meadow.dungeon, targetMouse.x, targetMouse.z);
const sockRS = S.sockets.get(RS.id);
sockRS.clear();
RS.lastAttackAt = 0;
const mouseHp0 = targetMouse.hp;
game.handleAttack(RS, Math.atan2(targetMouse.x - RS.x, targetMouse.z - RS.z));
check(targetMouse.hp < mouseHp0, 'ranged attack hits an enemy 6u away (melee only reaches 2.8u)');
check(sockRS.got('ev').some((m) => m.k === 'proj'), 'a projectile event is broadcast for the shot');
// the same range with a melee weapon does NOT connect
addItem(RS.char, { b: 'twigSword', r: 0, s: 1 });
game.equipFromSlot(RS, RS.char.inv.findIndex((s) => s && s.b === 'twigSword'));
RS.lastAttackAt = 0;
const mouseHp1 = targetMouse.hp;
game.handleAttack(RS, Math.atan2(targetMouse.x - RS.x, targetMouse.z - RS.z));
check(targetMouse.hp === mouseHp1, 'a melee weapon at 6u does not reach (ranged gating is real)');

// ---------------------------------------------------------------------------
console.log('treasure chests');
const { p: CH } = await spawnPlayer('Looter');
teleport(CH, 'meadow', 0, 0);
const chest = meadow.chests[0];
CH.x = chest.x;
CH.z = chest.z;
CH.elev = chest.elev;
const chAcorns0 = CH.char.acorns;
const sockCH = S.sockets.get(CH.id);
sockCH.clear();
game.openChest(CH, chest.id);
check(chest.active === false, 'chest opens (becomes inactive)');
check(CH.char.acorns > chAcorns0, 'chest grants acorns');
check(sockCH.got('ev').some((m) => m.k === 'chest' && m.active === false), 'chest-open event is broadcast');
const chAcorns1 = CH.char.acorns;
game.openChest(CH, chest.id);
check(CH.char.acorns === chAcorns1, 'an already-open chest gives nothing (no double-loot)');

// ---------------------------------------------------------------------------
console.log('party system');
const { p: P1 } = await spawnPlayer('Leader');
const { p: P2 } = await spawnPlayer('Buddy');
teleport(P1, 'meadow', 20, 20);
teleport(P2, 'meadow', 21, 20);
handleParty(P1, { a: 'invite', name: 'buddy' });
check(P2.pendingPartyFrom === P1.id, 'party invite reaches the target');
handleParty(P2, { a: 'accept' });
check(!!P1.partyId && P1.partyId === P2.partyId, 'party forms on accept');
// shared XP: a nearby party member gains XP from a kill they didn't land
const km = meadow.enemies.find((e) => e.type === 'fieldmouse' && !e.dead);
P2.x = km.x + 1.4;
P2.z = km.z;
P2.elev = heightAtWorld(meadow.dungeon, km.x, km.z);
const buddyXp0 = P2.char.xp;
whackUntilDead(P1, km, meadow);
check(P2.char.xp > buddyXp0, 'a nearby party member shares the kill XP');
handleParty(P2, { a: 'leave' });
check(!P2.partyId && !P1.partyId, 'leaving disbands a two-person party');

// ---------------------------------------------------------------------------
console.log('bestiary (#10): kill tracking, party assist, thresholds, sanitize, old-save safety');
{
  const mz = S.zones.get('meadow');
  // A lone BAT: bats never spawn in the meadow, so the meadow's own mice/beetles caught by
  // an arc swing can't pollute the `bat` tally — every assertion below is unambiguous.
  const spawnBat = (x, z) => { const e = makeEnemy('bat', x, z, 'meadow'); e.hp = e.maxHp = 40; e.elev = heightAtWorld(mz.dungeon, x, z); mz.enemies.push(e); return e; };
  const { p: BZ } = await spawnPlayer('Beastly');
  teleport(BZ, 'meadow', 22, 22);

  // exactly-once: one death → exactly +1 for the killer
  const bat1 = spawnBat(22, 24);
  check(whackUntilDead(BZ, bat1, mz), 'bestiary: lone bat slain');
  check((BZ.char.bestiary?.bat || 0) === 1, 'bestiary: exactly one kill logged per death');
  const bat2 = spawnBat(22, 24);
  whackUntilDead(BZ, bat2, mz);
  check((BZ.char.bestiary.bat || 0) === 2, 'bestiary: a second death increments the tally to 2');

  // party assist: a NEARBY party member who did not land the blow still logs the kill,
  // mirroring the shared-XP rule (same nearbyPartyMembers loop in damageEnemy).
  const { p: BUD } = await spawnPlayer('Sidekick');
  teleport(BUD, 'meadow', 22, 22);
  handleParty(BZ, { a: 'invite', name: 'sidekick' });
  handleParty(BUD, { a: 'accept' });
  const bat3 = spawnBat(22, 24);
  BUD.x = bat3.x + 1.2; BUD.z = bat3.z; BUD.elev = bat3.elev; // in share range, but not the killer
  const budBefore = BUD.char.bestiary?.bat || 0;
  whackUntilDead(BZ, bat3, mz);
  check((BUD.char.bestiary?.bat || 0) === budBefore + 1, 'bestiary: a nearby party member shares kill credit (assist)');

  // ...and an OUT-of-range party member earns nothing (same gate as XP)
  const { p: FAR } = await spawnPlayer('OutOfRange');
  teleport(FAR, 'meadow', 22, 22);
  handleParty(BZ, { a: 'invite', name: 'outofrange' });
  handleParty(FAR, { a: 'accept' });
  FAR.x = 400; FAR.z = 400; // well outside SHARE_RANGE
  const farBefore = FAR.char.bestiary?.bat || 0;
  const bat4 = spawnBat(22, 24);
  whackUntilDead(BZ, bat4, mz);
  check((FAR.char.bestiary?.bat || 0) === farBefore, 'bestiary: an out-of-range party member earns no kill credit');

  // threshold reveals (server-computed, spoiler-safe): 1→name+lv, 5→weakness, 20→full stats
  const cat = bestiaryFor({ bestiary: { fieldmouse: 1, dungbeetle: 5, rat: 20 } });
  const byType = Object.fromEntries(cat.entries.map((e) => [e.type, e]));
  check(cat.total > 0 && cat.discovered === 3, 'bestiary catalog: discovered count matches killed types');
  check(!!byType.fieldmouse && byType.fieldmouse.name === 'Field Mouse' && byType.fieldmouse.lv === 1 && !byType.fieldmouse.hint && !byType.fieldmouse.stats,
    'bestiary reveal: 1 kill → name + level only');
  check(!!byType.dungbeetle && !!byType.dungbeetle.hint && /SLAM/.test(byType.dungbeetle.hint) && !byType.dungbeetle.stats,
    'bestiary reveal: 5 kills → weakness hint, no full stats yet');
  check(!!byType.rat && !!byType.rat.hint && !!byType.rat.stats && byType.rat.stats.hp === ENEMY_TYPES.rat.hp,
    'bestiary reveal: 20 kills → full stats block');
  check(!byType.magpie, 'bestiary: an unkilled type is never named (undiscovered → silhouette only)');

  // sanitizeChar: clamp + drop-junk + old-save forward-compat, and a STABLE round-trip
  const dirtyChar = { name: 'Dirty', bestiary: { rat: 7, dungbeetle: -3, fieldmouse: 0, ghosttype: 4, ['x'.repeat(50)]: 9 } };
  persistence.sanitizeChar(dirtyChar);
  check(dirtyChar.bestiary.rat === 7, 'bestiary sanitize: a valid count passes through untouched');
  check(dirtyChar.bestiary.dungbeetle === undefined, 'bestiary sanitize: a negative count clamps to 0 → dropped');
  check(dirtyChar.bestiary.fieldmouse === undefined, 'bestiary sanitize: a zero/undiscovered entry is dropped');
  check(dirtyChar.bestiary.ghosttype === 4, 'bestiary sanitize: an unknown enemy type is kept harmlessly (old-save forward-compat)');
  check(dirtyChar.bestiary['x'.repeat(50)] === undefined, 'bestiary sanitize: an over-long key is dropped');
  const rt = JSON.parse(JSON.stringify(dirtyChar));
  persistence.sanitizeChar(rt);
  check(JSON.stringify(rt.bestiary) === JSON.stringify(dirtyChar.bestiary), 'bestiary sanitize: round-trips stably (idempotent)');
  check(persistence.sanitizeChar({ name: 'Nope', bestiary: 'garbage' }).bestiary && Object.keys(persistence.sanitizeChar({ name: 'Nope', bestiary: 'garbage' }).bestiary).length === 0,
    'bestiary sanitize: a garbage-shaped field resets to {}');

  // old save whose enemy type was later renamed/removed: catalog build skips it, never crashes
  const oldCat = bestiaryFor({ bestiary: { rat: 3, longgoneenemy: 12 } });
  check(oldCat.discovered === 1 && oldCat.entries.every((e) => e.type !== 'longgoneenemy'),
    'bestiary: an unknown enemy type in an old save is skipped cleanly, not crashed');
}

// ---------------------------------------------------------------------------
console.log('MMO combat math: damage ranges, crits, armor mitigation');
const { itemStats, gearTotals, armorMitigation, CRIT_MULT } = await import('../shared/items.js');
// weapons roll deterministic min–max ranges with a DPS line
const wstats = itemStats({ b: 'acornMace', r: 2, s: 777 });
check(wstats.dmgMin > 0 && wstats.dmgMax > wstats.dmgMin, `weapon has a damage range (${wstats.dmgMin}–${wstats.dmgMax})`);
check(Math.abs(wstats.dps - ((wstats.dmgMin + wstats.dmgMax) / 2) / wstats.swingSecs) < 0.01, 'DPS = avg damage / swing time (WoW formula)');
const wstats2 = itemStats({ b: 'acornMace', r: 2, s: 777 });
check(wstats2.dmgMin === wstats.dmgMin && wstats2.dmgMax === wstats.dmgMax, 'same seed -> identical range on every client');
// armor is a rating, not flat subtraction
const astats = itemStats({ b: 'nutshellPlate', r: 2, s: 42 });
check(astats.armor > 0 && astats.def === undefined, 'armor pieces grant an armor rating');
check(armorMitigation(astats.armor, 5) > 0 && armorMitigation(astats.armor, 5) < 0.75, 'mitigation is a percentage with diminishing returns');
check(armorMitigation(999999, 5) === 0.75, 'mitigation caps at 75%');

// live swings roll within the range (and sometimes crit)
const swingDummy = drey.enemies.find((e) => e.type === 'dummy');
teleport(A, 'drey', swingDummy.x - 1.5, swingDummy.z);
A.rot = Math.atan2(swingDummy.x - A.x, swingDummy.z - A.z);
A.buffs = [];
const totalsA = gearTotals(A.char.equip);
const ap2 = 2 * A.char.level;
const expectMin = (totalsA.dmgMin || 4) + ap2;
const expectMax = ((totalsA.dmgMax || 7) + ap2) * CRIT_MULT + 1;
const rolls = new Set();
let inBounds = true;
swingDummy.maxHp = 100000; // never trip the dummy's reset while sampling
for (let i = 0; i < 30; i++) {
  swingDummy.hp = swingDummy.maxHp;
  A.lastAttackAt = 0;
  A.comboHits = 0; // WP-5B: sample BASIC-swing bounds in isolation — reset so no swing is a 3rd-hit combo finisher (the +50% finisher, which can also crit, is covered by the dedicated WP-5B test)
  game.handleAttack(A);
  const dealt = swingDummy.maxHp - swingDummy.hp;
  rolls.add(dealt);
  if (dealt < expectMin || dealt > expectMax) inBounds = false;
}
check(rolls.size > 1, `swing damage varies (${rolls.size} distinct rolls in 30 swings)`);
check(inBounds, 'every roll within [min .. max*crit] bounds');

// incoming damage respects percentage mitigation + variance
recompute(A);
A.hp = A.maxHp;
A.dead = false;
game.damagePlayer(A, 100, { type: 'rat' });
const taken = A.maxHp - A.hp;
const mitA = armorMitigation(A.totals.armor || 0, 3);
check(taken >= Math.floor(100 * 0.85 * (1 - mitA)) && taken <= Math.ceil(100 * 1.15 * (1 - mitA)),
  `incoming 100 dmg mitigated to ${taken} (armor ${A.totals.armor}, ${Math.round(mitA * 100)}%)`);
A.hp = A.maxHp;

console.log('layer gates: no interacting through deck floors');
// NE deck span covers tiles x29-33,y12-14 at height 6 with ground beneath
const deckX = (31 + 0.5) * 2;
const deckZ = (13 + 0.5) * 2;
// 1) acorn on the ground under the deck: deck-walker can't grab it
const testAcorn = drey.acorns[0];
testAcorn.x = deckX;
testAcorn.z = deckZ;
testAcorn.elev = 0;
testAcorn.active = true;
teleport(A, 'drey', deckX, deckZ);
A.elev = 6; // standing on the deck directly above
const acornsHeld = A.char.acorns;
game.tick();
check(testAcorn.active && A.char.acorns === acornsHeld, 'deck-walker cannot vacuum acorns through the floor');
A.elev = 0; // drop to the ground layer
game.tick();
check(!testAcorn.active, 'same spot on the ground layer collects it');

// 2) loot dropped on the deck stays on the deck's layer
A.elev = 6;
const giveIdx = A.char.inv.findIndex((s) => s !== null);
const droppedItem = A.char.inv[giveIdx];
game.handleDropItem(A, giveIdx);
const deckLoot = [...drey.loots.values()].find((l) => l.item === droppedItem);
check(deckLoot && Math.abs(deckLoot.elev - 6) < 0.01, 'deck drops keep the deck elevation');
A.elev = 0; // ground squirrel right below
A.x = deckLoot.x;
A.z = deckLoot.z;
game.handlePickup(A, deckLoot.id);
check(drey.loots.has(deckLoot.id), 'ground squirrel cannot grab deck loot from below');
A.elev = 6;
game.handlePickup(A, deckLoot.id);
check(drey.loots.has(deckLoot.id), 'dropper cannot instantly re-grab their own drop');
deckLoot.dropGuardUntil = 0; // guard expires
game.handlePickup(A, deckLoot.id);
check(!drey.loots.has(deckLoot.id), 'deck squirrel picks it up fine after the drop guard');

// 3) NPCs can't be shopped through the floor (Maple stands on the south deck)
const sockA3 = S.sockets.get(A.id);
A.x = maple.x + 1;
A.z = maple.z;
A.elev = 0; // underneath her deck
sockA3.clear();
game.handleInteract(A, maple.id);
check(!sockA3.last('shop'), 'no shopping through the deck floor');
A.elev = maple.elev || 0;
game.handleInteract(A, maple.id);
check(!!sockA3.last('shop'), 'shop opens on the correct layer');

// 4) enemies can't bite (or be hit) through the floor
const layerDummy = drey.enemies.find((e) => e.type === 'dummy');
layerDummy.x = deckX;
layerDummy.z = deckZ; // dummy on the ground under the deck
layerDummy.hp = layerDummy.maxHp = 5000;
A.x = deckX - 1.5;
A.z = deckZ;
A.elev = 6; // me on the deck above
A.rot = Math.atan2(layerDummy.x - A.x, layerDummy.z - A.z);
A.lastAttackAt = 0;
game.handleAttack(A);
check(layerDummy.hp === layerDummy.maxHp, 'cannot hit enemies through the deck floor');
A.elev = 0;
A.lastAttackAt = 0;
game.handleAttack(A);
check(layerDummy.hp < layerDummy.maxHp, 'same swing lands on the same layer');

console.log('return-to-game resume tokens');
const token = persistence.issueResumeToken(A.char);
check(typeof token === 'string' && token.length >= 32, 'resume token issued');
check(persistence.authenticateResume('Hazelnut', token).ok === true, 'valid token resumes the squirrel');
check(persistence.authenticateResume('Hazelnut', 'deadbeef'.repeat(4)).ok === false, 'bogus token rejected');
const token2 = persistence.issueResumeToken(A.char);
check(persistence.authenticateResume('Hazelnut', token).ok === false, 'old token invalid after rotation');
check(persistence.authenticateResume('Hazelnut', token2).ok === true, 'rotated token works');

// ---------------------------------------------------------------------------
console.log('editor: access model + owner-gated handlers');
const { handleSaveZone, handleNewZone, handleLinkPortal, handleRelinkPortal, handleLevelChatCommand, handleRenameZone, handleDeleteZone } = await import('../server/leveledit.js');
const { serializeDungeon, deserializeDungeon, stringifyLevel } = await import('../shared/levelformat.js');

// -- founder rule: the FIRST squirrel on a fresh world is auto-flagged founder
check(authA.founder === true, 'the first squirrel on a fresh world is flagged founder');
check(game.shouldFound(authA.founder) === true, 'a founder on an ownerless world WOULD be auto-granted (J1 positive)');
const laterAuth = (await spawnPlayer('Latecomer')).auth;
check(laterAuth.founder === false, 'a later squirrel is NOT a founder');

// -- an owner drives the editor handlers; a non-owner is refused with no state change
const { p: Ed, sock: sockEd } = await spawnPlayer('Editorsquirrel');
Ed.isOwner = true;
const zonesBefore = S.zones.size;
handleNewZone(Ed, { name: 'Test Nook', template: 'clearing' });
const madeId = [...S.zones.keys()].find((id) => id.startsWith('m-test-nook'));
check(!!madeId && S.zones.size === zonesBefore + 1, 'handleNewZone creates a new live zone');
check(!!madeId && S.zones.get(madeId).def.name === 'Test Nook', 'the new zone is registered with its name');
// EDITOR E2E C1: a new map is born at level version 1, so the creator's own client (which has never
// heard of the id) fetches its level on arrival instead of throwing in generateZone.
{
  const { levelVersionOf } = await import('../server/state.js');
  check(levelVersionOf(madeId) >= 1, `EDITOR E2E C1: handleNewZone commits the map at lv >= 1 (got ${levelVersionOf(madeId)}), so the arrival's lv makes the client fetch the level`);
  check(S.zones.get(madeId).dungeon.W === 30, 'a new map with no size is the old 30 by 30');
  // EDITOR E2E F4: the creator picks a size; only the offered sizes are accepted
  const n0 = S.zones.size;
  handleNewZone(Ed, { name: 'Wide Glen', template: 'pad', size: 48 });
  const wide = [...S.zones.keys()].find((id) => id.startsWith('m-wide-glen'));
  check(!!wide && S.zones.get(wide).dungeon.W === 48 && S.zones.get(wide).dungeon.H === 48, 'EDITOR E2E F4: New map honours a chosen size (48 by 48)');
  handleNewZone(Ed, { name: 'Huge Glen', template: 'pad', size: 5000 });
  const huge = [...S.zones.keys()].find((id) => id.startsWith('m-huge-glen'));
  check(!!huge && S.zones.get(huge).dungeon.W === 30, 'EDITOR E2E F4: a size that is not on offer falls back to 30');
  check(S.zones.size === n0 + 2, 'both maps were created');
  Ed.zone = madeId;
}
// EDITOR E2E M10: an editor-made map can be published through git. Its export carries its name, and a
// committed copy (gen 'custom') is listed for boot to define, so a fresh deploy builds it.
{
  const fsx = await import('node:fs'); const osx = await import('node:os'); const px = await import('node:path');
  const { committedCustomZones } = await import('../server/levels.js');
  sockEd.clear();
  handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon), mode: 'export' });
  const ex = sockEd.last('zoneexport');
  const exJson = ex && JSON.parse(ex.json);
  check(!!exJson && exJson.gen === 'custom' && exJson.name === 'Test Nook', `EDITOR E2E M10: an editor-made map's export carries gen 'custom' and its name (${exJson && exJson.name})`);
  const dir = fsx.mkdtempSync(px.join(osx.tmpdir(), 'sqw-committed-'));
  try {
    fsx.writeFileSync(px.join(dir, `${madeId}.json`), ex.json);
    fsx.writeFileSync(px.join(dir, 'meadow.json'), JSON.stringify({ id: 'meadow', gen: 'meadow', W: 1, H: 1 }));
    fsx.writeFileSync(px.join(dir, 'index.json'), '[]');
    const listed = committedCustomZones(dir);
    check(listed.length === 1 && listed[0].id === madeId && listed[0].name === 'Test Nook', `EDITOR E2E M10: boot lists the committed custom map, and only it (${JSON.stringify(listed)})`);
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
}
// EDITOR E2E F3: an editor-made map can be renamed (its door signs follow) and deleted (the doors
// into it go too); a shipped map cannot, and a non-owner cannot.
{
  const { ZONE_DEFS } = await import('../shared/dungeon.js');
  handleNewZone(Ed, { name: 'Doomed Glen', template: 'pad' });
  const doomed = [...S.zones.keys()].find((id) => id.startsWith('m-doomed-glen'));
  Ed.zone = 'meadow';
  const md = S.zones.get('meadow').dungeon;
  handleLinkPortal(Ed, { fromTile: { tx: md.spawn.tx - 3, ty: md.spawn.ty }, to: doomed });
  check(S.zones.get('meadow').dungeon.exits.some((e) => e.to === doomed && e.label === 'Doomed Glen'), 'F3 setup: a door from the meadow leads to the new map');
  handleRenameZone(Ed, { zone: doomed, name: 'Bright Glen' });
  check(ZONE_DEFS[doomed].name === 'Bright Glen' && S.zones.get(doomed).def.name === 'Bright Glen', 'EDITOR E2E F3: rename changes the map\'s name');
  check(S.zones.get('meadow').dungeon.exits.some((e) => e.to === doomed && e.label === 'Bright Glen'), 'EDITOR E2E F3: …and the sign on the door that leads to it');
  check(persistence.getCustomZonesCached().some((z) => z.id === doomed && z.name === 'Bright Glen'), 'EDITOR E2E F3: …and the manifest that rebuilds it at boot');
  const { p: Nobody } = await spawnPlayer('Notanowner'); Nobody.isOwner = false;
  handleDeleteZone(Nobody, { zone: doomed });
  check(S.zones.has(doomed), 'EDITOR E2E F3: a non-owner cannot delete a map');
  handleDeleteZone(Ed, { zone: 'meadow' });
  check(S.zones.has('meadow'), 'EDITOR E2E F3: a shipped map cannot be deleted from the editor');
  handleDeleteZone(Ed, { zone: doomed });
  check(!S.zones.has(doomed) && !Object.prototype.hasOwnProperty.call(ZONE_DEFS, doomed), 'EDITOR E2E F3: delete removes the map');
  check(!S.zones.get('meadow').dungeon.exits.some((e) => e.to === doomed), 'EDITOR E2E F3: …and the door that led into it');
  check(!persistence.getCustomZonesCached().some((z) => z.id === doomed), 'EDITOR E2E F3: …and its manifest entry, so it stays gone after a restart');
  Ed.zone = madeId;
}

// link a two-way door from the meadow to the new map → symmetric exits on BOTH sides
Ed.zone = 'meadow';
const meadowD = S.zones.get('meadow').dungeon;
const { levelVersionOf: lvOf } = await import('../server/state.js');
const lvBefore = { meadow: lvOf('meadow'), made: lvOf(madeId) };
handleLinkPortal(Ed, { fromTile: { tx: meadowD.spawn.tx + 2, ty: meadowD.spawn.ty }, to: madeId });
const outExit = S.zones.get('meadow').dungeon.exits.find((e) => e.to === madeId);
const backExit = S.zones.get(madeId).dungeon.exits.find((e) => e.to === 'meadow');
check(!!outExit && !!backExit, 'handleLinkPortal writes a door on BOTH maps');
check(!!(outExit && backExit && outExit.toTile && backExit.toTile), 'both doors carry a return toTile');
// EDITOR E2E C3/C4: a link goes through commitLevel on both maps, so both level versions move and
// the owner's client (travelled back in) refetches the map WITH its new door. It used to skip the
// bump: the editor showed no door, and its next Save deleted the door from the server.
check(lvOf('meadow') > lvBefore.meadow && lvOf(madeId) > lvBefore.made, `EDITOR E2E C3: a link bumps both maps' level versions (meadow ${lvBefore.meadow}→${lvOf('meadow')}, new map ${lvBefore.made}→${lvOf(madeId)})`);
{
  const madeD = S.zones.get(madeId).dungeon;
  const cheb = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  const isDoor = (d, t) => (d.exits || []).some((e) => e.tx === t.tx && e.ty === t.ty);
  // EDITOR E2E M7: the return door keeps off the spawn (2+ tiles), and each door lands you BESIDE
  // the far door (the hand-authored convention), never on it, so an arrival is not carried back out.
  check(cheb(backExit, madeD.spawn) >= 2, `EDITOR E2E M7: the return door stands 2+ tiles from the spawn (at ${cheb(backExit, madeD.spawn)})`);
  check(cheb(outExit.toTile, backExit) === 1 && !isDoor(madeD, outExit.toTile), 'EDITOR E2E M7: the near door lands you one tile beside the return door, not on a door');
  check(cheb(backExit.toTile, outExit) === 1 && !isDoor(S.zones.get('meadow').dungeon, backExit.toTile), 'EDITOR E2E M7: the return door lands you one tile beside the near door, not on a door');
  // re-linking the SAME near tile replaces the pairing instead of stacking a second return door
  handleLinkPortal(Ed, { fromTile: { tx: outExit.tx, ty: outExit.ty }, to: madeId });
  const backs = S.zones.get(madeId).dungeon.exits.filter((e) => e.to === 'meadow');
  const outs = S.zones.get('meadow').dungeon.exits.filter((e) => e.to === madeId);
  check(backs.length === 1 && outs.length === 1, `EDITOR E2E M7: re-linking a door replaces its pairing (return doors ${backs.length}, near doors ${outs.length})`);
}

// editor-correctness: MOVING a door must relink the FAR side. The editor moves the local exit
// in its own dungeon and pushes the far-side fix through {t:'relinkportal'} → handleRelinkPortal
// repoints the paired return door's toTile from the old local tile to the new one.
{
  Ed.zone = 'meadow';
  const near = S.zones.get('meadow').dungeon.exits.find((e) => e.to === madeId);
  const oldTile = { tx: near.tx, ty: near.ty };
  const newTile = { tx: near.tx + 3, ty: near.ty + 1 };
  const cheb = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  const back0 = S.zones.get(madeId).dungeon.exits.find((e) => e.to === 'meadow');
  check(cheb(back0.toTile, oldTile) <= 1, 'relink setup: the far door lands beside the local door’s current tile');
  handleRelinkPortal(Ed, { to: madeId, oldTile, newTile });
  const backExit2 = S.zones.get(madeId).dungeon.exits.find((e) => e.to === 'meadow');
  check(!!backExit2 && cheb(backExit2.toTile, newTile) <= 1, 'handleRelinkPortal repoints the far-side return door to land beside the new tile');
  const after2 = { ...backExit2.toTile };
  // a non-owner is refused with no state change; an unknown far zone is a harmless no-op
  const nonOwner = (await spawnPlayer('Trespasser')).p; nonOwner.zone = 'meadow';
  handleRelinkPortal(nonOwner, { to: madeId, oldTile: newTile, newTile: { tx: 1, ty: 1 } });
  const backExit3 = S.zones.get(madeId).dungeon.exits.find((e) => e.to === 'meadow');
  check(backExit3.toTile.tx === after2.tx && backExit3.toTile.ty === after2.ty, 'handleRelinkPortal ignores a non-owner (far side unchanged)');
  handleRelinkPortal(Ed, { to: 'no-such-zone', oldTile: newTile, newTile: { tx: 2, ty: 2 } });
  const backExit4 = S.zones.get(madeId).dungeon.exits.find((e) => e.to === 'meadow');
  check(backExit4.toTile.tx === after2.tx && backExit4.toTile.ty === after2.ty, 'handleRelinkPortal is a no-op for an unknown far zone');
  Ed.zone = madeId; // restore for the savezone checks below
}

// editor-correctness: an authored NPC/station facing (poi.rot) flows to the client verbatim
// through publicNpc, and a hostile/non-finite value is dropped (sanitized) so it never renders.
{
  const npcDef = { name: 'Sprig', title: '', kind: 'townsfolk', look: null };
  const facing = publicNpc({ id: 'n1', key: 'sprig', kind: 'npc', def: npcDef, x: 0, z: 0, elev: 0, rot: 1.25 });
  check(facing.rot === 1.25, 'publicNpc carries an authored NPC facing to the client');
  const noFacing = publicNpc({ id: 'n2', key: 'sprig', kind: 'npc', def: npcDef, x: 0, z: 0, elev: 0 });
  check(!('rot' in noFacing), 'publicNpc omits rot when unset (sparse — a stale client renders its default)');
  const hostile = publicNpc({ id: 'n3', key: 'sprig', kind: 'npc', def: npcDef, x: 0, z: 0, elev: 0, rot: NaN });
  check(!('rot' in hostile), 'publicNpc drops a non-finite facing (sanitized)');
}

// savezone: a beatable edit saves; an unbeatable one and a malformed one are refused
Ed.zone = madeId;
sockEd.clear();
handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
check(sockEd.last('zonesaved') && sockEd.last('zonesaved').ok === true, 'handleSaveZone accepts a beatable edit');
sockEd.clear();
const walled = { ...S.zones.get(madeId).dungeon, tiles: new Uint8Array(S.zones.get(madeId).dungeon.tiles.length) }; // all-walls → nothing reachable
handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(walled) });
check(sockEd.last('zonesaved') && sockEd.last('zonesaved').ok === false && /beatable/i.test(sockEd.last('zonesaved').reason || ''), 'handleSaveZone rejects an unbeatable edit');
sockEd.clear();
handleSaveZone(Ed, { zone: madeId, dungeon: { W: 0, H: 0, tiles: 'garbage' } });
check(sockEd.last('zonesaved') && sockEd.last('zonesaved').ok === false, 'handleSaveZone rejects malformed level data');
// EDITOR E2E C2: a save of a DIFFERENT map under this map's name is refused and writes nothing.
// (The broken ＋ New map path saved the First Hollow, 44x44, over a 30x30 new map.)
{
  const live = S.zones.get(madeId);
  const before = stringifyLevel(serializeDungeon(live.dungeon));
  sockEd.clear();
  handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get('meadow').dungeon) });
  const r = sockEd.last('zonesaved');
  check(r && r.ok === false && /different map/i.test(r.reason || ''), `EDITOR E2E C2: handleSaveZone refuses another map's dungeon under this map's name (${r && r.reason})`);
  check(stringifyLevel(serializeDungeon(S.zones.get(madeId).dungeon)) === before, 'EDITOR E2E C2: …and the map is untouched');
}

// REVIEW.md L12 — the untested half of the owner gate. Every other editor handler has its
// non-owner case asserted; savezone, the one that WRITES THE LEVEL DOCUMENT, did not. Assert
// both halves of the refusal: the reply says "not authorized", and — the part that actually
// matters — the live zone is byte-for-byte untouched and its version never moved.
{
  const { p: Sneak, sock: sockSneak } = await spawnPlayer('Sneakysquirrel');
  Sneak.isOwner = false;
  Sneak.zone = madeId;
  const live = S.zones.get(madeId);
  const before = stringifyLevel(serializeDungeon(live.dungeon));
  const lvBefore = live.lv;
  const histBefore = persistence.listLevelHistory(madeId).length;
  const hostile = deserializeDungeon(JSON.parse(before));
  hostile.tiles.fill(1); // an obviously-different document, so "unchanged" means something
  sockSneak.clear();
  handleSaveZone(Sneak, { zone: madeId, dungeon: serializeDungeon(hostile) });
  const reply = sockSneak.last('zonesaved');
  check(!!reply && reply.ok === false && /authoriz/i.test(reply.reason || ''), 'SEC: handleSaveZone refuses a NON-OWNER savezone (REVIEW.md L12)');
  check(stringifyLevel(serializeDungeon(S.zones.get(madeId).dungeon)) === before, 'SEC: a refused non-owner savezone leaves the live zone document byte-identical');
  check(S.zones.get(madeId).lv === lvBefore, 'SEC: a refused non-owner savezone does not bump the level version');
  check(persistence.listLevelHistory(madeId).length === histBefore, 'SEC: a refused non-owner savezone writes no history snapshot');
  // and export — the read-only mode — is gated by the very same check, not just the write path
  sockSneak.clear();
  handleSaveZone(Sneak, { zone: madeId, dungeon: serializeDungeon(hostile), mode: 'export' });
  check(!sockSneak.last('zoneexport'), 'SEC: a non-owner cannot EXPORT a level either (the gate precedes the mode branch)');
}

// ---------------------------------------------------------------------------
console.log('LP3: level history, pin, two-step restore, revert');
{
  function mkRes() {
    const r = { status: 0, headers: {}, body: '' };
    r.res = {
      writeHead(status, headers = {}) { r.status = status; r.headers = headers; },
      end(body = '') { r.body = body.toString(); },
    };
    return r;
  }

  // -- a save snapshots exactly the outgoing draft into history
  const histBefore = persistence.listLevelHistory(madeId).length;
  sockEd.clear();
  handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
  check(sockEd.last('zonesaved')?.ok === true, 'LP3: a save still succeeds through the commitLevel refactor');
  check(persistence.listLevelHistory(madeId).length === histBefore + 1, 'LP3: saving snapshots the just-overwritten draft to history exactly once');

  // -- /levelhistory lists it, newest first, with index/timestamp/editor
  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelhistory ${madeId}`);
  const histLines = sockEd.got('chat').map((m) => m.text);
  check(histLines.some((t) => /History for/.test(t)), 'LP3: /levelhistory prints a header');
  check(histLines.some((t) => /^\s*#1\s.*by Editorsquirrel/.test(t)), 'LP3: /levelhistory lists the newest snapshot as #1 with its editor');

  // -- pin the CURRENT live geometry (N props) before mutating, so we have an observably
  // different, protected checkpoint to restore back to later.
  const d0 = S.zones.get(madeId).dungeon;
  const propsBefore = d0.props.length;
  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelpin ${madeId} pre-rework`);
  check(sockEd.last('toast') && /Pinned/.test(sockEd.last('toast').msg), 'LP3: /levelpin acknowledges the pin');

  // -- mutate + save: this becomes the new live geometry (N+1 props)
  d0.props.push({ id: 'lp3-test-prop', kind: 'tree', tx: d0.spawn.tx, ty: d0.spawn.ty, rot: 0, scale: 1 });
  sockEd.clear();
  handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(d0) });
  check(sockEd.last('zonesaved')?.ok === true, 'LP3: the mutated (still-beatable) edit saves fine');
  check(S.zones.get(madeId).dungeon.props.length === propsBefore + 1, 'LP3: the mutated geometry is now live');

  // -- flood 25 more saves of the same (mutated) geometry: non-pinned history prunes to 20,
  // the pin survives regardless.
  for (let i = 0; i < 25; i++) {
    handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
  }
  const afterFlood = persistence.listLevelHistory(madeId);
  const pinnedEntry = afterFlood.find((e) => e.pinned && e.label === 'pre-rework');
  check(!!pinnedEntry, 'LP3: a pinned snapshot survives 25 more saves');
  check(afterFlood.filter((e) => !e.pinned).length <= 20, 'LP3: non-pinned history is pruned to the newest 20');

  // -- two-step restore: preview alone changes nothing...
  const zoneBeforePreview = S.zones.get(madeId);
  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelrestore ${madeId} ${pinnedEntry.index}`);
  check(sockEd.got('chat').some((m) => /Preview: restoring/.test(m.text)), 'LP3: restore preview reports a delta before touching anything');
  check(S.zones.get(madeId) === zoneBeforePreview, 'LP3: previewing a restore does not rebuild the live zone');
  check(S.zones.get(madeId).dungeon.props.length === propsBefore + 1, 'LP3: previewing a restore leaves the live geometry untouched');

  // ...confirm applies it, brings back the OLD (pinned, pre-mutation) geometry, and itself
  // leaves a snapshot of the newer version it replaced (rollback is undoable). History is
  // already saturated at the 20-entry cap from the flood above, so a raw count check would
  // be a wash (oldest evicted, newest added) — instead verify the REPLACED (mutated,
  // N+1-prop) geometry is now the newest history entry.
  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelrestore ${madeId} confirm`);
  check(sockEd.last('toast') && /Restored/.test(sockEd.last('toast').msg), 'LP3: confirm applies the restore');
  check(S.zones.get(madeId) !== zoneBeforePreview, 'LP3: confirm rebuilds the live zone');
  check(S.zones.get(madeId).dungeon.props.length === propsBefore, 'LP3: confirm+restore brings back the OLD (pre-mutation) geometry');
  const newestEntry = persistence.listLevelHistory(madeId)[0];
  const newestRaw = newestEntry && JSON.parse(persistence.readLevelHistoryFile(madeId, newestEntry.file));
  check(!!newestRaw && newestRaw.props.length === propsBefore + 1, 'LP3: confirm+restore snapshots the (mutated) version it replaced — rollback is itself undoable');

  // -- confirming with nothing staged is refused
  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelrestore ${madeId} confirm`);
  check(sockEd.last('toast') && /no pending restore/i.test(sockEd.last('toast').msg), 'LP3: confirm with no staged restore is refused');

  // -- /levelrevert: two-step back-to-git escape hatch, on a zone WITH a committed file.
  // oakheart is untouched by any test after this point (verified), so it's safe to mutate here.
  const committedZone = 'oakheart';
  const draftPathOak = path.join(process.env.DATA_DIR, 'levels', `${committedZone}.json`);
  check(!fs.existsSync(draftPathOak), 'LP3 setup: oakheart starts with no live draft');
  sockEd.clear();
  handleSaveZone(Ed, { zone: committedZone, dungeon: serializeDungeon(S.zones.get(committedZone).dungeon) });
  check(sockEd.last('zonesaved')?.ok === true && fs.existsSync(draftPathOak), 'LP3 setup: saving oakheart creates a live draft');

  const beforeRevert = mkRes();
  const beforeHandled = await handleLiveLevelRequest({ method: 'GET', url: `/shared/levels/${committedZone}.json` }, beforeRevert.res, {
    root: process.cwd(), dataDir: process.env.DATA_DIR, customZones: [],
  });
  check(beforeHandled === true, 'LP3: the LP1 route serves the draft while it exists');

  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelrevert ${committedZone}`);
  check(sockEd.got('chat').some((m) => /Preview: reverting/.test(m.text)), 'LP3: revert preview reports a delta');
  check(fs.existsSync(draftPathOak), 'LP3: previewing a revert does not touch the draft yet');

  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelrevert ${committedZone} confirm`);
  check(sockEd.last('toast') && /Reverted/.test(sockEd.last('toast').msg), 'LP3: confirm applies the revert');
  check(!fs.existsSync(draftPathOak), 'LP3: confirm deletes the draft');
  check(persistence.listLevelHistory(committedZone).length >= 1, 'LP3: the reverted-away draft was snapshotted to history first');

  const afterRevert = mkRes();
  const afterHandled = await handleLiveLevelRequest({ method: 'GET', url: `/shared/levels/${committedZone}.json` }, afterRevert.res, {
    root: process.cwd(), dataDir: process.env.DATA_DIR, customZones: [],
  });
  check(afterHandled === false, 'LP3: after /levelrevert confirm, the LP1 route falls through — the static handler now serves the committed body directly');

  // -- non-owner is refused, no state change
  Ed.isOwner = false;
  sockEd.clear();
  handleLevelChatCommand(Ed, `/levelhistory ${madeId}`);
  check(sockEd.last('toast') && /only owners/i.test(sockEd.last('toast').msg), 'LP3: a non-owner is refused level commands');
  Ed.isOwner = true;
}

// ---------------------------------------------------------------------------
console.log('LP2: zoneupdated broadcasts to occupants on save; zonePayload carries lv');
{
  const { p: Ob, sock: sockOb } = await spawnPlayer('Onlooker');
  teleport(Ed, madeId, 1, 1);
  teleport(Ob, madeId, 1, 1);
  check(S.zones.get(madeId).players.has(Ed.id) && S.zones.get(madeId).players.has(Ob.id), 'LP2 setup: both players occupy the target zone');

  sockEd.clear();
  sockOb.clear();
  handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
  const evEd = sockEd.last('zoneupdated');
  const evOb = sockOb.last('zoneupdated');
  check(!!evEd && !!evOb, 'LP2: every occupant (including the saver) receives zoneupdated on save');
  check(evEd.zone === madeId && evOb.zone === madeId, 'LP2: the broadcast names the saved zone');
  check(typeof evEd.lv === 'number' && evEd.lv === evOb.lv, 'LP2: both occupants see the identical bumped lv');

  sockEd.clear();
  sockOb.clear();
  handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
  check(sockOb.last('zoneupdated').lv === evEd.lv + 1, 'LP2: a subsequent save bumps lv again and re-broadcasts');

  // zonePayload.lv on (re)entry: Onlooker leaves, then travels back in
  teleport(Ob, 'meadow', 0, 0);
  sockOb.clear();
  game.travel(Ob, madeId);
  const zoneMsg = sockOb.last('zone');
  check(!!zoneMsg && typeof zoneMsg.zone.lv === 'number' && zoneMsg.zone.lv === evEd.lv + 1, 'LP2: zonePayload.lv reflects the current version on zone entry');

  // /levelrevert's confirm also broadcasts, on a zone with a committed file (LP3 already
  // reverted oakheart's draft away, so re-save one first to have something to revert again)
  const { p: Ob2, sock: sockOb2 } = await spawnPlayer('SecondOnlooker');
  teleport(Ed, 'oakheart', 0, 0);
  teleport(Ob2, 'oakheart', 0, 0);
  handleSaveZone(Ed, { zone: 'oakheart', dungeon: serializeDungeon(S.zones.get('oakheart').dungeon) });
  sockEd.clear();
  handleLevelChatCommand(Ed, '/levelrevert oakheart');
  sockOb2.clear();
  handleLevelChatCommand(Ed, '/levelrevert oakheart confirm');
  check(!!sockOb2.last('zoneupdated') && sockOb2.last('zoneupdated').zone === 'oakheart', 'LP2: /levelrevert confirm broadcasts zoneupdated too');
}

// non-owner: every handler is refused and the world is unchanged
Ed.isOwner = false;
const zonesNow = S.zones.size;
handleNewZone(Ed, { name: 'Should Not Exist' });
check(S.zones.size === zonesNow, 'a non-owner cannot create a map');

// -- editor claim code: /claimeditor grants dev once (right code), refuses wrong/reused
const { p: Cl, sock: sockCl } = await spawnPlayer('Claimant');
Cl.isOwner = false;
const claimCode = game.issueClaimCode();
game.handleChatCommand(Cl, '/claimeditor WRONGCODE');
check(Cl.isOwner === false, 'a wrong claim code does not grant dev');
game.handleChatCommand(Cl, '/claimeditor ' + claimCode);
check(Cl.isOwner === true && game.isOwnerName('Claimant'), 'the correct claim code grants dev');
sockCl.clear();
game.handleChatCommand(Cl, '/claimeditor ' + claimCode);
check(sockCl.last('toast') && /no editor claim|already has an owner/i.test(sockCl.last('toast').msg), 'the claim code is one-time (consumed)');
check(game.hasConfiguredOwner(), 'a granted dev means the world has an owner — no claim code at next boot');
check(game.shouldFound(true) === false, 'once the world has an owner, a fresh founder is NOT auto-granted (J1 suppression)');
sockCl.clear();
game.handleChatCommand(Cl, '/editor');
check(sockCl.last('toast') && /editor access|🛠/i.test(sockCl.last('toast').msg), '/editor tells a dev they have access');

check(game.isGrantOwner('Claimant') === true, 'C3: the founder (first devs.json entry) has grant rights');
check(game.editorPayload(Cl).canGrant === true, 'C3: the founder\'s editor payload carries canGrant');
sockCl.clear();
game.handleGrantDev(Cl, { name: 'Sidekick' }); // founder grants a second dev
check(game.isOwnerName('Sidekick') === true, 'C3: the founder can grant a new dev');
check(game.isGrantOwner('Sidekick') === false, 'C3: a runtime-granted dev is NOT a grant-owner');
const { p: Sk, sock: sockSk } = await spawnPlayer('Sidekick');
Sk.isOwner = game.isOwnerName('Sidekick');
check(Sk.isOwner === true, 'C3: the granted dev has editor access (can edit zones)');
check(game.editorPayload(Sk).canGrant === false, 'C3: the granted dev\'s payload withholds canGrant');
sockSk.clear();
const rosterBefore = game.devListPayload().length;
game.handleGrantDev(Sk, { name: 'Intruder' });
check(game.isOwnerName('Intruder') === false, 'C3: a granted dev CANNOT grant another dev');
check(game.devListPayload().length === rosterBefore, 'C3: the dev roster is unchanged after the refused grant');
check(sockSk.last('toast') && /not authorized/i.test(sockSk.last('toast').msg), 'C3: the refused grant says it is unauthorized');
game.handleGrantDev(Sk, { name: 'Claimant', revoke: true }); // …and cannot revoke the founder
check(game.isOwnerName('Claimant') === true, 'C3: a granted dev CANNOT revoke the founder');

console.log('SEC: privilege escalation — resetpass / ban / founder / enumeration / prototype keys');
{
  // -- SEC-1: /resetpass is the narrow gate, not the wide one. Pre-fix this was p.isOwner, so a
  //    granted dev typed `/resetpass <owner>`, was toasted a valid single-use code, redeemed it on
  //    an UNAUTHENTICATED socket, and walked off with the owner's account.
  sockSk.clear();
  const founderHashBefore = Cl.char.passHash;
  check(game.handleChatCommand(Sk, '/resetpass Claimant') === true, 'SEC-1: /resetpass is consumed even when refused (never broadcast)');
  check(!/[0-9A-F]{6}/.test(sockSk.last('toast')?.msg || ''), 'SEC-1: a granted dev CANNOT /resetpass an owner — no code is toasted back');
  check(Cl.char.resetCodeHash === undefined, 'SEC-1: the refused /resetpass minted no code on the owner’s record');
  check(Cl.char.passHash === founderHashBefore, 'SEC-1: the owner’s stored hash is untouched');
  sockSk.clear();
  game.handleChatCommand(Sk, '/resetpass Victim');
  check(/only the world owner/i.test(sockSk.last('toast')?.msg || ''), 'SEC-1: the refusal names the narrower gate');
  // Layer 2 stands on its own: persistence refuses an owner target regardless of the caller path.
  check(persistence.issueResetCode('Sidekick', 'Sidekick') === null, 'SEC-1 layer 2: issueResetCode refuses a privileged target for a non-grant-owner issuer');
  check(persistence.issueResetCode('Claimant', 'Sidekick') === null, 'SEC-1 layer 2: a granted dev cannot mint a code for the founder');
  const founderIssued = persistence.issueResetCode('Claimant', 'Claimant');
  check(!!founderIssued && typeof founderIssued.code === 'string', 'SEC-1 layer 2: the founder MAY still reset a privileged account');
  delete Cl.char.resetCodeHash; delete Cl.char.resetCodeExpiresAt; // leave the record clean for later blocks

  sockSk.clear();
  check(game.handleChatCommand(Sk, '/ban Claimant') === true, 'SEC-3: /ban is consumed even when refused');
  check(game.isNameBanned('Claimant') === false, 'SEC-3: a granted dev CANNOT /ban an owner');
  check(/only the world owner/i.test(sockSk.last('toast')?.msg || ''), 'SEC-3: the /ban refusal names the narrower gate');
  game.handleChatCommand(Sk, '/ban Victim');
  check(game.isNameBanned('Victim') === false, 'SEC-3: a granted dev cannot ban an ordinary player either');
  game.handleChatCommand(Cl, '/ban Griefer2');
  check(game.isNameBanned('Griefer2') === true, 'SEC-3: the founder CAN still ban');
  sockSk.clear();
  game.handleChatCommand(Sk, '/unban Griefer2');
  check(game.isNameBanned('Griefer2') === true, 'SEC-3: a granted dev CANNOT /unban');
  game.handleChatCommand(Cl, '/unban Griefer2');
  check(game.isNameBanned('Griefer2') === false, 'SEC-3: the founder CAN unban');
  sockCl.clear();
  game.handleChatCommand(Cl, '/ban Sidekick');
  check(game.isNameBanned('Sidekick') === false, 'SEC-3: even the founder cannot ban an account that holds editor access');
  check(/revoke their dev access first/i.test(sockCl.last('toast')?.msg || ''), 'SEC-3: the owner-target refusal explains the revoke-then-ban path');
  // /kick keeps the wide gate (it's transient) but a plain dev still can't aim it at an owner.
  sockSk.clear();
  game.handleChatCommand(Sk, '/kick Claimant');
  check(S.players.has(Cl.id) && /cannot kick another owner/i.test(sockSk.last('toast')?.msg || ''), 'SEC-3: a granted dev cannot /kick an owner');

  // -- SEC-2: the founder is an explicit persisted fact, not devs.json[0].
  check(game.founderName() === 'claimant', 'SEC-2: the founder was recorded once, at the /claimeditor founding');
  check(game.isGrantOwner('Sidekick') === false, 'SEC-2: the second granted dev is not a grant-owner');
  game.grantDev('Claimant', true);
  check(game.isGrantOwner('Sidekick') === false, 'SEC-2: revoking the founder does NOT promote the next dev into grant rights');
  check(game.founderName() === 'claimant', 'SEC-2: the founder record survives a dev revoke (the world keeps its owner of record)');
  game.grantDev('Claimant'); // restore — later blocks drive the owner commands through Cl
  check(game.isOwnerName('Claimant') === true, 'SEC-2 teardown: the founder is a dev again');

  {
    const { execFileSync } = await import('node:child_process');
    const envDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-envowner-'));
    const script = `
      const g = await import(${JSON.stringify(pathToFileURL(path.resolve('server/game.js')).href)});
      g.loadDevs();
      const before = { founder: g.founderName(), boss: g.isGrantOwner('Bossnut') };
      g.grantDev('Helper');       // the env owner grants the world's FIRST dev
      g.grantDev('SecondHelper'); // …and a second
      console.log(JSON.stringify({ ...before, after: {
        founder: g.founderName(),
        helperIsDev: g.isOwnerName('Helper'),
        helperCanGrant: g.isGrantOwner('Helper'),
        secondCanGrant: g.isGrantOwner('SecondHelper'),
      } }));
    `;
    const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, OWNER_NAMES: 'Bossnut', DATA_DIR: envDir }, encoding: 'utf8',
    }).trim().split('\n').pop());
    check(out.boss === true, 'SEC-2 (env world): the configured OWNER_NAMES entry is a grant-owner');
    check(out.founder === null && out.after.founder === null, 'SEC-2 (env world): no founder is ever minted when OWNER_NAMES is configured');
    check(out.after.helperIsDev === true, 'SEC-2 (env world): the first granted dev DOES get editor access');
    check(out.after.helperCanGrant === false, 'SEC-2 (env world): the FIRST granted dev is NOT a grant-owner (was devs.json[0] pre-fix)');
    check(out.after.secondCanGrant === false, 'SEC-2 (env world): nor is any later dev');
    fs.rmSync(envDir, { recursive: true, force: true });
  }

  // Migration: a pre-founder.json volume adopts its current devs.json[0] ONCE on a world with no
  // env owners (that entry really was the founder), and adopts NOBODY when OWNER_NAMES is set.
  {
    const { execFileSync } = await import('node:child_process');
    const probe = (env) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-migrate-'));
      fs.writeFileSync(path.join(dir, 'devs.json'), JSON.stringify(['Oldtimer', 'Newcomer'])); // legacy volume: no founder.json
      const script = `
        import nfs from 'node:fs';
        const g = await import(${JSON.stringify(pathToFileURL(path.resolve('server/game.js')).href)});
        g.loadDevs();
        console.log(JSON.stringify({
          founder: g.founderName(),
          file: JSON.parse(nfs.readFileSync(${JSON.stringify(path.join(dir, 'founder.json'))}, 'utf8')),
          devs: g.devListPayload(),
        }));
      `;
      const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, DATA_DIR: dir, ...env }, encoding: 'utf8',
      }).trim().split('\n').pop());
      fs.rmSync(dir, { recursive: true, force: true });
      return out;
    };
    const ownerless = probe({ OWNER_NAMES: '' });
    check(ownerless.founder === 'oldtimer', 'SEC-2 migration: an ownerless legacy volume adopts its existing first dev as the founder (behaviour frozen, not changed)');
    check(ownerless.file.founder === 'oldtimer', 'SEC-2 migration: the adoption is persisted to founder.json so it never re-derives');
    check(ownerless.devs.length === 2, 'SEC-2 migration: devs.json is untouched — its array shape (and every dev) survives');
    const envOwned = probe({ OWNER_NAMES: 'Bossnut' });
    check(envOwned.founder === null, 'SEC-2 migration: a volume WITH OWNER_NAMES adopts nobody — the pre-fix devs.json[0] privilege is revoked, env owners keep full rights');
    check(envOwned.file.founder === null, 'SEC-2 migration: the "no founder" decision is recorded too, so the migration never runs twice');
  }

  // -- SEC-5: the passphrase floor no longer distinguishes a taken name from a free one. A 5-char
  //    passphrase used to be refused pre-scrypt ("8+ characters") for a free name and accepted into
  //    scrypt for a taken one — a free, side-effect-free account-existence oracle.
  const existingShort = await persistence.authenticate('Hazelnut', 'abcde', null, { minNew: persistence.MIN_NEW_PASS });
  const unknownShort = await persistence.authenticate('Nosuchsqwirl', 'abcde', null, { minNew: persistence.MIN_NEW_PASS });
  check(existingShort.ok === false && unknownShort.ok === false, 'SEC-5: a 5-char passphrase fails for both a taken and a free name');
  check(existingShort.reason === unknownShort.reason, 'SEC-5: …with the IDENTICAL reason — no account-existence oracle');
  check(persistence.getCharacter('Nosuchsqwirl') === undefined, 'SEC-5: the refused short passphrase created no account');
  check((await persistence.authenticate('Hazelnut', 'hunter2')).ok === true, 'SEC-5: a legacy short-passphrase account still logs in (no lockout)');

  // -- SEC-6: look-alike names. The account key is exact, but a human reads the rendered form.
  check(persistence.nameKey('Robin  Fisher') === persistence.nameKey('Robin Fisher'), 'SEC-6: internal double-space collapses to the same visual key');
  check(persistence.nameKey('Robin-Fisher') === persistence.nameKey('Robin.Fisher'), 'SEC-6: punctuation and case are keyed away too');
  check(persistence.nameCollision('Hazel-nut') === true, 'SEC-6: a punctuation variant of an existing account is refused as a new registration');
  check(persistence.nameCollision('Hazelnut') === false, 'SEC-6: the exact existing name is NOT a collision (that path is a login)');
  check(persistence.nameCollision('Totallyfresh') === false, 'SEC-6: an unrelated new name is fine');

  // -- SEC-7: ABILITIES is a plain object, so inherited keys were truthy — 'toString' passed the
  //    level gate, stamped a NaN cooldown, and broadcast to the zone at the full message rate.
  const { p: Proto, sock: sockProto } = await spawnPlayer('Prototypist');
  Proto.char.level = 99;
  sockProto.clear();
  const zoneOf = S.zones.get(Proto.zone);
  const beforeAbilityEv = [...zoneOf.players].length; // any occupant would have received the ev
  for (const k of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
    game.handleAbility(Proto, k, 0);
    // hasOwnProperty, not `=== undefined`: p.abilityCds is a plain object too, so reading an
    // inherited key off it is exactly the trap this test exists for.
    check(Object.prototype.hasOwnProperty.call(Proto.abilityCds, k) === false, `SEC-7: {t:'ability',k:'${k}'} is rejected and stamps no cooldown`);
  }
  check(sockProto.got('ev').filter((m) => m.k === 'ability').length === 0, 'SEC-7: no prototype-key ability event is broadcast');
  check(beforeAbilityEv === [...zoneOf.players].length, 'SEC-7: the zone roster is untouched by the rejected abilities');
}

// -- O1/O2 ops: the pull-based export payload shape + the boot error counter for owners
const exportPayload = persistence.exportAll();
check(exportPayload && 'characters' in exportPayload && 'devs' in exportPayload && 'levels' in exportPayload, 'O1: exportAll returns characters + devs + levels');
// Export-gap fix: the custom-content stores + uploaded icons must also be in the payload (their
// full round-trip is proven in test/exportrestore.mjs against the real restore-export.mjs script).
check(exportPayload && 'items' in exportPayload && 'materials' in exportPayload && 'assets' in exportPayload && 'itemicons' in exportPayload && exportPayload.itemicons && typeof exportPayload.itemicons === 'object', 'O1: exportAll also returns items + materials + assets + itemicons (offsite backup covers custom content)');
const errBefore = persistence.errorCount();
persistence.logError('flows-test', new Error('synthetic')); // O2
check(persistence.errorCount() === errBefore + 1, 'O2: logError bumps the since-boot error count');
// B4 (M6): the file write is rate-capped, but the COUNT still tracks every error (so the owner
// HUD stays accurate under an error storm even though disk writes are coalesced to console-only).
const errBeforeFlood = persistence.errorCount();
for (let i = 0; i < 12; i++) persistence.logError('flood', new Error('storm'));
check(persistence.errorCount() === errBeforeFlood + 12, 'B4: logError still counts every error past the file-write rate cap');

// B7 (M11): the AI editor tracks are gated behind AI_EDITOR_ENABLED (default off in the test env),
// so even an owner can't fire the paid Anthropic path unless it's deliberately enabled.
const { handleAiRequest } = await import('../server/ai.js');
sockCl.clear();
handleAiRequest(Cl, { prompt: 'a shiny acorn' });
const air = sockCl.last('airesult');
check(air && air.ok === false, 'B7: the AI editor is refused when AI_EDITOR_ENABLED is unset, even for an owner');
check(game.editorPayload(Cl).errors === persistence.errorCount(), 'O2: an owner\'s editor payload carries the error count');
check(game.editorPayload({ isOwner: false, char: { name: 'nobody' } }).errors === 0, 'O2: a non-owner payload hides the error count');

// ---------------------------------------------------------------------------
console.log('moderation kit (A7): /kick /ban /mute');
{
  const { p: Rowdy, sock: sockRowdy } = await spawnPlayer('Rowdy');
  const { p: Victim } = await spawnPlayer('Victim');
  // non-owner /kick and /ban are refused, consumed (never broadcast), and have no effect
  sockRowdy.clear();
  check(game.handleChatCommand(Rowdy, '/kick Victim') === true, 'A7: /kick is consumed even when refused (never broadcast)');
  check(S.players.has(Victim.id), 'A7: a non-owner /kick does NOT boot the target');
  check(sockRowdy.last('toast') && /owner/i.test(sockRowdy.last('toast').msg), 'A7: non-owner /kick is refused as owner-only');
  game.handleChatCommand(Rowdy, '/ban Victim');
  check(game.isNameBanned('Victim') === false, 'A7: a non-owner /ban does NOT ban the name');

  // an owner ban adds to the (case-insensitive) blocklist; /unban clears the name
  game.handleChatCommand(Cl, '/ban Griefer');
  check(game.isNameBanned('Griefer') === true && game.isNameBanned('GRIEFER') === true, 'A7: an owner /ban adds the name to the blocklist (case-insensitive) — refused at join');
  game.handleChatCommand(Cl, '/unban Griefer');
  check(game.isNameBanned('Griefer') === false, 'A7: /unban clears the name');

  // /mute is open to everyone, updates the persisted list, and the broadcast filter consumes it
  const { p: Muter } = await spawnPlayer('Muter');
  game.handleChatCommand(Muter, '/mute Rowdy');
  const senderKey = Rowdy.char.name.toLowerCase();
  check(Array.isArray(Muter.char.muted) && Muter.char.muted.includes(senderKey), 'A7: /mute adds the lowercased name to char.muted (the broadcast loop skips this receiver)');
  check((Victim.char.muted || []).includes(senderKey) === false, 'A7: a bystander who did not mute still receives the sender');
  game.handleChatCommand(Muter, '/unmute Rowdy');
  check(!Muter.char.muted.includes(senderKey), 'A7: /unmute removes the name');
  for (let i = 0; i < 60; i++) game.handleChatCommand(Muter, `/mute Filler${i}`);
  check(Muter.char.muted.length === 50, 'A7: the mute list is hard-capped at 50');

  // A7b: the per-word chat blocklist — blocks a slur mid-sentence, but per-word (not whole-string)
  // so legit words that merely contain a blocked substring still pass.
  const { checkChat } = await import('../server/namefilter.js');
  check(checkChat('hello there friends').ok === true, 'A7: a normal sentence passes checkChat');
  check(checkChat('look at the peacock').ok === true, 'A7: "look at the peacock" passes (per-word ALLOW, not whole-string)');
  check(checkChat('what a dumbass move').ok === false, 'A7: checkChat blocks a slur mid-sentence');
  check(checkChat('a shiny cockatoo appeared').ok === true, 'A7: a legit word (cockatoo) with a blocked substring still passes');
}

// ---------------------------------------------------------------------------
console.log('WP-7: passphrase reset (owner-issued, single-use, time-limited)');
{
  const OLD = 'lostpass-old';
  const NEW = 'freshpass-new';
  // A locked-out player's account, created under the old passphrase.
  const { p: Lost } = await spawnPlayer('Lostberry', OLD);
  check(!!Lost, 'WP-7 setup: the target account exists');
  // Give it a live resume token so we can prove a reset clears it (HZ-D).
  const resumeTok = persistence.issueResumeToken(Lost.char);
  check(persistence.authenticateResume('Lostberry', resumeTok).ok, 'WP-7 setup: the resume token authenticates before the reset');

  // (1, issue) via the REAL owner command path (Cl = Claimant, a granted owner from earlier),
  // capturing stdout so HZ-A can prove the plaintext code never lands in a log. The capture tees
  // to the real console so a failing check() below is never swallowed.
  const logged = [];
  const realLog = console.log;
  console.log = (...a) => { logged.push(a.join(' ')); realLog(...a); };
  let code = null;
  try {
    sockCl.clear();
    game.handleChatCommand(Cl, '/resetpass Lostberry');
    const toast = sockCl.last('toast');
    const m = toast && toast.msg.match(/"Lostberry": ([0-9A-F]{6}) /);
    code = m ? m[1] : null;
  } finally {
    console.log = realLog;
  }
  check(!!code, '1: /resetpass issues a 6-char code, toasted to the owner');

  // (5) issuing a SECOND code invalidates the first (HZ-C: one active code per account).
  const first = code;
  const { code: second } = persistence.issueResetCode('Lostberry');
  const stale = await persistence.consumeResetCode('Lostberry', first, NEW);
  check(!stale.ok, '5: re-issuing invalidates the previous code (old code rejected)');

  // (2) wrong code, right name → rejected, stored hash untouched.
  const hashBefore = Lost.char.passHash;
  const wrong = await persistence.consumeResetCode('Lostberry', 'ZZZZZZ', NEW);
  check(!wrong.ok && Lost.char.passHash === hashBefore, '2: a wrong code is rejected and the stored hash is untouched');

  // (6) a too-short new passphrase (< MIN_NEW_PASS) is rejected without touching the hash — and
  //     without consuming the (still valid) code.
  const short = await persistence.consumeResetCode('Lostberry', second, 'shortpw'); // 7 < 8
  check(!short.ok && Lost.char.passHash === hashBefore, '6: a too-short new passphrase is rejected, hash untouched');
  check(Lost.char.resetCodeHash !== undefined, '6: a length-rejected attempt does NOT consume the code');

  // (3) right code but expired → rejected, hash untouched.
  Lost.char.resetCodeExpiresAt = Date.now() - 1; // force the window into the past
  const expired = await persistence.consumeResetCode('Lostberry', second, NEW);
  check(!expired.ok && Lost.char.passHash === hashBefore, '3: an expired code is rejected, hash untouched');

  // (1, consume) full round trip: a fresh code + right name + 8+ pass → succeeds; OLD dies, NEW works.
  const { code: live } = persistence.issueResetCode('Lostberry');
  const done = await persistence.consumeResetCode('Lostberry', live, NEW);
  check(done.ok && done.char === Lost.char, '1: a valid reset succeeds and returns the live record (the identity index.js kicks on)');
  check((await persistence.authenticate('Lostberry', OLD)).ok === false, '1: the OLD passphrase no longer authenticates');
  check((await persistence.authenticate('Lostberry', NEW)).ok === true, '1: the NEW passphrase authenticates');
  check(Lost.char.pv === 2, 'HZ-E: the reset re-hashes at CURRENT_PV (v2), not a legacy pv');

  // (7) the reset cleared resumeHash — the previously-valid resume token now fails.
  check(!persistence.authenticateResume('Lostberry', resumeTok).ok, '7: a reset clears resumeHash (HZ-D — stale auto-login is killed everywhere)');

  // (4) single-use: the code hash is cleared, and replaying the just-used code fails.
  check(Lost.char.resetCodeHash === undefined, '4/HZ-C: the code hash is cleared on success (single-use)');
  check((await persistence.consumeResetCode('Lostberry', live, 'yetanotherpass')).ok === false, '4: replaying a used code after success is rejected');

  // (8) /resetpass from a NON-owner is refused with a toast, no code issued.
  const { p: Nonowner, sock: sockNon } = await spawnPlayer('Nonowner');
  Nonowner.isOwner = false;
  sockNon.clear();
  check(game.handleChatCommand(Nonowner, '/resetpass Lostberry') === true, '8: /resetpass is consumed even when refused (never broadcast)');
  check(sockNon.last('toast') && /owner/i.test(sockNon.last('toast').msg), '8: a non-owner /resetpass is refused as owner-only');
  check(Lost.char.resetCodeHash === undefined, '8: no code was issued by the refused non-owner command');

  // (9) exportAll never leaks resetCodeHash (or resumeHash) for a character with a pending code.
  persistence.issueResetCode('Lostberry'); // leave a pending code on the record
  persistence.saveAll();                   // exportAll reads the on-disk file
  const exported = persistence.exportAll();
  const exLost = exported.characters.find((c) => c.name === 'Lostberry');
  check(exLost && !('resetCodeHash' in exLost) && !('resumeHash' in exLost), '9/HZ-A: exportAll strips resetCodeHash (and resumeHash) for a char with a pending code');

  // HZ-A: nothing sensitive reached the captured log; the issuance audit line (sans code) did.
  const blob = logged.join('\n');
  check(!blob.includes(first), 'HZ-A: the issued reset code never appears in captured log output');
  check(!blob.includes(OLD) && !blob.includes(NEW), 'HZ-A: neither passphrase appears in captured log output');
  check(/\[reset\] .* issued a reset code for "Lostberry"/.test(blob), 'HZ-A: the issuance audit line is present (without the code)');
}

// ---------------------------------------------------------------------------
console.log('B1: sanitizeChar clamps/drops invalid loaded data (M1)');
{
  const validSword = { b: 'twigSword', r: 2, s: 5 };
  const rec = {
    name: 'DirtyLoad', acorns: 1e12, xp: 5e11, level: 500,
    inv: [{ b: 'notreal', q: 3 }, { b: 'redBerry', q: 999, r: 9 }, validSword],
    stash: 'not-an-array',
    equip: { weapon: { b: 'redBerry' }, head: { b: 'leafCap', r: 1, s: 1 }, body: null, charm: { b: 'notreal' } },
    muted: new Array(80).fill('X'),
  };
  persistence.sanitizeChar(rec);
  check(Number.isInteger(rec.acorns) && rec.acorns >= 0 && rec.acorns < 1e12, 'B1: an absurd acorns value is clamped to a sane integer');
  check(rec.xp < 1e12 && Number.isInteger(rec.xp), 'B1: xp clamped');
  check(rec.level >= 1 && rec.level <= 99, 'B1: level clamped to [1,99]');
  check(Array.isArray(rec.inv) && rec.inv.length === 20, 'B1: inv coerced to a length-20 array');
  check(Array.isArray(rec.stash) && rec.stash.length === 20, 'B1: a non-array stash becomes a length-20 array');
  check(!rec.inv.some((s) => s && s.b === 'notreal'), 'B1: an item with an unknown base is dropped');
  const berry = rec.inv.find((s) => s && s.b === 'redBerry');
  check(berry && berry.q === maxStack('redBerry') && berry.r === 4, 'B1: a stackable qty is clamped to maxStack and rarity to 4');
  check(rec.inv.some((s) => s === validSword), 'B1: a valid item survives unchanged (same object)');
  check(rec.equip.weapon === null, 'B1: a consumable wrongly in the weapon slot is nulled');
  check(rec.equip.head && rec.equip.head.b === 'leafCap', 'B1: a valid head equip survives');
  check(rec.equip.charm === null, 'B1: an unknown-base equip is nulled');
  check(rec.muted.length === 50 && rec.muted[0] === 'x', 'B1: the mute list is clamped to <=50 lowercased (A7 field preserved, not dropped)');
}

// ---------------------------------------------------------------------------
console.log('W6-C: chonk/cheeks body-shape sliders (additive look fields)');
{
  const { CHEEK_REST } = await import('../shared/cheekcargo.js');
  const clamped = persistence.sanitizeLook({ fur: 1, chonk: 99, cheeks: -7 });
  check(clamped.chonk === 10 && clamped.cheeks === 0, 'W6-C: sanitizeLook clamps chonk/cheeks into [0,10]');
  const defaulted = persistence.sanitizeLook({ fur: 1 });
  check(defaulted.chonk === 5 && defaulted.cheeks === CHEEK_REST && CHEEK_REST === 2, `W6-C: sanitizeLook defaults an absent chonk to the midpoint (5) and cheeks to the resting cheeks (${CHEEK_REST})`);
  check(persistence.DEFAULT_LOOK.cheeks === CHEEK_REST, 'THE CHEEKS LANE: DEFAULT_LOOK rests at the resting cheeks too');

  // All six tail styles are valid (3 fluffy, 4 plume, 5 curved); an out-of-range/older value
  // clamps to a valid style (safe-unknown fallback — no PROTO bump, appearance is data).
  check(persistence.sanitizeLook({ tail: 3 }).tail === 3, 'sanitizeLook accepts tail 3 (fluffy)');
  check(persistence.sanitizeLook({ tail: 4 }).tail === 4, 'sanitizeLook accepts tail 4 (plume)');
  check(persistence.sanitizeLook({ tail: 5 }).tail === 5, 'sanitizeLook accepts tail 5 (curved)');
  check(persistence.sanitizeLook({ tail: 99 }).tail === 5, 'sanitizeLook clamps an out-of-range tail to a valid style');

  // sanitizeChar re-validates the persisted look on load, same B1 discipline as the rest
  // of the record: out-of-range is clamped, absent defaults to midpoint.
  const dirty = { name: 'Chonker', look: { fur: 2, chonk: 42, cheeks: -3 }, acorns: 0, xp: 0, level: 1 };
  persistence.sanitizeChar(dirty);
  check(dirty.look.chonk === 10 && dirty.look.cheeks === 0, 'W6-C: sanitizeChar clamps out-of-range chonk/cheeks on load');
  const bare = { name: 'Neutral', look: { fur: 2 }, acorns: 0, xp: 0, level: 1 };
  persistence.sanitizeChar(bare);
  check(bare.look.chonk === 5 && bare.look.cheeks === CHEEK_REST, 'W6-C: sanitizeChar defaults an absent chonk to the midpoint and cheeks to the resting cheeks on load');

  // a save/load round-trip (JSON through sanitizeChar, like the bauble/unlocks tests) is lossless.
  const saved = { name: 'RoundTrip', look: { fur: 4, chonk: 8, cheeks: 2 }, acorns: 0, xp: 0, level: 1 };
  const loaded = persistence.sanitizeChar(JSON.parse(JSON.stringify(saved)));
  check(loaded.look.chonk === 8 && loaded.look.cheeks === 2, 'W6-C: chonk/cheeks survive a save/load round-trip intact');

  // the join payload (publicPlayer — broadcast to every peer on spawn) carries them, so a
  // remote client can render the right proportions. No PROTO bump: `look` already rides the wire.
  const auth = await persistence.authenticate('Chonkiest', 'chonkpw', { fur: 1, chonk: 9, cheeks: 1 });
  const pub = game.publicPlayer(game.makeRuntimePlayer(auth.char));
  check(pub.look.chonk === 9 && pub.look.cheeks === 1, 'W6-C: the join payload (publicPlayer.look) carries chonk/cheeks');

  const { proportions, faceLayout } = await import('../shared/facegeom.js');
  const { headSdfIn, headOut, cheekShift, headPoint, EYE_AT } = await import('../shared/sqwirlform.js');
  let eyeOut = Infinity, noseOut = Infinity;
  for (let cheeks = 0; cheeks <= 10; cheeks++) {
    const L = faceLayout(proportions(5, cheeks));
    eyeOut = Math.min(eyeOut, headSdfIn([L.eyeX, L.eyeY, L.eyeZ]) + L.eyeR);
    noseOut = Math.min(noseOut, headSdfIn([0, L.noseY, L.noseZ + 0.02]));
  }
  check(eyeOut > 0.01, `W6-C-fix: eyes stay proud of the head at every cheeks value (${eyeOut.toFixed(3)} out, not swallowed)`);
  check(noseOut > 0.005, `W6-C-fix: nose stays proud of the muzzle at every cheeks value (${noseOut.toFixed(3)} out)`);

  // W6-C2 (cheek-chonk fix): the `cheeks` slider no longer scales the whole HEAD — the head is now
  // constant in the cheek axis (cheekX/cheekZ pinned to 1) and cheeks instead grow their OWN blobs.
  {
    let headFixed = true;
    for (let cheeks = 0; cheeks <= 10; cheeks++) {
      const { cheekX, cheekZ } = proportions(5, cheeks);
      if (cheekX !== 1 || cheekZ !== 1) headFixed = false;
    }
    check(headFixed, 'W6-C2: the head geometry no longer scales with cheeks (cheekX/cheekZ pinned to 1)');

    const C = headPoint(0, 0, 0), onHead = [], N = headOut([0, faceLayout(proportions(5, 5)).noseY, faceLayout(proportions(5, 5)).noseZ]);
    const inside = (p) => headSdfIn([p[0] / 1.26, 0.896 + (p[1] - 0.896) / 1.26, 0.0224 + (p[2] - 0.0224) / 1.26]) < 0;
    for (let i = 1; i < 60; i++) for (let j = 0; j < 120; j++) {
      const th = Math.PI * i / 60, ph = 2 * Math.PI * j / 120, u = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      let a = 0.05, b = 0.6; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (inside([C[0] + u[0] * m, C[1] + u[1] * m, C[2] + u[2] * m])) a = m; else b = m; }
      onHead.push([C[0] + u[0] * a, C[1] + u[1] * a, C[2] + u[2] * a]);
    }
    const headX = Math.max(...onHead.map((p) => p[0])), chin = Math.min(...onHead.map((p) => p[1]));
    const len = (d) => Math.hypot(d[0], d[1], d[2]);
    let most = 0, jawX = 0, lowY = Infinity, nearEye = 0, overSnout = 0, crossSide = 0;
    for (const p of onHead) {
      const d = cheekShift(p, 1), m = len(d);
      most = Math.max(most, m);
      jawX = Math.max(jawX, p[0] + d[0]); lowY = Math.min(lowY, p[1] + d[1]);
      if (Math.hypot(p[0] - EYE_AT[0], p[1] - EYE_AT[1], p[2] - EYE_AT[2]) < 0.075) nearEye = Math.max(nearEye, m);
      if (p[2] > N[2] - 0.08 && Math.abs(p[0]) < 0.02) overSnout = Math.max(overSnout, m);
      if (p[0] < 0) crossSide = Math.max(crossSide, m);
    }
    // 1. LINEAR IN THE VALUE: the renderer blends the target at cheeks / 10, so the swell is proportional
    //    to it; zero at cheeks 0 (the lean face, and a future pouchless tree squirrel) and never negative.
    // (that the drawn head is exactly the lean one at weight 0 is measured on the mesh: test/sqwirlcheeks.mjs)
    // 2. A REAL SWELL: at cheeks 10 the skin stands well out (the "carrying acorns" read) and the head
    //    PEARS: wider at the jaw than the skull, and hanging below its jaw line.
    check(most > 0.10, `THE CHEEKS LANE: a stuffed pouch carries the skin up to ${most.toFixed(3)} out (> 0.10)`);
    check(jawX > 1.2 * headX && jawX < 1.5 * headX, `THE CHEEKS LANE: the cheeks push out to ${(jawX / headX).toFixed(2)}x the skull's half-width (round lobes, not a balloon: 1.2..1.5)`);
    check(lowY > chin - 0.02, `THE CHEEKS LANE: and does not sag: the lowest skin is ${lowY.toFixed(3)}, within 0.02 of the skull's chin (${chin.toFixed(3)})`);
    // 3. CLEAR OF THE EYES and 4. NEVER OVER THE SNOUT (the W6-C3 guarantees, kept)
    check(nearEye < 0.012, `THE CHEEKS LANE: the skin round the eyes stays put (${nearEye.toFixed(4)} at most): the pouch never climbs over them`);
    check(overSnout < 1e-9, 'THE CHEEKS LANE: the snout and nose are never carried: the pouches swell beside the muzzle, not over it');
    // 5. ONE SIDE AT A TIME: the right pouch never moves the left side of the face; each stops
    //    at the midline, so cheekL and cheekR add cleanly
    check(crossSide < 1e-9, "THE CHEEKS LANE: the right pouch's field is zero past the midline, so cheekL and cheekR add cleanly");
    let share = 0;
    for (const x of [-0.04, -0.02, 0, 0.01, 0.03]) {
      const p = [x, 0.9, 0.3], a = cheekShift(p, 1), b = cheekShift([-x, 0.9, 0.3], -1); // mirror images: equal shares of one skin
      share = Math.max(share, Math.abs(a[1] - b[1]));
    }
    check(share < 1e-9, 'THE CHEEKS LANE: the two pouches are mirror images, so under the chin they carry the skin symmetrically');
  }
}

// ---------------------------------------------------------------------------
console.log('B5b: versioned scrypt with lazy migration (M7)');
{
  const nodeCrypto = await import('node:crypto');
  const { promisify } = await import('node:util');
  const scryptAsync = promisify(nodeCrypto.default.scrypt);
  // Create, then downgrade the stored record to a genuine pre-B5b (v1) shape: 12-byte salt,
  // default (no-options) scrypt, no pv — exactly what every existing on-disk account looks like.
  await persistence.authenticate('LegacyNut', 'legacypw');
  const rec = persistence.getCharacter('LegacyNut');
  const legacySalt = nodeCrypto.default.randomBytes(12).toString('hex');
  rec.salt = legacySalt;
  rec.passHash = (await scryptAsync('legacypw', legacySalt, 32)).toString('hex'); // OLD default params
  delete rec.pv;
  check(persistence.getCharacter('LegacyNut').pv === undefined && rec.salt.length === 24, 'B5b: a legacy record has no pv and a 12-byte salt');
  const bad = await persistence.authenticate('LegacyNut', 'nope');
  check(!bad.ok, 'B5b: a legacy record still rejects the wrong passphrase');
  const good = await persistence.authenticate('LegacyNut', 'legacypw');
  check(good.ok, 'B5b: a legacy account still logs in with its passphrase (v1 verify reproduces the old hash)');
  const up = persistence.getCharacter('LegacyNut');
  check(up.pv === 2 && up.salt.length === 32, 'B5b: a legacy login is transparently re-hashed to v2 with a 16-byte salt');
  const relog = await persistence.authenticate('LegacyNut', 'legacypw');
  check(relog.ok, 'B5b: the re-hashed v2 record still logs in with the same passphrase');
  const fresh = await persistence.authenticate('FreshV2Nut', 'freshpw123');
  check(fresh.ok && fresh.char.pv === 2 && fresh.char.salt.length === 32, 'B5b: a brand-new account is created at v2 with a 16-byte salt');
}

// ---------------------------------------------------------------------------
console.log('P7-2: Endless Depths — instance routing (gate, waypoint, cohesion, cap, cull, safety)');
{
  const depths = await import('../server/depths.js');
  const { parseDepthsId } = await import('../shared/dungeon.js');
  const landingOf = (z) => parseDepthsId(z)?.landing;

  // Gate: the surface entrance refuses divers who haven't finished the main story.
  // WP-4C/HZ-4-D moved the gate quest from main7 to main10 (and the entry zone from the
  // Canopy to the Sunless Root) — the gate check itself is zone-agnostic (game.js travel()
  // only checks !isDepths(p.zone)), so departing from 'canopy' here still exercises the
  // same quest-gate logic a real Sunless Root departure would.
  {
    const { p, sock } = await spawnPlayer('GateSquirrel', 'depthspass1');
    game.placeInZone(p, 'canopy');
    p.char.quests.done = (p.char.quests.done || []).filter((q) => q !== 'main10');
    sock.clear();
    game.travel(p, 'depths:1');
    check(p.zone === 'canopy', 'P7-2 gate: without main10, travel to depths is refused (stays put)');
    check(sock.got('toast').some((t) => /sealed/i.test(t.msg)), 'P7-2 gate: a "sealed" toast explains why');
    p.char.quests.done = [...(p.char.quests.done || []), 'main10'];
    game.travel(p, 'depths:1');
    check(landingOf(p.zone) === 1, 'P7-2 gate: with main10, the diver drops into landing 1');
    check(!(p.char.visited || []).some((z) => z.startsWith('depths:')), 'P7-2 HZ-C: a depths shard never enters char.visited');
  }

  // Gate fix (WP-4 review, FIX 4): WP-4D moved the entry gate main7 → main10, which hard-locks
  // existing divers who unlocked the Depths under the OLD main7 gate (main7 done + deepest>0, but
  // the brand-new main9/main10 chapters never completed). char.deepest>0 grandfathers them back in
  // without loosening the gate for fresh players.
  {
    // (1) a pre-WP-4D diver — main7 done, deepest>0, but NOT main10 → grandfathered in.
    const { p: old } = await spawnPlayer('OldDiver', 'depthspass1');
    old.char.quests.done = ['main7']; // reached the Depths under the old gate; never finished Act II
    old.char.deepest = 8;
    game.placeInZone(old, 'canopy');
    game.travel(old, 'depths:1');
    check(landingOf(old.zone) === 3, 'gate FIX4: a pre-WP-4D diver (deepest>0, no main10) is grandfathered into the Depths (re-enters at deepest−5)');

    // (2) a fresh player who never reached the Depths — no main10, deepest 0 → still sealed, even
    // if they happen to carry the OLD gate quest (main7). Grandfathering keys on deepest, not main7.
    const { p: fresh, sock: sockFresh } = await spawnPlayer('FreshCub', 'depthspass1');
    fresh.char.quests.done = ['main7'];
    fresh.char.deepest = 0;
    game.placeInZone(fresh, 'canopy');
    sockFresh.clear();
    game.travel(fresh, 'depths:1');
    check(fresh.zone === 'canopy' && sockFresh.got('toast').some((t) => /sealed/i.test(t.msg)), 'gate FIX4: a fresh player (deepest 0, no main10) is still correctly sealed out');

    // (3) a player who finished the story the new way — main10 done → in, exactly as before.
    const { p: done } = await spawnPlayer('StoryDone', 'depthspass1');
    done.char.quests.done = ['main10'];
    done.char.deepest = 0;
    game.placeInZone(done, 'canopy');
    game.travel(done, 'depths:1');
    check(landingOf(done.zone) === 1, 'gate FIX4: a main10-completed player still enters (the new-player path is unchanged)');

    // (4) compose: a true legacy diver is BOTH gate-grandfathered (old main7, no main10) AND
    // rescale-migrated (deepest>0 → persistence.migrateChar armed char.reentry=1) — the gate lets
    // them back in, AND the waypoint drops them at landing 1 instead of deepest−5, with `deepest`
    // (leaderboard history) left untouched and a one-time toast explaining why.
    const { p: legacy, sock: legacySock } = await spawnPlayer('LegacyDiver', 'depthspass1');
    legacy.char.quests.done = ['main7'];
    legacy.char.deepest = 12;
    legacy.char.reentry = 1; // simulates what migrateChar would have armed on load
    game.placeInZone(legacy, 'canopy');
    legacySock.clear();
    game.travel(legacy, 'depths:1');
    check(landingOf(legacy.zone) === 1, 'depths rescale migration: a legacy diver (old gate AND old scaling) is grandfathered in AND reset to landing 1');
    check(legacy.char.deepest === 12, 'depths rescale migration: deepest leaderboard history stays intact across the reset');
    check(legacy.char.reentry === undefined, 'depths rescale migration: the re-entry override is consumed on first use');
    check(legacySock.got('toast').some((t) => /deepened/i.test(t.msg)), 'depths rescale migration: a one-time toast explains the reset ("The Depths have deepened...")');

    // second surface entry: reentry already consumed → falls back to the normal deepest−5
    // waypoint, and the one-time toast does not repeat.
    game.placeInZone(legacy, 'canopy');
    legacySock.clear();
    game.travel(legacy, 'depths:1');
    check(landingOf(legacy.zone) === 7, 'depths rescale migration: subsequent entries use the normal deepest−5 waypoint once the reset is consumed');
    check(!legacySock.got('toast').some((t) => /deepened/i.test(t.msg)), 'depths rescale migration: the one-time toast does not repeat on later entries');
  }

  // Re-entry waypoint: the surface door drops you at max(1, deepest−5), and never lowers deepest.
  {
    const { p } = await spawnPlayer('WayfarerSquirrel', 'depthspass1');
    p.char.quests.done = ['main10'];
    p.char.deepest = 10;
    game.placeInZone(p, 'canopy');
    game.travel(p, 'depths:1');
    check(landingOf(p.zone) === 5, 'P7-2 waypoint: deepest 10 re-enters at landing 5 (deepest−5)');
    check(p.char.deepest === 10, 'P7-2 waypoint: re-entry never lowers deepest');
  }

  // Descent: dropping through a landing hatch advances deepest one floor at a time.
  {
    const { p } = await spawnPlayer('DelverSquirrel', 'depthspass1');
    p.char.quests.done = ['main10'];
    game.placeInZone(p, 'canopy');
    game.travel(p, 'depths:1');
    check(p.char.deepest === 1, 'P7-2 descent: a first dive (deepest 0) records deepest 1');
    game.travel(p, 'depths:2'); // hatch: fromDepths → no gate/waypoint
    game.travel(p, 'depths:3');
    check(landingOf(p.zone) === 3 && p.char.deepest === 3, 'P7-2 descent: two hatches advance deepest to 3');
  }

  // Party cohesion is absolute — a member joins the leader's shard even past the cap.
  {
    const lead = await spawnPlayer('CohesionLead', 'depthspass1');
    const mem = await spawnPlayer('CohesionMem', 'depthspass1');
    handleParty(lead.p, { a: 'invite', name: 'CohesionMem' });
    handleParty(mem.p, { a: 'accept' });
    const leadShard = depths.resolveShard(lead.p, 7);
    game.placeInZone(lead.p, leadShard); // leader now occupies the shard (size 1 == cap)
    const memShard = depths.resolveShard(mem.p, 7);
    check(memShard === leadShard, 'P7-2 cohesion: a party member joins the leader\'s shard of the same landing, cap be damned');
  }

  // Cap overflow: a full shard (cap=1) mints a parallel instance for the next unpartied diver.
  {
    const one = await spawnPlayer('CapFirst', 'depthspass1');
    const two = await spawnPlayer('CapSecond', 'depthspass1');
    const id1 = depths.resolveShard(one.p, 9);
    game.placeInZone(one.p, id1); // depths:9 now at cap
    const id2 = depths.resolveShard(two.p, 9);
    check(id1 === 'depths:9' && id2 === 'depths:9#1', 'P7-2 cap: the first shard is bare depths:9; overflow mints depths:9#1');
    check(depths._depthsShardCount(9) === 2, 'P7-2 cap: landing 9 now registers two shards');
  }

  // Cull: an empty instance is reaped only after the 60s grace window, then regenerates on demand.
  {
    depths.buildDepthsZone('depths:20');
    check(S.zones.has('depths:20'), 'P7-2 cull: an instance is built + registered');
    depths.cullDepths(1_000); // first sweep only marks emptySince
    check(S.zones.has('depths:20'), 'P7-2 cull: within the grace window the instance survives');
    depths.cullDepths(1_000 + 61_000); // past 60s
    check(!S.zones.has('depths:20') && depths._depthsShardCount(20) === 0, 'P7-2 cull: past grace, the empty instance is reaped');
  }

  // HZ-F: an instance with a player in it is never culled.
  {
    const guard = await spawnPlayer('CullGuard', 'depthspass1');
    const gid = depths.resolveShard(guard.p, 21);
    game.placeInZone(guard.p, gid);
    depths.cullDepths(2_000);
    depths.cullDepths(2_000 + 61_000);
    check(S.zones.has(gid), 'P7-2 HZ-F: an occupied instance is never reaped');
  }

  // HZ-G: relogging into a vanished depths instance lands safely in the Drey (no crash, no void).
  {
    const relog = await spawnPlayer('RelogSquirrel', 'depthspass1');
    relog.p.char.zone = 'depths:990'; // an instance that was culled while they were offline
    const z = game.placeInZone(relog.p, relog.p.char.zone);
    check(relog.p.zone === 'drey' && z.id === 'drey', 'P7-2 HZ-G: relog into a gone instance falls back to the Drey');
  }
}

// ---------------------------------------------------------------------------
console.log('P7-4: Endless Depths — depth loot weights + milestone caches');
{
  const { depthGearWeights } = await import('../server/loot.js');
  const { buildOneZone } = await import('../server/zones.js');
  const { depthsPopulation } = await import('../server/depths.js');
  const SEED = 810502026;

  // The rarity weight climbs as you descend (fix/gear-ladder: the Depths ride the rarity ladder at the
  // landing's level, the owner's "progression no matter what"): Common never rises, Heroic+ and
  // Legendary never fall, every vector is sane, and trash stays below a Warden's 80/20.
  let prevCommon = Infinity; let mono = true; let bounded = true; let prevHp = -1;
  for (let N = 0; N <= 40; N++) {
    const w = depthGearWeights(N);
    if (w[0] > prevCommon + 1e-9) mono = false; // Common never rises
    prevCommon = w[0];
    if (w[3] + w[4] < prevHp - 1e-9) bounded = false; // Heroic+ never falls
    prevHp = w[3] + w[4];
    if (w[3] + w[4] >= 80 || w[4] >= 20) bounded = false; // below the Warden, always
    if (w.some((x) => x < 0)) bounded = false; // no negative weights
    if (Math.abs(w.reduce((a, c) => a + c, 0) - 100) > 1e-6) bounded = false; // conserves 100 total
  }
  check(mono, 'P7-4 weights: Common rarity weight is monotonically non-increasing with depth');
  check(bounded, 'P7-4 weights: Heroic+ never falls with depth, stays below the Warden, non-negative, sums to 100');
  check(depthGearWeights(30)[3] + depthGearWeights(30)[4] > depthGearWeights(1)[3] + depthGearWeights(1)[4] && depthGearWeights(30)[4] > 0, 'P7-4 weights: landing 30 pays more Heroic+ than landing 1, and Legendary is reachable in trash');

  // Milestone cache: every 5th landing carries a T5 treasure chest.
  // X-3 AMENDMENT: the between-milestone landings are no longer BARE — they now carry the depth
  // curve's smaller chests (server/depths.js depthsChestPlan; the full curve is gated in
  // test/chests.js). What P7-4 actually needs to stay true is that the milestone cache is
  // SPECIAL, so that's what's asserted here now: it out-TIERS its neighbours rather than being
  // the only chest in the shaft.
  const z5 = buildOneZone('depths:5', SEED, depthsPopulation('depths:5'));
  const z4 = buildOneZone('depths:4', SEED, depthsPopulation('depths:4'));
  const z10 = buildOneZone('depths:10#2', SEED, depthsPopulation('depths:10#2'));
  check(z5.chests.length === 1 && z5.chests[0].tier === 5, 'P7-4 cache: landing 5 spawns exactly one T5 milestone chest');
  check(z4.chests.length > 0 && z4.chests.every((c) => c.tier < 5), 'P7-4 cache: landing 4 carries only lesser-tier chests, so the milestone still reads as the prize');
  check(z10.chests.length === 1 && z10.chests[0].tier === 5, 'P7-4 cache: a shard of landing 10 also carries the cache (keyed on the landing, not the suffix)');
}

// ---------------------------------------------------------------------------
console.log('P7-5: Endless Depths — floor affixes, Wardens, the Dare');
{
  const depths = await import('../server/depths.js');
  const { buildOneZone } = await import('../server/zones.js');

  // Floor affix: exactly one, deterministic per landing (same seed → same affix).
  const a1 = depths.depthsPopulation('depths:3', S.worldSeed).affix;
  const a2 = depths.depthsPopulation('depths:3', S.worldSeed).affix;
  check(Array.isArray(a1) && a1.length === 1, 'P7-5 affix: a landing carries exactly one base affix');
  check(JSON.stringify(a1) === JSON.stringify(a2), 'P7-5 affix: the affix is deterministic per landing (seed-derived)');
  check(depths.affixLabels(a1).length === 1, 'P7-5 affix: it maps to a human label for the entry toast');
  const dared = depths.depthsPopulation('depths:3', S.worldSeed, 2).affix;
  check(dared.length === 3 && dared[0] === a1[0], 'P7-5 affix: 2 Dare stacks add 2 affixes atop the deterministic base');

  // Warden: an elite on every 5th landing — never boss:true, far tougher, absent otherwise.
  const wz = buildOneZone('depths:5', S.worldSeed, depths.depthsPopulation('depths:5', S.worldSeed));
  const warden = wz.enemies.find((e) => e.elite);
  check(!!warden && warden.name === 'Depths Warden', 'P7-5 warden: a Depths Warden elite guards landing 5');
  check(warden && !ENEMY_TYPES[warden.type].boss, 'P7-5 warden: it is an elite type, never boss:true (no zone seal)');
  check(warden && warden.lv === 38 && warden.maxHp >= ENEMY_TYPES[warden.type].hp * 4, 'P7-5 warden: lv 38 with ≥4× its base-type HP');
  const nz = buildOneZone('depths:4', S.worldSeed, depths.depthsPopulation('depths:4', S.worldSeed));
  check(!nz.enemies.some((e) => e.elite), 'P7-5 warden: a non-milestone landing (4) has no Warden');

  // The Dare: /dare stacks once a Warden has fallen, and clears on leaving the Depths.
  const d = await spawnPlayer('DareSquirrel', 'depthspass1');
  const sid = depths.resolveShard(d.p, 5);
  game.placeInZone(d.p, sid);
  game.handleChatCommand(d.p, '/dare');
  check((d.p.dareStacks || 0) === 0, "P7-5 dare: /dare is refused before the landing's Warden falls");
  S.zones.get(sid).wardenDown = true;
  game.handleChatCommand(d.p, '/dare');
  game.handleChatCommand(d.p, '/dare');
  check(d.p.dareStacks === 2, 'P7-5 dare: /dare stacks once the Warden lies fallen');
  game.travel(d.p, 'canopy');
  check((d.p.dareStacks || 0) === 0, 'P7-5 dare: leaving the Depths clears the Dare');
}

// ---------------------------------------------------------------------------
console.log('P7-6: Endless Depths — deepest leaderboard + Daily Dive');
{
  // Leaderboard rows carry the deepest-landing stat.
  const L = await spawnPlayer('RankSquirrel', 'depthspass1');
  L.p.char.level = 99; // float to the top of the level-sorted board so the row is in the top 10
  L.p.char.deepest = 12;
  L.sock.clear();
  game.handleLeaderboard(L.p);
  const lb = L.sock.last('leaderboard');
  check(!!lb && Array.isArray(lb.rows), 'P7-6 board: a leaderboard reply arrives');
  const mine = lb.rows.find((r) => r.name === 'RankSquirrel');
  check(mine && mine.deepest === 12, 'P7-6 board: rows carry the deepest Endless Depths landing');
  check(lb.rows.every((r) => 'deepest' in r), 'P7-6 board: every row includes the deepest field (even 0)');

  const D = await spawnPlayer('DiveSquirrel', 'depthspass1');
  D.p.char.quests.done = ['main10'];
  D.p.char.dailyDive = undefined;
  game.placeInZone(D.p, 'canopy');
  game.travel(D.p, 'depths:1');
  const today = new Date().toISOString().slice(0, 10);
  check(D.p.char.dailyDive === today && D.p.diveBonus === 1.25, 'P7-6 dive: the day\'s first dive stamps dailyDive + grants +25% loot');
  game.travel(D.p, 'canopy');
  check(D.p.diveBonus === 1, 'P7-6 dive: leaving the Depths ends the Daily Dive bonus');
  game.travel(D.p, 'depths:1');
  check(D.p.diveBonus === 1, 'P7-6 dive: a same-day re-entry does not re-grant the bonus');
}

// ---------------------------------------------------------------------------
console.log('P7-7: telemetry counters + metrics.jsonl flush');
{
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');

  const loginsBefore = S.metrics.logins;
  const T = await spawnPlayer('MetricSquirrel', 'depthspass1');
  check(S.metrics.logins === loginsBefore + 1, 'P7-7: a login increments S.metrics.logins');

  T.p.char.quests.done = ['main10'];
  game.placeInZone(T.p, 'canopy');
  game.travel(T.p, 'depths:1');
  check(S.metrics.deepestSeen >= 1, 'P7-7: entering a landing raises deepestSeen');

  S.metrics.maxLevelSeen = 0;
  T.p.char.level = 1; T.p.char.xp = 0;
  game.awardXp(T.p, 100_000_000);
  check(T.p.char.level > 1 && S.metrics.maxLevelSeen === T.p.char.level, 'P7-7: a level-up records maxLevelSeen');

  // Rollover flush: a stale open day closes as one parseable JSON line, then the counters reset.
  S.metrics.logins = 7; S.metrics.newChars = 3; S.metrics.maxLevelSeen = 42; S.metrics.deepestSeen = 9;
  S.daily = { date: '2000-01-01', dungeon: 'meadow' };
  game.maybeDailyReset(Date.now());
  const lines = fsMod.readFileSync(pathMod.join(process.env.DATA_DIR, 'metrics.jsonl'), 'utf8').trim().split('\n');
  const last = JSON.parse(lines[lines.length - 1]);
  check(last.date === '2000-01-01' && last.logins === 7 && last.newChars === 3 && last.maxLevelSeen === 42 && last.deepestSeen === 9,
    'P7-7: the rollover appends a parseable JSON line for the closing day');
  check(S.metrics.logins === 0 && S.metrics.deepestSeen === 0, 'P7-7: counters reset after the flush');
}

// ---------------------------------------------------------------------------
console.log('Ledge bumpers: grounded moves stay on the ledge; jumping leaps off; stairs still walk');
{
  const { canMoveTo, tileToWorld, isFloor, layersAt, resolveHeight } = await import('../shared/dungeon.js');
  const d = S.zones.get('drey').dungeon;

  // Find, in the real Drey, (a) a bumper edge — a step blocked grounded but allowed airborne —
  // and (b) a walkable downward stair step. Standing height must come from the tile's LAYERS
  // (a squirrel on a deck stands at the deck height, not the ground under it).
  let ledge = null; let stair = null;
  for (let ty = 1; ty < d.H - 1 && (!ledge || !stair); ty++) {
    for (let tx = 1; tx < d.W - 1 && (!ledge || !stair); tx++) {
      if (!isFloor(d, tx, ty)) continue;
      const a = tileToWorld(tx, ty);
      for (const hA of layersAt(d, tx, ty)) {
        for (const [ox, oy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          if (!isFloor(d, tx + ox, ty + oy)) continue;
          const b = tileToWorld(tx + ox, ty + oy);
          const grounded = canMoveTo(d, a.x, a.z, b.x, b.z, 0.45, hA, false);
          const airborne = canMoveTo(d, a.x, a.z, b.x, b.z, 0.45, hA, true);
          if (!ledge && !grounded && airborne) ledge = { a, b, hA };
          if (!stair && grounded) {
            const toH = resolveHeight(d, b.x, b.z, hA);
            if (toH !== null && toH - hA < -0.1 && toH - hA > -0.8) stair = { a, b, hA };
          }
        }
      }
    }
  }
  check(!!ledge, 'bumpers: the Drey has a real ledge edge (blocked grounded, allowed airborne)');
  check(!!stair, 'bumpers: the Drey has a walkable downward stair step (grounded moves still descend)');

  if (ledge) {
    const { p } = await spawnPlayer('EdgeSquirrel', 'edgepass99');
    game.placeInZone(p, 'drey');
    // stand at the top of the ledge
    p.x = ledge.a.x; p.z = ledge.a.z; p.elev = ledge.hA;
    // grounded walk toward the drop → the bumper holds the line
    p.lastMoveAt = Date.now() - 600; // widen the anti-speed clamp so one move can cross a tile
    game.handleMove(p, [ledge.b.x, ledge.b.z, 0, 1]);
    check(Math.hypot(p.x - ledge.a.x, p.z - ledge.a.z) < 0.01, 'bumpers: a grounded walk off the ledge is blocked (position holds)');
    // jump, then the same move → the leap is allowed
    game.handleJump(p);
    p.lastMoveAt = Date.now() - 600;
    game.handleMove(p, [ledge.b.x, ledge.b.z, 0, 1]);
    check(Math.hypot(p.x - ledge.b.x, p.z - ledge.b.z) < 0.01, 'bumpers: jumping then walking leaps off the same ledge');
    // ...and once the airborne window lapses, the bumper is back
    p.airborneUntil = 0;
    p.x = ledge.a.x; p.z = ledge.a.z; p.elev = ledge.hA;
    p.lastMoveAt = Date.now() - 600;
    game.handleMove(p, [ledge.b.x, ledge.b.z, 0, 1]);
    check(Math.hypot(p.x - ledge.a.x, p.z - ledge.a.z) < 0.01, 'bumpers: after the airborne window lapses the edge blocks again');
  }
  if (stair) {
    const { p } = await spawnPlayer('StairSquirrel', 'stairpass9');
    game.placeInZone(p, 'drey');
    p.x = stair.a.x; p.z = stair.a.z; p.elev = stair.hA;
    p.lastMoveAt = Date.now() - 600;
    game.handleMove(p, [stair.b.x, stair.b.z, 0, 1]);
    check(Math.hypot(p.x - stair.b.x, p.z - stair.b.z) < 0.01, 'bumpers: walking DOWN a normal stair step still works grounded');
  }
}

// ---------------------------------------------------------------------------
console.log('WP-B: custom tile types — non-walkable water blocks movement + reachability like a wall');
{
  const { isFloor, hasFloorGeometry, canMoveTo, layersAt, resolveHeight, tileTypeAt, tileToWorld } = await import('../shared/dungeon.js');
  const { setTileType, addTileType } = await import('../shared/leveledit.js');
  const { checkZoneReachable } = await import('../shared/reachability.js');
  const { serializeDungeon, deserializeDungeon, stringifyLevel } = await import('../shared/levelformat.js');

  // A tiny all-floor room: spawn at the west, exit at the east.
  const W = 10, H = 5;
  const mk = () => ({ W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), spawn: { tx: 1, ty: 2 }, exits: [{ tx: 8, ty: 2, to: 'x', label: 'east' }], pois: {}, rooms: [], props: [] });

  // Baseline: fully open room is beatable.
  const base = mk();
  check(checkZoneReachable(base).ok, 'WP-B: the open control room is reachable (exit clear)');

  // Register a water type and paint a full-height moat down column tx=4, sealing the exit.
  const d = mk();
  const waterId = addTileType(d, { key: 'water', label: 'Water', walkable: false, hex: 0x2f6f9f });
  const moat = []; for (let ty = 0; ty < H; ty++) moat.push({ tx: 4, ty });
  setTileType(d, moat, waterId);

  // Collision semantics on a water cell.
  check(!isFloor(d, 4, 2), 'WP-B: isFloor is FALSE on a non-walkable water cell');
  check(hasFloorGeometry(d, 4, 2), 'WP-B: hasFloorGeometry stays TRUE on water (still renders as ground)');
  check(layersAt(d, 4, 2).length === 0, 'WP-B: water contributes no walkable layer');
  const a = tileToWorld(3, 2), wcell = tileToWorld(4, 2);
  check(!canMoveTo(d, a.x, a.z, wcell.x, wcell.z, 0.45, 0, false), 'WP-B: you cannot walk onto water (grounded)');
  check(!canMoveTo(d, a.x, a.z, wcell.x, wcell.z, 0.45, 0, true), 'WP-B: you cannot fall/drop onto water either');

  // The moat seals the exit → the reachability gate fails, exactly like a wall would.
  const res = checkZoneReachable(d);
  check(!res.ok && res.failures.some((f) => f.kind === 'exit'), 'WP-B: a water moat sealing the exit FAILS the reachability gate (HZ-2)');
  // Prove equivalence to a wall: the same column as walls fails identically.
  const wallVer = mk(); for (let ty = 0; ty < H; ty++) wallVer.tiles[ty * W + 4] = 0;
  const wres = checkZoneReachable(wallVer);
  check(!wres.ok && wres.failures.some((f) => f.kind === 'exit'), 'WP-B: a wall column fails the SAME way (water == wall for collision)');

  // A WALKABLE type with a heightDelta lifts the standable surface (rubble mound).
  const r = mk();
  const rubbleId = addTileType(r, { key: 'rubble', label: 'Rubble', walkable: true, heightDelta: 0.5, hex: 0x7c756b });
  setTileType(r, [{ tx: 5, ty: 2 }], rubbleId);
  check(isFloor(r, 5, 2), 'WP-B: a walkable type stays floor');
  check(Math.abs(layersAt(r, 5, 2)[0] - 0.5) < 1e-6, 'WP-B: heightDelta raises the walkable surface (0 -> 0.5)');
  check(checkZoneReachable(r).ok, 'WP-B: a walkable rubble tile does not break reachability');

  // Fail-OPEN: a cell tagged with an id the registry does not carry is treated as plain.
  const u = mk();
  u.tileType = new Uint8Array(W * H); u.tileType[2 * W + 4] = 99; // no such id
  check(isFloor(u, 4, 2), 'WP-B: an unknown tile-type id fails OPEN (plain walkable floor)');

  // Registry + tags round-trip through serialize and stay byte-stable.
  const onDisk = stringifyLevel(serializeDungeon(d));
  const d2 = deserializeDungeon(JSON.parse(onDisk));
  check(!!(d2.tileTypes && d2.tileTypes[0] && d2.tileTypes[0].walkable === false), 'WP-B: tileTypes registry survives round-trip');
  check(d2.tileType && d2.tileType[2 * W + 4] === waterId, 'WP-B: per-cell tileType survives round-trip');
  check(!tileTypeAt(d2, 0, 0) && tileTypeAt(d2, 4, 2), 'WP-B: tileTypeAt resolves painted cells and skips plain ones');
  check(onDisk === stringifyLevel(serializeDungeon(d2)), 'WP-B: a typed level is byte-stable across round-trip');

  // The walkability-from-tile-type read is a shared-generation change → PROTO must have bumped
  // (a stale client without the reading code would desync on non-walkable tiles — HZ-5).
  check(PROTO >= 8, 'WP-B: PROTO bumped to >=8 for the walkability-from-tile-type collision change');
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 1: CLIMBING — server-authoritative latch / ascend / mantle / knock-off');
{
  const { climbColumnAt, isClimbable, tileToWorld, worldToTile } = await import('../shared/dungeon.js');
  const { setTileType, addTileType } = await import('../shared/leveledit.js');

  // Build a bark column at a foot cell with a 1.5-high deck one tile to the EAST (the mantle
  // target), painted into the drey so a real joined player can climb it. We edit the live zone
  // dungeon in place (test-only) around the player's spawn.
  const CL = await spawnPlayer('ClimberNut', 'climbpass9');
  game.placeInZone(CL.p, 'drey');
  const cz = S.zones.get('drey');
  const d = cz.dungeon;
  const at = (tx, ty) => ty * d.W + tx;
  // pick a clear patch near spawn
  const ftx = d.spawn.tx + 6, fty = d.spawn.ty;
  d.tiles[at(ftx, fty)] = 1; d.heights[at(ftx, fty)] = 0;                 // foot ground
  d.tiles[at(ftx - 1, fty)] = 1; d.heights[at(ftx - 1, fty)] = 0;         // stand-here (west) ground
  d.tiles[at(ftx + 1, fty)] = 1; d.heights[at(ftx + 1, fty)] = 1.5;       // mantle deck (east)
  const barkId = addTileType(d, { key: 'bark', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true });
  setTileType(d, [{ tx: ftx, ty: fty }], barkId);

  check(isClimbable(d, ftx, fty), 'climb: the painted bark cell reads climbable');
  const col = climbColumnAt(d, ftx, fty);
  check(!!col && Math.abs(col.top - 1.5) < 1e-6 && !!col.mantle, 'climb: column auto-tops onto the adjacent 1.5 deck');

  // Stand the player just WEST of the column, at ground, facing east toward it.
  const stand = tileToWorld(ftx - 1, fty);
  const colW = tileToWorld(ftx, fty);
  CL.p.x = stand.x; CL.p.z = stand.z; CL.p.elev = 0;
  CL.p.rot = Math.atan2(colW.x - CL.p.x, colW.z - CL.p.z);
  CL.p.stamina = CL.p.maxStamina;

  // --- latch only onto a climbable column ---
  game.handleClimb(CL.p, 'on');
  check(CL.p.climbing === true, 'climb: latch succeeds facing a climbable column');
  check(CL.sock.got('ev').some((e) => e.k === 'climb' && e.on === 1 && e.id === CL.p.id), 'climb: latch broadcasts a {k:climb,on:1} event');

  // --- a modified client can't warp while latched (handleMove is ignored) ---
  const wx = CL.p.x, wz = CL.p.z;
  game.handleMove(CL.p, [CL.p.x + 40, CL.p.z + 40, CL.p.rot, 1, 0, 0]);
  check(CL.p.x === wx && CL.p.z === wz, 'climb: handleMove is ignored while latched (anti-teleport)');

  // --- no attacks / abilities while latched (WP-1E) ---
  CL.p.lastAttackAt = 0;
  const evBefore = CL.sock.got('ev').length;
  game.handleAttack(CL.p, CL.p.rot);
  check(!CL.sock.got('ev').slice(evBefore).some((e) => e.k === 'hit' || e.k === 'swing'), 'climb: attacks are rejected while latched');

  // --- ascend drains stamina and raises elev through server ticks ---
  CL.p.climbDir = 'up';
  const staBefore = CL.p.stamina, elevBefore = CL.p.elev;
  for (let i = 0; i < 3; i++) game.tick();
  check(CL.p.stamina < staBefore, 'climb: ascending drains stamina per tick');
  check(CL.p.climbing ? CL.p.elev > elevBefore : true, 'climb: elev rises while ascending (or already mantled)');

  // --- keep ticking to the top → it STOPS at the lip (fix/climbing: nothing carries you over by
  // itself), then jump there pulls the player up onto the deck over a few ticks, and unlatches ---
  for (let i = 0, last = -1; i < 60 && CL.p.climbing && CL.p.elev !== last; i++) { last = CL.p.elev; game.tick(); }
  check(CL.p.climbing && Math.abs(CL.p.elev - (1.5 - 0.6)) < 1e-6, `climb: reaching the top stops at the lip, hands on the edge (${CL.p.elev})`);
  game.handleClimb(CL.p, 'jump');
  check(!!CL.p.climbPull && CL.sock.got('ev').some((e) => e.k === 'climb' && e.on === 1 && Array.isArray(e.pull) && e.id === CL.p.id), 'climb: jump at the lip starts the pull-up and tells the zone its two ends');
  for (let i = 0; i < 20 && CL.p.climbing; i++) game.tick();
  check(!CL.p.climbing, 'climb: the pull-up ends on the deck and unlatches (mantle)');
  check(Math.abs(CL.p.elev - 1.5) < 0.2, 'climb: mantle lands the player on the 1.5 deck');
  const eastDeck = tileToWorld(ftx + 1, fty);
  check(Math.hypot(CL.p.x - eastDeck.x, CL.p.z - eastDeck.z) < 1.2, 'climb: mantle places the player on the deck tile');
  check(CL.sock.got('ev').some((e) => e.k === 'climb' && e.on === 0 && e.id === CL.p.id), 'climb: mantle broadcasts a {k:climb,on:0} event');
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 1: CLIMBING — 0-stamina slide-down release, hit knock-off, non-climbable reject');
{
  const { isClimbable, tileToWorld } = await import('../shared/dungeon.js');
  const { setTileType, addTileType } = await import('../shared/leveledit.js');
  const CL = await spawnPlayer('ClimberTwo', 'climbpass9');
  game.placeInZone(CL.p, 'drey');
  const cz = S.zones.get('drey');
  const d = cz.dungeon;
  const at = (tx, ty) => ty * d.W + tx;
  const ftx = d.spawn.tx + 10, fty = d.spawn.ty + 4;
  d.tiles[at(ftx, fty)] = 1; d.heights[at(ftx, fty)] = 0;
  d.tiles[at(ftx - 1, fty)] = 1; d.heights[at(ftx - 1, fty)] = 0;
  // tall free-standing bark (no adjacent deck) so it rises the default height with no mantle
  const barkId = addTileType(d, { key: 'bark2', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true });
  setTileType(d, [{ tx: ftx, ty: fty }], barkId);
  const stand = tileToWorld(ftx - 1, fty), colW = tileToWorld(ftx, fty);

  // --- non-climbable wall rejects latch ---
  const RJ = await spawnPlayer('NoClimbNut', 'climbpass9');
  game.placeInZone(RJ.p, 'drey');
  // place RJ next to a plain wall cell (no climbable tile adjacent)
  const wtx = d.spawn.tx + 10, wty = d.spawn.ty + 8;
  d.tiles[at(wtx, wty)] = 0; // a plain wall
  d.tiles[at(wtx - 1, wty)] = 1; d.heights[at(wtx - 1, wty)] = 0;
  const rstand = tileToWorld(wtx - 1, wty), rwall = tileToWorld(wtx, wty);
  RJ.p.x = rstand.x; RJ.p.z = rstand.z; RJ.p.elev = 0;
  RJ.p.rot = Math.atan2(rwall.x - RJ.p.x, rwall.z - RJ.p.z);
  RJ.p.stamina = RJ.p.maxStamina;
  game.handleClimb(RJ.p, 'on');
  check(RJ.p.climbing === false, 'climb: latch onto a plain (non-climbable) wall is rejected');

  // --- 0-stamina forces a slide-down + release (never an instant drop) ---
  CL.p.x = stand.x; CL.p.z = stand.z; CL.p.elev = 0;
  CL.p.rot = Math.atan2(colW.x - CL.p.x, colW.z - CL.p.z);
  CL.p.stamina = CL.p.maxStamina;
  game.handleClimb(CL.p, 'on');
  check(CL.p.climbing, 'climb: latched onto the free-standing bark column');
  CL.p.climbDir = 'up';
  for (let i = 0; i < 6; i++) game.tick();
  const midElev = CL.p.elev;
  check(CL.p.climbing && midElev > 0.3, 'climb: climbed partway up the free-standing column');
  // drain to zero: force it, then tick — should slide down and release at the foot
  CL.p.stamina = 0;
  for (let i = 0; i < 80 && CL.p.climbing; i++) game.tick();
  check(!CL.p.climbing, 'climb: 0 stamina forces a slide-down and eventual release');
  check(Math.abs(CL.p.elev - 0) < 0.2, 'climb: the forced release lands back at the column foot (no fall damage)');

  // --- a HEAVY hit while latched knocks you off (a light one costs grip, test/climbbugs.mjs) + bills a non-lethal fall from height ---
  CL.p.x = stand.x; CL.p.z = stand.z; CL.p.elev = 0;
  CL.p.rot = Math.atan2(colW.x - CL.p.x, colW.z - CL.p.z);
  CL.p.stamina = CL.p.maxStamina; CL.p.hp = CL.p.maxHp;
  game.handleClimb(CL.p, 'on');
  CL.p.climbDir = 'up';
  for (let i = 0; i < 40 && CL.p.climbing && CL.p.elev < 2.9; i++) game.tick();
  const highElev = CL.p.elev;
  check(CL.p.climbing && highElev > 2.5, 'climb: climbed high up the free-standing column before the hit');
  game.damagePlayer(CL.p, CL.p.maxHp * 0.5, null);
  check(!CL.p.climbing, 'climb: taking a heavy hit while latched knocks you off (unlatch)');
  check(CL.p.elev < 0.5, 'climb: the knock-off drops you to the ground below');
  check(CL.sock.got('ev').some((e) => e.k === 'climb' && e.on === 0 && e.knocked === 1 && e.id === CL.p.id), 'climb: knock-off broadcasts {k:climb,on:0,knocked:1}');
  check(!CL.p.dead && CL.p.hp >= 1, 'climb: the knock-off fall is non-lethal (hp stays >= 1)');
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 2: CHARGED JUMP — clamp, widened window, stamina cost, regression-lock the plain jump');
{
  const J = await spawnPlayer('ChargeNut', 'chargepass9');
  game.placeInZone(J.p, 'drey');

  // A charge-0 / absent jump must be BYTE-IDENTICAL to today's jump: airborneUntil = now + 1300,
  // no stamina spent. This regression-locks the tutorial jump-gap + the ledge-drop window (WP-2D).
  J.p.stamina = J.p.maxStamina; J.p.lastJumpAt = 0;
  let t0 = Date.now();
  game.handleJump(J.p); // no charge arg → undefined → 0
  check(J.p.airborneUntil - t0 >= 1290 && J.p.airborneUntil - t0 <= 1320, 'charged jump: an ABSENT charge is a plain jump (airborne window ~1300ms — regression-lock)');
  check(J.p.stamina === J.p.maxStamina, 'charged jump: a charge-0 jump spends NO stamina (byte-identical to the pre-P2 jump)');

  // A full charge widens the drop-window monotonically and spends stamina.
  J.p.stamina = J.p.maxStamina; J.p.lastJumpAt = 0;
  let t1 = Date.now();
  game.handleJump(J.p, 1);
  check(J.p.airborneUntil - t1 >= 1690 && J.p.airborneUntil - t1 <= 1720, 'charged jump: a FULL charge widens the airborne window to ~1700ms');
  check(J.p.stamina < J.p.maxStamina, 'charged jump: a charge costs stamina (proportional to the charge)');

  // A partial charge lands strictly between plain and full (monotonic in charge).
  J.p.stamina = J.p.maxStamina; J.p.lastJumpAt = 0;
  let t2 = Date.now();
  game.handleJump(J.p, 0.5);
  const half = J.p.airborneUntil - t2;
  check(half > 1300 && half < 1700, 'charged jump: a partial charge widens the window monotonically between plain and full');

  // ANTI-CHEAT: a forged charge > 1 is CLAMPED — a modified client can NEVER exceed the server max
  // arc (the airborne window is the sole server-side jump signal; capping it caps the reachable arc).
  J.p.stamina = J.p.maxStamina; J.p.lastJumpAt = 0;
  let t3 = Date.now();
  game.handleJump(J.p, 9999);
  check(J.p.airborneUntil - t3 <= 1720, 'charged jump anti-cheat: a forged charge:9999 is clamped to 1 — the airborne window can NEVER exceed the server max arc (~1700ms)');
  J.p.stamina = J.p.maxStamina; J.p.lastJumpAt = 0;
  let t4 = Date.now();
  game.handleJump(J.p, Infinity);
  check(J.p.airborneUntil - t4 <= 1320, 'charged jump anti-cheat: a non-finite charge degrades to 0 (a plain jump), never an infinite window');

  // Charge is stamina-gated: at 0 stamina there is no boost (a plain jump, no free height).
  J.p.stamina = 0; J.p.lastJumpAt = 0;
  let t5 = Date.now();
  game.handleJump(J.p, 1);
  check(J.p.airborneUntil - t5 <= 1320, 'charged jump: at 0 stamina the charge is forced to 0 — a plain jump, no free height');
}

// ---------------------------------------------------------------------------
console.log('LEAP: the charged jump given a direction — normalisation, shared-constant window, old-client identity, the server clamp passes an honest leap and still rejects a teleport');
{
  const L = await import('../shared/locomotion.js');
  const { tileToWorld } = await import('../shared/dungeon.js');
  const J = await spawnPlayer('LeapNut', 'leappass9');
  game.placeInZone(J.p, 'drey');
  const arm = () => { J.p.stamina = J.p.maxStamina; J.p.lastJumpAt = 0; J.p.sprinting = false; J.sock.msgs.length = 0; };
  const within = (v, target, tol) => Math.abs(v - target) <= tol;
  const jumpEv = () => J.sock.got('ev').filter((e) => e.k === 'jump' && e.id === J.p.id).pop();

  // (1) direction normalisation + clamping: a unit vector, a forged 900-long vector and a scruffy
  // (3,4) all resolve to the SAME leap; a zero / non-finite / absent direction is no leap at all.
  arm(); game.handleJump(J.p, 1, 0, 1);
  const unitSpeed = J.p.leapSpeed;
  check(within(unitSpeed, L.leapSpeed(1), 1e-9), `leap: a unit direction at full charge launches at leapSpeed(1) = ${L.leapSpeed(1)} (got ${unitSpeed})`);
  check(J.p.leapUntil > 0 && J.p.leapUntil === J.p.airborneUntil, 'leap: the horizontal clamp window opens for exactly the airborne window');
  arm(); game.handleJump(J.p, 1, 0, 900);
  check(within(J.p.leapSpeed, unitSpeed, 1e-9), 'leap anti-cheat: a forged 900-long direction is normalised — the SAME launch speed as a unit vector');
  arm(); game.handleJump(J.p, 1, 3, 4);
  check(within(J.p.leapSpeed, unitSpeed, 1e-9), 'leap: a (3,4) direction normalises to a unit heading (speed unchanged by vector length)');
  for (const [dx, dz, label] of [[0, 0, 'a zero vector'], [NaN, 1, 'a NaN component'], [Infinity, 0, 'an infinite component'], [undefined, undefined, 'an absent direction']]) {
    arm(); game.handleJump(J.p, 1, dx, dz);
    check(J.p.leapUntil === 0 && J.p.leapSpeed === 0, `leap: ${label} is NOT a leap (no clamp window, no launch speed)`);
  }
  check(L.normaliseLeapDir(0, 900).dz === 1 && L.normaliseLeapDir(3, 4).dx === 0.6, 'leap: normaliseLeapDir returns unit components');

  // (2) the drop-window widening matches the shared constants, for a leap AND for a plain jump.
  for (const c of [0, 0.5, 1]) {
    arm(); let t = Date.now(); game.handleJump(J.p, c, 1, 0);
    check(within(J.p.airborneUntil - t, L.leapWindowMs(c), 25), `leap: at charge ${c} the airborne window is leapWindowMs(${c}) = ${L.leapWindowMs(c)} ms (got ${J.p.airborneUntil - t})`);
    arm(); t = Date.now(); game.handleJump(J.p, c);
    check(within(J.p.airborneUntil - t, L.JUMP_WINDOW_BASE_MS + Math.round(c * L.JUMP_WINDOW_CHARGE_MS), 25), `leap: a directionless charge ${c} keeps the plain window the shared module restates (${L.JUMP_WINDOW_BASE_MS} + ${c}·${L.JUMP_WINDOW_CHARGE_MS})`);
  }
  check(L.leapWindowMs(1) - (L.JUMP_WINDOW_BASE_MS + L.JUMP_WINDOW_CHARGE_MS) === L.LEAP_WINDOW_PAD_MS, 'leap: the window grows by exactly LEAP_WINDOW_PAD_MS over the charged jump');

  // (3) an old client (no direction) is byte-identical to today: window ~1300, no stamina spent,
  // no leap fields, and the broadcast carries no `lp` key at all.
  arm(); const t0 = Date.now(); game.handleJump(J.p);
  check(within(J.p.airborneUntil - t0, 1300, 25) && J.p.stamina === J.p.maxStamina && J.p.leapUntil === 0 && J.p.leapSpeed === 0, 'leap: an old-client {t:jump} with no direction is today\'s plain jump (window 1300, free, no leap state)');
  const plainEv = jumpEv();
  check(plainEv && !('lp' in plainEv) && Object.keys(plainEv).sort().join() === 'ch,id,k,t', `leap: the plain jump broadcast is byte-identical (keys ${Object.keys(plainEv || {}).sort().join()})`);
  arm(); game.handleJump(J.p, 1, 1, 0);
  const leapEv = jumpEv();
  check(leapEv && leapEv.lp === 1 && leapEv.ch === 1, 'leap: a leap broadcasts the same jump ev plus lp:1 (additive; remotes play the stretched pose off it)');

  // (4) stamina: a full leap costs more than a full jump, by exactly LEAP_DRAIN (18 + 12 = 30).
  arm(); game.handleJump(J.p, 1); const jumpCost = J.p.maxStamina - J.p.stamina;
  arm(); game.handleJump(J.p, 1, 1, 0); const leapCost = J.p.maxStamina - J.p.stamina;
  check(leapCost > jumpCost && within(leapCost - jumpCost, L.LEAP_DRAIN, 1e-9), `leap: a full leap costs ${leapCost} vs a full jump's ${jumpCost} (the difference is LEAP_DRAIN ${L.LEAP_DRAIN})`);
  arm(); game.handleJump(J.p, 0, 1, 0);
  check(J.p.stamina === J.p.maxStamina, 'leap: a TAP leap (charge 0) is free, like a tap jump');
  arm(); J.p.stamina = 0; game.handleJump(J.p, 1, 1, 0);
  check(J.p.leapUntil > 0 && within(J.p.leapSpeed, L.leapSpeed(0), 1e-9), 'leap: at 0 stamina the charge is forced to 0 — still a leap, at the tap speed (walk momentum, nothing bought)');

  // (5) + (6) the server's clamp: stage a long flat corridor in the Drey so nothing but the speed
  // clamp can stop a move, then drive the leap at the client's real 15 Hz cadence.
  const zone = S.zones.get('drey');
  const realDungeon = zone.dungeon;
  const W = 40, H = 6;
  zone.dungeon = { W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), spawn: { tx: 1, ty: 3 }, exits: [], pois: {}, rooms: [], props: [] };
  const start = tileToWorld(2, 3);
  // THE CLOCK (fix/leap-landing-check). The server now bounds a jump by its own arc, and part of
  // that bound is the time since the jump arrived (server/jumparc.js arcReachRadius). Back-dating
  // lastMoveAt fakes a move's dt but not that time, so this block runs on a clock of its own that
  // each move advances by exactly its dt. Restored before the block ends.
  const realNow = Date.now;
  let clockT = realNow();
  Date.now = () => clockT;
  const stand = () => { game.placeInZone(J.p, 'drey'); J.p.x = start.x; J.p.z = start.z; J.p.elev = 0; J.p.lastJumpAt = 0; J.p.stamina = J.p.maxStamina; J.p.airborneUntil = 0; J.p.leapUntil = 0; J.p.leapSpeed = 0; J.p.lastMoveAt = clockT; };
  const move = (x, z, dtMs = 67, sprint = 0) => { clockT += dtMs; game.handleMove(J.p, [x, z, 0, 1, sprint, 0]); };
  const walkSpeed = 7 * (1 + (J.p.totals.moveSpeed || 0));

  // A full-charge leap off a SPRINT keeps the sprint's momentum (11.2 u/s) plus the steer budget,
  // and the sprint flag drops the moment the key is released mid-air. Under the old clamp that
  // honest 12.3 u/s is truncated to walk·1.5; under the leap window it passes untouched.
  stand(); J.p.sprinting = true; game.handleJump(J.p, 1, 1, 0); J.p.sprinting = false;
  const launch = J.p.leapSpeed;
  check(within(launch, Math.max(L.leapSpeed(1), walkSpeed * 1.6), 1e-9), `leap: a sprinting leap launches at the sprint's momentum (${launch.toFixed(2)} u/s), never slower than the run it came off`);
  const honest = L.leapCapSpeed(launch, walkSpeed); // launch + LEAP_AIR_STEER·walk — the most an honest client moves
  let cx = start.x; const flightMs = 1080; let steps = 0;
  for (let ms = 0; ms < flightMs; ms += 67) { cx += honest * 0.067; move(cx, start.z, 67, 0); steps++; }
  const travelled = J.p.x - start.x;
  check(within(travelled, cx - start.x, 1e-6), `leap: the server passes an honest full-charge leap's whole travel (${travelled.toFixed(2)} u over ${steps} moves; nothing truncated)`);
  check(travelled > walkSpeed * 1.5 * 0.067 * steps, 'leap: ...which is MORE than the walk clamp alone would have allowed (the widened window did the work)');
  // fix/small-batch-0927, fix 3: this leap was launched off a SPRINT, so its budget is the sprint
  // figure. The helper used to have no run speed and reported the standing 38.12 u here; the second
  // clause (the budget built by hand from the real launch) is what it should always have agreed with.
  const sprintRun = walkSpeed * 1.6; // server/game.js SPRINT_MULT
  check(travelled <= L.leapMaxTravel(1, walkSpeed, sprintRun) + 1e-6 && within(L.leapMaxTravel(1, walkSpeed, sprintRun), L.leapCapSpeed(launch, walkSpeed) * (L.leapWindowMs(1) / 1000) * L.LEAP_CLAMP_MARGIN, 1e-9), `leap: the travel sits inside the shared budget for a SPRINTING leap (leapMaxTravel(1, walk, sprint) = ${L.leapMaxTravel(1, walkSpeed, sprintRun).toFixed(2)} u)`);

  // fix 3 — THE BUDGET, MEASURED AGAINST THE SERVER, and then fix/leap-landing-check, which is
  // what this test was the evidence for. A forged client asks for a 30 u hop on every move for the
  // whole window. Before the arc check the server let it through the per-move clamp's whole budget,
  // leapMaxTravel (40.43 u off a sprint), ALL of it in the air at the take-off height, which is
  // what crossed the Drey's stalled-arc gap. Now the arc brings the body down where no arc could
  // still be in the air (on this flat corridor, where the arc falls below the floor) and closes the
  // windows there; whatever it does after that, it does walking. So the measure is how far it got
  // while still in the air, against how far an honest arc flies on the flat: the arc's own flight,
  // 2·vy/g, at its fastest horizontal speed, plus the pre-run, the landing test's reach and one
  // move of overshoot, all of which the server grants an honest client. test/leapcheck.mjs holds
  // the same bound over real gaps.
  const forged = (charge, sprinting) => {
    stand();
    J.p.sprinting = sprinting; game.handleJump(J.p, charge, 1, 0); J.p.sprinting = false;
    const arc = J.p.jumpArc;
    let air = 0;
    let left = L.leapWindowMs(charge);
    while (left > 0) { const dt = Math.min(67, left); move(J.p.x + 30, start.z, dt, 0); if (clockT < J.p.airborneUntil) air = J.p.x - start.x; left -= dt; }
    return { air, arc };
  };
  for (const [charge, sprinting] of [[1, true], [1, false], [0, true], [0, false]]) {
    const { air, arc } = forged(charge, sprinting);
    const old = L.leapMaxTravel(charge, walkSpeed, sprinting ? sprintRun : 0);
    const v = L.arcAirSpeed(charge, walkSpeed, 1.6, true);
    const flat = v * (2 * L.arcLaunchVy(charge) / L.ARC_GRAVITY); // an honest arc's whole flight on the flat
    const slack = L.arcRunSpeed(charge, walkSpeed, 1.6) * L.ARC_PRE_RUN_S + v * L.ARC_FRAME_S + 2; // pre-run, a frame, the landing reach and one move
    check(!!arc && arc.landed && J.p.airborneUntil === 0 && J.p.leapUntil === 0, `leap budget: a forged ${sprinting ? 'sprinting' : 'standing'} ${charge ? 'full' : 'tap'} leap is brought down by its arc (windows closed) before its window runs out`);
    check(air <= flat + slack && air < old, `leap budget: ...after ${air.toFixed(2)} u in the air, against the arc's ${flat.toFixed(2)} u flight (+${slack.toFixed(2)} slack); the per-move clamp alone would have let ${old.toFixed(2)} u through`);
  }
  check(within(L.leapMaxTravel(1, 7, 11.2), 40.425, 1e-9) && within(L.leapMaxTravel(1, 7), 38.115, 1e-9) && within(L.leapMaxTravel(1, 7, 0), L.leapMaxTravel(1, 7), 0),
    'leap budget: gearless full charge is 40.43 u off a sprint and 38.12 u standing, and an omitted run speed is the standing figure (old callers unchanged)');

  // THE CARRY-IN (fix/leap-landing-check). handleMove times each move from the previous one, capped
  // at 0.6 s, so a client that went silent for 0.6 s and then leapt used to spend that whole 0.6 s
  // of the leap's widened clamp on its first move: 11 u in one step, in the air. That first move is
  // now timed from the leap's start plus ARC_CARRY_S (the honest pre-run), and held to the arc's
  // reach for the time since the jump.
  {
    const { ARC_CARRY_S } = await import('../server/jumparc.js');
    stand(); clockT += 600; J.p.sprinting = true; game.handleJump(J.p, 1, 1, 0); J.p.sprinting = false;
    const cap = L.leapCapSpeed(J.p.leapSpeed, walkSpeed);
    move(start.x + 30, start.z, 1, 0);
    const first = J.p.x - start.x;
    check(first <= cap * (0.001 + ARC_CARRY_S) * 1.5 + 1e-6 && first < cap * 0.6 * 1.5 / 2, `leap carry-in: after 0.6 s of silence the leap's first move goes ${first.toFixed(2)} u, not the ${(cap * 0.6 * 1.5).toFixed(2)} u the silence used to buy`);
  }

  // A teleport-sized move inside the leap window is still clamped to speed·dt·1.5.
  stand(); J.p.sprinting = true; game.handleJump(J.p, 1, 1, 0); J.p.sprinting = false;
  move(start.x + 30, start.z, 67, 0);
  const hop = J.p.x - start.x;
  const cap = L.leapCapSpeed(J.p.leapSpeed, walkSpeed) * 0.067 * 1.5;
  check(hop <= cap + 1e-6 && hop < 2, `leap anti-cheat: a 30 u hop inside the leap window is clamped to ${hop.toFixed(2)} u (cap ${cap.toFixed(2)}) — no teleport hole`);

  // Once the window closes (touchdown), the clamp is the walk's again: the same leap-speed cadence
  // now gets truncated, so the widening is bounded in TIME as well as in speed.
  stand(); game.handleJump(J.p, 1, 1, 0); game.handleFell(J.p, 0, 0);
  check(J.p.leapUntil === 0 && J.p.leapSpeed === 0, 'leap: touchdown (handleFell) closes the leap window with the arc');
  J.p.sprinting = false;
  const beforeX = J.p.x;
  move(J.p.x + 12.3 * 0.067, J.p.z, 67, 0);
  check(within(J.p.x - beforeX, walkSpeed * 0.067 * 1.5, 1e-6), 'leap: after touchdown a leap-speed move is clamped to the walk clamp again (the widening does not outlive the leap)');
  // ...and placeInZone (a zone hop mid-leap) clears it too.
  stand(); game.handleJump(J.p, 1, 1, 0); game.placeInZone(J.p, 'drey');
  check(J.p.leapUntil === 0 && J.p.leapSpeed === 0 && J.p.jumpArc === null, 'leap: an authoritative placement clears the leap window with the airborne one, and the arc with them');

  Date.now = realNow;
  zone.dungeon = realDungeon;
  game.placeInZone(J.p, 'drey');
}

// ---------------------------------------------------------------------------
console.log('W6-A2: ABILITY STAMINA — tailsweep/bellyflop cost stamina per use, gated when too tired');
{
  const A = await spawnPlayer('StamNut', 'stampass9');
  game.placeInZone(A.p, 'drey');
  A.p.char.level = 6;          // clears both gates (tailsweep L3, bellyflop L6)
  A.p.abilityCds = {};
  A.p.stamina = A.p.maxStamina;

  // tailsweep: fires at full stamina, drains 18, stamps a ~500ms cd (not the old 3000)
  const tBefore = A.p.stamina, tt0 = Date.now();
  game.handleAbility(A.p, 'tailsweep', 0);
  check(A.p.stamina === tBefore - 18, `ability stamina: tailsweep drains 18 (${tBefore}→${A.p.stamina})`);
  check(A.p.abilityCds['tailsweep'] - tt0 >= 400 && A.p.abilityCds['tailsweep'] - tt0 <= 600, 'ability stamina: tailsweep cooldown is now ~500ms (was 3000)');

  // too tired: a press below cost is rejected — no drain, and NO cooldown stamped (costs nothing)
  A.p.stamina = 5; A.p.abilityCds = {};
  game.handleAbility(A.p, 'tailsweep', 0);
  check(A.p.stamina === 5, 'ability stamina: a too-tired tailsweep (stamina < cost) is rejected — no drain');
  check(!A.p.abilityCds['tailsweep'], 'ability stamina: a too-tired press stamps NO cooldown (costs nothing, like the ammo/airborne gates)');

  // bellyflop: airborne-gated + drains 22
  A.p.stamina = A.p.maxStamina; A.p.abilityCds = {};
  A.p.airborneUntil = Date.now() + 1000; // satisfy the flop's airborne gate
  const bBefore = A.p.stamina;
  game.handleAbility(A.p, 'bellyflop', 0);
  check(A.p.stamina === bBefore - 22, `ability stamina: bellyflop drains 22 (${bBefore}→${A.p.stamina})`);
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 2: WALL-JUMP — chimney climb between two close climbable columns');
{
  const { addTileType, setTileType } = await import('../shared/leveledit.js');
  const { tileToWorld } = await import('../shared/dungeon.js');
  const W = await spawnPlayer('ChimneyNut', 'chimneypass9');
  game.placeInZone(W.p, 'drey');
  const d = S.zones.get('drey').dungeon;
  const at = (tx, ty) => ty * d.W + tx;
  // Two tall bark columns 2 tiles apart with a stand cell between them — a chimney.
  const ax = d.spawn.tx + 14, ay = d.spawn.ty + 6;
  const bx = ax + 2, by = ay;
  d.tiles[at(ax, ay)] = 1; d.heights[at(ax, ay)] = 0;         // near wall (A) foot
  d.tiles[at(ax + 1, ay)] = 1; d.heights[at(ax + 1, ay)] = 0; // stand-between ground
  d.tiles[at(bx, by)] = 1; d.heights[at(bx, by)] = 0;         // far wall (B) foot
  const barkId = addTileType(d, { key: 'barkchim', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true });
  setTileType(d, [{ tx: ax, ty: ay }, { tx: bx, ty: by }], barkId);

  const mid = tileToWorld(ax + 1, ay), colA = tileToWorld(ax, ay);
  W.p.x = mid.x; W.p.z = mid.z; W.p.elev = 0;
  W.p.rot = Math.atan2(colA.x - W.p.x, colA.z - W.p.z); // face the near wall (A)
  W.p.stamina = W.p.maxStamina;

  // wall-jump only fires while LATCHED: a grounded {climb,a:'jump'} is a silent no-op.
  const evGrounded = W.sock.got('ev').length;
  game.handleClimb(W.p, 'jump');
  check(!W.p.climbing && W.sock.got('ev').length === evGrounded, 'wall-jump: a {climb,a:jump} while NOT latched is a silent no-op (Phase-1-gated)');

  game.handleClimb(W.p, 'on');
  check(W.p.climbing, 'wall-jump: latched onto the near chimney wall (column A)');
  const colBefore = { ...W.p.climbCol };
  W.p.elev = 1.5;
  const staBeforeWJ = W.p.stamina;
  game.handleClimb(W.p, 'jump'); // WALL-JUMP: kick off A, re-latch the far wall B
  check(W.p.stamina < staBeforeWJ, 'wall-jump: costs stamina');
  check(W.sock.got('ev').some((e) => e.k === 'climb' && e.walljump === 1 && e.id === W.p.id), 'wall-jump: broadcasts a {k:climb,on:0,walljump:1} launch event');
  check(W.p.climbing, 'wall-jump: re-latched a climbable column at the landing (a chimney climb)');
  check(W.p.climbCol && (W.p.climbCol.tx !== colBefore.tx || W.p.climbCol.ty !== colBefore.ty), 'wall-jump: now latched to the OTHER wall (kicked A → B), not the one we launched from');

  // a wall-jump on a LONE column (no far wall to catch) just drops you off — never a teleport.
  const L = await spawnPlayer('LoneKickNut', 'chimneypass9');
  game.placeInZone(L.p, 'drey');
  const lx = d.spawn.tx + 20, ly = d.spawn.ty + 6;
  d.tiles[at(lx, ly)] = 1; d.heights[at(lx, ly)] = 0;
  d.tiles[at(lx - 1, ly)] = 1; d.heights[at(lx - 1, ly)] = 0;
  const barkLone = addTileType(d, { key: 'barklone', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true });
  setTileType(d, [{ tx: lx, ty: ly }], barkLone);
  const lstand = tileToWorld(lx - 1, ly), lcol = tileToWorld(lx, ly);
  L.p.x = lstand.x; L.p.z = lstand.z; L.p.elev = 0;
  L.p.rot = Math.atan2(lcol.x - L.p.x, lcol.z - L.p.z);
  L.p.stamina = L.p.maxStamina;
  game.handleClimb(L.p, 'on');
  check(L.p.climbing, 'wall-jump: latched a lone column');
  game.handleClimb(L.p, 'jump'); // nothing to catch → falls off (no re-latch)
  check(!L.p.climbing, 'wall-jump: on a lone column (no far wall) the kick just drops you off — not a teleport, not a re-latch');
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 3: GLIDING — airborne-gated entry, stamina budget, MONOTONIC DESCENT');
{
  check(PROTO >= 15, 'P3: PROTO reached 15 for the P2+P3 locomotion bundle (>= to survive later bundles — WP-C1 tile flags took 16, EMOTES 2.0 took 17)');

  const G = await spawnPlayer('GlideNut', 'glidepass9');
  grantTreeform(G.p); // the glide is the tree squirrel's (the calling's gate has its own suite)
  game.placeInZone(G.p, 'drey');
  const gz = S.zones.get('drey');
  G.p.x = gz.spawnWorld.x; G.p.z = gz.spawnWorld.z; G.p.elev = 0;

  // ANTI-CHEAT 1 — entry is airborne-gated (belly-flop's exact gate): from STANDING it's rejected.
  G.p.airborneUntil = 0; G.p.stamina = G.p.maxStamina;
  game.handleGlide(G.p, 1, 5);
  check(!G.p.gliding, 'glide anti-cheat: entry from STANDING (no airborne window) is rejected — you can never start a glide without a real jump/fall');

  // ...and stamina-gated: airborne but spent = no glide.
  game.handleJump(G.p);
  G.p.stamina = 0;
  game.handleGlide(G.p, 1, 5);
  check(!G.p.gliding, 'glide anti-cheat: entry at 0 stamina is rejected (no budget, no wings)');

  // Legitimate entry: recent jump + stamina → glide opens, broadcast fires.
  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, G.p.elev + 2);
  check(G.p.gliding, 'glide: a real mid-jump hold opens the glide (airborne + stamina gates pass)');
  check(G.sock.got('ev').some((e) => e.k === 'glide' && e.on === 1 && e.id === G.p.id), 'glide: entry broadcasts {k:glide,on:1}');

  // ANTI-CHEAT 2 (takeoff clamp): a forged sky-high entry altitude can't buy a huge budget.
  const G2 = await spawnPlayer('SkyForger', 'glidepass9');
  grantTreeform(G2.p);
  game.placeInZone(G2.p, 'drey');
  G2.p.elev = 0; G2.p.stamina = G2.p.maxStamina; G2.p.lastJumpAt = 0;
  game.handleJump(G2.p);
  game.handleGlide(G2.p, 1, 999);
  check(G2.p.gliding && G2.p.glideY <= 4.01, 'glide anti-cheat: a forged takeoff altitude (999) is clamped to elev + 4 — no forged descending-ceiling budget');

  // ANTI-CHEAT 3 (MONOTONIC DESCENT, the whole point): a RISING altitude report kills the glide.
  const yNow = G.p.glideY;
  game.handleGlide(G.p, 1, yNow + 5);
  check(!G.p.gliding, 'glide anti-cheat: a RISING altitude report force-ends the glide instantly (you can never gain height)');
  check(G.sock.got('ev').some((e) => e.k === 'glide' && e.on === 0 && e.forced === 1 && e.id === G.p.id), 'glide: the force-end broadcasts {k:glide,on:0,forced:1}');

  // ANTI-CHEAT 4 (infinite-flight / hover): NON-SINKING reports die as the server ceiling descends.
  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina; G.p.elev = 0;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, 3);
  check(G.p.gliding, 'glide: re-entered for the hover attempt');
  let hoverSurvived = 0;
  for (let i = 0; i < 12 && G.p.gliding; i++) { game.tick(); game.handleGlide(G.p, 1, 3); hoverSurvived++; } // a modified client reporting LEVEL flight
  check(!G.p.gliding, `glide anti-cheat: an INFINITE-FLIGHT attempt (level altitude reports) is killed as the server's ceiling sinks past it (survived ${hoverSurvived} ticks, needs < 12)`);
  check(hoverSurvived <= 7, `glide anti-cheat: the hover dies fast (~5 ticks at the retuned 0.9 u/s sink floor + 0.4 eps — W-glide2 slowed the ceiling from 1.6, so a level hover survives a touch longer but still under a second, not a leisurely cruise; survived ${hoverSurvived})`);
  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina; G.p.elev = 0;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, 3);              // takeoff glide at ~3
  check(G.p.gliding, 'glide re-entry: opened a glide to begin the descent');
  let ry = 3;
  for (let i = 0; i < 3 && G.p.gliding; i++) { ry -= 0.4; game.handleGlide(G.p, 1, ry); game.tick(); } // descend legitimately to ~1.8
  const ceilAfterDescent = G.p.glideCeil;  // the descended ceiling — the re-glide anchor
  game.handleGlide(G.p, 0);                // RELEASE mid-air — wings fold
  check(!G.p.gliding, 'glide re-entry: releasing mid-air folds the wings (a clean stop, no lock)');
  game.handleGlide(G.p, 1, ry);            // PRESS AGAIN mid-air (honest current altitude) — RESUME
  check(G.p.gliding, 'glide re-entry: pressing again mid-air RESUMES the glide — the hover-cycling lock is GONE (no fresh jump needed)');
  check(G.p.glideCeil <= ceilAfterDescent + 1e-6, 'glide re-entry: the resumed ceiling never rises above the descended ceiling — you re-open where you left off, never higher');
  // ...and repeatable: stop and resume once more, still descending.
  game.handleGlide(G.p, 0);
  game.handleGlide(G.p, 1, ry);
  check(G.p.gliding, 'glide re-entry: re-gliding is REPEATABLE — as many stop/resume cycles as you like on the way down');

  // ANTI-CHEAT (the critical one): re-entering while claiming a RAISED altitude is CLAMPED to the
  // carried descended ceiling — a modified client can never re-glide back UP to a forged height.
  game.handleGlide(G.p, 0);
  const forgedY = ry + 50;                 // "I'm actually way up high again"
  game.handleGlide(G.p, 1, forgedY);
  check(G.p.gliding, 'glide re-entry: re-opened for the raised-ceiling anti-cheat check');
  check(G.p.glideY <= ceilAfterDescent + 1e-6 && G.p.glideY < forgedY - 1,
    'glide re-entry ANTI-CHEAT: a re-glide claiming a RAISED altitude is CLAMPED to the descended ceiling — the takeoff clamp + carried monotonic ceiling mean a modified client can only ever DESCEND, never regain height, no matter how many times it re-glides');
  game.handleGlide(G.p, 0);
  check(!G.p.gliding, 'glide: a voluntary {on:0} ends the glide cleanly (feathering stays legal)');

  // A LANDING clears the carry — the next airborne descent is a fresh takeoff (re-armed through the
  // jump window), not a re-glide off the old ceiling.
  game.handleFell(G.p, 2);
  check(G.p.glideCeil === 0 && G.p.glideAnchorAt === 0, 'glide re-entry: touching down CLEARS the carried ceiling — a new fall starts a fresh takeoff, not a stale re-glide');
  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina; G.p.elev = 0;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, 2);
  check(G.p.gliding, 'glide: a fresh real jump re-arms a takeoff glide');
  game.handleGlide(G.p, 0); // clean voluntary end before the next block

  // ANTI-CHEAT 5 (stamina budget): the drain force-ends the glide at 0 — the hard airtime ceiling.
  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina; G.p.elev = 0;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, 3);
  G.p.stamina = 2; // nearly spent
  let y = 3;
  for (let i = 0; i < 10 && G.p.gliding; i++) { y -= 0.25; game.handleGlide(G.p, 1, y); game.tick(); } // legit sinking reports
  check(!G.p.gliding && G.p.stamina <= 0, 'glide anti-cheat: stamina hits 0 → the glide FORCE-ENDS server-side (total airtime ≤ maxStamina/drain — no forged stamina possible, it is server-tracked)');

  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina; G.p.elev = 0;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, 3);
  const staStart = G.p.stamina;
  let dy = 3;
  for (let i = 0; i < 5 && G.p.gliding; i++) { dy -= 0.3; game.handleGlide(G.p, 1, dy); game.tick(); } // 5 ticks × 0.1s = 0.5s of legit descending glide
  const drainPerSec = (staStart - G.p.stamina) / 0.5;
  const budgetSec = G.p.maxStamina / drainPerSec;
  check(G.p.gliding, 'glide DURATION=HOLD: 0.5s of legit descending glide barely dents the bar — the HOLD, not the meter, governs a normal glide');
  check(Math.abs(drainPerSec - 5) < 0.6, `glide DURATION=HOLD: the glide drain is retuned to ~5 stamina/s (measured ${drainPerSec.toFixed(1)}) — a third of the old 15/s`);
  check(budgetSec >= 18 && budgetSec <= 22, `glide DURATION=HOLD: a full L1 bar therefore sustains ≈20s of held glide (${budgetSec.toFixed(1)}s) — DESCENT (reaching the ground), not the meter, ends a normal glide (was ~6.6s at 15/s)`);
  game.handleGlide(G.p, 0); // clean voluntary end before the next block

  // Horizontal speed cap + sprint/block forced off while gliding.
  G.p.lastJumpAt = 0; G.p.stamina = G.p.maxStamina; G.p.elev = 0;
  G.p.x = gz.spawnWorld.x; G.p.z = gz.spawnWorld.z;
  game.handleJump(G.p);
  game.handleGlide(G.p, 1, 2);
  check(G.p.gliding, 'glide: entered for the speed-cap check');
  G.p.lastMoveAt = Date.now() - 100; // dt ≈ 0.1s
  const gx0 = G.p.x, gz0 = G.p.z;
  game.handleMove(G.p, [G.p.x + 40, G.p.z, 0, 1, 1, 1]); // a forged 40-unit hop, sprint+block held
  const gMoved = Math.hypot(G.p.x - gx0, G.p.z - gz0);
  check(gMoved <= 7 * 1.2 * 0.12 * 1.5 + 0.01, `glide anti-cheat: horizontal drift is CAPPED per tick at the glide speed (moved ${gMoved.toFixed(2)} of a forged 40) — same clamp as the over-fast-move rule`);
  check(!G.p.sprinting && !G.p.blocking, 'glide: sprint and block are forced OFF while gliding (both paws are wings)');

  // canMoveTo still gates every step: a glide can't pass a wall a jump couldn't.
  {
    const d = gz.dungeon;
    const at = (tx, ty) => ty * d.W + tx;
    const { tileToWorld: t2w, worldToTile: w2t } = await import('../shared/dungeon.js');
    const here = w2t(G.p.x, G.p.z);
    const c0 = t2w(here.tx, here.ty);
    G.p.x = c0.x; G.p.z = c0.z; // snap to the tile CENTER so the clamped glide step actually reaches the wall face (1.0 < the 1.26 cap)
    const wallIdx = at(here.tx + 1, here.ty);
    const origTile = d.tiles[wallIdx];
    d.tiles[wallIdx] = 0; // author a wall directly east
    const wallW = t2w(here.tx + 1, here.ty);
    G.p.lastMoveAt = Date.now() - 100;
    const wx0 = G.p.x, wz0 = G.p.z;
    game.handleMove(G.p, [wallW.x, wallW.z, 0, 1, 0, 0]); // try to glide INTO the wall
    check(Math.hypot(G.p.x - wx0, G.p.z - wz0) < 0.01, 'glide anti-cheat: canMoveTo gates every glide step — a wall stops a glide exactly as it stops a walk/jump');
    d.tiles[wallIdx] = origTile; // restore the drey exactly as it was
  }

  // Landing ends the glide through the normal fall path (fell + findLandingSpot rescue).
  check(G.p.gliding, 'glide: still airborne before the landing');
  game.handleFell(G.p, 5);
  check(!G.p.gliding, 'glide: {t:fell} (touchdown) ends the glide — a glide ALWAYS terminates at a surface via the normal landing + rescue path');
  check(!G.p.dead && G.p.hp >= 1, 'glide: the glide landing is billed by the same NON-LETHAL fall formula');
}

// ---------------------------------------------------------------------------
console.log('W-glide2: GLIDE ↔ BELLY FLOP interplay — a mid-glide flop tap dive-slams (glide is the flop SETUP)');
{
  const FZ = S.zones.get('cellar');
  const fs2 = FZ.spawnWorld;
  const { p: Fl, sock: skF } = await spawnPlayer('FlopGlider', 'glidepass9');
  grantTreeform(Fl);
  Fl.char.level = 6; recompute(Fl); // L6 unlocks bellyflop
  game.placeInZone(Fl, 'cellar');
  Fl.x = fs2.x; Fl.z = fs2.z; Fl.elev = 0; Fl.rot = 0; Fl.blocking = false;
  const foe = makeEnemy('dummy', fs2.x, fs2.z + 1.3, 'cellar'); foe.hp = foe.maxHp = 100000; foe.elev = 0; FZ.enemies.push(foe);

  // Enter a legit glide, then let the airborne window LAPSE (a long glide) — proving the flop is
  // gated on p.gliding, not on a still-open jump window.
  Fl.lastJumpAt = 0; Fl.stamina = Fl.maxStamina;
  game.handleJump(Fl);
  game.handleGlide(Fl, 1, Fl.elev + 2);
  check(Fl.gliding, 'glide→flop: entered a glide for the interplay check');
  Fl.airborneUntil = Date.now() - 1; // the jump window has closed; only the glide keeps us airborne
  Fl.abilityCds = {};
  const foeHp0 = foe.hp;
  skF.clear();
  game.handleAbility(Fl, 'bellyflop', 0);
  check(foe.hp < foeHp0, 'glide→flop: tapping Belly Flop mid-glide DAMAGES via the flop path even after the airborne window lapsed (p.gliding is an accepted airborne signal — a glide can no longer "interrupt" the flop)');
  check(!Fl.gliding, 'glide→flop: the flop FOLDS the glide — one tap cancels the soar into the dive-slam (glide was the setup, not the rival)');
  check(skF.got('ev').some((e) => e.k === 'glide' && e.on === 0 && Fl.id === e.id), 'glide→flop: the fold broadcasts {ev,glide,on:0} so the wings drop everywhere');
  check(skF.got('ev').some((e) => e.k === 'ability' && e.ability === 'bellyflop' && e.id === Fl.id), 'glide→flop: the belly-flop ability event still fires (the slam plays)');

  // Guard: a GROUNDED belly-flop (no jump, no glide) is still rejected — the flop never fires by
  // accident, and holding jump (which only ever opens a glide, never a flop) can't trigger it.
  const { p: Gr } = await spawnPlayer('GroundFlopper', 'glidepass9');
  Gr.char.level = 6; recompute(Gr);
  game.placeInZone(Gr, 'cellar');
  Gr.x = fs2.x; Gr.z = fs2.z; Gr.elev = 0; Gr.rot = 0; Gr.airborneUntil = 0; Gr.gliding = false; Gr.abilityCds = {};
  const foeHp1 = foe.hp;
  game.handleAbility(Gr, 'bellyflop', 0);
  check(foe.hp === foeHp1 && !('bellyflop' in Gr.abilityCds), 'glide→flop guard: a grounded flop (no jump, no glide) is STILL rejected — no accidental flop, and holding jump only ever opens a glide, never the flop');
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 3: GLIDE × ELDERWOOD — fellThrough composes (server-owned, downward-only)');
{
  const { fallTargetOf } = await import('../shared/dungeon.js');
  const GE = await spawnPlayer('GlideFaller', 'glidepass9');
  grantTreeform(GE.p);

  // A glide off the Spiral that sinks past voidY still routes fellThrough: ONE tier DOWN,
  // destination server-owned, glide state reset on arrival — never upward, never cross-crown.
  game.placeInZone(GE.p, 'elderwood3');
  GE.p.hp = GE.p.maxHp; GE.p.stamina = GE.p.maxStamina; GE.p.lastJumpAt = 0;
  game.handleJump(GE.p);
  game.handleGlide(GE.p, 1, GE.p.elev + 2);
  check(GE.p.gliding && GE.p.zone === 'elderwood3', 'glide×fell: gliding off the Spiral (still in elderwood3 — a glide NEVER crosses a zone by itself)');
  game.handleFellThrough(GE.p, 12); // the client's void-plane claim, mid-glide
  check(GE.p.zone === 'elderwood2', 'glide×fell: sinking past voidY mid-glide routes fellThrough exactly ONE tier DOWN (server-owned destination)');
  check(!GE.p.gliding && GE.p.glideY === 0 && GE.p.glideCeil === 0, 'glide×fell: the cross-zone travel RESETS the glide state (placeInZone) — no stale budget bleeds into the tier below');
  check(GE.p.hp >= 1 && GE.p.hp < GE.p.maxHp, 'glide×fell: the tumble bills the same non-lethal fall damage');

  // NEVER upward: no fellThrough target anywhere routes up into the gated summit, and an interior
  // glide fall-out claim is ignored (glide changes NOTHING about the fall-routing invariants).
  // (E8: with the crown shipped, elderwood4/Crownreach is a mid-tier — the summit elderwood5/the
  // Sunthrone legitimately falls DOWN into it — so the anti-shortcut invariant now names the true
  // top, elderwood5, which nothing may fall UP into: it's reached only by killing Thornbeak and
  // taking the ascent portal.)
  check(!Object.keys(ZONE_DEFS).some((z) => fallTargetOf(z)?.to === 'elderwood5'), 'glide×fell anti-cheat: no fall edge routes UP into the gated summit (the Sunthrone) — gliding cannot shortcut it');
  GE.p.lastJumpAt = 0; GE.p.stamina = GE.p.maxStamina;
  game.handleJump(GE.p);
  game.handleGlide(GE.p, 1, GE.p.elev + 2);
  const beforeZone = GE.p.zone; // elderwood2 (interior — no fall edge)
  game.handleFellThrough(GE.p, 40);
  check(GE.p.zone === beforeZone, 'glide×fell anti-cheat: an interior-tier fall-out claim mid-glide is IGNORED (no authored fall edge, falls stay in-zone)');

  // The BOSS-GATED CROWN ASCENT cannot be glided past: sitting on the crown portal mid-glide,
  // travel still refuses while the Waxen Queen lives (the gate is on the portal, not on geometry a
  // glide could beat) — the Firstbranch Overlook stays a view, not a shortcut. (E8: the MVP
  // tease-seal is lifted; the ascent above the Spiral is now governed by elderwood3's boss.)
  game.placeInZone(GE.p, 'elderwood3');
  const e3g = S.zones.get('elderwood3');
  const gateG = e3g.portals.find((pt) => pt.bossGate && pt.to === 'elderwood4');
  check(!!gateG, 'glide seq-break: the Spiral crown ascent portal is boss-gated (the Waxen Queen)');
  const queen = e3g.enemies.find((e) => e.type === e3g.def.boss);
  check(!!queen && !queen.dead, 'glide seq-break: the Waxen Queen still bars the crown ascent (boss alive)');
  GE.p.lastJumpAt = 0; GE.p.stamina = GE.p.maxStamina;
  game.handleJump(GE.p);
  game.handleGlide(GE.p, 1, GE.p.elev + 3);
  GE.p.x = gateG.x; GE.p.z = gateG.z; GE.p.elev = gateG.elev; GE.p.portalLockUntil = 0;
  game.tick();
  check(GE.p.zone === 'elderwood3', 'glide seq-break: hovering onto the boss-gated crown portal MID-GLIDE still refuses travel — the Overlook cannot shortcut the crown (portal-gated, not geometry-gated)');
}

// ---------------------------------------------------------------------------
console.log('Locomotion Phase 1: SEQUENCE-BREAK AUDIT — climbing changes nothing until authored');
{
  // HZ-SeqBreak: the audit is intra-zone only (you can never climb between zones — separate
  // dungeons, portal-only — nor bypass a boss seal, which gates the portal not a wall). The one
  // thing that could trivially bypass an intended-gated SPOT (the Great Oak First Acorn relic, the
  // Drey Lookout Perch, the vista, the First Hollow tutorial jump-gap) is an authored climbable
  // tile. So the whole guarantee reduces to: NO shipping content carries a climbable tile until an
  // owner paints one. Assert exactly that across every generated zone AND every committed baked
  // level — a hard regression lock that climbing is zero-behavior-change in unpainted zones.
  const { isClimbable, climbColumnAt, worldToTile } = await import('../shared/dungeon.js');
  const { checkZoneReachable: seqReach } = await import('../shared/reachability.js');
  // fix/climbing: a climber goes ROUND a trunk now, so a climb can step off beside any of the trunk's
  // cells, not only the one it grabbed. The audit asks the wider question with a superset that needs
  // no budget and no blocking (shared/climbpath.js climbExitCandidates: every platform level with a
  // top and every branch round the trunk), so passing it is passing every way off the bark.
  const { climbTrunkAt, climbExitCandidates } = await import('../shared/climbpath.js');
  const trunkExits = (d) => {
    const seen = new Set(), out = [];
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
      if (!isClimbable(d, tx, ty) || seen.has(ty * d.W + tx)) continue;
      const t = climbTrunkAt(d, tx, ty);
      for (const [x, y] of t.cells) seen.add(y * d.W + x);
      out.push(...climbExitCandidates(d, t));
    }
    return out;
  };
  const climbableCells = (d) => {
    if (!d.tileType || !d.tileTypes) return 0;
    let n = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) if (isClimbable(d, tx, ty)) n++;
    return n;
  };
  const { checkSaveGate } = await import('../shared/reachability.js');
  const WALKER_KEEPS = (f) => f.kind !== 'deck' && f.kind !== 'ramp' && f.kind !== 'floor';
  const climbAwareGate = (d, label) => {
    const gate = checkSaveGate(d, { full: true });
    check(gate.ok, `seq-break: ${label}: a ground squirrel (walk, climb, jump) finishes it (${gate.failures.map((x) => x.kind + ':' + x.label).join(', ') || 'every door, marker, floor share and platform'})`);
    const walkMiss = (gate.walkOnly ? gate.walkOnly.failures : seqReach(d).failures).filter(WALKER_KEEPS);
    check(walkMiss.length === 0, `seq-break: ${label}: every door and every marker is still on the walker's map (${walkMiss.map((x) => x.kind + ':' + x.label).join(', ') || 'none is up a tree'})`);
    return gate;
  };
  let auditZones = 0;
  for (const zoneId of Object.keys(ZONE_DEFS)) {
    const d = generateZone(zoneId, S.worldSeed);
    const hasClimbType = (d.tileTypes || []).some((t) => t.climbable);
    if (zoneId !== 'firsthollow') {
      climbAwareGate(d, zoneId);
    } else if (zoneId === 'firsthollow') {
      // TUTORIAL ONBOARDING §3 — THE ONE AUTHORED CLIMB-ONLY DESTINATION IN THE GAME, and it gets
      // its own branch (it was never in the old allow-list, and is not under the climb-aware gate
      // above) because its perch is climb-only BY DESIGN: the perch is not foot-reachable, and if it were, the lesson would
      // evaporate (a player would walk up, and the glide's takeoff-height guard would then have to
      // name the perch tile explicitly instead of resting on "you can only be here if you climbed").
      //
      // So the audit's actual premise — "climbing must never grant access a walker can't already
      // get" — is answered head-on instead of exempted: WHAT IT GRANTS ACCESS TO IS NOTHING. The
      // perch is a two-cell lookout carrying no exit, no POI, no spawn anchor, no chest and no
      // node; its only affordance is the drop, which is the lesson. That is asserted below, so if
      // anyone ever puts something up there this test fails rather than quietly blessing it.
      check(hasClimbType, 'seq-break: the First Hollow registers a climbable tile type (the tutorial bark trunk)');
      check(climbableCells(d) === 4, `seq-break: …and paints exactly the free-standing 2x2 trunk footprint (got ${climbableCells(d)})`);
      const rz = seqReach(d);
      check(rz.ok, 'seq-break: the First Hollow stays reachable on foot as a whole');
      // Every way off the trunk, from any side of it now that a climber goes round (climbExitCandidates).
      const perch = trunkExits(d).map((e) => ({ tx: e.tx, ty: e.ty }));
      check(perch.length > 0 && perch.every((t) => !rz.seenTiles[t.ty * d.W + t.tx]),
        'seq-break: the tutorial perch is deliberately NOT foot-reachable — the trunk is the only way up');
      // …and nothing is up there to be reached early. This is the whole safety argument.
      const onPerch = (tx, ty) => perch.some((t) => Math.abs(t.tx - tx) <= 1 && Math.abs(t.ty - ty) <= 1);
      const anchors = (d.pois.spawns || []).some((a) => onPerch(a.tx, a.ty));
      const pois = [d.pois.exit, ...Object.values(d.pois.npcs || {}), ...(d.pois.forage || [])]
        .some((q) => q && onPerch(q.tx, q.ty));
      const exits = (d.exits || []).some((e) => onPerch(e.tx, e.ty));
      check(!anchors && !pois && !exits,
        'seq-break: the perch carries NOTHING — no exit, no POI, no spawn anchor. It grants access to air, which is why climb-only is safe here');
    }
    auditZones++;
  }
  check(auditZones >= 10, `seq-break: audited every zone def (${auditZones})`);

  // The Elderwood's exterior tiers DO carry climbs (the feature is real), but the crown
  // ascent above the Spiral is boss-GATED on the PORTAL (the Waxen Queen), never on a wall a
  // climb could beat — so no climb reaches an intended-gated spot early. (E8: with the crown
  // (levels 4-5) shipped, the MVP tease-seal is lifted; the bossGate now governs the ascent.)
  const ext1 = generateZone('elderwood1', S.worldSeed);
  const ext3 = generateZone('elderwood3', S.worldSeed);
  check(climbableCells(ext1) > 0 && climbableCells(ext3) > 0, 'seq-break: the Elderwood exterior tiers carry authored climb columns (the connective verb)');
  const crown = (ext3.exits || []).find((e) => e.to === 'elderwood4');
  check(!!crown && crown.bossGate && !crown.sealed, 'seq-break: the Spiral crown ascent is boss-gated on the portal (tease-seal lifted, E8), not on geometry');

  // Committed baked levels (the actual shipping geometry, incl. the Great Oak's relic chamber): the
  // same climb-aware gate as the generated zones (it used to pin every level outside the allow-list
  // at zero climbable cells).
  const levelsDir = path.join(process.cwd(), 'shared', 'levels');
  const files = fs.readdirSync(levelsDir).filter((f) => f.endsWith('.json') && f !== 'index.json');
  const { deserializeDungeon } = await import('../shared/levelformat.js');
  for (const f of files) {
    const json = JSON.parse(fs.readFileSync(path.join(levelsDir, f), 'utf8'));
    const d = deserializeDungeon(json);
    const hasClimbType = (d.tileTypes || []).some((t) => t.climbable);
    // TREE WORLD V2: AN EDITOR MAP NO ZONE SERVES (shared/levels/m-the-gnarled-oaks.json, built in
    // the in-game editor and committed as exported). No ZONE_DEFS entry, so nothing routes a player
    // to it and it holds none of the gated spots this audit protects; its bark is an owner's authored
    // climb content, the case the audit exists to allow ("until an owner paints one"). It earns that
    // by the gate it was saved through, not by name: shared/reachability.js checkSaveGate, a ground
    // squirrel's honest walk, climb and jump (test/honestreach.mjs proves each of those edges on the
    // real server). Its climb-only limbs are the point of it, so the walker's clause (b) is not asked.
    if (!ZONE_DEFS[f.replace(/\.json$/, '')]) {
      const { checkSaveGate } = await import('../shared/reachability.js');
      const gate = checkSaveGate(d, { full: true });
      check(gate.ok, `seq-break: editor map ${f} passes the save gate it was saved through (${gate.failures.map((x) => x.kind + ':' + x.label).join(', ') || 'walk, climb and jump'})`);
      continue;
    }
    // A committed level a zone serves is held to the same climb-aware gate as its generator.
    climbAwareGate(d, `committed level ${f}`);
    void hasClimbType;
  }
  check(files.length >= 3, `seq-break: audited the committed baked levels (${files.length})`);
}

// ---------------------------------------------------------------------------
console.log('W10-B THE ELDERWOOD Phase 1: the ascent chain + the summit tease');
{
  const { checkZoneReachable } = await import('../shared/reachability.js');
  const { p: EW, sock: sockEW } = await spawnPlayer('Climber', 'climbpass9');

  // Entry: the Sunless Root's ascent is the ROOTSTAIR now (P13-2 WP-1A) — it surfaces into
  // the Boughmarket, and the Roothold is one door further on. The fork this line has always
  // been about is unchanged in kind (down the Depths, or up toward the light) and sharper in
  // fact: the two doors are forty tiles apart now instead of two.
  game.placeInZone(EW, 'sunlessroot');
  const sr = S.zones.get('sunlessroot');
  check(!!sr.portals.find((pt) => pt.to === 'boughmarket'), 'P13-2: the Sunless Root opens the Rootstair into the Boughmarket (the L33 fork — down the Depths OR up into the light)');
  check(!sr.portals.some((pt) => pt.to === 'elderwood1'), 'P13-2: …and no longer opens straight into the Roothold');

  // Ascend the whole spine; each tier is fully reachable spawn→ascent-exit by WALKING
  // (checkZoneReachable asserts every exit is reached — a climb column is only ever an alt).
  game.travel(EW, 'boughmarket');
  check(EW.zone === 'boughmarket', 'P13-2: the climb out of the dark lands in town two');
  // P13-2 WP-3D: town THREE is spliced in here — the Rootway out of the market climbs to the
  // Summit Hold, and the Roothold is one more door on. There is no route past it: the splice
  // REPLACED the market↔Roothold edge rather than adding a parallel one, which is what makes
  // the Hold mandatory rather than optional (the mistake the Boughmarket used to embody).
  game.travel(EW, 'summithold');
  check(EW.zone === 'summithold', 'P13-2 WP-3: the Rootway out of the market climbs to the Summit Hold (town three)');
  game.travel(EW, 'elderwood1');
  check(EW.zone === 'elderwood1', 'W10-B: reach the Roothold (tier 1, ext)');
  game.travel(EW, 'elderwood2');
  check(EW.zone === 'elderwood2', 'W10-B: ascend to the Underbough (tier 2, interior knothole)');
  game.travel(EW, 'elderwood3');
  check(EW.zone === 'elderwood3', 'W10-B: ascend to the Spiral (tier 3, ext) — the ascent chain is walkable end-to-end');
  for (const z of ['elderwood1', 'elderwood2', 'elderwood3']) {
    check(checkZoneReachable(S.zones.get(z).dungeon).ok, `W10-B: ${z} spawn→every exit is reachable by walking (no climb needed)`);
  }
  // The Spiral ends in a VIEW (E1): the Firstbranch Overlook postcard platform is authored.
  check(!!S.zones.get('elderwood3').dungeon.pois.overlook, 'W10-B/E1: the Spiral tops out at the Firstbranch Overlook (a view, not a locked door)');

  // E8 crown: the tease-seal is LIFTED — the crown ascent is now a plain boss-gated portal (the
  // Waxen Queen). No `sealed` flag remains anywhere in the Elderwood; the ascent chain runs
  // Spiral → Crownreach → Sunthrone once each tier's boss falls.
  const e3 = S.zones.get('elderwood3');
  const crownPortal = e3.portals.find((pt) => pt.to === 'elderwood4');
  check(!!crownPortal && crownPortal.bossGate && !crownPortal.sealed, 'W10-B/E8: the Spiral crown ascent is a boss-gated portal (tease-seal lifted)');
  check(['elderwood1', 'elderwood2', 'elderwood3'].every((z) => !S.zones.get(z).portals.some((pt) => pt.sealed)), 'W10-B/E8: no sealed tease-portal remains in the Elderwood spine');
  // Climb the crown: with the bosses cleared the chain reaches the Sunthrone summit.
  game.travel(EW, 'elderwood4');
  check(EW.zone === 'elderwood4', 'W10-B/E8: ascend to Crownreach (level 4, ext) — the crown ascent is walkable');
  game.travel(EW, 'elderwood5');
  check(EW.zone === 'elderwood5', 'W10-B/E8: reach the Sunthrone summit (level 5) — the top of the world');
  const { checkZoneReachable: crownReach } = await import('../shared/reachability.js');
  for (const z of ['elderwood4', 'elderwood5']) {
    check(crownReach(S.zones.get(z).dungeon).ok, `W10-B/E8: ${z} spawn→every exit is reachable by walking`);
  }
  check(!!S.zones.get('elderwood5').dungeon.pois.beacon, 'W10-B/E8: the Sunthrone crowns with the beacon (the "light the beacon" flourish)');
}

// ---------------------------------------------------------------------------
console.log('W10-B THE ELDERWOOD Phase 2: fall-to-below routing (server-owned, downward-only)');
{
  const { fallTargetOf, isFloor, worldToTile } = await import('../shared/dungeon.js');
  const { p: F, sock: sockF } = await spawnPlayer('Faller', 'fallpass9');

  // A leap off the Spiral routes EXACTLY one tier down to the Underbough's catch deck.
  game.placeInZone(F, 'elderwood3');
  F.hp = F.maxHp;
  game.handleFellThrough(F, 40); // the client claims a big drop
  check(F.zone === 'elderwood2', 'W10-B: a fall-out from the Spiral routes exactly ONE tier down to the Underbough');
  check(F.hp >= 1, 'W10-B: the tumble is non-lethal (billFall floors hp at 1)');
  check(F.hp < F.maxHp, 'W10-B: the tumble still stings (the existing non-lethal fall formula applied)');
  check((sockF.got('toast') || []).some((t) => /tumbled to The Underbough/i.test(t.msg)), 'W10-B: a per-tier "🍂 You tumbled to The Underbough" toast fires');
  // WP-2D: the catch deck resolves — the faller lands on solid floor, not a pocket.
  { const t = worldToTile(F.x, F.z); check(isFloor(S.zones.get('elderwood2').dungeon, t.tx, t.ty), 'W10-B/WP-2D: the catch deck is solid floor (the faller stands on the Underbough ground floor, not a pocket)'); }

  // ANTI-CHEAT: the destination is server-owned (fallTargetOf), NEVER named by the client.
  // handleFellThrough takes no destination at all, so a forged claim can only ever drop the
  // sender exactly one authored tier down — a legal, disadvantageous move (HZ-Vertical).
  check(fallTargetOf('elderwood3').to === 'elderwood2', 'W10-B anti-cheat: the Spiral fall target is DOWN (elderwood2), server-owned + one tier only');
  game.placeInZone(F, 'elderwood3');
  game.handleFellThrough(F, 5);
  check(F.zone === 'elderwood2', 'W10-B anti-cheat: a repeated/forged fall-out still routes ONE tier down — never skips, never up');

  // NEVER UP: an interior tier carries NO fall edge — a fall-out claim there is ignored, so
  // an interior fall can never leave the zone (it stays in-zone via the normal rescue).
  check(fallTargetOf('elderwood2') === null, 'W10-B: the interior Underbough carries no fall edge');
  const interiorZone = F.zone; // elderwood2
  const hpBefore = F.hp;
  game.handleFellThrough(F, 40);
  check(F.zone === interiorZone && F.hp === hpBefore, 'W10-B anti-cheat: a fall-out claim in an interior tier is IGNORED (falls stay in-zone; there is no field that routes up)');

  // The FLOOR tier (Roothold) likewise carries no fall edge — falls land in-zone.
  check(fallTargetOf('elderwood1') === null, 'W10-B: the Roothold floor tier carries no fall edge (a fall lands in-zone)');

  // NON-LETHAL invariant holds even under an absurd forged drop.
  game.placeInZone(F, 'elderwood3');
  F.hp = 5;
  game.handleFellThrough(F, 999999);
  check(F.zone === 'elderwood2' && F.hp >= 1, 'W10-B anti-cheat: even a forged HUGE drop can never reduce hp below 1 (billFall caps + floors)');

  // DOWNWARD-ONLY invariant across the WHOLE ascent (E8 crown incl.): every fellThrough routes
  // to a STRICTLY LOWER tier in the climb order — never up, never sideways. This is the anti-cheat
  // crux: no field can name an UP target, so a forged claim only ever drops you down a tier.
  const ASCENT_ORDER = ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5'];
  let upwardFall = false;
  for (let i = 0; i < ASCENT_ORDER.length; i++) {
    const tgt = fallTargetOf(ASCENT_ORDER[i]);
    if (tgt && ASCENT_ORDER.indexOf(tgt.to) >= i) upwardFall = true; // target must be a lower index (down)
  }
  check(!upwardFall, 'W10-B/E8: every Elderwood fall edge routes to a strictly LOWER tier — the fall only ever goes DOWN');
  check(fallTargetOf('elderwood4').to === 'elderwood3' && fallTargetOf('elderwood5').to === 'elderwood4', 'W10-B/E8: the crown tiers fall exactly one step down (Crownreach→Spiral, Sunthrone→Crownreach)');
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 ELDERWOOD FAUNA: coilrun ambush + peckwarden perch');
{
  const zone = S.zones.get('elderwood1');
  // The Roothold's fauna is the native coilrun (ambush snake), not the old scaled hornet/shrike.
  check(zone.enemies.some((e) => e.type === 'coilrun'), 'E8: the Roothold is populated with coilruns (the native sky bestiary, not scaled placeholders)');
  check(ENEMY_TYPES.coilrun.lv >= 33 && ENEMY_TYPES.coilrun.lv <= 40, 'E8: coilrun is statted natively to the L33-40 band');
  check(ENEMY_TYPES.coilrun.ambush && ENEMY_TYPES.coilrun.still, 'E8: coilrun is an ambush type (near-still, short aggro)');
  check(ENEMY_TYPES.coilrun.aggro <= 8, 'E8: coilrun has a SHORT aggro radius — it does not aggro until you stray close (ambush)');

  // Ambush: a population-placed coilrun (guaranteed on floor) coils motionless (no idle wander)
  // while a player sits well OUTSIDE its short aggro radius — it neither acquires nor drifts.
  const { p: AMB } = await spawnPlayer('Ambushee', 'ambpass9');
  game.placeInZone(AMB, 'elderwood1');
  const snake = zone.enemies.find((e) => e.type === 'coilrun' && !e.dead);
  check(!!snake, 'E8 ambush: found a coilrun to test');
  snake.targetId = 0; snake.x = snake.homeX; snake.z = snake.homeZ;
  const homeX = snake.homeX, homeZ = snake.homeZ;
  const groundY = heightAtWorld(zone.dungeon, snake.x, snake.z);
  AMB.x = snake.x + 30; AMB.z = snake.z; AMB.elev = groundY; // far outside aggro, same layer
  for (let i = 0; i < 20; i++) tickEnemies(zone, Date.now(), 0.1);
  check(snake.targetId === 0, 'E8 ambush: a coilrun does NOT aggro a player outside its short radius');
  check(Math.hypot(snake.x - homeX, snake.z - homeZ) < 0.5, 'E8 ambush: an un-aggroed coilrun stays coiled at its post (no idle wander)');
  // Step INTO the short radius → it strikes (acquires the target). god-mode hp so the L34
  // snake's bite doesn't one-shot the L1 test squirrel and drop aggro before we can read it.
  AMB.x = snake.x + 2; AMB.z = snake.z; AMB.elev = groundY; AMB.hp = AMB.maxHp = 99999;
  for (let i = 0; i < 3; i++) { AMB.hp = AMB.maxHp; tickEnemies(zone, Date.now(), 0.1); }
  check(snake.targetId === AMB.id, 'E8 ambush: stray close and the coilrun bursts out of hiding (acquires the target)');
  snake.targetId = 0; // leave the population mob as we found it

  // Peckwarden: a FIXED perch (speed 0) that hammers at RANGE via a telegraph-then-strike cast
  // (dodgeable), never chasing — the gravecap pattern on a woodpecker.
  check(ENEMY_TYPES.peckwarden.speed === 0 && ENEMY_TYPES.peckwarden.perched, 'E8: peckwarden is a fixed perch (speed 0) — a trunk-turret that never chases');
  const e3 = S.zones.get('elderwood3');
  const turret = e3.enemies.find((e) => e.type === 'peckwarden' && !e.dead);
  check(!!turret, 'E8: peckwardens perch the Spiral (levels 3-4 seasoning)');
  const { p: PW, sock: sockPW } = await spawnPlayer('Perchee', 'pwpass9');
  game.placeInZone(PW, 'elderwood3');
  turret.targetId = 0; turret.x = turret.homeX; turret.z = turret.homeZ; turret.casting = false; turret.nextCastAt = 0;
  const tHomeX = turret.homeX, tHomeZ = turret.homeZ;
  PW.x = turret.x + 5; PW.z = turret.z; PW.elev = heightAtWorld(e3.dungeon, turret.x, turret.z);
  sockPW.clear?.();
  for (let i = 0; i < 4; i++) tickEnemies(e3, Date.now(), 0.1);
  check(turret.targetId === PW.id, 'E8: a peckwarden acquires a player within its range');
  check(Math.hypot(turret.x - tHomeX, turret.z - tHomeZ) < 0.01, 'E8: the peckwarden holds its perch (does not move toward the target)');
  check(sockPW.got('ev').some((e) => e.k === 'tele'), 'E8: the peckwarden hammers via a telegraphed cast (dodgeable ranged hit, not a guaranteed melee bite)');
  turret.targetId = 0; turret.casting = false;
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 SHADOW-PASSES: Skyreaver\'s shadow sweeps the exterior tiers (no damage)');
{
  const { p: SP, sock: sockSP } = await spawnPlayer('Skywatcher', 'skypass9');
  game.placeInZone(SP, 'elderwood1');
  const zone = S.zones.get('elderwood1');
  check(zone.def.shadowpass === true, 'E8: the exterior Roothold is flagged for shadow-passes');
  check(S.zones.get('elderwood2').def.shadowpass !== true, 'E8: the interior Underbough is NOT (no open sky, no shadow)');
  // First tick with an occupant ARMS the schedule (no ev yet); then force it due and tick.
  zone.nextShadowAt = undefined;
  game.tick();
  sockSP.clear?.();
  const hpBefore = SP.hp;
  zone.nextShadowAt = Date.now() - 1; // force the sweep due
  game.tick();
  const passes = sockSP.got('ev').filter((e) => e.k === 'shadowpass');
  check(passes.length === 1, 'E8: a shadow-pass ev fires on schedule (additive {t:ev,k:shadowpass})');
  check(Number.isFinite(passes[0].dir) && passes[0].ms > 0, 'E8: the shadow-pass carries a crossing bearing + duration');
  check(SP.hp === hpBefore, 'E8: a shadow-pass deals ZERO damage — dread by silhouette only (the apex strikes only at the summit)');
  check(zone.nextShadowAt > Date.now(), 'E8: the next sweep is rescheduled (a randomized recurring cadence)');
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 CROWN BOSSES: each gates its tier\'s ascent portal until killed');
{
  // The three tiers each carry a boss def + a spawned boss at the authored lair.
  for (const [z, b] of [['elderwood1', 'coilmother'], ['elderwood2', 'sable'], ['elderwood3', 'waxenqueen']]) {
    check(ZONE_DEFS[z].boss === b, `E8: ${z} carries its crown boss (${b}) on the def`);
    check(S.zones.get(z).enemies.some((e) => e.type === b), `E8: ${b} is spawned at its authored lair in ${z}`);
  }
  // Every tier's ASCENT portal is bossGate-flagged (down-portals are not).
  check(S.zones.get('elderwood1').portals.find((pt) => pt.to === 'elderwood2').bossGate === true, 'E8: the Roothold ascent portal is boss-gated');
  check(S.zones.get('elderwood2').portals.find((pt) => pt.to === 'elderwood3').bossGate === true, 'E8: the Underbough ascent portal is boss-gated');
  check(S.zones.get('elderwood3').portals.find((pt) => pt.to === 'elderwood4').bossGate === true, 'E8: the crown ascent portal carries the Waxen Queen\'s gate (tease-seal lifted — the crown has shipped)');
  // P13-2 WP-1E then WP-3D: the Roothold's down-portal has been re-pointed twice — Sunless Root
  // → Boughmarket → Summit Hold — and the property under test survived both unchanged, which is
  // the point. Retreat off a tier is never boss-gated, so a fight you cannot win is never a
  // fight you cannot leave, whichever town happens to be at the bottom of the ladder this wave.
  check(!S.zones.get('elderwood1').portals.find((pt) => pt.to === 'summithold').bossGate, 'E8: the DOWN portal is never boss-gated (retreat is always open)');

  // Gate flow at the Roothold: alive Coilmother → the ascent refuses with a toast; killed → it opens.
  const { p: BG, sock: sockBG } = await spawnPlayer('Gatecrasher', 'gatepass9');
  game.placeInZone(BG, 'elderwood1');
  const e1 = S.zones.get('elderwood1');
  const mother = e1.enemies.find((e) => e.type === 'coilmother');
  const up = e1.portals.find((pt) => pt.to === 'elderwood2');
  BG.x = up.x; BG.z = up.z; BG.elev = up.elev; BG.portalLockUntil = 0; BG.lastSealToastAt = 0;
  sockBG.clear?.();
  game.tick();
  check(BG.zone === 'elderwood1', 'E8 gate: the ascent portal REFUSES travel while the Coilmother lives');
  check(sockBG.got('toast').some((t) => /Coilmother bars the way up/.test(t.msg)), 'E8 gate: the refusal toast names the boss');
  // Kill her through the real combat path (boosted totals — god-mode damage, real handlers).
  BG.totals.dmgMin = 900; BG.totals.dmgMax = 1000;
  check(whackUntilDead(BG, mother, e1), 'E8 gate: the Coilmother falls to the real combat path');
  BG.x = up.x; BG.z = up.z; BG.elev = up.elev; BG.portalLockUntil = 0;
  game.tick();
  check(BG.zone === 'elderwood2', 'E8 gate: with the Coilmother dead the ascent portal opens — kill the boss to climb');

  // Boss respawn re-arms the gate (the tier's guardian returns) + fires the bossup banner.
  mother.respawnAt = Date.now() - 1;
  const { p: LATE, sock: sockLATE } = await spawnPlayer('Gatewaiter', 'latepass9');
  game.placeInZone(LATE, 'elderwood1');
  sockLATE.clear?.();
  game.tick(); // respawn runs in tickEnemies
  check(!mother.dead && mother.hp === mother.maxHp, 'E8: the Coilmother respawns per the boss respawn convention');
  check(sockLATE.got('ev').some((e) => e.k === 'bossup' && /Coilmother/.test(e.name)), 'E8: her respawn fires the {k:bossup} banner convention');
  LATE.x = up.x; LATE.z = up.z; LATE.elev = up.elev; LATE.portalLockUntil = 0; LATE.lastSealToastAt = 0;
  game.tick();
  check(LATE.zone === 'elderwood1', 'E8: the respawned guardian re-arms the ascent gate');
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 SABLE THE TRUNKSTALKER: the climbing boss relatches + re-ambushes');
{
  const { p: SB, sock: sockSB } = await spawnPlayer('Marten', 'martpass9');
  game.placeInZone(SB, 'elderwood2');
  const e2 = S.zones.get('elderwood2');
  const sable = e2.enemies.find((e) => e.type === 'sable');
  check(!!sable, 'E8: Sable stalks the Underbough ground floor');
  // A heavy blow through the REAL combat path (handleAttack → damageEnemy) knocks him off —
  // he latches to the trunk: hidden (burrowed-hide), a landing telegraph, a warning line.
  // Deterministic setup: an earlier block's visit may have auto-relatched him (the beat-timer)
  // and left a pending pounce — drain the queue and fully reset, then push the beat-timer far
  // out so ONLY the knock-off path can fire the relatch under test.
  e2.delayed.length = 0;
  sable.dead = false; sable.hp = sable.maxHp; sable.latched = false; sable.burrowed = false;
  sable.relatchCdAt = 0; sable.nextAbilityAt = Date.now() + 1e9; sable.x = sable.homeX; sable.z = sable.homeZ;
  SB.totals.dmgMin = 400; SB.totals.dmgMax = 450; // ≥2.5% of 5600 = a "knocked off" hit
  SB.x = sable.x - 1.5; SB.z = sable.z; SB.elev = 0; SB.rot = Math.atan2(sable.x - SB.x, sable.z - SB.z);
  SB.lastAttackAt = 0; SB.hp = SB.maxHp;
  sockSB.clear?.();
  game.handleAttack(SB);
  check(sable.latched === true && sable.burrowed === true, 'E8 relatch: a heavy hit sends Sable up the trunk (latched + hidden, the burrow-hide convention)');
  check(sockSB.got('ev').some((e) => e.k === 'e~' && e.e.id === sable.id && e.e.burrowed), 'E8 relatch: the client is told to hide him (burrowed e~)');
  check(sockSB.got('ev').some((e) => e.k === 'tele'), 'E8 relatch: his landing spot is telegraphed (the re-ambush is dodgeable)');
  check(sockSB.got('chat').some((c) => /scrambles up the trunk/.test(c.text)), 'E8 relatch: the warning line fires');
  // While latched he takes no normal AI actions; the scheduled pounce brings him back down
  // ON the telegraphed mark and he strikes anyone still standing there.
  const pounce = e2.delayed[e2.delayed.length - 1];
  check(!!pounce, 'E8 relatch: the pounce is scheduled');
  SB.hp = SB.maxHp;
  const hpPre = SB.hp;
  pounce.at = Date.now() - 1; // due now
  game.tick(); // runs zone.delayed via tickEnemies
  check(sable.latched === false && sable.burrowed === false, 'E8 relatch: he pounces back down (unlatched, visible again)');
  check(Math.hypot(sable.x - SB.x, sable.z - SB.z) < 3, 'E8 relatch: he lands ON his quarry\'s telegraphed spot (re-ambush)');
  check(SB.hp < hpPre, 'E8 relatch: standing on the mark eats the pounce hit');
  // Kill him: the Underbough ascent opens (same gate flow as tier 1, spot-checked).
  // Freeze the relatch (cooldown far out) so the kill loop can't chase a hidden boss.
  sable.relatchCdAt = Date.now() + 1e9;
  SB.totals.dmgMin = 900; SB.totals.dmgMax = 1000;
  check(whackUntilDead(SB, sable, e2), 'E8: Sable falls to the real combat path');
  const up2 = e2.portals.find((pt) => pt.to === 'elderwood3');
  SB.x = up2.x; SB.z = up2.z; SB.elev = up2.elev; SB.portalLockUntil = 0;
  game.tick();
  check(SB.zone === 'elderwood3', 'E8: with Sable dead the Spiral ascent opens');
  sable.dead = false; sable.hp = sable.maxHp; // restore for later blocks
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 THE WAXEN QUEEN: stationary matriarch, waxborn waves, honey-glow marks');
{
  const { p: WQ, sock: sockWQ } = await spawnPlayer('Beekeeper', 'waxpass9');
  game.placeInZone(WQ, 'elderwood3');
  const e3 = S.zones.get('elderwood3');
  const queen = e3.enemies.find((e) => e.type === 'waxenqueen');
  check(!!queen, 'E8: the Waxen Queen holds her wax-tunnel court on the Spiral');
  check(ENEMY_TYPES.waxenqueen.speed === 0, 'E8: she is STATIONARY by design (speed 0 — the hive never chases)');
  queen.dead = false; queen.hp = queen.maxHp; queen.nextAbilityAt = 0; queen.targetId = 0;
  // Engage her (real combat path) → her wave: waxborn adds + a honey-glow ground mark.
  const qx = queen.x, qz = queen.z;
  WQ.x = queen.x - 1.5; WQ.z = queen.z; WQ.elev = heightAtWorld(e3.dungeon, queen.x, queen.z);
  WQ.rot = Math.atan2(queen.x - WQ.x, queen.z - WQ.z);
  WQ.totals.dmgMin = 50; WQ.totals.dmgMax = 60; WQ.lastAttackAt = 0; WQ.hp = WQ.maxHp = 99999;
  sockWQ.clear?.();
  game.handleAttack(WQ);
  game.tick(); // bossTick fires her wave (target acquired via the hit)
  check(e3.enemies.some((e) => e.type === 'waxborn' && !e.dead), 'E8: she calls a waxborn adds wave');
  check(sockWQ.got('ev').some((e) => e.k === 'e+' && e.e.type === 'waxborn'), 'E8: the adds are announced ({k:e+})');
  check(sockWQ.got('ev').some((e) => e.k === 'tele'), 'E8: a honey-glow ground mark is telegraphed (the boss telegraph vocabulary)');
  check(Math.hypot(queen.x - qx, queen.z - qz) < 0.01, 'E8: she never moves off her throne');
  check(e3.bossLock === queen.id, 'E8: engaging her seals the Spiral (the shipped fight-seal)');
  // Clean up: kill her via the real path → the seal lifts.
  // This kill was RNG-length (the wall-clock flake) because the injected damage below was
  // silently destroyed within the first swing or two, exactly the way Stormcrown's was:
  //   1. handleAttack's melee branch is an ARC — it damages EVERY enemy in the forward cone, and
  //      the three waxborn she just summoned stand 2.5 units off her throne, well inside the
  //      2.8-unit reach. A 900 swing one-shots a 220-HP drone; its 90 xp levels this fresh
  //      level-1 squirrel; and awardXp's level-up calls recompute(), which REPLACES p.totals
  //      wholesale — so dmgMin/dmgMax 900/1000 become the bare 0/0 of an unequipped character
  //      in the middle of that very swing.
  //   2. Her ability timer is deliberately left running above (nextAbilityAt = 0, to fire the
  //      wave the assertions need), so she keeps summoning FRESH adds every 11 s of WALL CLOCK
  //      for as long as the loop runs. That is the load coupling: a busy machine spends longer
  //      in the loop, fires more waves, and gets more chances at the collateral kill.
  // Past the wipe, rollPlayerHit falls back to FIST_DMG_MIN/MAX + 2×level — a mean of ~12 damage
  // a swing against her 6400 HP, i.e. ~530 swings against a fixed 400-swing bound. The check was
  // only ever passing on the 1-4 big swings that happened to land BEFORE the wipe: instrumented
  // over 30 runs, totals read 900 entering the loop and 0 within a few swings EVERY time, and the
  // 20% that failed were the runs where the drone died on swing 0 and banked just one big hit.
  // Stage-manage it the way this block already stage-manages her kit, and the way the Stormcrown
  // kill does — never by loosening the bound:
  //   - cull the adds (every assertion about them is above this line) so no collateral kill can
  //     trigger the recompute, and freeze the wave that would summon replacements,
  //   - re-inject the totals before EVERY swing, so any other mid-fight recompute can't undo it,
  //   - derive the swing budget from queen.maxHp / (dmgMin + the 2×level attack-power bonus), so
  //     the bound is COMPUTED from the tuning it tests and re-scales itself if she is ever retuned.
  // Every swing then provably lands ≥ dmgMin + apBonus (crit and combo only ever add).
  for (const e of e3.enemies) if (e.type === 'waxborn' && !e.dead) e.dead = true; // temporary adds splice out next tick
  queen.nextAbilityAt = Date.now() + 1e9; e3.delayed.length = 0; // no fresh wave, no pending honey-glow
  WQ.totals.dmgMin = 900; WQ.totals.dmgMax = 1000;
  const wqBudget = Math.ceil(queen.maxHp / (WQ.totals.dmgMin + 2 * WQ.char.level)) + 2; // ceil(6400/902)=8 guaranteed kill swings, +2 headroom
  let wqSlain = false;
  for (let i = 0; i < wqBudget && !wqSlain; i++) {
    WQ.totals.dmgMin = 900; WQ.totals.dmgMax = 1000; // recompute() replaces p.totals wholesale — re-inject per swing
    wqSlain = whackUntilDead(WQ, queen, e3, 1);
  }
  check(wqSlain, 'E8: the Waxen Queen falls to the real combat path');
  check(e3.bossLock === 0, 'E8: her death lifts the fight-seal');
  for (const e of e3.enemies) if (e.type === 'waxborn') { e.dead = true; } // temporary adds cull next tick
  queen.dead = false; queen.hp = queen.maxHp; // restore for later blocks
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 THORNBEAK THE IMPALER: the grab-and-drop weaponizes the fall (server-owned, one tier down)');
{
  const { fallTargetOf, resolveHeight } = await import('../shared/dungeon.js');
  const { p: TB } = await spawnPlayer('Grabbed', 'grabpass9');
  const e4 = S.zones.get('elderwood4') || (game.placeInZone(TB, 'elderwood4'), S.zones.get('elderwood4'));
  const thornbeak = e4.enemies.find((e) => e.type === 'thornbeak');
  check(!!thornbeak, 'E8: Thornbeak the Impaler perches the Crownreach hub');
  check(e4.def.fellThrough === 'elderwood3', 'E8: Crownreach carries a fall edge ONE tier down (the grab-drop destination is authored, server-owned)');
  // Force the GRAB branch (not the dive sweep) and route a victim down through the fall.
  const rnd = Math.random; Math.random = () => 0.1; // < 0.6 → grab-and-drop
  let dropped = false;
  for (let i = 0; i < 25 && !dropped; i++) {
    game.placeInZone(TB, 'elderwood4');
    // Stand on the hub's OWN floor, not on a hardcoded 0. Crownreach used to be a flat plane,
    // so "elev = 0" and "the ground under Thornbeak" were the same number; the tier climbs 0 → 37
    // now and its hub deck sits at 11, so a victim pinned at 0 is eleven units below the boss and
    // canEnemyReach correctly refuses the grab — the test would fail describing a bug that isn't
    // there. Resolved from the geometry so it stays true through the next re-bake too.
    TB.x = thornbeak.x; TB.z = thornbeak.z;
    TB.elev = resolveHeight(e4.dungeon, thornbeak.x, thornbeak.z, 0) ?? 0;
    TB.hp = TB.maxHp = 9999; TB.dead = false;
    e4.delayed.length = 0;
    thornbeak.nextAbilityAt = 0; thornbeak.targetId = TB.id; thornbeak.dead = false; thornbeak.hp = thornbeak.maxHp;
    game.tick(); // bossTick schedules the grab telegraph
    for (const d of e4.delayed) d.at = Date.now() - 1; // force the talons to close now
    game.tick(); // the grab resolves → routes the victim down
    dropped = TB.zone === 'elderwood3';
  }
  Math.random = rnd;
  check(dropped, 'E8: Thornbeak\'s grab hurls the victim ONE tier down (Crownreach → the Spiral, via the server-owned fellThrough)');
  check(TB.hp >= 1, 'E8: the grab-drop is non-lethal (billFall floors hp at 1 — the fall can\'t kill)');
  // ANTI-CHEAT: the destination is server-owned (fallTargetOf), never named by the boss code —
  // and it only ever points DOWN, so no grab can ever route a player UP a tier.
  check(fallTargetOf('elderwood4').to === 'elderwood3', 'E8 anti-cheat: the grab destination is the authored tier below (down-only, server-owned)');
  thornbeak.dead = false; thornbeak.hp = thornbeak.maxHp; // restore for later blocks
}

// ---------------------------------------------------------------------------
console.log('W10-B/E8 SKYREAVER THE REDTAIL: the apex elite — no seal, and her fall silences the shadow-passes');
{
  const { p: SK } = await spawnPlayer('Apex', 'apexpass9');
  game.placeInZone(SK, 'elderwood5');
  const e5 = S.zones.get('elderwood5');
  const skyreaver = e5.enemies.find((e) => e.type === 'skyreaver');
  check(!!skyreaver, 'E8: Skyreaver rules the Sunthrone summit');
  check(skyreaver.elite === true, 'E8: she wears the gold ELITE nameplate (the Depths-Warden convention)');
  check(ENEMY_TYPES.skyreaver.noSeal === true, 'E8: her type is flagged noSeal (elite, not a seal)');
  // Engaging her must NOT seal the summit — the postcard stays enterable (plan: elite, not seal).
  e5.bossLock = 0;
  skyreaver.dead = false; skyreaver.hp = skyreaver.maxHp;
  SK.totals.dmgMin = 80; SK.totals.dmgMax = 100; SK.hp = SK.maxHp = 99999;
  SK.x = skyreaver.x - 1.5; SK.z = skyreaver.z; SK.elev = heightAtWorld(e5.dungeon, skyreaver.x, skyreaver.z);
  SK.rot = Math.atan2(skyreaver.x - SK.x, skyreaver.z - SK.z); SK.lastAttackAt = 0;
  game.handleAttack(SK);
  check(e5.bossLock === 0, 'E8: engaging Skyreaver never seals the summit (elite, not a seal — the postcard stays enterable)');

  // Her DEATH silences the shadow-passes region-wide until she respawns.
  S.shadowHushUntil = 0;
  SK.totals.dmgMin = 1400; SK.totals.dmgMax = 1600;
  check(whackUntilDead(SK, skyreaver, e5), 'E8: Skyreaver falls to the real combat path');
  check(S.shadowHushUntil > Date.now(), 'E8: her death arms a region-wide shadow HUSH (until she respawns)');
  // A shadow-pass tier now stays SILENT under the hush — the sky goes quiet.
  const { p: WATCH, sock: sockWATCH } = await spawnPlayer('Hushwatch', 'hushpass9');
  game.placeInZone(WATCH, 'elderwood4');
  const e4b = S.zones.get('elderwood4');
  check(e4b.def.shadowpass === true, 'E8: Crownreach is an exterior shadow-pass tier');
  e4b.nextShadowAt = Date.now() - 1; // force a sweep due
  sockWATCH.clear?.();
  game.tick();
  check(!sockWATCH.got('ev').some((e) => e.k === 'shadowpass'), 'E8: under the hush the shadow-passes fall SILENT (no sweep fires — players feel the quiet)');
  // Once the hush expires (she respawns), the shadow returns.
  S.shadowHushUntil = 0;
  e4b.nextShadowAt = Date.now() - 1;
  sockWATCH.clear?.();
  game.tick();
  check(sockWATCH.got('ev').some((e) => e.k === 'shadowpass'), 'E8: with the hush lifted the shadow-passes resume');
  skyreaver.dead = false; skyreaver.hp = skyreaver.maxHp; S.shadowHushUntil = 0; // restore for later blocks
}

// ---------------------------------------------------------------------------
console.log('ACT III "The Crooked Climb": chapters 13-17 walk the spine at Old Mast (accept → goal → giver turn-in)');
{
  const { ELDERWOOD_QUESTS, MAIN_QUESTS } = quests;
  // The chain carries the First Drey lore: the carved Galleries above are the ancestral
  // home, the Drey below the refugee settlement, and the Redtail emptied it.
  const allText = ELDERWOOD_QUESTS.map((q) => q.text).join(' ');
  check(/First Drey/.test(allText) && /Galleries/.test(allText) && /Redtail/.test(allText), 'E8 lore: the chain text carries the First Drey anchor (Galleries above, the Redtail\'s emptying)');
  check(ELDERWOOD_QUESTS.every((q) => q.lvl >= 33 && q.rewards.xp >= 4200), 'E8: rewards sit on the chapter-reward curve at L33+ (past main9\'s 4200)');

  const { p: Q, sock: sockQ } = await spawnPlayer('Dreyseeker', 'dreypass9');
  // ACT III FOLD — THE WHOLE POINT OF THIS BLOCK CHANGED, and the walk is the proof.
  //
  // These five beats used to be a flat giver chain walked by nextChainQuest, so this test drove
  // them with `nextChainQuest(char, 'oldmast')` and finished by asserting it returned null. They
  // are now chapters 13-17 of the ONE spine, so the ordering that gates them is
  // `chapter === char.chapter + 1` and the thing worth asserting is that CHAR.CHAPTER ADVANCES:
  // 12 → 17, one number per turn-in, at a giver who is not Old Burr. That is the fold's entire
  // claim ("one spine, many givers") reduced to a counter, and if it ever regresses the journal
  // starts lying about how far along the story is.
  //
  // The fixture starts at chapter 12, which is where a player who has beaten the Heartrot stands.
  // `lvl` is ADVISORY on a chapter (acceptQuest exempts them deliberately, see its comment), so
  // the level below is realism rather than a gate: the L40 climber is who reaches the Roothold.
  Q.char.level = 40;
  Q.char.chapter = 12;
  // P13-2 WP-3F — OLD MAST HAS MOVED. He gave out the whole First Drey chain from a bench on a
  // hostile L33-35 terrace that players fought PAST; his post is now the Summit Hold's hearth,
  // one door below the climb his chain is about. Every beat below is unchanged except the room
  // it happens in, which is the strongest evidence the relocation is a relocation and not a
  // rewrite: the same five turn-ins, in the same order, at the same giver.
  //
  // The Roothold must no longer carry him at all — a leftover pois.npcs.oldmast in the baked
  // JSON would spawn a SECOND copy, and giver proximity would then accept and turn in at either.
  // That is the exact failure `npm run bake elderwood1` in this commit exists to prevent, so it
  // is asserted rather than assumed.
  game.placeInZone(Q, 'summithold');
  const hold = S.zones.get('summithold');
  const mast = hold.npcs.find((n) => n.key === 'oldmast');
  check(!!mast, 'P13-2 WP-3F: Old Mast, Last Warden of the High Boughs, keeps his post at the Summit Hold hearth');
  check(!S.zones.get('elderwood1').npcs.some((n) => n.key === 'oldmast'),
    'P13-2 WP-3F: …and the Roothold no longer carries a second copy of him (the baked file was re-baked in the same commit)');
  check(mast.def.kind === 'quest' && /Last Warden/.test(mast.def.title), 'E8: he is a quest giver with his warden title');
  const nearMast = () => { Q.x = mast.x; Q.z = mast.z + 1; Q.elev = mast.elev || 0; };
  // The real descent to the giver after every beat, walked door by door rather than warped:
  // whatever tier you finished on, you come down through the Roothold and out onto the Rootway.
  // Written as one helper because the route got a door longer in WP-3D and will again in Phase 4.
  const backToMast = () => { game.travel(Q, 'elderwood1'); game.travel(Q, 'summithold'); nearMast(); };

  // Marker: a chapter-12 arrival sees the gold ! over Old Mast, because the marker rung is keyed
  // on the NEXT CHAPTER'S GIVER now, not on the string 'oldburr'. A rung that still knew only Old
  // Burr would leave the Warden with no glyph at all while he holds the story.
  nearMast();
  check(quests.zoneQuestMarkers(Q)[mast.id] === 'avail', 'ACT III: Old Mast shows the avail (!) marker for chapter 13');

  // His dialog offers chapter 13 — and ONLY chapter 13 (order enforced at accept, server-side).
  sockQ.clear?.();
  game.handleInteract(Q, mast.id);
  const dlg1 = sockQ.last('dialog');
  check(dlg1?.offer?.id === 'legsBoughs', 'ACT III: his dialog offers chapter 13 "Legs for the Boughs" first');
  check(quests.acceptQuest(Q, 'darkWindings') === false && !Q.char.quests.active.darkWindings, 'ACT III order: chapter 14 CANNOT be accepted at chapter 12 (the spine gate, `chapter === char.chapter + 1`)');
  // …and the PROXIMITY half of the old chain gate survives the fold: a chapter with a giver is
  // still only takeable from that giver in person, so a modified client cannot qaccept it from
  // the other end of the world and skip straight to the reward.
  const away = { x: Q.x, z: Q.z };
  Q.x = hold.spawnWorld.x; Q.z = hold.spawnWorld.z;
  check(quests.acceptQuest(Q, 'legsBoughs') === false, 'ACT III: a giver\'d chapter is refused when accepted away from its giver (authoritative proximity)');
  Q.x = away.x; Q.z = away.z;
  check(quests.acceptQuest(Q, 'legsBoughs') === true, 'ACT III: chapter 13 accepts at the giver in person');
  check(countOf(Q.char, 'parcel') === 1, 'E8: the climbing-iron (parcel) rides the pack for the climb trial');
  // The window and the glyph must agree: the turn-in row for a giver'd chapter belongs to ITS
  // giver, and to nobody else. Old Burr, one act below, must not be able to take it in.
  sockQ.clear?.();
  game.handleInteract(Q, mast.id);
  check((sockQ.last('dialog')?.turnins || []).some((t) => t.id === 'legsBoughs'), 'ACT III: the chapter-13 turn-in row appears in Old Mast\'s window');

  // Premature turn-in refuses: the iron has not reached the Underbough.
  nearMast();
  check(quests.turnInQuest(Q, 'legsBoughs', 'oldburr') === false, 'E8: chapter 13 refuses turn-in before the Underbough is reached');
  // The climb trial: REACH the Underbough (the real deliverzone progression via travel/onZoneEnter).
  game.travel(Q, 'elderwood2');
  check(Q.char.quests.active.legsBoughs.n >= 1, 'E8: reaching the Underbough completes the climb-trial goal (deliverzone progression)');
  // Back down to the warden — the turn-in happens at HIM (giver proximity, not the noticeboard).
  game.travel(Q, 'elderwood1');
  game.travel(Q, 'summithold');
  const ac0 = Q.char.acorns;
  Q.x = hold.spawnWorld.x; Q.z = hold.spawnWorld.z; // the south apron, well away from the hearth → proximity refusal
  check(quests.turnInQuest(Q, 'legsBoughs', 'oldburr') === false, 'ACT III: the turn-in requires standing WITH Old Mast, whatever `where` the client sends');
  nearMast();
  check(quests.turnInQuest(Q, 'legsBoughs', 'oldburr') === true, 'ACT III: chapter 13 turns in at Old Mast');
  check(Q.char.quests.done.includes('legsBoughs'), 'E8: chapter 13 is recorded done');
  check(Q.char.chapter === 13, 'ACT III: THE SPINE ADVANCES — char.chapter goes 12 → 13 at a giver who is not Old Burr');
  check(Q.char.acorns - ac0 === 1300, 'E8: chapter 13 pays its L33-curve acorns (1300)');
  check(countOf(Q.char, 'parcel') === 0, 'E8: the iron is delivered (parcel consumed)');

  // Chapter 14 — The Dark Windings: kill Sable, through the REAL combat path.
  sockQ.clear?.();
  game.handleInteract(Q, mast.id);
  check(sockQ.last('dialog')?.offer?.id === 'darkWindings', 'ACT III: with 13 done his dialog offers chapter 14 "The Dark Windings"');
  check(quests.acceptQuest(Q, 'darkWindings') === true, 'ACT III: chapter 14 accepts in order');
  const e2 = S.zones.get('elderwood2');
  const sable = e2.enemies.find((e) => e.type === 'sable');
  sable.dead = false; sable.hp = sable.maxHp; sable.latched = false; sable.burrowed = false;
  sable.relatchCdAt = Date.now() + 1e9; sable.nextAbilityAt = Date.now() + 1e9; e2.delayed.length = 0;
  game.travel(Q, 'elderwood2');
  Q.totals.dmgMin = 900; Q.totals.dmgMax = 1000;
  check(whackUntilDead(Q, sable, e2), 'E8: Sable falls to the chain-carrier');
  check(Q.char.quests.active.darkWindings.n >= 1, 'E8: the kill credits the quest goal (real onKill path)');
  backToMast();
  check(quests.turnInQuest(Q, 'darkWindings', 'oldburr') === true && Q.char.quests.done.includes('darkWindings'), 'ACT III: chapter 14 turns in at Old Mast');
  check(Q.char.chapter === 14, 'ACT III: char.chapter advances to 14');

  // Chapter 15 — The Honeyed Road: kill the Waxen Queen.
  check(quests.acceptQuest(Q, 'honeyedRoad') === true, 'ACT III: chapter 15 accepts in order');
  const e3 = S.zones.get('elderwood3');
  const queen = e3.enemies.find((e) => e.type === 'waxenqueen');
  queen.dead = false; queen.hp = queen.maxHp; queen.nextAbilityAt = Date.now() + 1e9; e3.delayed.length = 0;
  game.travel(Q, 'elderwood3');
  Q.elev = heightAtWorld(e3.dungeon, queen.x, queen.z); // her throne sits mid-spiral — fight on her layer
  check(whackUntilDead(Q, queen, e3), 'E8: the Waxen Queen falls to the chain-carrier');
  check(Q.char.quests.active.honeyedRoad.n >= 1, 'E8: her kill credits chapter 15');
  backToMast();
  const honeyBefore = countOf(Q.char, 'honeycomb');
  check(quests.turnInQuest(Q, 'honeyedRoad', 'oldburr') === true && Q.char.quests.done.includes('honeyedRoad'), 'ACT III: chapter 15 turns in at Old Mast');
  check(Q.char.chapter === 15, 'ACT III: char.chapter advances to 15');
  check(countOf(Q.char, 'honeycomb') - honeyBefore === 5, 'E8: the Honeyed Road pays in honey (5× honeycomb) on top of the gear roll');

  // Chapter 16 — The Larder of Thorns: kill Thornbeak (Crownreach). The crown beats (E8).
  check(MAIN_QUESTS[Q.char.chapter].id === 'larderThorns', 'ACT III: MAIN_QUESTS[char.chapter] names chapter 16 "The Larder of Thorns" as next (the offer path\'s own lookup)');
  sockQ.clear?.();
  game.handleInteract(Q, mast.id);
  check(sockQ.last('dialog')?.offer?.id === 'larderThorns', 'ACT III: Old Mast now offers the crown chapter (the tease-seal lifted — the way up is open)');
  check(quests.acceptQuest(Q, 'larderThorns') === true, 'ACT III: chapter 16 accepts in order');
  const e4 = S.zones.get('elderwood4');
  const thornbeak = e4.enemies.find((e) => e.type === 'thornbeak');
  thornbeak.dead = false; thornbeak.hp = thornbeak.maxHp; thornbeak.nextAbilityAt = Date.now() + 1e9; e4.delayed.length = 0;
  game.travel(Q, 'elderwood4');
  Q.hp = Q.maxHp = 99999; Q.totals.dmgMin = 1400; Q.totals.dmgMax = 1600;
  check(whackUntilDead(Q, thornbeak, e4), 'E8: Thornbeak falls to the chain-carrier');
  check(Q.char.quests.active.larderThorns.n >= 1, 'E8: his kill credits chapter 16');
  backToMast();
  check(quests.turnInQuest(Q, 'larderThorns', 'oldburr') === true && Q.char.quests.done.includes('larderThorns'), 'ACT III: chapter 16 turns in at Old Mast');
  check(Q.char.chapter === 16, 'ACT III: char.chapter advances to 16');

  // Chapter 17 — The First Drey: kill Skyreaver at the Sunthrone → the Dawnstone + the summited
  // flag. This is the story's ALTITUDE climax: the Sunthrone is the literal top of the world tree
  // (ASCENT_SUMMIT_Y, policed by travelgates EW-4), and the fold's whole reason for existing is
  // that the journal now counts a player all the way to it instead of stopping at 12/12.
  check(quests.acceptQuest(Q, 'firstDrey') === true, 'ACT III: chapter 17 "The First Drey" accepts in order');
  check(!Q.char.summited, 'E8: not yet summited before reaching the Sunthrone');
  const e5 = S.zones.get('elderwood5');
  const skyreaver = e5.enemies.find((e) => e.type === 'skyreaver');
  skyreaver.dead = false; skyreaver.hp = skyreaver.maxHp; skyreaver.nextAbilityAt = Date.now() + 1e9; e5.delayed.length = 0;
  sockQ.clear?.();
  game.travel(Q, 'elderwood5');
  check(Q.char.summited === 1, 'E8/E5: reaching the Sunthrone summit records the `summited` flag (the summit ritual)');
  check(sockQ.got('stats').some((s) => s.summited === true), 'E8/E5: the summit flag round-trips to the client (Specs "First Drey" line)');
  check(sockQ.got('toast').some((t) => /top of the Eldertree/i.test(t.msg)), 'E8/E5: the summit toast fires');
  check(!!e5.dungeon.pois.beacon, 'E8: the beacon crowns the summit (the "light the beacon" flourish)');
  Q.hp = Q.maxHp = 99999; Q.totals.dmgMin = 1600; Q.totals.dmgMax = 1800;
  check(whackUntilDead(Q, skyreaver, e5), 'E8: Skyreaver falls to the chain-carrier');
  check(Q.char.quests.active.firstDrey.n >= 1, 'E8: the apex kill credits the final chapter');
  backToMast();
  const dawnBefore = countOf(Q.char, 'dawnstone');
  sockQ.clear?.();
  check(quests.turnInQuest(Q, 'firstDrey', 'oldburr') === true && Q.char.quests.done.includes('firstDrey'), 'ACT III: chapter 17 turns in — "The Crooked Climb" is COMPLETE');
  check(Q.char.chapter === 17, 'ACT III: THE SPINE REACHES 17 — the counter now runs to the top of the tree, not to level 29');
  check(countOf(Q.char, 'dawnstone') - dawnBefore === 1, 'E8/E5: the First Drey grants the Dawnstone (the summit trophy, bauble mold) — exactly once');
  // The Act III → Act IV hand-off toast, which costs no wire change (turnInQuest's existing
  // `↪ pointer` channel, built for the drill relay).
  check(sockQ.got('toast').some((t) => /Something on the mountain answered/.test(t.msg)), 'ACT III: the hand-off pointer toasts on the finale (the WoW-style breadcrumb, no wire change)');
  check(quests.turnInQuest(Q, 'firstDrey', 'oldburr') === false, 'E8: a completed one-shot chapter cannot be re-turned-in (the Dawnstone grants once)');
  // …and the story does NOT stop here any more. Before Act IV this asserted that the Warden's glyph
  // went dark at chapter 17, which was the honest reading of a spine that ended there. He now holds
  // chapter 18 as well, so the gold ❗ stays over his head and the player is never told they are
  // finished: that hand-off, on the same NPC, is the whole join between the two acts.
  check(quests.zoneQuestMarkers(Q)[mast.id] === 'avail', 'ACT IV: Old Mast keeps the avail (!) marker at chapter 17, because he holds chapter 18, so the story does not go dark at the summit');
  check(quests.publicQuests(Q.char).chapters === 25 && quests.publicQuests(Q.char).act === 'The Crooked Climb',
    'ACT III: the journal frame reports 25 chapters and names the act (the header stops saying "Chapter 12/12 of The Hollowing")');
}

// ---------------------------------------------------------------------------
console.log('ACT III FOLD: the spine\'s turn-in gate, per giver, against a forging client');
{
  // R1 in the plan's risk table: the chapter turn-in gate is the story's single security anchor and
  // this brief changed it. Two directions, both asserted, because "it got looser" is the only way
  // the fold could have been a mistake:
  //   · A GIVER-LESS chapter (1-12) still needs `where === 'oldburr'` AND proximity to Old Burr.
  //     A client standing in front of Old Mast and sending `where: 'oldburr'` is exactly the
  //     forgery the string check never could have caught on its own, and proximity does.
  //   · A GIVER'D chapter (13-17) ignores `where` entirely and needs proximity to ITS giver.
  const { p: F, sock: sockF } = await spawnPlayer('Forger', 'forgepass1');
  F.char.level = 40;
  F.char.chapter = 2; // next up: chapter 3, 'main1', Old Burr's, no giver
  check(quests.acceptQuest(F, 'main1') === true, 'a giver-less chapter needs no proximity to ACCEPT (Old Burr\'s offer path is unchanged)');
  quests.questProgress(F, 'kill', 'rat', 8);
  game.placeInZone(F, 'summithold');
  const mastF = S.zones.get('summithold').npcs.find((n) => n.key === 'oldmast');
  F.x = mastF.x; F.z = mastF.z + 1; F.elev = mastF.elev || 0;
  check(quests.turnInQuest(F, 'main1', 'oldburr') === false,
    'THE FORGERY: standing at Old Mast and sending where:"oldburr" does NOT turn in chapter 3 (proximity is authoritative)');
  check(F.char.chapter === 2 && !!F.char.quests.active.main1, '…and the spine did not move');
  // The same player, at the real Old Burr, still turns it in exactly as before the fold.
  teleport(F, 'oakheart', 0, 0);
  const burrF = S.zones.get('oakheart').npcs.find((n) => n.key === 'oldburr');
  F.x = burrF.x + 1; F.z = burrF.z; F.elev = burrF.elev || 0;
  check(quests.turnInQuest(F, 'main1', 'oldburr') === true && F.char.chapter === 3, 'chapters 1-12 are UNCHANGED: Old Burr still takes chapter 3 in and advances the spine');
  // And the mirror: a giver'd chapter refuses at Old Burr even with a truthful `where`.
  F.char.chapter = 12;
  check(quests.acceptQuest(F, 'legsBoughs') === false, 'chapter 13 cannot be accepted at Old Burr (it is Old Mast\'s)');
  F.char.quests.active.legsBoughs = { n: 1 }; // hand-planted, as a modified client would
  check(quests.turnInQuest(F, 'legsBoughs', 'oldmast') === false, 'chapter 13 cannot be turned in at Old Burr either, whatever `where` claims');
  delete F.char.quests.active.legsBoughs;
  // The window agrees with the gate: Old Burr never renders a turn-in row for a chapter he cannot
  // take in. (The invariant questWindow's header states — the marker and the window agree.)
  F.char.chapter = 12;
  F.char.quests.active.darkWindings = { n: 1 };
  F.char.quests.done.push('legsBoughs');
  F.char.chapter = 13;
  sockF.clear?.();
  game.handleInteract(F, burrF.id);
  check(!(sockF.last('dialog')?.turnins || []).some((t) => t.id === 'darkWindings'), 'ACT III: Old Burr\'s window carries NO turn-in row for a chapter that is Old Mast\'s');
}
// ---------------------------------------------------------------------------
console.log('W10-B/E9-E10 THE STONEBOUGH SPUR: the optional mountain wing (crag climbs, condors, Longshadow, Stormcrown)');
{
  const { checkZoneReachable } = await import('../shared/reachability.js');
  const { fallTargetOf, ZONE_DEFS: ZD, isClimbable } = await import('../shared/dungeon.js');

  // Topology: the spur branches OFF Crownreach into stone, off the critical path.
  check(ZD.stonebough && ZD.scarp && ZD.aerie, 'E9: the three spur zones exist (the Crossing, the Scarp ★1, the Aerie ★2)');
  const e4d = generateZone('elderwood4', S.worldSeed);
  check(e4d.exits.some((e) => e.to === 'stonebough'), 'E9: Crownreach opens onto the Stonebough Crossing (the spur branch)');
  // Every spur zone reachable spawn→every exit by walking; falls route DOWN to the Crossing.
  for (const z of ['stonebough', 'scarp', 'aerie']) {
    const zz = S.zones.get(z) || (game.placeInZone((await spawnPlayer('Spur_' + z, z + 'pass9')).p, z), S.zones.get(z));
    check(!checkZoneReachable(zz.dungeon).failures.some((f) => !['deck', 'ramp', 'floor'].includes(f.kind)), `E9: ${z} spawn→every exit is reachable on foot`);
  }
  check(fallTargetOf('scarp').to === 'stonebough' && fallTargetOf('aerie').to === 'stonebough', 'E9: the Scarp + the Aerie fall to the Crossing (the mineral catch tier)');
  check(fallTargetOf('stonebough') === null, 'E9: the Crossing is a FLOOR tier — no fall edge (it catches the spur\'s falls)');
  // The Scarp is the crag-climbing level — it carries the new crag climb type + painted columns.
  const scarpD = generateZone('scarp', S.worldSeed);
  check((scarpD.tileTypes || []).some((t) => t.key === 'crag' && t.climbable), 'E10: the Scarp registers the CRAG climb type (stone cousin of bark)');
  let cragCells = 0;
  for (let ty = 0; ty < scarpD.H; ty++) for (let tx = 0; tx < scarpD.W; tx++) if (isClimbable(scarpD, tx, ty)) cragCells++;
  check(cragCells > 0, 'E10: the Scarp paints crag climb columns (the most climbing-intensive zone)');

  // Longshadow (★1): gates the Aerie ascent + stalks the Scarp while he lives.
  const { p: LS, sock: sockLS } = await spawnPlayer('Scarpling', 'scarppass9');
  game.placeInZone(LS, 'scarp');
  const scz = S.zones.get('scarp');
  const longshadow = scz.enemies.find((e) => e.type === 'longshadow');
  check(!!longshadow, 'E10: Longshadow, the Ghost of the Scarp, lairs the top switchback');
  check(scz.def.stalk === true, 'E10: the Scarp is flagged for the stalking presence');
  check(scz.portals.find((pt) => pt.to === 'aerie').bossGate === true, 'E10: the Aerie ascent is gated on Longshadow');
  check(scz.enemies.some((e) => e.type === 'condor' && e.elite), 'E9: carrion condors circle the Scarp as ELITES (gold nameplate, no seal)');
  // The stalking presence fires while he lives, and STOPS once he's slain.
  scz.nextStalkAt = undefined; game.tick(); // arm
  sockLS.clear?.();
  scz.nextStalkAt = Date.now() - 1; game.tick();
  check(sockLS.got('ev').some((e) => e.k === 'stalk'), 'E10: the stalking presence fires while Longshadow lives (additive {k:stalk} — dread, zero damage)');
  check(LS.hp === LS.maxHp, 'E10: the stalking presence deals ZERO damage (dread by suggestion)');
  // His edge-lunge hurls a victim off the shelves → the Crossing (grab-and-drop, server-owned).
  LS.hp = LS.maxHp = 9999;
  const rnd = Math.random; Math.random = () => 0.9; // > 0.5 → the edge-lunge grab
  let hurled = false;
  for (let i = 0; i < 25 && !hurled; i++) {
    game.placeInZone(LS, 'scarp');
    // On the shelf he is standing on, not on a hardcoded 0 — the Scarp's switchbacks climb
    // 0 → 42 now and he lairs the top one, so a victim pinned at 0 is 42 units below him and
    // canEnemyReach correctly refuses the lunge (see whackUntilDead's note).
    LS.x = longshadow.x; LS.z = longshadow.z; LS.hp = LS.maxHp; LS.dead = false;
    LS.elev = heightAtWorld(scz.dungeon, longshadow.x, longshadow.z) ?? 0;
    scz.delayed.length = 0; longshadow.nextAbilityAt = 0; longshadow.targetId = LS.id;
    longshadow.dead = false; longshadow.hp = longshadow.maxHp;
    game.tick();
    for (const d of scz.delayed) d.at = Date.now() - 1;
    game.tick();
    hurled = LS.zone === 'stonebough';
  }
  Math.random = rnd;
  check(hurled, 'E10: Longshadow\'s edge-lunge hurls the victim off the shelf → the Crossing (fellThrough, one tier down)');
  // Slay him → the stalking stops.
  game.placeInZone(LS, 'scarp'); longshadow.dead = false; longshadow.hp = longshadow.maxHp;
  LS.totals.dmgMin = 2000; LS.totals.dmgMax = 2200; LS.hp = LS.maxHp = 9999;
  check(whackUntilDead(LS, longshadow, scz), 'E10: Longshadow falls to the real combat path');
  scz.nextStalkAt = Date.now() - 1; sockLS.clear?.(); game.tick();
  check(!sockLS.got('ev').some((e) => e.k === 'stalk'), 'E10: with the Ghost slain the stalking presence stops (the haunt is over)');

  // Stormcrown (★2): the superboss, tuned ABOVE Skyreaver — his fall grants Stormfeather + Mountainlord.
  check(ENEMY_TYPES.stormcrown.hp > ENEMY_TYPES.skyreaver.hp && ENEMY_TYPES.stormcrown.dmg > ENEMY_TYPES.skyreaver.dmg, 'E9: Stormcrown is tuned ABOVE Skyreaver (the spur superboss)');
  const { p: SC, sock: sockSC } = await spawnPlayer('Eagleslayer', 'eaglepass9');
  game.placeInZone(SC, 'aerie');
  const aez = S.zones.get('aerie');
  const stormcrown = aez.enemies.find((e) => e.type === 'stormcrown');
  check(!!stormcrown, 'E9: Stormcrown, the Golden Eagle, holds the Aerie nest');
  stormcrown.nextAbilityAt = Date.now() + 1e9; aez.delayed.length = 0; // freeze his abilities for the kill
  check(!SC.char.mountainlord, 'E9: not yet the Mountainlord before the kill');
  SC.hp = SC.maxHp = 99999; SC.totals.dmgMin = 2400; SC.totals.dmgMax = 2600;
  const featherBefore = countOf(SC.char, 'stormfeather');
  sockSC.clear?.();
  // Two things silently sabotaged the injected damage above and made this kill RNG-length (the
  // old 1-in-N flake at a fixed 800-swing bound):
  //   1. The nest is not empty — a wandering aerie condor can stand inside the same melee arc as
  //      the boss (its position at block entry is pure wander-RNG + wall-clock history). The first
  //      swing then kills it mid-handleAttack, and the level-up's recompute() REPLACES SC.totals,
  //      so the very same swing (and every one after) rolls bare-fist damage against the game's
  //      biggest HP pool.
  //   2. Any OTHER mid-fight recompute (a level-up from a stray acorn pickup in game.tick) wipes
  //      the injection the same way.
  // Stage-manage both, the way the ability freeze above already stage-manages his kit: clear the
  // nest of everything but the boss, and reassert the injected totals before EVERY swing. Every
  // swing then provably lands ≥ dmgMin + the 2×level attack-power bonus (crit/combo only add), so
  // the swing budget is COMPUTED from the boss's own HP instead of guessed — deterministic, and it
  // scales itself if Stormcrown is ever retuned.
  for (const n of aez.enemies) if (n !== stormcrown && !n.dead) { n.dead = true; n.respawnAt = Date.now() + 1e9; }
  const scBudget = Math.ceil(stormcrown.maxHp / (SC.totals.dmgMin + 2 * SC.char.level)) + 2; // ceil(9000/2402)=4 guaranteed kill swings, +2 headroom
  let scSlain = false;
  for (let i = 0; i < scBudget && !scSlain; i++) {
    SC.totals.dmgMin = 2400; SC.totals.dmgMax = 2600; // recompute() replaces p.totals wholesale — re-inject per swing
    scSlain = whackUntilDead(SC, stormcrown, aez, 1);
  }
  check(scSlain, 'E9: Stormcrown falls to the real combat path');
  check(SC.char.mountainlord === 1, 'E9: felling the superboss earns the "Mountainlord" flag (the Specs line)');
  check(sockSC.got('chat').some((c) => /Mountainlord/.test(c.text)), 'E9: his fall announces the Mountainlord');
  // Vacuum his drops → the guaranteed Stormfeather trophy.
  for (let i = 0; i < 6; i++) { SC.x = stormcrown.x; SC.z = stormcrown.z; SC.elev = heightAtWorld(aez.dungeon, stormcrown.x, stormcrown.z); game.tick(); }
  check(countOf(SC.char, 'stormfeather') - featherBefore >= 1, 'E9: Stormcrown drops the Stormfeather trophy (bauble/Dawnstone mold)');
  stormcrown.dead = false; stormcrown.hp = stormcrown.maxHp; // restore for later blocks
}

// ---------------------------------------------------------------------------
console.log('ACT IV "Under the Shade": chapters 18-21 walk the spine off the tree and onto the stone (Old Mast → Rowan)');
{
  // THE CLAIM THIS BLOCK EXISTS TO PROVE. Before Act IV the story ended at the Sunthrone and the
  // last three zones in the game carried none of it. These four chapters take the spine out to the
  // Stonebough Spur and finish on Stormcrown, and the thing worth asserting is the same counter the
  // Act III walk asserts: CHAR.CHAPTER ADVANCES, 17 → 21, one number per turn-in, ACROSS A CHANGE
  // OF GIVER MID-ACT (Old Mast holds 18, Rowan holds 19-21). Everything else here is the machinery
  // that has to hold for that counter to be honest: the offer rung, the marker rung and the
  // turn-in gate all keying on the chapter's OWN giver rather than on any one NPC.
  const { p: A4, sock: sockA4 } = await spawnPlayer('Spurwalker', 'spurpass9');
  A4.char.level = 44;
  A4.char.chapter = 17;              // a squirrel who has just taken the Sunthrone
  A4.char.quests.done.push('firstDrey');
  game.placeInZone(A4, 'summithold');
  const hold4 = S.zones.get('summithold');
  const mast4 = hold4.npcs.find((n) => n.key === 'oldmast');
  const nearMast4 = () => { A4.x = mast4.x; A4.z = mast4.z + 1; A4.elev = mast4.elev || 0; };
  const toMast = () => { game.travel(A4, 'summithold'); nearMast4(); };

  // --- Chapter 18, The Bough Into Stone: Old Mast's last word, and the hand-off to Rowan.
  nearMast4();
  check(quests.zoneQuestMarkers(A4)[mast4.id] === 'avail', 'ACT IV: the Warden still carries the story at chapter 17, because chapter 18 is his');
  sockA4.clear?.();
  game.handleInteract(A4, mast4.id);
  check(sockA4.last('dialog')?.offer?.id === 'spur1', 'ACT IV: his dialog offers chapter 18 "The Bough Into Stone"');
  check(quests.acceptQuest(A4, 'spur2') === false, 'ACT IV order: chapter 19 cannot be jumped to from 17 (the spine gate, `chapter === char.chapter + 1`)');
  check(quests.acceptQuest(A4, 'spur1') === true, 'ACT IV: chapter 18 accepts at the giver in person');
  check(countOf(A4.char, 'parcel') === 1, 'ACT IV: the Warden\'s mark (parcel) rides the pack out along the crossing');
  check(quests.turnInQuest(A4, 'spur1', 'oldburr') === false, 'ACT IV: chapter 18 refuses turn-in before the mark reaches the stone');
  // The deliverzone credits on ARRIVAL, through the real travel/onZoneEnter path, the same shape
  // chapter 13 uses to open the Elderwood, and the reason 18 is not a `talk` beat.
  game.travel(A4, 'stonebough');
  check(A4.char.quests.active.spur1.n >= 1, 'ACT IV: reaching the Stonebough Crossing completes the delivery goal (deliverzone progression)');
  const cross = S.zones.get('stonebough');
  const rowan = cross.npcs.find((n) => n.key === 'rowan');
  check(!!rowan && rowan.def.kind === 'quest' && /Warden of the Crossing/.test(rowan.def.title), 'ACT IV: Rowan, Warden of the Crossing, keeps the camp on the Crossing');
  const nearRowan = () => { A4.x = rowan.x; A4.z = rowan.z + 1; A4.elev = rowan.elev || 0; };
  const toRowan = () => { game.travel(A4, 'stonebough'); nearRowan(); };
  nearRowan();
  // She is standing right there and the goal is met, and she still cannot take it: chapter 18 is
  // Old Mast's row, and the turn-in gate reads the chapter's own giver, never the nearest NPC.
  check(quests.turnInQuest(A4, 'spur1', 'oldburr') === false, 'ACT IV: Rowan cannot take in chapter 18, because a chapter turns in at ITS giver, not at whoever is closest');
  toMast();
  const ac18 = A4.char.acorns;
  sockA4.clear?.();
  check(quests.turnInQuest(A4, 'spur1', 'oldburr') === true && A4.char.quests.done.includes('spur1'), 'ACT IV: chapter 18 turns in at Old Mast');
  check(A4.char.chapter === 18, 'ACT IV: THE SPINE LEAVES THE TREE, char.chapter goes 17 → 18');
  check(A4.char.acorns - ac18 === 4600, 'ACT IV: chapter 18 pays its curve acorns (4600)');
  check(countOf(A4.char, 'parcel') === 0, 'ACT IV: the mark is set where the bark gives way to stone (parcel consumed)');
  // ACT BOUNDARY MOVED (shared/acts.js firstChapter 18 -> 22): chapters 18-21 climb a mountain hung
  // off the tree's crown and 13-17 climb the tree, so they are ONE act, and chapter 18 is now the
  // middle of Act III rather than the opening of Act IV. The journal counts to 25.
  check(quests.publicQuests(A4.char).act === 'The Crooked Climb' && quests.publicQuests(A4.char).chapters === 25,
    'ACT III: chapter 18 is still "The Crooked Climb" after the boundary move, and the journal counts to 25');

  // --- Chapter 19, Wind and Carrion: the giver changes mid-act, and the glyph moves with it.
  check(quests.zoneQuestMarkers(A4)[mast4.id] === undefined, 'ACT IV: the Warden\'s glyph goes dark once 18 is done, his part of the story is over');
  toRowan();
  check(quests.zoneQuestMarkers(A4)[rowan.id] === 'avail', 'ACT IV: …and the gold ❗ passes to Rowan, who holds chapters 19-21');
  sockA4.clear?.();
  game.handleInteract(A4, rowan.id);
  check(sockA4.last('dialog')?.offer?.id === 'spur2', 'ACT IV: her dialog offers chapter 19 "Wind and Carrion"');
  // Proximity is authoritative for her rows exactly as it is for his: a modified client cannot
  // qaccept a Crossing chapter from the far end of the Crossing.
  const homeR = { x: A4.x, z: A4.z };
  A4.x = rowan.x + 50; A4.z = rowan.z + 50;
  check(quests.acceptQuest(A4, 'spur2') === false, 'ACT IV: a Rowan chapter is refused when accepted away from her (authoritative proximity)');
  A4.x = homeR.x; A4.z = homeR.z;
  check(quests.acceptQuest(A4, 'spur2') === true, 'ACT IV: chapter 19 accepts at Rowan in person');
  // Six condors off the Scarp face. ONE is taken through the whole real path (travel → aggro →
  // handleAttack → onKill → questProgress), which is what proves the goal is wired; the Scarp only
  // populates four at a time, so the remaining five are credited through questProgress, the same
  // server-side rail onKill itself calls. Killing a respawn wave five times over would be testing
  // the respawn timer, not the chapter.
  game.travel(A4, 'scarp');
  const scarp4 = S.zones.get('scarp');
  const condor4 = scarp4.enemies.find((e) => e.type === 'condor');
  check(!!condor4 && condor4.elite === true, 'ACT IV: the carrion condors circle the Scarp as elites (the chapter\'s quarry)');
  condor4.dead = false; condor4.hp = condor4.maxHp; condor4.nextAbilityAt = Date.now() + 1e9; scarp4.delayed.length = 0;
  A4.hp = A4.maxHp = 99999; A4.totals.dmgMin = 2400; A4.totals.dmgMax = 2600;
  check(whackUntilDead(A4, condor4, scarp4), 'ACT IV: a condor falls to the real combat path');
  check(A4.char.quests.active.spur2.n === 1, 'ACT IV: the kill credits chapter 19 through onKill');
  quests.questProgress(A4, 'kill', 'condor', 5);
  check(A4.char.quests.active.spur2.n === 4, 'ACT IV: four off the face satisfies the goal');
  // The mirror of the chapter-18 refusal, in the other direction: her chapter is not his to take.
  toMast();
  check(quests.turnInQuest(A4, 'spur2', 'oldburr') === false, 'ACT IV: chapter 19 is REFUSED at Old Mast: it is Rowan\'s, and standing at the Warden proves nothing');
  check(quests.turnInQuest(A4, 'spur2', 'rowan') === false, '…and naming her in `where` from his hearth does not help either (the string is not the gate)');
  check(A4.char.chapter === 18 && !!A4.char.quests.active.spur2, '…and the spine did not move');
  toRowan();
  const ac19 = A4.char.acorns;
  check(quests.turnInQuest(A4, 'spur2', 'oldburr') === true && A4.char.quests.done.includes('spur2'), 'ACT IV: chapter 19 turns in at Rowan');
  check(A4.char.chapter === 19, 'ACT IV: char.chapter advances to 19');
  check(A4.char.acorns - ac19 === 5200, 'ACT IV: chapter 19 pays 5200 acorns');

  // --- Chapter 20, The Ghost of the Scarp: Longshadow, the boss that gates the Aerie ascent.
  check(quests.acceptQuest(A4, 'spur3') === true, 'ACT IV: chapter 20 "The Ghost of the Scarp" accepts in order');
  game.travel(A4, 'scarp');
  const ghost4 = scarp4.enemies.find((e) => e.type === 'longshadow');
  ghost4.dead = false; ghost4.hp = ghost4.maxHp; ghost4.nextAbilityAt = Date.now() + 1e9; scarp4.delayed.length = 0;
  A4.hp = A4.maxHp = 99999;
  let ghostSlain = false;
  for (let i = 0; i < 12 && !ghostSlain; i++) {
    A4.totals.dmgMin = 2400; A4.totals.dmgMax = 2600; // recompute() replaces p.totals wholesale, so re-inject per swing
    ghostSlain = whackUntilDead(A4, ghost4, scarp4, 1);
  }
  check(ghostSlain, 'ACT IV: Longshadow falls to the real combat path');
  check(A4.char.quests.active.spur3.n >= 1, 'ACT IV: his kill credits chapter 20');
  toRowan();
  check(quests.turnInQuest(A4, 'spur3', 'oldburr') === true && A4.char.quests.done.includes('spur3'), 'ACT IV: chapter 20 turns in at Rowan');
  check(A4.char.chapter === 20, 'ACT IV: char.chapter advances to 20');

  // --- Chapter 21, The Crown of the Storm: the finale, and the end of the story.
  check(quests.MAIN_QUESTS[A4.char.chapter].id === 'spur4', 'ACT IV: MAIN_QUESTS[char.chapter] names the finale as next (the offer path\'s own lookup)');
  check(quests.acceptQuest(A4, 'spur4') === true, 'ACT IV: chapter 21 "The Crown of the Storm" accepts in order');
  game.travel(A4, 'aerie');
  const aerie4 = S.zones.get('aerie');
  const king4 = aerie4.enemies.find((e) => e.type === 'stormcrown');
  king4.dead = false; king4.hp = king4.maxHp; king4.nextAbilityAt = Date.now() + 1e9; aerie4.delayed.length = 0;
  // Clear the nest of everything but the boss, for the reason the E9 block documents at length: a
  // wandering condor inside the same melee arc dies on the first swing, and the level-up's
  // recompute() then replaces p.totals and drops the injected damage to bare fists.
  for (const n of aerie4.enemies) if (n !== king4 && !n.dead) { n.dead = true; n.respawnAt = Date.now() + 1e9; }
  A4.hp = A4.maxHp = 99999;
  let kingSlain = false;
  for (let i = 0; i < 12 && !kingSlain; i++) {
    A4.totals.dmgMin = 2400; A4.totals.dmgMax = 2600;
    kingSlain = whackUntilDead(A4, king4, aerie4, 1);
  }
  check(kingSlain, 'ACT IV: Stormcrown falls to the real combat path');
  check(A4.char.quests.active.spur4.n >= 1, 'ACT IV: the apex kill credits the final chapter');
  const featherAt21 = countOf(A4.char, 'stormfeather');
  toRowan();
  const ac21 = A4.char.acorns;
  sockA4.clear?.();
  check(quests.turnInQuest(A4, 'spur4', 'oldburr') === true && A4.char.quests.done.includes('spur4'), 'ACT III: chapter 21 turns in at Rowan, and the Spur is COMPLETE');
  check(A4.char.chapter === 21, 'ACT III: THE SPINE REACHES 21, the top of the Crooked Climb');
  check(A4.char.acorns - ac21 === 7500, 'ACT III: the act finale pays 7500 acorns');
  check(countOf(A4.char, 'stormfeather') === featherAt21, 'ACT III: and NO second Stormfeather, because the trophy is the boss\'s drop, never the chapter\'s reward');
  check(sockA4.got('toast').some((t) => /Old Burr/.test(t.msg) && /Rowan/.test(t.msg)), 'ACT III: the act finale points back down to Old Burr and then on to Rowan, who holds the next act');
  // THE STORY DOES NOT STOP HERE ANY MORE, and that is the whole point of Act IV. Chapter 21 used
  // to be the end of the line: no marker anywhere, MAIN_QUESTS[21] undefined, the journal reading
  // "21/21". Rowan now holds chapter 22, so her glyph stays lit and the spine runs on to 25. The
  // assertions are INVERTED rather than deleted, because "does the story go dark here?" is exactly
  // the question worth keeping asked at an act seam.
  check(quests.zoneQuestMarkers(A4)[rowan.id] === 'avail', 'ACT IV: Rowan KEEPS the avail (!) marker once the crown is taken, because she holds chapter 22');
  check(quests.MAIN_QUESTS[A4.char.chapter] !== undefined && quests.MAIN_QUESTS[A4.char.chapter].id === 'shadeRoad',
    'ACT IV: MAIN_QUESTS[21] is chapter 22, The Road West, so the offer path runs straight on into the new act');
  const pq4 = quests.publicQuests(A4.char);
  check(pq4.chapter === 21 && pq4.chapters === 25 && pq4.act === 'The Crooked Climb', 'ACT III: the journal reads "Chapter 21/25 of The Crooked Climb"');
  king4.dead = false; king4.hp = king4.maxHp; // restore for later blocks
}

// ---------------------------------------------------------------------------
console.log('/unstick: the parkour-pocket escape hatch');
{
  const U = await spawnPlayer('StuckSquirrel', 'stuckpass9');
  game.placeInZone(U.p, 'drey');
  const drey2 = S.zones.get('drey');
  U.p.x = drey2.spawnWorld.x + 20; U.p.z = drey2.spawnWorld.z + 20; // "wedged" somewhere far off
  game.handleChatCommand(U.p, '/unstick');
  check(Math.hypot(U.p.x - drey2.spawnWorld.x, U.p.z - drey2.spawnWorld.z) < 0.01, '/unstick pops you back to the zone spawn');
  check(U.sock.got('toast').some((t) => /Popped free/.test(t.msg)), '/unstick confirms with a toast');
  U.p.x = drey2.spawnWorld.x + 20; U.p.z = drey2.spawnWorld.z + 20;
  game.handleChatCommand(U.p, '/unstick');
  check(U.p.x !== drey2.spawnWorld.x && U.sock.got('toast').some((t) => /resting/.test(t.msg)), '/unstick is on cooldown for the next 3 minutes');
}

// ---------------------------------------------------------------------------
console.log('Friendly-slap bonk (#41): social feedback, zero damage, rate-limited');
{
  const A2 = await spawnPlayer('BonkerSquirrel', 'bonkpass99');
  const B2 = await spawnPlayer('BonkeeSquirrel', 'bonkpass99');
  game.placeInZone(A2.p, 'drey');
  game.placeInZone(B2.p, 'drey');
  // stand adjacent on the same layer, attacker facing the target
  B2.p.x = A2.p.x + 1.5; B2.p.z = A2.p.z; B2.p.elev = A2.p.elev;
  const aim = Math.atan2(B2.p.x - A2.p.x, B2.p.z - A2.p.z);
  const hpBefore = B2.p.hp;
  B2.sock.clear();
  A2.p.lastAttackAt = 0;
  game.handleAttack(A2.p, aim);
  const bonks = () => B2.sock.got('ev').filter((m) => m.k === 'bonk' && m.id === B2.p.id && m.by === A2.p.id);
  check(bonks().length === 1, 'bonk: a melee swing at a friendly broadcasts one bonk event');
  check(B2.p.hp === hpBefore && !B2.p.dead, 'bonk: the bonked squirrel takes ZERO damage (no PvP)');
  // spam guard: an immediate second swing does not re-bonk within the 1s window...
  A2.p.lastAttackAt = 0;
  game.handleAttack(A2.p, aim);
  check(bonks().length === 1, 'bonk: rate-limited — no second bonk inside the per-pair window');
  // ...but once the window lapses, it bonks again
  A2.p.lastBonkAt[B2.p.id] = Date.now() - 2000;
  A2.p.lastAttackAt = 0;
  game.handleAttack(A2.p, aim);
  check(bonks().length === 2, 'bonk: after the window lapses the next swing bonks again');
  check(B2.p.hp === hpBefore, 'bonk: still zero damage after repeated slaps');
}

// ---------------------------------------------------------------------------
console.log('WP-2A: Depths HUD — server fields, live events, PROTO 4');
{
  const depths = await import('../server/depths.js');

  // publicEnemy: a Warden serializes elite:true + name; a normal mob is elite:false with no name key.
  const we = await spawnPlayer('WardenScoutSquirrel', 'depthspass1');
  const wsid = depths.resolveShard(we.p, 5);
  game.placeInZone(we.p, wsid);
  const wzone = S.zones.get(wsid);
  const warden = wzone.enemies.find((e) => e.elite);
  const trash = wzone.enemies.find((e) => !e.elite);
  check(!!warden && !!trash, 'WP-2A publicEnemy: landing 5 has both a Warden and a normal mob to inspect');
  const pubWarden = publicEnemy(warden);
  check(pubWarden.elite === true && pubWarden.name === 'Depths Warden', 'WP-2A publicEnemy: a Warden serializes elite:true + name');
  const pubTrash = publicEnemy(trash);
  check(pubTrash.elite === false && !('name' in pubTrash), 'WP-2A publicEnemy: a normal mob is elite:false with no name key');

  // zonePayload: affix label strings + wardenDown + landing on a depths zone message.
  const z = await spawnPlayer('HudSquirrel', 'depthspass1');
  z.p.char.quests.done = ['main10'];
  game.placeInZone(z.p, 'canopy');
  z.sock.clear();
  game.travel(z.p, 'depths:1');
  const zoneMsg = z.sock.last('zone');
  check(!!zoneMsg, 'WP-2A zonePayload: a zone message arrives on depths entry');
  check(Array.isArray(zoneMsg.zone.affix) && zoneMsg.zone.affix.length > 0 && zoneMsg.zone.affix.every((s) => typeof s === 'string'),
    'WP-2A zonePayload/HZ-B: affix is a non-empty array of label strings, not internal keys');
  check(typeof zoneMsg.zone.landing === 'number' && zoneMsg.zone.landing === 1, 'WP-2A zonePayload: landing is the parsed depths number');
  check(zoneMsg.zone.wardenDown === false, 'WP-2A zonePayload: wardenDown is present (false before the Warden falls)');
  const surfaceHud = await spawnPlayer('SurfaceHudSquirrel', 'depthspass1');
  check(surfaceHud.sock.last('welcome').zone.landing === null, 'WP-2A zonePayload: landing is null outside the Depths (welcome carries the same zonePayload)');

  // sendStats: dareStacks/diveBonus ride in the stats payload, and /dare pushes a fresh one promptly.
  const dz = S.zones.get(z.p.zone);
  dz.wardenDown = true;
  z.sock.clear();
  game.handleChatCommand(z.p, '/dare');
  const statsMsg = z.sock.last('stats');
  check(!!statsMsg && statsMsg.dareStacks === 1, 'WP-2A stats: /dare pushes a fresh stats message with the updated dareStacks');
  check(typeof statsMsg.diveBonus === 'number', 'WP-2A stats: diveBonus rides along in the stats payload');

  // Live events: wardendown fires additively (HZ-C) alongside the existing loot + chat on a Warden kill.
  const ev = await spawnPlayer('WardenSlayerSquirrel', 'depthspass1');
  const evsid = depths.resolveShard(ev.p, 5);
  game.placeInZone(ev.p, evsid);
  const evzone = S.zones.get(evsid);
  const evwarden = evzone.enemies.find((e) => e.elite);
  // FLAKE FIX. This trio failed 3 runs in 30 under a 4-way parallel suite (0 in 30 quiet), always
  // together: the kill is the root and the `wardendown` ev + chat checks are its cascade.
  //
  // The previous fix here raised the budget 3000 -> 9000 on the theory that the fight was a
  // knife-edge random walk ("~0.55 damage a swing"). Instrumented over 60+ runs on this branch,
  // that is not what happens: the swing lands ~9-10 damage EVERY time, and the whole fight is
  // 158-165 swings in ~1 s. Against a 9000 budget that is a 56x margin, so no amount of slowness
  // can exhaust it — and indeed the failures are NOT slow runs. When it fails, the elite takes
  // ZERO damage and the loop burns all 9000 swings against an untouched HP bar.
  //
  // The real defect is that THE FIXTURE WAS NEVER PINNED. This block fights "whatever elite the
  // shard happens to contain", and both halves of that are wall-clock dependent:
  //   · WHICH SHARD. resolveShard hands back the first shard under DEPTHS_SHARD_CAP, and
  //     cullDepths deletes empty shards after CULL_GRACE_MS (60 s) — so on a slow run a shard
  //     that existed when the suite started is gone by the time this block runs, and the id
  //     minted in its place is a different one.
  //   · WHAT IS IN IT. Measured directly by building depths:5 shards by hand: the elite is a
  //     hornet (1638 hp), a gloomcrawler (2990 hp) or a rotgrub (2136-3610 hp) depending on the
  //     shard id and the builder's dareStacks, with affixes from ["frenzied","swarming",
  //     "ironhide","gloom"] baked in. Damage per swing is ~9 against all of them, so time-to-kill
  //     ranges 158-393 swings — never near 9000. But a GLOOM-CRAWLER also has the P6a burrow, and
  //     `handleAttack` skips `e.burrowed` outright: a submerged elite is untargetable, and its
  //     resurface is a `zone.delayed` callback rather than anything the swing loop controls.
  //     That is the zero-damage path, and it is reachable only on the runs that draw that elite.
  //
  // So this is the Stormcrown/Waxen-Queen fix (2100a72, bc21c25) a third time, and the answer is
  // the same one: never widen the bound — STAGE-MANAGE THE FIGHT so the setup is deterministic
  // whatever the shard rolled, and COMPUTE the budget from the tuning it tests.
  //   - cull the rest of the zone, so no collateral kill can level this squirrel mid-swing and
  //     have recompute() replace p.totals wholesale (the exact 2100a72 failure),
  //   - un-burrow the elite and put its burrow + ability timers a long way out, and drop the
  //     zone's delayed queue, so nothing can hide it again once the swings start,
  //   - clear the two player flags handleAttack early-returns on but whackUntilDead never resets
  //     (blocking, climbing), and put the squirrel on the elite's own surface so the melee arc's
  //     sameLayer test cannot be what fails,
  //   - re-inject the totals before EVERY swing, and size the budget off the elite's OWN maxHp so
  //     it re-scales itself for any shard variant (worst case above: ceil(3610/902)+2 = 6).
  // The assertions are untouched: the elite still has to die through the real combat path, and
  // its death still has to raise the wardendown ev and the shipped chat line.
  const now0 = Date.now();
  for (const e of evzone.enemies) if (e !== evwarden && !e.dead) { e.dead = true; e.respawnAt = now0 + 1e9; }
  evzone.delayed.length = 0;                 // no scheduled resurface/ambush lands mid-fight
  evwarden.burrowed = false;                 // a burrowed elite is UNTARGETABLE — the zero-damage path
  evwarden.burrowCdAt = now0 + 1e9;          // …and gloomBurrow must not put it back under
  evwarden.evadeUntil = 0;
  evwarden.nextAbilityAt = now0 + 1e9;
  evwarden.hp = evwarden.maxHp;
  ev.sock.clear();
  const evBudget = Math.ceil(evwarden.maxHp / (900 + 2 * ev.p.char.level)) + 2;
  let evSlain = false;
  for (let i = 0; i < evBudget && !evSlain; i++) {
    ev.p.totals.dmgMin = 900; ev.p.totals.dmgMax = 1000; // recompute() replaces p.totals wholesale
    ev.p.blocking = false; ev.p.climbing = false;        // handleAttack early-returns on either
    ev.p.elev = heightAtWorld(evzone.dungeon, evwarden.x, evwarden.z); // melee arc's sameLayer gate
    evSlain = whackUntilDead(ev.p, evwarden, evzone, 1);
  }
  check(evSlain, 'WP-2A events: the Warden can be whacked dead for the event check');
  check(ev.sock.got('ev').some((m) => m.k === 'wardendown'), 'WP-2A events (HZ-C): a wardendown ev arrives on Warden death');
  check(ev.sock.got('chat').some((m) => /Depths Warden falls/.test(m.text)), 'WP-2A events (HZ-C): the existing kill chat line is untouched');

  // Live events: bossup fires on a boss revive, alongside the existing "stirs once more" chat line.
  const bp = await spawnPlayer('BossWatcherSquirrel', 'bosswatchpass1');
  game.placeInZone(bp.p, 'meadow');
  const meadowZone = S.zones.get('meadow');
  const warthopper = meadowZone.enemies.find((e) => e.type === 'toadking');
  warthopper.dead = true;
  warthopper.respawnAt = Date.now() - 1;
  bp.sock.clear();
  game.tick();
  check(!warthopper.dead, 'WP-2A events: the tick revived Old Warthopper (precondition for the bossup check)');
  const bossupEv = bp.sock.got('ev').find((m) => m.k === 'bossup');
  check(!!bossupEv && bossupEv.name === 'Old Warthopper', 'WP-2A events (#48): a bossup ev carrying the boss name arrives on revive');
  check(bp.sock.got('chat').some((m) => /stirs once more/.test(m.text)), 'WP-2A events (#48): the existing revive chat line is untouched');

  const protoMod = await import('../shared/proto.js');
  check(protoMod.PROTO >= 4, 'WP-2A PROTO: bumped to at least 4 for this bundle');
  const wc = await spawnPlayer('ProtoCheckSquirrel', 'protocheckpass1');
  check(wc.sock.last('welcome').proto === protoMod.PROTO, 'WP-2A PROTO: the welcome payload carries the live proto value');
}

// ---------------------------------------------------------------------------
console.log('Ranged/aoe attacks do not shoot through walls (line of sight)');
{
  const { hasLineOfSight, isFloor, tileToWorld, heightAt } = await import('../shared/dungeon.js');
  // Fetch fresh — the editor test above rebuilt 'meadow' in place (handleLinkPortal ->
  // persistZone -> S.zones.set('meadow', ...)), so the module-level `meadow` const
  // captured earlier in this file now points at a stale, orphaned zone object.
  const zone = S.zones.get('meadow');
  const d = zone.dungeon;

  // Find an open 3-tile straight line (unit-level true case) — a scan like the
  // ledge-bumper test's, just looking for consecutive floor tiles.
  let openA = null, openB = null;
  scanOpen:
  for (let ty = 1; ty < d.H - 1; ty++) {
    for (let tx = 1; tx < d.W - 4; tx++) {
      if (!isFloor(d, tx, ty)) continue;
      let clear = true;
      for (let k = 1; k <= 3; k++) if (!isFloor(d, tx + k, ty)) { clear = false; break; }
      if (clear && [1, 2, 3].some((k) => heightAt(d, tx + k, ty) !== heightAt(d, tx, ty))) clear = false;
      if (clear) { openA = tileToWorld(tx, ty); openB = tileToWorld(tx + 3, ty); break scanOpen; }
    }
  }
  check(!!openA, 'LOS: found an open straight line in the meadow');

  // Find a wall tile with floor on both sides (unit-level false case) — same
  // scanning style as the ledge-bumper test's wall/stair search.
  let wallA = null, wallB = null;
  scanWall:
  for (let ty = 1; ty < d.H - 1; ty++) {
    for (let tx = 2; tx < d.W - 2; tx++) {
      // A WALL, and specifically wall GEOMETRY: `tiles` is what hasLineOfSight reads. isFloor is
      // the movement question, and since fix/tree-collision it answers false for a tree trunk
      // too, which is a tile you cannot walk into but CAN see and shoot past, by design (a
      // non-walkable tile type keeps its floor geometry so the world still draws ground under
      // it, and projectiles fly over it exactly as they did before tile types existed). Picking
      // one of the Meadow's 54 planted trunks here asks LOS a question it deliberately answers
      // the other way, so the scan asks for the thing it means.
      if (d.tiles[ty * d.W + tx] === 1) continue;
      if (isFloor(d, tx - 1, ty) && isFloor(d, tx + 1, ty)) {
        wallA = tileToWorld(tx - 1, ty);
        wallB = tileToWorld(tx + 1, ty);
        break scanWall;
      }
    }
  }
  check(!!wallA, 'LOS: found a wall tile flanked by floor on both sides');

  // Unit-level check on hasLineOfSight itself.
  if (openA) check(hasLineOfSight(d, openA.x, openA.z, openB.x, openB.z), 'LOS: open line reports true');
  if (wallA) check(!hasLineOfSight(d, wallA.x, wallA.z, wallB.x, wallB.z), 'LOS: a wall in between reports false');

  const { p } = await spawnPlayer('SharpshootSquirrel', 'lospass99');
  game.placeInZone(p, 'meadow');
  addItem(p.char, { b: 'twigBow', r: 0, s: 1 });
  game.equipFromSlot(p, p.char.inv.findIndex((s) => s && s.b === 'twigBow'));
  check(p.char.equip.weapon?.b === 'twigBow', 'LOS: equipped the Twig Bow');

  // Scenario A: enemy in the open line → a ranged attack damages it.
  if (openA) {
    const e = makeEnemy('rat', openB.x, openB.z, 'meadow');
    e.hp = e.maxHp = 999;
    zone.enemies.push(e);
    p.x = openA.x; p.z = openA.z;
    p.elev = heightAtWorld(d, openA.x, openA.z);
    const hp0 = e.hp;
    p.lastAttackAt = 0;
    game.handleAttack(p, Math.atan2(openB.x - p.x, openB.z - p.z));
    check(e.hp < hp0, 'LOS: a ranged attack with open line of sight damages the enemy');
    e.dead = true;
  }

  // Scenario B: reposition both so a wall tile sits between them → the ranged
  // attack no longer connects, even though the enemy is well within weapon range.
  if (wallA) {
    const e = makeEnemy('rat', wallB.x, wallB.z, 'meadow');
    e.hp = e.maxHp = 999;
    zone.enemies.push(e);
    p.x = wallA.x; p.z = wallA.z;
    p.elev = heightAtWorld(d, wallA.x, wallA.z);
    const hp0 = e.hp;
    p.lastAttackAt = 0;
    game.handleAttack(p, Math.atan2(wallB.x - p.x, wallB.z - p.z));
    check(e.hp === hp0, 'LOS: a ranged attack through a wall does NOT damage the enemy');
    e.dead = true;

    // Boomerang/aoe: the visual arcs around the wall, but damage still shouldn't.
    addItem(p.char, { b: 'boomerang', r: 0, s: 1 });
    game.equipFromSlot(p, p.char.inv.findIndex((s) => s && s.b === 'boomerang'));
    const e2 = makeEnemy('rat', wallB.x, wallB.z, 'meadow');
    e2.hp = e2.maxHp = 999;
    zone.enemies.push(e2);
    const hp0b = e2.hp;
    p.lastAttackAt = 0;
    game.handleAttack(p, Math.atan2(wallB.x - p.x, wallB.z - p.z));
    check(e2.hp === hp0b, 'LOS: a boomerang/aoe swing through a wall does NOT damage the enemy');
    e2.dead = true;
  }
}

// ---------------------------------------------------------------------------
console.log('WP-2D: landing rescue — a trapped landing snaps to the nearest valid spot');
{
  const { findLandingSpot, bodyFits, hasEscape, isFloor, tileToWorld } = await import('../shared/dungeon.js');
  const drey3 = S.zones.get('drey');
  const d = drey3.dungeon;

  // A wall-interior point (non-floor tile with floor around it) is the canonical trap:
  // the body can't fit there at all — the rescue must find a nearby valid spot.
  let wallPt = null; let openPt = null;
  for (let ty = 2; ty < d.H - 2 && (!wallPt || !openPt); ty++) {
    for (let tx = 2; tx < d.W - 2 && (!wallPt || !openPt); tx++) {
      const w = tileToWorld(tx, ty);
      if (!wallPt && !isFloor(d, tx, ty) && isFloor(d, tx - 1, ty) && isFloor(d, tx + 1, ty)) wallPt = w;
      if (!openPt && isFloor(d, tx, ty) && bodyFits(d, w.x, w.z, 0) && hasEscape(d, w.x, w.z, 0)) openPt = w;
    }
  }
  check(!!wallPt && !!openPt, 'WP-2D: found a wall pocket and an open spot to test with');

  // unit: open ground needs no rescue; a wall pocket rescues to a fitting+escapable spot
  check(findLandingSpot(d, openPt.x, openPt.z, 0) === null, 'WP-2D: a clean landing needs no rescue (null)');
  const spot = findLandingSpot(d, wallPt.x, wallPt.z, 0);
  check(!!spot && bodyFits(d, spot.x, spot.z, 0) && hasEscape(d, spot.x, spot.z, 0),
    'WP-2D: a trapped landing rescues to a spot that fits AND has an exit');

  // end-to-end: the server applies the same rescue in handleFell (every landing reports)
  const L2 = await spawnPlayer('ParkourSquirrel', 'parkour99pass');
  game.placeInZone(L2.p, 'drey');
  L2.p.x = wallPt.x; L2.p.z = wallPt.z; L2.p.elev = 0;
  game.handleFell(L2.p, 2); // a small hop — no damage, but the rescue still runs
  check(bodyFits(d, L2.p.x, L2.p.z, L2.p.elev) && hasEscape(d, L2.p.x, L2.p.z, L2.p.elev),
    'WP-2D: handleFell moves a trapped squirrel to the same deterministic valid spot');
  check(L2.p.hp === L2.p.maxHp, 'WP-2D: a small rescued hop bills no fall damage');
}

// ---------------------------------------------------------------------------
console.log('W-locomotion: landing rescue lands ONE TIER DOWN on a stacked structure — never through a solid floor to the ground');
{
  const { findLandingSpot, resolveHeight, bodyFits, hasEscape, worldToTile } = await import('../shared/dungeon.js');

  // A hand-built stacked structure (the Great Drey's decks / the Elderwood's exterior tiers in
  // miniature): a VOID gap between a raised DECK (elev 4, the steady footing just below the faller)
  // to the WEST and plain GROUND (elev 0) to the EAST. A squirrel that falls into the gap must catch
  // the deck one tier down — NOT plunge through it to the ground two tiers down. The east ground is
  // deliberately CLOSER to the gap than the west deck, so the old "first fitting spot in the spiral"
  // rescue picked the ground (elev 0) — the exact through-the-floor bug.
  const W = 14, H = 14;
  const d = { W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), rooms: [], spawn: { tx: 2, ty: 2 }, exits: [], pois: {} };
  const at = (tx, ty) => ty * W + tx;
  for (const ty of [4, 5, 6]) d.tiles[at(5, ty)] = 0;              // a void column at tx=5 (the gap)
  for (const tx of [1, 2, 3, 4]) for (const ty of [3, 4, 5, 6, 7]) d.bridges[at(tx, ty)] = 4; // deck (elev 4) west of the gap, over ground
  // east of the gap (tx>=6) stays plain ground (elev 0)

  const px = 11, pz = 11, refH = 8;  // fell from a high perch (refH 8), landing in the gap at tile (5,5)
  check(!(bodyFits(d, px, pz, refH) && hasEscape(d, px, pz, refH)), 'W-loco rescue: the gap landing is a genuine trap (needs a rescue)');
  const spot = findLandingSpot(d, px, pz, refH);
  check(!!spot, 'W-loco rescue: the spiral finds a rescue spot');
  const elev = spot && resolveHeight(d, spot.x, spot.z, refH);
  check(elev === 4, `W-loco rescue: the rescue settles on the DECK one tier down (elev 4), NOT through it to the ground (elev 0) — got elev ${elev} at tile ${JSON.stringify(spot && worldToTile(spot.x, spot.z))}`);
  // prove the east ground (elev 0) really was the closer, tempting-but-wrong option the old rescue took
  const eastGround = findLandingSpot({ ...d, bridges: new Float32Array(W * H).fill(-1) }, px, pz, refH); // same map with NO deck → only ground remains
  const eastElev = eastGround && resolveHeight({ ...d, bridges: new Float32Array(W * H).fill(-1) }, eastGround.x, eastGround.z, refH);
  check(eastElev === 0, 'W-loco rescue: (control) with the deck removed the same fall lands on the ground (elev 0) — confirming the deck is what the fix now catches');

  // end-to-end through handleFell: the server must place the faller on the deck, not the ground.
  const RS = await spawnPlayer('DeckCatcher', 'parkour99pass');
  game.placeInZone(RS.p, 'drey');
  RS.p.zone = 'drey';
  const rz = S.zones.get('drey');
  const savedDungeon = rz.dungeon;
  rz.dungeon = d;                    // swap in the stacked test structure for this fall
  RS.p.x = px; RS.p.z = pz; RS.p.elev = refH;
  game.handleFell(RS.p, 4);
  check(RS.p.elev === 4, `W-loco rescue: handleFell lands the player on the deck one tier down (elev ${RS.p.elev}, expected 4) — the "scurried to steadier footing" rescue no longer drops them through a solid floor`);
  rz.dungeon = savedDungeon;         // restore the real drey untouched
}

// ---------------------------------------------------------------------------
console.log('WP-2E: two-tier town portal scrolls — dynamic temp return portal (non-depths)');
{
  const meadow = S.zones.get('meadow');
  const drey = S.zones.get('drey');

  // (a) use a Greater Return Scroll from the meadow → lands in the Drey AND a temp portal opens
  // in the Drey, owned by the user, and the user's OWN socket gets the tport add.
  const { p: G, sock: sockG } = await spawnPlayer('Portalgeist', 'gwenpass1');
  game.placeInZone(G, 'meadow');
  G.x = meadow.spawnWorld.x + 2;
  G.z = meadow.spawnWorld.z - 2;
  G.elev = heightAtWorld(meadow.dungeon, G.x, G.z);
  const originZone = G.zone, originX = G.x, originZ = G.z, originElev = G.elev;
  addItem(G.char, { b: 'returnScroll2', q: 1, s: 1 });
  const idx = G.char.inv.findIndex((s) => s && s.b === 'returnScroll2');
  G.consumableCdAt = 0;
  sockG.clear();
  game.handleUseItem(G, idx);
  check(G.zone === 'drey', 'WP-2E: the Greater Return Scroll warps the user to the Drey');
  check(!G.char.inv.some((s) => s && s.b === 'returnScroll2'), 'WP-2E: the scroll is consumed on use');
  check(sockG.got('tport').some((m) => m.add), "WP-2E: the user's own socket receives the tport add message");
  const portal = drey.portals.find((pt) => pt.temp && pt.ownerId === G.id);
  check(!!portal, 'WP-2E: the Drey now holds a temp return portal owned by the user');
  check(portal.ret.zone === originZone && portal.ret.x === originX && portal.ret.z === originZ,
    'WP-2E: the portal records the EXACT origin position (zone/x/z) recorded before travel');

  // (b) another (non-owner) player standing on the same spot does NOT get carried through it.
  const { p: Bystander } = await spawnPlayer('Bystander', 'byspass1');
  game.placeInZone(Bystander, 'drey');
  Bystander.x = portal.x; Bystander.z = portal.z; Bystander.elev = portal.elev;
  Bystander.portalLockUntil = 0;
  game.tick();
  check(Bystander.zone === 'drey' && drey.portals.includes(portal),
    'WP-2E: a non-owner standing on a temp return portal does not trigger it (owner-only)');

  // (c) the owner stepping on it returns to the EXACT recorded zone + position; the portal is
  // removed and a tport remove is broadcast.
  G.x = portal.x; G.z = portal.z; G.elev = portal.elev;
  G.portalLockUntil = 0; // bypass the 2.5s post-arrival portal lock
  sockG.clear();
  game.tick();
  check(G.zone === originZone, 'WP-2E: the owner stepping on the return portal travels back to the recorded zone');
  check(Math.abs(G.x - originX) < 0.01 && Math.abs(G.z - originZ) < 0.01 && Math.abs(G.elev - originElev) < 0.01,
    'WP-2E: the owner lands at the EXACT recorded x/z/elev (non-depths: placeInZone explicit coords)');
  check(!drey.portals.includes(portal), 'WP-2E: the portal is removed from zone.portals on use');
  check(sockG.got('tport').some((m) => m.remove === portal.id), 'WP-2E: using the portal broadcasts a tport remove');

  // (d) expiry: a temp portal past its `until` is culled on tick(), with a remove broadcast — even
  // though nobody used it.
  G.consumableCdAt = 0; // fresh cooldown so a second scroll can be used immediately
  addItem(G.char, { b: 'returnScroll2', q: 1, s: 1 });
  const idx2 = G.char.inv.findIndex((s) => s && s.b === 'returnScroll2');
  sockG.clear();
  game.handleUseItem(G, idx2);
  const portal2 = drey.portals.find((pt) => pt.temp && pt.ownerId === G.id);
  check(!!portal2, 'WP-2E expiry setup: a second scroll opens a fresh temp portal');
  portal2.until = Date.now() - 1000; // force-expire it
  sockG.clear();
  game.tick();
  check(!drey.portals.includes(portal2), 'WP-2E: an expired temp portal is culled on tick()');
  check(sockG.got('tport').some((m) => m.remove === portal2.id), 'WP-2E: expiry broadcasts a tport remove');
}

// ---------------------------------------------------------------------------
console.log('WP-2E: Greater Return Scroll from a depths landing re-resolves the SAME landing');
{
  const depths = await import('../server/depths.js');
  const { parseDepthsId: landingIdOf } = await import('../shared/dungeon.js');

  const { p: Diver, sock: sockD } = await spawnPlayer('DepthsReturner', 'depthretpass1');
  Diver.char.quests.done = ['main10'];
  game.placeInZone(Diver, 'canopy');
  // five hatches down to landing 5 — deepest becomes 5, so IF the return incorrectly routed
  // through travel()'s canopy-entrance path (the re-entry waypoint, max(1, deepest-5)) it would
  // land on landing 1 instead of 5 — the exact bug this test guards against.
  game.travel(Diver, 'depths:1');
  game.travel(Diver, 'depths:2');
  game.travel(Diver, 'depths:3');
  game.travel(Diver, 'depths:4');
  game.travel(Diver, 'depths:5');
  check(landingIdOf(Diver.zone)?.landing === 5 && Diver.char.deepest === 5,
    'WP-2E depths setup: five hatches reach landing 5 with deepest recorded as 5');
  const originZone = Diver.zone;
  addItem(Diver.char, { b: 'returnScroll2', q: 1, s: 1 });
  const idxD = Diver.char.inv.findIndex((s) => s && s.b === 'returnScroll2');
  Diver.consumableCdAt = 0;
  sockD.clear();
  game.handleUseItem(Diver, idxD);
  check(Diver.zone === 'drey', 'WP-2E depths: the scroll warps the diver home from a depths landing');
  const drey3 = S.zones.get('drey');
  const portalD = drey3.portals.find((pt) => pt.temp && pt.ownerId === Diver.id);
  check(!!portalD && portalD.ret.zone === originZone, 'WP-2E depths: the return portal records the exact depths shard id as its origin');

  Diver.x = portalD.x; Diver.z = portalD.z; Diver.elev = portalD.elev;
  Diver.portalLockUntil = 0;
  game.tick();
  check(landingIdOf(Diver.zone)?.landing === 5,
    'WP-2E depths: the return re-resolves a shard of landing 5 — the SAME landing, not the re-entry-waypoint remap (which would be landing 1)');
  check(Diver.char.deepest === 5, 'WP-2E depths: the return does not alter the persisted deepest record');
  check(!drey3.portals.includes(portalD), 'WP-2E depths: the portal is removed after the depths return');
}

// ---------------------------------------------------------------------------
console.log('WP-3D: First Hollow tutorial island — guide NPC, teaching chain, starter bauble');
{
  const { itemStats, isEquippable } = await import('../shared/items.js');
  const { equipSummary } = await import('../server/loot.js');
  const { zoneQuestMarkers, nextTutorialQuest, questReady } = quests; // ONBOARDING P1 §6/§11.3

  const { p: Nib, sock: sockN } = await spawnPlayer('NookLearner', 'nooklearnpass');
  check(Nib.zone === 'firsthollow', 'WP-3D: a fresh squirrel wakes in the (expanded) First Hollow');
  const nook = S.zones.get('firsthollow');
  check(nook.dungeon.W === 44 && nook.dungeon.H === 44, 'WP-3D: the hollow has grown to 44x44');
  check(nook.nodes.filter((n) => n.type === 'berrybush').length === 3, 'WP-3D: the forage corner has 3 berry bushes');
  check(nook.enemies.some((e) => e.type === 'dummy'), 'WP-3D: the practice dummy still spawns by the den');
  const guide = nook.npcs.find((n) => n.key === 'burrnip');
  check(!!guide && guide.def.kind === 'quest', 'WP-3D: Burrnip the guide stands in his den near spawn');
  check(Math.hypot(guide.x - Nib.x, guide.z - Nib.z) < 20, 'WP-3D: the guide is a short scamper from the spawn den');

  // TUTORIAL ONBOARDING §2.2 — THE FUNNEL'S FIRST FRAME. Burrnip shows the IN-PROGRESS marker,
  // not a gold ❗: the first beat is already in the player's hands, so there is nothing for him to
  // offer until the camera beat is ready. Zone marker count stays 0–1 for the whole chain.
  check(zoneQuestMarkers(Nib)[guide.id] === 'active', "WP-3D: Burrnip shows 'active' to a brand-new squirrel — the beat is already theirs");
  check(!!Nib.char.quests.active.tutMove, 'WP-3D: …because the chain\'s first beat was force-accepted at spawn, with no dialog at all');

  // (1) MOVEMENT — driven through the REAL handleMove, not through drillProgress, because the
  // whole claim of beat 1 is that the server derives "walked four ways" from the `m` frames it
  // already receives. Four ≥1u legs at 0°/180°/90°/270°; lastMoveAt is wound back so the speed
  // clamp (speed·dt·1.5) admits each leg, exactly as it would at a real client's cadence.
  {
    const step = (dx, dz) => {
      Nib.lastMoveAt = Date.now() - 600;
      game.handleMove(Nib, [Nib.x + dx, Nib.z + dz, 0, 1, 0, 0]);
    };
    const x0 = Nib.x, z0 = Nib.z;
    step(1.4, 0); step(-1.4, 0); step(0, 1.4); step(0, -1.4);
    check(Nib.char.quests.done.includes('tutMove'),
      'WP-3D (1): four ≥1u legs at ≥60° to each other complete the movement beat — derived from the clamped `m` displacement');
    // …and a FIFTH leg on a heading already credited must not count for anything: the goal is
    // "walked four ways", not "walked four units".
    const before = JSON.stringify(Nib.char.quests.active);
    step(1.4, 0); step(1.4, 0);
    check(JSON.stringify(Nib.char.quests.active) === before,
      'WP-3D (1): …and walking further in a heading already credited advances nothing');
    Nib.x = x0; Nib.z = z0;
  }
  check(!!Nib.char.quests.active.tutLook, 'WP-3D chain: the beat turned ITSELF in and handed straight on to the next — no walk back to the giver');

  // (2) CAMERA — the one client-reported goal, over its own message, then turned in AT Burrnip.
  Nib.x = guide.x + 1; Nib.z = guide.z; Nib.elev = guide.elev || 0;
  game.handleCoach(Nib, 'nonsense');
  check(Nib.char.quests.active.tutLook.n === 0, 'WP-3D (2): a coach frame naming a step outside the allowlist is a no-op');
  game.handleCoach(Nib, 'map');
  check(Nib.char.quests.active.tutLook.n === 0, 'WP-3D (2): …and an ALLOWLISTED step that is not the live goal is a no-op too — the fence is structural');
  // The 250ms throttle is real, and the `map` frame above just stamped it: a client spamming the
  // kind cannot become its own send amplifier. Asserted, then wound back so the walk can continue.
  game.handleCoach(Nib, 'look');
  check(Nib.char.quests.active.tutLook.n === 0, 'WP-3D (2): a second coach frame inside 250ms is dropped — the kind is throttled');
  Nib.lastCoachAt = 0;
  game.handleCoach(Nib, 'look');
  check(questReady(Nib.char, 'tutLook', Nib.char.quests.active.tutLook), 'WP-3D (2): the live step advances the camera beat');
  sockN.clear();
  check(game.turnInQuest(Nib, 'tutLook', 'oldburr') === true, 'WP-3D (2): …and it turns in at the guide by proximity (the dialog button sends where:oldburr for any quest NPC)');
  game.handleInteract(Nib, guide.id);
  let dlg = sockN.last('dialog');
  check(dlg?.offer?.id === 'tutDummy', 'WP-3D chain: his window then offers the next beat — the ONE Accept a new player is asked for mid-chain');
  check(dlg?.controls === undefined, 'WP-3D: and it carries no `controls` field — the second controls summary is retired');

  check(game.acceptQuest(Nib, 'tutDummy') === true, 'WP-3D (3a): tutDummy accepted at the guide');
  {
    const dummy = nook.enemies.find((e) => e.type === 'dummy');
    Nib.x = dummy.x - 1.5; Nib.z = dummy.z; Nib.elev = heightAtWorld(nook.dungeon, dummy.x, dummy.z) ?? Nib.elev;
    Nib.rot = Math.atan2(dummy.x - Nib.x, dummy.z - Nib.z);
    Nib.lastAttackAt = 0;
    game.handleAttack(Nib);
  }
  check(Nib.char.quests.done.includes('tutDummy'), 'WP-3D (3a): one real hit on the dummy turns the dummy beat in');
  check(!!Nib.char.quests.active.tutHunt, 'WP-3D chain: …and the mice beat is already in hand, no second Accept');

  // (3b) ATTACKING THE MICE — the real combat path, not a shortcut through onKill.
  let slain = 0;
  for (const mouse of nook.enemies.filter((e) => e.type === 'fieldmouse' && !e.dead).slice(0, 2)) {
    if (whackUntilDead(Nib, mouse, nook)) slain++;
  }
  check(slain === 2, 'WP-3D (3): two field mice bonked');
  check(Nib.char.quests.done.includes('tutHunt'), 'WP-3D (3): the kill beat turns itself in on the second mouse — no round trip');
  check(!!Nib.char.quests.active.tutGuard, 'WP-3D chain: …and the block beat is already in hand');

  // (4) BLOCK — damagePlayer's mitigated branch, which needs an enemy that actually swings; the
  // signal itself is the shipped drillGuard one, so it is driven at the quests entry point here
  // and proven end-to-end by the block drill's own coverage above.
  quests.drillProgress(Nib, 'block');
  check(Nib.char.quests.done.includes('tutGuard') && !!Nib.char.quests.active.tutWear, 'WP-3D (4): the guard beat completes and hands on to the equip beat');

  // (5) EQUIP — through the REAL equip path. tutHunt's gearTier:1 roll landed in the pack one beat
  // ago, unannounced; wearing it is the lesson, and the signal is the server's own slot resolution.
  {
    // isEquippable is the REAL predicate equipFromSlot applies (shared/items.js), so the fixture
    // and the code under test agree — picking on itemStats().slot instead matched the mice's own
    // loot drops, which have a slot but are not wearable, and made this beat flaky.
    const wearable = Nib.char.inv.findIndex((sl) => sl && isEquippable(sl));
    check(wearable !== -1, 'WP-3D (5): the hunt beat\'s gear roll is sitting in the pack, ready to be worn');
    check(game.equipFromSlot(Nib, wearable) === true, 'WP-3D (5): …and it equips');
    check(Nib.char.quests.done.includes('tutWear'), 'WP-3D (5): wearing it completes the equip beat — a signal the game had no hook for before');
  }

  // (6) JUMP — any jump, past handleJump's dead/latched/450ms/stamina gates.
  game.handleJump(Nib, 0);
  check(Nib.char.quests.done.includes('tutHop'), 'WP-3D (6): a real jump completes the hop beat');

  // (7) CLIMB — climb-only since THE TREE CALLING (plan §2.5). The server marks "reached the perch"
  // on its own mantle and credits `drill perch` the first time the player is back below it, so all
  // three halves are asserted: a ground squirrel's glide off the perch is refused and proves
  // nothing, standing on the perch is not yet the beat, and the landing back on the deck is.
  {
    const { tileToWorld } = await import('../shared/dungeon.js');
    const foot = tileToWorld(41, 13); // the deck tile at the trunk's foot (the latch card's place)
    Nib.x = foot.x; Nib.z = foot.z; Nib.elev = 1.5; Nib.stamina = Nib.maxStamina;
    Nib.rot = Math.atan2(0, -1); // face north, into the bark at (41,12), the corner that tops out
    game.handleClimb(Nib, 'on');
    check(Nib.climbing, 'WP-3D (7): the bark at the deck\'s edge latches');
    game.handleClimb(Nib, 'up');
    // fix/climbing: holding up stops at the lip; jump there is the player's own move over it.
    for (let i = 0, last = -1; i < 60 && Nib.climbing && Nib.elev !== last; i++) { last = Nib.elev; game.tick(); }
    check(Nib.climbing && Math.abs((Nib.elev || 0) - 3.9) < 1e-6, `WP-3D (7): holding up climbs to the perch's lip and stops there (elev ${Nib.elev})`);
    game.handleClimb(Nib, 'jump');
    for (let i = 0; i < 20 && Nib.climbing; i++) game.tick();
    check(!Nib.climbing && (Nib.elev || 0) >= 4, `WP-3D (7): jump at the lip pulls up onto the perch (elev ${Nib.elev})`);
    check(!Nib.char.quests.done.includes('tutClimb'), 'WP-3D (7): standing on the perch is not the beat yet: it is proven on the way back down');
    Nib.lastJumpAt = 0; Nib.stamina = Nib.maxStamina;
    game.handleJump(Nib, 0);
    game.handleGlide(Nib, 1, 4.5);
    check(!Nib.gliding, 'WP-3D (7): a fresh character is a GROUND squirrel: the glide off the perch is refused (the tree calling owns the glide)');
    const deck = tileToWorld(41, 13);
    Nib.x = deck.x; Nib.z = deck.z;
    game.handleFell(Nib, 3, 1.5);
    game.tick();
    check(Nib.char.quests.done.includes('tutClimb') && (Nib.elev || 0) < 4,
      `WP-3D (7): the hop back down to the deck (elev ${Nib.elev}) completes the climb beat, on the server's own mantle flag and landing`);
    Nib.elev = guide.elev || 0;
  }

  // (8) EMOTE — parsed out of the slash command, because there is no {t:'emote'} on the wire.
  Nib.x = guide.x + 1; Nib.z = guide.z; Nib.elev = guide.elev || 0;
  game.handleChatCommand(Nib, '/wave');
  check(Nib.char.quests.done.includes('tutWave'), 'WP-3D (8): a /wave completes the manners beat — the signal is parsed out of the chat command');

  // (9) FORAGE — real bushes, and the beat now counts the PICKING rather than the pack.
  check(!!Nib.char.quests.active.tutForage, 'WP-3D (9): the forage beat is in hand');
  check(!questReady(Nib.char, 'tutForage', Nib.char.quests.active.tutForage),
    'WP-3D (9): …and is NOT already satisfied by berries the passive sweep dropped in the pack (the sinceAccept fix)');
  const berries0 = countOf(Nib.char, 'redBerry');
  let picked = 0;
  for (const bush of nook.nodes.filter((n) => n.type === 'berrybush')) {
    Nib.x = bush.x + 1; Nib.z = bush.z; Nib.elev = bush.elev || 0;
    const held = countOf(Nib.char, 'redBerry');
    game.handleInteract(Nib, bush.id);
    picked += countOf(Nib.char, 'redBerry') - held;
    if (Nib.char.quests.done.includes('tutForage')) break;
  }
  check(Nib.char.quests.done.includes('tutForage'), 'WP-3D (9): picking berries at the real bushes completes the beat');
  // ONBOARDING P2 §1 — THIS ASSERTION IS DELIBERATELY INVERTED, and the inversion IS the feature.
  // It used to read `profs.xp.forage === 0`, because a nook squirrel COULD NOT hold Foraging
  // (trainers live in the Drey) and gatherNode's `tutorialWaived` escape hatch existed purely to
  // make the beat completable at all — so any XP here would have been XP earned without the trade.
  // The chain now GRANTS Foraging on its FIRST beat (quests.js's `prof` reward key, moved from the
  // retired tutGreet to tutMove), so by the time this beat starts the squirrel holds the real
  // profession and the XP is simply earned, like anybody else's. The exploit the old line guarded
  // is untouched: gatherNode still waives its gate ONLY for a character mid-tutForage or under
  // level 4, so a prof-less griefer still cannot camp the nook.
  check(Nib.char.profs.xp.forage > 0, 'WP-3D (9): gathering grants real Foraging XP — the squirrel HAS the profession now (ONBOARDING P2 starter grant)');
  check(Nib.char.profs.picked.includes('forage'), 'WP-3D (9): …granted on the first beat, which is what makes the foraging beat work on its own merits rather than on a waiver');
  // THE PLAYER KEEPS WHAT THEY PICKED (quests.js `keepGoods`). This assertion used to read
  // `berries0 + picked - 2` and it is inverted here on purpose: this beat is turned in by NOBODY,
  // on the spot, in the bushes, so there is no one to hand the berries to. Taking them broke the
  // NEXT beat's copy ("keep one for when you're hurt") and emptied the pack of the only thing the
  // player had to sell. Nothing else moved — same goal, same count, same two picks, same words.
  check(countOf(Nib.char, 'redBerry') === berries0 + picked,
    `WP-3D (9): the auto turn-in consumed NOTHING — the player keeps both berries (held ${countOf(Nib.char, 'redBerry')}, started ${berries0}, picked ${picked})`);
  check(picked >= 2, `WP-3D (9): …and picked at least the two the beat asked for (${picked})`);

  // (10) TRADE — a SHOP interaction at Tansy, because player-to-player trade cannot be a tutorial
  // (it needs a second player, and guests are refused both directions). Selling is the beat that
  // makes acorns visibly move, and its reward is what unbolts the door.
  {
    const tansy = nook.npcs.find((n) => n.key === 'tansy');
    check(!!tansy && tansy.def.kind === 'shop', 'WP-3D (10): Tansy the Hollow Peddler keeps a shop on the return leg');
    // THE GOLD ? OVER HER HEAD, and the pin that used to say the opposite.
    //
    // It read "…and carries no quest marker — a shop never competes with the guide for the glyph",
    // which was true of the machinery (every marker rung is keyed on a quest GIVER, and Tansy gives
    // nothing) and wrong about the player. The owner found it playing the prologue: "Tansy is
    // missing a golden question mark above her head for the quest turn in." He is carrying "Sell
    // Tansy a berry", he has walked 25 tiles to her barrow, and the one surface that says "this
    // finishes here" was blank over her while a GREY ? sat over Burrnip, back the way he came.
    //
    // The old rule survives where it was actually about something: a vendor no active beat names
    // still carries nothing (asserted after the sell below), and a shopkeeper who holds a chain or
    // a chapter still shows THAT glyph first, because the `at` rung is guarded by `!st` like every
    // other one. What changed is that a beat may now say WHERE it happens, and the glyph follows
    // the words rather than the giver.
    check(zoneQuestMarkers(Nib)[tansy.id] === 'ready',
      'WP-3D (10): …and wears the gold ? while the trade beat is in the pack, because that beat names her as where it happens (`at`)');
    // THE FINDING THIS PIN WAS BORN FROM, now the pin on its fix. It used to read: tutTrade says
    // "Sell Tansy a berry, keep one for when you're hurt", but tutForage's turn-in CONSUMED two
    // and a nook bush yields 1–2 — so a player who picked exactly 1 + 1 reached her barrow with
    // nothing to sell and had to walk back to a bush before the last beat could even start. The
    // fix is `keepGoods` on tutForage (quests.js): the picking IS the lesson, so the berries are
    // never taken. The assertion is now the STRONG one — she is reached holding a berry in the
    // COMMON case, with no recovery branch, because there is no longer a case that needs one.
    check(countOf(Nib.char, 'redBerry') >= 1,
      `WP-3D (10): the player walks up to Tansy still holding a berry (${countOf(Nib.char, 'redBerry')}) — the forage beat never took them`);
    check(countOf(Nib.char, 'redBerry') >= 2,
      'WP-3D (10): …and holds at least two, so "sell one, keep one for when you\'re hurt" is literally true');
    // The geometry that used to bound the detour is still pinned: it is what keeps a player who
    // EATS a berry (the nook's only heal, and the beat before this one is a fight) a few paces
    // from a fresh one rather than a zone away.
    for (const bush of nook.nodes.filter((n) => n.type === 'berrybush')) {
      check(Math.hypot(bush.x - tansy.x, bush.z - tansy.z) <= 4 * 2 + 1e-6,
        'WP-3D (10): every berry bush is within 4 tiles of Tansy — a berry eaten in the fight is a few paces from a fresh one');
    }
    Nib.x = tansy.x + 1; Nib.z = tansy.z; Nib.elev = tansy.elev || 0;
    const sellable = Nib.char.inv.findIndex((sl) => sl && sl.b === 'redBerry');
    check(sellable !== -1, 'WP-3D (10): the player reaches her barrow holding a berry to sell');
    check(!Nib.char.tutorialDone, 'WP-3D (10): the door is still bolted with nine of ten beats done');
    game.handleSell(Nib, sellable);
    check(Nib.char.quests.done.includes('tutTrade'), 'WP-3D (10): selling at her counter completes the trade beat');
    check(!Nib.char.tutorialDone && !!Nib.char.quests.active.tutChest, 'round 3 (11): the trade hands on to the chest beat, and the door is still bolted');
    const chest = nook.chests.find((c) => c.active);
    Nib.x = chest.x + 1; Nib.z = chest.z; Nib.elev = chest.elev || 0;
    game.openChest(Nib, chest.id);
    check(Nib.char.quests.done.includes('tutChest') && !!Nib.char.quests.active.tutStash, 'round 3 (11): opening the nook chest completes the chest beat, on the server\'s own open');
    check(nook.chests.find((c) => c.id === chest.id).respawnAt - Date.now() <= 20000 + 50, 'round 3 (11): …and the nook\'s chest refills in 20 s, so the next new player finds it full');
    const door = nook.npcs.find((n) => n.key === 'hollowdoor');
    check(!!door, 'round 3 (12): a Hollow door (the knothole) stands in the nook');
    Nib.x = door.x + 1; Nib.z = door.z; Nib.elev = door.elev || 0;
    const tuck = Nib.char.inv.findIndex(Boolean);
    game.handleStash(Nib, 'dep', tuck);
    check(Nib.char.quests.done.includes('tutStash'), 'round 3 (12): a real deposit at the knothole completes the Hollow beat');
    check(Nib.char.tutorialDone === true, 'WP-3D (12): …and the last beat\'s reward rail latches the flag that unbolts the exit');
    check(zoneQuestMarkers(Nib)[tansy.id] === undefined,
      'WP-3D (10): …and the glyph over her head goes out with the beat — a vendor no active quest names carries nothing, as before');
  }


  check(!!Nib.char.quests.active.tutBoard && nextTutorialQuest(Nib.char) === null, 'WP-3D: the last quest is in hand, and there is no more to offer');
  // Burrnip used to hand chapter 1 out here (the P1 §6 send-off). He gives no job now (test/questschool.mjs A REAL JOB).
  Nib.x = guide.x + 1; Nib.z = guide.z; Nib.elev = guide.elev || 0; // back from Tansy's barrow to the den
  check(Nib.char.chapter === 0, 'the graduate has no chapter yet');
  sockN.clear();
  game.handleInteract(Nib, guide.id);
  check(sockN.last('dialog') && !sockN.last('dialog').offer, 'the guide offers no job');
  check(game.acceptQuest(Nib, 'meadow1') === false && !Nib.char.quests.active.meadow1, '…and chapter 1 cannot be taken from the Hollow');
  Nib.char.quests.active.meadow1 = { n: 0 };

  // ---------------------------------------------------------------------------
  // ONBOARDING P1 §11.3 — THE SECURITY REGRESSION THE PLAN DEMANDS.
  //
  // §6 widens the INVITATION side only. `acceptQuest` was always permissive about chapters (it
  // gates on ORDER, not on place); `turnInQuest` is deliberately NOT (`if (isMain && where !==
  // 'oldburr') return false`). That asymmetry is the whole reason the send-off is safe: the story
  // anchor does not move, only the invitation does. So the thing that must stay true — and be
  // PINNED rather than assumed — is that a modified client still cannot turn a chapter in
  // anywhere but Old Burr, including at the very NPC that just handed it out.
  //
  // The player is standing at Burrnip with chapter 1 active and its goal FORCED complete: the
  // strongest possible position for a forged turn-in. Every hostile `where` is tried.
  // ---------------------------------------------------------------------------
  {
    const st = Nib.char.quests.active.meadow1;
    st.n = 99; // forge the goal complete, so ONLY the location gate can refuse these
    const chapter0 = Nib.char.chapter;
    check(questReady(Nib.char, 'meadow1', st) === true, 'ONBOARDING P1 §11.3 (setup): the chapter reads goal-complete, so nothing but the place-gate can refuse it');
    // Standing AT Burrnip — proven by the tutorial beats above, which turned in right here.
    check(game.turnInQuest(Nib, 'meadow1', 'burrnip') === false, 'ONBOARDING P1 §11.3: a chapter CANNOT be turned in at Burrnip, even though he is the one who handed it out');
    check(game.turnInQuest(Nib, 'meadow1', 'board') === false, 'ONBOARDING P1 §11.3: …nor at the noticeboard');
    check(game.turnInQuest(Nib, 'meadow1', 'sprig') === false, 'ONBOARDING P1 §11.3: …nor at any other NPC a forged `where` could name');
    // The forgery that matters most: CLAIM `where: 'oldburr'` while standing nowhere near him.
    // This passes the `where` string check and must still die on the authoritative proximity check.
    check(game.turnInQuest(Nib, 'meadow1', 'oldburr') === false, 'ONBOARDING P1 §11.3: …and claiming to BE at Old Burr while standing at Burrnip is refused by proximity, not by the string');
    check(!!Nib.char.quests.active.meadow1, 'ONBOARDING P1 §11.3: the chapter is still active — no forged turn-in consumed it');
    check(Nib.char.chapter === chapter0, 'ONBOARDING P1 §11.3: and char.chapter never advanced — the story anchor held');
    st.n = 0;                          // undo the forgery, so the rest of the suite sees an honest record
    game.abandonQuest(Nib, 'meadow1'); // hand the chapter back, so later assertions run against a clean graduate
  }

  const { addItem: mintItem } = await import('../server/loot.js');
  mintItem(Nib.char, { b: 'bauble', s: 4242 });
  const baubleIdx = Nib.char.inv.findIndex((sl) => sl && sl.b === 'bauble');
  check(baubleIdx !== -1, 'WP-3D: the Lucky Bauble lands in the pack');
  const bauble = Nib.char.inv[baubleIdx];
  check(Number.isInteger(bauble.s) && bauble.s >= 0, 'WP-3D: the bauble carries a random seed (drives its 10-color palette)');
  const bs = itemStats(bauble);
  check(!!bs && bs.slot === 'charm' && Array.isArray(bs.affixes) && bs.affixes.length === 0,
    'WP-3D: itemStats(bauble) is a sane affixless charm (no throw, no stats)');
  check(game.equipFromSlot(Nib, baubleIdx) === true, 'WP-3D: the bauble equips from the pack');
  check(Nib.char.equip.charm?.b === 'bauble', 'WP-3D: the bauble sits in the charm slot');
  const eqSum = equipSummary(Nib.char);
  check(Array.isArray(eqSum.c) && eqSum.c[0] === 'bauble' && eqSum.c[2] === bauble.s,
    'WP-3D: equipSummary ships [base, rarity, seed] so every client renders the same bauble color');

  // HZ-4: an equipped bauble survives a save/load round-trip through sanitizeChar
  const roundTrip = persistence.sanitizeChar(JSON.parse(JSON.stringify(Nib.char)));
  check(roundTrip.equip.charm && roundTrip.equip.charm.b === 'bauble' && roundTrip.equip.charm.s === bauble.s,
    'WP-3D (HZ-4): sanitizeChar preserves an equipped bauble (base + seed) across save/load');
}

// ---------------------------------------------------------------------------
console.log('WP-7: First Hollow safe bubble — no aggro at/around the spawn den');
{
  const { tickEnemies } = await import('../server/enemies.js');
  const { inSafeBubble, tileToWorld, safeBubbleWorldR } = await import('../shared/dungeon.js');

  // (1) placement + respawn: no mouse ever scatters/respawns inside the bubble, across seeds —
  // yet the field is still stocked outside it, and the practice dummy still stands by the den.
  for (const seed of [12345, 999, 2026, 7, 42]) {
    const z = buildOneZone('firsthollow', seed);
    const mice = z.enemies.filter((e) => e.type === 'fieldmouse');
    check(mice.length >= 1, `WP-7: the hollow still has field mice to hunt (seed ${seed})`);
    check(mice.every((m) => !inSafeBubble(z.dungeon, z.def, m.x, m.z)),
      `WP-7: no field mouse scatters inside the safe bubble (seed ${seed})`);
    check(z.enemies.some((e) => e.type === 'dummy'),
      `WP-7: the practice dummy still stands by the den — bubble doesn't remove it (seed ${seed})`);
    // roaming respawns (roamSpot) must also dodge the bubble
    const m0 = mice[0];
    let respawnedInside = false;
    for (let i = 0; i < 300; i++) {
      const spot = z.roamSpot(m0);
      if (inSafeBubble(z.dungeon, z.def, spot.x, spot.z)) { respawnedInside = true; break; }
    }
    check(!respawnedInside, `WP-7: 300 roaming respawns never land inside the bubble (seed ${seed})`);
  }
  // the dummy sits INSIDE the bubble by design — that's fine, it's not an aggro enemy
  {
    const zc = buildOneZone('firsthollow', 12345);
    const dummy = zc.enemies.find((e) => e.type === 'dummy');
    check(dummy && inSafeBubble(zc.dungeon, zc.def, dummy.x, dummy.z),
      'WP-7: the practice dummy lives inside the bubble (harmless — aggro 0, never targets)');
  }
  check(safeBubbleWorldR(ZONE_DEFS.firsthollow) === 20, 'WP-7: the First Hollow bubble is 10 tiles (20 world units)');
  check(!ZONE_DEFS.drey.safeBubbleR && !ZONE_DEFS.glade.safeBubbleR && !ZONE_DEFS.meadow.safeBubbleR,
    'WP-7: the bubble is opt-in — other zones (incl. safe drey/glade) carry no safeBubbleR');

  // Live-zone behavior tests, driven against the real AI tick.
  const hz = S.zones.get('firsthollow');
  const sp = tileToWorld(hz.dungeon.spawn.tx, hz.dungeon.spawn.ty);
  const groundY = heightAtWorld(hz.dungeon, sp.x, sp.z);
  const { p: Bub } = await spawnPlayer('Bubbles', 'bubblepass'); // a fresh squirrel wakes in the hollow
  Bub.x = sp.x; Bub.z = sp.z; Bub.elev = groundY; Bub.dead = false; Bub.hp = Bub.maxHp;
  const synthetic = [];

  // (2) acquisition: a mouse standing right next to a squirrel who is inside the bubble never bites.
  const adj = makeEnemy('fieldmouse', sp.x + 1, sp.z, 'firsthollow');
  adj.targetId = 0; hz.enemies.push(adj); synthetic.push(adj);
  tickEnemies(hz, Date.now(), 0.05);
  check(adj.targetId === 0, 'WP-7: a mouse adjacent to a squirrel INSIDE the bubble never acquires it');

  // (3) leash: a mouse actively chasing (targetId set) drops aggro the instant its quarry crosses
  // into the bubble, and turns back for its post rather than camping the edge.
  const chaser = makeEnemy('fieldmouse', sp.x + 4, sp.z, 'firsthollow'); // ~2 tiles from Bub → inside its leash range
  chaser.homeX = sp.x + 30; chaser.homeZ = sp.z; // its post is out east in the field
  chaser.targetId = Bub.id; hz.enemies.push(chaser); synthetic.push(chaser);
  tickEnemies(hz, Date.now(), 0.05);
  check(chaser.targetId === 0, 'WP-7: a chasing mouse drops aggro the moment its quarry ducks into the bubble');
  check(chaser.wanderX === chaser.homeX && chaser.wanderZ === chaser.homeZ,
    'WP-7: the leashed mouse turns straight back for its post (no edge-camping)');

  // (4) the reported symptom: a squirrel IDLING at spawn for a long stretch, with a mouse loose
  // right at the bubble's edge, must take zero damage — it can wander into the bubble body and
  // still never lock on, because acquisition is gated on the PLAYER being inside.
  const edge = makeEnemy('fieldmouse', sp.x + 21, sp.z, 'firsthollow'); // just outside the 20-unit rim
  edge.homeX = sp.x + 21; edge.homeZ = sp.z; edge.targetId = 0;
  hz.enemies.push(edge); synthetic.push(edge);
  Bub.x = sp.x; Bub.z = sp.z; Bub.elev = groundY; Bub.hp = Bub.maxHp; Bub.dead = false;
  const base = Date.now();
  let everTargeted = false;
  for (let i = 0; i < 300; i++) { // ~simulated idle; wander re-rolls happen along the way
    tickEnemies(hz, base + i * 100, 0.1);
    if (edge.targetId === Bub.id) { everTargeted = true; break; }
  }
  check(!everTargeted, 'WP-7 (symptom): a mouse at the bubble edge never locks onto an idle spawn-camper');
  check(Bub.hp === Bub.maxHp, 'WP-7 (symptom): idling at spawn for a long stretch takes ZERO damage');

  // (5) end-to-end completability: the hunt quest is still winnable — every real mouse lives
  // OUTSIDE the bubble, reachable and killable (the WP-3D chain test above already bonks two).
  const realMice = hz.enemies.filter((e) => e.type === 'fieldmouse' && !synthetic.includes(e) && !e.dead);
  check(realMice.length >= 2 && realMice.every((m) => !inSafeBubble(hz.dungeon, hz.def, m.x, m.z)),
    'WP-7: tutHunt stays completable — 2+ field mice live reachable OUTSIDE the bubble');

  // (6) ONBOARDING P2 — THE DRIFT. Check (5) above used to fail at random, perhaps one suite run
  // in twenty, and this is why: the bubble was enforced on the two PLACEMENT paths (the scatter
  // loop and roamSpot) but NOT on idle wander, which re-rolls a point up to 4 units off a mob's
  // post every few seconds. A mouse that scattered legally at 20.1 units could therefore walk to
  // 16 and stand in the tutorial den — a real defect, not just a flaky assertion, since the whole
  // promise of the nook is that nothing is loose in it. server/enemies.js now rejection-samples
  // the wander point against the bubble; this is the proof, run long enough that a 2–6 s re-roll
  // fires hundreds of times, and sampled EVERY tick rather than only at the end (the old check
  // could pass simply by catching a drifter on its way back out).
  //
  // The condition has to be CONSTRUCTED, not hoped for: it only bites a mob whose post is within
  // the 4-unit roam of the rim, and whether the scatter loop puts one there is exactly the seed
  // luck that made the failure rare. So this posts a mouse half a unit outside the rim — the
  // worst legal placement — and runs it. Pre-fix that mouse is inside the den within seconds.
  {
    // The post has to be a tile a mouse can actually stand on and walk off, or "it never entered
    // the bubble" would be true because it never moved. Pick the walkable floor tile closest to
    // half a unit outside the rim.
    let post = null, postErr = Infinity;
    for (let ty = 0; ty < hz.dungeon.H; ty++) {
      for (let tx = 0; tx < hz.dungeon.W; tx++) {
        if (hz.dungeon.tiles[ty * hz.dungeon.W + tx] !== 1) continue;
        const w = tileToWorld(tx, ty);
        const dd = Math.hypot(w.x - sp.x, w.z - sp.z);
        if (dd <= 20) continue;                          // must start legally outside
        if (Math.abs(dd - 20.5) < postErr) { postErr = Math.abs(dd - 20.5); post = w; }
      }
    }
    const rim = makeEnemy('fieldmouse', post.x, post.z, 'firsthollow');
    rim.elev = heightAtWorld(hz.dungeon, post.x, post.z);
    rim.homeX = post.x; rim.homeZ = post.z; rim.targetId = 0;
    hz.enemies.push(rim); synthetic.push(rim);
    check(!inSafeBubble(hz.dungeon, hz.def, rim.x, rim.z),
      'WP-7 (drift) setup: the rim mouse starts legally OUTSIDE the bubble (0.5u past it)');
    const t0 = Date.now();
    let breaches = 0, deepest = 0, roamed = 0;
    for (let i = 0; i < 2000; i++) { // ~200 s: a 2–6 s wander re-roll fires ~50 times
      tickEnemies(hz, t0 + i * 100, 0.1);
      const d = Math.hypot(rim.x - sp.x, rim.z - sp.z);
      if (inSafeBubble(hz.dungeon, hz.def, rim.x, rim.z)) { breaches++; deepest = Math.max(deepest, 20 - d); }
      roamed = Math.max(roamed, Math.hypot(rim.x - rim.homeX, rim.z - rim.homeZ));
    }
    check(breaches === 0,
      `WP-7 (drift): a mouse posted 0.5u outside the rim never once steps inside the bubble over 2000 ticks${breaches ? ` (${breaches} breaches, ${deepest.toFixed(1)}u deep)` : ''}`);
    // …and the fix did not simply freeze it: a mob that never wanders would pass the line above
    // for the wrong reason. The rejection constrains WHERE it roams, not WHETHER it roams.
    check(roamed > 0.5, `WP-7 (drift): the rim mouse still roams its post (max ${roamed.toFixed(1)}u from home)`);
  }

  // tidy up: don't leave synthetic mice loitering for later firsthollow tests
  hz.enemies = hz.enemies.filter((e) => !synthetic.includes(e));
}

// ---------------------------------------------------------------------------
console.log('WP-4B: The Rotheart — zone, archetypes, boss, exits, chests');
{
  const rh = S.zones.get('rotheart');
  check(!!rh && rh.def.level[0] === 21 && rh.def.level[1] === 27, 'The Rotheart is built (L21-27)');
  check(rh.enemies.some((e) => e.type === 'hollowed') && rh.enemies.some((e) => e.type === 'blightspawn'),
    'hollowed + blightspawn prowl the Rotheart');
  check(rh.enemies.some((e) => e.type === 'heartofhollowing'), 'Heart of the Hollowing waits at the bottom');
  check(rh.chests.length === 3 && rh.chests[0].tier === 5, 'tier-5 chests seed the Rotheart');
  check(S.zones.get('hollowdeep').dungeon.exits.some((e) => e.to === 'rotheart'), 'the descent opens from the Hollow Deep');
  check(rh.dungeon.exits.some((e) => e.to === 'hollowdeep'), 'the Rotheart has a return exit to the Hollow Deep');
}

// ---------------------------------------------------------------------------
console.log('WP-4B: Blight-spawn splits into blightling adds on death (through real handlers)');
{
  const { p: Splitter } = await spawnPlayer('Splitter');
  const rz = S.zones.get('rotheart');
  const bs = rz.enemies.find((e) => e.type === 'blightspawn' && !e.dead);
  check(!!bs, "WP-4B: a live blightspawn is present in the Rotheart's population");
  if (bs) {
    teleport(Splitter, 'rotheart', bs.x - 1.5, bs.z);
    const beforeCount = rz.enemies.filter((e) => e.type === 'blightling').length;
    check(whackUntilDead(Splitter, bs, rz, 400), 'WP-4B: a blightspawn can be slain (through handleAttack)');
    const gained = rz.enemies.filter((e) => e.type === 'blightling').length - beforeCount;
    check(gained >= 1 && gained <= 2, `WP-4B: killing a blightspawn spawns 1-2 blightling adds (got ${gained})`);
    // the split product itself has no split logic — killing IT spawns no further blightling.
    const child = rz.enemies.find((e) => e.type === 'blightling' && !e.dead);
    check(!!child, 'WP-4B: a live blightling is present after the split');
    if (child) {
      // Track by id, not count — a dead temporary enemy gets spliced out of zone.enemies on
      // the next tick (the same path rotgrub/spiderling summons already use), so a bare
      // length comparison would conflate "the killed child was removed" with "it split".
      const idsBefore = new Set(rz.enemies.filter((e) => e.type === 'blightling').map((e) => e.id));
      teleport(Splitter, 'rotheart', child.x - 1.5, child.z);
      Splitter.hp = Splitter.maxHp; Splitter.dead = false;
      check(whackUntilDead(Splitter, child, rz, 400), 'WP-4B: a blightling can itself be slain');
      const newIds = rz.enemies.filter((e) => e.type === 'blightling' && !idsBefore.has(e.id));
      check(newIds.length === 0, 'WP-4B: a blightling does not itself split (capped at one generation)');
    }
  }
}

// ---------------------------------------------------------------------------
console.log('WP-4C: The Sunless Root — zone, archetypes, boss, exits, chests');
{
  const sr = S.zones.get('sunlessroot');
  check(!!sr && sr.def.level[0] === 27 && sr.def.level[1] === 33, 'The Sunless Root is built (L27-33)');
  check(sr.enemies.some((e) => e.type === 'gravecap') && sr.enemies.some((e) => e.type === 'rootwyrm'),
    'gravecap + rootwyrm prowl the Sunless Root');
  check(sr.enemies.some((e) => e.type === 'heartrot'), 'The Heartrot waits at the bottom');
  check(sr.chests.length === 3 && sr.chests[0].tier === 6, 'tier-6 chests seed the Sunless Root');
  const rh = S.zones.get('rotheart');
  check(rh.dungeon.exits.some((e) => e.to === 'sunlessroot'), 'the descent onward opens from the Rotheart');
  check(sr.dungeon.exits.some((e) => e.to === 'rotheart'), 'the Sunless Root has a return exit to the Rotheart');
}

// ---------------------------------------------------------------------------
console.log('WP-4C: Gravecap telegraph-then-AoE (through real handlers)');
{
  const { p: Caster } = await spawnPlayer('CasterVictim');
  const sr = S.zones.get('sunlessroot');
  const gc = sr.enemies.find((e) => e.type === 'gravecap' && !e.dead);
  check(!!gc, "WP-4C: a gravecap is present in the Sunless Root's population");
  if (gc) {
    // Past casting range (15 units: beyond CAST_RANGE=10, inside the aggro leash) — it
    // closes distance like a normal mob instead of instantly casting.
    teleport(Caster, 'sunlessroot', gc.x + 15, gc.z);
    Caster.hp = Caster.maxHp; Caster.dead = false;
    gc.targetId = Caster.id; gc.casting = false; gc.nextCastAt = 0; gc.dead = false; gc.hp = gc.maxHp;
    const gcXBefore = gc.x;
    game.tick();
    check(gc.casting === false, 'WP-4C: a gravecap past casting range does not instantly cast');
    check(gc.x !== gcXBefore, 'WP-4C: out of cast range it closes distance like a normal mob');

    // In range: telegraph, then dodge off the telegraphed spot — no damage lands.
    teleport(Caster, 'sunlessroot', gc.x + 6, gc.z);
    Caster.hp = Caster.maxHp;
    gc.targetId = Caster.id; gc.casting = false; gc.nextCastAt = 0;
    game.tick();
    check(gc.casting === true, 'WP-4C: a gravecap in range holds position and begins a telegraphed cast');
    check(Caster.hp === Caster.maxHp, 'WP-4C: no damage lands during the telegraph window');
    teleport(Caster, 'sunlessroot', gc.x + 40, gc.z + 40); // well clear of the telegraphed spot
    for (const d of sr.delayed) d.at = Date.now() - 1;
    game.tick();
    check(gc.casting === false, 'WP-4C: the cast resolves after its telegraph delay');
    check(Caster.hp === Caster.maxHp, 'WP-4C: moving off the telegraphed spot avoids the AoE hit');

    // In range: telegraph, then stand still — the AoE actually lands.
    teleport(Caster, 'sunlessroot', gc.x + 6, gc.z);
    Caster.hp = Caster.maxHp;
    gc.targetId = Caster.id; gc.casting = false; gc.nextCastAt = 0;
    game.tick();
    check(gc.casting === true, 'WP-4C: a second telegraphed cast begins');
    for (const d of sr.delayed) d.at = Date.now() - 1;
    game.tick();
    check(Caster.hp < Caster.maxHp, 'WP-4C: standing in the telegraphed spot takes the AoE hit');
  }
}

// ---------------------------------------------------------------------------
console.log('WP-4C: Depths-entry relocation — gate + level-label consistency (HZ-4-D)');
{
  const canopyD = S.zones.get('canopy').dungeon;
  check(!canopyD.exits.some((e) => e.to === 'depths:1'), 'WP-4C: the Canopy no longer exits to the Endless Depths');
  const srDungeon = S.zones.get('sunlessroot').dungeon;
  check(srDungeon.exits.some((e) => e.to === 'depths:1'), 'WP-4C: the Sunless Root now holds the Endless Depths entry');
  const d1def = zoneDefOf('depths:1');
  check(d1def.level[0] === 34 && d1def.level[1] === 36,
    'WP-4C: landing 1 reads L34-36 — the new frontier (L33) + 1, matching the moved zoneDefOf offset');
  // HZ-4-D: the offset move and the gate-quest swap (main7 → main10) had to land in the SAME
  // commit — finishing only the OLD gate quest must not unlock the Depths anymore.
  const { p: OldGate } = await spawnPlayer('OldGateSquirrel', 'oldgatepass');
  game.placeInZone(OldGate, 'canopy');
  OldGate.char.quests.done = ['main7'];
  game.travel(OldGate, 'depths:1');
  check(OldGate.zone === 'canopy', 'WP-4C: finishing only the old main7 gate no longer unlocks the Depths');
  OldGate.char.quests.done = ['main10'];
  game.travel(OldGate, 'depths:1');
  check(OldGate.zone.startsWith('depths:'), "WP-4C: finishing main10 (this WP's finale chapter) unlocks the Depths");
}

// ---------------------------------------------------------------------------
console.log('WP-4D: Ch11 "The Rotheart" + Ch12 "The Heartrot" — main-quest content + the unlocks contract');
{
  const { p: Burr9 } = await spawnPlayer('Burr9Squirrel', 'burr9pass');
  // Simulate a character who has just finished Ch10 "Into the Deep" (main8) —
  // the real state the main line reaches before this WP's two chapters.
  Burr9.char.chapter = 10;
  Burr9.char.quests.done = ['meadow1', 'meadow2', 'main1', 'main2', 'main3', 'main4', 'main5', 'main6', 'main7', 'main8'];

  check(quests.acceptQuest(Burr9, 'main9') === true, 'WP-4D: Ch11 "The Rotheart" is offered right after Ch10 completes');
  check(!!Burr9.char.quests.active.main9, 'WP-4D: main9 is now active');

  // Progress via the REAL onKill path: real 'hollowed' enemies (the Rotheart's own
  // population, not synthetic objects), killed through game.handleAttack ->
  // damageEnemy -> onEnemyDeath -> quests.onKill (game.js:258-271) — not a direct
  // quests.onKill(...) call.
  const rz9 = S.zones.get('rotheart');
  const hollowedPool = rz9.enemies.filter((e) => e.type === 'hollowed' && !e.dead);
  if (hollowedPool.length < 12) {
    // backfill from a known-valid populated tile so height/layer stays correct
    const anchor = hollowedPool[0] || rz9.enemies.find((e) => e.type === 'hollowed');
    while (hollowedPool.length < 12) {
      const extra = makeEnemy('hollowed', anchor.x, anchor.z, 'rotheart');
      rz9.enemies.push(extra);
      hollowedPool.push(extra);
    }
  }
  for (let i = 0; i < 12; i++) {
    const h = hollowedPool[i];
    h.hp = 5; h.maxHp = 5; // keep the test fast — TTK balance is WP-4B's job, not this one's
    teleport(Burr9, 'rotheart', h.x - 1.5, h.z);
    Burr9.hp = Burr9.maxHp; Burr9.dead = false;
    check(whackUntilDead(Burr9, h, rz9, 30), `WP-4D: hollowed kill ${i + 1}/12 lands through the real attack/kill/quest-progress pipeline`);
  }
  check(quests.questReady(Burr9.char, 'main9', Burr9.char.quests.active.main9), "WP-4D: main9's 12-hollowed goal is complete");

  const oakheart9 = S.zones.get('oakheart');
  const burr9npc = oakheart9.npcs.find((n) => n.key === 'oldburr');
  teleport(Burr9, 'oakheart', burr9npc.x + 1, burr9npc.z);
  check(quests.turnInQuest(Burr9, 'main9', 'oldburr') === true, 'WP-4D: main9 turned in at Old Burr');
  check(Burr9.char.chapter === 11, 'WP-4D: chapter advances to 11 after The Rotheart');

  check(quests.acceptQuest(Burr9, 'main10') === true, 'WP-4D: Ch12 "The Heartrot" is offered right after Ch11 completes');

  const sr9 = S.zones.get('sunlessroot');
  const hr = sr9.enemies.find((e) => e.type === 'heartrot' && !e.dead);
  check(!!hr, 'WP-4D: The Heartrot boss is present in the Sunless Root');
  hr.hp = 5; hr.maxHp = 5;
  teleport(Burr9, 'sunlessroot', hr.x - 1.5, hr.z);
  Burr9.hp = Burr9.maxHp; Burr9.dead = false;
  check(whackUntilDead(Burr9, hr, sr9, 30), 'WP-4D: The Heartrot slain through the real attack/kill/quest-progress pipeline');
  check((Burr9.char.quests.active.main10?.n || 0) >= 1, "WP-4D: main10's boss-kill goal registers via the real onKill path");

  // The unlock contract: nothing granted until turn-in, exactly one flag after, and it
  // cannot be re-granted (main quests are one-shot, chapter-gated — a repeat turn-in is
  // structurally impossible, not just guarded).
  check(!Array.isArray(Burr9.char.unlocks) || !Burr9.char.unlocks.includes('burrowdash'), 'WP-4D: burrowdash is not unlocked before turn-in');
  teleport(Burr9, 'oakheart', burr9npc.x + 1, burr9npc.z);
  check(quests.turnInQuest(Burr9, 'main10', 'oldburr') === true, 'WP-4D: main10 turned in at Old Burr');
  check(Burr9.char.chapter === 12, 'WP-4D: chapter advances to 12 — the main line is complete');
  check(Array.isArray(Burr9.char.unlocks) && Burr9.char.unlocks.includes('burrowdash'), 'WP-4D/WP-4F contract: main10 grants the burrowdash unlock flag');
  check(Burr9.char.unlocks.filter((u) => u === 'burrowdash').length === 1, 'WP-4D: the unlock is pushed exactly once, not duplicated');

  check(quests.turnInQuest(Burr9, 'main10', 'oldburr') === false, 'WP-4D: main10 cannot be turned in a second time (no longer active)');
  check(quests.acceptQuest(Burr9, 'main10') === false, 'WP-4D: main10 cannot be re-accepted once done');
  check(Burr9.char.unlocks.filter((u) => u === 'burrowdash').length === 1, 'WP-4D: repeat turn-in stays impossible — the unlock is still not duplicated');

  // sanitizeChar round-trips char.unlocks (array of short strings, save/load-safe).
  const rt = persistence.sanitizeChar(JSON.parse(JSON.stringify(Burr9.char)));
  check(Array.isArray(rt.unlocks) && rt.unlocks.includes('burrowdash') && rt.unlocks.length === 1,
    'WP-4D: sanitizeChar round-trips char.unlocks across a save/load cycle');

  // sanitizeChar bounds/cleans a corrupted unlocks array rather than dropping the field wholesale.
  const dirtyChar = { ...Burr9.char, unlocks: ['burrowdash', 'burrowdash', 123, '', 'x'.repeat(99), 'skydash'] };
  const cleaned = persistence.sanitizeChar(JSON.parse(JSON.stringify(dirtyChar)));
  check(Array.isArray(cleaned.unlocks) && cleaned.unlocks.includes('burrowdash') && cleaned.unlocks.includes('skydash') && cleaned.unlocks.length === 2,
    'WP-4D: sanitizeChar dedupes and drops non-string/empty/oversized unlock entries');
}

// ---------------------------------------------------------------------------
console.log('WP-4D: MAIN_QUESTS ordering invariant — chapter must equal array index + 1');
{
  quests.MAIN_QUESTS.forEach((q, i) => {
    check(q.chapter === i + 1, `WP-4D: MAIN_QUESTS[${i}] ('${q.id}') has chapter ${q.chapter}, expected ${i + 1} (offer logic indexes MAIN_QUESTS[char.chapter])`);
  });
}

// ---------------------------------------------------------------------------
console.log('review: full-pack talk-quest turn-in stays retryable (does not eat the reward)');
{
  const { p: Packrat, sock: sockP } = await spawnPlayer('Packrat', 'packratpass');
  const hollow2 = S.zones.get('firsthollow');
  const guide2 = hollow2.npcs.find((n) => n.key === 'burrnip');
  Packrat.x = guide2.x + 1; Packrat.z = guide2.z; Packrat.elev = guide2.elev || 0;

  // TUTORIAL ONBOARDING: this used to ride tutReturn, the four-beat chain's item-reward talk beat,
  // which the ten-beat chain retires. The BEHAVIOUR under test is completeTalkQuest's, not that
  // beat's — "a full pack must hold the quest open rather than silently destroy its reward" — and
  // completeTalkQuest is still live for SEEK_ELDER and for every authored talk quest an owner can
  // hang on an NPC. So the fixture is now a def SNAPSHOT on the active entry, which is the exact
  // shape acceptQuest persists for any non-chapter quest and the shape activeDef() reads back.
  // Same code path, same assertions, no dependence on a beat that no longer exists.
  Packrat.char.quests.active.cqPackTest = {
    n: 0,
    def: {
      id: 'cqPackTest', name: 'An Errand for Burrnip', giver: 'burrnip',
      goal: { kind: 'talk', npc: 'burrnip' },
      rewards: { xp: 10, item: { b: 'bauble' } },
    },
  };

  // fill every pack slot so the item reward has nowhere to land
  for (let i = 0; i < Packrat.char.inv.length; i++) Packrat.char.inv[i] = { b: 'redBerry', q: 1, s: 1 };
  sockP.clear();
  game.handleInteract(Packrat, guide2.id);
  check(!!Packrat.char.quests.active.cqPackTest, 'review fix#2: a full pack leaves the item-reward talk quest ACTIVE (reward not silently destroyed)');
  check(!Packrat.char.quests.done.includes('cqPackTest'), 'review fix#2: the quest is not marked done while the pack is full');
  check(sockP.got('toast').some((t) => /pack is full/i.test(t.msg)), 'review fix#2: the player is told to make room and talk again');

  // free a slot and retry — the same interact now completes the quest and grants the item
  Packrat.char.inv[0] = null;
  game.handleInteract(Packrat, guide2.id);
  check(Packrat.char.quests.done.includes('cqPackTest'), 'review fix#2: retry after freeing a slot completes the quest');
  check(Packrat.char.inv.some((s) => s && s.b === 'bauble'), 'review fix#2: the item reward lands on the retry');
}

// ---------------------------------------------------------------------------
console.log('review: tutorial chain-order + giver-proximity enforcement on qaccept');
{
  const hollow3 = S.zones.get('firsthollow');
  const guide3 = hollow3.npcs.find((n) => n.key === 'burrnip');

  // TUTORIAL ONBOARDING: the chain's first beat is now force-accepted at spawn, so the
  // skip-ahead target moves one along — but the gate under test is unchanged, and it is the one
  // that matters for a ten-beat chain far more than it did for a four-beat one: a modified client
  // must not be able to qaccept its way to the tenth beat's reward, which now carries the flag
  // that unbolts the door.
  const { p: Skipper } = await spawnPlayer('Skipper', 'skipperpass');
  Skipper.x = guide3.x + 1; Skipper.z = guide3.z; Skipper.elev = guide3.elev || 0;
  check(!!Skipper.char.quests.active.tutMove, 'review fix#3 (setup): the first beat is in hand at spawn');
  check(quests.acceptQuest(Skipper, 'tutHunt') === false, 'review fix#3: a modified client cannot skip ahead to tutHunt while an earlier beat is in flight');
  check(!Skipper.char.quests.active.tutHunt, 'review fix#3: the skipped-ahead quest was not actually accepted');
  check(quests.acceptQuest(Skipper, 'tutTrade') === false, 'review fix#3: …nor jump straight to the beat whose reward unbolts the door');
  check(!Skipper.char.tutorialDone, 'review fix#3: …and no flag was latched by the attempt');
  for (let i = 0; i < 4; i++) quests.drillProgress(Skipper, 'move'); // finish beat 1 honestly → beat 2
  game.handleCoach(Skipper, 'look');
  quests.turnInQuest(Skipper, 'tutLook', 'burrnip');
  check(quests.acceptQuest(Skipper, 'tutHunt') === false, 'review fix#3: …nor qaccept the mice and skip the dummy beat in front of them');
  check(quests.acceptQuest(Skipper, 'tutDummy') === true, 'review fix#3: the in-order next beat is accepted near the guide');

  // in-order is not enough on its own — a modified client standing anywhere else still fails
  const { p: FarAway } = await spawnPlayer('FarAway', 'farawaypass');
  for (let i = 0; i < 4; i++) quests.drillProgress(FarAway, 'move');
  game.handleCoach(FarAway, 'look');
  game.placeInZone(FarAway, 'drey'); // burrnip only stands in firsthollow
  check(quests.turnInQuest(FarAway, 'tutLook', 'burrnip') === false, 'review fix#3: the in-order beat cannot be turned in away from the guide');
  check(!!FarAway.char.quests.active.tutLook, 'review fix#3: the out-of-range turn-in was not actually honoured');
}

// ---------------------------------------------------------------------------
console.log('LP1: live level HTTP routes prefer volume drafts and expose the union index');
{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-level-route-'));
  const levelDir = path.join(dataDir, 'levels');
  fs.mkdirSync(levelDir, { recursive: true });
  const committedDrey = JSON.parse(fs.readFileSync(path.join('shared', 'levels', 'drey.json'), 'utf8'));
  const draftDrey = { ...committedDrey, lp1DraftMarker: 'volume-wins' };
  fs.writeFileSync(path.join(levelDir, 'drey.json'), JSON.stringify(draftDrey));
  fs.writeFileSync(path.join(levelDir, 'volume-only.json'), JSON.stringify(draftDrey));
  fs.writeFileSync(path.join(levelDir, 'ignored.json.bak'), '{}');
  invalidateLiveLevelIdsCache(); // hermetic: this block computes the index against its OWN dataDir
  const invoke = async (url) => {
    const result = { status: 0, headers: {}, body: '' };
    const res = {
      writeHead(status, headers = {}) { result.status = status; result.headers = headers; },
      end(body = '') { result.body = body.toString(); },
    };
    result.handled = await handleLiveLevelRequest({ method: 'GET', url }, res, {
      root: process.cwd(), dataDir, customZones: [{ id: 'manifest-only', name: 'Manifest Only' }],
    });
    return result;
  };
  const level = await invoke('/shared/levels/drey.json');
  const index = await invoke('/shared/levels/index.json');
  const ids = JSON.parse(index.body);
  check(level.handled && level.status === 200 && JSON.parse(level.body).lp1DraftMarker === 'volume-wins', 'LP1: draft body overrides the committed drey file');
  check(level.headers['Cache-Control'] === 'no-cache', 'LP1: live draft response keeps Cache-Control no-cache');
  check(ids.includes('drey') && ids.includes('volume-only') && ids.includes('manifest-only'), 'LP1: dynamic index unions committed, draft, and custom-manifest ids');
  check(!ids.includes('ignored'), 'LP1: dynamic index excludes .bak files');
  fs.rmSync(dataDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Gate fix (WP-4 review, FIX 1): the live-level HTTP layer must do NO synchronous disk
// I/O on the per-request path. The per-zone draft read is async, and the union index +
// custom-zone list are cached in memory (busted explicitly by the persistence writers,
// never by a TTL — a fresh draft must be visible on the very next request).
console.log('gate FIX1: async level serving + cached index (no per-request readFileSync/readdirSync)');
{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-gate-async-'));
  const levelDir = path.join(dataDir, 'levels');
  fs.mkdirSync(levelDir, { recursive: true });
  const committedDrey = JSON.parse(fs.readFileSync(path.join('shared', 'levels', 'drey.json'), 'utf8'));
  fs.writeFileSync(path.join(levelDir, 'drey.json'), JSON.stringify({ ...committedDrey, gateMarker: 'draft' }));

  const mkRes = () => {
    const r = { status: 0, headers: {}, body: '' };
    r.res = {
      writeHead(status, headers = {}) { r.status = status; r.headers = headers; },
      end(body = '') { r.body = (body || '').toString(); },
    };
    return r;
  };
  const opts = () => ({ root: process.cwd(), dataDir, customZones: [] });

  // (a) the handler is async — it hands back a thenable (Promise<boolean>), so index.js can
  // await it instead of blocking the shared tick loop on a synchronous readFileSync.
  const pending = handleLiveLevelRequest({ method: 'GET', url: '/shared/levels/drey.json' }, mkRes().res, opts());
  check(typeof pending?.then === 'function', 'gate FIX1: handleLiveLevelRequest returns a Promise (async — never blocks the tick loop)');
  await pending;

  // (b) a present draft still overrides committed, served 200 + no-cache over the async read.
  const draft = mkRes();
  const draftHandled = await handleLiveLevelRequest({ method: 'GET', url: '/shared/levels/drey.json' }, draft.res, opts());
  check(draftHandled === true && draft.status === 200 && JSON.parse(draft.body).gateMarker === 'draft', 'gate FIX1: a present draft is served (overrides committed) via the async read');

  // (c) a MISSING draft falls through (ENOENT → false) EXACTLY as before, so index.js's
  // committed/static path takes over.
  const miss = mkRes();
  const missHandled = await handleLiveLevelRequest({ method: 'GET', url: '/shared/levels/nodraft-zone.json' }, miss.res, opts());
  check(missHandled === false && miss.status === 0, 'gate FIX1: a missing draft falls through (ENOENT → false), nothing written');

  // (d) a traversal-shaped request is never served by the live layer (the guard sits BEFORE any
  // read) — it falls through to index.js's own static path guard, leaking no draft-root file.
  const evil = mkRes();
  const evilHandled = await handleLiveLevelRequest({ method: 'GET', url: '/shared/levels/..%2f..%2fcharacters.json' }, evil.res, opts());
  check(evilHandled === false && evil.body === '', 'gate FIX1: a ../ request is not served by the live layer (sandboxed, no leak, no read)');

  // (e) the union index is CACHED: after warming it, a brand-new file appearing on disk is NOT
  // reflected until an explicit invalidation — proof there is no readdirSync on the hot path.
  invalidateLiveLevelIdsCache(); // hermetic warm against THIS block's dataDir
  const warm = liveLevelIds(process.cwd(), dataDir, []);
  check(warm.includes('drey'), 'gate FIX1: (precondition) the warmed index sees the existing draft');
  fs.writeFileSync(path.join(levelDir, 'sneaky-zone.json'), JSON.stringify(committedDrey));
  check(!liveLevelIds(process.cwd(), dataDir, []).includes('sneaky-zone'), 'gate FIX1: liveLevelIds is cached — a new draft is NOT re-scanned per request');
  invalidateLiveLevelIdsCache();
  check(liveLevelIds(process.cwd(), dataDir, []).includes('sneaky-zone'), 'gate FIX1: explicit invalidation re-scans and now sees the new draft');

  // (f) the persistence writer wiring: a real saveLevel busts the cache, so a fresh draft appears
  // on the very next request with no manual invalidation (the "no TTL, immediate" requirement).
  invalidateLiveLevelIdsCache();
  liveLevelIds(process.cwd(), process.env.DATA_DIR, []); // warm against the SUITE's live DATA_DIR
  persistence.saveLevel('gate-writer-zone', JSON.stringify(committedDrey));
  check(liveLevelIds(process.cwd(), process.env.DATA_DIR, []).includes('gate-writer-zone'), 'gate FIX1: persistence.saveLevel invalidates the index cache (fresh draft visible immediately)');
  persistence.deleteLevelDraft('gate-writer-zone'); // cleanup the throwaway draft from the suite dir
  fs.rmSync(path.join(process.env.DATA_DIR, 'levels', 'history', 'gate-writer-zone'), { recursive: true, force: true });

  fs.rmSync(dataDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Gate fix (WP-4 review, FIX 3): pinned snapshots are exempt from the rolling-20 prune, so
// without an independent cap they grow unbounded. pinLevel now hard-caps at 12.
console.log('gate FIX3: level pin cap (12) — unbounded __pin- files rejected past the cap');
{
  const pinZone = 'gate-pin-cap-zone';
  const committedDrey = JSON.parse(fs.readFileSync(path.join('shared', 'levels', 'drey.json'), 'utf8'));
  persistence.saveLevel(pinZone, JSON.stringify(committedDrey)); // a live draft to pin against
  const pinDir = path.join(process.env.DATA_DIR, 'levels', 'history', pinZone);
  const pinFileCount = () => { try { return fs.readdirSync(pinDir).filter((f) => f.includes('__pin-')).length; } catch { return 0; } };

  let allOk = true;
  for (let i = 0; i < 12; i++) { if (!persistence.pinLevel(pinZone, `cap-${i}`, 'GateTester').ok) allOk = false; }
  check(allOk && pinFileCount() === 12, 'gate FIX3: the first 12 pins all succeed (cap is 12)');
  const overCap = persistence.pinLevel(pinZone, 'one-too-many', 'GateTester');
  check(overCap.ok === false && /Pin limit reached \(12\)/.test(overCap.reason || ''), 'gate FIX3: the 13th pin is rejected with the cap message');
  check(pinFileCount() === 12, 'gate FIX3: a rejected over-cap pin writes no file (count unchanged at 12)');

  persistence.deleteLevelDraft(pinZone);
  fs.rmSync(pinDir, { recursive: true, force: true });
  fs.rmSync(path.join(process.env.DATA_DIR, 'levels', `${pinZone}.json`), { force: true });
}

// ---------------------------------------------------------------------------
// Gate fix (WP-4 review, FIX 2): /levelrestore must stage the resolved snapshot FILE, not its
// index. History is newest-first, so a save during the 60s confirm window shifts every index —
// re-resolving by index at confirm would restore the WRONG snapshot. Prove the staged file wins.
console.log('gate FIX2: /levelrestore stages a filename — a save mid-window cannot shift the restore');
{
  const { p: Restorer, sock: sockR } = await spawnPlayer('Restorer', 'restorepass');
  Restorer.isOwner = true;
  handleNewZone(Restorer, { name: 'Gate Restore Zone', template: 'pad' }); // fresh, draft-backed custom zone
  const zid = [...S.zones.keys()].find((id) => id.startsWith('m-gate-restore-zone'));
  check(!!zid, 'gate FIX2 setup: a throwaway restore zone was created');

  // Each save stamps the live geometry with a distinct, observable prop COUNT, so we can tell
  // exactly which snapshot got restored. Props don't affect reachability (tile-based), so a
  // pad template stays beatable at every count.
  const dungeonOf = () => S.zones.get(zid).dungeon;
  const saveWithProps = (n) => {
    const d = dungeonOf();
    d.props = [];
    for (let i = 0; i < n; i++) d.props.push({ id: `gp${i}`, kind: 'tree', tx: d.spawn.tx, ty: d.spawn.ty, rot: 0, scale: 1 });
    sockR.clear();
    handleSaveZone(Restorer, { zone: zid, dungeon: serializeDungeon(d) });
    return sockR.last('zonesaved');
  };

  // Build a history where snapshot #2 (at stage time) is the 3-prop version.
  saveWithProps(3); // live=3, history: [snap(0)]           → nothing to restore-target yet
  saveWithProps(7); // live=7, history: [snap(3), snap(0)]   → #1=3props
  saveWithProps(9); // live=9, history: [snap(7), snap(3), snap(0)] → #1=7props, #2=3props, #3=0props
  check(dungeonOf().props.length === 9, 'gate FIX2 setup: the live geometry is the newest (9-prop) save');
  const histAtStage = persistence.listLevelHistory(zid);
  const targetSnap = histAtStage.find((e) => e.index === 2);
  const targetProps = JSON.parse(persistence.readLevelHistoryFile(zid, targetSnap.file)).props.length;
  check(targetProps === 3, 'gate FIX2 setup: snapshot #2 is the 3-prop version at stage time');

  // Stage a restore of #2 (the 3-prop snapshot).
  sockR.clear();
  handleLevelChatCommand(Restorer, `/levelrestore ${zid} 2`);
  check(sockR.got('chat').some((m) => /Preview: restoring/.test(m.text)), 'gate FIX2: restore #2 previews (stages) without applying');

  // A save lands DURING the confirm window — history is newest-first, so every index shifts by
  // one: #2 now points at the 7-prop snapshot, #3 at the 3-prop one we actually previewed.
  saveWithProps(11); // live=11, history: [snap(9), snap(7), snap(3), snap(0)] → #2=7props now
  const shifted = persistence.listLevelHistory(zid).find((e) => e.index === 2);
  const shiftedProps = JSON.parse(persistence.readLevelHistoryFile(zid, shifted.file)).props.length;
  check(shiftedProps === 7, 'gate FIX2: (precondition) the mid-window save shifted index #2 to a DIFFERENT (7-prop) snapshot');

  // Confirm: the FIX resolves the staged FILE (3 props), NOT the now-stale index #2 (7 props).
  sockR.clear();
  handleLevelChatCommand(Restorer, `/levelrestore ${zid} confirm`);
  check(sockR.last('toast') && /Restored/.test(sockR.last('toast').msg), 'gate FIX2: confirm applies the restore');
  check(dungeonOf().props.length === 3, 'gate FIX2: confirm restores the ORIGINALLY-PREVIEWED snapshot (3 props) — staged by filename, immune to the index shift');
  check(dungeonOf().props.length !== 7, 'gate FIX2: confirm did NOT restore the snapshot the shifted index #2 now points at (the old index-reresolution bug)');
}

// ---------------------------------------------------------------------------
console.log('LP4: boot warning when a draft masks a differing committed level');
{
  const { loadBakedLevels } = await import('../server/levels.js');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-lp4-boot-'));
  const levelDir = path.join(dataDir, 'levels');
  fs.mkdirSync(levelDir, { recursive: true });

  const committedDrey = JSON.parse(fs.readFileSync(path.join('shared', 'levels', 'drey.json'), 'utf8'));

  // 1) a draft that DIFFERS from committed logs the loud warning, naming the zone + who/when
  const differingDraft = { ...committedDrey, spawn: { ...committedDrey.spawn, tx: committedDrey.spawn.tx + 1 }, _meta: { savedAt: '2026-01-01T00:00:00.000Z', by: 'TestOwner', lv: 7 } };
  fs.writeFileSync(path.join(levelDir, 'drey.json'), JSON.stringify(differingDraft));
  let warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(' ')); };
  try { loadBakedLevels(dataDir); } finally { console.warn = origWarn; }
  check(warnings.some((w) => /DRAFT OVERRIDES COMMITTED for drey/.test(w)), 'LP4: a differing draft logs the boot warning');
  check(warnings.some((w) => /TestOwner/.test(w) && /2026-01-01/.test(w)), 'LP4: the warning names who saved it and when');

  // 2) a draft with IDENTICAL content (just a fresh _meta stamp) does NOT warn — nothing to reconcile
  const identicalDraft = { ...committedDrey, _meta: { savedAt: '2026-01-02T00:00:00.000Z', by: 'TestOwner', lv: 1 } };
  fs.writeFileSync(path.join(levelDir, 'drey.json'), JSON.stringify(identicalDraft));
  warnings = [];
  console.warn = (...args) => { warnings.push(args.join(' ')); };
  try { loadBakedLevels(dataDir); } finally { console.warn = origWarn; }
  check(!warnings.some((w) => /DRAFT OVERRIDES COMMITTED/.test(w)), 'LP4: a content-identical draft (differs only by _meta) does not warn');

  fs.rmSync(dataDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
console.log('WP-4E: T5-gap-fill + T6 profession recipes craft at the frontier band');
{
  const { p: RootSmith } = await spawnPlayer('RootSmith');
  RootSmith.char.profs.picked = ['nutsmith', 'tinker'];
  RootSmith.char.profs.xp.nutsmith = 1e9; // profLevel caps at the journeyman ceiling regardless of xp — max out
  RootSmith.char.profs.xp.tinker = 1e9;
  // SECOND TOWN P1: without the mastery unlock, huge xp caps at MASTERY_GATE (20) — the journeyman
  // ceiling — NOT the absolute MAX_PROF_LEVEL (30). This is exactly what keeps the T6 recipes
  // (lv17-20 below) craftable while the mastery band stays gated behind the Master's Introduction.
  check(profs.profLevel(RootSmith.char.profs.xp.nutsmith) === profs.MASTERY_GATE,
    'WP-4E: profLevel caps at the journeyman ceiling (MASTERY_GATE=20) at huge xp without the mastery unlock');
  addItem(RootSmith.char, { b: 'scrap', q: 400, s: 1 });
  addItem(RootSmith.char, { b: 'sapGlob', q: 150, s: 1 });
  addItem(RootSmith.char, { b: 'shinyButton', q: 100, s: 1 });
  addItem(RootSmith.char, { b: 'fiber', q: 100, s: 1 });
  RootSmith.char.acorns = 5000;
  standAtStation(RootSmith, 'drey', 'nutsmith');
  check(game.craft(RootSmith, 'nutsmith', 'moonscalehood') === true, 'WP-4E: Moonscale Hood (T5 gap-fill, lv15) crafts at max level');
  check(game.craft(RootSmith, 'nutsmith', 'moonscalemantle') === true, 'WP-4E: Moonscale Mantle (T5 gap-fill, lv16) crafts at max level');
  check(game.craft(RootSmith, 'nutsmith', 'rootpiercer') === true, 'WP-4E: Rootpiercer (T6, lv17) crafts at max level');
  check(game.craft(RootSmith, 'nutsmith', 'rootscalehood') === true, 'WP-4E: Rootscale Hood (T6, lv19) crafts at max level');
  check(game.craft(RootSmith, 'nutsmith', 'rootscalemantle') === true, 'WP-4E: Rootscale Mantle (T6, lv20) crafts at max level');
  // The Drey's tinker bench is its own station, more than 5 units from the anvil, so the trade
  // changes the bench. That it has to is the proximity gate doing precisely its job.
  standAtStation(RootSmith, 'drey', 'tinker');
  check(game.craft(RootSmith, 'tinker', 'heartroot') === true, 'WP-4E: Heartroot Charm (T6, lv18) crafts at max level');
  check(['moonscaleHood', 'moonscaleMantle', 'rootpiercer', 'rootscaleHood', 'rootscaleMantle'].every((b) => RootSmith.char.inv.some((s) => s && s.b === b)),
    'WP-4E: all five nutsmith T5/T6 recipe results landed in the pack');
  check(RootSmith.char.inv.some((s) => s && s.b === 'heartrootCharm'), 'WP-4E: the tinker T6 charm result landed in the pack');

  // gating: a mid-tier profession level (well below the new recipes' lv requirement) is refused —
  // same shape as the existing T4/T5 gating test above.
  const { p: Journeyman } = await spawnPlayer('Journeyman');
  Journeyman.char.profs.picked = ['nutsmith', 'tinker'];
  Journeyman.char.profs.xp.nutsmith = 6000; // ~level 12
  Journeyman.char.profs.xp.tinker = 6000;
  addItem(Journeyman.char, { b: 'scrap', q: 400, s: 1 });
  addItem(Journeyman.char, { b: 'sapGlob', q: 150, s: 1 });
  addItem(Journeyman.char, { b: 'shinyButton', q: 100, s: 1 });
  addItem(Journeyman.char, { b: 'fiber', q: 100, s: 1 });
  Journeyman.char.acorns = 5000;
  check(game.craft(Journeyman, 'nutsmith', 'rootpiercer') === false, 'WP-4E: the T6 Rootpiercer recipe (lv17) is refused at level ~12');
  check(game.craft(Journeyman, 'tinker', 'heartroot') === false, 'WP-4E: the T6 Heartroot Charm recipe (lv18) is refused at level ~12');
}

// ---------------------------------------------------------------------------
// SECOND TOWN P1 — THE BOUGHMARKET: the endgame master-crafting hub, the profession
// mastery band (20→30, gated behind the Master's Introduction), the master-gated recipes,
// and the travel wiring (a new zone reachable off the Elderwood's Roothold + the periscope).
console.log('SECOND TOWN P1: the Boughmarket hub + mastery band + Master\'s Introduction');
{
  const { ZONE_EDGES, ZONE_MAP_POS } = await import('../shared/dungeon.js');

  // (1) the zone exists, is a safe hub, has a world-map dot, and is wired into the graph both ways.
  check(!!ZONE_DEFS.boughmarket && ZONE_DEFS.boughmarket.safe === true, 'the Boughmarket is a registered SAFE zone');
  const mp = ZONE_MAP_POS.boughmarket;
  check(Array.isArray(mp) && mp[0] >= 0 && mp[0] <= 1 && mp[1] >= 0 && mp[1] <= 1, 'the Boughmarket has a normalized world-map position');
  // P13-2 WP-3D: the market's upward neighbour is the SUMMIT HOLD now. The Hold was spliced INTO
  // this edge, not hung off it, so the pair moves rather than gaining a sibling. What this block
  // is really about — the market is a spine node with a way in from below and a way ON from
  // above — is untouched; only the name of "above" changed.
  check((ZONE_EDGES.boughmarket || []).includes('summithold') && (ZONE_EDGES.summithold || []).includes('boughmarket'),
    'the Boughmarket <-> Summit Hold edge is wired both ways');
  check(!(ZONE_EDGES.boughmarket || []).includes('elderwood1') && !(ZONE_EDGES.elderwood1 || []).includes('boughmarket'),
    'the old market <-> Roothold edge is GONE in BOTH directions — the Hold sits on the road, not beside it');

  // (2) TRAVEL REACHABILITY: the market's onward door climbs the Rootway and the Hold returns
  // down it, so the market is still entered from below and left from above.
  const bmGen = generateZone('boughmarket', S.worldSeed);
  check(bmGen.exits.some((e) => e.to === 'summithold'), 'the Boughmarket has an onward exit up the Rootway to the Summit Hold');
  const shGen = generateZone('summithold', S.worldSeed);
  check(shGen.exits.some((e) => e.to === 'boughmarket'), 'the Summit Hold returns down the Rootway to the Boughmarket');
  check(game.surveyZones().some((z) => z.id === 'boughmarket'), 'the Boughmarket is a periscope/vista fast-travel destination');

  // (3) the master trainers + Guildmaster spawned into the built town.
  const bm = S.zones.get('boughmarket');
  const masters = bm.npcs.filter((n) => n.def.kind === 'craft' && n.def.master);
  check(masters.length === 3 && ['forage', 'tinker', 'nutsmith'].every((pr) => masters.some((m) => m.def.prof === pr)),
    'all three master trainers (Forager/Tinkerer/Nutsmith) are craft:master stations in the town');
  check(bm.npcs.some((n) => n.key === 'guildmaster' && n.def.kind === 'quest'), 'the Guildmaster (Master\'s Introduction giver) is in the town');
  check(bm.npcs.some((n) => n.def.kind === 'bank') && bm.npcs.some((n) => n.def.kind === 'shop'), 'the town has a bank branch and a master shop');

  // (4) MASTERY BAND cap: without the unlock, huge xp caps at 20; a master recipe is refused.
  const { p: Apprentice } = await spawnPlayer('Apprentice');
  Apprentice.char.level = 40; // P12-1: masterIntro is a GIVER-CHAIN beat at L33, and chains are lvl-enforced (only chapters are exempt) — the Boughmarket is L33+ ground anyway
  Apprentice.char.profs.picked = ['nutsmith', 'tinker'];
  Apprentice.char.profs.xp.nutsmith = 1e9;
  check(!profs.hasMastery(Apprentice.char), 'a fresh character has no mastery unlock');
  check(profs.profLevel(Apprentice.char.profs.xp.nutsmith) === profs.MASTERY_GATE, 'without mastery, prof level caps at MASTERY_GATE (20)');
  // At a bench, so the refusal below is the MASTERY gate and not the proximity gate.
  standAtStation(Apprentice, 'drey', 'nutsmith');
  check(game.craft(Apprentice, 'nutsmith', 'masterrootpiercer') === false, 'a Masterwork recipe is refused before the Master\'s Introduction');

  // (5) THE MASTER'S INTRODUCTION quest grants the mastery unlock, lifting the cap to 30.
  check(quests.GIVER_CHAINS.guildmaster === quests.MASTERY_QUESTS, 'the Guildmaster runs the MASTERY_QUESTS giver chain');
  const introDef = quests.MASTERY_QUESTS.find((q) => q.id === 'masterIntro');
  check(!!introDef && introDef.rewards.unlock === 'mastery', 'the Master\'s Introduction rewards the "mastery" unlock');
  game.travel(Apprentice, 'boughmarket');
  const gm = S.zones.get('boughmarket').npcs.find((n) => n.key === 'guildmaster');
  Apprentice.x = gm.x; Apprentice.z = gm.z; Apprentice.elev = gm.elev || 0;
  check(quests.acceptQuest(Apprentice, 'masterIntro') === true, 'the Master\'s Introduction is acceptable in person at the Guildmaster');
  for (let i = 0; i < 6; i++) quests.onKill(Apprentice, 'coilrun');
  check(quests.turnInQuest(Apprentice, 'masterIntro', 'guildmaster') === true, 'the Master\'s Introduction turns in at the Guildmaster');
  check(profs.hasMastery(Apprentice.char), 'completing the Master\'s Introduction grants the mastery unlock');
  check(profs.profLevel(Apprentice.char.profs.xp.nutsmith, true) === profs.MAX_PROF_LEVEL, 'a master reaches profLevel 30 (MAX_PROF_LEVEL) at huge xp');
  check(profs.profProgress(1e9, true).lv === profs.MAX_PROF_LEVEL && profs.profProgress(1e9, true).next === 0, 'profProgress caps at 30 with no next level in the mastery band');

  // (6) once mastered + leveled, the master-gated Masterwork recipe crafts.
  addItem(Apprentice.char, { b: 'scrap', q: 200, s: 1 });
  addItem(Apprentice.char, { b: 'sapGlob', q: 60, s: 1 });
  addItem(Apprentice.char, { b: 'shinyButton', q: 40, s: 1 });
  addItem(Apprentice.char, { b: 'fiber', q: 40, s: 1 });
  Apprentice.char.acorns = 5000;
  // A MASTER'S bench: Masterwork is gated on the station as well as on the unlock, which is the
  // other half of SECOND TOWN P1's "exclusive to the Boughmarket masters".
  standAtStation(Apprentice, 'boughmarket', 'nutsmith', { master: true });
  check(game.craft(Apprentice, 'nutsmith', 'masterrootpiercer') === true, 'the Masterwork Rootpiercer crafts once mastered and at the mastery band level');
  check(Apprentice.char.inv.some((s) => s && s.b === 'rootpiercer' && s.r === 3), 'the Masterwork recipe forges the existing T6 base at epic (r:3) — no new tier');

  // (7) periscope fast-travel: having visited the town, a master can warp back to it from anywhere safe.
  check((Apprentice.char.visited || []).includes('boughmarket'), 'entering the Boughmarket records it as visited');
  periTravelUnlocked(Apprentice, 'drey');
  periTravelUnlocked(Apprentice, 'boughmarket');
  check(Apprentice.zone === 'boughmarket', 'periTravel returns a master to the discovered Boughmarket');
}

// ---------------------------------------------------------------------------
// P13-2 WP-3 — THIRD TOWN: THE SUMMIT HOLD. The full new-zone touchpoint set, asserted where it
// is observable: the graph, the built town, the two read-only stations, the shop's deliberate
// gaps, and the third warp scroll.
//
// The negative assertions here are the load-bearing ones. A third town is easy to ship and hard
// to keep DIFFERENT — the failure mode is not a crash, it is the Hold slowly acquiring a bench,
// a bank window and an enemy mix until it is a smaller Boughmarket one door from the real one.
// Each "must NOT have" below is a design decision written down where a future edit trips over it.
console.log('P13-2 WP-3: the Summit Hold — town three, its two stations, and the third scroll');
{
  const { ZONE_EDGES, ZONE_MAP_POS, ZONE_DEFS: ZD } = await import('../shared/dungeon.js');
  const { NPC_DEFS, STATION_DEFS } = await import('../server/npcs.js');
  const { BASES } = await import('../shared/items.js');
  const { POPULATIONS } = await import('../server/zones.js');

  // (1) THE ZONE, AND ITS PLACE IN THE GRAPH.
  check(!!ZD.summithold && ZD.summithold.safe === true && ZD.summithold.town === true,
    'the Summit Hold is a registered SAFE zone flagged town:true (the hearth invariant reads that flag)');
  const mp = ZONE_MAP_POS.summithold;
  check(Array.isArray(mp) && mp[0] >= 0 && mp[0] <= 1 && mp[1] >= 0 && mp[1] <= 1, 'the Hold has a normalized world-map position');
  check((ZONE_EDGES.summithold || []).includes('elderwood1') && (ZONE_EDGES.elderwood1 || []).includes('summithold'),
    'the Summit Hold <-> Roothold edge is wired both ways');
  check((ZONE_EDGES.summithold || []).length === 2,
    'the Hold has exactly TWO neighbours — it is a link in the spine, not a hub with a spur');
  check(game.surveyZones().some((z) => z.id === 'summithold'), 'the Hold is a periscope/vista fast-travel destination');

  // (2) THE BUILT TOWN. Stations and NPCs really spawn (STATION_DEFS/NPC_DEFS keys resolve —
  // buildOneZone silently SKIPS an unknown key, so a typo in a poi name is invisible without this).
  const sh = S.zones.get('summithold');
  check(!!sh, 'the Summit Hold is a live built zone');
  const st = (kind) => sh.npcs.find((n) => n.def?.kind === kind);
  check(!!st('vista'), 'the Vista periscope stands on the Hold\'s high root');
  check(!!st('beacon') && STATION_DEFS.beacon.name === 'The Answering Beacon', 'the Answering Beacon is a real station in the built town');
  check(!!st('nameswall'), 'the Names Wall is a real station in the built town');
  check(!!sh.npcs.find((n) => n.key === 'outfitter' && n.def.kind === 'shop'), 'the Outfitter keeps the Hold\'s only counter');

  // …and what the Hold deliberately does NOT have. Gear, repairs, banking and master benches are
  // the Boughmarket's job and it is ONE DOOR below; duplicating any of them here would delete the
  // reason to stop in either town.
  check(!sh.npcs.some((n) => n.def?.kind === 'bank'), 'the Hold has NO bank window — the market keeps the hoard');
  check(!sh.npcs.some((n) => n.def?.kind === 'craft'), 'the Hold has NO crafting bench of any tier — mastery stays the market\'s');
  check(!sh.npcs.some((n) => n.def?.kind === 'board'), 'the Hold has NO noticeboard — it is a hearth on the road, not a quest hub');
  const outStock = (NPC_DEFS.outfitter.stock || []).map((s) => s.b);
  check(outStock.every((b) => BASES[b] && BASES[b].slot === 'consumable'),
    `the Outfitter sells CONSUMABLES ONLY — no gear, no repairs (${outStock.join(', ')})`);
  check(POPULATIONS.summithold && !POPULATIONS.summithold.mix && !POPULATIONS.summithold.packs,
    'the Hold carries no enemy mix/packs — a safe town needs no balance Z-row, so balance-coverage stays green with zero balance edits');

  // (3) THE TWO READING STATIONS answer, and change nothing. The beacon's whole state is the
  // already-shipped `char.summited` flag, so the crown chain gets a visible payoff for zero new
  // character state — and the COLD line is the one most players see first, so it is pinned too.
  const { p: Holder, sock: sockH } = await spawnPlayer('Holdwalker', 'holdpass9');
  Holder.char.level = 40;
  game.travel(Holder, 'summithold');
  check(Holder.zone === 'summithold', 'a climber can reach the Hold');
  const beacon = st('beacon');
  const wall = st('nameswall');
  const standAt = (n) => { Holder.x = n.x; Holder.z = n.z + 1; Holder.elev = n.elev || 0; };
  sockH.clear?.();
  standAt(beacon); game.handleInteract(Holder, beacon.id);
  const cold = sockH.got('toast').map((t) => t.msg).join(' ');
  check(/beacon is cold/i.test(cold), `WP-3H: before you summit the beacon is COLD and says who it answers — got: ${cold}`);
  Holder.char.summited = 1;
  sockH.clear?.();
  standAt(beacon); game.handleInteract(Holder, beacon.id);
  const lit = sockH.got('toast').map((t) => t.msg).join(' ');
  check(/burns for you/i.test(lit), `WP-3H: once summited the same beacon BURNS — got: ${lit}`);
  const acornsBefore = Holder.char.acorns;
  sockH.clear?.();
  standAt(wall); game.handleInteract(Holder, wall.id);
  check(sockH.got('toast').some((t) => /Names are cut deep/i.test(t.msg)), 'WP-3I: the Names Wall reads out');
  check(Holder.char.acorns === acornsBefore,
    'WP-3H/3I: neither station pays out — a station that paid would make the Hold a farm route instead of a town');

  // (4) THE THIRD SCROLL. Its destination and — the thing WP-2D had to land first — its toast.
  check(BASES.summitScroll.warp === 'summithold', 'WP-3J: the Summit Hold Scroll warps to the Hold');
  check(outStock.includes('summitScroll'), 'WP-3J: …and the Outfitter is the only counter that sells it');
  check(!Object.entries(NPC_DEFS).some(([k, def]) => k !== 'outfitter' && (def.stock || []).some((s) => s.b === 'summitScroll')),
    'WP-3J: no other shop stocks it — owning one proves you walked the Rootway');
  addItem(Holder.char, { b: 'summitScroll', q: 2, s: 1 });
  sockH.clear?.();
  const slot = Holder.char.inv.findIndex((s) => s && s.b === 'summitScroll');
  game.handleUseItem(Holder, slot); // standing IN the Hold → the "already home" branch
  check(sockH.got('toast').some((t) => t.msg.includes(ZD.summithold.name)),
    `WP-3J × WP-2D: the warp toast names the Summit Hold, not "the Drey" — got: ${sockH.got('toast').map((t) => t.msg).join(' | ')}`);
  game.travel(Holder, 'boughmarket');
  game.handleUseItem(Holder, Holder.char.inv.findIndex((s) => s && s.b === 'summitScroll'));
  check(Holder.zone === 'summithold', 'WP-3J: reading the scroll elsewhere warps you back to the Hold');
}

// ---------------------------------------------------------------------------
// P13-2 WP-2 — THE BOUGHMARKET, PROMOTED. The market is a spine node now, so the three things
// that only mattered a little while it was a side room matter properly: the door is announced,
// the shop carries what a surfacing player needs, and the warp toasts stop lying about where
// they sent you.
console.log('P13-2 WP-2: the surfacing toast, Wick\'s stock, and the warp-toast destination fix');
{
  const { ZONE_DEFS: ZD } = await import('../shared/dungeon.js');
  const { NPC_DEFS } = await import('../server/npcs.js');
  const { BASES } = await import('../shared/items.js');

  // (2C) Wick stocks the two-way scroll — the tool a player who just surfaced needs to go back
  // DOWN to the Rotheart for cleanup and return.
  const wickStock = (NPC_DEFS.wick.stock || []).map((s) => s.b);
  check(wickStock.includes('returnScroll2'), `WP-2C: Wick stocks the Greater Return Scroll (${wickStock.join(', ')})`);
  check(BASES.returnScroll2.twoWay === true, 'WP-2C: …and it really is the two-way scroll (it opens a return portal where you left)');

  // (2B) THE SURFACING TOAST — one-shot, and only for a squirrel who actually climbed the stair.
  const { p: Surf, sock: sockSurf } = await spawnPlayer('Surfacer', 'surfpass9');
  const surfToasts = (s) => s.got('toast').filter((m) => /climb out of the dark/i.test(m.msg || ''));
  game.placeInZone(Surf, 'sunlessroot');
  sockSurf.clear?.();
  game.travel(Surf, 'boughmarket');
  check(Surf.zone === 'boughmarket', 'WP-2B: the Rootstair lands you in the Boughmarket');
  check(Surf.char.surfaced === true, 'WP-2B: climbing out latches char.surfaced');
  check(surfToasts(sockSurf).length === 1, 'WP-2B: the surfacing is announced exactly once');
  // Go back down and climb again: the beat is spent.
  game.travel(Surf, 'sunlessroot');
  sockSurf.clear?.();
  game.travel(Surf, 'boughmarket');
  check(surfToasts(sockSurf).length === 0, 'WP-2B: a second climb is silent (one-shot per character)');
  // A squirrel who arrives from ABOVE has not surfaced — the toast is about the direction of
  // travel, not about the room.
  const { p: Down, sock: sockDown } = await spawnPlayer('Descender', 'downpass9');
  game.placeInZone(Down, 'elderwood1');
  sockDown.clear?.();
  game.travel(Down, 'boughmarket');
  check(!Down.char.surfaced, 'WP-2B: walking DOWN into the market from the Roothold does not count as surfacing');
  check(surfToasts(sockDown).length === 0, 'WP-2B: …and says nothing');

  // (2D) THE WARP TOAST names the item's own destination. This was a live bug before P13-2:
  // every warp item hardcoded "the Drey", so a Boughmarket Scroll used in the Boughmarket
  // answered "You're already home in the Drey." Asserted against ZONE_DEFS names rather than
  // literals, so the test cannot agree with a stale string.
  const { p: Warp, sock: sockWarp } = await spawnPlayer('Scrollkeeper', 'warppass9');
  Warp.char.visited = Object.keys(ZD);
  const useScroll = (base, fromZone) => {
    game.placeInZone(Warp, fromZone);
    addItem(Warp.char, { b: base, q: 1, s: 1 });
    const idx = Warp.char.inv.findIndex((s) => s && s.b === base);
    Warp.consumableCdAt = 0;
    sockWarp.clear?.();
    game.handleUseItem(Warp, idx);
    return sockWarp.got('toast').map((m) => m.msg).join(' | ');
  };
  const bmName = ZD.boughmarket.name;
  const msgBm = useScroll('boughmarketScroll', 'sunlessroot');
  check(Warp.zone === 'boughmarket' && msgBm.includes(bmName), `WP-2D: the Boughmarket Scroll's toast names the Boughmarket — got: ${msgBm}`);
  check(!msgBm.includes(ZD.drey.name), 'WP-2D: …and does NOT say "the Drey" (the shipped bug)');
  const msgAlready = useScroll('boughmarketScroll', 'boughmarket');
  check(/already home in/.test(msgAlready) && msgAlready.includes(bmName) && !msgAlready.includes(ZD.drey.name),
    `WP-2D: using it where you already are names THIS town — got: ${msgAlready}`);
  const msgDrey = useScroll('returnScroll', 'boughmarket');
  check(Warp.zone === 'drey' && msgDrey.includes(ZD.drey.name), `WP-2D: the Drey scroll still names the Drey — got: ${msgDrey}`);
  const msgTwoWay = useScroll('returnScroll2', 'boughmarket');
  check(Warp.zone === 'drey' && msgTwoWay.includes(ZD.drey.name) && /return portal/.test(msgTwoWay),
    `WP-2D: the two-way scroll names its destination AND still promises the return portal — got: ${msgTwoWay}`);
  // The general rule, swept: every warp base in the item table must name a real zone.
  const warpBases = Object.entries(BASES).filter(([, b]) => b.warp);
  check(warpBases.length >= 3 && warpBases.every(([, b]) => !!ZD[b.warp]),
    `every warp item targets a live zone (${warpBases.map(([k, b]) => `${k}→${b.warp}`).join(', ')})`);
}

// ---------------------------------------------------------------------------
console.log('WP-4E: T6 gear reachable + no out-of-bounds clamp across every roll path');
{
  // Named hazard (HZ-4-C): server/loot.js's rollChest had a hardcoded Math.min(5, tier) clamp —
  // the exact regression the master plan's P0 log already recorded once for T5. This block rolls
  // tier 6 through every gear-roll path the server actually uses (rollGear, rollChest, rollDrops
  // with a gear row incl. the Warden/Depths shapes) and asserts no undefined base and correct
  // clamping, so a future T7 pass regressing the same clamp fails CI instead of silently capping.
  const { rollGear, rollChest, rollDrops, rollDepthLoot, rollWardenLoot, depthGearWeights } = await import('../server/loot.js');
  const { BASES: ItemBases } = await import('../shared/items.js');
  const t6Bases = new Set(['rootpiercer', 'rootscaleHood', 'rootscaleMantle', 'heartrootCharm']);

  // (1) rollGear(6): every roll resolves to a real base; every T6 base is reachable.
  const seenGear = new Set();
  for (let i = 0; i < 4000; i++) {
    const it = rollGear(6);
    check(!!ItemBases[it.b], `WP-4E: rollGear(6) never returns an undefined base (got '${it.b}')`);
    seenGear.add(it.b);
  }
  check([...t6Bases].every((b) => seenGear.has(b)),
    `WP-4E: rollGear(6) can reach every T6 base (saw ${[...seenGear].filter((b) => t6Bases.has(b)).sort().join(', ')})`);

  // (2) rollChest(6): the T6 chest row is wired and reachable.
  let sawT6Chest = false;
  for (let i = 0; i < 800 && !sawT6Chest; i++) {
    for (const it of rollChest(6).items) {
      check(!!ItemBases[it.b], `WP-4E: rollChest(6) never returns an undefined base (got '${it.b}')`);
      if (t6Bases.has(it.b)) sawT6Chest = true;
    }
  }
  check(sawT6Chest, 'WP-4E: a tier-6 chest can roll tier-6 gear (rollChest is not clamped to 5)');

  // clamping correctness: out-of-range tier requests (below the table, above the current ceiling)
  // must clamp cleanly, never throw and never index the chest rarity row out of bounds.
  let clampOk = true;
  try { rollChest(0); rollChest(-5); rollChest(6); rollChest(7); rollChest(99); } catch (e) { clampOk = false; }
  check(clampOk, 'WP-4E: rollChest clamps out-of-range tiers (0, negative, at-ceiling, above-ceiling) without throwing');
  const highChest = rollChest(99);
  check(highChest.items.every((it) => !!ItemBases[it.b]),
    'WP-4E: rollChest(99) clamps to the current T6 ceiling — every item base is valid (no out-of-bounds chest rarity row)');

  // (3) rollDrops with an explicit tier-6 gear row — the shape enemies.js boss/mob drop tables use.
  let sawT6Drop = false;
  for (let i = 0; i < 1500 && !sawT6Drop; i++) {
    const [it] = rollDrops([{ c: 1, gear: 6 }]);
    check(!!ItemBases[it.b], `WP-4E: rollDrops({gear:6}) never returns an undefined base (got '${it.b}')`);
    if (t6Bases.has(it.b)) sawT6Drop = true;
  }
  check(sawT6Drop, 'WP-4E: a rollDrops gear:6 row can reach T6 bases (the shape enemies.js boss/mob drop tables use)');

  // rollWardenLoot follows the new T6 ceiling (WP-4E judgment call — see server/loot.js).
  let sawT6Warden = false;
  for (let i = 0; i < 400 && !sawT6Warden; i++) {
    const [it] = rollWardenLoot();
    check(!!ItemBases[it.b], `WP-4E: rollWardenLoot never returns an undefined base (got '${it.b}')`);
    if (t6Bases.has(it.b)) sawT6Warden = true;
  }
  check(sawT6Warden, 'WP-4E: rollWardenLoot can roll T6 gear (follows the new frontier ceiling)');

  // (4) depth loot: DEPTH_DROP_TABLE is deliberately left at gear:5 (Endless Depths trash loot's
  // own design ceiling — see the WP-4E comment on it in server/loot.js), so rollDepthLoot itself
  // must keep resolving only real bases unaffected by the T6 addition. Separately, prove
  // depthGearWeights' 5-element RARITY vector (unrelated to the gear TIER count, which is now 6)
  // still pairs correctly with a tier-6 gear ceiling with no index mismatch — the same weights
  // mechanism rollDepthLoot uses — so a future wave raising the Depths gear cap to 6 doesn't hit a
  // hidden array-length assumption.
  const depthRoll = rollDepthLoot(30);
  check(depthRoll.every((it) => !it.b || !!ItemBases[it.b]), 'WP-4E: rollDepthLoot still resolves only real bases after the T6 addition');
  let sawT6DepthWeighted = false;
  for (let i = 0; i < 1500 && !sawT6DepthWeighted; i++) {
    const [it] = rollDrops([{ c: 1, gear: 6 }], { weights: depthGearWeights(30) });
    check(!!ItemBases[it.b], `WP-4E: a tier-6 gear roll against depthGearWeights' 5-slot rarity vector never returns an undefined base (got '${it.b}')`);
    if (t6Bases.has(it.b)) sawT6DepthWeighted = true;
  }
  check(sawT6DepthWeighted,
    "WP-4E: depthGearWeights' 5-element rarity vector pairs correctly with a tier-6 gear ceiling — no index mismatch if a future wave raises the Depths gear cap");
}

// ---------------------------------------------------------------------------
console.log('WP-4F: Burrow Dash — server-authoritative burst move (unlock, cooldown, wall-stop)');
{
  const { tileToWorld: t2w } = await import('../shared/dungeon.js');
  const { p: Dasher, sock: sockD } = await spawnPlayer('Dasher', 'dashpass');

  // (1) rejected without the unlock — the exact real message path (game.handleDash,
  // the same function server/index.js's router calls for {t:'dash'}), not a stand-in.
  teleport(Dasher, 'drey', 10, 10);
  Dasher.elev = 0;
  const startX = Dasher.x, startZ = Dasher.z;
  Dasher.rot = 0;
  game.handleDash(Dasher, 0);
  check(Dasher.x === startX && Dasher.z === startZ, 'WP-4F: dash without the burrowdash unlock moves nobody');
  check(!Dasher.lastDashAt, 'WP-4F: a rejected (unlock-gated) dash does not consume the cooldown either');

  Dasher.char.unlocks = ['burrowdash'];
  check(!('lastDashAt' in Dasher.char), 'WP-4F: the dash cooldown is session-only runtime state on `p`, never written onto the persisted char (nothing new for sanitizeChar to round-trip beyond char.unlocks, already proven in WP-4D)');

  // (2) moves a bounded distance along the sent bearing when the path is clear.
  // The Mossy Cellar's spawn sits at its first room's exact center (generateRooms:
  // d.spawn = {tx: rooms[0].cx, ty: rooms[0].cy}, rooms are >=6 tiles per side) — a
  // straight dash along a room axis (rot=0, i.e. +z) is guaranteed >=6 world units of
  // clear floor before any wall, comfortably past the ~4.5-unit dash burst.
  const cellarSpawn = S.zones.get('cellar').spawnWorld;
  teleport(Dasher, 'cellar', cellarSpawn.x, cellarSpawn.z);
  Dasher.elev = 0;
  Dasher.rot = 0; // forward = (sin(rot), cos(rot)) = (0, 1)
  game.handleDash(Dasher, 0);
  const moved = Math.hypot(Dasher.x - cellarSpawn.x, Dasher.z - cellarSpawn.z);
  check(moved > 3 && moved <= 4.6, `WP-4F: an unblocked dash covers a bounded burst distance, ~4-5 world units (moved ${moved.toFixed(2)})`);
  check(Math.abs(Dasher.x - cellarSpawn.x) < 0.05 && Dasher.z > cellarSpawn.z, 'WP-4F: an unblocked dash travels straight along the sent bearing (b overrides p.rot, same as handleAttack\'s aim)');

  // (3) cooldown enforced — an immediate second dash is a silent no-op (no toast, no
  // movement — same shape an over-fast handleMove already uses).
  const afterFirst = { x: Dasher.x, z: Dasher.z };
  game.handleDash(Dasher, 0);
  check(Dasher.x === afterFirst.x && Dasher.z === afterFirst.z, 'WP-4F: a dash spammed inside the cooldown window is rejected');

  // ...and dashing works again once the cooldown window has elapsed.
  Dasher.lastDashAt = Date.now() - 8000; // past DASH_COOLDOWN_MS (7000)
  const beforeThird = { x: Dasher.x, z: Dasher.z };
  game.handleDash(Dasher, Math.PI); // back the way it came: the floor ahead of it now has a solid prop on it
  check(Math.hypot(Dasher.x - beforeThird.x, Dasher.z - beforeThird.z) > 3, 'WP-4F: dash works again once the cooldown window clears');

  // (4) dash through a wall stops at the wall — the Drey's solid central trunk
  // (generateDrey: a circle of wall tiles, radius 4 tiles = 8 world units, centered
  // on tile (42,42)). Stand just outside it, dash straight at its center: the
  // server's step-walk (same canMoveTo collision handleMove uses) must stop well
  // short of the full burst and never actually cross into the solid ring.
  const trunk = S.zones.get('drey').dungeon.pois.trunk;
  const trunkWorld = t2w(trunk.cx, trunk.cy);
  const standZ = trunkWorld.z + 10.5; // ~1.25 tiles of clearance before the 8-world-unit solid wall
  teleport(Dasher, 'drey', trunkWorld.x, standZ);
  Dasher.elev = 0;
  Dasher.lastDashAt = Date.now() - 8000; // cooldown clear
  const bearingToTrunk = Math.atan2(trunkWorld.x - Dasher.x, trunkWorld.z - Dasher.z); // ~PI: due north, straight at the center
  const wallStartX = Dasher.x, wallStartZ = Dasher.z;
  game.handleDash(Dasher, bearingToTrunk);
  const wallDist = Math.hypot(Dasher.x - wallStartX, Dasher.z - wallStartZ);
  // Non-zero but well short of the full burst: the step-walk covers the open
  // clearance THEN stops at the wall, rather than an all-or-nothing single check.
  check(wallDist > 0.3 && wallDist < 3.2, `WP-4F: a dash aimed at a wall stops well short of the full ~4.5-unit burst (traveled ${wallDist.toFixed(2)})`);
  const distFromTrunkAfter = Math.hypot(Dasher.x - trunkWorld.x, Dasher.z - trunkWorld.z);
  check(distFromTrunkAfter >= 7.0, 'WP-4F: the blocked dash never crosses into the solid trunk (its 8-world-unit wall radius)');

  // (5) stats.burrowDash reflects the unlock — this WP's PROTO-bump reason.
  sockD.clear();
  game.sendStats(Dasher);
  check(sockD.last('stats').burrowDash === true, 'WP-4F: sendStats reports burrowDash once the unlock is granted');
  Dasher.char.unlocks = [];
  sockD.clear();
  game.sendStats(Dasher);
  check(sockD.last('stats').burrowDash === false, 'WP-4F: sendStats reports burrowDash:false for a squirrel that never turned in main10');
}

// ---------------------------------------------------------------------------
console.log('WP-5A: stamina scales with level + rides the stats payload (#35)');
{
  const { p: St1, sock: skSt1 } = await spawnPlayer('Staminala');
  check(St1.maxStamina === 100, 'WP-5A: a fresh level-1 squirrel has 100 max stamina');
  check(Math.round(St1.stamina) === 100, 'WP-5A: a fresh squirrel joins at full stamina (recompute fills it on join)');
  skSt1.clear();
  game.sendStats(St1);
  check(skSt1.last('stats').maxStamina === 100, 'WP-5A: sendStats carries maxStamina to the client');
  // scale with level: +4 per level past 1
  St1.char.level = 10;
  recompute(St1);
  check(St1.maxStamina === 100 + 4 * 9, `WP-5A: max stamina scales +4/level (L10 → ${St1.maxStamina})`);
  const { p: St0 } = await spawnPlayer('Staminalo');
  check(St1.maxStamina > St0.maxStamina, 'WP-5A: a level-10 char has more max stamina than a level-1 char');
  // a gear/level recompute must NOT refill stamina (only join does)
  St1.stamina = 40;
  recompute(St1);
  check(Math.round(St1.stamina) === 40, 'WP-5A: a mid-session recompute clamps but never refills stamina');
  // regen fills to the SCALED max (not the old flat 100) — HZ-F
  St1.stamina = 0;
  St1.sprinting = false;
  for (let i = 0; i < 140; i++) game.tick();
  check(Math.round(St1.stamina) === St1.maxStamina, `WP-5A: regen fills to the scaled max, not a flat 100 (${Math.round(St1.stamina)}/${St1.maxStamina})`);
  // sprint drain still caps at 0 (never negative) against the scaled max
  St1.stamina = 3;
  St1.sprinting = true;
  for (let i = 0; i < 30; i++) game.tick();
  check(St1.stamina === 0, 'WP-5A: sprint drain floors stamina at 0 (never negative)');
}

// ---------------------------------------------------------------------------
console.log('WP-5B: abilities (gate, cooldown, tailsweep 360°, bellyflop airborne-gate), bite-combo, PROTO 7 (#37)');
{
  check(PROTO >= 7, 'WP-5B: PROTO reached 7 for the Wave 5 combat bundle (>= to survive later bundles)');

  // Use the cellar's first-room spawn — a >=6-tile room, so its centre ±1.3 world units is
  // guaranteed clear floor at ground elevation (the same invariant WP-4F's dash test relies on).
  const cz = S.zones.get('cellar');
  const cs = cz.spawnWorld;
  const drop = (type, dx, dz) => { const e = makeEnemy(type, cs.x + dx, cs.z + dz, 'cellar'); e.hp = e.maxHp = 100000; e.elev = 0; cz.enemies.push(e); return e; };

  const { p: Ab } = await spawnPlayer('Abilitor');
  Ab.char.level = 6; recompute(Ab); // unlocks tailsweep (L3) + bellyflop (L6)
  teleport(Ab, 'cellar', cs.x, cs.z); Ab.elev = 0; Ab.rot = 0; Ab.blocking = false;
  const front = drop('dummy', 0, 1.3);   // in front (+z at rot 0)
  const back = drop('dummy', 0, -1.3);   // directly behind

  // unknown ability key: no damage, no cooldown stamped
  const f0 = front.hp;
  game.handleAbility(Ab, 'not-a-real-ability', 0);
  check(front.hp === f0 && !('not-a-real-ability' in Ab.abilityCds), 'WP-5B: an unknown ability key is rejected (no damage, no cooldown stamped)');

  // tailsweep is a 360° sweep — hits the enemy in FRONT and the one BEHIND (unlike the forward-cone boomerang)
  Ab.abilityCds = {};
  const fb = front.hp, bb = back.hp;
  game.handleAbility(Ab, 'tailsweep', 0);
  check(front.hp < fb && back.hp < bb, 'WP-5B: tailsweep is a 360° AoE — hits enemies in front AND behind');

  // cooldown enforced, then fires again once it clears
  const f1 = front.hp;
  game.handleAbility(Ab, 'tailsweep', 0);
  check(front.hp === f1, 'WP-5B: an ability recast inside its cooldown is rejected (no damage)');
  Ab.abilityCds.tailsweep = Date.now() - 1;
  game.handleAbility(Ab, 'tailsweep', 0);
  check(front.hp < f1, 'WP-5B: the ability fires again once its cooldown clears');

  // level gate — tailsweep is L3, refused for a level-1 squirrel
  const { p: Low } = await spawnPlayer('Lowsquirrel');
  teleport(Low, 'cellar', cs.x, cs.z); Low.elev = 0; Low.rot = 0;
  const lf0 = front.hp;
  game.handleAbility(Low, 'tailsweep', 0);
  check(front.hp === lf0, 'WP-5B: tailsweep is level-gated (L3) — a level-1 squirrel cannot use it');

  // bellyflop only lands mid-air (HZ-B: reuse p.airborneUntil), and a grounded press stamps no cooldown
  Ab.abilityCds = {};
  Ab.airborneUntil = 0;
  const bf0 = back.hp;
  game.handleAbility(Ab, 'bellyflop', 0);
  check(back.hp === bf0 && !('bellyflop' in Ab.abilityCds), 'WP-5B: bellyflop is rejected while grounded (airborne gate, no cooldown cost)');
  Ab.airborneUntil = Date.now() + 1000;
  game.handleAbility(Ab, 'bellyflop', 0);
  check(back.hp < bf0, 'WP-5B: bellyflop lands while airborne (now < airborneUntil)');

  // bite-combo: the 3rd basic MELEE swing within 2.5s lands a +50% finisher, then the counter resets
  const { p: Cb, sock: skCb } = await spawnPlayer('Comboer');
  teleport(Cb, 'cellar', cs.x, cs.z); Cb.elev = 0; Cb.rot = 0; Cb.blocking = false;
  const target = drop('dummy', 0, 1.2);
  Cb.comboHits = 0; Cb.comboAt = 0;
  const realRandom = Math.random; Math.random = () => 0.5; // deterministic roll; 0.5 >= critChance so never crits
  const hitDmgs = [];
  for (let i = 0; i < 3; i++) {
    skCb.clear();
    Cb.lastAttackAt = 0;
    game.handleAttack(Cb, 0);
    hitDmgs.push(skCb.got('ev').find((m) => m.k === 'hit' && m.kind === 'e' && m.tid === target.id).dmg);
  }
  Math.random = realRandom;
  check(hitDmgs[0] === hitDmgs[1], `WP-5B: the first two combo hits deal equal, non-finisher damage (${hitDmgs[0]}, ${hitDmgs[1]})`);
  check(hitDmgs[2] === Math.round(hitDmgs[0] * 1.5), `WP-5B: the 3rd melee swing within 2.5s lands the +50% combo finisher (${hitDmgs[0]}→${hitDmgs[2]})`);
  check(Cb.comboHits === 0, 'WP-5B: the combo counter resets after the finisher fires');
}

// ---------------------------------------------------------------------------
console.log('WP-5D: block — 60% pre-armor mitigation, sprint-cancel, pierce bypass, stamina drain, no-attack (#38)');
{
  const cz = S.zones.get('cellar');
  const cs = cz.spawnWorld;
  const { p: Bk, sock: skBk } = await spawnPlayer('Blocker');
  Bk.char.level = 10; recompute(Bk); // no gear → armor 0 → mitigation 0, isolating the block cut
  teleport(Bk, 'cellar', cs.x, cs.z); Bk.elev = 0; Bk.rot = 0;

  // the move d-array's 6th element drives p.blocking
  Bk.lastMoveAt = Date.now() - 100;
  game.handleMove(Bk, [Bk.x, Bk.z, 0, 0, 0, 1]); // not moving, not sprinting, blocking=1
  check(Bk.blocking === true, 'WP-5D: the move d-array\'s 6th element sets p.blocking');
  // a pre-Wave-5 client sends a 5-element array → blocking undefined → false (HZ-C safe degrade)
  Bk.lastMoveAt = Date.now() - 100;
  game.handleMove(Bk, [Bk.x, Bk.z, 0, 0, 0]);
  check(Bk.blocking === false, 'WP-5D/HZ-C: a five-element (old-client) move array never blocks');

  const realRandom = Math.random; Math.random = () => 0.5; // variance 0.85+0.15 = 1.0 (deterministic)
  // unblocked control hit (armor 0): 100 raw → 100 dealt
  Bk.blocking = false; Bk.hp = Bk.maxHp = 1000; Bk.dead = false;
  game.damagePlayer(Bk, 100, { id: 0 });
  const unblocked = 1000 - Bk.hp;
  // blocked hit: ~60% cut BEFORE armor
  Bk.hp = 1000; Bk.blocking = true; Bk.stamina = 100; skBk.clear();
  game.damagePlayer(Bk, 100, { id: 0 });
  const blocked = 1000 - Bk.hp;
  check(blocked === Math.round(unblocked * 0.4), `WP-5D: blocking cuts incoming damage 60% before armor (${unblocked}→${blocked})`);
  check(Bk.stamina === 100 - 12, `WP-5D: a blocked hit drains stamina (100→${Bk.stamina})`);
  const hitEv = skBk.got('ev').find((m) => m.k === 'hit' && m.kind === 'p' && m.tid === Bk.id);
  check(hitEv && hitEv.blocked === 1, 'WP-5D: a blocked hit is flagged blocked:1 on the hit event (drives the shield flash)');
  // a pierce hit ignores the block entirely
  Bk.hp = 1000; Bk.blocking = true; Bk.stamina = 100;
  game.damagePlayer(Bk, 100, { id: 0, pierce: true });
  check(1000 - Bk.hp === unblocked, `WP-5D: a pierce hit bypasses the block reduction (${1000 - Bk.hp})`);
  Math.random = realRandom;

  // sprinting cancels block (mutually exclusive)
  Bk.lastMoveAt = Date.now() - 100; Bk.stamina = 100;
  game.handleMove(Bk, [Bk.x, Bk.z, 0, 1, 1, 1]); // moving + sprint + blocking → sprint wins
  check(Bk.sprinting === true && Bk.blocking === false, 'WP-5D: sprinting cancels block');

  // can't attack or use an ability while blocking (verify the foe IS reachable first)
  const foe = makeEnemy('dummy', cs.x, cs.z + 1.3, 'cellar'); foe.hp = foe.maxHp = 100000; foe.elev = 0; cz.enemies.push(foe);
  Bk.blocking = false; Bk.lastAttackAt = 0;
  game.handleAttack(Bk, 0);
  check(foe.hp < 100000, 'WP-5D: (precondition) a normal swing reaches the foe');
  const foeHp = foe.hp;
  Bk.lastMoveAt = Date.now() - 100; Bk.stamina = 100;
  game.handleMove(Bk, [Bk.x, Bk.z, 0, 0, 0, 1]); // block on
  Bk.lastAttackAt = 0;
  game.handleAttack(Bk, 0);
  check(foe.hp === foeHp, 'WP-5D: you cannot attack while blocking');
  Bk.abilityCds = {};
  game.handleAbility(Bk, 'tailsweep', 0);
  check(foe.hp === foeHp, 'WP-5D: you cannot use an ability while blocking');

  // block auto-releases when stamina drains to 0
  Bk.blocking = true; Bk.stamina = 5; Bk.hp = 1000;
  game.damagePlayer(Bk, 50, { id: 0 }); // drains 12 > 5 remaining → stamina 0 → release
  check(Bk.stamina === 0 && Bk.blocking === false, 'WP-5D: block auto-releases when stamina drains to 0');
}

// ---------------------------------------------------------------------------
console.log('WP-5E: enemy susceptibilities — vuln multipliers + vulnhit floater + dungbeetle crack (#40)');
{
  const cz = S.zones.get('cellar');
  const cs = cz.spawnWorld;
  const { p: Vp, sock: skV } = await spawnPlayer('Vulnhunter');
  Vp.char.level = 6; recompute(Vp); // fists; L6 unlocks bellyflop (slam)
  Vp.char.acorns = 5; // acorn-throw is acorns-as-ammo (HZ-D resolved) — stock the pouch for the ranged-vuln check below
  teleport(Vp, 'cellar', cs.x, cs.z); Vp.elev = 0; Vp.rot = 0; Vp.blocking = false;
  const realRandom = Math.random; Math.random = () => 0.5; // deterministic roll, never crits → every hit rolls the same base
  const hitOf = (id) => skV.got('ev').find((m) => m.k === 'hit' && m.kind === 'e' && m.tid === id)?.dmg;
  const vulnOf = (id) => skV.got('ev').find((m) => m.k === 'vulnhit' && m.tid === id);

  // --- dungbeetle: resists melee 0.6×, cracks under slam 2.0× (then normalizes), + vulnhit floater
  cz.enemies.length = 0; // isolate: only our controlled enemies get hit / consume rolls
  const ctrl = makeEnemy('fieldmouse', cs.x, cs.z + 1.3, 'cellar'); ctrl.hp = ctrl.maxHp = 100000; ctrl.elev = 0; cz.enemies.push(ctrl);
  const beetle = makeEnemy('dungbeetle', cs.x, cs.z + 1.3, 'cellar'); beetle.hp = beetle.maxHp = 100000; beetle.elev = 0; cz.enemies.push(beetle);
  // one melee swing hits both — the no-vuln control gives the raw rolled base
  Vp.comboHits = 0; Vp.lastAttackAt = 0; skV.clear();
  game.handleAttack(Vp, 0);
  const base = hitOf(ctrl.id);
  check(base > 0, 'WP-5E: (setup) a no-vuln control reports the raw rolled base damage');
  check(hitOf(beetle.id) === Math.round(base * 0.6), `WP-5E: dungbeetle resists melee 0.6× (${base}→${hitOf(beetle.id)})`);
  const vr = vulnOf(beetle.id);
  check(vr && Math.abs(vr.mult - 0.6) < 1e-9, 'WP-5E: a resisted hit broadcasts vulnhit with mult<1 ("resisted!")');
  // a slam CRACKS it: 2.0× damage, a vulnhit mult=2 (the "CRACKED!" trigger), and it opens the window
  Vp.airborneUntil = Date.now() + 2000; Vp.abilityCds = {}; skV.clear();
  game.handleAbility(Vp, 'bellyflop', 0); // category 'slam'
  check(hitOf(beetle.id) === Math.round(base * 2.0), `WP-5E: dungbeetle cracks under slam 2.0× (${base}→${hitOf(beetle.id)})`);
  const vc = vulnOf(beetle.id);
  check(vc && vc.mult === 2, 'WP-5E: the slam broadcasts vulnhit mult=2 (the CRACKED floater)');
  check(beetle.cracked && beetle.cracked > Date.now(), 'WP-5E: the slam opens the beetle\'s crack window');
  // while cracked, melee is NORMALIZED (no resist, no floater)
  Vp.comboHits = 0; Vp.lastAttackAt = 0; skV.clear();
  game.handleAttack(Vp, 0);
  check(hitOf(beetle.id) === base, `WP-5E: while cracked the beetle takes full normalized melee damage (${hitOf(beetle.id)})`);
  check(!vulnOf(beetle.id), 'WP-5E: a normalized (cracked) hit broadcasts no vulnhit');

  // --- spiderling: weak to aoe 1.4× (via tailsweep)
  cz.enemies.length = 0;
  const spid = makeEnemy('spiderling', cs.x, cs.z + 1.3, 'cellar'); spid.hp = spid.maxHp = 100000; spid.elev = 0; cz.enemies.push(spid);
  Vp.abilityCds = {}; skV.clear();
  game.handleAbility(Vp, 'tailsweep', 0); // category 'aoe'
  check(hitOf(spid.id) === Math.round(base * 1.4), `WP-5E: spiderling is weak to aoe 1.4× (${base}→${hitOf(spid.id)})`);
  check(vulnOf(spid.id)?.mult === 1.4, 'WP-5E: an aoe weakness broadcasts vulnhit mult=1.4');

  // --- bat: punished by melee 1.2×, evasive vs ranged 0.6×
  cz.enemies.length = 0;
  const bat = makeEnemy('bat', cs.x, cs.z + 1.3, 'cellar'); bat.hp = bat.maxHp = 100000; bat.elev = 0; cz.enemies.push(bat);
  Vp.comboHits = 0; Vp.lastAttackAt = 0; skV.clear();
  game.handleAttack(Vp, 0); // melee
  check(hitOf(bat.id) === Math.round(base * 1.2), `WP-5E: bat is punished by melee 1.2× (${base}→${hitOf(bat.id)})`);
  Vp.abilityCds = {}; skV.clear();
  game.handleAbility(Vp, 'acorn-throw', 0); // category 'ranged'
  check(hitOf(bat.id) === Math.round(base * 0.6), `WP-5E: bat is evasive vs ranged 0.6× (${base}→${hitOf(bat.id)})`);
  Math.random = realRandom;
}

// ---------------------------------------------------------------------------
console.log('Acorn-throw: acorns-as-ammo (HZ-D resolved, Robin\'s call: 1 throw = 1 acorn) (#37)');
{
  const cz = S.zones.get('cellar');
  const cs = cz.spawnWorld;
  const { p: At, sock: skAt } = await spawnPlayer('Acorntosser');
  teleport(At, 'cellar', cs.x, cs.z); At.elev = 0; At.rot = 0; At.blocking = false;
  cz.enemies.length = 0; // isolate: earlier blocks (WP-5E) leave controlled enemies at this same spot
  const foe = makeEnemy('dummy', cs.x, cs.z + 1.3, 'cellar'); foe.hp = foe.maxHp = 100000; foe.elev = 0; cz.enemies.push(foe);

  // a successful throw spends exactly 1 acorn, deals damage, and mirrors the new count via 'stats'
  At.char.acorns = 3;
  At.abilityCds = {}; skAt.clear();
  const foeHp0 = foe.hp;
  game.handleAbility(At, 'acorn-throw', 0);
  check(At.char.acorns === 2, `Acorn-throw: a successful throw consumes exactly 1 acorn (3→${At.char.acorns})`);
  check(foe.hp < foeHp0, 'Acorn-throw: (precondition) the throw actually lands on a reachable foe');
  const statsMsg = skAt.got('stats').find((m) => m.acorns === 2);
  check(!!statsMsg, 'Acorn-throw: a successful throw sends `stats` so the HUD acorn count updates immediately');
  check('acorn-throw' in At.abilityCds, 'Acorn-throw: a successful throw starts the cooldown');

  // at 0 acorns: rejected with a toast, no damage, no cooldown consumed, acorns stay at 0
  At.char.acorns = 0;
  At.abilityCds = {}; skAt.clear();
  const foeHp1 = foe.hp;
  game.handleAbility(At, 'acorn-throw', 0);
  check(foe.hp === foeHp1, 'Acorn-throw: a throw at 0 acorns deals no damage');
  check(At.char.acorns === 0, 'Acorn-throw: a rejected throw leaves the acorn count at 0 (no negative spend)');
  check(!('acorn-throw' in At.abilityCds), 'Acorn-throw: a rejected (0-acorn) throw does NOT start the cooldown');
  const toastMsg = skAt.got('toast').find((m) => /out of acorns/i.test(m.msg));
  check(!!toastMsg, 'Acorn-throw: 0 acorns rejects with an "Out of acorns!" toast');
}

// ---------------------------------------------------------------------------
console.log('WP-5F: weapon niche (wbase.vs) — situational, applied AFTER enemy vuln, multiplicative (#42)');
{
  const cz = S.zones.get('cellar');
  const cs = cz.spawnWorld;
  const { p: Wp, sock: skW } = await spawnPlayer('Nichehunter');
  Wp.char.level = 6;
  addItem(Wp.char, { b: 'acornMace', r: 0, s: 1 }); // vs:{slam:1.25}
  game.equipFromSlot(Wp, Wp.char.inv.findIndex((s) => s && s.b === 'acornMace'));
  teleport(Wp, 'cellar', cs.x, cs.z); Wp.elev = 0; Wp.rot = 0; Wp.blocking = false;
  const realRandom = Math.random; Math.random = () => 0.5;
  const hitOf = (id) => skW.got('ev').find((m) => m.k === 'hit' && m.kind === 'e' && m.tid === id)?.dmg;

  cz.enemies.length = 0;
  const ctrl = makeEnemy('fieldmouse', cs.x, cs.z + 1.3, 'cellar'); ctrl.hp = ctrl.maxHp = 100000; ctrl.elev = 0; cz.enemies.push(ctrl);
  const beetle = makeEnemy('dungbeetle', cs.x, cs.z + 1.3, 'cellar'); beetle.hp = beetle.maxHp = 100000; beetle.elev = 0; cz.enemies.push(beetle);

  // basic MELEE swing: the acorn-mace has no vs.melee, so the no-vuln control takes the raw base
  Wp.comboHits = 0; Wp.lastAttackAt = 0; skW.clear();
  game.handleAttack(Wp, 0);
  const maceBase = hitOf(ctrl.id);
  check(maceBase > 0, 'WP-5F: (setup) the acorn-mace melee base (no melee niche) is captured');

  // BELLYFLOP (slam) on a no-vuln foe: only the weapon niche applies → +25%, proving it hits slam not melee
  Wp.airborneUntil = Date.now() + 2000; Wp.abilityCds = {}; skW.clear();
  game.handleAbility(Wp, 'bellyflop', 0);
  check(hitOf(ctrl.id) === Math.round(maceBase * 1.25), `WP-5F: the acorn-mace's vs.slam 1.25 boosts slam damage on a no-vuln foe (${maceBase}→${hitOf(ctrl.id)})`);
  check(hitOf(ctrl.id) > maceBase, 'WP-5F: the niche rewards the slam ability but NOT the mace\'s own basic melee swing');

  // stacking: enemy vuln (dungbeetle slam 2.0×) × weapon niche (1.25×) = 2.5×, multiplicative, in that order
  check(hitOf(beetle.id) === Math.round(maceBase * 2.5), `WP-5F: enemy vuln (2.0×) × weapon niche (1.25×) stack multiplicatively = 2.5× (${maceBase}→${hitOf(beetle.id)})`);
  Math.random = realRandom;
}

// ---------------------------------------------------------------------------
// WP-F: talking to an author-defined custom townsfolk NPC returns its idle line via the
// REAL interaction path (game.handleInteract), and — even when the level data tried to
// make it a shop — it CANNOT open a shop/quest/bank. Proves the townsfolk-only allowlist
// end-to-end, not just at the sanitizer unit level.
console.log('WP-F: custom townsfolk NPC dialog');
{
  // Author a custom NPC into 'glade' (a safe, quiet zone) via a baked level fixture, then
  // rebuild that one zone so it spawns through the normal buildOneZone path.
  const base = generateZone('glade', S.worldSeed);
  const sp = base.spawn;
  base.pois = base.pois || {};
  base.pois.npcs = { ...(base.pois.npcs || {}), custom_rowan_x: { tx: sp.tx, ty: sp.ty, custom: { name: 'Rowan', title: 'Baker', idle: 'Fresh acorn bread, still warm!', kind: 'shop', look: { fur: 4, hat: 'apron' } } } };
  registerBakedLevel('glade', JSON.parse(JSON.stringify(serializeDungeon(base))));
  const zone = buildOneZone('glade', S.worldSeed);
  S.zones.set('glade', zone);
  const rowan = zone.npcs.find((n) => n.key === 'custom_rowan_x');
  check(!!rowan, 'custom townsfolk spawns into the zone from level data');
  check(rowan && rowan.def.kind === 'townsfolk', 'custom NPC kind is townsfolk even though the level asked for a shop');
  check(rowan && rowan.def.name === 'Rowan' && !rowan.def.stock, 'custom NPC keeps its name and has no shop stock');

  const { p: T, sock: sockT } = await spawnPlayer('BreadFan');
  game.placeInZone(T, 'glade');
  T.x = rowan.x; T.z = rowan.z; T.elev = rowan.elev || 0; T.dead = false;
  sockT.clear();
  game.handleInteract(T, rowan.id);
  const toast = sockT.last('toast');
  check(!!toast && toast.msg.includes('Fresh acorn bread'), 'talking to the custom townsfolk returns its idle line (the real dialog path)');
  check(sockT.got('shop').length === 0, 'custom townsfolk can NOT open a shop');
  check(sockT.got('dialog').length === 0 && sockT.got('bank').length === 0, 'custom townsfolk can NOT offer a quest or bank');
}

// ---------------------------------------------------------------------------
// Character Specs sheet (#36): the panel and the server must agree on every number.
// computeSpecs() is the exact helper the client panel renders from (public/js/ui.js
// renderSpecs → main.js specsData → computeSpecs), so asserting it against damage/armor
// math derived straight from itemStats()/armorMitigation() proves the sheet shows TRUE
// numbers — not a drifting hand-typed copy.
console.log('character specs sheet');
{
  const { p: Spec } = await spawnPlayer('SpecRat');
  // Known fixture: a melee weapon with a slam vs-niche + two armor pieces, all fixed seeds so the
  // rolls are deterministic. Level 8 unlocks all three abilities (tailsweep L3, bellyflop L6).
  Spec.char.level = 8;
  for (let i = 0; i < Spec.char.inv.length; i++) Spec.char.inv[i] = null;
  const wItem = { b: 'oakCrusher', r: 2, s: 7 };   // vs: { slam: 1.2 }
  const bItem = { b: 'nutshellPlate', r: 2, s: 42 };
  const hItem = { b: 'nutshellHelm', r: 1, s: 5 };
  Spec.char.equip = { weapon: wItem, body: bItem, head: hItem, charm: null };
  recompute(Spec); // refresh totals/maxHp/maxStamina for the new level + gear

  const specs = computeSpecs({
    level: Spec.char.level, equip: Spec.char.equip,
    hp: Spec.hp, maxHp: Spec.maxHp, stamina: Spec.stamina, maxStamina: Spec.maxStamina,
    xp: Spec.char.xp, xpNeeded: game.nextXp(Spec.char.level),
    acorns: Spec.char.acorns, deepest: Spec.char.deepest || 0, dashUnlocked: false,
  });

  // --- expected numbers derived straight from the source math (itemStats / armorMitigation) ---
  const ws = itemStats(wItem);
  const ap = 2 * Spec.char.level;
  const expMin = ws.dmgMin + ap;
  const expMax = ws.dmgMax + ap;
  const expSwing = BASE_SWING_SECS / ws.spd;
  const expDps = ((expMin + expMax) / 2) / expSwing;
  const near = (a, b) => Math.abs(a - b) < 1e-9;

  check(specs.offense.weaponName === 'Oakheart Crusher', 'specs: weapon name');
  check(specs.offense.dmgMin === expMin && specs.offense.dmgMax === expMax, 'specs: per-hit damage = weapon roll + 2×level attack power');
  check(near(specs.offense.swingSecs, expSwing), 'specs: swing time = BASE_SWING_SECS / spd');
  check(near(specs.offense.dps, expDps), 'specs: DPS matches itemStats-derived value');

  // DPS also equals the server's own per-swing behaviour: the attack cooldown is BASE_ATTACK_MS/spd.
  check(near(specs.offense.spd, ws.spd), 'specs: attack speed mirrors the weapon spd');

  // Armor mitigation must be the identical curve the server applies in damagePlayer().
  const expArmor = itemStats(bItem).armor + itemStats(hItem).armor;
  const expMit = armorMitigation(expArmor, Spec.char.level);
  check(specs.defense.armor === expArmor, 'specs: total armor sums the equipped pieces');
  check(near(specs.defense.mitigation, expMit), 'specs: mitigation % = armorMitigation(armor, sameLevel)');
  check(specs.defense.blockReduction === 0.6, 'specs: block reduction is 60%');

  // Abilities roll the same hit as a basic swing; the oakCrusher slam-niche (1.2×) boosts belly-flop only.
  const bf = specs.offense.abilities.find((a) => a.k === 'bellyflop');
  const ts = specs.offense.abilities.find((a) => a.k === 'tailsweep');
  check(bf.unlocked && bf.cdMs === 500, 'specs: belly-flop unlocked at L8, 0.5s cd (W6-A2: stamina-gated, no long timer)');
  check(bf.niche === 1.2 && bf.dmgMin === Math.round(expMin * 1.2), 'specs: belly-flop gets the weapon slam niche (×1.2)');
  check(ts.niche === null && ts.dmgMin === expMin, 'specs: tail-sweep (aoe) gets NO niche from a slam weapon');

  // Mobility + progression pass-through. (r2 gear may roll a move-speed affix, so derive the
  // expected walk speed from gearTotals rather than assuming a bare base.)
  const expWalk = 7 * (1 + (gearTotals(Spec.char.equip).moveSpeed || 0));
  check(near(specs.mobility.walkSpeed, expWalk) && near(specs.mobility.sprintSpeed, expWalk * 1.6), 'specs: move speed = 7×(1+moveSpeed), sprint ×1.6');
  check(specs.progression.level === 8 && specs.progression.xpNeeded === game.nextXp(8), 'specs: progression level + xp-needed');

  // Locked-ability sanity: a fresh L1 squirrel sees belly-flop/tail-sweep locked.
  const low = computeSpecs({ level: 1, equip: {} });
  check(!low.offense.abilities.find((a) => a.k === 'bellyflop').unlocked, 'specs: belly-flop locked at L1');
  check(low.offense.weaponName === 'Paws (unarmed)' && low.offense.dmgMin === 4 + 2, 'specs: unarmed L1 = fists (4) + 2 power');
}

// ---------------------------------------------------------------------------
console.log('Sqwarriors (#43): hire economy, follow, assist (no loot/xp theft), travel, knockout, party gate');
{
  const { p: OW, sock: OS } = await spawnPlayer('MercLord');
  OW.char.level = 5;
  recompute(OW);
  OW.char.acorns = 500;
  game.placeInZone(OW, 'drey');
  const cap = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  check(!!cap, 'the Sqwarrior Captain (merc NPC) exists in the Drey');
  // stand next to the Captain (proximity + same layer are enforced by handleHire)
  OW.x = cap.x; OW.z = cap.z; OW.elev = cap.elev;

  // --- Interact opens the hire panel ---
  OS.clear();
  game.handleInteract(OW, cap.id);
  const mercMsg = OS.last('merc');
  check(mercMsg && mercMsg.tiers.length >= 2 && !mercMsg.hired, 'talking to the Captain sends a merc panel with tiers, not-yet-hired');

  // --- Hire: acorns deducted, companion spawns ---
  const before = OW.char.acorns;
  game.handleHire(OW, 'veteran');
  const comp = companionOf(OW);
  check(!!comp, 'hiring a veteran spawns a companion at the owner');
  check(OW.char.acorns === before - MERC_TIERS.veteran.cost, `hire deducted ${MERC_TIERS.veteran.cost} acorns`);
  check(comp.maxHp > 0 && comp.dmg > 0 && comp.hp === comp.maxHp, 'companion has scaled hp/dmg, spawns at full hp');
  // second hire refused (one at a time)
  const acAfter = OW.char.acorns;
  game.handleHire(OW, 'recruit');
  check(companionOf(OW) === comp && OW.char.acorns === acAfter, 'cannot hire a second companion (no double-spend)');

  // --- Travel: the companion follows its owner across zones ---
  game.travel(OW, 'cellar');
  check(comp.zoneId === 'cellar', 'zone travel brings the companion along (zoneId follows owner)');
  const cz = S.zones.get('cellar');
  OW.x = cz.spawnWorld.x; OW.z = cz.spawnWorld.z; OW.elev = 0; OW.dead = false; OW.hp = OW.maxHp;

  // --- Follow: the idle companion advances toward its owner over ticks ---
  comp.x = OW.x + 12; comp.z = OW.z; comp.elev = OW.elev; comp.targetId = 0;
  const dist0 = Math.hypot(comp.x - OW.x, comp.z - OW.z);
  let now = Date.now();
  for (let i = 0; i < 12; i++) { now += 150; tickCompanions(cz, now, 0.15); }
  const dist1 = Math.hypot(comp.x - OW.x, comp.z - OW.z);
  check(dist1 < dist0 - 2, `companion follows: closed distance ${dist0.toFixed(1)}→${dist1.toFixed(1)}`);

  // --- Climb interaction (Locomotion P1 ✕ #43): a companion can't climb. When the owner latches
  // to a wall and rises, the companion must hold its own ground height and wait below — never
  // ride owner.elev up into mid-air, and never snap onto the owner mid-wall, and never crash. ---
  // Place the companion far enough behind that a NON-climbing owner would trigger the teleport-snap
  // (>22u): while the owner is climbing that snap must be suppressed, so the companion stays grounded.
  comp.x = OW.x + 30; comp.z = OW.z; comp.elev = 0; comp.targetId = 0;
  OW.climbing = true; OW.elev = 14;          // owner latched, high up the face
  now += 200; tickCompanions(cz, now, 0.2);
  check(comp.elev < 1, `climbing owner does not lift the companion off the ground (comp.elev ${comp.elev.toFixed(1)} stays grounded, not ${OW.elev})`);
  check(comp.x > OW.x + 5, 'companion is NOT teleport-snapped onto a climbing owner (it waits below, off the wall)');
  OW.climbing = false; OW.elev = 0;          // owner tops out / drops back to the ground
  comp.x = OW.x + 3;                          // back within follow range on shared ground
  now += 200; tickCompanions(cz, now, 0.2);
  check(comp.elev === (OW.elev || 0), 'once the owner is back on the ground the companion rides the shared layer again');

  // --- Assist + share cap: the companion damages the owner's aggressor, credited to the owner ---
  const foe = makeEnemy('rat', OW.x + 0.5, OW.z, 'cellar');
  foe.hp = 5000; foe.maxHp = 5000; // a punching bag so the fight doesn't end mid-assertion
  foe.targetId = OW.id;            // aggroed on the owner (the only thing a companion will engage)
  foe.dmgBy = { [OW.id]: 200 };    // the owner has already landed real hits (so the share cap allows help)
  foe.compDmg = 0;
  cz.enemies.push(foe);
  comp.x = foe.x - 0.5; comp.z = foe.z; comp.targetId = 0;
  const kills0 = OW.char.kills;
  for (let i = 0; i < 40; i++) { now += 200; comp.nextAttackAt = 0; foe.targetId = OW.id; tickCompanions(cz, now, 0.2); }
  check(foe.compDmg > 0 && foe.hp < foe.maxHp, 'companion assists: it damages the owner\'s aggressor');
  const total = Object.values(foe.dmgBy).reduce((a, b) => a + b, 0);
  check(foe.compDmg / total <= 0.351, `damage-share cap holds: companion share ${(100 * foe.compDmg / total).toFixed(0)}% ≤ 35%`);
  check(foe.dmgBy[OW.id] > foe.compDmg, 'kill credit ledger is the owner\'s (dmgBy[owner] includes + exceeds the companion\'s share)');

  // --- No loot/xp theft: the companion lands the killing blow, the OWNER gets the kill ---
  foe.hp = 1;                        // one companion swing finishes it
  foe.dmgBy = { [OW.id]: 100000 };   // plenty of owner damage on the ledger so the cap permits this hit
  foe.compDmg = 0;
  foe.targetId = OW.id;
  comp.nextAttackAt = 0;
  now += 200; tickCompanions(cz, now, 0.2);
  check(foe.dead && OW.char.kills === kills0 + 1, 'companion\'s killing blow credits the KILL to the owner (no theft)');

  // --- Never initiates: an enemy NOT aggroed on the owner is ignored ---
  const bystander = makeEnemy('rat', OW.x + 0.5, OW.z, 'cellar');
  bystander.targetId = 0; // not aggroed on anyone
  cz.enemies.push(bystander);
  comp.x = bystander.x - 0.5; comp.z = bystander.z; comp.targetId = 0;
  const bhp = bystander.hp;
  for (let i = 0; i < 10; i++) { now += 200; comp.nextAttackAt = 0; tickCompanions(cz, now, 0.2); }
  check(bystander.hp === bhp && comp.targetId === 0, 'companion never initiates: ignores an enemy not aggroed on its owner');

  // --- Knockout: enemy blows soaked by the companion knock it out, and it despawns ---
  const rand = Math.random;
  Math.random = () => 0; // deterministic: always intercept, zero damage variance
  const killer = makeEnemy('rat', OW.x, OW.z, 'cellar');
  killer.targetId = OW.id;
  cz.enemies.push(killer);
  comp.x = OW.x; comp.z = OW.z; comp.hp = 8; // low enough that a couple of soaked hits finish it
  let knocked = false;
  for (let i = 0; i < 60 && !knocked; i++) {
    now += 200;
    killer.nextAttackAt = 0; killer.targetId = OW.id;
    OW.hp = OW.maxHp; OW.dead = false; // keep the owner up so the enemy keeps swinging
    tickEnemies(cz, now, 0.2);
    if (!companionOf(OW)) knocked = true;
  }
  check(knocked, 'a knocked-out companion despawns (owner must re-hire)');
  check(OW.hp === OW.maxHp, 'body-block: the owner took no damage while the companion soaked the hits');
  Math.random = rand;

  // --- Re-hire after knockout + logout despawn ---
  game.placeInZone(OW, 'drey');
  const cap2 = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  OW.x = cap2.x; OW.z = cap2.z; OW.elev = cap2.elev; OW.char.acorns = 500;
  game.handleHire(OW, 'recruit');
  check(!!companionOf(OW), 're-hire after knockout works');
  game.leaveWorld(OW);
  check(OW.companionId === 0, 'logout despawns the companion (companionId cleared)');
}

{
  // --- Party-size gate: a party of 3 cannot hire ---
  const A = (await spawnPlayer('BandA')).p;
  const B = (await spawnPlayer('BandB')).p;
  const C = (await spawnPlayer('BandC')).p;
  for (const x of [A, B, C]) { x.char.acorns = 500; game.placeInZone(x, 'drey'); }
  // form a 3-party: A invites B and C
  handleParty(A, { a: 'invite', name: 'BandB' }); handleParty(B, { a: 'accept' });
  handleParty(A, { a: 'invite', name: 'BandC' }); handleParty(C, { a: 'accept' });
  const capN = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  A.x = capN.x; A.z = capN.z; A.elev = capN.elev;
  const ac0 = A.char.acorns;
  game.handleHire(A, 'recruit');
  check(!companionOf(A) && A.char.acorns === ac0, 'party of 3 is refused a sqwarrior (no spend, no spawn)');
  // a duo (party of 2) is allowed
  handleParty(C, { a: 'leave' });
  game.handleHire(A, 'recruit');
  check(!!companionOf(A), 'a duo (party of 2) may hire a sqwarrior');
  game.leaveWorld(A); game.leaveWorld(B); game.leaveWorld(C);
}

// ---------------------------------------------------------------------------
console.log('#18 emotes: broadcast, guards, sit-clears-on-move');
{
  const { p: E, sock: sockE } = await spawnPlayer('Emoter');
  const { p: W, sock: sockW } = await spawnPlayer('Watcher');
  teleport(E, 'drey', 60, 60);
  teleport(W, 'drey', 61, 60); // same zone → hears E's emote broadcasts
  const emotesTo = (sock, kind) => sock.got('ev').filter((m) => m.k === 'emote' && (kind === undefined || m.emote === kind));

  // (a) a /dance command broadcasts {t:'ev',k:'emote',emote:'dance'} to the zone
  sockE.clear(); sockW.clear();
  check(game.handleChatCommand(E, '/dance') === true, 'a /dance command is consumed (not shouted as chat)');
  const danceEv = emotesTo(sockW, 'dance')[0];
  check(!!danceEv && danceEv.id === E.id, 'a /dance broadcasts an emote ev to nearby squirrels');
  check(E.emote === null, 'a timed emote (dance) is fire-and-forget — no persistent server state');

  // (b) unknown /commands are NOT emotes and fall through to chat broadcast
  check(game.handleChatCommand(E, '/wiggle') === false, 'an unknown emote-ish command falls through (returns false)');

  // (c) guards mirror handleAbility: a dead squirrel can't emote (silent no-op, still consumed)
  sockW.clear();
  E.dead = true;
  check(game.handleChatCommand(E, '/wave') === true, 'a dead squirrel\'s /wave is still consumed (not shouted)');
  check(emotesTo(sockW).length === 0, 'a dead squirrel broadcasts no emote');
  E.dead = false;

  // (d) a blocking squirrel can't emote either
  sockW.clear();
  E.blocking = true;
  check(game.handleChatCommand(E, '/wave') === true, 'a blocking squirrel\'s /wave is consumed');
  check(emotesTo(sockW).length === 0, 'a blocking squirrel broadcasts no emote');
  E.blocking = false;

  // (e) /sit persists server-side; moving clears it and broadcasts the clear
  sockW.clear();
  game.handleChatCommand(E, '/sit');
  check(E.emote === 'sit', 'sit is the one persistent emote — stored on the player');
  check(!!emotesTo(sockW, 'sit')[0], 'sit broadcasts its emote ev');
  sockW.clear();
  E.lastMoveAt = Date.now() - 100;
  game.handleMove(E, [E.x + 0.4, E.z, 0, 1]); // moving=1 → sit ends
  check(E.emote === null, 'sit clears the instant the squirrel actually moves (like a released block)');
  const clearEv = sockW.got('ev').filter((m) => m.k === 'emote' && m.emote === null)[0];
  check(!!clearEv && clearEv.id === E.id, 'the sit-clear broadcasts an emote ev with emote:null so remotes drop the pose');

  // (f) an idle move heartbeat (moving=0) must NOT clear a sit
  game.handleChatCommand(E, '/sit');
  sockW.clear();
  E.lastMoveAt = Date.now() - 100;
  game.handleMove(E, [E.x, E.z, 0, 0]); // moving=0, same spot → still sitting
  check(E.emote === 'sit', 'a stationary heartbeat (moving=0) does not end a sit');

  // (g) a real action (attack) also ends a persistent sit
  E.lastAttackAt = 0; E.blocking = false;
  game.handleAttack(E, 0);
  check(E.emote === null, 'attacking ends a persistent sit (any real action clears it)');

  // (h) Locomotion P1 union: a latched climber can't emote (guard mirrors dead/blocking)
  sockW.clear();
  E.climbing = true;
  check(game.handleChatCommand(E, '/wave') === true, 'a climbing squirrel\'s /wave is still consumed (not shouted)');
  check(emotesTo(sockW).length === 0, 'a climbing squirrel broadcasts no emote (silently consumed)');
  E.climbing = false;
}

// ---------------------------------------------------------------------------
// X-8 · LIE-DOWN (the tail-curl pose's wire contract). The curl itself is geometry and is measured
// in test/restcurl.mjs; what matters HERE is that the lie-down a second client sees is the same
// lie-down the sleeper is in — the pose must start AND end on every screen, or one player walks
// away while everyone else is still rendering a curled ghost. Both lie-down kinds ride the EXISTING
// additive 'emote' ev, so this pins a contract on what already shipped; there is no new wire shape.
console.log('X-8 lie-down: /sleep + curlnap replicate their start AND their end');
{
  const { p: S } = await spawnPlayer('Curlsleeper');
  const { p: O, sock: sockO } = await spawnPlayer('Curlwatcher');
  teleport(S, 'drey', 60, 60);
  teleport(O, 'drey', 61, 60); // same zone → sees S's lie-down
  const seen = (kind) => sockO.got('ev').filter((m) => m.k === 'emote' && m.id === S.id && m.emote === kind);

  // (a) /sleep is a PERSISTENT lie-down, and the onlooker is told it started
  sockO.clear();
  check(game.handleChatCommand(S, '/sleep') === true, '/sleep is consumed as an emote (not shouted as chat)');
  check(S.emote === 'sleep', '/sleep persists server-side — the lie-down is real state, not a timed flourish');
  check(seen('sleep').length === 1, 'a second client is told the lie-down STARTED');

  // (b) ...and told it ended, the instant the sleeper actually moves
  sockO.clear();
  S.lastMoveAt = Date.now() - 100;
  game.handleMove(S, [S.x + 0.4, S.z, 0, 1]); // moving=1 → any movement input stands you up
  check(S.emote === null, 'movement stands the sleeper up (server-side, so it cannot desync)');
  check(seen(null).length === 1, 'a second client is told the lie-down ENDED — nobody keeps rendering the curl');

  // (c) a stationary heartbeat must NOT wake the sleeper (you can nap while parked)
  game.handleChatCommand(S, '/sleep');
  S.lastMoveAt = Date.now() - 100;
  game.handleMove(S, [S.x, S.z, 0, 0]); // moving=0, same spot
  check(S.emote === 'sleep', 'a stationary heartbeat does not end a lie-down');

  // (d) every other "real action" path ends it too — the curl must never survive an action
  S.emote = 'sleep'; S.lastAttackAt = 0; S.blocking = false;
  game.handleAttack(S, 0);
  check(S.emote === null, 'attacking ends a lie-down');
  S.emote = 'sleep';
  game.handleJump(S);
  check(S.emote === null, 'jumping ends a lie-down');

  // (e) curlnap — the INVOLUNTARY long-idle lie-down — is persistent on the SAME path, so the pose
  //     and its release are identical whether the player asked for it or just drifted into it.
  S.emote = 'curlnap';
  sockO.clear();
  S.lastMoveAt = Date.now() - 100;
  game.handleMove(S, [S.x + 0.4, S.z, 0, 1]);
  check(S.emote === null, 'movement also ends an involuntary curlnap');
  check(seen(null).length === 1, 'a second client is told the curlnap ended too');
}

// ---------------------------------------------------------------------------
// Drey ambient patrols (#3 + LIVING DREY P12-3): five walkers now stroll hand-authored
// loops, pausing at posts; talking to one returns a varied idle line via the real dialog
// path AND stops the walker while you talk; the spawn phases are desynchronised so the
// plaza never reads as clockwork; and no other zone grows a patrol.
console.log('drey patrols (#3 + living drey P1)');
{
  const dz = S.zones.get('drey');
  const guards = dz.npcs.filter((n) => n.patrol);
  check(guards.length === 5, 'five walkers spawn in the drey with patrol state (2 Drey Watch + 3 strollers)');
  const STROLLERS = ['cobb', 'rill', 'sorrel'];
  const strollers = STROLLERS.map((k) => dz.npcs.find((n) => n.key === k));
  check(strollers.every(Boolean), `all three LIVING DREY strollers are present (${STROLLERS.join(', ')})`);
  check(strollers.every((n) => n.def.kind === 'townsfolk'), 'every stroller is flavor townsfolk — never a shop/bank/quest');
  check(strollers.every((n) => n.elev === 0), 'every stroller starts on the ground plaza (elev 0)');
  check(strollers.every((n) => publicNpc(n).patrol === 1), 'publicNpc marks every stroller as a patrol so the client interpolates + walk-animates it');
  check(strollers.every((n) => n.patrol.wps.length > 1 && Array.isArray(n.def.idlePool) && n.def.idlePool.length >= 5),
    'every stroller has a real loop and a 5+ line idlePool');
  // Legibility (§2): a passer-by must READ as a passer-by, so each has its own silhouette.
  check(new Set(strollers.map((n) => `${n.def.look.fur}/${n.def.look.hat || 'bare'}`)).size === 3,
    'the three strollers are visually distinct from each other (fur + headwear)');
  const bramble = dz.npcs.find((n) => n.key === 'bramble');
  const thistle = dz.npcs.find((n) => n.key === 'thistle');
  check(!!bramble && !!thistle, 'both guards (bramble + thistle) are present');
  check(bramble.def.kind === 'townsfolk' && thistle.def.kind === 'townsfolk', 'guards are flavor townsfolk — never shop/bank/quest');
  check(bramble.patrol.wps.length === 4 && thistle.patrol.wps.length === 4, 'each guard has a 4-waypoint loop');
  check(bramble.elev === 0 && thistle.elev === 0, 'guards start on the ground plaza (elev 0)');
  // publicNpc is what reaches the client: the patrol flag + worn gear must ride along.
  const pub = publicNpc(bramble);
  check(pub.patrol === 1 && !!pub.eq && Array.isArray(pub.eq.h), 'publicNpc marks the guard as a patrol and carries its nutshell gear');

  // Positions advance along the loop over ticks. Snap Bramble onto its first post,
  // arm a walk, and tick real time forward — it must leave the post toward waypoint 1.
  const g = bramble;
  g.x = g.patrol.wps[0].x; g.z = g.patrol.wps[0].z;
  g.patrol.idx = 0; g.patrol.mode = 'walk'; g.patrol.pauseUntil = 0;
  const start = { x: g.x, z: g.z };
  const tgt = g.patrol.wps[1];
  for (let i = 0; i < 30; i++) game.tick(); // ~3s of walking
  const movedDist = Math.hypot(g.x - start.x, g.z - start.z);
  check(movedDist > 0.5, `patrol advances along its loop over ticks (moved ${movedDist.toFixed(2)}u)`);
  check(Math.hypot(g.x - tgt.x, g.z - tgt.z) < Math.hypot(start.x - tgt.x, start.z - tgt.z), 'movement heads toward the next waypoint, not away');

  // Pauses at posts: snap right onto a post with a live dwell and confirm it holds still.
  g.x = g.patrol.wps[2].x; g.z = g.patrol.wps[2].z;
  g.patrol.idx = 2; g.patrol.mode = 'pause'; g.patrol.pauseUntil = Date.now() + 60000;
  const held = { x: g.x, z: g.z };
  for (let i = 0; i < 10; i++) game.tick();
  check(g.x === held.x && g.z === held.z, 'a guard dwelling at a post does not move');

  // ---- STOP WHEN ADDRESSED (LIVING DREY P1) --------------------------------------
  // This block used to re-pin the player ON TOP of the guard on every one of its forty
  // iterations, with the comment "keep the player on top of the (moving) guard so the
  // proximity gate passes". That was the test DOCUMENTING the bug rather than catching it:
  // you could not hold a conversation with a townsfolk, because it walked away mid-sentence
  // and the only way to talk to one forty times was to teleport after it each time.
  //
  // handleInteract now calls zones.js pauseForConversation, so the walker stops to talk.
  // The player therefore takes ONE step into range and then never moves again for the rest
  // of the exchange. The counterfactual is real and large: game.tick() advances a walker a
  // fixed 0.15u, so without the fix the guard covers 6.0u over these forty ticks and leaves
  // handleInteract's 4u proximity gate around tick 27 — most of the greetings below would
  // simply stop landing, and the "did not move" checks would fail by metres.
  const { p: G, sock: sockG } = await spawnPlayer('WatchWatcher', 'hunter2');
  game.placeInZone(G, 'drey');
  const gz = S.zones.get('drey');
  const gr = gz.npcs.find((n) => n.key === 'thistle');

  // Put the guard MID-STRIDE on a leg — not at a post, where it would be dwelling anyway
  // and would hold still for reasons that have nothing to do with the fix.
  gr.patrol.idx = 0; gr.patrol.mode = 'walk'; gr.patrol.pauseUntil = 0;
  gr.x = gr.patrol.wps[0].x; gr.z = gr.patrol.wps[0].z;
  G.x = gr.x + 1; G.z = gr.z; G.elev = gr.elev || 0; // the ONLY time the player moves
  const stoodAt = { x: G.x, z: G.z };
  const npcAt = { x: gr.x, z: gr.z };

  game.handleInteract(G, gr.id);
  check(gr.patrol.mode === 'pause', 'addressing a WALKING guard puts it straight into pause');
  check(gr.patrol.pauseUntil - Date.now() > 5000, 'the hold is long enough to actually read the reply (~6s)');

  const seen = new Set();
  let landed = 0;
  for (let i = 0; i < 40; i++) {
    sockG.clear();
    game.tick(); // the world keeps ticking — a walking guard would be leaving right now
    game.handleInteract(G, gr.id);
    const toast = sockG.last('toast');
    if (toast) { landed++; seen.add(toast.msg); }
  }
  check(G.x === stoodAt.x && G.z === stoodAt.z, 'the player never moved during the conversation — no chasing the NPC');
  check(gr.x === npcAt.x && gr.z === npcAt.z, 'the guard did not move a single unit while it was being talked to');
  check(landed === 40, `every greeting landed from a standing player (${landed}/40) — the proximity gate held the whole conversation`);
  check(seen.size >= 1, 'talking to a guard returns an idle line via the dialog toast path');
  check([...seen].every((m) => m.startsWith('Thistle:')), 'the guard speaks in its own name');
  check(seen.size >= 2, `the idle line varies across greetings (${seen.size} distinct lines seen)`);
  check([...seen].every((m) => thistle.def.idlePool.some((line) => m.includes(line))), 'every spoken line is drawn from the authored idlePool');

  // ...and the hold RELEASES on its own. A player must not be able to park a townsfolk
  // permanently by clicking it; wind the pause into the past and it walks off again.
  //
  // LIVING DREY P2 adds a SECOND hold on top of the conversation one, and this test walked
  // straight into it: the player is still standing on the guard, so the new yield rule keeps it
  // stopped. Both halves are asserted here, in the order a player would experience them.
  //
  // (The yield's own CEILING — park yourself on a townsfolk and after two seconds it walks past
  // you anyway — cannot be tested from this harness: `game.tick()` reads the real clock, and
  // forty ticks of a test loop are forty milliseconds, not four seconds. It is pinned in
  // test/patrolpaths.mjs, which drives tickPatrols with a synthetic clock it can advance.)
  gr.patrol.pauseUntil = Date.now() - 1;
  const resumeFrom = { x: gr.x, z: gr.z };
  for (let i = 0; i < 20; i++) game.tick();
  check(Math.hypot(gr.x - resumeFrom.x, gr.z - resumeFrom.z) < 1e-6,
    'with the player still standing on it, the guard holds rather than sliding through them (P2 yield)');
  G.x = gr.x + 6; G.z = gr.z + 6;   // step out of its way
  for (let i = 0; i < 20; i++) game.tick();
  check(Math.hypot(gr.x - resumeFrom.x, gr.z - resumeFrom.z) > 0.5, 'once the hold expires and the way is clear, the guard resumes its loop');

  // ---- ANTI-LOCK-STEP (LIVING DREY P1) -------------------------------------------
  // Five walkers that all start on wps[0] in mode 'walk' are a metronome: any two loops of
  // similar length stay in step forever and the plaza reads as clockwork. buildOneZone now
  // phase-offsets each walker along its own loop, so across many boots a given walker must
  // be found at many different points of its lap — not always at post 0, and rarely exactly
  // on a waypoint at all.
  {
    const idxSeen = new Set();
    const spots = new Set();
    let onAPost = 0;
    const SPAWNS = 50;
    for (let s = 0; s < SPAWNS; s++) {
      const z = buildOneZone('drey', 6000 + s);
      const w = z.npcs.find((n) => n.key === 'cobb');
      idxSeen.add(w.patrol.idx);
      spots.add(`${w.x.toFixed(1)},${w.z.toFixed(1)}`);
      if (w.patrol.wps.some((p) => Math.hypot(p.x - w.x, p.z - w.z) < 1e-6)) onAPost++;
    }
    check(idxSeen.size >= 3, `a stroller starts from several different legs of its loop across ${SPAWNS} boots (${idxSeen.size} distinct legs)`);
    check(spots.size >= SPAWNS * 0.7, `and from many distinct positions along them (${spots.size}/${SPAWNS} distinct spots)`);
    check(onAPost < SPAWNS * 0.5, `most boots start it mid-stride rather than parked on a waypoint (${onAPost}/${SPAWNS} on a post)`);
    // The five live walkers must not be sitting in a single clump at their first waypoints.
    const atFirstPost = guards.filter((n) => Math.hypot(n.patrol.wps[0].x - n.x, n.patrol.wps[0].z - n.z) < 1e-6).length;
    check(atFirstPost < 5, 'the five live Drey walkers did not all spawn stacked on waypoint 0');
  }

  // Non-drey zones are unaffected: no other built zone grows a patrol NPC.
  const otherPatrols = [...S.zones.values()].filter((z) => z.id !== 'drey').flatMap((z) => z.npcs.filter((n) => n.patrol));
  check(otherPatrols.length === 0, 'no non-drey zone has any patrol NPC');
}

// W8: World Map + party dots
{
  console.log('world map + party dots');
  const { ZONE_MAP_POS, DEPTHS_ENTRY_ZONE } = await import('../shared/dungeon.js');

  // 1) The hand-laid map layout covers EVERY canonical ZONE_DEFS entry — a new zone that
  //    forgets its map dot must fail here (that's the whole point of the guard). Excluded:
  //    depths landings (ephemeral/instanced — drawn as the spiral tail) and runtime
  //    owner-authored custom zones (gen:'custom', added by the level editor at play time —
  //    worldmap.js already renders those gracefully by skipping any position-less zone).
  const missing = Object.keys(ZONE_DEFS).filter((id) => ZONE_DEFS[id].gen !== 'custom' && !ZONE_MAP_POS[id]);
  check(missing.length === 0, `every canonical ZONE_DEFS zone has a world-map position (missing: ${missing.join(', ') || 'none'})`);
  const inRange = Object.values(ZONE_MAP_POS).every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1);
  check(inRange, 'every world-map position is normalized within [0,1]');
  check(!!ZONE_MAP_POS[DEPTHS_ENTRY_ZONE], 'the depths-entry zone has a map position to root the spiral tail on');
  check(ZONE_DEFS[DEPTHS_ENTRY_ZONE] !== undefined && !ZONE_MAP_POS['depths:1'], 'depths landings themselves get no static map dot');

  // 1b) ZONE REORDER — THE MAP MUST STAY LEGIBLE. worldmap.js draws a straight line between the
  //     dots of every ZONE_EDGES pair, so a dot move can silently turn the world map into a
  //     tangle. Nothing checked that before, which is how the zone-reorder plan's own proposed
  //     coordinates came to draw three NEW crossed edges through the Elderwood tail (its crossing
  //     check compared the moved zones only against each other). Counted here instead of eyeballed.
  //
  //     ONE crossing is tolerated and named: rotheart-sunlessroot × elderwood1-boughmarket, which
  //     predates this work. sunlessroot roots both the Depths spiral and the Elderwood ascent, so
  //     its dot is P13-2 seam territory. If a future change fixes it, tighten this to 0 — do not
  //     loosen the budget to admit a new one.
  {
    const { ZONE_EDGES: EDGES } = await import('../shared/dungeon.js');
    const ccw = (A, B, C) => (C[1] - A[1]) * (B[0] - A[0]) > (B[1] - A[1]) * (C[0] - A[0]);
    const crosses = (p1, p2, p3, p4) => ccw(p1, p3, p4) !== ccw(p2, p3, p4) && ccw(p1, p2, p3) !== ccw(p1, p2, p4);
    const segs = [];
    const seen = new Set();
    for (const [a, tos] of Object.entries(EDGES)) {
      for (const b of tos || []) {
        const k = [a, b].sort().join('|');
        if (seen.has(k) || !ZONE_MAP_POS[a] || !ZONE_MAP_POS[b]) continue;
        seen.add(k);
        segs.push([a, b, ZONE_MAP_POS[a], ZONE_MAP_POS[b]]);
      }
    }
    const found = [];
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const [a1, b1, p1, p2] = segs[i];
        const [a2, b2, p3, p4] = segs[j];
        if ([a1, b1].includes(a2) || [a1, b1].includes(b2)) continue; // edges sharing a dot always "meet"
        if (crosses(p1, p2, p3, p4)) found.push(`${a1}-${b1} × ${a2}-${b2}`);
      }
    }
    check(found.length <= 1, `the world map draws at most the one known crossing (got ${found.length}: ${found.join('; ') || 'none'})`);

    // …and no two dots collide, or the map reads as one node where the graph has two.
    const ids = Object.keys(ZONE_MAP_POS);
    const collided = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const A = ZONE_MAP_POS[ids[i]];
        const B = ZONE_MAP_POS[ids[j]];
        if (Math.hypot(A[0] - B[0], A[1] - B[1]) < 0.05) collided.push(`${ids[i]}~${ids[j]}`);
      }
    }
    check(collided.length === 0, `no two world-map dots sit on top of each other (${collided.join(', ') || 'none'})`);

    // The spine reads as a DESCENT, and the two deliberate exceptions read as exceptions: the
    // climb to the Canopy rises, and the sanctuary hangs above and aside the field it serves.
    const below = (a, b) => ZONE_MAP_POS[b][1] > ZONE_MAP_POS[a][1];
    for (const [a, b] of [['drey', 'meadow'], ['meadow', 'bramblewood'], ['bramblewood', 'cellar'],
      ['cellar', 'warren'], ['warren', 'roots'], ['canopy', 'hollowdeep'], ['hollowdeep', 'rotheart']]) {
      check(below(a, b), `the world map draws ${a} → ${b} as a DESCENT`);
    }
    check(!below('roots', 'canopy'), 'the map draws roots → canopy as a CLIMB (the one ascent on the spine)');
    check(!below('meadow', 'glade'), 'the map draws the sanctuary ABOVE the meadow — off the descent, not on it');
  }

  // 2) visited-zone data round-trips on the wire. A fresh squirrel's welcome zone payload
  //    carries `visited` including their spawn zone; as they travel, the list accumulates and
  //    the additive field is re-sent on the next zone payload (handleResync).
  const { p: Wanderer, sock: sockWm } = await spawnPlayer('MapWanderer', 'wanderpass');
  const wWelcome = sockWm.last('welcome');
  check(Array.isArray(wWelcome.zone.visited), 'welcome zone payload carries a visited[] array (additive field)');
  check(wWelcome.zone.visited.includes('firsthollow'), 'a new squirrel has already visited their spawn zone (firsthollow)');
  game.placeInZone(Wanderer, 'drey');
  game.placeInZone(Wanderer, 'meadow');
  sockWm.clear();
  game.handleResync(Wanderer);
  const rz = sockWm.last('resync').zone;
  check(rz.visited.includes('firsthollow') && rz.visited.includes('drey') && rz.visited.includes('meadow'),
    'visited accumulates across travel and re-serializes on the next zone payload');
  check(!rz.visited.some((z) => String(z).startsWith('depths:')), 'depths instances never enter the persisted visited list');

  // 3) party member zone data is present in the payload the World Map relies on. pushPartyState
  //    broadcasts each member's current `zone`, which is exactly what the map plots cross-zone.
  const { p: Lead, sock: sockLead } = await spawnPlayer('MapLead', 'maplead1');
  const { p: Buddy } = await spawnPlayer('MapBuddy', 'mapbuddy1');
  handleParty(Buddy, { a: 'invite', name: 'MapLead' });   // Buddy is auto-solo; invite Lead
  handleParty(Lead, { a: 'accept' });
  game.placeInZone(Lead, 'cellar');
  game.placeInZone(Buddy, 'warren');
  const { pushPartyState } = await import('../server/party.js');
  const party = Buddy.partyId ? S.parties.get(Buddy.partyId) : (Lead.partyId ? S.parties.get(Lead.partyId) : null);
  check(!!party, 'the two squirrels formed a party');
  sockLead.clear();
  pushPartyState(party);
  const pstate = sockLead.last('party');
  check(pstate && pstate.k === 'state' && Array.isArray(pstate.members), 'party state payload carries a members[] roster');
  check(pstate.members.every((m) => typeof m.zone === 'string'), 'every party member carries their current zone (world-map cross-zone dots)');
  const zones = new Set(pstate.members.map((m) => m.zone));
  check(zones.has('cellar') && zones.has('warren'), 'members report the distinct zones they actually stand in');
}

// ---------------------------------------------------------------------------
// #49 more fur colors — clamp lockstep, append-only palette, NPC-look validity.
{
  const sl = persistence.sanitizeLook;
  // The clamp must accept every new swatch index and pin anything above the top.
  check(sl({ fur: 17 }).fur === 17, 'fur #49: new max index 17 survives sanitizeLook');
  check(sl({ fur: 12 }).fur === 12, 'fur #49: a new mid index (12) survives');
  check(sl({ fur: 18 }).fur === 17, 'fur #49: an out-of-range index (18) clamps to the top (17)');
  check(sl({ fur: 999 }).fur === 17, 'fur #49: a wildly high index clamps to 17, not silently to 11');
  check(sl({ fur: -3 }).fur === 0, 'fur #49: a negative index clamps to 0');
  check(sl({ fur: 'x' }).fur === 0, 'fur #49: garbage falls back to 0');
  // Every legacy index (0..11) must still pass through unchanged — no meaning shifted.
  check([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].every((i) => sl({ fur: i }).fur === i),
    'fur #49: all 12 legacy indices pass through unchanged');

  // Parse FUR_COLORS out of the client module (it imports THREE, so it can't be
  // imported under node) and assert the palette is APPEND-ONLY: the first 12 slots
  // must byte-match the frozen pre-#49 table so every saved look renders identically.
  const src = fs.readFileSync(new URL('../public/js/actors.js', import.meta.url), 'utf8');
  const arrText = src.match(/FUR_COLORS\s*=\s*\[([\s\S]*?)\]/)[1];
  const furColors = arrText.replace(/\/\/[^\n]*/g, '').match(/0x[0-9a-fA-F]{6}/g).map((h) => parseInt(h, 16));
  const FROZEN_OLD = [
    0xc1694f, 0x8a5a3c, 0xd99e6a, 0x6b4226, 0xb0b0b8, 0x394048,
    0xe0a838, 0x9c5fb5, 0x4f86c1, 0x4fa05a, 0xc14f7e, 0xe8e0d0,
  ];
  check(FROZEN_OLD.every((c, i) => furColors[i] === c),
    'fur #49: the first 12 palette entries byte-match the frozen pre-#49 table (append-only)');
  check(furColors.length === 18, 'fur #49: palette now has 18 swatches');
  // The client clamp and the server clamp must agree on the top index (lockstep).
  check(sl({ fur: furColors.length - 1 }).fur === furColors.length - 1,
    'fur #49: sanitizeLook top index equals FUR_COLORS.length-1 (clamp/palette in lockstep)');

  // Every code NPC look must still index a real swatch after the clamp widened.
  const { NPC_DEFS } = await import('../server/npcs.js');
  const npcFurOk = Object.values(NPC_DEFS).every((d) =>
    !d.look || d.look.fur === undefined || (d.look.fur >= 0 && d.look.fur < furColors.length));
  check(npcFurOk, 'fur #49: every NPC_DEFS look.fur is within the palette range');
}

// ---------------------------------------------------------------------------
console.log('EMOTES 2.0 + IDLE LIFE — roster, dance cycling, idle validation, paired high-five, guards');
{
  const emoteEvs = (sock, kind) => sock.got('ev').filter((m) => m.k === 'emote' && (kind === undefined || m.emote === kind));
  const anyEmote = (sock) => sock.got('ev').filter((m) => m.k === 'emote');

  // --- WP-1: two squirrels in one zone — the emoter fires, the watcher hears the broadcast. Every
  //     new solo emote round-trips, and the timed ones never set p.emote. ---
  const A = await spawnPlayer('EmoteA', 'emotepass1');
  const B = await spawnPlayer('EmoteB', 'emotepass1');
  teleport(A.p, 'drey', 10, 10);
  teleport(B.p, 'drey', 10.8, 10); // ~0.8 apart, same zone → B watches A
  for (const k of ['flex', 'point', 'shrug', 'joy', 'frontflip', 'backflip', 'sideflip']) {
    B.sock.clear();
    game.handleChatCommand(A.p, '/' + k);
    check(emoteEvs(B.sock, k).length === 1, `WP-1: /${k} broadcasts an emote ev to a nearby watcher`);
    check(A.p.emote === null, `WP-1: /${k} is timed — p.emote stays null (no persist)`);
  }

  // --- WP-1D / HZ-Persistent-parity: /sleep persists and clearEmote ends it on EVERY real action
  //     (move / attack / jump — mirroring the shipped /sit clear matrix). ---
  const clears = [
    ['move', (p) => game.handleMove(p, [p.x + 0.5, p.z, p.rot, 1])],
    ['attack', (p) => { p.lastAttackAt = 0; game.handleAttack(p); }],
    ['jump', (p) => game.handleJump(p)],
  ];
  for (const [label, act] of clears) {
    A.p.dead = A.p.blocking = A.p.climbing = false;
    game.handleChatCommand(A.p, '/sleep');
    check(A.p.emote === 'sleep', `WP-1D: /sleep persists before a ${label} (stored in p.emote, mirrors sit)`);
    B.sock.clear();
    act(A.p);
    check(A.p.emote === null, `WP-1D/HZ-parity: ${label} clears /sleep via clearEmote`);
    check(emoteEvs(B.sock, null).length >= 1, `WP-1D: the ${label} clear broadcasts emote:null so remotes drop the pose`);
  }

  // --- WP-2: bare /dance CYCLES deterministically through the variants (server-owned danceIdx so
  //     remotes agree); /dance1../dance3 pick explicitly. ---
  const C = await spawnPlayer('DanceCycler', 'emotepass1');
  teleport(C.p, 'drey', 12, 12);
  const danced = [];
  for (let i = 0; i < 4; i++) { C.sock.clear(); game.handleChatCommand(C.p, '/dance'); danced.push(C.sock.last('ev')?.emote); }
  check(danced.join(',') === 'dance,dance2,dance3,dance', 'WP-2: bare /dance cycles spin→sway→twirl→spin (deterministic, server-owned)');
  C.sock.clear(); game.handleChatCommand(C.p, '/dance1'); check(C.sock.last('ev')?.emote === 'dance', 'WP-2: /dance1 maps to the classic spin-hop');
  C.sock.clear(); game.handleChatCommand(C.p, '/dance2'); check(C.sock.last('ev')?.emote === 'dance2', 'WP-2: /dance2 maps to the sway-shuffle');
  C.sock.clear(); game.handleChatCommand(C.p, '/dance3'); check(C.sock.last('ev')?.emote === 'dance3', 'WP-2: /dance3 maps to the tail-helicopter');

  // --- WP-3 idle-life: /idle is REJECTED unless genuinely idle server-side (anti-strobe), and rolls
  //     a fidget from the pool when idle. ---
  const I = await spawnPlayer('IdleSquirrel', 'emotepass1');
  const IW = await spawnPlayer('IdleWatcher', 'emotepass1');
  teleport(I.p, 'drey', 14, 14);
  teleport(IW.p, 'drey', 14.8, 14);
  const FIDGETS = ['facerub', 'tailfluff', 'earscratch', 'lookabout'];

  I.p.lastMoveAt = Date.now() - 60000; I.p.lastAttackAt = Date.now() - 60000; I.p.emote = null;
  IW.sock.clear();
  game.handleChatCommand(I.p, '/idle');
  const rolled = anyEmote(IW.sock);
  check(rolled.length === 1 && FIDGETS.includes(rolled[0].emote), 'WP-3: a validated /idle rolls a fidget from the pool and broadcasts it');
  check(I.p.emote === null, 'WP-3: a rolled fidget is timed (p.emote stays null)');

  I.p.lastMoveAt = Date.now(); I.p.lastAttackAt = Date.now() - 60000; I.p.emote = null;
  IW.sock.clear();
  const consumedMove = game.handleChatCommand(I.p, '/idle');
  check(consumedMove === true, 'WP-3/HZ-Idle-spam: /idle is consumed even when rejected (never shouted as chat)');
  check(anyEmote(IW.sock).length === 0, 'WP-3/HZ-Idle-spam: /idle while recently MOVING broadcasts nothing (anti-strobe)');

  I.p.lastMoveAt = Date.now() - 60000; I.p.lastAttackAt = Date.now(); I.p.emote = null;
  IW.sock.clear();
  game.handleChatCommand(I.p, '/idle');
  check(anyEmote(IW.sock).length === 0, 'WP-3: /idle while recently ATTACKING broadcasts nothing (anti-strobe)');

  I.p.lastMoveAt = Date.now() - 60000; I.p.lastAttackAt = Date.now() - 60000; I.p.emote = 'sit';
  IW.sock.clear();
  game.handleChatCommand(I.p, '/idle');
  check(anyEmote(IW.sock).length === 0, 'WP-3: /idle is a no-op while already posed (no fidget stacking)');

  I.p.lastMoveAt = Date.now() - 60000; I.p.lastAttackAt = Date.now() - 60000; I.p.emote = null;
  IW.sock.clear();
  game.handleChatCommand(I.p, '/idle deep');
  check(I.p.emote === 'curlnap', 'WP-3/L5: /idle deep sets a persistent curl-nap');
  check(anyEmote(IW.sock).some((m) => m.emote === 'curlnap'), 'WP-3: the curl-nap broadcasts to watchers');
  game.handleMove(I.p, [I.p.x + 0.5, I.p.z, I.p.rot, 1]);
  check(I.p.emote === null, 'WP-3/HZ-Persistent-parity: moving ends the curl-nap (clearEmote)');

  // --- WP-4 /highfive: partner within range+arc+layer → synced pose to BOTH + a contact spark;
  //     per-pair cooldown; no partner → solo air-five; out-of-arc partner is not found. ---
  const H1 = await spawnPlayer('Hifiver', 'emotepass1');
  const H2 = await spawnPlayer('Hifivee', 'emotepass1');
  teleport(H1.p, 'drey', 20, 20);
  teleport(H2.p, 'drey', 21, 20); // 1 unit in +x
  H1.p.rot = Math.PI / 2; H1.p.elev = H2.p.elev = 0; // H1 faces +x toward H2
  H1.sock.clear(); H2.sock.clear();
  game.handleChatCommand(H1.p, '/highfive');
  // both poses broadcast to the whole zone, so each watcher sees a highfive ev for BOTH ids — the
  // sync is that the initiator's AND the partner's poses both fire from the one command.
  const hfEvs = emoteEvs(H1.sock, 'highfive');
  check(hfEvs.some((m) => m.id === H1.p.id) && hfEvs.some((m) => m.id === H2.p.id), 'WP-4: /highfive syncs a highfive pose to BOTH squirrels (initiator + partner)');
  check(H1.sock.got('ev').some((m) => m.k === 'hifive'), 'WP-4: /highfive fires a contact-spark ev at the midpoint');

  H1.sock.clear(); H2.sock.clear();
  game.handleChatCommand(H1.p, '/highfive');
  check(emoteEvs(H2.sock, 'highfive').length === 0, 'WP-4: the per-pair cooldown blocks a spammed second high-five');

  const H3 = await spawnPlayer('LonelyFiver', 'emotepass1');
  teleport(H3.p, 'drey', 40, 40); // nobody within reach
  H3.sock.clear();
  game.handleChatCommand(H3.p, '/highfive');
  check(emoteEvs(H3.sock, 'airfive').length === 1, 'WP-4C: a high-five with no partner plays the solo air-five');
  check(!H3.sock.got('ev').some((m) => m.k === 'hifive'), 'WP-4C: the solo air-five fires no contact spark');

  const F1 = await spawnPlayer('FacerAway', 'emotepass1');
  const F2 = await spawnPlayer('BehindGuy', 'emotepass1');
  teleport(F1.p, 'drey', 50, 50);
  teleport(F2.p, 'drey', 51, 50); // +x, but…
  F1.p.rot = 3 * Math.PI / 2; F1.p.elev = F2.p.elev = 0; // …F1 faces -x, away from F2
  F1.sock.clear(); F2.sock.clear();
  game.handleChatCommand(F1.p, '/highfive');
  check(emoteEvs(F2.sock, 'highfive').length === 0 && emoteEvs(F1.sock, 'airfive').length === 1, 'WP-4: a partner OUTSIDE the facing arc is not found → solo air-five');

  // different layers can't high-five (no reaching through a floor)
  const L1 = await spawnPlayer('LayerLow', 'emotepass1');
  const L2 = await spawnPlayer('LayerHigh', 'emotepass1');
  teleport(L1.p, 'drey', 24, 24);
  teleport(L2.p, 'drey', 25, 24);
  L1.p.rot = Math.PI / 2; L1.p.elev = 0; L2.p.elev = 5; // two layers up
  L1.sock.clear(); L2.sock.clear();
  game.handleChatCommand(L1.p, '/highfive');
  check(emoteEvs(L2.sock, 'highfive').length === 0 && emoteEvs(L1.sock, 'airfive').length === 1, 'WP-4: a partner on a DIFFERENT layer is not found → solo air-five');

  // --- guards: dead / blocking / climbing reject every emote command silently (consumed, no
  //     broadcast) — the shipped #18 discipline extended to the new commands. ---
  const G = await spawnPlayer('GuardedEmoter', 'emotepass1');
  teleport(G.p, 'drey', 60, 60);
  G.p.lastMoveAt = Date.now() - 60000; G.p.lastAttackAt = Date.now() - 60000;
  for (const st of ['dead', 'blocking', 'climbing']) {
    G.p.dead = G.p.blocking = G.p.climbing = false;
    G.p[st] = true;
    G.p.emote = null;
    G.sock.clear();
    const consumed = ['/joy', '/highfive', '/idle', '/dance', '/dance2', '/sleep'].map((c) => game.handleChatCommand(G.p, c));
    check(consumed.every((c) => c === true), `guards: every emote command is consumed while ${st} (never shouted as chat)`);
    check(anyEmote(G.sock).length === 0, `guards: no emote broadcasts while ${st}`);
    check(G.p.emote === null, `guards: no persistent pose is set while ${st}`);
  }
  G.p.dead = G.p.blocking = G.p.climbing = false;
}

// ---------------------------------------------------------------------------
console.log('WP-C1: tile gameplay flags — DAMAGE + SLOW through the real tick()/handleMove/damagePlayer');
{
  const { tileToWorld } = await import('../shared/dungeon.js');
  const { addTileType } = await import('../shared/leveledit.js');
  const dz = S.zones.get('drey');
  const d = dz.dungeon;
  const at = (tx, ty) => ty * d.W + tx;
  // Snapshot everything we touch, restored at the block's end so later drey tests are unaffected.
  const snap = { tiles: d.tiles.slice(), heights: d.heights.slice(), tileType: d.tileType ? d.tileType.slice() : null, tileTypes: d.tileTypes ? JSON.parse(JSON.stringify(d.tileTypes)) : null };
  d.tileType = d.tileType || new Uint8Array(d.W * d.H);
  // A flat walkable patch well inside the map (3 rows give the 0.45 body radius clearance).
  const bx = 8, by = 8;
  for (let dy = -1; dy <= 1; dy++) for (let i = 0; i <= 8; i++) { d.tiles[at(bx + i, by + dy)] = 1; d.heights[at(bx + i, by + dy)] = 0; d.tileType[at(bx + i, by + dy)] = 0; }
  const emberId = addTileType(d, { key: 'ember_t', label: 'Embers', walkable: true, damage: 8 });   // 8 dmg/s
  const honeyId = addTileType(d, { key: 'honey_t', label: 'Honey', walkable: true, slowMult: 0.5 }); // half speed

  const { p: E } = await spawnPlayer('Emberpaw', 'lavapass9');
  game.placeInZone(E, 'drey');
  const onCell = (tx, ty, elev = 0) => { const w = tileToWorld(tx, ty); E.x = w.x; E.z = w.z; E.elev = elev; E.dead = false; E.climbing = false; E.gliding = false; E.blocking = false; E.sprinting = false; };

  // DAMAGE: an 8/s ember burns fractional damage every 0.1s tick (env → no variance/block/armor,
  // so exactly 0.8/tick → ~4 hp over 5 ticks), routed through the real tick()/damagePlayer.
  d.tileType[at(bx, by)] = emberId;
  onCell(bx, by); E.hp = E.maxHp;
  const hp0 = E.hp;
  for (let i = 0; i < 5; i++) game.tick();
  check(Math.abs((hp0 - E.hp) - 4) < 0.6, `DAMAGE: an 8/s ember burns ~4 hp over 5 ticks (got ${(hp0 - E.hp).toFixed(2)})`);

  // Leaving the tile stops the burn (a plain cell reads no hazard def).
  onCell(bx + 2, by); // (bx+2,by) is plain (tileType 0)
  const hpOff = E.hp;
  for (let i = 0; i < 5; i++) game.tick();
  check(E.hp > hpOff - 0.001, 'DAMAGE: stepping off the ember stops the burn (hp no longer falls)');

  // HZ-Layer: a player on the layer ABOVE the ember (elev 1.5 vs the tile's surface 0, beyond
  // STEP_MAX) — e.g. crossing a deck over it — is NOT burned; only the ground layer hurts.
  onCell(bx, by, 1.5); E.hp = E.maxHp;
  const hpDeck = E.hp;
  for (let i = 0; i < 5; i++) game.tick();
  check(E.hp === hpDeck, 'HZ-Layer: a player on the deck layer over an ember tile takes no damage');

  // HZ-DeathByEnv: env damage is lethal — it routes the same p.hp<=0 → death → respawn path.
  onCell(bx, by); E.hp = 3;
  for (let i = 0; i < 12 && !E.dead; i++) game.tick();
  check(E.dead, 'DAMAGE: standing on the ember at 3 hp is lethal (death path fires)');

  // SLOW: handleMove multiplies its speed clamp by the FROM-tile's slowMult, so a honey (0.5×)
  // tile halves the clamped travel of an identical over-long move request vs plain ground. dt is
  // pinned to its 0.6 max via a large lastMoveAt gap so both measurements share the same clamp.
  const moveDist = (fromId) => {
    d.tileType[at(bx, by)] = fromId;
    onCell(bx, by); E.hp = E.maxHp;
    E.lastMoveAt = Date.now() - 10000; // huge gap → dt clamps to 0.6 (deterministic)
    const x0 = E.x;
    game.handleMove(E, [E.x + 50, E.z, 0, 1, 0, 0]); // request a far +x move; the server clamps it
    return E.x - x0;
  };
  const dPlain = moveDist(0);
  const dHoney = moveDist(honeyId);
  check(dPlain > 0.1, `SLOW baseline: a plain-tile move advances (${dPlain.toFixed(2)} world units)`);
  check(Math.abs(dHoney - dPlain * 0.5) < 0.05, `SLOW: a honey (0.5×) from-tile halves the clamped move (${dHoney.toFixed(2)} vs ${dPlain.toFixed(2)})`);

  // Restore drey to its pre-test bytes.
  d.tiles.set(snap.tiles); d.heights.set(snap.heights);
  if (snap.tileType) d.tileType.set(snap.tileType); else d.tileType = null;
  if (snap.tileTypes) d.tileTypes = snap.tileTypes; else delete d.tileTypes;
}

// ---------------------------------------------------------------------------
console.log('HZ-EditGod: level editor open ⇒ untargetable + invulnerable, owner-gated, flag clears');
{
  const { tileToWorld } = await import('../shared/dungeon.js');
  const hz = S.zones.get('firsthollow');
  const sp = tileToWorld(hz.dungeon.spawn.tx, hz.dungeon.spawn.ty);
  const groundY = heightAtWorld(hz.dungeon, sp.x, sp.z);
  const { p: Ed } = await spawnPlayer('Editorface'); // fresh squirrels wake in the hollow (see WP-7 above)
  // Stand well outside the WP-7 safe bubble (20 world units) so only p.editing is under test.
  Ed.x = sp.x + 30; Ed.z = sp.z; Ed.elev = groundY; Ed.dead = false; Ed.hp = Ed.maxHp;
  const synthetic = [];

  Ed.isOwner = false;
  game.handleEditMode(Ed, { on: true });
  check(Ed.editing === false, 'HZ-EditGod: a non-owner sending editmode:on is ignored (still not editing)');

  // (2) the real owner-gated path: an owner's editmode:on sets p.editing.
  Ed.isOwner = true;
  game.handleEditMode(Ed, { on: true });
  check(Ed.editing === true, "HZ-EditGod: an owner's editmode:on sets p.editing");

  // (3) acquisition: an enemy standing right next to an editing player never locks on (mirrors
  // the WP-7 safe-bubble acquisition skip just above — same pattern, a different exemption).
  const adj = makeEnemy('fieldmouse', Ed.x + 1, Ed.z, 'firsthollow');
  adj.targetId = 0; hz.enemies.push(adj); synthetic.push(adj);
  tickEnemies(hz, Date.now(), 0.05);
  check(adj.targetId === 0, 'HZ-EditGod: an enemy adjacent to an editing player never acquires them');

  // (4) leash: an enemy already chasing drops aggro the instant its target starts editing —
  // acquire first while NOT editing, then flip editmode on and confirm the next tick drops it.
  Ed.editing = false;
  const chaser = makeEnemy('fieldmouse', Ed.x + 1, Ed.z, 'firsthollow');
  chaser.homeX = Ed.x + 20; chaser.homeZ = Ed.z;
  hz.enemies.push(chaser); synthetic.push(chaser);
  tickEnemies(hz, Date.now(), 0.05);
  check(chaser.targetId === Ed.id, 'HZ-EditGod setup: the mouse acquires a NON-editing target first');
  game.handleEditMode(Ed, { on: true });
  tickEnemies(hz, Date.now() + 100, 0.05);
  check(chaser.targetId === 0, 'HZ-EditGod: a chasing enemy drops aggro the instant its target starts editing');

  // (5) invulnerability: damagePlayer is a full no-op while editing — blanket, incl. env/pierce
  // hits (the simplest-correct choice: an owner mid-build shouldn't be juggling exceptions).
  const hpBefore = Ed.hp;
  game.damagePlayer(Ed, 9999, { type: 'fieldmouse' });
  check(Ed.hp === hpBefore && !Ed.dead, 'HZ-EditGod: damagePlayer no-ops for a normal hit while editing');
  game.damagePlayer(Ed, 9999, { env: true });
  check(Ed.hp === hpBefore && !Ed.dead, 'HZ-EditGod: damagePlayer no-ops for an ENV hit while editing too (blanket invuln)');
  game.damagePlayer(Ed, 9999, { pierce: true });
  check(Ed.hp === hpBefore && !Ed.dead, 'HZ-EditGod: damagePlayer no-ops for a piercing hit while editing');

  // (6) once editing ends, the player is a normal target again. (damagePlayer applies ±15%
  // variance + armor mitigation, so assert a landed hit, not an exact delta.)
  game.handleEditMode(Ed, { on: false });
  check(Ed.editing === false, 'HZ-EditGod: editmode:off clears p.editing');
  game.damagePlayer(Ed, 5, { type: 'fieldmouse' });
  check(Ed.hp < hpBefore, 'HZ-EditGod: damage lands normally again once editing closes');
  Ed.hp = Ed.maxHp;

  // (7) zone change clears the flag — travel() is the single choke point every zone switch
  // (portal/depths/death/editor map-picker) routes through.
  game.handleEditMode(Ed, { on: true });
  check(Ed.editing === true, 'HZ-EditGod setup: editing again ahead of the travel test');
  game.travel(Ed, 'meadow');
  check(Ed.editing === false, 'HZ-EditGod: any zone change (travel()) clears p.editing');

  // (8) disconnect clears the flag too (leaveWorld — belt-and-suspenders alongside the
  // S.players/S.sockets deletes, which already make a stale flag unreachable either way).
  Ed.editing = true;
  game.leaveWorld(Ed);
  check(Ed.editing === false, 'HZ-EditGod: leaveWorld() clears p.editing on disconnect');
  check(!S.players.has(Ed.id), 'HZ-EditGod: leaveWorld() also removes the player from the live roster');

  // tidy up: don't leave synthetic mice loitering for later firsthollow tests
  hz.enemies = hz.enemies.filter((e) => !synthetic.includes(e));
}

// ---------------------------------------------------------------------------
console.log('SEC: hostile level data — tile clamp on load, dimension OOM, unknown station, zone ids/cap');
{
  const { tileSlowMultAt, tileToWorld, canMoveTo } = await import('../shared/dungeon.js');
  const { TILE_DAMAGE_MAX } = await import('../shared/tiletypes.js');
  const { buildOneZone: buildZone, publicNpc: pubNpc } = await import('../server/zones.js');
  const { _internal: levelInternal } = await import('../server/leveledit.js');
  const draftPath = (zid) => path.join(process.env.DATA_DIR, 'levels', `${zid}.json`);
  Ed.isOwner = true; // the editor block above de-owns Ed on its way out; these are owner-gated paths

  // --- FIX 1 / HZ-Grief: a savezone carrying a hostile tileTypes registry is CLAMPED ---
  // EXPLOIT A was an instakill carpet: `damage: 1e9` reaches damagePlayer as an env+pierce hit,
  // which skips variance, block AND armor, so every non-editing player in the zone died on
  // contact — persistently, until an owner reverted. EXPLOIT B was a server-BLESSED speed hack:
  // `slowMult: 50` multiplies the server's own anti-teleport clamp (handleMove derives maxDist
  // from speed * slowMult), loosening it 50x on those tiles.
  {
    const live = S.zones.get(madeId).dungeon;
    const payload = serializeDungeon(live);
    const spawnIdx = live.spawn.ty * live.W + live.spawn.tx;
    payload.tileTypes = [
      { id: 1, key: 'insta', label: 'Instakill', walkable: true, heightDelta: 0, materialId: 0, hex: 0xff0000, damage: 1e9 },
      { id: 2, key: 'speedhack', label: 'Speed hack', walkable: true, heightDelta: 0, materialId: 0, hex: 0x00ff00, slowMult: 50 },
    ];
    payload.tileType = [`${spawnIdx}:2`]; // paint the speed-hack type under the spawn tile
    sockEd.clear();
    handleSaveZone(Ed, { zone: madeId, dungeon: payload });
    check(sockEd.last('zonesaved')?.ok === true, 'SEC: a save carrying a hostile tileTypes registry is accepted (the geometry is fine) — the poison is neutralized, not the save');

    const savedTypes = S.zones.get(madeId).dungeon.tileTypes || [];
    const insta = savedTypes.find((t) => t.id === 1);
    const hack = savedTypes.find((t) => t.id === 2);
    check(insta && insta.damage === TILE_DAMAGE_MAX, `SEC EXPLOIT A: damage:1e9 lands in the LIVE zone clamped to TILE_DAMAGE_MAX (got ${insta && insta.damage})`);
    check(hack && !('slowMult' in hack), 'SEC EXPLOIT B: slowMult:50 is stripped from the LIVE zone (the ≤1 half of the clamp now applies on the save path)');

    // ...and the same is true of what actually hit the volume, so a reboot re-loads clamped data.
    const onDisk = JSON.parse(fs.readFileSync(draftPath(madeId), 'utf8'));
    const diskInsta = (onDisk.tileTypes || []).find((t) => t.id === 1);
    const diskHack = (onDisk.tileTypes || []).find((t) => t.id === 2);
    check(diskInsta && diskInsta.damage === TILE_DAMAGE_MAX, 'SEC: the PERSISTED draft is clamped too — a hostile registry can never survive a restart');
    check(diskHack && !('slowMult' in diskHack), 'SEC: the persisted draft carries no >1 slowMult');

    // The whole point of clamping the slow multiplier: the anti-teleport clamp stays tight.
    const sw = tileToWorld(live.spawn.tx, live.spawn.ty);
    check(tileSlowMultAt(S.zones.get(madeId).dungeon, sw.x, sw.z, 0) === 1, 'SEC EXPLOIT B: the painted speed-hack tile reads slowMult 1 — the server clamp is NOT loosened');
  }

  // --- FIX 2: an oversized W*H is refused WITHOUT allocating ---
  // deserializeDungeon used to allocate a Uint8Array + two Float32Arrays (~9 bytes/cell) from
  // UNVALIDATED W/H — and then `.fill(-1)`-write one of them — so this ~200-byte message committed
  // the process to ~18 GB. Under our container memory limit that is an OOM kill, which
  // handleSaveZone's try/catch cannot absorb: every connected player went down with the process.
  // Reaching the assertions below AT ALL is the regression — the server is still alive and serving.
  {
    sockEd.clear();
    const rssBefore = process.memoryUsage().rss;
    const t0 = Date.now();
    handleSaveZone(Ed, { zone: madeId, dungeon: { W: 200000, H: 10000, spawn: { tx: 1, ty: 1 }, tiles: [] } });
    const elapsed = Date.now() - t0;
    check(sockEd.last('zonesaved')?.ok === false && /malformed/i.test(sockEd.last('zonesaved')?.reason || ''), 'SEC OOM: a 200000x10000 savezone is refused as malformed');
    check(elapsed < 500, `SEC OOM: the refusal is immediate — no multi-GB allocation is attempted (${elapsed}ms)`);
    check(process.memoryUsage().rss - rssBefore < 200 * 1024 * 1024, 'SEC OOM: RSS does not balloon — the guard runs BEFORE the typed arrays are reserved');
    // Still serving: a normal save right after the hostile one succeeds.
    sockEd.clear();
    handleSaveZone(Ed, { zone: madeId, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
    check(sockEd.last('zonesaved')?.ok === true, 'SEC OOM: the server is still alive and saving after the OOM attempt');
  }

  // --- FIX 3: an UNKNOWN station key must not make a zone permanently unjoinable ---
  // `def: STATION_DEFS[key]` had no fallback (unlike NPCs, which fall back to sanitizeCustomNpc),
  // so an authored/renamed key yielded def:undefined and publicNpc threw on `n.def.name` while
  // building the zone snapshot — killing EVERY join attempt for that zone, across restarts.
  {
    const live = S.zones.get(madeId).dungeon;
    const near = { tx: live.spawn.tx + 1, ty: live.spawn.ty };
    const stations = { nutsmith: { tx: live.spawn.tx + 2, ty: live.spawn.ty }, 'no-such-station': near, constructor: near };
    // an own, enumerable '__proto__' — the shape JSON.parse produces, which an object literal cannot
    Object.defineProperty(stations, '__proto__', { value: near, enumerable: true, writable: true, configurable: true });
    const payload = serializeDungeon(live);
    payload.pois = { ...payload.pois, stations };

    // Persist it the way an author would, so the rebuild runs through the real commitLevel path.
    sockEd.clear();
    handleSaveZone(Ed, { zone: madeId, dungeon: payload });
    check(sockEd.last('zonesaved')?.ok === true, `SEC: a level authoring an UNKNOWN station key saves + rebuilds without throwing (${sockEd.last('zonesaved')?.reason || ''})`);

    let rebuilt = null;
    let threw = null;
    try { rebuilt = buildZone(madeId, S.worldSeed); } catch (e) { threw = e; }
    check(!threw, `SEC: buildOneZone survives the unknown station key (${threw && threw.message})`);
    const built = (rebuilt ? rebuilt.npcs : []).filter((n) => n.kind === 'station');
    check(built.length > 0 && built.every((n) => !!n.def), 'SEC: every spawned station carries a real def (unknown keys are skipped, like pois.loot skips unknown bases)');
    check(built.some((n) => n.key === 'nutsmith'), 'SEC: a KNOWN station beside the unknown ones still spawns (skip, not bail)');
    check(!built.some((n) => n.key === 'constructor' || n.key === '__proto__'), 'SEC: an Object.prototype key is not mistaken for a known station');
    let snapThrew = null;
    try { (rebuilt ? rebuilt.npcs : []).map(pubNpc); } catch (e) { snapThrew = e; }
    check(!snapThrew, `SEC: publicNpc builds the zone snapshot cleanly — the zone stays joinable (${snapThrew && snapThrew.message})`);

    // ...and a real player can still ENTER it, which is what the bug actually broke.
    let joinThrew = null;
    try { game.travel(Ed, madeId); } catch (e) { joinThrew = e; }
    check(!joinThrew && Ed.zone === madeId, `SEC: entering the zone succeeds (the join no longer dies mid-snapshot) (${joinThrew && joinThrew.message})`);
  }

  // --- FIX 4: wall phasing — a THROTTLED long move is path-checked, not endpoint-checked ---
  // handleMove's dt is (now - p.lastMoveAt) capped at 0.6s, and lastMoveAt is stamped only inside
  // handleMove — so a client that simply STOPS SENDING 'm' for 600ms earns maxDist ≈ 6.3u walking
  // (10.1u sprinting). That whole vector went to ONE canMoveTo, which samples only the destination
  // tile + the four body corners and never the segment, so the hop tunnelled through walls up to
  // 3 tiles thick (5 sprinting). Mirrors the proven Drey PoC: a 2-tile wall, dt pinned to 0.6.
  {
    const dz = S.zones.get('drey');
    const d = dz.dungeon;
    const at = (tx, ty) => ty * d.W + tx;
    const snap = { tiles: d.tiles.slice(), heights: d.heights.slice(), bridges: d.bridges.slice(), tileType: d.tileType ? d.tileType.slice() : null };
    // A flat 3-row corridor well inside the map, with a 2-TILE-THICK wall (4 world units at TILE=2).
    const bx = 8, by = 8;
    for (let dy = -1; dy <= 1; dy++) for (let i = 0; i <= 10; i++) { d.tiles[at(bx + i, by + dy)] = 1; d.heights[at(bx + i, by + dy)] = 0; d.bridges[at(bx + i, by + dy)] = -1; if (d.tileType) d.tileType[at(bx + i, by + dy)] = 0; }
    for (let dy = -1; dy <= 1; dy++) { d.tiles[at(bx + 4, by + dy)] = 0; d.tiles[at(bx + 5, by + dy)] = 0; }

    const from = tileToWorld(bx + 3, by);
    const to = tileToWorld(bx + 6, by);   // 3 tiles = 6 world units, inside the 6.3u walking budget
    const wallFarEdge = tileToWorld(bx + 5, by).x;

    // The exploit's precondition, asserted so this test cannot silently stop testing anything:
    // the single endpoint check the old code performed STILL says "yes" for this hop.
    check(canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, 0, true, false) === true, 'SEC PHASE setup: the endpoint-only canMoveTo the old handleMove used still ACCEPTS this hop (the wall is only visible along the path)');

    const { p: Ph } = await spawnPlayer('Phasepaw', 'phasepass9');
    game.placeInZone(Ph, 'drey');
    const tryMove = (gapMs, sprint) => {
      Ph.x = from.x; Ph.z = from.z; Ph.elev = 0;
      Ph.dead = false; Ph.climbing = false; Ph.gliding = false; Ph.airborneUntil = 0;
      Ph.lastMoveAt = Date.now() - gapMs;
      game.handleMove(Ph, [to.x, to.z, 0, 1, sprint ? 1 : 0, 0]);
      return Ph.x;
    };
    check(tryMove(10000, false) <= wallFarEdge, `SEC PHASE: a THROTTLED (dt=0.6) long move is BLOCKED by the 2-tile wall (ended at x=${Ph.x.toFixed(2)}, wall far edge ${wallFarEdge})`);
    check(tryMove(10000, true) <= wallFarEdge, 'SEC PHASE: sprinting through the throttle window does not phase either');
    check(tryMove(100, false) <= wallFarEdge, 'SEC PHASE: the same move at normal 100ms cadence is blocked as it always was');

    // Not a speed nerf: with the wall gone, the identical throttled move still travels its full
    // clamped distance — the fix gates GEOMETRY, not sustained speed.
    for (let dy = -1; dy <= 1; dy++) { d.tiles[at(bx + 4, by + dy)] = 1; d.tiles[at(bx + 5, by + dy)] = 1; d.heights[at(bx + 4, by + dy)] = 0; d.heights[at(bx + 5, by + dy)] = 0; }
    check(Math.abs(tryMove(10000, false) - to.x) < 0.01, `SEC PHASE: with the wall removed the same throttled move completes in full (x=${Ph.x.toFixed(2)} vs target ${to.x}) — a geometry gate, not a speed nerf`);
    // ...and an ordinary short step is untouched (steps === 1 → the identical single canMoveTo).
    Ph.x = from.x; Ph.z = from.z; Ph.elev = 0; Ph.lastMoveAt = Date.now() - 100;
    game.handleMove(Ph, [from.x + 0.3, from.z, 0, 1, 0, 0]);
    check(Math.abs(Ph.x - (from.x + 0.3)) < 0.01, 'SEC PHASE: a normal short step still lands exactly where it always did');

    d.tiles.set(snap.tiles); d.heights.set(snap.heights); d.bridges.set(snap.bridges);
    if (snap.tileType) d.tileType.set(snap.tileType);
  }

  // --- FIX 5a: a prototype-key zone id is refused ---
  // `ZONE_DEFS[zoneId]` truthiness accepted every Object.prototype member, so 'constructor',
  // '__proto__', 'toString' and friends all read as "known zone" and could be written to disk.
  {
    for (const bogus of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
      check(levelInternal.knownZone(bogus) === false, `SEC: knownZone("${bogus}") is false (own-property check, not truthiness)`);
      sockEd.clear();
      handleSaveZone(Ed, { zone: bogus, dungeon: serializeDungeon(S.zones.get(madeId).dungeon) });
      check(sockEd.last('zonesaved')?.ok === false && /unknown zone/i.test(sockEd.last('zonesaved')?.reason || ''), `SEC: savezone refuses the prototype-key zone id "${bogus}"`);
      check(!fs.existsSync(draftPath(bogus)), `SEC: no level draft was written for "${bogus}"`);
      sockEd.clear();
      handleLevelChatCommand(Ed, `/levelrestore ${bogus} 1`);
      check(/unknown zone/i.test(sockEd.last('toast')?.msg || ''), `SEC: /levelrestore refuses the prototype-key zone id "${bogus}"`);
    }
    check(levelInternal.knownZone('drey') === true, 'SEC: a real zone id is still accepted');
  }

  // --- FIX 5b: the custom-zone NAME is stripped of markup on the way IN ---
  // The name reaches an innerHTML sink in the Vista window; the client sink is hardened
  // separately, this is the input side — nothing tag-shaped is ever stored or re-broadcast.
  {
    const evil = '<img src=x onerror="alert(1)">Nook';
    check(!/[<>&"'`\\]/.test(levelInternal.sanitizeZoneName(evil)), `SEC XSS: markup metacharacters are stripped from a zone name (got "${levelInternal.sanitizeZoneName(evil)}")`);
    check(levelInternal.sanitizeZoneName('') === 'New Map' && levelInternal.sanitizeZoneName('<<<>>>') === 'New Map', 'SEC XSS: a name that sanitizes to nothing falls back to the default');
    check(levelInternal.sanitizeZoneName('  Cosy   Hollow  ') === 'Cosy Hollow', 'SEC XSS: an ordinary name survives intact (whitespace collapsed, as elsewhere)');
    check(levelInternal.sanitizeZoneName('a'.repeat(200)).length === 40, 'SEC XSS: the length cap still holds');
    handleNewZone(Ed, { name: evil, template: 'pad' });
    const madeEvil = [...S.zones.keys()].find((id) => S.zones.get(id).def && /Nook$/.test(S.zones.get(id).def.name || '') && id !== madeId);
    check(!!madeEvil && !/[<>"']/.test(S.zones.get(madeEvil).def.name), `SEC XSS: the live zone stores the sanitized name ("${madeEvil && S.zones.get(madeEvil).def.name}")`);
  }

  // --- FIX 5c: handleNewZone is capped like every other custom store ---
  // It had NO cap at all, unlike MAX_CUSTOM_ITEMS / MAX_CUSTOM_PER_TABLE / MAX_CUSTOM_ASSETS —
  // and every zone costs a level draft plus up to 32 history snapshots on the volume. Filled via
  // the persistence manifest (the same list replayed into ZONE_DEFS at boot) so the cap is proven
  // against persisted state, not just this process's zone map. LAST block in the file: the filler
  // entries deliberately outlive it.
  {
    const cap = levelInternal.MAX_CUSTOM_ZONES;
    check(Number.isInteger(cap) && cap > 0, `SEC: handleNewZone has a MAX_CUSTOM_ZONES cap (${cap}), mirroring the other custom stores`);
    for (let i = persistence.getCustomZonesCached().length; i < cap; i++) persistence.addCustomZone(`m-secfill-${i}`, `Filler ${i}`);
    check(persistence.getCustomZonesCached().length === cap, 'SEC: the custom-zone manifest is filled to the cap');
    const zonesAtCap = S.zones.size;
    sockEd.clear();
    handleNewZone(Ed, { name: 'One Too Many', template: 'pad' });
    check(S.zones.size === zonesAtCap, 'SEC: handleNewZone at the cap creates NO new zone (unbounded disk + memory growth is closed)');
    check(/limit/i.test(sockEd.last('toast')?.msg || ''), `SEC: the owner is told why ("${sockEd.last('toast')?.msg}")`);
    check(!fs.existsSync(draftPath('m-one-too-many')), 'SEC: no level draft was written for the refused map');
  }
}

// ---------------------------------------------------------------------------
// DoS / resource-exhaustion criticals. Every handler below was reachable from an ordinary
// unprivileged socket at the full global rate limit (50 msg/s), and every one of them costs the
// SERVER far more than it costs the caller — a synchronous fsync'd disk write, a full zone
// serialization, a broadcast to every player in a hub. That asymmetry is the whole bug class:
// the global message bucket bounds MESSAGES, not WORK.
//
// These run LAST because DOS-1 deliberately deletes and re-watches characters.json.
console.log('DOS-1/3/4/6: expensive client-triggered handlers are rate-limited server-side');
{
  const CHARS = path.join(process.env.DATA_DIR, 'characters.json');

  // --- DOS-1 (CRITICAL): `{"t":"save"}` was an unthrottled synchronous fsync'd full-DB write ---
  // saveNow() was `markDirty(); saveAll();` — persistence.atomicWrite does openSync +
  // writeFileSync + fsyncSync + a .bak copyFileSync + renameSync + a directory fsyncSync, ALL
  // synchronously on the event loop. Measured at ~11.4ms per call against a 27KB store on local
  // NVMe (20-60ms on a Railway network volume). `setInterval(() => ws.send('{"t":"save"}'), 0)`
  // from one devtools console = 50/s × 11.4ms = ~570ms of BLOCKED EVENT LOOP per second, from a
  // SINGLE socket. Two sockets ≈ 100% blocked: the tick starves, every player pings out, /healthz
  // stops answering, and Railway's healthcheck restart-loops the deploy.
  {
    const { p: Saver, sock: sockSave } = await spawnPlayer('Diskspam', 'diskpass-1');
    persistence.markDirty();
    persistence.saveAll();          // flush anything pending so the file below is OURS
    fs.rmSync(CHARS, { force: true }); // only a REAL write can bring it back
    sockSave.clear();

    const t0 = Date.now();
    for (let i = 0; i < 40; i++) game.saveNow(Saver); // the exploit, verbatim
    const elapsed = Date.now() - t0;

    // (a) the load-bearing assertion: ZERO synchronous disk writes. Pre-fix this loop performed
    //     40 fsync'd full-store writes and characters.json was back on disk immediately.
    check(!fs.existsSync(CHARS), 'DOS-1: 40 rapid saves perform ZERO synchronous disk writes (routed through the 2s coalescer)');
    // (b) …and the whole burst is essentially free on the event loop. Pre-fix: ~456ms of blocking.
    check(elapsed < 100, `DOS-1: 40 rapid saves cost ${elapsed}ms of event-loop time (pre-fix: ~40 × 11.4ms of fsync)`);
    // (c) the per-player cooldown answers the button-masher instead of leaving the menu dead.
    const saved = sockSave.got('toast').filter((t) => /Progress saved/.test(t.msg));
    const cooled = sockSave.got('toast').filter((t) => /Already saved/.test(t.msg));
    check(saved.length === 1, `DOS-1: exactly one save is accepted per cooldown window (got ${saved.length})`);
    check(cooled.length === 39, `DOS-1: the other 39 get a friendly "already saved" toast, not silence (got ${cooled.length})`);
    check(game.SAVE_COOLDOWN_MS >= 10_000, `DOS-1: the per-player save cooldown is at least 10s (${game.SAVE_COOLDOWN_MS}ms)`);

    // (d) …and the save STILL LANDS. A throttle that quietly stopped persisting progress would be
    //     a worse bug than the one it fixed, so prove the coalesced write actually reaches disk.
    await new Promise((r) => setTimeout(r, 2400)); // > scheduleSave()'s 2s debounce
    check(fs.existsSync(CHARS), 'DOS-1: the coalesced write does reach disk — progress is still saved, just once');
    let onDisk = null;
    try { onDisk = JSON.parse(fs.readFileSync(CHARS, 'utf8')); } catch { /* stays null */ }
    check(Array.isArray(onDisk) && onDisk.some((c) => c.name === 'Diskspam'), 'DOS-1: …and it contains the saving player');

    // (e) the disconnect path must still be durable — leaveWorld's own scheduleSave is untouched.
    const { p: Leaver } = await spawnPlayer('Leavernut', 'leavepass-1');
    fs.rmSync(CHARS, { force: true });
    game.leaveWorld(Leaver);
    await new Promise((r) => setTimeout(r, 2400));
    check(fs.existsSync(CHARS), 'DOS-1: the disconnect flush (leaveWorld → scheduleSave) still persists reliably');
  }

  // --- DOS-4 (HIGH): `resync` had no SERVER-side throttle ---------------------
  // handleResync builds and stringifies the ENTIRE zone payload (every player, enemy, loot drop,
  // node, acorn, npc, chest) — measured at ~25KB in a 150-player Drey. net.js self-throttles to
  // one per 700ms; a hostile client simply deletes that line. At 600 msg/s from one IP that is
  // ~15MB/s of JSON.stringify. state.js's send() backpressure guard does NOT help: zonePayload()
  // is an ARGUMENT, so the object is built and serialized before send() can drop the frame.
  {
    const { p: Spammer, sock: sockSpam } = await spawnPlayer('Resyncnut', 'resyncpass-1');
    teleport(Spammer, 'drey', 20, 20);
    sockSpam.clear();
    for (let i = 0; i < 50; i++) game.handleResync(Spammer);
    check(sockSpam.got('resync').length === 1, `DOS-4: 50 rapid resyncs produce ONE zone payload (got ${sockSpam.got('resync').length}, pre-fix: 50)`);
    check(game.RESYNC_COOLDOWN_MS >= 500, `DOS-4: the server-side floor is at least 500ms (${game.RESYNC_COOLDOWN_MS}ms), mirroring net.js's own 700ms`);
    // Dropped silently on purpose — a hostile client needs no feedback, and an honest one already
    // waits 700ms so it never sees this path at all.
    check(sockSpam.got('toast').length === 0, 'DOS-4: throttled resyncs are dropped silently (no toast amplification)');
    // …and once the window rolls, a genuinely desynced client still self-heals.
    Spammer.lastResyncAt = 0;
    game.handleResync(Spammer);
    check(sockSpam.got('resync').length === 2, 'DOS-4: a resync after the window still delivers a full roster (self-heal preserved)');
  }

  // --- DOS-3 (HIGH): `peritravel` was unthrottled zone re-entry ---------------
  // periTravel → travel → placeInZone emits broadcastZone('pl') + broadcastZone('pj') (each
  // iterating every player in the zone) plus a full zonePayload. Its gates were "destination
  // visited" and "current zone safe !== false" — and drey/glade/boughmarket/oakheart/roost are
  // ALL safe:true, so bouncing between two hubs was legal at the full 50/s. 12 sockets × 50/s
  // into a 150-player hub is ~180,000 ws.send() calls/s and ~15MB/s of JSON.stringify.
  // p.portalLockUntil already existed and the TICK's portal-proximity check already honored it —
  // this handler simply didn't.
  {
    const { p: Bouncer, sock: sockB } = await spawnPlayer('Bouncenut', 'bouncepass-1');
    Bouncer.char.visited = ['drey', 'glade'];
    teleport(Bouncer, 'drey', 10, 10); // placeInZone stamps portalLockUntil = now + 2500
    check(Bouncer.portalLockUntil > Date.now(), 'DOS-3: (precondition) placeInZone arms the 2.5s portal lock');
    check(ZONE_DEFS.drey.safe !== false && ZONE_DEFS.glade.safe !== false,
      'DOS-3: (precondition) both hubs are safe zones — the old gates would have allowed this forever');
    sockB.clear();
    for (let i = 0; i < 25; i++) game.periTravel(Bouncer, Bouncer.zone === 'drey' ? 'glade' : 'drey');
    check(Bouncer.zone === 'drey', 'DOS-3: 25 rapid periscope hops move the player ZERO times while the lock is up');
    // The refusal toast is itself throttled — otherwise the "slow down" reply becomes the new
    // 50/s send amplifier.
    check(sockB.got('toast').length <= 1, `DOS-3: the refusal toast is throttled too (got ${sockB.got('toast').length} for 25 attempts)`);
    // Once the lock expires the periscope works normally — this is a rate limit, not a new gate.
    Bouncer.portalLockUntil = 0;
    game.periTravel(Bouncer, 'glade');
    check(Bouncer.zone === 'glade', 'DOS-3: once the lock expires the periscope travels normally');
    check(Bouncer.portalLockUntil > Date.now(), 'DOS-3: …and arriving re-arms the lock, so the next hop is rate-limited too');
  }

  // --- DOS-6 (MEDIUM): party invite / trade request were unthrottled targeted spam ---
  // Both did `[...S.players.values()].find(...)` (an O(P) array allocation per message) and then
  // pushed a frame at a player named by the ATTACKER, with no limit. 600 invites/s aimed at one
  // squirrel filled THEIR outbound buffer to state.js's 1MB backpressure guard, at which point
  // their real game frames started being dropped instead. Throttled with a token bucket rather
  // than a flat cooldown, because real social play is bursty (see server/social.js).
  {
    const { p: Pest, sock: sockPest } = await spawnPlayer('Pesternut', 'pestpass-1');
    const { p: Prey, sock: sockPrey } = await spawnPlayer('Preynut', 'preypass-1');
    for (const [pl, x] of [[Pest, 70], [Prey, 71]]) teleport(pl, 'drey', x, 70);
    sockPest.clear(); sockPrey.clear();

    for (let i = 0; i < 200; i++) handleParty(Pest, { a: 'invite', name: 'Preynut' });
    const invitesLanded = sockPrey.got('party').filter((m) => m.k === 'invite').length;
    check(invitesLanded > 0 && invitesLanded <= social.SOCIAL_BURST,
      `DOS-6: 200 party invites at one victim deliver at most the burst allowance (${invitesLanded} landed, pre-fix: 200)`);
    check(sockPest.got('toast').some((t) => /Easy there/.test(t.msg)), 'DOS-6: the spammer is told to slow down rather than silently succeeding');

    // The budget is SHARED with trade requests, so alternating request types can't double the rate.
    sockPrey.clear();
    for (let i = 0; i < 200; i++) handleTrade(Pest, { a: 'req', name: 'Preynut' });
    check(sockPrey.got('trade').filter((m) => m.k === 'req').length === 0,
      'DOS-6: trade requests share ONE budget with party invites — switching type does not refill it');

    // A normal burst still works: a party leader must be able to invite several friends at once.
    const { p: Lead } = await spawnPlayer('Leadnut', 'leadpass-1');
    const friends = [];
    for (const n of ['Palone', 'Paltwo', 'Palthree']) friends.push((await spawnPlayer(n, `${n}pass-1`)).p);
    for (const f of [Lead, ...friends]) teleport(f, 'drey', 80, 80);
    let delivered = 0;
    for (const f of friends) {
      const fs2 = S.sockets.get(f.id);
      fs2.clear();
      handleParty(Lead, { a: 'invite', name: f.char.name });
      if (fs2.got('party').some((m) => m.k === 'invite')) delivered++;
    }
    check(delivered === 3, `DOS-6: a leader can still invite three friends back-to-back (${delivered}/3) — the fix is a burst budget, not a cooldown`);

    // …and the per-TARGET bucket stops a swarm of senders burying one player while each stays
    // individually under the sender limit.
    const { p: Victim } = await spawnPlayer('Swarmed', 'swarmpass-1');
    teleport(Victim, 'drey', 90, 90);
    const sockVictim = S.sockets.get(Victim.id);
    sockVictim.clear();
    const swarm = [];
    for (let i = 0; i < 12; i++) swarm.push((await spawnPlayer(`Swarmer${i}`, `swarmerpass-${i}`)).p);
    for (const s of swarm) { teleport(s, 'drey', 90, 91); handleParty(s, { a: 'invite', name: 'Swarmed' }); }
    const buried = sockVictim.got('party').filter((m) => m.k === 'invite').length;
    check(buried > 0 && buried <= social.SOCIAL_TARGET_BURST,
      `DOS-6: 12 distinct senders can't bury one victim — ${buried} invites landed (cap ${social.SOCIAL_TARGET_BURST}), each sender individually under its own limit`);
  }
}

// ---------------------------------------------------------------------------
// DOS-2c: the per-IP anti-abuse windows key on an IPv6 /64, not the full address.
// index.js can't be imported (it boots a world and binds a port), so the bucketing function it
// uses lives in its own pure module; the end-to-end proof that the CONNECTION CAP actually
// honors it rides a real server in test/smoke.mjs.
console.log('DOS-2c: per-IP windows bucket an IPv6 /64 as one client');
{
  // The bug: MAX_CONN_PER_IP (12) keyed on the full 128-bit address. The smallest block an ISP
  // hands a single customer is a /64 — 2^64 addresses, all free to mint from one machine — so
  // one customer could open 12 × 2^64 connections. That is not a cap.
  const a = ipBucket('2001:db8:abcd:1234::1');
  const b = ipBucket('2001:db8:abcd:1234:ffff:ffff:ffff:ffff');
  check(a === b, `DOS-2c: two addresses in the same /64 share one bucket (${a} === ${b})`);
  check(ipBucket('2001:db8:abcd:1234::1') !== ipBucket('2001:db8:abcd:1235::1'),
    'DOS-2c: a DIFFERENT /64 is a different bucket — the cap still separates real customers');
  check(ipBucket('2001:0db8:abcd:1234:0000:0000:0000:0001') === a,
    'DOS-2c: the fully-expanded form of the same address buckets identically (no zero-padding bypass)');
  check(ipBucket('2001:DB8:ABCD:1234::1') === a, 'DOS-2c: case is normalized (no uppercase-hex bypass)');
  check(ipBucket('[2001:db8:abcd:1234::1]') === a, 'DOS-2c: a bracketed literal buckets identically');
  check(ipBucket('2001:db8:abcd:1234::1%eth0') === a, 'DOS-2c: a zone-id suffix is stripped, not treated as a fresh address');
  check(ipBucket('2001:db8:abcd:1234::0.0.0.1') === a, 'DOS-2c: an embedded-IPv4 tail buckets to the same /64');

  // IPv4 is scarce — one address IS the unit of identity, so it must key on itself, and the
  // v4-mapped form must not become a separate bucket from the plain one.
  check(ipBucket('203.0.113.7') === '203.0.113.7', 'DOS-2c: an IPv4 address still keys on itself (unchanged)');
  check(ipBucket('203.0.113.7') !== ipBucket('203.0.113.8'), 'DOS-2c: two IPv4 addresses stay distinct buckets');
  check(ipBucket('::ffff:203.0.113.7') === '203.0.113.7', 'DOS-2c: a v4-mapped address collapses to the IPv4 it is (no dual-stack bypass)');
  check(ipBucket('::1') === ipBucket('::1') && ipBucket('::1') === '0000:0000:0000:0000::/64', 'DOS-2c: loopback is handled without throwing');
  check(ipBucket('') === 'unknown' && ipBucket(null) === 'unknown' && ipBucket(undefined) === 'unknown', 'DOS-2c: a missing address degrades to one shared "unknown" bucket');
  check(ipBucket('not:an:address:at:all:!:!:!') === 'not:an:address:at:all:!:!:!',
    'DOS-2c: an unparseable literal falls back to itself — never widened by accident');
}

// ---------------------------------------------------------------------------
console.log('CHEEK CARGO: pack fullness → look.cheeks (stepped curve, broadcast-on-change, per-char opt-out)');
{
  const { CHEEK_LEVELS, cheekLevelForCargo, cheekValueForLevel } = await import('../shared/cheekcargo.js');
  const { refreshCheekCargo, cheekTargetFor, CHEEK_RESTING, rollGear } = await import('../server/loot.js');

  // --- (1) THE CURVE steps, and only at the documented thresholds ---
  // shared/cheekcargo.js's curve is settled; this pins it. The step structure is not a detail — it
  // IS the performance argument, because only a CHANGE of level ever reaches the wire. A 20-slot
  // pack must therefore change cheek level at exactly five item counts, and at no others.
  {
    const CAP20_STEPS = [1, 4, 8, 13, 18]; // used-slot counts where the level increments: 0→1→2→3→4→5
    const steps = [];
    let monotonic = true;
    let prev = cheekLevelForCargo(0, 20);
    check(prev === 0, 'CHEEK CARGO: an empty 20-slot pack is level 0 (an ordinary face, not a hollow one)');
    for (let used = 1; used <= 20; used++) {
      const lv = cheekLevelForCargo(used, 20);
      if (lv < prev) monotonic = false;
      if (lv !== prev) steps.push(used);
      prev = lv;
    }
    check(monotonic, 'CHEEK CARGO: the level never goes DOWN as a pack fills');
    check(String(steps) === String(CAP20_STEPS), `CHEEK CARGO: a 20-slot pack steps at exactly items ${CAP20_STEPS} — and nowhere else (got ${steps})`);
    check(steps.length === CHEEK_LEVELS - 1, `CHEEK CARGO: that is ${CHEEK_LEVELS - 1} transitions across 20 pickups — the rebuild budget the design promises`);
    check(prev === CHEEK_LEVELS - 1, 'CHEEK CARGO: a full pack reaches the top level');

    // The top level is EARNED at ~90%, at every bag size — the eased curve alone can't reach it.
    let topTooEarly = false;
    for (const cap of [20, 24, 28, 32, 36]) {
      for (let used = 0; used < cap * 0.9; used++) if (cheekLevelForCargo(used, cap) === CHEEK_LEVELS - 1) topTooEarly = true;
    }
    check(!topTooEarly, 'CHEEK CARGO: the stuffed top level is unreachable below ~90% full at EVERY bag size');

    // Level 0 is reserved for a genuinely empty pack: any cargo at all shows something.
    let zeroOnlyWhenEmpty = true;
    for (const cap of [20, 36]) for (let used = 1; used <= cap; used++) if (cheekLevelForCargo(used, cap) === 0) zeroOnlyWhenEmpty = false;
    check(zeroOnlyWhenEmpty, 'CHEEK CARGO: level 0 means EMPTY — one item in the pack already shows a bulge');

    // The levels map onto distinct renderer values spread across the 0..10 scale.
    const values = new Set();
    for (let l = 0; l < CHEEK_LEVELS; l++) values.add(cheekValueForLevel(l));
    check(values.size === CHEEK_LEVELS, `CHEEK CARGO: all ${CHEEK_LEVELS} levels map to DISTINCT cheek values (${[...values]})`);
    check(cheekValueForLevel(0) === 0 && cheekValueForLevel(CHEEK_LEVELS - 1) === 10, "CHEEK CARGO: the levels span the renderer's full 0..10 range");
  }

  // --- (2) CAPACITY is the character's real bagSlots, never a hardcoded 20 ---
  // 18 items is 90% of a starter pack (stuffed) but only 50% of a fully-upgraded 36-slot one. A
  // hardcoded 20 would read an upgraded pack as stuffed at half full — and would make the Cheek
  // Pouch craft read as a cosmetic downgrade the moment the count wrapped past the old capacity.
  {
    const occupied = (n, cap) => {
      const c = { look: { cheeks: 5 }, inv: new Array(cap).fill(null) };
      for (let i = 0; i < n; i++) c.inv[i] = { b: 'oakStaff' };
      return c;
    };
    const big = occupied(18, 36);
    check(cheekTargetFor(big) === cheekValueForLevel(cheekLevelForCargo(18, 36)), 'CHEEK CARGO: an upgraded pack derives from its own 36-slot capacity');
    check(cheekTargetFor(big) !== cheekValueForLevel(CHEEK_LEVELS - 1), 'CHEEK CARGO: 18 items in a 36-slot pack is NOT stuffed (capacity is the real bagSlots, never 20)');
    check(cheekTargetFor(occupied(18, 20)) === cheekValueForLevel(CHEEK_LEVELS - 1), 'CHEEK CARGO: …while the SAME 18 items in a 20-slot pack IS stuffed');
    check(cheekTargetFor(occupied(36, 36)) === cheekValueForLevel(CHEEK_LEVELS - 1), 'CHEEK CARGO: a full 36-slot pack is stuffed too — full is full, whatever full means for you');

    // Fullness is occupied SLOTS, not item count: a 20-stack of berries is one slot of bulge.
    const stacked = { look: { cheeks: 5 }, inv: new Array(20).fill(null) };
    stacked.inv[0] = { b: 'redBerry', q: 20 };
    check(cheekTargetFor(stacked) === cheekValueForLevel(cheekLevelForCargo(1, 20)), 'CHEEK CARGO: fullness counts occupied SLOTS, not items — one 20-stack is one slot');
  }

  // --- (3) LIVE: a level change broadcasts exactly once; an unchanged level broadcasts NOTHING ---
  const { p: Hauler, sock: hSock } = await spawnPlayer('Haulersqwirl', 'haulpass');
  const { p: Watcher, sock: wSock } = await spawnPlayer('Watchersqwirl', 'watchpass');
  const seenByWatcher = () => wSock.got('ev').filter((m) => m.k === 'look' && m.id === Hauler.id);
  const usedNow = () => Hauler.char.inv.reduce((n, s) => n + (s ? 1 : 0), 0);
  const wantNow = () => cheekValueForLevel(cheekLevelForCargo(usedNow(), Hauler.char.inv.length));
  {
    check(Hauler.zone === Watcher.zone, '(setup) both squirrels share a zone, so the zone broadcast is observable');
    check(Hauler.char.look.cheeks === cheekValueForLevel(0), "CHEEK CARGO: a fresh squirrel joins with empty cheeks — the join refresh overrode sanitizeLook's resting default");

    wSock.clear();
    addItem(Hauler.char, rollGear(1)); // 1 slot → level 1: a real change
    game.sendInv(Hauler);
    check(seenByWatcher().length === 1, `CHEEK CARGO: a level change broadcasts the look ev EXACTLY once to the zone (got ${seenByWatcher().length})`);
    check(Hauler.char.look.cheeks === wantNow(), 'CHEEK CARGO: …and the broadcast value is the derived one');
    const afterFirst = Hauler.char.look.cheeks;

    // THE PERFORMANCE GUARANTEE. Items 2 and 3 stay inside level 1, so two more inventory settles —
    // two more trips through the sendInv choke point — must put nothing whatsoever on the wire.
    // This is what turns "a merged-mesh rebuild on every pickup" into "a handful per session".
    wSock.clear();
    addItem(Hauler.char, rollGear(1)); game.sendInv(Hauler);
    addItem(Hauler.char, rollGear(1)); game.sendInv(Hauler);
    check(seenByWatcher().length === 0, `CHEEK CARGO: pickups that DON'T change the level broadcast NOTHING (got ${seenByWatcher().length})`);
    check(Hauler.char.look.cheeks === afterFirst, 'CHEEK CARGO: …and leave the stored value untouched');
    check(usedNow() === 3, '(setup) the pack really did take all three items');

    // A redundant refresh is likewise silent, and says so.
    wSock.clear();
    const moved = refreshCheekCargo(Hauler);
    check(moved === false && seenByWatcher().length === 0, 'CHEEK CARGO: refreshing an unchanged pack returns false and sends nothing');

    // Crossing into level 2 costs exactly one more broadcast.
    wSock.clear();
    addItem(Hauler.char, rollGear(1)); // 4th slot → level 2
    game.sendInv(Hauler);
    check(seenByWatcher().length === 1, `CHEEK CARGO: crossing the next threshold costs exactly one broadcast (got ${seenByWatcher().length})`);
    check(Hauler.char.look.cheeks === wantNow() && Hauler.char.look.cheeks > afterFirst, 'CHEEK CARGO: …and the cheeks are visibly fuller than the level below');
  }

  // --- (4) THE TOGGLE: off suppresses updates entirely; on re-derives at once ---
  {
    Hauler.lastCheekToggleAt = 0; // clear the anti-spam stamp (its own test is below)
    wSock.clear(); hSock.clear();
    game.handleCheekCargo(Hauler, false);
    check(Hauler.char.hideCargo === true, 'CHEEK CARGO: turning the toggle OFF sets the persisted per-character flag');
    check(Hauler.char.look.cheeks === CHEEK_RESTING, 'CHEEK CARGO: …parks the cheeks at the fixed resting value');
    check(seenByWatcher().length === 1, 'CHEEK CARGO: …and broadcasts that one settle, so everyone sees it park');
    check(hSock.last('cheekcargo')?.on === 0, 'CHEEK CARGO: the server echoes the settled flag back to its owner (the checkbox never trusts its own click)');

    // With it off, filling the pack must move NOTHING — no writes, no broadcasts, ever.
    wSock.clear();
    for (let i = 0; i < 8; i++) { addItem(Hauler.char, rollGear(1)); game.sendInv(Hauler); }
    check(usedNow() >= 12 && cheekLevelForCargo(usedNow(), Hauler.char.inv.length) > 1, '(setup) the pack genuinely filled past the level it was showing');
    check(Hauler.char.look.cheeks === CHEEK_RESTING, 'CHEEK CARGO: with the toggle OFF, a filling pack never rewrites the cheeks');
    check(seenByWatcher().length === 0, `CHEEK CARGO: …and never broadcasts (got ${seenByWatcher().length})`);
    check(refreshCheekCargo(Hauler) === false, 'CHEEK CARGO: …and the choke point itself reports no change while opted out');

    // Back ON snaps to the haul accumulated while it was hidden.
    Hauler.lastCheekToggleAt = 0;
    wSock.clear(); hSock.clear();
    game.handleCheekCargo(Hauler, true);
    check(Hauler.char.hideCargo === undefined, 'CHEEK CARGO: turning it back ON drops the field entirely — absent IS the default');
    check(Hauler.char.look.cheeks === wantNow(), 'CHEEK CARGO: …and the cheeks snap to the haul accumulated while it was off');
    check(seenByWatcher().length === 1 && hSock.last('cheekcargo')?.on === 1, 'CHEEK CARGO: …in one broadcast, with the flag echoed back as ON');
  }

  // --- (5) SERVER-AUTHORITATIVE: no client message can name its own cheek value ---
  {
    const dreyMirrorZone = S.zones.get('drey');
    const mir = dreyMirrorZone.npcs.find((n) => n.key === 'mirror');
    teleport(Hauler, 'drey', mir.x + 1, mir.z);
    Hauler.elev = mir.elev || 0;
    Hauler.char.acorns = 100;
    const before = Hauler.char.look.cheeks;
    game.handleSetLook(Hauler, { fur: 7, tail: 2, cheeks: 10 }); // a forged "look how much I'm hauling" face
    check(Hauler.char.look.fur === 7 && Hauler.char.look.tail === 2, 'CHEEK CARGO: the Preening Mirror still restyles everything else');
    check(before !== 10 && Hauler.char.look.cheeks === before, 'CHEEK CARGO: a client-supplied cheeks value is overwritten by the derived one — you cannot buy a stuffed face');
    check(Hauler.char.look.cheeks === wantNow(), 'CHEEK CARGO: …the mirror leaves the cheeks exactly where the pack says they belong');
  }

  // --- (6) EXISTING CHARACTERS: an arbitrary stored cheeks value is reconciled, never a crash ---
  {
    // Every pre-feature save carries a `cheeks` from back when it was a creator slider, including
    // values that correspond to no cargo level at all. The first refresh simply overwrites it.
    const legacy = await persistence.authenticate('Legacycheeks', 'legacypass', { fur: 2, cheeks: 7 });
    check(legacy.ok && legacy.char.look.cheeks === 7, '(setup) the stored look really does carry an off-curve cheeks value');
    const { p: Legacy, sock: lSock } = await spawnPlayer('Legacycheeks', 'legacypass');
    check(Legacy.char.look.cheeks === cheekValueForLevel(0), 'CHEEK CARGO: an off-curve legacy cheeks value is reconciled on join (empty pack → empty cheeks)');
    const wel = lSock.last('welcome');
    check(wel.you.look.cheeks === Legacy.char.look.cheeks, 'CHEEK CARGO: the welcome carries the RECONCILED value, not the stored one');
    check(wel.cheekCargo === 1, 'CHEEK CARGO: the welcome carries the toggle state — 1 = ON, the shipping default');
    // The VISUAL half needs no bump (it rides the shipped look field + look ev, by design). The
    // TOGGLE does: a stale client has no checkbox for a setting only it can reach.
    check(PROTO >= 21, `CHEEK CARGO: PROTO reached 21 for the toggle's welcome field + {t:'cheekcargo'} message (${PROTO})`);
    check(wel.you.look.cheeks !== undefined, 'CHEEK CARGO: the cheeks themselves ride the EXISTING look field — no new wire shape for the visual');

    // A record with no look at all must be a no-op on the way through the choke point, not a throw.
    check(refreshCheekCargo({ id: 0, zone: 'drey', char: { inv: [null, null] } }) === false, 'CHEEK CARGO: a character with no look at all is a safe no-op, not a crash');
  }

  // --- (7) PERSISTENCE: round-trip, and a forged/corrupt flag sanitizes ---
  {
    const rt = (c) => persistence.sanitizeChar(JSON.parse(JSON.stringify({ name: 'Flag', look: { fur: 1 }, acorns: 0, xp: 0, level: 1, ...c })));
    check(rt({ hideCargo: true }).hideCargo === true, 'CHEEK CARGO: an OFF toggle survives a save/load round-trip');
    check(rt({}).hideCargo === undefined, 'CHEEK CARGO: an absent flag stays absent on load — missing means ON');
    check(rt({ hideCargo: false }).hideCargo === undefined, 'CHEEK CARGO: an explicit false collapses to absent (one representation of the default)');

    // Hand-edited / corrupt values normalize to strict-true-or-absent — never a truthy non-boolean
    // left sitting in a persisted field, and stable if the record is loaded a second time.
    let truthyOk = true;
    for (const junk of ['yes', 1, 42, {}, [], 'false']) {
      const c = rt({ hideCargo: junk });
      if (c.hideCargo !== true || rt(c).hideCargo !== true) truthyOk = false;
    }
    check(truthyOk, 'CHEEK CARGO: any truthy forged value sanitizes to exactly `true`, and is stable on a second load');
    let falsyOk = true;
    for (const junk of [0, '', null, NaN, false]) if ('hideCargo' in rt({ hideCargo: junk })) falsyOk = false;
    check(falsyOk, 'CHEEK CARGO: any falsy forged value sanitizes away entirely (back to the ON default)');

    // The full loop: a live character's own record round-trips with its real flag either way.
    check(persistence.sanitizeChar(JSON.parse(JSON.stringify(Hauler.char))).hideCargo === undefined, 'CHEEK CARGO: a character who toggled back ON round-trips as ON');
    Hauler.char.hideCargo = true;
    const off = persistence.sanitizeChar(JSON.parse(JSON.stringify(Hauler.char)));
    check(off.hideCargo === true && cheekTargetFor(off) === CHEEK_RESTING, 'CHEEK CARGO: a character who toggled OFF round-trips as OFF, still resting');
    delete Hauler.char.hideCargo;
  }

  // --- (8) DOS: one toggle makes every client in the zone rebuild an actor — so it's cooled down ---
  {
    Hauler.lastCheekToggleAt = 0;
    hSock.clear(); wSock.clear();
    for (let i = 0; i < 20; i++) game.handleCheekCargo(Hauler, i % 2); // the exploit: flip-flop at wire speed
    check(hSock.got('cheekcargo').length === 1, `CHEEK CARGO: a toggle-spamming client gets exactly ONE accepted flip per cooldown window (got ${hSock.got('cheekcargo').length})`);
    check(seenByWatcher().length <= 1, `CHEEK CARGO: …so the zone is asked to rebuild the actor at most once, not 20 times (got ${seenByWatcher().length})`);
    check(game.CHEEK_TOGGLE_COOLDOWN_MS >= 500, `CHEEK CARGO: the per-player toggle cooldown is at least 500ms (${game.CHEEK_TOGGLE_COOLDOWN_MS}ms)`);
  }
}

// ---------------------------------------------------------------------------
console.log(`\n${passed} passed, ${failed} failed`);
console.log(failed === 0 ? 'FLOWS PASS' : 'FLOWS FAIL');
process.exit(failed === 0 ? 0 : 1);
