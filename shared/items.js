// Shared item system. An item instance is { b: baseId, r: rarity, s: seed, q: qty }.
// Stats, affixes, names, and visuals all derive deterministically from that tuple,
// so the server and every client agree without ever exchanging full item data.

import { mulberry32 } from './dungeon.js';
// BGS-1: the boss gear-set table. Cycle-safe — sets.js only reads AFFIXES inside a function, and
// the only call into it from here is inside gearTotals (never at module top level).
import { setBonuses } from './sets.js';

// PB-5: rarity compression — mults 1.0/1.25/1.55/1.95/2.5 → 1.0/1.2/1.4/1.65/1.95 so a lucky
// drop no longer eclipses two whole tiers (rarity stays exciting, tiers stay meaningful). Mythic
// (2.3) joins as a 6th row with P8. price/affixes columns unchanged (prices are the acorn sink).
export const RARITIES = [
  { key: 'common', name: 'Common', color: '#cfcfcf', mult: 1.0, affixes: 0, price: 25 },
  { key: 'sturdy', name: 'Sturdy', color: '#6fdc6f', mult: 1.2, affixes: 1, price: 60 },
  { key: 'fine', name: 'Fine', color: '#5ab0ff', mult: 1.4, affixes: 1, price: 150 },
  { key: 'heroic', name: 'Heroic', color: '#c478ff', mult: 1.65, affixes: 2, price: 400 },
  { key: 'legendary', name: 'Legendary', color: '#ffc83d', mult: 1.95, affixes: 3, price: 1000 },
];

