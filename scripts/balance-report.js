// Balance report: runs the REAL game formulas (items/enemies/armor/xp) and prints
// scaling tables — player power by tier/rarity, TTK/TTB per zone, gear-acquisition
// rates, and XP pacing. Run: node scripts/balance-report.js
//   --assert  → PB-2 CI tuning sheet: check every zone (incl. hollowdeep) against the
//               master plan §2.6 bands and exit non-zero on any hard FAIL. No tables.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BASES, RARITIES, itemStats, armorMitigation, BASE_CRIT, CRIT_MULT, FIST_DMG_MIN, FIST_DMG_MAX, DPS_LADDER, TOP_TIER, GEAR_TOTAL_CAPS } from '../shared/items.js';
import { ENEMY_TYPES } from '../server/enemies.js';
import { rarityWeights, LADDER_OFFSET, endlessWeights, endlessTier, ENDLESS_LEVEL_BASE, WARDEN_RARITY_WEIGHTS } from '../server/loot.js';
import { ZONE_DEFS } from '../shared/dungeon.js';
import { POPULATIONS } from '../server/zones.js';
import { nextXp, XP_KNEE } from '../server/game.js';

const ASSERT = process.argv.includes('--assert');
// Only run the report / assert side-effects when executed as a script — so a test can import the
// coverage helpers (below) without triggering the tables or process.exit.
const IS_MAIN = !!(process.argv[1] && process.argv[1].endsWith('balance-report.js'));
const r2 = (x) => Math.round(x * 100) / 100;
const r1 = (x) => Math.round(x * 10) / 10;

// Median-roll item stats (seed-averaged: run many seeds, take the mean).
function meanStats(b, r, n = 200) {
  let dps = 0, hp = 0, armor = 0;
  for (let s = 1; s <= n; s++) {
    const st = itemStats({ b, r, s: s * 2654435761 >>> 0 });
    if (st.dps) dps += st.dps;
    if (st.hp) hp += st.hp;
    if (st.armor) armor += st.armor;
  }
  return { dps: dps / n, hp: hp / n, armor: armor / n };
}

// A representative loadout: best melee weapon + head + body of the tier (charm ignored — affix-only).
const TIER_SET = {
  1: { w: 'twigSword', h: 'leafCap', b: 'mossCloak', lvl: 2 },
  2: { w: 'acornMace', h: 'mossHood', b: 'barkVest', lvl: 5 },
  3: { w: 'pineconeFlail', h: 'nutshellHelm', b: 'nutshellPlate', lvl: 8 },
  4: { w: 'oakCrusher', h: 'oakenHelm', b: 'oakenPlate', lvl: 13 }, // PB-4: real T4 armor
  5: { w: 'moonpiercer', h: 'moonscaleHood', b: 'moonscaleMantle', lvl: 15 },
  6: { w: 'rootpiercer', h: 'rootscaleHood', b: 'rootscaleMantle', lvl: 31 }, // WP-4E: Sunless Root apex (§4.1 row 3)
  // act-scaling §3.5: the T7 rung, tested at L52 — the middle of Act IV's 45-60 band, so the
  // representative player is the one actually standing in the Cold Marrow rather than at either end.
  7: { w: 'shadepiercer', h: 'shadescaleHood', b: 'shadescaleMantle', lvl: 52 },
};
const critMult = (c) => 1 + (BASE_CRIT + 0) * (CRIT_MULT - 1); // no crit affix assumed

// Per-tier target Common-roll weapon DPS (dmg×spd/0.45), ±15%. IMPORTED from shared/items.js rather
// than restated: this file used to carry its own copy of the six numbers, which is the two-copies-
// of-one-constant hazard server/depths.js:71-75 exists to beg the next reader not to repeat. One
// ladder, one place. The coverage tier-guard (below) reads it to check every Z tier maps to a rung.

