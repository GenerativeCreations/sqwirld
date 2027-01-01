// WP-4A: the networking layer — WebSocket connect/reconnect, outbound netSend, and
// the inbound handleMessage/handleEvent/handleChat dispatch. This is the biggest
// extraction (per the WP-4A plan) because it calls into every other split-out module:
// entities (spawn/despawn on server events), hud (stat/tip updates), fx (combat/chat
// FX), minimap (recompute the quest locator on quest state changes).
//
// Deviates from the plan's stated import graph in one place, with reason: the plan's
// graph lists net.js importing {state, entities, hud, minimap} but omits fx.js — that
// omission looks like an oversight, not a deliberate exclusion, since handleEvent's
// combat/chat/carving cases (spawnDamageNumber, spawnProjectile, spawnBoomerang,
// spawnAcornSparkle, spawnCarvings, addChat, showSpeechBubble,
// onQuestComplete) are all fx.js exports with no substitute. Importing fx.js here
// doesn't introduce a cycle (fx.js never imports net.js), so it's added.
//
// Needs a handful of things main.js still owns directly (the live THREE `scene`, and
// zone/camera functions not assigned to any split module this WP — loadZone/
// remeshWorld/rebuildMySquirrel stay in main.js since they reach into `worldGroup`/
// `lights`/`scene` main.js owns; openPeriscope/startIntroZoom/startPreview are
// title-screen code not yet extracted at this step, landing in title.js next) —
// injected via init(ctx), the same DI shape every other split module uses.
import { PROTO } from '/shared/proto.js';
import { bossPad } from '/shared/bosssize.js';
import { guestLabel } from '/shared/guestnames.js'; // GUEST PLAY: the 🍃 leaf, now that the name no longer says "Guest"
import { pushSample } from '/shared/interp.js';
import { cue } from './charm.js';
import { climbPullPath } from '/shared/climbpath.js';
import { dropLedge, applyLatch, applyPull, applyRound, applyKick, reconcileClimb } from './climbmove.js'; // fix/climbing: the latch, the pull-up and the reconcile, on the server's own shared climb functions
import { BASES, applyCustomItems } from '/shared/items.js';
import { generateZone, registerBakedLevel, hasBakedLevel, ZONE_DEFS, parseClimbId, parseDepthsId, findLandingSpot, resolveHeight } from '/shared/dungeon.js';
import { rideById } from '/shared/rides.js'; // feat/zip-slide
import { applyCustomMaterials } from '/shared/materials.js';
import { applyCustomAssets } from './props.js';
import { createSquirrel, applyGear, dress, createNameTag, restyleCheeks, disposeActor } from './actors.js';
import { setWeaponThrown } from './grip.js'; // ARM WEAPONS: the boomerang hide shares one visibility setter with the pose stow
import { faceEvent } from './face.js'; // SQWIRL BODY: stamp the moments a face reacts to (hit, pickup, level, aggro) on the sqwirl they happened to
import { reconnectDelay, reloadDelay, MAX_RECONNECT_ATTEMPTS } from './backoff.js'; // DOS-5: jittered backoff + a finite attempt ceiling
import { judgeFooting, slideFrom, newFooting } from './footing.js'; // where you are and on which floor: one rule
import { sfx } from './audio.js';
import { setMusicMoment } from './music.js'; // TRANSITIONS: dying takes the music away, respawning brings it back
import * as ui from './ui.js';
import { pluralNoun } from './plural.js';
import { editor } from './editor.js';
import { store, charState as state, entityY, anchorY, playout } from './state.js';
import * as fx from './fx.js';
import { attackDur, weaponFamily, CLOCK } from './weaponpose.js';
import * as omens from './omens.js'; // the painted mark a heavy blow is about to land on
import * as strike from './strike.js'; // the star, the recoil and the pop of a blow
import * as entities from './entities.js';
import * as hud from './hud.js';
import * as coach from './coach.js';
import * as titlecard from './titlecard.js'; // ACT BREAKS: the card reads the quest sync this file already handles
import * as arrival from './arrival.js'; // FIRST LOAD: the order a brand-new squirrel's HUD arrives in
import * as minimap from './minimap.js';
import * as wakelock from './wakelock.js';
import * as topsqwirl from './topsqwirl.js'; // TOP SQWIRL: owns the holder's name and the handoff ceremony
import * as levelup from './levelup.js'; // LEVEL UP: the celebration on the sqwirl that levelled ('lvl' below)
import { readWorldId, worldKey, migrateLegacyIdentity } from './loginflow.js'; // Stage 1: world-qualified saved identity
import { readCachedWorldPass, writeCachedWorldPass, clearCachedWorldPass, showWorldPassPrompt, normalizeWorldPass } from './worldpass.js'; // Stage 3/R6: the world password

const el = (id) => document.getElementById(id);


// The world this document was served by, read from the <meta name="sqwirld-world"> tag that
// server/index.js stamps into the HTML. Exported because title.js keys the saved identity on it
// too, and a second independent read is a second thing that can drift.
export const WORLD_ID = readWorldId(document);

// Lift any pre-Stage-1 unqualified identity keys onto this world, once, before anything reads
// them. net.js initializes before title.js (which imports it), so by the time the title screen
// asks "Load or Create?" an existing player's qualified keys are already populated.
try { migrateLegacyIdentity(localStorage, WORLD_ID); } catch { /* storage blocked — nothing to migrate into */ }

// `squirrelName` → `squirrelName@world1`. The one place a device-local identity key is built.
export const idKey = (base) => worldKey(base, WORLD_ID);