// slot: weapon | head | body | charm | consumable | material
export const BASES = {
  // --- weapons (dmg per hit, spd = attacks/sec multiplier on the 450ms base) ---
  twigSword: { slot: 'weapon', name: 'Twig Sword', dmg: 9, spd: 1.0, tier: 1 },
  thornDagger: { slot: 'weapon', name: 'Thorn Dagger', dmg: 7, spd: 1.35, tier: 1 },
  // PB-4: DPS-honest tiers — each tier ≈ +30-35% Common weapon DPS (dmg×spd/0.45) over the last:
  // T1≈20 · T2≈27 · T3≈36 · T4≈48 · T5≈65 · T6≈85 (master plan §2.6, WP-4E extends the ladder for
  // Act II's Sunless Root apex). Ranged sit ~15% under their tier.
  // WP-5F (#42): `vs` is a situational damage niche keyed by dmgCategory. On a MELEE weapon a
  // slam/aoe key never touches its own basic swing (that's 'melee') — it only rewards the matching
  // ABILITY (belly-flop = slam, tail-sweep = aoe), so it's a genuine "bring the right tool" reason to
  // keep an older weapon around, not a flat buff. damageEnemy stacks it AFTER the enemy vuln.
  acornMace: { slot: 'weapon', name: 'Acorn Mace', dmg: 15, spd: 0.8, tier: 2, vs: { slam: 1.25 } }, // heavy head — splinters shells (pairs with belly-flop + the dungbeetle crack)
  pineconeFlail: { slot: 'weapon', name: 'Pinecone Flail', dmg: 25, spd: 0.65, tier: 3, vs: { aoe: 1.2 } }, // wide arc — clears swarms (pairs with tail-sweep)
  oakCrusher: { slot: 'weapon', name: 'Oakheart Crusher', dmg: 29, spd: 0.75, tier: 4, vs: { slam: 1.2 } }, // crushing blow — a higher-tier slam option
  moonpiercer: { slot: 'weapon', name: 'Moonpiercer', dmg: 36, spd: 0.8, tier: 5 }, // canopy apex — the Moon-Owl's chase reward
  rootpiercer: { slot: 'weapon', name: 'Rootpiercer', dmg: 48, spd: 0.8, tier: 6 }, // Sunless Root apex — the Heartrot's chase reward
  // ACT IV / THE SHADE (act-scaling §3.3): the T7 rung. Its numbers are DERIVED from the ladder's
  // own step (DPS ×1.33, head +4hp/+1def, body +7hp/+2def), not invented: 64 × 0.8 / 0.45 = 113.8
  // against the T7 target of 113, which is 0.7% off and well inside the ±15% band both
  // test/gearsets.mjs and balance-report --assert enforce. The rung exists because at T6 the whole
  // game above Stormcrown has 322 HP of boss-TTK headroom left, so Act IV cannot be authored on it.
  shadepiercer: { slot: 'weapon', name: 'Shadepiercer', dmg: 64, spd: 0.8, tier: 7 },
  bogtooth: { slot: 'weapon', name: 'Bogtooth', dmg: 7, spd: 1.35, tier: 1 }, // The Wallow — copies thornDagger's numbers
  thornward: { slot: 'weapon', name: 'Thornward', dmg: 15, spd: 0.8, tier: 2, vs: { slam: 1.25 } }, // Bramble Ward — copies acornMace (vs verbatim, so the tooltip niche stays honest)
  silkspinner: { slot: 'weapon', name: 'Silkspinner', dmg: 22, spd: 0.6, tier: 3, ranged: true, range: 8, proj: 'pinecone' }, // Broodsilk — copies pineconeLobber
  stormtalon: { slot: 'weapon', name: 'Stormtalon', dmg: 48, spd: 0.8, tier: 6 }, // Stormcrown's Regalia — copies rootpiercer's numbers
  shadetooth: { slot: 'weapon', name: 'Shadetooth', dmg: 64, spd: 0.8, tier: 7 }, // Graveclaw's Shroud — copies shadepiercer's numbers
  // --- ranged weapons (hit one target at distance; lower DPS than melee of the
  // same tier — you trade power for safety). range = world units, proj = visual.
  acornSling: { slot: 'weapon', name: 'Acorn Slingshot', dmg: 8, spd: 0.9, tier: 1, ranged: true, range: 9, proj: 'acorn' },
  twigBow: { slot: 'weapon', name: 'Twig Bow', dmg: 12, spd: 0.85, tier: 2, ranged: true, range: 11, proj: 'arrow' },
  pineconeLobber: { slot: 'weapon', name: 'Pinecone Lobber', dmg: 22, spd: 0.6, tier: 3, ranged: true, range: 8, proj: 'pinecone' },
  // Boomerang: a slow, heavy throw that sweeps a wide arc and strikes EVERY enemy
  // in range before curving back (AoE). Low swing speed balances the multi-hit.
  boomerang: { slot: 'weapon', name: 'Oak Boomerang', dmg: 11, spd: 0.55, tier: 2, ranged: true, range: 7, proj: 'boomerang', aoe: true },
  amberFang: { slot: 'weapon', name: 'Amber Fang', dmg: 16, spd: 1.0, tier: 3 },
  thistleBow: { slot: 'weapon', name: 'Thistle Bow', dmg: 22, spd: 0.85, tier: 4, ranged: true, range: 11, proj: 'arrow' },
  geodeMaul: { slot: 'weapon', name: 'Geode Maul', dmg: 45, spd: 0.65, tier: 5, vs: { slam: 1.2 } },
  emberThorn: { slot: 'weapon', name: 'Ember Thorn', dmg: 28, spd: 1.35, tier: 6 },
  duskBow: { slot: 'weapon', name: 'Dusk Bow', dmg: 51, spd: 0.85, tier: 7, ranged: true, range: 11, proj: 'arrow' },
  // --- head ---
  leafCap: { slot: 'head', name: 'Leaf Cap', hp: 8, def: 1, tier: 1 },
  mossHood: { slot: 'head', name: 'Moss Hood', hp: 12, def: 2, tier: 2 },
  nutshellHelm: { slot: 'head', name: 'Nutshell Helm', hp: 16, def: 3, tier: 3 },
  oakenHelm: { slot: 'head', name: 'Oaken Helm', hp: 19, def: 4, tier: 4 }, // PB-4: fills the T4 armor hole (T3→T5 gap)
  moonscaleHood: { slot: 'head', name: 'Moonscale Hood', hp: 22, def: 5, tier: 5 },
  rootscaleHood: { slot: 'head', name: 'Rootscale Hood', hp: 25, def: 6, tier: 6 },
  shadescaleHood: { slot: 'head', name: 'Shadescale Hood', hp: 29, def: 7, tier: 7 }, // T7 rung (+4 hp / +1 def on rootscaleHood, the ladder's own step)
  // BGS-1 set heads (stats copied from the tier's built-in; BGS-ART gave each its own silhouette)
  wartcrown: { slot: 'head', name: 'Wartcrown', hp: 8, def: 1, tier: 1 },
  briarhelm: { slot: 'head', name: 'Briar Helm', hp: 12, def: 2, tier: 2 },
  broodmask: { slot: 'head', name: 'Broodmask', hp: 16, def: 3, tier: 3 },
  galehood: { slot: 'head', name: 'Gale Hood', hp: 25, def: 6, tier: 6 }, // copies rootscaleHood's numbers
  shroudhelm: { slot: 'head', name: 'Shroudhelm', hp: 29, def: 7, tier: 7 }, // copies shadescaleHood's numbers
  foxgloveHood: { slot: 'head', name: 'Foxglove Hood', hp: 16, def: 3, tier: 3 },
  sunpetalHelm: { slot: 'head', name: 'Sunpetal Helm', hp: 22, def: 5, tier: 5 },
  knightHelm: { slot: 'head', name: 'Knight\'s Helm', hp: 19, def: 4, tier: 4 },
  emberHelm: { slot: 'head', name: 'Emberhorn Helm', hp: 25, def: 6, tier: 6 },
  // --- body ---
  mossCloak: { slot: 'body', name: 'Moss Cloak', hp: 14, def: 2, tier: 1 },
  barkVest: { slot: 'body', name: 'Bark Vest', hp: 20, def: 4, tier: 2 },
  nutshellPlate: { slot: 'body', name: 'Nutshell Plate', hp: 28, def: 6, tier: 3 },
  oakenPlate: { slot: 'body', name: 'Oaken Plate', hp: 34, def: 7, tier: 4 }, // PB-4: fills the T4 armor hole
  moonscaleMantle: { slot: 'body', name: 'Moonscale Mantle', hp: 40, def: 9, tier: 5 },
  rootscaleMantle: { slot: 'body', name: 'Rootscale Mantle', hp: 46, def: 11, tier: 6 },
  shadescaleMantle: { slot: 'body', name: 'Shadescale Mantle', hp: 53, def: 13, tier: 7 }, // T7 rung (+7 hp / +2 def on rootscaleMantle)
  // BGS-1 set bodies (stats copied from the tier's built-in; BGS-ART gave each its own silhouette)
  wallowhide: { slot: 'body', name: 'Wallowhide', hp: 14, def: 2, tier: 1 },
  bramblevest: { slot: 'body', name: 'Bramble Vest', hp: 20, def: 4, tier: 2 },
  silkweave: { slot: 'body', name: 'Silkweave', hp: 28, def: 6, tier: 3 },
  thunderplume: { slot: 'body', name: 'Thunderplume', hp: 46, def: 11, tier: 6 }, // copies rootscaleMantle's numbers
  shroudmantle: { slot: 'body', name: 'Shroudmantle', hp: 53, def: 13, tier: 7 }, // copies shadescaleMantle's numbers
  rangerCoat: { slot: 'body', name: 'Ranger Coat', hp: 28, def: 6, tier: 3 },
  sunpetalPlate: { slot: 'body', name: 'Sunpetal Plate', hp: 40, def: 9, tier: 5 },
  knightPlate: { slot: 'body', name: 'Knight\'s Plate', hp: 34, def: 7, tier: 4 },
  emberPlate: { slot: 'body', name: 'Emberscale Plate', hp: 46, def: 11, tier: 6 },
  // --- tail charms (affix-only) ---
  tuftCharm: { slot: 'charm', name: 'Tuft Charm', tier: 1, fixedAffix: 'ms' },
  sapCharm: { slot: 'charm', name: 'Sap Charm', tier: 1, fixedAffix: 'regen' },
  berryCharm: { slot: 'charm', name: 'Berry Charm', tier: 2, fixedAffix: 'find' },
  heartOfOak: { slot: 'charm', name: 'Heart of the Oak', tier: 4, fixedAffix: 'all' },
  lunarCharm: { slot: 'charm', name: 'Lunar Charm', tier: 5, fixedAffix: 'all' },
  heartrootCharm: { slot: 'charm', name: 'Heartroot Charm', tier: 6, fixedAffix: 'lifesteal' }, // the Heartrot's own rot turned to sustain
  // The T7 apex charm, in the heartOfOak (T4) / lunarCharm (T5) mold: `fixedAffix: 'all'` is the
  // apex-charm pattern, and it is no exploit surface because CUSTOM_AFFIX_KEYS bans 'all' on a
  // custom item (below, and server/items-store.js), so only a built-in can carry it.
  shadeheartCharm: { slot: 'charm', name: 'Shadeheart Charm', tier: 7, fixedAffix: 'all' },
  // Graveclaw's Shroud's charm. Unlike stormfeather (a cosmetic trophy with no tier and no affix,
  // which is why rollSetPiece treats it as always-owned), this one is a real T7 charm: the Shroud
  // has no 100%-drop trophy of its own, so its fourth piece has to be a piece. It copies
  // shadeheartCharm's tier and fixed affix exactly, which is the BGS-1 stat-for-stat rule.
  watchereye: { slot: 'charm', name: 'Watcher Eye', tier: 7, fixedAffix: 'all' },
  wandererCharm: { slot: 'charm', name: "Wanderer's Charm", tier: 3, fixedAffix: 'xp' }, // traveling-merchant exclusive
  // BGS-1 set charms. These close the T3 charm hole too (GEAR_BY_TIER.charm has no tier-3/4 row —
  // plan §1.5). BGS-ART gave each one its OWN CHARM_SHAPES family (pebble / thistle / eggsac) — as
  // `sapCharm`/`berryCharm` archetypes they were a drop and two identical berry clusters, so the
  // three new charms still looked like each other and like the shipped T1/T2 charms.
  toadstone: { slot: 'charm', name: 'Toadstone', tier: 1, fixedAffix: 'regen' },
  thistlecharm: { slot: 'charm', name: 'Thistle Charm', tier: 2, fixedAffix: 'find' },
  broodcharm: { slot: 'charm', name: 'Brood Charm', tier: 3, fixedAffix: 'crit' },
  bauble: { slot: 'charm', name: 'Lucky Bauble', stack: 1, price: 5 },
  // W10-B/E8 — the DAWNSTONE (E5): the summit ritual's trophy, in the bauble's cosmetic mold —
  // no fixed affix, no tier (zero balance impact), its seed picking one dawn color (rose/gold/
  // violet) at render (actors.js). First-summit of the Sunthrone grants it (the First Drey quest).
  dawnstone: { slot: 'charm', name: 'Dawnstone', stack: 1, price: 5 },
  // W10-B/E9 — the STORMFEATHER: Stormcrown's trophy, the spur superboss's answer to the Dawnstone.
  // Same cosmetic mold (no affix, no tier); its seed picks one storm hue (steel/gold) at render.
  stormfeather: { slot: 'charm', name: 'Stormfeather', stack: 1, price: 5 },
  // --- consumables ---
  torch: { slot: 'consumable', name: 'Pocket Torch', buff: 'light', buffSecs: 180, stack: 5, price: 6 },
  redBerry: { slot: 'consumable', name: 'Red Berry', heal: 15, stack: 20, price: 5 },
  // tiered healing berries foraged in the deeper zones (player HP scales with level)
  brambleBerry: { slot: 'consumable', name: 'Bramble Berry', heal: 35, stack: 20, price: 14 },
  emberBerry: { slot: 'consumable', name: 'Ember Berry', heal: 60, stack: 20, price: 28 },
  moonBerry: { slot: 'consumable', name: 'Moonberry', heal: 80, hot: 45, hotSecs: 6, stack: 15, price: 55 },
  moonbloomTonic: { slot: 'consumable', name: 'Moonbloom Tonic', heal: 50, hot: 50, hotSecs: 8, stack: 10, price: 40 }, // traveling-merchant exclusive
  hazelnutPaste: { slot: 'consumable', name: 'Hazelnut Paste', hot: 40, hotSecs: 8, stack: 20, price: 12 },
  honeycomb: { slot: 'consumable', name: 'Honeycomb Chunk', fullHeal: true, cooldown: 60, stack: 5, price: 30 },
  spruceSap: { slot: 'consumable', name: 'Spruce Sap', buff: 'regen', buffSecs: 60, stack: 20, price: 10 },
  toadstoolNibble: { slot: 'consumable', name: 'Toadstool Nibble', buff: 'dmg', buffSecs: 30, backlash: 5, stack: 20, price: 8 },
  returnScroll: { slot: 'consumable', name: 'Drey Return Scroll', warp: 'drey', stack: 5, price: 20 },
  // WP-2E (#50): the L2 scroll — 9x the L1 price — opens a two-way portal: you warp home AND a
  // temp return portal opens in the Drey near your arrival spot, so you can step back to exactly
  // where you left off. `twoWay` is read by handleUseItem's warp branch (server/game.js).
  returnScroll2: { slot: 'consumable', name: 'Greater Return Scroll', warp: 'drey', twoWay: true, stack: 5, price: 180 },
  // SECOND TOWN P1: the Boughmarket portal-scroll target — warps to the endgame artisan hub
  // (warp is read by handleUseItem's warp branch, exactly like the Drey scrolls). Sold only by
  // Wick in the Boughmarket, so buying it already proves you've reached the town.
  boughmarketScroll: { slot: 'consumable', name: 'Boughmarket Scroll', warp: 'boughmarket', stack: 5, price: 140 },
  // P13-2 WP-3J: the third warp target. Sold only by the Outfitter at the Summit Hold, so owning
  // one already proves you walked the Rootway. Priced above the market scroll because it lands
  // you a door higher — at the last hearth before the climb rather than at the foot of it.
  //
  // Hard prerequisite, already shipped as WP-2D: the warp toast derives its destination from
  // ZONE_DEFS[base.warp].name. Before that fix every warp item's toast said "the Drey", so a
  // THIRD scroll would have told a squirrel standing in the Summit Hold that they were already
  // home in a town twenty zones away.
  summitScroll: { slot: 'consumable', name: 'Summit Hold Scroll', warp: 'summithold', stack: 5, price: 160 },
  // --- materials ---
  scrap: { slot: 'material', name: 'Nutshell Scrap', stack: 50, price: 2 },
  fiber: { slot: 'material', name: 'Silk Fiber', stack: 50, price: 3 },
  sapGlob: { slot: 'material', name: 'Sap Glob', stack: 50, price: 4 },
  shinyButton: { slot: 'material', name: 'Shiny Button', stack: 50, price: 8 },
  parcel: { slot: 'material', name: 'Sealed Parcel', stack: 1, price: 0 },
};

