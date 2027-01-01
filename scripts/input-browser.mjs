
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Launch flags every input-driving browser carries: no sound out of the page, ever.
export const SILENT_ARGS = ['--mute-audio'];

// Any browser inside a macOS .app bundle: Google Chrome, Chrome Canary, Chromium.app, and
// Playwright's own "Google Chrome for Testing.app" all carry the Mac app layer that beeps.
export const isChromeApp = (p) => /\.app(\/|$)/i.test(String(p || ''));

// The newest installed Playwright headless shell, or null.
const SHELL_CACHE = process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright') : path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
export function headlessShell(base = SHELL_CACHE) {
  let dirs = [];
  try { dirs = fs.readdirSync(base).filter((d) => /^chromium_headless_shell-\d+$/.test(d)); } catch { return null; }
  dirs.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    for (const sub of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64', 'chrome-headless-shell-linux64']) {
      const bin = path.join(base, d, sub, 'chrome-headless-shell');
      try { if (fs.statSync(bin).isFile()) return bin; } catch { /* next */ }
    }
    const win = path.join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    try { if (fs.statSync(win).isFile()) return win; } catch { /* next */ }
  }
  return null;
}

// The browser to drive with input. Returns { bin } or { error } (never the Chrome app).
// `env` is injectable for the test; `fallbacks` are non-Mac binaries a caller accepts (CI Linux).
export function resolveInputBrowser({ env = process.env, shell = headlessShell(), fallbacks = [] } = {}) {
  const named = env.CHROME || null;
  if (named) {
    if (isChromeApp(named)) return { error: `refusing to send input through a macOS browser app (${named}): on macOS it beeps through the speakers for every unhandled key. Set CHROME to Playwright's chrome-headless-shell, or unset it.` };
    return { bin: named };
  }
  if (shell) return { bin: shell };
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const fb = fallbacks.find((p) => !isChromeApp(p) && isFile(p));
  if (fb) return { bin: fb };
  return { error: 'no headless shell found: run `npx playwright install chromium-headless-shell`, or set CHROME to a chrome-headless-shell binary' };
}

// For scripts: the binary, or a clear message and exit 2.
export function inputBrowser(opts) {
  const r = resolveInputBrowser(opts);
  if (r.error) { console.error(r.error); process.exit(2); }
  return r.bin;
}
