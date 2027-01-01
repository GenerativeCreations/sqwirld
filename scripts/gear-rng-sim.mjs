
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ---------------------------------------------------------------------------------------------
// Arguments and the seeded RNG. The swap happens BEFORE any server module loads.
// ---------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def; };
const SEED = Number(arg('seed', 20260930)) >>> 0;
const RUNS = Math.max(1, Number(arg('runs', 2000)) | 0);
const CHEST_MIN = Math.max(0.5, Number(arg('chest-min', 5)));
const BOSS_REPEATS = Math.max(0, Number(arg('boss-repeats', 0)) | 0);
const HOURS_TO_15 = Math.max(0.1, Number(arg('hours-to-15', 1)));
const SWEEP = Math.min(1, Math.max(0, Number(arg('sweep', 1))));
const JSON_OUT = arg('json', null);
const KITS_OUT = arg('dump-kits', null); // every run's L40 ordinary and speed-seeker kits, as stored items
const DREY = !argv.includes('--no-drey');
const SVG_DIR = arg('svg', null);
const WORLD_SEED = 810502026;

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-gear-rng-'));
process.env.DATA_DIR = DATA; // persistence.load() and the daily reset write only here

const D = await import('../shared/dungeon.js');
let rng = D.mulberry32(SEED);
Math.random = () => rng();
const reseed = (s) => { rng = D.mulberry32(s >>> 0); };

const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

const I = await import('../shared/items.js');
const SETSMOD = await import('../shared/sets.js');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const Z = await import('../server/zones.js');
const E = await import('../server/enemies.js');
const L = await import('../server/loot.js');
const G = await import('../server/game.js');
const Q = await import('../server/quests.js');
const BR = await import('./balance-report.js'); // TIER_SET + Z: the player the balance sheet assumes

const { BASES, RARITIES, AFFIXES, itemStats, gearTotals, computeSpecs, isEquippable } = I;
// GEAR BALANCE (fix/gear-balance): the totals caps, when the code under test has them. Read, never
// restated, so this script measures the tree it runs in, before or after the change.
const CAPS = I.GEAR_TOTAL_CAPS || {};
const rawGear = (equip) => ({ ...gearTotals(equip), ...(I.cappedGearStats ? I.cappedGearStats(equip) : {}) });
const { SETS, setOf, setBonuses } = SETSMOD;
const { ENEMY_TYPES } = E;

quiet(() => persistence.load());
quiet(() => Z.buildZones(WORLD_SEED));
Q.setQuestHooks({}); // XP is tracked below; the reward rail's hooks become no-ops (quests.js NO_HOOKS)

// ---------------------------------------------------------------------------------------------
// ASSUMPTION 1: the ordinary path. Level -> the zone the XP is earned in. Built from the zone
// level bands (shared/dungeon.js ZONE_DEFS, printed at the top of the output) and the main-quest
// chapter levels (server/quests.js MAIN_QUESTS[].lvl): a squirrel moves on when the next chapter
// sends it on, and fights where that chapter points.
// ---------------------------------------------------------------------------------------------
const PATH = [
  [1, 4, 'meadow'],        // [1,5]  meadow1 L1 (8 mice), meadow2 L4 (the Warthopper)
  [5, 5, 'bramblewood'],   // [4,7]  the spine corridor to the cellar
  [6, 8, 'cellar'],        // [6,9]  main1 L6 (rats), main2 L8 (the Rat King)
  [9, 11, 'warren'],       // [8,11] main3 L9 (fiber), main4 L11 (the Broodmother)
  [12, 13, 'roots'],       // [10,14] main5 L12 (rootlings)
  [14, 15, 'canopy'],      // [13,16] main6 L14 (the Magpie, back in the roots), main7 L15 (the Moon-Owl)
  [16, 21, 'hollowdeep'],  // [15,21] main8 L16
  [22, 27, 'rotheart'],    // [21,27] main9 L22
  [28, 32, 'sunlessroot'], // [27,33] main10 L29 (the Heartrot)
  [33, 34, 'elderwood1'],  // [33,35] legsBoughs L33, the Coilmother gate
  [35, 36, 'elderwood2'],  // [34,37] darkWindings L36 (Sable)
  [37, 38, 'elderwood3'],  // [36,39] honeyedRoad L38 (the Waxen Queen)
  [39, 39, 'elderwood4'],  // [38,40] larderThorns L39 (Thornbeak)
  [40, 40, 'elderwood5'],  // [40]    firstDrey L40 (Skyreaver)
];
const MAX_LEVEL = 40;
const zoneAt = (lv) => PATH.find(([a, b]) => lv >= a && lv <= b)[2];

// ASSUMPTION 2: every boss on the path is killed ONCE, solo, as the day's first kill of that boss
// (the generous table plus the guaranteed set row: server/loot.js rollDrops, server/enemies.js
// onEnemyDeath). Quest-gated bosses at their chapter's level; the rest when their zone is the path.
const BOSS_KILLS = [
  [4, 'toadking'], [5, 'bramblewarden'], [8, 'ratking'], [11, 'broodmother'], [14, 'magpie'],
  [15, 'moonowl'], [19, 'gnarl'], [25, 'heartofhollowing'], [30, 'heartrot'], [34, 'coilmother'],
  [36, 'sable'], [38, 'waxenqueen'], [39, 'thornbeak'], [40, 'skyreaver'],
];

// ASSUMPTION 3: every quest reward on the path, paid through the real grantRewards at the quest's
// own `lvl`. The tutorial chain and Seek the Elder pay at L1; the tree calling (XP only) at L15.
const QUEST_EVENTS = [];
for (const q of Q.TUTORIAL_QUESTS) QUEST_EVENTS.push([1, q]);
QUEST_EVENTS.push([1, Q.SEEK_ELDER]);
for (const q of Q.MAIN_QUESTS) if (q.lvl <= MAX_LEVEL) QUEST_EVENTS.push([q.lvl, q]);
for (const q of Q.MASTERY_QUESTS) if (q.lvl <= MAX_LEVEL) QUEST_EVENTS.push([q.lvl, q]);
for (const q of Q.TREE_QUESTS || []) QUEST_EVENTS.push([15, q]);

// ASSUMPTION 4: time, which only decides how many chests get opened. Minutes per level are the
// level's XP over the zone's GRINDING rate (scripts/balance-report.js section D's own estimate: mean
// mob XP over a kill cycle of mean mob HP / the sheet's Fine player's DPS + 6 s of travel and aggro),
// scaled by one factor so that L15 lands at HOURS_TO_15 hours (the owner's "the first hour, up to
// about L15"). Kill-time alone reaches L15 in about half an hour; the rest is walking, questing and
// dying, which the factor spreads evenly. Chests: a squirrel opens every chest in a zone the first
// time through, then one more every CHEST_MIN minutes of play there (chests refill 2 minutes after
// opening, server/game.js CHEST_RESPAWN_MS).

// ---------------------------------------------------------------------------------------------
// The world, read from the built zones (not restated).
// ---------------------------------------------------------------------------------------------
const zoneInfo = {};
for (const [id, z] of S.zones) {
  const mobs = {};
  for (const e of z.enemies) {
    const def = ENEMY_TYPES[e.type];
    if (!def || def.boss || def.training || e.elite) continue;
    const k = e.type;
    if (!mobs[k]) mobs[k] = { n: 0, xp: e.xp ?? def.xp, hp: e.maxHp || def.hp };
    mobs[k].n++;
  }
  zoneInfo[id] = { chests: z.chests.map((c) => c.tier), mobs };
}

const meanOverSeeds = (b, r, key, n = 200) => { let s = 0; for (let i = 1; i <= n; i++) s += itemStats({ b, r, s: (i * 2654435761) >>> 0 })[key] || 0; return s / n; };
// The player the balance sheet assumes (scripts/balance-report.js TIER_SET + Z): tier-appropriate
// FINE weapon/head/body, no charm, base crit only.
function sheetPlayer(zoneId, level) {
  const zrow = BR.Z[zoneId];
  const tier = zrow ? zrow.tier : 1;
  const set = BR.TIER_SET[tier];
  const equip = {};
  // The median-roll item of each slot: pick the seed whose roll sits closest to the mean.
  const pick = (b) => { let best = null, bd = Infinity; const target = meanOverSeeds(b, 2, BASES[b].slot === 'weapon' ? 'dps' : 'hp'); for (let i = 1; i <= 200; i++) { const it = { b, r: 2, s: (i * 2654435761) >>> 0 }; const st = itemStats(it); const v = BASES[b].slot === 'weapon' ? st.dps : st.hp; if (Math.abs(v - target) < bd) { bd = Math.abs(v - target); best = it; } } return best; };
  equip.weapon = pick(set.w); equip.head = pick(set.h); equip.body = pick(set.b);
  // The sheet counts no affixes (balance-report.js critMult: "no crit affix assumed"), so the
  // affix-borne lines are zeroed and crit is the base 5%. DPS, HP and armor come from base stats.
  const k = kitStats(equip, level);
  const stats = { ...k, crit: I.BASE_CRIT, effDps: k.dps * (1 + I.BASE_CRIT * (I.CRIT_MULT - 1)), ms: 0, regen: 0, lifesteal: 0, xp: 0 };
  return { tier, equip, stats };
}

