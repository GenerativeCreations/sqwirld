// TP-1 — ADMIN TELEPORT (`/tpto <Name>`, `/tpback`) — the gate suite.
//
// /tpto is the widest movement primitive in the game: it walks around the Depths story gate, the
// re-entry waypoint, and canLeaveZone's boss seal, and it can follow a player anywhere forever.
// Almost every assertion in this file therefore defends a REFUSAL or a NON-WRITE rather than a
// feature. The load-bearing ones, and what must go red without the fix:
//
//   · LAYER 2 (the SEC-1 proof) — calling game.adminTeleport(nonOwner, name) DIRECTLY refuses and
//     moves nobody. Delete the check inside adminTeleport and the layer-1 (chat command) test
//     stays green while this one goes red. That independence is what makes the P2 dropdown's
//     {t:'admintp'} door — and any future /admin/tp route — safe to add without re-deriving the
//     rule, exactly as persistence.issueResetCode backs up /resetpass.
//   · DEPTHS EXACTNESS — the admin lands in the target's own shard id, verbatim, and
//     char.deepest is NOT written. Route it through travel() instead and the admin is either
//     refused by the main10 story gate or silently dropped on landing 1 of some other shard, and
//     `deepest` is stamped with a landing they never descended to (the 🏆 board goes dishonest).
//   · CLIMB LATCH — a mid-climb teleport must be able to MOVE at the far end. handleMove returns
//     early for the whole duration of a latch, so without endClimb + placeInZone's new reset the
//     admin arrives permanently frozen. Proven twice: once through /tpto, once against
//     placeInZone directly (every teleport-family path benefits from the choke-point fix).
//   · CONSUMED ALWAYS — over real sockets, with a third player in the zone: a REFUSED /tpto must
//     not fall through to the chat broadcast, or a non-owner's probe (and an owner's typo)
//     shouts a target's name at everyone present.
//   · SUMMON IS ABSENT — asserted structurally, not by reading the plan. No code path anywhere
//     moves the TARGET.
//
// Run: node test/admintp.mjs
import { tmpdir as sqwTmpdir } from 'node:os';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';

const OWNER = 'Tpowner';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-admintp-'));
process.env.OWNER_NAMES = OWNER;
process.env.DEPTHS_SHARD_CAP = '1'; // force parallel shards so "the target's EXACT shard" is testable
delete process.env.ADMIN_TP_DEVS;   // the default gate is what this file tests (the widening has its own child run)

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const { resolveShard } = await import('../server/depths.js');
const { companionOf } = await import('../server/companions.js');

let failed = 0;
const realLog = console.log;
const ok = (cond, msg) => { realLog((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// ---------------------------------------------------------------------------
// The audit tap. [admintp] lines are asserted on, so they are captured and kept out of the
// suite's own output; everything else the server prints still goes through.
// ---------------------------------------------------------------------------
const audit = [];
console.log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : String(x))).join(' ');
  if (s.startsWith('[admintp]')) { audit.push(s); return; }
  realLog(...a);
};
const auditSince = (n) => audit.slice(n);

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  toasts() { return this.got('toast').map((m) => m.msg); }
  clear() { this.msgs = []; }
  close() {}
}

async function spawnPlayer(name, pass = 'hunter2hunter2') {
  const auth = await persistence.authenticate(name, pass, { fur: 3 });
  if (!auth.ok) throw new Error(`auth failed for ${name}: ${auth.reason}`);
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  return { p, sock };
}

