// A live geometry edit must not ENTOMB the players standing in it.
//
// THE BUG (pre-existing, documented while inventorying the editor for the brick builder).
// commitLevel (server/leveledit.js) bumps lv → saveLevel → registerBakedLevel → rebuildZone →
// broadcast. rebuildZone carries over the set of player IDS and nothing else. No `p.elev =`
// anywhere in server/game.js is a geometry-change handler — they are all travel, movement,
// dash, fall, climb, /unstick and respawn — and there is no per-tick re-resolve of footing. So
// the server left every occupant exactly where they were while the tile under them turned
// solid, and checkZoneReachable did not help: it validates the ZONE, not its OCCUPANTS.
//
// The CLIENT rescues itself on 'zoneupdated' (public/js/net.js: findLandingSpot then teleport),
// which made things worse rather than better — the client moved and the server did not, so the
// client's next {t:'m'} was validated against the STALE server-side p.x/p.z, usually exceeded
// maxDist and was truncated (rubber-band), and where the stale position sat inside solid,
// canMoveTo refused every direction. A wedge, escapable only by /unstick (3-minute cooldown)
// or death — for standing still while the owner edited.
//
// WHAT IS ASSERTED, and what goes red without the sweep:
//   · THE PROVEN-FAIL — a player standing where the edit puts solid is re-placed server-side,
//     and can actually MOVE afterwards (test/admintp.mjs's "can move at the far end" proof: an
//     assertion about the position alone would pass on a spot that is standable but sealed).
//   · THE ENTOMBMENT IS REAL — from the pre-sweep position, in the NEW geometry, resolveHeight
//     is null and canMoveTo refuses all 8 directions. This is the bug, quantified, and it stays
//     green after the fix because it is a statement about the geometry, not about the sweep.
//   · CONVERGENCE, NOT A RACE — the server's chosen spot is BIT-IDENTICAL to what the client's
//     own findLandingSpot computes from the stale position, and findLandingSpot at the settled
//     spot returns null (nobody moves again). This is the property that keeps the sweep from
//     trading a wedge for a rubber-band, and it only holds while BOTH sides call the same
//     deterministic function with the same inputs.
//   · NO NEW WIRE SHAPE — the reposition rides the existing 'ev'/'respawn' event. Asserted
//     structurally over every frame the save emits, so no PROTO surface is added by accident.
//   · THE SKIPS — an unaffected bystander is not touched at all (no write, no broadcast); a
//     DEAD player is not swept (the client's 'respawn' handler clears `dead` and hides the
//     death overlay, so sweeping a corpse resurrects it on screen); a CLIMBING player is not
//     swept (tickClimb already owns that case — "the column was edited away — safe drop").
//
// Run: node test/editsweep.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OWNER = 'Sweepowner';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-editsweep-'));
process.env.OWNER_NAMES = OWNER;

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const leveledit = await import('../server/leveledit.js');
const { serializeDungeon, deserializeDungeon } = await import('../shared/levelformat.js');
const { checkSaveGate } = await import('../shared/reachability.js');
const {
  tileToWorld, resolveHeight, findLandingSpot, bodyFits, hasEscape, canMoveTo,
} = await import('../shared/dungeon.js');

let failed = 0;
const realLog = console.log;
const ok = (cond, msg) => { realLog((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// Keep the server's own [leveledit] chatter out of the suite output, but keep it assertable.
const audit = [];
console.log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : String(x))).join(' ');
  if (s.startsWith('[leveledit]')) { audit.push(s); return; }
  realLog(...a);
};

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  respawnsFor(id) { return this.msgs.filter((m) => m.t === 'ev' && m.k === 'respawn' && m.p && m.p.id === id); }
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

persistence.load();
buildZones(12345);

const ZONE = 'meadow';

