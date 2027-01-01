// X-6b regression: making the target lock authoritative for RANGED attacks ({t:'attack'}.tid).
//
// WHAT X-6 LEFT OPEN. X-6 gave the client a real lock and made it stick — but {t:'attack'}
// carried only an `aim`, a BEARING. A bearing is enough for melee: the server sweeps an arc at
// the aimed rot, so facing decides who is in it (test/targetlock.mjs part 2 proves exactly
// that). It is NOT enough for a ranged weapon, because game.js's ranged branch then picks the
// NEAREST enemy inside that cone. Lock the Broodmother, walk a spiderling into the line, and
// every arrow you aimed at her lands in the spiderling. The lock was authoritative for the
// swing and decorative for the bow.
//
// WHAT X-6b ADDS, and the ONE rule that makes it safe: an OPTIONAL `tid`. The client says WHICH
// of the legal targets — never WHETHER something is legal. The server re-runs the same
// range / cone / layer / line-of-sight tests it already ran (one shared `shootable` predicate,
// see server/game.js) against the named id, and ANY failure falls back to today's
// nearest-in-cone pick. So a forged tid — a dead, distant, out-of-cone, burrowed, wrong-zone or
// invented enemy — buys the cheater precisely nothing over the aim alone, and never turns the
// shot into a silent no-op either.
//
// Four parts:
//   1. THE PROVEN FAIL — the old-shape message (no tid) with a nearer enemy IN LINE with the
//      locked one: the near rat bleeds and the locked one is untouched. Then the same geometry,
//      the same aim, the same handleAttack, with `tid` → the locked rat takes it. Only the wire
//      field differs, so the contrast IS the feature.
//   2. THE ANTI-CHEAT — every way a tid can be a lie, each asserted to land on the identical
//      outcome as sending no tid at all.
//   3. OLD SHAPE PRESERVED — the tid-absent branch of the server, in every form a stale or
//      hostile client can produce it (missing, undefined, NaN, 0, negative, non-numeric).
//   4. LANES — melee and the boomerang sweep are untouched, and the client only ever attaches a
//      tid while a lock is actually held.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const eq = (got, want, msg) => ok(got === want, `${msg}${got === want ? '' : ` (got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`}`);

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-rangedtid-'));
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const { heightAtWorld, hasLineOfSight } = await import('../shared/dungeon.js');
const game = await import('../server/game.js');
const { recompute } = await import('../server/loot.js');
const { makeEnemy } = await import('../server/enemies.js');
const { BASES } = await import('../shared/items.js');

persistence.load();
buildZones(24680);

const bearing = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);

// ---------------------------------------------------------------------------
// Fixture: a squirrel with a Twig Bow (ranged, range 11) standing in the meadow, and a
// direction with clear floor + line of sight at every distance the tests need.
// ---------------------------------------------------------------------------
const auth = await persistence.authenticate('BowlineBarb', 'ranged-tid-pw-99', { fur: 2 });
ok(auth.ok, 'test player created');
const p = game.makeRuntimePlayer(auth.char);
S.players.set(p.id, p);
S.sockets.set(p.id, { OPEN: 1, readyState: 1, send() {}, close() {} });
game.joinWorld(p);
game.placeInZone(p, 'meadow');
const zone = S.zones.get('meadow');
const d = zone.dungeon;

p.char.equip.weapon = { b: 'twigBow', r: 0, s: 1 };
recompute(p);
const WRANGE = BASES.twigBow.range;
ok(BASES.twigBow.ranged === true && WRANGE === 11, `equipped a Twig Bow — a RANGED weapon (range ${WRANGE}), so handleAttack takes the branch under test`);

