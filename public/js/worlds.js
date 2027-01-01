
import { escapeHtml } from './escape.js';

// ---------------------------------------------------------------------------
// Storage keys + the small, total wrappers around them
// ---------------------------------------------------------------------------

// Per S1: `Play` remembers your last world, so a veteran gets one tap back into their home world
// (official or community) without a new player ever being taxed with a picker.
export const LS_LAST_WORLD = 'sqwirldLastWorld';
// The unmoderated-community disclosure, latched once accepted (community plan §P1).
export const LS_COMMUNITY_OK = 'sqwirldCommunityOk';

// localStorage THROWS in Safari private mode and wherever a policy blocks storage — and this
// module runs on the title screen, so an exception here would take the login form down with it.
// Every read degrades to "nothing remembered", every write to "nothing was remembered".
function readLs(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}
function writeLs(storage, key, value) {
  try { storage.setItem(key, value); return true; } catch { return false; }
}

export function communityConsented(storage) {
  return readLs(storage, LS_COMMUNITY_OK) === '1';
}
export function latchCommunityConsent(storage) {
  return writeLs(storage, LS_COMMUNITY_OK, '1');
}

export function rememberWorld(storage, entry) {
  const url = normalizeWorldUrl(entry && entry.url);
  if (!url) return false;
  return writeLs(storage, LS_LAST_WORLD, JSON.stringify({ url, name: clampText(entry.name, 48) || url }));
}
export function forgetWorld(storage) {
  try { storage.removeItem(LS_LAST_WORLD); return true; } catch { return false; }
}
// Tolerates every shape a hostile or stale localStorage can hold: absent, junk, valid JSON with a
// junk url, a `javascript:` url. Anything that does not normalize to an http(s) ORIGIN is nothing.
export function lastWorld(storage) {
  const raw = readLs(storage, LS_LAST_WORLD);
  if (!raw) return null;
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const url = normalizeWorldUrl(parsed.url);
  if (!url) return null;
  return { url, name: clampText(parsed.name, 48) || url };
}

// What `Play` should do on THIS origin. Local unless a DIFFERENT origin is remembered — coming
// back to the world you were last in is the whole point, and returning to your own origin is
// already what the plain button does.
export function playTarget(storage, currentOrigin) {
  const last = lastWorld(storage);
  if (!last) return { kind: 'local' };
  if (normalizeWorldUrl(currentOrigin) === last.url) return { kind: 'local' };
  return { kind: 'navigate', url: last.url, name: last.name };
}


// A world IS an origin, so a world URL is reduced to exactly that: scheme + host + port, with
// any path, query, hash, username or password DISCARDED. This is not tidiness, it is the trust
// boundary — `https://evil.example/#https://sqwirld.com` and `https://sqwirld.com@evil.example/`
// are both attempts to make a row read as somewhere it will not take you, and both collapse
// here. `javascript:` / `data:` / relative junk return null and the entry is dropped entirely.
export function normalizeWorldUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let u = null;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname) return null;
  return u.origin;
}

// Control characters — including the bidi overrides that let a name paint itself backwards over
// the row beside it — are stripped, then the string is clamped. Markup is NOT stripped here on
// purpose: escapeHtml at the render sink is the layer that neutralizes it, and a world called
// "Rowan & Co." is allowed to keep its ampersand.
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g;
export function clampText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS, '').trim().slice(0, max);
}

// One directory row → one entry we are willing to render, or null.
// `official` comes from the CALLER (which list this row was read from), never from the row.
export function sanitizeEntry(raw, { official = false } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const url = normalizeWorldUrl(raw.url);
  if (!url) return null;
  let host = url;
  try { host = new URL(url).host; } catch { /* url already parsed once; keep the origin */ }
  // `typeof` FIRST: RegExp.test coerces its argument, so `test(undefined)` tests the STRING
  // "undefined" — which matches this pattern happily and hands back the raw undefined. A row with
  // no id would then carry `id: undefined`, and a row with `id: 123` a number where the panel
  // expects a string.
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(raw.id) ? raw.id : host;
  return {
    id,
    url,
    name: clampText(raw.name, 48) || host,
    region: clampText(raw.region, 24),
    official: official === true,
    // community-optional fields (§S2) — all advisory, all rendered as badges
    passworded: raw.passworded === true,
    mature: raw.mature === true,
    worldName: clampText(raw.worldName, 48),
    tags: Array.isArray(raw.tags)
      ? raw.tags.map((t) => clampText(t, 24)).filter(Boolean).slice(0, 6)
      : [],
  };
}