// ---------------------------------------------------------------------------
// Pick the edit. Searched rather than hardcoded so this test does not rot the first time a
// generator seed or a level file moves: the first cell with a 7x7 uniform-height floor
// neighbourhood, well away from spawn, whose walled 3x3 still leaves the zone BEATABLE — the
// save path refuses anything else, and a refused save would make every assertion below vacuous.
// ---------------------------------------------------------------------------
function findEditSite(d) {
  for (let ty = 4; ty < d.H - 4; ty++) {
    for (let tx = 4; tx < d.W - 4; tx++) {
      if (Math.abs(tx - d.spawn.tx) + Math.abs(ty - d.spawn.ty) < 9) continue;
      const h0 = d.heights[ty * d.W + tx];
      let clear = true;
      for (let oy = -3; oy <= 3 && clear; oy++) {
        for (let ox = -3; ox <= 3; ox++) {
          const i = (ty + oy) * d.W + (tx + ox);
          if (!d.tiles[i] || d.heights[i] !== h0 || d.bridges[i] >= 0 || (d.tileType && d.tileType[i])) { clear = false; break; }
        }
      }
      if (!clear) continue;
      const edited = deserializeDungeon(serializeDungeon(d));
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) edited.tiles[(ty + oy) * d.W + (tx + ox)] = 0;
      const after = Object.assign(deserializeDungeon(serializeDungeon(edited)), { id: d.id, def: d.def, seed: d.seed });
      const clearOf = (ox) => { const w = tileToWorld(tx + ox, ty + 3); return bodyFits(after, w.x, w.z, 0) && hasEscape(after, w.x, w.z, 0); };
      if (!clearOf(3) || !clearOf(-3)) continue;
      if (checkSaveGate(edited).ok) return { tx, ty, edited };   // the gate server/leveledit.js saves through
    }
  }
  return null;
}

const zone0 = S.zones.get(ZONE);
const site = findEditSite(zone0.dungeon);
if (!site) {
  ok(false, `no open 7x7 site in ${ZONE} survives the beatability gate — the harness cannot pose the question`);
  console.log = realLog;
  process.exit(1);
}
const here = tileToWorld(site.tx, site.ty);
realLog(`\n— the edit: a 3x3 block of solid wall dropped on ${ZONE} tile (${site.tx},${site.ty}) —`);

// ---------------------------------------------------------------------------
// Three occupants, one save.
// ---------------------------------------------------------------------------
const { p: Owner, sock: ownerSock } = await spawnPlayer(OWNER);
const { p: Wedged, sock: wedgedSock } = await spawnPlayer('Sweepwedged');
const { p: Bystander, sock: byySock } = await spawnPlayer('Sweepbystander');
const { p: Ghost, sock: ghostSock } = await spawnPlayer('Sweepghost');
const { p: Climber, sock: climberSock } = await spawnPlayer('Sweepclimber');
for (const p of [Owner, Wedged, Bystander, Ghost, Climber]) game.travel(p, ZONE);

const d0 = S.zones.get(ZONE).dungeon;
const put = (p, x, z) => { p.x = x; p.z = z; p.elev = resolveHeight(d0, x, z, 0) ?? 0; p.portalLockUntil = 0; };

put(Wedged, here.x, here.z);                 // dead centre of the incoming wall
put(Ghost, here.x + 0.5, here.z - 0.5);      // also inside it — but dead
put(Climber, here.x - 0.5, here.z + 0.5);    // also inside it — but latched to a column
// Three tiles out on the diagonal: inside the verified-open 7x7, outside the walled 3x3, and
// far enough that findLandingSpot's spiral (~4.2u) is never even consulted for them.
const away = tileToWorld(site.tx + 3, site.ty + 3);
const away2 = tileToWorld(site.tx - 3, site.ty + 3);
put(Bystander, away.x, away.z);
put(Owner, away2.x, away2.z);
Ghost.dead = true;
Climber.climbing = true;

