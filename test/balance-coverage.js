// WP-4 — the balance-gate weld. balance-report.js --assert now DERIVES its coverage from
// POPULATIONS: a mob placed in a zone's mix/packs with no balance Z-row is a hard FAIL, not a
// silent green (the HZ-Gate bug). This locks the derivation:
//   - the real world passes (regression-lock: the derivation reproduces today's coverage),
//   - a synthetic zone placing an unregistered mob FAILs (the acceptance test, unit form),
//   - a Z tier with no TIER_SET/DPS_LADDER entry FAILs (the WP-4B tier-guard).
// The end-to-end "add a mob → CI red → remove" acceptance is `node scripts/balance-report.js
// --assert` itself (run by npm test); this is its fast unit twin.
// Run: node test/balance-coverage.js
import { coverageFailures, Z, DPS_LADDER, TIER_SET } from '../scripts/balance-report.js';
import { POPULATIONS } from '../server/zones.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };

// --- regression-lock: the live world is fully covered ---
const real = coverageFailures();
ok(real.length === 0, `the shipped POPULATIONS + Z are fully covered (0 failures; got ${real.length}${real.length ? ': ' + real[0] : ''})`);

// --- coverage derivation is real: it actually reads POPULATIONS ---
const placed = new Set();
for (const pop of Object.values(POPULATIONS)) for (const e of [...(pop.mix || []), ...(pop.packs || [])]) if (e && e.type) placed.add(e.type);
const zMobs = new Set();
for (const def of Object.values(Z)) for (const m of def.mobs || []) zMobs.add(m);
ok(placed.size > 0 && [...placed].every((m) => zMobs.has(m)), 'every mob POPULATIONS places is present in some Z row (the invariant the gate enforces)');

// --- an unregistered mob placed in a zone FAILs (the acceptance test, unit form) ---
const withUnreg = { ...POPULATIONS, meadow: { mix: [{ type: 'fieldmouse', w: 1 }, { type: 'gremlinsprocket', w: 0.1 }] } };
const unregFails = coverageFailures(withUnreg, Z, TIER_SET, DPS_LADDER);
ok(unregFails.some((f) => /gremlinsprocket/.test(f) && /no balance Z-row/.test(f)), 'an unregistered mob in a mix produces a pointed coverage FAIL');

// packs are covered too (not just mix)
const withUnregPack = { z: { packs: [{ type: 'nopemob', w: 1 }] } };
ok(coverageFailures(withUnregPack, Z, TIER_SET, DPS_LADDER).some((f) => /nopemob/.test(f)), 'an unregistered mob in a packs list is also caught');

// --- a Z tier with no gear mapping FAILs (WP-4B tier-guard) ---
const zBadTier = { ghostzone: { mobs: ['fieldmouse'], tier: 9, onramp: false, bestHeal: 80 } };
const tierFails = coverageFailures({}, zBadTier, TIER_SET, DPS_LADDER);
ok(tierFails.some((f) => /tier 9/.test(f) && /TIER_SET\/DPS_LADDER/.test(f)), 'a Z tier with no TIER_SET/DPS_LADDER entry FAILs with the tier-guard message');

// a Z tier that DOES map does not trip the guard
ok(!coverageFailures({}, { z: { mobs: ['fieldmouse'], tier: 1, onramp: true, bestHeal: 15 } }, TIER_SET, DPS_LADDER).length, 'a mapped tier (1) does not trip the tier-guard');

console.log(failures === 0 ? '\nBALANCE-COVERAGE PASS' : `\nBALANCE-COVERAGE FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