// The per-zone balance sheet: each combat zone's mobs/boss + its tier band + onramp flag + the
// band's best instant berry. Module-scope (WP-4) so the coverage assertion can read it. onramp zones
// (meadow/cellar/bramblewood) are the gentle intro: their mobs may be trivial (no lower TTK floor)
// and their mini-bosses may be quick (no lower boss-TTK floor). Mid+ zones enforce the full bands.
const Z = {
  // ZONE REORDER: the meadow's band widened to [1,5] and its mix took a thornling for the top
  // of it. balance-coverage's invariant is only "present in SOME Z row", so thornling was
  // already covered by the bramblewood row and --assert would have stayed green with no edit —
  // but a L1-5 onramp zone containing thornlings should have its TTK band tested at tier 1 /
  // onramp: true, not only at the Bramblewood's tier 2. One word, real coverage.
  meadow:      { mobs: ['fieldmouse', 'dungbeetle', 'thornling'], boss: 'toadking', tier: 1, onramp: true,  bestHeal: 15 },
  bramblewood: { mobs: ['thornling', 'spiderling'],         boss: 'bramblewarden', tier: 2, onramp: true,  bestHeal: 35 },
  cellar:      { mobs: ['rat', 'spider'],                   boss: 'ratking',       tier: 2, onramp: true,  bestHeal: 35 },
  warren:      { mobs: ['spiderling', 'broodspider', 'bat'], boss: 'broodmother',  tier: 3, onramp: false, bestHeal: 60 },
  roots:       { mobs: ['rootling', 'thornbeast'],          boss: 'magpie',        tier: 4, onramp: false, bestHeal: 80 },
  canopy:      { mobs: ['hornet', 'shrike'],                boss: 'moonowl',       tier: 4, onramp: false, bestHeal: 80 },
  hollowdeep:  { mobs: ['rotgrub', 'gloomcrawler'],         boss: 'gnarl',         tier: 5, onramp: false, bestHeal: 80 },
  // WP-4B: The Rotheart (L21-27) — same T5 gear band as hollowdeep (master plan §4.1:
  // Zone 2 drops more of the same T5 bases, no new tier).
  rotheart:    { mobs: ['hollowed', 'blightspawn'],         boss: 'heartofhollowing', tier: 5, onramp: false, bestHeal: 80 },
  // WP-4C: The Sunless Root (L27-33) — the first T6 zone, but WP-4E (T6 gear/DPS_LADDER)
  // is a separate, not-yet-landed package. Testing against tier:5 (the best gear that
  // exists right now) is a deliberate interim choice, not an oversight — see this WP's
  // report. Re-point this row at a tier:6 TIER_SET entry once WP-4E lands, or this zone
  // stays validated against gear one tier below what it's actually tuned for.
  sunlessroot: { mobs: ['gravecap', 'rootwyrm'],            boss: 'heartrot',      tier: 5, onramp: false, bestHeal: 80 },
  // THE ELDERWOOD (W10-B / E8 "Elderwood fauna & the First Drey"): the finite, authored
  // ASCENT sibling of the infinite Depths, at the same L33 entry band. Its bestiary is now
  // the NATIVE sky fauna — coilrun (ambush snake) + peckwarden (ranged trunk-turret) — statted
  // straight to L33-40 (no pop.scale, like the Sunless Root's gravecap/rootwyrm), so these
  // rows read base ENEMY_TYPES stats directly. Each tier's ascent is boss-gated (E8):
  // the Coilmother / Sable the Trunkstalker / the Waxen Queen — checked against the
  // standard 25-75s boss-TTK band. Tested vs tier:6 gear (the Sunless Root apex).
  elderwood1: { mobs: ['coilrun'],               boss: 'coilmother', tier: 6, onramp: false, bestHeal: 80 },
  elderwood2: { mobs: ['coilrun'],               boss: 'sable',      tier: 6, onramp: false, bestHeal: 80 },
  elderwood3: { mobs: ['peckwarden', 'coilrun'], boss: 'waxenqueen', tier: 6, onramp: false, bestHeal: 80 },
  // The CANOPY CROWN (E8, levels 4-5): Crownreach's peckwardens/coilruns (native L37/L34) up
  // to the Sunthrone summit; the story-climax bosses Thornbeak the Impaler + Skyreaver the
  // Redtail against the standard 25-75s boss-TTK band. Tested vs tier:6 gear.
  elderwood4: { mobs: ['peckwarden', 'coilrun'], boss: 'thornbeak', tier: 6, onramp: false, bestHeal: 80 },
  elderwood5: { mobs: ['peckwarden'],            boss: 'skyreaver', tier: 6, onramp: false, bestHeal: 80 },
  // THE STONEBOUGH SPUR (E9/E10): the optional mountain wing, tuned ABOVE Skyreaver. Carrion
  // condors (native L41 carrion elites) circle all three; the Crossing is a bossless threshold;
  // Longshadow (★1) and Stormcrown the superboss (★2) sit at the top of the boss-TTK band. T6.
  stonebough: { mobs: ['condor'],                tier: 6, onramp: false, bestHeal: 80 },
  scarp:      { mobs: ['condor'], boss: 'longshadow', tier: 6, onramp: false, bestHeal: 80 },
  aerie:      { mobs: ['condor'], boss: 'stormcrown', tier: 6, onramp: false, bestHeal: 80 },
  // ACT IV — THE SHADE (act-scaling §3.5): the first tier-7 zones. These three rows and
  // TIER_SET[7]/DPS_LADDER[7] are what the coverage weld welds together — a tier:7 Z row landing
  // without the gear entry FAILs with the tier-guard's pointed message rather than passing against
  // the wrong loadout, which is the gate working as designed.
  //
  // `bestHeal` stays 80: the honeycomb is still the band's best instant heal and this wave adds no
  // consumable tier. All three bosses clear the advisory kill-threat WARN comfortably (Graveclaw,
  // the worst case, is 95 eDPS x 4.5 = 428 against a best heal of 80), so the report's warning
  // count is unchanged at three.
  shadegate:   { mobs: ['condor', 'stonewing'],     boss: 'flintmaw',     tier: 7, onramp: false, bestHeal: 80 },
  coldmarrow:  { mobs: ['stonewing', 'marrowgrub'], boss: 'marrowmother', tier: 7, onramp: false, bestHeal: 80 },
  watchthrone: { mobs: ['marrowgrub', 'palewatch'], boss: 'graveclaw',    tier: 7, onramp: false, bestHeal: 80 },
};

