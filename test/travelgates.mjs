// W12-B — travel gates + the Drey/Roost restoration, driven in-process against the REAL
// server modules AND the REAL committed baked levels (shared/levels/*.json).
//
// Why its own file: test/flows.js builds its world from the GENERATOR (it never calls
// loadBakedLevels), so it cannot see the shipping geometry at all — that blind spot is how the
// Drey lost a door and a station for weeks with a green suite (zone-atlas F1). Everything here
// loads the committed levels first, so a failure means the world PLAYERS walk is broken.
//
// Covers:
//   F1a  the Roost's "Up to the Perch" door round-trips, the perch return door fires
//   F1b/F8  the Roost carries the Vista periscope on its telescope balcony
//   F2   the periscope's hub exclusion is RELATIVE to where you stand (Boughmarket → the Drey)
//   F12  periTravel and the temp-portal return honor canLeaveZone, like walk portals do
//
// ZONE REORDER (P13-1) adds three sections, all for the same reason this file exists — the
// spine is the road every new player walks, and it is made of BAKED geometry the generator
// suite cannot see:
//   ZR-1  the chapter-1→2 spine walks end to end: Drey → Meadow → Bramblewood → Cellar → Warren
//   ZR-2  the Drey's cellar hatch: bounces a fresh character, opens after one Cellar visit,
//         and is already open for a veteran whose `visited` names the cellar (the backfill)
//   ZR-3  the Act II seam: Roots → Canopy → Hollow Deep, and no Roots→Hollow Deep door left
//
// TUTORIAL ONBOARDING adds the second flagGate the game has ever had, written clause for clause
// against ZR-2 because that section IS the contract for "a per-character unlock on shared
// geometry" — and its two deliberate departures are asserted as departures rather than skipped:
//   ZR-4  the First Hollow's exit: visible from the first second and BOLTED, refused with a
//         throttled 🔒 toast, unbolted by the reward rail of the chain's tenth beat and by
//         nothing else, backfilled for every graduate who left before the flag existed — and,
//         unlike the hatch, deliberately still present in ZONE_EDGES (it is the nook's only edge)
// Run: node test/travelgates.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-travelgates-'));

const { S, nid } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { loadBakedLevels } = await import('../server/levels.js');
// PRODUCTION GEOMETRY: register the committed level files before zones build, exactly as
// server/index.js does. The temp DATA_DIR has no drafts, so this is the committed set.
loadBakedLevels(process.env.DATA_DIR);
const { buildZones } = await import('../server/zones.js');
const { worldToTile, tileToWorld, ZONE_EDGES } = await import('../shared/dungeon.js');
const { walkFailures } = await import('../shared/terraces.js');
const game = await import('../server/game.js');

buildZones(12345);

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  ✗ FAIL: ${label}`); }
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

// Stand the player exactly on a portal, on its layer, with the arrival lock cleared — the
// server-side equivalent of walking back onto a door you just came through.
function standOn(p, portal) {
  p.x = portal.x;
  p.z = portal.z;
  p.elev = portal.elev || 0;
  p.portalLockUntil = 0;
}

const { p: A, sock: sockA } = await spawnPlayer('GateWalker');
const tileOf = (pl) => worldToTile(pl.x, pl.z);

// ---------------------------------------------------------------------------
console.log('F1a: the Lookout Oak round-trips (Roost gallery ⇄ the Drey L4 perch)');
{
  const roost = S.zones.get('roost');
  const up = roost.portals.find((pt) => pt.to === 'drey' && pt.elev > 0);
  check(!!up, "the Roost's gallery door 'Up to the Perch' exists");

  game.placeInZone(A, 'roost');
  standOn(A, up);
  game.tick();
  check(A.zone === 'drey', 'the gallery door carries you out onto the Drey');
  const landed = tileOf(A);
  check(landed.tx === 31 && landed.ty === 43 && Math.abs(A.elev - 12) < 0.01,
    `you land on the L4 lookout perch at (31,43) elev 12, got (${landed.tx},${landed.ty}) elev ${A.elev}`);

  // The arrival lock must hold: landing ON the return door does not bounce you straight back.
  game.tick();
  check(A.zone === 'drey', 'the arrival lock stops the return door firing the instant you land');

  // Now the return leg: step back onto the door (lock cleared) and it must carry you home.
  const drey = S.zones.get('drey');
  const back = drey.portals.find((pt) => pt.to === 'roost' && Math.abs((pt.elev || 0) - 12) < 0.01);
  check(!!back, 'the Drey perch carries a return door to the Roost at elev 12 (atlas F1a)');
  if (back) {
    // It must be THIS door, not some other across town, and one step from where the gallery put you: a step out of its
    // reach (it used to be the very next tile, inside it, and took you back in when the arrival lock ran out).
    const bt = worldToTile(back.x, back.z);
    check(bt.tx === 32 && bt.ty === 44, `the return door is in the bark at (32,44), got (${bt.tx},${bt.ty})`);
    check(Math.hypot(bt.tx - landed.tx, bt.ty - landed.ty) * 2 > 1.6 && Math.hypot(bt.tx - landed.tx, bt.ty - landed.ty) < 2.5,
      `...a step from the cell the gallery door put you on (${landed.tx},${landed.ty})`);
    standOn(A, back);
    game.tick();
    check(A.zone === 'roost', 'stepping back onto the perch door returns you to the Roost');
    const home = tileOf(A);
    check(home.tx === 13 && home.ty === 8 && Math.abs(A.elev - 3) < 0.01,
      `you arrive back on the Roost gallery at (13,8) elev 3 — got (${home.tx},${home.ty}) elev ${A.elev}`);
  }
}

// ---------------------------------------------------------------------------
console.log('F1b/F8: the Roost is no longer an empty room — the Vista stands on its balcony');
{
  const roost = S.zones.get('roost');
  const vista = roost.npcs.find((n) => n.kind === 'station' && n.key === 'vista');
  check(!!vista, 'the Roost carries a vista station (atlas F8: it shipped with zero stations)');
  if (vista) {
    check(vista.def && vista.def.kind === 'vista', 'the Roost station is a real periscope (def.kind vista)');
    const t = worldToTile(vista.x, vista.z);
    check(t.tx === 8 && t.ty === 18, `the Vista stands on the stargazers' ledge (8,18) — got (${t.tx},${t.ty})`);
    check(vista.elev === 6, `the Vista sits up on the top ledge, not the ground floor — elev ${vista.elev}`);

    // End-to-end: interacting with it opens the periscope for a player standing on that layer.
    game.placeInZone(A, 'roost');
    A.x = vista.x; A.z = vista.z; A.elev = vista.elev;
    sockA.clear();
    game.handleInteract(A, vista.id);
    const payload = sockA.last('vista');
    check(!!payload && Array.isArray(payload.zones) && payload.zones.length > 0,
      'interacting with the Roost Vista opens the periscope survey');
  }
}

// ---------------------------------------------------------------------------
console.log('F2: the periscope hub exclusion is RELATIVE — the Boughmarket can see home');
{
  const ids = (from) => game.surveyZones(from).map((z) => z.id);

  const fromMarket = ids('boughmarket');
  check(fromMarket.includes('drey'), 'from the Boughmarket the Drey is a periscope target (atlas F2)');
  check(fromMarket.includes('oakheart') && fromMarket.includes('roost'),
    'from the Boughmarket the whole hub complex is reachable by periscope');
  check(!fromMarket.includes('boughmarket'), 'the zone you are standing in is never a target');
  check(!fromMarket.includes('firsthollow'), 'the tutorial nook is never a periscope target');

  const fromDrey = ids('drey');
  check(!fromDrey.includes('drey') && !fromDrey.includes('oakheart') && !fromDrey.includes('roost'),
    'standing in the Drey, its adjacent hubs stay hidden (they are one door away)');
  // ZONE REORDER D2/D3: the cellar is no longer a Drey neighbour (see the same swap in
  // test/zones.js). The meadow carries the neighbour case; the cellar is kept as the explicit
  // NON-neighbour control, because only HUBS are ever hidden.
  check(fromDrey.includes('meadow'), 'adjacency hides only HUBS — the Drey still surveys the neighbouring meadow');
  check(fromDrey.includes('cellar'), 'a non-neighbour field zone (the cellar since D2) is surveyed from the Drey too');
  check(fromDrey.includes('boughmarket'), 'the Boughmarket is still a target from the Drey');

  const fromOak = ids('oakheart');
  check(!fromOak.includes('oakheart') && !fromOak.includes('drey'),
    'standing in the Heart of the Oak hides itself and the adjacent Drey');
  check(fromOak.includes('roost'), 'the Roost is two doors from the Oak, so it stays a target');

  // The meadow shares a door with the Drey, so only that one hub is implicit there.
  const fromMeadow = ids('meadow');
  check(!fromMeadow.includes('drey') && !fromMeadow.includes('meadow'),
    'from the meadow the Drey is still implicit (one door away)');
  check(fromMeadow.includes('roost') && fromMeadow.includes('oakheart'),
    'from the meadow the non-adjacent hubs are ordinary targets');

  // From deep content nothing about the hub complex is implicit any more.
  const fromAerie = ids('aerie');
  check(['drey', 'oakheart', 'roost'].every((id) => fromAerie.includes(id)),
    'from the Aerie the whole hub complex is a periscope target');
}

