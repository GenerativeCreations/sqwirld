
import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allocate, waitReady } from './_server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const W = await import('../public/js/worlds.js');

// A localStorage stand-in. `fakeStorage({ throws: true })` is the Safari-private-mode / blocked-
// storage case, which must degrade rather than take the title screen down with it.
function fakeStorage(opts = {}) {
  const map = new Map();
  if (opts.throws) {
    return {
      getItem() { throw new Error('storage disabled'); },
      setItem() { throw new Error('storage disabled'); },
      removeItem() { throw new Error('storage disabled'); },
    };
  }
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

// ===== 1. URL normalization — the trust boundary =====
console.log('\n— world URLs are reduced to an ORIGIN —');
ok(W.normalizeWorldUrl('https://play.sqwirld.com') === 'https://play.sqwirld.com', 'a plain https origin survives');
ok(W.normalizeWorldUrl('http://127.0.0.1:3811') === 'http://127.0.0.1:3811', 'a port is part of the origin and is kept');
ok(W.normalizeWorldUrl('https://a.example/some/path?q=1#frag') === 'https://a.example',
  'path, query and fragment are DISCARDED — a world is an origin, not a page');
ok(W.normalizeWorldUrl('https://play.sqwirld.com@evil.example/') === null,
  'a userinfo-disguised host (…sqwirld.com@evil.example) is REFUSED, not silently resolved to evil.example');
ok(W.normalizeWorldUrl('javascript:alert(1)') === null, 'javascript: is refused');
ok(W.normalizeWorldUrl('data:text/html,<script>alert(1)</script>') === null, 'data: is refused');
ok(W.normalizeWorldUrl('ws://a.example') === null, 'ws: is refused — we NAVIGATE to worlds, we never socket to them');
ok(W.normalizeWorldUrl('//a.example') === null && W.normalizeWorldUrl('a.example') === null, 'schemeless junk is refused');
ok(W.normalizeWorldUrl('') === null && W.normalizeWorldUrl(null) === null && W.normalizeWorldUrl(42) === null,
  'empty / null / non-string are refused');

// ===== 2. the entry contract =====
console.log('\n— the server-entry contract (§S2) —');
{
  const e = W.sanitizeEntry({
    id: 'the-great-oak', name: 'The Great Oak', url: 'https://play.sqwirld.com/', official: true,
    region: 'us-west', passworded: true, mature: true, worldName: 'Oak', tags: ['pve', 'chill'],
  }, { official: false });
  ok(e && e.official === false,
    'a row that DECLARES official:true is stamped false when read from the community list (§7 — official is never self-declared)');
  ok(e.id === 'the-great-oak' && e.name === 'The Great Oak' && e.url === 'https://play.sqwirld.com', 'authored id/name/url survive');
  ok(e.region === 'us-west' && e.passworded === true && e.mature === true && e.worldName === 'Oak',
    'the community-optional fields (region, passworded, mature, worldName) all survive');
  ok(Array.isArray(e.tags) && e.tags.join(',') === 'pve,chill', 'tags survive');

  const stamped = W.sanitizeEntry({ name: 'Ours', url: 'https://play.sqwirld.com' }, { official: true });
  ok(stamped.official === true, 'and a row read from the OFFICIAL list is stamped official:true');

  ok(W.sanitizeEntry({ name: 'No URL' }) === null, 'a row with no url is DROPPED');
  ok(W.sanitizeEntry({ url: 'javascript:alert(1)', name: 'x' }) === null, 'a row with a hostile url is DROPPED');
  ok(W.sanitizeEntry(null) === null && W.sanitizeEntry('nope') === null && W.sanitizeEntry(42) === null,
    'non-object rows are DROPPED, never repaired');

  const nameless = W.sanitizeEntry({ url: 'https://a.example:8443' }, { official: false });
  ok(nameless.name === 'a.example:8443' && nameless.id === 'a.example:8443', 'a nameless row falls back to its host');

  const floods = W.sanitizeEntry({ url: 'https://a.example', name: 'x'.repeat(500), tags: Array(50).fill('t') });
  ok(floods.name.length === 48, 'an overlong name is clamped to 48 chars');
  ok(floods.tags.length === 6, 'a tag flood is capped at 6');

  const idJunk = W.sanitizeEntry({ url: 'https://a.example', id: '<img src=x>' });
  ok(idJunk.id === 'a.example', 'an id that is not [A-Za-z0-9_-] is replaced by the host, never rendered as authored');
}

// ===== 3. a whole fixture directory =====
console.log('\n— a fixture directory JSON renders as a list —');
{
  const fixture = {
    worlds: [
      { id: 'oak', name: 'The Great Oak', url: 'https://play.sqwirld.com', region: 'us-west' },
      { id: 'dupe', name: 'Impostor', url: 'https://play.sqwirld.com/', region: 'eu' },
      { id: 'bad', name: 'Hostile', url: 'javascript:alert(1)' },
      'not-an-object',
      null,
      { name: 'no url' },
      { id: 'friend', name: "Rowan's Hollow", url: 'http://127.0.0.1:3811', tags: ['friends'] },
    ],
  };
  const list = W.sanitizeList(fixture, { official: false });
  ok(list.length === 2, `two survivors out of seven rows (got ${list.length}: ${list.map((e) => e.id).join(',')})`);
  ok(list[0].url === 'https://play.sqwirld.com' && list[1].url === 'http://127.0.0.1:3811', 'the survivors are the two real origins, in order');
  ok(list.filter((e) => e.url === 'https://play.sqwirld.com').length === 1,
    'a duplicate ORIGIN keeps only its first appearance — one host cannot flood the panel');
  ok(list[0].name === 'The Great Oak', 'and the duplicate does not overwrite the first row it collided with');

  ok(W.sanitizeList([{ url: 'https://a.example' }], { official: true })[0].official === true, 'a bare ARRAY is accepted too (not only {worlds:[…]})');
  ok(W.sanitizeList(null).length === 0 && W.sanitizeList('<html>404</html>').length === 0 && W.sanitizeList({}).length === 0,
    'null / an HTML error page / an empty object all yield an EMPTY list (HZ-EMPTY-LIST: a 404 directory is an empty tab, not a broken one)');
  ok(W.sanitizeList({ worlds: Array.from({ length: 500 }, (_, i) => ({ url: `https://w${i}.example` })) }).length === 200,
    'a 500-row directory is capped at 200');
}

// ===== 4. S3 — the version policy differs by tab, deliberately =====
console.log('\n— PROTO: official hard-filters, community badges (§S3) —');
{
  ok(W.versionBadge(24, 24).state === 'match', 'equal PROTO → match');
  ok(W.versionBadge(23, 24).state === 'older' && /older/.test(W.versionBadge(23, 24).label), 'lower PROTO → "older" badge');
  ok(W.versionBadge(25, 24).state === 'newer', 'higher PROTO → "newer" badge');
  ok(W.versionBadge(null, 24).state === 'unknown', 'an ABSENT proto (a /healthz that predates the field) → "unknown", never a false match');
  ok(W.versionBadge(undefined, 24).state === 'unknown' && W.versionBadge('24', 24).state === 'unknown',
    'undefined and a STRING "24" are both unknown — only a real number is a version');
  ok(W.versionBadge(24, null).state === 'unknown', 'and with no client PROTO to compare against, nothing can be a match');

  const mk = (id, proto) => ({ id, url: `https://${id}.example`, official: true, probe: proto === undefined ? null : { proto } });
  const entries = [mk('same', 24), mk('old', 23), mk('new', 25), mk('unknown', undefined)];
  const { shown, hidden } = W.partitionOfficial(entries, 24);
  ok(hidden.length === 2 && hidden.map((e) => e.id).sort().join(',') === 'new,old',
    'official rows with a KNOWN mismatched PROTO are hard-filtered out');
  ok(shown.map((e) => e.id).sort().join(',') === 'same,unknown',
    'the matching row stays — and so does the UNKNOWN one (hiding every world we cannot yet version would be a self-inflicted outage)');
  ok(W.partitionOfficial(entries, null).hidden.length === 0,
    'with no client PROTO, nothing is filtered at all');

  // The community half of S3: NOTHING is ever filtered there — the panel renders the array as-is
  // and only the badge changes, because you load THEIR client, which matches THEIR server.
  const communitySrc = read('public/js/worlds.js');
  const listBody = communitySrc.split('function listHtml(')[1].split('\n}\n')[0];
  const communityBranch = listBody.split("if (tab === 'official')")[1] || '';
  ok(!/partitionOfficial/.test(communityBranch.split('return rows + note;')[1] || communityBranch),
    'the community branch of listHtml never calls partitionOfficial (badge-only, filters nothing)');
}

// ===== 5. the live probe reads WHATEVER FIELDS EXIST =====
console.log('\n— /healthz probe (tolerant of a server that predates proto/cap) —');
{
  const today = W.readHealth({ ok: true, players: 7, draining: false });
  ok(today.pop === 7 && today.cap === null && today.proto === null,
    "today's /healthz (players only, no proto/cap) reads as pop=7 with cap/proto unknown — the row still renders");
  const stage1 = W.readHealth({ ok: true, players: 7, proto: 24, cap: 150 });
  ok(stage1.pop === 7 && stage1.cap === 150 && stage1.proto === 24, 'once the sibling lane adds proto+cap, both are read');
  ok(W.readHealth({ ok: true, pop: 3, maxPlayers: 50 }).pop === 3 && W.readHealth({ ok: true, pop: 3, maxPlayers: 50 }).cap === 50,
    'the `pop`/`maxPlayers` spellings are accepted too (a third-party host may report either)');
  ok(W.readHealth({ ok: true, players: 150, cap: 150 }).full === true, 'pop >= cap is FULL');
  ok(W.readHealth({ ok: true, players: 1, cap: 0 }).full === false, 'a zero cap is not a full server (no divide-by-nonsense)');
  ok(W.readHealth(null) === null && W.readHealth('<html>') === null, 'a non-object body is no probe at all');

  // Stage 3/R6 — the 🔒 chip obeys PROBE-DON'T-TRUST (§4.2), like `pop` and `proto` do.
  ok(W.readHealth({ ok: true, passworded: true }).passworded === true
    && W.readHealth({ ok: true, passworded: false }).passworded === false,
    'the probe reads `passworded` in BOTH directions off the world\'s own /healthz');
  ok(W.readHealth({ ok: true, players: 1 }).passworded === undefined,
    '…and reports UNDEFINED (not false) for a world that never mentioned it — "an older build" must stay distinguishable from "this world says it is open", or the announced value gets silently overwritten');
  ok(W.isPassworded({ passworded: false }, { passworded: true }) === true,
    'THE POINT: the PROBE beats the LISTING. A directory row can claim a world is open; only the world knows its own door, and a player shown "open" who is then refused has been misled by our own UI');
  ok(W.isPassworded({ passworded: true }, { passworded: false }) === false,
    '…in the other direction too — a stale listing that says 🔒 does not outrank a world that reports itself open');
  ok(W.isPassworded({ passworded: true }, null) === true && W.isPassworded({ passworded: true }, { pop: 3 }) === true,
    'a BLOCKED probe (CSP, CORS, offline) or an older world falls back to the announced value rather than to "open" — the row degrades, it does not lie in the dangerous direction');
  ok(W.isPassworded({}, null) === false && W.isPassworded(null, null) === false, 'and nothing at all is not a lock');
  ok(/🔒/.test(W.entryRowHtml({ name: 'X', url: 'https://a.example', tags: [] }, { passworded: true }, 26))
    && !/🔒/.test(W.entryRowHtml({ name: 'X', url: 'https://a.example', tags: [], passworded: true }, { passworded: false }, 26)),
    'and the rendered row follows the same rule, not the authored field');
  ok(W.readHealth({ ok: false }).up === false && W.readHealth({ ok: true, draining: true }).draining === true,
    'ok:false reads as down, draining:true as updating');

  ok(W.popLabel(null) === 'unknown', 'an unprobed row reads "unknown", never a fake zero');
  ok(W.popLabel({ up: false }) === 'offline', 'a down row says offline');
  ok(W.popLabel({ up: true, draining: true }) === 'updating', 'a draining row says updating');
  ok(W.popLabel({ up: true, pop: 7, cap: 150 }) === '7/150', 'pop/cap renders as 7/150');
  ok(W.popLabel({ up: true, pop: 7, cap: null }) === '7', 'with no cap, just the population');
  ok(W.popLabel({ up: true, pop: null }) === 'online', 'up but unreadable population still reads as online');

  // probeWorld must never throw and never hang on a hostile host
  const boom = await W.probeWorld('https://a.example', { fetchImpl: () => { throw new Error('CSP refused'); } });
  ok(boom === null, 'a CSP/CORS/network refusal is a null probe, not an exception');
  const notJson = await W.probeWorld('https://a.example', { fetchImpl: async () => ({ ok: true, json: async () => { throw new Error('not json'); } }) });
  ok(notJson === null, 'an HTML body where JSON was expected is a null probe');
  ok(await W.probeWorld('javascript:alert(1)', { fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }) === null,
    'a hostile url is never even fetched');
  let probedUrl = '';
  await W.probeWorld('https://a.example/ignored/path', {
    fetchImpl: async (u) => { probedUrl = u; return { ok: true, json: async () => ({ ok: true, players: 1 }) }; },
  });
  ok(probedUrl === 'https://a.example/healthz', `the probe hits <origin>/healthz and drops the authored path (got ${probedUrl})`);
}

// ===== 6. hostile names render INERT =====
console.log('\n— a stranger authored this string (xss.mjs doctrine) —');
{
  const PAYLOAD = '<img src=x onerror="alert(1)">';
  const hostile = W.sanitizeEntry({
    url: 'https://evil.example', name: PAYLOAD, worldName: '"><script>alert(1)</script>',
    region: "' onmouseover='alert(1)", tags: ['<svg/onload=alert(1)>'],
  }, { official: false });
  const html = W.entryRowHtml(hostile, { up: true, pop: 1, proto: 24 }, 24);

  ok(!/<img|<script|<svg/i.test(html), 'no hostile TAG survives into the row markup');
  // The payload's own text still READS "onerror=…" — escaped, inside element content, inert. What
  // must not exist is a real TAG carrying a handler attribute, which is what this checks.
  ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'no real tag in the row carries an event-handler attribute');
  ok(!/[<>]/.test(html.split('class="w-name">')[1].split('</div>')[0].replace(/<span class="w-official">official<\/span>/, '')),
    'the name cell contains not one raw angle bracket');
  ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'), 'the name is present, fully escaped, so the row still reads');
  // the row is built from a template literal — nothing may reach it unescaped
  const rowFn = read('public/js/worlds.js').split('export function entryRowHtml(')[1].split('\n}\n')[0];
  const raw = (rowFn.match(/\$\{[^}]*\}/g) || [])
    .filter((m) => !m.includes('escapeHtml') && !/^\$\{(sub|officialBadge|chips\.join\(''\))\}$/.test(m));
  ok(raw.length === 0, `every interpolation in entryRowHtml is escaped${raw.length ? ` (raw: ${raw.join(' , ')})` : ''}`);
  // and the quoted-attribute position specifically (data-url is read back by the click handler)
  ok(/data-url="\$\{escapeHtml\(entry\.url\)\}"/.test(rowFn), 'data-url — an attribute-breakout position — is escaped');

  // bidi + control characters are stripped on the way IN: they cannot be escaped away, because
  // they are not markup — they REORDER the glyphs around them and can repaint a neighbouring row.
  const bidi = W.clampText(`Friendly\u202EWorld\u0007 \u200B\u2069`, 48);
  ok(!/[\u0000-\u001F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/.test(bidi), `bidi overrides and control chars are stripped (got ${JSON.stringify(bidi)})`);
  ok(bidi === 'FriendlyWorld', 'and the legible text is left intact');
  ok(W.clampText('  Rowan & Co.  ', 48) === 'Rowan & Co.', 'ordinary punctuation and an ampersand are NOT stripped (escaping is the render-time layer)');
  ok(W.clampText(null, 10) === '' && W.clampText(42, 10) === '', 'non-strings clamp to empty');

  // the official badge is markup we emit, so it must be impossible to forge through a name
  const forger = W.sanitizeEntry({ url: 'https://evil.example', name: '<span class="w-official">official</span>' }, { official: false });
  const forged = W.entryRowHtml(forger, null, 24);
  ok(!/class="w-official"/.test(forged), 'a community world cannot paint itself an "official" badge through its NAME');
}

