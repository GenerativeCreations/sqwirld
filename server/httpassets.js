// PERF-1 / PERF-2 — the HTTP surface's cost controls, shared by index.js's static + JSON routes
// and livelevels.js's draft-level route:
//   • conditional requests (a weak ETag + Last-Modified → 304)
//   • negotiated compression (brotli, else gzip) for text-ish types
//   • a bounded in-memory body cache so a file is read + compressed at most ONCE per deploy
//   • a generous global per-IP request limiter (only /admin/* was ever bounded)
//
// WHY (the newsletter math): every asset was served `Cache-Control: no-cache` with NO validator —
// no ETag, no Last-Modified — so there was no 304 path at all and a revalidation could only ever
// be answered with a full 200. 2,000 clicks × ~1.3 MB ≈ 2.6 GB of egress and ~80,000 full-body
// responses, out of the same process that runs the 20 Hz game tick. public/js/title.js alone fires
// ~18 of those requests at module top level on EVERY page load, before the player clicks Play.
//
// `no-cache` is DELIBERATELY kept on the game's own assets: it means "revalidate, don't serve
// blind", not "don't store". With a validator attached that revalidation now costs ~200 bytes
// instead of the whole file, while a plain refresh still picks up a fresh deploy the instant a
// file's bytes change (the ETag is derived from size + mtime, so it moves when the file does).
//
// EVENT-LOOP DISCIPLINE: the tick shares this process, so nothing here is synchronous —
// fs.promises for reads and zlib's callback API for compression both run on the libuv threadpool.
// Compressed bodies are cached per (file, etag, encoding), and concurrent misses for the SAME key
// share ONE in-flight promise: without that, a launch burst would kick off N simultaneous brotli
// passes over the 1.2 MB vendored three.module.js.

import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const gzipAsync = promisify(zlib.gzip);
const brotliAsync = promisify(zlib.brotliCompress);

// ---------------------------------------------------------------------------
// Compression policy
// ---------------------------------------------------------------------------

// Text-ish types only. Re-compressing an already-compressed container (png/ico/woff2) burns CPU to
// make the payload marginally BIGGER, which is the classic own-goal here — the deny-list is
// expressed as an allow-list so a newly added binary MIME can never opt itself in by accident.
const COMPRESSIBLE = /^(?:text\/|application\/(?:javascript|json|manifest\+json|xml)|image\/svg\+xml)/i;
export function isCompressible(contentType) {
  return COMPRESSIBLE.test(String(contentType || ''));
}

// Below ~1 KB the gzip/brotli framing costs more than it saves, and the packet count is unchanged.
const MIN_COMPRESS_BYTES = 1024;
// Brotli quality 5 ≈ gzip's speed with a materially better ratio; quality 11 (the zlib default)
// is ~20× slower for a few percent, which is the wrong trade for a body we may compress on the
// fly (the nonce'd HTML document is never cacheable — see index.js).
const BROTLI_QUALITY = 5;

async function compress(buf, enc) {
  if (enc === 'br') {
    return brotliAsync(buf, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
      },
    });
  }
  return gzipAsync(buf, { level: zlib.constants.Z_DEFAULT_COMPRESSION });
}

// `req` is a real IncomingMessage in production, but the level-editor tests drive these routes with
// a bare {method,url} stub — so every header read goes through this, never req.headers directly.
const hdr = (req, name) => (req && req.headers ? req.headers[name] : undefined);

// Parse Accept-Encoding into the set of codings the client will actually take, honouring `;q=0`
// (which means "explicitly refuse this one" — sending it anyway would break that client).
function acceptedEncodings(req) {
  const out = new Set();
  for (const part of String(hdr(req, 'accept-encoding') || '').split(',')) {
    const bits = part.trim().split(';');
    const token = bits[0].trim().toLowerCase();
    if (!token) continue;
    const q = bits.slice(1).map((s) => s.trim()).find((s) => s.startsWith('q='));
    if (q && Number(q.slice(2)) === 0) continue;
    out.add(token);
  }
  return out;
}

// '' = send identity. Brotli first (better ratio, and every browser that speaks it also speaks gzip).
function negotiate(req, allowed, byteLength) {
  if (!allowed || byteLength < MIN_COMPRESS_BYTES) return '';
  const accepted = acceptedEncodings(req);
  if (accepted.has('br')) return 'br';
  if (accepted.has('gzip')) return 'gzip';
  return '';
}

// ---------------------------------------------------------------------------
// Validators + conditional requests
// ---------------------------------------------------------------------------