// ---------------------------------------------------------------------------
console.log('F12: periTravel + the temp-portal return honor canLeaveZone (destination gate parity)');
{
  const meadow = S.zones.get('meadow');
  if (!A.char.visited.includes('meadow')) A.char.visited.push('meadow');

  // (1) periscope INTO a zone where a boss fight is currently sealed — a walk portal refuses
  //     this (game.js's portal loop runs canLeaveZone); the periscope used to sail through.
  game.placeInZone(A, 'drey');
  A.portalLockUntil = 0;
  sockA.clear();
  meadow.bossLock = 999; // a fight rages beyond
  game.periTravel(A, 'meadow');
  check(A.zone === 'drey', 'the periscope refuses to drop you into a sealed boss fight (atlas F12)');
  const toast = sockA.got('toast').map((m) => m.msg).join(' | ');
  check(/sealed/i.test(toast), `the refusal says why — got: ${toast || '(silence)'}`);
  check(!sockA.got('toast').some((m) => /Traveled to/.test(m.msg)), 'a refused periscope trip never claims success');

  // (2) …and it still works once the seal lifts.
  meadow.bossLock = 0;
  A.portalLockUntil = 0;
  game.periTravel(A, 'meadow');
  check(A.zone === 'meadow', 'with the seal lifted the periscope travels normally');

  // (3) periscope OUT of a sealed zone is refused by the same gate.
  const here = S.zones.get('meadow');
  here.bossLock = 998;
  A.portalLockUntil = 0;
  sockA.clear();
  game.periTravel(A, 'drey');
  check(A.zone === 'meadow', 'the periscope cannot be used as an escape hatch out of a sealed fight');
  here.bossLock = 0;

  // (4) a WP-2E temp return portal aimed at a sealed zone is refused — and NOT consumed.
  game.placeInZone(A, 'drey');
  const drey = S.zones.get('drey');
  const ret = { zone: 'meadow', x: S.zones.get('meadow').spawnWorld.x, z: S.zones.get('meadow').spawnWorld.z, elev: 0 };
  const portal = {
    id: nid(), temp: true, ownerId: A.id, ret,
    x: A.x + 0.2, z: A.z, elev: A.elev || 0,
    until: Date.now() + 90000, label: 'Return — test',
  };
  drey.portals.push(portal);
  S.zones.get('meadow').bossLock = 997;
  standOn(A, portal);
  sockA.clear();
  game.tick();
  check(A.zone === 'drey', 'a temp return portal refuses to drop you into a sealed boss fight (atlas F12)');
  check(drey.portals.includes(portal), 'the refused return portal is NOT consumed — you keep your scroll');

  // (5) …and once the seal lifts the same portal carries you through and is consumed.
  S.zones.get('meadow').bossLock = 0;
  standOn(A, portal);
  game.tick();
  check(A.zone === 'meadow', 'with the seal lifted the temp portal returns you as before');
  check(!drey.portals.includes(portal), 'a used temp return portal is consumed exactly once');
}

// ---------------------------------------------------------------------------
// ZR-1 — THE SPINE WALKS END TO END (ZONE REORDER D2)
//
// Meadow → Bramblewood → Cellar is the new chapter-1→2 spine. Walked door by door against the
// committed levels, because "the road to chapter 3 exists" is the single thing this plan must
// not get wrong: a player who cannot reach the Mossy Cellar cannot advance the main line.
console.log('ZR-1: the chapter-1→2 spine walks Drey → Meadow → Bramblewood → Cellar → Warren');
{
  const { p: W } = await spawnPlayer('SpineWalker');
  // Walk one door: find the portal in the zone we are standing in that leads to `to`, stand on
  // it, and tick. Returns the zone we ended up in, so each leg asserts on the real outcome.
  const walk = (to) => {
    const here = S.zones.get(W.zone);
    const door = here.portals.find((pt) => pt.to === to && !pt.temp);
    if (!door) return `NO DOOR ${W.zone}→${to}`;
    standOn(W, door);
    game.tick();
    return W.zone;
  };

  game.placeInZone(W, 'drey');
  check(walk('meadow') === 'meadow', 'the Drey\'s south gate still opens onto the Sunlit Meadow');
  check(walk('bramblewood') === 'bramblewood', 'the meadow\'s southern briarGate opens onto the Bramblewood');
  check(walk('cellar') === 'cellar', 'the BRAMBLEWOOD carries the descent into the Mossy Cellar (D2)');
  check(walk('warren') === 'warren', 'the Cellar still goes on to the Tangled Warren (the spine continues)');

  // …and back up the same road. The Cellar's meadow return is retargeted at the Bramblewood.
  check(walk('cellar') === 'cellar', 'the Warren returns to the Cellar');
  check(walk('bramblewood') === 'bramblewood', 'the Cellar returns to the BRAMBLEWOOD, not the meadow (D2)');
  check(walk('meadow') === 'meadow', 'the Bramblewood returns to the meadow');

  // The retired doors must be GONE, not merely unused — a door that still exists is a shortcut
  // that skips the Bramblewood, which is the whole thing D2 removes.
  const meadow = S.zones.get('meadow');
  check(!meadow.portals.some((pt) => pt.to === 'cellar'),
    "the meadow's eastern gate to the Cellar is retired (D2) — no level-skipping shortcut");
  check(meadow.portals.some((pt) => pt.to === 'glade'),
    'the meadow keeps its northern gate to the Sunlit Glade (D1 amendment: the sanctuary stays)');
  const cellar = S.zones.get('cellar');
  check(!cellar.portals.some((pt) => pt.to === 'meadow'),
    'the Cellar no longer returns straight to the meadow');

  // The Bramblewood's cellar door sits past the Bramblewarden's lair — the Rat King's
  // cellar→warren idiom exactly. That is a deliberate difficulty addition (plan §5.2), so
  // assert the geometry rather than leaving it to a screenshot.
  const bramble = S.zones.get('bramblewood');
  const down = bramble.portals.find((pt) => pt.to === 'cellar');
  check(!!down, 'the Bramblewood has a cellar door at all');
  if (down) {
    const dt = worldToTile(down.x, down.z);
    const boss = bramble.dungeon.pois.boss;
    check(Math.hypot(dt.tx - boss.tx, dt.ty - boss.ty) < 8,
      `the descent sits by the Bramblewarden's lair (door ${dt.tx},${dt.ty} vs lair ${boss.tx},${boss.ty})`);
    const spawn = bramble.dungeon.spawn;
    check(Math.hypot(dt.tx - spawn.tx, dt.ty - spawn.ty) > Math.hypot(boss.tx - spawn.tx, boss.ty - spawn.ty) - 8,
      'the descent is at the FAR end from the meadow gate — the Bramblewood is a corridor, not a room');
  }
}