// NEAR and LOCKED sit on the SAME bearing: that is the whole point. Aim cannot separate them,
// so the shot's owner is decided purely by "nearest in cone" vs "the id the client named".
const D_NEAR = 2.0, D_LOCK = 5.0, D_BACK = 3.0, D_OVER = WRANGE + 2;
const slot = (a, dist, back = false) => {
  const s = back ? -1 : 1;
  return { x: p.x + Math.sin(a) * dist * s, z: p.z + Math.cos(a) * dist * s };
};
const clear = (s) => heightAtWorld(d, s.x, s.z) === p.elev && hasLineOfSight(d, p.x, p.z, s.x, s.z);
let dir = null;
for (let i = 0; i < 128 && dir === null; i++) {
  const a = (i / 128) * Math.PI * 2;
  const near = slot(a, D_NEAR), lock = slot(a, D_LOCK), back = slot(a, D_BACK, true), over = slot(a, D_OVER);
  if (clear(near) && clear(lock) && clear(back) && clear(over)) dir = { a, near, lock, back, over };
}
ok(!!dir, 'found a bearing with clear floor and line of sight at every test distance (near, locked, behind, and past the weapon range)');
if (!dir) { console.log('\nRANGED TID FAIL (no usable geometry)'); process.exit(1); }

// Sanity: the geometry really is the trap this feature exists for.
{
  ok(D_NEAR < D_LOCK, `the enemy we are NOT locked to is genuinely nearer (${D_NEAR} < ${D_LOCK}) — without that this proves nothing`);
  ok(D_LOCK <= WRANGE, 'and the locked one is inside the bow\'s range, so range alone decides nothing');
  ok(D_OVER > WRANGE, 'the "distant" decoy is genuinely outside the bow\'s range');
}

const LIVE = [];
const spawn = (where, tag) => {
  const e = makeEnemy('rat', where.x, where.z, 'meadow');
  e.hp = e.maxHp = 99999;
  e.tag = tag;
  zone.enemies.push(e);
  LIVE.push(e);
  return e;
};
// Every scenario gets a FRESH pair so an earlier hit can never colour a later assertion.
const clearField = () => { for (const e of LIVE) e.dead = true; LIVE.length = 0; };
const shoot = (aim, tid) => { p.lastAttackAt = 0; game.handleAttack(p, aim, tid); };

// ---------------------------------------------------------------------------
// PART 1 — the proven fail, and the fix.
// ---------------------------------------------------------------------------
console.log('\nX-6b part 1: a locked target takes the SHOT even with a nearer enemy in line (real server ranged path)\n');

// --- the old wire shape: aim only. This is the bug. ---------------------------------
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  shoot(bearing(p, locked));                       // aimed dead at the locked rat
  ok(near.hp < hpNear0, `PROVEN FAIL: aim alone — the arrow was aimed at the LOCKED rat and the NEARER one bled instead (${hpNear0} → ${near.hp})`);
  ok(locked.hp === hpLocked0, 'PROVEN FAIL: ...and the rat you actually chose took nothing. The lock steered the FACING, and for a bow the facing is not the target');
}

// --- the new wire shape: aim + tid. Same geometry, same aim, one extra field. --------
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  shoot(bearing(p, locked), locked.id);
  ok(locked.hp < hpLocked0, `FIXED: with {t:'attack', aim, tid} the LOCKED rat takes the shot (${hpLocked0} → ${locked.hp}) — through the real game.handleAttack, with a nearer rat standing in the line the whole time`);
  ok(near.hp === hpNear0, '...and the nearer rat is untouched. Same zone, same two rats, same aim — only the tid differs, so the contrast IS the feature');
}

// --- naming the nearest is legal too (a lock on the near one is not a special case) --
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  shoot(bearing(p, locked), near.id);
  ok(near.hp < hpNear0, 'a tid naming the NEAREST enemy is honoured like any other legal target (the field selects, it does not privilege the far one)');
  ok(locked.hp === hpLocked0, '...and the far one is left alone');
}

// ---------------------------------------------------------------------------
// PART 2 — the anti-cheat. `tid` may only choose AMONG legal targets.
//
// Every case below is the same assertion in a different costume: the forged id is ignored
// and the shot lands exactly where the AIM ALONE would have put it — on the near rat. A
// tid that could reach further, through a wall, around a corner, into another zone or onto
// a corpse would be a strictly better attack than the game allows, i.e. a cheat.
// ---------------------------------------------------------------------------
console.log('\nX-6b part 2: a forged tid gains nothing over the aim alone\n');