export const AFFIXES = {
  ms: { name: 'of the Wind', stat: 'moveSpeed', perTier: 0.03, fmt: (v) => `+${Math.round(v * 100)}% move speed` },
  regen: { name: 'of the Spring', stat: 'regen', perTier: 0.35, fmt: (v) => `+${v.toFixed(1)} HP/s regen` },
  find: { name: 'of the Forager', stat: 'findRadius', perTier: 0.5, fmt: (v) => `+${v.toFixed(1)} pickup radius` },
  xp: { name: 'of Wisdom', stat: 'xpBonus', perTier: 0.04, fmt: (v) => `+${Math.round(v * 100)}% XP` },
  lifesteal: { name: 'of the Leech', stat: 'lifesteal', perTier: 0.03, fmt: (v) => `+${Math.round(v * 100)}% lifesteal` },
  crit: { name: 'of the Eagle', stat: 'critChance', perTier: 0.015, fmt: (v) => `+${(v * 100).toFixed(1)}% critical strike` },
};
const AFFIX_KEYS = Object.keys(AFFIXES);

export function isEquippable(item) {
  const slot = BASES[item.b]?.slot;
  return slot === 'weapon' || slot === 'head' || slot === 'body' || slot === 'charm';
}

// Base swing time in seconds at speed multiplier 1.0 (matches the server's
// 450ms attack cooldown).
export const BASE_SWING_SECS = 0.45;

