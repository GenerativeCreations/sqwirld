// ACORN DEPTHS server entry: static files + WebSocket router + boot.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { S, nid, send, round2, notePlayerPeak } from './state.js';
import { funnelBorn } from './funnel.js'; // ONBOARDING P1 §9 f1
import { ipBucket } from './ipbucket.js'; // DOS-2c: fold an IPv6 /64 into ONE per-IP bucket
import * as persistence from './persistence.js';
import { loadBakedLevels, committedCustomZones } from './levels.js';
import { buildZones } from './zones.js';
import { cullDepths } from './depths.js';
import { ZONE_DEFS } from '../shared/dungeon.js';
import { PROTO } from '../shared/proto.js'; // Stage 0: /healthz advertises the protocol the picker gates on
import { WORLD_ID, OFFICIAL_WORLD } from './world.js'; // Stage 1: world identity + trust domain
import { WORLD_PASSWORDED, checkWorldPass, validateWorldPassConfig, WORLD_PASS_FAIL_REASON, WORLD_PASS_FAIL_CODE } from './worldpass.js'; // Stage 3/R6: the world password
import { WS_MAX_PAYLOAD } from '../shared/levelformat.js';
import * as game from './game.js';
import { handleTrade } from './trade.js';
import { handleSaveZone, handleDevZone, handleNewZone, handleRenameZone, handleDeleteZone, handleLinkPortal, handleRelinkPortal, handleLevelChatCommand, seedLevelVersions } from './leveledit.js';
import { handleAiRequest, handleAiGen } from './ai.js';
import { handleParty, pushPartyState } from './party.js';
import { checkName, checkChat } from './namefilter.js';
import { gatherNode } from './professions.js';
import { handleLiveLevelRequest } from './livelevels.js';
import { loadPalette, getCustomMaterialsJson, handlePaletteEdit } from './palette.js';
import { loadAssets, getCustomAssetsJson, handleAssetEdit } from './assets.js';
import { loadItems, getCustomItemsJson, handleItemEdit } from './items-store.js';
import { loadQuests, handleQuestEdit } from './quests-store.js'; // P12-1: the in-game quest editor's store
// PERF-1/2: ETag + 304, br/gzip negotiation, the bounded body cache, and the global per-IP HTTP
// bucket all live in one shared module (server/httpassets.js) so livelevels.js gets them too.
import { serveAsset, sendBuffer, isCompressible, httpThrottled } from './httpassets.js';
import * as offsite from './offsite.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

{
  const verdict = validateWorldPassConfig();
  if (!verdict.ok) {
    console.error(`   \u2716 ${verdict.reason}`);
    process.exit(1);
  }
}

