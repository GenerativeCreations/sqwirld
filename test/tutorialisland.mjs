// W-C regression: THE FIRST HOLLOW IS A ONE-WAY ISLAND, and it greets you exactly once.
//
// Two behaviours, both server-authoritative, both driven in-process against the real server
// modules (the test/flows.js harness, minus the network):
//
//  (a) ONE-WAY. Once a character has walked out of the tutorial nook, EVERY route back is
//      refused for that character. The routes are not hypothetical — they are the complete
//      enumeration of the server's zone-entry points:
//        1. travel()                      — the single choke point for portals, the return-home
//                                           scroll (handleUseItem base.warp), the fall-to-below
//                                           (handleFellThrough) and the death respawn.
//        2. the tick's portal-proximity check — an authored/edited portal whose `to` is the nook.
//        3. returnThroughPortal()         — WP-2E temp return portals, which BYPASS travel().
//        4. periTravel()                  — the periscope, reachable as {t:'peritravel',zone}.
//        5. adminTeleport()               — TP-1's `/tpto <Name>`, which places the caller beside
//                                           an online player and therefore BYPASSES travel()
//                                           exactly the way returnThroughPortal does.
//      (public/js/worldmap.js has no fast travel at all — an explicit "FUTURE" note — so there
//      is no world-map message to gate. If one is ever added it must route through travel().)
//
//      PRE-FIX, route 4 was wide open: PERISCOPE_EXCLUDED_IDS only hides the nook from the
//      Vista's SURVEY LIST, while periTravel itself validates against ZONE_DEFS + char.visited —
//      and a graduate's `visited` always contains their own spawn zone. One hand-rolled
//      websocket frame warped a level-45 squirrel into the level-1 nursery. Routes 1-3 were
//      likewise ungated: nothing anywhere consulted "has this character already left?", because
//      no such flag existed.
//
//      Route 5 arrived with TP-1 and is a DIFFERENT shape from the others: its own authorization
//      gate (isGrantOwner, or p.isOwner under ADMIN_TP_DEVS=1) is never WIDER than hollowClosedTo's
//      p.isOwner exemption, so it opens no new hole — a graduated non-owner is refused before the
//      nook is ever consulted. It carries the latch anyway, because it is a function that PLACES a
//      player and the one-way rule must have exactly one source of truth. Both halves are proven
//      below: the refusal for a graduate, and — with the owner exemption stripped, the shape a
//      future widening would have — the refusal coming from the LATCH rather than from luck.
//
//  (b) GREETER. A fresh character's first spawn in the nook auto-opens the guide's dialogue
//      ONCE — welcome naming the zone, a platform-aware controls summary, and the first beat of
//      the EXISTING tutorial chain. Reconnecting must not re-fire it. Pre-fix: no greeting at
//      all, on any spawn.
//
// Run: node test/tutorialisland.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-tutorial-'));
// Route 5 (TP-1 /tpto) needs a real world owner to test the exemption half against — the gate is
// isGrantOwner, which is env OWNER_NAMES ∪ the recorded founder. Nothing else in this file cares.
process.env.OWNER_NAMES = 'Hollowowner';

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const dungeon = await import('../shared/dungeon.js');
const { ZONE_DEFS } = dungeon;
const { reachable, checkZoneReachable } = await import('../shared/reachability.js');
const game = await import('../server/game.js');
// TUTORIAL ONBOARDING: the chain's own defs and entry points, so the beats can be walked here the
// way the real signals walk them (drillProgress / handleCoach / turnInQuest) rather than by poking
// char.quests directly — which would prove nothing about the machinery under test.
const quests = await import('../server/quests.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  last(type) { const a = this.got(type); return a[a.length - 1]; }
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
  return { p, sock, auth };
}

// The refusal toast is throttled to one per 2s (it answers messages a client can send 50x a
// second), so a test that tries four routes back-to-back would see one toast and three silences.
// Clearing the stamp before each attempt is the same discipline test/flows.js uses for
// periTravel's portalLockUntil: it keeps each assertion testing the GATE, not the throttle.
const armRefusal = (p) => { p.lastHollowToastAt = 0; p.portalLockUntil = 0; p.lastTpToastAt = 0; };
const refused = (sock) => sock.got('toast').some((t) => /one way|behind you/i.test(t.msg));
// Tolerate the pre-fix build (where the gate does not exist at all) so the proven-fail run
// reports every assertion instead of dying on the first missing export.
const closedTo = (p, zoneId) => (typeof game.hollowClosedTo === 'function' ? game.hollowClosedTo(p, zoneId) : 'NO GATE');