// WP-4: derive the balance gate's coverage from POPULATIONS. Returns a list of hard-FAIL messages:
//   (4A) every mob type placed in a POPULATIONS mix/packs must have a Z-row `mobs` entry — a
//        populated mob that skips balance is the HZ-Gate bug this welds shut;
//   (4B) every Z-row `tier` must map to a TIER_SET + DPS_LADDER entry — a zone at an unmapped tier
//        FAILs with a pointed message instead of crashing or passing against the wrong gear.
// Exported (with the tables) so the CI script AND a unit test can call it. Pure — no side effects.
export function coverageFailures(populations = POPULATIONS, z = Z, tierSet = TIER_SET, dpsLadder = DPS_LADDER) {
  const fails = [];
  const covered = new Set();
  for (const def of Object.values(z)) for (const m of def.mobs || []) covered.add(m);
  const placedBy = {}; // mob type -> [zoneId, …]
  for (const [zid, pop] of Object.entries(populations || {})) {
    for (const e of [...(pop.mix || []), ...(pop.packs || [])]) {
      if (e && e.type) (placedBy[e.type] ||= []).push(zid);
    }
  }
  for (const [mob, zones] of Object.entries(placedBy)) {
    if (!covered.has(mob)) fails.push(`mob '${mob}' is placed in POPULATIONS (${zones.join(', ')}) but has no balance Z-row — add it to scripts/balance-report.js Z (§2.6 in docs/CONTENT.md) or CI stays red`);
  }
  for (const [zid, def] of Object.entries(z)) {
    if (def.tier != null && (!tierSet[def.tier] || !dpsLadder[def.tier])) {
      fails.push(`zone '${zid}' declares tier ${def.tier} with no TIER_SET/DPS_LADDER entry — add the tier's representative loadout + target DPS first`);
    }
  }
  return fails;
}
export { Z, DPS_LADDER, TIER_SET };

export const LADDER_RATIO = LADDER_OFFSET.boss - LADDER_OFFSET.mob;
const STEPS = ['Sturdy+', 'Fine+', 'Heroic+', 'Legendary'];
const atLeast = (w) => { const tot = w.reduce((a, x) => a + x, 0); return [1, 2, 3, 4].map((r) => w.slice(r).reduce((a, x) => a + x, 0) / tot); };
export function ladderFailures(weightsOf = rarityWeights, { tiers = TOP_TIER, k = LADDER_RATIO } = {}) {
  const out = [];
  const fail = (rule, msg) => out.push({ rule, msg });
  const KINDS = ['mob', 'chest', 'quest', 'boss', 'bossFirst'];
  const S = {}; // kind -> tier -> survival shares
  for (const kind of KINDS) {
    S[kind] = [];
    for (let t = 1; t <= tiers; t++) {
      const w = weightsOf(kind, t);
      if (!Array.isArray(w) || w.length !== 5 || w.some((x) => !(x >= 0)) || Math.abs(w.reduce((a, x) => a + x, 0) - 100) > 1e-9) fail('sum', `${kind} tier ${t} is not five non-negative weights summing to 100 (${JSON.stringify(w)})`);
      S[kind][t] = atLeast(w);
    }
  }
  const E = 1e-12;
  for (const kind of KINDS) for (let t = 1; t < tiers; t++) for (let r = 0; r < 4; r++) {
    if (S[kind][t + 1][r] < S[kind][t][r] - E) fail('monotone', `${kind}: tier ${t + 1} pays less ${STEPS[r]} than tier ${t}`);
  }
  for (const kind of ['boss', 'bossFirst', 'mob']) for (let t = 1; t < tiers; t++) {
    const paysAny = S[kind][t][2] > E;
    if ((kind !== 'mob' || paysAny) && !(S[kind][t + 1][2] > S[kind][t][2] + E)) fail('climb', `${kind}: tier ${t + 1} does not pay more Heroic+ than tier ${t}`);
  }
  for (let t = 1; t <= tiers; t++) for (let r = 0; r < 4; r++) {
    for (const [hi, lo] of [['boss', 'mob'], ['bossFirst', 'boss']]) {
      const strict = r >= 2;
      if (strict ? !(S[hi][t][r] > S[lo][t][r] + E) : S[hi][t][r] < S[lo][t][r] - E) fail('boss>mob', `${hi} tier ${t} does not beat ${lo} tier ${t} on ${STEPS[r]}`);
    }
    for (const mid of ['chest', 'quest']) {
      if (S[mid][t][r] < S.mob[t][r] - E || S[mid][t][r] > S.boss[t][r] + E) fail('between', `${mid} tier ${t} is not between mob and boss on ${STEPS[r]}`);
    }
  }
  for (let t = 1; t + k <= tiers; t++) for (const r of [2, 3]) {
    if (S.mob[t + k][r] < S.boss[t][r] - E) fail('ratio', `a tier ${t + k} mob pays less ${STEPS[r]} than a tier ${t} boss (k = ${k})`);
  }
  for (let t = 1; t + k - 1 <= tiers; t++) {
    if (k >= 1 && !(S.mob[t + k - 1][2] < S.boss[t][2] - E)) fail('ratio', `a tier ${t + k - 1} mob already matches a tier ${t} boss on Heroic+, so the ratio is not ${k}`);
  }
  for (const [kind, t] of [['mob', 1], ['mob', 2], ['chest', 1], ['quest', 1]]) if (S[kind][t][2] > E) fail('early', `${kind} tier ${t} can pay Heroic+`);
  if (S.quest[1][0] < 1 - E) fail('early', 'a tier-1 quest reward (the tutorial\'s) can be Common');
  for (const kind of ['boss', 'bossFirst']) for (let t = 1; t <= tiers; t++) if (S[kind][t][1] < 1 - E) fail('early', `${kind} tier ${t} can pay below Fine`);
  return out;
}

