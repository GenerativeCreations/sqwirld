// SEC-XSS — the stored-XSS + CSP hardening regression suite.
//
// Three layers, all locked here:
//   1. RENDER  — public/js/escape.js escapes every HTML metacharacter, and the load-bearing
//                innerHTML sinks actually call it (the proximity interact hint above all: it
//                renders a nearby NPC's / item's name from the animate() loop with NO click).
//   2. INPUT   — server/items-store.js sanitizeName and server/npcs.js cleanText strip markup, so
//                an author can't even STORE `<img src=x onerror=…>` as a custom item / NPC name.
//                (The profanity filter never helped: namefilter.js normalize() keeps a-z only, so
//                that payload normalizes to `imgsrcxonerror` and reads perfectly clean.)
//   3. CSP     — script-src no longer contains 'unsafe-inline' (the token that upgraded a
//                defacement into code execution), index.html's two inline blocks are admitted by a
//                fresh per-response nonce instead, and no inline event handler exists anywhere.
//
// Run: node test/xss.mjs

import { tmpdir as sqwTmpdir } from 'node:os';
import fs from 'node:fs';
import { startServer, waitReady } from './_server.mjs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xss-test-'));

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PAYLOAD = '<img src=x onerror="alert(1)">';

// ===== 1. escapeHtml =====
console.log('\n— escapeHtml —');
const { escapeHtml } = await import('../public/js/escape.js');

ok(escapeHtml(PAYLOAD) === '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;', 'the classic payload comes out fully escaped');
ok(escapeHtml('<script>alert(1)</script>') === '&lt;script&gt;alert(1)&lt;/script&gt;', '<script> tags are neutered');
ok(escapeHtml(`" onmouseover='alert(1)' x="`) === '&quot; onmouseover=&#39;alert(1)&#39; x=&quot;', 'attribute-breakout quotes (both kinds) are escaped');
ok(escapeHtml('a & b') === 'a &amp; b', 'ampersands are escaped (no double-decode into a tag)');
ok(!/[<>]/.test(escapeHtml('<svg/onload=alert(1)>')), 'no raw angle bracket survives');
ok(escapeHtml('Rowan the Baker') === 'Rowan the Baker', 'ordinary text is untouched');
ok(escapeHtml(null) === '' && escapeHtml(undefined) === '', 'null/undefined render as empty, never "undefined"');
ok(escapeHtml(42) === '42', 'non-strings are stringified');
// escaping must be idempotent-safe in the sense that it never re-opens a tag
ok(!/<[a-z]/i.test(escapeHtml(escapeHtml(PAYLOAD))), 'double-escaping still yields no tag');

// ===== 2. the load-bearing client sinks call it =====
console.log('\n— client sinks —');
const uiSrc = read('public/js/ui.js');
const mainSrc = read('public/js/main.js');
const hudSrc = read('public/js/hud.js');
const editorSrc = read('public/js/editor.js');

const sinkOk = (src, needle, msg) => ok(src.includes(needle), msg);
sinkOk(mainSrc, 'hint.innerHTML = onTouch ? `✋ ${escapeHtml(target.label)}`',
  'main.js: the proximity interact hint escapes the NPC/item label (fires with no click)');
sinkOk(uiSrc, '<h3>${escapeHtml(title)}</h3>',
  'ui.js: windowHeader escapes the title (custom NPC name / trade partner / profession)');
