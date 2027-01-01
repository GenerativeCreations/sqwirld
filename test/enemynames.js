// CONTENT.md §2 touchpoint 4 — the client display-name table. `publicEnemy` only puts `name` on
// the wire for the specially-named elites (the Depths Warden), so EVERY other type's label comes
// from `enemyName` in public/js/hud.js. Miss one and it doesn't crash or desync — it quietly
// renders its raw type id ("stormcrown") on the nameplate, the boss health bar, the enemy tooltip
// and the level editor. That silence is exactly why it drifted to 17 missing types before this
// test existed (HZ-Name-duplication: the name has to be typed on BOTH sides of the wire).
//
// We lock three things:
//   - every ENEMY_TYPES key has an enemyName entry (the touchpoint-4 gate itself),
//   - no stale entries for types the server no longer defines (catches a rename typo'd one side),
//   - each label mirrors the server `name` verbatim, upper-cased for bosses (the §2.4 convention).
//
// hud.js can't be imported here: it pulls in minimap.js, which grabs a 2D canvas context at module
// scope. So we extract the literal from source (the same "scan the client source" shape as
// test/imports.mjs) and evaluate it — the table is pure data, no identifiers to resolve.
// Run: node test/enemynames.js
import fs from 'node:fs';
import { ENEMY_TYPES } from '../server/enemies.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } };

const src = fs.readFileSync('public/js/hud.js', 'utf8');
const m = src.match(/export function enemyName\s*\([^)]*\)\s*\{\s*return\s*(\{[\s\S]*?\})\s*\[\s*type\s*\]/);
if (!m) {
  console.log('  ✗ could not find the enemyName lookup literal in public/js/hud.js — did its shape change?');
  console.log('\nENEMYNAMES FAIL (1)');
  process.exit(1);
}
const NAMES = new Function(`return ${m[1]}`)();

// --- every server type has a client label, spelled the way the convention says ---
for (const [type, def] of Object.entries(ENEMY_TYPES)) {
  const want = def.boss ? def.name.toUpperCase() : def.name;
  ok(type in NAMES, `ENEMY_TYPES.${type} has no enemyName entry — it would render as the raw id "${type}"`);
  if (type in NAMES) {
    ok(NAMES[type] === want,
      `enemyName.${type} is ${JSON.stringify(NAMES[type])}, expected ${JSON.stringify(want)} ` +
      `(${def.boss ? 'boss → server name UPPER-CASED' : 'regular mob → server name verbatim'})`);
  }
}

// --- and no orphans pointing at types the server dropped or renamed ---
for (const type of Object.keys(NAMES)) {
  ok(type in ENEMY_TYPES, `enemyName has a stale "${type}" entry — no such ENEMY_TYPES key`);
}

// --- the fallback itself must survive (a stale client must never crash on a new server type) ---
ok(/\}\s*\[\s*type\s*\]\s*\|\|\s*type/.test(src), 'enemyName keeps its `|| type` fallback for unknown types');

const n = Object.keys(ENEMY_TYPES).length;
console.log(failures === 0
  ? `ENEMYNAMES PASS (${n} enemy types, all named)`
  : `ENEMYNAMES FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