// ===== 7. navigation, the gate, and Play-remembers =====
console.log('\n— join = navigation · the disclosure gate · Play remembers (§S1, §P1) —');
{
  const src = read('public/js/worlds.js');
  ok(!/new WebSocket|ws:\/\/|wss:\/\//.test(src.replace(/^\s*\/\/.*$/gm, '')),
    'worlds.js constructs NO WebSocket and names no ws:// url outside comments — joining is a NAVIGATION (the load-bearing rule)');

  // The gate owns the frame while it is up: probes are still in flight when it opens, and their
  // completion re-renders the list. Without the view flag that render wipes the gate out from
  // under the player mid-decision.
  ok(/panelState\.view = 'gate'/.test(src), 'showDisclosure claims the frame (view = gate)');
  ok(/panelState\.view === 'list'\) renderPanel\(\)/.test(src),
    'and the probe-completion re-render is guarded on view === list, so a slow probe cannot erase the gate');

  const store = fakeStorage();
  const loc = { href: 'https://play.sqwirld.com/' };
  const entry = W.sanitizeEntry({ url: 'http://127.0.0.1:3811/lobby', name: "Rowan's Hollow" }, { official: false });

  ok(W.needsDisclosure(entry, store) === true, 'the FIRST community join needs the disclosure gate');
  ok(W.needsDisclosure(W.sanitizeEntry({ url: 'https://play.sqwirld.com' }, { official: true }), store) === false,
    'an OFFICIAL world does not (it is ours)');
  W.latchCommunityConsent(store);
  ok(W.needsDisclosure(entry, store) === false, 'once accepted, the gate is LATCHED and never asked again on this device');
  ok(store.getItem(W.LS_COMMUNITY_OK) === '1', 'the latch is a real localStorage flag');
  ok(W.communityConsented(fakeStorage()) === false, 'a fresh device has not consented');
  ok(W.communityConsented(fakeStorage({ throws: true })) === false, 'and blocked storage reads as NOT consented (fails closed)');

  const dest = W.joinWorld(entry, { storage: store, locationImpl: loc });
  ok(dest === 'http://127.0.0.1:3811' && loc.href === 'http://127.0.0.1:3811',
    `joining navigates to the world's ORIGIN — path dropped (got ${loc.href})`);
  ok(W.joinWorld({ url: 'javascript:alert(1)' }, { storage: store, locationImpl: loc }) === null && loc.href === 'http://127.0.0.1:3811',
    'a hostile entry navigates NOWHERE and leaves location untouched');

  ok(W.lastWorld(store).url === 'http://127.0.0.1:3811', 'the join remembered the world');
  ok(W.playTarget(store, 'https://play.sqwirld.com').kind === 'navigate', 'so Play on the official origin now goes to that world (§S1)');
  ok(W.playTarget(store, 'http://127.0.0.1:3811').kind === 'local', 'and Play ON that world stays local — no redirect loop');
  ok(W.playTarget(store, 'https://play.sqwirld.com').name === "Rowan's Hollow", 'the button can name the world it will take you to');
  W.forgetWorld(store);
  ok(W.playTarget(store, 'https://play.sqwirld.com').kind === 'local', 'forgetting restores the plain local Play (the escape hatch)');

  // a poisoned / stale memory can never become a navigation
  const poisoned = fakeStorage();
  poisoned.setItem(W.LS_LAST_WORLD, JSON.stringify({ url: 'javascript:alert(1)', name: 'evil' }));
  ok(W.playTarget(poisoned, 'https://play.sqwirld.com').kind === 'local', 'a javascript: url in localStorage is ignored, not navigated to');
  poisoned.setItem(W.LS_LAST_WORLD, 'not json at all');
  ok(W.lastWorld(poisoned) === null && W.playTarget(poisoned, 'https://x.example').kind === 'local', 'junk in localStorage is ignored');
  ok(W.lastWorld(fakeStorage({ throws: true })) === null, 'and storage that THROWS degrades to "nothing remembered" rather than taking the title screen down');
  ok(W.rememberWorld(fakeStorage({ throws: true }), { url: 'https://a.example' }) === false, 'a write to throwing storage reports failure instead of propagating');
}