sinkOk(uiSrc, '<div class="subtitle">${escapeHtml(subtitle)}</div>', 'ui.js: windowHeader escapes the subtitle');
sinkOk(uiSrc, '${escapeHtml(msg.idle)}', 'ui.js: the custom NPC idle quote is escaped');
sinkOk(uiSrc, '${escapeHtml(itemName(item))}', 'ui.js: the item tooltip escapes the (custom-capable) item name');
sinkOk(uiSrc, "name.textContent = `${itemName(item)}${shopPick.side === 'sell' && q > 1 ? ` x${q}` : ''}`;", 'ui.js: the shop panel sets the (custom-capable) item name as text');
sinkOk(uiSrc, '${escapeHtml(BASES[b].name)}', 'ui.js: the Larder row escapes the material name');
// CRAFT UI: the three craft windows added two sinks that carry AUTHOR-AUTHORED item text.
// A recipe's `name` and a material's name both resolve through BASES, which the item editor
// merges custom/override entries into, so both are the same trust level as the shop row above.
sinkOk(uiSrc, '${escapeHtml(recipe.name)} <span class="cr-lv">', 'ui.js: the craft recipe row escapes the recipe name');
sinkOk(uiSrc, '${have}/${q}</span> ${escapeHtml(matName(m))}', 'ui.js: the craft needs chip escapes the material name');
sinkOk(uiSrc, '${escapeHtml(r.name)}', 'ui.js: the leaderboard escapes the player name');
sinkOk(uiSrc, '${escapeHtml(z.name)}', 'ui.js: the Vista escapes the custom map name');
sinkOk(uiSrc, '${escapeHtml(z.rumor)}', 'ui.js: the Vista escapes the map rumor');
// QUEST HARDENING: renderTracker was the ONE quest sink still interpolating raw — the journal
// (renderQuests), the dialog (renderDialog) and the enemy tooltip (hud.js) all escaped the same
// `name`, and the tracker did not. It also put `quest.id` straight into a QUOTED ATTRIBUTE, which
// is a breakout position rather than merely a content one. Latent while every quest name is
// code-authored; live the day a quest name becomes data (the quest-editor plan, §6).
sinkOk(uiSrc, '<div class="tqn">${escapeHtml(quest.name)}</div>', 'ui.js: the quest TRACKER escapes the quest name');
sinkOk(uiSrc, 'data-id="${escapeHtml(quest.id)}"', 'ui.js: the tracker escapes the quest id into its data- attribute (an attribute-breakout position)');
// …and the whole row, not just those two needles: nothing server-supplied may reach that template
// raw. Scoped to renderTracker's own body so a field added to the row later is caught too.
{
  const body = (uiSrc.split('export function renderTracker()')[1] || '').split('\n}\n')[0];
  const row = (body.match(/^\s*return `<div class="tq.*$/m) || [''])[0];
  ok(row.length > 0, 'the scan below can find the tracker row template (it is meaningless otherwise)');
  const rawInterp = (row.match(/\$\{[^}]*\}/g) || []).filter((m) => !m.includes('escapeHtml') && !/\$\{tracked\}/.test(m));
  ok(rawInterp.length === 0, `every interpolation in the tracker row is escaped${rawInterp.length ? ` (raw: ${rawInterp.join(' , ')})` : ''}`);
}
// P12-1 P2: the offer block is now ONE function shared by the dialog, the SHOP and the BANK
// windows, so it is one sink instead of three — and it grew two author-derived strings. `beats` is
// authored prose straight from the quest store; `locked` is SERVER-COMPOSED from authored quest
// NAMES ("Finish "<name>" first."), which is the sneakier of the two — the store sanitizer strips
// <>" at the boundary, but a sink that stopped escaping is a hole the moment that boundary moves.
// Scoped to the function body so a field added to the row later is caught too.
{
  const body = (uiSrc.split('function appendQuestRows(')[1] || '').split('\n}\n')[0];
  ok(body.length > 0, 'the scan below can find appendQuestRows (it is meaningless otherwise)');
  const allow = /escapeHtml|\$\{counter\}|\$\{turnin\.(n|need)\}|\$\{page \+ 1\}|\$\{pages\.length\}/;
  const raw = (body.match(/\$\{[^}]*\}/g) || []).filter((m) => !allow.test(m));
  ok(raw.length === 0, `every interpolation in the shared offer/turn-in block is escaped${raw.length ? ` (raw: ${raw.join(' , ')})` : ''}`);
  ok(/escapeHtml\(offer\.locked\)/.test(body), 'ui.js: the prerequisite lock sentence is escaped (it carries authored quest names)');
  ok(/escapeHtml\(pages\[page\]\)/.test(body), 'ui.js: each dialog BEAT page is escaped');
}
sinkOk(uiSrc, '${escapeHtml(q.locked)}', 'ui.js: the noticeboard row escapes its lock sentence too');
sinkOk(hudSrc, '<b>${escapeHtml(from)}</b>', 'hud.js: the party invite escapes the inviting player name');
sinkOk(hudSrc, '${escapeHtml(m.name)}', 'hud.js: the party panel escapes member names');
sinkOk(editorSrc, '${escapeHtml(b.name)}', 'editor.js: the item list escapes the custom item name');
sinkOk(editorSrc, '${escapeHtml(stackLabel(it))}', 'editor.js: the stack chip/menu escapes its label');

// every module that reaches for escapeHtml must import it (a missing import is a hard ESM error)
for (const f of ['ui.js', 'main.js', 'hud.js', 'editor.js']) {
  const src = read(`public/js/${f}`);
  if (src.includes('escapeHtml(')) {
    ok(/import\s*\{[^}]*\bescapeHtml\b[^}]*\}\s*from\s*'\.\/escape\.js'/.test(src), `public/js/${f} imports escapeHtml`);
  }
}

// ===== 3. server input boundary =====
console.log('\n— server input boundary —');
const itemsStore = await import('../server/items-store.js');
const { sanitizeName, sanitizeItemDef } = itemsStore._internal;
const { sanitizeCustomNpc } = await import('../server/npcs.js');

const noMarkup = (s) => typeof s === 'string' && !/[<>"]/.test(s);

ok(noMarkup(sanitizeName(PAYLOAD, 'fallback')), 'items-store sanitizeName strips markup characters');
ok(noMarkup(sanitizeName('"><script>alert(1)</script>', 'fallback')), 'items-store sanitizeName strips a quote-breakout payload');
ok(sanitizeName("Rowan's Acorn & Co.", 'fallback') === "Rowan's Acorn & Co.", 'items-store sanitizeName leaves apostrophes/ampersands/normal punctuation alone');
ok(noMarkup(sanitizeItemDef({ slot: 'weapon', name: PAYLOAD, tier: 1, dmg: 5, spd: 1 }, 'custom-1').name),
  'sanitizeItemDef (the real create/update path) stores a markup-free name');

const npc = sanitizeCustomNpc({ name: PAYLOAD, title: '<b>Baker</b>', idle: `hi"><svg onload=alert(1)>`, look: {} });
ok(noMarkup(npc.name), 'npcs cleanText/sanitizeCustomNpc strips markup from a custom NPC name');
ok(noMarkup(npc.title), 'npcs sanitizeCustomNpc strips markup from the title');
ok(noMarkup(npc.idle), 'npcs sanitizeCustomNpc strips markup from the idle line');
const plainNpc = sanitizeCustomNpc({ name: "Rowan", title: "Baker", idle: "Fresh acorn bread, it's warm!", look: {} });
ok(plainNpc.name === 'Rowan' && plainNpc.title === 'Baker' && plainNpc.idle === "Fresh acorn bread, it's warm!",
  'an ordinary NPC (apostrophe included) survives sanitization unchanged');

// LIVING DREY P2 — BARKS. A wider surface than the three fields above: a bark is broadcast to
// EVERY player in the zone, unprompted, with no click, and rendered into a canvas sprite over
// the NPC's head. Same cleanText boundary, same guarantees — pinned here next to its siblings
// so a future field added to sanitizeCustomNpc has an obvious place to be tested.
// (test/barks.mjs carries the rest: the O(cap) proof, the scheduler, the stale-client contract.)
const barkNpc = sanitizeCustomNpc({
  name: 'Rowan',
  barks: [PAYLOAD, `hi"><svg onload=alert(1)>`, '<script>alert(1)</script>', "Rowan's bread & butter"],
});
ok(Array.isArray(barkNpc.barks) && barkNpc.barks.length === 4, 'sanitizeCustomNpc returns a bark array');
ok(barkNpc.barks.every(noMarkup), 'EVERY custom NPC bark is stripped of markup (the classic payload, an attribute breakout, a raw <script>)');
ok(barkNpc.barks.includes("Rowan's bread & butter"), '…while apostrophes and ampersands survive (an &lt; entity decodes to text, never a tag)');
// The array cap is the DoS half of the same boundary: authored data is hostile until clamped,
// and clamped means clamped BEFORE the per-item moderation pass.
ok(sanitizeCustomNpc({ name: 'Rowan', barks: Array.from({ length: 100000 }, () => PAYLOAD) }).barks.length === 8,
  'a 100,000-entry barks array is capped at 8 (and the cap runs before the per-item work — see test/barks.mjs)');
ok(Array.isArray(sanitizeCustomNpc({ name: 'Rowan', barks: 'not an array' }).barks), 'a non-array barks degrades to an empty pool rather than throwing');

// ===== 3b. the level-document load gate: hostile BRICKS =====
// Bricks are the first collision-bearing field to arrive as a new top-level serializer key, so
// they get the same load-time rails tileTypes got after HZ-Grief: capped, range-checked and
// DROPPED (never repaired) inside deserializeDungeon — the ONE gate every document passes
// through, from every door (savezone, /levelrestore, /levelrevert, the boot loader). Nothing
// below may throw: a hostile draft must be neutralised, not turned into a 500.
console.log('\n— level document: hostile bricks —');
{
  const { deserializeDungeon, serializeDungeon } = await import('../shared/levelformat.js');
  const { BRICK_MAX, BRICK_K_MAX } = await import('../shared/bricks.js');
  const { layersAt } = await import('../shared/dungeon.js');

  const W = 8, H = 8;
  const base = () => ({
    format: 4, W, H, spawn: { tx: 1, ty: 1 },
    tiles: Array.from({ length: H }, () => `1,${W - 2},1`), // a walled border, so cell 0 is a WALL
    heights: [], bridges: [], rooms: [], exits: [], pois: {}, props: [],
  });
  const load = (bricks) => { const j = base(); j.bricks = bricks; return deserializeDungeon(j); };
  const survives = (bricks) => { try { return { d: load(bricks) }; } catch (err) { return { err }; } };

  const junk = survives([
    'not-a-brick', '', null, 42, {}, [], ':::', '1:2', '1:2:', '1:2:z0', '1:2:b', '1:2:bxx',
    '-1:0:b0', `${W * H}:0:b0`, '1e9:0:b0', '1:-1:b0', '1:1.5:b0', `1:${BRICK_K_MAX + 1}:b0`,
    '1:1e9:b0', '1:NaN:b0', 'NaN:0:b0', '__proto__:0:b0', '1:0:b99999',
  ]);
  ok(!junk.err, `a document full of malformed brick records loads without throwing${junk.err ? ` (threw: ${junk.err.message})` : ''}`);
  const kept = (junk.d && junk.d.bricks) || [];
  ok(kept.length === 1, `every malformed record is DROPPED, not repaired — only the one legal line survives (kept ${kept.length}: ${JSON.stringify(kept)})`);
  ok(kept.length === 1 && kept[0].m === 99999, 'an unknown material id is kept and degrades through materialHex\'s fallback, exactly as bridgeStyle does');
  ok(!Object.prototype.hasOwnProperty.call(junk.d || {}, 'notAKey'), 'sanity: the loaded document has no smuggled keys');

  // the CAP is a hard ceiling on what the decoder will commit to, checked before it builds
  // 100,000 lines whose first 5,440 are DISTINCT non-overlapping slots, so anything past the
  // cap has to be refused by the cap itself rather than incidentally de-duplicated away.
  const flood = survives(Array.from({ length: 100000 }, (_, n) => `${n % (W * H)}:${(Math.floor(n / (W * H)) % 85) * 2}:b0`));
  ok(!flood.err, 'a 100,000-record brick payload does not throw');
  ok(((flood.d && flood.d.bricks) || []).length === BRICK_MAX, `and is capped at exactly BRICK_MAX (kept ${((flood.d && flood.d.bricks) || []).length}, cap ${BRICK_MAX})`);

  // an all-junk array must leave NO key, so a hostile document cannot make an un-bricked zone
  // start serializing an empty one (the sparse contract every shipped level's bake depends on)
  const allJunk = survives(['garbage', '1:2:z9', '-5:-5:b0']);
  ok(allJunk.d && allJunk.d.bricks === undefined, 'an all-junk bricks array leaves no bricks key at all');
  ok(allJunk.d && serializeDungeon(allJunk.d).bricks === undefined, 'and the zone re-serializes with no bricks key');

  // duplicates and overlaps are resolved deterministically, so two hostile lines can never
  // produce a column the client and the server walk differently
  const dupes = survives(['9:0:b1', '9:0:b4', '9:1:b2']);
  const dl = (dupes.d && dupes.d.bricks) || [];
  ok(dl.length === 1 && dl[0].m === 4, `a duplicate (i,k) is last-wins and an overlapping unit is dropped (got ${JSON.stringify(dl)})`);

  // and the survivors are inert where they are not supported — a hostile brick floating over
  // a wall cell neither collides nor renders (see test/bricks.js for the render half)
  const floating = survives(['0:20:b0']); // cell 0 is the wall border, lattice 20 is mid-air
  ok(floating.d && JSON.stringify(layersAt(floating.d, 0, 0)) === '[]', 'a hostile brick in a wall cell adds no walkable layer');
}

// ===== 4. index.html shape =====
console.log('\n— index.html —');
const html = read('public/index.html');
const inlineScripts = html.match(/<script(?![^>]*\ssrc=)[^>]*>/gi) || [];
ok(inlineScripts.length === 2, `index.html has exactly 2 inline script blocks (importmap + ES5 compat notice) — found ${inlineScripts.length}`);
ok(!/<[a-z][^>]*\son(?:error|click|load|mouseover|focus|submit)\s*=/i.test(html), 'index.html has ZERO inline event handlers (they can never be nonced)');

// ===== 5. the served CSP =====
console.log('\n— CSP on the wire —');
// A free port from test/_server.mjs. NOTE for readers: the TEST_NONCE that harness uses to identify
// its own child has nothing to do with the CSP script nonce this suite is about -- same word, two
// unrelated mechanisms, and neither is a secret.
const srvState = await startServer({ dataDir: `${sqwTmpdir()}/sqw-xss-test-${process.pid}-${Date.now()}`, cwd: ROOT });
const { port, dataDir, srv } = srvState;

const req = (p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: b }));
  }).on('error', () => res({ status: 0, headers: {}, body: '' }));
});

