import { AFFIXES } from './items.js';

// The equippable slots, in the order a set's pieces are declared.
export const SET_SLOTS = ['weapon', 'head', 'body', 'charm'];

// name    — the set's display name (no em dashes: test/gearsets.mjs locks that).
// boss    — an ENEMY_TYPES key (server/enemies.js), always a `boss: true` def.
// tier    — the set's own tier. The 2/4-piece bonus is valued at AFFIXES[k].perTier * tier, NOT at
//           the item's base.tier + item.r the way itemStats() values a rolled affix, so the bonus
//           does not lurch every time you swap a Fine piece for a Heroic one (plan §3.1).
// bonus   — [2-piece affix key, 4-piece affix key] into AFFIXES. Each line is worth exactly ONE
//           affix roll — the game's own unit of power — so a full 4-piece set can never outgrow a
//           rarity step (RARITIES.affixes runs 0..3 across the ladder).
// rarity  — the set row's OWN drop-rarity weights, indexed like RARITIES. Deliberately NOT
//           BOSS_RARITY_WEIGHTS: that table guarantees Fine+ (GDD 3.4) and PB-6 tightened it on
//           purpose, so widening it was never an option. A separate row for a separate item class
//           carries its own weights, which is what lets the level-4 boss hand you a Common set and
//           the level-44 boss a Legendary one. Plan §3.3 names the SITE CARD each set anchors:
//           Wallow=Common, Bramble Ward=Sturdy, Broodsilk=Fine, Moonscale=Heroic,
//           Stormcrown's Regalia=Legendary. Four of those five are also the vector's modal
//           rarity; Stormcrown's is NOT, and the comment used to claim otherwise. Its weights
//           are [0,0,20,45,35], so the mode is Heroic at 45 and Legendary is the 35 tail. The
//           card it anchors and the rarity it most often drops are two different facts, and
//           only the first of them comes from the plan.
// pieces  — slot → base id. Every id must exist in BASES at that slot (test/gearsets.mjs).
export const SETS = {
  wallow: {
    name: 'The Wallow',
    boss: 'toadking',                // Old Warthopper, L4, The Sunlit Meadow
    tier: 1,
    bonus: ['regen', 'ms'],          // a wet hollow, and the speed to leave it
    rarity: [55, 30, 15, 0, 0],      // modal Common
    pieces: { weapon: 'bogtooth', head: 'wartcrown', body: 'wallowhide', charm: 'toadstone' },
  },
  brambleward: {
    name: 'Bramble Ward',
    boss: 'bramblewarden',           // The Bramble Warden, L5, The Bramblewood
    tier: 2,
    bonus: ['find', 'regen'],
    rarity: [20, 50, 25, 5, 0],      // modal Sturdy
    pieces: { weapon: 'thornward', head: 'briarhelm', body: 'bramblevest', charm: 'thistlecharm' },
  },
  broodsilk: {
    name: 'Broodsilk',
    boss: 'broodmother',             // The Broodmother, L9, The Tangled Warren
    tier: 3,
    bonus: ['crit', 'ms'],
    rarity: [5, 25, 50, 18, 2],      // modal Fine
    pieces: { weapon: 'silkspinner', head: 'broodmask', body: 'silkweave', charm: 'broodcharm' },
  },
  oakheart: {
    // Ships free: all four bases already existed. heartOfOak was in NO drop table at all before
    // this row, so the set is also the first drop source for the game's T4 charm (plan §1.5).
    name: 'Oakheart',
    boss: 'magpie',                  // The Magpie, L13, The Hollowed Roots
    tier: 4,
    bonus: ['regen', 'xp'],
    rarity: [0, 15, 45, 35, 5],
    pieces: { weapon: 'oakCrusher', head: 'oakenHelm', body: 'oakenPlate', charm: 'heartOfOak' },
  },
  moonscale: {
    // Ships free. items.js already calls moonpiercer "the Moon-Owl's chase reward"; this makes the
    // line true — before this row the weapon dropped from any T5 source and the owl guarded nothing.
    name: 'Moonscale',
    boss: 'moonowl',                 // The Moonowl, L15, The High Canopy
    tier: 5,
    bonus: ['ms', 'crit'],           // an owl's silent flight, then the strike
    rarity: [0, 8, 37, 45, 10],      // modal Heroic
    pieces: { weapon: 'moonpiercer', head: 'moonscaleHood', body: 'moonscaleMantle', charm: 'lunarCharm' },
  },
  heartroot: {
    // Ships free. lifesteal→regen is exactly what heartrootCharm's own fixedAffix already promises.
    name: 'Heartroot',
    boss: 'heartrot',                // The Heartrot, L31, The Sunless Root
    tier: 6,
    bonus: ['lifesteal', 'regen'],
    rarity: [0, 0, 25, 50, 25],
    pieces: { weapon: 'rootpiercer', head: 'rootscaleHood', body: 'rootscaleMantle', charm: 'heartrootCharm' },
  },
  stormcrown: {
    // The apex. Its charm is the one thing in the game that ALREADY did what this plan asks
    // everywhere: stormfeather is Stormcrown-locked at c:1 (server/enemies.js). It has no `tier`
    // and no affix by design (a cosmetic trophy), so rollSetPiece treats it as always-owned and
    // never rolls a rarity onto it — a Legendary stormfeather would sprout three random affixes.
    name: "Stormcrown's Regalia",
    boss: 'stormcrown',              // Stormcrown, the Golden Eagle, L44, The Aerie
    tier: 6,
    bonus: ['crit', 'ms'],           // the crit affix is literally named "of the Eagle"
    rarity: [0, 0, 20, 45, 35],      // modal HEROIC (45); Legendary is the 35 tail. See the
                                     // `rarity` note in the header: this set anchors the plan's
                                     // Legendary site card without being modally Legendary.
    pieces: { weapon: 'stormtalon', head: 'galehood', body: 'thunderplume', charm: 'stormfeather' },
  },
  // ACT IV — THE NEW APEX (act-scaling §3.4). Graveclaw's Shroud, off the capstone at level 60.
  //
  // STORMCROWN'S REGALIA DOES NOT MOVE TO TIER 7, and the reason is live characters rather than
  // tidiness. A set's bonus lines are valued at `AFFIXES[k].perTier * def.tier` (see setBonuses
  // below), so bumping stormcrown.tier from 6 to 7 would silently hand every existing four-piece
  // holder a 17 percent stronger set bonus at no acquisition cost. That is power creep applied
  // retroactively to shipped loot, which is the exact thing this table's header says it was built
  // to avoid. The Regalia keeps its tier AND its rarity row, and becomes the catch-up set, which
  // is the right role for the previous act's apex.
  //
  // The Shroud takes the modal-Legendary slot instead: 50 at the top against the Regalia's 35, so
  // the new apex is expressed where this table actually expresses apex-ness. All four pieces are
  // stat-for-stat copies of their T7 rung siblings, so the set costs no power by construction and
  // is worth chasing for the bonus and the look.
  graveclaw: {
    name: "Graveclaw's Shroud",
    boss: 'graveclaw',               // Graveclaw, L60, The Watcher's Throne
    tier: 7,
    bonus: ['lifesteal', 'crit'],    // the watch that feeds on what it watches
    rarity: [0, 0, 12, 38, 50],      // modal LEGENDARY, above Stormcrown's 35
    pieces: { weapon: 'shadetooth', head: 'shroudhelm', body: 'shroudmantle', charm: 'watchereye' },
  },
};