// ---------------------------------------------------------------------------
// ZR-2 — THE DREY'S CELLAR HATCH (ZONE REORDER D3)
//
// A per-CHARACTER unlock on shared geometry: the hatch exists in the Drey for everybody (the
// client regenerates the zone locally from its id + seed, so per-character geometry is
// structurally impossible — HZ-A), and the SERVER decides whether it opens. It opens once the
// character has stood in the Mossy Cellar, and never closes again.
//
// The invariant that makes the whole design safe, asserted below: NOTHING behind the hatch is
// unreachable without it. It shortens a walk to a place you can already reach.
console.log('ZR-2: the Drey cellar hatch — bolted shut, then permanently open');
{
  const drey = S.zones.get('drey');
  const hatch = drey.portals.find((pt) => pt.to === 'cellar');
  check(!!hatch, 'the Drey carries a cellar hatch portal');
  check(!!hatch && hatch.flagGate === 'cellarFound',
    `the hatch is gated on char.cellarFound (got flagGate=${hatch && JSON.stringify(hatch.flagGate)})`);
  if (hatch) {
    const ht = worldToTile(hatch.x, hatch.z);
    // TREEHOUSE DREY: the hatch moved to the Roots Tree's foot on the 104 by 104 grid.
    check(ht.tx === 72 && ht.ty === 49, `the hatch sits at the Roots Tree's foot at (72,49), got (${ht.tx},${ht.ty})`);
    check(/hatch/i.test(hatch.label) && !/mossy cellar/i.test(hatch.label),
      `the label reads correctly in BOTH states — "${hatch.label}" (never "Down to the Mossy Cellar")`);
  }
  // TREEHOUSE DREY: the negative control follows the centre, (42,19) on the 84 grid becoming
  // (52,29) on the 104 grid, so it still names the retired north tunnel's spot and not some
  // arbitrary empty tile.
  check(!drey.portals.some((pt) => { const t = worldToTile(pt.x, pt.z); return t.tx === 52 && t.ty === 29; }),
    "the Drey's old north cellar tunnel at (52,29) is retired (D3)");

  // (1) A FRESH character bounces off it, with a toast rather than silence.
  const { p: N, sock: sockN } = await spawnPlayer('HatchNovice');
  check(!N.char.cellarFound, '(precondition) a fresh character has no cellarFound flag at all');
  game.placeInZone(N, 'drey');
  standOn(N, hatch);
  sockN.clear();
  game.tick();
  check(N.zone === 'drey', 'a character who has never seen the Cellar is refused by the hatch');
  const refusal = sockN.got('toast').map((m) => m.msg).join(' | ');
  check(/🔒/.test(refusal) && /bolted/i.test(refusal), `the refusal says why — got: ${refusal || '(silence)'}`);
  // The refusal is throttled on the refuseHollow discipline: standing on it must not become a
  // send amplifier (DOS-3). Tick again immediately — no second toast.
  sockN.clear();
  standOn(N, hatch);
  game.tick();
  check(sockN.got('toast').length === 0, 'the refusal is throttled — standing on the hatch is not a send amplifier');

  // (2) …and the long road is still open to them, which is the invariant that makes the gate
  //     safe: the hatch shortens a walk, it never gates content.
  const reach = (to) => {
    const here = S.zones.get(N.zone);
    const door = here.portals.find((pt) => pt.to === to && !pt.temp);
    if (!door) return `NO DOOR ${N.zone}→${to}`;
    standOn(N, door);
    game.tick();
    return N.zone;
  };
  game.placeInZone(N, 'drey');
  check(reach('meadow') === 'meadow' && reach('bramblewood') === 'bramblewood' && reach('cellar') === 'cellar',
    'a refused character still reaches the Cellar the long way — the hatch gates a WALK, never content');

  // (3) Arriving in the Cellar latches the flag, once, with the discovery toast.
  check(N.char.cellarFound === true, 'standing in the Mossy Cellar latches char.cellarFound');
  const discovery = sockN.got('toast').map((m) => m.msg).join(' | ');
  check(/ladder/i.test(discovery) && /drey/i.test(discovery),
    `the ladder-discovery toast names where it comes out — got: ${discovery || '(silence)'}`);

  // (4) The cellar → Drey direction is UNGATED — the hatch is bolted from the town side only.
  check(reach('drey') === 'drey', 'the hatch opens freely from below (bolted from the town side only)');

  // (5) …and now the town side opens, permanently.
  standOn(N, hatch);
  game.tick();
  check(N.zone === 'cellar', 'after one Cellar visit the hatch carries the same character straight down');

  // (6) THE BACKFILL — the highest-value assertion in the plan. An existing character who
  //     cleared chapters 3-4 long before this flag existed must NOT find their town door
  //     mysteriously bolted. joinWorld backfills from the visited list, exactly as the
  //     leftHollow backfill does.
  const { p: V } = await spawnPlayer('HatchVeteran');
  delete V.char.cellarFound;                       // a record written before the flag existed
  if (!V.char.visited.includes('cellar')) V.char.visited.push('cellar');
  game.joinWorld(V);                               // their very first login after the deploy
  check(V.char.cellarFound === true,
    'a veteran whose visited list already names the cellar is backfilled on their first login');
  game.placeInZone(V, 'drey');
  standOn(V, hatch);
  game.tick();
  check(V.zone === 'cellar', 'and walks through the hatch immediately — no re-earning the shortcut');

  // (7) The flag is INDEPENDENT of leftHollow: two per-character latches, two mechanisms.
  const { p: I } = await spawnPlayer('HatchIndependent');
  game.placeInZone(I, 'firsthollow');
  game.placeInZone(I, 'drey');
  check(I.char.leftHollow === true && !I.char.cellarFound,
    'graduating the tutorial nook latches leftHollow and does NOT latch cellarFound');
  game.placeInZone(I, 'cellar');
  check(I.char.cellarFound === true && I.char.leftHollow === true,
    'and reaching the cellar latches cellarFound without disturbing leftHollow');

  // (7b) The gate reads an OWN property, strict true. `char[name]` alone walks the prototype
  //      chain, so an authored flagGate naming an Object.prototype key would be truthy for every
  //      character and the gate would fail OPEN for everybody.
  {
    const { p: PP } = await spawnPlayer('HatchProto');
    const drey2 = S.zones.get('drey');
    // The real hatch is lifted out for the duration: it sits on the same tile, and the portal
    // loop takes the FIRST door in range — leaving it in would refuse for the ordinary reason
    // and prove nothing about the prototype case.
    const at = drey2.portals.indexOf(hatch);
    drey2.portals.splice(at, 1);
    const proto = { ...hatch, flagGate: 'constructor' };
    drey2.portals.push(proto);
    check(!PP.char.cellarFound && !!PP.char.constructor,
      "(precondition) this character has no cellarFound, but char.constructor IS truthy via the prototype chain");
    game.placeInZone(PP, 'drey');
    standOn(PP, proto);
    game.tick();
    check(PP.zone === 'drey', "a flagGate naming a prototype key ('constructor') still REFUSES — the gate does not fail open");
    drey2.portals.splice(drey2.portals.indexOf(proto), 1);
    drey2.portals.splice(at, 0, hatch);
  }

  // (8) The hatch is an EXIT, not an EDGE — the canonical progression graph stays honest, so
  //     minimap routing never sends a player at a door they cannot open.
  check(!ZONE_EDGES.drey.includes('cellar') && !(ZONE_EDGES.cellar || []).includes('drey'),
    'the shortcut is absent from ZONE_EDGES (shortcuts are exits; ZONE_EDGES is the progression graph)');
}

// ---------------------------------------------------------------------------
// ZR-3 — THE ACT II SEAM MOVES TO THE CANOPY'S FAR END (ZONE REORDER D4)
//
// The Hollowed Roots used to fork: one road up to the Canopy (a reward-rich dead end) and one
// straight down into the Hollow Deep. The fork is linearized — roots → canopy → hollowdeep —
// so the Canopy stops being a leaf and becomes the road into Act II, and the L15 frontier is
// crossed at the END of the boughs rather than beside the Roots' entrance.
console.log('ZR-3: the Act II seam — Roots → Canopy → Hollow Deep');
{
  const { p: C } = await spawnPlayer('CanopyClimber');
  const walk = (to) => {
    const here = S.zones.get(C.zone);
    const door = here.portals.find((pt) => pt.to === to && !pt.temp);
    if (!door) return `NO DOOR ${C.zone}→${to}`;
    standOn(C, door);
    game.tick();
    return C.zone;
  };

  game.placeInZone(C, 'roots');
  check(walk('canopy') === 'canopy', 'the Roots still climb to the High Canopy');
  check(walk('hollowdeep') === 'hollowdeep', 'the CANOPY now carries the descent into the Hollow Deep (D4)');
  check(walk('rotheart') === 'rotheart', 'and Act II continues to the Rotheart');
  check(walk('hollowdeep') === 'hollowdeep', 'the Rotheart returns to the Hollow Deep');
  check(walk('canopy') === 'canopy', 'the Hollow Deep returns UP to the Canopy, not to the Roots (baked hollowdeep.json)');

  // The old fork must be gone from both the graph and the geometry — a surviving Roots→Deep
  // burrow would let a L10 player skip the Canopy entirely, which is the thing D4 removes.
  const roots = S.zones.get('roots');
  check(!roots.portals.some((pt) => pt.to === 'hollowdeep'),
    'the Roots no longer carry a Hollow Deep burrow — no one-hop skip past the Canopy');
  check(!ZONE_EDGES.roots.includes('hollowdeep') && !ZONE_EDGES.hollowdeep.includes('roots'),
    'ZONE_EDGES has no roots↔hollowdeep pair left (the minimap must not route through it)');
  check(ZONE_EDGES.canopy.includes('hollowdeep') && ZONE_EDGES.hollowdeep.includes('canopy'),
    'ZONE_EDGES carries the new canopy↔hollowdeep pair, symmetrically');

  // The descent starts at the FAR end of the boughs, past the Moon-Owl's perch — the same
  // farExitFromSpawn helper the Sunless Root's Depths hatch uses. Walking to Act II should mean
  // crossing the whole zone, not turning round at the entrance.
  const canopy = S.zones.get('canopy');
  const deep = canopy.portals.find((pt) => pt.to === 'hollowdeep');
  const back = canopy.portals.find((pt) => pt.to === 'roots');
  check(!!deep && !!back, 'the Canopy is a through-route: a way back down AND a way onward');
  if (deep && back) {
    const dt = worldToTile(deep.x, deep.z);
    const bt = worldToTile(back.x, back.z);
    const spawn = canopy.dungeon.spawn;
    check(Math.hypot(dt.tx - spawn.tx, dt.ty - spawn.ty) > Math.hypot(bt.tx - spawn.tx, bt.ty - spawn.ty),
      'the Hollow Deep door is FURTHER from spawn than the Roots door — the descent is at the far end');
    const boss = canopy.dungeon.pois.boss;
    check(Math.hypot(dt.tx - boss.tx, dt.ty - boss.ty) >= 8,
      `the descent clears the Moon-Owl's perch by >=8 tiles (door ${dt.tx},${dt.ty} vs perch ${boss.tx},${boss.ty})`);
  }
}