ok(bodyFits(d0, Wedged.x, Wedged.z, Wedged.elev), 'before the save, the victim is standing on perfectly good floor');
ok(bodyFits(d0, Bystander.x, Bystander.z, Bystander.elev) && hasEscape(d0, Bystander.x, Bystander.z, Bystander.elev),
  '…and so is the bystander, three tiles clear of the edit (otherwise the "not moved" assertion below proves nothing)');
const before = { x: Wedged.x, z: Wedged.z, elev: Wedged.elev };
const bystanderBefore = { x: Bystander.x, z: Bystander.z, elev: Bystander.elev };
const ghostBefore = { x: Ghost.x, z: Ghost.z, elev: Ghost.elev };
const climberBefore = { x: Climber.x, z: Climber.z, elev: Climber.elev };

for (const s of [ownerSock, wedgedSock, byySock, ghostSock, climberSock]) s.clear();
const editedJson = { ...serializeDungeon(site.edited) };
leveledit.handleSaveZone(Owner, { zone: ZONE, dungeon: editedJson, mode: 'save' });

const saved = ownerSock.got('zonesaved')[0];
ok(!!saved && saved.ok === true, `the owner's save is accepted (${saved ? saved.reason || 'ok' : 'no reply'})`);

const D = S.zones.get(ZONE).dungeon;
ok(D.tiles[site.ty * D.W + site.tx] === 0, 'the live server zone really did rebuild with the new solid geometry');

// ---------------------------------------------------------------------------
realLog('\n— THE ENTOMBMENT (what the sweep exists to undo) —');
// ---------------------------------------------------------------------------
{
  ok(resolveHeight(D, before.x, before.z, before.elev) === null,
    'in the NEW geometry, the spot the victim was standing on has no walkable layer at all');
  let anyDir = false;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (canMoveTo(D, before.x, before.z, before.x + Math.cos(a) * 0.6, before.z + Math.sin(a) * 0.6, 0.45, before.elev, false)) { anyDir = true; break; }
  }
  ok(!anyDir,
    'THE BUG, QUANTIFIED: from the stale position canMoveTo refuses all 8 directions — handleMove walks canMoveTo, so a player left there is wedged until /unstick (3-min cooldown) or death');
}

// ---------------------------------------------------------------------------
realLog('\n— THE PROVEN-FAIL: the server re-places the occupant, and they can move —');
// ---------------------------------------------------------------------------
{
  ok(Wedged.x !== before.x || Wedged.z !== before.z,
    `the server MOVED the victim (${before.x.toFixed(2)},${before.z.toFixed(2)}) → (${Wedged.x.toFixed(2)},${Wedged.z.toFixed(2)}) — without the sweep this is where they stay`);
  ok(bodyFits(D, Wedged.x, Wedged.z, Wedged.elev), 'the body fits where they were put');
  ok(hasEscape(D, Wedged.x, Wedged.z, Wedged.elev), '…and the spot has at least one way out (a standable spot inside a sealed pocket is still a trap)');
  ok(Wedged.elev === resolveHeight(D, Wedged.x, Wedged.z, before.elev),
    'p.elev was re-resolved against the new geometry, not carried over stale');

  // admintp.mjs's proof, borrowed: a position assertion alone would pass on a spot handleMove
  // still refuses to leave. Drive the real handler.
  let moved = false;
  const at = { x: Wedged.x, z: Wedged.z };
  for (let i = 0; i < 8 && !moved; i++) {
    const a = (i / 8) * Math.PI * 2;
    Wedged.lastMoveAt = Date.now() - 100;
    game.handleMove(Wedged, [at.x + Math.cos(a) * 0.4, at.z + Math.sin(a) * 0.4, 0, 1, 0, 0]);
    if (Wedged.x !== at.x || Wedged.z !== at.z) moved = true;
  }
  ok(moved, 'THE PROOF: the re-placed player can actually MOVE — handleMove accepts a step at the far end');
  Wedged.x = at.x; Wedged.z = at.z; // restore for the convergence assertions below
}

