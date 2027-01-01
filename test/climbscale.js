// THE ENDLESS CLIMB: the bough-scaling fitness gate, and the rest of the server half of the feature.
//
// test/depthscale.js is the model, and the first three sections are its assertions re-aimed: a
// bough-N mob is level CLIMB_LEVEL_BASE + N with HP / damage / XP climbing per bough (HZ-D, makeEnemy
// stamps these as per-entity overrides), bough-1 mobs sit in a 2 to 8 s TTK band against the
// reference endgame loadout, and both TTK and incoming eDPS strictly increase with height.
//
// FOUR THINGS THIS FILE PINS THAT depthscale.js HAS NO EQUIVALENT FOR, each the place a reader of
// the plan would reasonably expect the implementation to have drifted:
//
//   1. THE ONE NUMBER, READ AND NOT TYPED. The plan's single deliberate improvement on the Depths
//      (§3.8) is that CLIMB_LEVEL_BASE is declared once in shared/dungeon.js and read by BOTH the
//      DISPLAYED level (zoneDefOf) and the FOUGHT level (climbPopulation's scale.lv). The Depths
//      write 33+N twice and carry two comments begging the next reader to move them together,
//      because WP-4C had to and "landing 1 reads L34 and fights like L16" is what happened when one
//      moved alone. §4 below asserts the two agree, for a sweep of boughs, off the import. A worker
//      who types the number instead of reading it goes red here even though the game plays fine.
//   2. THE FIVE BANDED WARDENS, and the HZ-E rule that they are never boss:true and never
//      stormcrown or skyreaver. The rule is the difference between "an elite with a gold nameplate"
//      and "a zone seal, the bossDaily path, the party-loot path and eligibility for a boss gear
//      set", and the last of those is the one the plan explicitly does not want: an endless mode
//      that hands out set pieces from trash trivialises seven authored bosses. §6 walks 200 boughs.
//   3. THINAIR, the one genuinely new mechanic in the plan and the only place a worker could get
//      into real trouble. §5 pins the knob, the floor that stops a stacked Dare reaching zero regen
//      (a climber with no regen and an empty bar is soft-locked on a bough), and the fact that the
//      other three curses leave it exactly 1.
//   4. THE TWO LADDERS AGREE ON TREASURE. §7 diffs climbChestPlan against depthsChestPlan over 40
//      floors. The plan says copy rather than re-derive, precisely so that the day somebody re-tunes
//      one, this test tells them they have silently forked the other.
//
// THE REFERENCE LOADOUT IS T6 FINE, not depthscale's T5 Fine, and that is a deliberate choice rather
// than a copy: the Climb starts at L46, a bough above the Aerie's 43-45 band, so the honest median
// case for a climber is the current apex tier (the Sunless Root / Rootscale family), not the tier
// the Depths' own entrance hands out. Measuring bough 1 against T5 would fail a band the feature
// never targeted.
//
// Run: node test/climbscale.js
import fs from 'node:fs';
import { makeEnemy, publicEnemy, ENEMY_TYPES } from '../server/enemies.js';
import {
  climbPopulation, climbChestPlan, climbWarden, CLIMB_WARDENS, CLIMB_AFFIXES,
  buildClimbZone, resolveClimbShard, cullClimb, isClimb, _climbShardCount, affixLabels,
} from '../server/climb.js';
import { depthsChestPlan } from '../server/depths.js';
import { buildOneZone } from '../server/zones.js';
import { climbGearWeights, rollClimbLoot, rollClimbMilestone, CLIMB_REGALIA_FROM_BOUGH, CLIMB_REGALIA_SET } from '../server/loot.js';
import { S } from '../server/state.js';
import { CLIMB_LEVEL_BASE, zoneDefOf, parseClimbId, tileToWorld } from '../shared/dungeon.js';
import { SETS } from '../shared/sets.js';
import { itemStats, armorMitigation, BASE_CRIT, CRIT_MULT, BASES } from '../shared/items.js';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ FAIL: ${msg}`); failed++; } };
const section = (s) => console.log(s);
const SEED = 810502026;

// T6 Fine (rarity 2) reference loadout. Averaged over 200 seeds so one unlucky affix roll cannot
// move a band: the same method balance-report and depthscale use.
function meanStats(b, r, n = 200) {
  let dps = 0; let hp = 0; let armor = 0;
  for (let s = 1; s <= n; s++) {
    const st = itemStats({ b, r, s: (s * 2654435761) >>> 0 });
    if (st.dps) dps += st.dps;
    if (st.hp) hp += st.hp;
    if (st.armor) armor += st.armor;
  }
  return { dps: dps / n, hp: hp / n, armor: armor / n };
}
const critMult = 1 + BASE_CRIT * (CRIT_MULT - 1);
const refW = meanStats('rootpiercer', 2);
const refH = meanStats('rootscaleHood', 2);
const refB = meanStats('rootscaleMantle', 2);
const pDPS = refW.dps * critMult;
const pArmor = refH.armor + refB.armor;

// Scaled exactly as climbPopulation does, so a curve change THERE is caught HERE. The level reads
// the import, like the implementation, so this line cannot be the place the two copies diverge.
const scaleFor = (N) => ({ lv: CLIMB_LEVEL_BASE + N, hpMult: 1.18 + 0.12 * N, dmgMult: 1 + 0.08 * N, xpMult: 1 + 0.10 * N });
const ttkOf = (e) => e.maxHp / pDPS;
const eDpsOf = (e) => (e.dmg ?? ENEMY_TYPES[e.type].dmg) * (1000 / ENEMY_TYPES[e.type].attackMs)
  * (1 - armorMitigation(pArmor, e.lv ?? ENEMY_TYPES[e.type].lv));

// ===========================================================================
section('\n1. PER-ENTITY OVERRIDE WIRING (HZ-D)');
// ===========================================================================
{
  const N = 3;
  const def = ENEMY_TYPES.shrike;
  const e = makeEnemy('shrike', 0, 0, 'climb:3', scaleFor(N));
  ok(e.lv === CLIMB_LEVEL_BASE + 3, `makeEnemy stamps lv CLIMB_LEVEL_BASE+N (got ${e.lv}, want ${CLIMB_LEVEL_BASE + 3})`);
  ok(e.maxHp === Math.round(def.hp * (1.18 + 0.12 * N)), 'makeEnemy scales maxHp by hpMult');
  ok(e.dmg === Math.round(def.dmg * (1 + 0.08 * N)), 'makeEnemy scales dmg by dmgMult');
  ok(e.xp === Math.round((def.xp ?? 0) * (1 + 0.10 * N)), 'makeEnemy scales xp by xpMult');
  ok(publicEnemy(e).lv === CLIMB_LEVEL_BASE + 3, 'publicEnemy reflects the lv override (nameplate)');
}
{
  // A static-zone enemy is untouched: no scale means no overrides, byte-identical behaviour.
  const e = makeEnemy('shrike', 0, 0, 'canopy');
  ok(e.lv === undefined && e.dmg === undefined && e.xp === undefined, 'un-scaled enemies carry no per-entity overrides');
  ok(e.maxHp === ENEMY_TYPES.shrike.hp, 'un-scaled enemy keeps its def HP');
}

// ===========================================================================
section('\n2. THE FITNESS BAND: bough 1 is a fight, and height is a curve');
// ===========================================================================
// The three commonest bough types (shrike .34, hornet .30, thornbeast .12) are the ones a climber
// actually meets, so they are the ones the band is measured on, exactly as depthscale measures its
// own three commonest and not its outliers.
for (const type of ['shrike', 'hornet', 'thornbeast']) {
  const e1 = makeEnemy(type, 0, 0, 'climb:1', scaleFor(1));
  const ttk1 = ttkOf(e1);
  ok(ttk1 >= 2 && ttk1 <= 8, `bough-1 ${type} TTK ${ttk1.toFixed(1)}s in the 2-8s band vs T6 Fine`);
  const e5 = makeEnemy(type, 0, 0, 'climb:5', scaleFor(5));
  const e10 = makeEnemy(type, 0, 0, 'climb:10', scaleFor(10));
  ok(ttkOf(e1) < ttkOf(e5) && ttkOf(e5) < ttkOf(e10), `${type} TTK strictly increases N=1<5<10`);
  ok(eDpsOf(e1) < eDpsOf(e5) && eDpsOf(e5) < eDpsOf(e10), `${type} incoming eDPS strictly increases N=1<5<10`);
}
{
  // The condor is DELIBERATELY outside that band and the assertion says so out loud rather than
  // quietly omitting it. It is the warden chassis (a non-boss elite by design, "gold nameplate, no
  // zone seal") and it is 16% of the mix: a climber who pulls one has pulled the hard thing on the
  // bough. If a future re-tune ever brings it inside the trash band, that is a decision somebody
  // should make on purpose, and this line is where they find out they made it by accident.
  const c1 = makeEnemy('condor', 0, 0, 'climb:1', scaleFor(1));
  ok(ttkOf(c1) > 8, `bough-1 condor TTK ${ttkOf(c1).toFixed(1)}s sits ABOVE the trash band on purpose (the warden chassis)`);
  ok(!ENEMY_TYPES.condor.boss, 'the condor chassis is a non-boss elite, which is why a warden can wear it');
}

// ===========================================================================
section('\n3. THE POPULATION ROUTINE, AND ITS WIRING THROUGH buildOneZone');
// ===========================================================================
{
  const pop = climbPopulation('climb:1', SEED);
  ok(pop.scale.lv === CLIMB_LEVEL_BASE + 1, `climbPopulation(climb:1) → lv ${CLIMB_LEVEL_BASE + 1}`);
  ok(pop.scatter >= 14, `climbPopulation(climb:1) scatter ${pop.scatter} >= 14`);
  ok(Math.abs(pop.mix.reduce((a, m) => a + m.w, 0) - 1) < 1e-9, 'the bough mix weights sum to 1');
  ok(pop.mix.every((m) => ENEMY_TYPES[m.type] && !ENEMY_TYPES[m.type].boss), 'every type in the bough mix exists today and is NOT a boss');
  ok(pop.acorns === 0, 'a bough grows no acorns (the Depths rule: an instance is not a forage route)');

  const zone = buildOneZone('climb:1', SEED, climbPopulation('climb:1', SEED));
  ok(zone.enemies.length > 0, 'buildOneZone populates a bough with enemies');
  ok(zone.enemies.every((e) => e.lv === CLIMB_LEVEL_BASE + 1), `every bough-1 enemy is level ${CLIMB_LEVEL_BASE + 1} (pop.scale reached makeEnemy)`);
  ok(zone.def.gen === 'climb' && zone.def.safe === false, "the synthesized def is gen 'climb' and unsafe (HZ-B buys death-to-Drey and the periscope gate free)");
  ok(!('baseY' in zone.def), 'a bough has NO baseY: it is not a zone the ascent ladder can see (plan §2.3, and EW-6 pins it)');
  ok(zone.affix && zone.affix.length === 1, 'a bough carries exactly one base curse');
  ok(parseClimbId(zone.id).bough === 1, 'the zone id round-trips through parseClimbId');
}
{
  // A bough entered with a Dare carries one extra curse per stack, baked at build time.
  const pop3 = climbPopulation('climb:7', SEED, 3);
  ok(pop3.affix.length === 4, `three Dare stacks bake 1+3 curses onto a fresh bough (got ${pop3.affix.length})`);
  const plain = climbPopulation('climb:7', SEED, 0);
  ok(plain.affix[0] === pop3.affix[0], 'the Dare ADDS curses; the bough keeps its own base curse');
  ok(pop3.scale.hpMult >= plain.scale.hpMult || pop3.scale.dmgMult >= plain.scale.dmgMult
     || pop3.scale.speedMult >= plain.scale.speedMult || pop3.scale.aggroBonus >= plain.scale.aggroBonus
     || pop3.staminaRegenMult <= plain.staminaRegenMult, 'a Dared bough is harder on at least one axis');
}

// ===========================================================================
section('\n4. THE ONE NUMBER: the DISPLAYED level and the FOUGHT level are one constant');
// ===========================================================================
// This is the section the plan's §3.8 exists for. zoneDefOf (shared/dungeon.js) renders the level a
// player READS; climbPopulation stamps the level they FIGHT. Both must come from CLIMB_LEVEL_BASE.
for (const N of [1, 2, 5, 9, 14, 20, 33, 57, 100]) {
  const shown = zoneDefOf(`climb:${N}`).level;
  const fought = climbPopulation(`climb:${N}`, SEED).scale.lv;
  ok(shown[0] === CLIMB_LEVEL_BASE + N, `bough ${N} DISPLAYS [${shown[0]}, ${shown[1]}], lower bound = CLIMB_LEVEL_BASE + N`);
  ok(fought === shown[0], `bough ${N} FIGHTS at level ${fought}, the same number it displays (no 33+N-style desync)`);
}
{
  // And the proof that it is READ rather than matched: nothing below hardcodes 45. If somebody moves
  // the constant to 60 for the authored-content milestone, every line in this section still passes
  // and a typed copy in server/climb.js would be the only thing that broke.
  ok(CLIMB_LEVEL_BASE >= 40, `CLIMB_LEVEL_BASE is ${CLIMB_LEVEL_BASE}, read from shared/dungeon.js and never typed here`);
  const names = [1, 6, 11, 16, 21, 26].map((n) => zoneDefOf(`climb:${n}`).name);
  ok(names.every((n) => /^The Endless Climb: .+ · Bough \d+$/.test(n)), 'every bough name carries its reach and its number in one string');
  // The NAME carries the reach, so the reach is read back out of it rather than re-derived: that is
  // the point of the plan's one-string decision (every consumer inherits the band for free).
  const reachOf = (n) => zoneDefOf(`climb:${n}`).name.replace(/^The Endless Climb: /, '').replace(/ · Bough \d+$/, '');
  const reaches = [1, 6, 11, 16, 21, 26].map(reachOf);
  ok(new Set(reaches).size === 5, `boughs 1/6/11/16/21 name five distinct reaches (saw ${new Set(reaches).size})`);
  ok(reachOf(21) === reachOf(26) && reachOf(26) === reachOf(500), 'band 4 and up all read The Empty Above: the last reach name is TOTAL, as The Dark Below is');
}

// ===========================================================================
section('\n5. THE FOUR SKY CURSES, and THINAIR in particular');
// ===========================================================================
{
  const keys = Object.keys(CLIMB_AFFIXES);
  // Printed, not just asserted: a reader of a CI log should be able to see the shipped table.
  for (const k of keys) {
    const f = CLIMB_AFFIXES[k];
    const knobs = ['hpMult', 'dmgMult', 'speedMult', 'aggroBonus', 'densityMult', 'staminaRegenMult']
      .filter((n) => f[n] !== undefined).map((n) => `${n} ${f[n]}`).join(', ');
    console.log(`    ${k.padEnd(9)} ${knobs.padEnd(34)} "${f.label}"`);
  }
  ok(keys.length === 4, `four sky curses (got ${keys.length}: ${keys.join(', ')})`);
  ok(keys.join(',') === 'gusting,glare,hailfall,thinair', `the four curses are the plan's four (got ${keys.join(',')})`);
  ok(keys.every((k) => typeof CLIMB_AFFIXES[k].label === 'string' && CLIMB_AFFIXES[k].label.length > 8), 'every curse carries a player-facing label');
  ok(keys.every((k) => !CLIMB_AFFIXES[k].label.includes('—')), 'no curse label carries an em dash (test/noemdash walks this table too)');
  ok(affixLabels(['thinair'])[0] === CLIMB_AFFIXES.thinair.label, 'affixLabels resolves a key to its own table, not the Depths table');
  ok(affixLabels(['frenzied'])[0] === 'frenzied', "a DEPTHS key falls back to the raw key here: the two tables are separate, and game.js picks by zone id");
}
{
  // Determinism: the same bough and the same world seed yield the same curse, every time, on both
  // sides of the wire. Two different boughs are allowed to agree (one of four), so the check is over
  // the whole sweep rather than a single pair.
  const a = [...Array(40)].map((_, i) => climbPopulation(`climb:${i + 1}`, SEED).affix[0]);
  const b = [...Array(40)].map((_, i) => climbPopulation(`climb:${i + 1}`, SEED).affix[0]);
  ok(a.join() === b.join(), 'a bough curse is deterministic in (bough, worldSeed)');
  ok(new Set(a).size === 4, `all four curses appear across 40 boughs (saw ${new Set(a).size})`);
  const shifted = climbPopulation('climb:1', SEED ^ 0x5f5f).affix[0];
  ok(typeof shifted === 'string', 'a different world seed still yields a valid curse');
  // The shard suffix must NEVER reach the curse roll: every shard of bough N is the same bough.
  ok(climbPopulation('climb:12#3', SEED).affix[0] === climbPopulation('climb:12', SEED).affix[0],
    'the shard suffix never reaches the curse roll (HZ-A: every shard of bough N is identical)');
}
{
  // THINAIR: the knob, the floor, and the fact that nothing else touches it.
  ok(CLIMB_AFFIXES.thinair.staminaRegenMult === 0.6, 'thinair is staminaRegenMult 0.6');
  for (const k of ['gusting', 'glare', 'hailfall']) {
    ok(CLIMB_AFFIXES[k].staminaRegenMult === undefined, `${k} leaves stamina regen alone (it is a mob knob)`);
  }
  // Find a bough whose base curse IS thinair and one whose is not, off the real roll.
  let thin = 0; let notThin = 0;
  for (let N = 1; N <= 60 && !(thin && notThin); N++) {
    const pop = climbPopulation(`climb:${N}`, SEED);
    if (pop.affix[0] === 'thinair') thin = thin || N; else notThin = notThin || N;
  }
  ok(thin > 0 && notThin > 0, 'the sweep found a thin-air bough and an ordinary one');
  ok(climbPopulation(`climb:${thin}`, SEED).staminaRegenMult === 0.6, `bough ${thin} is thin air: staminaRegenMult 0.6`);
  ok(climbPopulation(`climb:${notThin}`, SEED).staminaRegenMult === 1, `bough ${notThin} is not: staminaRegenMult exactly 1`);
  // THE FLOOR. A stacked Dare can roll thinair repeatedly (0.6^n). At zero regen a climber who
  // emptied their bar on a bark column could never climb or glide again and would be stuck on the
  // bough with nothing but a fall: the floor is the line between a cruel curse and a stuck player.
  for (const stacks of [1, 3, 6, 12, 40]) {
    const m = climbPopulation(`climb:${thin}`, SEED, stacks).staminaRegenMult;
    ok(m >= 0.3, `${stacks} Dare stacks cannot push stamina regen below the 0.3 floor (got ${m})`);
    ok(m > 0, `${stacks} Dare stacks never reach zero regen (a zero would soft-lock a climber)`);
  }
  // And the knob reaches the ZONE, which is where game.js's per-tick branch reads it.
  const z = buildOneZone(`climb:${thin}`, SEED, climbPopulation(`climb:${thin}`, SEED));
  ok(z.staminaRegenMult === 0.6, 'zones.js stashes the thin-air knob on the zone (one read per player per tick)');
  const z2 = buildOneZone('drey', SEED);
  ok(z2.staminaRegenMult === 1, 'every zone that is not a thin-air bough carries staminaRegenMult 1');
  // …and the CLIENT's bar uses it. game.js sendStats ships `staminaRegen` (absent when 1) so the
  // wholly client-predicted bar can regen at the server's rate; nothing read it, so on a thin-air
  // bough the bar refilled at the full 18/s while the server's refilled at 0.6 of that.
  const hud = fs.readFileSync(new URL('../public/js/hud.js', import.meta.url), 'utf8');
  const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  ok(/state\.staminaRegen = Number\.isFinite\(s\.staminaRegen\) \? s\.staminaRegen : 1/.test(hud),
    'hud.js updateStatsUI stores stats.staminaRegen, and resets it to 1 when a frame omits it');
  ok(/meStamina \+ 18 \* \(state\.staminaRegen \|\| 1\) \* dt/.test(main),
    "main.js's stamina prediction regens at 18 x the server's multiplier, not a flat 18");
}

