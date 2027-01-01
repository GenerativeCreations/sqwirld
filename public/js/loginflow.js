// Pure, DOM-free login-flow decisions — imported by both the browser (title.js)
// and the node test suite (test/loginflow.mjs). Keeps the "a brand-new player must
// NEVER fall into the Load path" rules in one place that can be unit-tested without
// a DOM or a bundler.
//
// The load-vs-create invariant (#24 follow-up): the ONLY signal that a returning
// squirrel exists on this device is `localStorage.squirrelName`, and that key is
// written EXCLUSIVELY after the server confirms a valid character (net.js 'welcome'),
// never optimistically at submit time. So a well-formed saved name means the server
// has vouched for that character at least once — and its absence means "brand-new,
// route to creation".

export const DEFAULT_WORLD_ID = 'world1'; // mirrors server/world.js WORLD_ID_DEFAULT

// The world this document was served by. Falls back to the default when the tag is absent —
// which happens on a plain static host, or on an older server, and in both of those cases there
// is exactly one world and the default is the right answer.
export function readWorldId(doc) {
  const el = doc && doc.querySelector ? doc.querySelector('meta[name="sqwirld-world"]') : null;
  const v = el && typeof el.content === 'string' ? el.content.trim().toLowerCase() : '';
  return /^[a-z0-9_-]{1,32}$/.test(v) ? v : DEFAULT_WORLD_ID;
}

export function worldKey(base, worldId) {
  return `${base}@${worldId || DEFAULT_WORLD_ID}`;
}

// The three device-local identity keys, in one list so a fourth can't be added in one file and
// forgotten in the other two.
export const WORLD_SCOPED_KEYS = ['squirrelName', 'squirrelLook', 'squirrelLooks'];

// One-time lift of the pre-Stage-1 unqualified keys onto the world that wrote them.
//
// Which world DID write them? The one this device has been talking to all along — i.e. whichever
// world this origin serves right now. Every existing player is on exactly one world, so adopting
// the current world id is not a guess, it is the only possible answer. Getting this wrong in the
// other direction is not survivable: an existing player whose `squirrelName` simply vanished is
// greeted with "Create a sqwirl", which is the very experience this whole item exists to prevent.
//
// COPY, don't move. The legacy keys are deliberately left in place: this ships to browsers that
// may still load an older cached bundle (a service worker holding /vendor/, a stale tab, a
// rollback), and a reader that hasn't learned about worlds yet must still find its key. They cost
// three small strings and they are the rollback path.
//
// Idempotent: a qualified key that already exists is never overwritten, so this can run on every
// boot forever without a "have I migrated?" flag to get out of sync.
export function migrateLegacyIdentity(storage, worldId) {
  const moved = [];
  for (const base of WORLD_SCOPED_KEYS) {
    const key = worldKey(base, worldId);
    let legacy = null;
    try {
      if (storage.getItem(key) != null) continue;   // already qualified — leave it alone
      legacy = storage.getItem(base);
    } catch { continue; } // a storage that throws (Safari private mode, blocked cookies) is not fatal
    if (legacy == null) continue;
    try { storage.setItem(key, legacy); moved.push(base); } catch { /* quota/blocked — nothing to do */ }
  }
  return moved;
}

// A saved name only counts as a real, loadable squirrel when it's a well-formed
// name (matches the server's own 2-char floor, see server/index.js join). Blank,
// whitespace-only, or a single stray character are treated as "nothing saved" so a
// junk localStorage value can never open the Load form. Anything non-string (null
// from a missing key) is likewise "none".
export function hasSavedCharacter(savedName) {
  return typeof savedName === 'string' && savedName.trim().length >= 2;
}

// The title screen's boot mode. A player with no confirmed saved character ALWAYS
// lands in 'new' (character creation); only a confirmed returning squirrel defaults
// to 'load'. This is the single chokepoint the regression test pins.
export function chooseBootMode(savedName) {
  return hasSavedCharacter(savedName) ? 'load' : 'new';
}

// ---------------------------------------------------------------------------
// `?door=` — WHICH DOOR OF THE LANDING SITE THE VISITOR CAME THROUGH.
//
// sqwirld.com's hero has two buttons, and they are two different promises:
//
//     "Jump in and play"  →  https://play.sqwirld.com/?door=guest
//     "Make a login"      →  https://play.sqwirld.com/?door=create
//
// Both may also carry `?look=` (looklink.js). Before this, both landed on the same chooser, so a
// visitor who had just clicked a button that said "Jump in and play" was handed a screen asking
// them to choose how to play — the click they had already made, asked again. `door` is the site
// telling the game which promise it made, so the game can keep it.
//
// The vocabulary lives here rather than in looklink.js because this is a FLOW decision (which
// screen boots, and whether a socket opens unasked), not a look. Keeping it beside
// chooseBootMode means the "a brand-new player never falls into Load" invariant and the new
// "a visitor who pressed Jump in and play is playing, not choosing" invariant are pinned by the
// same test, against the same function, and cannot drift into two disagreeing rules.
export const DOOR_GUEST = 'guest';
export const DOOR_CREATE = 'create';
const DOORS = [DOOR_GUEST, DOOR_CREATE];

/**
 * Read `?door=` out of a query string. Pure — hand it `location.search`.
 *
 * Same discipline as lookFromSearch: this value comes off a URL bar, so an unknown value, a
 * missing parameter, an empty one and a non-string are ALL the same outcome (null = "no door"),
 * which is the pre-existing no-parameter path. Never throws; returns one of the two known door
 * names or null, so nothing downstream ever branches on an attacker-chosen string.
 */