function cycleSecs(zoneId) {
  const zi = zoneInfo[zoneId];
  const zrow = BR.Z[zoneId];
  const set = BR.TIER_SET[zrow ? zrow.tier : 1];
  const pDps = meanOverSeeds(set.w, 2, 'dps') * (1 + I.BASE_CRIT * (I.CRIT_MULT - 1));
  let n = 0, hp = 0; for (const m of Object.values(zi.mobs)) { n += m.n; hp += m.n * m.hp; }
  return (hp / n) / pDps + 6;
}
function avgXp(zoneId) {
  let n = 0, xp = 0; for (const m of Object.values(zoneInfo[zoneId].mobs)) { n += m.n; xp += m.n * m.xp; }
  return xp / n;
}
function pickMob(zoneId) {
  const mobs = Object.entries(zoneInfo[zoneId].mobs);
  let total = 0; for (const [, m] of mobs) total += m.n;
  let roll = Math.random() * total;
  for (const [k, m] of mobs) { roll -= m.n; if (roll <= 0) return k; }
  return mobs[0][0];
}

// ---------------------------------------------------------------------------------------------
// Item evaluation: everything off the real itemStats / gearTotals / computeSpecs / recompute.
// ---------------------------------------------------------------------------------------------
const isGear = (it) => !!(it && BASES[it.b] && isEquippable(it) && BASES[it.b].tier);
function describe(item) {
  const st = itemStats(item);
  const base = BASES[item.b];
  let ms = 0, pts = 0;
  for (const a of st.affixes) { if (a.stat === 'moveSpeed') ms += a.value; pts += a.value / AFFIXES[a.key].perTier; }
  const slot = base.slot;
  // The ORDINARY squirrel's pick rule per slot, stated in the doc: a weapon by the DPS its tooltip
  // shows, armor by HP plus 0.4 x armor (about what a point of armor is worth in HP at L5 to L30),
  // a charm by its affix power (the sum of tier+rarity over its lines, the game's own unit, see
  // shared/sets.js "each line is worth exactly one affix roll"). Move speed is never targeted.
  let score;
  if (slot === 'weapon') score = st.dps + pts * 0.01;
  else if (slot === 'charm') score = pts + (base.tier || 0) * 0.01;
  else score = st.hp + 0.4 * st.armor + pts * 0.01;
  return { item, slot, tier: base.tier, r: item.r || 0, ms, pts, score, set: setOf(item.b) };
}

function kitStats(equip, level) {
  const specs = computeSpecs({ level, equip });
  const p = { char: { level, equip, usedCustom: true }, hp: 1, maxHp: 1 }; // usedCustom: skip the custom-item scan
  L.recompute(p); // the real max-HP formula (server/loot.js recompute)
  const mit = specs.defense.mitigation;
  const t = p.totals;
  return {
    dps: specs.offense.dps, effDps: specs.offense.effDps, spd: specs.offense.spd,
    maxHp: p.maxHp, armor: specs.defense.armor, mit, ehp: p.maxHp / (1 - mit),
    ms: t.moveSpeed, crit: specs.offense.critChance, regen: t.regen, lifesteal: t.lifesteal, xp: t.xpBonus,
  };
}

const SPEED_SETS = Object.keys(SETS).filter((k) => SETS[k].bonus.includes('ms'));
// The SPEED-SEEKER: from everything this squirrel has found, the kit with the most move speed,
// set bonuses included (setBonuses is the real one). Candidates per slot: the best-ms item, plus
// the best-ms piece of each set that has a move-speed bonus line.
function seekerMs(pool) { return seekerKit(pool).ms; }
function seekerKit(pool) {
  const slots = ['weapon', 'head', 'body', 'charm'];
  const cand = slots.map((s) => {
    const c = [];
    if (pool.bestMs[s]) c.push(pool.bestMs[s]);
    for (const k of SPEED_SETS) { const x = pool.setMs[k]?.[s]; if (x && !c.includes(x)) c.push(x); }
    if (!c.length) c.push(null);
    return c;
  });
  let best = 0, bestEquip = null;
  for (const w of cand[0]) for (const h of cand[1]) for (const b of cand[2]) for (const c of cand[3]) {
    const equip = { weapon: w?.item || null, head: h?.item || null, body: b?.item || null, charm: c?.item || null };
    let ms = (w?.ms || 0) + (h?.ms || 0) + (b?.ms || 0) + (c?.ms || 0);
    for (const sb of setBonuses(equip)) for (const a of sb.affixes) if (a.stat === 'moveSpeed') ms += a.value;
    if (ms > best) { best = ms; bestEquip = equip; }
  }
  return { ms: best, equip: bestEquip };
}
const kits = []; // --dump-kits

// ---------------------------------------------------------------------------------------------
// One squirrel, level 1 to MAX_LEVEL.
// ---------------------------------------------------------------------------------------------
const BANDS = [['L1-5', 1, 5], ['L6-10', 6, 10], ['L11-15', 11, 15], ['L16-25', 16, 25], ['L26-40', 26, 40]];
const METRICS = ['effDps', 'dps', 'spd', 'maxHp', 'armor', 'ehp', 'ms', 'msRaw', 'msSeek', 'msSeekRaw', 'crit', 'regen', 'lifesteal', 'xp', 'xpRaw', 'wTier', 'wR', 'bestR', 'found'];
const store = {}; for (const m of METRICS) store[m] = new Float32Array(RUNS * MAX_LEVEL);
const firstAt = { ms21: new Uint8Array(RUNS), ms21Seek: new Uint8Array(RUNS), heroic: new Uint8Array(RUNS), legendary: new Uint8Array(RUNS), heroicNB: new Uint8Array(RUNS), legendaryNB: new Uint8Array(RUNS), heroicB: new Uint8Array(RUNS), legendaryB: new Uint8Array(RUNS), heroicM: new Uint8Array(RUNS), legendaryM: new Uint8Array(RUNS) };
const sourceCount = {}; // gear pieces by source, summed over runs
const slotTop = {}; // band -> slot -> the highest tier ANY run found in that slot by the band's end
const setTop = {};  // band -> set id -> slots found
const bumpSource = (src, n = 1) => { sourceCount[src] = (sourceCount[src] || 0) + n; };

const cycle = {}; for (const [, , z] of PATH) cycle[z] = cycleSecs(z);
// Minutes of play per level (see ASSUMPTION 4): grinding minutes, scaled so L15 ends at HOURS_TO_15.
const grindMin = (lv) => G.nextXp(lv) / (avgXp(zoneAt(lv)) / cycle[zoneAt(lv)] * 60);
let raw15 = 0; for (let lv = 1; lv <= 15; lv++) raw15 += grindMin(lv);
const TIME_SCALE = (HOURS_TO_15 * 60) / raw15;
const minutesAt = (lv) => grindMin(lv) * TIME_SCALE;
const timeline = []; // minutes of play per level (identical for every run: the time model is deterministic)

function newChar() {
  return { name: 'sim', level: 1, acorns: 0, inv: new Array(64).fill(null), stash: [], larder: {}, equip: { weapon: null, head: null, body: null, charm: null }, profs: { picked: [], xp: {} }, unlocks: [], usedCustom: true };
}