// A whole list. Junk rows are DROPPED, never repaired (the deserializeDungeon precedent), and a
// duplicate origin keeps its first appearance so a directory cannot flood the panel with one host.
export function sanitizeList(json, { official = false } = {}) {
  const rows = Array.isArray(json) ? json : (json && Array.isArray(json.worlds) ? json.worlds : []);
  const seen = new Set();
  const out = [];
  for (const row of rows.slice(0, 200)) {
    const e = sanitizeEntry(row, { official });
    if (!e || seen.has(e.url)) continue;
    seen.add(e.url);
    out.push(e);
  }
  return out;
}

// ---------------------------------------------------------------------------
// S3 — the version policy, which differs by tab ON PURPOSE
// ---------------------------------------------------------------------------

// Official worlds all deploy together, so a PROTO mismatch there is a real skew and the row is
// HARD-FILTERED. Community worlds lag by definition and are still perfectly coherent to join
// (you load THEIR client, which matches THEIR server), so they are BADGED and never filtered.
export function versionBadge(entryProto, clientProto) {
  if (!Number.isFinite(entryProto) || !Number.isFinite(clientProto)) {
    return { state: 'unknown', label: 'version unknown' };
  }
  if (entryProto === clientProto) return { state: 'match', label: `v${entryProto}` };
  return entryProto > clientProto
    ? { state: 'newer', label: `v${entryProto} · newer` }
    : { state: 'older', label: `v${entryProto} · older` };
}

// The hard filter, expressed as a partition so the panel can SAY how many rows it hid rather
// than silently shrinking (a list that quietly loses the world you came for is a support ticket).
//
// UNKNOWN proto is NOT filtered. Until every official origin reports `proto` on /healthz (the
// sibling Stage-1 lane's additive field) unknown is the normal state, and hiding every official
// world because we cannot yet read a version would be a self-inflicted outage. Only a KNOWN
// mismatch hides a row.
export function partitionOfficial(entries, clientProto) {
  const shown = [];
  const hidden = [];
  for (const e of entries) {
    const p = e.probe && e.probe.proto;
    if (Number.isFinite(p) && Number.isFinite(clientProto) && p !== clientProto) hidden.push(e);
    else shown.push(e);
  }
  return { shown, hidden };
}

// ---------------------------------------------------------------------------
// The live probe — <origin>/healthz (§S2)
// ---------------------------------------------------------------------------

// Reads WHATEVER FIELDS EXIST. `proto` and `cap` are the sibling Stage-1 lane's additive
// /healthz fields; against a server that predates them (or any third-party host running an older
// build) they are simply absent, and the row degrades to "version unknown" with population only.
// Nothing here may throw: a probe is best-effort decoration on a row that must render either way.
export function readHealth(json) {
  if (!json || typeof json !== 'object') return null;
  const num = (v) => (Number.isFinite(v) ? v : null);
  const pop = num(json.pop) ?? num(json.players);
  const cap = num(json.cap) ?? num(json.maxPlayers);
  return {
    up: json.ok !== false,
    draining: json.draining === true,
    pop,
    cap,
    proto: num(json.proto),
    // Stage 3/R6: the lock, read from the world itself. `passworded` is in the §S2 contract as a
    // community-OPTIONAL announced field, which means a directory row can claim anything about
    // it — and a player shown "open" who is then refused at the door has been misled by our own
    // UI. So it is probed like `pop` and `proto` are, on the same probe-don't-trust rule (§4.2),
    // and the row below prefers this over whatever the listing said. `undefined` (not `false`)
    // when the world does not report it, so "an older build that has never heard of the field"
    // stays distinguishable from "this world says it is open" and the announced value survives.
    passworded: typeof json.passworded === 'boolean' ? json.passworded : undefined,
    full: Number.isFinite(pop) && Number.isFinite(cap) && cap > 0 && pop >= cap,
  };
}