const forgedFallsBack = (label, makeDecoy, forge) => {
  clearField();
  const near = spawn(dir.near, 'near');
  const decoy = makeDecoy();
  const hpNear0 = near.hp;
  const hpDecoy0 = decoy ? decoy.hp : 0;
  shoot(bearing(p, dir.lock), forge ? forge(decoy) : decoy.id);
  if (decoy) ok(decoy.hp === hpDecoy0, `${label}: the forged target takes NOTHING`);
  ok(near.hp < hpNear0, `${label}: ...and the shot still falls back to nearest-in-cone (${hpNear0} → ${near.hp}) — a rejected tid is never a silent no-op, the arrow still leaves the bow`);
};

forgedFallsBack('OUT OF RANGE', () => spawn(dir.over, 'over'));
forgedFallsBack('DEAD', () => { const e = spawn(dir.lock, 'dead'); e.dead = true; return e; });
forgedFallsBack('BURROWED', () => { const e = spawn(dir.lock, 'burrowed'); e.burrowed = true; return e; });
forgedFallsBack('BEHIND YOU (outside the aimed cone)', () => spawn(dir.back, 'back'));

// Wrong zone: a real, live, in-range-shaped enemy — that simply is not in YOUR zone's list.
// The server searches `zone.enemies`, so the zone/instance test is structural rather than a
// separate `if`: an id from anywhere else is not found at all.
{
  const otherId = [...S.zones.keys()].find((z) => z !== 'meadow');
  ok(!!otherId, 'the world has a second zone to forge an id from');
  const other = S.zones.get(otherId);
  clearField();
  const near = spawn(dir.near, 'near');
  // Placed at the LOCKED slot's world coordinates — same numbers, different zone. Only the
  // zone membership can reject it, which is exactly what is under test.
  const alien = makeEnemy('rat', dir.lock.x, dir.lock.z, otherId);
  alien.hp = alien.maxHp = 99999;
  other.enemies.push(alien);
  const hpNear0 = near.hp, hpAlien0 = alien.hp;
  shoot(bearing(p, dir.lock), alien.id);
  ok(alien.hp === hpAlien0, `WRONG ZONE: an enemy in '${otherId}' at the very same world coordinates takes nothing — you cannot shoot across a zone by naming an id`);
  ok(near.hp < hpNear0, 'WRONG ZONE: ...and the shot falls back to nearest-in-cone at home');
  alien.dead = true;
}

// THROUGH A WALL. The other four rejections above are pure arithmetic; line of sight needs real
// terrain, so go and find some: a spot in the meadow with a clear rat at hand and a wall between
// the shooter and a second rat further along the SAME bearing (same cone, inside the same range,
// on the same layer — so line of sight is the only thing that can reject it).
{
  const sameLayerish = (h, ph) => Math.abs((h || 0) - (ph || 0)) < 2;
  let wall = null;
  for (let ox = -20; ox <= 20 && !wall; ox += 2) for (let oz = -20; oz <= 20 && !wall; oz += 2) {
    const px = p.x + ox, pz = p.z + oz;
    const ph = heightAtWorld(d, px, pz);
    if (ph === null) continue;
    for (let i = 0; i < 64 && !wall; i++) {
      const a = (i / 64) * Math.PI * 2;
      const nx = px + Math.sin(a) * D_NEAR, nz = pz + Math.cos(a) * D_NEAR;
      if (!hasLineOfSight(d, px, pz, nx, nz) || !sameLayerish(heightAtWorld(d, nx, nz), ph)) continue;
      for (let r = D_NEAR + 1; r <= WRANGE - 0.5; r += 0.25) {
        const bx = px + Math.sin(a) * r, bz = pz + Math.cos(a) * r;
        if (hasLineOfSight(d, px, pz, bx, bz)) continue;
        if (!sameLayerish(heightAtWorld(d, bx, bz), ph)) continue;
        wall = { px, pz, ph, a, near: { x: nx, z: nz }, behind: { x: bx, z: bz }, r };
        break;
      }
    }
  }
  ok(!!wall, 'found a wall in the meadow with clear ground in front of it and a spot behind it, both inside the bow\'s range on the same layer');
  if (wall) {
    const home = { x: p.x, z: p.z, elev: p.elev };
    p.x = wall.px; p.z = wall.pz; p.elev = wall.ph;
    clearField();
    const near = spawn(wall.near, 'near');
    const hidden = spawn(wall.behind, 'hidden');
    const hpNear0 = near.hp, hpHidden0 = hidden.hp;
    shoot(wall.a, hidden.id);
    ok(hidden.hp === hpHidden0, `THROUGH A WALL: a forged tid for a rat ${wall.r.toFixed(2)} units away behind cover takes nothing — naming a target does not shoot through geometry`);
    ok(near.hp < hpNear0, 'THROUGH A WALL: ...and the arrow still goes to the rat you can actually see');
    clearField();
    p.x = home.x; p.z = home.z; p.elev = home.elev;
  }
}