function runOne(runIdx) {
  reseed(SEED + 7919 * (runIdx + 1));
  const char = newChar();
  const p = { id: 0, char, zone: null, totals: gearTotals(char.equip) };
  const pool = { best: {}, bestMs: {}, setMs: {}, all: [] };
  let bestR = -1, bestRnb = -1, bestRb = -1, bestRm = -1, carry = 0, lastZone = null; // bestRnb / bestRb: best rarity NOT from / FROM a boss
  const take = (items, src) => {
    for (const it of items) {
      if (!isGear(it)) continue;
      bumpSource(src);
      const d = describe(it);
      pool.all.push(d);
      char.stash.push(it); // what rollSetPiece's dedupe scan reads (server/loot.js heldBaseIds)
      if (d.r > bestR) bestR = d.r;
      if (src !== 'boss' && d.r > bestRnb) bestRnb = d.r;
      if (src === 'boss' && d.r > bestRb) bestRb = d.r;
      if (src === 'mob' && d.r > bestRm) bestRm = d.r; // an ordinary mob's drop, the owner's worry
      if (!pool.best[d.slot] || d.score > pool.best[d.slot].score) pool.best[d.slot] = d;
      if (!pool.bestMs[d.slot] || d.ms > pool.bestMs[d.slot].ms || (d.ms === pool.bestMs[d.slot].ms && d.score > pool.bestMs[d.slot].score)) pool.bestMs[d.slot] = d;
      if (d.set && SPEED_SETS.includes(d.set)) {
        pool.setMs[d.set] ||= {};
        const cur = pool.setMs[d.set][d.slot];
        if (!cur || d.ms > cur.ms) pool.setMs[d.set][d.slot] = d;
      }
    }
  };
  const drainInv = () => { const got = char.inv.filter(Boolean); char.inv.fill(null); return got; };

  // The tutorial nook's chest and the Drey's, both on the way out at L1.
  take(L.rollChest(zoneInfo.firsthollow.chests[0] || 1).items, 'chest');
  take(L.rollChest(zoneInfo.drey.chests[0] || 1).items, 'chest');

  for (let lv = 1; lv <= MAX_LEVEL; lv++) {
    char.level = lv;
    const zone = zoneAt(lv);
    let eventXp = 0;
    let questKills = 0;
    for (const [ql, def] of QUEST_EVENTS) {
      if (ql !== lv) continue;
      // A kill quest's own kills happen whatever the XP says (meadow1's 8 mice, main5's 12 rootlings).
      const g = def.goal;
      if (g?.kind === 'kill' && ENEMY_TYPES[g.type] && !ENEMY_TYPES[g.type].boss) {
        const mdef = ENEMY_TYPES[g.type];
        for (let k = 0; k < g.n; k++) { eventXp += mdef.xp || 0; take(L.rollDrops(mdef.drops, { char }), 'mob'); }
        questKills += g.n;
      }
      const r = Q.grantRewards(p, def);
      eventXp += r.xp || 0;
      take(drainInv(), 'quest');
    }
    for (const [bl, type] of BOSS_KILLS) {
      if (bl !== lv) continue;
      const def = ENEMY_TYPES[type];
      eventXp += def.xp || 0;
      take(L.rollDrops(def.drops, { firstOfDay: true, char }), 'boss');
      for (let k = 0; k < BOSS_REPEATS; k++) take(L.rollDrops(def.drops, { firstOfDay: false, char }), 'boss');
    }
    const need = G.nextXp(lv) - eventXp - carry;
    const axp = avgXp(zone);
    const gapKills = Math.max(0, Math.ceil(need / axp));
    carry = Math.max(0, gapKills * axp - need);
    const kills = gapKills + questKills;
    for (let k = 0; k < gapKills; k++) {
      const def = ENEMY_TYPES[pickMob(zone)];
      take(L.rollDrops(def.drops, { char }), 'mob');
    }
    const minutes = minutesAt(lv);
    let opens = minutes / CHEST_MIN;
    const tiers = zoneInfo[zone].chests;
    if (zone !== lastZone) opens += tiers.length * SWEEP;
    const whole = Math.floor(opens) + (Math.random() < opens - Math.floor(opens) ? 1 : 0);
    if (runIdx === 0) timeline.push({ lv, zone, kills, minutes, opens: whole });
    for (let c = 0; c < whole; c++) take(L.rollChest(tiers[c % tiers.length]).items, 'chest');
    lastZone = zone;

    // End of level: the ordinary squirrel's kit and the speed-seeker's best.
    const equip = { weapon: pool.best.weapon?.item || null, head: pool.best.head?.item || null, body: pool.best.body?.item || null, charm: pool.best.charm?.item || null };
    const k = kitStats(equip, lv);
    const at = runIdx * MAX_LEVEL + (lv - 1);
    store.effDps[at] = k.effDps; store.dps[at] = k.dps; store.spd[at] = k.spd; store.maxHp[at] = k.maxHp;
    store.armor[at] = k.armor; store.ehp[at] = k.ehp; store.ms[at] = k.ms; store.crit[at] = k.crit;
    store.regen[at] = k.regen; store.lifesteal[at] = k.lifesteal; store.xp[at] = k.xp;
    // The seeker's WORN speed goes through the cap (gearTotals applies it); msSeekRaw is what its
    // fastest pieces add up to before the cap, i.e. how far over the cap the gear would carry it.
    const rawK = rawGear(equip);
    store.msSeekRaw[at] = Math.max(seekerMs(pool), rawK.moveSpeed);
    store.msSeek[at] = Math.max(Math.min(seekerMs(pool), CAPS.moveSpeed ?? Infinity), k.ms);
    store.xpRaw[at] = rawK.xpBonus;
    store.msRaw[at] = rawK.moveSpeed;
    store.wTier[at] = pool.best.weapon?.tier || 0; store.wR[at] = pool.best.weapon ? pool.best.weapon.r : -1;
    store.bestR[at] = bestR; store.found[at] = pool.all.length;
    for (const [bname, , bEnd] of BANDS) if (lv === bEnd) {
      const st = (slotTop[bname] ||= {}); const se = (setTop[bname] ||= {});
      for (const d of pool.all) { st[d.slot] = Math.max(st[d.slot] || 0, d.tier); if (d.set) (se[d.set] ||= new Set()).add(d.slot); }
    }
    if (!firstAt.ms21[runIdx] && k.ms >= 0.21 - 1e-9) firstAt.ms21[runIdx] = lv;
    if (!firstAt.ms21Seek[runIdx] && store.msSeek[at] >= 0.21 - 1e-9) firstAt.ms21Seek[runIdx] = lv;
    if (!firstAt.heroic[runIdx] && bestR >= 3) firstAt.heroic[runIdx] = lv;
    if (!firstAt.legendary[runIdx] && bestR >= 4) firstAt.legendary[runIdx] = lv;
    if (!firstAt.heroicNB[runIdx] && bestRnb >= 3) firstAt.heroicNB[runIdx] = lv;
    if (!firstAt.legendaryNB[runIdx] && bestRnb >= 4) firstAt.legendaryNB[runIdx] = lv;
    if (!firstAt.heroicB[runIdx] && bestRb >= 3) firstAt.heroicB[runIdx] = lv;
    if (!firstAt.legendaryB[runIdx] && bestRb >= 4) firstAt.legendaryB[runIdx] = lv;
    if (!firstAt.heroicM[runIdx] && bestRm >= 3) firstAt.heroicM[runIdx] = lv;
    if (!firstAt.legendaryM[runIdx] && bestRm >= 4) firstAt.legendaryM[runIdx] = lv;
    if (KITS_OUT && lv === MAX_LEVEL) kits.push({ run: runIdx, ordinary: equip, seeker: seekerKit(pool).equip });
  }
}

for (let r = 0; r < RUNS; r++) runOne(r);

// ---------------------------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------------------------
const pct = (arr, q) => { if (!arr.length) return NaN; const s = Float64Array.from(arr).sort(); const i = Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1)))); return s[i]; };
const col = (metric, lv) => { const out = new Float64Array(RUNS); for (let r = 0; r < RUNS; r++) out[r] = store[metric][r * MAX_LEVEL + (lv - 1)]; return out; };
const frac = (arr, f) => { let n = 0; for (const v of arr) if (f(v)) n++; return n / arr.length; };
const f0 = (x) => (Number.isFinite(x) ? Math.round(x).toString() : '-');
const f1 = (x) => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toFixed(1) : '-');
const pc = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '-');
const pc1 = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '-');

const out = { seed: SEED, runs: RUNS, chestMin: CHEST_MIN, bossRepeats: BOSS_REPEATS, hoursTo15: HOURS_TO_15, sweep: SWEEP, timeScale: TIME_SCALE, worldSeed: WORLD_SEED, tables: {} };
const lines = [];
const say = (s = '') => lines.push(s);

say(`# gear-rng-sim  seed ${SEED}  runs ${RUNS}  chest every ${CHEST_MIN} min  L15 at ${HOURS_TO_15} h (kill time x${TIME_SCALE.toFixed(2)})  first-pass sweep ${SWEEP}  boss repeats ${BOSS_REPEATS}`);
say('');
say('## The path and the time model (identical for every run)');
say('| band | zones | kills | chests opened | minutes of play | cumulative hours |');
say('|---|---|---|---|---|---|');
{
  let cum = 0;
  for (const [name, a, b] of BANDS) {
    const rows = timeline.filter((t) => t.lv >= a && t.lv <= b);
    const zs = [...new Set(rows.map((t) => t.zone))].join(', ');
    const kills = rows.reduce((s, t) => s + t.kills, 0);
    const mins = rows.reduce((s, t) => s + t.minutes, 0);
    cum += mins;
    const opens = rows.reduce((s, t) => s + t.opens, 0);
    say(`| ${name} | ${zs} | ${kills} | ${opens} | ${f0(mins)} | ${(cum / 60).toFixed(1)} |`);
  }
  out.tables.timeline = timeline;
}
say('');