// Which value wins for the 🔒 chip. The PROBE wins whenever it has an opinion, because only the
// world knows its own door; the announced value is the fallback for a row whose probe was blocked
// (CSP, CORS, offline) or whose server predates the field.
export function isPassworded(entry, probe) {
  if (probe && typeof probe.passworded === 'boolean') return probe.passworded;
  return !!(entry && entry.passworded);
}

export async function probeWorld(url, opts = {}) {
  const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  const timeoutMs = opts.timeoutMs || 4000;
  if (!fetchImpl) return null;
  const origin = normalizeWorldUrl(url);
  if (!origin) return null;
  // A dead or hostile host must not hold a row hostage; AbortController caps the wait, and every
  // failure mode (network, CORS refusal, CSP refusal, non-JSON body) lands in the same catch.
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(`${origin}/healthz`, {
      cache: 'no-store',
      signal: ac ? ac.signal : undefined,
    });
    if (!res || !res.ok) return null;
    return readHealth(await res.json());
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Render — every interpolation escaped, no inline handlers (test/xss.mjs enforces both)
// ---------------------------------------------------------------------------

export function popLabel(probe) {
  if (!probe) return 'unknown';
  if (!probe.up) return 'offline';
  if (probe.draining) return 'updating';
  if (!Number.isFinite(probe.pop)) return 'online';
  return Number.isFinite(probe.cap) ? `${probe.pop}/${probe.cap}` : String(probe.pop);
}

// One row. `data-url` carries the join target and is read back by the delegated click handler,
// which re-normalizes it before navigating — an attribute is a round trip through the DOM and is
// never trusted on the way back, even though we wrote it ourselves.
export function entryRowHtml(entry, probe, clientProto) {
  const badge = versionBadge(probe && probe.proto, clientProto);
  const chips = [];
  if (entry.region) chips.push(`<span class="w-chip">${escapeHtml(entry.region)}</span>`);
  if (isPassworded(entry, probe)) chips.push('<span class="w-chip">🔒 password</span>');
  if (entry.mature) chips.push('<span class="w-chip w-mature">18+</span>');
  for (const t of entry.tags) chips.push(`<span class="w-chip">${escapeHtml(t)}</span>`);
  const sub = entry.worldName && entry.worldName !== entry.name
    ? `<div class="w-sub">${escapeHtml(entry.worldName)}</div>` : '';
  // Hoisted out of the template rather than inlined as a ternary, so the "every interpolation in
  // this row is escaped" scan in test/worldsscreen.mjs has only three exemptions to name — all of
  // them markup WE authored — and any NEW field added to the row is caught by default.
  const officialBadge = entry.official ? '<span class="w-official">official</span>' : '';
  return '<div class="w-row">'
    + '<div class="w-main">'
    + `<div class="w-name">${escapeHtml(entry.name)}${officialBadge}</div>`
    + sub
    + `<div class="w-url">${escapeHtml(entry.url)}</div>`
    + `<div class="w-chips">${chips.join('')}</div>`
    + '</div>'
    + '<div class="w-side">'
    + `<div class="w-pop">${escapeHtml(popLabel(probe))}</div>`
    + `<div class="w-ver w-ver-${escapeHtml(badge.state)}">${escapeHtml(badge.label)}</div>`
    + `<button type="button" class="w-join" data-url="${escapeHtml(entry.url)}">Play here</button>`
    + '</div>'
    + '</div>';
}

export const DISCLOSURE_TEXT = 'Community worlds are run by other players, not by us. '
  + 'They are unmoderated: their rules, their chat, their content. Joining one loads THEIR copy of '
  + 'the game from THEIR web address. Your official sqwirl, its progress and its password stay '
  + 'here and are never sent there. Use a different password on community worlds.';

// ---------------------------------------------------------------------------
// Join — the navigation, and the gate in front of it
// ---------------------------------------------------------------------------

// Remembers the world, then LEAVES. Returns the url it navigated to (or null if it refused), so
// a test can assert the destination without a browser.
export function joinWorld(entry, { storage, locationImpl }) {
  const url = normalizeWorldUrl(entry && entry.url);
  if (!url) return null;
  if (storage) rememberWorld(storage, { url, name: entry.name });
  if (locationImpl) locationImpl.href = url;
  return url;
}

// Official worlds skip the gate (they are ours); community worlds pass it exactly once per
// device, then it is latched.
export function needsDisclosure(entry, storage) {
  if (!entry || entry.official === true) return false;
  return !communityConsented(storage);
}

// ---------------------------------------------------------------------------
// DOM — everything below this line runs only when the toggle is ON
// ---------------------------------------------------------------------------

const PANEL_CSS = `
#worlds-btn{margin:10px auto 0;display:block;padding:9px 18px;border-radius:11px;cursor:pointer;font-size:13.5px;background:rgba(243,231,207,.08);border:1.5px solid rgba(243,231,207,.24);color:var(--ink,#f3e7cf)}
#worlds-btn:hover{border-color:var(--accent,#74af4c);color:var(--accent,#74af4c)}
#worlds-last{margin:6px auto 0;display:block;background:none;border:none;cursor:pointer;font-size:12px;color:var(--ink-mute,#cdb78f);text-decoration:underline}
#worlds{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;background:rgba(8,5,2,.82);backdrop-filter:blur(3px)}
#worlds .w-frame{background:rgba(22,15,8,.96);border:2px solid var(--accent,#74af4c);border-radius:16px;padding:14px;width:min(680px,94vw);max-height:92vh;overflow-y:auto;box-shadow:0 18px 60px rgba(0,0,0,.6);color:var(--ink,#f3e7cf)}
#worlds .w-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}
#worlds .w-head-title{font-weight:bold;letter-spacing:.06em}
#worlds .w-close{margin-left:auto;padding:5px 11px;border-radius:9px;cursor:pointer;background:rgba(194,99,47,.14);border:1.5px solid rgba(194,99,47,.5);color:var(--rust,#c2632f)}
#worlds .w-tabs{display:flex;gap:6px;margin-bottom:10px}
#worlds .w-tab{padding:6px 13px;border-radius:9px;cursor:pointer;font-size:12.5px;background:rgba(243,231,207,.08);border:1.5px solid rgba(243,231,207,.2);color:var(--ink,#f3e7cf)}
#worlds .w-tab.on{background:color-mix(in oklab,var(--accent,#74af4c) 24%,transparent);border-color:var(--accent,#74af4c)}
#worlds .w-list{display:flex;flex-direction:column;gap:8px;min-height:80px}
#worlds .w-row{display:flex;gap:10px;align-items:center;padding:9px 11px;border-radius:11px;background:rgba(243,231,207,.05);border:1.5px solid rgba(243,231,207,.14)}
#worlds .w-main{flex:1;min-width:0}
#worlds .w-name{font-weight:bold;font-size:14px;overflow-wrap:anywhere}
#worlds .w-official{margin-left:7px;font-size:10.5px;font-weight:normal;padding:1px 6px;border-radius:6px;background:color-mix(in oklab,var(--accent,#74af4c) 28%,transparent);color:var(--ink,#f3e7cf)}
#worlds .w-sub{font-size:12px;color:var(--ink-mute,#cdb78f);overflow-wrap:anywhere}
#worlds .w-url{font-size:11.5px;color:var(--ink-mute,#cdb78f);opacity:.75;overflow-wrap:anywhere}
#worlds .w-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
#worlds .w-chip{font-size:10.5px;padding:1px 6px;border-radius:6px;background:rgba(243,231,207,.1);color:var(--ink-mute,#cdb78f)}
#worlds .w-mature{background:rgba(194,99,47,.28);color:var(--ink,#f3e7cf)}
#worlds .w-side{text-align:right;flex:0 0 auto}
#worlds .w-pop{font-size:13px;font-weight:bold}
#worlds .w-ver{font-size:10.5px;color:var(--ink-mute,#cdb78f);margin-bottom:4px}
#worlds .w-ver-older,#worlds .w-ver-newer{color:var(--rust,#c2632f)}
#worlds .w-join{padding:6px 12px;border-radius:9px;cursor:pointer;font-size:12.5px;font-weight:bold;background:color-mix(in oklab,var(--accent,#74af4c) 22%,transparent);border:1.5px solid var(--accent,#74af4c);color:var(--ink,#f3e7cf)}
#worlds .w-empty{padding:18px 10px;text-align:center;font-size:13px;color:var(--ink-mute,#cdb78f);line-height:1.5}
#worlds .w-note{margin-top:9px;font-size:11.5px;color:var(--ink-mute,#cdb78f);line-height:1.45}
#worlds .w-direct{display:flex;gap:6px;margin-top:11px;padding-top:11px;border-top:1.5px solid rgba(243,231,207,.14)}
#worlds .w-direct input{flex:1;min-width:0;padding:7px 10px;border-radius:9px;font-size:13px;background:rgba(0,0,0,.28);border:1.5px solid rgba(243,231,207,.2);color:var(--ink,#f3e7cf)}
#worlds .w-gate{padding:4px 2px}
#worlds .w-gate p{font-size:13px;line-height:1.55;margin:0 0 12px}
#worlds .w-gate-actions{display:flex;gap:8px;justify-content:flex-end}
`;

const el = (id) => document.getElementById(id);

function ensureStyle() {
  if (el('worlds-style')) return;
  const st = document.createElement('style');
  st.id = 'worlds-style';
  st.textContent = PANEL_CSS;
  document.head.appendChild(st);
}

// Fetch a list URL and sanitize it. Every failure — 404, offline, HTML instead of JSON, a
// directory that does not exist yet — is an EMPTY LIST, which the panel renders as a clean empty
// state. HZ-EMPTY-LIST: the official tab must ship even when the community tab has nothing in it.
async function loadList(url, official) {
  if (!url) return [];
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return [];
    return sanitizeList(await res.json(), { official });
  } catch {
    return [];
  }
}