// ===== 8. THE TOGGLE — off is provably inert =====
console.log('\n— the toggle: off touches no DOM at all —');
{
  ok(typeof document === 'undefined', 'sanity: there is no DOM in this process, so ANY DOM access below would throw');
  ok(W.mountWorlds({ worldsUi: false }) === null, 'mountWorlds({worldsUi:false}) returns null having touched nothing');
  ok(W.mountWorlds(null) === null && W.mountWorlds(undefined) === null, 'a missing config is the off state too');
  ok(W.mountWorlds({}) === null && W.mountWorlds({ worldsUi: 'yes' }) === null && W.mountWorlds({ worldsUi: 1 }) === null,
    'only the literal boolean true turns it on — a truthy string or 1 does not');
  let threw = false;
  try { W.mountWorlds({ worldsUi: true }); } catch { threw = true; }
  ok(threw, 'and with worldsUi:true it DOES reach the DOM (it throws here) — which is what makes the off-path assertions above meaningful');

  // the markup is injected at runtime and lives nowhere in the shipped document
  const html = read('public/index.html');
  ok(!/worlds-btn|id="worlds"|w-join|w-tab/.test(html), 'index.html contains NO worlds markup — every node is created at runtime, behind the toggle');
  const titleSrc = read('public/js/title.js');
  // one call, and it is bootWorlds — the import specifier ('./worlds.js') is not a call site
  const calls = (titleSrc.match(/\bworlds\.(?!js\b)[A-Za-z]+/g) || []);
  ok(calls.length === 1 && calls[0] === 'worlds.bootWorlds',
    `title.js touches the lane in exactly ONE place (bootWorlds) — found ${JSON.stringify(calls)}`);
}

