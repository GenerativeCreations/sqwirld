import fs from 'node:fs';
import path from 'node:path';
import { serveAsset, sendBuffer, contentEtag } from './httpassets.js';

// PERF-1: both replies here are JSON, both were served `no-cache` with NO validator, and both are
// on public/js/title.js's module-top-level fan-out — the index, then one request PER level id. So a
// repeat visitor re-downloaded the whole set on every page load. They now carry an ETag (content
// hash for the computed index, size+mtime for the on-disk draft) and negotiate br/gzip, which turns
// that fan-out into ~13 conditional requests answered with ~200 bytes each.
const JSON_HEADERS = (securityHeaders) => ({
  ...securityHeaders,
  'Content-Type': 'application/json',
  'Cache-Control': 'no-cache',
});

// Cache of the last liveLevelIds() computation. There's exactly one live root+dataDir per
// process, so a single cached array is enough — no TTL: a fresh draft/custom-zone must be
// visible on the VERY NEXT request, so this is invalidated explicitly (never time-based) by
// persistence.js's writers (saveLevel, deleteLevelDraft, addCustomZone) — the only ways the
// on-disk set of level ids can change. See invalidateLiveLevelIdsCache below.
let liveLevelIdsCache = null;

export function invalidateLiveLevelIdsCache() {
  liveLevelIdsCache = null;
}

export function liveLevelIds(root, dataDir, customZones) {
  if (liveLevelIdsCache) return liveLevelIdsCache;
  const ids = new Set();
  for (const file of fs.readdirSync(path.join(root, 'shared', 'levels'), { withFileTypes: true })) {
    if (file.isFile() && file.name.endsWith('.json') && file.name !== 'index.json') ids.add(file.name.slice(0, -5));
  }
  try {
    for (const file of fs.readdirSync(path.join(dataDir, 'levels'), { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.json')) ids.add(file.name.slice(0, -5));
    }
  } catch { /* no drafts yet */ }
  for (const zone of customZones) if (zone && typeof zone.id === 'string') ids.add(zone.id);
  liveLevelIdsCache = [...ids].sort();
  return liveLevelIdsCache;
}

// Returns true when the live-level layer handled the request. A false result lets
// index.js continue through its existing committed/static path. Async: the per-zone draft
// read below must never block the tick's event loop (index.js awaits this per-request).
export async function handleLiveLevelRequest(req, res, { root, dataDir, customZones, securityHeaders = {} }) {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (req.method === 'GET' && urlPath === '/shared/levels/index.json') {
    // Computed in memory from the (already cached) id list, so a content hash is the natural
    // validator — it changes exactly when the live set of levels does.
    const json = JSON.stringify(liveLevelIds(root, dataDir, customZones));
    await sendBuffer(req, res, json, { headers: JSON_HEADERS(securityHeaders), compressible: true, etag: contentEtag(json) });
    return true;
  }
  if (req.method !== 'GET' || !/^\/shared\/levels\/[^/]+\.json$/.test(urlPath)) return false;

  const draftRoot = path.join(dataDir, 'levels');
  const zoneFile = urlPath.slice('/shared/levels/'.length);
  const draftPath = path.normalize(path.join(draftRoot, zoneFile));
  // Path-traversal guard BEFORE any read — a pure string check, no I/O either way.
  if (!draftPath.startsWith(draftRoot + path.sep)) {
    res.writeHead(403, securityHeaders);
    res.end('Forbidden');
    return true;
  }
  // serveAsset returns false for a missing/unreadable draft, which preserves this route's whole
  // contract: no draft → fall through to index.js's committed/static path. It also replaces the
  // unconditional per-request readFile with a stat + (usually) a 304, so an unbounded repeat-request
  // flood no longer means unbounded disk I/O against the volume the game saves to.
  return serveAsset(req, res, draftPath, { headers: JSON_HEADERS(securityHeaders), compressible: true });
}