let panelState = null;

function closePanel() {
  const node = el('worlds');
  if (node) node.remove();
  panelState = null;
}

// The disclosure gate, rendered INSIDE the panel frame rather than as a browser confirm(): it has
// to be readable, and it has to be refusable. Accepting latches (per device) and continues to the
// join; cancelling returns to the list and joins nothing.
function showDisclosure(entry, onAccept) {
  const frame = document.querySelector('#worlds .w-frame');
  if (!frame) return;
  frame.innerHTML = '<div class="w-head"><div class="w-head-title">⚠️ COMMUNITY WORLD</div></div>'
    + `<div class="w-gate"><p>${escapeHtml(DISCLOSURE_TEXT)}</p>`
    + `<p>You are about to open <b>${escapeHtml(entry.name)}</b> at <b>${escapeHtml(entry.url)}</b>.</p>`
    + '<div class="w-gate-actions">'
    + '<button type="button" class="w-tab" id="w-gate-no">↩ Not now</button>'
    + '<button type="button" class="w-join" id="w-gate-yes">I understand, continue</button>'
    + '</div></div>';
  // The gate OWNS the frame while it is up. Probes are still in flight when it opens (they run
  // for up to four seconds), and their completion re-renders the list — which would have wiped
  // the gate out from under a player mid-read, or mid-decision. The view flag is what stops it.
  panelState.view = 'gate';
  el('w-gate-no').addEventListener('click', () => { renderPanel(); });
  el('w-gate-yes').addEventListener('click', () => {
    latchCommunityConsent(panelState.storage);
    onAccept();
  });
}

