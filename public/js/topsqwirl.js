// TOP SQWIRL — the client half of the crown.
//
// ONE NAME IS THE TRUTH. The server sends {t:'topsqwirl', from, to} on a handoff and
// {t:'topsqwirl', to, quiet:1} on join; this module keeps the resulting `holder` name and every
// surface reads it from here. The `top:1` flag that rides publicPlayer is a SEED, not the source:
// publicPlayer is only sent when a player comes into view, so a handoff that happens while you are
// already looking at somebody would never update it. Using the live name for rendering and the
// flag only for the first frame is what keeps the badge, the nameplate, the leaderboard row and
// the chat prefix from ever disagreeing.
//
// WHY A POLLING SYNC RATHER THAN EVENT WIRING. sync() runs once per frame and reconciles what is
// attached against who the holder is. That looks lazier than hooking spawnRemotePlayer, the look
// rebuild, zone load, respawn and the handoff message individually — and it is, deliberately: the
// entity a badge hangs on is REPLACED wholesale on a look change (net.js's 'look' branch builds a
// new squirrel and drops the old group), so any registry keyed by player id goes stale on a
// haircut. The reconcile checks the badge's actual parent every frame and re-attaches itself, so
// there is no spawn path anybody can add later that forgets to tell the crown. The cost is a map
// lookup per visible player per frame, against a set bounded by one zone's population.
import * as THREE from 'three';
import { createTopSqwirlBadge } from './actors.js';
import { store } from './state.js';
import * as fx from './fx.js';
import * as ui from './ui.js';

export const TOP_TITLE = 'Top Sqwirl'; // the words, in one place (nameplate + tests read this)
export const TOP_CROWN = '👑';         // the glyph, likewise (leaderboard row + chat prefix)

// How high above the feet the badge floats. The nameplate sits at 1.7 with its anchor at the
// BOTTOM edge (sprite.center 0.5,0) and stands ~0.65 world units tall, so 2.45 clears a one-line
// plate with a little air; a two-line plate (the holder's, which gains a "Top Sqwirl" line) is
// ~0.92 tall and the badge is lifted to match so the crown never sits on the text.
const BADGE_Y = 2.45;
const BADGE_Y_TWO_LINE = 2.72;

const BOB_AMP = 0.062;   // metres of vertical bob
const BOB_HZ = 0.26;     // slow — an idle float, not a bounce
const SPIN_RATE = 0.55;  // radians/sec: a lazy turn that shows the crown from every angle
const FADE_SECS = 0.5;   // how long a newly-won badge takes to appear

let ctx = null;          // { scene } — main.js owns the live THREE scene
let holder = null;       // the current Top Sqwirl's NAME, or null
const badges = new Map();// key ('me' | remote player id) -> { group, parent, t, fade }

export function init(context) { ctx = context; }

export function topSqwirlName() { return holder; }
export function isTopSqwirl(name) { return !!holder && !!name && name === holder; }

// prefers-reduced-motion, read at USE time rather than cached: the OS setting can change while
// the tab is open, and title.js/titlefx.js both read it the same way.
function reduced() {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch { return false; }
}

// ---------------------------------------------------------------------------
// The handoff
// ---------------------------------------------------------------------------
// net.js routes {t:'topsqwirl'} straight here. `quiet` is the join sync: adopt the state, say
// nothing. Everything else is a real change of hands and gets the full ceremony.
export function onTopSqwirl(msg) {
  const to = msg?.to || null;
  const from = msg?.from || null;
  if (to === holder && !msg?.quiet) return; // a repeat of a change we already applied — ignore
  const quiet = !!msg?.quiet;
  // Burst the OUTGOING badge BEFORE the holder changes, so the leaves are spawned at the position
  // the badge is actually standing in. If the old holder is offline or in another zone there is
  // simply no badge to find, and nothing bursts — which is the correct nothing, not a special case.
  if (!quiet && from) burstBadgeOf(from);
  holder = to;
  if (quiet) { sync(0); return; }
  // The world toast. Deliberately the ordinary toast channel rather than a bespoke banner: this is
  // an announcement, not a state the HUD has to keep showing, and it stacks politely with the
  // toasts already on screen.
  if (to) ui.toast(`${TOP_CROWN} ${to} is the Top Sqwirl!`);
  sync(0);
  // The incoming badge fades in rather than popping. Set AFTER sync, which is what created it.
  const rec = badges.get(keyForName(to));
  if (rec) rec.fade = reduced() ? 1 : 0;
}