// ---------------------------------------------------------------------------
// ZR-4 — THE FIRST HOLLOW'S EXIT, BOLTED (TUTORIAL ONBOARDING §2.8)
//
// The second flagGate in the game, and it is written clause for clause against ZR-2 above: the
// hatch is the shipped contract for "a per-character unlock on shared geometry", so the nook's
// door either satisfies the same seven clauses or it is a new mechanism pretending to be an old
// one. The two places it deliberately DEPARTS are asserted as departures, not skipped:
//
//   · ZR-2 latches its flag ON ARRIVAL. This one is latched by the REWARD RAIL of the chain's last
//     beat and by nothing else — because this door gates CONTENT (the whole game, with no long way
//     round), where the hatch only ever gated the LENGTH OF A WALK to a place already reachable.
//     So the "the long road is still open" clause has no analogue here, and its absence is the
//     point: it is replaced by "the reward rail, and only the reward rail, opens it".
//   · ZR-2 requires its shortcut to be ABSENT from ZONE_EDGES. This one must STAY in it —
//     `firsthollow: ['drey']` is the nook's only edge, not a secret shortcut, and minimap routing,
//     respawn's BFS and the world map all read that row. Asserted positively below.
console.log('ZR-4: the First Hollow exit — visible, bolted, and unbolted by the last beat');
{
  const quests = await import('../server/quests.js');
  const loot = await import('../server/loot.js');
  const nook = S.zones.get('firsthollow');
  const door = nook.portals.find((pt) => pt.to === 'drey');
  check(!!door, 'the nook carries an exit portal to the Drey');
  check(!!door && door.flagGate === 'tutorialDone',
    `the exit is gated on char.tutorialDone (got flagGate=${door && JSON.stringify(door.flagGate)})`);
  if (door) {
    const dt = worldToTile(door.x, door.z);
    check(dt.tx === 8 && dt.ty === 13, `the exit sits by Burrnip's den at (8,13) — got (${dt.tx},${dt.ty})`);
    // The label must read correctly in BOTH states. 'The Great Drey' is true bolted and true open;
    // the 🔒 toast is what says "locked", never the label — a door you can see and cannot open is
    // a promise, and a label that lies about it is worse than no door at all.
    check(door.label === 'The Great Drey', `the label reads honestly in both states — "${door.label}"`);
  }

  // (1) A FRESH character is refused, with a toast rather than silence.
  const { p: T, sock: sockT } = await spawnPlayer('NookNovice');
  check(T.zone === 'firsthollow', '(precondition) a fresh character wakes in the nook');
  check(!T.char.tutorialDone, '(precondition) …carrying no tutorialDone flag at all');
  check(!!T.char.quests.active.tutMove, '…and with the chain\'s first beat already in hand (no dialog, no Accept)');
  standOn(T, door);
  sockT.clear();
  game.tick();
  check(T.zone === 'firsthollow', 'a character who has not finished the chain is refused by the door');
  const refusal = sockT.got('toast').map((m) => m.msg).join(' | ');
  check(/🔒/.test(refusal) && /bolted/i.test(refusal), `the refusal says why — got: ${refusal || '(silence)'}`);
  // Throttled on the identical refuseFlagGate discipline the hatch uses: the tick's proximity
  // check re-asks many times a second while a player stands on a door, and the "no" must never
  // become its own send amplifier (DOS-3).
  sockT.clear();
  standOn(T, door);
  game.tick();
  check(sockT.got('toast').length === 0, 'the refusal is throttled — standing on the door is not a send amplifier');

  // (2) THE REWARD RAIL, AND ONLY THE REWARD RAIL, OPENS IT. Walk the ten beats through the same
  //     server entry points the real signals call, and assert the flag appears exactly at the end.
  const burrnip = nook.npcs.find((n) => n.key === 'burrnip');
  const atBurrnip = () => { T.x = burrnip.x; T.z = burrnip.z; T.elev = burrnip.elev || 0; };
  atBurrnip();
  for (let i = 0; i < 4; i++) quests.drillProgress(T, 'move');   // 1 · tutMove   (auto → tutLook)
  check(!T.char.quests.active.tutMove && !!T.char.quests.active.tutLook,
    'beat 1 turns itself in and hands straight on to beat 2 — no dialog between them');
  game.handleCoach(T, 'look');                                    // 2 · tutLook  (NOT auto)
  check(quests.questReady(T.char, 'tutLook', T.char.quests.active.tutLook),
    'the camera beat is ready once the coach frame lands, and waits at Burrnip');
  check(!T.char.tutorialDone, '…and the flag is still absent halfway through the chain');
  quests.turnInQuest(T, 'tutLook', 'burrnip');
  quests.acceptQuest(T, 'tutDummy');                              // the ONE Accept in the chain
  check(!!T.char.quests.active.tutDummy, 'Burrnip offers beat 3 on the turn-in, and it accepts at him');
  quests.drillProgress(T, 'dummy');                               // 3a · tutDummy (a real hit's signal; auto → tutHunt)
  quests.onKill(T, 'fieldmouse'); quests.onKill(T, 'fieldmouse'); // 3b · tutHunt
  quests.drillProgress(T, 'block');                               // 4 · tutGuard
  quests.drillProgress(T, 'equip');                               // 5 · tutWear
  quests.drillProgress(T, 'jump');                                // 6 · tutHop
  quests.drillProgress(T, 'perch');                               // 7 · tutClimb (climb-only since the tree calling: `perch`, was `glide`)
  quests.drillProgress(T, 'emote');                               // 8 · tutWave
  check(!!T.char.quests.active.tutForage, 'beats 3-8 flow on their own — the chain reaches the forage beat');
  loot.addItem(T.char, { b: 'redBerry', q: 2, s: 1 });
  quests.onGain(T, 'redBerry', 2);                                // 9 · tutForage (sinceAccept)
  check(!T.char.quests.active.tutForage, 'the forage beat counts the PICKING and consumes the berries');
  check(!T.char.tutorialDone, '…and STILL no flag with all but the last beat done');
  quests.drillProgress(T, 'sell');                                // 10 · tutTrade
  quests.drillProgress(T, 'chest');
  quests.drillProgress(T, 'stash');
  check(T.char.tutorialDone === true, 'the last beat\'s reward rail latches char.tutorialDone');

  // (3) …and the walk that was refused a moment ago now travels.
  standOn(T, door);
  game.tick();
  check(T.zone === 'drey', 'and the same walk onto the same tile now carries them out to the Drey');

  // (4) THE BACKFILL. A graduate from before this flag existed must never meet a bolted door they
  //     have no way to unbolt — the nook is one-way, so they can never re-enter it to earn the
  //     flag. joinWorld backfills from leftHollow, exactly as ZR-2's backfill does from `visited`.
  const { p: V } = await spawnPlayer('NookVeteran');
  delete V.char.tutorialDone;              // a record written before the flag existed…
  V.char.leftHollow = true;                // …by a character who had already walked out
  game.joinWorld(V);                       // their very first login after the deploy
  check(V.char.tutorialDone === true,
    'a veteran carrying leftHollow is backfilled to done on their first login');

  // (5) The two latches are INDEPENDENT in both directions — two per-character flags, two
  //     mechanisms, and nothing may quietly make one imply the other at the point of latching.
  const { p: I } = await spawnPlayer('NookIndependent');
  check(!I.char.leftHollow && !I.char.tutorialDone,
    '(precondition) a fresh character carries neither latch');
  quests.grantRewards(I, { name: 'x', rewards: { flag: 'tutorialDone' } });
  check(I.char.tutorialDone === true && !I.char.leftHollow,
    'finishing the chain latches tutorialDone and does NOT latch leftHollow — the door is still a walk you have to take');
  game.placeInZone(I, 'drey');
  check(I.char.leftHollow === true && I.char.tutorialDone === true,
    'and walking out latches leftHollow without disturbing tutorialDone');

  // (6) The gate reads an OWN property, strict true — the same prototype-chain hazard ZR-2 pins.
  {
    const { p: PP } = await spawnPlayer('NookProto');
    const at = nook.portals.indexOf(door);
    nook.portals.splice(at, 1);            // lift the real door: the loop takes the FIRST in range
    const proto = { ...door, flagGate: 'constructor' };
    nook.portals.push(proto);
    check(!PP.char.tutorialDone && !!PP.char.constructor,
      '(precondition) this character has no tutorialDone, but char.constructor IS truthy via the prototype chain');
    standOn(PP, proto);
    game.tick();
    check(PP.zone === 'firsthollow', "a flagGate naming a prototype key ('constructor') still REFUSES — the gate does not fail open");
    nook.portals.splice(nook.portals.indexOf(proto), 1);
    nook.portals.splice(at, 0, door);
  }

  // (7) THE NAMED DEPARTURE FROM ZR-2. The hatch must be ABSENT from ZONE_EDGES because it is a
  //     secret shortcut. This door is the opposite of a secret: it is the nook's ONLY edge, and
  //     minimap.nextHopTo, respawn's BFS and worldmap all read that row. It stays.
  check(JSON.stringify(ZONE_EDGES.firsthollow) === JSON.stringify(['drey']),
    `firsthollow keeps its ZONE_EDGES row — it is the nook's only edge, not a shortcut (got ${JSON.stringify(ZONE_EDGES.firsthollow)})`);
}