persistence.load();
buildZones(12345);

const HOLLOW = 'firsthollow';
const HOLLOW_NAME = ZONE_DEFS[HOLLOW].name;

// ---------------------------------------------------------------------------
console.log('W-C (a): the First Hollow is one-way once you have left it');
{
  const { p: Grad, sock } = await spawnPlayer('Graduate');
  ok(Grad.zone === HOLLOW, 'a fresh squirrel wakes in the tutorial nook');
  ok(!Grad.char.leftHollow, '…and carries no one-way latch while still inside it');

  // Walk out through the nook's own portal (the only authored exit: firsthollow → drey).
  game.travel(Grad, 'drey');
  ok(Grad.zone === 'drey', 'the nook portal graduates them to the Great Drey');
  ok(Grad.char.leftHollow === true, 'leaving LATCHES the one-way flag on the character record');

  // --- route 4: the periscope, i.e. {t:'peritravel',zone:'firsthollow'} straight off the wire.
  // The pre-fix hole: the nook is missing from the Vista's survey list but periTravel never
  // consulted that list — only ZONE_DEFS + visited, and `visited` always names the spawn zone.
  ok((Grad.char.visited || []).includes(HOLLOW), "…and their `visited` list still names the nook (what made the periscope hole reachable)");
  armRefusal(Grad); sock.clear();
  game.periTravel(Grad, HOLLOW);
  ok(Grad.zone === 'drey', 'periscope: {t:peritravel,zone:firsthollow} does NOT teleport them back');
  ok(refused(sock), 'periscope: they get a friendly refusal toast, not silence');
  ok(!sock.got('toast').some((t) => /Traveled to/i.test(t.msg)), 'periscope: and never the "🔭 Traveled to…" success line for a trip that did not happen');

  // --- route 1: travel() itself — the choke point behind portals, the return-home scroll
  // (handleUseItem base.warp), handleFellThrough's fall-to-below, and the death respawn.
  armRefusal(Grad); sock.clear();
  game.travel(Grad, HOLLOW);
  ok(Grad.zone === 'drey', 'travel(): the shared entry point every portal/scroll/fall/respawn uses refuses the nook');
  ok(refused(sock), 'travel(): refusal is announced');

  // --- route 2: an authored/edited portal in the CURRENT zone pointing at the nook, triggered
  // the way a real one is — by standing on it and letting the tick fire.
  const drey = S.zones.get('drey');
  const doorway = { x: Grad.x, z: Grad.z, elev: Grad.elev || 0, to: HOLLOW, label: 'Back to the nook' };
  drey.portals.push(doorway);
  armRefusal(Grad); sock.clear();
  game.tick();
  ok(Grad.zone === 'drey', 'portal: standing on a doorway aimed at the nook does not carry them through');
  ok(refused(sock), 'portal: refusal is announced');
  drey.portals.splice(drey.portals.indexOf(doorway), 1);

  // --- route 3: a WP-2E temp return portal whose recorded origin is the nook (what a Greater
  // Return Scroll used FROM the nook would open). This path deliberately BYPASSES travel(),
  // so it needs its own gate — and it must refuse WITHOUT consuming the portal.
  const tempPortal = {
    x: Grad.x, z: Grad.z, elev: Grad.elev || 0, temp: true, id: 987654321, ownerId: Grad.id,
    ret: { zone: HOLLOW, x: 0, z: 0, elev: 0 }, until: Date.now() + 90000, label: 'Return — nook',
  };
  drey.portals.push(tempPortal);
  armRefusal(Grad); sock.clear();
  game.tick();
  ok(Grad.zone === 'drey', 'temp return portal: a scroll-return aimed at the nook refuses too (it bypasses travel())');
  ok(refused(sock), 'temp return portal: refusal is announced');
  ok(drey.portals.includes(tempPortal), '…and the refused portal is NOT consumed by the attempt');
  drey.portals.splice(drey.portals.indexOf(tempPortal), 1);

  // --- route 5: TP-1's `/tpto <Name>`, aimed at a squirrel who is still INSIDE the nook. Like
  // route 3 it bypasses travel() entirely (it calls placeInZone directly, with the target's exact
  // zone id), so it needs its own gate.
  const { p: Nookling } = await spawnPlayer('Nookling');
  ok(Nookling.zone === HOLLOW, 'a fresh squirrel is still inside the nook (route 5 needs someone to aim at)');
  armRefusal(Grad); sock.clear();
  const consumed = game.handleChatCommand(Grad, '/tpto Nookling');
  ok(consumed === true, '/tpto: the attempt is CONSUMED — a refused slash command must never fall through to zone chat');
  ok(Grad.zone === 'drey', '/tpto: a graduated NON-OWNER cannot teleport back into the nook');
  ok(sock.got('toast').some((t) => /Only the world owner can teleport/.test(t.msg)),
    '/tpto: they are refused by the AUTHORIZATION gate — which is never wider than the nook\'s own p.isOwner exemption, so route 5 opens no new hole');

  // The exemption half: reaching a brand-new player in the nook is exactly what it is for.
  const { p: Owner, sock: ownerSock } = await spawnPlayer('Hollowowner');
  ok(Owner.isOwner === true, 'the world owner holds the editor/owner right');
  game.travel(Owner, 'drey');
  ok(Owner.char.leftHollow === true, '…and has graduated too, so only the exemption can let them back in');
  armRefusal(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Nookling');
  ok(Owner.zone === HOLLOW, '/tpto: an OWNER may reach a new player in the nook (hollowClosedTo already exempts p.isOwner)');

  // Defense in depth, and the reason the check is routed through hollowClosedTo rather than
  // skipped as "unreachable today": strip the exemption — the shape a future ADMIN_TP_DEVS
  // widening, or a caller that arrives with isOwner unset, would have — and the refusal must come
  // from the LATCH itself. Remove the hollowClosedTo call from adminTeleport and this goes red.
  game.travel(Owner, 'drey');
  Owner.isOwner = false;
  armRefusal(Owner); ownerSock.clear();
  game.handleChatCommand(Owner, '/tpto Nookling');
  ok(Owner.zone === 'drey', '/tpto: with the exemption gone, the nook LATCH refuses the teleport — one source of truth, not an ad-hoc check');
  ok(refused(ownerSock), '/tpto: …announced with the nook\'s own refusal toast, not a bespoke message');
  Owner.isOwner = true;

  // The latch is per-CHARACTER, and it is the flag — not the zone id — that closes the door.
  ok(closedTo(Grad, HOLLOW) === true, 'the gate reports closed for a graduate');
  ok(closedTo(Grad, 'meadow') === false, 'the gate touches no other zone');
}

// ---------------------------------------------------------------------------
console.log('W-C (a): characters still inside the nook are unaffected');
{
  const { p: Stayer } = await spawnPlayer('Stayer');
  ok(Stayer.zone === HOLLOW, 'a fresh squirrel is inside the nook');
  game.tick();
  ok(!Stayer.char.leftHollow, 'ticking inside the nook never latches the flag');
  ok(closedTo(Stayer, HOLLOW) === false, 'the way back is still open to someone who has not left');
  // Moving WITHIN the nook (a respawn, a rescue snap) must not latch it either.
  game.placeInZone(Stayer, HOLLOW);
  ok(!Stayer.char.leftHollow, 'a re-placement inside the nook does not count as leaving');
}

// ---------------------------------------------------------------------------
console.log('W-C (a): the latch is persisted and survives sanitization');
{
  const { p: Keeper } = await spawnPlayer('Keeper');
  game.travel(Keeper, 'drey');
  ok(Keeper.char.leftHollow === true, 'the flag is set on the persisted character record');
  const round = persistence.sanitizeChar(JSON.parse(JSON.stringify(Keeper.char)));
  ok(round.leftHollow === true, 'leftHollow survives a JSON round-trip + sanitizeChar');
  ok(persistence.sanitizeChar({ leftHollow: 'yes' }).leftHollow === true, 'a truthy hand-edited value is normalized to strict true');
  ok(!('leftHollow' in persistence.sanitizeChar({ leftHollow: 0 })), 'a falsy value is dropped entirely (strict-true-or-absent, the hideCargo discipline)');
  ok(!('greeted' in persistence.sanitizeChar({ greeted: null })), 'the greeted flag follows the same discipline');
  // TUTORIAL ONBOARDING §2.8: the door's flag joins the same block. Strict-true-or-absent matters
  // more here than for its neighbours, because the portal tick reads it as an OWN property that is
  // STRICTLY true — a persisted "yes" or 1 would be truthy at the record and false at the gate.
  ok(persistence.sanitizeChar({ tutorialDone: 'yes' }).tutorialDone === true,
    'tutorialDone normalizes a truthy hand-edited value to strict true — the gate compares === true');
  ok(!('tutorialDone' in persistence.sanitizeChar({ tutorialDone: 0 })),
    'and drops a falsy one entirely (strict-true-or-absent, the leftHollow discipline)');
}

// ---------------------------------------------------------------------------
// TUTORIAL ONBOARDING §2.2 / §6 — THE GREETER IS RETIRED, AND WHAT REPLACES IT.
//
// This section used to pin the auto-opening welcome dialog: exactly one, `auto:1`, both controls
// variants, and the whole payload inside 32 words. All of that is gone, and the replacement is
// asserted in the same spirit — the fence moves, it does not disappear.
//
// WHAT CHANGED, AND WHY THE PINS CHANGE WITH IT:
//   · dialogs.length is now ZERO. The greeter opened UNDER the client's unprompted controls card
//     and OVER a contextual tip, and it asked a player who had not been told how to move to walk
//     to a button and click it. The chain's first beat is force-accepted at spawn instead, so the
//     first thing on screen is the tracker with an objective in it — not a window.
//   · there is no `controls` field on any dialog any more. It was a second controls summary in a
//     second vocabulary, and one of the two keys it named is being retired by
//     feat/controls-simplify as this lands. Asserted ABSENT rather than merely unchecked.
//   · the 32-word greeter budget is replaced by TWO successors, because the one payload it
//     measured has become two separate moments:
//       (a) SPAWN — what the server puts on screen when the player wakes up is now the first
//           beat's name and text and nothing else: ≤ 20 words (authored 3 + 15 = 18).
//       (b) THE WALK-UP — Burrnip's own idle plus the offer he makes at tutLook's turn-in, which
//           is the first window a new player ever opens: ≤ 36 words (authored 21 + 14 = 35).
//     Both are fences, not targets. They may only ever go down.
console.log('TUTORIAL: the nook hands a fresh character an objective, not a window');
{
  const { p: Newbie, sock } = await spawnPlayer('Newbie');
  const dialogs = sock.got('dialog');
  ok(dialogs.length === 0, `a fresh spawn in the nook opens NO dialogue at all (got ${dialogs.length})`);
  ok(!!Newbie.char.quests.active.tutMove,
    'the chain\'s first beat is in hand at spawn — force-accepted, because its lesson IS the key you would need to reach an Accept button');
  ok(Newbie.char.quests.active.tutMove.n === 0, '…at zero progress');
  ok(!('tutorialDone' in Newbie.char), 'and no tutorialDone flag — the door by the den is bolted');

  // (a) THE SPAWN BUDGET. This is the whole of what the server puts on a fresh player's screen,
  // and it is the successor to the greeter payload's 29 words.
  const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
  const first = quests.TUTORIAL_QUESTS[0];
  const spawnWords = words(first.name) + words(first.text);
  ok(spawnWords <= 20, `the first objective stays inside its word budget — name + text = ${spawnWords} words (≤20; the greeter's payload was 29)`);

  // A `quests` frame carried it, and Burrnip shows the ACTIVE marker rather than a gold ❗ —
  // there is nothing left for him to offer until the camera beat is ready.
  const qf = sock.got('quests').pop();
  ok(!!qf && qf.active.some((q) => q.id === 'tutMove'), 'a quests frame carries the live beat to the client');
  ok(!!qf && Object.values(qf.markers).includes('active') && !Object.values(qf.markers).includes('avail'),
    'Burrnip shows the in-progress marker at spawn, not an offer glyph');

  // (b) THE WALK-UP. Satisfy the camera beat, then open Burrnip's window the way a player does.
  const nook = S.zones.get(HOLLOW);
  const burrnip = nook.npcs.find((n) => n.key === 'burrnip');
  for (let i = 0; i < 4; i++) quests.drillProgress(Newbie, 'move'); // beat 1 → auto → beat 2
  game.handleCoach(Newbie, 'look');
  Newbie.x = burrnip.x; Newbie.z = burrnip.z; Newbie.elev = burrnip.elev || 0;
  quests.turnInQuest(Newbie, 'tutLook', 'burrnip');
  sock.clear();
  game.handleInteract(Newbie, burrnip.id);
  const walkUp = sock.got('dialog').pop();
  ok(!!walkUp && walkUp.key === 'burrnip', 'walking up to the guide opens HIS window, not a bespoke one');
  ok(!!walkUp && walkUp.controls === undefined,
    'the dialog carries NO controls field — the second controls summary is retired with the greeter');
  ok(!!walkUp && walkUp.auto === undefined, '…and it is not marked auto: the player opened it');
  ok(!!walkUp && walkUp.offer && walkUp.offer.id === 'tutDummy',
    'and it offers the chain\'s next beat — the ONE Accept a new player is ever asked for mid-chain');
  const walkUpWords = words(walkUp?.idle) + words(walkUp?.offer?.text);
  ok(walkUpWords <= 36, `the first window a new player opens stays inside its budget — idle + offer = ${walkUpWords} words (≤36)`);

  // --- reconnect: same character, brand-new socket and runtime player. The silent accept keys on
  // CHAIN POSITION, not on a `greeted` latch, so it is idempotent by construction.
  game.leaveWorld(Newbie);
  const again = await persistence.authenticate('Newbie', 'hunter2hunter2');
  ok(again.ok && again.char === Newbie.char, 'the same character record comes back on reconnect');
  const p2 = game.makeRuntimePlayer(again.char);
  const sock2 = new FakeSock();
  S.players.set(p2.id, p2);
  S.sockets.set(p2.id, sock2);
  game.joinWorld(p2);
  ok(p2.zone === HOLLOW, 'the reconnecting squirrel is still in the nook');
  ok(sock2.got('dialog').length === 0, 'reconnecting/reloading opens no window either');
  ok(!!p2.char.quests.active.tutDummy && !p2.char.quests.done.includes('tutDummy'),
    'and it re-accepts NOTHING — a reconnect mid-chain resumes on the beat already in flight');
}

// ---------------------------------------------------------------------------
// TUTORIAL ONBOARDING §3 — THE AUTHORED CLIMB, which the nook has never had. quests.js's drill
// header records the reason a climb drill could not be offered here in so many words: "climbColumnAt
// finds ZERO climbable columns in either the First Hollow or the Drey". Beat 7 depends on that
// being false now, and on the perch being reachable ONLY by climbing — which is what lets the
// server's ≥4 u perch flag prove the climb without a second signal (the glide's takeoff guard did
// this job until the tree calling made the beat climb-only).
console.log('TUTORIAL: the bark trunk and the climb-only perch');
{
  const d = S.zones.get(HOLLOW).dungeon;
  const col = dungeon.climbColumnAt(d, 41, 12);
  ok(!!col && [[40, 11], [41, 11], [40, 12]].every(([tx, ty]) => !!dungeon.climbColumnAt(d, tx, ty)),
    'the nook has a climbable bark trunk, four cells at 40..41, 11..12 — it had none at all before the climb beat');
  const land = col && dungeon.mantleTargetAt(d, 41, 12, col.top);
  ok(!!land && Math.abs(land.elev - 4.5) < 1e-6, `its south-east corner tops out onto the perch at 4.5 (got ${land && land.elev})`);
  ok(!!col && col.top >= 4, `…and its top clears the perch signal's 4-unit guard (top ${col && col.top})`);
  // THE PERCH IS CLIMB-ONLY, and that is the whole mechanism: every neighbour is at 1.5 (the deck)
  // or lower, so every walk onto it is a >=3u step the ledge bumper refuses. The reachability BFS
  // is the strict walker, so "not in seenTiles" IS "not reachable on foot".
  const seen = reachable(d).seenTiles;
  const perch = land && dungeon.worldToTile(land.x, land.z);
  ok(!!perch && perch.tx === 42 && (perch.ty === 13 || perch.ty === 14), `the top-out lands on the perch (${perch && [perch.tx, perch.ty]})`);
  ok([[42, 13], [42, 14]].every(([tx, ty]) => !seen[ty * d.W + tx] && Math.abs(d.heights[ty * d.W + tx] - 4.5) < 1e-6),
    'the perch is unreachable on foot — the trunk is the only way up, by design');
  // …and it is not a POI, so the on-foot POI walker never targets it and no climbOnly exemption
  // is needed. The zone as a whole still passes the engine gate.
  ok(checkZoneReachable(d).ok, 'and the nook as a whole still passes the engine reachability gate');
}

console.log('TUTORIAL: the practice dummy stands beside Burrnip, clear of the walk');
{
  const zone = S.zones.get(HOLLOW);
  const d = zone.dungeon;
  const dummies = zone.enemies.filter((e) => e.type === 'dummy');
  ok(dummies.length === 1, `the nook has exactly one practice dummy (got ${dummies.length})`);
  const dummy = dummies[0];
  const guide = zone.npcs.find((n) => n.key === 'burrnip');
  const T = (x, z) => dungeon.worldToTile(x, z);
  const dt = T(dummy.x, dummy.z), bt = T(guide.x, guide.z);
  const tiles = Math.hypot(dt.tx - bt.tx, dt.ty - bt.ty);
  ok(tiles >= 1.5 && tiles <= 3, `it stands ${tiles.toFixed(1)} t from Burrnip: within reach of the Accept, not on top of him`);
  ok(dungeon.hasLineOfSight(d, guide.x, guide.z, dummy.x, dummy.z), '…in his line of sight (no wall between the two)');
  const i = dt.ty * d.W + dt.tx;
  ok(d.tiles[i] === 1 && !(d.tileType && d.tileType[i]) && reachable(d).seenTiles[i] === 1,
    '…on open floor a squirrel can walk to');
  ok(!(d.props || []).some((p) => p.tx === dt.tx && p.ty === dt.ty), '…with no prop standing on its tile');
  // CLEAR OF THE WALK: the tutorial's three legs from Burrnip's den (the wake spot to him, him to the
  // first mouse up the runway, him to the door) are BFS'd on the real movement rule, and the dummy's
  // tile must lie on NO shortest path of any of them. A tile T is on some shortest A→B path exactly
  // when dist(A,T) + dist(T,B) === dist(A,B).
  const bfs = (from) => {
    const dist = new Int32Array(d.W * d.H).fill(-1);
    dist[from.ty * d.W + from.tx] = 0;
    const q = [from];
    while (q.length) {
      const c = q.shift();
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = c.tx + ox, ny = c.ty + oy;
        if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H || dist[ny * d.W + nx] >= 0) continue;
        const a = dungeon.tileToWorld(c.tx, c.ty), b = dungeon.tileToWorld(nx, ny);
        if (!dungeon.canMoveTo(d, a.x, a.z, b.x, b.z)) continue;
        dist[ny * d.W + nx] = dist[c.ty * d.W + c.tx] + 1;
        q.push({ tx: nx, ty: ny });
      }
    }
    return (t) => dist[t.ty * d.W + t.tx];
  };
  const spawnT = { tx: d.spawn.tx, ty: d.spawn.ty };
  const exitT = { tx: d.pois.exit.tx, ty: d.pois.exit.ty };
  const firstMouse = (d.pois.spawns || []).find((s) => s.id === 'mouse0');
  const mouseT = { tx: firstMouse.tx, ty: firstMouse.ty };
  const legs = [['the wake spot', spawnT, 'Burrnip', bt], ['Burrnip', bt, 'the first mouse', mouseT], ['Burrnip', bt, 'the door', exitT]];
  for (const [an, a, bn, b] of legs) {
    const fromA = bfs(a), fromB = bfs(b);
    const direct = fromA(b);
    ok(direct > 0 && fromA(dt) + fromB(dt) > direct,
      `…on no shortest walk from ${an} to ${bn} (${direct} t direct, ${fromA(dt) + fromB(dt)} t by way of the dummy)`);
  }
  // CLEAR OF EVERY AUTHORED RING: the wake spot and every exit, at the ring apron test/zonedress.mjs
  // keeps clear in front of a ring (RING_APRON = 3).
  const rings = [spawnT, ...(d.exits || []).map((e) => ({ tx: e.tx, ty: e.ty }))];
  const nearest = Math.min(...rings.map((r) => Math.hypot(r.tx - dt.tx, r.ty - dt.ty)));
  ok(nearest >= 3, `…${nearest.toFixed(1)} t from the nearest authored ring (≥3, the ring apron)`);
  // …AND INSIDE THE SAFE BUBBLE with a tile to spare on every side, so a squirrel standing at it to
  // practise the swing is never somebody's quarry.
  const def = ZONE_DEFS[HOLLOW];
  const spawnW = dungeon.tileToWorld(d.spawn.tx, d.spawn.ty);
  const margin = dungeon.safeBubbleWorldR(def) - Math.hypot(dummy.x - spawnW.x, dummy.z - spawnW.z);
  ok(margin >= dungeon.TILE, `…and ${(margin / dungeon.TILE).toFixed(1)} t inside the safe bubble, so practising on it is never a fight`);
}

