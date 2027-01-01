// Inventory operations, drop tables, and ground loot.

import { BASES, RARITIES, maxStack, isEquippable, gearTotals, invSlot, isBuiltinBase, isLarderMaterial, clampBagSlots, BAG_SLOTS_MAX, BAG_SLOTS_STEP, TOP_TIER } from '../shared/items.js';
import { heightAtWorld, CLIMB_LEVEL_BASE } from '../shared/dungeon.js';
import { SETS, SET_SLOTS } from '../shared/sets.js'; // BGS-1: boss gear sets
import { cheekValueForForm, cheekLevelForCargo, CHEEK_REST, isTreeForm } from '../shared/cheekcargo.js';
import { S, nid, broadcastZone, round2 } from './state.js';
import { markDirty } from './persistence.js';
import { funnelFirstGear } from './funnel.js'; // ONBOARDING P1 §9 f3

// ---------------------------------------------------------------------------
// Wallet (SEC-2)
// ---------------------------------------------------------------------------

// Every acorn mutation should route through here. A single non-finite debit (e.g. a price read
// from a prototype-polluted lookup table, yielding `undefined`) turns a balance into NaN, and
// NaN poisons EVERY price gate forever: `NaN < price` is false, so every purchase, craft, hire
// and ammo draw becomes free. These helpers refuse the write rather than trust the caller's
// arithmetic, and self-heal a balance that has somehow already gone non-finite.

// Apply `delta` (may be negative) to char.acorns. Returns false — leaving the balance
// untouched — if either side is non-finite or the result would go negative.
export function adjustAcorns(char, delta) {
  if (!char) return false;
  const bal = Number(char.acorns);
  const d = Number(delta);
  if (!Number.isFinite(bal)) {
    console.error(`[wallet] non-finite balance (${char.acorns}) on ${char.name || '?'} — resetting to 0`);
    char.acorns = 0;
    markDirty();
    return false;
  }
  if (!Number.isFinite(d)) {
    console.error(`[wallet] refusing non-finite acorn delta (${delta}) on ${char.name || '?'}`);
    return false;
  }
  const next = bal + d;
  if (!Number.isFinite(next) || next < 0) return false;
  char.acorns = next;
  return true;
}