console.log('EW-1: every Elderwood POI is reachable on the BAKED geometry the server serves');
{
  const { checkZoneReachable, poiPoints } = await import('../shared/reachability.js');
  const { hasBakedLevel } = await import('../shared/dungeon.js');
  const EW = ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5'];
  // Per-zone floor-coverage pins (from the art branch). elderwood4 sits at 94% by design —
  // test/chests.js:141 documents its deliberate ~6% unreachable pocket — so the bar is per-zone
  // rather than one global number slack enough to hide a real regression in the other four.
  const MIN_PCT = { elderwood1: 100, elderwood2: 98, elderwood3: 100, elderwood4: 94, elderwood5: 100 };

  for (const id of EW) {
    // Load-bearing, not incidental (art branch): if a tier ever stops being baked, this gate
    // silently downgrades to the generator and re-opens the very blind spot it exists to close.
    check(hasBakedLevel(id), `${id} is BAKED — this gate must run on shipped geometry, never the generator`);
    const z = S.zones.get(id);
    check(!!z && !!z.dungeon, `${id} is a live zone built from the committed level file`);
    if (!z || !z.dungeon) continue;
    const d = z.dungeon;
    const res = checkZoneReachable(d);

    // Per-POI, so a failure names the thing that got stranded rather than just "not ok".
    const pts = poiPoints(d.pois).filter((p) => !p.exempt);
    console.log(`  ${id}: ${res.pct}% floor · ${pts.length} POI targets · ` +
      pts.map((p) => `${p.path}(${p.tx},${p.ty})`).join(' '));
    check(pts.length > 0, `${id} has POIs to pin at all (got ${pts.length})`);
    const stranded = res.failures.filter((f) => ['poi', 'boss', 'npc', 'station'].includes(f.kind));
    check(stranded.length === 0,
      `${id}: all ${pts.length} POIs reachable on foot from spawn — stranded: ` +
      (stranded.map((f) => `${f.label}@${f.tx},${f.ty}`).join(', ') || 'none'));

    const climb = res.exempt.filter((e) => e.exempt === 'climbOnly').map((e) => e.path);
    check(climb.length === 0,
      `${id} claims no climb-only POI exemptions — got: ${climb.join(', ') || 'none'}`);

    // …and the whole engine-level check, so floor coverage and the deck/ramp invariants ride
    // along on the shipped geometry too.
    check(res.ok, `${id} passes checkZoneReachable end to end (${res.pct}% floor) — ` +
      (res.failures.map((f) => `${f.kind}:${f.label} ${f.msg}`).join('; ') || 'clean'));
    check(res.pct >= MIN_PCT[id], `${id}: floor coverage ${res.pct}% >= ${MIN_PCT[id]}% (per-zone pin)`);

    // CONTENT (art branch): "the Elderwood is one tree" hangs the colossal bole on pois.trunk,
    // so every EXTERIOR tier must carry one. elderwood2 is the knothole INTERIOR — it is inside
    // the trunk, and correctly has none.
    const wantsTrunk = id !== 'elderwood2';
    const tk = d.pois && d.pois.trunk;
    check(!!tk === wantsTrunk, `${id}: ${wantsTrunk ? 'carries' : 'has no'} pois.trunk`);
    if (tk) check(Number.isFinite(tk.cx) && Number.isFinite(tk.cy) && tk.r > 0, `${id}: pois.trunk is a well-formed {cx,cy,r}`);
  }

  const ew3 = S.zones.get('elderwood3');
  check(!!(ew3 && ew3.dungeon.pois.overlook), 'elderwood3 still carries the Firstbranch Overlook platform');
  const ew5 = S.zones.get('elderwood5');
  check(!!(ew5 && ew5.dungeon.pois.beacon), 'elderwood5 still carries the beacon');
}

// ---------------------------------------------------------------------------
// EW-2 — THE GATE IS PROVEN TO FAIL (house rule: a validator that has never failed is a
// validator nobody tested). Two negative controls, both on throwaway copies — nothing here
// touches a live zone.
console.log('EW-2: the POI gate is proven to bite (negative controls)');
{
  const { checkZoneReachable, poiPoints } = await import('../shared/reachability.js');
  const { deserializeDungeon } = await import('../shared/levelformat.js');
  const levelsDir = new URL('../shared/levels/', import.meta.url);

  {
    const raw = JSON.parse(fs.readFileSync(new URL('elderwood3.json', levelsDir), 'utf8'));
    const d = deserializeDungeon(raw); // an independent copy — S.zones is untouched
    const ov = d.pois.overlook;
    const clean = checkZoneReachable(d);
    check(clean.ok, '(precondition) the untouched elderwood3 copy passes the gate');
    // Wall a radius-3 disc around it: reachedNear's fuzzy is 2 tiles, so a radius-3 moat is the
    // smallest one that genuinely strands rather than merely nudges.
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const tx = ov.tx + dx, ty = ov.ty + dy;
        if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) continue;
        d.tiles[ty * d.W + tx] = 0;
        d.bridges[ty * d.W + tx] = -1;
      }
    }
    const res = checkZoneReachable(d);
    check(!res.ok, 'walling in the Overlook FAILS the gate (it would have passed before EW-1)');
    check(res.failures.some((f) => f.label === 'overlook'),
      `the failure names the stranded POI — got: ${res.failures.map((f) => f.kind + ':' + f.label).join(', ')}`);
  }

  // (2) SYNTHETIC FIXTURE: a 16×16 room split by a solid wall, spawn west, POIs east. This is
  //     where the VOCABULARY is proven — a POI kind that exists nowhere in the game must still
  //     be pinned, which is the whole reason the enumeration is generic instead of a hand-list.
  {
    const W = 16, H = 16;
    const mk = () => {
      const tiles = new Uint8Array(W * H);
      for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) tiles[ty * W + tx] = 1;
      for (let ty = 0; ty < H; ty++) tiles[ty * W + 8] = 0; // the wall down the middle
      return {
        W, H, tiles,
        heights: new Float32Array(W * H),
        bridges: new Float32Array(W * H).fill(-1),
        rooms: [], exits: [], props: [],
        spawn: { tx: 3, ty: 8 },
        pois: {},
      };
    };

    const west = { tx: 4, ty: 8 };   // same side as spawn
    const east = { tx: 13, ty: 8 };  // across the wall, > 2 tiles from anything reachable
    // Half this fixture is walled off by construction, so its floor coverage is ~50% — the
    // point here is the POI enumeration, so the coverage rule is switched off rather than
    // allowed to mask which check actually fired.
    const gate = (d) => checkZoneReachable(d, { minFloorPct: 0 });

    const control = mk();
    control.pois = { gizmo: { ...west } };
    check(gate(control).ok, '(control) a POI on the spawn side passes');

    // A POI kind invented five seconds ago — no hand-list could know about `gizmo`.
    const stranded = mk();
    stranded.pois = { gizmo: { ...east } };
    const sres = gate(stranded);
    check(!sres.ok && sres.failures.some((f) => f.label === 'gizmo' && f.kind === 'poi'),
      'a stranded POI of a BRAND-NEW kind fails the gate (proves it is not a hand-list)');

    // Nested shapes are walked too: arrays and author-defined maps, at the paths the real
    // Elderwood uses (pois.forage[] and pois.npcs.*).
    const nested = mk();
    nested.pois = { forage: [{ ...west }, { ...east }], npcs: { oldmast: { ...east } } };
    const nres = gate(nested);
    check(nres.failures.some((f) => f.label === 'forage[1]'), 'a stranded array POI fails, named by index');
    check(nres.failures.some((f) => f.label === 'npcs.oldmast' && f.kind === 'npc'),
      'nested maps still report their historic kind (npc) so the editor/leveledit copy is unchanged');

    // Area anchors are exempt and SAID SO: pois.trunk / pois.pond centres are bark and water,
    // never a stand-here point. Silence here would be indistinguishable from a missed POI.
    const area = mk();
    area.pois = { trunk: { cx: 13, cy: 8, r: 4 }, pond: { ...east, r: 5 } };
    const ares = gate(area);
    check(ares.ok, 'an area anchor across the wall does NOT fail the gate (it is decor, not a destination)');
    check(ares.exempt.length === 2 && ares.exempt.every((e) => e.exempt === 'area'),
      `…and both exemptions are reported, never silent — got ${JSON.stringify(ares.exempt.map((e) => e.path))}`);

    // The climb-only hatch: exempts, and reports itself loudly enough for EW-1 to pin it.
    const climb = mk();
    climb.pois = { balcony1: { ...east, climbOnly: true } };
    const cres = gate(climb);
    check(cres.ok, 'an authored climbOnly POI is exempt from the strict-walker BFS');
    check(cres.exempt.some((e) => e.exempt === 'climbOnly' && e.path === 'balcony1'),
      'a climbOnly exemption is reported, so EW-1 can pin the set and nobody silences a strand');

    // And the walk is bounded — `pois` arrives verbatim from a client savezone.
    let deep = { tx: 13, ty: 8 };
    for (let i = 0; i < 40; i++) deep = { nest: deep };
    check(poiPoints(deep).length === 0, 'the POI walk is depth-bounded (savezone is a trust boundary)');
  }
}

