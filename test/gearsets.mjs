import { SETS, SET_SLOTS, setOf, setBonuses } from '../shared/sets.js';
import { BASES, AFFIXES, RARITIES, DPS_LADDER, TOP_TIER, BASE_SWING_SECS, itemStats, gearTotals, cappedGearStats, GEAR_TOTAL_CAPS } from '../shared/items.js';
import { ICONS, iconHtml } from '../shared/itemicon.js';
import { ENEMY_TYPES } from '../server/enemies.js';
import { rollSetPiece } from '../server/loot.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };

const setIds = Object.keys(SETS);
// EIGHT since Act IV added Graveclaw's Shroud. A count rather than a list is deliberate: it is
// the assertion that catches a set added without any of the per-set checks below being extended.
ok(setIds.length === 8, `eight sets are declared (got ${setIds.length})`);

// ---------------------------------------------------------------------------
// 1. Every piece resolves: base exists, sits in the declared slot, has an icon
// ---------------------------------------------------------------------------
for (const id of setIds) {
  const def = SETS[id];
  const slots = Object.keys(def.pieces);
  ok(slots.length === 4 && SET_SLOTS.every((s) => slots.includes(s)),
    `${id}: declares exactly weapon/head/body/charm (got ${slots.join(',')})`);
  for (const slot of SET_SLOTS) {
    const b = def.pieces[slot];
    const base = BASES[b];
    ok(!!base, `${id}.${slot}: base '${b}' exists in BASES`);
    ok(base && base.slot === slot, `${id}.${slot}: base '${b}' is a ${slot} (got ${base?.slot})`);
    // Mirrors the pngvalidate no-❓ assertion: a set piece must never render the unknown fallback.
    ok(!!ICONS[b], `${id}.${slot}: base '${b}' has an ICONS entry`);
    ok(iconHtml({ b }) !== '❓', `${id}.${slot}: base '${b}' does not render the ❓ fallback`);
  }
}

// A base belongs to at most one set (BASE_TO_SET is a Map — a collision would silently win).
const owner = new Map();
let collision = null;
for (const id of setIds) for (const slot of SET_SLOTS) {
  const b = SETS[id].pieces[slot];
  if (owner.has(b)) collision = `${b} is in both ${owner.get(b)} and ${id}`;
  owner.set(b, id);
}
ok(!collision, `no base is claimed by two sets (${collision || 'none'})`);
ok(setOf('moonpiercer') === 'moonscale' && setOf('twigSword') === null,
  'setOf resolves a set piece and returns null for a non-set base');

// ---------------------------------------------------------------------------
// 2. Every boss key is a real boss
// ---------------------------------------------------------------------------
for (const id of setIds) {
  const key = SETS[id].boss;
  ok(!!ENEMY_TYPES[key], `${id}: boss key '${key}' exists in ENEMY_TYPES`);
  ok(ENEMY_TYPES[key]?.boss === true, `${id}: '${key}' is a boss:true def`);
  const rows = (ENEMY_TYPES[key]?.drops || []).filter((d) => d.set);
  ok(rows.length === 1 && rows[0].set === id, `${id}: '${key}' carries exactly one set row, pointing at '${id}'`);
  // The set row is ADDITIVE — the boss's original guaranteed gear row must still be there.
  ok((ENEMY_TYPES[key]?.drops || []).some((d) => d.gear && d.boss && d.c === 1),
    `${id}: '${key}' still carries its untouched { c: 1, gear: N, boss: true } row`);
}