// The overworld's mob tier at a level, DERIVED (never restated): every Z-sheet zone whose ZONE_DEFS
// level band holds the level votes its tier, and the highest wins. Past the last authored level the
// last band's tier holds (L61 reads like L60).
export function overworldTierAt(level, z = Z) {
  let best = 0, top = 0;
  for (const [id, row] of Object.entries(z)) {
    const band = ZONE_DEFS[id]?.level;
    if (!Array.isArray(band) || row.tier == null) continue;
    top = Math.max(top, band[1]);
    if (level >= band[0] && level <= band[1]) best = Math.max(best, row.tier);
  }
  return best || (level > top && top ? overworldTierAt(top, z) : 0);
}

// THE ENDLESS MODES ON THE LADDER (the owner's "progression no matter what"). For the Depths and the
// Climb, landing or bough 1 to `depth`, at the mob's level (the mode's base + N):
//   - the trash row is sane (five non-negative weights summing to 100) and never falls, on any
//     rarity step or in item tier, from one landing to the next;
//   - it KEEPS CLIMBING: every 10 landings pay strictly more Heroic+ until the cap;
//   - the cap: never more Heroic+ or Legendary than a tier-7 standing boss, and always strictly less
//     than the mode's Warden, whose item tier is never below the trash's (the Wardens stay the top);
//   - the ENTRY pays what the overworld does where players arrive (the mode's base level): the same
//     item tier and within one point of that tier's mob row on Heroic+ and Legendary. No early
//     jackpot, no dead zone.
// All failures carry rule 'endless'.
export function endlessFailures({ weightsAt = endlessWeights, tierAt = endlessTier, wardenTierAt = endlessTier, warden = WARDEN_RARITY_WEIGHTS, bases = ENDLESS_LEVEL_BASE, depth = 150 } = {}) {
  const out = [];
  const fail = (msg) => out.push({ rule: 'endless', msg });
  const E = 1e-9;
  const cap = atLeast(rarityWeights('boss', TOP_TIER));
  const wd = atLeast(warden);
  for (const [mode, base] of Object.entries(bases)) {
    const S = [], T = [];
    for (let n = 1; n <= depth; n++) {
      const level = base + n, w = weightsAt(level);
      if (!Array.isArray(w) || w.length !== 5 || w.some((x) => !(x >= 0)) || Math.abs(w.reduce((a, x) => a + x, 0) - 100) > 1e-6) { fail(`${mode} ${n} (L${level}) is not five non-negative weights summing to 100`); continue; }
      S[n] = atLeast(w); T[n] = tierAt(level);
      if (n > 1 && S[n - 1]) {
        for (let r = 0; r < 4; r++) if (S[n][r] < S[n - 1][r] - E) fail(`${mode} ${n} (L${level}) pays less ${STEPS[r]} than ${mode} ${n - 1}`);
        if (T[n] < T[n - 1]) fail(`${mode} ${n} (L${level}) pays a lower item tier than ${mode} ${n - 1}`);
      }
      if (S[n][2] > cap[2] + E || S[n][3] > cap[3] + E) fail(`${mode} ${n} (L${level}) trash out-pays a tier-${TOP_TIER} standing boss`);
      if (!(S[n][2] < wd[2] - E) || !(S[n][3] < wd[3] - E)) fail(`${mode} ${n} (L${level}) trash is not below its Warden on Heroic+ and Legendary`);
      if (wardenTierAt(level) < T[n]) fail(`${mode} ${n} (L${level}) Warden pays a lower item tier than its trash`);
    }
    for (let n = 1; n + 10 <= depth; n++) {
      if (S[n] && S[n + 10] && S[n][2] < cap[2] - E && !(S[n + 10][2] > S[n][2] + E)) { fail(`${mode} stalls: ${n} to ${n + 10} pays no more Heroic+`); break; }
    }
    const t0 = overworldTierAt(base);
    const mob = atLeast(rarityWeights('mob', t0));
    if (!S[1] || T[1] !== t0 || Math.abs(S[1][2] - mob[2]) > 0.01 + E || Math.abs(S[1][3] - mob[3]) > 0.01 + E) {
      fail(`${mode} entry (L${base + 1}) does not pay like the overworld's tier-${t0} mobs where players arrive (L${base})`);
    }
  }
  return out;
}