// ---------------------------------------------------------------------------
// EW-3 — TWO GATES RECOVERED FROM art/quality-loop-1@d0dbdc2, WHERE THE WAVE-14 MERGE DEFERRED
// THEM. Both are restored as ONE self-contained block with its own scoped imports rather than
// interleaved into EW-1 above: the merge that dropped them tried the interleave and the block
// scoping scrambled, and a gate that has to be woven into a neighbour to compile is a gate that
// will be dropped again the next time this file is merged.
console.log('EW-3: exit elevations vs the floor under them, and the Stonebough spur walk');
{
  const { generateZone, hasBakedLevel, layersAt, STEP_MAX, ZONE_DEFS } = await import('../shared/dungeon.js');
  const { reachable, reachedNear, checkZoneReachable, checkSaveGate, poiPoints } = await import('../shared/reachability.js');

  // ── EVERY EXIT'S DECLARED ELEVATION MUST MATCH A LAYER THAT IS ACTUALLY THERE ────────────
  //
  // The failure mode: a portal's `elev` is authored next to the height its tile had WHEN IT WAS
  // WRITTEN, and re-baking a zone can move that height out from under it. The server gates every
  // portal on `hypot(...) < 1.6 && sameLayer(p.elev, portal.elev || 0)`, and sameLayer is |Δ| < 2
  // — so an exit whose declared elevation drifts two units from the floor under it stops firing.
  // Silently. The player walks onto the tile, the label is drawn, nothing happens, and every tier
  // above that portal is unreachable.
  //
  // NOTHING ELSE in the suite catches it, which is why it is worth its own gate rather than a
  // note:
  //   • checkZoneReachable resolves exits with reachedNear — pure 2D tile proximity, fuzzy 2. It
  //     never compares an exit's elevation to any height it reached.
  //   • test/zones.js keys exit parity on (tx, ty, to). Elevation is not part of the identity.
  //   • the POI parity walk in EW-1 walks TILES. Same blind spot.
  // Green CI, dead region. This is the same shape as the door the Drey lost for weeks — and it is
  // directly load-bearing for the spiral-space pass, which re-baked elderwood3 at a new size and
  // moved both of its doors.
  //
  // TWO THINGS THIS HAS TO GET RIGHT, and the first cut of it got both wrong:
  //
  //   • It must resolve elevation the way server/zones.js does — `e.elev !== undefined ? e.elev :
  //     topHeightAt(...)`. An exit that DOESN'T declare an elev has it derived from the geometry
  //     at build time and is correct by construction; only a DECLARED one can go stale. Reading
  //     `e.elev || 0` treats "undefined" as "declares 0" and reports two perfectly healthy doors
  //     (the Drey's ground entrance to the Roost, the Hollow Deep's way back up to the Roots —
  //     both `undefined` over a deck at 9) as dead.
  //   • It must compare against layersAt, NOT topHeightAt: a tile can carry ground AND a deck over
  //     it, and a door legitimately stands on either. The Underbough's up-exit declares 7.5 on a
  //     tile whose layers are [0, 7.5].
  console.log('  exit elevations vs the floor actually under them (BAKED):');
  {
    const stale = [];
    let checked = 0, declared = 0;
    for (const id of Object.keys(ZONE_DEFS)) {
      if (id.startsWith('depths:')) continue;
      let d;
      try { d = generateZone(id, 810502026); } catch { continue; }
      for (const ex of d.exits || []) {
        checked++;
        if (ex.elev === undefined) continue; // derived at build time — cannot drift
        declared++;
        // (a door IN a trunk's bark has no floor of its own: what counts is the floor you reach it from, inside its ring)
        let layers = layersAt(d, ex.tx, ex.ty);
        if (!layers.length) for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) layers = layers.concat(layersAt(d, ex.tx + i, ex.ty + j));
        const best = layers.length ? Math.min(...layers.map((h) => Math.abs(h - ex.elev))) : Infinity;
        if (!(best <= STEP_MAX)) {
          stale.push(`${id} -> ${ex.to} at (${ex.tx},${ex.ty}) declares elev ${ex.elev}, walkable layers [${layers.join(', ') || 'NONE — no floor at all'}]`);
        }
      }
    }
    console.log(`    ${checked} exits across every static zone · ${declared} declare an elev · ${stale.length} stale`);
    for (const s of stale) console.log(`  ✗ ${s}`);
    check(stale.length === 0, 'every exit that DECLARES an elevation declares one a walkable layer on its own tile actually has');
  }

  // ── THE STONEBOUGH SPUR ──────────────────────────────────────────────────────────────────
  // The same generic walk EW-1 runs, extended over the three tiers the ascent ends on. No
  // geometry moved in these three, so this is a STANDING GUARD rather than a proof about a
  // change: they were outside every reachability gate in the suite, which is exactly the state
  // elderwood1-5 were in when the moated-balcony bug got through, and the Crossing is load-
  // bearing in a way a plain POI is not — it is the catch deck BOTH spurs fall to, so its
  // pois.catch is the single tile the whole spur's failure state lands on.
  console.log('  Stonebough spur POI parity (BAKED geometry):');
  {
    const SPUR = ['stonebough', 'scarp', 'aerie'];
    const SPUR_MIN_PCT = { stonebough: 100, scarp: 100, aerie: 100 };
    for (const zoneId of SPUR) {
      check(hasBakedLevel(zoneId), `${zoneId}: is BAKED (this gate must run on shipped geometry)`);
      const d = generateZone(zoneId, 810502026);
      const { seenTiles } = reachable(d);
      const res = checkZoneReachable(d);
      const targets = poiPoints(d.pois).filter((p) => !p.exempt);
      const stranded = targets.filter((t) => !reachedNear(d, seenTiles, t.tx, t.ty));
      console.log(`    ${zoneId}: ${res.pct}% floor · ${targets.length} POI targets · ${stranded.length} stranded`
        + `  [${targets.map((t) => `${t.path}(${t.tx},${t.ty})`).join(' ')}]`);
      for (const s of stranded) console.log(`  ✗ ${zoneId}: POI ${s.path} at (${s.tx},${s.ty}) is UNREACHABLE on foot from spawn`);
      check(stranded.length === 0, `${zoneId}: every pois.* destination is foot-reachable from spawn`);
      check(!walkFailures(d, res.failures).length && checkSaveGate(d, { full: true }).ok, `${zoneId}: checkZoneReachable invariants hold, and the boughs are honestly climbed to`);
      // (every tile of it, the planks between terraces too: so by the moves a sqwirl has, climbing among them)
      const pct = checkSaveGate(d, { full: true }).pct;
      check(pct >= SPUR_MIN_PCT[zoneId], `${zoneId}: floor coverage ${pct}% >= ${SPUR_MIN_PCT[zoneId]}%`);
      for (const ex of d.exits || []) {
        check(reachedNear(d, seenTiles, ex.tx, ex.ty), `${zoneId}: exit -> ${ex.to} is reachable`);
      }
    }

    // THE FALLS-ROUTE INVARIANT. The Scarp and the Aerie are spurs hung off the Crossing with
    // TRUE VOID off their edges, and a fall on either is not a death — the server routes you one
    // tier back to the Crossing (ZONE_DEFS fellThrough/voidY). That makes stonebough the catch
    // deck for two zones at once. A reachability walk alone would not notice if the routing were
    // re-pointed or the catch tile lost its floor, so both are asserted directly.
    const cross = generateZone('stonebough', 810502026);
    const { seenTiles } = reachable(cross);
    for (const spur of ['scarp', 'aerie']) {
      const def = ZONE_DEFS[spur];
      check(def && def.fellThrough === 'stonebough', `${spur}: a fall routes back to the Stonebough Crossing`);
      check(def && Number.isFinite(def.voidY), `${spur}: carries a voidY, so the fall actually triggers`);
    }
    const catchPoi = cross.pois && cross.pois.catch;
    check(!!catchPoi, 'the Crossing carries pois.catch — the tile both spurs fall onto');
    if (catchPoi) {
      check(reachedNear(cross, seenTiles, catchPoi.tx, catchPoi.ty),
        `the Crossing's catch tile (${catchPoi.tx},${catchPoi.ty}) is walkable and reachable from its own spawn`);
    }
  }
}