function attemptJoin(entry) {
  if (!entry) return;
  const go = () => joinWorld(entry, { storage: panelState.storage, locationImpl: window.location });
  if (needsDisclosure(entry, panelState.storage)) showDisclosure(entry, go);
  else go();
}

function listHtml(tab) {
  const proto = panelState.proto;
  const entries = tab === 'official' ? panelState.official : panelState.community;
  if (tab === 'official') {
    const { shown, hidden } = partitionOfficial(entries, proto);
    if (!shown.length && !hidden.length) {
      return '<div class="w-empty">No official worlds are listed yet.<br>The one you are on is the only one there is.</div>';
    }
    const rows = shown.map((e) => entryRowHtml(e, panelState.probes.get(e.url) || null, proto)).join('');
    // Say what was hidden and why. A hard filter that hides silently is indistinguishable from a
    // broken list to the player who came looking for that world.
    const note = hidden.length
      ? `<div class="w-note">${hidden.length} official world${hidden.length === 1 ? '' : 's'} hidden: they are running a different game version. They come back when the deploy finishes.</div>`
      : '';
    return rows + note;
  }
  if (!entries.length) {
    return '<div class="w-empty">No community worlds are listed yet.'
      + '<br>Anyone can host one, and when they do, it shows up here.'
      + '<br><br>Know an address already? Paste it below.</div>';
  }
  return entries.map((e) => entryRowHtml(e, panelState.probes.get(e.url) || null, proto)).join('');
}

