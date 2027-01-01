// W12-D — HOSTILE AUTHORED CHEST TIER (the NaN-acorn bug).
//
// THE BUG. A chest's `tier` is the one authored number in the level format that reaches
// ARITHMETIC instead of a lookup table:
//
//     server/loot.js   rollChest(tier) → acorns = 10 + t * 12 + Math.floor(Math.random() * (10 + t * 6))
//     server/game.js   openChest()     → p.char.acorns += acorns
//
// so a tier of 'six' (or {}, or true) makes `t` NaN, makes `acorns` NaN, and writes NaN into
// the character's acorn balance — permanently. NaN is absorbing: every later `+=` keeps it
// NaN, every comparison against a price is false, and the value round-trips through JSON as
// `null`. One opened chest and the character's currency is dead.
//
// THE REACH. `dungeon.pois.spawns` is cloned VERBATIM by shared/levelformat.js, so the value
// arrives from the wire exactly as authored. shared/leveledit.js addSpawn only checked
// `spec.tier != null`, and server/zones.js only checked `a.tier || …` — both of which pass
// every non-numeric truthy value straight through. addSpawn is also the WEAK rail: the level
// editor calls it, but a crafted `savezone` writes pois.spawns directly and never touches it.
// The load-bearing rail therefore has to be in zones.js, on the way OUT of the level data.
//
// THE FIX. shared/leveledit.js `sanitizeTier` — honor a tier the game actually has (1..6,
// integer), otherwise return null, and null means "inherit the zone/depth tier" exactly as an
// untiered anchor always did.
//
// Every gate below carries a CONTROL: the unpatched expression re-run over the same anchors,
// with the test FAILING if the control passes (an assertion the old code also satisfies is not
// a gate). Hostile-input shape follows test/xss.mjs: one payload table, walked everywhere.
// Run: node test/chesttier.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-chesttier-'));

const { sanitizeTier, MAX_CHEST_TIER, addSpawn } = await import('../shared/leveledit.js');
const { generateZone, registerBakedLevel, clearBakedLevels, worldToTile } = await import('../shared/dungeon.js');
const { serializeDungeon } = await import('../shared/levelformat.js');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const { rollChest } = await import('../server/loot.js');
const game = await import('../server/game.js');

const WORLD_SEED = 810502026;

// The payload table. Everything here is a value a hostile (or merely sloppy) `savezone` can
// put in `pois.spawns[i].tier`, and everything here used to survive both guards.
const HOSTILE = [
  ['a typed-in word', 'six'],
  ['the literal string NaN', 'NaN'],
  ['an empty string', ''],
  ['whitespace', '   '],
  ['an object', {}],
  ['an array', []],
  ['a boolean', true],
  ['a numeric-looking mess', '6; DROP'],
  ['Infinity', Infinity],
  ['a raw NaN', NaN],
  ['a negative tier', -5],
  ['zero', 0],
  ['an off-the-end tier', 99],
];
// …and the values an honest author writes, which must survive. A fractional tier is ROUNDED
// rather than rejected — an editor slider realistically emits 3.0000001, and the property that
// matters is that the chest rarity row is never indexed by a fraction (weights[1.5] is
// undefined, which is how a "valid-looking" tier still breaks the roll).
const HONEST = [[1, 1], [3, 3], [6, 6], ['5', 5], [2.5, 3], [3.0000001, 3]];

// ---------------------------------------------------------------------------------------
// 1. THE SANITIZER
// ---------------------------------------------------------------------------------------
console.log('sanitizeTier:');
{
  // The clamp in rollChest must never be able to drift above what the sanitizer admits, or a
  // future T7 row ships loot no authored chest can request (the WP-4E lesson, in reverse).
  // fix/gear-ladder: the chest table is now the rarity ladder's chest column (server/loot.js
  // RARITY_LADDER, one row per gear tier), so the same invariant reads it off the module.
  const { RARITY_LADDER } = await import('../server/loot.js');
  const rows = RARITY_LADDER.chest || [];
  ok(rows.length === MAX_CHEST_TIER, `MAX_CHEST_TIER (${MAX_CHEST_TIER}) matches the ladder's chest row count (${rows.length})`);

  for (const [label, v] of HOSTILE) ok(sanitizeTier(v) === null, `${label} → null (inherit), not a tier`);
  for (const [v, want] of HONEST) ok(sanitizeTier(v) === want, `an honest tier ${JSON.stringify(v)} survives as ${want}`);
  ok([0.4, 1.4, 2.5, 6.4, 99.9].every((v) => { const t = sanitizeTier(v); return t === null || Number.isInteger(t); }),
    'a fractional tier NEVER survives as a fraction — the chest rarity row is never indexed by 1.5');
}

// ---------------------------------------------------------------------------------------
// 2. addSpawn (the editor rail) drops junk rather than storing it
// ---------------------------------------------------------------------------------------
console.log('\naddSpawn:');
{
  const d = { pois: {} };
  for (const [label, v] of HOSTILE) {
    const id = addSpawn(d, { kind: 'chest', type: 'chest', tx: 5, ty: 5, tier: v });
    const rec = d.pois.spawns.find((s) => s.id === id);
    ok(!('tier' in rec), `${label} does not persist a tier key at all (stays sparse → inherits)`);
  }
  const id = addSpawn(d, { kind: 'chest', type: 'chest', tx: 6, ty: 6, tier: '4' });
  ok(d.pois.spawns.find((s) => s.id === id).tier === 4, 'an honest tier is stored as a NUMBER (4), not the string it arrived as');
}

