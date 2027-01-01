// Endless Depths depth-scaling fitness (P7-3): a landing-N mob is level 33+N with HP / damage / XP
// climbing per floor (HZ-D — makeEnemy stamps these as per-entity overrides), landing-1 mobs sit
// in the 2–8s TTK band vs T5 Fine gear, and both TTK and incoming eDPS strictly increase with
// depth. The static-zone bestiary stays untouched (no scale → no overrides).
// WP-4C/HZ-4-D: the level offset moved from 15+N to 33+N so the mob level matches zoneDefOf's
// displayed [33+N, 35+N] (the Depths entry relocated from the Canopy/L15 to the Sunless
// Root/L33) — hpMult/dmgMult/xpMult curves are unchanged, only the level number moved.
// Run: node test/depthscale.js
import { makeEnemy, publicEnemy, ENEMY_TYPES } from '../server/enemies.js';
import { depthsPopulation } from '../server/depths.js';
import { buildOneZone } from '../server/zones.js';
import { itemStats, armorMitigation, BASE_CRIT, CRIT_MULT } from '../shared/items.js';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ FAIL: ${msg}`); failed++; } };

// T5 Fine (rarity 2) reference loadout — the median endgame case, straight out of balance-report.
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
const w = meanStats('moonpiercer', 2); const h = meanStats('moonscaleHood', 2); const b = meanStats('moonscaleMantle', 2);
const pDPS = w.dps * critMult;
const pArmor = h.armor + b.armor;

// scale exactly as depthsPopulation does, so a curve change there is caught here.
const scaleFor = (N) => ({ lv: 33 + N, hpMult: 1.18 + 0.12 * N, dmgMult: 1 + 0.08 * N, xpMult: 1 + 0.10 * N });
const ttkOf = (e) => e.maxHp / pDPS;
const eDpsOf = (e) => (e.dmg ?? ENEMY_TYPES[e.type].dmg) * (1000 / ENEMY_TYPES[e.type].attackMs)
  * (1 - armorMitigation(pArmor, e.lv ?? ENEMY_TYPES[e.type].lv));

// --- per-entity override wiring (HZ-D)
{
  const N = 3;
  const def = ENEMY_TYPES.rotgrub;
  const e = makeEnemy('rotgrub', 0, 0, 'depths:3', scaleFor(N));
  ok(e.lv === 36, `makeEnemy stamps lv 33+N (got ${e.lv}, want 36)`);
  ok(e.maxHp === Math.round(def.hp * (1.18 + 0.12 * N)), 'makeEnemy scales maxHp by hpMult');
  ok(e.dmg === Math.round(def.dmg * (1 + 0.08 * N)), 'makeEnemy scales dmg by dmgMult');
  ok(e.xp === Math.round((def.xp ?? 0) * (1 + 0.10 * N)), 'makeEnemy scales xp by xpMult');
  ok(publicEnemy(e).lv === 36, 'publicEnemy reflects the lv override (nameplate)');
}

// --- a static-zone enemy is untouched (no scale → no overrides, byte-identical behavior)
{
  const e = makeEnemy('rotgrub', 0, 0, 'hollowdeep');
  ok(e.lv === undefined && e.dmg === undefined && e.xp === undefined, 'un-scaled enemies carry no per-entity overrides');
  ok(e.maxHp === ENEMY_TYPES.rotgrub.hp, 'un-scaled enemy keeps its def HP');
}

// --- landing-1 mobs sit in the 2–8s band; TTK + eDPS strictly increase with depth
for (const type of ['rotgrub', 'gloomcrawler', 'rootling']) {
  const e1 = makeEnemy(type, 0, 0, 'depths:1', scaleFor(1));
  const ttk1 = ttkOf(e1);
  ok(ttk1 >= 2 && ttk1 <= 8, `landing-1 ${type} TTK ${ttk1.toFixed(1)}s in the 2–8s band vs T5 Fine`);
  const e5 = makeEnemy(type, 0, 0, 'depths:5', scaleFor(5));
  const e10 = makeEnemy(type, 0, 0, 'depths:10', scaleFor(10));
  ok(ttkOf(e1) < ttkOf(e5) && ttkOf(e5) < ttkOf(e10), `${type} TTK strictly increases N=1<5<10`);
  ok(eDpsOf(e1) < eDpsOf(e5) && eDpsOf(e5) < eDpsOf(e10), `${type} incoming eDPS strictly increases N=1<5<10`);
}

// --- population routine + the buildOneZone wiring that carries pop.scale into makeEnemy
{
  const pop = depthsPopulation('depths:1');
  ok(pop.scale.lv === 34 && pop.scatter >= 14, 'depthsPopulation(depths:1) → lv 34, scatter ≥ 14');
  const zone = buildOneZone('depths:1', 810502026, depthsPopulation('depths:1'));
  ok(zone.enemies.length > 0, 'buildOneZone populates a depths landing with enemies');
  ok(zone.enemies.every((e) => e.lv === 34), 'every landing-1 enemy is level 34 (pop.scale reached makeEnemy)');
}

console.log(failed ? `\nDEPTHSCALE FAIL (${failed})` : '\nDEPTHSCALE PASS');
process.exit(failed ? 1 : 0);