// O2: record every error to the console AND a durable, count-tracked log so prod issues
// aren't invisible in the platform log alone (the count surfaces in the owner's editor HUD).
function recordError(label, err) {
  console.error(`${label}:`, err?.message || err);
  persistence.logError(label, err);
}
// A2/H1: the admin token must be high-entropy or the endpoint stays DISABLED. A weak token is
// treated exactly like an unset one (refuse, don't merely warn) — a short token is brute-forceable
// and the export dumps every account's password-hash. 24 chars ≈ a sane floor for a random token.
const ADMIN_TOKEN_MIN = 24;
function adminTokenConfigured() { return (process.env.ADMIN_TOKEN || '').length >= ADMIN_TOKEN_MIN; }
// Constant-time token compare for the admin export. Hash both to a fixed length first so
// timingSafeEqual never throws on a length mismatch (and the length isn't leaked by timing).
function tokenOk(given) {
  const expected = process.env.ADMIN_TOKEN || '';
  if (expected.length < ADMIN_TOKEN_MIN) return false; // unset OR too weak → endpoint disabled
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
// A2/H1: bound hits on /admin/* — the export reads + JSON.stringifies the WHOLE character store
// on every call, so even an authenticated caller looping it is a CPU/IO DoS + token-brute surface.
// Keys on clientIp() (the H3-fixed helper) — NOT req.socket.remoteAddress, which behind Railway
// is the proxy's single egress IP → one shared bucket for every caller (the AD-1 trap, HTTP side).
const ADMIN_MAX_PER_MIN = Number(process.env.ADMIN_MAX_PER_MIN || 10);
const ADMIN_WINDOW_MS = 60_000;
const adminHits = new Map(); // ip -> { count, windowStart }
function adminThrottled(ip) {
  const now = Date.now();
  const rec = adminHits.get(ip);
  if (!rec || now - rec.windowStart > ADMIN_WINDOW_MS) { adminHits.set(ip, { count: 1, windowStart: now }); return false; }
  return ++rec.count > ADMIN_MAX_PER_MIN;
}

// ---------------------------------------------------------------------------
// X-1 · Owner admin console (/admin/ui + its three JSON endpoints)
//
// One token-gated page for the jobs the owner shouldn't have to log into the game to do. v1 is
// deliberately tiny: list characters, mint a passphrase reset code, read the issuance audit.
//
// AUTH is the EXISTING /admin/export contract, unchanged and reused verbatim: `Authorization:
// Bearer <ADMIN_TOKEN>`, constant-time compare via tokenOk(), a ≥24-char token or the whole
// surface stays disabled, the same per-IP adminThrottled() bucket in front, and the same generic
// `403 Forbidden` refusal with SECURITY_HEADERS on it. No new auth idiom, no ?token= query form
// (A2: query strings land in proxy logs and the Referer header), no cookie, no session.
//
// The PAGE at /admin/ui is a static shell and carries no data, so it is served without a token
// (a browser cannot put a Bearer header on a navigation) — it asks for the token once, holds it
// in a JS variable, and sends it on every fetch. It is 404 when ADMIN_TOKEN isn't configured, the
// same 404 any other unknown /admin/* path gets, so an unconfigured world doesn't advertise that
// the console exists. public/admin.html is reachable ONLY through /admin/ui (the raw /admin.html
// static path is refused below) so there is exactly one entry point, and nothing in the game
// client or the landing page links to it.
// ---------------------------------------------------------------------------

// Issuance cap, separate from and stricter than the general /admin/* throttle. Owner-only is not
// the same as safe: a STOLEN token shouldn't be able to sweep the whole roster and mint a code for
// every account before anyone notices. Deliberately GLOBAL rather than per-IP — the per-IP bucket
// is the wrong shape for a stolen credential, which can rotate addresses freely. 5/min is many
// times a real "my friend is locked out" rate and still turns a sweep into an alarm.
const ADMIN_RESET_MAX_PER_MIN = Number(process.env.ADMIN_RESET_MAX_PER_MIN || 5);
let resetIssueWindowStart = 0;
let resetIssueCount = 0;
function resetIssueThrottled() {
  const now = Date.now();
  if (now - resetIssueWindowStart > ADMIN_WINDOW_MS) { resetIssueWindowStart = now; resetIssueCount = 1; return false; }
  return ++resetIssueCount > ADMIN_RESET_MAX_PER_MIN;
}

// HZ-A: audit every issuance — issuer, target, expiry — and NEVER the code itself. The console's
// audit view reads this ring (this process's admin-console activity only; the game-side /resetpass
// lines still go to stdout via game.js, which is where the platform log collects them). A bounded
// ring, not a file: an audit view must not become a disk-write amplifier on an authenticated route.
const ADMIN_AUDIT_MAX = 50;
const adminAudit = [];
function adminAuditLog(line) {
  const at = new Date().toISOString();
  adminAudit.push({ at, line });
  if (adminAudit.length > ADMIN_AUDIT_MAX) adminAudit.shift();
  console.log(`[admin] ${line}`);
}

// The identity the console issues resets AS. The admin token holder is the world owner by
// definition — but the console must NOT get a bypass around SEC-1 layer 2, so it passes a real
// name into persistence.issueResetCode() and lets that module's independent isGrantAuthority()
// check rule on it exactly as it rules on an in-game /resetpass. Same env contract game.js parses;
// falls back to the recorded founder on a world with no env owner. If neither exists this is ''
// and layer 2 will refuse any PRIVILEGED target — fail-closed, which is the correct default.
const ADMIN_ENV_OWNERS = (process.env.OWNER_NAMES || process.env.OWNER_NAME || '').split(',').map((s) => s.trim()).filter(Boolean);
function adminIssuerName() { return ADMIN_ENV_OWNERS[0] || game.founderName() || ''; }

// The character listing's projection. An ALLOWLIST, never a denylist: the character record grows
// (a new field lands in persistence.js) far more often than this file is reviewed, so a "delete
// the secrets" projection would leak the next credential-shaped field somebody adds. Building a
// fresh object from six named fields cannot leak passHash/salt/pv/resumeHash/resetCodeHash/
// resetCodeExpiresAt no matter what the record grows — test/adminui.mjs locks that.
function adminCharacterRows() {
  const online = new Set([...S.players.values()].map((p) => p.char));
  return [...persistence.allCharacters()]
    .map((c) => ({
      name: c.name,
      level: c.level | 0,
      lastSeen: c.lastSeen || 0,
      online: online.has(c),
      dev: game.isOwnerName(c.name),      // any editor access — the SEC-1 "privileged target" set
      owner: game.isGrantOwner(c.name),
    }))
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
}

// Read a small JSON request body. Bounded hard (4 KB — the only body we accept is `{"name":"…"}`)
// so an authenticated-but-hostile caller can't stream an unbounded body at us. Resolves null on
// oversize/malformed input; the caller answers with the same generic refusal either way.
function readJsonBody(req, maxBytes = 4096) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

// Backstop: a stray rejection (e.g. from the now-async message handler or a disk
// hiccup during a save) should be logged, not crash the live server for everyone.
process.on('unhandledRejection', (err) => recordError('unhandledRejection', err));
process.on('uncaughtException', (err) => recordError('uncaughtException', err)); // log + survive (game server)

// W9 (smooth deploys, Tier 1): flipped true the instant Railway sends SIGTERM before a redeploy.
// While draining we refuse NEW connections and /healthz advertises `draining:true` so an uptime
// monitor / LB sees the state; the graceful-shutdown handler (bottom of file) broadcasts the
// notice, flushes to disk, and closes live sockets with code 4100. Declared here (before the HTTP
// + WS handlers that read it) though only ever written in gracefulShutdown().
let shuttingDown = false;

const WORLDS_UI = process.env.WORLDS_UI === '1' || process.env.WORLDS_UI === 'true';
const WORLDS_OFFICIAL_URL = process.env.WORLDS_OFFICIAL_URL || '/worlds/official.json';
const WORLDS_DIRECTORY_URL = process.env.WORLDS_DIRECTORY_URL || '';

// An env var interpolated into a response HEADER is an injection sink: a `;` would append a whole
// new CSP directive (`; script-src *`) and a CR/LF would split the response. So tokens are
// ALLOW-LISTED BY SHAPE against the three forms a CSP source expression may legitimately take
// here, rather than merely stripped of dangerous characters.
//
// The character-class version of this filter was WRONG and the test caught it: splitting
// `"https: ; script-src * 'unsafe-inline'"` on whitespace leaves `script-src` and `*` as tokens
// that are individually made of "safe" characters, so they sailed through and landed INSIDE
// connect-src — turning an operator's typo into `connect-src … *`, which is connect-anywhere.
// A shape allow-list refuses both: a bare word is not a host (a host needs a dot), and `*` is
// not a form we accept at all — say `https:` if that is what you mean.
const WORLDS_CONNECT_SRC_FORMS = [
  /^[a-z][a-z0-9+.-]*:$/i,                                 // a scheme:            https:  wss:
  /^https?:\/\/(\*\.)?[a-z0-9._-]+(:\d+)?$/i,              // an explicit origin:  https://a.example:8443
  /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i,            // a host (dot required): *.sqwirld.com
];
const WORLDS_CONNECT_SRC_DROPPED = [];
const WORLDS_CONNECT_SRC = (process.env.WORLDS_CONNECT_SRC || '')
  .split(/\s+/)
  .filter(Boolean)
  .filter((t) => {
    const good = WORLDS_CONNECT_SRC_FORMS.some((re) => re.test(t));
    if (!good) WORLDS_CONNECT_SRC_DROPPED.push(t);
    return good;
  })
  .slice(0, 12)
  .join(' ');

// ---------------------------------------------------------------------------
// Static file server
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  // WP-1: without this, .webmanifest serves as application/octet-stream and iOS ignores
  // the manifest entirely (no standalone install). Must be application/manifest+json.
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const csp = (scriptSrc) => `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:${WORLDS_CONNECT_SRC ? ` ${WORLDS_CONNECT_SRC}` : ''}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;

const SECURITY_HEADERS = {
  'Content-Security-Policy': csp("'self'"),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
};
const NOT_FOUND_HEADERS = { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' };

// The HTML response's headers: same set, but script-src also admits this response's nonce.
const htmlSecurityHeaders = (nonce) => ({ ...SECURITY_HEADERS, 'Content-Security-Policy': csp(`'self' 'nonce-${nonce}'`) });

// Stamp the per-response nonce onto every INLINE <script> in the document (a tag with a `src=` is
// already covered by 'self' and is left untouched). Deliberately dumb and total: any inline block
// added to index.html later is nonced automatically, so a future edit can't silently break the
// page — and test/xss.mjs asserts the served HTML has no un-nonced inline script left.
function injectNonce(html, nonce) {
  return html.replace(/<script(?![^>]*\ssrc=)/gi, `<script nonce="${nonce}"`);
}

function injectWorldId(html) {
  return html.replace('<head>', `<head>\n  <meta name="sqwirld-world" content="${WORLD_ID}">`);
}

// WP-E / WP-3 / WP-1: the three global custom-content stores. A Map, NOT an object literal —
// the lookup key is the raw request path, and `({...})['constructor']` on an object literal is a
// truthy hit that would call a wrong "handler". A Map only ever matches a key actually put in it.
const CUSTOM_STORE_ROUTES = new Map([
  ['/shared/materials-custom.json', getCustomMaterialsJson],
  ['/shared/assets-custom.json', getCustomAssetsJson],
  ['/shared/items-custom.json', getCustomItemsJson],
]);

const httpServer = http.createServer(async (req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  // PERF-2: ONE generous global bucket in front of the WHOLE unauthenticated HTTP surface. Only
  // /admin/* was ever throttled, which left the routes that do real per-request work wide open —
  // the three custom-store JSON endpoints and /shared/levels/<id>.json (a readFile against the very
  // volume the game saves to). Keyed on clientIp() and skipped via capExempt() for shared/local
  // addresses, exactly like every other per-IP cap: a TRUST_PROXY misconfig would otherwise collapse
  // every player into one bucket and lock the game out through the front door (AD-1). 300/min is
  // >10× a legitimate cold page load (~21 requests), so a real visitor can never feel it.
  const ip = clientIp(req);
  if (!capExempt(ip) && httpThrottled(ip)) {
    res.writeHead(429, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' });
    res.end('Too Many Requests');
    return;
  }
  if (urlPath === '/healthz') {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(JSON.stringify({
      ok: true,
      // TEST HARNESS IDENTITY, and the one field here that is absent in production.
      //
      // test/_server.mjs spawns this server on an OS-assigned free port and then has to answer a
      // question no other field on this route can: "is the process listening on that port the one I
      // just spawned?" A fixed-port suite that asked only "did /healthz answer 200" shipped a real
      // bug (PR #136): Docker Desktop listens on 9000 on the owner's Mac, the spawned child died on
      // EADDRINUSE, Docker answered the probe, and five assertions ran against a world the suite had
      // never created. So the harness passes a per-run random TEST_NONCE and refuses any /healthz
      // whose nonce is not the one it generated.
      //
      // `...(x ? {k:v} : {})` rather than a plain key: with TEST_NONCE unset, which is every real
      // deployment, this JSON is byte-identical to what it was before this line existed. Nothing in
      // the server reads or gates on the value, it is not a credential, and it is only ever set by a
      // test that spawned this process itself, so echoing it back grants a caller nothing it did not
      // already hand us.
      ...(process.env.TEST_NONCE ? { nonce: process.env.TEST_NONCE } : {}),
      worldId: WORLD_ID,   // Stage 1/1B: which world this origin is
      proto: PROTO,        // Stage 0: the picker's PROTO gate (shared/proto.js)
      players: S.players.size,
      cap: MAX_PLAYERS,    // Stage 0: population LABELS need a denominator, not a raw count
      // Stage 3/R6: the 🔒 chip the Worlds picker renders, and the one contract field that MUST be
      // probed rather than announced. A directory row can claim anything; only the world itself
      // knows whether its door is locked, and a player who is shown "open" and then refused at the
      // join has been lied to by our own UI. A boolean, never the password — this route is public,
      // unauthenticated and CORS-open, and "is there a lock" is already discoverable by knocking.
      passworded: WORLD_PASSWORDED,
      ephemeral: persistence.isEphemeral(),
      draining: shuttingDown,
      tick: tickStats(),
      characterCount: persistence.characterCount(),
      rssMb: Math.round(process.memoryUsage.rss() / (1024 * 1024)),
      disk: await persistence.diskStats(),
      // O1: "did the offsite backup actually run?" is the one question about this feature that
      // cannot be answered from inside the box, and it is exactly the question whose wrong answer
      // cost the old Actions job four months of silence. Three fields read from the state file on
      // the volume: the ISO timestamp of the last SUCCESS, whether the most recent attempt
      // succeeded, and how many copies are in the bucket. Always present, so an unconfigured world
      // answers {last:null, ok:false, objects:0} rather than omitting the key — "no backup" and
      // "server too old to say" must not look the same to an uptime monitor.
      //
      // Nothing here is a secret and nothing is newly exposed: no bucket name, no account id, no
      // key name, no passphrase. A count and a date, on a route that is already public, for the
      // same reason `ephemeral` is here — an operator has to be able to see the volume is safe
      // BEFORE the day they need it to be.
      backup: offsite.healthSnapshot(persistence.DATA_DIR),
    }));
    return;
  }
  // WORLDS (Stage 2): the pre-login client config. Always answered, even with the feature off —
  // `{worldsUi:false}` is the whole point of the toggle, and a 404 here would make "off" and
  // "old server" indistinguishable to the client. Same-origin only (no ACAO): this says what THIS
  // origin's title screen should render, and nothing in it is another origin's business.
  //
  // No secrets, no per-player state, nothing derived from the request — three literals read from
  // the environment at boot. no-store because a redeploy is exactly how the toggle flips.
  if (urlPath === '/worlds/config.json') {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({
      worldsUi: WORLDS_UI,
      officialUrl: WORLDS_OFFICIAL_URL,
      directoryUrl: WORLDS_DIRECTORY_URL,
      // This origin's PROTO, which the panel compares every probed world against. It is the
      // CLIENT's version too — this origin served that client — and shipping it here keeps
      // worlds.js free of the `/shared/proto.js` absolute import that only resolves in a browser.
      proto: PROTO,
    }));
    return;
  }
  // O1: pull-based offsite backup. A scheduled client curls this with an Authorization: Bearer
  // header (A2 — never a ?token= query string, which is logged by the proxy/CDN + rides in the
  // Referer header) and saves the JSON (characters + devs + level drafts) offsite. No cloud
  // credentials ever live on the server. The whole /admin/* surface is per-IP throttled.
  if (urlPath.startsWith('/admin/')) {
    // DOS-2c: bucket the throttle key, or an IPv6 caller gets a fresh bucket per address.
    // B6/M10 consistency: /admin/* and /healthz used to answer with NO security headers at all
    // while every static response carried them. Same headers everywhere, no exceptions.
    if (adminThrottled(ipBucket(ip))) { res.writeHead(429, { ...SECURITY_HEADERS, "Retry-After": "60" }); res.end("Too Many Requests"); return; }
    if (urlPath === '/admin/export') {
      const auth = req.headers['authorization'] || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!tokenOk(token)) { res.writeHead(403, SECURITY_HEADERS); res.end('Forbidden'); return; }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="sqwirld-export.json"' });
      res.end(JSON.stringify(persistence.exportAll()));
      return;
    }
    // --- X-1: the owner console ---------------------------------------------------------------
    // Same auth read as the export above, factored so all four routes are provably identical:
    // Bearer header only, constant-time compare, generic 403 on any miss (no oracle — a wrong
    // token, an unset token and a too-weak token are indistinguishable from outside).
    const bearer = () => {
      const auth = req.headers['authorization'] || '';
      return auth.startsWith('Bearer ') ? auth.slice(7) : '';
    };
    const refuse = () => { res.writeHead(403, SECURITY_HEADERS); res.end('Forbidden'); };
    const sendJson = (obj) => {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    // The page shell. Unauthenticated by necessity (a navigation carries no Bearer header) and
    // harmless — it contains no data, only the token prompt and the fetch calls. Nonced exactly
    // like index.html so its one inline <script> runs under the same no-'unsafe-inline' CSP.
    if (urlPath === '/admin/ui' && req.method === 'GET') {
      if (!adminTokenConfigured()) { res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found'); return; }
      let html;
      try { html = await fs.promises.readFile(path.join(ROOT, 'public', 'admin.html'), 'utf8'); }
      catch { res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found'); return; }
      const nonce = crypto.randomBytes(16).toString('base64');
      await sendBuffer(req, res, injectNonce(html, nonce), {
        headers: { ...htmlSecurityHeaders(nonce), 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' },
        compressible: true,
      });
      return;
    }
    if (urlPath === '/admin/characters' && req.method === 'GET') {
      if (!tokenOk(bearer())) { refuse(); return; }
      sendJson({ characters: adminCharacterRows() });
      return;
    }
    // Mint a reset code. Routes through the SAME persistence.issueResetCode() the in-game
    // /resetpass uses — both privilege layers intact — and the code redeems over the existing
    // unauthenticated {t:'resetpass'} socket flow unchanged. Deliberately NOT a magic link: a
    // name+code in a URL ends up in chat logs, link previews and browser history, and a link the
    // owner pastes is a link somebody else can follow. The console hands back a paste-ready
    // message block instead — same security as the code itself, human still in the loop.
    if (urlPath === '/admin/reset' && req.method === 'POST') {
      if (!tokenOk(bearer())) { refuse(); return; }
      const body = await readJsonBody(req);
      const target = String(body?.name || '').trim();
      if (!target) { res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Name required.' })); return; }
      if (resetIssueThrottled()) {
        adminAuditLog(`reset REFUSED for "${target}" — issuance cap (${ADMIN_RESET_MAX_PER_MIN}/min) tripped`);
        res.writeHead(429, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Retry-After': '60' });
        res.end(JSON.stringify({ error: `Too many reset codes issued. The cap is ${ADMIN_RESET_MAX_PER_MIN} per minute.` }));
        return;
      }
      const issuer = adminIssuerName();
      const issued = persistence.issueResetCode(target, issuer);
      if (!issued) {
        // One flat refusal covers BOTH "no such name" and "SEC-1 layer 2 refused a privileged
        // target" — the caller is the owner, so this isn't an oracle concern, it's just that the
        // console has no business guessing which; the audit line records the attempt either way.
        adminAuditLog(`reset REFUSED for "${target}" (issuer=admin-ui as "${issuer || 'none'}") — unknown name, or a privileged target this issuer may not reset`);
        res.writeHead(409, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'No such sqwirl, or they hold editor access and only the world owner can reset them.' }));
        return;
      }
      // HZ-A: the audit line names the issuer, the target and the expiry. NEVER the code.
      adminAuditLog(`reset code issued for "${target}" (issuer=admin-ui as "${issuer}", expires ${new Date(issued.expiresAt).toISOString()})`);
      sendJson({ name: target, code: issued.code, expiresAt: issued.expiresAt });
      return;
    }
    if (urlPath === '/admin/audit' && req.method === 'GET') {
      if (!tokenOk(bearer())) { refuse(); return; }
      sendJson({ lines: [...adminAudit].reverse() });
      return;
    }
    // O1: run the offsite backup NOW and answer with the result. The same ADMIN_TOKEN contract as
    // every route above (Bearer header, constant-time compare, generic 403), and the same module
    // the daily timer calls — a manual run that took a different path would prove nothing about the
    // scheduled one. This is the "is it really working?" button: it exists so the answer never has
    // to be "wait until tomorrow morning and check /healthz".
    //
    // POST, not GET: it writes to a bucket and to the state file. 503 when the world has no backup
    // configuration, which is a different thing from a failed run and reads differently to whoever
    // is holding the curl. The response carries the object name, the byte size and the duration —
    // never the passphrase, the credentials or a line of the export.
    if (urlPath === '/admin/backup' && req.method === 'POST') {
      if (!tokenOk(bearer())) { refuse(); return; }
      if (!offsite.isConfigured()) {
        adminAuditLog('offsite backup REFUSED — not configured on this world');
        res.writeHead(503, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Offsite backup is not configured on this world. See docs/OPS-BACKUP.md.' }));
        return;
      }
      const result = await offsite.runNow();
      adminAuditLog(result.ok
        ? `offsite backup ran — ${result.key} (${result.bytes} B, ${result.objects} copies kept)`
        : `offsite backup FAILED — ${result.error}`);
      sendJson(result);
      return;
    }
    res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found');
    return;
  }
  // X-1: the console's shell is served at /admin/ui and NOWHERE else. Without this, the static
  // handler below would happily serve public/admin.html at /admin.html — a second, ungated entry
  // point that exists even on a world with no ADMIN_TOKEN configured. One door, one 404.
  if (urlPath === '/admin.html') { res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found'); return; }
  // The three custom-content stores (CUSTOM_STORE_ROUTES above), served for load-at-boot on the
  // client: materials merge over shared/materials.js, objects into the client object store, items
  // over the built-in BASES.
  //
  // PERF-2: each of these used to run a full JSON.stringify(store) on EVERY request — free CPU
  // amplification at volume, on an unauthenticated route. They are now memoized in their own
  // modules and invalidated by the SAME persistAndBroadcast() that already tells live clients the
  // store changed, so the string is rebuilt exactly once per edit rather than once per request. The
  // memo carries a content ETag with it, so a repeat visitor 304s these three away entirely.
  const customStore = req.method === 'GET' ? CUSTOM_STORE_ROUTES.get(urlPath) : undefined;
  if (customStore) {
    const { json, etag } = customStore();
    await sendBuffer(req, res, json, {
      headers: { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
      compressible: true,
      etag,
    });
    return;
  }
  // WP-3: serve a custom item's validated, chunk-stripped PNG flavor icon (public game art). The id
  // is path-sanitized by itemIconPath (id-shape allowlist + dirname check) so a traversal/odd id
  // can never read outside DATA_DIR/itemicons/. img-src 'self' already covers this same-origin PNG
  // (CSP unchanged). Aggressively cacheable — the render always appends ?v=<iconV>, which busts on
  // re-upload; the served CSP + nosniff still ride along.
  //
  // PERF-1: this was a SYNCHRONOUS readFileSync on an unauthenticated route — a public way to stall
  // the tick, one icon per request. It now goes through serveAsset: async read, memoized body, and
  // a 304 on the repeat visit. PNG is already compressed, so no Content-Encoding is negotiated.
  if (req.method === 'GET' && urlPath.startsWith('/shared/itemicons/') && urlPath.endsWith('.png')) {
    const iconPath = persistence.itemIconPath(urlPath.slice('/shared/itemicons/'.length, -4));
    const sent = iconPath && await serveAsset(req, res, iconPath, {
      headers: { ...SECURITY_HEADERS, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
      compressible: false,
    });
    if (!sent) { res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found'); }
    return;
  }
  if (await handleLiveLevelRequest(req, res, {
    root: ROOT,
    dataDir: persistence.DATA_DIR,
    customZones: persistence.getCustomZonesCached(), // in-memory (no per-request disk I/O)
    securityHeaders: SECURITY_HEADERS,
  })) return;
  const root = urlPath.startsWith('/shared/') ? path.join(ROOT, 'shared') : path.join(ROOT, 'public');
  const rel = urlPath.startsWith('/shared/') ? urlPath.slice('/shared/'.length) : urlPath;
  const filePath = path.normalize(path.join(root, rel));
  if (!filePath.startsWith(root)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const ext = path.extname(filePath);
  const contentType = MIME[ext] || 'application/octet-stream';
  // vendored libs are immutable-ish; everything else must revalidate so game updates show up on a
  // plain refresh. PERF-1 keeps BOTH lifetimes exactly as they were and only adds a validator, so
  // "revalidate" now costs a ~200-byte 304 instead of the whole file.
  const cacheControl = (urlPath.startsWith('/vendor/') || urlPath.startsWith('/fonts/'))
    ? 'public, max-age=86400'
    : 'no-cache';

  // SEC-XSS: the HTML document (and ONLY it) gets a fresh nonce per response, in the CSP header AND
  // on its inline <script> tags. That is exactly why it takes the sendBuffer path with NO etag: a
  // validated or cached body would outlive its single-use nonce, and the very next 304 would tell
  // the browser to reuse a document whose nonce no longer matches the header it was issued with —
  // the page would simply stop executing. So: no ETag, no 304, no body cache, still 'no-cache',
  // freshly nonced and freshly compressed on every single response.
  if (ext === '.html') {
    let data;
    try { data = await fs.promises.readFile(filePath); }
    catch { res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found'); return; }
    const nonce = crypto.randomBytes(16).toString('base64');
    await sendBuffer(req, res, injectWorldId(injectNonce(data.toString('utf8'), nonce)), {
      headers: { ...htmlSecurityHeaders(nonce), 'Content-Type': contentType, 'Cache-Control': 'no-cache' },
      compressible: true,
    });
    return;
  }

  // Everything else: conditional-request handling + negotiated br/gzip, both memoized per
  // (file, etag, encoding) so a file is read and compressed at most once per deploy. B6/M10's
  // shared header object rides on the 200 AND the 304.
  const served = await serveAsset(req, res, filePath, {
    headers: { ...SECURITY_HEADERS, 'Content-Type': contentType, 'Cache-Control': cacheControl },
    compressible: isCompressible(contentType),
  });
  if (!served) { res.writeHead(404, NOT_FOUND_HEADERS); res.end('Not found'); }
});

// ---------------------------------------------------------------------------
// World boot
// ---------------------------------------------------------------------------

S.worldSeed = process.env.WORLD_SEED ? Number(process.env.WORLD_SEED) >>> 0 : 810502026;
// WP-1 / HZ-Persist (load-bearing boot order): merge the owner-authored custom-item store into
// BASES BEFORE persistence.load() runs sanitizeChar/cleanItem on every character. cleanItem DROPS
// (and then saveAll persists the drop of) any item whose base isn't in BASES — so a custom base
// MUST be live in BASES before the first character is sanitized, or every custom item is silently
// deleted from every inventory at boot. This one line's ORDER is the highest-severity correctness
// invariant in the feature; the regression test in test/items-store.js locks it.
loadItems();
// P12-1: the SAME load-bearing boot order, for the same class of reason. A character record can
// carry an active custom quest id in `char.quests.active`, and whatever sanitizer runs over that
// map on load needs the store present to resolve it — an id that resolves to neither the store nor
// an `st.def` snapshot becomes an invisible entry eating one of the eight journal slots. Ordering
// this after load() is a silent data bug, not a crash, which is exactly why it is pinned by a test.
loadQuests();
persistence.load();
persistence.loadWorld();
for (const z of persistence.getCustomZonesCached()) ZONE_DEFS[z.id] = { id: z.id, name: z.name, safe: true, gen: 'custom' }; // editor-made maps (warms the cache at boot)
loadPalette(); // WP-E: merge any owner-authored custom materials over the built-ins before zones build
loadAssets(); // WP-3: load the owner-authored custom-object store (served + broadcast; props render from it)
loadBakedLevels(persistence.DATA_DIR); // register committed/draft level files (incl. custom maps) before zones build
// EDITOR E2E M10: an editor-made map committed to git (gen 'custom') is a real map on a fresh deploy too.
for (const z of committedCustomZones()) if (!Object.prototype.hasOwnProperty.call(ZONE_DEFS, z.id)) ZONE_DEFS[z.id] = { id: z.id, name: z.name, safe: true, gen: 'custom' };
seedLevelVersions(); // LP3: reseed each zone's in-memory level-version counter from its draft's _meta.lv
buildZones(S.worldSeed);
game.loadDevs(); // editor devs granted at runtime (devs.json)
game.loadBans();
if (game.EDITOR_ENABLED && !game.hasConfiguredOwner() && persistence.characterCount() > 0) {
  const code = game.issueClaimCode();
  console.log(`\n  🔑 EDITOR: this world has characters but no owner configured.`);
  console.log(`     Claim editor access in-game (type in chat):  /claimeditor ${code}\n`);
}
if (game.EDITOR_ENABLED && OFFICIAL_WORLD && !game.hasConfiguredOwner() && persistence.characterCount() === 0) {
  console.warn(`\n  ⚠️  EDITOR: OFFICIAL_WORLD=1 on an empty world with no OWNER_NAMES set.`);
  console.warn(`     The founder auto-grant is DISABLED here, so nobody will be granted the editor.`);
  console.warn(`     Set OWNER_NAMES=<your sqwirl name> and restart, or unset OFFICIAL_WORLD to self-host.\n`);
}
game.maybeDailyReset(Date.now()); // set the dungeon-of-the-day / shrine / merchant before anyone joins

// ---------------------------------------------------------------------------
// WebSocket routing
// ---------------------------------------------------------------------------

// Normal play messages are tiny; the ceiling exists for an owner's level-editor 'savezone',
// which carries a whole serialized zone. It was 96 KB, sized when "the Drey is ~12KB" — an
// estimate that went 4x stale (hollowdeep already serializes to 50.9 KB, 52% of that cap)
// while the failure mode stayed silent: ws drops an over-cap frame before any handler runs,
// so the owner's Save produced no 'zonesaved' reply at all. Now WS_MAX_PAYLOAD, ONE constant
// shared with the editor's pre-flight (shared/levelformat.js) so the two cannot drift; see the
// rationale and the SEC note there. The DoS bounds are elsewhere and unchanged: the 50 msg/s
// token bucket, the per-IP connection cap, and MAX_LEVEL_CELLS on the decode side.
const wss = new WebSocketServer({ server: httpServer, maxPayload: WS_MAX_PAYLOAD });

// Security knobs: Origin allowlist (browsers only — non-browser clients send
// no Origin and can spoof anyway), per-IP connection cap, per-socket rate limit.
const MAX_CONN_PER_IP = Number(process.env.MAX_CONN_PER_IP || 12);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const MSGS_PER_SEC = 50;
const ipCounts = new Map();
// Message types that mutate inventory or acorns — blocked while a trade is open.
// SEC-4: 'qturnin' and 'interact' were gaps. turnInQuest calls removeQty (parcel deliveries and
// the redBerry gather quest), which can consume an item currently sitting in escrow; 'interact'
// reaches gatherNode → addItem, mutating the bag mid-escrow. Both let the offered-slot contents
// change out from under a confirmed offer.
const TRADE_LOCKED = new Set(['useitem', 'equip', 'unequip', 'dropitem', 'buy', 'sell', 'sellmany', 'selllarder', 'stash', 'craft', 'salvage', 'pickup', 'qturnin', 'interact']);

const MAX_PLAYERS = Number(process.env.MAX_PLAYERS || 100);

const wantsSkipTutorial = (msg) => msg.skipTut === 1 || msg.skipTut === true;
const MAX_SOCKETS = Number(process.env.MAX_SOCKETS || MAX_PLAYERS * 2); // 2x headroom for login screens + reconnect races

// --- DOS-2 (CRITICAL): nothing ever evicted an UNAUTHENTICATED socket ---------
// MAX_SOCKETS counts every socket, joined or not, and there was no join deadline anywhere: the
// only timers in this file are shutdown, the port walk-up and the 30s ping reaper, and that
// reaper only terminates sockets that fail to PONG — which browsers and the `ws` library answer
// automatically. So an idle, silent, zero-CPU socket lived forever. 25 addresses × 12
// (MAX_CONN_PER_IP) = 300 = MAX_SOCKETS, and every subsequent player — including the owner —
// was refused at the door by a "flood" that sent no traffic at all.
//
// Two independent brakes:
//   (a) JOIN_DEADLINE_MS — a socket that hasn't joined by then is closed (4008 'join timeout').
//       Generous: it must comfortably cover a slow phone loading the bundle, reading the title
//       screen and typing a passphrase. Cleared on a successful join and on close.
//   (b) MAX_UNAUTH_SOCKETS — a separate, much lower ceiling on how much of the socket budget
//       sockets that ARE NOT PLAYERS may hold. Default = half, which still leaves every one of
//       MAX_PLAYERS a slot (100 unauthenticated + 100 joined = MAX_SOCKETS at the defaults).
//
// (b) admits the NEWCOMER and reclaims the OLDEST idle socket, rather than refusing the newcomer.
// Refusing would just move the lockout: a pile of idle sockets sitting on the unauthenticated
// budget would shut out every fresh visitor exactly as before, only at a lower threshold. An
// idle socket that has been silent longest is the least likely to be a human mid-login, and the
// attacker is the one holding hundreds of them — so evicting oldest-first means a real visitor
// always gets a door, and the flood pays for it. Sockets younger than MIN_EVICT_AGE_MS are
// exempt so a login whose scrypt is genuinely in flight is never yanked out from under itself.
const JOIN_DEADLINE_MS = Number(process.env.JOIN_DEADLINE_MS || 20_000);
const MAX_UNAUTH_SOCKETS = Number(process.env.MAX_UNAUTH_SOCKETS || Math.ceil(MAX_SOCKETS / 2));
const MIN_EVICT_AGE_MS = 5_000;
// Sockets not currently bound to a joined player. Derived rather than counted: a manual counter
// has to be decremented on join AND on close AND on a join that races a close, and any missed
// path leaks the budget permanently. This can't drift.
function unauthSocketCount() { return Math.max(0, wss.clients.size - S.players.size); }
// Reclaim the longest-idle unauthenticated socket. Returns true if one was closed.
function evictOldestUnauthSocket(now) {
  let oldest = null;
  for (const c of wss.clients) {
    if (c.joined) continue;                              // a real player — never evict
    // A socket we already closed lingers in wss.clients until the close frame completes. Skipping
    // it matters: otherwise a fast flood re-picks the same corpse every time, we keep reporting
    // "evicted!" without freeing anything, and the unauthenticated count creeps past the budget.
    if (c.readyState !== c.OPEN) continue;
    if (now - (c.connectedAt || now) < MIN_EVICT_AGE_MS) continue; // may be mid-login
    if (!oldest || c.connectedAt < oldest.connectedAt) oldest = c;
  }
  if (!oldest) return false;
  try { oldest.close(4008, 'join timeout'); } catch { /* already gone */ }
  return true;
}

const capTrips = { players: 0, sockets: 0 };
let capLogAt = 0;
// Log at most once per 60s with a trip count — per-rejection logging under a flood is its own
// log-spam problem. Counts reset each time they're flushed to the log.
function capTrip(kind) {
  capTrips[kind]++;
  const now = Date.now();
  if (now - capLogAt > 60_000) {
    capLogAt = now;
    console.warn(`[capacity] load-shedding — players ${S.players.size}/${MAX_PLAYERS}, sockets ${wss.clients.size}/${MAX_SOCKETS} (unauthenticated ${unauthSocketCount()}/${MAX_UNAUTH_SOCKETS}); rejected since last log: players=${capTrips.players} sockets=${capTrips.sockets}`);
    capTrips.players = 0; capTrips.sockets = 0;
  }
}

// --- Anti-abuse on the join/connection path (A1: H3 + H2 + H2b + H5) ----------
// TRUST_PROXY MUST be set (=1) in prod behind Railway's single edge proxy. When ON we key
// per-IP limits on the entry the trusted proxy APPENDED to X-Forwarded-For (rightmost for a
// single hop) — never the client-supplied leftmost token, which is fully spoofable (H3).
// When OFF we are in direct/local mode: use the real socket peer and ignore XFF entirely.
// ⚠️ Default-off is NOT a safe prod fallback: behind the proxy every player shares one egress
// IP, so the per-IP caps would lock the whole game (AD-1) — the deploy checklist therefore
// REQUIRES TRUST_PROXY=1 in prod. Confirm Railway's XFF ordering before trusting rightmost.
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
// CAP_LOOPBACK=1 forces the per-IP caps onto loopback/private addresses too (the test suite
// uses it). Otherwise those "shared" addresses are exempt, so local dev and a mis-set prod
// (every player on one address) don't self-lock, and a launch-day CGNAT crowd isn't mistaken
// for an attacker (AD-1 + CGNAT caveat). The per-SOCKET join throttle (H2) is NEVER exempt.
const CAP_LOOPBACK = process.env.CAP_LOOPBACK === '1';
// Env-overridable so a mistuned limit is a config change, not a code change — and so tests can
// drive the refusals with tiny limits without sleeping real windows (AD-4).
const JOIN_ATTEMPTS_MAX = Number(process.env.JOIN_ATTEMPTS_MAX || 5);                 // scrypt runs / 10s / socket
const JOIN_ATTEMPTS_PER_IP_MIN = Number(process.env.JOIN_ATTEMPTS_PER_IP_MIN || 30); // attempts / 60s / IP (H2b)
const NEW_ACCTS_PER_HOUR = Number(process.env.NEW_ACCTS_PER_HOUR || 20);             // new accounts / hour / IP (H5)
// SEC-5: the SHARED pre-auth passphrase floor — identical for a known and an unknown name, so the
// pre-scrypt surface leaks nothing about which is which. 3 = the legacy login minimum (and the
// client's own pre-submit check), so no grandfathered account is locked out. The 8-char NEW-account
// rule lives in persistence.authenticate's create branch, after the hash.
const LOGIN_MIN_PASS = 3;
const JOIN_WINDOW_MS = 10_000;        // per-socket H2 window
const JOIN_IP_WINDOW_MS = 60_000;     // per-IP H2b window
const ACCT_WINDOW_MS = 60 * 60_000;   // per-IP H5 window (1h)
const acctCreations = new Map();      // ip -> { count, windowStart }  (H5)
const joinAttemptsByIp = new Map();   // ip -> { count, windowStart }  (H2b churn guard)

// --- SEC-4: per-ACCOUNT failed-login window -----------------------------------
// Every throttle above is keyed on the socket or the source IP, and neither is scarce: names are
// public (the leaderboard prints them), so an attacker with a proxy pool or a /64 of IPv6 opens a
// fresh socket from a fresh address for every guess and the server keeps no memory of the account
// being attacked at all — roughly 6000 guesses/minute against one known name. This window is keyed
// on the NAME, so it survives both rotations.
// TRADEOFF, deliberate: a name-keyed lockout is by definition a griefing lever — 10 wrong
// passphrases can lock a known account (including the owner's) out for the rest of the window.
// It is bounded on purpose: the window is short, it self-heals with no operator action, and a
// SUCCESSFUL login clears the counter immediately, so it can never accumulate across windows.
const LOGIN_FAILS_MAX = Number(process.env.LOGIN_FAILS_MAX || 10);                       // failures / window / account
const LOGIN_FAIL_WINDOW_MS = Number(process.env.LOGIN_FAIL_WINDOW_MS || 15 * 60_000);    // 15 min
const loginFails = new Map();         // lowercased account name -> { count, windowStart, logged }

// True when this account is inside a tripped failure window (checked BEFORE any scrypt).
function accountLockedOut(name, nowMs) {
  const rec = loginFails.get(String(name).toLowerCase());
  if (!rec || nowMs - rec.windowStart > LOGIN_FAIL_WINDOW_MS) return false;
  return rec.count >= LOGIN_FAILS_MAX;
}
// Record one failed auth for `name`. Logs ONCE per window, on the exact attempt that trips it, so
// a sustained attack doesn't turn into its own log flood.
function noteLoginFailure(name, nowMs, ip) {
  const key = String(name).toLowerCase();
  const rec = loginFails.get(key);
  if (!rec || nowMs - rec.windowStart > LOGIN_FAIL_WINDOW_MS) {
    loginFails.set(key, { count: 1, windowStart: nowMs, logged: false });
    return;
  }
  rec.count++;
  if (rec.count >= LOGIN_FAILS_MAX && !rec.logged) {
    rec.logged = true;
    console.warn(`[abuse] per-account login throttle tripped for "${key}" (${rec.count} failures in ${Math.round(LOGIN_FAIL_WINDOW_MS / 60_000)}m; latest from ${ip}) — further attempts refused from ANY address until the window rolls`);
  }
}
// A real login clears the account's failure history — the legitimate owner getting in is proof the
// window was noise, and it stops a partial attack from carrying over.
function clearLoginFailures(name) { loginFails.delete(String(name).toLowerCase()); }

function normalizeName(raw) {
  return String(raw || '')
    .replace(/[^\w \-'!.]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();
}

// ---------------------------------------------------------------------------
// SAVE THIS SQWIRL — {t:'claim'} → {t:'claimed'}
// ---------------------------------------------------------------------------
//
// THE WIRE, and why it needs no PROTO bump in either direction:
//
//   client → server   {t:'claim', name?, pass}
//   server → client   {t:'claimed', ok:true, name}  |  {t:'claimed', ok:false, reason}
//
//   · A NEW CLIENT AGAINST AN OLD SERVER. The dispatcher below is a `switch (msg.t)` with NO
//     `default:` clause, so an unrecognised `t` falls out of the switch and the handler returns.
//     An old server therefore ignores {t:'claim'} silently: nothing throws, nothing closes, the
//     session plays on. The client's own 10s timeout turns that silence into a readable sentence
//     (ui.js) rather than a spinner that never stops.
//   · AN OLD CLIENT AGAINST A NEW SERVER. Symmetric, and already documented at net.js's
//     `whisper` case: that switch has no `default:` either, so {t:'claimed'} is dropped. An old
//     client never sends `claim`, so it never receives `claimed` in the first place.
//   Both frames are NEW message types rather than changed shapes of existing ones, which is
//   exactly the rule shared/proto.js states ("a CHANGED wire shape") and exactly why the
//   'whisper', 'topsqwirl' and 'muted' additions before this one carried no bump either.
//
// THE THROTTLE. `claim` runs scrypt and, on success, writes a record. Those are the two costs the
// join path's budgets exist to bound, so it spends the SAME two budgets rather than growing a
// third free allowance beside them:
//   · chargePreAuthAttempt — the per-socket (H2) + per-IP (H2b) window shared by join, resetpass
//     and the world-password gate. Passed in as `charge` because it is a per-connection closure.
//     It answers the socket itself on a refusal (as {t:'claimed', reason} with no `ok`, which the
//     client reads as a failure like any other), which is why a false return means "return NOW
//     and send nothing else". Its hard 3x ceiling closes the socket, and for a claiming guest
//     that ends the session, so it is worth saying what it takes to reach: 15 scrypt-bearing
//     frames inside 10 seconds down one connection. The window is modal and its Save button is
//     disabled for the whole round trip, so no human and no honest client can produce that.
//   · the H5 new-account-per-IP hour bucket — because a successful claim is, in every way that
//     costs the box anything, a new account. Checked before the hash and incremented only on
//     success, in the same shape the join path uses, and loopback-exempt for the same reason.
//
// HZ-A: the password is never logged. The success line names the sqwirl and nothing else.
async function handleClaim(ws, p, msg, charge, nowMs) {
  // The flattest gate first, and it costs nothing: a real account must never be able to re-mint
  // its own credential from this frame.
  if (!p.guest) { send(ws, { t: 'claimed', ok: false, reason: persistence.CLAIM_NOT_GUEST_REASON }); return; }
  // One claim in flight per player. Without this a client could fire two claims and have both
  // sitting in scrypt; persistence.claimGuest's `creating` reservation would catch the duplicate,
  // but paying for a second hash to find that out is the thing the throttle exists to avoid.
  if (p.claiming) return;
  if (!charge(nowMs, 'claimed')) return; // already answered (or closed) the socket
  // An absent / blank `name` means "keep the one I have" — the minted guest name. Anything else
  // goes through the SAME normalizeName the register path uses, so a claimed name and a
  // registered name cannot be normalised differently.
  const asked = msg.name === undefined || msg.name === null || String(msg.name).trim() === '';
  const name = asked ? p.char.name : normalizeName(msg.name);
  const pass = String(msg.pass || '').slice(0, 64);
  // A7: the ban list lives in game.js (runtime, editable by a moderator), so it is checked here
  // rather than inside claimGuest, exactly as the join path checks it outside authenticate.
  if (game.isNameBanned(name)) { send(ws, { t: 'claimed', ok: false, reason: 'That name isn’t allowed here. Pick another.' }); return; }
  if (!capExempt(ws.clientIp)) {
    const rec = acctCreations.get(ws.ipKey); // DOS-2c: bucketed key
    if (rec && nowMs - rec.windowStart <= ACCT_WINDOW_MS && rec.count >= NEW_ACCTS_PER_HOUR) {
      console.warn(`[abuse] new-account cap hit from ${ws.clientIp} on a guest claim (${rec.count}/${NEW_ACCTS_PER_HOUR} this hour)`);
      send(ws, { t: 'claimed', ok: false, reason: 'Too many new sqwirls from this connection. Try again in an hour.' });
      return;
    }
  }
  const prevName = p.char.name;
  p.claiming = true;
  let res;
  try {
    res = await persistence.claimGuest(p.char, { name, pass }); // async scrypt — never blocks the loop
  } finally {
    p.claiming = false;
  }
  if (!res.ok) { send(ws, { t: 'claimed', ok: false, reason: res.reason }); return; }
  if (!capExempt(ws.clientIp)) {
    const rec = acctCreations.get(ws.ipKey);
    if (!rec || nowMs - rec.windowStart > ACCT_WINDOW_MS) acctCreations.set(ws.ipKey, { count: 1, windowStart: nowMs });
    else rec.count++;
  }
  console.log(`[claim] a guest saved their sqwirl as "${res.name}"`);
  S.metrics.newChars++; // P7-7 telemetry: this IS a brand-new character, arriving by the other door
  // Durability BEFORE the confirmation. The player is about to read "Saved", so the bytes should
  // already be on the volume when they do — saveAllAsync is the non-blocking atomic write the 20s
  // autosave uses, and awaiting one here costs this socket alone. claimedGuest's scheduleSave() is
  // the backstop for the one case this returns without writing (another flush already in flight).
  await persistence.saveAllAsync();
  // DROPPED MID-SCRYPT. The account is real either way and that is the right outcome — the claim
  // succeeded, the record is in the store and on the volume, and they can log in with the password
  // they chose. What must NOT happen is claimedGuest's broadcast: leaveWorld has already sent this
  // player's {t:'pl'} and removed them from the zone, so a {t:'pj'} after it would leave every
  // other client holding a squirrel that never moves and never leaves. (leaveWorld skipped the
  // position flush because p.guest was still true at the time; nothing is lost by that, because
  // the record it would have stamped is the one saveAllAsync just wrote.)
  if (!S.players.has(p.id)) { console.log(`[claim] "${res.name}" dropped mid-claim; the account is saved`); return; }
  game.claimedGuest(p, prevName);
  send(ws, { t: 'claimed', ok: true, name: res.name });
}

// Loopback / RFC1918 private / link-local — treated as a "shared" address for cap purposes.
function isLocalIp(ip) {
  if (!ip) return false;
  const a = String(ip).replace(/^::ffff:/i, '');
  return a === '127.0.0.1' || a === '::1' || a === 'localhost'
    || /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a)
    || /^169\.254\./.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
}
// Whether the per-IP caps are skipped for this address (local/shared, unless CAP_LOOPBACK=1).
function capExempt(ip) { return !CAP_LOOPBACK && isLocalIp(ip); }

// Resolve the real client IP under the TRUST_PROXY policy above. Shared by the WS upgrade path
// AND the HTTP /admin/* throttle (A2) — keying either on req.socket.remoteAddress behind the
// proxy would collapse every caller into the proxy's single egress bucket (the AD-1 trap).
function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) {
      // single trusted hop → the proxy-appended entry is the RIGHTMOST token
      const parts = String(fwd).split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
  }
  return req.socket.remoteAddress || 'unknown';
}
let loggedIpMode = false; // one-time boot sample so a misconfig is obvious in the logs (AD-1)

// Opportunistic prune so the per-IP windows can't grow unbounded under a churn flood.
function pruneIpWindows(nowMs) {
  for (const [ip, rec] of joinAttemptsByIp) if (nowMs - rec.windowStart > JOIN_IP_WINDOW_MS) joinAttemptsByIp.delete(ip);
  for (const [ip, rec] of acctCreations) if (nowMs - rec.windowStart > ACCT_WINDOW_MS) acctCreations.delete(ip);
  for (const [ip, rec] of adminHits) if (nowMs - rec.windowStart > ADMIN_WINDOW_MS) adminHits.delete(ip); // A2 throttle map — same bound
  for (const [n, rec] of loginFails) if (nowMs - rec.windowStart > LOGIN_FAIL_WINDOW_MS) loginFails.delete(n); // SEC-4 — same bound, keyed on name
}

wss.on('connection', (ws, req) => {
  // W9: mid-redeploy drain — refuse NEW sockets with the same 4100 "server updating" code the live
  // sockets get, so a client that races the deploy window sees the friendly updating banner and
  // auto-reconnects to the fresh deploy instead of the generic disconnect copy.
  if (shuttingDown) { ws.close(4100, 'server updating'); return; }
  // A6: hard socket ceiling — reject before even the Origin check (cheapest first). `>` not `>=`:
  // at 'connection' time the incoming socket is already counted in wss.clients.
  if (wss.clients.size > MAX_SOCKETS) { capTrip('sockets'); ws.close(4029, 'server full'); return; }
  // DOS-2b: …and the reserved-headroom ceiling. Unauthenticated sockets get their own, much
  // lower budget so they can never crowd joined players out of MAX_SOCKETS. Over budget we
  // reclaim the longest-idle non-player socket and let THIS one in; only if every unauthenticated
  // socket is too young to touch (all of them mid-login) do we shed this connection instead.
  if (unauthSocketCount() > MAX_UNAUTH_SOCKETS && !evictOldestUnauthSocket(Date.now())) {
    capTrip('sockets');
    ws.close(4029, 'server busy');
    return;
  }
  ws.connectedAt = Date.now(); // DOS-2b: eviction order (oldest idle socket first)
  ws.joined = false;           // DOS-2b: flipped exactly once, on a successful join
  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try {
      ok = new URL(origin).host === req.headers.host || ALLOWED_ORIGINS.includes(origin);
    } catch { /* malformed origin -> reject */ }
    if (!ok) {
      ws.close(4003, 'forbidden origin');
      return;
    }
  }
  const ip = clientIp(req);
  ws.clientIp = ip;   // the EXACT address — what a /ban records, and what a ban check matches
  ws.ipKey = ipBucket(ip); // DOS-2c: the rate/connection-cap BUCKET (an IPv6 /64 is one bucket)
  if (!loggedIpMode) {
    loggedIpMode = true;
    console.log(`   IP mode: TRUST_PROXY=${TRUST_PROXY ? 'on (rightmost XFF entry)' : 'off (direct socket address)'} — first client resolved as ${ip}`);
  }
  // A7: a banned IP is dropped immediately (this is the real client IP thanks to H3/TRUST_PROXY).
  if (game.isIpBanned(ip)) { ws.close(4003, 'banned'); return; }
  // MAX_CONN_PER_IP is part of the per-IP family (AD-1): skip it for shared local/private
  // addresses in off/local mode, or a mis-set prod (every player on one egress IP) self-locks.
  // DOS-2c: keyed on ws.ipKey, NOT the full address. Pre-fix an IPv6 client got 12 connections
  // per /128 — i.e. 12 × 2^64 from the single /64 its ISP handed it, which is no cap at all.
  if (!capExempt(ip) && (ipCounts.get(ws.ipKey) || 0) >= MAX_CONN_PER_IP) {
    ws.close(4029, 'too many connections');
    return;
  }
  ipCounts.set(ws.ipKey, (ipCounts.get(ws.ipKey) || 0) + 1);

  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let playerId = 0;
  // DOS-2a: the join deadline. `playerId` is 0 until a join succeeds and -1 while one is in
  // flight awaiting scrypt, so this only ever closes a socket that never became a player.
  // A deadline that lands mid-scrypt must NOT kill a legitimate slow login — but it must not
  // silently disarm either, or "send a join at T+19.9s and let it fail" becomes a free forever-
  // socket. So it re-arms on a short grace instead, and the per-socket H2 window (5 scrypts /
  // 10s, hard close at 15) is what bounds how long a socket can keep a join in flight at all.
  // unref'd so a pending deadline can never hold the process open at shutdown.
  const JOIN_DEADLINE_GRACE_MS = 2000;
  let joinDeadline = 0;
  const armJoinDeadline = (ms) => {
    clearTimeout(joinDeadline);
    joinDeadline = setTimeout(() => {
      joinDeadline = 0;
      if (playerId > 0) return;                              // joined — this socket is a player
      if (playerId === -1) { armJoinDeadline(JOIN_DEADLINE_GRACE_MS); return; } // mid-scrypt — check again shortly
      try { ws.close(4008, 'join timeout'); } catch { /* already gone */ }
    }, ms);
    joinDeadline.unref?.();
  };
  const clearJoinDeadline = () => { if (joinDeadline) { clearTimeout(joinDeadline); joinDeadline = 0; } };
  armJoinDeadline(JOIN_DEADLINE_MS);
  // token bucket: MSGS_PER_SEC sustained, 2x burst; excess messages are dropped
  let msgTokens = MSGS_PER_SEC * 2;
  let lastRefill = Date.now();
  let lastRateWarn = 0; // C11: throttle the "you're being rate-limited" nudge
  // H2: per-socket join-attempt window — bounds scrypt to JOIN_ATTEMPTS_MAX hashes / 10s.
  let joinAttempts = 0;
  let joinWindowStart = Date.now();

  // THE PRE-AUTH ATTEMPT BUDGET, in one place. `join`, `resetpass` and (Stage 3/R6) the world-
  // password gate are the three surfaces a stranger can reach before authenticating, and they
  // MUST share one budget — three separate counters would mean three separate free brute-force
  // allowances, and an attacker would simply rotate between them.
  //
  // This is the body that was already duplicated verbatim in the join and resetpass branches,
  // hoisted rather than rewritten: same counters, same windows, same order (per-socket first
  // because it is never exempt, then the per-IP churn guard), same close code. The ONLY thing
  // that ever differed between the two copies was the message type on the refusal, which is why
  // that is the parameter. Returns TRUE to proceed; on FALSE it has already answered the socket
  // (or closed it) and the caller must return immediately without sending anything else.
  const chargePreAuthAttempt = (nowMs, failType) => {
    if (nowMs - joinWindowStart > JOIN_WINDOW_MS) { joinWindowStart = nowMs; joinAttempts = 0; }
    joinAttempts++;
    if (joinAttempts > JOIN_ATTEMPTS_MAX * 3) { ws.close(4029, 'join abuse'); return false; }
    if (joinAttempts > JOIN_ATTEMPTS_MAX) {
      send(ws, { t: failType, reason: 'Too many attempts. Wait a minute and try again.' });
      return false;
    }
    if (!capExempt(ws.clientIp)) {
      const rec = joinAttemptsByIp.get(ws.ipKey); // DOS-2c: bucketed key (an IPv6 /64 is one window)
      if (!rec || nowMs - rec.windowStart > JOIN_IP_WINDOW_MS) {
        joinAttemptsByIp.set(ws.ipKey, { count: 1, windowStart: nowMs });
      } else if (++rec.count > JOIN_ATTEMPTS_PER_IP_MIN) {
        send(ws, { t: failType, reason: 'Too many attempts. Wait a minute and try again.' });
        return false;
      }
    }
    return true;
  };

  ws.on('message', async (raw) => {
    const nowMs = Date.now();
    msgTokens = Math.min(MSGS_PER_SEC * 2, msgTokens + ((nowMs - lastRefill) / 1000) * MSGS_PER_SEC);
    lastRefill = nowMs;
    if (msgTokens < 1) {
      // C11: tell the client instead of silently dropping (a buggy client can spin at 1000/s
      // and never know why nothing works). Once per 2s so the warning itself isn't spam.
      if (nowMs - lastRateWarn > 2000) { lastRateWarn = nowMs; try { ws.send('{"t":"ratelimit"}'); } catch { /* socket dead */ } }
      return;
    }
    msgTokens--;

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    try {
    if (msg.t === 'join' && !playerId) {
      // A6: shed load — the cheapest rejection first, before name parsing and the throttles.
      if (S.players.size >= MAX_PLAYERS) {
        capTrip('players');
        send(ws, { t: 'joinfail', reason: 'The world is full right now. Try again in a minute. 🐿️' });
        return;
      }
      if (WORLD_PASSWORDED && !checkWorldPass(msg.wp)) {
        if (!chargePreAuthAttempt(nowMs, 'joinfail')) return;
        // `code` is the machine-readable half the client re-prompts on; `reason` is the whole
        // explanation for any client that has never heard of the code (additive wire field —
        // a stale client reads the sentence and is not broken, only less smooth).
        send(ws, { t: 'joinfail', code: WORLD_PASS_FAIL_CODE, reason: WORLD_PASS_FAIL_REASON });
        return;
      }
      // ── GUEST PLAY — "just jump in" ──────────────────────────────────────────────────────
      //
      // `{t:'join', guest:true, look}` with NO name and NO password. The server mints the name
      // (persistence.makeGuestName, a reserved namespace) and the character lives only in memory:
      // it is never put in the `characters` map, so no flush, backup or export can contain it.
      //
      // POSITION IS THE SECURITY ARGUMENT. This branch sits:
      //   · AFTER the capacity shed above, so a guest counts toward MAX_PLAYERS exactly like
      //     anyone else. "No account required" must never become "a way past the cap" — this is
      //     the one abuse lever that would be invisible until the world was already full of them.
      //   · AFTER the world-password gate above, so a LOCKED world admits no guests. A door key
      //     that everyone but the anonymous has to present is not a door key.
      //   · (and the IP ban list is earlier still — game.isIpBanned closes the socket at
      //     'connection', before a single message is read, so a banned address cannot guest.)
      //   · BEFORE any name/passphrase parsing, because a guest supplies neither.
      //
      // THE BUDGET. A guest join charges chargePreAuthAttempt — the SAME per-socket (H2) and
      // per-IP (H2b) window a login and a passphrase reset spend from. That is deliberate and it
      // is the whole rate story: a guest flood costs an attacker exactly what a login flood costs,
      // and rotating between the two surfaces buys nothing because there is only one counter.
      // Charged UNCONDITIONALLY, before the mint can fail, so a saturated namespace or any future
      // early return can never become a free-attempt path.
      //
      // Deliberately NOT charged against the H5 new-account-per-hour bucket: that window exists
      // because a new account writes a record and runs scrypt, and a guest does neither. Sharing
      // it would let a guest flood lock a whole CGNAT out of making REAL accounts, which is the
      // opposite of what this feature is for.
      if (msg.guest) {
        if (!chargePreAuthAttempt(nowMs, 'joinfail')) return;
        const char = persistence.makeGuestCharacter(msg.look, new Set([...S.players.values()].map((pl) => pl.char.name)));
        if (!char) { send(ws, { t: 'joinfail', reason: 'Too many guests in the oak right now. Try again in a moment. 🐿️' }); return; }
        // NOTE what this branch does not do, all of it load-bearing: no scrypt, no
        // persistence.authenticate, no acctCreations bookkeeping, no funnelBorn (the onboarding
        // funnel measures characters that can still be there tomorrow), and — the important one —
        // no game.shouldFound/grantDev. A guest can never be the founder of an ownerless world:
        // handing editor powers to an anonymous stranger is HZ-FOUNDER-LAND-GRAB with the front
        // door removed, so the founder rule is simply not on this path at all.
        const p = game.makeRuntimePlayer(char);
        if (wantsSkipTutorial(msg)) p.skipTutorial = true; // a guest is always a brand-new sqwirl (game.js skipTutorialFor)
        playerId = p.id;
        clearJoinDeadline(); // this socket is a real player now — it may idle as long as it likes
        ws.joined = true;    // DOS-2b: …and is off-limits to the idle-socket reclaim
        S.players.set(p.id, p);
        notePlayerPeak();
        S.sockets.set(p.id, ws);
        game.joinWorld(p);
        return;
      }
      const name = normalizeName(msg.name);
      const pass = String(msg.pass || '').slice(0, 64);
      if (name.length < 2) {
        send(ws, { t: 'joinfail', reason: 'Pick a name (2-16 characters).' });
        return;
      }
      // A7: a banned name is refused here — before the throttles' bookkeeping, long before scrypt,
      // and BEFORE the msg.token branch, so a banned player's resume token can't slip them back in.
      if (game.isNameBanned(name)) {
        send(ws, { t: 'joinfail', reason: 'That name isn’t allowed here. Pick another.' });
        return;
      }
      // Moderate NEW names only — existing squirrels (and resume-token logins)
      // keep whatever name they already have, so no one gets locked out.
      if (!msg.token && !persistence.getCharacter(name)) {
        const nameCheck = checkName(name);
        if (!nameCheck.ok) {
          send(ws, { t: 'joinfail', reason: nameCheck.reason });
          return;
        }
        if (persistence.nameCollision(name)) {
          send(ws, { t: 'joinfail', reason: 'That name is too close to another sqwirl’s. Pick a different one.' });
          return;
        }
      }
      // H2/H2b: throttle join attempts BEFORE any scrypt. The per-socket window (always on)
      // bounds hashes per connection; the per-IP window (H2b) catches the connect→try→disconnect
      // churn that resets the per-socket counter every reconnect. Both send the same refusal.
      if (!chargePreAuthAttempt(nowMs, 'joinfail')) return;
      // SEC-4: the account-keyed window. Sits with the other pre-scrypt throttles, but is checked
      // last of the three because it's the only one an IP rotation can't shake off. The refusal
      // text is the SAME flat auth failure a wrong passphrase gets, so tripping it tells an
      // attacker nothing (and a legitimate player retrying just sees the usual message).
      if (accountLockedOut(name, nowMs)) {
        send(ws, { t: 'joinfail', reason: persistence.AUTH_FAIL_REASON });
        return;
      }
      playerId = -1; // 'joining' sentinel: blocks a second concurrent join while we await the hash
      let auth;
      if (msg.token) {
        // one-click "return to game" via rotating resume token
        auth = persistence.authenticateResume(name, String(msg.token).slice(0, 64));
      } else {
        const isNewName = !persistence.getCharacter(name);
        // SEC-5: ONE floor for both branches. This used to be `isNewName ? MIN_NEW_PASS(8) : 3`,
        // which meant a 5-char passphrase was refused outright for a free name and accepted into
        // scrypt for a taken one — a free, unlimited, side-effect-free account-existence oracle
        // (and names are public). The 3 matches the client's own pre-submit check and the legacy
        // login minimum, so no grandfathered short-passphrase account is locked out. The 8-char
        // NEW-account rule is still enforced — inside authenticate, AFTER the hash (opts.minNew),
        // where it costs a probe the same scrypt and returns the same text as a wrong passphrase.
        if (pass.length < LOGIN_MIN_PASS) {
          playerId = 0;
          send(ws, { t: 'joinfail', reason: `Pick a password (${LOGIN_MIN_PASS}+ characters). It protects your sqwirl.` });
          return;
        }
        // H5: cap NEW-account creation per IP — each new name persists a record + runs scrypt,
        // so an unbounded flood fills the volume and amplifies H2. Generous (≥20/h) + loopback-
        // exempt so a launch-day CGNAT crowd isn't locked out (AD-1 + CGNAT caveat).
        if (isNewName && !capExempt(ws.clientIp)) {
          const rec = acctCreations.get(ws.ipKey); // DOS-2c: bucketed key
          if (rec && nowMs - rec.windowStart <= ACCT_WINDOW_MS && rec.count >= NEW_ACCTS_PER_HOUR) {
            playerId = 0;
            console.warn(`[abuse] new-account cap hit from ${ws.clientIp} (${rec.count}/${NEW_ACCTS_PER_HOUR} this hour)`);
            send(ws, { t: 'joinfail', reason: 'Too many new sqwirls from this connection. Try again in an hour.' });
            return;
          }
        }
        // minNew: enforce the 8-char new-account floor INSIDE authenticate, after the hash (SEC-5).
        auth = await persistence.authenticate(name, pass, msg.look, { minNew: persistence.MIN_NEW_PASS }); // async scrypt — never blocks the loop
        if (isNewName && auth.ok && auth.created && !capExempt(ws.clientIp)) {
          const rec = acctCreations.get(ws.ipKey);
          if (!rec || nowMs - rec.windowStart > ACCT_WINDOW_MS) acctCreations.set(ws.ipKey, { count: 1, windowStart: nowMs });
          else rec.count++;
        }
      }
      if (!auth.ok) {
        playerId = 0;
        noteLoginFailure(name, nowMs, ws.clientIp); // SEC-4: remember it against the ACCOUNT, not the source
        send(ws, { t: 'joinfail', reason: auth.reason });
        return;
      }
      clearLoginFailures(name); // SEC-4: a real login proves the window was noise
      if (auth.created) {
        S.metrics.newChars++; // P7-7 telemetry: a brand-new character joined
        funnelBorn(auth.char); // ONBOARDING P1 §9 f1 — the funnel's denominator, newChars re-expressed on the shared {n,msSum} shape
      }

      // already online? boot the old session (reconnects, stolen tabs). Close it
      // with code 4001 so the booted client knows it was REPLACED and stands down,
      // instead of treating it like a dropped connection and reconnecting — which
      // would boot this new session right back, ping-ponging forever (the "mobile
      // disconnects every 3s" loop when the same squirrel is open in two places).
      for (const [pid, other] of S.players) {
        if (other.char === auth.char) {
          const oldWs = S.sockets.get(pid);
          game.leaveWorld(other);
          if (oldWs) oldWs.close(4001, 'replaced by a newer login');
        }
      }
      const isFounder = game.shouldFound(auth.founder);
      if (isFounder) { game.grantDev(auth.char.name); console.log(`[editor] ${auth.char.name} auto-granted dev (world founder)`); }
      const p = game.makeRuntimePlayer(auth.char);
      // SKIP THE TUTORIAL: honoured only when THIS join created the account. A login to an existing
      // sqwirl that carries the field is an ordinary login (and game.js re-checks the record itself).
      if (auth.created && wantsSkipTutorial(msg)) p.skipTutorial = true;
      playerId = p.id;
      clearJoinDeadline(); // DOS-2a: this socket is a real player now — it may idle as long as it likes
      ws.joined = true;    // DOS-2b: …and is off-limits to the idle-socket reclaim
      S.players.set(p.id, p);
      notePlayerPeak(); // Stage 0: the day's high-water CCU, latched where the map actually grows
      S.sockets.set(p.id, ws);
      game.joinWorld(p);
      if (isFounder) send(ws, { t: 'toast', msg: "👑 You are this world's founder. Tap the 🛠 button (bottom-left) to build the world." });
      return;
    }

    // Pre-auth passphrase reset — a sibling of the join branch (never folded into it; HZ-H). A
    // locked-out player redeems an owner-issued code here to set a new passphrase, WITHOUT joining:
    // on success we reply {t:'resetok'} and the client returns to a normal login.
    if (msg.t === 'resetpass' && !playerId) {
      // HZ-B: this pre-auth surface MUST ride the SAME join-attempt throttles as join (per-socket H2
      // + per-IP H2b), before any scrypt — otherwise it's an unthrottled brute-force target for
      // (name, code) pairs. Shares join's counters so a reset flood and a login flood are one budget.
      if (!chargePreAuthAttempt(nowMs, 'resetfail')) return;
      // R6: reset is the OTHER pre-auth surface, so the world gate covers it too. Leaving it
      // ungated would leave a private world with an open scrypt-backed (name, code) brute-force
      // door standing beside the locked one — and, less dramatically, would let a stranger burn a
      // legitimate player's single-use reset code from outside a world they cannot enter.
      // Charged already by the line above, so a wrong world password costs an attempt here too.
      if (WORLD_PASSWORDED && !checkWorldPass(msg.wp)) {
        send(ws, { t: 'resetfail', code: WORLD_PASS_FAIL_CODE, reason: WORLD_PASS_FAIL_REASON });
        return;
      }
      // Clamp/coerce the inputs the same way join clamps name/pass (length caps, String()).
      const name = normalizeName(msg.name);
      const code = String(msg.code || '').slice(0, 16).trim();
      const newPass = String(msg.newPass || '').slice(0, 64);
      playerId = -1; // 'busy' sentinel: block a concurrent op while we await the off-thread hash
      let res;
      try {
        res = await persistence.consumeResetCode(name, code, newPass);
      } finally {
        playerId = 0; // reset never joins — the socket stays unauthenticated either way
      }
      if (!res.ok) {
        // HZ-A / wire contract: ONE flat reason, always — never reveal whether the name, the code,
        // or the expiry was the miss (no account-existence oracle).
        send(ws, { t: 'resetfail', reason: 'That reset code isn’t valid or has expired. Ask the owner for a new one.' });
        return;
      }
      // HZ-D: evict any currently-connected session of this character — same boot pattern as a
      // second login (above), but with a NEW close code (4010) so the client shows a reset-specific,
      // non-alarming message instead of the moderator-kick copy.
      for (const [pid, other] of S.players) {
        if (other.char === res.char) {
          const oldWs = S.sockets.get(pid);
          game.leaveWorld(other);
          if (oldWs) oldWs.close(4010, 'passphrase reset');
        }
      }
      // HZ-A: audit the COMPLETION — NEVER the new passphrase.
      console.log(`[reset] "${res.char.name}" completed a passphrase reset`);
      send(ws, { t: 'resetok' });
      return;
    }

    const p = S.players.get(playerId);
    if (!p) return;
    const now = Date.now();

    // Inventory + wallet are frozen during an active trade, so offered items can't
    // be sold/dropped/equipped/picked-up out from under the atomic swap (dupe fix).
    if (p.tradeId && TRADE_LOCKED.has(msg.t)) {
      send(ws, { t: 'toast', msg: 'Finish or cancel your trade first.' });
      return;
    }

    switch (msg.t) {
      case 'm': game.handleMove(p, msg.d); break;
      case 'attack': game.handleAttack(p, Number(msg.aim), Number(msg.tid)); break; // X-6b: optional tid = the client's locked target; absent → NaN → handleAttack's unchanged nearest-in-cone pick (stale-client safe degrade, same shape as jump's `charge`)
      case 'ability': game.handleAbility(p, String(msg.k), Number(msg.aim), Number(msg.tid)); break; // WP-5B: route {t:'ability',k,aim} to the authoritative handler (game.js handleAbility, which documents index.js as its dispatcher). X-6c: optional tid = the client's locked target, read only by the ranged (acorn-throw) branch; absent → NaN → the unchanged nearest-in-cone pick (same stale-client degrade as attack's tid and jump's `charge`)
      case 'jump': if (msg.more !== undefined) game.handleJumpHold(p, Number(msg.more)); else game.handleJump(p, Number(msg.charge), Number(msg.dx), Number(msg.dz), msg.air === 1); break; // Locomotion P2: optional charge (0..1); absent/NaN → 0 → a plain jump (stale-client safe degrade). LEAP: optional unit direction dx/dz; absent/NaN → null → the same plain/charged jump (handleJump normalises and clamps)
      case 'dash': game.handleDash(p, Number(msg.b)); break; // WP-4F: Burrow Dash — server derives direction from p.rot when b is absent/NaN
      case 'climb': game.handleClimb(p, String(msg.a), msg.air, msg.at); break; // Locomotion P1/P2: latch/direction/hop-off/wall-jump intent — server owns p.elev (handleClimb). `air` is the ADDITIVE air-grab rise (optional; handleClimb validates it against p.airborneUntil and clamps it — an absent field is the old behaviour exactly)
      case 'ride': game.handleRide(p, String(msg.a), typeof msg.id === 'string' ? msg.id.slice(0, 40) : null); break; // feat/zip-slide: get on (a:'on', id) or let go of a zip line partway (a:'drop')
      case 'glide': game.handleGlide(p, msg.on ? 1 : 0, Number(msg.y)); break; // Locomotion P3: entry/altitude-report/end — server owns the budget + the monotonic-descent gate (handleGlide)
      case 'fell': game.handleFell(p, Number(msg.drop), Number(msg.y)); break; // `y` = the LAYER the arc came down on (validated in handleFell); a stale client omits it → NaN → today's behavior
      case 'fellThrough': game.handleFellThrough(p, Number(msg.drop)); break; // W10-B fall-to-below — server owns the destination (fallTargetOf), never the client's msg
      case 'resync': game.handleResync(p); break;
      // TUTORIAL ONBOARDING §2.10 — THE ONE ADDITIVE CLIENT→SERVER KIND this feature adds, and the
      // only client-reported goal in the game: the camera has no server-observable signal (camYaw
      // never leaves main.js; the `rot` in an `m` frame is the heading of MOTION, not of the
      // camera), so beat 2 says so out loud rather than pretending. Every OTHER new tutorial signal
      // is derived inside a handler the server already runs for a frame it already receives.
      //
      // Forward-compatible by construction in BOTH directions: this switch has no `default`, so a
      // server without this case drops the frame silently, and a client without the feature never
      // sends it. All validation (allowlisted step, 250 ms throttle, and the structural fence that
      // questProgress advances only the ACTIVE beat whose goal names this step) lives in handleCoach.
      case 'coach': game.handleCoach(p, String(msg.step || '')); break;
      case 'interact': game.handleInteract(p, Number(msg.id)); break;
      case 'hire': game.handleHire(p, String(msg.tier || '')); break;    // #43: hire a sqwarrior companion
      case 'dismiss': game.handleDismiss(p); break;                       // #43: dismiss the companion
      case 'carveDo': game.handleCarveDo(p, String(msg.text || '')); break;
      case 'shrineDo': game.handleShrineDonate(p, Number(msg.amt)); break;
      case 'pickup': game.handlePickup(p, Number(msg.id)); break;
      case 'openchest': game.openChest(p, Number(msg.id)); break;
      case 'useitem': game.handleUseItem(p, Number(msg.i)); break;
      case 'equip':
        if (game.equipFromSlot(p, Number(msg.i))) {
          game.sendInv(p);
          game.sendStats(p);
        }
        break;
      case 'unequip':
        if (game.unequipSlot(p, String(msg.slot))) {
          game.sendInv(p);
          game.sendStats(p);
        }
        break;
      case 'dropitem': game.handleDropItem(p, Number(msg.i)); break;
      case 'cheekcargo': game.handleCheekCargo(p, !!msg.on); break; // CHEEK CARGO: the ⚙ Settings opt-out. The client names the FLAG only — never a cheek value; that stays server-derived (loot.js cheekTargetFor)
      case 'buy': game.handleBuy(p, Number(msg.npcId), Number(msg.idx)); break;
      case 'sell': game.handleSell(p, Number(msg.i), msg.one === 1 || msg.one === true); break; // `one` (additive, optional): one unit off a stack (game.js sellOne); absent is today's whole-slot sale
      case 'sellmany': game.handleSellMany(p, Array.isArray(msg.idx) ? msg.idx.map(Number).slice(0, 60) : []); break;
      case 'selllarder': game.handleSellLarder(p, String(msg.b), Number(msg.q)); break; // LARDER: sell reagents from the ledger
      case 'buyback': game.handleBuyback(p, Number(msg.idx)); break;
      // THE HOLLOW: `one:1` moves a single unit off a stack (shift-click / long-press); `idx` is "Empty your
      // cheeks" (the unpinned pack slots, capped like sellmany's list). Both optional; absent means
      // today's whole-item move.
      case 'stash': game.handleStash(p, String(msg.a), Number(msg.i), { one: msg.one === 1 || msg.one === true, idx: Array.isArray(msg.idx) ? msg.idx.map(Number).slice(0, 60) : [] }); break;
      case 'craft':
        if (game.craft(p, String(msg.prof), String(msg.recipe))) {
          game.sendInv(p);
        }
        break;
      case 'salvage':
        if (game.salvage(p, Number(msg.i))) game.sendInv(p);
        break;
      case 'profpick': game.pickProf(p, String(msg.prof)); break;
      case 'qaccept': game.qAccept(p, String(msg.id)); break;
      case 'peritravel': game.periTravel(p, String(msg.zone)); break;
      case 'qturnin': game.handleTurnIn(p, String(msg.id), String(msg.where)); break; // fix 2: a turn-in that leaves the NPC's next quest waiting reopens their window at it (game.js handleTurnIn)
      case 'qabandon': game.abandonQuest(p, String(msg.id)); break;
      // RESET THIS STEP (the coach's stall hint): re-issues an ACTIVE tutorial beat's quest state.
      // ADDITIVE: this switch has no `default`, so a server without the case drops the frame and a
      // client without the hint never sends it. Rules and blast radius: quests.js resetTutorialStep.
      case 'qreset': game.handleQuestReset(p, String(msg.id || '')); break;
      case 'save': game.saveNow(p); break;
      case 'savezone': handleSaveZone(p, msg); break; // owner-only level editor
      case 'devzone': handleDevZone(p, msg); break;   // owner-only: switch which map you edit
      case 'newzone': handleNewZone(p, msg); break;   // owner-only: create a new map
      case 'renamezone': handleRenameZone(p, msg); break; // owner-only: rename an editor-made map (EDITOR E2E F3)
      case 'deletezone': handleDeleteZone(p, msg); break; // owner-only: delete an editor-made map and the doors into it (EDITOR E2E F3)
      case 'linkportal': handleLinkPortal(p, msg); break; // owner-only: bidirectional door
      case 'relinkportal': handleRelinkPortal(p, msg); break; // owner-only: fix the far side after a portal move
      case 'palette': handlePaletteEdit(p, msg); break;   // owner-only: add/rename/recolor/delete a custom material (WP-E)
      case 'assets': handleAssetEdit(p, msg); break;      // owner-only: save/rename/delete a named custom object (WP-3)
      case 'items': handleItemEdit(p, msg); break;        // owner-only: create/override/update/delete a custom item (WP-1)
      case 'quests': handleQuestEdit(p, msg); break;      // owner/dev-gated: author a quest, override a code one, reassign its giver (P12-1)
      case 'grantdev': game.handleGrantDev(p, msg); break;
      case 'editmode': game.handleEditMode(p, msg); break; // owner-only: editor open/close — HZ-EditGod invuln + untargetable flag
      case 'aireq': handleAiRequest(p, msg); break;   // owner-only: dev-loop asset request
      case 'aigen': handleAiGen(p, msg); break;       // owner-only: in-app LLM asset gen
      case 'setlook': game.handleSetLook(p, msg.look); break;
      // ── GUEST PLAY: the two social verbs a guest does not get ─────────────────────────────
      //
      // Gated HERE rather than inside trade.js/party.js because these two dispatcher cases are the
      // ONLY callers of either handler (grep confirms one call site each) — so this is a genuine
      // chokepoint and not the "second copy in the dispatcher" the whisper comment below warns
      // about. That warning is about duplicating a rule that also lives downstream; this rule
      // lives nowhere else.
      //
      // TRADE — refused entirely, in both directions. A trade moves an item permanently out of a
      // real account and into one that evaporates when the socket closes: that is a one-way item
      // sink wearing the clothes of a two-way exchange, and "hold this for me" is the oldest scam
      // there is. There is no version of this that is safe for the accountable half of the trade,
      // so a guest neither offers nor accepts. (trade.js additionally refuses a real player's
      // request AT a guest, so the guest side never sees an invite it could not honour anyway.)
      //
      // PARTY — asymmetric on purpose, and the asymmetry is the whole design. `invite` is a
      // message pushed at a stranger who did not ask for it, which is exactly the lever a
      // consequence-free identity should not hold; everything else (accept, leave, the party
      // itself) is refused-by-default social contact that a REAL player chose to extend. So a
      // guest can be invited and can play in your party, and cannot spam anybody. Blocking parties
      // outright would make guests unable to do the one thing the game is for.
      //
      // CHAT and WHISPER are deliberately NOT gated: chat is the point of a shared world, and both
      // already run the A7 word filter, the 600 ms shared budget and the per-character mute list —
      // and a guest's name carries its own marker in every line it sends, so the accountability
      // that matters (knowing who you are talking to) is present without a gate.
      case 'trade':
        if (p.guest) { send(ws, { t: 'toast', msg: '🍃 Guests can’t trade. Items would vanish with your session.' }); break; }
        handleTrade(p, msg);
        break;
      case 'party':
        if (p.guest && msg.a === 'invite') { send(ws, { t: 'toast', msg: '🍃 Guests can’t send party invites. Ask a sqwirl to invite you instead.' }); break; }
        handleParty(p, msg);
        break;
      case 'leaderboard': game.handleLeaderboard(p); break;
      case 'bestiary': game.handleBestiary(p); break; // #10: lazy fetch of the seen-enemies journal
      // TP-1 P2 — the 👁 Players dropdown's two doors. Both are owner-gated INSIDE game.js on the
      // one canAdminTeleport predicate, never here: handleWhoOnline is a silent no-op for a
      // non-owner (handleEditMode's discipline — a tamper attempt gets no oracle), and adminTeleport
      // re-checks authorization itself (LAYER 2, the SEC-1 shape persistence.issueResetCode
      // established). That is what lets this dispatcher call the SAME core the /tpto chat command
      // calls instead of growing a second copy of the rule — the whisperTo precedent verbatim:
      // "the alternative (a second copy in the dispatcher) is how one door ends up unfiltered."
      case 'whoonline': game.handleWhoOnline(p); break;
      // .slice(0,16) is normalizeName's ceiling and the whisper door's identical clamp. Deliberately
      // NOT synthesised as {t:'chat',text:'/tpto '+name}: that would spend the 600ms chat budget and
      // make a UI action indistinguishable from typed chat in any future rate-limit or logging work.
      case 'admintp': game.adminTeleport(p, String(msg.name || '').slice(0, 16)); break;
      case 'chat': {
        const text = String(msg.text || '').slice(0, 140).trim();
        if (!text || now - p.lastChatAt < 600) return;
        p.lastChatAt = now;
        // LP3: level history/pin/restore/revert commands are checked first (own owner gate),
        // then the general moderation/editor commands — neither set's names collide.
        if (text[0] === '/' && (handleLevelChatCommand(p, text) || game.handleChatCommand(p, text))) return; // slash-command consumed — don't broadcast
        // A7: run the message through the per-word chat blocklist AFTER slash-commands (so a
        // passphrase-bearing command isn't filtered) and before broadcast. Over-blocks by design.
        if (!checkChat(text).ok) { send(ws, { t: 'toast', msg: 'Keep it friendly 🐿️' }); return; }
        // 'local' chat reaches only squirrels in the same zone (and shows a speech
        // bubble over your head there); '/g' global chat reaches the whole server.
        const scope = msg.scope === 'global' ? 'global' : 'local';
        game.onChatSent(p); // ONBOARDING P2: Old Burr's `drillWord` — placed past the rate gate, the slash-command parser and the A7 blocklist, so only a line the Drey actually hears counts
        const senderKey = p.char.name.toLowerCase(); // A7: mute check, computed once
        // GUEST PLAY (wire, additive, the same `|| undefined` idiom as the player snapshot's
        // `guest` in game.js): the chat line carries the sender's guest flag so the client can put
        // the 🍃 leaf beside the name. It has to ride the MESSAGE rather than be looked up from
        // store.remotePlayers, because a '/g' global line crosses zones and the receiver may have
        // never spawned the sender. An older client simply ignores the field (no PROTO bump).
        const data = JSON.stringify({ t: 'chat', id: p.id, name: p.char.name, text, scope, guest: p.guest || undefined });
        for (const other of S.players.values()) {
          if (scope === 'local' && other.zone !== p.zone) continue;
          if (other.char.muted?.includes(senderKey)) continue; // A7: receiver muted the sender — covers /g, local, bubbles
          const sock = S.sockets.get(other.id);
          if (sock && sock.readyState === sock.OPEN) sock.send(data);
        }
        break;
      }
      // X-2 WHISPERS: the structured client→server door, alongside the `/w <name> <msg>` slash
      // command that rides {t:'chat'}. Both land in game.whisperTo, so the filter/mute/cap rules
      // can't drift between them. The 600ms gate and the p.lastChatAt stamp are COPIED from the
      // chat case above rather than approximated: a whisper and a public line must spend ONE
      // budget, or /w becomes a way to double your effective chat rate.
      case 'whisper': {
        const text = String(msg.text || '').slice(0, 140).trim();
        if (!text || now - p.lastChatAt < 600) return;
        p.lastChatAt = now;
        game.whisperTo(p, String(msg.to || '').slice(0, 16), text);
        break;
      }
      // SAVE THIS SQWIRL: the guest-to-account door. Everything it does — the guest gate, the two
      // throttles it spends, the scrypt and the immediate flush — is in handleClaim above, which
      // takes `ws` and `chargePreAuthAttempt` because both are per-connection closures. Awaited so
      // the handler's own try/catch (below) still owns any throw out of the hash or the write.
      case 'claim': await handleClaim(ws, p, msg, chargePreAuthAttempt, nowMs); break;
      case 'ping': send(ws, { t: 'pong', c: msg.c }); break;
    }
    } catch (err) {
      // one bad message must never take the whole server (and everyone on it) down
      recordError('ws message handler error', err); // O2: console + durable errors.log + count
    }
  });

  ws.on('close', () => {
    clearJoinDeadline(); // DOS-2a: never leave a timer pointing at a dead socket
    if (ws.ipKey) {
      const n = (ipCounts.get(ws.ipKey) || 1) - 1;
      if (n <= 0) ipCounts.delete(ws.ipKey);
      else ipCounts.set(ws.ipKey, n);
    }
    const p = S.players.get(playerId);
    if (p) game.leaveWorld(p);
  });
  ws.on('error', () => {});
});

// Reap dead connections
setInterval(() => {
  const now = Date.now();
  pruneIpWindows(now); // A1: drop stale per-IP join/account windows
  cullDepths(now); // P7-2: reap empty Endless Depths instances past the 60s grace window
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

// ---------------------------------------------------------------------------
// Loops: simulation + persistence
// ---------------------------------------------------------------------------

// B10: tick-time observability — tick duration is the #1 health signal for an MMO (and how we
// know whether A6's MAX_PLAYERS default has real headroom, or B2's fsync is starting to bite).
// Ring buffer of the last TICK_SAMPLES durations: a preallocated typed array + write index, so
// there's zero allocation per tick. p95/max are computed on request in /healthz, never per tick.
const TICK_SAMPLES = 300;
const tickTimes = new Float64Array(TICK_SAMPLES);
let tickIdx = 0;
let tickCount = 0;
let lastSlowWarn = 0;
function recordTick(ms) {
  tickTimes[tickIdx] = ms;
  tickIdx = (tickIdx + 1) % TICK_SAMPLES;
  if (tickCount < TICK_SAMPLES) tickCount++;
  // Warn at most once per 60s when a tick eats >half the budget (rate-limited like C11 — a
  // stalling server must not add log spam to its problems).
  if (ms > game.TICK_MS * 0.5) {
    const now = Date.now();
    if (now - lastSlowWarn > 60_000) {
      lastSlowWarn = now;
      console.warn(`[tick] slow tick ${ms.toFixed(1)}ms (budget ${game.TICK_MS}ms) with ${S.players.size} players`);
    }
  }
}
function tickStats() {
  const n = tickCount;
  if (!n) return { p95: 0, max: 0 };
  const sorted = tickTimes.slice(0, n).sort(); // copy → numeric sort (never sort the live buffer)
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
  return { p95: Math.round(p95 * 100) / 100, max: Math.round(sorted[n - 1] * 100) / 100 };
}

setInterval(() => {
  const t0 = performance.now();
  game.tick();
  recordTick(performance.now() - t0);
}, game.TICK_MS);

// refresh party rosters (live HP) without spamming an update on every hit
setInterval(() => {
  for (const party of S.parties.values()) pushPartyState(party);
}, 2000);

// TOP SQWIRL — the crown's safety net, NOT its main driver.
//
// The event that actually moves row 1 of the 🏆 board is a level-up, and game.awardXp calls
// syncTopSqwirl there. This timer exists for the handful of ways the board can shift with nobody
// levelling: a character picking up a custom item (char.usedCustom latches, and the holder falls
// off the ranked board mid-session), an offline record edited through the admin surfaces, or a
// process that booted before any character was loaded. 30 seconds because the crown is a piece of
// pageantry, not a combat readout — and syncTopSqwirl is silent unless the holder truly changed,
// so the steady-state cost is one pass over the character store and no wire traffic at all.
// Deliberately NOT on game.tick() (10 Hz): scanning every character ten times a second to answer
// a question that changes a few times a day is the exact shape of waste this comment is here to
// refuse. The boot seed below runs once and never announces — a restart is not a handoff.
game.initTopSqwirl();
setInterval(() => game.syncTopSqwirl(), 30000);

setInterval(() => {
  // write live positions into character records, then flush if dirty
  let persistentOnline = 0;
  for (const p of S.players.values()) {
    if (p.guest) continue; // GUEST PLAY: nothing here has anywhere to go — the record is not in the store
    persistentOnline++;
    p.char.x = round2(p.x);
    p.char.z = round2(p.z);
    p.char.zone = p.zone;
    p.char.lastSeen = Date.now();
  }
  // GUEST PLAY: `S.players.size > 0` became `a NON-GUEST is online`. The old test would mark the
  // store dirty for a world whose only occupants are guests, and the flush below would then
  // stringify + fsync the entire character file every 20 seconds on behalf of a population that
  // contributes nothing to it — growing with every account ever created, forever, driven by a
  // surface that needs no credential to reach. Same reasoning as leaveWorld's skipped flush: the
  // point is not that the write would be redundant, it is that an anonymous visitor must not be
  // able to schedule disk work at all. A world with one real player behaves exactly as before.
  if (persistentOnline > 0) persistence.markDirty();
  // PERF-3: the PERIODIC flush is async — the store's write + fsync (which grows with total
  // accounts ever created, forever) no longer lands on the event loop the tick shares. The
  // shutdown path below deliberately still calls the SYNCHRONOUS saveAll(), which supersedes any
  // in-flight async save; see the commit-block comment in persistence.js.
  persistence.saveAllAsync();
  persistence.saveWorld();
}, 20000);

// W9 (smooth deploys, Tier 1): Railway sends SIGTERM before a redeploy, then SIGKILL after a grace
// window (~30s default). Turn that hard blip into a graceful one, in strict order:
//   1. flip `shuttingDown` — /healthz now reports draining:true and new sockets are refused (4100)
//   2. broadcast {t:'ev',k:'serverdown'} so every live client shows the friendly "updating" banner
//      immediately (additive ev — old clients ignore an unknown k; no PROTO bump)
//   3. flush live positions into the character records, then the synchronous fsync-durable disk
//      flush (persistence.saveAll/saveWorld) so nobody loses progress across the restart
//   4. close every socket with code 4100 ("server updating") — distinct from the taken codes
//      (4001/4003/4008/4010/4029) so the client shows "updating…" + reconnects, not "connection lost"
//   5. exit well within the grace window. A short SHUTDOWN_GRACE_MS lets the notice + close frames
//      actually flush to clients over the wire before the process ends (otherwise they'd see a bare
//      1006 and the generic banner); a belt-and-suspenders timer guarantees we exit regardless.
// SIGINT (local Ctrl-C) shares the path — same flush, just no clients to notify in dev.
const SHUTDOWN_GRACE_MS = Number(process.env.SHUTDOWN_GRACE_MS || 500);
function gracefulShutdown(sig) {
  if (shuttingDown) return; // idempotent — a second signal during drain must not re-enter
  shuttingDown = true;
  console.log(`\n🐿️  ${sig} — graceful shutdown: draining ${wss.clients.size} socket(s), flushing to disk…`);

  // (2) friendly heads-up to everyone still connected, before we close their sockets.
  const notice = JSON.stringify({ t: 'ev', k: 'serverdown' });
  for (const ws of wss.clients) {
    try { if (ws.readyState === ws.OPEN) ws.send(notice); } catch { /* socket already gone */ }
  }

  // (3) persist: same write the 20s autosave loop does, run once more synchronously so the very
  // latest positions/state survive the restart (saveAll/saveWorld no-op when nothing is dirty).
  try {
    for (const p of S.players.values()) {
      p.char.x = round2(p.x);
      p.char.z = round2(p.z);
      p.char.zone = p.zone;
      p.char.lastSeen = Date.now();
    }
    persistence.markDirty();
    persistence.saveAll();
    persistence.saveWorld();
  } catch (err) {
    recordError('shutdown flush error', err); // never let a disk hiccup abort the clean exit
  }

  // (4) close live sockets with the redeploy code so the client shows the updating banner + reconnects.
  // New WS upgrades are already refused above (the `shuttingDown` guard in wss.on('connection'));
  // the HTTP listener stays up so /healthz keeps answering `draining:true` through the drain window.
  for (const ws of wss.clients) {
    try { ws.close(4100, 'server updating'); } catch { /* already closing */ }
  }

  // (5) exit after the frames have had a moment to flush; the timer is the hard backstop.
  setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref?.();
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => gracefulShutdown(sig));

// ---------------------------------------------------------------------------
// Listen (with port walk-up when the default is taken)
// ---------------------------------------------------------------------------

httpServer.listen(PORT, HOST, () => {
  const { port } = httpServer.address();
  console.log(`🐿️  ACORN DEPTHS server running on http://localhost:${port}`);
  console.log(`   Listening on ${HOST} — ${HOST === '127.0.0.1' ? 'localhost only' : 'reachable from your network'}`);
  // Stage 1/1B: WORLD_ID and the trust domain lead the world line — when two worlds are running
  // side by side (or a host is debugging their own), "which one is this?" must be the first thing
  // the boot log answers, not something inferred from the port.
  console.log(`   World: ${WORLD_ID}${OFFICIAL_WORLD ? ' (official — founder auto-grant disabled)' : ' (self-host — first sqwirl founds the world)'} · seed: ${S.worldSeed} · zones: ${[...S.zones.keys()].join(', ')}${S.event ? ` · event: ${S.event}` : ''}`);
  // Stage 3/R6: the world's lock, stated in both directions. An OPEN world says so out loud
  // rather than staying silent, because "did my SERVER_PASSWORD take?" is exactly the question a
  // host has at this moment, and a log that only speaks when the feature is on cannot answer it —
  // a typo'd variable name would print nothing and read as success. (Contrast the Worlds-screen
  // line above, which is silent when off BECAUSE leaving no trace is that feature's contract.)
  console.log(WORLD_PASSWORDED
    ? '   🔒 World password: ON — players must enter SERVER_PASSWORD before they can log in. Share it out-of-band; it is not a substitute for each sqwirl’s own passphrase.'
    : '   🔓 World password: off — anyone who can reach this URL can play here. Set SERVER_PASSWORD to make it friends-only.');
  console.log(`   TRUST_PROXY=${TRUST_PROXY ? 'on' : 'off'}${!TRUST_PROXY && (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID) ? '  ⚠️  set TRUST_PROXY=1 in prod — every player shares the proxy egress IP otherwise (AD-1)' : ''}`);
  if ((process.env.ADMIN_TOKEN || '') && !adminTokenConfigured()) {
    console.warn(`   ⚠️  ADMIN_TOKEN is set but shorter than ${ADMIN_TOKEN_MIN} chars — /admin/export and the owner console stay DISABLED (use a long random token).`);
  }
  // X-1: the console is linked from nowhere by design, so its one entry point is announced here
  // (owner-facing boot log) rather than discovered. Nothing secret — the token is still required.
  if (adminTokenConfigured()) console.log(`   🔐 Owner console: http://localhost:${port}/admin/ui  (paste your ADMIN_TOKEN when it asks)`);
  // O1: arm the daily offsite backup. Deliberately inside the listen callback, so its one line
  // lands with the rest of the boot log an operator actually reads, and deliberately AFTER listen,
  // so nothing about backups can sit between the process starting and the port answering. It never
  // throws: an unconfigured world logs one line saying so and plays on (server/offsite.js).
  offsite.startOffsiteBackup({
    worldId: WORLD_ID,
    dataDir: persistence.DATA_DIR,
    exportAll: persistence.exportAll,
  });
  // WORLDS: announce the toggle only when it is ON. A line printed when it is off would be the
  // one visible trace of a feature whose whole contract is that it leaves no trace when hidden.
  if (WORLDS_UI) {
    console.log(`   🌍 Worlds screen: ON · official=${WORLDS_OFFICIAL_URL} · directory=${WORLDS_DIRECTORY_URL || '(none — community tab shows its empty state)'}${WORLDS_CONNECT_SRC ? ` · probes allowed for ${WORLDS_CONNECT_SRC}` : ' · ⚠️  WORLDS_CONNECT_SRC unset — cross-origin /healthz probes are CSP-blocked, rows show "version unknown"'}`);
  }
  // Say so out loud rather than silently narrowing the policy an operator thought they set.
  if (WORLDS_CONNECT_SRC_DROPPED.length) {
    console.warn(`   ⚠️  WORLDS_CONNECT_SRC: dropped ${WORLDS_CONNECT_SRC_DROPPED.length} token(s) that are not a scheme, origin or host — ${WORLDS_CONNECT_SRC_DROPPED.join(' ')}`);
  }
});

let portRetries = 0;
wss.on('error', () => {});
httpServer.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !process.env.PORT && portRetries < 20) {
    portRetries++;
    const nextPort = Number(PORT) + portRetries;
    console.log(`   Port ${nextPort - 1} is in use, trying ${nextPort}...`);
    setTimeout(() => httpServer.listen(nextPort, HOST), 150);
  } else {
    throw err;
  }
});