console.log('TUTORIAL: a squirrel mid-hunt when the dummy beat lands is not sent back to it');
{
  const relog = async (p, name) => {
    game.leaveWorld(p);
    const back = await persistence.authenticate(name, 'hunter2hunter2');
    const q = game.makeRuntimePlayer(back.char);
    const s = new FakeSock();
    S.players.set(q.id, q);
    S.sockets.set(q.id, s);
    game.joinWorld(q);
    return { q, s };
  };
  // A pre-dummy save, holding the mice at 1 of 2.
  const { p: Old } = await spawnPlayer('Midhunt');
  Old.char.tutorialV = 1;
  Old.char.quests = { active: { tutHunt: { n: 1 } }, done: ['tutMove', 'tutLook'] };
  const { q: Back, s: sock } = await relog(Old, 'Midhunt');
  ok(Back.char.tutorialV >= 2 && Back.char.quests.done.includes('tutDummy'), 'logging in marks the dummy beat done for a squirrel already past it');
  ok(Back.char.quests.active.tutHunt?.n === 1 && !Back.char.quests.active.tutDummy, '…and they resume on the mice, 1 of 2, exactly where they were');
  quests.onKill(Back, 'fieldmouse');
  ok(Back.char.quests.done.includes('tutHunt') && !!Back.char.quests.active.tutGuard && !Back.char.quests.active.tutDummy,
    'the second mouse hands them ON to the guard beat, not back to the dummy');
  ok(sock.got('quests').pop()?.active?.every((a) => a.id !== 'tutDummy'), '…and no quests frame ever shows them the dummy beat');

  // A pre-dummy save between Look Around's turn-in and the Accept.
  const { p: Mid } = await spawnPlayer('Atheaccept');
  Mid.char.tutorialV = 1;
  Mid.char.quests = { active: {}, done: ['tutMove', 'tutLook'] };
  const { q: Back2 } = await relog(Mid, 'Atheaccept');
  ok(!Back2.char.quests.done.includes('tutDummy') && !!Back2.char.quests.active.tutDummy,
    'a squirrel who had not yet pressed Accept is not past the dummy: the rejoin hands them Bonk the Dummy, the beat that comes next');
}