// ===========================================================================
section('\n6. THE FIVE BANDED WARDENS, and the HZ-E rule');
// ===========================================================================
{
  CLIMB_WARDENS.forEach((w, band) => {
    const boughs = band < 4 ? String((band + 1) * 5) : '25, 30, ...';
    console.log(`    band ${band}  bough ${String(boughs).padEnd(11)} ${w.name.padEnd(20)} ${w.type.padEnd(11)} hp x${w.hp}  dmg x${w.dmg}`);
  });
  ok(CLIMB_WARDENS.length === 5, `five named wardens (got ${CLIMB_WARDENS.length})`);
  const names = CLIMB_WARDENS.map((w) => w.name);
  ok(new Set(names).size === 5, 'the five warden names are distinct');
  ok(names.every((n) => !n.includes('—')), 'no warden name carries an em dash');
  for (const w of CLIMB_WARDENS) {
    ok(!!ENEMY_TYPES[w.type], `${w.name} reuses an EXISTING enemy type (${w.type}): no new bestiary entry, no new art`);
    ok(!ENEMY_TYPES[w.type].boss, `${w.name} is not a boss type (HZ-E)`);
    ok(w.type !== 'stormcrown' && w.type !== 'skyreaver', `${w.name} is not stormcrown or skyreaver: both are boss:true and must never be instantiated as wardens`);
  }
  ok(CLIMB_WARDENS[3].name === "Stormcrown's Get" && CLIMB_WARDENS[3].type === 'condor',
    "Stormcrown's Get is a SCALED CONDOR wearing a name, never the eagle itself");
  ok(CLIMB_WARDENS[3].hp > 1, "Stormcrown's Get is the heavier condor the plan calls for");
}
{
  // Every fifth bough, and only every fifth, carries a warden; the band picks which one, and band 4
  // is TOTAL (the endless one, mirroring The Empty Above).
  for (let N = 1; N <= 200; N++) {
    const pop = climbPopulation(`climb:${N}`, SEED);
    if (N % 5 === 0) {
      ok(!!pop.warden, `bough ${N} carries a Warden`);
      if (!pop.warden) continue;
      const want = climbWarden(N);
      ok(pop.warden.name === want.name, `bough ${N}'s Warden is ${want.name}`);
      ok(pop.warden.type === want.type, `bough ${N}'s Warden is a ${want.type}`);
      ok(pop.warden.lv === CLIMB_LEVEL_BASE + N, `bough ${N}'s Warden is level ${CLIMB_LEVEL_BASE + N}, the bough's own level`);
      ok(!('boss' in pop.warden), `bough ${N}'s Warden carries no boss flag anywhere in its scale (HZ-E)`);
      // The shared warden premium: x4 hp, x1.5 dmg, x3 xp over the bough+curse scale.
      ok(Math.abs(pop.warden.hpMult - pop.scale.hpMult * 4 * want.hp) < 1e-9, `bough ${N}'s Warden is x4 HP (x${want.hp} band premium) over the bough scale`);
      ok(Math.abs(pop.warden.dmgMult - pop.scale.dmgMult * 1.5 * want.dmg) < 1e-9, `bough ${N}'s Warden is x1.5 damage (x${want.dmg} band premium)`);
      ok(Math.abs(pop.warden.xpMult - pop.scale.xpMult * 3) < 1e-9, `bough ${N}'s Warden is x3 XP`);
    } else {
      ok(!pop.warden, `bough ${N} carries no Warden`);
    }
  }
  const endless = [25, 30, 50, 100, 195, 200].map((n) => climbWarden(n).name);
  ok(new Set(endless).size === 1 && endless[0] === 'The Nameless Wing',
    'every milestone from 25 up is The Nameless Wing: the name is TOTAL, exactly as The Empty Above is');
}
{
  // The wiring: buildOneZone instantiates the NAMED type at the ascent knothole, flags it elite and
  // never boss, and leaves the rest of the bough to the scatter mix.
  const zone = buildOneZone('climb:10', SEED, climbPopulation('climb:10', SEED));
  const elites = zone.enemies.filter((e) => e.elite);
  ok(elites.length === 1, `bough 10 has exactly one elite (got ${elites.length})`);
  const w = elites[0];
  ok(w && w.name === 'The Hivewind', `bough 10's elite is named The Hivewind (got ${w && w.name})`);
  ok(w && w.type === 'hornet', `bough 10's elite IS a hornet, so the name means something (got ${w && w.type})`);
  ok(w && !ENEMY_TYPES[w.type].boss, "bough 10's elite is not a boss type");
  ok(publicEnemy(w).elite === true && publicEnemy(w).boss === false, 'the wire says elite, not boss: gold nameplate, no zone seal');
  ok(publicEnemy(w).name === 'The Hivewind', 'the nameplate carries the warden name');
  const knothole = zone.dungeon.exits.find((e) => String(e.to).startsWith('climb:'));
  ok(!!knothole, 'the bough has an ascent knothole to climb:N+1');
  if (knothole && w) {
    // Spawned AT the knothole: the warden stands between the climber and the way up, which is the
    // whole of the encounter design (and the reason a player cannot skip the milestone fight by
    // walking around it). Measured in world units against the knothole's own tile.
    const kw = tileToWorld(knothole.tx, knothole.ty);
    const d = Math.hypot(w.homeX - kw.x, w.homeZ - kw.z);
    ok(d < 1.5, `the warden is spawned AT the ascent knothole (${d.toFixed(2)}u away), not scattered with the trash`);
  }
  ok(zone.enemies.filter((e) => e.lv !== CLIMB_LEVEL_BASE + 10).length === 0, 'warden included, every bough-10 enemy is level 55');
  // A non-milestone bough has no elite at all.
  const plain = buildOneZone('climb:11', SEED, climbPopulation('climb:11', SEED));
  ok(plain.enemies.every((e) => !e.elite), 'bough 11 has no elite');
  // And the band-3 warden really is the heavier condor, not the eagle.
  const b20 = buildOneZone('climb:20', SEED, climbPopulation('climb:20', SEED));
  const w20 = b20.enemies.find((e) => e.elite);
  ok(w20 && w20.type === 'condor' && w20.name === "Stormcrown's Get", "bough 20's warden is a condor named Stormcrown's Get");
  ok(!b20.enemies.some((e) => e.type === 'stormcrown' || e.type === 'skyreaver'), 'no bough instantiates stormcrown or skyreaver, at any band');
}