// ---------------------------------------------------------------------------
// 3. Bonus keys and rarity vectors are well formed
// ---------------------------------------------------------------------------
for (const id of setIds) {
  const def = SETS[id];
  ok(Array.isArray(def.bonus) && def.bonus.length === 2, `${id}: bonus is a 2-entry array`);
  for (const k of def.bonus || []) ok(!!AFFIXES[k], `${id}: bonus key '${k}' exists in AFFIXES`);
  ok(Array.isArray(def.rarity) && def.rarity.length === RARITIES.length,
    `${id}: rarity vector has ${RARITIES.length} entries (got ${def.rarity?.length})`);
  ok((def.rarity || []).every((w) => typeof w === 'number' && w >= 0) && def.rarity.reduce((a, b) => a + b, 0) > 0,
    `${id}: rarity weights are non-negative and sum > 0 (${def.rarity?.reduce((a, b) => a + b, 0)})`);
  // Read off the live ladder, not a literal: a set's tier must be a rung that EXISTS, because
  // setBonuses values every bonus line at perTier * def.tier. Act IV's T7 rung made the old
  // hardcoded 6 wrong, and a hardcoded 7 would be wrong again at the next rung.
  ok(Number.isInteger(def.tier) && def.tier >= 1 && def.tier <= TOP_TIER, `${id}: tier ${def.tier} is on the 1-${TOP_TIER} ladder`);
}

// ---------------------------------------------------------------------------
// 4. The 2/4 rule: nothing at 1, bonus[0] at 2 and 3, both at 4
// ---------------------------------------------------------------------------
const eqOf = (setId, n) => {
  const out = {};
  for (const slot of SET_SLOTS.slice(0, n)) out[slot] = { b: SETS[setId].pieces[slot], r: 0, s: 11 };
  return out;
};
for (const id of setIds) {
  const def = SETS[id];
  ok(setBonuses(eqOf(id, 1)).length === 0, `${id}: one piece grants nothing`);
  for (const n of [2, 3]) {
    const b = setBonuses(eqOf(id, n));
    ok(b.length === 1 && b[0].setId === id && b[0].count === n && b[0].affixes.length === 1
      && b[0].affixes[0].key === def.bonus[0], `${id}: ${n} pieces grant only bonus[0] (${def.bonus[0]})`);
  }
  const four = setBonuses(eqOf(id, 4));
  ok(four.length === 1 && four[0].count === 4 && four[0].affixes.length === 2
    && four[0].affixes[0].key === def.bonus[0] && four[0].affixes[1].key === def.bonus[1],
    `${id}: four pieces grant both bonus lines (${def.bonus.join(' + ')})`);
  // Valued at the SET's tier, not base.tier + item.r, and shaped like an itemStats affix entry.
  ok(four[0].affixes.every((a) => a.stat === AFFIXES[a.key].stat
    && Math.abs(a.value - AFFIXES[a.key].perTier * def.tier) < 1e-9
    && typeof a.label === 'string' && a.label.length),
    `${id}: both lines are valued at perTier * setTier and carry {key,stat,value,label}`);
}
// Rarity must not move the bonus: a Legendary 4-piece grants the same numbers as a Common one.
{
  const commons = setBonuses(eqOf('moonscale', 4));
  const legend = eqOf('moonscale', 4);
  for (const s of SET_SLOTS) legend[s].r = 4;
  const hot = setBonuses(legend);
  ok(JSON.stringify(commons) === JSON.stringify(hot), 'the set bonus is identical at Common and at Legendary (it reads the set tier)');
}
// A base that is in no set contributes nothing, and a mixed bag stays under 2.
ok(setBonuses({ weapon: { b: 'twigSword', r: 0, s: 1 }, head: { b: 'leafCap', r: 0, s: 1 } }).length === 0,
  'a loadout of non-set gear grants no set bonus');
ok(setBonuses({ weapon: { b: 'moonpiercer', r: 0, s: 1 }, head: { b: 'oakenHelm', r: 0, s: 1 } }).length === 0,
  'one piece each from two different sets grants nothing');
ok(setBonuses(null).length === 0 && setBonuses({}).length === 0, 'setBonuses tolerates a null/empty equip block');

