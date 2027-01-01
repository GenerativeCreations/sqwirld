// WP-4A — Screen Wake Lock (Safari 18.4+ / Chromium). Keeps the phone from dimming/sleeping
// mid-play. Fully feature-detected: a no-op where unsupported (older iOS, desktops without the
// API), so it never throws and never blocks. The OS auto-releases the lock when the tab is
// hidden, so main.js re-acquires on `visibilitychange` while joined + visible.

let sentinel = null;   // the active WakeLockSentinel, or null
let wanted = false;    // whether we currently *want* the lock held (drives re-acquire on visibility)

const supported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;

export async function acquire() {
  wanted = true;
  if (!supported() || sentinel || document.hidden) return; // can't request while hidden — visibilitychange retries
  try {
    sentinel = await navigator.wakeLock.request('screen');
    // If the OS drops it (tab hidden, low battery), forget the sentinel so we can re-acquire.
    sentinel.addEventListener('release', () => { sentinel = null; });
  } catch {
    sentinel = null; // rejected (not visible, permissions) — harmless; we'll retry on next visibility
  }
}

export async function release() {
  wanted = false;
  if (!sentinel) return;
  try { await sentinel.release(); } catch { /* already gone */ }
  sentinel = null;
}

// Called from the visibilitychange handler: when the tab becomes visible again and we still want
// the lock (the OS released it on hide), re-request it.
export function reacquireIfWanted() {
  if (wanted && !document.hidden && !sentinel) acquire();
}