// ANOTHER DECK. sameLayer compares p.elev against the enemy's ground height, so put the shooter
// up a level: every rat on the floor below is off-layer, and naming one must not fetch it up.
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  const home = p.elev;
  p.elev = home + 6; // a deck well past sameLayer's 2-unit tolerance
  shoot(bearing(p, dir.lock), locked.id);
  p.elev = home;
  ok(locked.hp === hpLocked0 && near.hp === hpNear0,
    'ANOTHER DECK: with the shooter a level up, a forged tid for a rat on the floor below hits nothing — and neither does the fallback, because the layer rule excludes them ALL. A tid cannot pull a target through a floor');
  // ...and the very same shot lands the moment the shooter is back on their level, so the
  // assertion above is the layer rule and not a broken fixture.
  shoot(bearing(p, dir.lock), locked.id);
  ok(locked.hp < hpLocked0, 'ANOTHER DECK: back on the same floor, that identical shot lands — the rejection above was the layer rule, not a dead fixture');
}

// Invented, impossible and hostile ids — nothing to point at, so nothing changes.
{
  const junk = [999999, -5, 0, 0.5, NaN, Infinity, -Infinity, Number('nope'), Number('4e9')];
  for (const tid of junk) {
    clearField();
    const near = spawn(dir.near, 'near');
    const locked = spawn(dir.lock, 'locked');
    const hpNear0 = near.hp, hpLocked0 = locked.hp;
    shoot(bearing(p, dir.lock), tid);
    ok(near.hp < hpNear0 && locked.hp === hpLocked0, `a tid of ${String(tid)} is ignored and the shot behaves exactly like no tid at all`);
  }
}

// The strongest form of the claim: byte-for-byte, a forged tid and no tid pick the SAME victim.
{
  const victimOf = (tid) => {
    clearField();
    const near = spawn(dir.near, 'near');
    const locked = spawn(dir.lock, 'locked');
    const over = spawn(dir.over, 'over');
    const back = spawn(dir.back, 'back');
    const before = LIVE.map((e) => e.hp);
    shoot(bearing(p, dir.lock), tid);
    return LIVE.filter((e, i) => e.hp < before[i]).map((e) => e.tag).join(',');
  };
  const baseline = victimOf(undefined);
  eq(baseline, 'near', 'with no tid, the aim alone hits the nearest enemy in the cone (the pre-X-6b behaviour, restated)');
  for (const [name, tid] of [['out of range', 'over'], ['behind you', 'back']]) {
    clearField();
    const near = spawn(dir.near, 'near');
    const decoy = spawn(tid === 'over' ? dir.over : dir.back, tid);
    const before = [near.hp, decoy.hp];
    shoot(bearing(p, dir.lock), decoy.id);
    eq([near, decoy].filter((e, i) => e.hp < before[i]).map((e) => e.tag).join(','), 'near',
      `forging a tid for an enemy ${name} produces the IDENTICAL victim to sending no tid — the cheat is worth literally nothing`);
  }
}