// ---------------------------------------------------------------------------
console.log('W-C (b): a squirrel who wakes outside the nook is never greeted');
{
  const { p: Vet } = await spawnPlayer('Veteran');
  game.travel(Vet, 'drey');
  game.leaveWorld(Vet);
  const again = await persistence.authenticate('Veteran', 'hunter2hunter2');
  const p2 = game.makeRuntimePlayer(again.char);
  const sock2 = new FakeSock();
  S.players.set(p2.id, p2);
  S.sockets.set(p2.id, sock2);
  game.joinWorld(p2);
  ok(p2.zone === 'drey', 'they log back in where they left off');
  ok(sock2.got('dialog').length === 0, 'no greeting outside the nook');
}

// ---------------------------------------------------------------------------
console.log('W-C: legacy graduates are back-filled, and the display name has ONE source');
{
  // A character that graduated before the flag existed: no leftHollow, but `visited` names the
  // nook and they are standing somewhere else. joinWorld back-fills them on their next login.
  const auth = await persistence.authenticate('OldTimer', 'hunter2hunter2', { fur: 3 });
  auth.char.zone = 'drey';
  auth.char.visited = [HOLLOW, 'drey'];
  delete auth.char.leftHollow;
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  game.joinWorld(p);
  ok(p.char.leftHollow === true, 'a pre-flag graduate is back-filled from their visited list on login');

  // Single-source contract: the nook's DISPLAY name is authored once, in ZONE_DEFS. Nothing on
  // the server may spell it out a second time (an id literal like 'firsthollow' is a key, not a
  // name, and stays fine).
  const serverSrc = fs.readdirSync('server')
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join('server', f), 'utf8'))
    .join('\n')
    .replace(/^\s*\/\/.*$/gm, ''); // prose may quote the name; CODE may not
  ok(!serverSrc.includes(HOLLOW_NAME), `contract: no server module hardcodes the display name "${HOLLOW_NAME}" — it comes from ZONE_DEFS`);
}