// base id → set id. Built ONCE at module load; no consumer pays for the reverse lookup.
const BASE_TO_SET = new Map();
for (const [setId, def] of Object.entries(SETS)) {
  for (const slot of SET_SLOTS) {
    const b = def.pieces[slot];
    if (b) BASE_TO_SET.set(b, setId);
  }
}

// The set a base belongs to, or null. (A base is in at most one set — test/gearsets.mjs locks it.)
export function setOf(baseId) {
  return BASE_TO_SET.get(baseId) || null;
}

// One set-bonus line, shaped EXACTLY like an itemStats().affixes entry, so gearTotals can add it
// into the same accumulator and the tooltip can render it with the same code.
function setAffix(key, tier) {
  const a = AFFIXES[key];
  if (!a) return null;
  const value = a.perTier * tier;
  return { key, stat: a.stat, value, label: a.fmt(value) };
}

export function setBonuses(equip) {
  if (!equip) return [];
  // Count DISTINCT base ids per set, so an owner override that moved a piece to another slot can
  // never make one item count twice.
  const seen = new Map(); // setId → Set of base ids
  for (const slot of SET_SLOTS) {
    const it = equip[slot];
    const b = it && it.b;
    if (!b) continue;
    const setId = BASE_TO_SET.get(b);
    if (!setId) continue;
    if (!seen.has(setId)) seen.set(setId, new Set());
    seen.get(setId).add(b);
  }
  const out = [];
  for (const [setId, bases] of seen) {
    const count = bases.size;
    if (count < 2) continue;
    const def = SETS[setId];
    const keys = count >= 4 ? def.bonus.slice(0, 2) : def.bonus.slice(0, 1);
    const affixes = keys.map((k) => setAffix(k, def.tier)).filter(Boolean);
    out.push({ setId, count, affixes });
  }
  return out;
}
