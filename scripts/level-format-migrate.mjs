#!/usr/bin/env node
// LEVEL FORMAT MIGRATION: rewrite every committed level at the current LEVEL_FORMAT_VERSION through
// the level format's own read and write (never the bake, which regenerates), and PROVE it lossless.
//
// For each shared/levels/<id>.json (index.json excepted):
//   1. load the file as committed and deserialize it (the loader every server and client runs);
//   2. serialize that dungeon again, keeping the file's own header keys (id, gen, seed, name) first,
//      in the order the file had them, so only the format line and nothing a reader sees changes;
//   3. deserialize the rewritten document and require it equal to step 1's dungeon, array by array
//      and key by key: the tiles, heights, bridges, every style layer, the tile types, the bricks, the
//      stacked platforms, rooms, spawn, exits, POIs, props and the authored decor.
// It refuses to write any file that fails step 3. `--check` reports without writing.
//
//   node scripts/level-format-migrate.mjs           # rewrite + prove
//   node scripts/level-format-migrate.mjs --check   # prove only (exit 1 if a file is not current)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeDungeon, deserializeDungeon, stringifyLevel, LEVEL_FORMAT_VERSION } from '../shared/levelformat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'shared/levels');
const check = process.argv.includes('--check');
const HEADER = ['id', 'gen', 'seed', 'name'];

const KEYS = ['W', 'H', 'tiles', 'heights', 'bridges', 'bridgeStyle', 'floorStyle', 'tileType', 'tileTypes', 'bricks', 'decks2', 'rooms', 'spawn', 'exits', 'pois', 'props', 'decor'];
const norm = (v) => (ArrayBuffer.isView(v) ? Array.from(v) : v);
export function sameDungeon(a, b) {
  for (const k of KEYS) {
    if (JSON.stringify(norm(a[k])) !== JSON.stringify(norm(b[k]))) return k;
  }
  return null;
}

let bad = 0, wrote = 0, current = 0;
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json') && x !== 'index.json').sort()) {
  const file = path.join(DIR, f);
  const text = fs.readFileSync(file, 'utf8');
  const raw = JSON.parse(text);
  const before = deserializeDungeon(raw);
  const body = serializeDungeon(before);
  const doc = {};
  for (const k of Object.keys(raw)) if (HEADER.includes(k)) doc[k] = raw[k];
  Object.assign(doc, body);
  const out = stringifyLevel(doc);
  const diff = sameDungeon(before, deserializeDungeon(JSON.parse(out)));
  if (diff) { console.log(`  ✗ ${f}: '${diff}' would change; not written`); bad++; continue; }
  // anything the old file carried that the serializer does not (it would be silently dropped)
  const lost = Object.keys(raw).filter((k) => !(k in doc));
  if (lost.length) { console.log(`  ✗ ${f}: top-level ${lost.join(', ')} would be dropped; not written`); bad++; continue; }
  if (out === text) { current++; continue; }
  if (check) { console.log(`  · ${f}: format ${raw.format} -> ${LEVEL_FORMAT_VERSION} pending`); bad++; continue; }
  fs.writeFileSync(file, out);
  wrote++;
  console.log(`  ✓ ${f}: format ${raw.format} -> ${LEVEL_FORMAT_VERSION}, lossless`);
}
console.log(`${wrote} rewritten, ${current} already current, ${bad} refused or pending`);
process.exit(bad ? 1 : 0);