// ---------------------------------------------------------------------------
// 5. gearTotals: a full Moonscale loadout adds EXACTLY the two set lines
// ---------------------------------------------------------------------------
{
  const equip = eqOf('moonscale', 4);
  const totals = gearTotals(equip);
  // The pre-set baseline: replicate gearTotals' own per-slot loop, with no set contribution.
  const base = {
    dmgMin: 0, dmgMax: 0, spd: 1, armor: 0, hp: 0,
    moveSpeed: 0, regen: 0, findRadius: 0, xpBonus: 0, lifesteal: 0, critChance: 0,
  };
  for (const slot of SET_SLOTS) {
    const s = itemStats(equip[slot]);
    if (!s) continue;
    if (s.dmgMin) { base.dmgMin += s.dmgMin; base.dmgMax += s.dmgMax; }
    if (s.spd) base.spd = s.spd;
    if (s.hp) base.hp += s.hp;
    if (s.armor) base.armor += s.armor;
    for (const a of s.affixes) base[a.stat] += a.value;
  }
  const expected = { ...base, moveSpeed: base.moveSpeed + 0.03 * 5, critChance: base.critChance + 0.015 * 5 };
  // GEAR BALANCE (decision 1): the worn total now stops at GEAR_TOTAL_CAPS, and a full Moonscale kit
  // (the Lunar Charm's own +15% plus the 2/4 line's +15%) runs past it. The set still ADDS exactly
  // its two lines; that is asserted on the uncapped sum, and the cap on the worn total separately.
  const raw = { ...totals, ...cappedGearStats(equip) };
  const drift = Object.keys(expected).filter((k) => Math.abs(raw[k] - expected[k]) > 1e-9);
  ok(drift.length === 0, `full Moonscale = the same loadout + exactly 0.03*5 moveSpeed and 0.015*5 critChance before the cap, nothing else (drift: ${drift.join(',') || 'none'})`);
  ok(Math.abs(totals.moveSpeed - Math.min(expected.moveSpeed, GEAR_TOTAL_CAPS.moveSpeed)) < 1e-9 && Math.abs(totals.critChance - expected.critChance) < 1e-9,
    `and the worn move speed stops at the +${Math.round(GEAR_TOTAL_CAPS.moveSpeed * 100)}% cap while crit is not capped`);
  // And two pieces move exactly one stat.
  const two = gearTotals(eqOf('moonscale', 2));
  const twoBase = gearTotals({ weapon: { b: 'moonpiercer', r: 0, s: 11 }, head: { b: 'rootscaleHood', r: 0, s: 11 } });
  ok(Math.abs((two.moveSpeed - 0.15) - 0) < 1e-9 && Math.abs(two.critChance) < 1e-9 && twoBase.critChance === 0,
    'two Moonscale pieces add the +15% move speed line and no crit line');
}