// Debit `cost` acorns. Returns false (no mutation) if the cost is not a finite, non-negative
// number or the character cannot afford it.
export function spendAcorns(char, cost) {
  const c = Number(cost);
  if (!Number.isFinite(c) || c < 0) {
    console.error(`[wallet] refusing non-finite acorn debit (${cost}) on ${char?.name || '?'}`);
    return false;
  }
  return adjustAcorns(char, -c);
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

// WP-2 leaderboard exclusion (LEAD DECISION): only a NEW custom base id taints the ranked record —
// custom:true AND NOT a built-in id (isBuiltinBase(b) is false). An OVERRIDE of a built-in carries
// custom:true too, but its id stays a built-in one (isBuiltinBase stays true), so it is a TUNED
// built-in — bounded by the same stat clamp — and does NOT exclude. A character who has ever carried
// or equipped a NEW custom is kept OUT of the competitive boards. The flag is STICKY (set once, never
// cleared) so dropping the item can't launder the record. Cheap: scans the ≤ 20 inv + 20 stash + 4
// equip slots, short-circuiting the moment the flag is already set.
export function flagCustomUse(char) {
  if (!char || char.usedCustom) return false;
  const has = (it) => !!(it && BASES[it.b]?.custom && !isBuiltinBase(it.b));
  const hit = (Array.isArray(char.inv) && char.inv.some(has))
    || (Array.isArray(char.stash) && char.stash.some(has))
    || (Array.isArray(char.hollowBack) && char.hollowBack.some(has)) // THE HOLLOW's back shelf
    || (char.equip && ['weapon', 'head', 'body', 'charm'].some((s) => has(char.equip[s])));
  if (hit) { char.usedCustom = true; markDirty(); return true; }
  return false;
}

// LARDER (bags wave): stackable materials never touch the bag — they route to char.larder
// ({baseId:count}), an unbounded counter store, so foraging/salvage/craft-yields don't flood the
// 20-slot pack. `larderAdd` always "succeeds" (a count can't be full). Kept next to addItem so all
// three inventory ops (add/count/remove) branch on isLarderMaterial in one place.
function larderAdd(char, baseId, qty) {
  if (!char.larder || typeof char.larder !== 'object') char.larder = {};
  char.larder[baseId] = (char.larder[baseId] || 0) + (qty > 0 ? qty : 0);
  markDirty();
  return true;
}

export function addItem(char, item) {
  // Materials go to the larder, not a bag slot (parcel — a stack-1 quest item — stays in the bag).
  if (isLarderMaterial(item.b)) return larderAdd(char, item.b, item.q || 1);
  if (!char.usedCustom && BASES[item.b]?.custom && !isBuiltinBase(item.b)) { char.usedCustom = true; markDirty(); } // WP-2: carrying a NEW custom base taints the ranked record (sticky; an override of a built-in does not)
  const stackMax = maxStack(item.b);
  let qty = item.q || 1;
  if (stackMax > 1) {
    for (const slot of char.inv) {
      if (slot && slot.b === item.b && (slot.q || 1) < stackMax) {
        const take = Math.min(stackMax - (slot.q || 1), qty);
        slot.q = (slot.q || 1) + take;
        qty -= take;
        if (qty <= 0) { markDirty(); return true; }
      }
    }
  }
  while (qty > 0) {
    const i = char.inv.findIndex((s) => s === null);
    if (i === -1) return false; // full (partial stacks may have landed; fine)
    const put = Math.min(stackMax, qty);
    char.inv[i] = { ...item, q: stackMax > 1 ? put : undefined };
    if (char.inv[i].q === undefined) delete char.inv[i].q;
    qty -= put;
    if (stackMax === 1) break;
  }
  // ONBOARDING P1 §9 f3 — THE Diablo number, the one the plan exists to move from 8:11 to <3:00.
  // addItem is the single chokepoint EVERY route into the pack passes through — a mob drop
  // (game.js pickup), a chest open, and a quest reward (quests.js turnInQuest/completeTalkQuest)
  // all land here — so latching on the first slot-bearing item counts it exactly once however it
  // arrived. Placed after the insert succeeded (the `return false` above is a full pack, which is
  // not gear "entering the pack"), and gated on isEquippable so berries and scrap never trip it.
  // (isEquippable takes the ITEM — it reads item.b itself — not a base id.)
  if (isEquippable(item)) funnelFirstGear(char);
  markDirty();
  return true;
}

export function removeQty(char, baseId, qty) {
  // Materials are consumed from the larder counter (craft reagents, quest-turnin of a material);
  // everything else (parcel, berries, gear) is scanned out of the bag as before.
  if (isLarderMaterial(baseId)) {
    const have = (char.larder && char.larder[baseId]) || 0;
    if (have < qty) return false;
    const left = have - qty;
    if (left <= 0) delete char.larder[baseId];
    else char.larder[baseId] = left;
    markDirty();
    return true;
  }
  let need = qty;
  for (let i = 0; i < char.inv.length && need > 0; i++) {
    const s = char.inv[i];
    if (!s || s.b !== baseId) continue;
    const take = Math.min(s.q || 1, need);
    need -= take;
    if ((s.q || 1) - take <= 0) char.inv[i] = null;
    else s.q -= take;
  }
  markDirty();
  return need === 0;
}

export function countOf(char, baseId) {
  if (isLarderMaterial(baseId)) return (char.larder && char.larder[baseId]) || 0;
  let n = 0;
  for (const s of char.inv) if (s && s.b === baseId) n += s.q || 1;
  return n;
}

// CHEEKS — apply one Cheek Pouch upgrade: grow the bag by BAG_SLOTS_STEP (up to BAG_SLOTS_MAX)
// and resize the inv array to match. Returns false when already at the cap (the caller refunds +
// toasts). Data-only — the caller (craft) handles client refresh (sendInv), which is also what
// re-derives the cheeks (see refreshCheekCargo).
//
// CHEEK CARGO: this used to also puff look.cheeks by one notch as cosmetic flair. That is gone —
// `cheeks` is no longer a free-standing cosmetic, it is DERIVED from pack fullness, so a manual
// write here would either be stomped by the very next refresh (toggle ON) or permanently strand a
// character off their resting value (toggle OFF). A bigger pouch now expresses itself the honest
// way: the same haul fills a smaller FRACTION of it, exactly as the curve documents.
export function applyPouchUpgrade(char) {
  const cur = clampBagSlots(char.bagSlots);
  if (cur >= BAG_SLOTS_MAX) { char.bagSlots = cur; return false; }
  char.bagSlots = Math.min(BAG_SLOTS_MAX, cur + BAG_SLOTS_STEP);
  while (char.inv.length < char.bagSlots) char.inv.push(null); // keep inv length === bagSlots
  markDirty();
  return true;
}

// ---------------------------------------------------------------------------
// CHEEK CARGO — pack fullness → look.cheeks (see shared/cheekcargo.js for the curve)
// ---------------------------------------------------------------------------

export const CHEEK_RESTING = CHEEK_REST;

// The cheek value (0..10) this character SHOULD be showing right now. Pure — no writes, no
// broadcast — so the tests and the refresh below read the same one definition.
//
// "used" is occupied bag SLOTS (non-null entries), not item count: a 20-stack of berries in one
// slot is one slot's worth of bulge, which is what a pack's fullness actually means. "capacity" is
// the character's REAL inv length (their bagSlots, 20..36 — never a hardcoded 20), so a Cheek
// Pouch upgrade is respected the moment it lands.
//
// THE TREE FORM (the tree-look lane): a tree squirrel (char.look.form === 'tree', which the server sets
// from the character's unlocks) has two cargo states on this same field, 0 (the lean face) below the
// top level and 10 (an acorn in its teeth) at it (shared/cheekcargo.js cheekValueForForm). The opt-out
// above still parks it at the resting cheeks, which carry no acorn.
export function cheekTargetFor(char) {
  if (!char) return CHEEK_RESTING;
  if (char.hideCargo) return CHEEK_RESTING; // opted out — cargo never moves these cheeks
  const inv = Array.isArray(char.inv) ? char.inv : [];
  let used = 0;
  for (const s of inv) if (s) used++;
  return cheekValueForForm(cheekLevelForCargo(used, inv.length), isTreeForm(char.look));
}

// THE CHOKE POINT. Recompute this player's cheeks from their pack and, ONLY IF THE VALUE ACTUALLY
// CHANGED, write it and broadcast the existing appearance ev. Returns true iff it changed.
//
// The early return is the feature's performance guarantee, not an optimization detail. `look` is a
// full-actor rebuild on every client in the zone (createSquirrel → mergeGeometries), so it must
// fire at the rate of a cosmetic change, not at the rate of item pickups. The stepped curve
// (6 levels) is what makes the equality check bite: a bag going 7→8→9 items is three inventory
// settles and zero broadcasts. Anything that calls this on every settle is therefore free.
//
// Called from game.js's sendInv() — the one function every online inventory settle already funnels
// through — plus joinWorld (before the welcome, catching offline mutations and legacy stored
// values) and the toggle handler. Server-derived only: no client message can name a cheek value.
//
// `broadcast` is false for the join call, where p isn't in a zone's player set yet and the welcome
// (and the 'pj' announcement to everyone else) carries the fresh look anyway.
export function refreshCheekCargo(p, broadcast = true) {
  const char = p?.char;
  if (!char || !char.look || typeof char.look !== 'object') return false; // no look → nothing to derive onto
  const want = cheekTargetFor(char);
  if (char.look.cheeks === want) return false; // ← unchanged level ⇒ NOT ONE BYTE on the wire
  char.look.cheeks = want;
  markDirty();
  if (broadcast && p.zone) broadcastZone(p.zone, { t: 'ev', k: 'look', id: p.id, look: char.look });
  return true;
}

export function recompute(p) {
  flagCustomUse(p.char); // WP-2: catch an equipped custom (incl. an override that just landed) live
  p.totals = gearTotals(p.char.equip);
  const newMax = 48 + 12 * p.char.level + (p.totals.hp || 0);
  const frac = p.maxHp ? p.hp / p.maxHp : 1;
  p.maxHp = newMax;
  p.hp = Math.min(newMax, Math.max(1, Math.round(newMax * frac)));
  // WP-5A (#35): stamina scales with level — 100 at L1, +4 per level (no gear affix yet).
  // First compute (join) fills to full; later recomputes (level-up, gear swap) only clamp so a
  // changed max never leaves you over-full and a gear swap never refills. The regen tick fills
  // the rest. Runtime-only (never persisted onto p.char).
  const newMaxStamina = 100 + 4 * (p.char.level - 1);
  p.stamina = p.maxStamina === undefined ? newMaxStamina : Math.min(p.stamina, newMaxStamina);
  p.maxStamina = newMaxStamina;
}

export function equipFromSlot(p, i) {
  // C8 (SEC-3/CHEEKS): bound by THIS pack's real size, not the base INV_SIZE default. Passing
  // no size capped equips at slot 19, so after a Cheek Pouch upgrade (24–36 slots) anything in
  // slot 20+ silently no-opped.
  i = invSlot(i, p.char.inv.length);
  const char = p.char;
  const item = char.inv[i];
  if (!item || !isEquippable(item)) return false;
  const slot = BASES[item.b].slot;
  const prev = char.equip[slot];
  char.equip[slot] = item;
  char.inv[i] = prev || null;
  recompute(p);
  markDirty();
  return true;
}

export function unequipSlot(p, slot) {
  const char = p.char;
  const item = char.equip[slot];
  if (!item) return false;
  const i = char.inv.findIndex((s) => s === null);
  if (i === -1) return false;
  char.inv[i] = item;
  char.equip[slot] = null;
  recompute(p);
  markDirty();
  return true;
}

// Compact visual summary of equipped gear, shipped to all clients.
// Includes the seed: it drives per-item palette variation (GDD 3.11), and
// being deterministic it renders identically on every client.
export function equipSummary(char) {
  const out = {};
  for (const slot of ['weapon', 'head', 'body', 'charm']) {
    const it = char.equip[slot];
    if (it) out[slot[0]] = [it.b, it.r || 0, it.s || 0];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Drop tables
// ---------------------------------------------------------------------------

const GEAR_BY_TIER = {
  weapon: { 1: ['twigSword', 'thornDagger', 'acornSling'], 2: ['acornMace', 'twigBow', 'boomerang'], 3: ['pineconeFlail', 'pineconeLobber', 'amberFang'], 4: ['oakCrusher', 'thistleBow'], 5: ['moonpiercer', 'geodeMaul'], 6: ['rootpiercer', 'emberThorn'], 7: ['shadepiercer', 'duskBow'] },
  head: { 1: ['leafCap'], 2: ['mossHood'], 3: ['nutshellHelm', 'foxgloveHood'], 4: ['oakenHelm', 'knightHelm'], 5: ['moonscaleHood', 'sunpetalHelm'], 6: ['rootscaleHood', 'emberHelm'], 7: ['shadescaleHood'] }, // PB-4: T4 row (was a hole)
  body: { 1: ['mossCloak'], 2: ['barkVest'], 3: ['nutshellPlate', 'rangerCoat'], 4: ['oakenPlate', 'knightPlate'], 5: ['moonscaleMantle', 'sunpetalPlate'], 6: ['rootscaleMantle', 'emberPlate'], 7: ['shadescaleMantle'] },
  charm: { 1: ['tuftCharm', 'sapCharm'], 2: ['berryCharm'], 5: ['lunarCharm'], 6: ['heartrootCharm'], 7: ['shadeheartCharm'] },
};

const LADDER_RUNGS = [
  // [Heroic or better, Legendary]
  [0, 0],   // rung 1   tier-1 mob
  [0, 0],   // rung 2   tier-2 mob, tier-1 chest
  [0, 0],   // rung 3   tier-3 mob, tier-2 chest, tier-1 quest ("Bonk the Mice")
  [15, 0],  // rung 4   tier-4 mob, tier-3 chest, tier-2 quest
  [20, 1],  // rung 5   tier-5 mob
  [25, 2],  // rung 6   tier-6 mob
  [30, 4],  // rung 7   tier-7 mob = tier-1 boss (the old standing table, unchanged)
  [37, 7],  // rung 8   tier-2 boss (unchanged)
  [44, 10], // rung 9   tier-1 boss's first kill of the day (unchanged; the old table was 45/10)
  [50, 12], // rung 10  tier-2 boss's first kill (unchanged), tier-4 boss
  [52, 12], // rung 11
  [54, 13], // rung 12
  [55, 14], // rung 13  tier-7 boss
  [57, 14], // rung 14
  [59, 15], // rung 15  tier-7 boss's first kill of the day
];
export const LADDER_OFFSET = Object.freeze({ mob: 0, chest: 1, quest: 2, boss: 6, bossFirst: 8 });
// BELOW HEROIC each kind keeps its own shape: [Common, Sturdy] by tier, Fine takes what is left.
// Bosses guarantee Fine or better (GDD 3.4) and quest rewards Sturdy or better (Fine from tier 3),
// so a reward still reads as a reward. Each column only grows with tier, so the ladder stays monotone
// on every step, not only the two the rungs fix.
const LADDER_BELOW = {
  mob:   [[78, 20], [72, 22], [66, 22], [50, 22], [36, 20], [28, 20], [20, 20]],
  chest: [[55, 35], [40, 38], [20, 35], [10, 28], [5, 20], [2, 12], [1, 8]],
  quest: [[0, 60], [0, 40], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]],
};
export const LADDER_KINDS = Object.freeze(Object.keys(LADDER_OFFSET));

// [Common, Sturdy, Fine, Heroic, Legendary] for one roll of `kind` at gear tier `tier`.
export function rarityWeights(kind, tier) {
  const t = Math.max(1, Math.min(TOP_TIER, Math.floor(Number(tier)) || 1));
  const rung = Math.min(LADDER_RUNGS.length, t + (LADDER_OFFSET[kind] ?? 0));
  const [h, l] = LADDER_RUNGS[rung - 1];
  const [c, s] = LADDER_BELOW[kind]?.[t - 1] || [0, 0];
  return [c, s, 100 - c - s - h, h - l, l];
}
export const RARITY_LADDER = Object.freeze(Object.fromEntries(LADDER_KINDS.map((k) =>
  [k, Object.freeze(Array.from({ length: TOP_TIER }, (_, i) => Object.freeze(rarityWeights(k, i + 1))))])));

function rollRarity(weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  for (let r = 0; r < weights.length; r++) {
    roll -= weights[r];
    if (roll <= 0) return r;
  }
  return 0;
}

// WHICH TIERS A ROLL MAY PAY. `span` is how far below `maxTier` the base pool reaches:
//   true (or 0)   tier-exact: tier N only. BGS-5's boss path (rollDrops' `boss: true` row, and
//                 rollBossGear for the party members' matching roll), and quest `gearTier` rewards
//                 (owner's decision 5: a reward pays the tier it promises).
//   1             tiers N-1 to N: chests and ordinary mob gear rows (owner's decision 5), so a
//                 tier-5 chest pays tier 4 or 5 instead of tier 2.6 on average.
//   false/absent  every tier 1 to N, as every caller used to: Wardens, the Depths and the Climb
//                 trash, and the crafting reroll, byte for byte (same draws in the same order).
//
// The SLOT draw is narrowed first, to the slots that actually own a base in the span, so the
// promise survives the holes in GEAR_BY_TIER: charm has no T3 and no T4 base, so a T3/T4 tier-exact
// roll (and a T4 chest) draws weapon/head/body only rather than quietly falling back to a T2
// berryCharm. Weapons stay twice as likely among whatever slots remain. If NO slot has a base in
// the span (impossible for T1-T7 today) the <=N behaviour is the fallback, never an empty pool.
export function rollGear(maxTier, boss = false, weights = null, span = false) {
  const reach = span === true ? 0 : (typeof span === 'number' && span >= 0 ? span : Infinity);
  const lo = Math.max(1, maxTier - reach);
  const owns = (s) => { for (let t = lo; t <= maxTier; t++) if (GEAR_BY_TIER[s][t]?.length) return true; return false; };
  let slots = ['weapon', 'weapon', 'head', 'body', 'charm']; // weapons twice as likely
  if (reach !== Infinity) {
    const inSpan = slots.filter(owns);
    if (inSpan.length) slots = inSpan;
  }
  const slot = slots[Math.floor(Math.random() * slots.length)];
  const tiers = GEAR_BY_TIER[slot];
  const pool = [];
  const minTier = owns(slot) ? lo : 1;
  for (let t = minTier; t <= maxTier; t++) {
    if (tiers[t]) pool.push(...tiers[t]);
  }
  if (!pool.length) pool.push('twigSword');
  const b = pool[Math.floor(Math.random() * pool.length)];
  // No explicit table: the ladder's boss or mob row for this tier (the crafting reroll's bare call
  // lands here, and it overrides the rarity anyway).
  const w = weights || rarityWeights(boss ? 'boss' : 'mob', maxTier);
  return { b, r: rollRarity(w), s: (Math.random() * 0xffffffff) >>> 0 };
}

// A quest `gearTier` reward (server/quests.js grantRewards, the one reward rail): tier-exact, on
// the ladder's quest rung. Exported so the reward rail, the tests and scripts/gear-rng-sim.mjs all
// roll the same thing.
export function rollQuestGear(tier) {
  return rollGear(tier, true, rarityWeights('quest', tier), true);
}

// PB-7: one boss-table gear roll (tight standing table, or the generous first-of-day one). Used
// for the party members' bonus drops so their weights match the killer's onEnemyDeath roll.
// BGS-5: tier-exact too, for the same reason the weights already match. A qualifying party member's
// bonus roll IS the boss's loot; splitting the two rules would make grouping quietly worse, which
// is the exact thing PB-7 exists to prevent.
export function rollBossGear(tier, firstOfDay = false) {
  return rollGear(tier, true, rarityWeights(firstOfDay ? 'bossFirst' : 'boss', tier), true);
}


// Every base id the character holds anywhere — bag, stash or an equipped slot — at ANY rarity.
// Same scan shape (and same cost: ≤36 bag + 20 stash + 4 equip, once per boss kill) as
// flagCustomUse above.
function heldBaseIds(char) {
  const held = new Set();
  const add = (it) => { if (it && it.b) held.add(it.b); };
  if (Array.isArray(char?.inv)) char.inv.forEach(add);
  if (Array.isArray(char?.stash)) char.stash.forEach(add);
  if (Array.isArray(char?.hollowBack)) char.hollowBack.forEach(add); // THE HOLLOW's back shelf
  if (char?.equip) for (const slot of SET_SLOTS) add(char.equip[slot]);
  return held;
}

// One roll on a set's own table: a piece the killer does NOT already hold, at a rarity drawn from
// the set's OWN weight vector (never the boss ladder row — see the note on SETS[*].rarity).
//
// Dupe protection with NO new persisted state: pick uniformly among the four slots minus the ones
// already held; if all are held, re-roll uniformly over all of them. So "hold the three you have,
// get the fourth" is the pity mechanic, and there is no inverse exploit — dropping or trading a
// piece away WIDENS your roll back onto ground you already covered.
//
// A tier-less set piece (only stormfeather today: a cosmetic trophy with no tier and no affix,
// already Stormcrown-locked at c:1) is excluded from the pool and treated as always-owned. Rolling
// a rarity onto it would sprout up to three random affixes on a piece designed to have none.
export function rollSetPiece(setId, char) {
  const def = SETS[setId];
  if (!def) return null;
  const rollable = SET_SLOTS.filter((slot) => {
    const b = def.pieces[slot];
    return b && BASES[b] && BASES[b].tier;
  });
  if (!rollable.length) return null;
  const held = heldBaseIds(char);
  let pool = rollable.filter((slot) => !held.has(def.pieces[slot]));
  if (!pool.length) pool = rollable; // all four held → uniform re-roll (a dupe salvages normally)
  const slot = pool[Math.floor(Math.random() * pool.length)];
  return { b: def.pieces[slot], r: rollRarity(def.rarity), s: (Math.random() * 0xffffffff) >>> 0 };
}

// Treasure-chest loot: 1-2 gear pieces on the ladder's chest rung (one rung above a mob of the
// chest's tier; the old per-tier chest table already traced the ladder's curve), plus acorns + a snack.
// WP-4E / HZ-4-C: this clamp is the exact regression class the master plan's P0 log already recorded
// once for T5 (rollChest was hardcoded to min(5,tier)) — it must track the CURRENT top tier, not be
// re-hardcoded again when a future wave adds T8+. As of the Act IV T7 wave it no longer CAN be
// re-hardcoded: it reads shared/items.js's TOP_TIER, which is derived from DPS_LADDER itself.
// Note there were TWO clamps on this path, not one: the tier index below AND the maxTier handed to
// rollGear. A T7 chest rolling `rollGear(min(6, t))` is the same silent-degradation bug wearing a
// different hat, so both read TOP_TIER now.
export function rollChest(tier) {
  const t = Math.max(1, Math.min(TOP_TIER, tier));
  const items = [];
  const n = 1 + (Math.random() < 0.45 ? 1 : 0);
  // GEAR BALANCE (decision 5): tiers t-1 to t only (span 1), so a chest pays near its tier.
  for (let i = 0; i < n; i++) items.push(rollGear(Math.min(TOP_TIER, t), false, rarityWeights('chest', t), 1));
  if (Math.random() < 0.5) items.push({ b: t >= 3 ? 'honeycomb' : 'redBerry', q: t >= 3 ? 1 : 2, s: 1 });
  const acorns = 10 + t * 12 + Math.floor(Math.random() * (10 + t * 6));
  return { items, acorns };
}

// BGS-5: how many gear pieces a `boss: true` gear row yields. TWO, always - a boss kill is never a
// single item. Deliberately NOT "one generic + the set row": only 7 of the 16 bosses have a set row
// at all, and a set row is c:0.5 after the first kill of the day, so leaning on it would leave nine
// bosses and most repeat kills back at one piece. Two rolls off the row every boss already carries
// is the one rule that holds for all of them, and it needs no change to the enemies.js tables.
// The set row stays exactly as BGS-1 left it, so a set boss now pays 2 generic + up to 1 set piece.
const BOSS_GEAR_ROLLS = 2;

// table rows: { c: chance, gear: maxTier } | { c, set: setId } | { c, base, q: [min,max] }
export function rollDrops(table, opts = {}) {
  const out = [];
  for (const row of table || []) {
    // BGS-1: a boss's SET row is GUARANTEED on the first kill of the day per boss type per
    // character (the same daily hook PB-6 gave the gear row), and c:0.5 after that. Only the set
    // row is promoted — every existing row keeps its own c exactly as before.
    const chance = (row.set && opts.firstOfDay) ? 1 : row.c;
    if (Math.random() > chance) continue;
    if (row.gear) {
      // BGS-5: the boss row alone rolls twice, and tier-exact. A plain gear row is one roll.
      // THE LADDER: a boss row rolls the boss rung of its own tier (two rungs higher on the day's
      // first kill, PB-6's daily hook); an ORDINARY mob's plain row rolls the mob rung of its tier
      // and pays tiers N-1 to N. opts.weights wins when a caller brings its own table (the endless
      // modes, below, bring the ladder's row for their level and opts.span 1).
      if (opts.weights) {
        const n = row.boss ? BOSS_GEAR_ROLLS : 1;
        for (let i = 0; i < n; i++) out.push(rollGear(row.gear, !!row.boss, opts.weights, row.boss ? true : (opts.span ?? false)));
      } else if (row.boss) {
        const w = rarityWeights(opts.firstOfDay ? 'bossFirst' : 'boss', row.gear);
        for (let i = 0; i < BOSS_GEAR_ROLLS; i++) out.push(rollGear(row.gear, true, w, true));
      } else {
        out.push(rollGear(row.gear, false, rarityWeights('mob', row.gear), 1));
      }
    } else if (row.set) {
      // BGS-1: additive — the boss's existing { c: 1, gear: N, boss: true } row is untouched, so
      // every balance assertion and TTB number stays green by construction.
      const piece = rollSetPiece(row.set, opts.char);
      if (piece) out.push(piece);
    } else {
      const q = row.q ? row.q[0] + Math.floor(Math.random() * (row.q[1] - row.q[0] + 1)) : 1;
      out.push({ b: row.base, q, s: 1 });
    }
  }
  return out;
}

export const ENDLESS_LEVEL_BASE = Object.freeze({ depths: 33, climb: CLIMB_LEVEL_BASE }); // depths: == server/depths.js scale.lv (asserted in test/gearladder.mjs)
const ENDLESS_ENTRY = [33, 6];  // [level, rung]: the Sunless Root's tier-6 mobs
const ENDLESS_TOP = [60, 7];    // the overworld's last level, tier-7 Shade mobs
const ENDLESS_LEVELS_PER_RUNG = 10;
export const ENDLESS_RUNG_CAP = TOP_TIER + LADDER_OFFSET.boss; // 13: the tier-7 standing boss
export function endlessRung(level) {
  const L = Number(level) || 0;
  const [l0, r0] = ENDLESS_ENTRY, [l1, r1] = ENDLESS_TOP;
  const r = L <= l1 ? r0 + (r1 - r0) * (Math.max(l0, L) - l0) / (l1 - l0) : r1 + (L - l1) / ENDLESS_LEVELS_PER_RUNG;
  return Math.min(ENDLESS_RUNG_CAP, r);
}
export function endlessTier(level) { return Math.min(TOP_TIER, Math.round(endlessRung(level))); }
// The mob-shaped row at a whole rung: a tier's mob row up to the top tier, then the top tier's shape
// below Heroic with the curve's Heroic and Legendary above it.
function mobRowAtRung(r) {
  if (r <= TOP_TIER) return rarityWeights('mob', r);
  const [c, s] = LADDER_BELOW.mob[TOP_TIER - 1];
  const [h, l] = LADDER_RUNGS[Math.min(LADDER_RUNGS.length, r) - 1];
  return [c, s, 100 - c - s - h, h - l, l];
}
export function endlessWeights(level) {
  const r = endlessRung(level), lo = Math.floor(r), f = r - lo;
  const a = mobRowAtRung(lo), b = mobRowAtRung(Math.min(ENDLESS_RUNG_CAP, lo + 1));
  return a.map((x, i) => x + (b[i] - x) * f);
}
// The names the rest of the server and the tests already use, now read off the ladder.
export const depthGearWeights = (landing) => endlessWeights(ENDLESS_LEVEL_BASE.depths + landing);
export const climbGearWeights = (bough) => endlessWeights(ENDLESS_LEVEL_BASE.climb + bough);

// One endless trash kill: the mode's table with its gear row set to the level's tier, the killer's
// own gear chance boosted by the Dare (+20% per stack, P7-5) and the Daily Dive / First Light (x1.25
// on the day's first delve or climb; `diveBonus` is the one session field both modes share, plan
// §3.7). `level` is the mob's own fought level (enemies.js passes e.lv); the default is the mode's.
function rollEndlessLoot(dropTable, level, dareStacks, diveBonus) {
  const bonus = (1 + 0.2 * dareStacks) * diveBonus;
  const tier = endlessTier(level);
  const table = dropTable.map((row) => (row.gear ? { ...row, gear: tier, c: Math.min(1, row.c * bonus) } : row));
  return rollDrops(table, { weights: endlessWeights(level), span: 1 });
}
const DEPTH_DROP_TABLE = [
  { c: 0.16, gear: true },                  // gear: the ladder's row and tier for the landing's level
  { c: 0.12, base: 'redBerry', q: [1, 2] }, // a little sustain for the long dive down
  { c: 0.05, base: 'returnScroll' },        // WP-2E: the deep is exactly where a scroll home matters most
  { c: 0.01, base: 'returnScroll2' },
];
export function rollDepthLoot(landing, dareStacks = 0, diveBonus = 1, level = ENDLESS_LEVEL_BASE.depths + landing) {
  return rollEndlessLoot(DEPTH_DROP_TABLE, level, dareStacks, diveBonus);
}

// Warden loot (P7-5): one guaranteed Heroic+ piece, the deep elite's chase reward, and the top of
// each endless mode at every depth: its rarity sits above any trash row the ladder can reach
// (trash stops at the tier-7 standing boss's 55/14), and it pays the level's item tier EXACTLY,
// as a boss does, where trash pays N-1 to N. (It used to draw any tier 1 to 6.)
// (BGS-4: "Epic" is not a tier in this game; WARDEN_RARITY_WEIGHTS below is Heroic 80 / Legendary 20.)
export const WARDEN_RARITY_WEIGHTS = [0, 0, 0, 80, 20];
export function rollWardenLoot(level = ENDLESS_LEVEL_BASE.depths) {
  return [rollGear(endlessTier(level), false, WARDEN_RARITY_WEIGHTS, true)];
}

const CLIMB_DROP_TABLE = [
  { c: 0.16, gear: true },
  { c: 0.12, base: 'redBerry', q: [1, 2] },  // a little sustain for the long way up
  { c: 0.05, base: 'returnScroll' },          // a scroll home matters as much up here as down there
  { c: 0.01, base: 'returnScroll2' },
];
export function rollClimbLoot(bough, dareStacks = 0, diveBonus = 1, level = ENDLESS_LEVEL_BASE.climb + bough) {
  return rollEndlessLoot(CLIMB_DROP_TABLE, level, dareStacks, diveBonus);
}

// THE REGALIA CHASE, and it is the single best reward idea in the plan (§3.8). Stated plainly
// because it is the one reward decision the plan says an owner should sign off on rather than let a
// worker infer, and it is signed off by shipping: the bough-25 milestone hoard, and every Empty
// Above milestone above it, carries a small explicit chance at ONE Stormcrown's Regalia piece.
//
// WHY. Stormcrown's Regalia is the apex set, modal Legendary, locked to ONE boss on a 900-second
// respawn (server/enemies.js stormcrown). A player missing one piece of four has exactly one thing
// to do: kill the same eagle again, every fifteen minutes, forever. That is the problem Greater
// Rifts were invented to solve, and it is what gives the Climb an identity as a reward loop that is
// not just "more loot": it is the deterministic path to the one set the finite game gates behind a
// respawn timer. It also gives "Stormcrown's Get" at bough 20 a reason to exist five boughs early.
//
// WHAT IT IS NOT. It is NOT the boss set path. Climb wardens are never boss:true, so they cannot
// roll a set piece through rollDrops' `set` row, and that stays correct: an endless mode that handed
// out set pieces from trash would trivialise seven authored bosses. This is a CHEST roll, gated on a
// milestone bough deep enough that reaching it is itself the achievement, and it rolls through
// sets.js's own rollSetPiece with the set's own rarity row and its own dupe protection (pick a slot
// you do not already hold), so "hold three, get the fourth" is the pity mechanic for free.
//
// 25 is the floor because it is the first Empty Above milestone (plan §3.3), and the chance is small
// because the hoard is already a T6 hoard: this is the cherry, not the meal.
export const CLIMB_REGALIA_SET = 'stormcrown';
export const CLIMB_REGALIA_FROM_BOUGH = 25;
const CLIMB_REGALIA_CHANCE = 0.08;
export function rollClimbMilestone(bough, char) {
  const N = Math.floor(bough);
  if (!(N >= CLIMB_REGALIA_FROM_BOUGH && N % 5 === 0)) return [];
  if (Math.random() >= CLIMB_REGALIA_CHANCE) return [];
  const piece = rollSetPiece(CLIMB_REGALIA_SET, char);
  return piece ? [piece] : [];
}

// ---------------------------------------------------------------------------
// Ground loot
// ---------------------------------------------------------------------------

const LOOT_OWNED_MS = 30000;
const LOOT_DESPAWN_MS = 90000;

// elev: the layer the loot sits on — defaults to the ground layer at (x,z);
// player drops pass their own elevation so deck drops stay on the deck.
export function dropLoot(zone, item, x, z, ownerId, elev) {
  const loot = {
    id: nid(),
    item,
    x: round2(x + (Math.random() - 0.5) * 1.6),
    z: round2(z + (Math.random() - 0.5) * 1.6),
    ownerId: ownerId || 0,
    ownerUntil: Date.now() + LOOT_OWNED_MS,
    despawnAt: Date.now() + LOOT_DESPAWN_MS,
  };
  loot.elev = elev !== undefined ? round2(elev) : heightAtWorld(zone.dungeon, loot.x, loot.z);
  zone.loots.set(loot.id, loot);
  broadcastZone(zone.id, { t: 'ev', k: 'loot+', loot: publicLoot(loot) });
  return loot;
}

export function publicLoot(l) {
  return { id: l.id, item: l.item, x: l.x, z: l.z, elev: l.elev || 0, ownerId: l.ownerId, ownerUntil: l.ownerUntil };
}

export function removeLoot(zone, id, byId) {
  if (zone.loots.delete(id)) {
    broadcastZone(zone.id, { t: 'ev', k: 'loot-', id, by: byId || 0 });
  }
}