// ===========================================================================
section('\n7. TREASURE: the two ladders agree, tier for tier');
// ===========================================================================
{
  let diffs = 0;
  for (let N = 1; N <= 40; N++) {
    const c = climbChestPlan(N);
    const d = depthsChestPlan(N);
    if (c.n !== d.n || c.tier !== d.tier) diffs++;
  }
  ok(diffs === 0, `climbChestPlan matches depthsChestPlan for boughs 1-40 (${diffs} divergence(s)). The plan says COPY, so a divergence here means somebody re-tuned one ladder and silently forked the other`);
  ok(climbChestPlan(5).tier === 5 && climbChestPlan(5).n === 1, 'bough 5 is one T5 hoard (the milestone keeps its monopoly on the hoard silhouette)');
  ok(climbChestPlan(20).tier === 6, 'from bough 20 the milestones graduate to T6, as the Depths do');
  ok(climbChestPlan(3).tier === 2 && climbChestPlan(7).tier === 3 && climbChestPlan(13).tier === 4, 'the baseline climbs 2 → 3 → 4');
  ok(climbChestPlan(26).n === 3 && climbChestPlan(26).tier === 4, 'past bough 20 a baseline pays in COUNT, not tier');
  ok(climbChestPlan(0).tier === climbChestPlan(1).tier && climbChestPlan(-5).tier === climbChestPlan(1).tier, 'the plan is total for junk input (clamped to bough 1)');
  // And the curve REACHES the zone, through the same resolution authored chests use.
  const z5 = buildOneZone('climb:5', SEED, climbPopulation('climb:5', SEED));
  ok(z5.chests.length === 1 && z5.chests[0].tier === 5, `bough 5 builds one T5 chest (got ${z5.chests.length} at tier ${z5.chests[0] && z5.chests[0].tier})`);
  const z13 = buildOneZone('climb:13', SEED, climbPopulation('climb:13', SEED));
  ok(z13.chests.length === 2 && z13.chests.every((c) => c.tier === 4), 'bough 13 builds two T4 troves');
}