// Deterministic derived stats for an item instance. MMO-standard math:
// weapons roll a min–max damage range (each swing rolls within it) and show
// DPS = avg / swing time; armor is a rating that mitigates by percentage.
export function itemStats(item) {
  const base = BASES[item.b];
  if (!base) return null;
  const rarity = RARITIES[item.r || 0];
  const rand = mulberry32((item.s || 1) >>> 0);
  const out = { slot: base.slot, base, rarity, affixes: [] };

  if (base.slot === 'weapon') {
    const avg = base.dmg * rarity.mult * (0.9 + rand() * 0.2);
    out.dmgMin = Math.max(1, Math.round(avg * 0.82));
    out.dmgMax = Math.max(out.dmgMin + 1, Math.round(avg * 1.18));
    out.spd = base.spd;
    out.swingSecs = BASE_SWING_SECS / base.spd;
    out.dps = ((out.dmgMin + out.dmgMax) / 2) / out.swingSecs;
  } else if (base.slot === 'head' || base.slot === 'body') {
    out.hp = Math.round((base.hp || 0) * rarity.mult * (0.9 + rand() * 0.2));
    out.armor = Math.round((base.def || 0) * 10 * rarity.mult * (0.9 + rand() * 0.2));
  }

  if (base.slot === 'charm' || base.slot === 'weapon' || base.slot === 'head' || base.slot === 'body') {
    let keys = [];
    if (base.fixedAffix === 'all') {
      keys = ['ms', 'regen', 'find'];
    } else if (base.fixedAffix) {
      keys = [base.fixedAffix];
    }
    const extra = rarity.affixes - (base.slot === 'charm' ? Math.max(0, keys.length - 1) : 0);
    for (let i = 0; i < extra; i++) {
      const k = AFFIX_KEYS[Math.floor(rand() * AFFIX_KEYS.length)];
      if (!keys.includes(k)) keys.push(k);
    }
    if (base.slot !== 'charm') keys = keys.slice(0, rarity.affixes);
    const tier = base.tier || 1;
    const tierVal = tier + Math.min(item.r || 0, tier);
    for (const k of keys) {
      const a = AFFIXES[k];
      out.affixes.push({ key: k, stat: a.stat, value: a.perTier * tierVal, label: a.fmt(a.perTier * tierVal) });
    }
  }
  return out;
}