// ---------------------------------------------------------------------------
// 6. rollSetPiece: dedupe, rarity vector, and the tier-less-charm exception
// ---------------------------------------------------------------------------
{
  // Wallow has four tiered pieces — the full four-step pity walk.
  const char = { inv: [], stash: [], equip: {} };
  const wanted = SET_SLOTS.map((s) => SETS.wallow.pieces[s]);
  let clean = true;
  for (let step = 0; step < 4; step++) {
    for (let i = 0; i < 400; i++) {
      const p = rollSetPiece('wallow', char);
      if (!p || char.inv.some((it) => it.b === p.b)) { clean = false; break; }
      if (!wanted.includes(p.b)) { clean = false; break; }
    }
    // bank one of the still-missing pieces, alternating where it is held
    const banked = new Set([...char.inv, ...char.stash, ...Object.values(char.equip)].map((it) => it.b));
    const take = wanted.filter((b) => !banked.has(b))[0];
    if (step === 1) char.stash.push({ b: take, r: 1, s: 1 });
    else if (step === 2) char.equip.body = { b: take, r: 1, s: 1 };
    else char.inv.push({ b: take, r: 1, s: 1 });
  }
  ok(clean, 'rollSetPiece never returns a base held in the bag, the stash or an equipped slot');
  // All four held → it re-rolls uniformly rather than returning null.
  const held = new Set();
  for (let i = 0; i < 400; i++) { const p = rollSetPiece('wallow', char); if (p) held.add(p.b); }
  ok(held.size === 4, `with all four held, rollSetPiece re-rolls uniformly over the set (saw ${held.size}/4)`);
}
{
  // Stormcrown's Regalia: stormfeather has no tier (a cosmetic trophy already dropped at c:1), so
  // it must never come out of the set roll — a rolled rarity would sprout random affixes on it.
  const char = { inv: [], stash: [], equip: {} };
  const seen = new Set();
  for (let i = 0; i < 1500; i++) seen.add(rollSetPiece('stormcrown', char).b);
  ok(!seen.has('stormfeather') && seen.size === 3,
    `the Regalia set roll covers only the three tiered pieces, never stormfeather (saw ${[...seen].join(',')})`);
  ok(itemStats({ b: 'stormfeather', r: 0, s: 1 }).affixes.length === 0, 'stormfeather stays affix-free');
}
{
  // Rarity comes from the set's own vector, not the ladder's boss row (which is Fine+ only).
  const char = { inv: [], stash: [], equip: {} };
  const rs = new Set();
  for (let i = 0; i < 3000; i++) rs.add(rollSetPiece('wallow', char).r);
  ok(rs.has(0) && !rs.has(3) && !rs.has(4),
    `The Wallow rolls Common and never Heroic/Legendary, per its own vector (saw ${[...rs].sort().join(',')})`);
  const rs2 = new Set();
  for (let i = 0; i < 3000; i++) rs2.add(rollSetPiece('stormcrown', char).r);
  ok(rs2.has(4) && !rs2.has(0) && !rs2.has(1),
    `the Regalia rolls Legendary and never Common/Sturdy (saw ${[...rs2].sort().join(',')})`);
  ok(rollSetPiece('nosuchset', char) === null, 'an unknown set id returns null rather than throwing');
  ok(rollSetPiece('wallow', null) !== null, 'rollSetPiece tolerates a missing character (drops still roll)');
}