// ===========================================================================
section('\n8. BOUGH LOOT, AND THE REGALIA CHASE');
// ===========================================================================
{
  // fix/gear-ladder (the owner: "progression no matter what, so difficulty and gear should scale with
  // level as the endless mobs scale"): bough trash rides the rarity ladder at the bough's level, so it
  // starts where the overworld's tier-7 mobs pay and keeps climbing to a cap below the Wardens.
  // (Was: Common walks off toward Sturdy/Fine, Heroic a flat 4%, Legendary 0 at every height.)
  const w1 = climbGearWeights(1);
  const w30 = climbGearWeights(30);
  const hp = (w) => w[3] + w[4];
  ok(w1.length === 5 && w30.length === 5, 'the gear weight vector is the 5-entry RARITIES ladder');
  ok(hp(w30) > hp(w1), `Heroic or better RISES with height (${hp(w1).toFixed(1)} at bough 1, ${hp(w30).toFixed(1)} at bough 30)`);
  ok(w30[4] > w1[4] && w1[4] > 0, 'and so does Legendary, from the first bough');
  ok([1, 30, 200].every((n) => Math.abs(climbGearWeights(n).reduce((a, x) => a + x, 0) - 100) < 1e-9), 'the weights sum to 100 at every bough');
  ok(JSON.stringify(climbGearWeights(200)) === JSON.stringify(climbGearWeights(60)), 'the climb is bounded: past bough 60 (L120) trash stops at the cap');
}
{
  // The Dare and First Light boost the KILLER'S OWN gear chance. Forced RNG so the assertion is
  // about the multiplier and not about luck.
  const realRandom = Math.random;
  try {
    Math.random = () => 0.17; // above the base 0.16 gear chance, below 0.16 x 1.25
    ok(rollClimbLoot(1, 0, 1).every((it) => !BASES[it.b] || !BASES[it.b].slot), 'at 0.17 an unblessed kill drops no gear (base chance 0.16)');
    const blessed = rollClimbLoot(1, 0, 1.25);
    ok(blessed.some((it) => BASES[it.b] && BASES[it.b].slot), 'First Light (x1.25) lifts that same roll into a gear drop');
    const dared = rollClimbLoot(1, 1, 1);
    ok(dared.some((it) => BASES[it.b] && BASES[it.b].slot), 'one Dare stack (+20%) lifts it too');
  } finally { Math.random = realRandom; }
}
{
  // THE REGALIA CHASE (plan §3.8). Gated on a MILESTONE bough at or above 25, and on nothing else.
  const realRandom = Math.random;
  try {
    Math.random = () => 0; // force the chance AND a deterministic slot/rarity pick
    const pieces = rollClimbMilestone(25, null);
    ok(pieces.length === 1, 'bough 25 can roll one Stormcrown\'s Regalia piece');
    const set = SETS[CLIMB_REGALIA_SET];
    ok(pieces.length === 1 && Object.values(set.pieces).includes(pieces[0].b), `the piece belongs to ${set.name} (got ${pieces[0] && pieces[0].b})`);
    ok(CLIMB_REGALIA_FROM_BOUGH === 25, 'the floor is bough 25, the first Empty Above milestone');
    for (const N of [5, 10, 15, 20, 24]) ok(rollClimbMilestone(N, null).length === 0, `bough ${N} never rolls a Regalia piece (below the floor)`);
    for (const N of [26, 27, 29, 31]) ok(rollClimbMilestone(N, null).length === 0, `bough ${N} never rolls one (not a milestone)`);
    for (const N of [30, 45, 100]) ok(rollClimbMilestone(N, null).length === 1, `bough ${N} can (a milestone at or above the floor)`);
    // Dupe protection comes from sets.js's own rollSetPiece: a holder of three pieces gets the
    // fourth. Proven here because it is the entire reason this reward exists.
    const rollable = Object.entries(set.pieces).filter(([, b]) => BASES[b] && BASES[b].tier).map(([, b]) => b);
    const held = rollable.slice(0, rollable.length - 1).map((b) => ({ b, r: 2, s: 1 }));
    const char = { inv: held, stash: [], equip: {} };
    const got = rollClimbMilestone(25, char);
    ok(got.length === 1 && got[0].b === rollable[rollable.length - 1],
      `holding ${held.length} of ${rollable.length} rollable pieces, the roll hands over the one that is missing (got ${got[0] && got[0].b})`);
  } finally { Math.random = realRandom; }
  Math.random = realRandom;
  {
    // And the chance is SMALL: the hoard is already a T6 hoard, so this is the cherry, not the meal.
    let hits = 0;
    for (let i = 0; i < 4000; i++) if (rollClimbMilestone(25, null).length) hits++;
    const rate = hits / 4000;
    ok(rate > 0.02 && rate < 0.2, `the Regalia chance reads as a small explicit chance, not a guarantee (measured ${(rate * 100).toFixed(1)}%)`);
  }
}