export function itemName(item) {
  const base = BASES[item.b];
  if (!base) return '???';
  const rarity = RARITIES[item.r || 0];
  const stats = itemStats(item);
  let name = base.name;
  if ((item.r || 0) > 0 && base.slot !== 'consumable' && base.slot !== 'material') {
    name = `${rarity.name} ${name}`;
    if (stats.affixes.length && !base.fixedAffix) name += ` ${AFFIXES[stats.affixes[0].key].name}`;
  }
  return name;
}

export function itemPrice(item) {
  const base = BASES[item.b];
  if (!base) return 0;
  if (base.slot === 'consumable' || base.slot === 'material') return (base.price || 1) * (item.q || 1);
  // Gear value scales with quality: the rarity sets the floor, then the item's own
  // roll adds variance — a hot-rolled, affix-laden piece fetches more than a flat
  // one of the same rarity, and the swing widens as rarity climbs. Deterministic
  // from the seed (mirrors itemStats), so server + every client agree on the price.
  const r = item.r || 0;
  const rollQ = mulberry32((item.s || 1) >>> 0)(); // 0..1, same draw that scales stats
  const affixCount = itemStats(item)?.affixes.length || 0;
  const spread = 0.10 + r * 0.06;                  // Common ±10% … Legendary ±34%
  const mult = (1 - spread) + rollQ * (spread * 2) + affixCount * 0.05;
  return Math.max(1, Math.round(RARITIES[r].price * mult));
}

export function maxStack(baseId) {
  return BASES[baseId]?.stack || 1;
}

export const GEAR_TOTAL_CAPS = Object.freeze({ moveSpeed: 0.15, xpBonus: 0.30 });
const CAP_EPS = 1e-9; // 0.03 * 5 is 0.15000000000000002 in floating point, which is AT the cap, not over it

// The raw, uncapped sum of every equipped piece plus set bonuses. gearTotals is this, capped.
function sumGear(equip) {
  const total = {
    dmgMin: 0, dmgMax: 0, spd: 1, armor: 0, hp: 0,
    moveSpeed: 0, regen: 0, findRadius: 0, xpBonus: 0, lifesteal: 0, critChance: 0,
  };
  for (const slot of ['weapon', 'head', 'body', 'charm']) {
    const item = equip?.[slot];
    if (!item) continue;
    const s = itemStats(item);
    if (!s) continue;
    if (s.dmgMin) {
      total.dmgMin += s.dmgMin;
      total.dmgMax += s.dmgMax;
    }
    if (s.spd) total.spd = s.spd;
    if (s.hp) total.hp += s.hp;
    if (s.armor) total.armor += s.armor;
    for (const a of s.affixes) total[a.stat] += a.value;
  }
  for (const b of setBonuses(equip)) {
    for (const a of b.affixes) total[a.stat] += a.value;
  }
  return total;
}

// Aggregate equipped-gear bonuses into a flat stat block for combat math, with GEAR_TOTAL_CAPS applied.
export function gearTotals(equip) {
  const total = sumGear(equip);
  for (const [stat, cap] of Object.entries(GEAR_TOTAL_CAPS)) if (total[stat] > cap) total[stat] = cap;
  return total;
}

// The capped stats the gear runs PAST its cap, as { stat: rawTotal }; empty when nothing is capped.
// For display only (the Specs sheet's and the tooltip's "(capped)"), never for combat math.
export function cappedGearStats(equip) {
  const raw = sumGear(equip);
  const out = {};
  for (const [stat, cap] of Object.entries(GEAR_TOTAL_CAPS)) if (raw[stat] > cap + CAP_EPS) out[stat] = raw[stat];
  return out;
}