// THE socket target. Today it is always this origin — a SQWIRLD server is a complete origin, it
// serves the client that talks to it — which is both correct and the reason the PROTO self-heal
// reload works at all (same-origin navigation, fresh code). Stage 2's picker replaces the body
// of this function, and only this function.
export function worldSocketUrl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}`;
}

// DOS-2d: ALWAYS write the connection status line.
//
// The old fallback was `el('conn-status').textContent = el('conn-status').textContent || '…'`,
// which reads as "don't clobber a more specific message" but short-circuits against the
// 'Connecting...' title.js writes on every Play press. So a first-time visitor whose connection
// was refused (server full, load shed, anything without its own branch) sat staring at a dead
// title screen that still said "Connecting…", with no error and no idea what to do — the exact
// experience a newsletter reader would have had on launch day.
function setConnStatus(text) {
  el('conn-status').textContent = text;
  // ONBOARDING P1 §11.2: every path that hands the player back a usable title screen writes a
  // status line first — which is what makes this the one chokepoint worth hooking. title.js
  // disables #play-btn for the duration of a join attempt; re-enabling it here brings the button
  // back for free on a joinfail, a kick, a 4029 shed, a stand-down and a plain connection error,
  // instead of six separate re-enables that a seventh path could forget to add.
  const play = el('play-btn');
  if (play) play.disabled = false;
}

const GUEST_CHIP_KEY = 'sqwGuestChip';
function guestCollapsed() {
  try { return sessionStorage.getItem(GUEST_CHIP_KEY) === '1'; } catch { return false; }
}
// Called by the card's ✕ and by its Save button (main.js wires both). Save collapses too because
// the player has answered the question either way: the claim window is open in front of them, and
// coming back to a card that still shouts at them would be the third time of asking.
export function collapseGuestBadge() {
  try { sessionStorage.setItem(GUEST_CHIP_KEY, '1'); } catch { /* storage blocked — stays open */ }
  setGuestBadge(isGuest);
}
function setGuestBadge(on) {
  const collapsed = on && guestCollapsed();
  const b = el('guest-badge');
  if (b) b.style.display = on && !collapsed ? 'block' : 'none';
  const chip = el('guest-chip');
  if (chip) chip.classList.toggle('show', collapsed);
  // The chip's vertical slot is MEASURED off the top-right stack (minimap.js's layoutTopRight) and
  // the card's, in compact, off the left column (hud.js's layoutTouchLeft). Neither re-runs for a
  // click, and this is a click. One synthetic resize re-derives every measured pass at once, which
  // is the same lever scripts/hud-overlap-sweep.js pulls for the same reason; it costs one layout
  // pass on a button press and cannot go stale the day a sixth pass is added.
  if (typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new Event('resize'));
}

let ctx = null; // { scene, loadZone, remeshWorld, rebuildMySquirrel, openPeriscope, startIntroZoom, startPreview }

export function init(context) {
  ctx = context;
}

// Mirrors server/game.js's melee constants (not exported cross-runtime, so kept in
// sync by hand) — same duplication precedent as main.js's own ATTACK_RANGE/
// ATTACK_ARC_DOT. Only needed here for OTHER players' jump-event playback; the local
// player's own jump physics (main.js's animate loop) has its own copy.
import { FLIP_V, flipVy, HOLD_V } from '/shared/locomotion.js';
const JUMP_V = 5.4;
const GRAVITY = 13; // LEAP: mirrors main.js GRAVITY — only used to pace a remote leap's pose clock (2·v/g), never to move anyone

let ws = null;

// GUEST PLAY: true for the length of a guest session, set from `welcome.guest` and cleared on
// every fresh connect. Read by the Save drop below and by the HUD badge.
let isGuest = false;
export const playingAsGuest = () => isGuest;

// Somebody with one line to say (`Pip: “…”`, server/game.js) says it over their own head, not in a notice at the bottom.
function saidAloud(text) {
  const m = /^([^:]{1,30}): \u201c([^]*)\u201d$/.exec(text); if (!m || !store.me) return false;
  let who = null, best = 7;
  for (const [id, n] of store.npcs) { const g = n.entity.group.position, d = Math.hypot(g.x - store.me.x, g.z - store.me.z); if (n.data.name === m[1] && d < best) { best = d; who = id; } }
  if (who === null) return false;
  fx.showSpeechBubble(who, m[2]);
  return true;
}
export function netSend(obj) {
  if (obj && obj.t === 'useitem') cue(store.me && store.me.entity, 'nibble');   // something eaten
  // GUEST PLAY: the Save verb is dropped here rather than at each of its callers. The ⚙ menu's
  // Save item (main.js `account.save`) lives in another module's surface, and the honest place to
  // express "a guest has nothing to save" for EVERY present and future caller is the one function
  // they all funnel through. The server refuses it too (game.saveNow) — that is the load-bearing
  // half; this one just stops the client asking a question it already knows the answer to.
  if (isGuest && obj && obj.t === 'save') return;
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

// ---------------------------------------------------------------------------
// SAVE THIS SQWIRL — the client half of the claim
// ---------------------------------------------------------------------------
//
// {t:'claim', name?, pass} out; {t:'claimed', ok, name|reason} back (server/index.js handleClaim
// documents both, and why neither needs a PROTO bump). Deliberately its own function rather than
// a netSend call in ui.js, for the same reason startConnection exists: the password is a
// credential, and a credential belongs on the one module that already owns the socket and the
// stashed creds. It is handed straight to the wire and kept nowhere — no `creds` stash, no log.
//
// `name` is OMITTED entirely when the player did not change it (ui.js passes null), which is what
// makes "unchanged" mean the same thing on both sides: the server reads its own record's name
// rather than trusting a round trip of the string it minted.
// Held ONLY between the send and its answer, so a success can arm transparent reconnect with the
// credential the player just chose (see the 'claimed' case). Cleared on every reply, ok or not,
// and never written to storage or a log.
let pendingClaimPass = '';

export function sendClaim(name, pass) {
  const frame = { t: 'claim', pass: String(pass || '') };
  if (name) frame.name = String(name);
  pendingClaimPass = frame.pass;
  netSend(frame);
}

// ── THE GENTLE PROMPT ───────────────────────────────────────────────────────────────────────
// Two moments, one line, at most twice a session, and never a modal.
//
// WHICH MOMENTS, and why these: the ask is for the moment a guest has something worth keeping.
// Level 5 is the first one the game itself marks (it is the Warden's level, and the point the
// tutorial's ten beats are long behind you); a boss going down is the other. Anything more often
// than that is nagging, and nagging a player who deliberately chose "just jump in" is the fastest
// way to make them close the tab.
//
// A TOAST, never a dialog. A modal in the middle of a fight is a punishment for playing well,
// which is the opposite of what a nudge at a high point is for. The toast says where the button
// is; the button is on the badge they can already see, and in the menu.
//
// Each trigger fires once, and the two together are capped at two — the cap is stated separately
// from the latches so a third trigger added later cannot quietly raise it.
const claimNudged = { level: false, boss: false };
let claimNudgeCount = 0;
function nudgeClaim(which) {
  if (!isGuest || claimNudged[which] || claimNudgeCount >= 2) return;
  claimNudged[which] = true;
  claimNudgeCount++;
  ui.toast('Like this sqwirl? Save it from the menu.');
}
function resetClaimNudges() {
  claimNudged.level = false;
  claimNudged.boss = false;
  claimNudgeCount = 0;
}

// Self-heal: if a snapshot ever references a player/enemy we never spawned
// (its 'pj'/'e+'/'e~' event was dropped under backpressure), ask the server for
// a fresh roster. Throttled so a persistent desync can't spam the server.
let lastResyncAt = 0;
export function requestResync() {
  const now = performance.now();
  // First request fires instantly (lastResyncAt=0); retries are throttled so a
  // persistent desync can't spam the server, but kept short so a resync response
  // that itself got dropped under backpressure heals on the next snapshot.
  if (now - lastResyncAt < 700) return;
  lastResyncAt = now;
  netSend({ t: 'resync' });
}

// Credentials are kept in memory after a successful join so we can transparently
// reconnect with exponential backoff instead of demanding a refresh.
let creds = null;
// Is a join under way (or being retried)? The front page's world (titlevista.js) keeps out of its road.
export function isConnecting() { return !!creds; }
let reconnectAttempt = 0;
let reconnectTimer = 0;
let lastErrResync = 0; // C4: throttle resync-on-handler-error
let authFailed = false;

let worldPass = '';
let worldPassTried = false;
try { worldPass = readCachedWorldPass(sessionStorage, WORLD_ID); } catch { worldPass = ''; }

// The join payload's world-password field, omitted entirely when we have nothing to send. An
// absent key and an empty string are equivalent to the server (worldpass.js normalizes both to
// ''), so this is purely about not putting a meaningless `wp:""` on every join to every OPEN
// world in existence — which is every world today.
function withWorldPass(payload) {
  return worldPass ? { ...payload, wp: worldPass } : payload;
}

// W9 (smooth deploys, Tier 1): true from the moment the server signals a redeploy — either the
// {t:'ev',k:'serverdown'} notice or the 4100 "server updating" close code — until the next
// successful welcome. While set, the reconnect loop shows the friendly "updating" banner + copy
// (not the alarming "connection lost") and retries a touch faster so we rejoin promptly once the
// fresh deploy is up (Railway is typically down ~30-90s). Cleared in the 'welcome' handler.
let deploying = false;
function showUpdatingBanner() {
  let b = document.getElementById('updating-banner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'updating-banner';
    // Same top-center pill family as the seal / boss-respawn banners, in a calm acorn-green (not the
    // combat red) so a routine deploy never reads as an emergency.
    b.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:70;padding:7px 20px;border-radius:999px;font-family:var(--font-display,sans-serif);letter-spacing:1px;font-size:15px;color:#f3e7cf;background:rgba(60,92,48,0.92);border:1px solid rgba(243,231,207,0.35);box-shadow:0 2px 14px rgba(0,0,0,0.55);pointer-events:none;';
    document.body.appendChild(b);
  }
  b.textContent = '🌰 SQWIRLD is updating, reconnecting…';
  b.style.display = 'block';
}
function hideUpdatingBanner() {
  deploying = false;
  const b = document.getElementById('updating-banner');
  if (b) b.style.display = 'none';
}

let skipTutorial = false;
export function setSkipTutorial(v) { skipTutorial = !!v; }

// Public entry point for the title screen's Play button (main.js's startGame, moving
// to title.js next): stash creds for auto-reconnect, reset the backoff counter, and
// open the socket — the three lines startGame() used to do inline against this
// module's own private `creds`/`reconnectAttempt`.
export function startConnection(c) {
  creds = c;
  reconnectAttempt = 0;
  // GUEST PLAY: cleared on every fresh attempt and re-latched only by the server's `welcome`.
  // `c.guest` is what we are ASKING for; isGuest is what we were GRANTED, and until the welcome
  // lands those are different claims — a world that refuses the guest join must not leave a
  // half-set flag behind that suppresses the next real session's Save.
  isGuest = false;
  setGuestBadge(false);
  resetClaimNudges(); // SAVE THIS SQWIRL: "twice per session" means per SESSION, not per page load
  connect(c);
}

// WP-7: redeem an owner-issued passphrase reset over a SEPARATE pre-auth socket (reset is
// pre-auth, exactly like join). It never joins and never stashes creds, so it can't auto-reconnect
// — a single round trip that reports back through onOk/onFail and then closes. HZ-A (the client-side
// mirror of the server's "never log a secret" rule): never console.log the code or the new
// passphrase here, at any point — not even in a debugging path.
export function startReset({ name, code, newPass }, { onOk, onFail } = {}) {
  // HZ-TWO-SOCKETS: the SAME target as connect(). A reset code is minted by one world's owner and
  // consumed by that world's store, so this socket must land on whichever world the player is
  // actually looking at — never on the origin by accident.
  const rws = new WebSocket(worldSocketUrl());
  let settled = false;
  const finish = (fn, arg) => { if (settled) return; settled = true; try { rws.close(); } catch { /* already closing */ } if (fn) fn(arg); };
  // R6: reset is the other pre-auth surface and a private world gates it too, so it carries the
  // same `wp`. There is no prompt/retry here on purpose — reset is a single round trip with its
  // own error copy, and a player who has not yet entered the world password has not yet been
  // asked for one; the resetfail text tells them what happened.
  rws.onopen = () => rws.send(JSON.stringify(withWorldPass({ t: 'resetpass', name, code, newPass })));
  rws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'resetok') finish(onOk);
    else if (m.t === 'resetfail') finish(onFail, m.reason || 'Reset failed. Try again.');
  };
  rws.onerror = () => finish(onFail, 'Couldn’t reach SQWIRLD. Check your connection and try again.');
  // The socket closed before a resetok/resetfail arrived, so we genuinely do NOT know whether the
  // reset landed — the drop could have happened after the server consumed the code. Deliberately
  // claims neither outcome, and warns that the code may already be spent (it is single-use).
  rws.onclose = () => finish(onFail, 'The connection dropped before the reset finished. Try again. You may need a fresh code from the owner.');
}

export function connect(c) {
  ws = new WebSocket(worldSocketUrl()); // HZ-TWO-SOCKETS: one target, shared with startReset()
  // ONBOARDING P1 §11.2 — THE STALE-SOCKET GUARD, and the actual kill for the 4001 cascade.
  //
  // `sock` is THIS attempt's socket, captured before any handler can run. Every handler below
  // bails if the module's live `ws` is no longer this one, i.e. if a newer connect() has already
  // superseded it. That single condition is what makes the double-tap harmless rather than
  // merely unlikely: a double-tap opens socket A then socket B, the server treats B's join as a
  // duplicate login and closes A with 4001, and A's onclose then re-showed the title screen and
  // hid the HUD — tearing down the UI of session B, which had just JOINED SUCCESSFULLY. The
  // player was bounced out milliseconds after getting in, with a message blaming another tab.
  //
  // A superseded socket has no claim on the UI: whatever replaced it owns the screen now, and its
  // own handlers will report whatever happens to it. So "not the current socket ⇒ stay silent"
  // is both the fix and the correct rule in general — it also covers a reconnect racing a manual
  // Play press, which had the same shape and the same ending.
  const sock = ws;
  const superseded = () => ws !== sock;
  // GUEST PLAY (WIRE): a guest join is `{t:'join', guest:true, look}` — the same message type,
  // one added boolean, and NO name or pass field at all (rather than empty strings, which a server
  // that has never heard of `guest` would try to authenticate and refuse with a name error). An
  // old server ignores `guest`, sees a nameless join and answers 'Pick a name (2-16 characters)' —
  // a clean, honest degrade rather than a hang. `wp` still rides it: a locked world gates guests.
  // The credential half — the ONLY thing guest play changes about this message. It is SPREAD into
  // the payload literal below rather than replacing it, deliberately: test/worldpass.mjs proves
  // that both pre-auth sockets carry `wp` by counting the two wrapped payload literals in this
  // file, and hoisting this one into a variable would have quietly reduced that count to one —
  // turning a real contract check ("a locked world must still be reachable by a password reset")
  // into a test that passes because it no longer finds anything to look at. Keep the literal.
  const cred = c.guest ? { guest: true } : { name: c.name, pass: c.pass };
  // SKIP THE TUTORIAL: an additive optional field, present only when the create screen's box was
  // ticked (setSkipTutorial). It rides `cred`, so the two lines test/guest.mjs pins (the cred
  // line above and the wrapped literal below) stay exactly as they were.
  if (skipTutorial) cred.skipTut = 1;
  ws.onopen = () => { if (!superseded()) sock.send(JSON.stringify(withWorldPass({ t: 'join', ...cred, look: c.look }))); }; // R6: `wp` rides every join, reconnects included
  ws.onclose = (ev) => {
    if (superseded()) return; // a newer attempt owns the UI — this close is nobody's business
    const wasJoined = store.joined;
    store.joined = false;
    wakelock.release(); // WP-4A: drop the screen lock the moment we're no longer in-world
    // Booted because the same squirrel logged in elsewhere — DON'T reconnect, or we'd
    // boot that session back and ping-pong forever (the "disconnects every 3s" loop).
    if (ev && ev.code === 4001) {
      creds = null;
      // Says what to do as well as what happened: a fresh join DOES boot the other session
      // (server/index.js closes the previous socket 4001 on a duplicate join), so "take it back"
      // is literally what pressing Play again does.
      setConnStatus('This sqwirl was opened somewhere else. Close the other tab, then press Play to take it back.');
      fx.addChat('', '⚠️ This sqwirl logged in somewhere else. This session was dropped.', true);
      el('title-screen').style.display = 'flex';
      el('hud').style.display = 'none';
      ctx.startPreview();
      return;
    }
    // DOS-2d (4029): the server is refusing connections — the world is full, the per-address
    // connection cap is hit, or it is shedding unauthenticated sockets to keep room for players.
    // Pre-fix there was NO case for 4029 at all: a first-time visitor fell through to the generic
    // handler (which the `textContent ||` short-circuit then silenced entirely) and a previously
    // joined client retried a load-shedding refusal forever. Never auto-retry a shed from a
    // never-joined client — hammering a server that just told us it is full is exactly wrong.
    // A previously-joined client gets the ordinary (now finite, now jittered) backoff, because
    // for them 4029 is a transient capacity blip during a reconnect race, not a locked door.
    if (ev && ev.code === 4029) {
      if (creds && wasJoined) { scheduleReconnect(); return; }
      // One string has to cover all four 4029 reasons the server sends ('server full', 'server
      // busy', 'too many connections', 'join abuse'). "The world is full" was a FALSE statement for
      // the per-address connection cap — the commonest one a real player trips, by leaving SQWIRLD
      // open in several tabs. "No room" is true for every branch, and closing spare tabs is the one
      // action that actually helps in the case the player can control.
      standDown('No room right now. Close any other SQWIRLD tabs, wait a minute, then press Play. 🐿️');
      return;
    }
    // DOS-2a (4008 + 'join timeout'): this socket sat unauthenticated past the join deadline and
    // the server reclaimed it. Distinct from the moderator kick that shares the code — matched on
    // the close REASON so the copy is right — and never a reason to reconnect on our own: the
    // player is looking at the title screen and simply needs to press Play.
    if (ev && ev.code === 4008 && /join timeout/i.test(ev.reason || '')) {
      // JOIN_DEADLINE_MS is 20s: the page sat on the title screen without joining and the server
      // reclaimed the socket. Nothing is wrong and nothing was lost — say so.
      standDown('That took a while, so the connection was let go. Press Play whenever you’re ready. 🐿️');
      return;
    }
    // Removed by a moderator (/kick or /ban → 4008) or a banned IP / forbidden origin (4003):
    // stand down exactly like a replaced session — no auto-reconnect, no resume — so a kick
    // isn't a 2-second inconvenience and a banned player's client doesn't reconnect-loop.
    if (ev && (ev.code === 4008 || ev.code === 4003)) {
      creds = null;
      const forbidden = ev.code === 4003;
      // Both stay flat and offer no next step on purpose — there is no self-serve way back in from
      // a ban or a forbidden origin, and inventing an appeals route would be a false promise.
      const note = forbidden ? 'You’re not allowed on this world.' : 'You were removed by a moderator.';
      setConnStatus(note);
      fx.addChat('', `⚠️ ${note}`, true);
      el('title-screen').style.display = 'flex';
      el('hud').style.display = 'none';
      ctx.startPreview();
      return;
    }
    // WP-7 (4010): this character's passphrase was just reset (an owner-issued reset the player
    // redeemed elsewhere). Stand down without reconnecting — same shape as a kick — but with a
    // reset-specific, non-alarming message pointing them at their new passphrase.
    if (ev && ev.code === 4010) {
      creds = null;
      const note = 'Your password was reset. Log in with your new one.';
      setConnStatus(note);
      fx.addChat('', `⚠️ ${note}`, true);
      el('title-screen').style.display = 'flex';
      el('hud').style.display = 'none';
      ctx.startPreview();
      return;
    }
    if (authFailed) {
      authFailed = false;
      el('title-screen').style.display = 'flex';
      el('hud').style.display = 'none';
      ctx.startPreview();
      return;
    }
    // GUEST PLAY: a guest session NEVER auto-reconnects, and this branch has to sit above every
    // reconnect path below (4100 included) because it is not an "is it worth retrying" judgement —
    // it is a correctness one. There is no credential to reconnect WITH: a retry would mint a
    // brand-new guest with a different name and an empty level-1 character, and silently swapping
    // somebody's sqwirl for a stranger's mid-session is a far worse outcome than saying what
    // happened. So: stand down, and say the true thing the flow promised up front.
    if (isGuest) {
      isGuest = false;
      creds = null;
      reconnectAttempt = 0;
      const note = 'Your guest sqwirl is gone. Guests aren’t saved. Press Play to jump in again, or make a sqwirl to keep one.';
      setConnStatus(note);
      if (wasJoined) fx.addChat('', `🍃 ${note}`, true);
      setGuestBadge(false);
      el('title-screen').style.display = 'flex';
      el('hud').style.display = 'none';
      ctx.startPreview();
      return;
    }
    // W9 (4100): the server is redeploying (Railway SIGTERM → graceful drain). Show the friendly,
    // non-alarming updating banner and auto-reconnect with the existing backoff — the fresh deploy
    // is back in ~30-90s and the PROTO handshake self-heals any bundle change on the next welcome.
    // (The server also sends {t:'ev',k:'serverdown'} first, which sets `deploying` early; falling
    // through here covers the case that notice was missed and only the 4100 close arrived.)
    if (ev && ev.code === 4100 && creds) {
      deploying = true;
      showUpdatingBanner();
      scheduleReconnect();
      return;
    }
    if (creds && (wasJoined || reconnectAttempt > 0)) {
      scheduleReconnect();
      return;
    }
    // DOS-2d: was `textContent = textContent || '…'`, which silently kept title.js's
    // 'Connecting…' forever. Always say something.
    setConnStatus('Couldn’t reach SQWIRLD. Check your connection, then press Play to try again.');
    el('title-screen').style.display = 'flex';
    el('hud').style.display = 'none';
    ctx.startPreview();
  };
  ws.onerror = () => {
    if (superseded()) return; // ONBOARDING P1 §11.2: a superseded attempt must not write status either
    // Deliberately the SAME sentence the never-joined onclose path writes just below — onerror is
    // always followed by onclose, and two different messages flashing in sequence read as two
    // different faults. The old 'Connection error.' also named a problem with no next step.
    if (!creds) setConnStatus('Couldn’t reach SQWIRLD. Check your connection, then press Play to try again.');
  };
  ws.onmessage = (ev) => {
    if (superseded()) return; // ONBOARDING P1 §11.2: never let a superseded socket's traffic drive the live session
    // never let one bad message (e.g. a peer with weird gear) brick the client
    try { handleMessage(JSON.parse(ev.data)); }
    catch (e) {
      console.error('message handler error:', e);
      // C4: a throw can silently desync us — ask the server for a fresh snapshot (throttled
      // so a poison message can't spin a resync loop).
      if (Date.now() - lastErrResync > 5000) { lastErrResync = Date.now(); requestResync(); }
    }
  };
}

// Give up reconnecting and hand the player back a working title screen with a clear reason.
// Reached on a load-shedding refusal we shouldn't hammer, and when the attempt ceiling runs out.
function standDown(note) {
  creds = null;
  reconnectAttempt = 0;
  clearTimeout(reconnectTimer);
  hideUpdatingBanner();
  setConnStatus(note); // DOS-2d: force it — the title screen's 'Connecting...' must not win
  fx.addChat('', `⚠️ ${note}`, true);
  el('title-screen').style.display = 'flex';
  el('hud').style.display = 'none';
  ctx.startPreview();
}

function scheduleReconnect() {
  reconnectAttempt++;
  // DOS-5: a finite ceiling. The loop used to retry forever, so a tab left open across a long
  // outage dialed the server every 15s indefinitely — and every one of those tabs rejoined the
  // herd the instant the server answered.
  if (reconnectAttempt > MAX_RECONNECT_ATTEMPTS) {
    // Distinct from the never-joined case above: this player WAS in the world, so the news is that
    // we gave up reconnecting, not that we never got there.
    standDown('Lost the connection and couldn’t get back. Press Play to rejoin. 🐿️');
    return;
  }
  // W9: during a deploy, cap the backoff tighter (5s vs 15s) so we rejoin promptly once the fresh
  // deploy answers — which is what carries us across the ~30-90s Railway redeploy window.
  const cap = deploying ? 5000 : 15000;
  // DOS-5: ±50% jitter. Without it every client dropped in the same instant retried in the same
  // instant, turning a redeploy into a synchronized scrypt + asset stampede (see backoff.js).
  const delay = reconnectDelay(reconnectAttempt, cap);
  if (deploying) {
    showUpdatingBanner(); // keep the calm banner up across every retry; no per-attempt toast spam
  } else {
    ui.toast(`Connection lost. Reconnecting in ${Math.max(1, Math.round(delay / 1000))}s...`);
    fx.addChat('', `Disconnected. Reconnecting (attempt ${reconnectAttempt})...`, true);
  }
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (creds) connect(creds);
  }, delay);
}

// One-time swoop-in flag for the intro camera zoom — only ever read/set from the
// 'welcome' case below, so (unlike the rest of state.js's `store`) it needs no
// cross-module sharing and can stay a private module-level flag here.
let introPlayed = false;

function handleMessage(msg) {
  switch (msg.t) {
    case 'joinfail':
      // R6 — THE WORLD PASSWORD CHALLENGE, checked before the generic refusal below.
      //
      // A private world answers the very first join with `code:'worldpass'` (server/worldpass.js).
      // That is not an authentication failure and must not be treated as one: the player's name
      // and passphrase were never even looked at, so dropping `creds` and sending them back to the
      // login form would make them retype everything to answer a question about the DOOR.
      //
      // So this branch keeps `creds`, asks for the world password, and retries the same join. The
      // cached value is cleared FIRST — if we got here we know it is wrong or missing, and leaving
      // it in sessionStorage would re-send the same wrong key on the next reconnect forever.
      //
      // The switch on `code` and not on the message text: copy must be free to change, and a
      // server that has never heard of this (an older world) simply has no `code`, falls into the
      // generic branch, and shows its sentence — the stale-client degrade is doing nothing new.
      if (msg.code === 'worldpass') {
        worldPass = '';
        try { clearCachedWorldPass(sessionStorage, WORLD_ID); } catch { /* storage blocked */ }
        const retryCreds = creds;
        creds = null;               // no auto-reconnect while a modal owns the screen
        reconnectAttempt = 0;
        // Same flag the generic refusal below sets, and for the same reason: without it the close
        // we are about to cause falls through onclose's last branch and overwrites this status
        // with "Couldn't reach SQWIRLD" — blaming the network for a door that is simply locked.
        authFailed = true;
        ws.close();
        setConnStatus(msg.reason);
        showWorldPassPrompt({
          hadWrongAttempt: worldPassTried,
          onSubmit: (value) => {
            worldPass = normalizeWorldPass(value);
            worldPassTried = true;
            // Cached on ENTRY rather than on a successful welcome, deliberately: the join we are
            // about to make may fail for an unrelated reason (a wrong passphrase, a full world),
            // and making the player retype the door key to fix their own typo would be absurd. A
            // wrong world password is self-correcting — the next challenge clears it above.
            try { writeCachedWorldPass(sessionStorage, WORLD_ID, worldPass); } catch { /* storage blocked */ }
            if (!retryCreds) return; // nothing to retry (a reset socket, or a torn-down attempt)
            setConnStatus('Connecting…');
            startConnection(retryCreds);
          },
          onCancel: () => {
            // Back to a usable title screen with the reason still on the status line. No retry, no
            // reconnect, no lost work — pressing Play again re-runs the whole flow from the top.
            setConnStatus(msg.reason);
            el('join-error').textContent = msg.reason;
          },
        });
        break;
      }
      // wrong passphrase / bad name — show why and return to the login form
      setConnStatus(msg.reason);
      el('join-error').textContent = msg.reason; // also surface inline, near the inputs
      authFailed = true;
      creds = null;
      reconnectAttempt = 0;
      ws.close();
      break;

    case 'welcome': {
      // B9: stale-client detection. A tab left open across a deploy reconnects with in-memory
      // creds but is still running the OLD compiled-in PROTO. If the server's differs, reload once
      // to fetch fresh JS (Cache-Control is no-cache). A sessionStorage guard keyed on the server's
      // proto value prevents a reload loop when a broken cache/proxy keeps serving stale JS.
      if (msg.proto && msg.proto !== PROTO) {
        const key = 'sqwReloadedProto';
        if (sessionStorage.getItem(key) === String(msg.proto)) {
          fx.addChat('', '⚠️ Your game is out of date. Please hard-refresh (Cmd-Shift-R / Ctrl-Shift-R).', true);
        } else {
          sessionStorage.setItem(key, String(msg.proto));
          ui.toast('New version, refreshing! 🐿️');
          // DOS-5: jittered. A fixed 1500ms meant every stale tab on a PROTO-bumped deploy
          // re-fetched the whole uncacheable bundle (~1.3MB each) in the same instant, through
          // fs.readFile on the very threadpool the reconnect scrypts were already saturating.
          setTimeout(() => location.reload(), reloadDelay(1500));
          return; // don't process the rest of this (stale) welcome — we're reloading
        }
      } else if (msg.proto) {
        sessionStorage.removeItem('sqwReloadedProto'); // matched — clear any prior reload flag
      }
      reconnectAttempt = 0;
      hideUpdatingBanner(); // W9: reconnected to the fresh deploy — clear the "updating" banner + flag
      // GUEST PLAY: latch the session's guest state off the SERVER's answer, never off what we
      // asked for. The server is the only party that knows whether it honoured `guest:true` (an
      // older world would have refused the join outright), and this is the flag the Save drop, the
      // badge and the no-reconnect rule all read.
      isGuest = !!msg.guest;
      setGuestBadge(isGuest);
      store.myId = msg.id;
      // THE BOLTED DOOR, first frame (TUTORIAL ONBOARDING §2.8). `tutorialDone` rides `welcome` on
      // the exact `guest` idiom above — additive, optional, and dropped by JSON.stringify when it
      // is absent, so a real graduate's welcome frame is byte-identical to the one this server
      // sent before the field existed. It is read HERE, above `ctx.loadZone`, because loadZone's
      // applyPortalGates runs off it: a player without the flag must never see the nook's exit at
      // full brightness for even one frame. `stats` carries the same field for the flip (hud.js).
      store.me.tutorialDone = !!msg.tutorialDone;
      // creds (name + passphrase) are already held from the login form and reused
      // for transparent reconnect-on-drop — no separate "return" token needed.
      store.worldSeed = msg.worldSeed;
      if (msg.editor) editor.setAccess(msg.editor);
      store.me.name = msg.you.name;
      store.me.dead = false;
      state.myLook = msg.you.look || {};
      // cache the account's authoritative look so the next Load-mode preview matches.
      // squirrelLook holds the LAST-played look (legacy, back-compat); squirrelLooks is a
      // per-name map { "<name>": look } so the Load screen can preview any character this
      // device has actually logged into — device-local only, no server name-lookup (that
      // would be an account-enumeration oracle, see login hardening #79).
      // Stage 1/1F: written under this WORLD's keys (idKey). A look cached from world A must not
      // preview on world B, where that name may be free or belong to somebody else entirely.
      // GUEST PLAY: skip every device-local write below for a guest. `squirrelLooks` is keyed by
      // NAME, so a guest would spray a new junk entry into it on each visit; `squirrelName` is
      // what boots the title screen into Load mode, and pointing it at a name with no account
      // behind it would strand a returning player on a login form that can never succeed. The
      // guarantee is "nothing is kept", and it has to hold on this side of the wire too.
      try {
        if (msg.you.look && !isGuest) {
          localStorage.setItem(idKey('squirrelLook'), JSON.stringify(msg.you.look));
          if (msg.you.name) {
            let looks = {};
            try { looks = JSON.parse(localStorage.getItem(idKey('squirrelLooks'))) || {}; } catch { looks = {}; }
            looks[msg.you.name] = msg.you.look;
            localStorage.setItem(idKey('squirrelLooks'), JSON.stringify(looks));
          }
        }
      } catch {}
      // Persist the CONFIRMED name here — and ONLY here — so "this device has a saved
      // squirrel" (which boots the title screen into Load mode, title.js) can only ever
      // be true after the server has vouched for a real character. An abandoned or
      // failed join never writes it, so a brand-new player is always routed to creation
      // instead of an empty/auto-created Load (#24 follow-up).
      // Stage 1/1F: keyed per world (idKey), which is what turns "this device has a saved
      // squirrel" into "this device has a saved squirrel ON THIS WORLD" — the claim the Load
      // button actually needs to make, and the one that kills HZ-SILENT-CREATE's wrong-world
      // silent character creation.
      try { if (msg.you.name && !isGuest) localStorage.setItem(idKey('squirrelName'), msg.you.name); } catch {}
      state.inv = msg.inv;
      state.equip = msg.equip;
      state.larder = msg.larder || {};   // CHEEKS/LARDER: material ledger for the Larder panel
      state.bagSlots = msg.bagSlots || 20; // CHEEKS: bag size (grid renders inv, but keep for the header)
      state.cheekCargo = msg.cheekCargo !== 0; // CHEEK CARGO: per-character opt-in; ABSENT MEANS ON (the shipping default)
      state.quests = msg.quests;
      state.quests.active = msg.quests.active || [];
      state.profs = { picked: msg.profs.picked || [] };

      ctx.loadZone(msg.zone);

      if (store.me.entity) { ctx.scene.remove(store.me.entity.group); disposeActor(store.me.entity.group); } // reconnect: drop the old body
      const sq = createSquirrel(state.myLook);
      applyGear(sq, msg.you.eq || {});
      // GUEST PLAY: the leaf on your OWN plate too. `isGuest` was set from `welcome.guest` a few
      // lines up, so this is the same server flag every other surface reads — and seeing it over
      // your own head is what makes the marker legible when you see it over someone else's.
      const tag = createNameTag(guestLabel(store.me.name, isGuest), '#a0e8a0');
      tag.sprite.position.y = 1.7;
      sq.group.add(tag.sprite);
      sq.group.position.set(store.me.x, store.me.y, store.me.z);
      ctx.scene.add(sq.group);
      store.me.entity = sq;
      store.me.tag = tag;

      el('hud-name').textContent = guestLabel(store.me.name, isGuest);
      hud.updateStatsUI(msg.stats);
      ui.renderHotbar();
      ui.renderTracker();

      el('title-screen').style.display = 'none';
      // ACT BREAKS. The title card's whole trigger, and the reason it needs no wire message: the
      // act is derived from `quests.chapter` (the last chapter completed), which this payload
      // already carries. Called HERE, after the title screen is down and store.me.name is set,
      // because the card's guard refuses to paint over the title screen and the latch is keyed by
      // character name. onWelcome also PRIMES that latch, so a returning veteran is not ambushed
      // by a card for an act they cleared months ago - see public/js/titlecard.js.
      titlecard.onWelcome(store.me.name, state.quests);
      el('hud').style.display = 'block';
      // ONBOARDING P1 §11.2: #play-btn is deliberately LEFT DISABLED here. The join succeeded, the
      // title screen is gone, and the only thing a further press can do is open a duplicate socket
      // and boot this session. Every path that hands the player a title screen back re-enables it
      // through setConnStatus. (Measured: re-enabling on success let a scripted second press
      // through and the guard did nothing — the stale-socket check caught it, but the button
      // should stop it first.)
      minimap.syncMinimapCanvas(); // #hud was display:none (0×0) until now — size it once visible
      minimap.layoutTopRight(); // measured stack — the online panel height varies with scale
      document.body.classList.add('joined');
      minimap.layoutTopRight(); // loadZone() above ran while #hud was hidden (0×0) — reflow now it's visible
      store.joined = true;
      // FIRST LOAD. A brand-new squirrel's HUD is held here, in the same task that switched it on
      // (so no frame ever paints it), and handed back a beat at a time once the act card lifts.
      // isFirstArrival is false for every returning character, which makes begin() a no-op and
      // leaves this arrival exactly as it was. See public/js/arrival.js.
      arrival.begin(arrival.isFirstArrival({
        tutorialDone: store.me.tutorialDone, quests: state.quests, introGiven: coach.introGiven(store.me.name),
      }));
      wakelock.acquire(); // WP-4A: keep the screen awake during active play (feature-detected no-op elsewhere)
      if (!introPlayed) { introPlayed = true; ctx.startIntroZoom(); } // one-time swoop-in on first join
      fx.addChat('', 'Welcome to SQWIRLD. The Drey is safe; the depths are not.', true);
      // (camera / chat / minimap hints live in the always-visible controls strip —
      //  no need to pop tooltips for them on join)
      if (msg.event === 'golden_acorns') fx.addChat('', '✨ Golden acorns have been spotted, worth 5x!', true);
      break;
    }

    case 'zone': {
      const z = msg.zone;
      ui.closeTalk();
      const applyZone = () => {
        ctx.loadZone(z);
        // W10-B Phase 2: arm this zone's fall-to-below data (voidY) for the movement leap +
        // void-plane detection, and clear the fall-out debounce on every zone (re)load.
        store.zoneFell = z.fell || null;
        store.me.fellThroughSent = false;
        // nor mid-climb: the server's placeInZone lets go of the bark (kept, you stood in the new place unable to take a step)
        store.me.climbing = false; store.me.climbDir = 0; store.me.climbPull = null; store.me.climbCol = null; store.me.climbRound = null;
        store.me.ride = null; store.me.rideEnding = null; // feat/zip-slide: a zone (re)load is never mid-ride (the server's placeInZone ends one)
        store.me.gliding = false; store.me.glidePitch = 0; store.me.glideNeedsRepress = false;
        if (store.me.entity) {
          store.me.entity.group.position.set(store.me.x, store.me.y, store.me.z);
          ctx.scene.add(store.me.entity.group); // clearZone doesn't remove me, but ensure
        }
        // W10-B (E3): if we arrived by TUMBLING off an edge, the catch-deck landing plays the
        // bellyflop pose + a leaf-burst — the whole difference between a mechanic and a moment.
        if (store.me.tumbling) {
          store.me.tumbling = false;
          store.me.jumping = false; store.me.jumpY = 0; store.me.jumpVel = 0; store.me.fallFrom = null;
          store.me.abilityKind = 'bellyflop'; store.me.abilityAnimT = 0; // land flat, splayed
          fx.spawnQuestCompleteBurst(store.me.x, store.me.y + 0.2, store.me.z); // a pop of leaves
        }
        if (editor.active) editor.refresh(); // re-sync the editor to the newly-loaded map
      };
      // LP2: our cached baked level for this zone may be stale — edited by an owner while we
      // were elsewhere. Refetch it BEFORE building so we never render behind what the server
      // just told us is live. The common case (already current, or never baked) is unaffected.
      // EDITOR E2E C1: ALSO fetch a zone this client cannot build at all. The level list comes
      // from index.json at page load, so a map made after that (＋ New map, on this tab or any
      // other) has no baked level here and no ZONE_DEFS entry either (custom maps are defined
      // only on the server), and generateZone threw on `def.gen`. That stranded the editor on
      // the previous map under the new map's name, and would strand any player whose page
      // predates the map at its door. Endless Climb / Depths ids are generated from the id alone.
      const cannotBuild = !hasBakedLevel(z.id) && !ZONE_DEFS[z.id] && !parseClimbId(z.id) && !parseDepthsId(z.id);
      if (cannotBuild || (z.lv || 0) > (store.knownLevelLv.get(z.id) || 0)) {
        fetch(`/shared/levels/${z.id}.json?v=${z.lv}`, { cache: 'no-cache' })
          .then((r) => (r.ok ? r.json() : null))
          .then((json) => { if (json) registerBakedLevel(z.id, json); })
          .catch(() => {})
          .finally(applyZone);
      } else {
        applyZone();
      }
      break;
    }

    // LP2: an owner saved/restored/reverted the zone we're standing in — refetch its baked
    // level and re-mesh IN PLACE, keeping position (unlike 'zone', this never respawns
    // entities). Skip while our own editor panel is open: doSave()/onServerSaved() already
    // keep an active editor's view in sync from the edit that triggered this broadcast, and
    // clobbering `dungeon` mid-edit would discard whatever the editor has changed since.
    case 'zoneupdated': {
      if (msg.zone !== store.currentZoneId || editor.active) break;
      if ((msg.lv || 0) <= store.currentZoneLv) break; // stale or duplicate — we're already current
      (async () => {
        try {
          const res = await fetch(`/shared/levels/${msg.zone}.json?v=${msg.lv}`, { cache: 'no-cache' });
          if (!res.ok) return;
          const json = await res.json();
          if (msg.zone !== store.currentZoneId) return; // guard: may have zone-hopped mid-fetch
          registerBakedLevel(msg.zone, json);
          store.currentZoneLv = msg.lv;
          store.knownLevelLv.set(msg.zone, msg.lv);
          store.dungeon = generateZone(store.currentZoneId, store.worldSeed);
          ctx.remeshWorld(); // geometry-only rebuild; every entity (players/enemies/npcs/loot) stays put
          // WP-2D's rescue primitive: if the new geometry leaves us inside solid, snap to the
          // nearest valid spot — same code path as the existing landing rescue.
          const rescue = findLandingSpot(store.dungeon, store.me.x, store.me.z, store.me.y);
          if (rescue) {
            store.me.x = rescue.x;
            store.me.z = rescue.z;
            store.me.y = resolveHeight(store.dungeon, store.me.x, store.me.z, store.me.y) ?? store.me.y;
          }
          if (store.me.entity) store.me.entity.group.position.set(store.me.x, store.me.y, store.me.z);
          fx.addChat('', '🔧 This area was just updated.', true);
        } catch (e) { console.error('zoneupdated remesh failed:', e); }
      })();
      break;
    }

    case 'pj': entities.spawnRemotePlayer(msg.p); break;
    case 'pl': entities.removeRemotePlayer(msg.id); break;
    case 'co': // #43: a hired sqwarrior appeared/despawned in the current zone
      if (msg.add) entities.spawnCompanion(msg.add);
      else if (msg.remove) entities.removeCompanion(msg.remove);
      break;
    case 'tport': // WP-2E: a temp return portal appeared/expired in the current zone
      if (msg.add) entities.spawnTempPortal(msg.add);
      else if (msg.remove) entities.removeTempPortal(msg.remove);
      break;
    case 'resync': {
      // fresh roster after a detected desync — merge in anything we're missing
      // (spawnRemotePlayer/spawnEnemy already no-op for entities we already have)
      const z = msg.zone;
      if (!z || z.id !== store.currentZoneId) break;
      for (const p of z.players) { try { entities.spawnRemotePlayer(p); } catch (e) { console.error(e); } }
      for (const en of z.enemies) { try { entities.spawnEnemy(en); } catch (e) { console.error(e); } }
      break;
    }

    case 's': {
      const now = performance.now();
      // Interpolation timeline: key buffers on the SERVER's clock (msg.ts, additive field)
      // so delivery jitter and backpressure skips can't warp remote motion. Old servers
      // send no ts — fall back to arrival time; the playout clock works in either domain.
      const snapTs = Number.isFinite(msg.ts) ? msg.ts : now;
      playout.observe(snapTs, now);
      el('online-count').textContent = msg.n;
      // "1 sqwirl online", not "1 sqwirls online". The noun is its own span so the count keeps the
      // green it has always had, and it is null-guarded like every other optional lookup in this
      // file: a client served an older index.html by a stale service worker has no #online-noun,
      // and a throw on this line would take the whole snapshot handler down with it.
      const onlineNoun = el('online-noun');
      if (onlineNoun) onlineNoun.textContent = pluralNoun(msg.n, 'sqwirl');
      let needResync = false; // a snapshot referenced an entity we never spawned
      for (const [id, x, z, rot, hp, moving, dead, elev, climbing, gliding, blocking, sprinting] of msg.p) {
        if (id === store.myId) {
          // Locomotion P1: while latched the server OWNS x/z/elev (the client sends no position),
          // so track it authoritatively every snapshot — the client only predicts the smooth
          // vertical slide between snapshots. Otherwise the usual >4u teleport-desync correction.
          // fix/climbing: a climber now moves round the trunk as well as up it, so the snapshot is a
          // correction to the prediction (climbmove.js reconcileClimb: a share at a time, back onto the
          // path; a real desync still snaps), and a pull-up in progress plays its own shared path.
          if (store.me.climbing) reconcileClimb(store.me, x, z, elev || 0, store.dungeon, store.currentZoneId);
          else if (!store.me.dead && !store.me.ride) {
            const me = store.me, f = me.footing || (me.footing = newFooting()), say = judgeFooting(f, now, x, z, elev || 0, store.pingMs);
            if (say === 'say') me.sayAgain = true;
            else if (say === 'go') {
              const foot = me.y + (me.jumpY || 0), at = elev || 0, up = me.jumping ? Math.max(foot, at) : at;
              slideFrom(f, me.x - x, foot - up, me.z - z); me.x = x; me.z = z; me.y = at; me.jumpY = up - at;
            }
          }
          if (store.me.gliding && !gliding) { store.me.gliding = false; store.me.glidePitch = 0; store.me.glideNeedsRepress = true; }
          if (hp !== Math.round(store.me.hp)) {
            store.me.hp = hp;
            hud.updateStatsUI({});
          }
          continue;
        }
        const rp = store.remotePlayers.get(id);
        if (!rp) { needResync = true; continue; } // missed this squirrel's 'pj' (dropped under backpressure)
        pushSample(rp.buffer, { t: snapTs, x, z, rot, moving: !!moving, e: elev || 0, sp: sprinting === undefined ? undefined : !!sprinting });
        rp.climbing = !!climbing; // Locomotion P1: 9th element drives the remote climb pose (main.js render)
        rp.gliding = !!gliding;   // Locomotion P3: 10th element drives the remote GLIDE pose (PROTO 13)
        // ARM WEAPONS P2: 11th element drives the remote BLOCK GUARD pose (PROTO 26). The
        // {ev,k:'block'} case below is the instant transition; this is the reconciler that runs
        // every tick, so a dropped event — or a guard the server released without broadcasting
        // (stamina floor, climb latch, glide clamp) — self-heals within one snapshot.
        rp.blocking = !!blocking;
        // THE SPRINT BIT (12th element): Shift, so main.js plays the four-legged gallop for this remote
        // at once. It rides the sample (`sp` above), so main.js reads it at the playout time with the
        // motion it belongs to (shared/interp.js sampleField); this copy is the latest, for anything that
        // wants it now. Left undefined from a server that does not send it, and animateSquirrel then reads
        // the gallop off the remote's speed as before (armpose.js GALLOP_SPEED).
        rp.sprinting = sprinting === undefined ? undefined : !!sprinting;
        if (rp.data.hp !== hp) {
          rp.data.hp = hp;
          rp.tag.redraw(Math.max(0, hp) / rp.data.maxHp);
        }
        if (rp.data.dead !== !!dead) {
          rp.data.dead = !!dead;
          rp.entity.group.visible = !dead;
        }
      }
      // snapshots only carry living enemies; deaths/revivals arrive as events
      for (const [id, x, z, hp, deck] of msg.e) {
        // RETIRED (TUTORIAL ONBOARDING §2.6): the `attack` tip. Its lesson is beat 3, tutHunt —
        // a lit `1` / ⚔️ on the coach's dock that completes on the server's own kill, not on an
        // 11 s timer that fired from a proximity check in the snapshot loop.
        const en = store.enemies.get(id);
        if (!en) { needResync = true; continue; } // missed this enemy's spawn/revive event
        en.targetX = x;
        en.targetZ = z;
        en.deck = deck; // its height when it is up on a bridge or a deck; undefined on the ground
        if (en.data.hp !== hp) {
          en.data.hp = hp;
          en.tag.redraw(Math.max(0, hp) / en.data.maxHp);
        }
        if (en.data.dead) { // safety net if we missed the respawn event
          entities.reviveEnemy(en, x, z, hp);
        }
      }
      // #43: hired sqwarrior companions — interpolated in main.js's render loop like remote players.
      // Additive array; absent on stale servers. A companion we never spawned (dropped 'co') is
      // simply skipped, not a resync trigger (it will arrive on its owner's next zone payload).
      for (const [id, x, z, rot, hp, moving, elev] of msg.c || []) {
        const cc = store.companions.get(id);
        if (!cc) continue;
        pushSample(cc.buffer, { t: snapTs, x, z, rot, moving: !!moving, e: elev || 0 });
        if (cc.data.hp !== hp) {
          cc.data.hp = hp;
          cc.tag.redraw(Math.max(0, hp) / cc.data.maxHp);
        }
      }
      // ambient patrol NPCs (#3): steer each walker toward its latest server spot;
      // main.js interpolates + plays the walk cycle from the delta. Absent on old
      // servers / non-patrol zones — the loop just no-ops.
      if (msg.np) for (const [id, x, z, moving] of msg.np) {
        const rec = store.npcs.get(id);
        if (rec) { rec.targetX = x; rec.targetZ = z; rec.moving = !!moving; }
      }
      if (needResync) requestResync();
      hud.updateBossBar();
      break;
    }

    case 'ev': handleEvent(msg); break;
    case 'stats': {
      // THE TREE CALLING, client half of the transformation: the calling's jump grants 'treeform'
      // on the server and this frame carries it in the same tick. A LIVE flip (false → true on a
      // stats frame, never on the welcome, so a login is never a transformation) arms the two
      // moments main.js plays: a burst of down on the membrane's first unfurl, and the title card
      // once the squirrel lands. The glide itself needs nothing here: main.js reads treeForm.
      const wasTree = !!store.me.treeForm;
      hud.updateStatsUI(msg);
      if (!wasTree && store.me.treeForm && store.joined) { store.me.treeBurstPending = true; store.me.treeCardPending = true; }
      if (el('win-specs').style.display === 'block') ui.renderSpecs(); // #36: live level-up / xp / hp / deepest
      // SAVE THIS SQWIRL, nudge 1 of 2. `>= 5` rather than `=== 5` because a level is a threshold,
      // not an event: a guest who gains two levels off one boss must not slip past it silently.
      // The latch inside nudgeClaim is what keeps it to one toast for the rest of the session.
      if (isGuest && (msg.level | 0) >= 5) nudgeClaim('level');
      break;
    }

    case 'inv':
      // TUTORIAL ONBOARDING §2.6. The `inventory` and `equip` tips are RETIRED: opening the pack
      // and wearing the piece that drops off the mice IS beat 5 (tutWear), taught on a lit `I`
      // and a lit item row and completed by the server's own equip signal. The two survivors —
      // a snack and a crafting material — are lessons the chain never reaches, so they stay as
      // FIELD cards in the same one dock (their copy lives in coach.js's FIELD table).
      if (state.inv && msg.inv.length > state.inv.length) {
        for (const it of msg.inv) {
          const slot = BASES[it.b]?.slot;
          if (slot === 'consumable') coach.field('hotbar');       // ONBOARDING P1 §5b row 8
          else if (slot === 'material') coach.field('professions'); // ONBOARDING P1 §5b row 10
        }
      }
      state.inv = msg.inv;
      state.equip = msg.equip;
      if (msg.larder) state.larder = msg.larder;       // CHEEKS/LARDER: keep the ledger fresh
      if (msg.bagSlots) state.bagSlots = msg.bagSlots;  // CHEEKS: bag size
      store.me.acorns = msg.acorns; // acorn-throw's client-side ammo gate (trySendAbility) mirrors this
      el('acorn-count').textContent = msg.acorns;
      ui.renderHotbar();
      if (el('win-inventory').style.display === 'block') ui.renderInventory();
      if (el('win-larder').style.display === 'block') ui.renderLarder(); // keep the Larder panel live
      if (el('win-specs').style.display === 'block') ui.renderSpecs(); // #36: keep the sheet live on gear swaps
      // CRAFT UI: the two surfaces that now READ the Larder have to be refreshed by the same
      // settle that changes it. Crafting spends the shelf and salvage stocks it, so a bench left
      // un-redrawn showed have/need counts that were wrong from the first craft onward, and the
      // professions cards showed a stale spread. Both are cheap guarded re-renders, exactly the
      // shape of the three lines above.
      ui.refreshCraft();
      ui.refreshHollow(); // THE HOLLOW: the window's pack half (and its Larder tab) is live pack state
      ui.refreshShop();   // a shop window's Sell section lists the pack, so it follows every settle
      if (el('win-profs').style.display === 'block') ui.renderProfs();
      if (store.me.entity) dress(store.me.entity, hud.eqSummaryFromEquip(msg.equip));
      break;

    case 'buyback':
      state.buyback = msg.list || [];
      if (el('win-inventory').style.display === 'block') ui.renderInventory();
      break;

    // CHEEK CARGO (PROTO 21): the server's settled answer for this character's cargo-cheeks opt-in.
    // The checkbox never trusts its own click — a toggle that was dropped or landed inside the
    // handler's cooldown must leave the box showing the truth. The cheeks themselves arrive
    // separately on the existing {ev,k:'look'} rebuild: this flag is a setting, not a cheek value.
    case 'cheekcargo':
      state.cheekCargo = msg.on !== 0;
      if (el('win-menu').style.display === 'block') ui.renderMenu();
      break;

    case 'quests':
      state.quests = msg;
      state.quests.active = msg.active || [];
      // ACT BREAKS: a chapter turn-in is the only thing that moves `chapter`, and this is the
      // only frame that carries it. One integer compare; the card's own latch does the rest.
      titlecard.onQuestSync(msg);
      // RETIRED (§2.6): the `journal` tip. The tracker IS the journal's front page and it is now
      // the coach's own dock — a card telling you to go open a window to read what is already on
      // screen was one of the four surfaces that fired on a single Accept.
      entities.applyQuestMarkers(msg.markers);
      minimap.recomputeQuestObjectiveTargets(); // WP-3A: don't wait ~500ms after accept/turn-in for the minimap dots to catch up
      ui.renderTracker();
      if (el('win-quests').style.display === 'block') ui.renderQuests();
      break;

    case 'prof':
      state.profs = msg;
      if (el('win-profs').style.display === 'block') ui.renderProfs();
      // CRAFT UI: crafting GRANTS profession xp, so the level a bench window is gating its
      // rows on moves while the player stands at it. refreshCraft re-reads the level out of
      // this very payload, so a recipe unlocked by the craft you just did opens on the spot
      // instead of waiting for the window to be re-opened.
      ui.refreshCraft();
      break;

    case 'toast':
      // WP-3B (#14): both quest-completion paths on the server — turnInQuest()
      // and completeTalkQuest() (server/quests.js) — send this exact prefix on
      // success; that's the only client-visible "you finished a quest" signal,
      // so we key off the toast text rather than a dedicated message type.
      if (msg.msg.startsWith('Quest complete:')) { fx.onQuestComplete(msg.msg); faceEvent(store.me.entity, 'happy'); } // SQWIRL BODY: a turn-in is a happy face
      else if (!saidAloud(msg.msg)) ui.toast(msg.msg);
      break;
    case 'zonesaved': editor.onServerSaved(msg); break;
    case 'zoneexport': editor.onServerExport(msg); break;
    // WP-E: the owner's reply to a palette add/rename/recolor/delete (ok + reason + full store).
    case 'palette': editor.onPaletteReply(msg); break;
    // WP-E: a global custom-material set changed (any client). Re-merge it over the built-ins and
    // re-mesh the current zone in place so a recolor/add shows live — materials are cosmetic, so
    // this is safe with no PROTO bump (unknown ids already degrade to a safe fallback color).
    case 'paletteupdated': {
      applyCustomMaterials(msg.materials || {});
      editor.onPaletteUpdated(msg.materials || {});
      if (store.dungeon && ctx.remeshWorld) { try { ctx.remeshWorld(); } catch (e) { console.error('paletteupdated remesh failed:', e); } }
      break;
    }
    // WP-3: the owner's reply to a save/rename/delete object (ok + reason + full store).
    case 'assets': editor.onAssetsReply(msg); break;
    // WP-3: the global custom-object set changed (any client). Re-merge it into the object store and
    // re-mesh in place so a new/edited stamp shows live — objects are cosmetic props, so this is safe
    // with no PROTO bump (an unknown assetId already renders null via buildProp).
    case 'assetsupdated': {
      applyCustomAssets(msg.assets || []);
      editor.onAssetsUpdated(msg.assets || []);
      if (store.dungeon && ctx.remeshWorld) { try { ctx.remeshWorld(); } catch (e) { console.error('assetsupdated remesh failed:', e); } }
      break;
    }
    // WP-1: the owner's reply to a create/override/update/delete/icon item edit (ok + reason + store).
    case 'items': editor.onItemsReply?.(msg); break;
    // WP-1: the global custom-ITEM set changed (any client). Re-merge it OVER the built-in BASES and
    // refresh the inventory/hotbar (+ the equipped-gear look) in place so a new/edited item shows live.
    // Safe with no PROTO bump: combat is server-authoritative, the wire shape is unchanged, and an
    // unknown base already degrades to ❓ + a fallback mesh (the desync-safety audit).
    case 'itemsupdated': {
      applyCustomItems(msg.items || []);
      editor.onItemsUpdated?.(msg.items || []);
      ui.renderHotbar();
      if (el('win-inventory') && el('win-inventory').style.display === 'block') ui.renderInventory();
      if (el('win-specs') && el('win-specs').style.display === 'block') ui.renderSpecs();
      if (store.dungeon && ctx.remeshWorld) { try { ctx.remeshWorld(); } catch (e) { console.error('itemsupdated remesh failed:', e); } }
      break;
    }
    // P12-1: the quest editor's two new server→client types. BOTH ARE ADDITIVE AND PROTO-FREE, and
    // THIS DISPATCH IS WHY: it has no `default:` case, so a stale client that has never heard of
    // them simply drops them. Player-facing quest content still rides the UNCHANGED `{t:'quests'}`
    // journal sync and `{t:'dialog'}` — nothing a non-editing client renders has changed shape.
    // `questsedit` is the reply to an owner/dev edit (ok + reason + the sanitized store + the
    // authoring catalogue); `questsupdated` is the broadcast every client gets and only an open
    // editor reacts to, so a second dev's dialog refreshes live.
    case 'questsedit': editor.onQuestsReply?.(msg); break;
    case 'questsupdated': editor.onQuestsUpdated?.(msg.quests || []); break;
    case 'airesult': editor.onServerAi(msg); break;
    case 'zonelist': editor.setZones(msg.zones); break;
    case 'devlist': editor.setDevs(msg.devs); break;
    // TP-1 P2: the owner-only online roster, sent ONLY as the reply to our own {t:'whoonline'}.
    // Additive and PROTO-free for the same reason questsedit/questsupdated above are — this
    // dispatch has no `default:`, so a stale client that never asks (and never renders the 👁
    // button, because a stale server sends no `canTp`) simply never sees this type at all.
    case 'whoonline': editor.onWhoOnline?.(msg.rows || []); break;
    case 'ratelimit': ui.toast('⏳ Slow down. The server is throttling your messages.'); break;
    case 'editorgrant': editor.setAccess(msg); if (msg.owner) ui.toast('👑 Editor access granted. Press 🛠 to edit.'); break;
    case 'shop':
      state.nearShop = true;
      ui.renderShop(msg);
      // THE TUTORIAL'S LAST BEAT, "Talk to Tansy" (coach.js tutTrade). It waited on a window id,
      // `win-shop`, that no element in index.html has: a shop renders into the shared #win-npc, so
      // the card could never tick and every new player stood at her barrow under "Stand at her
      // barrow, then F" with her window open. The shop frame arriving IS her window opening, and it
      // says whose shop it is, which a window id alone cannot (Burrnip's dialog is #win-npc too).
      coach.note('shop', { key: msg.key });
      break;
    case 'dialog':
      // The dialog-vs-tip referee is GONE with the tip system (§2.6). The coach deliberately stays
      // visible UNDER an open window, because the card in play may be INSIDE it — Accept, the
      // pack's item row, Tansy's Sell row — so there is no longer a second surface to defer to.
      ui.renderDialog(msg);
      break;
    case 'merc': ui.renderMerc(msg); break; // #43: the Sqwarrior Captain hire panel
    case 'bank':
      state.nearBank = true;
      ui.renderBank(msg);
      if (!msg.upd) coach.note('hollow', { key: msg.key }); // the tutorial's Hollow beat (coach.js tutStash): the window opening, not a redraw
      break;
    case 'craft': ui.renderCraft(msg); break;
    case 'mirror': ui.renderMirror(msg); break;
    case 'board': ui.renderBoard(msg); coach.note('board'); break; // the tutorial's last beat (coach.js tutBoard)
    case 'vista': ctx.openPeriscope(msg.zones, msg.daily, msg.visited, msg.current); break;
    case 'lookout': ui.renderLookout(msg); break;
    case 'carve': ui.renderCarve(msg); break;
    case 'shrine': ui.renderShrine(msg); break;
    case 'relic': ui.renderRelic(msg); break;
    case 'leaderboard': hud.showRanks(msg.rows); break;
    case 'bestiary': ui.showBestiary(msg); break; // #10: lazy-fetched seen-enemies journal → toggle the window
    // TOP SQWIRL: the crown changed hands (or, with quiet:1, this is the join sync that just
    // tells a fresh client who is wearing it). ADDITIVE `t` — this switch has no `default:` case,
    // so a client from before this wave drops the frame and renders exactly what it renders
    // today, which is why the feature ships without a PROTO bump.
    case 'topsqwirl': topsqwirl.onTopSqwirl(msg); break;

    case 'trade':
      if (msg.k === 'req') {
        ui.toast(`${msg.from} wants to trade. Press T to accept`);
        state.pendingTradeFrom = msg.from;
      } else if (msg.k === 'state') {
        ui.renderTrade(msg);
      } else if (msg.k === 'cancel') {
        ui.closeTrade();
        ui.toast('Trade cancelled.');
      } else if (msg.k === 'done') {
        ui.closeTrade();
        ui.toast('Trade complete!');
      }
      break;

    case 'party':
      if (msg.k === 'invite') {
        hud.showPartyInvite(msg.from);
      } else if (msg.k === 'state') {
        hud.renderPartyPanel(msg.members, msg.leaderId);
      } else if (msg.k === 'left') {
        hud.renderPartyPanel([], 0);
      }
      break;

    case 'chat': handleChat(msg); break;
    case 'whisper': handleWhisper(msg); break; // X-2: additive `t` — a stale client has no case here and this switch has no `default`, so it ignores the frame silently
    case 'muted': handleMuted(msg); break;     // X-10: the server's authoritative mute list (join + after every /mute//unmute)
    // SAVE THIS SQWIRL: the claim's answer. Additive `t` on the same rule the whisper case above
    // states — this switch has no `default`, so an older client drops the frame silently (and
    // never sent the `claim` that would produce one).
    //
    // WHAT A SUCCESS MEANS FOR THIS DEVICE, in the order it has to happen:
    //   1. `isGuest` goes false FIRST. It is the latch the Save-verb drop, the badge and the
    //      no-reconnect rule all read, and every line under it depends on it already being false.
    //      Clearing it is also what re-arms transparent reconnect: `creds` is filled in with the
    //      name and password the player just chose, so a dropped socket now reconnects into the
    //      real account instead of taking the guest branch's stand-down.
    //   2. the badge goes away — there is nothing left for it to warn about.
    //   3. the DEVICE RECORD is written, and it is written HERE with the same idKey() keys and in
    //      the same order the 'welcome' case writes them (squirrelLook, squirrelLooks, then
    //      squirrelName). That is the whole point of the step: `squirrelName` is what boots the
    //      title screen into Load mode (loginflow.js chooseBootMode), and the invariant it rests
    //      on is "only written once the server has vouched for a real character". A `claimed ok`
    //      is exactly that vouching, which is why this is allowed to write it and a guest
    //      `welcome` is not.
    case 'claimed': {
      if (msg.ok) {
        isGuest = false;
        setGuestBadge(false);
        // BEFORE the rename lands: the coach latches its quest-given card under the character's
        // name, so the guest name that latched it has to be read while it is still the name.
        coach.carryIntroLatch(store.me.name, msg.name);
        coach.carryCursor(store.me.name, msg.name); // …and the tutorial's sub-card cursor, keyed the same way
        store.me.name = msg.name || store.me.name;
        if (creds) creds = { ...creds, guest: false, name: msg.name || store.me.name, pass: pendingClaimPass || creds.pass };
        pendingClaimPass = '';
        // THE LEAF, on the two surfaces that draw the PLAYER'S OWN name. Everybody else's client
        // is settled by the server's pl/pj pair (game.js claimedGuest), but those frames are
        // ignored by the claimer's own client on purpose — nobody is a remote player to
        // themselves — so the two local mirrors are cleared here, from the same isGuest latch
        // the 'welcome' case reads three lines above where it sets them:
        //   · the HUD's name line, and
        //   · the plate over your own head, redrawn through ctx.rebuildMySquirrel — the SAME
        //     seam a look change already uses, which reads guestLabel(store.me.name,
        //     playingAsGuest()) and therefore needs no argument and cannot drift from it.
        el('hud-name').textContent = store.me.name;
        ctx.rebuildMySquirrel();
        try {
          const look = state.myLook;
          if (look) {
            localStorage.setItem(idKey('squirrelLook'), JSON.stringify(look));
            let looks = {};
            try { looks = JSON.parse(localStorage.getItem(idKey('squirrelLooks'))) || {}; } catch { looks = {}; }
            looks[store.me.name] = look;
            localStorage.setItem(idKey('squirrelLooks'), JSON.stringify(looks));
          }
          if (store.me.name) localStorage.setItem(idKey('squirrelName'), store.me.name);
        } catch { /* private mode / blocked storage — the account is saved on the SERVER either way */ }
      } else {
        pendingClaimPass = '';
      }
      ui.onClaimed(msg);
      break;
    }
    case 'pong': store.pingMs = Math.round(performance.now() - msg.c); el('ping-label').textContent = `ping ${store.pingMs} ms`; break;
  }
}

let bossupBannerTimer = 0;
// STRIKES: the server settles a melee swing the moment you click, so its answer is back before the paw
// has come round. How long (s) the drawn half of your own blow on this enemy waits for the weapon.
function untilContact(en) {
  const me = store.me, age = (performance.now() - (me.swungAt || -1e9)) / 1000, p = en.entity.group.position;
  if (!(me.attackAnimT < 1) || age > 0.6 || Math.hypot(p.x - me.x, p.z - me.z) > 4) return 0;
  const fam = weaponFamily(me.entity);
  if (fam === 'bow' || fam === 'sling' || fam === 'launcher') return 0;
  return Math.max(0, Math.min(0.24, (fam ? CLOCK[fam].hit : 0.4) * attackDur(me.entity) - age));
}
function handleEvent(ev) {
  switch (ev.k) {
    // W9 (smooth deploys): the server is about to restart for a redeploy and broadcasts this just
    // before closing our socket with 4100. Show the calm updating banner now so the heads-up lands
    // a beat before the disconnect; the imminent 4100 close drives the actual auto-reconnect.
    // Additive ev.k — a stale client with no case here simply ignores it (no PROTO bump).
    case 'serverdown': deploying = true; showUpdatingBanner(); break;
    case 'bell':
      sfx.bell(); // the toll everyone in town hears (chat line sent separately)
      // THE TREE CALLING: the bell tolls for a squirrel who just became a tree squirrel (`tree:1`,
      // server/game.js onUnlock). It tolls twice, so the town can hear it is not someone ringing it.
      if (ev.tree) setTimeout(() => sfx.bell(), 700);
      break;
    // WP-2B (#12): a landing's Warden fell — flip the Dare button live. The kill already
    // broadcast a chat line ("Speak /dare to carry its curse deeper" — server/enemies.js
    // onEnemyDeath), so this stays silent rather than doubling that announcement; the
    // button lighting up (title clears, label goes solid) is feedback enough.
    case 'wardendown': {
      store.depthsState.wardenDown = true;
      hud.updateDepthsHud();
      break;
    }
    // WP-2A/#48: a boss respawned somewhere in the world — reuse the zone-seal banner's
    // exact top-center pill style (own element so a concurrent 'seal' toggle can't fight
    // it), auto-hiding after ~4s since this is a one-shot announcement, not a state toggle.
    case 'bossup': {
      let banner = document.getElementById('boss-respawn-banner');
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'boss-respawn-banner';
        banner.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:60;padding:7px 20px;border-radius:999px;font-family:var(--font-display,sans-serif);letter-spacing:1px;font-size:15px;color:#f3e7cf;background:rgba(122,28,28,0.86);border:1px solid rgba(243,231,207,0.35);box-shadow:0 2px 14px rgba(0,0,0,0.55);pointer-events:none;';
        document.body.appendChild(banner);
      }
      banner.textContent = `⚔️ ${ev.name} stirs once more!`;
      banner.style.display = 'block';
      clearTimeout(bossupBannerTimer);
      bossupBannerTimer = setTimeout(() => { banner.style.display = 'none'; }, 4000);
      sfx.bell();
      break;
    }
    case 'carve': {
      if (ev.carving) {
        store.dreyCarvings.push(ev.carving);
        if (store.dreyCarvings.length > 12) store.dreyCarvings.shift();
        if (store.currentZoneId === 'drey') fx.spawnCarvings(store.dreyCarvings);
      }
      break;
    }
    case 'shrine': ui.updateShrineProgress(ev.progress, ev.goal); break; // live bar for anyone watching
    case 'shrineBloom': sfx.levelup(); ui.toast('✨ The Acorn Shrine bloomed. The Drey is blessed!'); break;
    case 'swing': {
      if (ev.id === store.myId) break;
      const rp = store.remotePlayers.get(ev.id) || store.companions.get(ev.id); // #43: companions swing too
      if (rp) rp.attackAnimT = 0;
      // THE WEAPONS BUILD: another player's melee combo plays the bite finisher on its third swing within
      // 2.5 s, the way main.js mirrors the local player's (the server owns the bonus); the count is this
      // client's own, from the swings it saw
      const prp = store.remotePlayers.get(ev.id);
      if (prp) {
        const wb = prp.data && prp.data.eq && prp.data.eq.w ? BASES[prp.data.eq.w[0]] : null;
        const now = performance.now();
        if (!(wb && (wb.aoe || wb.ranged))) {
          if (now - (prp.comboAt || 0) > 2500) prp.comboHits = 0;
          prp.comboAt = now;
          if ((prp.comboHits = (prp.comboHits || 0) + 1) >= 3) { prp.comboHits = 0; prp.abilityKind = 'bite'; prp.abilityAnimT = 0; }
        }
      }
      break;
    }
    case 'coko': { // #43: a companion was knocked out — a small puff where it fell (removal via 'co')
      const cc = store.companions.get(ev.id);
      if (cc) {
        const g = cc.entity.group.position;
        fx.spawnDamageNumber(g.x, g.y + 1.6, g.z, '★ down!', '#ff9a5a', true);
        sfx.hurt();
      }
      break;
    }
    case 'ability': {
      // WP-5B: a remote squirrel fired an ability ({k:'ability', id, ability, rot}) — trigger its
      // pose (main.js reads rp.abilityKind/abilityAnimT in the remote render loop). The local player
      // already played this optimistically in trySendAbility, so skip the echo of our own action.
      if (ev.id === store.myId) break;
      const rp = store.remotePlayers.get(ev.id);
      if (rp) { rp.abilityKind = ev.ability; rp.abilityAnimT = 0; }
      break;
    }
    case 'emote': {
      // #18: a squirrel started (emote set) or ended (emote null → sit cleared by move/action) a
      // social pose. Applies to EVERYONE including self — unlike 'ability' this isn't predicted
      // locally, so playing straight off the authoritative broadcast means a dead/blocking sender's
      // rejected emote simply never arrives (the server dropped it) and no pose plays. The render
      // loop reads emoteKind/emoteT; emoteT resets to 0 so the pose starts from the top.
      // LIVING DREY P2: ambient NPCs play poses too (a post emote, a pair greeting), and this
      // lookup did not know they existed — `tgt` came back undefined and the pose was dropped on
      // the floor. store.npcs shares the server's global nid() id space with players, so there
      // is nothing to disambiguate. (This is a CLIENT LOOKUP change, not a wire change: the
      // message shape and the emote strings are the ones players have always sent.)
      const tgt = ev.id === store.myId ? store.me : (store.remotePlayers.get(ev.id) || store.npcs.get(ev.id));
      // X-12: `v` (additive) is the server's nap-shape roll — 0 ball / 1 back-sprawl. Kept when the
      // emote CLEARS (ev.emote null) so the release ease decays out of the pose it was actually in.
      if (tgt) { tgt.emoteKind = ev.emote || null; tgt.emoteT = 0; if (ev.emote) tgt.emoteV = ev.v || 0; }
      // WP-4D: /joy throws confetti — reuse the quest-complete gold/green burst at the emoter, for
      // everyone watching (the pose itself is the multi-hop; this is the celebration on top).
      if (ev.emote === 'joy') {
        const ent = ev.id === store.myId ? store.me.entity : store.remotePlayers.get(ev.id)?.entity;
        if (ent) { const g = ent.group.position; fx.spawnQuestCompleteBurst(g.x, g.y + 1.4, g.z); sfx.ui(); }
      }
      break;
    }
    case 'hifive': {
      // WP-4B: a high-five connected — a celebratory spark at the contact midpoint + a chirp, for
      // everyone nearby (both clappers already got their synced 'highfive' pose via 'emote' evs).
      // Additive ev.k — a stale client with no case here simply ignores it (see the PROTO 17 note).
      fx.spawnQuestCompleteBurst(ev.x, (ev.elev || 0) + 1.3, ev.z);
      sfx.ui();
      break;
    }
    case 'bonk': {
      // #41 friendly slap: pure comedy, zero damage — a squash pulse, a "boop!"
      // floater, a soft chirp, and (if it was YOU who got bonked) a tiny camera nudge.
      const ent = ev.id === store.myId ? store.me.entity : store.remotePlayers.get(ev.id)?.entity;
      if (ent) {
        store.bonkPulses.push({ group: ent.group, t: 1 });
        const pos = ent.group.position;
        fx.spawnDamageNumber(pos.x, pos.y + 2.0, pos.z, 'boop!', '#ffd280');
        sfx.ui();
      }
      if (ev.id === store.myId) store.camShake = Math.max(store.camShake, 0.12);
      break;
    }
    case 'jump': {
      if (ev.id === store.myId) break;
      const rp = store.remotePlayers.get(ev.id);
      if (rp && ev.flip) {                                     // THE FLIP: a second push off the air, and the turn
        rp.jumpVel = rp.jumping ? flipVy(rp.jumpVel) : FLIP_V; rp.jumping = true;
        rp.flipAt = performance.now(); rp.flipWay = ev.flip < 0 ? -1 : 1;
        break;
      }
      if (rp && ev.up) {                                       // THE HOLD: they kept Jump down, so the push went on
        if (rp.jumping) { rp.jumpVel += HOLD_V * ev.up; if (rp.leaping) rp.leapFlight = (performance.now() - rp.leapStart) / 1000 + 2 * Math.max(0, rp.jumpVel) / GRAVITY + 0.25; }
        break;
      }
      // Locomotion P2: a charged jump (ev.ch, 0..1) launches a remote with a proportionally higher
      // arc so its predicted trajectory matches the charged jumper's (+30% at full charge).
      if (rp && !rp.jumping) {
        rp.jumping = true; rp.jumpVel = JUMP_V * (1 + 0.30 * (Number(ev.ch) || 0));
        // LEAP: `lp:1` marks a leap (server handleJump); the remote plays the stretched pose off the
        // same 0 → 1 clock main.js runs for the local player. Position and heading still come from
        // the snapshots — nothing here moves the body. Absent lp (a plain jump) → no pose change.
        rp.leaping = !!ev.lp;
        rp.leapStart = performance.now();
        rp.leapFlight = 2 * rp.jumpVel / GRAVITY;
        rp.leapPhase = 0;
        rp.leapLandedAt = 0;
      }
      break;
    }
    case 'dash': {
      // WP-4F: Burrow Dash is server-authoritative (no local prediction of the
      // burst itself — the position correction rides the next 's' snapshot's
      // >4-unit desync check), so unlike 'jump' this does NOT self-skip: the FX/
      // sfx here are the only feedback the dasher (and everyone nearby) gets.
      const ent = ev.id === store.myId ? store.me.entity : store.remotePlayers.get(ev.id)?.entity;
      if (ent) fx.spawnDashBurst(ent.group.position.x, ent.group.position.y, ent.group.position.z, ev.rot);
      sfx.jump(); // reuse the jump whoosh — both are short movement bursts, no new synth voice needed
      break;
    }
    case 'climb': {
      // Locomotion P1: latch / unlatch transition. The server owns p.elev, so every transition
      // carries the authoritative {x,z,elev} to snap to — the client's between-snapshot climb
      // prediction never accumulates drift. Steady-state remote climb pose rides the 9th snapshot
      // element (set on rp.climbing above); this event is the immediate snap + feedback.
      if (ev.id === store.myId) {
        if (ev.no) { dropLedge(store.me, performance.now()); break; }
        if (ev.on && ev.round && Array.isArray(ev.pull)) {
          applyRound(store.me, ev, performance.now());
          store.me.jumping = false; store.me.jumpY = 0; store.me.jumpVel = 0; store.me.fallFrom = null;
        } else if (ev.on && Array.isArray(ev.pull)) {
          store.me.climbRound = null;
          // fix/climbing: THE PULL-UP. The server is moving us over the lip onto the platform along
          // shared/climbpath.js climbPullPath; play the identical path from the same two ends.
          applyPull(store.me, ev.pull, performance.now()); // (its sound is the landing's, at the end)
        } else if (ev.on) {
          store.me.climbing = true;
          store.me.climbDir = 0; store.me.climbRound = null;
          store.me.jumping = false; store.me.jumpY = 0; store.me.jumpVel = 0; store.me.fallFrom = null; // cancel any arc
          applyLatch(store.me, ev, store.dungeon, store.currentZoneId); // on the path round the drawn bark, holding the server's cell
          // RETIRED (§2.6): the `climb` tip. Beat 7 (tutClimb) teaches the latch, the climb and
          // the glide off the perch on three lit cards, and this very event is what completes the
          // first of them (main.js's frame watcher → coach.note('climb', …)).
          sfx.jump();
        } else {
          store.me.climbing = false; store.me.climbDir = 0; store.me.climbPull = null; store.me.climbCol = null; store.me.climbRound = null;
          if (Number.isFinite(ev.x)) { store.me.x = ev.x; store.me.z = ev.z; store.me.y = ev.elev || 0; }
          if (ev.knocked) { ui.toast('💥 Knocked off the wall!'); store.camShake = Math.max(store.camShake, 0.18); }
          if (ev.walljump) {
            // Locomotion P2 (WP-2B): a wall-jump kicked us off the trunk. Play a small hop-arc so
            // the launch reads; if the server re-latched a far column, its immediate {climb,on:1}
            // clears this jump, otherwise the arc becomes a normal (non-lethal) fall + rescue.
            // fix/climbing (the climb audit's bug 3): the event is the KICKED spot now, and the kick
            // from the bark out to it is played on the drawn body (climbmove.js applyKick).
            applyKick(store.me, ev, performance.now());
            store.me.jumping = true; store.me.jumpVel = 3.0; store.me.jumpY = 0; store.me.fallFrom = store.me.y;
            store.me.canGlideUntil = performance.now() + 900; // P3: the server's wall-jump airborne window — a glide can open off the kick
            coach.field('walljump'); // a field card — the nook has one trunk, so the chain never reaches this
            sfx.jump();
          } else {
            store.me.climbReadyAt = performance.now() + 400; // don't instantly re-grab the wall we just left
            // THE TOP-OUT AND THE DISMOUNT, made visible. Both are additive flags on this same
            // event (server/game.js tickPull / dismountClimb): `up` means the pull-up just set
            // you down on the platform (fix/climbing: the move itself played along the shared path), `hop` that you let go and stepped back off the foot.
            // Each drives a short LEAP pose — the game's existing "a body left a surface and
            // arrived somewhere" animation — so the transition is a move rather than a teleport,
            // and an older server that sends neither flag behaves exactly as it did.
            if (ev.up || ev.hop) {
              store.me.leaping = false;
              store.me.leapLandedAt = performance.now(); // plays the leap's own landing settle over LEAP_LAND_BLEND_MS
              sfx.jump();
            }
          }
        }
        break;
      }
      const rp = store.remotePlayers.get(ev.id);
      if (rp) {
        rp.climbing = !!ev.on;
        // fix/climbing: a remote pull-up moves on the snapshots like any other climb; this only tells
        // the pose to let go of the bark and face where the body is going until it lands.
        if (ev.on && Array.isArray(ev.pull) && !ev.round) {   // (the hop to the bark on the way round keeps the climbing pose)
          const [x0, z0, e0, x1, z1, e1] = ev.pull;
          const path = climbPullPath({ x: x0, z: z0, elev: e0 }, { x: x1, z: z1, elev: e1 });
          rp.climbPullUntil = performance.now() + path.T * 1000 + 250; rp.climbPullMs = path.T * 1000;
          rp.climbPullRot = Math.hypot(x1 - x0, z1 - z0) > 0.05 ? Math.atan2(x1 - x0, z1 - z0) : null;
        } else rp.climbPullUntil = 0;
        // Stamped with estimated server-now so the sample sorts correctly among snapshot
        // samples; pushSample's monotonicity guard resets the buffer if it can't.
        if (Number.isFinite(ev.x)) { pushSample(rp.buffer, { t: playout.estNow(performance.now()), x: ev.x, z: ev.z, rot: rp.buffer.length ? rp.buffer[rp.buffer.length - 1].rot : 0, moving: false, e: ev.elev || 0 }); }
        if (ev.knocked && rp.entity) store.bonkPulses.push({ group: rp.entity.group, t: 1 });
      }
      break;
    }
    case 'ride': {
      // feat/zip-slide: a squirrel got on or off the zip line or the slide. For the local player, on:1
      // starts the ride (main.js moves the body along shared/rides.js rideAt from now, the server's
      // own clock running the same function); on:0 ends it where the server says: at the bottom, or
      // a dropped zip rider's fall (main.js starts it at once on Jump; this catches a drop it did not
      // start), or a forced let-go. Remotes: the pose only (the snapshot carries where they are).
      if (ev.id === store.myId) {
        if (ev.on) {
          const r = rideById(store.dungeon, ev.ride);
          if (r) { store.me.ride = { r, at: performance.now(), kind: r.kind }; store.me.jumping = false; store.me.jumpY = 0; store.me.jumpVel = 0; store.me.gliding = false; store.me.climbing = false; }
        } else if (store.me.ride || store.me.rideEnding) {
          const was = store.me.ride || store.me.rideEnding;
          store.me.ride = null; store.me.rideEnding = null;
          if (ev.how === 'drop') {
            if (!store.me.jumping) { store.me.jumping = true; store.me.jumpVel = 0; store.me.jumpY = 0; store.me.fallFrom = store.me.y; }
          } else {
            store.me.x = ev.x; store.me.z = ev.z; store.me.y = ev.elev;
            store.me.jumping = false; store.me.jumpY = 0; store.me.jumpVel = 0;
            if (ev.how === 'end' && was.kind === 'slide') store.me.rideHopAt = performance.now();   // the slide's little hop (visual)
          }
        }
        break;
      }
      const rr = store.remotePlayers.get(ev.id);
      if (rr) {
        rr.ride = ev.on ? (ev.kind || 'zip') : null;
        if (ev.on) { rr.jumping = false; rr.gliding = false; }
        if (!ev.on && Number.isFinite(ev.x)) pushSample(rr.buffer, { t: playout.estNow(performance.now()), x: ev.x, z: ev.z, rot: rr.buffer.length ? rr.buffer[rr.buffer.length - 1].rot : 0, moving: false, e: ev.elev || 0 });
      }
      break;
    }
    case 'glide': {
      // Locomotion P3: glide transitions. For the local player the on:0 matters most — the SERVER
      // force-ends a glide (stamina 0, a rejected altitude report) and this drops the pose +
      // reduced gravity immediately (main.js's arc keeps running as a normal fall → 'fell' on
      // landing reconciles). Steady-state remote pose rides the 10th snapshot element; this event
      // is the immediate transition + feedback.
      if (ev.id === store.myId) {
        if (!ev.on && store.me.gliding) {
          store.me.gliding = false; store.me.glidePitch = 0;
          if (ev.forced) { store.me.glideNeedsRepress = true; ui.toast('🪂 The glide gives out!'); } // stamina spent (or the air refused you) — you fall
        }
        break;
      }
      const grp = store.remotePlayers.get(ev.id);
      if (grp) {
        grp.gliding = !!ev.on;
        if (ev.on && !grp.jumping) { grp.jumping = true; grp.jumpVel = 0; } // hold the remote in the air while its glide pose plays
      }
      break;
    }
    case 'block': {
      // ARM WEAPONS P2: a remote squirrel raised or dropped its guard. The server sends this only
      // on a TRANSITION (handleMove would otherwise storm the zone for the whole duration of a held
      // block), so this is purely the instant — the 11th snapshot element carries the steady state
      // and reconciles anything this drops. Same event/element pairing as climb and glide above.
      //
      // The LOCAL player is deliberately not handled: store.me.blocking is driven by the key/touch
      // guard in main.js and is what produced this broadcast in the first place. Feeding it back
      // would trade a locally-instant guard for a round-trip one, and the server's own refusals
      // (stamina floor) are a pre-existing local-prediction gap that this lane does not widen.
      if (ev.id === store.myId) break;
      const brp = store.remotePlayers.get(ev.id);
      if (brp) brp.blocking = !!ev.on;
      break;
    }
    case 'proj': {
      const shooter = ev.id === store.myId ? store.me.entity?.group.position : store.remotePlayers.get(ev.id)?.entity.group.position;
      const tgt = store.enemies.get(ev.tid)?.entity.group.position;
      if (shooter && tgt) fx.spawnProjectile(shooter, tgt, ev.proj);
      break;
    }
    case 'boom': {
      const ent = ev.id === store.myId ? store.me.entity : store.remotePlayers.get(ev.id)?.entity;
      if (ent) {
        fx.spawnBoomerang(ent.group.position.x, ent.group.position.y, ent.group.position.z, ev.rot, ev.range || 7);
        // the boomerang leaves the hand while it's airborne, then reappears on return.
        // ARM WEAPONS: routed through grip.js's setter instead of writing `.visible` directly,
        // because the POSE now hides the same mesh too (climb / glide / naps / emotes). Two owners
        // of one boolean race: throw, then start climbing inside the 720 ms window, and this timer
        // would pop a sword back into a paw that is on the bark. The setter tracks the two reasons
        // separately and the mesh shows only when neither holds, so the ordering stops mattering.
        // The entity is captured (not the mesh) on purpose — applyGear can replace weaponMesh
        // mid-flight on an inventory settle, and the un-throw must clear the flag on whatever is
        // in the paw when the timer fires, not on a disposed mesh.
        if (ent.weaponMesh) {
          setWeaponThrown(ent, true);
          setTimeout(() => setWeaponThrown(ent, false), 720); // ~matches the boomerang arc (dur 0.7s)
        }
      }
      break;
    }
    case 'chest': {
      const c = store.chests.get(ev.id);
      if (c) {
        const wasOpen = c.data.active === false;
        c.data.active = ev.active;
        entities.setChestOpen(c.mesh, !ev.active);
        // ONBOARDING P2 (2.3): a chest opening is now an EVENT. The burst is world-space and
        // fires for everyone in the zone — it belongs to the box, not to the opener, so a
        // party-mate sees the pop too and the respawn (`active: true`) stays silent. The
        // sound stays opener-only, as `loot()` was: a stranger's chest across the nook must
        // not chirp in your ear. Guarded on the transition so a late-joiner's initial state
        // sync (which arrives as a plain snapshot, not an `ev`) can never re-fire it.
        if (!ev.active && !wasOpen) {
          const p = c.mesh.position;
          fx.spawnQuestCompleteBurst(p.x, p.y + 0.55, p.z);
          cue(ev.by === store.myId ? store.me.entity : store.remotePlayers.get(ev.by)?.entity, 'fling');
          if (ev.by === store.myId) sfx.chestOpen();
        }
      }
      break;
    }
    case 'aggro': {
      if (ev.by !== store.myId) break; // only alert when something locks onto ME
      store.fightAt = performance.now(); // main.js inFight
      const en = store.enemies.get(ev.id);
      if (en) {
        faceEvent(store.me.entity, 'aggro', en.entity.group); // the face turns to the thing that locked on (main.js lookTargetFor)
        const g = en.entity.group.position;
        fx.spawnDamageNumber(g.x, g.y + 1.9, g.z, '!', '#ff5040', true);
        sfx.telegraph();
      }
      break;
    }
    case 'hit': {
      // whoever bit a player is seen to do it: a lunge at them (strike.js)
      if (ev.kind === 'p' && ev.by && store.enemies.get(ev.by)) {
        const b = store.enemies.get(ev.by), p = b.entity.group.position, q = ev.tid === store.myId ? store.me : store.remotePlayers.get(ev.tid)?.entity.group.position;
        if (q) { const d = Math.hypot(q.x - p.x, q.z - p.z) || 1; if (d < 4) strike.lunge(b, (q.x - p.x) / d, (q.z - p.z) / d); }
      }
      if (ev.kind === 'e') {
        const en = store.enemies.get(ev.tid);
        if (en) strike.later(untilContact(en), () => {
          const g = en.entity.group.position, big = en.entity.size || 1, up = 0.8 * (big - 1);   // (a big body is hit higher and nearer its hide)
          if (ev.crit) {
            fx.spawnDamageNumber(g.x, g.y + 1.5 + up * 1.6, g.z, `${ev.dmg}!`, '#ff9820', true);
            sfx.crit();
          } else {
            fx.spawnDamageNumber(g.x, g.y + 1.4 + up * 1.6, g.z, `${ev.dmg}`, '#ffd060');
            const at = store.hear?.(g.x, g.z); // over there, if the fight is over there
            if (at) sfx.hitEnemy(at);
          }
          en.hitT = ev.crit ? 1.4 : 1; // crits squash harder
          // STRIKES (strike.js): the star, the chips and the recoil, away from whoever is nearest to have thrown it.
          // The wire does not say who; a swing of yours in the last half second, in reach, is taken as yours.
          const mine = performance.now() - (store.me.swungAt || 0) < 600 && Math.hypot(g.x - store.me.x, g.z - store.me.z) < 12;
          const ry = en.entity.group.rotation.y;
          let hx = -Math.sin(ry), hz = -Math.cos(ry);
          if (mine) { const d = Math.hypot(g.x - store.me.x, g.z - store.me.z) || 1; hx = (g.x - store.me.x) / d; hz = (g.z - store.me.z) / d; }
          strike.struck(en, hx, hz, !!ev.crit);
          { const out = 0.15 - bossPad(en.data.type); strike.land(g.x + hx * out, g.y + 0.6 + up, g.z + hz * out, { crit: !!ev.crit, dx: hx, dz: hz, size: en.data.boss ? 1.5 : 1 }); }
          if (mine) { store.fightAt = performance.now(); store.me.hitStop = ev.crit ? strike.STRIKE.critStop : strike.STRIKE.stop; store.camShake = Math.max(store.camShake || 0, ev.crit ? 0.16 : 0.06); }
        });
      } else if (ev.kind === 'c') {
        // #43: a companion body-blocked a blow for its owner — floater over the sqwarrior
        const cc = store.companions.get(ev.tid);
        if (cc) { fx.spawnDamageNumber(cc.entity.group.position.x, cc.entity.group.position.y + 1.7, cc.entity.group.position.z, `-${ev.dmg}`, '#ffb060'); faceEvent(cc.entity, 'hurt'); }
      } else if (ev.tid === store.myId) {
        store.fightAt = performance.now();
        if (ev.blocked) {
          // WP-5D: the hit landed on a raised block — flash the shield rim (main.js's
          // animate() loop reads store.shieldFlashAt), soften the shake, and tint the
          // (already server-reduced) damage number cool to read as "absorbed".
          store.shieldFlashAt = performance.now();
          fx.spawnDamageNumber(store.me.x, store.me.y + 1.8, store.me.z, `-${ev.dmg}`, '#9ad0ff');
          store.camShake = Math.min(0.4, 0.12 + ev.dmg * 0.008);
          sfx.ui();
        } else {
          fx.spawnDamageNumber(store.me.x, store.me.y + 1.8, store.me.z, `-${ev.dmg}`, '#ff6050');
          store.camShake = Math.min(0.7, 0.25 + ev.dmg * 0.012);
          sfx.hurt();
          if (store.me.entity) store.me.entity.startledAt = performance.now(); // MOTION: the tail puffs up (motion.js), a render-only stamp
          faceEvent(store.me.entity, 'hurt'); // SQWIRL BODY: the wince (face.js)
          { const b = ev.by && store.enemies.get(ev.by), q = b && b.entity.group.position; // on the side it came from
            const d = q ? Math.hypot(q.x - store.me.x, q.z - store.me.z) || 1 : 1;
            strike.bitten(store.me.x + (q ? (q.x - store.me.x) / d * 0.75 : 0), store.me.y + 0.4, store.me.z + (q ? (q.z - store.me.z) / d * 0.75 : 0)); }
        }
      } else {
        const rp = store.remotePlayers.get(ev.tid);
        if (rp) { fx.spawnDamageNumber(rp.entity.group.position.x, rp.entity.group.position.y + 1.8, rp.entity.group.position.z, `-${ev.dmg}`, '#ff9080'); if (!ev.blocked) rp.entity.startledAt = performance.now(); } // MOTION: a hit peer's tail puffs up too, off the event every client already gets
        if (rp && !ev.blocked) faceEvent(rp.entity, 'hurt'); // other players wince too, from the same event
      }
      break;
    }
    case 'vulnhit': {
      // WP-5E (client floater only — the vuln TABLE + damage multiplier live server-side
      // in damageEnemy): a hit landed on an enemy susceptibility (mult>1) or resistance
      // (mult<1). Pop a small text floater over the enemy, same family as damage numbers.
      const en = store.enemies.get(ev.tid);
      if (en) strike.later(untilContact(en), () => {
        const g = en.entity.group.position;
        const strong = ev.mult > 1;
        fx.spawnDamageNumber(g.x, g.y + 2.0, g.z, strong ? 'CRACKED!' : 'resisted', strong ? '#ff7a1e' : '#9aa8c0', strong);
        if (strong) sfx.crit();
      });
      break;
    }
    case 'kill': {
      const en = store.enemies.get(ev.id);
      if (en && !en.data.dead) {
        en.data.dead = true;
        const wait = untilContact(en);
        en.dying = strike.DIE + wait; // the pop, handled in the loop, once the blow is seen to land
        strike.later(wait, () => {
          const q = en.entity.group.position;
          if (en.data.boss) strike.pop(q.x, q.y + 0.6 * (en.entity.size || 1), q.z, 2.2 * Math.sqrt(en.entity.size || 1));
          else strike.later(strike.DIE * 0.86, () => { if (en.data.dead) strike.pop(q.x, q.y + 0.4, q.z, 1); }); // where it comes down
          fx.spawnDamageNumber(q.x, q.y + 1.2, q.z, '☠', '#c0c0d0');
          if (en.data.boss) sfx.bossRoar();
          else { const at = store.hear?.(q.x, q.z); if (at) sfx.kill(at); }
        });
        // SAVE THIS SQWIRL, nudge 2 of 2. Fired on ANY boss death this client witnessed rather
        // than only on `ev.by === store.myId`: a boss fight seals the zone, so being here to
        // receive this frame means being in the fight, and a guest whose party member landed the
        // last hit earned the same moment. `en.data.boss` is the flag entities.js already draws
        // the big red nameplate from, so no new field crosses the wire for this.
        if (en.data.boss) nudgeClaim('boss');
      }
      hud.updateBossBar();
      break;
    }
    case 'seal': {
      let banner = document.getElementById('zone-seal-banner');
      if (ev.on) {
        if (!banner) {
          banner = document.createElement('div');
          banner.id = 'zone-seal-banner';
          banner.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:60;padding:7px 20px;border-radius:999px;font-family:var(--font-display,sans-serif);letter-spacing:1px;font-size:15px;color:#f3e7cf;background:rgba(122,28,28,0.86);border:1px solid rgba(243,231,207,0.35);box-shadow:0 2px 14px rgba(0,0,0,0.55);pointer-events:none;';
          document.body.appendChild(banner);
        }
        banner.textContent = `🔒 SEALED: ${ev.name || 'boss fight in progress'}`;
        banner.style.display = 'block';
        if (sfx.bossRoar) sfx.bossRoar();
      } else if (banner) {
        banner.style.display = 'none';
      }
      break;
    }
    case 'e+': entities.spawnEnemy(ev.e); break;
    case 'e~': {
      const en = store.enemies.get(ev.e.id);
      if (en) {
        entities.reviveEnemy(en, ev.e.x, ev.e.z, ev.e.hp);
        en.data.burrowed = !!ev.e.burrowed;
        en.entity.group.visible = !ev.e.dead && !ev.e.burrowed; // P6a-fix: hide/show on burrow
      } else entities.spawnEnemy(ev.e);
      break;
    }
    case 'die':
      if (ev.id === store.myId) {
        store.me.dead = true;
        ui.closeTalk();
        coach.field('death'); // a field card — §2.4 declined a scripted death, so this is a REAL one
        el('death-overlay').style.display = 'flex';
        sfx.death();
        setMusicMoment('death');
      }
      break;
    case 'respawn':
      if (ev.p.id === store.myId) {
        store.me.dead = false;
        store.me.x = ev.p.x;
        store.me.z = ev.p.z;
        store.me.y = ev.p.elev || 0;
        store.me.hp = ev.p.hp;
        store.me.maxHp = ev.p.maxHp;
        el('death-overlay').style.display = 'none';
        setMusicMoment('respawn');
        hud.updateStatsUI({});
      } else {
        const rp = store.remotePlayers.get(ev.p.id);
        if (rp) {
          rp.data.dead = false;
          rp.entity.group.visible = true;
          rp.buffer = [{ t: playout.estNow(performance.now()), x: ev.p.x, z: ev.p.z, rot: 0, moving: false, e: ev.p.elev || 0 }];
          rp.entity.group.position.set(ev.p.x, ev.p.elev || 0, ev.p.z);
          rp.tag.redraw(1);
        }
      }
      break;
    case 'lvl':
      faceEvent(ev.id === store.myId ? store.me.entity : store.remotePlayers.get(ev.id)?.entity, 'happy'); // SQWIRL BODY: a level is a happy face
      // LEVEL UP (levelup.js): the sqwirl itself glows, a light pools at its feet, a ring blooms and
      // sparkles spiral up, peaking with the chime and the banner. Everyone in the zone sees it: full
      // size on your own screen, smaller and quieter on someone else's.
      levelup.celebrate(ev.id === store.myId ? store.me.entity : store.remotePlayers.get(ev.id)?.entity, ev.id === store.myId);
      if (ev.id === store.myId) {
        el('levelup-banner').style.opacity = '1';
        setTimeout(() => { el('levelup-banner').style.opacity = '0'; }, 1800);
        fx.addChat('', `You reached level ${ev.level}!`, true);
        sfx.levelup();
        ui.toast(`⭐ Level ${ev.level}!`, 'toast-quest');
      } else {
        const rp = store.remotePlayers.get(ev.id);
        if (rp) {
          rp.data.level = ev.level;
          rp.tag.setText(entities.remoteTagText(rp.data)); // refresh the nameplate immediately (leaf and all)
          fx.addChat('', `${rp.data.name} reached level ${ev.level}!`, true);
        }
      }
      break;
    case 'acorn': {
      // pickup sparkle uses the acorn's last-known spot, so grab it before
      // setAcornActive clears/moves the entry (ev.x/z are only set on respawn).
      const acornEntry = store.acornIndex.get(ev.id);
      if (!ev.active && acornEntry) fx.spawnAcornSparkle(acornEntry.a.x, acornEntry.baseY + 0.15, acornEntry.a.z, !!acornEntry.a.golden);
      entities.setAcornActive(ev.id, ev.active, ev.x, ev.z);
      if (!ev.active && ev.by !== undefined) faceEvent(ev.by === store.myId ? store.me.entity : store.remotePlayers.get(ev.by)?.entity, 'happy'); // SQWIRL BODY: a pickup is a happy face
      if (!ev.active && ev.by === store.myId) {
        fx.spawnDamageNumber(store.me.x, store.me.y + 1.3, store.me.z, '+🌰', '#d0e860');
        // ONBOARDING P1 §7(ii) / §1b (1.12) — THE BIGGEST EARLY XP FAUCET WAS COMPLETELY SILENT.
        //
        // The nook's six acorns are 10 character XP each, picked up by a 1.4-unit automatic
        // proximity sweep — 60 XP, a full level, 32% of all XP in the zone, and MORE than the
        // entire four-quest tutorial chain combined — collected by walking near them with no
        // input at all. The client spawned a '+🌰' and played a sound; the XP was never shown.
        // So the single most likely trigger for a new player's first level-up was walking over a
        // nut, at a random moment, for a reason nothing on screen explained. RuneScape's loop is
        // "stats going up in real time"; this was stats going up invisibly.
        //
        // NOT a nerf — a passive faucet along the path is good design, it rewards curiosity. The
        // fix is to SHOW THE NUMBER. (§11.6 flags the consequence honestly: once the XP is
        // visible some players will lap the nook instead of leaving. That is probably fine — the
        // one-way latch means once per character — but it is exactly what f5_out is for.)
        //
        // The 10/50 split mirrors game.js's `awardXp(p, a.golden ? 50 : 10)` by hand, because the
        // acorn event carries no xp field. Same duplication precedent as this file's JUMP_V,
        // which mirrors the server's melee constants for the same reason: kept in sync by hand
        // rather than paying a wire field for a number that has not changed since it was written.
        fx.spawnDamageNumber(store.me.x, store.me.y + 1.75, store.me.z, `+${acornEntry?.a?.golden ? 50 : 10} XP`, '#ffd870');
        sfx.acorn();
      }
      break;
    }
    case 'node': {
      const n = store.nodes.get(ev.id);
      if (n) {
        n.data.active = ev.active;
        if (!ev.active) for (const rp of store.remotePlayers.values()) { const g = rp.entity.group.position; if (Math.hypot(g.x - n.data.x, g.z - n.data.z) < 2.6) { cue(rp.entity, 'rummage'); break; } } // somebody else picked it
        entities.setNodeActive(n, ev.active); // a berry bush keeps its leaves; only its berries go (actors.js poseBush)
        if (ev.x !== undefined) { // roaming respawn
          n.data.x = ev.x;
          n.data.z = ev.z;
          n.mesh.position.set(ev.x, anchorY(ev.x, ev.z, n.data.elev), ev.z); // tree world v2 (F32): a node up a tree regrows up the tree
        }
      }
      break;
    }
    case 'loot+': entities.spawnLoot(ev.loot); break;
    case 'loot-': {
      const l = store.loots.get(ev.id);
      if (l) {
        ctx.scene.remove(l.marker);
        store.loots.delete(ev.id);
      }
      if (ev.by === store.myId) {
        sfx.loot();
        coach.note('pickup'); // the walk-over aside (coach.js ASIDE): a drop picked up is its lesson done
      }
      if (ev.by !== undefined) faceEvent(ev.by === store.myId ? store.me.entity : store.remotePlayers.get(ev.by)?.entity, 'happy'); // SQWIRL BODY
      break;
    }
    case 'eq': {
      if (ev.id === store.myId) break; // handled via inv message
      const rp = store.remotePlayers.get(ev.id);
      if (rp) dress(rp.entity, ev.eq || {});
      break;
    }
    case 'look': {
      // THE CHEEKS LANE: a look that only moves the pouches (cargo cheeks) eases the head's pouch
      // weight on the sqwirl already drawn, with a chew, instead of rebuilding it (actors.js restyleCheeks)
      if (ev.id === store.myId) {
        const restyled = restyleCheeks(store.me.entity, state.myLook, ev.look);
        state.myLook = ev.look;
        if (!restyled) ctx.rebuildMySquirrel();
      } else {
        const rp = store.remotePlayers.get(ev.id);
        if (rp && restyleCheeks(rp.entity, rp.data.look, ev.look)) rp.data.look = ev.look;
        else if (rp) {
          const pos = rp.entity.group.position.clone();
          const eq = rp.data.eq;
          ctx.scene.remove(rp.entity.group); disposeActor(rp.entity.group);
          rp.data.look = ev.look;
          const sq = createSquirrel(ev.look);
          applyGear(sq, eq || {});
          const tag = createNameTag(entities.remoteTagText(rp.data), '#f0d8a0');
          tag.sprite.position.y = 1.7;
          sq.group.add(tag.sprite);
          sq.group.position.copy(pos);
          ctx.scene.add(sq.group);
          rp.entity = sq;
          rp.tag = tag;
        }
      }
      break;
    }
    case 'tele':
      omens.begin(ev.x, ev.z, ev.r, ev.ms, store.enemies.values());
      sfx.telegraph();
      break;
    case 'spit': fx.spawnDamageNumber(ev.x, entityY(ev.x, ev.z) + 1, ev.z, '☣', '#80e060'); break;
    // W10-B/E8 — Skyreaver's shadow sweeps an exterior Elderwood tier: a soft dark blob crosses
    // the ground + a sharp alarm-chirp. Dread by silhouette, ZERO damage (the server sends no hit).
    // Additive ev.k — a stale client with no case here simply ignores it (no PROTO bump).
    case 'shadowpass':
      fx.spawnShadowPass(ev.dir || 0, ev.ms || 2600);
      sfx.alarmChirp();
      break;
    // W10-B/E10 — Longshadow's stalking presence on the Scarp: a low shape slips between the rocks
    // + a pebble-skitter alarm. Dread by suggestion, ZERO damage. Reuses the shadow-pass fx (a
    // quicker, low crossing) + the alarm chirp. Additive ev.k — stale clients ignore it.
    case 'stalk':
      fx.spawnShadowPass(ev.dir || 0, ev.ms || 1800);
      sfx.alarmChirp();
      break;
    // LIVING DREY P2 — an ambient NPC says something unprompted: a speech bubble over its head
    // and nothing else. Deliberately NOT fx.addChat: barks in the chat log would drown player
    // conversation, and the whisper work (X-2) established that the log is a scarce resource.
    // Client-local ⚙ "Ambient chatter" turns it off (there is no server state and no wire for
    // this — the frame still arrives, it just draws nothing).
    // Additive ev.k on the emote/stalk/shadowpass precedent: a stale client has no case here and
    // this switch has no `default`, so it ignores the frame silently. No PROTO bump.
    case 'bark':
      if (fx.ambientChatterOn()) fx.showSpeechBubble(ev.id, ev.text);
      break;
  }
}

// Route an incoming chat message: drop muted senders, log it, and (for local chat
// from someone visible in this zone) pop a speech bubble over their head + chitter.
// mutedPlayers lives at store.mutedPlayers (state.js) — main.js's /mute and /unmute chat commands
// write it optimistically, handleMuted below overwrites it with the server's list, this reads it;
// a Set, so mutation-in-place is safe across the module boundary without the reassignment hazard.
// X-10: since the server now filters muted senders out of the broadcast entirely (index.js), this
// check normally has nothing left to do — it still covers the optimistic window, and a message
// already in flight when the /mute was typed.
function handleChat(msg) {
  const system = msg.id === 0;
  if (!system && store.mutedPlayers.has((msg.name || '').toLowerCase())) return;
  // TOP SQWIRL: the 👑 prefix, decided HERE (against the holder name the server sent) rather than
  // inside fx.addChat, so fx.js does not have to import topsqwirl.js back through the chain it is
  // already imported by. System lines have no speaker and never carry one.
  fx.addChat(msg.name, msg.text, system, msg.scope, !!msg.guest, !system && topsqwirl.isTopSqwirl(msg.name));
  if (!system) fx.showSpeechBubble(msg.id, msg.text);
}

// X-2 WHISPERS: a private line, rendered into the chat log. No plain showSpeechBubble here: a
// public-style bubble over a squirrel's head reads as something said out loud to everyone nearby.
// (The phone HUD, behind its flag, draws the WHISPER form instead: a dashed balloon, on the two
// screens that received the whisper anyway. See phonehud.js onLine and fx.js createSpeechBubble.)
// The client-side mute Set gets the same courtesy handleChat gives it. Since X-10 the server is
// authoritative (game.js's whisperTo drops a muted sender's whisper before it leaves the process),
// so this check is now a belt-and-braces second line rather than the only one — it still covers the
// window between the optimistic local add and the server's {t:'muted'} answer.
function handleWhisper(msg) {
  if (msg.dir !== 'out' && store.mutedPlayers.has((msg.name || '').toLowerCase())) return;
  fx.addWhisper(msg.dir === 'out' ? 'out' : 'in', msg.name || '', msg.text || '', !!msg.guest, Number.isFinite(msg.id) ? msg.id : null);
}

// X-10: the server's mute list, verbatim. REPLACE rather than merge — this frame is the truth, and
// merging would let an optimistic entry the server refused (list full, bad name) survive forever.
// Rebuilt in place: store.mutedPlayers is a Set other modules hold a live reference to, so
// reassigning it here would leave main.js and handleChat reading the old object.
function handleMuted(msg) {
  store.mutedPlayers.clear();
  for (const n of Array.isArray(msg.list) ? msg.list : []) store.mutedPlayers.add(String(n).toLowerCase());
}

// The structured send seam for the click-to-select → "whisper" action (spec X-2 §5, pairs with
// W-E2). The chat box's own `/w <name> <message>` rides {t:'chat'} into the server's slash-command
// parser; this is the same feature's non-typed door, and both converge on game.whisperTo.
export function sendWhisper(to, text) {
  netSend({ t: 'whisper', to: String(to || ''), text: String(text || '') });
}
