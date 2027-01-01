// WP-3 — platform-correct install affordance.
//
//  • Android / Chromium: capture the `beforeinstallprompt` event, stash it, and reveal a custom
//    "Install SQWIRLD" chip that calls prompt() on tap. Hidden the moment the app is installed or
//    already running standalone.
//  • iOS Safari: no such event exists — installation is a manual Share → Add to Home Screen. Show
//    a one-time coached hint (dismissible, remembered in localStorage) ONLY in mobile-Safari that
//    is not already standalone. Never nag.
//  • Already installed (any platform): suppress ALL install UI.
//
// Pure client UI — no network, no PROTO surface. init() is called once from main.js after boot.

// X-4: the mobile install path is no longer a chip — it is a quiet row in the ⚙️ settings
// menu (ui.js renderSettingsTab), driven by installAvailable() / promptInstall() below. The
// captured beforeinstallprompt therefore lives at MODULE scope rather than inside init():
// the chip and the settings row are two doors onto the same single-use event.

const INSTALL_UI_ENABLED = false;

const HINT_DISMISSED_KEY = 'sqwirld.iosInstallHintDismissed';

const el = (id) => document.getElementById(id);

// The stashed beforeinstallprompt. Single-use by spec: once prompt() has been called the
// event is spent, and the browser will fire a fresh one later if the app is still eligible.
let deferredPrompt = null;

// Running as an installed PWA? (Android/desktop use display-mode; iOS uses navigator.standalone.)
function isStandalone() {
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true;
}

// Is this a phone/tablet? Primary pointer coarse — the same signal main.js seeds touch mode from.
// A touchscreen LAPTOP still reports `fine` here (its primary pointer is the trackpad), which is
// what we want: this gates the "mobile" product decision below, not the last input device used.
function isMobileDevice() {
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}

// iOS Safari (not Chrome-on-iOS "CriOS", not an in-app webview, not already standalone).
function isIosSafari() {
  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS 13+ reports as Mac
  if (!iOS) return false;
  const webkit = /WebKit/i.test(ua);
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|Chrome/i.test(ua); // Chrome/Firefox/Edge/Opera on iOS
  return webkit && !otherBrowser;
}

// --- Public API for the ⚙️ settings row (X-4) --------------------------------------------
// Is there a real, drivable install to offer right now? Two ways to answer "no", and both
// must hide the row rather than show a dead one:
//   • already standalone — there is nothing left to install;
//   • no captured prompt — iOS Safari, every iOS in-app browser, and Firefox never fire
//     `beforeinstallprompt` at all, so we have no prompt to drive and the OS route is a
//     manual Share → Add to Home Screen we cannot trigger from script.
// NOTE this leaves iOS with no in-app install path — deliberate, and it is exactly the
// platform the originating bug came from. The labeled panel-Close and the neutral
// theme-color carry the browser-✕ mitigation there; this row is a bonus on Chromium.
export function installAvailable() {
  if (!INSTALL_UI_ENABLED) return false;
  return !isStandalone() && !!deferredPrompt;
}

// Drive the captured prompt. Resolves 'accepted' | 'dismissed' | 'unavailable'. The event is
// cleared BEFORE prompt() so a double-tap can never call prompt() twice on one event (which
// throws and, on some Chromium versions, poisons the install flow for the session).
export async function promptInstall() {
  const evt = deferredPrompt;
  if (!evt) return 'unavailable';
  deferredPrompt = null;
  try {
    evt.prompt();
    const choice = await evt.userChoice;
    return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    return 'unavailable'; // prompt already consumed / not available
  }
}

export function init() {
  const chip = el('install-chip');
  const hint = el('ios-install-hint');
  if (!chip || !hint) return;

  // Already installed → nothing to offer.
  if (isStandalone()) return;

  // Capture beforeinstallprompt on EVERY platform, mobile included. Two reasons it must be
  // captured on mobile even though no chip will ever be shown there:
  //   1. preventDefault() is what suppresses Chrome-on-Android's own mini-infobar. Dropping
  //      our chip without this would just hand the bottom of the screen to the browser's
  //      banner instead, which is the opposite of the ask.
  //   2. X-4's settings row needs the event to exist in order to have anything to prompt.
  // Both still hold with INSTALL_UI_ENABLED off — reason 1 is now the whole point.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();        // stop the default mini-infobar; we drive our own UI
    deferredPrompt = e;
  });

  // Installed during this session (or from the browser menu) → drop the chip and the prompt.
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    chip.classList.remove('show');
    hint.classList.remove('show');
  });

  // The desktop chip's click handler and the iOS coach-mark reveal both used to live here.
  // Both are gone with the affordance: neither element is ever shown now, so a listener on
  // them would be dead code. The markup itself is left in index.html (inert, never given
  // .show) so restoring the affordance is a one-line reveal rather than a re-authoring job.
}