// ---------------------------------------------------------------------------
// EW-4 — THE ASCENT LADDER. Does the climb actually go UP?
//
// Every Elderwood tier is authored in its own 0-based frame, so nothing anywhere in the repo
// could answer "how high is the top of the world tree" — and while nothing could ask it, the
// answer quietly became: the same height as the top of tier three, for the last five zones in
// a row. Five of the eight ship an EMPTY `heights` array, and the two that do not are tiers
// 1-3. A region whose entire premise is ascent lost all of its verticality at exactly the
// point its level bands peak, with a green suite the whole time, because every other gate in
// this file measures a zone against ITSELF.
//
// So this gate measures the SEQUENCE. Three things, in order of how badly they were missing:
//
//   1. THE LADDER IS DERIVED, NOT DECLARED. ZONE_DEFS.baseY says where each zone's local zero
//      sits on the tree; this re-stitches the whole chain from the BAKED geometry — door
//      elevation out, spawn elevation in, exactly the way feet do it — and fails on drift.
//      Without it the ladder is a comment: a re-bake moves every baseY above it and nothing
//      would notice, which is the same shape as the stale-exit-elevation bug EW-3 exists for.
//   2. THE PROFILE MUST NOT INVERT. Local span and absolute altitude both strictly increasing
//      across all five tiers — the defect two of the three design judges caught independently.
//      Strictly, with no tolerance: two tiers at the same span or the same altitude is the
//      shipped bug in miniature, and it is what makes the Sunthrone the crown of the region
//      rather than a plate at the height everything below it already reached.
//   3. THE SPUR MUST NEVER OUT-CLIMB THE SUMMIT. The Scarp and the Aerie are an optional wing
//      hung off Crownreach at levels ABOVE the story summit, which makes "let them be taller
//      too" the natural thing to author by accident. The summit's finality is the region's
//      currency; a side road with a better view spends it.
console.log('EW-4: the ascent ladder — the climb, measured as a sequence');
{
  const { generateZone, topHeightAt, ZONE_DEFS, ASCENT_TIERS, ASCENT_SPUR, ASCENT_SUMMIT_Y, ascentAltitude } = await import('../shared/dungeon.js');
  const { reachable } = await import('../shared/reachability.js');

  // The highest world-Y a player can actually STAND on, off the strict walker — not the
  // highest cell authored. elderwood4's 22-cell elevated island is authored at h=3 and is
  // reachable by no locomotion in the game (its entry step is 1→3 against STEP_MAX 0.75), and
  // a gate that counted it would report the profile as fixed while the player walks a plane.
  const zones = new Map();
  for (const id of [...ASCENT_TIERS, ...ASCENT_SPUR]) {
    const d = generateZone(id, 810502026);
    const { states } = reachable(d);
    let top = 0;
    for (const set of states.values()) for (const h of set) if (h > top) top = h;
    zones.set(id, { d, top, spawnY: topHeightAt(d, d.spawn.tx, d.spawn.ty) });
  }

  // (1) re-stitch the ladder. baseY(dest) = baseY(src) + exit.elev − arrival elevation, where
  // the arrival is the destination's SPAWN for every Elderwood portal (none declares a toTile,
  // so travel() leaves x/z/elev undefined and placeInZone falls back to spawnWorld).
  const LADDER_TOL = 0.75; // STEP_MAX — a drift smaller than one legal step is not a wrong world
  const derive = (chain, startId, startBase) => {
    let base = startBase;
    let prev = startId;
    for (const id of chain) {
      const src = zones.get(prev);
      const ex = (src.d.exits || []).find((e) => e.to === id);
      check(!!ex, `EW-4: ${prev} still carries a door to ${id} (the ladder is stitched at the portals)`);
      if (!ex) return;
      const elev = ex.elev !== undefined ? ex.elev : topHeightAt(src.d, ex.tx, ex.ty);
      base = base + elev - zones.get(id).spawnY;
      const declared = ZONE_DEFS[id].baseY;
      const ok = Number.isFinite(declared) && Math.abs(declared - base) <= LADDER_TOL;
      if (!ok) {
        console.log(`  ✗ ${id}: ZONE_DEFS.baseY declares ${declared}, the baked geometry stitches ${base.toFixed(2)}`
          + ` (via ${prev}'s door at elev ${elev} onto a spawn at ${zones.get(id).spawnY.toFixed(2)})`);
      }
      check(ok, `EW-4: ${id}'s declared baseY matches the ladder stitched off the baked geometry`);
      prev = id;
    }
  };
  check(ZONE_DEFS.elderwood1.baseY === 0, 'EW-4: the Roothold is the datum — its baseY is 0 by definition');
  derive(ASCENT_TIERS.slice(1), 'elderwood1', 0);
  derive(ASCENT_SPUR, 'elderwood4', ZONE_DEFS.elderwood4.baseY);

  // The table, printed every run — this is the number the whole region is about, and until
  // now it was not visible anywhere.
  console.log('  the climb, in climb order (local span → absolute world-Y at the top):');
  for (const id of ASCENT_TIERS) {
    const z = zones.get(id);
    console.log(`    ${id.padEnd(12)} baseY ${String(ZONE_DEFS[id].baseY).padStart(7)}  + span ${z.top.toFixed(2).padStart(6)}`
      + `  = ▲ ${ascentAltitude(id, z.top).toFixed(2)}`);
  }
  for (const id of ASCENT_SPUR) {
    const z = zones.get(id);
    console.log(`  ★ ${id.padEnd(12)} baseY ${String(ZONE_DEFS[id].baseY).padStart(7)}  + span ${z.top.toFixed(2).padStart(6)}`
      + `  = ▲ ${ascentAltitude(id, z.top).toFixed(2)}`);
  }

  // (2) THE PROFILE.
  let prevSpan = -1, prevTop = -1, prevId = null;
  for (const id of ASCENT_TIERS) {
    const z = zones.get(id);
    const top = ascentAltitude(id, z.top);
    if (prevId !== null) {
      check(z.top > prevSpan,
        `EW-4: ${id}'s local span (${z.top.toFixed(2)}) exceeds ${prevId}'s (${prevSpan.toFixed(2)}) — every tier is a bigger climb than the one below it`);
      check(top > prevTop,
        `EW-4: ${id} tops out at ▲ ${top.toFixed(2)}, above ${prevId}'s ▲ ${prevTop.toFixed(2)} — the climb never goes down`);
    }
    prevSpan = z.top; prevTop = top; prevId = id;
  }

  // (3) the summit is the top of the world, and ASCENT_SUMMIT_Y — the altimeter's denominator
  // — is what the geometry actually says it is.
  const summitTop = ascentAltitude('elderwood5', zones.get('elderwood5').top);
  check(Math.abs(ASCENT_SUMMIT_Y - summitTop) <= LADDER_TOL,
    `EW-4: ASCENT_SUMMIT_Y (${ASCENT_SUMMIT_Y}) is the height the Sunthrone's crown is actually baked at (${summitTop.toFixed(2)})`);
  for (const id of ASCENT_SPUR) {
    const top = ascentAltitude(id, zones.get(id).top);
    check(top <= summitTop,
      `EW-4: the spur's ${id} tops out at ▲ ${top.toFixed(2)}, at or below the Sunthrone's ▲ ${summitTop.toFixed(2)} (the summit is the crown)`);
  }

  // (4) THE ALTIMETER READS THIS LADDER AND NOT A COPY OF IT. A source contract, and worth one:
  // the readout's whole value is that the number it shows is the number the geometry has, and a
  // hardcoded summit (or a second baseY table on the client) would drift from the ladder the
  // moment a tier is re-baked — silently, and in the one HUD element whose entire job is to be
  // trusted. The arithmetic itself needs no separate test: it IS ascentAltitude, which every
  // assertion above exercises against the baked levels.
  const hud = fs.readFileSync(new URL('../public/js/hud.js', import.meta.url), 'utf8');
  check(/import \{[^}]*\bascentAltitude\b[^}]*\bASCENT_SUMMIT_Y\b[^}]*\} from '\/shared\/dungeon\.js'/.test(hud),
    'EW-4: hud.js imports ascentAltitude + ASCENT_SUMMIT_Y from the shared ladder');
  const hudCode = hud.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  check(/ascentAltitude\(store\.currentZoneId, store\.me\.y\)/.test(hudCode),
    'EW-4: …and resolves the reading from the live zone + the player\'s own elevation');
  check(!new RegExp(String(ASCENT_SUMMIT_Y).replace('.', '\\.')).test(hudCode),
    'EW-4: …with no copy of the summit height typed into the client');
}