say('## Where the gear came from (pieces per squirrel, whole path L1-40)');
say('| source | pieces | share |');
say('|---|---|---|');
{
  const tot = Object.values(sourceCount).reduce((a, b) => a + b, 0);
  for (const [k, v] of Object.entries(sourceCount).sort((a, b) => b[1] - a[1])) say(`| ${k} | ${f1(v / RUNS)} | ${pc(v / tot)} |`);
  out.tables.sources = Object.fromEntries(Object.entries(sourceCount).map(([k, v]) => [k, v / RUNS]));
}
say('');

// Per band, at the band's LAST level: p10 / p50 / p90 / p99 for each stat, and the sheet player.
const STATS = [
  ['effDps', 'DPS incl. crit', f0], ['maxHp', 'max HP', f0], ['ehp', 'effective HP', f0],
  ['ms', 'move speed (ordinary kit)', pc], ['msRaw', 'move speed the ordinary kit adds up to before any cap', pc], ['msSeek', 'move speed (speed-seeker)', pc],
  ['msSeekRaw', 'move speed the seeker\'s gear adds up to before any cap', pc],
  ['spd', 'attack speed (swings x)', (x) => x.toFixed(2)], ['crit', 'crit chance', pc1],
  ['regen', 'regen HP/s', f1], ['lifesteal', 'lifesteal', pc], ['xp', 'XP bonus', pc],
  ['xpRaw', 'XP bonus the gear adds up to before any cap', pc],
];
out.tables.bands = {};
for (const [name, , b] of BANDS) {
  const zone = zoneAt(b);
  const sheet = sheetPlayer(zone, b);
  say(`## ${name}, measured at L${b} (${zone}); the balance sheet assumes T${sheet.tier} Fine gear here`);
  say('| stat | p10 | median | p90 | p99 | max | p90 / p10 | balance sheet |');
  say('|---|---|---|---|---|---|---|---|');
  const tb = {};
  for (const [m, label, fmt] of STATS) {
    const c = col(m, b);
    const q = { p10: pct(c, 0.1), p50: pct(c, 0.5), p90: pct(c, 0.9), p99: pct(c, 0.99), max: pct(c, 1) };
    const sheetV = (m === 'msSeek' || m === 'msSeekRaw' || m === 'msRaw') ? sheet.stats.ms : m === 'xpRaw' ? sheet.stats.xp : sheet.stats[m];
    tb[m] = { ...q, sheet: sheetV };
    const ratio = q.p10 > 0 ? `${(q.p90 / q.p10).toFixed(2)}x` : '-';
    say(`| ${label} | ${fmt(q.p10)} | ${fmt(q.p50)} | ${fmt(q.p90)} | ${fmt(q.p99)} | ${fmt(q.max)} | ${ratio} | ${sheetV === undefined ? '-' : fmt(sheetV)} |`);
  }
  const dpsC = col('effDps', b), ehpC = col('ehp', b);
  const below = frac(dpsC, (v) => v < sheet.stats.effDps * 0.85);
  const above = frac(dpsC, (v) => v > sheet.stats.effDps * 1.15);
  const ehpBelow = frac(ehpC, (v) => v < sheet.stats.ehp * 0.85);
  const wr = col('wR', b), wt = col('wTier', b);
  say(`- DPS more than 15% under the sheet's player: ${pc(below)}; more than 15% over: ${pc(above)}. Effective HP more than 15% under: ${pc(ehpBelow)}.`);
  say(`- weapon worn: rarity Common ${pc(frac(wr, (v) => v === 0))}, Sturdy ${pc(frac(wr, (v) => v === 1))}, Fine ${pc(frac(wr, (v) => v === 2))}, Heroic ${pc(frac(wr, (v) => v === 3))}, Legendary ${pc(frac(wr, (v) => v === 4))}; tier at or above the zone's (T${sheet.tier}): ${pc(frac(wt, (v) => v >= sheet.tier))}`);
  const msO = col('ms', b), msS = col('msSeek', b);
  say(`- move speed at or above +21% (the Drey gap line): ordinary ${pc1(frac(msO, (v) => v >= 0.21 - 1e-9))}, speed-seeker ${pc1(frac(msS, (v) => v >= 0.21 - 1e-9))}; any move speed at all: ordinary ${pc(frac(msO, (v) => v > 0))}, seeker ${pc(frac(msS, (v) => v > 0))}`);
  say('');
  out.tables.bands[name] = { level: b, zone, sheetTier: sheet.tier, stats: tb, dpsBelowSheet: below, dpsAboveSheet: above, ehpBelowSheet: ehpBelow, ms21: frac(msO, (v) => v >= 0.21 - 1e-9), ms21Seek: frac(msS, (v) => v >= 0.21 - 1e-9) };
}

// Per-level percentiles for the charts.
out.tables.perLevel = [];
for (let lv = 1; lv <= MAX_LEVEL; lv++) {
  const row = { lv, zone: zoneAt(lv) };
  for (const m of ['effDps', 'ehp', 'ms', 'msSeek']) { const c = col(m, lv); row[m] = { p10: pct(c, 0.1), p50: pct(c, 0.5), p90: pct(c, 0.9), p99: pct(c, 0.99) }; }
  const sheet = sheetPlayer(row.zone, lv);
  row.sheetDps = sheet.stats.effDps; row.sheetEhp = sheet.stats.ehp;
  row.ms21 = frac(col('ms', lv), (v) => v >= 0.21 - 1e-9); row.ms21Seek = frac(col('msSeek', lv), (v) => v >= 0.21 - 1e-9);
  out.tables.perLevel.push(row);
}

say('## First level reached (median / p10 early / p90 late; "never" = not by L40)');
say('| milestone | p10 (lucky) | median | p90 (unlucky) | never by L40 |');
say('|---|---|---|---|---|');
for (const [k, label] of [['heroic', 'first Heroic+ piece found'], ['legendary', 'first Legendary piece found'], ['heroicB', 'first Heroic+ piece from a boss'], ['heroicNB', 'first Heroic+ piece NOT from a boss'], ['heroicM', 'first Heroic+ piece from an ordinary mob'], ['legendaryB', 'first Legendary piece from a boss'], ['legendaryNB', 'first Legendary piece NOT from a boss'], ['legendaryM', 'first Legendary piece from an ordinary mob'], ['ms21', '+21% move speed worn (ordinary)'], ['ms21Seek', '+21% move speed worn (seeker)']]) {
  const vals = Array.from(firstAt[k]).map((v) => (v === 0 ? 99 : v));
  const nev = frac(vals, (v) => v === 99);
  const show = (v) => (v === 99 ? 'never' : `L${v}`);
  say(`| ${label} | ${show(pct(vals, 0.1))} | ${show(pct(vals, 0.5))} | ${show(pct(vals, 0.9))} | ${pc(nev)} |`);
  // cdf[i]: the share of squirrels that reached the milestone by level i + 1
  const cdf = []; for (let lv = 1; lv <= MAX_LEVEL; lv++) cdf.push(frac(vals, (v) => v <= lv));
  (out.tables.milestones ||= {})[k] = { p10: pct(vals, 0.1), p50: pct(vals, 0.5), p90: pct(vals, 0.9), never: nev, cdf };
}
say('');
say('## Share of squirrels holding one by each band end (boss and non-boss counted separately)');
say(`| holds | ${BANDS.map(([n, , b]) => `${n} (L${b})`).join(' | ')} |`);
say(`|---|${BANDS.map(() => '---').join('|')}|`);
for (const [k, label] of [['heroic', 'a Heroic+ piece, any source'], ['heroicB', 'a Heroic+ piece from a boss'], ['heroicNB', 'a Heroic+ piece not from a boss'], ['heroicM', 'a Heroic+ piece from an ordinary mob'], ['legendary', 'a Legendary, any source'], ['legendaryB', 'a Legendary from a boss'], ['legendaryNB', 'a Legendary not from a boss'], ['legendaryM', 'a Legendary from an ordinary mob']]) {
  const cdf = out.tables.milestones[k].cdf;
  say(`| ${label} | ${BANDS.map(([, , b]) => pc(cdf[b - 1])).join(' | ')} |`);
}
say('');

