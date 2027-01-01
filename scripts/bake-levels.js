// Bake procedural/authored zones to editable level files committed in shared/levels/.
// A baked zone becomes the source of truth (generateZone loads it instead of running
// the generator). Procedural zones are frozen at WORLD_SEED; authored zones (drey,
// oakheart, roost) ignore the seed. The generators remain the bake source + fallback.
//
//   node scripts/bake-levels.js            # bake every zone
//   node scripts/bake-levels.js meadow     # bake/freeze one specific zone
//   npm run bake -- drey
import { writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { generateZone, ZONE_DEFS } from '../shared/dungeon.js';
import { serializeDungeon, stringifyLevel } from '../shared/levelformat.js';
import { checkSaveGate } from '../shared/reachability.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const LEVELS_DIR = join(HERE, '..', 'shared', 'levels');
const BAKE_SEED = Number(process.env.WORLD_SEED) || 810502026; // prod default

const only = process.argv[2];
if (only && !ZONE_DEFS[only]) {
  console.error(`unknown zone "${only}" — known: ${Object.keys(ZONE_DEFS).join(', ')}`);
  process.exit(1);
}
mkdirSync(LEVELS_DIR, { recursive: true });

// No arg = REFRESH only zones that already have a committed level file (re-bake in
// place). It deliberately does NOT bake everything — baking a procedural zone freezes
// it at one seed, which you must opt into explicitly with `npm run bake <zone>`.
// An editor-made map (gen 'custom', committed from ⬇ Export) has no generator to re-bake from: its
// file IS the source. Refreshing skips it rather than crashing on a zone with no definition.
const existing = readdirSync(LEVELS_DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => f.replace(/\.json$/, '')).filter((id) => ZONE_DEFS[id]);
const zoneIds = only ? [only] : existing;
if (!zoneIds.length) {
  console.log('No baked zones yet. Bake a specific zone with: npm run bake <zone>');
  process.exit(0);
}

let bad = 0;
for (const zoneId of zoneIds) {
  const def = ZONE_DEFS[zoneId];
  const d = generateZone(zoneId, BAKE_SEED);

  const check = checkSaveGate(d);
  if (!check.ok) {
    console.error(`✗ ${zoneId}: reachability FAILED — ${check.failures.map((f) => `${f.kind}:${f.label}`).join(', ')}`);
    bad++;
    continue;
  }

  const obj = { id: zoneId, gen: def.gen, seed: BAKE_SEED, ...serializeDungeon(d) };
  writeFileSync(join(LEVELS_DIR, `${zoneId}.json`), stringifyLevel(obj));
  const floors = d.tiles.reduce((n, v) => n + v, 0);
  console.log(`✓ ${zoneId}: ${d.W}×${d.H}, ${floors} floor tiles, ${(d.props || []).length} props, ${check.pct}% reachable`);
}

// Rebuild the manifest from whatever level files now exist, so client preloadLevels()
// and server loadBakedLevels() agree on the set without guessing.
const baked = readdirSync(LEVELS_DIR)
  .filter((f) => f.endsWith('.json') && f !== 'index.json')
  .map((f) => f.replace(/\.json$/, ''))
  .sort();
writeFileSync(join(LEVELS_DIR, 'index.json'), stringifyLevel(baked));
console.log(`manifest: ${baked.length ? baked.join(', ') : '(empty)'}`);

process.exit(bad ? 1 : 0);