try {
  const up = await waitReady(srvState);
  ok(up, 'server boots + answers /healthz');

  const page = await req('/');
  ok(page.status === 200, 'GET / → 200');
  const cspHeader = page.headers['content-security-policy'] || '';
  const scriptSrc = (cspHeader.split(';').find((d) => d.trim().startsWith('script-src')) || '').trim();
  ok(scriptSrc.length > 0, `the document carries a script-src directive — got "${scriptSrc}"`);
  ok(!/'unsafe-inline'/.test(scriptSrc), `script-src does NOT contain 'unsafe-inline' — got "${scriptSrc}"`);
  ok(!/'unsafe-eval'/.test(scriptSrc), "script-src does NOT contain 'unsafe-eval'");
  ok(/'self'/.test(scriptSrc), "script-src still allows 'self' (module scripts + vendored three.js)");

  const nonceMatch = scriptSrc.match(/'nonce-([A-Za-z0-9+/=]+)'/);
  ok(!!nonceMatch, 'script-src carries a per-response nonce');
  const nonce = nonceMatch ? nonceMatch[1] : '';
  ok(nonce.length >= 16, `the nonce is high-entropy (${nonce.length} base64 chars ≈ 128 bits)`);

  // every inline <script> in the SERVED body must carry exactly this nonce
  const servedInline = page.body.match(/<script(?![^>]*\ssrc=)[^>]*>/gi) || [];
  ok(servedInline.length === 2, `the served document has 2 inline script blocks — found ${servedInline.length}`);
  ok(servedInline.every((t) => t.includes(`nonce="${nonce}"`)),
    'EVERY inline script block in the served HTML carries this response\'s nonce (importmap + compat notice)');
  ok(!/<script(?![^>]*\ssrc=)(?![^>]*nonce=)/i.test(page.body), 'no un-nonced inline script survives in the served HTML');
  // src= module scripts must NOT be rewritten (they're covered by 'self')
  ok(/<script type="module" src="\/js\/main\.js"><\/script>/.test(page.body), 'the src= module script tags are served untouched');

  // a second request must get a DIFFERENT nonce (a fixed nonce is no better than 'unsafe-inline')
  const page2 = await req('/');
  const nonce2 = ((page2.headers['content-security-policy'] || '').match(/'nonce-([A-Za-z0-9+/=]+)'/) || [])[1];
  ok(!!nonce2 && nonce2 !== nonce, 'a second response gets a fresh, different nonce');
  ok(page2.body.includes(`nonce="${nonce2}"`) && !page2.body.includes(`nonce="${nonce}"`),
    'the second response\'s body carries only its own nonce (header and body can never drift apart)');
  ok((page.headers['cache-control'] || '').includes('no-cache'), 'the document stays no-cache, so a nonced body is never re-served stale');

  // non-HTML assets keep the shared (nonce-free, unsafe-inline-free) header
  const js = await req('/js/main.js');
  const jsCsp = js.headers['content-security-policy'] || '';
  ok(js.status === 200, 'GET /js/main.js → 200');
  ok(/script-src 'self';/.test(jsCsp), `assets keep the plain script-src 'self' header — got "${jsCsp}"`);
  ok(!/nonce-/.test(jsCsp), 'assets carry no nonce (nothing to nonce — keeps their caching simple)');

  // style-src is deliberately left permissive (inline styles are everywhere; far lower severity)
  ok(/style-src 'self' 'unsafe-inline'/.test(cspHeader), "style-src still allows 'unsafe-inline' (deliberate — inline styles are pervasive)");
  ok(/img-src 'self' data:/.test(cspHeader), 'img-src still allows self + data: (served item icons + editor previews)');
  ok(/connect-src 'self' ws: wss:/.test(cspHeader), 'connect-src still allows the WebSocket');

  // the whole client bundle must be free of inline handlers too — one would silently die under the
  // new policy (this is exactly why shared/itemicon.js's onerror= became a delegated listener).
  const clientFiles = fs.readdirSync(path.join(ROOT, 'public/js')).filter((f) => f.endsWith('.js'));
  let inlineHandlerFiles = [];
  for (const f of [...clientFiles.map((f) => `public/js/${f}`), 'shared/itemicon.js']) {
    if (/`?<[a-z][^`>]*\son(?:error|click|load|mouseover|focus)\s*=\s*["']/i.test(read(f))) inlineHandlerFiles.push(f);
  }
  ok(inlineHandlerFiles.length === 0, `no client module emits an inline event handler${inlineHandlerFiles.length ? ` (found in ${inlineHandlerFiles.join(', ')})` : ''}`);
  ok(read('public/js/ui.js').includes("document.addEventListener('error'"),
    'ui.js installs the delegated error listener that replaces iconHtml\'s old inline onerror');

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(srvState.err), `no server error while serving${srvState.err ? ` (saw: ${srvState.err.slice(0, 120)})` : ''}`);
} finally {
  try { srv.kill(); } catch { /* gone */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best-effort */ }
}

console.log(failed ? `\nXSS FAIL (${failed})` : '\nXSS PASS');
process.exit(failed ? 1 : 0);