function renderPanel() {
  const frame = document.querySelector('#worlds .w-frame');
  if (!frame || !panelState) return;
  panelState.view = 'list';
  const tab = panelState.tab;
  frame.innerHTML = '<div class="w-head"><div class="w-head-title">🌍 WORLDS</div>'
    + '<button type="button" class="w-close" id="w-close">✕ Close</button></div>'
    + '<div class="w-tabs">'
    + `<button type="button" class="w-tab${tab === 'official' ? ' on' : ''}" id="w-tab-official">Official</button>`
    + `<button type="button" class="w-tab${tab === 'community' ? ' on' : ''}" id="w-tab-community">Community</button>`
    + '</div>'
    + `<div class="w-list" id="w-list">${listHtml(tab)}</div>`
    + (tab === 'community' ? `<div class="w-note">${escapeHtml(DISCLOSURE_TEXT)}</div>` : '')
    + '<div class="w-direct">'
    + '<input id="w-direct-url" placeholder="https://a-friends-world.example" autocomplete="off" spellcheck="false" />'
    + '<button type="button" class="w-join" id="w-direct-go">Go</button>'
    + '</div>'
    + '<div class="w-note" id="w-direct-err"></div>';
  el('w-close').addEventListener('click', closePanel);
  el('w-tab-official').addEventListener('click', () => { panelState.tab = 'official'; renderPanel(); });
  el('w-tab-community').addEventListener('click', () => { panelState.tab = 'community'; renderPanel(); });
  // Delegated, so a re-render never leaves a listener behind on a detached node.
  el('w-list').addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.w-join') : null;
    if (!btn) return;
    const url = normalizeWorldUrl(btn.getAttribute('data-url'));
    if (!url) return;
    const all = panelState.official.concat(panelState.community);
    attemptJoin(all.find((x) => x.url === url) || null);
  });
  // DIRECT CONNECT — master-independent, always works, and held to the SAME gate. A pasted
  // address is a community world by definition (nobody pastes an official one), so it can never
  // be `official:true` and can never skip the disclosure.
  const goDirect = () => {
    const raw = el('w-direct-url').value;
    const url = normalizeWorldUrl(raw) || normalizeWorldUrl(`https://${(raw || '').trim()}`);
    if (!url) {
      el('w-direct-err').textContent = 'That does not look like a world address. Try https://example.com';
      return;
    }
    el('w-direct-err').textContent = '';
    attemptJoin(sanitizeEntry({ url, name: url }, { official: false }));
  };
  el('w-direct-go').addEventListener('click', goDirect);
  el('w-direct-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') goDirect(); });
}