// ---------------------------------------------------------------------------------------------
// Per-source reality: what a "tier N" source actually pays, straight off the real functions.
// ---------------------------------------------------------------------------------------------
const N_SRC = 40000;
function profile(roll) {
  let n = 0, exact = 0, below1 = 0, tierSum = 0, heroic = 0, leg = 0, withMs = 0, msSum = 0, items = 0;
  for (let i = 0; i < N_SRC; i++) {
    const got = roll().filter(isGear);
    items += got.length;
    for (const it of got) {
      const d = describe(it);
      n++; tierSum += d.tier; if (d.r >= 3) heroic++; if (d.r >= 4) leg++; if (d.ms > 0) { withMs++; msSum += d.ms; }
      if (d.tier === roll.tier) exact++;
      else if (d.tier === roll.tier - 1) below1++;
    }
  }
  return { tier: roll.tier, perRoll: items / N_SRC, exactTier: exact / n, oneBelow: below1 / n, meanTier: tierSum / n, heroicPlus: heroic / n, legendary: leg / n, withMs: withMs / n, meanMsWhenPresent: withMs ? msSum / withMs : 0 };
}
const withTier = (fn, tier) => { fn.tier = tier; return fn; };
reseed(SEED ^ 0xabcdef);
say('## What a "tier N" source really pays (per gear piece; 40,000 rolls each, real functions)');
say('| source | pieces per roll | actually tier N | mean tier | Heroic+ | Legendary | has move speed | mean move speed when it has it |');
say('|---|---|---|---|---|---|---|---|');
out.tables.sourceReality = {};
const srcRows = [];
for (let t = 1; t <= I.TOP_TIER; t++) srcRows.push([`chest T${t}`, withTier(() => L.rollChest(t).items, t)]);
// An ordinary mob's gear row goes through rollDrops (its own path since fix/gear-balance), and a quest
// reward through rollQuestGear when the tree has it (the reward rail's own roll), else the old call.
for (let t = 1; t <= I.TOP_TIER; t++) srcRows.push([`mob gear row T${t} (per drop)`, withTier(() => L.rollDrops([{ c: 1, gear: t }]), t)]);
const questRoll = (t) => (L.rollQuestGear ? L.rollQuestGear(t) : L.rollGear(t, true));
for (const t of [1, 2, 3, 5, 6, 7]) srcRows.push([`quest gearTier ${t}`, withTier(() => [questRoll(t)], t)]);
srcRows.push(['boss T4 (magpie), first of day', withTier(() => L.rollDrops(ENEMY_TYPES.magpie.drops.filter((d) => d.gear), { firstOfDay: true }), 4)]);
srcRows.push(['boss T4 (magpie), standing', withTier(() => L.rollDrops(ENEMY_TYPES.magpie.drops.filter((d) => d.gear), {}), 4)]);
srcRows.push(['Depths/Climb Warden (up to T6)', withTier(() => L.rollWardenLoot(), 6)]);
srcRows.push(['Depths trash, landing 30 (per drop)', withTier(() => [L.rollGear(5, false, L.depthGearWeights(30))], 5)]);
for (const [label, fn] of srcRows) {
  const r = profile(fn);
  out.tables.sourceReality[label] = r;
  say(`| ${label} | ${r.perRoll.toFixed(2)} | ${pc(r.exactTier)} | ${r.meanTier.toFixed(2)} | ${pc(r.heroicPlus)} | ${pc1(r.legendary)} | ${pc(r.withMs)} | ${pc(r.meanMsWhenPresent)} |`);
}
say('');

// ---------------------------------------------------------------------------------------------
// Fixed (non-random) move speed on the path, and the ceiling.
// ---------------------------------------------------------------------------------------------
const msOf = (b, r, seeds = 2000) => { let lo = Infinity, hi = 0, s = 0; for (let i = 1; i <= seeds; i++) { const st = itemStats({ b, r, s: (i * 2654435761) >>> 0 }); let m = 0; for (const a of st.affixes) if (a.stat === 'moveSpeed') m += a.value; lo = Math.min(lo, m); hi = Math.max(hi, m); s += m > 0 ? 1 : 0; } return { lo, hi, p: s / seeds }; };
say('## Move speed that is NOT luck (fixed rewards, shop, crafts)');
say('| where | item | level | move speed | chance the line is there |');
say('|---|---|---|---|---|');
const questR = (id) => Q.MAIN_QUESTS.find((q) => q.id === id).rewards.item.r; // read, not restated
const fixed = [
  ['quest main6 "The Shining Thief"', 'heartOfOak', questR('main6'), 'L14'],
  ['quest main7 "The Moon-Owl"', 'moonpiercer', questR('main7'), 'L15'],
  ['quest main10 "The Heartrot"', 'rootpiercer', questR('main10'), 'L29'],
  ['quest main3 "Into the Tangle"', 'sapCharm', 1, 'L9'],
  ['traveling merchant (Drey, ~35 acorns)', 'heartOfOak', 0, 'any'],
  ['Tinkering craft "Tuft Charm" (tinker 1)', 'tuftCharm', 1, 'any'],
  ['Tinkering craft "Heroic Charm (random)" (tinker 7), when it lands on Tuft (1 in 3)', 'tuftCharm', 3, 'any'],
  ['Tinkering craft "Lunar Charm" (tinker 13)', 'lunarCharm', 2, 'any'],
];
out.tables.fixedMs = [];
for (const [where, b, r, lv] of fixed) {
  const m = msOf(b, r);
  out.tables.fixedMs.push({ where, b, r, lv, ...m });
  say(`| ${where} | ${RARITIES[r].name} ${BASES[b].name} | ${lv} | ${m.hi > 0 ? (m.lo === m.hi || m.lo === 0 ? pc(m.hi) : `${pc(m.lo)}-${pc(m.hi)}`) : 'none'} | ${pc(m.p)} |`);
}
say('');

// The merchant, sampled over two real calendar years through the real daily reset.
{
  let days = 0, hoo = 0;
  const start = Date.UTC(2026, 8, 30);
  quiet(() => { for (let d = 0; d < 730; d++) { S.daily = null; G.maybeDailyReset(start + d * 86400000); days++; if (S.daily.merchantHere && S.daily.merchant.some((s) => s.b === 'heartOfOak')) hoo++; } });
  out.tables.merchantHeartOfOakDays = hoo / days;
  say(`- The traveling merchant stocks a Common Heart of the Oak (+12% move speed) on ${pc(hoo / days)} of calendar days (real maybeDailyReset over 730 days). No level gate on buying or wearing it.`);
  say('');
}

// Ceiling: the most move speed that can be worn at each band, by construction (every slot at the
// band's top tier, Legendary, with a move-speed line, plus the best speed set bonus reachable).
say('## Move-speed ceiling per band (by construction: every slot Legendary at the highest tier found there, with a move-speed line, plus the best speed set)');
say('| band | top tier per slot (weapon/head/body/charm) | ceiling | how | seen in the sim (max over runs, seeker, before any cap) | worn (after the cap) |');
say('|---|---|---|---|---|---|');
// One Legendary move-speed line at tier t, read off the real itemStats (the value formula moved in
// fix/gear-balance, so it is measured rather than restated).
const legMs = {};
const msLine = (t) => {
  if (legMs[t] !== undefined) return legMs[t];
  for (const b of Object.keys(BASES)) {
    if (BASES[b].tier !== t || !isEquippable({ b })) continue;
    for (let s = 1; s <= 500; s++) { const a = itemStats({ b, r: 4, s }).affixes.find((x) => x.key === 'ms'); if (a) return (legMs[t] = a.value); }
  }
  return (legMs[t] = AFFIXES.ms.perTier * (t + 4));
};
out.tables.ceiling = {};
for (const [name, , b] of BANDS) {
  const st = slotTop[name] || {};
  const slots = ['weapon', 'head', 'body', 'charm'];
  const slotMax = slots.map((sl) => msLine(st[sl] || 1));
  let ceil = slotMax.reduce((a, x) => a + x, 0), how = 'four top-tier pieces';
  // A speed set can beat that: k of its pieces (at the set's own tier) + the rest top-tier + the bonus.
  for (const [setId, got] of Object.entries(setTop[name] || {})) {
    const def = SETS[setId];
    if (!def.bonus.includes('ms')) continue;
    const setSlots = slots.filter((sl) => got.has(sl) && BASES[def.pieces[sl]]?.tier);
    for (let k = 2; k <= setSlots.length; k++) {
      // choose the k set slots whose top-tier alternative is weakest
      const order = setSlots.slice().sort((a, c) => slotMax[slots.indexOf(a)] - slotMax[slots.indexOf(c)]).slice(0, k);
      let v = 0;
      for (const sl of slots) v += order.includes(sl) ? msLine(BASES[def.pieces[sl]].tier) : slotMax[slots.indexOf(sl)];
      v += def.bonus.slice(0, k >= 4 ? 2 : 1).includes('ms') ? AFFIXES.ms.perTier * def.tier : 0;
      if (v > ceil + 1e-9) { ceil = v; how = `${k} pieces of ${def.name}`; }
    }
  }
  const seen = pct(col('msSeekRaw', b), 1);
  const worn = Math.min(ceil, CAPS.moveSpeed ?? Infinity);
  out.tables.ceiling[name] = { slotTop: st, ceil, how, seen, worn };
  say(`| ${name} | T${st.weapon || '-'} / T${st.head || '-'} / T${st.body || '-'} / T${st.charm || '-'} | +${Math.round(ceil * 100)}% | ${how} | +${Math.round(seen * 100)}% | +${Math.round(worn * 100)}% |`);
}
say('');