if (!ASSERT && IS_MAIN) {
console.log('=== A. PLAYER POWER by tier × rarity (mean rolls; DPS incl base crit) ===');
console.log('tier lvl | rarity     | wpnDPS | eHP(hp+gear) | armor | mit vs same-lv');
for (const [t, set] of Object.entries(TIER_SET)) {
  for (const r of [0, 2, 4]) {
    const w = meanStats(set.w, r), h = meanStats(set.h, r), b = meanStats(set.b, r);
    const dps = w.dps * critMult();
    const hp = 48 + 12 * set.lvl + h.hp + b.hp;
    const armor = h.armor + b.armor;
    const mit = armorMitigation(armor, set.lvl);
    console.log(`T${t}  L${String(set.lvl).padEnd(2)} | ${RARITIES[r].name.padEnd(10)} | ${r1(dps).toString().padEnd(6)} | ${Math.round(hp).toString().padEnd(12)} | ${Math.round(armor).toString().padEnd(5)} | ${(mit * 100).toFixed(0)}%`);
  }
}

console.log('\n=== B. TTK / TTB per zone (player = tier-appropriate FINE gear, the median case) ===');
console.log('zone         enemy          lv  hp    | TTK(s) | eDPS  TTB(s) | verdict');
const ZONES = {
  meadow: { mobs: ['fieldmouse', 'dungbeetle'], boss: 'toadking', tier: 1 },
  bramblewood: { mobs: ['thornling', 'spiderling'], boss: 'bramblewarden', tier: 2 },
  cellar: { mobs: ['rat', 'spider'], boss: 'ratking', tier: 2 },
  warren: { mobs: ['spiderling', 'broodspider', 'bat'], boss: 'broodmother', tier: 3 },
  roots: { mobs: ['rootling', 'thornbeast'], boss: 'magpie', tier: 4 },
  canopy: { mobs: ['hornet', 'shrike'], boss: 'moonowl', tier: 4 },
};
for (const [z, def] of Object.entries(ZONES)) {
  const set = TIER_SET[def.tier];
  const w = meanStats(set.w, 2), h = meanStats(set.h, 2), b = meanStats(set.b, 2);
  const pDPS = w.dps * critMult();
  const pHP = 48 + 12 * set.lvl + h.hp + b.hp;
  const armor = h.armor + b.armor;
  for (const key of [...def.mobs, def.boss]) {
    const e = ENEMY_TYPES[key];
    const ttk = e.hp / pDPS;
    const mit = armorMitigation(armor, e.lv);
    const eDPS = e.dmg * (1000 / e.attackMs) * (1 - mit);
    const ttb = pHP / eDPS;
    const boss = ENEMY_TYPES[key].boss ? 'BOSS' : '';
    const verdict = ttk < 2 ? 'trivial' : ttk < 6 ? 'ok' : ttk < 15 ? 'meaty' : 'spongy';
    console.log(`${z.padEnd(12)} ${e.name.padEnd(14)} ${String(e.lv).padEnd(3)} ${String(e.hp).padEnd(5)} | ${ttk.toFixed(1).padEnd(6)} | ${r1(eDPS).toString().padEnd(5)} ${ttb.toFixed(0).padEnd(6)} | ${verdict} ${boss}`);
  }
}

console.log('\n=== C. GEAR ACQUISITION (expected effort to each rarity; the rarity ladder, server/loot.js) ===');
const pOf = (w, i) => w[i] / w.reduce((a, x) => a + x, 0);
const kills = (c, p) => (p > 0 ? `≈ ${Math.round(1 / (c * p))}` : '= NEVER (weight 0)');
console.log('mobs (gear-drop chance c × the ladder\'s mob row for the row\'s tier):');
for (const key of ['fieldmouse', 'rat', 'rootling', 'shrike', 'rotgrub', 'condor', 'palewatch']) {
  const row = (ENEMY_TYPES[key]?.drops || []).find((d) => d.gear && !d.boss);
  if (!row) continue;
  const w = rarityWeights('mob', row.gear);
  console.log(`  ${key.padEnd(11)} c=${row.c} T${row.gear} → kills to Fine ${kills(row.c, pOf(w, 2))}, to Heroic ${kills(row.c, pOf(w, 3))}, to Legendary ${kills(row.c, pOf(w, 4))}`);
}
for (let t = 1; t <= TOP_TIER; t++) {
  const B = rarityWeights('boss', t), F = rarityWeights('bossFirst', t);
  console.log(`  boss T${t} (2 rolls a kill): P(Heroic+) ${Math.round((pOf(B, 3) + pOf(B, 4)) * 100)}% a roll (first of day ${Math.round((pOf(F, 3) + pOf(F, 4)) * 100)}%), P(Legendary) ${Math.round(pOf(B, 4) * 100)}% (${Math.round(pOf(F, 4) * 100)}%)`);
}
for (let t = 1; t <= TOP_TIER; t++) {
  const rolls = 1.45; // 1 + 45% second item (loot.js rollChest)
  const C = rarityWeights('chest', t);
  const pLeg = 1 - Math.pow(1 - pOf(C, 4), rolls);
  const pHer = 1 - Math.pow(1 - (pOf(C, 3) + pOf(C, 4)), rolls);
  console.log(`  chest t${t}: P(Heroic+)/open ≈ ${(pHer*100).toFixed(0)}%, P(Legendary)/open ≈ ${(pLeg*100).toFixed(1)}%`);
}

console.log('\n=== D. XP PACING ===');
// The REAL curve, imported (above) rather than restated. This file used to carry its own copy of
// `60 * l^1.4`, which meant the report could disagree with the game about XP and nothing would say
// so — the same two-copies-of-one-constant hazard the DPS ladder had. It matters more now that the
// curve has a knee at XP_KNEE: a stale copy here would have printed the OLD 45-to-60 cost and made
// the steepening invisible in the one report that exists to show pacing.
let cum = 0; const marks = {};
// Runs to 61 so the L60 mark (the top of Act IV's authored content) actually prints.
for (let l = 1; l < 61; l++) { cum += nextXp(l); if ([3,6,9,13,15,20,30,40,45,50,60].includes(l + 1)) marks[l + 1] = cum; }
console.log('cumulative XP to reach L:', Object.entries(marks).map(([l, x]) => `L${l}=${(x/1000).toFixed(1)}k`).join('  '));
// The knee, stated in the report rather than left to be inferred from the marks: it is exactly
// continuous (the two branches agree at XP_KNEE by construction), so the proof that it is safe is
// that the level BELOW it costs what it always did.
{
  const flat = (l) => Math.floor(60 * Math.pow(l, 1.4));
  let knee = 0, old = 0;
  for (let l = XP_KNEE; l < 60; l++) { knee += nextXp(l); old += flat(l); }
  console.log(`XP knee at L${XP_KNEE}: L${XP_KNEE - 1}->${XP_KNEE} costs ${nextXp(XP_KNEE - 1)} (unchanged), L${XP_KNEE}->${XP_KNEE + 1} costs ${nextXp(XP_KNEE)} (was ${flat(XP_KNEE)}, continuous)`);
  console.log(`  ${XP_KNEE} to 60 costs ${knee.toLocaleString('en-US')} XP, against ${old.toLocaleString('en-US')} on the flat curve (${(knee / old).toFixed(2)}x)`);
}
const QUEST_XP = 25 + 80 + 180 + 120 + 300 + 350 + 700 + 900 + 1800 + 2500; // intro+9 chapters
console.log(`story-quest XP total (intro+Ch1-9): ${QUEST_XP} (= ${(QUEST_XP / marks[13] * 100).toFixed(0)}% of the XP needed to hit L13)`);
for (const [z, def] of Object.entries(ZONES)) {
  const set = TIER_SET[def.tier];
  const w = meanStats(set.w, 2); const pDPS = w.dps * critMult();
  const kills = def.mobs.map((m) => ENEMY_TYPES[m]);
  const avgXp = kills.reduce((a, e) => a + e.xp, 0) / kills.length;
  const avgTtk = kills.reduce((a, e) => a + e.hp / pDPS, 0) / kills.length;
  const cycle = avgTtk + 6; // +6s travel/aggro between kills (estimate)
  console.log(`  ${z.padEnd(12)} ≈ ${Math.round(avgXp / cycle * 60)} XP/min grinding (avg ${Math.round(avgXp)} XP / ${(avgTtk).toFixed(1)}s TTK)`);
}

console.log('\n=== E. MULTIPLAYER SCALING FACTS (from code) ===');
console.log('- party kill XP: each member in range gets FULL def.xp (game.js ~:200) → party of 3 = 3× world XP rate');
console.log('- density-adaptive respawn: crowded spot = down to 0.25× delay → more players = faster farms (zones.js respawnDelay)');
console.log('- boss loot: ONE drop per kill, owner-locked 30s → per-player boss loot rate FALLS with party size');
console.log('- chests: first-opener-takes-all, global respawn → contention rises with population');
} // end !ASSERT