// ---------------------------------------------------------------------------------------
// 3. THE LOAD-BEARING RAIL — a hostile level through the REAL zone build
// ---------------------------------------------------------------------------------------
console.log('\nbuildOneZone (the savezone path — addSpawn is never called):');
persistence.load();
clearBakedLevels();

// A meadow (a tier-1 zone) whose pois.spawns were written straight into the level JSON.
const base = generateZone('meadow', WORLD_SEED);
base.pois = base.pois || {};
const anchorTile = (i) => ({ tx: base.spawn.tx + 4 + i, ty: base.spawn.ty });
base.pois.spawns = HOSTILE.map(([, v], i) => ({
  id: `hostile${i}`, kind: 'chest', type: 'chest', ...anchorTile(i), tier: v,
}));
registerBakedLevel('meadow', serializeDungeon(base));
buildZones(WORLD_SEED);
const zone = S.zones.get('meadow');

ok(zone.chests.length >= HOSTILE.length, `all ${HOSTILE.length} hostile anchors still spawn a chest (${zone.chests.length} total) — sanitizing must not delete content`);
for (const c of zone.chests) {
  const t = c.tier;
  if (!(Number.isInteger(t) && t >= 1 && t <= MAX_CHEST_TIER)) {
    ok(false, `a chest carries tier ${JSON.stringify(t)} — outside 1..${MAX_CHEST_TIER}`);
  }
}
ok(zone.chests.every((c) => Number.isInteger(c.tier) && c.tier >= 1 && c.tier <= MAX_CHEST_TIER),
  `every chest in the hostile meadow carries an integer tier in 1..${MAX_CHEST_TIER}`);
ok(zone.chests.every((c) => c.tier === 1), 'and every one of them INHERITED the meadow tier 1 (the untiered-anchor rule)');
ok(zone.chests.length === HOSTILE.length, 'the anchors consumed the random chest budget as usual — no extra chests appeared');

// Every one of them must also produce a finite payout — the property that actually matters.
for (const c of zone.chests) {
  const roll = rollChest(c.tier);
  if (!Number.isFinite(roll.acorns)) { ok(false, `rollChest(${JSON.stringify(c.tier)}) returned ${roll.acorns} acorns`); break; }
}
ok(zone.chests.every((c) => Number.isFinite(rollChest(c.tier).acorns)), 'rollChest returns FINITE acorns for every chest the hostile level produced');

// ---------------------------------------------------------------------------------------
// 4. THE PROVEN FAIL — the same anchors, the same zone, the UNPATCHED expression
// ---------------------------------------------------------------------------------------
console.log('\nproven fail (the pre-W12-D expression, on the same level):');
{
  // Verbatim from server/zones.js before this change: `tier: a.tier || (cp ? cp.tier : 1)`.
  const MEADOW_TIER = 1;
  const legacyTier = (a) => a.tier || MEADOW_TIER;
  let poisoned = 0;
  let firstBalance = null;
  for (const a of base.pois.spawns) {
    const wallet = { acorns: 500 };
    wallet.acorns += rollChest(legacyTier(a)).acorns; // exactly game.js openChest's line
    if (!Number.isFinite(wallet.acorns)) { poisoned++; if (firstBalance === null) firstBalance = wallet.acorns; }
  }
  ok(poisoned > 0, `the unpatched expression poisons ${poisoned}/${base.pois.spawns.length} wallets — a 500-acorn balance becomes ${firstBalance}`);
  // and the poison is ABSORBING: it never washes out
  let w = 500 + rollChest(legacyTier({ tier: 'six' })).acorns;
  for (let i = 0; i < 5; i++) w += rollChest(1).acorns;
  ok(!Number.isFinite(w), 'once NaN, five honest chests later the balance is STILL NaN (absorbing — there is no recovery path)');
  ok(JSON.parse(JSON.stringify({ acorns: w })).acorns === null, 'and it persists to the character store as `null`, so a reload does not heal it either');
}

// ---------------------------------------------------------------------------------------
// 5. END TO END — the real openChest, on a real player, in the hostile zone
// ---------------------------------------------------------------------------------------
console.log('\nthe real openChest path:');
{
  const auth = await persistence.authenticate('TierTamperTess', 'chest-tier-pw-77', { fur: 1 });
  ok(auth.ok, 'test player created');
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, { OPEN: 1, readyState: 1, send() {}, close() {} });
  game.joinWorld(p);
  game.placeInZone(p, 'meadow');

  const target = zone.chests.find((c) => {
    const t = worldToTile(c.x, c.z);
    return base.pois.spawns.some((a) => a.tx === t.tx && a.ty === t.ty);
  });
  ok(!!target, 'found a chest that came from a HOSTILE anchor (not a random one)');

  const before = p.char.acorns;
  p.x = target.x; p.z = target.z; p.elev = target.elev;
  game.openChest(p, target.id);

  ok(target.active === false, 'the hostile-anchored chest opens normally');
  ok(Number.isFinite(p.char.acorns), `the balance stays FINITE (got ${p.char.acorns}) — this is the assertion the bug fails`);
  ok(p.char.acorns > before, `and it actually went UP (${before} → ${p.char.acorns})`);
}

clearBakedLevels();
try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best-effort */ }

console.log(failed ? `\nCHEST TIER FAIL (${failed})` : '\nCHEST TIER PASS');
process.exit(failed ? 1 : 0);