// Probe every listed world in the background and re-render as answers arrive. Best-effort: a
// blocked or dead probe simply never updates its row.
async function probeAll() {
  const entries = panelState.official.concat(panelState.community);
  await Promise.all(entries.map(async (e) => {
    const p = await probeWorld(e.url);
    if (!panelState) return; // panel closed while we waited
    if (p) {
      panelState.probes.set(e.url, p);
      e.probe = p; // partitionOfficial reads it off the entry
    }
  }));
  // …but never over the top of the disclosure gate (see showDisclosure).
  if (panelState && panelState.view === 'list') renderPanel();
}

export async function openWorldsPanel(config, storage) {
  ensureStyle();
  closePanel();
  const overlay = document.createElement('div');
  overlay.id = 'worlds';
  overlay.innerHTML = '<div class="w-frame"><div class="w-empty">Looking for worlds…</div></div>';
  document.body.appendChild(overlay);
  panelState = {
    tab: 'official', view: 'list', official: [], community: [], probes: new Map(), storage,
    proto: Number.isFinite(config.proto) ? config.proto : null,
  };
  const [official, community] = await Promise.all([
    loadList(config.officialUrl, true),
    loadList(config.directoryUrl, false),
  ]);
  if (!panelState) return; // closed before the lists arrived
  panelState.official = official;
  panelState.community = community;
  renderPanel();
  probeAll();
}

// THE TOGGLE GATE. First line, before any DOM API, so "off" is provably inert.
export function mountWorlds(config, opts = {}) {
  if (!config || config.worldsUi !== true) return null;
  const storage = opts.storage || window.localStorage;
  ensureStyle();

  const anchor = el('creator') || el('title-screen');
  if (!anchor) return null;
  const btn = document.createElement('button');
  btn.id = 'worlds-btn';
  btn.type = 'button';
  btn.textContent = '🌍 Worlds';
  anchor.insertAdjacentElement('afterend', btn);
  btn.addEventListener('click', () => { openWorldsPanel(config, storage); });

  // S1 — `Play` remembers. When the world you were last in is a DIFFERENT origin, the one-tap
  // button takes you back there instead of logging you in here; your credentials belong to that
  // origin anyway. The play button is REPLACED with a clone (which drops title.js's own
  // listener) rather than raced with a second listener — listener order at the event target is
  // registration order, not capture order, so "add ours and stop propagation" would be a coin
  // flip. An always-visible escape hatch clears the memory and reloads into the plain button, so
  // a remembered world that has since died can never strand a player.
  const target = playTarget(storage, window.location.origin);
  if (target.kind === 'navigate') {
    const play = el('play-btn');
    if (play) {
      const fresh = play.cloneNode(true);
      fresh.textContent = `🌰 Enter ${target.name}`;
      play.replaceWith(fresh);
      fresh.addEventListener('click', () => { window.location.href = target.url; });
      const back = document.createElement('button');
      back.id = 'worlds-last';
      back.type = 'button';
      back.textContent = '↩ Play on this world instead';
      fresh.insertAdjacentElement('afterend', back);
      back.addEventListener('click', () => { forgetWorld(storage); window.location.reload(); });
    }
  }
  return btn;
}

// Fetch the config and mount. Returns null when the toggle is off or the config is unreachable
// (an old server, a proxy that swallows the route) — in both cases the title screen is untouched.
export async function bootWorlds(opts = {}) {
  let config = null;
  try {
    const res = await fetch('/worlds/config.json', { cache: 'no-store' });
    if (!res.ok) return null;
    config = await res.json();
  } catch {
    return null;
  }
  // The mount is wrapped too, and not out of superstition: this lane's whole promise is that it
  // cannot affect the login form, and a browser configured to BLOCK ALL STORAGE throws on the
  // `window.localStorage` property access itself — not on getItem, which is what the readLs/
  // writeLs wrappers already survive. A secondary affordance failing to appear is the correct
  // outcome there; an exception escaping into the title screen's boot is not.
  try {
    return mountWorlds(config, opts);
  } catch (err) {
    console.warn('[worlds] the Worlds screen did not mount; the title screen is unaffected', err);
    return null;
  }
}