// WEAK etags on purpose: the same resource has different bytes as identity / gzip / br, so a strong
// validator would be a lie. If-None-Match uses the weak comparison function, so a weak tag still
// gets the 304 — this is what nginx does when it compresses.
function statEtag(st) {
  return `W/"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
}
export function contentEtag(body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  return `W/"${crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 22)}"`;
}

// Weak comparison: W/"x" and "x" match. Also honours `If-None-Match: *`.
function etagMatches(header, etag) {
  const mine = etag.replace(/^W\//, '');
  for (const raw of String(header).split(',')) {
    const candidate = raw.trim().replace(/^W\//, '');
    if (candidate === '*' || candidate === mine) return true;
  }
  return false;
}

function notModified(req, etag, lastModifiedMs) {
  const inm = hdr(req, 'if-none-match');
  if (inm) return etagMatches(inm, etag); // If-None-Match wins outright when present (RFC 9110)
  const ims = hdr(req, 'if-modified-since');
  if (ims && lastModifiedMs) {
    const since = Date.parse(ims);
    // HTTP dates have 1s resolution — floor ours before comparing or every response is a false miss.
    if (!Number.isNaN(since) && Math.floor(lastModifiedMs / 1000) * 1000 <= since) return true;
  }
  return false;
}

// A 304 carries the validators and the caching policy, never the entity headers (no Content-Length,
// no Content-Encoding — there is no entity). The security headers ride along on EVERY response,
// including this one, so a 304 is never a hole in the CSP/nosniff posture.
function send304(res, headers, etag, lastModified) {
  const out = { ETag: etag, Vary: 'Accept-Encoding' };
  for (const [k, v] of Object.entries(headers)) {
    if (/^content-(type|length|encoding)$/i.test(k)) continue;
    out[k] = v;
  }
  if (lastModified) out['Last-Modified'] = lastModified;
  res.writeHead(304, out);
  res.end();
}

// ---------------------------------------------------------------------------
// Bounded body cache (raw + per-encoding), keyed by path AND etag
// ---------------------------------------------------------------------------

// Keyed on the etag as well as the path, so an edited file is a natural MISS — dev keeps working
// and a deploy never serves a stale body. The whole public/ + shared/ tree is ~2.8 MB, so these
// ceilings are headroom, not a squeeze; they exist so a future giant asset can't quietly turn the
// cache into a memory leak.
const MAX_CACHED_FILE_BYTES = 4 * 1024 * 1024;
const MAX_CACHE_BYTES = 48 * 1024 * 1024;
const bodyCache = new Map(); // `${filePath}\0${etag}\0${enc}` -> { body, encoding }
const inFlight = new Map();  // same key -> Promise<{ body, encoding }> (thundering-herd guard)
let cacheBytes = 0;

function cacheGet(key) { return bodyCache.get(key); }
function cachePut(key, entry) {
  if (entry.body.length > MAX_CACHED_FILE_BYTES) return;
  // Simple eviction: once over the ceiling, drop from the front (insertion order) until we fit.
  // A game server's asset set is fixed and tiny, so this is a backstop, not a hot path.
  while (cacheBytes + entry.body.length > MAX_CACHE_BYTES && bodyCache.size) {
    const [k, v] = bodyCache.entries().next().value;
    bodyCache.delete(k);
    cacheBytes -= v.body.length;
  }
  bodyCache.set(key, entry);
  cacheBytes += entry.body.length;
}

// Read (and optionally compress) `filePath` once per (etag, encoding). Concurrent callers for the
// same key await the SAME promise instead of each doing their own read + compress.
//
// Resolves to { body, encoding } — the encoding is reported back rather than inferred from the
// byte length, so a Content-Encoding header can never disagree with the bytes underneath it (which
// would be a blank page, not a slow one).
function loadBody(filePath, etag, enc) {
  const key = `${filePath}\0${etag}\0${enc}`;
  const hit = cacheGet(key);
  if (hit) return Promise.resolve(hit);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const work = (async () => {
    const raw = await fs.promises.readFile(filePath);
    if (!enc) {
      const entry = { body: raw, encoding: '' };
      cachePut(key, entry);
      return entry;
    }
    let out;
    try {
      out = await compress(raw, enc);
    } catch {
      return { body: raw, encoding: '' }; // compression failed — serve identity rather than nothing
    }
    // A "compressed" body that grew is a pure loss; fall back to identity for it.
    if (out.length >= raw.length) return { body: raw, encoding: '' };
    const entry = { body: out, encoding: enc };
    cachePut(key, entry);
    return entry;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}

// ---------------------------------------------------------------------------
// Public: serve a file from disk
// ---------------------------------------------------------------------------

// Returns false when the path isn't a readable file, so the caller can 404 or fall through to its
// own resolution order (livelevels.js relies on that: no draft → the committed/static path).
// `headers` must already carry Content-Type, Cache-Control and the security headers.
export async function serveAsset(req, res, filePath, { headers, compressible }) {
  let st;
  try { st = await fs.promises.stat(filePath); } catch { return false; }
  if (!st.isFile()) return false;

  const etag = statEtag(st);
  const lastModified = st.mtime.toUTCString();
  if (notModified(req, etag, st.mtimeMs)) { send304(res, headers, etag, lastModified); return true; }

  const enc = negotiate(req, compressible, st.size);
  let loaded;
  try { loaded = await loadBody(filePath, etag, enc); } catch { return false; } // vanished mid-flight
  res.writeHead(200, {
    ...headers,
    ETag: etag,
    'Last-Modified': lastModified,
    Vary: 'Accept-Encoding',
    'Content-Length': loaded.body.length,
    ...(loaded.encoding ? { 'Content-Encoding': loaded.encoding } : {}),
  });
  res.end(loaded.body);
  return true;
}

// ---------------------------------------------------------------------------
// Public: serve an in-memory body
// ---------------------------------------------------------------------------

// For bodies that don't come from a file: the nonce'd HTML document, and the memoized custom-store
// JSON. Pass `etag` to enable the 304 path; OMIT it for anything whose body must be regenerated per
// response (the HTML document — a cached/validated body would outlive its single-use CSP nonce).
export async function sendBuffer(req, res, body, { headers, compressible, etag = null }) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  if (etag && notModified(req, etag, 0)) { send304(res, headers, etag, null); return; }

  const enc = negotiate(req, compressible, buf.length);
  let out = buf;
  if (enc) {
    try {
      const packed = await compress(buf, enc);
      if (packed.length < buf.length) out = packed;
    } catch { /* fall through to identity */ }
  }
  const applied = out === buf ? '' : enc;
  res.writeHead(200, {
    ...headers,
    ...(etag ? { ETag: etag } : {}),
    Vary: 'Accept-Encoding',
    'Content-Length': out.length,
    ...(applied ? { 'Content-Encoding': applied } : {}),
  });
  res.end(out);
}

// ---------------------------------------------------------------------------
// PERF-2: global per-IP HTTP rate limit
// ---------------------------------------------------------------------------

// Everything except /admin/* was completely unbounded, including three routes that do real work per
// request: the custom-store JSON (a full JSON.stringify of the store — now memoized, see
// palette.js / assets.js / items-store.js) and /shared/levels/<id>.json (a fresh readFile against
// the same volume the game saves to).
//
// Sized to be invisible in normal play: a cold page load is ~21 requests (title.js fires ~18 of
// them at module top level) and a warm one is mostly 304s, so 300/min/IP is >10× a legitimate
// visitor. The caller keys this on clientIp() and skips it for shared/local addresses via
// capExempt(), exactly like every other per-IP cap — a TRUST_PROXY misconfig must never be able to
// lock the whole player base out through the front door (AD-1).
const HTTP_MAX_PER_MIN = Number(process.env.HTTP_MAX_PER_MIN || 300);
const HTTP_WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 50_000; // bound the map under a distributed flood
const httpHits = new Map(); // ip -> { count, windowStart }
let lastPrune = 0;

export function httpThrottled(ip, now = Date.now()) {
  // Opportunistic prune, at most once per window — the map must not grow with unique attacker IPs.
  if (now - lastPrune > HTTP_WINDOW_MS) {
    lastPrune = now;
    for (const [k, rec] of httpHits) if (now - rec.windowStart > HTTP_WINDOW_MS) httpHits.delete(k);
    if (httpHits.size > MAX_TRACKED_IPS) {
      // Still oversized after a prune = a genuinely distributed flood, which an app-level per-IP
      // bucket can't answer anyway. Drop the bookkeeping rather than the server's memory; the
      // windows simply restart. Logged so it's visible, not silent.
      console.warn(`[http] per-IP rate map exceeded ${MAX_TRACKED_IPS} entries — resetting windows`);
      httpHits.clear();
    }
  }
  const rec = httpHits.get(ip);
  if (!rec || now - rec.windowStart > HTTP_WINDOW_MS) {
    httpHits.set(ip, { count: 1, windowStart: now });
    return false;
  }
  return ++rec.count > HTTP_MAX_PER_MIN;
}