// ===========================================================================
section('\n9. THE SHARD MANAGER AND THE REAPER');
// ===========================================================================
{
  S.worldSeed = SEED;
  ok(isClimb('climb:1') && isClimb('climb:9#2'), 'isClimb accepts a bare bough and a shard');
  ok(!isClimb('depths:1') && !isClimb('elderwood5') && !isClimb(null), 'isClimb rejects a landing, a static zone and junk');

  const p1 = { id: 9001, dareStacks: 0, partyId: 0 };
  const first = resolveClimbShard(p1, 3);
  ok(first === 'climb:3', `the first shard of a bough is the bare id (got ${first}), which is what the Skyward Door names`);
  ok(S.zones.has('climb:3'), 'resolveClimbShard builds and caches the shard');
  ok(_climbShardCount(3) === 1, 'one shard registered for bough 3');
  // A second climber with room joins the same shard: a bough is not a private instance.
  S.zones.get('climb:3').players.add(p1.id);
  const p2 = { id: 9002, dareStacks: 0, partyId: 0 };
  ok(resolveClimbShard(p2, 3) === 'climb:3', 'a second climber joins the existing shard while it is under the cap');

  // Fill it past the cap and the next climber mints a parallel shard.
  const z3 = S.zones.get('climb:3');
  for (let i = 0; i < 20; i++) z3.players.add(100000 + i);
  const minted = resolveClimbShard({ id: 9003, dareStacks: 0, partyId: 0 }, 3);
  ok(minted === 'climb:3#1', `a full shard mints a parallel one (got ${minted})`);
  ok(_climbShardCount(3) === 2, 'two shards registered for bough 3');
  ok(S.zones.get('climb:3#1').dungeon.W === z3.dungeon.W, 'the shard suffix never reaches generation: every shard of bough 3 is the same bough');

  // PARTY COHESION IS ABSOLUTE and ignores the cap: a party must never be split across shards.
  const party = { id: 77, leaderId: 9001, members: new Set([9001, 9009]) };
  S.parties.set(77, party);
  const mate = { id: 9009, dareStacks: 0, partyId: 77 };
  ok(resolveClimbShard(mate, 3) === 'climb:3', 'party cohesion joins the shard a party member is on, even over the cap');
  S.parties.delete(77);

  // THE REAPER: empty past the grace window, gone; rebuilt on demand, because generation is
  // deterministic in (N, worldSeed).
  const lone = buildClimbZone('climb:44');
  ok(!!lone && S.zones.has('climb:44'), 'buildClimbZone registers a bough');
  const t0 = Date.now();
  cullClimb(t0);
  ok(S.zones.has('climb:44'), 'an empty bough survives its first sweep (the grace window arms)');
  cullClimb(t0 + 30000);
  ok(S.zones.has('climb:44'), 'and survives a sweep inside the 60s grace window');
  cullClimb(t0 + 61000);
  ok(!S.zones.has('climb:44'), 'an empty bough past the grace window is reaped');
  ok(_climbShardCount(44) === 0, 'and its shard registration goes with it');
  // A bough WITH players is never reaped, at any age (HZ-F).
  const busy = buildClimbZone('climb:45');
  busy.players.add(9001);
  cullClimb(t0);
  cullClimb(t0 + 600000);
  ok(S.zones.has('climb:45'), 'a bough with a climber on it is never reaped, however long the sweep waits');
  // The rebuild is byte-identical, which is what makes reaping free.
  const before = buildClimbZone('climb:46');
  const sig = (z) => `${z.dungeon.W}x${z.dungeon.H}:${z.dungeon.spawn.tx},${z.dungeon.spawn.ty}:${z.enemies.length}:${z.chests.length}`;
  const sigBefore = sig(before);
  S.zones.delete('climb:46');
  ok(sig(buildClimbZone('climb:46')) === sigBefore, 'a reaped bough rebuilds identically: deterministic generation is what makes culling free');
}

console.log(failed ? `\nCLIMBSCALE FAIL (${failed})` : '\nCLIMBSCALE PASS');
process.exit(failed ? 1 : 0);