// ---------------------------------------------------------------------------
// PART 3 — the old shape, untouched. Both branches of the new server code are exercised.
// ---------------------------------------------------------------------------
console.log('\nX-6b part 3: an old client (no tid) is unchanged\n');
{
  // Every way `tid` can arrive absent once index.js has run Number() over it.
  for (const [label, tid] of [['omitted entirely', undefined], ['undefined', undefined], ['NaN (Number(undefined))', Number(undefined)], ['Number(null) → 0', Number(null)]]) {
    clearField();
    const near = spawn(dir.near, 'near');
    const locked = spawn(dir.lock, 'locked');
    const hpNear0 = near.hp, hpLocked0 = locked.hp;
    shoot(bearing(p, dir.lock), tid);
    ok(near.hp < hpNear0 && locked.hp === hpLocked0, `tid ${label}: the nearest-in-cone pick, exactly as before X-6b`);
  }
  // ...and the fallback still respects every rule it always did: nothing out of range,
  // nothing behind you, nothing dead.
  clearField();
  const back = spawn(dir.back, 'back');
  const over = spawn(dir.over, 'over');
  const hpBack0 = back.hp, hpOver0 = over.hp;
  shoot(bearing(p, dir.lock));
  ok(back.hp === hpBack0 && over.hp === hpOver0, 'with only an out-of-cone and an out-of-range enemy up, the tid-less shot hits nobody — the fallback was not loosened while it was being refactored');
}

// ---------------------------------------------------------------------------
// PART 4 — the lanes. Melee and the boomerang sweep never read tid, and the client only
// attaches one while a lock is held.
// ---------------------------------------------------------------------------
console.log('\nX-6b part 4: lanes — melee, the sweep, and the client send\n');
{
  // MELEE: X-6 already made the lock authoritative here via the aim, and the arc hits
  // EVERYTHING in it. A tid must not narrow that to one enemy.
  p.char.equip.weapon = null;
  recompute(p);
  clearField();
  const a = spawn({ x: p.x + Math.sin(dir.a) * 1.2, z: p.z + Math.cos(dir.a) * 1.2 }, 'a');
  const b = spawn({ x: p.x + Math.sin(dir.a) * 2.4, z: p.z + Math.cos(dir.a) * 2.4 }, 'b');
  const ha = a.hp, hb = b.hp;
  shoot(bearing(p, dir.lock), a.id);
  ok(a.hp < ha && b.hp < hb, 'MELEE is untouched: a tid does not narrow the arc sweep to one enemy — both rats in the arc still bleed (X-6 owns melee, via the aim)');

  // BOOMERANG (aoe): returns before the ranged branch is ever reached.
  p.char.equip.weapon = { b: 'boomerang', r: 0, s: 1 };
  recompute(p);
  clearField();
  const c = spawn({ x: p.x + Math.sin(dir.a) * 1.2, z: p.z + Math.cos(dir.a) * 1.2 }, 'c');
  const e2 = spawn({ x: p.x + Math.sin(dir.a) * 3.0, z: p.z + Math.cos(dir.a) * 3.0 }, 'e2');
  const hc = c.hp, he = e2.hp;
  shoot(bearing(p, dir.lock), c.id);
  ok(c.hp < hc && e2.hp < he, 'the BOOMERANG sweep is untouched too: it is an aoe weapon, its branch returns before the ranged branch, and a tid changes nothing about who the arc catches');
  clearField();
}