// The tooltip's cap lines for one item: for each capped stat the item itself carries, a short line
// when wearing it (in its own slot, over whatever is there now) would put the total past the cap.
const CAP_LABELS = { moveSpeed: 'move speed', xpBonus: 'XP bonus' };
export function gearCapNotes(item, equip) {
  const slot = BASES[item?.b]?.slot;
  if (slot !== 'weapon' && slot !== 'head' && slot !== 'body' && slot !== 'charm') return [];
  const st = itemStats(item);
  if (!st) return [];
  const over = cappedGearStats({ ...(equip || {}), [slot]: item });
  const notes = [];
  for (const [stat, cap] of Object.entries(GEAR_TOTAL_CAPS)) {
    if (over[stat] === undefined || !st.affixes.some((a) => a.stat === stat)) continue;
    notes.push(`With this on: ${CAP_LABELS[stat] || stat} +${Math.round(cap * 100)}% (capped)`);
  }
  return notes;
}

// MMO-standard armor mitigation with diminishing returns, capped at 75%
// (the classic Armor / (Armor + K·AttackerLevel + C) curve, scaled to our
// level-1..15 world).
export function armorMitigation(armor, attackerLevel) {
  if (!armor || armor <= 0) return 0;
  return Math.min(0.75, armor / (armor + 12 * Math.max(1, attackerLevel) + 60));
}

// Unarmed squirrels still have paws.
export const FIST_DMG_MIN = 4;
export const FIST_DMG_MAX = 7;
export const BASE_CRIT = 0.05;
export const CRIT_MULT = 1.75;

export const ATTACK_POWER_PER_LEVEL = 2; // server/game.js rollPlayerHit(): apBonus = 2 * level
export const BASE_MOVE_SPEED = 7;        // server/game.js BASE_SPEED
export const SPRINT_MULT = 1.6;          // server/game.js SPRINT_MULT
export const BLOCK_MITIGATION = 0.6;     // server/game.js BLOCK_MITIGATION
export const DASH_COOLDOWN_MS = 7000;    // server/game.js DASH_COOLDOWN_MS

// Active abilities: level gate + cooldown + damage category (server/game.js ABILITIES). The
// category selects which weapon vs-niche (if any) boosts the ability's damage.
export const SPEC_ABILITIES = [
  { k: 'tailsweep', name: 'Tail Sweep', category: 'aoe', minLevel: 3, cdMs: 500, stam: 18 },
  { k: 'bellyflop', name: 'Belly Flop', category: 'slam', minLevel: 6, cdMs: 500, stam: 22 },
  { k: 'acorn-throw', name: 'Acorn Throw', category: 'ranged', minLevel: 1, cdMs: 1500 },
];

// Compute the full, TRUE stat sheet from data the client already holds:
//   c = { level, equip, hp, maxHp, stamina, maxStamina, xp, xpNeeded, acorns, deepest, dashUnlocked }
// Pure + deterministic (weapon rolls derive from the item seed via itemStats), so the test can
// pin exact DPS/mitigation. Nothing here is sent over the wire that sendStats doesn't already ship.
export function computeSpecs(c = {}) {
  const level = c.level || 1;
  const totals = gearTotals(c.equip || {});
  const capped = cappedGearStats(c.equip || {}); // GEAR_TOTAL_CAPS: which totals the sheet marks "(capped)"
  const ap = ATTACK_POWER_PER_LEVEL * level;

  // --- offense: effective per-hit damage = weapon roll (or fists) + attack power ---
  const wbase = c.equip?.weapon ? BASES[c.equip.weapon.b] : null;
  const weaponMin = totals.dmgMin || 0; // 0 = unarmed
  const weaponMax = totals.dmgMax || 0;
  const dmgMin = (weaponMin || FIST_DMG_MIN) + ap;
  const dmgMax = (weaponMax || FIST_DMG_MAX) + ap;
  const spd = totals.spd || 1;
  const swingSecs = BASE_SWING_SECS / spd;
  const dps = ((dmgMin + dmgMax) / 2) / swingSecs;
  const critChance = BASE_CRIT + (totals.critChance || 0);
  const effDps = dps * (1 + critChance * (CRIT_MULT - 1)); // long-run DPS incl. crit

  const abilities = SPEC_ABILITIES.map((a) => {
    const niche = wbase?.vs?.[a.category] || 1; // the equipped weapon's situational boost for this category
    return {
      k: a.k, name: a.name, category: a.category, minLevel: a.minLevel, cdMs: a.cdMs,
      unlocked: level >= a.minLevel,
      dmgMin: niche !== 1 ? Math.round(dmgMin * niche) : dmgMin,
      dmgMax: niche !== 1 ? Math.round(dmgMax * niche) : dmgMax,
      niche: niche !== 1 ? niche : null,
    };
  });

  // --- defense ---
  const armor = totals.armor || 0;
  const mitigation = armorMitigation(armor, level); // vs a SAME-level attacker (the label the sheet shows)

  // --- mobility ---
  const walkSpeed = BASE_MOVE_SPEED * (1 + (totals.moveSpeed || 0));
  const sprintSpeed = walkSpeed * SPRINT_MULT;

  return {
    offense: {
      weaponName: wbase ? wbase.name : 'Paws (unarmed)',
      ranged: !!wbase?.ranged, aoe: !!wbase?.aoe, weaponRange: wbase?.range || 0,
      weaponMin, weaponMax, attackPower: ap,
      dmgMin, dmgMax, spd, swingSecs, dps, critChance, critMult: CRIT_MULT, effDps,
      comboBonus: 1.5, // WP-5B bite-combo: every 3rd melee swing within the window lands +50% (passive)
      abilities,
    },
    defense: {
      armor, mitigation, attackerLevel: level,
      blockReduction: BLOCK_MITIGATION,
      hp: c.hp, maxHp: c.maxHp,
      regen: totals.regen || 0, lifesteal: totals.lifesteal || 0,
    },
    mobility: {
      moveSpeedBonus: totals.moveSpeed || 0,
      moveSpeedCapped: capped.moveSpeed !== undefined,
      walkSpeed, sprintSpeed,
      stamina: c.stamina, maxStamina: c.maxStamina,
      dashUnlocked: !!c.dashUnlocked, dashCooldownMs: DASH_COOLDOWN_MS,
    },
    progression: {
      level, xp: c.xp, xpNeeded: c.xpNeeded, acorns: c.acorns, deepest: c.deepest || 0,
      summited: !!c.summited, // W10-B/E8: reached the Sunthrone summit (the Specs "First Drey" line)
      mountainlord: !!c.mountainlord, // W10-B/E9: felled Stormcrown (the spur's 'Mountainlord' line)
      xpBonus: totals.xpBonus || 0, findRadius: totals.findRadius || 0,
      xpBonusCapped: capped.xpBonus !== undefined,
    },
  };
}