export function doorFromSearch(search) {
  let raw = null;
  try {
    raw = new URLSearchParams(search || '').get('door');
  } catch {
    return null; // URLSearchParams is total in practice; a throw here is still not our problem
  }
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return DOORS.includes(v) ? v : null;
}

/**
 * THE ARRIVAL DECISION — the one place that turns "which door" + "what this device has saved"
 * into "which screen boots, and does a guest socket open by itself".
 *
 * Returns `{ mode, guest }`: `mode` is fed straight to title.js's setMode(), and `guest` is the
 * only thing that may ever auto-open a socket.
 *
 *   door=create           → 'new'. Unconditional, and safe unconditionally: the creator does not
 *                           touch the saved squirrel (mode-back returns to the chooser), and
 *                           someone who clicked "Make a login" has asked for exactly this screen
 *                           even if this device already knows a character.
 *
 *   door=guest            → 'select' + guest:true. ALWAYS, saved character or not. The one
 *                           auto-start. 'select' rather than 'new' so that if the join fails,
 *                           net.js hands them back the CHOOSER — the screen with the Just Play
 *                           card on it — rather than a half-filled creator, and so no field is
 *                           focused (a phone keyboard popping up over a connecting screen is its
 *                           own small disaster).
 *
 *                           This USED to branch. A device with a server-confirmed squirrel was
 *                           shown the chooser instead, on the reasoning that auto-minting a
 *                           disposable guest "over" a saved character would throw away the thing
 *                           the player came back for. That reasoning was wrong on its central
 *                           fact: a guest session WRITES NOTHING. net.js drops the `save` verb
 *                           for a guest, the server refuses it too (game.saveNow), and
 *                           `squirrelName` is written only for a NON-guest welcome. The saved
 *                           squirrel is not overwritten, not touched, not at risk — it is
 *                           sitting exactly where it was, one screen away. The guard was
 *                           defending a file against a writer that does not exist, and charging
 *                           an extra screen for it to precisely the people most likely to press
 *                           that button out of habit: the ones who already play. "Jump in and
 *                           play" is a promise about the next five seconds, and the only way to
 *                           keep it is to be in the world in five seconds.
 *
 *                           What is REAL in the old worry is the surprise of arriving as
 *                           "Guest Juniper74" when this device knows your name. That is a
 *                           telling problem, not a routing one, and it is answered in-world
 *                           where it actually arises: the guest badge gains a second line naming
 *                           the saved squirrel and where to load it (title.js, off this same
 *                           savedName). A sentence read while already playing beats a screen
 *                           that stops you from playing.
 *
 *   anything else / none  → chooseBootMode(savedName), byte-for-byte the pre-`door` behaviour.
 *
 * `savedName` stays a parameter and callers still pass it: the no-door path needs it, and it is
 * what keeps this the single expression that turns an arrival into a screen.
 */
export function chooseArrival(door, savedName) {
  if (door === DOOR_CREATE) return { mode: 'new', guest: false };
  if (door === DOOR_GUEST) return { mode: 'select', guest: true };
  return { mode: chooseBootMode(savedName), guest: false };
}

// ---------------------------------------------------------------------------
// ONBOARDING P1 §11.1 — the 3-vs-8 password floor, fixed WHERE IT ACTUALLY DIFFERS.
//
// The bug: the client gated at 3 for BOTH flows while the server's new-account floor is 8
// (persistence.MIN_NEW_PASS, enforced only AFTER the scrypt). So a brand-new player typing a
// 3-7 character password passed the client, opened a socket, burned a scrypt, and got back a
// flat auth failure that reads exactly like "wrong password" — on the single highest-drop-off
// step in the whole funnel (§1a step 3), for a password they had just invented seconds earlier
// and could not possibly have got wrong. On touch a nudge gate hid the warning; scrolling past
// it did not. The old code carried the 8 only in its PROSE, which is precisely how the gate
// stayed at 3 while the message said otherwise.
//
// The fix is per-flow, because the rule is per-flow, and the asymmetry is DELIBERATE (W-A):
//   · NEW  → 8. The floor the server will actually apply, so applying it here turns a
//            post-scrypt "wrong password" into an instant, specific, pre-network message.
//   · LOAD → 3 = server/index.js LOGIN_MIN_PASS, the shared pre-auth floor. It must NOT be 8:
//            grandfathered accounts created before MIN_NEW_PASS existed still hold short
//            passwords (SEC-5), and gating Load at 8 would lock out the very players the higher
//            floor was introduced to protect. Their password is already set — the new-account
//            rule has nothing to say about logging in with it.
//
// DOM-free and here rather than inline in title.js for the same reason chooseBootMode is:
// so test/loginflow.mjs can pin the asymmetry without a browser.
export const LOAD_MIN_PASS = 3; // mirrors server/index.js LOGIN_MIN_PASS (the pre-auth floor)
export const NEW_MIN_PASS = 8;  // mirrors server/persistence.js MIN_NEW_PASS (the new-account floor)

export function passwordFloor(mode) {
  return mode === 'load' ? LOAD_MIN_PASS : NEW_MIN_PASS;
}

// The message for a password too short for its flow, or null when it passes. Returning the
// STRING rather than a boolean keeps the wording beside the rule that produced it, so the number
// in the copy and the number in the gate cannot drift apart again.
export function passwordError(mode, pass) {
  const p = typeof pass === 'string' ? pass : '';
  if (p.length >= passwordFloor(mode)) return null;
  return mode === 'load'
    ? 'Enter your password.'
    : `Pick a password. A new sqwirl needs ${NEW_MIN_PASS} characters or more.`;
}