// ---------------------------------------------------------------------------------------------
// Charts (--svg dir). Plain SVG, no dependencies. Colors are the dataviz reference palette,
// validated with its validate_palette.js (categorical blue/orange both modes; the three-step blue
// ordinal ramp both modes). Each chart carries its own light and dark tokens, and a <title> on every
// hover target so the numbers read on hover when the file is opened on its own.
// ---------------------------------------------------------------------------------------------
function svgDoc(w, h, title, desc, body) {
  const css = `
  .c{--surface:#fcfcfb;--ink:#0b0b0b;--ink2:#52514e;--muted:#898781;--grid:#e1e0d9;--axis:#c3c2b7;--s1:#2a78d6;--s2:#eb6834;--o1:#86b6ef;--o2:#3987e5;--o3:#104281;--o3text:#ffffff;--o1text:#0b0b0b}
  @media (prefers-color-scheme: dark){.c{--surface:#1a1a19;--ink:#ffffff;--ink2:#c3c2b7;--muted:#898781;--grid:#2c2c2a;--axis:#383835;--s1:#3987e5;--s2:#d95926;--o1:#184f95;--o2:#5598e7;--o3:#cde2fb;--o3text:#0b0b0b;--o1text:#ffffff}}
  text{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;fill:var(--ink2);font-size:12px}
  .t{fill:var(--ink);font-size:16px;font-weight:600}.st{fill:var(--ink2);font-size:12.5px}.ax{fill:var(--muted);font-size:11px;font-variant-numeric:tabular-nums}
  .g{stroke:var(--grid);stroke-width:1}.b{stroke:var(--axis);stroke-width:1}.lab{fill:var(--ink);font-size:12px}
  .hit{fill:transparent}.hit:hover{fill:var(--ink);fill-opacity:.05}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="c" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="ttl dsc"><title id="ttl">${esc(title)}</title><desc id="dsc">${esc(desc)}</desc><style>${css}</style><rect width="${w}" height="${h}" fill="var(--surface)"/>${body}</svg>\n`;
}
function esc(x) { return String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
const fx = (v) => Math.round(v * 10) / 10;

// A level-on-x line panel: bands (p10 to p90 wash) + median lines, y as a percent or a number.
function linePanel({ x0, y0, w, h, levels, series, yMax, yStep, yFmt, refs = [], notes = [], hover }) {
  const X = (lv) => x0 + ((lv - 1) / (levels - 1)) * w;
  const Y = (v) => y0 + h - (Math.min(v, yMax) / yMax) * h;
  let g = '';
  for (let v = 0; v <= yMax + 1e-9; v += yStep) g += `<line class="g" x1="${x0}" x2="${x0 + w}" y1="${fx(Y(v))}" y2="${fx(Y(v))}"/><text class="ax" x="${x0 - 8}" y="${fx(Y(v) + 4)}" text-anchor="end">${yFmt(v)}</text>`;
  g += `<line class="b" x1="${x0}" x2="${x0 + w}" y1="${y0 + h}" y2="${y0 + h}"/>`;
  for (const lv of [1, 5, 10, 15, 20, 25, 30, 35, 40]) if (lv <= levels) g += `<text class="ax" x="${fx(X(lv))}" y="${y0 + h + 16}" text-anchor="middle">L${lv}</text>`;
  for (const r of refs) g += `<line x1="${x0}" x2="${x0 + w}" y1="${fx(Y(r.v))}" y2="${fx(Y(r.v))}" stroke="var(--ink2)" stroke-width="1.5"/><text class="lab" x="${r.left ? x0 + 6 : x0 + w - 4}" y="${fx(Y(r.v) + (r.below ? 16 : -6))}" text-anchor="${r.left ? 'start' : 'end'}">${esc(r.label)}</text>`;
  for (const sr of series) {
    const top = sr.p90.map((v, i) => `${fx(X(i + 1))},${fx(Y(v))}`);
    const bot = sr.p10.map((v, i) => `${fx(X(i + 1))},${fx(Y(v))}`).reverse();
    g += `<polygon points="${top.concat(bot).join(' ')}" fill="${sr.color}" fill-opacity="0.12"/>`;
    g += `<polyline points="${sr.p50.map((v, i) => `${fx(X(i + 1))},${fx(Y(v))}`).join(' ')}" fill="none" stroke="${sr.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const last = sr.p50.length - 1;
    g += `<circle cx="${fx(X(last + 1))}" cy="${fx(Y(sr.p50[last]))}" r="4" fill="${sr.color}" stroke="var(--surface)" stroke-width="2"/>`;
    if (sr.endLabel) g += `<text class="lab" x="${fx(X(last + 1) + 8)}" y="${fx(Y(sr.p50[last]) + 4 + (sr.endDy || 0))}">${esc(sr.endLabel)}</text>`;
  }
  for (const n of notes) g += `<line x1="${fx(X(n.lv))}" x2="${fx(X(n.lv))}" y1="${y0}" y2="${y0 + h}" stroke="var(--axis)" stroke-width="1"/><text class="ax" x="${fx(X(n.lv) + 4)}" y="${y0 + 12 + (n.dy || 0)}">${esc(n.label)}</text>`;
  if (hover) for (let lv = 1; lv <= levels; lv++) { const cw = w / (levels - 1); g += `<rect class="hit" x="${fx(X(lv) - cw / 2)}" y="${y0}" width="${fx(cw)}" height="${h}"><title>${esc(hover(lv))}</title></rect>`; }
  return g;
}
const legendLine = (x, y, items) => items.map((it, i) => `<line x1="${x + i * 230}" x2="${x + i * 230 + 18}" y1="${y}" y2="${y}" stroke="${it.color}" stroke-width="2"/><rect x="${x + i * 230}" y="${y + 4}" width="18" height="6" fill="${it.color}" fill-opacity="0.12"/><text x="${x + i * 230 + 24}" y="${y + 4}">${esc(it.label)}</text>`).join('');

function writeCharts(res, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const PL = res.tables.perLevel;
  const levels = PL.length;
  const P = (m, q) => PL.map((r) => r[m][q]);
  const pcs = (v) => `${Math.round(v * 100)}%`;

  // 1. Move speed by level.
  {
    const w = 880, h = 440, x0 = 64, y0 = 96, pw = 680, ph = 300;
    let body = `<text class="t" x="24" y="30">Move speed from gear, by level</text><text class="st" x="24" y="50">Median line, p10 to p90 band. ${res.runs.toLocaleString('en-US')} simulated squirrels, seed ${res.seed}. The world assumes none.</text>`;
    body += legendLine(64, 72, [{ color: 'var(--s1)', label: 'ordinary kit (wears its best gear)' }, { color: 'var(--s2)', label: 'speed-seeker (wears its fastest)' }]);
    body += linePanel({ x0, y0, w: pw, h: ph, levels, yMax: 1.3, yStep: 0.2, yFmt: (v) => `+${Math.round(v * 100)}%`,
      series: [{ color: 'var(--s2)', p10: P('msSeek', 'p10'), p50: P('msSeek', 'p50'), p90: P('msSeek', 'p90'), endLabel: `seeker ${pcs(PL[levels - 1].msSeek.p50)}` },
        { color: 'var(--s1)', p10: P('ms', 'p10'), p50: P('ms', 'p50'), p90: P('ms', 'p90'), endLabel: `ordinary ${pcs(PL[levels - 1].ms.p50)}`, endDy: 0 }],
      refs: [{ v: 0.21, label: '+21%: an honest leap crosses the Drey gap' }],
      notes: [{ lv: 14, label: 'L14 quest: Legendary Heart of the Oak (+24%)' }],
      hover: (lv) => { const r = PL[lv - 1]; return `L${lv} (${r.zone})\nordinary: p10 ${pcs(r.ms.p10)}, median ${pcs(r.ms.p50)}, p90 ${pcs(r.ms.p90)}\nspeed-seeker: p10 ${pcs(r.msSeek.p10)}, median ${pcs(r.msSeek.p50)}, p90 ${pcs(r.msSeek.p90)}\npast +21%: ordinary ${pcs(r.ms21)}, seeker ${pcs(r.ms21Seek)}`; } });
    fs.writeFileSync(path.join(dir, 'move-speed-by-level.svg'), svgDoc(w, h, 'Move speed from gear, by level', 'Median and p10 to p90 move speed for an ordinary squirrel and a speed-seeker, levels 1 to 40, against the +21% line where an honest leap crosses the Drey gap.', body));
  }

  // 2. Power against the balance sheet's player, as an index (100 = the sheet's tier-appropriate Fine player).
  {
    const w = 880, h = 560, x0 = 64, pw = 700, ph = 170;
    const idx = (m, sheetKey) => ({ p10: PL.map((r) => r[m].p10 / r[sheetKey]), p50: PL.map((r) => r[m].p50 / r[sheetKey]), p90: PL.map((r) => r[m].p90 / r[sheetKey]) });
    const dps = idx('effDps', 'sheetDps'), ehp = idx('ehp', 'sheetEhp');
    const yFmt = (v) => `${Math.round(v * 100)}`;
    let body = `<text class="t" x="24" y="30">Player power against the balance sheet's player</text><text class="st" x="24" y="50">Index, 100 = the tier-appropriate Fine kit scripts/balance-report.js tunes every zone against. Ordinary squirrel, p10 to p90 band, median line.</text>`;
    body += `<text class="lab" x="64" y="84">DPS, crit included</text>`;
    body += linePanel({ x0, y0: 94, w: pw, h: ph, levels, yMax: 2, yStep: 0.5, yFmt, series: [{ color: 'var(--s1)', ...dps, endLabel: `median ${Math.round(dps.p50[levels - 1] * 100)}` }],
      refs: [{ v: 1, label: 'sheet = 100', left: true, below: true }], notes: [{ lv: 15, label: 'L15 quest: Legendary Moonpiercer' }, { lv: 29, label: 'L29: Legendary Rootpiercer' }],
      hover: (lv) => `L${lv}: DPS index p10 ${Math.round(dps.p10[lv - 1] * 100)}, median ${Math.round(dps.p50[lv - 1] * 100)}, p90 ${Math.round(dps.p90[lv - 1] * 100)} (sheet ${Math.round(PL[lv - 1].sheetDps)} DPS)` });
    body += `<text class="lab" x="64" y="330">Effective HP (max HP over armor mitigation)</text>`;
    body += linePanel({ x0, y0: 340, w: pw, h: ph, levels, yMax: 2, yStep: 0.5, yFmt, series: [{ color: 'var(--s1)', ...ehp, endLabel: `median ${Math.round(ehp.p50[levels - 1] * 100)}` }],
      refs: [{ v: 1, label: 'sheet = 100', left: true, below: true }],
      hover: (lv) => `L${lv}: effective HP index p10 ${Math.round(ehp.p10[lv - 1] * 100)}, median ${Math.round(ehp.p50[lv - 1] * 100)}, p90 ${Math.round(ehp.p90[lv - 1] * 100)} (sheet ${Math.round(PL[lv - 1].sheetEhp)})` });
    fs.writeFileSync(path.join(dir, 'power-vs-balance-sheet.svg'), svgDoc(w, h, "Player power against the balance sheet's player", 'DPS and effective HP of the ordinary simulated squirrel as an index of the balance sheet player, levels 1 to 40.', body));
  }

  // 3. What a "tier N" roll really pays.
  {
    const rows = [];
    for (let t = 1; t <= 7; t++) { const r = res.tables.sourceReality[`chest T${t}`]; rows.push({ label: `tier-${t} roll`, exact: r.exactTier, one: r.oneBelow, rest: Math.max(0, 1 - r.exactTier - r.oneBelow) }); }
    const b4 = res.tables.sourceReality['boss T4 (magpie), first of day'];
    rows.push({ label: 'boss row (any tier)', exact: b4.exactTier, one: b4.oneBelow, rest: Math.max(0, 1 - b4.exactTier - b4.oneBelow) });
    const w = 880, x0 = 190, bw = 640, rh = 30, y0 = 112, h = y0 + rows.length * rh + 40;
    let body = `<text class="t" x="24" y="30">What a "tier N" gear roll actually pays</text><text class="st" x="24" y="50">Share of pieces by the tier that arrives. Chests, mob drops, quest gearTier rewards and Wardens</text><text class="st" x="24" y="66">all draw "any base of tier 1 to N" (server/loot.js rollGear). Only a boss row is tier-exact.</text>`;
    const keys = [['var(--o3)', 'tier N, as named'], ['var(--o2)', 'one tier below'], ['var(--o1)', 'two or more below']];
    body += keys.map(([c, l], i) => `<rect x="${190 + i * 170}" y="80" width="12" height="12" rx="2" fill="${c}"/><text x="${190 + i * 170 + 18}" y="90">${l}</text>`).join('');
    for (let v = 0; v <= 1.0001; v += 0.25) body += `<line class="g" x1="${fx(x0 + v * bw)}" x2="${fx(x0 + v * bw)}" y1="${y0 - 6}" y2="${y0 + rows.length * rh}"/><text class="ax" x="${fx(x0 + v * bw)}" y="${y0 + rows.length * rh + 16}" text-anchor="middle">${Math.round(v * 100)}%</text>`;
    rows.forEach((r, i) => {
      const y = y0 + i * rh, bh = 20;
      body += `<text class="lab" x="${x0 - 10}" y="${y + 14}" text-anchor="end">${esc(r.label)}</text>`;
      let x = x0;
      const segs = [[r.exact, 'var(--o3)', 'var(--o3text)', 'as named'], [r.one, 'var(--o2)', 'var(--o3text)', 'one below'], [r.rest, 'var(--o1)', 'var(--o1text)', 'two or more below']];
      for (const [f, c, tc, nm] of segs) {
        if (f <= 0.0005) continue;
        const sw = f * bw - 2;
        body += `<rect x="${fx(x)}" y="${y}" width="${fx(Math.max(1, sw))}" height="${bh}" fill="${c}"><title>${esc(`${r.label}: ${Math.round(f * 100)}% ${nm}`)}</title></rect>`;
        if (sw > 44) body += `<text x="${fx(x + sw / 2)}" y="${y + 14}" text-anchor="middle" style="fill:${tc};font-size:11.5px">${Math.round(f * 100)}%</text>`;
        x += f * bw;
      }
    });
    fs.writeFileSync(path.join(dir, 'tier-reality.svg'), svgDoc(w, h, 'What a tier N gear roll actually pays', 'Share of gear pieces that arrive at the tier named, one below, or two or more below, for tier 1 to 7 rolls, against the boss row.', body));
  }

  // 4. Lucky against unlucky: p10 and p90 at the end of each band, four stats, one panel each.
  {
    const B = res.tables.bands;
    const names = Object.keys(B);
    const stats = [['effDps', 'DPS (crit included)', (v) => Math.round(v).toString()], ['ehp', 'Effective HP', (v) => Math.round(v).toString()], ['msSeek', 'Move speed, speed-seeker', (v) => `+${Math.round(v * 100)}%`], ['crit', 'Crit chance', (v) => `${Math.round(v * 100)}%`]];
    const w = 880, pw = 290, rowH = 26, top = 104, ph = names.length * rowH;
    const nice = (max) => { const raw = max / 4; const mag = Math.pow(10, Math.floor(Math.log10(raw))); const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw); return { step, top: Math.ceil(max / step) * step }; };
    const h = top + 2 * (ph + 70) + 10;
    let body = `<text class="t" x="24" y="30">Lucky and unlucky squirrels at the same level</text><text class="st" x="24" y="50">The 10th and 90th percentile ordinary squirrel at the end of each band (median tick between). Each panel has its own scale.</text>`;
    body += `<circle cx="70" cy="72" r="4" fill="var(--s2)" stroke="var(--surface)" stroke-width="2"/><text x="80" y="76">unlucky (p10)</text><circle cx="190" cy="72" r="4" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/><text x="200" y="76">lucky (p90)</text><line x1="300" x2="300" y1="66" y2="78" stroke="var(--ink)" stroke-width="2"/><text x="308" y="76">median</text>`;
    stats.forEach(([m, label, fmt], si) => {
      const px = si % 2 === 0 ? 130 : 130 + pw + 140, py = top + Math.floor(si / 2) * (ph + 70);
      let max = 0; for (const n of names) max = Math.max(max, B[n].stats[m].p90);
      const { step, top: niceMax } = nice(max);
      const X = (v) => px + (v / niceMax) * pw;
      body += `<text class="lab" x="${px}" y="${py - 10}">${esc(label)}</text>`;
      for (let v = 0; v <= niceMax + 1e-9; v += step) { body += `<line class="g" x1="${fx(X(v))}" x2="${fx(X(v))}" y1="${py}" y2="${py + ph}"/><text class="ax" x="${fx(X(v))}" y="${py + ph + 14}" text-anchor="middle">${fmt(v)}</text>`; }
      names.forEach((n, i) => {
        const s = B[n].stats[m], y = py + i * rowH + rowH / 2;
        body += `<text class="ax" x="${px - 8}" y="${y + 4}" text-anchor="end">${n} (L${B[n].level})</text>`;
        body += `<line x1="${fx(X(s.p10))}" x2="${fx(X(s.p90))}" y1="${y}" y2="${y}" stroke="var(--axis)" stroke-width="2"/>`;
        body += `<line x1="${fx(X(s.p50))}" x2="${fx(X(s.p50))}" y1="${y - 6}" y2="${y + 6}" stroke="var(--ink)" stroke-width="2"/>`;
        body += `<circle cx="${fx(X(s.p10))}" cy="${y}" r="4" fill="var(--s2)" stroke="var(--surface)" stroke-width="2"/><circle cx="${fx(X(s.p90))}" cy="${y}" r="4" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/>`;
        body += `<rect class="hit" x="${px}" y="${y - rowH / 2}" width="${pw}" height="${rowH}"><title>${esc(`${label}, ${n} at L${B[n].level}: p10 ${fmt(s.p10)}, median ${fmt(s.p50)}, p90 ${fmt(s.p90)}, p99 ${fmt(s.p99)}`)}</title></rect>`;
      });
    });
    fs.writeFileSync(path.join(dir, 'luck-spread.svg'), svgDoc(w, h, 'Lucky and unlucky squirrels at the same level', 'p10, median and p90 of DPS, effective HP, speed-seeker move speed and crit chance at the end of each level band.', body));
  }
}