// C8: normalize an inventory/stash index from a client message. Any non-integer, negative,
// or out-of-range value collapses to -1 (inv[-1] === undefined → the existing `if (!item)`
// guards early-return). Behaviour is unchanged for legal 0..19 indices.
// CHEEKS (bags wave): `size` is now a parameter — the bag can grow past the 20-slot base (see
// BAG_SLOTS_* below), so callers that operate on a specific player's pack pass that pack's real
// length (p.char.inv.length) and stash callers keep the default 20. INV_SIZE stays the base/default
// so any caller that forgets the arg still bounds to the legacy 20 (safe, just can't reach new slots).
export const INV_SIZE = 20;
export const invSlot = (i, size = INV_SIZE) => (Number.isInteger(i) && i >= 0 && i < size ? i : -1);

// CHEEKS — upgradeable bag size ("cheek pouches"). The bag starts at BAG_SLOTS_DEFAULT and each
// crafted Cheek Pouch upgrade adds BAG_SLOTS_STEP, up to BAG_SLOTS_MAX. All three live here so the
// server (createSquirrel default, sanitize clamp, applyPouchUpgrade), the recipe, and the tests read
// one source of truth. The inv array length is kept equal to char.bagSlots at all times.
export const BAG_SLOTS_DEFAULT = 20;
export const BAG_SLOTS_MAX = 36; // 20 + 4 upgrades × 4 slots
export const BAG_SLOTS_STEP = 4;
// Clamp a persisted/edited bagSlots to the legal [default..max] window (a forged value can neither
// shrink the pack below the base nor balloon it past the cap). Floors non-numbers to the default.
export function clampBagSlots(v) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < BAG_SLOTS_DEFAULT) return BAG_SLOTS_DEFAULT;
  return n > BAG_SLOTS_MAX ? BAG_SLOTS_MAX : n;
}

// LARDER (bags wave): a material routes to the counter-based larder (char.larder = {baseId:count})
// instead of eating a bag slot. A "larder material" is a slot:'material' base that STACKS (reagents:
// scrap/fiber/sapGlob/shinyButton, stack 50). The lone stack-1 material — `parcel` (a quest delivery
// item) — is DELIBERATELY excluded: it must stay a carried, deliverable inventory item. Both server
// (addItem/countOf/removeQty routing, sanitize sweep) and client (Larder panel) read this predicate.
export function isLarderMaterial(baseId) {
  const b = BASES[baseId];
  return !!b && b.slot === 'material' && (b.stack || 1) > 1;
}

// ---------------------------------------------------------------------------
// WP-1: global custom ITEMS — the owner-authored store merged OVER the built-in BASES.
// ---------------------------------------------------------------------------
// This is the shared/materials.js applyCustomMaterials pattern, generalised from a color array to
// the BASES def dict. `export const BASES = {…}` is a const *binding* to a mutable object, so
// applyCustomItems MUTATES it in place — every module that imported BASES by reference (ui.js,
// loot.js, game.js, persistence.js) sees the merge with no re-import. A custom entry either
// OVERRIDES a built-in id (shadows it; the built-in stays the reset baseline) or ADDS a new id.
// Idempotent: each apply restores the pristine built-ins first, then re-layers the current custom
// set, so a live `itemsupdated` broadcast can call this repeatedly without accumulating stale
// entries (the paletteupdated-repeat property).
//
// HZ-Persist (the load-bearing boot-order invariant): loadItems() MUST run BEFORE
// persistence.load() sanitizes any character — cleanItem() (persistence.js) DROPS an item whose
// base isn't in BASES, so a custom base must already be merged before the first sanitizeChar, or
// every custom item is deleted from every inventory at boot and the loss is written to disk.

// One-time pristine snapshot of the built-in bases, captured at module load before any custom merge.
// Shallow-copy each def (defs are flat, plus a small `vs` object we also clone) so a restore can
// never be mutated by a later apply.
const BUILTIN_BASE_IDS = Object.keys(BASES);
const BUILTIN_BASES = {};
for (const id of BUILTIN_BASE_IDS) BUILTIN_BASES[id] = { ...BASES[id], ...(BASES[id].vs ? { vs: { ...BASES[id].vs } } : {}) };