// Source-level guards. The runtime tests above pin every rejection individually; what is pinned
// here is the structural fact that keeps them pinned — the tid path and the fallback sweep share
// ONE predicate, so no future check can be added to one and quietly skipped by the other.
//
// X-6c NOTE: these guards used to read the predicate out of handleAttack's ranged branch, where
// X-6b defined it. It now lives in the module-level `pickRangedTarget`, because handleAbility's
// acorn throw had a hand-copy of the same five checks and the same bug, and giving it a second
// look-alike predicate would have re-opened exactly the drift these guards exist to prevent. Every
// assertion below is the same assertion, re-pointed at where the one predicate now lives, plus one
// new one: that handleAttack's ranged branch reaches it through that shared function and not by
// some private route of its own. test/abilitytid.mjs pins the other caller.
{
  const gameSrc = fs.readFileSync(new URL('../server/game.js', import.meta.url), 'utf8');
  const shared = gameSrc.slice(gameSrc.indexOf('function pickRangedTarget('), gameSrc.indexOf('export function handleAttack('));
  ok(shared.length > 400, 'located the shared ranged target pick (pickRangedTarget)');
  ok(/const shootable = \(e\) => \{/.test(shared), 'it defines a single `shootable` legality predicate');
  for (const [check, why] of [
    [/e\.dead \|\| e\.burrowed/, 'dead/burrowed'],
    [/d <= range/, 'weapon range'],
    [/ATTACK_ARC_DOT/, 'the aimed cone'],
    [/sameLayer\(p\.elev, mobHeightAt/, 'the floor/layer rule'],
    [/hasLineOfSight\(zone\.dungeon/, 'line of sight'],
  ]) {
    const body = shared.slice(shared.indexOf('const shootable'), shared.indexOf('let target = null;'));
    ok(check.test(body), `...and it contains the ${why} check, so a named target is held to it exactly like the sweep is`);
  }
  ok(/if \(shootable\(named\)\) target = named;/.test(shared), 'the client-named target is honoured ONLY through that predicate — the client picks WHICH legal target, never WHETHER one is legal');
  ok(/zone\.enemies\.find\(\(e\) => e\.id === tid\)/.test(shared), 'and it is looked up in the PLAYER\'S OWN zone list, which is what makes a cross-zone id unfindable rather than merely rejected');
  ok(/if \(!target\) \{[\s\S]{0,400}bestD/.test(shared), 'a failed tid falls THROUGH to the nearest-in-cone sweep rather than cancelling the shot');
  ok(/export function handleAttack\(p, aim, tid\)/.test(gameSrc), 'handleAttack takes tid as an optional third argument (absent → undefined → the old path)');

  const ranged = gameSrc.slice(gameSrc.indexOf('if (wbase?.ranged) {'), gameSrc.indexOf('// WP-5B (#37) bite-combo'));
  ok(ranged.length > 200, 'located the ranged branch of handleAttack');
  ok(/const target = pickRangedTarget\(p, zone, fx, fz, range, tid\);/.test(ranged),
    'and the ranged WEAPON branch gets its target from that one shared function — it has no private predicate that could drift from the acorn throw\'s');
  ok(!/const shootable = /.test(ranged), '...and no second copy of the predicate was left behind inside handleAttack');

  const idxSrc = fs.readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
  ok(/case 'attack': game\.handleAttack\(p, Number\(msg\.aim\), Number\(msg\.tid\)\); break;/.test(idxSrc),
    "index.js forwards msg.tid through Number() — an absent field becomes NaN, which handleAttack reads as 'no tid' (the same stale-client degrade jump's `charge` uses)");

  const mainSrc = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const swing = mainSrc.slice(mainSrc.indexOf('if (attackQueued) {'), mainSrc.indexOf('if (abilityQueued) {'));
  ok(/const atk = \{ t: 'attack', aim \};/.test(swing), 'the client builds the attack message with aim as before...');
  ok(/if \(lock\.id && swingTarget\?\.data\?\.id === lock\.id\) atk\.tid = lock\.id;/.test(swing),
    '...and attaches tid ONLY when a lock is held AND the lock is what chose the aim — so an unlocked swing, and a lock whose enemy the client has already lost, both send the byte-identical old message');
  ok(!/atk\.tid = /.test(swing.replace(/if \(lock\.id && swingTarget\?\.data\?\.id === lock\.id\) atk\.tid = lock\.id;/, '')),
    'there is exactly one place that sets tid — no second, ungated path onto the wire');

  // shared/proto.js is the integrator's lane this wave: X-6b must not bump it.
  const protoSrc = fs.readFileSync(new URL('../shared/proto.js', import.meta.url), 'utf8');
  ok(!/tid/.test(protoSrc) || /attack/.test(protoSrc), 'proto.js is left to the integrator (X-6b rides the wave\'s existing PROTO bump rather than adding one of its own)');
}

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

console.log(failed ? `\nRANGED TID FAIL (${failed})` : '\nRANGED TID PASS');
process.exit(failed ? 1 : 0);