// Find whoever currently wears `name`'s badge and blow it apart. The leaves are spawned in WORLD
// space (the badge is a child of a moving squirrel, so its local position means nothing here).
function burstBadgeOf(name) {
  const key = keyForName(name);
  const rec = key && badges.get(key);
  if (!rec) return;
  if (!reduced()) {
    const p = new THREE.Vector3();
    rec.group.getWorldPosition(p);
    fx.spawnCrownLeaves(p.x, p.y, p.z);
  }
  drop(key);
}

// Which registry key is this name standing in right now, if any?
function keyForName(name) {
  if (!name) return null;
  if (store.me?.name === name) return 'me';
  for (const [id, rp] of store.remotePlayers) if (rp.data?.name === name) return id;
  return null;
}

// ---------------------------------------------------------------------------
// Attach / detach / animate
// ---------------------------------------------------------------------------
function attach(key, entity, tag) {
  const group = createTopSqwirlBadge();
  // A two-line plate ("Top Sqwirl" wrapped above the name) is taller, so the badge rides higher.
  const y = tag?.lines === 2 ? BADGE_Y_TWO_LINE : BADGE_Y;
  group.position.y = y;
  group.renderOrder = 9980; // under the nameplate (9990), over the world
  entity.group.add(group);
  // `t` is seeded randomly so two crowned squirrels standing together (a handoff in progress, or
  // a shard where the holder just changed) never bob and turn in lockstep.
  badges.set(key, { group, parent: entity.group, t: Math.random() * 10, fade: 1, baseY: y });
}

function drop(key) {
  const rec = badges.get(key);
  if (!rec) return;
  rec.parent.remove(rec.group);
  for (const m of rec.group.userData.mats || []) m.dispose();
  rec.group.traverse((o) => o.geometry?.dispose());
  badges.delete(key);
}

// Per-frame reconcile + animation. `dt` is real seconds; pass 0 to reconcile without animating.
export function update(dt = 0) {
  if (!ctx) return;
  sync(dt);
}

function sync(dt) {
  // 1. The player's own squirrel, then everyone visible. One shape for both, keyed by 'me' vs id.
  reconcile('me', store.me?.name, store.me?.entity, store.me?.tag);
  for (const [id, rp] of store.remotePlayers) reconcile(id, rp.data?.name, rp.entity, rp.tag);

  // 2. Anything whose player has gone (left the zone, logged out) is dropped here rather than
  //    from a removal hook, for the same self-healing reason the reconcile exists.
  for (const key of [...badges.keys()]) {
    if (key === 'me') { if (!store.me?.entity) drop(key); continue; }
    if (!store.remotePlayers.has(key)) drop(key);
  }

  if (dt <= 0) return;
  const still = reduced();
  for (const rec of badges.values()) {
    rec.t += dt;
    if (still) {
      // STATIC POSE. Not "slower" and not "no badge": a fixed three-quarter turn that shows the
      // nut and the crown at once, at the bob's midpoint. The title is information, so it must
      // still be legible; only the motion is removed.
      rec.group.rotation.y = 0.7;
      rec.group.position.y = rec.baseY;
    } else {
      rec.group.rotation.y = rec.t * SPIN_RATE;
      rec.group.position.y = rec.baseY + Math.sin(rec.t * Math.PI * 2 * BOB_HZ) * BOB_AMP;
    }
    if (rec.fade < 1) {
      rec.fade = Math.min(1, rec.fade + dt / FADE_SECS);
      for (const m of rec.group.userData.mats || []) m.opacity = rec.fade;
    }
  }
}

// One player, one frame: does what is attached match who wears the crown?
function reconcile(key, name, entity, tag) {
  if (!entity || !entity.group) { if (badges.has(key)) drop(key); return; }
  const should = isTopSqwirl(name);
  const rec = badges.get(key);
  // The badge's parent group is REPLACED on a look change, so a badge whose parent is no longer
  // this entity's group is stale even though the holder never changed. Re-attach rather than
  // leave a crown floating over a discarded mesh.
  if (rec && (!should || rec.parent !== entity.group)) drop(key);
  if (should && !badges.has(key)) attach(key, entity, tag);
  // The nameplate carries the words. setTitle is idempotent and early-returns when unchanged, so
  // this is safe to call every frame for every visible squirrel.
  tag?.setTitle?.(should ? TOP_TITLE : '');
  // A newly-titled plate may have grown a line; keep the badge above it.
  const r = badges.get(key);
  if (r && tag) {
    const want = tag.lines === 2 ? BADGE_Y_TWO_LINE : BADGE_Y;
    if (r.baseY !== want) { r.baseY = want; r.group.position.y = want; }
  }
}