// ---------------------------------------------------------------------------
// PB-2: --assert tuning sheet. Hard-fails (exit 1) on mob TTK / boss TTK / TTB / DPS-ladder
// outside the master plan §2.6 bands (widened slightly so CI isn't knife-edge). Every zone,
// INCLUDING hollowdeep (HZ-1: it is the reference implementation and must already pass).
// ---------------------------------------------------------------------------
if (ASSERT && IS_MAIN) {
  // DPS_LADDER + Z are module-scope (above) so the coverage helper can read them.
  let fails = 0, warns = 0;

  // WP-4: THE GATE WELD. Before the band checks, assert the sheet actually COVERS the live world:
  // every mob a zone spawns has a Z-row, and every Z tier maps to gear. A populated mob with no
  // balance row is a hard FAIL here, not a silent green (the HZ-Gate bug this closes).
  console.log('=== POPULATIONS → balance coverage (WP-4 gate weld) ===');
  const covFails = coverageFailures();
  if (!covFails.length) console.log('  ✓ PASS  every populated mob has a Z-row · every Z tier maps to TIER_SET/DPS_LADDER');
  for (const f of covFails) { console.log(`  ✗ FAIL  ${f}`); fails++; }
  const row = (ok, label, detail) => { console.log(`  ${ok ? '✓ PASS' : '✗ FAIL'}  ${label.padEnd(34)} ${detail}`); if (!ok) fails++; };
  const warn = (label, detail) => { console.log(`  ⚠ WARN  ${label.padEnd(34)} ${detail}`); warns++; };

  console.log('=== DPS ladder (Common-roll weapon DPS, ±15% of target) ===');
  // Derived from the ladder itself, so a new rung joins this assert the moment it is declared —
  // the T7 wave's whole point was that a half-landed tier should fail loudly, not be skipped here.
  for (const t of Object.keys(DPS_LADDER).map(Number).sort((a, b) => a - b)) {
    const dps = meanStats(TIER_SET[t].w, 0).dps;
    const target = DPS_LADDER[t];
    const ok = dps >= target * 0.85 && dps <= target * 1.15;
    row(ok, `T${t} ${TIER_SET[t].w}`, `DPS ${r1(dps)} vs target ${target} (±15%)`);
  }

  console.log('=== per-zone TTK / TTB / boss (Fine gear, incl. base crit) ===');
  for (const [z, def] of Object.entries(Z)) {
    const set = TIER_SET[def.tier];
    const w = meanStats(set.w, 2), h = meanStats(set.h, 2), b = meanStats(set.b, 2);
    const pDPS = w.dps * critMult();
    const pHP = 48 + 12 * set.lvl + h.hp + b.hp;
    const armor = h.armor + b.armor;
    const eDPSof = (e) => e.dmg * (1000 / e.attackMs) * (1 - armorMitigation(armor, e.lv));
    // W10-B: a zone MAY carry a pop `scale` {hpMult,dmgMult,lv} (the Elderwood's aerial
    // roster is scaled hornet/shrike, not new base stats) — fold it into the mob's base hp/
    // dmg/lv so the band gate checks the mob a player actually fights. Static zones have no
    // scale → identity (byte-identical to before).
    const scaled = (e) => def.scale ? { ...e, hp: e.hp * def.scale.hpMult, dmg: e.dmg * def.scale.dmgMult, lv: def.scale.lv ?? e.lv } : e;
    // regular mobs: TTK ≤ 8 always; ≥ 2 for mid+ zones (onramp fodder may be trivial).
    for (const key of def.mobs) {
      const e = scaled(ENEMY_TYPES[key]);
      const ttk = e.hp / pDPS, ttb = pHP / eDPSof(e);
      const ttkOk = ttk <= 8 && (def.onramp || ttk >= 2);
      row(ttkOk, `${z}/${key} TTK`, `${ttk.toFixed(1)}s ${def.onramp ? '(≤8)' : '(2–8)'}${def.scale ? ' [scaled]' : ''}`);
      row(ttb >= 8, `${z}/${key} TTB`, `${ttb.toFixed(1)}s (≥8)`);
    }
    // boss: TTK 25–75 for mid+ (≤75 with no floor for onramp mini-bosses). A bossless zone
    // (W10-B: the Elderwood's crown bosses land in the E8 fauna follow-up) skips this.
    if (def.boss) {
      const be = ENEMY_TYPES[def.boss];
      const bttk = be.hp / pDPS;
      const bossOk = bttk <= 75 && (def.onramp || bttk >= 25);
      row(bossOk, `${z}/${def.boss} bossTTK`, `${bttk.toFixed(0)}s ${def.onramp ? '(≤75)' : '(25–75)'}`);
      // kill-threat: advisory only (WARN, never fails) — it assumes a stationary player spamming the
      // band's best heal on a perfect 4.5s cadence, ignoring adds/movement; HZ-1's gnarl is
      // intentionally borderline. The real threat comes from the in-combat cooldown + adds.
      const beDPS = eDPSof(be);
      if (beDPS * 4.5 <= def.bestHeal) warn(`${z}/${def.boss} kill-threat`, `boss ${r1(beDPS)} eDPS ×4.5 = ${r1(beDPS * 4.5)} ≤ best heal ${def.bestHeal}`);
    }
  }

  // WP-5E/5F (#40/#42): fold the combat-2.0 category multipliers into TTK. The melee-neutral bands
  // above are unchanged and still guard the baseline; here every mob with a vuln table gets its
  // per-category TTK recomputed against tier-appropriate Fine gear — and, where a weapon carries a
  // matching `vs` niche (WP-5F), that niche stacked on top (enemy vuln first, then weapon, both
  // multiplicative — the exact order damageEnemy applies them). A weakness must speed the kill and a
  // resistance slow it (direction), and no category may leave a generous [0.3s, 12s] envelope, so a
  // susceptibility can TILT a fight without trivializing it or turning a mob into a sponge.
  console.log('=== WP-5E/5F susceptibility + weapon-niche TTK (category multipliers folded in) ===');
  const zoneTierOf = {};
  for (const zdef of Object.values(Z)) for (const m of zdef.mobs) zoneTierOf[m] = zdef.tier;
  // the best `vs` niche any weapon offers per category (the WP-5F "bring the right tool" upside)
  const bestNiche = {};
  for (const b of Object.values(BASES)) for (const [cat, m] of Object.entries(b.vs || {})) bestNiche[cat] = Math.max(bestNiche[cat] || 1, m);
  for (const [key, edef] of Object.entries(ENEMY_TYPES)) {
    if (!edef.vuln || !(key in zoneTierOf)) continue;
    const set = TIER_SET[zoneTierOf[key]];
    const pDPS = meanStats(set.w, 2).dps * critMult();
    const neutral = edef.hp / pDPS;
    const bits = [];
    for (const [cat, m] of Object.entries(edef.vuln)) {
      const ttk = edef.hp / (pDPS * m);
      row(ttk >= 0.3 && ttk <= 12, `${key}/${cat} folded TTK`, `${ttk.toFixed(1)}s (0.3–12; neutral ${neutral.toFixed(1)}s)`);
      row(m > 1 ? ttk < neutral : m < 1 ? ttk > neutral : true, `${key}/${cat} direction`, m > 1 ? `weakness faster (${ttk.toFixed(1)}<${neutral.toFixed(1)}s)` : `resistance slower (${ttk.toFixed(1)}>${neutral.toFixed(1)}s)`);
      // WP-5F: with the best matching weapon niche stacked on, the kill is faster still but must stay
      // inside the same envelope (the niche can't make an already-weak mob a one-shot pushover).
      const nm = m * (bestNiche[cat] || 1);
      const nttk = edef.hp / (pDPS * nm);
      if (bestNiche[cat]) row(nttk >= 0.2 && nttk <= 12, `${key}/${cat} +niche TTK`, `${nttk.toFixed(1)}s (vuln ${m}× × niche ${bestNiche[cat]}× = ${nm.toFixed(2)}×)`);
      bits.push(`${cat}×${m}=${ttk.toFixed(1)}s`);
    }
    console.log(`  ${key.padEnd(12)} neutral ${neutral.toFixed(1)}s · ${bits.join(' · ')}`);
  }

  console.log(`=== rarity ladder (server/loot.js rarityWeights; ratio k = ${LADDER_RATIO}) ===`);
  {
    const lf = ladderFailures();
    lf.push(...endlessFailures());
    for (const rule of ['sum', 'monotone', 'climb', 'boss>mob', 'ratio', 'between', 'early', 'endless']) {
      const bad = lf.filter((f) => f.rule === rule);
      row(bad.length === 0, `ladder: ${rule}`, bad.length ? bad.slice(0, 3).map((f) => f.msg).join('; ') : 'holds at every tier');
    }
  }

  console.log('=== gear total caps (scripts/gear-rng-sim.mjs, p90 squirrel at each band end) ===');
  {
    const sim = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gear-rng-sim.mjs');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-capassert-'));
    try {
      const out = path.join(tmp, 'sim.json');
      execFileSync(process.execPath, [sim, '--runs', '400', '--no-drey', '--json', out], { stdio: 'ignore' });
      const bands = JSON.parse(fs.readFileSync(out, 'utf8')).tables.bands;
      const pc = (v) => `+${Math.round(v * 100)}%`;
      for (const [band, b] of Object.entries(bands)) {
        for (const [key, rawKey, label, cap] of [['ms', 'msRaw', 'move speed, ordinary', GEAR_TOTAL_CAPS.moveSpeed], ['msSeek', 'msSeekRaw', 'move speed, speed-seeker', GEAR_TOTAL_CAPS.moveSpeed], ['xp', 'xpRaw', 'XP bonus', GEAR_TOTAL_CAPS.xpBonus]]) {
          const p90 = b.stats[key].p90;
          // 1e-6: the simulation stores per-level stats as Float32, and 0.15 is 0.15000000596 there.
          row(p90 <= cap + 1e-6, `${band} p90 ${label}`, `${pc(p90)} worn (cap ${cap === undefined ? 'MISSING' : pc(cap)}; gear adds up to ${pc(b.stats[rawKey].p90)} before it)`);
        }
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  console.log(`\n${fails ? `✗ BALANCE ASSERT FAILED — ${fails} row(s) out of band` : '✓ BALANCE ASSERT PASSED'}${warns ? `  (${warns} advisory warning(s))` : ''}`);
  process.exit(fails ? 1 : 0);
}