// ---------------------------------------------------------------------------
// EW-5 — THE CATCH TILES, AND ONE REAL DROP THROUGH THE SERVER.
//
// `catchTile` is the only field in ZONE_DEFS that names a coordinate IN A DIFFERENT ZONE, which
// makes it the one field a re-bake can invalidate without touching the file it lives in. Its
// failure mode is not subtle: travel() takes the TRUSTED-ARRIVAL branch whenever both x and elev
// are defined (server/game.js placeInZone), which skips canMoveTo, the spawn fallback AND
// findLandingSpot — so a catch tile over void puts the faller down standing in nothing, the
// client's arc immediately re-converts to a fall, and one leap costs TWO tiers, two damage
// charges and two toasts. That shipped, on elderwood4, for weeks.
//
// This is the assert the plan asked for and nobody built ("catch-tile validation, making the bug
// class unauthorable rather than merely detectable"). It is table-driven over every armed zone
// rather than written for the one that broke, so a catch tile authored next year is covered the
// day it is written — and it runs on BAKED geometry, because the generator is not what ships.
//
// Directly load-bearing right now: Crownreach just went from a flat plane to a 37-unit climb, so
// the Sunthrone's catch tile moved and its catchElev went from 0 to 19. At the old value every
// faller off the summit would have been placed thirty-seven units under Crownreach's floor.
console.log('EW-5: catch tiles land on real floor, at the elevation they claim');
{
  const { generateZone, ZONE_DEFS, layersAt, STEP_MAX, tileToWorld: t2w } = await import('../shared/dungeon.js');
  const { reachable, reachedNear } = await import('../shared/reachability.js');

  for (const [id, def] of Object.entries(ZONE_DEFS)) {
    if (!def.fellThrough) continue;
    const dest = generateZone(def.fellThrough, 810502026);
    const { tx, ty } = def.catchTile || {};
    check(Number.isFinite(tx) && Number.isFinite(ty), `${id}: declares a catchTile`);
    if (!Number.isFinite(tx)) continue;
    const layers = layersAt(dest, tx, ty);
    const elev = def.catchElev || 0;
    const best = layers.length ? Math.min(...layers.map((h) => Math.abs(h - elev))) : Infinity;
    console.log(`    ${id} → ${def.fellThrough} (${tx},${ty}) catchElev ${elev} · layers [${layers.map((h) => h.toFixed(2)).join(', ') || 'NONE — VOID'}]`);
    check(layers.length > 0, `${id}: its catch tile (${tx},${ty}) in ${def.fellThrough} is real floor, not void`);
    check(best <= STEP_MAX, `${id}: catchElev ${elev} matches a layer the catch tile actually has (nearest is ${best === Infinity ? 'nothing' : best.toFixed(2)} away)`);
    // …and you must be able to walk OUT of where you land. A catch tile on a stranded island is
    // a softlock that no reachability walk of the destination would ever flag, because the
    // destination's own spawn is fine.
    const { seenTiles } = reachable(dest);
    check(reachedNear(dest, seenTiles, tx, ty, 1), `${id}: you can walk out of where you land — the catch tile is on ${def.fellThrough}'s reachable mesh`);
  }

  // THE REAL DROP. Everything above is arithmetic on the level files; this puts a player on the
  // summit, calls the server's own handleFellThrough, and looks at where the server actually
  // put them — the same path Skyreaver's talon-drop and a leap off the edge both take.
  const { p: FALLER, sock: sockF } = await spawnPlayer('Tumbler', 'tumblepass9');
  game.placeInZone(FALLER, 'elderwood5');
  check(FALLER.zone === 'elderwood5', 'EW-5: the faller stands on the Sunthrone');
  sockF.clear();
  game.handleFellThrough(FALLER, 20);
  check(FALLER.zone === 'elderwood4', 'EW-5: a fall off the Sunthrone routes ONE tier down, to Crownreach');
  const land = worldToTile(FALLER.x, FALLER.z);
  const e4 = S.zones.get('elderwood4').dungeon;
  const landLayers = layersAt(e4, land.tx, land.ty);
  const under = landLayers.length ? Math.min(...landLayers.map((h) => Math.abs(h - FALLER.elev))) : Infinity;
  console.log(`    landed at tile (${land.tx},${land.ty}) elev ${FALLER.elev} · layers there [${landLayers.map((h) => h.toFixed(2)).join(', ') || 'NONE'}]`);
  check(landLayers.length > 0, 'EW-5: …and lands on a tile that has floor');
  check(under <= STEP_MAX, 'EW-5: …standing ON that floor rather than under it (this is what re-fires the fall and costs a second tier)');
  check(FALLER.hp >= 1, 'EW-5: the tumble is non-lethal (billFall floors hp at 1)');
  check(sockF.got('toast').some((m) => /tumbled to Crownreach/.test(m.msg || '')), 'EW-5: the faller is told where they ended up');

  // …and off the SCARP, which just went from a flat zig-zag to a 42-unit switchback cliff. Its
  // catch tile did not move (the Crossing is unchanged), but the zone you fall OFF did, and a
  // fall that starts on a shelf 42 units up is the one this zone never had.
  game.placeInZone(FALLER, 'scarp');
  FALLER.hp = FALLER.maxHp;
  sockF.clear();
  game.handleFellThrough(FALLER, 20);
  check(FALLER.zone === 'stonebough', 'EW-5: a fall off the Scarp routes ONE tier down, to the Stonebough Crossing');
  const sland = worldToTile(FALLER.x, FALLER.z);
  const sb = S.zones.get('stonebough').dungeon;
  const sLayers = layersAt(sb, sland.tx, sland.ty);
  console.log(`    landed at tile (${sland.tx},${sland.ty}) elev ${FALLER.elev} · layers there [${sLayers.map((h) => h.toFixed(2)).join(', ') || 'NONE'}]`);
  check(sLayers.length > 0 && Math.min(...sLayers.map((h) => Math.abs(h - FALLER.elev))) <= STEP_MAX,
    'EW-5: …onto the Crossing\'s catch deck, standing on its floor');
}

console.log('EW-6: the sky is not on the ladder — the Climb is off the ascent entirely');
{
  const {
    ZONE_DEFS, ASCENT_TIERS, ASCENT_SPUR, ASCENT_SUMMIT_Y, ascentAltitude,
    parseClimbId, CLIMB_ENTRY_ZONE, fallTargetOf,
  } = await import('../shared/dungeon.js');

  // (1) NO climb id in ZONE_DEFS. This is the load-bearing one: EW-3, terrainholes, pondwater,
  // patrolpaths, ambient, music and flows all iterate Object.keys(ZONE_DEFS), and the moment a
  // bough joins that table every one of them starts measuring a zone that has no level file, no
  // baked geometry and no upper bound.
  const leaked = Object.keys(ZONE_DEFS).filter((z) => parseClimbId(z));
  check(leaked.length === 0, `EW-6: no climb: id has leaked into ZONE_DEFS (${leaked.join(', ') || 'none'})`);

  // (2) ascentAltitude is NULL for every bough, which is what blanks the altimeter with no change
  // to hud.js's arithmetic (public/js/hud.js hides the readout on a null reading). Sampled across
  // the bands and well past the last named one, because an endless family has no last member.
  for (const N of [1, 5, 6, 13, 21, 97, 4096]) {
    check(ascentAltitude(`climb:${N}`, 12) === null,
      `EW-6: ascentAltitude('climb:${N}', 12) is null — the sky is not measured in the tree's units`);
  }
  // …and the same for a sharded id, since that is what a player in a busy instance actually stands in.
  check(ascentAltitude('climb:7#3', 40) === null, 'EW-6: …a sharded bough id reads null too');

  // (3) the two hand-written ladder arrays are free of them, so EW-4 above iterated exactly the
  // zones it iterated before this feature existed.
  check(!ASCENT_TIERS.some((z) => parseClimbId(z)), 'EW-6: ASCENT_TIERS carries no climb: id (EW-4 runs byte-identically)');
  check(!ASCENT_SPUR.some((z) => parseClimbId(z)), 'EW-6: ASCENT_SPUR carries no climb: id');

  // (4) ASCENT_SUMMIT_Y is UNCHANGED. EW-4 already proves it equals the height the Sunthrone's
  // crown is baked at; this pins the literal, so a change to the sky can never quietly move the
  // altimeter's denominator. The summit is still the crown of the region, full stop.
  check(ASCENT_SUMMIT_Y === 126.05, `EW-6: ASCENT_SUMMIT_Y is unchanged at 126.05 (got ${ASCENT_SUMMIT_Y})`);

  // …and the fiction is enforced at the one place it touches the ladder: the way back out of bough
  // 1 is the Sunthrone, DOWNWARD, and no bough's fall edge ever routes to a bough at or above it.
  // The anti-shortcut invariant test/flows.js:3425 guards ("no fall edge routes UP into the gated
  // summit") reads ZONE_DEFS only, so it cannot see this family either; the sky's falls are
  // asserted downward here and exhaustively in test/climb.js.
  check(fallTargetOf('climb:1')?.to === CLIMB_ENTRY_ZONE && CLIMB_ENTRY_ZONE === 'elderwood5',
    'EW-6: a fall from bough 1 routes DOWN, out to the Sunthrone it was entered from');
  let upward = 0;
  for (let N = 1; N <= 40; N++) {
    const c = parseClimbId(fallTargetOf(`climb:${N}`).to);
    if (c && c.bough >= N) upward++;
  }
  check(upward === 0, 'EW-6: no bough falls UP (the destination is computed server-side from the id; no field names an UP target)');
}

console.log(`\nTRAVEL GATES: ${passed} passed / ${failed} failed`);
process.exit(failed ? 1 : 0);