// ---------------------------------------------------------------------------------------------
// THE DREY GAP AT GEAR SPEED. test/leapcheck.mjs section 3a, re-run with gear: the same honest
// client (test/_leapclient.mjs, a frame-by-frame port of main.js's jump code), the same bare gap
// (rope bridge B7's eight cells removed), the same 3 starts x 3 aims x 3 charges x leap/jump x
// 60/30/15 fps, replayed into the real server/game.js on a fake clock. The one change: the client
// runs at walk = 7 x (1 + moveSpeed) and the server's body carries that moveSpeed in p.totals.
// Reports the smallest gear move speed at which an honest flight lands on Rill's ring AND the
// server keeps it there. leapcheck proves 0% only (its character wears nothing).
// ---------------------------------------------------------------------------------------------
async function dreyThreshold() {
  const { simulateJump } = await import('../test/_leapclient.mjs');
  let T = 1_700_000_000_000;
  const realNow = Date.now;
  Date.now = () => T;
  try {
    const char = persistence.makeGuestCharacter({ fur: 3 });
    const P = G.makeRuntimePlayer(char);
    class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send() {} close() {} }
    S.players.set(P.id, P);
    S.sockets.set(P.id, new FakeSock());
    quiet(() => G.joinWorld(P));
    const zone = S.zones.get('drey');
    const roped = zone.dungeon;
    const ROPE = [[44, 66], [45, 66], [46, 66], [47, 66], [48, 66], [49, 66], [50, 66], [50, 67]];
    const bare = { ...roped, bridges: Float32Array.from(roped.bridges) };
    for (const [tx, ty] of ROPE) bare.bridges[ty * bare.W + tx] = -1;
    const onRing = (x, z, y) => { const t = D.worldToTile(x, z); return t.tx >= 51 && Math.abs(y - 3) < 0.05 && D.layersAt(roped, t.tx, t.ty).includes(3); };
    const standAt = (x, z, elev) => {
      if (P.zone !== 'drey') { P.portalLockUntil = 0; G.placeInZone(P, 'drey'); }
      Object.assign(P, { x, z, elev, dead: false, climbing: false, gliding: false, glideAnchorAt: 0, glideCeil: 0, airborneUntil: 0, leapUntil: 0, leapSpeed: 0, lastJumpAt: 0, sprinting: false, jumpArc: null, moveLag: 0, stamina: P.maxStamina, lastMoveAt: T });
    };
    const replay = (sim, lat = 40) => {
      const t0 = T;
      for (const { t, msg } of sim.msgs) {
        T = Math.max(T, t0 + t + lat);
        if (msg.t === 'jump' && msg.more !== undefined) G.handleJumpHold(P, msg.more);
    else if (msg.t === 'jump') G.handleJump(P, msg.charge, msg.dx, msg.dz);
        else if (msg.t === 'm') G.handleMove(P, msg.d);
        else if (msg.t === 'fell') G.handleFell(P, msg.drop, msg.y);
      }
      T += 3000; // let any window close
    };
    zone.dungeon = bare;
    const starts = [[43, 64], [43, 65], [43, 66]];
    const aims = [{ x: 102.05, z: 134.05 }, { x: 103, z: 136 }, { x: 103, z: 140 }];
    const rows = [];
    for (let pct100 = 0; pct100 <= 30; pct100 += 1) {
      const ms = pct100 / 100;
      P.totals = { ...P.totals, moveSpeed: ms };
      const walk = 7 * (1 + ms);
      const res = { ms, leapClient: 0, leapServer: 0, jumpClient: 0, jumpServer: 0 };
      for (const [tx, ty] of starts) for (const aim of aims) for (const charge of [1, 0.5, 0]) for (const leap of [true, false]) for (const fps of [60, 30, 15]) {
        const st = D.tileToWorld(tx, ty);
        const dl = Math.hypot(aim.x - st.x, aim.z - st.z);
        const dir = { x: (aim.x - st.x) / dl, z: (aim.z - st.z) / dl };
        const sim = simulateJump({ d: bare, start: { x: st.x, z: st.z, y: 3 }, dir, charge, leap, runUpS: charge >= 1 ? 0.6 : 0.5, sprint: true, steer: 'forward', fps, walk });
        if (!sim.landed || !onRing(sim.touch.x, sim.touch.z, sim.touch.y)) continue;
        res[leap ? 'leapClient' : 'jumpClient']++;
        standAt(st.x, st.z, 3);
        replay(sim);
        if (onRing(P.x, P.z, P.elev)) res[leap ? 'leapServer' : 'jumpServer']++;
      }
      rows.push(res);
    }
    zone.dungeon = roped;
    return rows;
  } finally {
    Date.now = realNow;
  }
}
if (DREY) {
  const rows = await dreyThreshold();
  const first = (k) => rows.find((r) => r[k] > 0)?.ms;
  const show = (v) => (v === undefined ? 'not by +30%' : `+${Math.round(v * 100)}%`);
  out.tables.drey = { rows, leapClient: first('leapClient'), leapServer: first('leapServer'), jumpClient: first('jumpClient'), jumpServer: first('jumpServer') };
  say('## The Drey gap at gear speed (test/leapcheck.mjs 3a re-run with move speed; honest client, real server)');
  say('| move | an honest client lands on the ring from | the server also keeps it there from |');
  say('|---|---|---|');
  say(`| leap (direction held at release) | ${show(first('leapClient'))} | ${show(first('leapServer'))} |`);
  say(`| plain jump (no direction held, full sprint air control) | ${show(first('jumpClient'))} | ${show(first('jumpServer'))} |`);
  say('');
  say(`- flights landing on the ring out of 81 per move, by gear move speed: ${rows.filter((r) => [0, 6, 12, 15, 18, 20, 21, 24, 27, 30].includes(Math.round(r.ms * 100))).map((r) => `+${Math.round(r.ms * 100)}% ${r.leapServer}/${r.jumpServer}`).join(', ')} (leap/jump, server-kept)`);
  say('');
}

// ---------------------------------------------------------------------------------------------
console.log(lines.join('\n'));
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(out, null, 1));
if (KITS_OUT) fs.writeFileSync(KITS_OUT, JSON.stringify(kits));
if (SVG_DIR) writeCharts(out, SVG_DIR);
fs.rmSync(DATA, { recursive: true, force: true });
process.exit(0);