// ---------------------------------------------------------------------------
// ZONE REORDER D3 — `cellarFound` and `leftHollow` are INDEPENDENT latches.
//
// They look alike enough that a future edit could plausibly entangle them: both per-character,
// both strict-true-or-absent in sanitizeChar, both latched in placeInZone, both back-filled in
// joinWorld from the same `visited` list. They do opposite jobs through separate mechanisms —
// leftHollow CLOSES a zone (hollowClosedTo, checked in travel/periTravel/returnThroughPortal),
// cellarFound OPENS a door (portal.flagGate, checked in the portal tick). Neither may move the
// other, in either direction, on either the latch path or the backfill path.
console.log('\nZONE REORDER D3: cellarFound vs leftHollow — two latches, two mechanisms');
{
  const before = failed;
  const joinAs = async (name, mutate) => {
    const auth = await persistence.authenticate(name, 'hunter2hunter2', { fur: 3 });
    if (mutate) mutate(auth.char);
    const p = game.makeRuntimePlayer(auth.char);
    S.players.set(p.id, p);
    S.sockets.set(p.id, new FakeSock());
    game.joinWorld(p);
    return p;
  };

  // The LATCH path, both directions.
  const g = await joinAs('LatchGraduate');
  game.placeInZone(g, HOLLOW);
  game.placeInZone(g, 'drey');
  ok(g.char.leftHollow === true, 'walking out of the nook latches leftHollow');
  ok(!g.char.cellarFound, '…and does NOT latch cellarFound — the hatch stays bolted');

  // Step out to the Drey FIRST, then clear the flag: a fresh character spawns IN the nook, so
  // going straight from there to the cellar would latch leftHollow for the honest reason (they
  // walked out), and the assertion would be measuring the wrong transition.
  const c = await joinAs('LatchSpelunker');
  game.placeInZone(c, 'drey');
  delete c.char.leftHollow;
  game.placeInZone(c, 'cellar');
  ok(c.char.cellarFound === true, 'reaching the Mossy Cellar latches cellarFound');
  ok(!c.char.leftHollow, '…and does NOT latch leftHollow — the nook is untouched');

  // The BACKFILL path: the two read DIFFERENT entries of the same visited list, and neither may
  // fire on the other's evidence.
  const a = await joinAs('LatchBackfillA', (ch) => {
    ch.zone = 'drey';
    ch.visited = ['cellar', 'drey']; // been down the dungeon, never saw the tutorial nook
    delete ch.leftHollow; delete ch.cellarFound;
  });
  ok(a.char.cellarFound === true, 'a visited cellar back-fills cellarFound');
  ok(!a.char.leftHollow, '…and a visited cellar does NOT back-fill leftHollow');

  const b = await joinAs('LatchBackfillB', (ch) => {
    ch.zone = 'drey';
    ch.visited = [HOLLOW, 'drey']; // graduated, never went below
    delete ch.leftHollow; delete ch.cellarFound;
  });
  ok(b.char.leftHollow === true, 'a visited nook back-fills leftHollow');
  ok(!b.char.cellarFound, '…and a visited nook does NOT back-fill cellarFound');

  if (failed === before) console.log('  (both latches independent on the latch path AND the backfill path)');
}

console.log(failed ? `\nTUTORIAL ISLAND FAIL (${failed})` : '\n✓ the First Hollow is one-way, hands each new squirrel an objective, and bolts its door until the chain is done');
process.exit(failed ? 1 : 0);