// Is `id` one of the hardcoded built-in bases (as opposed to a custom NEW id)?
export function isBuiltinBase(id) { return Object.prototype.hasOwnProperty.call(BUILTIN_BASES, id); }
// The pristine built-in ids / a def snapshot — for the editor's "override a built-in" seed + the
// server's stat-cap derivation (both read the roster, never a live-mutated def).
export function builtinBaseIds() { return BUILTIN_BASE_IDS.slice(); }
export function builtinBaseDef(id) { const b = BUILTIN_BASES[id]; return b ? { ...b } : null; }

// Merge a custom-item store over the built-ins, in place. `store` is an array of custom defs
// [{ id, slot, name, tier, … }] (an {items:[…]} wrapper is tolerated). A def whose id is a built-in
// key OVERRIDES it; a fresh id is ADDED. Every merged custom def is tagged `custom:true` so the
// leaderboard-exclusion + editor read-only gates can spot it with one field lookup.
export function applyCustomItems(store) {
  // Drop any previously-merged NEW customs, then restore every built-in to pristine (undoing any
  // prior OVERRIDE) — Object.keys() is a snapshot, so deleting mid-iteration is safe.
  for (const id of Object.keys(BASES)) if (!isBuiltinBase(id)) delete BASES[id];
  for (const id of BUILTIN_BASE_IDS) BASES[id] = { ...BUILTIN_BASES[id], ...(BUILTIN_BASES[id].vs ? { vs: { ...BUILTIN_BASES[id].vs } } : {}) };
  const list = Array.isArray(store) ? store : (Array.isArray(store?.items) ? store.items : []);
  for (const entry of list) {
    if (!entry || typeof entry.id !== 'string' || !entry.id) continue;
    const { id, ...def } = entry;
    BASES[id] = { ...def, custom: true };
  }
}

// WP-2: per-slot/per-tier stat ceilings for a CUSTOM item, derived from the SHIPPED roster so a
// custom piece can never exceed its tier's built-in envelope by more than the ±15% band the
// balance-report `--assert` gate already allows. Both the server clamp (server/items-store.js) and
// the editor's live-bounds display (public/js/editor.js) call this, so the owner sees exactly the
// ceiling the server enforces. Weapons: common-rarity DPS (dmg*spd/BASE_SWING_SECS) ≤
// DPS_LADDER[tier]*1.15. Armor: hp/def ≤ 115% of the tier's built-in representative (the strongest
// built-in at that slot+tier — one per tier today, so this IS the TIER_SET representative).
// DPS_LADDER mirrors the master-plan §2.6 ladder already quoted in the weapons comment above
// (T1≈20 … T6≈85) and in scripts/balance-report.js; it is the target Common-roll weapon DPS per tier.
export const DPS_LADDER = { 1: 20, 2: 27, 3: 36, 4: 48, 5: 65, 6: 85, 7: 113 };
// THE TOP RUNG, DECLARED ONCE. Act IV's T7 wave moved six separate `6` clamps at once, which is the
// exact regression class server/loot.js:401-403 records for T5 (rollChest shipped clamped to
// min(5, tier) while a T6 chest row was live, so T6 chests silently paid T5 loot). Every clamp that
// means "the highest tier that exists" now reads this constant instead of a literal, so the next
// rung is one edit here and not a hunt: server/loot.js (rollChest), server/items-store.js,
// server/quests-store.js and scripts/balance-report.js all import it.
export const TOP_TIER = Math.max(...Object.keys(DPS_LADDER).map(Number));
export const CUSTOM_STAT_CAP_MULT = 1.15; // the exact ±15% band scripts/balance-report.js --assert uses
export const CUSTOM_SPD_MIN = 0.5, CUSTOM_SPD_MAX = 1.5; // a sane swing-speed window for custom weapons
export function customStatCaps(slot, tier) {
  const t = Math.max(1, Math.min(TOP_TIER, Math.floor(Number(tier) || 1)));
  if (slot === 'weapon') {
    return { dpsMax: (DPS_LADDER[t] || DPS_LADDER[TOP_TIER]) * CUSTOM_STAT_CAP_MULT, spdMin: CUSTOM_SPD_MIN, spdMax: CUSTOM_SPD_MAX };
  }
  if (slot === 'head' || slot === 'body') {
    let hp = 0, def = 0;
    for (const id of BUILTIN_BASE_IDS) {
      const b = BUILTIN_BASES[id];
      if (b.slot === slot && (b.tier || 1) === t) { hp = Math.max(hp, b.hp || 0); def = Math.max(def, b.def || 0); }
    }
    return { hpMax: Math.max(1, Math.round(hp * CUSTOM_STAT_CAP_MULT)), defMax: Math.max(1, Math.round(def * CUSTOM_STAT_CAP_MULT)) };
  }
  return {}; // charm — affix-only, no numeric stat envelope
}

// The affix keys a CUSTOM item may pin via `fixedAffix` (WP-2): every built-in affix EXCEPT the
// 'all' meta-key (the heartOfOak/lunar high-tier niche), so a low-tier custom can't smuggle a
// triple-affix. Custom items still roll their remaining affixes from rarity like any gear.
export const CUSTOM_AFFIX_KEYS = AFFIX_KEYS.slice();
