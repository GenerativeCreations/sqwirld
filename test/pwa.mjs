// WP-1/WP-2/WP-3 PWA checks: the web-app manifest is valid + installable-shaped, the icon set
// exists and is square PNG at the declared sizes, the server serves the manifest with the correct
// application/manifest+json MIME (the iOS gate) and the SW/icons with sane types + cache policy,
// and index.html carries the required install head tags. Boots the REAL server (like smoke.mjs)
// so the MIME table + cache-control are exercised end-to-end, not asserted against a mock.
// Run: node test/pwa.mjs

import { tmpdir as sqwTmpdir } from 'node:os';
import http from 'node:http';
import fs from 'node:fs';
import { startServer, waitReady } from './_server.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// --- PNG dimensions from the IHDR chunk (width/height are big-endian at bytes 16 + 20) ---
function pngSize(file) {
  const b = fs.readFileSync(file);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (b[i] !== sig[i]) return null; // not a PNG
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// ===== 1. manifest is valid JSON + installable-shaped =====
let manifest = null;
try { manifest = JSON.parse(fs.readFileSync(path.join(PUB, 'manifest.webmanifest'), 'utf8')); } catch { /* stays null */ }
ok(manifest !== null, 'manifest.webmanifest exists and is valid JSON');
if (manifest) {
  ok(manifest.name === 'SQWIRLD', 'manifest name is SQWIRLD');
  ok(typeof manifest.short_name === 'string' && manifest.short_name.length <= 12, 'short_name present and <=12 chars');
  ok(manifest.start_url === '/' && manifest.scope === '/', 'start_url + scope are "/"');
  ok(['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display), 'display is an installable mode');
  ok(/^#[0-9a-fA-F]{6}$/.test(manifest.background_color || ''), 'background_color is a hex colour');
  ok(/^#[0-9a-fA-F]{6}$/.test(manifest.theme_color || ''), 'theme_color is a hex colour');
  ok(manifest.background_color === '#160f08' && manifest.theme_color === '#74af4c', 'colours match the game tokens (bg #160f08 / accent #74af4c)');
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const has = (sz) => icons.find((i) => (i.sizes || '').includes(sz));
  ok(has('192x192') && has('512x512'), 'manifest declares both 192 and 512 icons (Chrome install requirement)');
  ok(icons.some((i) => (i.purpose || '').includes('maskable')), 'at least one icon is maskable (Android adaptive)');
  // every declared icon file must actually exist at the declared square size
  for (const i of icons) {
    const rel = (i.src || '').replace(/^\//, '');
    const file = path.join(PUB, rel);
    const size = fs.existsSync(file) ? pngSize(file) : null;
    const declared = parseInt((i.sizes || '0x0').split('x')[0], 10);
    ok(size && size.w === size.h && size.w === declared, `icon ${i.src} exists as a ${declared}×${declared} square PNG`);
  }
}

// ===== 2. apple-touch-icon exists + is a square opaque PNG (iOS home-screen) =====
const apple = pngSize(path.join(PUB, 'icons', 'apple-touch-icon.png'));
ok(apple && apple.w === apple.h && apple.w === 180, 'apple-touch-icon.png is a 180×180 square PNG');

// ===== 3. index.html carries the install head tags =====
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
ok(/<link[^>]+rel=["']manifest["']/.test(html), 'index.html links the manifest');
ok(/<link[^>]+rel=["']apple-touch-icon["']/.test(html), 'index.html links the apple-touch-icon');
// X-4: the meta theme-color deliberately NO LONGER matches the accent. It tints browser chrome
// — including the iOS in-app browser bar that carries the browser's own ✕ — and painting that
// bar in the game's brand colour is what let a player mistake it for the game's own close
// button. It now wears neutral system chrome, one entry per OS appearance. The MANIFEST
// theme_color stays #74af4c (asserted above): that tints the INSTALLED app, where there is no
// browser chrome to confuse it with. The two are allowed to disagree, and now must.
const themeMetas = [...html.matchAll(/<meta[^>]+name=["']theme-color["'][^>]*>/g)].map((m) => m[0]);
ok(themeMetas.length === 2, `index.html declares two appearance-scoped theme-color metas (got ${themeMetas.length})`);
ok(themeMetas.some((m) => /media=["']\(prefers-color-scheme: light\)["']/.test(m) && /content=["']#f2f2f7["']/.test(m)),
  'index.html sets the light-appearance theme-color to neutral #f2f2f7');
ok(themeMetas.some((m) => /media=["']\(prefers-color-scheme: dark\)["']/.test(m) && /content=["']#1c1c1e["']/.test(m)),
  'index.html sets the dark-appearance theme-color to neutral #1c1c1e');
ok(!themeMetas.some((m) => /content=["']#74af4c["']/i.test(m)),
  'no theme-color meta paints browser chrome in the game accent (the browser-✕ confusion)');
ok(/<meta[^>]+name=["']apple-mobile-web-app-capable["'][^>]+content=["']yes["']/.test(html), 'index.html enables apple-mobile-web-app-capable');
ok(/viewport-fit=cover/.test(html), 'viewport meta uses viewport-fit=cover (WP-4B safe-area)');
ok(/property=["']og:image["']/.test(html), 'index.html has an Open Graph image (link unfurl)');

// ===== 3b. X-4: the browser-✕ mitigations are wired =====
// Source-shape assertions in the same spirit as the head-tag checks above — they pin the two
// pieces a future edit could quietly undo: the labelled close affordance and the settings-menu
// install path that replaced the (removed) floating mobile chip. The visual proof is the
// mobile-preset screenshot set in scratchpad/wave115/x4.
const installSrc = fs.readFileSync(path.join(PUB, 'js', 'install.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(PUB, 'js', 'ui.js'), 'utf8');
ok(/<span class="cx-label">Close<\/span>/.test(html),
  'index.html: the panel frame close carries a "Close" label, not a bare glyph');
ok(/<span class="cx-label">Close<\/span>/.test(uiSrc),
  'ui.js: windowHeader() gives every window header the same labelled close');
ok(/\.close-x \.cx-label, #char-close \.cx-label \{ display: none; \}/.test(html),
  'index.html: the label is hidden by default — desktop panels keep the bare ✕ verbatim');
ok(/body\.touch #char-close \{/.test(html) && /body\.touch \.window \.close-x \{/.test(html),
  'index.html: the labelled pill is scoped to body.touch (not a width breakpoint)');
ok(/export function installAvailable\(\)/.test(installSrc) && /export async function promptInstall\(\)/.test(installSrc),
  'install.js exports the settings-row API (installAvailable / promptInstall)');
ok(/!isStandalone\(\) && !!deferredPrompt/.test(installSrc),
  'install.js: install is offered only when NOT standalone and a real prompt was captured');
ok(/deferredPrompt = e;/.test(installSrc) && /e\.preventDefault\(\);/.test(installSrc)
  && installSrc.indexOf('e.preventDefault();') < installSrc.indexOf('deferredPrompt = e;'),
  'install.js still captures AND preventDefaults beforeinstallprompt (suppresses Chrome\'s own infobar)');
ok(/const INSTALL_UI_ENABLED = false;/.test(installSrc),
  'install.js carries the one INSTALL_UI_ENABLED switch, currently off');
ok(!/chip\.classList\.add\('show'\)/.test(installSrc) && !/hint\.classList\.add\('show'\)/.test(installSrc),
  'nothing in install.js reveals the chip or the iOS coach-mark while the affordance is off');
ok(/if \(!INSTALL_UI_ENABLED\) return false;/.test(installSrc),
  'installAvailable() reads the switch, so the settings row disappears with the chip');
ok(/if \(!install\.installAvailable\(\)\) return;/.test(uiSrc),
  'ui.js: the "Add to home screen" row is absent (not disabled) when no install is offerable');
ok(/Add to home screen/.test(uiSrc), 'ui.js: the settings menu carries the Add to home screen row');
// Prose about beforeunload is fine (index.html explains WHY it is absent); a live guard is not.
const unloadGuard = /addEventListener\(\s*['"]beforeunload|onbeforeunload\s*=/;
ok(![html, uiSrc, installSrc].some((s) => unloadGuard.test(s)),
  'no beforeunload guard shipped (unreliable in iOS in-app browsers — deliberately omitted)');

// ===== 4. boot the real server → MIME + cache-control on the wire =====
// A free port from test/_server.mjs. `3970 + random(20)` made a collision merely unlikely rather
// than impossible, and said nothing at all about WHO answered when one happened.
const srvState = await startServer({ dataDir: `${sqwTmpdir()}/sqw-pwa-test-${process.pid}-${Date.now()}`, cwd: ROOT });
const { port, dataDir, srv } = srvState;

const req = (p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: b }));
  }).on('error', () => res({ status: 0, headers: {}, body: '' }));
});

try {
  const up = await waitReady(srvState);
  ok(up, 'server boots + answers /healthz (and the nonce on it proves the server is the one this suite spawned)');

  const m = await req('/manifest.webmanifest');
  ok(m.status === 200, 'GET /manifest.webmanifest → 200');
  ok((m.headers['content-type'] || '').startsWith('application/manifest+json'),
    `manifest serves as application/manifest+json (the iOS gate) — got "${m.headers['content-type']}"`);
  let served = null; try { served = JSON.parse(m.body); } catch { /* null */ }
  ok(served && served.name === 'SQWIRLD', 'served manifest body parses as JSON');
  ok((m.headers['content-type'] || '') !== 'application/octet-stream', 'manifest is NOT served as octet-stream (would break iOS)');

  const icon = await req('/icons/icon-192.png');
  ok(icon.status === 200 && (icon.headers['content-type'] || '') === 'image/png', 'GET /icons/icon-192.png → 200 image/png');

  const sw = await req('/sw.js');
  ok(sw.status === 200, 'GET /sw.js → 200');
  ok((sw.headers['content-type'] || '').includes('javascript'), 'sw.js serves as JavaScript');
  ok((sw.headers['cache-control'] || '').includes('no-cache'), 'sw.js is served no-cache (so a new SW is picked up on deploy)');

  // vendor stays cache-first-friendly (the only thing the SW is allowed to cache)
  const three = await req('/vendor/three/three.module.js');
  ok(three.status === 200 && /max-age=86400/.test(three.headers['cache-control'] || ''), 'vendored three.js keeps its long-lived cache-control');

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(srvState.err), `no server error during PWA asset serving${srvState.err ? ` (saw: ${srvState.err.slice(0, 80)})` : ''}`);
} finally {
  try { srv.kill(); } catch { /* gone */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}

console.log(failed ? `\nPWA FAIL (${failed})` : '\nPWA PASS');
process.exit(failed ? 1 : 0);