// ===== 9. the served surface: two real servers, toggle off vs on =====
console.log('\n— the served document is byte-identical with the toggle off —');

// Free ports from test/_server.mjs. The lane that stood here started at 4090, which is exactly
// test/abilitydispatch.mjs's documented base, so the "+100 so a parallel smoke run cannot collide"
// comment was true about smoke and wrong about everything else. Hand-partitioned integers do not
// stay partitioned; an OS-assigned port plus the TEST_NONCE check cannot be partitioned wrongly.
const servers = [];
async function startServer(extraEnv) {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-worlds-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  const srv = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...portEnv, DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rec = { port, nonce, dataDir, srv, err: '' };
  srv.stderr.on('data', (d) => { rec.err += d; });
  servers.push(rec);
  return rec;
}
const GET_TIMEOUT_MS = 2000;
const get = (port, p) => new Promise((res) => {
  const rq = http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    // setEncoding, NOT `b += chunk` on raw Buffers. Node splits a response into ~64 KB chunks at
    // arbitrary BYTE offsets, and `Buffer + string` decodes each chunk independently — so a
    // multi-byte character (index.html is full of emoji) that straddles a boundary decodes as two
    // replacement chars, in ONE of the two documents and not the other, purely because they were
    // read on different sockets. That made this byte-identity assertion a coin flip that depended
    // on the file's length: it went red the first time an edit shifted a 🕳️ onto a 64 KB boundary,
    // reporting "208459 vs 208459 bytes" and a difference nobody could see. setEncoding hands the
    // decoder the whole stream, so a straddling character is held until its last byte arrives.
    r.setEncoding('utf8');
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: b }));
  });
  rq.setTimeout(GET_TIMEOUT_MS, () => { rq.destroy(); res({ status: 0, headers: {}, body: '' }); });
  rq.on('error', () => res({ status: 0, headers: {}, body: '' }));
});
// 15s, not the 5s the older suites use: this test boots TWO servers, and a cold boot on a loaded
// machine (bake load + zone generation) genuinely takes ten seconds — a poll that gives up first
// reports "the server did not boot" for what is only a busy laptop.
//
// W12-D: that 15 s is now MEASURED rather than assumed. `for (i < 150)` around a 100 ms sleep is
// 15 s only if every probe returns instantly — the exact assumption this comment was already
// making and the loop was not keeping. Under load each probe and each sleep runs long, so the
// wall clock granted to the boot shrank precisely when the boot was slowest. The probe is bounded
// too (`http.get` has no default timeout, so one wedged socket froze the whole poll).
const READY_TIMEOUT_MS = Number(process.env.WORLDSSCREEN_READY_TIMEOUT_MS || 15000);
// The boot wait is test/_server.mjs's, so the nonce check that tells our child from a squatter
// lives in exactly one place for all twenty server-spawning suites.

