// LP4: pull the live level drafts (via /admin/export, or straight off a local volume) and
// write any that differ from their committed shared/levels/<zone>.json into the checkout, in
// canonical stringifyLevel() form — so the diff a human reviews before merging stays clean
// and git-diffable, matching bake-levels.js's output shape exactly.
//
// This script NEVER commits, merges, or pushes on its own (deploy-flag discipline: no
// auto-merge during live play). It only rewrites files in the working tree. The lead reviews
// the diff, commits on a `levels/snapshot-<date>` branch, and stages a PR. AFTER that PR
// merges and deploys, clear the matching drafts with `/levelrevert <zone>` (in-game) so the
// committed file becomes live again and git stops drifting — that's what closes the loop.
//
// Usage:
//   node scripts/snapshot-levels.js --url https://sqwirld.example --token $EXPORT_TOKEN
//   node scripts/snapshot-levels.js --data-dir /path/to/volume   # local/test server, no HTTP
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringifyLevel } from '../shared/levelformat.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LEVELS_DIR = path.join(HERE, '..', 'shared', 'levels');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') out.url = argv[++i];
    else if (a === '--token') out.token = argv[++i];
    else if (a === '--data-dir') out.dataDir = argv[++i];
  }
  return out;
}

function usageAndExit() {
  console.error('Usage: node scripts/snapshot-levels.js --url <server> --token <export-token>');
  console.error('   or: node scripts/snapshot-levels.js --data-dir <path-to-volume>   (local test server)');
  process.exit(1);
}

// Returns { zoneId: parsedLevelJson } — the exact exportAll().levels shape (B8's
// restore-export.mjs already relies on this same shape).
async function loadLevels({ url, token, dataDir }) {
  if (dataDir) {
    const dir = path.join(dataDir, 'levels');
    const levels = {};
    let files = [];
    try { files = fs.readdirSync(dir); } catch { /* no drafts on this volume yet */ }
    for (const f of files) {
      if (!f.endsWith('.json')) continue; // skips history/ (a directory) and any .bak files too
      try { levels[f.replace(/\.json$/, '')] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
      catch (e) { console.warn(`  skipped unreadable draft ${f}: ${e.message}`); }
    }
    return levels;
  }
  if (!url || !token) usageAndExit();
  const res = await fetch(`${url.replace(/\/+$/, '')}/admin/export`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) { console.error(`✖ /admin/export failed: HTTP ${res.status}`); process.exit(1); }
  const data = await res.json();
  return data && data.levels && typeof data.levels === 'object' ? data.levels : {};
}

// Content-equal ignoring `_meta` (volume-only save bookkeeping — never belongs in git).
function sameContent(a, b) {
  const { _meta: _am, ...aClean } = a || {};
  const { _meta: _bm, ...bClean } = b || {};
  return JSON.stringify(aClean) === JSON.stringify(bClean);
}

const args = parseArgs(process.argv.slice(2));
if (!args.dataDir && !(args.url && args.token)) usageAndExit();

const levels = await loadLevels(args);
const ids = Object.keys(levels).sort();
if (!ids.length) {
  console.log('No live level drafts found — nothing to reconcile.');
  process.exit(0);
}

fs.mkdirSync(LEVELS_DIR, { recursive: true });

let changed = 0;
let added = 0;
let unchanged = 0;
for (const id of ids) {
  const draft = levels[id];
  if (!draft || typeof draft !== 'object') continue;
  const { _meta, ...canonical } = draft; // never commit volume-only bookkeeping
  const committedPath = path.join(LEVELS_DIR, `${id}.json`);
  let committed = null;
  try { committed = JSON.parse(fs.readFileSync(committedPath, 'utf8')); } catch { /* new zone — no committed file yet */ }
  if (committed && sameContent(committed, canonical)) { unchanged++; continue; }
  fs.writeFileSync(committedPath, stringifyLevel(canonical));
  if (committed) {
    changed++;
    console.log(`✓ updated ${id}.json${_meta?.by ? ` (last edited by ${_meta.by} at ${_meta.savedAt || 'unknown time'})` : ''}`);
  } else {
    added++;
    console.log(`+ added ${id}.json (new zone — no prior committed file; review before merging)`);
  }
}

// Rebuild the manifest from whatever's now committed, same convention as bake-levels.js, so
// client preloadLevels() and server loadBakedLevels() keep agreeing on the set.
const baked = fs.readdirSync(LEVELS_DIR)
  .filter((f) => f.endsWith('.json') && f !== 'index.json')
  .map((f) => f.replace(/\.json$/, ''))
  .sort();
fs.writeFileSync(path.join(LEVELS_DIR, 'index.json'), stringifyLevel(baked));

console.log(`\n${changed} updated, ${added} added, ${unchanged} already matched committed.`);
if (changed || added) {
  console.log('Review the working-tree diff, commit on a levels/snapshot-<date> branch, and stage a PR.');
  console.log('After it merges + deploys, clear the matching drafts with /levelrevert <zone> (in-game) so committed becomes live again.');
} else {
  console.log('Nothing to commit — every live draft already matches its committed file.');
}