// ---------------------------------------------------------------------------
// 7. No power creep: every set piece is a stat-for-stat copy of a shipped base
// ---------------------------------------------------------------------------
// The 15 new bases and the base each one copies (plan §2.1/2.2/2.3/2.7). The three free sets
// (Oakheart, Moonscale, Heartroot) reuse shipped bases outright, so there is nothing to compare.
const COPIES = {
  bogtooth: 'thornDagger', wartcrown: 'leafCap', wallowhide: 'mossCloak',
  thornward: 'acornMace', briarhelm: 'mossHood', bramblevest: 'barkVest',
  silkspinner: 'pineconeLobber', broodmask: 'nutshellHelm', silkweave: 'nutshellPlate',
  stormtalon: 'rootpiercer', galehood: 'rootscaleHood', thunderplume: 'rootscaleMantle',
  // ACT IV: Graveclaw's Shroud, each piece a stat-for-stat copy of its T7 rung sibling.
  shadetooth: 'shadepiercer', shroudhelm: 'shadescaleHood', shroudmantle: 'shadescaleMantle',
};
for (const [id, src] of Object.entries(COPIES)) {
  const a = BASES[id], b = BASES[src];
  ok(!!a && !!b, `${id} and its source ${src} both exist`);
  if (!a || !b) continue;
  const keys = ['dmg', 'spd', 'hp', 'def', 'ranged', 'range', 'proj', 'aoe'];
  const diff = keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  ok(diff.length === 0, `${id} copies ${src}'s numbers verbatim (differs on: ${diff.join(',') || 'nothing'})`);
  ok(JSON.stringify(a.vs || null) === JSON.stringify(b.vs || null), `${id} copies ${src}'s vs niche verbatim`);
  ok(a.tier === b.tier, `${id} sits at ${src}'s tier (${a.tier} vs ${b.tier})`);
  // BGS-ART INVERTED THIS ASSERT. BGS-1 required an `archetype` so a v1 set piece rendered SOME
  // shipped silhouette; the art pass gave all fifteen their own branch in applyGear, and
  // `arch = BASES[base]?.archetype || base` means a leftover archetype would keep painting the OLD
  // silhouette over the new one — silently, and only visible on a wearer. So the field must now be
  // ABSENT, and this is the check that catches a re-added one.
  ok(a.archetype === undefined, `${id} declares NO archetype — it has a silhouette of its own (public/js/actors.js)`);
}
// …and the three new CHARMS the same way: BGS-1 pointed them at sapCharm/berryCharm, which rendered
// the Toadstone as a sap drop and the Thistle and Brood charms as the SAME berry cluster. BGS-ART
// gave each its own CHARM_SHAPES family, so the field has to be gone here too.
for (const id of ['toadstone', 'thistlecharm', 'broodcharm']) {
  ok(BASES[id] && BASES[id].archetype === undefined, `${id} declares NO archetype — it has a charm silhouette of its own`);
}
// Each new weapon's Common-roll DPS is on its tier's ladder. Ranged weapons are targeted ~15% under
// the melee ladder by design (shared/items.js: "Ranged sit ~15% under their tier") — measured, that
// is exactly where every shipped ranged weapon already sits, so the band is applied to that target.
const RANGED_FACTOR = 0.85;
for (const id of ['bogtooth', 'thornward', 'silkspinner', 'stormtalon', 'shadetooth']) {
  const b = BASES[id];
  const dps = (b.dmg * b.spd) / BASE_SWING_SECS;             // the Common roll, mult 1.0
  const target = DPS_LADDER[b.tier] * (b.ranged ? RANGED_FACTOR : 1);
  const off = Math.abs(dps - target) / target;
  ok(off <= 0.15, `${id}: Common DPS ${dps.toFixed(1)} vs T${b.tier} target ${target.toFixed(1)} — ${(off * 100).toFixed(1)}% off (±15%)`);
}
// The armor pieces cannot exceed their tier's built-in envelope either.
for (const id of ['wartcrown', 'briarhelm', 'broodmask', 'galehood', 'shroudhelm', 'wallowhide', 'bramblevest', 'silkweave', 'thunderplume', 'shroudmantle']) {
  const a = BASES[id];
  let maxHp = 0, maxDef = 0;
  for (const [oid, o] of Object.entries(BASES)) {
    if (oid === id || o.slot !== a.slot || (o.tier || 0) !== a.tier || COPIES[oid]) continue;
    maxHp = Math.max(maxHp, o.hp || 0); maxDef = Math.max(maxDef, o.def || 0);
  }
  ok(a.hp <= maxHp && a.def <= maxDef, `${id}: hp ${a.hp}/def ${a.def} is within its tier's shipped envelope (${maxHp}/${maxDef})`);
}

// ---------------------------------------------------------------------------
// 8. No em dash (U+2014) in anything a player reads
// ---------------------------------------------------------------------------
{
  const bad = [];
  for (const id of setIds) {
    if (SETS[id].name.includes('—')) bad.push(`set ${id}`);
    for (const slot of SET_SLOTS) {
      const b = SETS[id].pieces[slot];
      if ((BASES[b]?.name || '').includes('—')) bad.push(`base ${b}`);
    }
  }
  for (const id of setIds) for (const k of SETS[id].bonus) {
    if (AFFIXES[k].name.includes('—') || AFFIXES[k].fmt(1).includes('—')) bad.push(`affix ${k}`);
  }
  ok(bad.length === 0, `no set name, piece name or bonus label contains an em dash (${bad.join(', ') || 'clean'})`);
}

console.log(failures === 0 ? '\nGEARSETS PASS' : `\nGEARSETS FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