// ---------------------------------------------------------------------------
realLog('\n— CONVERGENCE, NOT A RACE: client and server compute the same answer —');
// ---------------------------------------------------------------------------
{
  // This is exactly what public/js/net.js does on 'zoneupdated', from the position the client
  // still believed it was at. If the two ever disagree, the client hops, the server does not,
  // and handleMove truncates the difference at maxDist — the rubber-band the sweep must avoid.
  const clientRescue = findLandingSpot(D, before.x, before.z, before.elev);
  ok(!!clientRescue, 'the client-side rescue also finds a spot from the stale position (both sides run findLandingSpot)');
  ok(!!clientRescue && clientRescue.x === Wedged.x && clientRescue.z === Wedged.z,
    'BIT-IDENTICAL: the server put the player exactly where the client\'s own findLandingSpot would put them — same function, same inputs, no race');
  ok(findLandingSpot(D, Wedged.x, Wedged.z, Wedged.elev) === null,
    '…and re-running the rescue at the settled spot moves nobody, so the client will not hop again on top of the server\'s answer');
}

// ---------------------------------------------------------------------------
realLog('\n— NO NEW WIRE SHAPE —');
// ---------------------------------------------------------------------------
{
  const kinds = new Set();
  for (const s of [ownerSock, wedgedSock, byySock, ghostSock, climberSock]) for (const m of s.msgs) kinds.add(m.t === 'ev' ? `ev:${m.k}` : m.t);
  const known = new Set(['zonesaved', 'zoneupdated', 'toast', 'ev:respawn']);
  const invented = [...kinds].filter((k) => !known.has(k));
  ok(invented.length === 0, `a save emits only message shapes that already existed (saw ${[...kinds].join(', ')})`);
  ok(wedgedSock.respawnsFor(Wedged.id).length === 1,
    'the reposition rides ONE existing ev/respawn frame — the same event /unstick and the same-zone teleport already use');
  ok(byySock.respawnsFor(Wedged.id).length === 1,
    '…and it is broadcast to the zone, so other players\' views of the moved squirrel snap too');
  ok(wedgedSock.got('toast').some((m) => /ground moved under you/i.test(m.msg)),
    'the moved player is TOLD why they are somewhere else — a silent teleport reads as a bug');
  ok(audit.some((l) => /re-placed 1 occupant\b/.test(l)),
    `the save log records how many occupants were re-placed (${JSON.stringify(audit.slice(-1))})`);
}

// ---------------------------------------------------------------------------
realLog('\n— THE SKIPS —');
// ---------------------------------------------------------------------------
{
  ok(Bystander.x === bystanderBefore.x && Bystander.z === bystanderBefore.z && Bystander.elev === bystanderBefore.elev,
    'a player standing somewhere the edit did not touch is not moved a millimetre');
  ok(byySock.respawnsFor(Bystander.id).length === 0,
    '…and no frame at all is spent on them — the sweep writes and broadcasts only where it actually acted');

  ok(Ghost.x === ghostBefore.x && Ghost.z === ghostBefore.z,
    'a DEAD player inside the new wall is left alone — the respawn path re-resolves their footing');
  ok(ghostSock.respawnsFor(Ghost.id).length === 0,
    '…and gets no respawn frame: the client handler clears `dead` and hides the death overlay, so sweeping a corpse would resurrect it on screen');

  ok(Climber.x === climberBefore.x && Climber.z === climberBefore.z,
    'a CLIMBING player is left to tickClimb, which already handles this ("the column was edited away — safe drop")');
  ok(climberSock.respawnsFor(Climber.id).length === 0,
    '…and gets no respawn frame either — two handlers writing one latched player\'s position is how a climb desyncs');
  Climber.climbing = false;
}

console.log = realLog;
realLog(failed
  ? `\nEDIT SWEEP FAIL (${failed})`
  : '\n✓ a live geometry edit re-places the occupants it would have entombed, using the same deterministic rescue the client runs');
process.exit(failed ? 1 : 0);