// A teleport stamps portalLockUntil (+2500ms) on the caller, and the refusals throttle their own
// toasts. Clearing both before an assertion keeps each test measuring the GATE, not the throttle
// — the same discipline test/tutorialisland.mjs's armRefusal uses. The DOS-3 block below is the
// one place that deliberately does NOT arm.
const arm = (p) => { p.portalLockUntil = 0; p.lastTpToastAt = 0; p.lastHollowToastAt = 0; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

persistence.load();
buildZones(12345);

const { p: Owner, sock: ownerSock } = await spawnPlayer(OWNER);
const { p: Pipkin, sock: pipkinSock } = await spawnPlayer('Pipkin');
const { p: Nutmeg, sock: nutmegSock } = await spawnPlayer('Nutmeg');
// Graduate everyone out of the tutorial nook so the ordinary cases aren't fighting the one-way
// latch (the nook has its own block below, and route 5 lives in test/tutorialisland.mjs).
for (const p of [Owner, Pipkin, Nutmeg]) game.travel(p, 'drey');

// ---------------------------------------------------------------------------
realLog('\n— AUTHORIZATION: two independent layers (SEC-1) —');
// ---------------------------------------------------------------------------
{
  ok(typeof game.canAdminTeleport === 'function', 'canAdminTeleport is exported — ONE predicate for every door onto the feature');
  ok(game.canAdminTeleport(Owner) === true, 'the world owner passes the gate');
  ok(game.canAdminTeleport(Pipkin) === false, 'an ordinary player does not');

  // LAYER 1 — the chat command.
  const before = { zone: Pipkin.zone, x: Pipkin.x, z: Pipkin.z };
  const mark = audit.length;
  arm(Pipkin); pipkinSock.clear();
  const consumed = game.handleChatCommand(Pipkin, `/tpto ${Nutmeg.char.name}`);
  ok(consumed === true, 'a REFUSED /tpto is still CONSUMED — it must never fall through to the chat broadcast');
  ok(Pipkin.zone === before.zone && Pipkin.x === before.x && Pipkin.z === before.z, 'layer 1: the refused caller has not moved a millimetre');
  ok(pipkinSock.toasts().some((t) => /Only the world owner can teleport/.test(t)), 'layer 1: they are told why, in /resetpass\'s wording');
  ok(auditSince(mark).length === 1 && /^\[admintp\] REFUSED Pipkin → "Nutmeg" — not authorized$/.test(auditSince(mark)[0]),
    `layer 1: the refusal is audited exactly once (got ${JSON.stringify(auditSince(mark))})`);

  // LAYER 2 — the shared core, called directly, the way P2's {t:'admintp'} handler will call it.
  // THIS is the assertion that goes red if the inner check is deleted while layer 1 stays green.
  const mark2 = audit.length;
  arm(Pipkin); pipkinSock.clear();
  const ret = game.adminTeleport(Pipkin, Nutmeg.char.name);
  ok(ret === true, 'layer 2: adminTeleport always reports "consumed"');
  ok(Pipkin.zone === before.zone && Pipkin.x === before.x && Pipkin.z === before.z,
    'LAYER 2 (the SEC-1 proof): calling the core DIRECTLY as a non-owner moves nobody');
  ok(pipkinSock.toasts().some((t) => /Only the world owner can teleport/.test(t)), 'layer 2: and refuses out loud');
  ok(auditSince(mark2).some((l) => /^\[admintp\] REFUSED Pipkin/.test(l)), 'layer 2: the direct-call refusal is audited too');
  ok(game.adminTeleportBack(Pipkin) === true && pipkinSock.toasts().filter((t) => /Only the world owner/.test(t)).length >= 2,
    'layer 2: /tpback\'s core carries the same independent gate');

  const { p: Devvy } = await spawnPlayer('Devvy');
  game.grantDev('Devvy');
  Devvy.isOwner = game.isOwnerName('Devvy');
  ok(Devvy.isOwner === true, 'a granted dev really does hold the WIDE p.isOwner right (editor access)');
  ok(game.canAdminTeleport(Devvy) === false, '…and is STILL refused the teleport by default — the gate is isGrantOwner, not p.isOwner');
}

// ---------------------------------------------------------------------------
realLog('\n— CROSS-ZONE: beside the target, on the target\'s layer, never on their tile —');
// ---------------------------------------------------------------------------
{
  game.travel(Nutmeg, 'meadow');
  Nutmeg.elev = 3; // an authored upper layer — a ground-snap arrival would land on 0 and be functionally not-there (sameLayer)
  const mark = audit.length;
  arm(Owner); ownerSock.clear(); nutmegSock.clear();
  const from = Owner.zone;
  ok(from !== 'meadow', 'the owner starts in a different zone from the target');
  ok(game.handleChatCommand(Owner, '/tpto Nutmeg') === true, '/tpto is consumed');
  ok(Owner.zone === 'meadow', 'the owner lands in the target\'s zone');
  ok(dist(Owner, Nutmeg) > 0, 'BESIDE the target, not inside them (two models on one tile occlude)');
  ok(dist(Owner, Nutmeg) <= 2.0, `…and within arm's reach (${dist(Owner, Nutmeg).toFixed(2)}u)`);
  ok(Owner.elev === 3, 'arrives on the TARGET\'s elevation — the trusted-authored-arrival branch, not the ground snap');
  ok(ownerSock.got('zone').length === 1, 'a cross-zone arrival sends exactly one zone payload');
  ok(nutmegSock.toasts().some((t) => /👑 Tpowner just arrived beside you/.test(t)),
    'LEGIBILITY: the target is TOLD, not merely shown — the arrival can never be unnoticed');
  ok(auditSince(mark).length === 1, 'exactly one audit line');
  ok(auditSince(mark)[0] === `[admintp] Tpowner → "Nutmeg" (meadow) from ${from}`,
    `the audit line names issuer, target, destination AND origin (got ${JSON.stringify(auditSince(mark)[0])})`);
  ok(!/\d+\.\d/.test(auditSince(mark)[0]), 'NO COORDINATES in the audit line — zone granularity is the auditable unit');
}

// ---------------------------------------------------------------------------
realLog('\n— /tpback —');
// ---------------------------------------------------------------------------
{
  const mark = audit.length;
  arm(Owner); ownerSock.clear();
  ok(game.handleChatCommand(Owner, '/tpback') === true, '/tpback is consumed');
  ok(Owner.zone === 'drey', 'it puts the owner back in the zone they left');
  ok(auditSince(mark)[0] === '[admintp] Tpowner ← back to drey from meadow',
    `the return is audited with the same tag (got ${JSON.stringify(auditSince(mark)[0])})`);

  // The record SWAPS, so /tpback toggles — a second one undoes a mis-aimed first.
  arm(Owner);
  game.handleChatCommand(Owner, '/tpback');
  ok(Owner.zone === 'meadow', '…and a second /tpback toggles back to where /tpto had put them');
  arm(Owner);
  game.handleChatCommand(Owner, '/tpback');

  const { p: Fresh, sock: freshSock } = await spawnPlayer('Tpfresh');
  game.travel(Fresh, 'drey');
  game.grantDev('Tpfresh');
  Fresh.isOwner = true;
  arm(Fresh); freshSock.clear();
  arm(Owner); ownerSock.clear();
  const stash = Owner.tpBack;
  Owner.tpBack = null;
  game.handleChatCommand(Owner, '/tpback');
  ok(ownerSock.toasts().some((t) => /Nowhere to go back to/.test(t)), '/tpback with no recorded spot explains itself');
  Owner.tpBack = stash;
}

// ---------------------------------------------------------------------------
realLog('\n— DEPTHS: the target\'s EXACT shard, and `deepest` stays honest —');
// ---------------------------------------------------------------------------
{
  const { p: Decoy } = await spawnPlayer('Tpdecoy');
  const { p: Diver, sock: diverSock } = await spawnPlayer('Tpdiver');
  const decoyShard = resolveShard(Decoy, 7);
  game.placeInZone(Decoy, decoyShard);
  const diverShard = resolveShard(Diver, 7);
  game.placeInZone(Diver, diverShard);
  Diver.char.deepest = 7;
  ok(diverShard !== decoyShard, `two live shards of the same landing exist (${decoyShard} vs ${diverShard}) — "depths:7" alone would be the WRONG world`);

  // The admin is exactly the caller travel() would refuse or remap: level 5, main10 not done,
  // never descended.
  Owner.char.level = 5;
  Owner.char.quests = Owner.char.quests || { done: [], active: {} };
  Owner.char.quests.done = (Owner.char.quests.done || []).filter((q) => q !== 'main10');
  Owner.char.deepest = 0;
  delete Owner.char.dailyDive;
  Owner.diveBonus = 1;
  const deepestSeenBefore = S.metrics.deepestSeen;

  const mark = audit.length;
  arm(Owner); ownerSock.clear(); diverSock.clear();
  game.handleChatCommand(Owner, '/tpto Tpdiver');
  ok(Owner.zone === diverShard, `lands in the target's EXACT shard id, verbatim (${Owner.zone})`);
  ok(Owner.char.deepest === 0, 'char.deepest is NOT written — an admin who teleports to a diver never RANKS as having reached that landing');
  ok(S.metrics.deepestSeen === deepestSeenBefore, '…and S.metrics.deepestSeen is untouched');
  ok(Owner.char.dailyDive === undefined, '…and the Daily Dive is not consumed/awarded by a teleport');
  ok(Owner.diveBonus === 1, '…and no dive bonus is granted');
  ok(Owner.dareStacks === 0, 'the Dare does not carry in');
  ok(ownerSock.got('zone').length === 1, 'the arrival still mirrors travel()\'s tail (one zone payload)');
  ok(auditSince(mark)[0] === `[admintp] Tpowner → "Tpdiver" (${diverShard}) from drey`,
    `the audit logs the RAW shard id, not a friendly label (got ${JSON.stringify(auditSince(mark)[0])})`);

  // Prove exactness rather than luck: the party-cohesive/soft-capped picker would have handed
  // back a DIFFERENT world for this caller.
  const wouldHaveBeen = resolveShard(Owner, 7);
  ok(wouldHaveBeen !== diverShard, `resolveShard would have sent the admin to ${wouldHaveBeen} — the shard id is used verbatim, the picker is never consulted`);

  // Leaving the Depths lifts the Dare and ends the Dive, exactly as travel()/returnThroughPortal do.
  Owner.dareStacks = 3;
  Owner.diveBonus = 1.25;
  arm(Owner);
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(!Owner.zone.startsWith('depths:'), 'teleporting OUT of the Depths to a surface player works');
  ok(Owner.dareStacks === 0 && Owner.diveBonus === 1, '…and clears dareStacks/diveBonus on the way out');
}

// ---------------------------------------------------------------------------
realLog('\n— SAME-ZONE: /unstick\'s shape, not a placeInZone round-trip —');
// ---------------------------------------------------------------------------
{
  arm(Owner); ownerSock.clear(); nutmegSock.clear();
  const zoneBefore = Owner.zone;
  ok(Owner.zone === Nutmeg.zone, 'owner and target are in the same zone');
  Owner.x = Nutmeg.x + 25; Owner.z = Nutmeg.z + 25;
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(Owner.zone === zoneBefore, 'the zone is unchanged');
  ok(dist(Owner, Nutmeg) > 0 && dist(Owner, Nutmeg) <= 2.0, 'the owner is now beside the target');
  ok(ownerSock.got('zone').length === 0, 'NO zone payload for a few-metre hop (a placeInZone round-trip would re-send the whole zone)');
  ok(nutmegSock.got('pl').length === 0 && nutmegSock.got('pj').length === 0,
    '…and no pl/pj churn — every client in the zone would otherwise tear down and rebuild the actor');
  ok(nutmegSock.got('ev').some((m) => m.k === 'respawn'), 'remote views are snapped with the existing ev:respawn shape (no new wire shape)');
  ok(Owner.portalLockUntil > Date.now(), 'the same-zone branch still stamps the arrival lock — no unthrottled door onto the feature');
}

// ---------------------------------------------------------------------------
realLog('\n— DOS-3: the arrival lock is honoured, and the "no" is throttled —');
// ---------------------------------------------------------------------------
{
  game.travel(Nutmeg, 'glade');
  arm(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  const after1 = ownerSock.got('zone').length;
  const zoneAfter1 = Owner.zone;
  // NOT armed — this is the point.
  game.travel(Nutmeg, 'boughmarket');
  ownerSock.clear();
  const consumed = game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(consumed === true, 'a throttled /tpto is consumed like every other path');
  ok(Owner.zone === zoneAfter1, 'the second /tpto inside 2.5s does NOT move the caller');
  ok(ownerSock.got('zone').length === 0, `…and emits NO second zone payload (the DOS-3 regression: ${after1} then 0)`);
  ok(ownerSock.toasts().some((t) => /settle a moment/.test(t)), '…and says why');
  // The refusal itself must not become the amplifier.
  ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(ownerSock.toasts().filter((t) => /settle a moment/.test(t)).length === 0,
    'the refusal toast is throttled to 1/s — the "no" can never become its own send amplifier');
}

// ---------------------------------------------------------------------------
realLog('\n— LOCOMOTION LATCHES: glide carry and the climb freeze —');
// ---------------------------------------------------------------------------
{
  // Same-zone mid-glide: placeInZone's reset does NOT run on that path, so a stale glideCeil
  // anchored to the OLD position would survive and buy a legal-looking altitude above a ceiling
  // computed somewhere else (anti-cheat clause 4 — monotonic descent).
  game.travel(Nutmeg, 'drey');
  game.travel(Owner, 'drey');
  arm(Owner); ownerSock.clear();
  Owner.gliding = true; Owner.glideY = 12; Owner.glideCeil = 14; Owner.glideStartAt = Date.now() - 500; Owner.glideAnchorAt = Date.now() - 500;
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(Owner.gliding === false, 'same-zone mid-glide: the glide is ENDED');
  ok(Owner.glideCeil === 0 && Owner.glideAnchorAt === 0, '…and the carried descending ceiling is cleared — a teleport is a surface arrival');
  ok(nutmegSock.got('ev').some((m) => m.k === 'glide' && m.on === 0), '…and the zone is told the wings folded (telemetry + pose stay honest)');

  // Mid-climb, CROSS-ZONE: handleMove returns early for the whole duration of a latch, so the
  // failure mode is not cosmetic — the admin arrives permanently unable to move.
  game.travel(Nutmeg, 'meadow');
  arm(Owner); ownerSock.clear();
  Owner.climbing = true;
  Owner.climbCol = { tx: 1, ty: 1, top: 4, base: 0 };
  Owner.climbDir = 1;
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(Owner.climbing === false, 'mid-climb /tpto clears the climb latch');
  ok(Owner.climbCol === null && Owner.climbDir === 0, '…including the column reference, which pointed into the zone they LEFT');
  const before = { x: Owner.x, z: Owner.z };
  let moved = false;
  for (const [dx, dz] of [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
    Owner.lastMoveAt = Date.now() - 300;
    game.handleMove(Owner, [before.x + dx, before.z + dz, 0, 1, 0, 0]);
    if (Owner.x !== before.x || Owner.z !== before.z) { moved = true; break; }
  }
  ok(moved, 'THE PROOF: the admin can actually MOVE at the far end (a surviving latch freezes handleMove forever)');
}

// ---------------------------------------------------------------------------
realLog('\n— placeInZone clears the climb latch (the choke-point fix, every path benefits) —');
// ---------------------------------------------------------------------------
{
  const { p: Climber } = await spawnPlayer('Tpclimber');
  game.travel(Climber, 'drey');
  Climber.climbing = true;
  Climber.climbCol = { tx: 2, ty: 2, top: 5, base: 0 };
  Climber.climbDir = -1;
  game.placeInZone(Climber, 'meadow');
  ok(Climber.climbing === false && Climber.climbCol === null && Climber.climbDir === 0,
    'placeInZone — the single choke point EVERY placement passes through — resets the climb latch, as it has always reset the glide block');
  // The pre-existing asymmetry this closes: the glide half was already there.
  Climber.gliding = true; Climber.glideCeil = 9;
  game.placeInZone(Climber, 'drey');
  ok(Climber.gliding === false && Climber.glideCeil === 0, '…alongside the glide reset it already did');
}

// ---------------------------------------------------------------------------
realLog('\n— COMPANIONS follow (W-D #43), cross-zone AND same-zone —');
// ---------------------------------------------------------------------------
{
  game.travel(Owner, 'drey');
  const cap = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  Owner.x = cap.x; Owner.z = cap.z; Owner.elev = cap.elev;
  Owner.char.acorns = 5000;
  game.handleHire(Owner, 'veteran');
  const c = companionOf(Owner);
  ok(!!c, 'the owner has a hired sqwarrior');

  game.travel(Nutmeg, 'glade');
  arm(Owner);
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(!!c && c.zoneId === Owner.zone, 'cross-zone: the companion arrives in the destination with its owner (placeInZone\'s tail)');

  // Same-zone is the one that needs the hook DIRECTLY — /unstick's lesson, and the one that fails
  // silently: strand the sqwarrior across the zone, hop the owner, and it must come along. Without
  // onOwnerPlaced in the same-zone branch it simply stays where it was (the AI's 22u snap is no
  // safety net across a zone-wide hop).
  c.x = Nutmeg.x + 40; c.z = Nutmeg.z + 40;
  Owner.x = Nutmeg.x + 30; Owner.z = Nutmeg.z + 30;
  const strandedBy = Math.hypot(c.x - Nutmeg.x, c.z - Nutmeg.z);
  arm(Owner);
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(Owner.zone === Nutmeg.zone && dist(Owner, Nutmeg) <= 2.0, 'same-zone: the owner hopped across the zone to the target');
  const gap = Math.hypot(c.x - Owner.x, c.z - Owner.z);
  ok(gap <= 2.5, `same-zone: the companion came along too, from ${strandedBy.toFixed(0)}u away → ${gap.toFixed(2)}u beside its owner (without the direct hook it would still be stranded)`);
}

// ---------------------------------------------------------------------------
realLog('\n— GUARDS and argument parsing —');
// ---------------------------------------------------------------------------
{
  game.travel(Owner, 'drey');
  game.travel(Nutmeg, 'meadow');

  // A two-word name is legal (normalizeName keeps one interior space) — parts[1] would teleport
  // to "Tp" and never resolve.
  const { p: Two } = await spawnPlayer('Tp Twoword');
  game.travel(Two, 'glade');
  arm(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Tp Twoword');
  ok(Owner.zone === 'glade', 'a MULTI-WORD name resolves (parts.slice(1).join(" "), never parts[1])');

  game.travel(Owner, 'drey');
  arm(Owner); ownerSock.clear();
  ok(game.handleChatCommand(Owner, '/tpto') === true, 'a bare /tpto is consumed');
  ok(ownerSock.toasts().some((t) => /Usage: \/tpto <name>/.test(t)), '…with a usage hint');

  arm(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Nosuchsqwirl');
  ok(Owner.zone === 'drey', 'an unknown/offline target moves nobody');
  ok(ownerSock.toasts().some((t) => /isn't in the oak right now/.test(t)),
    '…and reuses /w\'s exact string — this reveals only ONLINE PRESENCE, which /w already reveals to anyone (no new oracle)');

  arm(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, `/tpto ${OWNER}`);
  ok(ownerSock.toasts().some((t) => /already exactly where you are/.test(t)), 'targeting yourself refuses');

  arm(Owner); ownerSock.clear();
  Owner.dead = true;
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(Owner.zone === 'drey', 'a CORPSE does not teleport (the respawn branch would yank it to the Drey, and it would skip the death cost)');
  ok(ownerSock.toasts().some((t) => /can't teleport while you're down/.test(t)), '…and says so');
  Owner.dead = false;

  arm(Owner); ownerSock.clear();
  Owner.tradeId = 'fake-trade';
  game.handleChatCommand(Owner, '/tpto Nutmeg');
  ok(Owner.zone === 'drey', 'an OPEN TRADE refuses — a zone change strands the counterparty\'s window mid-swap');
  ok(ownerSock.toasts().some((t) => /Finish or cancel your trade/.test(t)), '…through tradeBusy\'s established toast, not a second wording');
  Owner.tradeId = null;
}

// ---------------------------------------------------------------------------
realLog('\n— THE TUTORIAL NOOK: one source of truth (route 5 lives in test/tutorialisland.mjs) —');
// ---------------------------------------------------------------------------
{
  const { p: Newbie } = await spawnPlayer('Tpnewbie');
  ok(Newbie.zone === 'firsthollow', 'a fresh squirrel is in the nook');
  game.travel(Owner, 'drey');
  arm(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Tpnewbie');
  ok(Owner.zone === 'firsthollow', 'an OWNER may reach a new player in the nook — hollowClosedTo already exempts p.isOwner, and our gate is never wider');

  // Defense in depth: the same call with the owner exemption removed must be refused BY THE NOOK
  // LATCH, not by luck. This is the shape a future ADMIN_TP_DEVS widening (or a caller that
  // arrives with isOwner unset) would have, and it is why the check is routed through
  // hollowClosedTo rather than skipped as "unreachable today".
  game.travel(Owner, 'drey');
  Owner.isOwner = false;
  arm(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Tpnewbie');
  ok(Owner.zone === 'drey', 'with the exemption gone, the teleport is refused by the nook latch — the one-way rule has ONE source of truth');
  ok(ownerSock.toasts().some((t) => /one way|behind you/i.test(t)), '…with the nook\'s own refusal toast, not a bespoke message');
  Owner.isOwner = true;
}

// ---------------------------------------------------------------------------
realLog('\n— GATE 13: {t:\'whoonline\'} is the LIVE roster, not the leaderboard\'s top ten —');
// ---------------------------------------------------------------------------
// The dropdown's feed. The tempting shortcut — reuse handleLeaderboard's rows, they already carry
// an `online` flag — is the failure this gate exists to make impossible: those rows are the top TEN
// and they .filter(c => !c.usedCustom), so an admin roster built from them is quietly missing a
// custom-item carrier and everyone from #11 down. Both halves of that premise are asserted here as
// FACTS about the board before the roster is checked against them, so the gate cannot rot into a
// tautology if the board's rules ever change.
{
  const { p: Carrier } = await spawnPlayer('Tpcarrier');
  game.travel(Carrier, 'drey');
  game.travel(Carrier, 'meadow');
  Carrier.char.usedCustom = true; // WP-2: sticky — has ever carried/equipped an un-CI-vetted custom item
  // …and one more body, purely so the roster is ELEVEN deep excluding the caller. The board's
  // .slice(0, 10) is invisible at ten; this is what makes "player #11 vanishes" a real assertion.
  const { p: Eleven } = await spawnPlayer('Tpeleventh');
  game.travel(Eleven, 'drey');

  ownerSock.clear();
  game.handleLeaderboard(Owner);
  const board = ownerSock.got('leaderboard')[0]?.rows || [];
  ok(!board.some((r) => r.name === 'Tpcarrier'), 'PREMISE: the leaderboard EXCLUDES a custom-item carrier — they are invisible on it');
  ok(board.length <= 10, `PREMISE: …and it is capped at ten rows (${board.length}), so player #11 is invisible too`);

  // A non-owner request is SILENT — not a refusal. handleEditMode's discipline: a toast would
  // confirm to a tampered client that the message type is real.
  pipkinSock.clear();
  game.handleWhoOnline(Pipkin);
  ok(pipkinSock.msgs.length === 0, 'a non-owner {t:\'whoonline\'} gets NOTHING back — no roster, and no refusal to probe against');

  const mark = audit.length;
  ownerSock.clear();
  game.handleWhoOnline(Owner);
  const frames = ownerSock.got('whoonline');
  ok(frames.length === 1, 'the owner gets exactly one roster frame');
  const rows = frames[0]?.rows || [];
  const byName = new Map(rows.map((r) => [r.name, r]));
  ok(byName.has('Tpcarrier'),
    'THE PROVEN-FAIL: the custom-item carrier IS on the admin roster — it is built from the live S.players map, never from the board');
  ok(rows.length > 10, `…and nobody is sliced off at ten (${rows.length} rows)`);
  ok([...S.players.values()].every((o) => o.id === Owner.id || byName.has(o.char.name)),
    'every other online player is present — the roster is the live map, in full');
  ok(!byName.has(OWNER), 'the caller is not offered to themselves — a self-target can only ever refuse');

  // THE DEPTHS. Two shards of one landing are two live worlds with two populations; a roster that
  // called them both "Landing 7" would offer a teleport into the wrong one.
  const diver = byName.get('Tpdiver'); const decoy = byName.get('Tpdecoy');
  ok(/^depths:7(#\d+)?$/.test(diver?.zone || '') && /^depths:7(#\d+)?$/.test(decoy?.zone || '') && diver.zone !== decoy.zone,
    `both divers carry their RAW shard id, verbatim (${decoy?.zone} / ${diver?.zone})`);
  const sharded = diver.zone.includes('#') ? diver : decoy;
  const bare = sharded === diver ? decoy : diver;
  ok(/Landing 7/.test(bare.zoneName), `zoneName is a server-rendered STRING the client has no table to derive (${JSON.stringify(bare.zoneName)})`);
  ok(sharded.zoneName !== bare.zoneName && new RegExp(`shard ${sharded.zone.split('#')[1]}$`).test(sharded.zoneName),
    `…and the shard is folded into the LABEL too (${JSON.stringify(sharded.zoneName)}) — never two worlds under one name`);
  const surface = rows.filter((r) => !r.zone.startsWith('depths:'));
  ok(surface.length > 0 && surface.every((r) => r.zoneName === S.zones.get(r.zone)?.def?.name),
    'surface rows carry the zone table\'s own display name — one source, client never re-derives');

  ok(rows.every((r) => Object.keys(r).sort().join(',') === 'level,name,zone,zoneName'),
    'every row is EXACTLY {name, level, zone, zoneName} — no x/z/elev: zone granularity is the unit, position is surveillance');
  ok(auditSince(mark).length === 0, 'the roster is NEVER logged — the [admintp] tag is for actions, not for a map of where everyone is');
}

// ---------------------------------------------------------------------------
realLog('\n— SUMMON IS ABSENT (structural, not a promise in a comment) —');
// ---------------------------------------------------------------------------
{
  const serverSrc = fs.readdirSync('server').filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join('server', f), 'utf8')).join('\n');
  const code = serverSrc.replace(/^\s*\/\/.*$/gm, ''); // prose may DISCUSS summon; code may not implement it
  ok(!/['"`]\/summon/.test(code), 'no /summon command exists anywhere on the server');
  ok(!/\bsummonPlayer\b|\badminSummon\b/.test(code), 'no summon-shaped function exists either');

  // The sharper check: the teleport core must never WRITE to the target. Moving a non-consenting
  // player interrupts whatever they were doing (a boss fight, a Depths run mid-dive) and belongs
  // behind an accept prompt like a party invite, not behind this command.
  const gameSrc = fs.readFileSync('server/game.js', 'utf8');
  const start = gameSrc.indexOf('export function adminTeleport(');
  const end = gameSrc.indexOf('// DOS-1: the player-triggered');
  ok(start > 0 && end > start, 'located the admin-teleport core');
  const core = gameSrc.slice(start, end);
  ok(!/\btarget\.(x|z|elev|zone|dead|char)\s*=/.test(core), 'the core assigns NOTHING on the target — it moves the CALLER only');
  ok(!/placeInZone\(\s*target|adminTpMove\(\s*target|travel\(\s*target/.test(core), '…and never places the target anywhere');
  ok(/sendTo\(target\.id/.test(core), '…the only thing it does to the target is TELL them (the legibility toast)');
}

// ---------------------------------------------------------------------------
realLog('\n— ADMIN_TP_DEVS=1 widens the gate (its own process: the flag is read at module load) —');
// ---------------------------------------------------------------------------
{
  const res = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', `
      process.env.DATA_DIR = ${JSON.stringify(fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-admintp-devs-')))};
      process.env.OWNER_NAMES = ${JSON.stringify(OWNER)};
      process.env.ADMIN_TP_DEVS = '1';
      const game = await import('./server/game.js');
      const dev = { isOwner: true, char: { name: 'Somedev' } };
      const plain = { isOwner: false, char: { name: 'Pipkin' } };
      const own = { isOwner: true, char: { name: ${JSON.stringify(OWNER)} } };
      console.log(JSON.stringify({ dev: game.canAdminTeleport(dev), plain: game.canAdminTeleport(plain), own: game.canAdminTeleport(own) }));
    `], { cwd: process.cwd(), env: { ...process.env, ADMIN_TP_DEVS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', () => resolve({ out, err }));
  });
  let parsed = null;
  try { parsed = JSON.parse((res.out.trim().split('\n').pop() || '').trim()); } catch { /* reported below */ }
  ok(!!parsed, `the ADMIN_TP_DEVS=1 child ran${parsed ? '' : ` — stderr: ${res.err.slice(0, 300)}`}`);
  ok(parsed?.dev === true, 'ADMIN_TP_DEVS=1: a granted dev passes the gate (the opt-in for a world with a real moderation team)');
  ok(parsed?.own === true, 'ADMIN_TP_DEVS=1: the owner still passes');
  ok(parsed?.plain === false, 'ADMIN_TP_DEVS=1: an ordinary player still does NOT — the flag widens to p.isOwner, it does not open the door');
}

// ---------------------------------------------------------------------------
// OVER REAL SOCKETS: a refused /tpto is CONSUMED — the bystander hears nothing.
// The in-process assertion above proves handleChatCommand returns true; this proves the whole
// chain, with a third player standing in the same zone, which is the only place a fall-through
// to the chat broadcast is observable.
// ---------------------------------------------------------------------------
realLog('\n— WIRE: a refused /tpto never reaches the zone —');

// PORT DISCIPLINE (test/whisper.mjs's, verbatim in intent): a fixed port means an ORPHANED server
// from another run answers /healthz and the whole suite silently tests someone else's build —
// a failure that lies in the dangerous direction. Checkout-derived base, and readiness is
// inferred ONLY from our own child printing the port it bound.
const liveKids = new Set();
process.on('exit', () => { for (const s of liveKids) { try { s.srv.kill(); } catch { /* gone */ } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const healthz = (port) => new Promise((res) => {
  http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); }).on('error', () => res(null));
});
// ONE FREE PORT, ONCE. What stood here was a retry loop over 8 random offsets inside a
// `sha1(cwd)`-derived base, re-rolling whenever the port turned out to be taken. It was the right
// instinct (it is why this suite was not the one that broke on port 9000) but it solved the problem
// sideways: three suites derive from the SAME 41000 base and then roll randomly inside it, so two in
// one run can still collide by chance, and a retry only helps after a collision has already cost a
// boot. test/_server.mjs asks the OS for a port nobody holds, so the loop has nothing left to retry,
// and waitReady confirms the answer carries OUR TEST_NONCE rather than inferring ownership from a
// line the child printed on stdout.
async function bootServer() {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-admintp-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  const srv = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, ...portEnv, DATA_DIR: dataDir, OWNER_NAMES: OWNER, ADMIN_TP_DEVS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, out: '', err: '', exited: false };
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.on('exit', () => { state.exited = true; });
  liveKids.add(state);
  if (await waitReady(state)) return state;
  realLog(`  … the server on port ${port} never came up`);
  liveKids.delete(state);
  try { srv.kill(); } catch { /* gone */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  return null;
}
class Client {
  constructor(port, name) {
    this.name = name;
    this.seen = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
    this.ready = new Promise((resolve) => {
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'join', name, pass: `pw-${name}-1` })));
      this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); this.seen.push(m); if (m.t === 'welcome' || m.t === 'joinfail') resolve(m); });
      this.ws.on('error', () => resolve(null));
    });
  }
  say(text) { this.ws.send(JSON.stringify({ t: 'chat', text, scope: 'local' })); }
  clear() { this.seen.length = 0; }
  toasts() { return this.seen.filter((m) => m.t === 'toast').map((m) => m.msg); }
  raw() { return JSON.stringify(this.seen); }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

const server = await bootServer();
if (!server) {
  ok(false, 'could not get a server of our own on any candidate port');
} else {
  const A = new Client(server.port, 'Wireowner');   // NOT the owner — an ordinary player probing the gate
  const B = new Client(server.port, OWNER);
  const C = new Client(server.port, 'Wirebystander');
  await Promise.all([A.ready, B.ready, C.ready]);
  await sleep(400);
  const zoneOf = (c) => c.seen.find((m) => m.t === 'welcome')?.zone?.id;
  ok(!!zoneOf(A) && zoneOf(A) === zoneOf(B) && zoneOf(B) === zoneOf(C),
    `three clients are live in the SAME zone (${zoneOf(A)}) — so a fall-through to chat would be visible`);

  // P2 — the capability flag rides the EXISTING welcome.editor object. The toolbar it gates is
  // shown for the wide p.isOwner, so a flag of its own is the only thing that keeps a plain dev
  // from being handed a button that can only refuse — and its ABSENCE is what makes a stale server
  // hide the whole feature from a new client (the no-PROTO-bump argument, game.js handleWhoOnline).
  const editorOf = (c) => c.seen.find((m) => m.t === 'welcome')?.editor || {};
  ok(editorOf(B).canTp === true, 'the owner\'s welcome carries editor.canTp — the 👁 Players button is server-declared');
  ok(!editorOf(A).canTp, '…and an ordinary player\'s does not');

  A.clear(); B.clear(); C.clear();
  A.say(`/tpto ${OWNER}`);
  await sleep(500);
  ok(A.toasts().some((t) => /Only the world owner can teleport/.test(t)), 'the non-owner probe is refused');
  ok(!C.seen.some((m) => m.t === 'chat' && /tpto/i.test(String(m.text || ''))),
    'THE PROVEN-FAIL: the BYSTANDER never sees the command as chat — a refused /tpto is consumed');
  ok(!C.raw().includes('/tpto'), '…and the string appears in no frame of any kind on their socket');
  ok(!B.raw().includes('/tpto'), '…including the owner\'s socket: a probe does not even announce itself to its target');

  // ── GATE 14 — THE SECOND DOOR, over the real dispatcher. index.js routes {t:'admintp'} straight
  // into the same adminTeleport core the chat command calls; LAYER 2 (the re-check inside that
  // core) is the only thing standing between a tampered client and a free teleport, because the
  // dispatcher deliberately does NOT re-derive the rule. This is the whisperTo precedent's whole
  // point — "a second copy in the dispatcher is how one door ends up unfiltered" — and it is only
  // a claim until a non-owner has actually spoken the message on a socket.
  A.clear(); B.clear(); C.clear();
  A.ws.send(JSON.stringify({ t: 'whoonline' }));
  // A DIFFERENT target from the /tpto probe above, deliberately: both doors log the identical
  // `REFUSED <issuer> → "<target>"` line, so reusing the same target would let this assertion pass
  // on the CHAT probe's audit line even with the 'admintp' route deleted entirely.
  A.ws.send(JSON.stringify({ t: 'admintp', name: 'Wirebystander' }));
  await sleep(500);
  ok(!A.seen.some((m) => m.t === 'whoonline'), 'GATE 13 (wire): a non-owner {t:\'whoonline\'} is answered with silence, not a roster');
  ok(A.toasts().some((t) => /Only the world owner can teleport/.test(t)),
    'GATE 14: a non-owner {t:\'admintp\'} is refused INSIDE the core — layer 2, reached through the second door');
  ok(!A.seen.some((m) => m.t === 'zone'), '…and moves nobody: no zone payload, no arrival');
  ok(/\[admintp\] REFUSED Wireowner → "Wirebystander"/.test(server.out), '…and the refusal is audited under the same tag as the chat door');

  // The positive half: a gate that only proves refusals stays green if the routes were never wired
  // at all. Prove the owner's two doors actually reach the server.
  B.clear(); C.clear();
  B.ws.send(JSON.stringify({ t: 'whoonline' }));
  await sleep(400);
  const roster = B.seen.find((m) => m.t === 'whoonline');
  ok(!!roster, 'the OWNER\'s {t:\'whoonline\'} is routed and answered');
  ok(!!roster && roster.rows.some((r) => r.name === 'Wireowner') && roster.rows.some((r) => r.name === 'Wirebystander'),
    '…with every other live player on it');
  ok(!!roster && !roster.rows.some((r) => r.name === OWNER), '…and without the caller themselves');
  ok(!!roster && roster.rows.every((r) => r.x === undefined && r.z === undefined && r.elev === undefined),
    '…and no coordinates cross the wire');

  // placeInZone stamps portalLockUntil = +2500ms on every placement, and JOINING is a placement —
  // so a teleport attempted inside the first 2.5s of the owner's session is refused by DOS-3, not
  // by anything this gate is about. Wait the lock out rather than reaching in and clearing it: over
  // real sockets there is no handle to reach with, and honouring it here is itself the DOS-3
  // behaviour under test elsewhere in this file.
  await sleep(2600);
  B.clear(); C.clear();
  B.ws.send(JSON.stringify({ t: 'admintp', name: 'Wirebystander' }));
  await sleep(500);
  ok(B.toasts().some((t) => /Teleported to «Wirebystander»/.test(t)),
    'GATE 14 (positive): the owner\'s {t:\'admintp\'} lands in the SAME core /tpto calls');
  ok(C.toasts().some((t) => /just arrived beside you/.test(t)),
    '…and the target is told, exactly as through the chat door — the two doors cannot drift');
  ok(/\[admintp\] Tpowner → "Wirebystander"/.test(server.out), '…and the dropdown\'s teleport is audited identically');

  A.close(); B.close(); C.close();
  await sleep(100);
  liveKids.delete(server);
  try { server.srv.kill(); } catch { /* gone */ }
  try { fs.rmSync(server.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}

console.log = realLog;
realLog(failed ? `\nADMIN TELEPORT FAIL (${failed})` : '\n✓ /tpto is owner-only in two layers, exact in the Depths, honest about `deepest`, always consumed, and audited');
process.exit(failed ? 1 : 0);