try {
  const off = await startServer({});
  const on = await startServer({
    WORLDS_UI: '1',
    WORLDS_DIRECTORY_URL: 'https://directory.example/worlds.json',
    // the injection attempt is deliberate — see the CSP assertions below
    WORLDS_CONNECT_SRC: "https: ; script-src * 'unsafe-inline'",
  });
  ok(await waitReady(off), 'the toggle-OFF server boots');
  ok(await waitReady(on), 'the toggle-ON server boots');

  // --- byte identity of the title screen ---
  const docOff = await get(off.port, '/');
  const docOn = await get(on.port, '/');
  ok(docOff.status === 200 && docOn.status === 200, 'both serve GET / → 200');
  // the ONLY per-response variation in this document is the CSP nonce (a fresh one every time,
  // by design — see test/xss.mjs), so it is normalised away before the comparison.
  const strip = (s) => s.replace(/nonce="[^"]*"/g, 'nonce="N"');
  ok(strip(docOff.body) === strip(docOn.body),
    `the served title screen is BYTE-IDENTICAL with the toggle off and on (${docOff.body.length} vs ${docOn.body.length} bytes)`);
  // …and THIS LANE injects nothing into the document at all. The served HTML does differ from
  // the file on disk, but only by the two injections that were already there: the per-response
  // CSP nonce, and the sibling Stage-1 lane's `<meta name="sqwirld-world">` world stamp. Subtract
  // exactly those two and the file on disk must come back byte-for-byte — so if this lane (or
  // anything else) ever starts stamping the document, this assertion is what notices.
  const unstamp = (s) => strip(s)
    .replace(/\n\s*<meta name="sqwirld-world"[^>]*>/, '') // sibling lane, Stage 1
    .replace(/ nonce="N"/g, '');
  ok(unstamp(docOff.body) === read('public/index.html'),
    'and the off document is the file on disk once the nonce and the sibling lane\'s world meta are subtracted — THIS lane injects nothing');
  ok(!/worlds-btn|id="worlds"|w-join/.test(docOn.body),
    'even with the toggle ON the served HTML carries no worlds markup — the panel is built at runtime, by the client, or not at all');

  // --- the config route ---
  const cfgOff = JSON.parse((await get(off.port, '/worlds/config.json')).body);
  ok(cfgOff.worldsUi === false, 'with WORLDS_UI unset the config says worldsUi:false');
  ok(typeof cfgOff.proto === 'number' && cfgOff.proto > 0, 'the config carries this origin\'s PROTO for the version badges');
  ok(cfgOff.directoryUrl === '', 'and no directory url — the community tab shows its empty state');
  ok(cfgOff.officialUrl === '/worlds/official.json', 'the official list url defaults to the static JSON this repo ships');

  const cfgOnRes = await get(on.port, '/worlds/config.json');
  const cfgOn = JSON.parse(cfgOnRes.body);
  ok(cfgOn.worldsUi === true, 'with WORLDS_UI=1 the config says worldsUi:true');
  ok(cfgOn.directoryUrl === 'https://directory.example/worlds.json', 'the directory url is env-configurable');
  ok((cfgOnRes.headers['cache-control'] || '').includes('no-store'), 'the config is no-store — a redeploy is how the toggle flips');
  ok(!cfgOnRes.headers['access-control-allow-origin'],
    'the config carries NO wildcard ACAO — it says what THIS origin renders, and is nobody else\'s business');

  // --- the shipped official list is real, served, and shaped like the contract ---
  const listRes = await get(off.port, '/worlds/official.json');
  ok(listRes.status === 200, 'GET /worlds/official.json → 200 (a static file, served with no new route)');
  const listJson = JSON.parse(listRes.body);
  const parsedList = W.sanitizeList(listJson, { official: true });
  ok(parsedList.length >= 1, 'it parses into at least one entry through the same sanitizer the panel uses');
  ok(parsedList.every((e) => e.official === true && e.url.startsWith('https://')),
    'every shipped official row is https and stamped official by the list it came from');
  ok(!Object.prototype.hasOwnProperty.call(listJson.worlds[0], 'official'),
    'the file itself does NOT author an `official` field — it could never be trusted if it did');

  // --- CSP: the widening is opt-in, and the env var cannot inject a directive ---
  const cspOff = (docOff.headers['content-security-policy'] || '');
  const cspOn = (docOn.headers['content-security-policy'] || '');
  ok(/connect-src 'self' ws: wss:;/.test(cspOff), `with WORLDS_CONNECT_SRC unset, connect-src is untouched — got "${(cspOff.split(';').find((d) => d.includes('connect-src')) || '').trim()}"`);
  ok(/connect-src 'self' ws: wss: https:;/.test(cspOn),
    `the allow-listed token widens connect-src — got "${(cspOn.split(';').find((d) => d.includes('connect-src')) || '').trim()}"`);
  ok(!/'unsafe-inline'/.test(cspOn.split(';').find((d) => d.trim().startsWith('script-src')) || ''),
    "the `; script-src * 'unsafe-inline'` smuggled into WORLDS_CONNECT_SRC did NOT reach script-src");
  ok((cspOn.match(/script-src/g) || []).length === 1, 'and no second script-src directive was appended');
  ok(!/\r|\n/.test(cspOn), 'no CR/LF survived into the header (no response splitting)');
  ok(cspOff.split(';').length === cspOn.split(';').length, 'the two policies have the same directive count — only connect-src differs');

  for (const s of servers) {
    ok(!/unhandledRejection|TypeError|ReferenceError/.test(s.err), `no server error on :${s.port}${s.err ? ` (saw: ${s.err.slice(0, 160)})` : ''}`);
  }
} finally {
  for (const s of servers) {
    try { s.srv.kill(); } catch { /* gone */ }
    try { fs.rmSync(s.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
}

console.log(failed ? `\nWORLDS SCREEN FAIL (${failed})` : '\nWORLDS SCREEN PASS');
process.exit(failed ? 1 : 0);
