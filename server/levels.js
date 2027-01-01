// Load committed/baked level files into the shared BAKED registry at server boot,
// BEFORE buildZones runs. With no files present this is a no-op and zones generate
// procedurally exactly as before. A volume draft (DATA_DIR/levels/<zone>.json) — the
// owner's live edit from the editor — overrides the committed file for preview.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { registerBakedLevel } from '../shared/dungeon.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const COMMITTED_DIR = join(HERE, '..', 'shared', 'levels');

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

// LP4: content-equal ignoring `_meta` (volume-only save bookkeeping — never present on a
// committed file, and irrelevant to whether the GEOMETRY has drifted from git).
function sameLevelContent(a, b) {
  const { _meta: _am, ...aClean } = a;
  const { _meta: _bm, ...bClean } = b;
  return JSON.stringify(aClean) === JSON.stringify(bClean);
}

// dataDir = the persistence DATA_DIR (Railway volume) where live edits are drafted.
export function loadBakedLevels(dataDir) {
  let loaded = 0;
  const seen = new Set();
  const committedJson = new Map(); // zoneId -> parsed committed JSON, kept for the LP4 diff below

  // 1) committed levels in shared/levels/ (the canonical, CI-tested source)
  if (existsSync(COMMITTED_DIR)) {
    for (const f of readdirSync(COMMITTED_DIR)) {
      if (!f.endsWith('.json') || f === 'index.json') continue;
      const zoneId = f.replace(/\.json$/, '');
      const json = readJson(join(COMMITTED_DIR, f));
      if (json) { registerBakedLevel(zoneId, json); seen.add(zoneId); loaded++; committedJson.set(zoneId, json); }
      else console.warn(`[levels] skipped unreadable ${f}`);
    }
  }

  // 2) volume drafts override committed files (owner preview on the test server)
  const draftDir = dataDir && join(dataDir, 'levels');
  if (draftDir && existsSync(draftDir)) {
    for (const f of readdirSync(draftDir)) {
      if (!f.endsWith('.json') || f === 'index.json') continue;
      const zoneId = f.replace(/\.json$/, '');
      const json = readJson(join(draftDir, f));
      if (!json) continue;
      registerBakedLevel(zoneId, json);
      if (!seen.has(zoneId)) loaded++;
      seen.add(zoneId);
      // LP4 boot warning: informational, not a correctness alarm (LP1 already serves the
      // draft correctly either way) — just a nudge that git has drifted from what's live,
      // so the level-snapshot chore should run before this zone next ships in a wave PR.
      const committed = committedJson.get(zoneId);
      if (committed && !sameLevelContent(committed, json)) {
        const meta = json._meta || {};
        console.warn(`[levels] DRAFT OVERRIDES COMMITTED for ${zoneId} (saved ${meta.savedAt || 'unknown time'} by ${meta.by || 'unknown'}) — run the level-snapshot chore to reconcile`);
      }
    }
  }

  if (loaded) console.log(`[levels] loaded ${loaded} baked zone(s): ${[...seen].join(', ')}`);
  return [...seen];
}

// EDITOR E2E M10 — A MAP MADE IN THE EDITOR CAN BE PUBLISHED THROUGH GIT. ⬇ Export of an editor-made
// map writes `gen: 'custom'` and (since this fix) its `name`; committing that file to shared/levels/
// registered its geometry at boot, but the map itself (its ZONE_DEFS entry: that it exists, its name)
// lived only in the volume's customzones.json, and buildZones builds only ZONE_DEFS ids. On a fresh
// deploy the committed map was never built and every door to it led nowhere. This lists the
// committed custom maps so index.js can define the ones the volume does not already know.
export function committedCustomZones(dir = COMMITTED_DIR) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const json = readJson(join(dir, f));
    if (!json || json.gen !== 'custom') continue;
    const id = f.replace(/\.json$/, '');
    const name = typeof json.name === 'string' && json.name.trim() ? json.name.trim().slice(0, 40) : id;
    out.push({ id, name });
  }
  return out;
}
