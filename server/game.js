
import crypto from 'node:crypto';
import { canMoveTo, TILE, tileToWorld, worldToTile, resolveHeight, randomFloorWorld, heightAtWorld, topHeightAt, groundBelow, layersAt, inDoorway, climbColumnAt, STEP_MAX, ZONE_DEFS, ZONE_EDGES, zoneDefOf, mulberry32, parseDepthsId, parseClimbId, hashStr, hasLineOfSight, findLandingSpot, isWalkableWorld, fallTargetOf, tileHazardAt, tileSlowMultAt, inSafeBubble } from '../shared/dungeon.js'; // parseDepthsId also feeds zonePayload's `landing` (WP-2A); fallTargetOf drives the W10-B fall-to-below routing; tileHazardAt/tileSlowMultAt = WP-C tile gameplay flags; ZONE_EDGES = the adjacency the periscope's relative hub exclusion reads (W12-B / atlas F2)

import { canEnemyReach, mobHeightAt, standHeightAt, besideSolid } from './reach.js';
import { solidAt } from '../shared/solids.js';
import { greetingFor, closingFor } from '../shared/storytalk.js'; // what people say as the story moves
import { rideById, rideAt, canBoard, RIDE } from '../shared/rides.js'; // feat/zip-slide: the zip line and the slide, one path model both sides read
import { leapSpeed, normaliseLeapDir, leapCapSpeed, LEAP_DRAIN, LEAP_WINDOW_PAD_MS, FLIP_WINDOW_MS, LEAP_AIR_STEER, flipLeapK, ARC_LAND_REACH, COYOTE_MS, STEP_OFF } from '../shared/locomotion.js';
import { openArc, flipArc, holdArc, liveArc, arcNoteMoved, arcShift, arcGlided, arcForcedLanding, arcTrack, arcCeiling, arcExpire, arcCapHeld, arcSettle, arcAllowsLanding, arcReachRadius, arcClampToReach, isLayerAt, arcStats, ARC_CARRY_S } from './jumparc.js'; // THE JUMP ARC, bounded (fix/leap-landing-check): where a body in the air can be, land, and come down
import { ledgeAt, GRAB_UP, GRAB_OUT } from '../shared/ledge.js';
import { hollowSlots, TREEFORM_UNLOCK } from '../shared/hollow.js'; // THE HOLLOW: the derived capacity (20, or 30 with 'treeform')
import { growHollow, moveInto, depositMany, takeFromBack } from './hollow.js'; // THE HOLLOW: every item move, as pure functions of the record
import { isTreeSquirrel, deriveLookForm } from './treeform.js'; // THE TREE CALLING: the glide's owner and the ONE writer of look.form
import { guestLabel } from '../shared/guestnames.js'; // GUEST PLAY: the 🍃 leaf, for the system lines that have no name field to decorate

import {
  BASES, RARITIES, itemPrice, itemStats, armorMitigation, invSlot,
  FIST_DMG_MIN, FIST_DMG_MAX, BASE_CRIT, CRIT_MULT, isLarderMaterial,
} from '../shared/items.js';
import { S, nid, send, sendTo, broadcastZone, broadcastAll, round2, levelVersionOf, sameLayer } from './state.js';
// THE LAYER GATE moved to state.js (its header travelled with it) so professions.js can ask the
// same question without importing this module, which imports professions.js. Re-exported from
// here because this is where the rest of the tree and the tests already look for it.
export { sameLayer };
import { funnelFirstKill, funnelLevel2, funnelLeftHollow, resetFunnelCounters } from './funnel.js'; // ONBOARDING P1 §9 — the five onboarding-funnel counters
import { resolveShard, isDepths, affixLabels } from './depths.js';
import { resolveClimbShard, isClimb, cullClimb, affixLabels as climbAffixLabels } from './climb.js';
import { climbTrunkAt, climbHold, climbAdvance, climbHangIsFree, climbLipExit, climbSideStep, climbRoundTo, ROUND_SPEED, climbPullPath, climbPullAt, climbClearOf } from '../shared/climbpath.js';
import { nearestVisitedSafeZone, eligibleForRespawn, RESPAWN_FALLBACK_ZONE } from './respawn.js'; // W12-C (atlas F4): where a death sends you

const OWNER_NAMES = new Set((process.env.OWNER_NAMES || process.env.OWNER_NAME || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
// P12-1: the flag itself moved to server/editorgate.js (read its header — it is a cycle break, not
// tidying) and is RE-EXPORTED here unchanged, so every existing `from './game.js'` import still
// resolves and there is still exactly one declaration.
export { EDITOR_ENABLED } from './editorgate.js';
import { EDITOR_ENABLED } from './editorgate.js';
let DEV_NAMES = new Set(); // runtime-granted devs (persisted in devs.json), lowercase
// SEC-2: the world's founder, an EXPLICIT persisted fact (founder.json) — never re-derived from
// devs.json ordering. See firstDev()'s replacement below for why the old derivation was a hole.
let FOUNDER = null;
export function loadDevs() {
  DEV_NAMES = new Set(loadDevsFile().map((n) => String(n).toLowerCase()));
  const rec = loadFounderFile();
  if (rec) { FOUNDER = rec.founder || null; return; }
  FOUNDER = (OWNER_NAMES.size === 0 && DEV_NAMES.size > 0) ? [...DEV_NAMES][0] : null;
  saveFounderFile({ founder: FOUNDER }); // record the decision so it never runs again
}
// The founder is recorded ONCE, when an ownerless world gets its very first dev — the founder
// rule (index.js) and /claimeditor are the only two paths that can do that, and both are genuine
// foundings. Never on a world with env OWNER_NAMES, and never overwritten afterwards.
function maybeRecordFounder(name) {
  if (FOUNDER) return;                 // immutable once set
  if (OWNER_NAMES.size > 0) return;
  if (DEV_NAMES.size > 0) return;
  FOUNDER = String(name || '').trim().toLowerCase() || null;
  if (FOUNDER) saveFounderFile({ founder: FOUNDER });
}
export function founderName() { return FOUNDER; }
// A7: moderation blocklist — live copies of bans.json, loaded at boot next to loadDevs(). Two
// Sets so every enforcement check (connection IP-ban, join name-ban) is O(1).
let BANNED_NAMES = new Set(); // lowercased
let BANNED_IPS = new Set();
export function loadBans() {
  const b = loadBansFile();
  BANNED_NAMES = new Set((b.names || []).map((n) => String(n).toLowerCase()));
  BANNED_IPS = new Set(b.ips || []);
}
export const isNameBanned = (name) => BANNED_NAMES.has(String(name).toLowerCase());
export const isIpBanned = (ip) => !!ip && BANNED_IPS.has(ip);
function persistBans() { saveBansFile({ names: [...BANNED_NAMES], ips: [...BANNED_IPS] }); }
export const isOwnerName = (name) => { const n = String(name).toLowerCase(); return OWNER_NAMES.has(n) || DEV_NAMES.has(n); };
// True when the world already has ANY bootstrap owner (env) or granted dev.
export function hasConfiguredOwner() { return OWNER_NAMES.size > 0 || DEV_NAMES.size > 0; }
export function shouldFound(authFounder) { return !!authFounder && !hasConfiguredOwner(); }
export function grantDev(name, revoke) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return false;
  if (!revoke) maybeRecordFounder(n); // BEFORE the add, so "is this the first dev?" is still answerable
  if (revoke) DEV_NAMES.delete(n); else DEV_NAMES.add(n);
  saveDevsFile([...DEV_NAMES]);
  return true;
}
export const isGrantOwner = (name) => { const n = String(name).toLowerCase(); return OWNER_NAMES.has(n) || (!!FOUNDER && n === FOUNDER); };
let editorClaimCode = null;
export function issueClaimCode() { editorClaimCode = crypto.randomBytes(3).toString('hex').toUpperCase(); return editorClaimCode; }
// A flat list of all live zones for the editor's map picker.
export function zoneListPayload() {
  return [...S.zones.keys()].map((id) => ({ id, name: (S.zones.get(id).def && S.zones.get(id).def.name) || id }));
}
// The runtime-granted dev names (revocable) for the editor's Devs dialog. Env OWNER_NAMES
// are intentionally omitted — they're config, not revocable at runtime.
export function devListPayload() { return [...DEV_NAMES].sort(); }
export function editorPayload(p) {
  const owner = !!p.isOwner;
  return {
    owner, enabled: EDITOR_ENABLED,
    zones: owner ? zoneListPayload() : [],
    devs: owner ? devListPayload() : [],
    canGrant: owner && isGrantOwner(p.char.name),
    // TP-1 P2: may this client see the 👁 Players teleport dropdown? The toolbar it lives on is
    // shown for the WIDE p.isOwner while the teleport is gated on the NARROW canAdminTeleport, so
    // riding toolbar visibility alone would show a plain runtime-granted dev a button that can only
    // ever refuse. canGrant is NOT a substitute either: it would UNDER-show the moment
    // ADMIN_TP_DEVS=1 widens the teleport gate. So it is its own field computed from the same
    // predicate the command and the {t:'admintp'} door use — one rule, three readers.
    // This flag is also what makes the whole P2 addition wire-safe in BOTH skew directions: a stale
    // server sends no canTp, so a new client hides the button and never speaks the new message
    // types at all. See handleWhoOnline's PROTO note.
    canTp: owner && canAdminTeleport(p),
    errors: owner ? errorCount() : 0, // O2: since-boot server error count for the owner HUD
  };
}
import { markDirty, creditBestiary, sanitizeLook, saveAll, getWorld, addCarving, markWorldDirty, loadDevs as loadDevsFile, saveDevs as saveDevsFile, loadBans as loadBansFile, saveBans as saveBansFile, loadFounder as loadFounderFile, saveFounder as saveFounderFile, dailyBackup, errorCount, appendMetrics } from './persistence.js';
import { checkName, checkChat } from './namefilter.js'; // X-2: whispers run the SAME word blocklist public chat does
import {
  // TUTORIAL ONBOARDING §2.10: loot.js's equipFromSlot is aliased and re-wrapped below, so the
  // `equip` signal sits with the other nine derived signals in this file instead of inside the
  // inventory primitive (or, worse, in the dispatcher, where a "did it succeed" branch already
  // exists and would have put game logic in index.js's switch).
  addItem, removeQty, recompute, equipFromSlot as equipFromSlotRaw, unequipSlot, equipSummary,
  dropLoot, removeLoot, publicLoot, rollGear, rollChest, rollBossGear, rollSetPiece,
  refreshCheekCargo, cheekTargetFor, rollClimbMilestone, // rollClimbMilestone = the Climb's bough-25+ Stormcrown's Regalia chance on a milestone hoard
} from './loot.js';
import { ENEMY_TYPES, tickEnemies, publicEnemy, onEnemyDeath, setDamagePlayer, setFallThroughPlayer, bestiaryFor, sableRelatch, startEvade } from './enemies.js';
import { publicNpc, publicChest, tickPatrols, pauseForConversation, atTreeFoot } from './zones.js';
import {
  MAIN_QUESTS, TUTORIAL_QUESTS, GIVER_CHAINS, board, refillBoard, isStarterJob, jobLevel, wantsSlain, acceptQuest, turnInQuest, abandonQuest, onKill, onGain, onZoneEnter,
  giverChainsFor, boardQuests, activeDef, // P12-1: the DERIVED chain map, the board incl. authored postings, and the one def-precedence rule
  syncQuests, publicQuests, setQuestHooks, questDef, completeTalkQuest, questReady, nextTutorialQuest, nextChainQuest,
  drillLaneFor, nextDrillQuest, drillProgress, drillWanted, // ONBOARDING P2: the optional command-school drills. drillLaneFor folds in the lane Burrnip RELAYS to Sprig once the one-way nook is behind the player
  COACH_STEPS, coachProgress, acceptChainBeat, resetTutorialStep, // TUTORIAL ONBOARDING §2.2/§2.10: the coach channel's allowlist + entry point, and the dialog-free chain accept (joinWorld's silent first beat)
  questLock, // P12-1 P2: the `requires` gate — one function for the offer sentence, the board row and the accept refusal
  spineHeld, // THE TREE CALLING: chapter 10 waits for Old Burr's calling (offer rung here, marker + accept in quests.js)
} from './quests.js';
import {
  pickProf, syncProfs, gatherNode, craft, craftStationsNear, salvage, publicNode, NODE_TYPES, RECIPES,
  profLevel, hasProf, hasMastery,
  recipeName, // THE TREE CALLING: the Cheek Pouch reads "Pack Pouch" for a tree squirrel (plan §2.7)
  grantStarterProf,
} from './professions.js';
import { handleTrade, cancelTrade } from './trade.js';
import { nearbyPartyMembers, leaveParty, getParty, partyMembers, pushPartyState } from './party.js';
import {
  initCompanions, hireCompanion, dismissCompanion, companionOf, tickCompanions,
  companionsPayload, companionSnapshot, onOwnerPlaced, mercTierList,
  spotNear, // TP-1 P2: the ONE collision-validated "stand beside somebody" routine (hoisted out of the /tpto copy)
} from './companions.js';
import { allCharacters, issueResumeToken, getCharacter, issueResetCode } from './persistence.js';
import { crownFlag, pickTopSqwirl, refreshTopSqwirl, setTopSqwirl, topSqwirlName } from './topsqwirl.js'; // TOP SQWIRL: who sits at row 1 of the 🏆 board
import { PROTO } from '../shared/proto.js'; // B9: protocol-version handshake
import { WORLD_ID } from './world.js'; // Stage 1/1B: the world's identity stamp
import { bossPad } from '../shared/bosssize.js';

const TICK_MS = 100;
const BASE_SPEED = 7;
const ATTACK_RANGE = 2.8;
const ATTACK_ARC_DOT = 0.2;
const BONK_RANGE = 2.2; // #41 friendly-slap reach — slightly tighter than ATTACK_RANGE
const BONK_COOLDOWN_MS = 1000; // #41 per attacker→target pair, so it can't spam-noise
// EMOTES 2.0 (/highfive): a touch more reach than the bonk (you extend a paw), same forward-arc +
// same-layer + per-pair-cooldown geometry — a parameter-tuned copy of the bonk scan, not new math.
const HIGHFIVE_RANGE = 2.6;
const HIGHFIVE_COOLDOWN_MS = 1000; // per initiator→partner pair
// EMOTES 2.0 (/idle fidgets): the server re-validates genuine idleness before it rolls a fidget —
// no real move OR attack within this window. Set comfortably BELOW the client's 20–40s detector so
// a legit fidget always passes, yet a modified client strobing /idle while running is rejected
// (its lastMoveAt/lastAttackAt stay fresh). The client's own /idle send stamps lastChatAt, so the
// gate deliberately never reads lastChatAt.
const IDLE_VALIDATE_MS = 12000;
// Sprint: hold to run faster while stamina lasts (client predicts the same curve).
const SPRINT_MULT = 1.6;
// WP-5A (#35): max stamina is no longer a flat constant — it scales per level in recompute()
// (p.maxStamina = 100 + 4*(level-1)). Every read below uses p.maxStamina (HZ-F).
const SPRINT_DRAIN = 32; // per second while sprinting
const SPRINT_REGEN = 18; // per second otherwise
// WP-5D (#38): hold-to-block. Cuts incoming damage BEFORE armor mitigation and drains stamina per
// blocked hit; at 0 stamina the guard drops (and handleMove won't re-arm it until stamina regens).
const BLOCK_MITIGATION = 0.6;  // 60% damage cut on a (non-pierce) blocked hit
const BLOCK_STAMINA_COST = 12; // stamina drained per blocked hit (~8 blocks off a full L1 bar)
const CHEST_RESPAWN_MS = 120000; // chests refill 2 minutes after being opened
const BASE_ATTACK_MS = 450;
const REGEN_DELAY_MS = 5000;
const RESPAWN_MS = 5000;
const ENEMY_RESPAWN_MS = 12000;
// WP-4F: Burrow Dash (Act II finale movement reward, main10's turn-in unlock).
const DASH_DIST = 4.5;         // world units along p.rot — plan's "~4-5 world units"
const DASH_STEP = 0.4;         // walked in small steps (same sampling grain as hasLineOfSight)
const DASH_COOLDOWN_MS = 7000; // plan's "~6-8s"
// Locomotion Phase 1 — CLIMBING. Server-authoritative like dash: the client sends climb
// INTENT ({t:'climb',a}) and the server owns p.elev, walking the column through the shared
// climbColumnAt geometry every tick. A modified client can never latch an unclimbable wall
// or teleport up — every vertical step is server-computed here, never trusted from the client.
const CLIMB_SPEED = 3.2;       // world-Y per second while latched — a scamper, still under half a run
const CLIMB_DRAIN = 10;        // stamina/sec while MOVING on the bark; holding still costs nothing (climbCostsNow)
const LIP_HOLD_S = 0.35;       // the hands catch the edge and hang this long, then a push still held pulls up
const CLIMB_HIT_STAMINA = 15;  // what a light hit shakes out of a climber's grip
const CLIMB_KNOCK_FRAC = 0.2;  // one hit worth this share of max HP knocks a climber off outright
const CLIMB_LATCH_REACH = 1.2;
const AIRGRAB_COST = 8;        // stamina to catch a wall in mid-air. Deliberately BELOW the wall-jump's
                               // 12: a wall-jump is a launch AND a catch, an air grab is only the catch.
const AIRGRAB_MAX_RISE = 6;    // the tallest air-grab the server will believe, world units above p.elev.
                               // The client's own arc cannot exceed this (JUMP_V 8.2 against GRAVITY 22
                               // peaks at 1.53 u, and the charged leap adds well under a unit), so this
                               // is loose room for the arc plus a slope, not a permission.
const DISMOUNT_HOP = 1.1;      // the small hop back a clean dismount makes — a quarter of the wall-jump's
                               // 2.8 kick: "let go and step away", not "kick off".
const DISMOUNT_FOOT = 0.6;     // how close to the column's base counts as being AT the foot
// Locomotion Phase 2 — CHARGED JUMP. Hold to build charge (client-predicted); release for a higher
// arc AND a wider airborne window. The server change is minimal — it still doesn't simulate the arc;
// it only widens the drop-window (handleJump) and bills stamina. `charge` is clamped [0,1]
// server-side, so a modified client can NEVER exceed the max arc: airborneUntil is capped at +400ms.
const JUMP_CHARGE_MAX_MS = 400;   // charge widens the airborne drop-window by up to this (1300→1700)
const JUMP_CHARGE_DRAIN = 18;     // stamina spent at FULL charge (proportional below; 0 charge = free)
// Wall-jump (WP-2B, Phase-1-gated): a latched jump kicks off the trunk with a horizontal burst and
// tries to re-latch a close climbable column — a "chimney climb". Reuses dash's walked burst + P1's
// latch, so it validates through the same collision and can never teleport across a wall.
const WALLJUMP_DIST = 2.8;        // world units of the horizontal kick away from the trunk face
const WALLJUMP_COST = 12;
const GLIDE_DRAIN = 5;            // stamina/sec while gliding (was 15 — stamina must NOT be the wall; full L1 bar ≈ 20s so DESCENT ends the glide, not the meter)
const GLIDE_SPEED_MULT = 1.2;     // horizontal glide cap vs walk in handleMove (well under the teleport clamp)
const GLIDE_MIN_SINK = 0.9;       // world-Y/sec the server's descending ceiling drops (was 1.6 — slowed so a gentle float has headroom; still < the client's 1.1 float floor, so a legit descending glide always stays under it — the anti-hover invariant holds)
const GLIDE_MAX_TAKEOFF = 4;      // clamp the claimed entry altitude to p.elev + this (anti-forged-budget)
const GLIDE_ALT_EPS = 0.4;        // tolerance on the monotonic-descent checks (network / prediction jitter)

// WP-5B (#37): the squirrel ability system. Each `k` is level-gated + on its own cooldown
// (p.abilityCds[k]); the dmgCategory it deals feeds WP-5E's susceptibility table. WIRE CONTRACT:
// the client sends {t:'ability', k, aim}; the server broadcasts {t:'ev', k:'ability', id, ability, rot}
// for the pose. acorn-throw's HZ-D cost model is resolved: acorns-as-ammo, 1 throw = 1 acorn (see
// handleAbility's 'acorn-throw' branch). bite-combo is NOT listed here: it's a passive finisher
// inside handleAttack's melee branch, not an `ability` message.
const ABILITIES = {
  tailsweep: { level: 3, cd: 500, stam: 18, category: 'aoe', range: 3 },
  bellyflop: { level: 6, cd: 500, stam: 22, category: 'slam', range: 3 },  // airborne-gated ground pound. W6-A2: cd 3500→500; stamina-gated — 22/use (a touch steeper than tailsweep)
  'acorn-throw': { level: 1, cd: 1500, category: 'ranged', range: 9 }, // acorns-as-ammo, 1/throw
};
const COMBO_WINDOW_MS = 2500;  // bite-combo: the 3rd melee swing within this window lands +50%
const COMBO_BONUS = 1.5;       // combo-finisher damage multiplier
const CRACK_MS = 4000;         // WP-5E: a slam that cracks a dungbeetle normalizes its resistances this long

// THE XP CURVE, WITH ONE KNEE AT THE FLOOR OF ACT IV (act-scaling §3.6).
//
// `60 * level^1.4` is very nearly LINEAR per level, so under it the fifteen levels from 45 to 60
// cost 227,757 XP, which is 100.8 percent of the entire 1-to-45 journey. Meanwhile the faucet has
// grown far faster than linearly: at the top of the shipped game a condor pays 1,100 XP on a ~13.2s
// kill cycle against tier 6 Fine, so roughly 5,000 XP a minute. That makes the whole top act about
// 45 minutes of grinding. Too fast, and it is a property of the curve rather than of the content.
//
// So the exponent rises to 6 at or above the knee, with the coefficient DERIVED for continuity
// rather than typed: at level 45 both branches give the same number by construction, so the cost of
// L44->45 (11,994) and L45->46 (12,377) are exactly what they are today and there is no cliff at
// the act boundary. 45 to 60 becomes 488,396 XP, about 1.6 hours at the same faucet.
//
// NO MIGRATION, AND DO NOT WRITE ONE. awardXp SUBTRACTS nextXp(level) from char.xp on each ding
// (below), so a stored char.xp is always a per-level RESIDUE strictly below the old nextXp(level),
// never a cumulative total. Raising nextXp for levels at or above the knee leaves every stored
// residue valid and simply makes the next level take longer: nothing is lost, nothing is granted.
// Nothing below 45 moves at all, byte for byte.
//
// NO CAP IS INTRODUCED. awardXp's loop stays unbounded and persistence.js's clamp to 99 stays as it
// is. Sixty is where the authored content ends, not where the number stops.
export const XP_KNEE = 45;   // the floor of Act IV
const XP_KNEE_EXP = 6;       // the exponent at or above the knee
// Solved, not typed: the value that makes the two branches agree exactly at XP_KNEE.
const XP_KNEE_A = 60 * Math.pow(XP_KNEE, 1.4) / Math.pow(XP_KNEE, XP_KNEE_EXP);

export function nextXp(level) {
  if (level < XP_KNEE) return Math.floor(60 * Math.pow(level, 1.4));
  return Math.floor(XP_KNEE_A * Math.pow(level, XP_KNEE_EXP));
}

// ---------------------------------------------------------------------------
// Public views
// ---------------------------------------------------------------------------

export function publicPlayer(p) {
  return {
    id: p.id, name: p.char.name, look: p.char.look, eq: equipSummary(p.char),
    x: round2(p.x), z: round2(p.z), rot: round2(p.rot), elev: round2(p.elev || 0),
    hp: Math.round(p.hp), maxHp: p.maxHp, level: p.char.level, dead: p.dead,
    // GUEST PLAY (wire, additive, the `|| undefined` idiom this file already uses for the welcome's
    // own `guest` and for `tutorialDone`): the ONE thing that lets another player's client know to
    // draw the 🍃 leaf on the plate over this squirrel's head. Since the minted name no longer says
    // "Guest", the flag is now the only carrier of that fact — and it has to be on THIS payload
    // rather than only on the welcome, because the welcome describes you, and the leaf has to be
    // legible on everybody ELSE. Absent (and dropped by JSON.stringify) for every real player, so
    // an old client and the payload size are both untouched.
    guest: p.guest || undefined,
    // X-12: carry a PERSISTENT pose to late joiners — without this, someone entering the zone saw
    // every sleeper/sitter standing bolt upright until their next emote ev. Additive + conditional
    // (absent for the overwhelmingly-common unposed case), so old clients and payload size are
    // both untouched; emoteV picks which of the two naps (see the /sleep branch).
    ...(p.emote ? { emote: p.emote, emoteV: p.emoteV || 0 } : {}),
    // TOP SQWIRL: does this squirrel wear the crown right now? Additive + conditional on exactly
    // the `emote` idiom above (absent for everybody else, so the frame is byte-identical to the
    // one this server sent before the feature existed). This is the SEED only — it is read when a
    // player spawns into view, and a handoff that happens while you are already looking at them
    // arrives as {t:'topsqwirl'} instead, which is what the client actually renders from.
    ...crownFlag(p.char.name),
  };
}

// THE ENDLESS CLIMB's `thinair` curse, resolved from the zone the player is standing in. One
// property read off the cached zone object: the curse is folded in at BUILD time (server/climb.js
// stashes it as zone.staminaRegenMult via zones.js), so the per-tick cost of the feature is this
// line and nothing else. 1 for every zone in the game that is not a thin-air bough.
function staminaRegenOf(p) {
  const z = S.zones.get(p.zone);
  const m = z?.staminaRegenMult;
  return Number.isFinite(m) && m > 0 ? m : 1;
}

export function sendStats(p) {
  const now = Date.now();
  sendTo(p.id, {
    t: 'stats',
    hp: Math.round(p.hp), maxHp: p.maxHp,
    maxStamina: p.maxStamina, // WP-5A (#35): the client's stamina-bar prediction reads its ceiling from here
    xp: p.char.xp, next: nextXp(p.char.level), level: p.char.level,
    acorns: p.char.acorns, kills: p.char.kills,
    buffs: p.buffs.map((b) => ({ k: b.k, ms: Math.max(0, b.until - now) })),
    dareStacks: p.dareStacks || 0,
    diveBonus: p.diveBonus || 1,
    deepest: p.char.deepest || 0, // WP-2B: the HUD's "deepest" must be the PERSISTED record, not session max
    highest: p.char.highest || 0, // THE ENDLESS CLIMB: `deepest`'s ascending twin, same discipline (the PERSISTED record)
    // The Endless Climb's `thinair` curse (plan §3.5), the one player-side knob in the feature.
    // Sent so the client's stamina bar can predict what the server is actually doing: the bar is
    // wholly client-predicted, so without this a thin-air climber watches a full bar refuse a glide.
    // ABSENT (undefined, which JSON.stringify drops) whenever it is 1, which is every zone in the
    // game but a thin-air bough, so every stats frame this server sent before the feature existed is
    // byte-identical. Same additive-optional idiom as `tutorialDone` below.
    staminaRegen: staminaRegenOf(p) !== 1 ? round2(staminaRegenOf(p)) : undefined,
    summited: !!p.char.summited, // W10-B/E8: reached the Sunthrone summit (the Specs "First Drey" line, E5)
    mountainlord: !!p.char.mountainlord, // W10-B/E9: felled Stormcrown (the spur's 'Mountainlord' Specs line)
    burrowDash: !!p.char.unlocks?.includes('burrowdash'), // WP-4F: this WP's PROTO-bump reason
    // TUTORIAL ONBOARDING §2.8: the same additive-optional field the welcome carries, on the
    // `burrowDash` idiom (a boolean read off the char record). This is the LIVE half: sendStats
    // fires on the reward rail, so the client sees `tutorialDone` flip false→true in the same
    // frame tutTrade pays out and lights the nook's portal five tiles from where the player is
    // standing. Undefined-vs-false does not matter here (unlike the welcome) because stats is
    // never compared byte-for-byte; kept as a plain boolean to match the two lines above it.
    tutorialDone: p.char.tutorialDone || undefined,
    // THE TREE CALLING (wire, additive, the `burrowDash` idiom): is this a tree squirrel? The client
    // opens the wings only for one (main.js's glide entry) and shows the touch card's glide line
    // only to one. ABSENT for a ground squirrel. This frame is also the LIVE half of the
    // transformation: the calling's jump grants the unlock and this goes out in the same tick,
    // inside the jump's airborne window, which is what lets the first glide open in that jump.
    treeForm: isTreeSquirrel(p.char) ? 1 : undefined,
  });
}

export function sendInv(p) {
  // CHEEK CARGO: this is the choke point. sendInv is what EVERY online inventory settle already
  // funnels through — pickup, drop, buy, sell, stash, equip, craft, salvage, quest reward, and
  // (via p.syncNeeded / p.recomputeNeeded in tick()) trade settlement and the Magpie's returns —
  // so deriving the cheeks here covers all of them without patching a single call site. It costs
  // one ≤36-slot scan and an integer compare; it only touches the wire when the LEVEL changed
  // (refreshCheekCargo returns early otherwise), which is what keeps the actor rebuild rare.
  refreshCheekCargo(p);
  // CHEEKS/LARDER: `inv` also carries the material ledger + the current bag size (the grid renders
  // bagSlots cells; the Larder panel reads `larder`). Both additive — a pre-wave client ignores them.
  sendTo(p.id, { t: 'inv', inv: p.char.inv, equip: p.char.equip, acorns: p.char.acorns, larder: p.char.larder || {}, bagSlots: p.char.bagSlots });
  broadcastZone(p.zone, { t: 'ev', k: 'eq', id: p.id, eq: equipSummary(p.char) });
}

// THE ONE PLACE A ZONE'S CURSE LABELS ARE RESOLVED.
//
// `zone.affix` is a list of KEYS, and the Depths and the Climb key DIFFERENT tables over the same
// field name (depths.js and climb.js both export `affixLabels`). Resolving with the wrong one does
// not throw, which is exactly why this helper exists rather than a second bare call at each site:
// `AFFIXES[a]?.label || a` falls back to the raw key, so a bough toasted through the Depths' table
// reads "gusting · thinair" instead of a sentence, and the bug is a shrug rather than a crash.
// Four sites read it (the payload, travel's arrival toast, the admin-teleport tail and the return
// portal), so the choice is made once, here, off the zone id.
function zoneAffixLabels(zone) {
  if (!zone?.affix?.length) return null;
  return isClimb(zone.id) ? climbAffixLabels(zone.affix) : affixLabels(zone.affix);
}
// The same choice for the on-arrival toast, including the NOUN: a landing is cursed, a bough is
// weathered, and the player should be told which ladder they are on without reading the zone name.
function affixToast(zone) {
  const labels = zoneAffixLabels(zone);
  if (!labels) return null;
  return isClimb(zone.id)
    ? `🌬️ This bough: ${labels.join(' · ')}`
    : `☠️ This landing: ${labels.join(' · ')}`;
}

function zonePayload(zone, p) {
  return {
    id: zone.id,
    name: zone.def.name,
    lvl: zone.def.level,
    x: round2(p.x),
    z: round2(p.z),
    elev: round2(p.elev || 0), // arrive on the door's authored story, not the ground
    players: [...zone.players].filter((id) => id !== p.id)
      .map((id) => S.players.get(id)).filter(Boolean).map(publicPlayer),
    enemies: zone.enemies.map(publicEnemy),
    companions: companionsPayload(zone), // #43: hired sqwarriors currently in this zone (additive)
    loots: [...zone.loots.values()].map(publicLoot),
    nodes: zone.nodes.map(publicNode),
    acorns: zone.acorns.map((a) => ({ id: a.id, x: a.x, z: a.z, active: a.active, golden: !!a.golden })),
    // The Skyward Door is filtered on the SAME rail the traveling merchant's absence rides: an npc
    // this recipient must not see is simply not in their payload. zonePayload is per-recipient
    // already (it carries `visited` and the caller's own coords), so this costs nothing and is the
    // stronger posture than sending a door and refusing it: a player who has not finished
    // 'firstDrey' sees an ordinary summit, exactly as the plan's §2.2 requires, and the first
    // arrival after Skyreaver falls is untouched. The interact branch re-checks the same gate,
    // because npc ids are sequential and a hostile client can guess one (defence in depth).
    npcs: zone.npcs
      .filter((n) => n.key !== 'merchant' || S.daily?.merchantHere)
      .filter((n) => n.key !== 'skyward' || canEnterClimb(p.char))
      .map(publicNpc),
    chests: zone.chests.map(publicChest),
    carvings: zone.id === 'drey' ? getWorld().carvings.slice(-12) : [],
    affix: zoneAffixLabels(zone), // WP-2A/HZ-B: label STRINGS, client never re-derives
    wardenDown: !!zone.wardenDown,
    landing: parseDepthsId(zone.id)?.landing ?? null,
    // THE ENDLESS CLIMB: the bough number, beside `landing` and on its exact terms (additive and
    // optional, null everywhere else, so every frame this server sent before the feature existed is
    // byte-identical). The client's HUD derives the bough from the zone ID with parseClimbId, so
    // nothing NEEDS this; it is here because `landing` is, because a client that has the number
    // should not have to parse a string for it, and because one asymmetric pair of sibling fields is
    // how the next reader concludes the sky is a special case when it is not.
    bough: parseClimbId(zone.id)?.bough ?? null,
    // WP-2E: standing temp return portals (Greater Return Scroll) — so a late arrival to the
    // Drey sees portals opened before they joined, not just ones opened after (via 'tport' add).
    tports: zone.portals.filter((pt) => pt.temp).map((pt) => ({ id: pt.id, x: pt.x, z: pt.z, label: pt.label, until: pt.until })),
    // LP2: the zone's current level version. Additive/optional field — old clients ignore it.
    // Lets the client detect a stale cached baked level on zone ENTRY (compare against what
    // it last fetched) and refetch before building, complementing the live 'zoneupdated'
    // broadcast for players already standing in the zone when it's edited.
    lv: levelVersionOf(zone.id),
    // W8 (world map): the player's own discovered-zone list, so the World Map can grey out
    // unvisited zones without a separate round-trip. Additive/per-recipient (zonePayload is
    // only ever sent to `p`), old clients ignore it. placeInZone() has already pushed the
    // zone we're entering into char.visited above, so this always includes the current zone.
    visited: p.char.visited || [],
    // W10-B Phase 2: whether this zone carries a fall-to-below edge, and the world-Y plane
    // the faller must sink past before the client claims a fall-out. The client arms its
    // void-leap + void-plane detection from these; the DESTINATION is never sent (server-
    // owned, HZ-Vertical). Absent/false on every non-Elderwood zone (old clients ignore it).
    fell: fallTargetOf(zone.id) ? { voidY: fallTargetOf(zone.id).voidY } : null,
  };
}

// ---------------------------------------------------------------------------
// XP / leveling
// ---------------------------------------------------------------------------

export function awardXp(p, amount, raw = false) {
  const bonus = raw ? 0 : (p.totals.xpBonus || 0);
  p.char.xp += Math.round(amount * (1 + bonus));
  let leveled = false;
  while (p.char.xp >= nextXp(p.char.level)) {
    p.char.xp -= nextXp(p.char.level);
    p.char.level++;
    leveled = true;
  }
  if (leveled) {
    recompute(p);
    p.hp = p.maxHp;
    S.metrics.maxLevelSeen = Math.max(S.metrics.maxLevelSeen, p.char.level); // P7-7 telemetry
    if (p.char.level >= 2) funnelLevel2(p.char); // ONBOARDING P1 §9 f4 — latched, so it counts the FIRST crossing only
    broadcastZone(p.zone, { t: 'ev', k: 'lvl', id: p.id, level: p.char.level });
    // TOP SQWIRL: a level is the ONLY thing that can move row 1 of the board (xp only ever breaks
    // a tie between two characters already on the same level, and a tie is settled in the
    // incumbent's favour — so no amount of xp alone takes a crown). Recomputed here, on the ding,
    // rather than on the tick: this fires a few times an hour per player at most, and
    // refreshTopSqwirl is silent unless the holder actually changed.
    syncTopSqwirl();
  }
  markDirty();
  sendStats(p);
}

// ---------------------------------------------------------------------------
// Damage
// ---------------------------------------------------------------------------

export function damagePlayer(p, rawDmg, source) {
  // HZ-EditGod: full invulnerability while the level editor is open (p.editing, set by
  // handleEditMode above) — an owner mid-build shouldn't be getting mauled by whatever's
  // wandering past. Blanket no-op (env hazards included, same as the dead-player early-out
  // right below) rather than special-casing sources: simplest correct behavior, and matches
  // enemies.js's target acquisition/leash also skipping p.editing, so nothing should even be
  // routing a hit here while this is true.
  if (p.dead || p.editing) return;
  // WP-C: an ENVIRONMENTAL hit (a damage tile — source.env) is predictable and un-parryable: it
  // skips block, ±15% variance AND armor. A hazard is the world, not an attack, so a squirrel
  // can't guard the lava or out-armor the embers — the tile's authored dmg/sec is what lands
  // (HZ-Block). It stays lethal (routes the same p.hp<=0 → death → respawn path, HZ-DeathByEnv);
  // the anti-instakill rail is the per-tile damage cap in leveledit (HZ-Grief), not a floor here.
  const env = !!source?.env;
  // WP-5D (#38): block cuts incoming damage BEFORE armor mitigation, unless the hit pierces
  // (telegraphed boss attacks tag source.pierce in enemies.js, HZ-E). A blocked hit drains stamina;
  // at 0 the guard breaks and can't re-arm (handleMove) until stamina regens.
  const blocked = !env && !!p.blocking && !source?.pierce;
  let dmg0 = rawDmg;
  if (blocked) {
    dmg0 = rawDmg * (1 - BLOCK_MITIGATION);
    p.stamina = Math.max(0, p.stamina - BLOCK_STAMINA_COST);
    if (p.stamina <= 0) p.blocking = false; // guard spent → auto-release
    // ONBOARDING P2 — Burrnip's `drillGuard` proof, and the strongest signal in the school: the
    // server did not merely receive a "I am blocking" flag, it just MITIGATED a real incoming hit
    // with it. Nothing a client can say produces this on its own — an enemy has to swing.
    drillProgress(p, 'block');
  }
  // MMO-style incoming damage: ±15% variance, then percentage armor mitigation with diminishing
  // returns (capped 75%). Environmental hits bypass both (variance=1, no armor) so a hazard's
  // rate is exactly its authored dmg/sec — and stay unfloored (raw < 1/tick fractional damage is
  // legitimate: an 8/s ember over a 0.1s tick is 0.8, which must NOT round up to a min-1 wall).
  const variance = env ? 1 : 0.85 + Math.random() * 0.3;
  const attackerLv = source ? ((source.lv ?? ENEMY_TYPES[source.type]?.lv) || 1) : p.char.level; // HZ-D: depth-scaled mobs carry their own lv
  const mit = env ? 0 : armorMitigation(p.totals.armor || 0, attackerLv);
  const dmg = env ? (dmg0 * (1 - mit)) : Math.max(1, Math.round(dmg0 * variance * (1 - mit)));
  p.hp -= dmg;
  p.lastHurtAt = Date.now();
  p.lastCombatAt = p.lastHurtAt; // PB-1: taking damage is combat (extends the in-combat heal cd)
  // WP-C: an env hit fires 10×/s (every tick) — the combat 'hit' floater/flash/hurt-sfx would
  // machine-gun. Suppress the per-tick broadcast here; the tick hazard block emits ONE throttled
  // hurt floater ~1/s off the accumulated damage. The HP bar (sendStats below) is the honest
  // continuous feedback, and a lethal env tick still routes the 'die' broadcast just below.
  if (!env) broadcastZone(p.zone, { t: 'ev', k: 'hit', kind: 'p', tid: p.id, dmg, by: source?.id || 0, blocked: blocked ? 1 : 0 }); // WP-5D: blocked flag drives the client's shield-rim flash
  if (p.hp <= 0) {
    p.hp = 0;
    p.dead = true;
    p.respawnAt = Date.now() + RESPAWN_MS;
    p.char.deaths++;
    cancelTrade(p);
    if (p.ride) endRide(p, 'gone'); // feat/zip-slide: let go of the line (frees it for the next rider)
    if (p.gliding) endGlide(p, true); // Locomotion P3: death mid-glide ends it (tick() skips dead players, so the drain/ceiling would otherwise freeze mid-air)
    resetGlideCarry(p); if (p.climbing) endClimb(p); // respawn is a fresh vertical start: clear the carried descending ceiling, and let go of the trunk (waking in the same zone never calls placeInZone, so you woke still climbing and every move was ignored)
    broadcastZone(p.zone, { t: 'ev', k: 'die', id: p.id });
  }
  if (p.climbing && !p.dead) {
    const zone = S.zones.get(p.zone);
    // A LIGHT HIT SHAKES THE GRIP, A HEAVY ONE BREAKS IT. One stray sting used to throw a climber
    // the whole height of a trunk. A hit under CLIMB_KNOCK_FRAC of max HP costs stamina instead, and
    // only an empty bar or a real blow lets go.
    if (zone && climbDropOf(p, zone) > STEP_MAX) {
      if (!env) p.stamina = Math.max(0, p.stamina - CLIMB_HIT_STAMINA);
      if (p.stamina <= 0 || dmg >= p.maxHp * CLIMB_KNOCK_FRAC) releaseClimb(p, zone, true);
    }
  }
  sendStats(p);
}
setDamagePlayer(damagePlayer);
// W10-B/E8: the crown/spur bosses' GRAB-AND-DROP weaponizes the shipped fall-to-below —
// handleFellThrough routes the grabbed victim ONE authored tier down (server-owned destination,
// never client-named, never up: the exact HZ-Vertical invariant, now a boss ability).
setFallThroughPlayer(handleFellThrough);
setQuestHooks({ awardXp, sendStats, sendInv, grantStarterProf, onUnlock }); // ONBOARDING P2 §1: quests.js grants the starter profession through the same injected-hook seam it awards XP through (circular-import avoidance)

// `category` (WP-5B) is the damage category of this hit — 'melee'|'ranged'|'aoe'|'slam'. It is
// threaded through from every call site (HZ-A) so WP-5E's susceptibility table + WP-5F's weapon
// niche can key off it. A default of 'melee' keeps the signature safe, but every real call passes
// its category explicitly so a mis-defaulted branch can't silently no-op the table.
function damageEnemy(zone, e, dmg, p, crit = false, category = 'melee') {
  const def = ENEMY_TYPES[e.type];
  const now = Date.now();
  // NO SAFE-SPOT FARMING. Closing the cross-layer bite (server/reach.js) would otherwise hand
  // players the ledge exploit for free: stand where the mob cannot follow and plink it to death.
  // So this is the SAME predicate the mob's own aggro/attack gates use, applied to the attacker —
  // if it cannot path to you, its blows do nothing to it and yours do nothing to it. Returning
  // HERE, before `e.hp -= dmg` and before the `e.targetId = p.id` aggro stamp, is what makes the
  // exploit worthless: no damage, no threat, no dmgBy contribution, therefore no XP and no loot,
  // ever. The mob leashes home and heals instead of dying in place (enemies.js startEvade).
  // Training dummies are exempt — a dummy shares the Drey's ground layer, so it never trips this,
  // but the explicit skip keeps the practice post honest even if somebody puts one on a deck.
  if (p && !def.training && !canEnemyReach(zone.dungeon, e, p)) {
    startEvade(zone, e, now);
    return;
  }
  // WP-5E (#40): enemy susceptibilities. A "cracked" enemy (a dungbeetle a slam just split open) has
  // its resistances briefly normalized — every category deals full damage for the crack window.
  const cracked = !!e.cracked && now < e.cracked;
  const vmult = cracked ? 1 : (def.vuln?.[category] ?? 1);
  // Outgoing multipliers stack in order: enemy susceptibility (WP-5E) first, then the equipped
  // weapon's situational niche (WP-5F) — both multiplicative on the rolled damage.
  let mult = vmult;
  // WP-5F (#42): the equipped weapon's `vs[category]` niche. Keyed by the hit's category, so a
  // slam-tagged mace only rewards slam hits (belly-flop), never its own basic melee swing — a real
  // situational reason to keep an older weapon, not a flat buff.
  const wbase = p?.char?.equip?.weapon ? BASES[p.char.equip.weapon.b] : null;
  const niche = wbase?.vs?.[category];
  if (niche) mult *= niche;
  if (mult !== 1) dmg = Math.max(1, Math.round(dmg * mult));
  // A slam landing on a crackable shell opens the crack window — AFTER this hit's own multiplier, so
  // the cracking slam still lands its 2.0×; subsequent hits during the window read normalized.
  if (category === 'slam' && def.crackUnderSlam) e.cracked = now + CRACK_MS;
  // Broadcast the susceptibility floater whenever the ENEMY vuln (not the weapon niche) is ≠ 1 —
  // <1 renders "resisted!", >1 renders the bonus ("CRACKED!" for the dungbeetle slam). Client-side.
  if (vmult !== 1) broadcastZone(zone.id, { t: 'ev', k: 'vulnhit', tid: e.id, mult: round2(vmult) });
  e.hp -= dmg;
  broadcastZone(zone.id, { t: 'ev', k: 'hit', kind: 'e', tid: e.id, dmg, crit: crit ? 1 : 0 });
  // training dummies absorb everything and never die or fight back
  if (def.training) {
    if (e.hp <= 0) e.hp = e.maxHp;
    if (p) drillProgress(p, 'dummy');
    return;
  }
  p.lastCombatAt = Date.now(); // PB-1: dealing damage to a real enemy is combat (not a dummy)
  (e.dmgBy || (e.dmgBy = {}))[p.id] = (e.dmgBy[p.id] || 0) + dmg; // PB-7: track per-player boss contribution
  e.targetId = p.id;
  // Engaging a boss seals the zone: nobody in or out until it falls or wipes. EXCEPT an
  // ELITE boss (noSeal — Skyreaver at the Sunthrone, E8): the apex never locks the summit, so
  // the postcard payoff stays enterable the moment you top out (plan: "elite, not a seal").
  if (ENEMY_TYPES[e.type].boss && !ENEMY_TYPES[e.type].noSeal && !zone.bossLock) sealZone(zone, e);
  // W10-B/E8: Sable the Trunkstalker RE-ASCENDS when knocked off — a heavy blow that stings him
  // sends him back up the trunk to re-ambush (the climb system as a boss phase; sableRelatch
  // guards its own cooldown + latched state, so this can't chain-fire on a fast weapon).
  if (e.type === 'sable' && e.hp > 0 && !e.latched && dmg >= e.maxHp * 0.025) sableRelatch(zone, e, p, now);
  if (p.totals.lifesteal) {
    p.hp = Math.min(p.maxHp, p.hp + dmg * p.totals.lifesteal);
  }
  if (e.hp <= 0) {
    e.dead = true;
    if (zone.bossLock === e.id) unsealZone(zone); // boss slain → lift the seal (def is hoisted at the top of damageEnemy)
    e.respawnAt = Date.now() + zone.respawnDelay(e.homeX, e.homeZ, def.respawnMs || ENEMY_RESPAWN_MS);
    p.char.kills++;
    // ONBOARDING P1 §9 f2 — the two-minute-hook counter. The practice dummy never reaches here:
    // `def.training` short-circuits damageEnemy well above, before kills++ and before this line.
    funnelFirstKill(p.char);
    broadcastZone(zone.id, { t: 'ev', k: 'kill', id: e.id, by: p.id });
    onEnemyDeath(zone, e, p);
    // Party play: nearby party members share the full kill XP + quest credit
    // (the killer keeps the kill stat + loot ownership). Solo players are a
    // party of one, so this is identical to before when ungrouped.
    for (const m of nearbyPartyMembers(p)) {
      awardXp(m, e.xp ?? def.xp);
      onKill(m, e.type);
      creditBestiary(m.char, e.type); // #10: bestiary logs the kill for everyone who earns credit (killer + nearby party), exactly once per death — mirrors the XP/quest-credit rule above
    }
    // PB-7: boss loot no longer FALLS with party size. Each party member (NOT the killer, who
    // already got the onEnemyDeath drop — HZ-2) who dealt ≥15% of the boss's max HP earns their
    // own owner-locked roll on the tight table, with their OWN first-of-day generosity.
    if (def.boss) {
      const gearRow = def.drops.find((d) => d.gear && d.boss);
      const tier = gearRow ? gearRow.gear : 4;
      // BGS-1: the boss's set row, if it has one, runs for qualifying party members too — with
      // THEIR own dedupe scan and THEIR own first-of-day. A set row that only fired for the killer
      // would silently punish grouping, which is the exact thing PB-7 exists to prevent.
      const setRow = def.drops.find((d) => d.set);
      const today = new Date().toISOString().slice(0, 10);
      for (const m of nearbyPartyMembers(p)) {
        if (m.id === p.id) continue; // killer already rolled
        if (((e.dmgBy && e.dmgBy[m.id]) || 0) < 0.15 * (e.maxHp || 1)) continue;
        let fod = false;
        if (!m.char.bossDaily) m.char.bossDaily = {};
        if (m.char.bossDaily[e.type] !== today) { fod = true; m.char.bossDaily[e.type] = today; markDirty(); }
        dropLoot(zone, rollBossGear(tier, fod), e.x, e.z, m.id);
        if (setRow && !(Math.random() > (fod ? 1 : setRow.c))) { // same promote-to-1.0 rule rollDrops applies
          const piece = rollSetPiece(setRow.set, m.char);
          if (piece) dropLoot(zone, piece, e.x, e.z, m.id);
        }
      }
    }
  }
}

// #43: hand companions.js the authoritative damageEnemy so a companion's hits are credited to
// its owner (kill/XP/loot), never to the companion — no loot/XP theft, by construction.
initCompanions({ damageEnemy });

// ---------------------------------------------------------------------------
// Join / leave / zone travel
// ---------------------------------------------------------------------------

export function makeRuntimePlayer(char) {
  return {
    id: nid(),
    char,
    // GUEST PLAY: the runtime mirror of char.guest, hoisted onto the player so every gate reads
    // one boolean off the object it already has instead of re-deriving it from the name. The name
    // check would in fact be sufficient (the namespace is reserved), but a privilege gate that
    // depends on string parsing is one refactor away from being wrong.
    guest: !!char.guest,
    // SAVE THIS SQWIRL: one claim in flight per player (index.js handleClaim). Declared here with
    // the other per-player stamps rather than being sprung into existence on first use, so the
    // shape of a runtime player stays readable in one place.
    claiming: false,
    isOwner: !char.guest && isOwnerName(char.name), // may enter the level editor + save zones
    zone: char.zone,
    x: char.x, z: char.z, rot: 0, moving: false, elev: 0,
    hp: 1, maxHp: 1, dead: false, respawnAt: 0,
    totals: {},
    buffs: [], dots: [], hots: [], pendingFx: [],
    lastMoveAt: Date.now(), lastHurtAt: 0, lastAttackAt: 0, lastChatAt: 0,
    lastCombatAt: 0, lastCdToastAt: 0, // PB-1: in-combat heal cooldown + its throttled nudge
    consumableCdAt: 0, honeycombCdAt: 0, portalLockUntil: 0,
    // DOS-1/3/4: per-player cooldown stamps for the client-triggered handlers that are EXPENSIVE
    // per call (a synchronous fsync'd disk write; a full zone payload). The global 50 msg/s token
    // bucket is far too generous a limit for either — one socket at 50/s was enough to stall the
    // tick. 0 = never used, so the first call of each always goes straight through.
    lastSaveAt: 0, lastResyncAt: 0, lastPeriToastAt: 0,
    lastHollowToastAt: 0, // W-C: throttles the one-way tutorial-nook refusal (refuseHollow) — same discipline as the periscope toast above
    lastCheekToggleAt: 0, // CHEEK CARGO: the opt-out toggle broadcasts a zone-wide actor rebuild — same cooldown discipline
    // DOS-6: the outbound/inbound token buckets for targeted social requests (party invite,
    // trade request). Filled lazily by server/social.js, which owns the burst + refill knobs.
    socialOut: null, socialIn: null,
    airborneUntil: 0, // jump opens this window; grounded moves respect ledge bumpers (handleMove)
    leapUntil: 0, leapSpeed: 0, // LEAP: while now < leapUntil, handleMove's clamp opens to leapSpeed + steering (handleJump sets both; every surface touch clears them)
    jumpArc: null, // THE JUMP ARC (server/jumparc.js): opened by handleJump, closed by the landing / a placement / a wall grab
    lastDashAt: 0, // WP-4F: Burrow Dash cooldown stamp
    climbing: false, climbCol: null, climbDir: 0, climbPull: null, // Locomotion P1: latched-climb state (server-authoritative); climbPull is a pull-up in progress (fix/climbing)
    gliding: false, glideY: 0, glideCeil: 0, glideStartAt: 0, // Locomotion P3: server-owned glide budget + authoritative descending altitude (glideCeil = the ever-sinking anti-hover ceiling)
    glideAnchorAt: 0, // Locomotion P3 (mid-air re-glide): timestamp the carried descending ceiling (glideCeil) was last current — 0 = no airborne descent in progress (the next glide entry is a fresh takeoff). A stop mid-air KEEPS glideCeil so a re-glide's ceiling is pinned to the descended altitude (monotonic across re-entries); it clears only on a surface touch (land/jump/climb/zone).
    tradeId: 0, pendingTradeWith: 0,
    buyback: [], // recently-sold items you can repurchase (session-only)
    partyId: 0, pendingPartyFrom: 0,
    stamina: 100, maxStamina: undefined, sprinting: false, // maxStamina set by recompute() on join (WP-5A); undefined here signals "fill to full" on that first compute
    abilityCds: {}, comboHits: 0, comboAt: 0, // WP-5B: per-ability cooldown stamps + bite-combo tracking
    blocking: false, // WP-5D: hold-to-block, driven off the move d-array's 6th element
    dareStacks: 0, // P7-5: Endless Depths Dare — session-only, cleared on leaving the Depths
    diveBonus: 1, // P7-6: Daily Dive loot multiplier — 1.25 on the day's first delve, else 1
    emote: null, // #18 emotes: only the persistent 'sit' is stored server-side (cleared on move/action); timed emotes are fire-and-forget
    editing: false, // HZ-EditGod: true while the owner-gated level editor is open (handleEditMode) — untargetable + invulnerable (enemies.js, damagePlayer)
  };
}

// is this squirrel in the reach of a door, on the door's own floor?
const doorAt = (p, zone, more = 0) => (zone.portals || []).some((q) => Math.hypot(p.x - q.x, p.z - q.z) < (q.r || 1.6) + more && sameLayer(p.elev, q.elev || 0));
export function placeInZone(p, zoneId, x, z, elev) {
  if (p.ride) endRide(p, 'gone'); // feat/zip-slide: any placement ends a ride (and frees the line) in the zone it was on
  const oldZone = S.zones.get(p.zone);
  if (oldZone) {
    oldZone.players.delete(p.id);
    broadcastZone(p.zone, { t: 'pl', id: p.id });
  }
  const zone = S.zones.get(zoneId) || S.zones.get('drey');
  // W-C: LEAVING the tutorial nook is what closes it (see hollowClosedTo). Latched here, in the
  // single choke point every placement passes through, rather than in travel() — so the portal
  // walk-out, a scroll, a fall-through and any future placement path all latch identically.
  // p.zone is still the OLD zone at this point; on join it's undefined, so a fresh character
  // waking IN the nook never trips it. Persisted on the character record (sanitizeChar keeps it
  // strict-true-or-absent, the `hideCargo`/`usedCustom` discipline).
  if (p.zone === TUTORIAL_ZONE && zone.id !== TUTORIAL_ZONE && !p.char.leftHollow) {
    p.char.leftHollow = true;
    // ONBOARDING P1 §9 f5 — tutorial completion. Counted HERE, at the real transition, and
    // deliberately NOT at joinWorld's backfill (which retro-flags characters that graduated
    // before the flag existed, and would otherwise report years of old graduations as today's).
    funnelLeftHollow(p.char);
    markDirty();
  }
  // ZONE REORDER D3: standing in the Mossy Cellar is what unbolts the Drey's cellar hatch —
  // for this character, permanently (the portal.flagGate check in the tick below).
  //
  // Latched on ARRIVAL, not on "came in through the Bramblewood", because the Bramblewood is
  // the only way in: the periscope requires prior `visited` membership (which requires a prior
  // arrival), return scrolls only target drey/boughmarket, and death respawn only targets safe
  // zones. Arrival IS the proof. Tracking WHICH door was used would add per-character state for
  // no player-visible difference, and would break the moment a second entrance is authored.
  //
  // Latched here rather than in travel() for the same reason leftHollow is: this is the one
  // choke point every placement passes through. Independent of leftHollow in both directions —
  // two latches, two mechanisms, asserted in test/travelgates.mjs ZR-2.
  if (zone.id === CELLAR_ZONE && !p.char.cellarFound) {
    p.char.cellarFound = true;
    markDirty();
    sendTo(p.id, { t: 'toast', msg: '🔓 A ladder climbs to a hatch overhead. That comes out in the Drey. You can drop straight down next time.' });
  }
  // P13-2 WP-2B — THE SURFACING, ANNOUNCED ONCE. The campaign descends for eight zones and
  // then, exactly here, stops descending. That reversal is the emotional beat the whole plan
  // is built around, and without a line it happens in silence — the arrival toast for a warp
  // is louder than the arrival toast for the turning point of the game.
  //
  // Gated on the TRANSITION, not on the destination: `p.zone` is still the zone being left
  // (it is assigned two lines below), so this fires only for a squirrel who actually climbed
  // the Rootstair. A player whose first Boughmarket visit is by some other route (a periscope
  // hop from a party member, an admin teleport) doesn't burn the beat and can still earn it
  // later by walking the stair. One-shot per character on `char.surfaced`, sanitized
  // strict-true-or-absent alongside cellarFound (server/persistence.js).
  //
  // Deliberately NOT backfilled the way cellarFound is: cellarFound gates a DOOR, so a missing
  // latch locks a player out of something earned. This gates a sentence. Backfilling it off
  // `visited` would mean silently deciding that every existing endgame character already had
  // their surfacing moment — including the ones who reached the market by the old side door
  // and never climbed anything.
  if (zone.id === 'boughmarket' && p.zone === 'sunlessroot' && !p.char.surfaced) {
    p.char.surfaced = true;
    markDirty();
    sendTo(p.id, { t: 'toast', msg: '🌿 You climb out of the dark into the Boughmarket, high in the boughs.' });
  }
  p.zone = zone.id;
  p.char.zone = zone.id;
  // Locomotion P3: any cross-zone move ends a glide — the destination owns fresh vertical state
  // (a fellThrough that COMPOSES with glide arrives right here: sinking past voidY routed us
  // server-owned, downward-only — see handleFellThrough), and a stale glide drain must never
  // bleed into the new zone. Reset silently (no broadcast — the old zone already saw us leave
  // via 'pl', the new one gets a fresh 'pj' with gliding=0 in the next snapshot).
  p.gliding = false; p.glideY = 0; p.glideCeil = 0; p.glideStartAt = 0; p.glideAnchorAt = 0; // (unconditional: also clears the carried descending ceiling — a new zone is a fresh vertical world)
  // W13/TP-1: …and the CLIMB latch, for exactly the same reason and with a sharper failure mode.
  // The glide block above has been reset here since Locomotion P3; the climb latch never was, and
  // that asymmetry is a trap: handleMove returns early for the whole duration of a latch
  // (`if (p.climbing) { … return; }`), so a placement that lands a still-latched player in a new
  // zone leaves them UNABLE TO MOVE there — the client sends move messages and the server ignores
  // every one of them, forever, because nothing in the destination will end a climb that is
  // pinned to a column in the zone they left (p.climbCol is a reference into the OLD dungeon).
  // Silent, like the glide reset: the old zone already saw 'pl' (the actor is gone, pose and all)
  // and the new zone gets a fresh 'pj'. Fixed at the choke point rather than in any one caller,
  // because every placement path — portal, scroll, fall-through, respawn, editor picker, /tpto —
  // has the same exposure the moment a route appears that can be entered mid-latch.
  p.climbing = false; p.climbCol = null; p.climbDir = 0; p.climbPull = null; p.climbRound = null;
  // ...and for exactly the same reason, an authoritative placement ends any ARC. handleMove now
  // holds p.elev while airborne (the projectile rule — see the note in its sub-step loop), and
  // this function is the one place that sets p.elev from outside that loop. Leaving the window
  // open would pin the freshly-placed elevation for up to 1.7s afterwards, so a fall-through onto
  // a catch deck or a /tpto onto a stair would spend its first second refusing to walk uphill.
  // Cleared at the choke point, not per caller, for the reason the line above states.
  p.airborneUntil = 0;
  p.leapUntil = 0; p.leapSpeed = 0; // LEAP: a placement ends the leap's widened clamp with the arc it belonged to
  p.jumpArc = null; p.moveLag = 0; // ...and the arc's bound with it, and any lag behind a client that was somewhere else (server/jumparc.js)
  // remember where you've been, so the periscope can fast-travel you back (#10) — but never a
  // depths instance (HZ-C): shards are ephemeral and must never become a periscope target.
  //
  // THE ENDLESS CLIMB is excluded on exactly the same grounds, and it matters MORE than it does for
  // the Depths: a bough is ephemeral (cullClimb reaps it), so a periscope target pointing at one
  // would be a fast-travel into a zone that no longer exists, AND the list is PERSISTED and
  // unbounded, so an endless ladder would grow it by one entry per bough forever. Either alone is
  // reason enough.
  if (!p.char.visited) p.char.visited = [];
  if (!isDepths(zone.id) && !isClimb(zone.id) && !p.char.visited.includes(zone.id)) p.char.visited.push(zone.id);
  if (elev !== undefined && x !== undefined) {
    // a trusted authored arrival (e.g. a door return onto an elevated Crown tile)
    p.x = x;
    p.z = z;
    p.elev = elev;
  } else {
    if (x === undefined || !canMoveTo(zone.dungeon, x, z, x, z, 0.4)) {
      p.x = zone.spawnWorld.x;
      p.z = zone.spawnWorld.z;
    } else {
      p.x = x;
      p.z = z;
    }
    p.elev = resolveHeight(zone.dungeon, p.x, p.z, p.elev || 0) ?? 0;
  }
  // Someone who logged out where a log or a house is solid now wakes beside it, or at the arrival point if there is no room.
  if (solidAt(zone.dungeon, p.x, p.z, p.elev)) {
    const b = besideSolid(zone.dungeon, p.x, p.z, 0.45, p.elev), at = b.x === p.x && b.z === p.z ? zone.spawnWorld : b;
    p.x = at.x; p.z = at.z; p.elev = resolveHeight(zone.dungeon, p.x, p.z, at === b ? p.elev : 0) ?? 0;
  }
  p.portalLockUntil = Date.now() + 2500;
  p.inDoor = doorAt(p, zone, 0.4);   // set down in a doorway: it takes you once you have stepped out of it, not when the lock runs out
  broadcastZone(zone.id, { t: 'pj', p: publicPlayer(p) }); // before add: no self-echo
  zone.players.add(p.id);
  onOwnerPlaced(p); // #43: a hired companion teleports with its owner across zones/portals
  return zone;
}

// ---------------------------------------------------------------------------
// TUTORIAL ONBOARDING §2.2 — THE GREETER IS RETIRED; THE CHAIN STARTS ITSELF.
//
// W-C shipped an auto-opening welcome dialog here: a line naming the zone, a one-line controls
// summary, and the tutorial chain's first beat OFFERED with an Accept button. Three things were
// wrong with it, and the recorded walk (§1.1 of the plan) has all three on one frame:
//   · it opened UNDER the client's unprompted nine-line controls card, and over the top of a
//     contextual tip that then had to be un-burned and replayed by a referee written for the
//     purpose — three helper surfaces arguing on frame one;
//   · its `controls` line was a SECOND controls summary in a second vocabulary, and one of the
//     two keys it named ("V") is being retired by feat/controls-simplify as this lands; and
//   · it asked a player who has not yet been told how to move to walk to a button and click it.
//
// So: no dialog. The chain's first outstanding beat is ACCEPTED SILENTLY at spawn, and the very
// first thing on screen is the quest tracker with `tutMove` in it and one lit key under it (the
// client's coach, public/js/coach.js). Burrnip's own `idle` still plays the moment the player
// talks to him — which is beat 2's objective, and the one place a new player learns "Accept".
//
// KEYED ON CHAIN POSITION, NOT ON `greeted`. nextChainQuest returns the first TUTORIAL_QUESTS
// entry that is neither done nor in flight, so this is idempotent by construction — a reconnect
// mid-chain re-accepts nothing, and an OLD SAVE stranded partway through the retired four-beat
// chain resumes at its own next beat rather than restarting. `char.greeted` is no longer read by
// anything; it stays in sanitizeChar untouched (deleting a persisted latch buys nothing and costs
// a migration).
//
// GUARDS: only in the nook, only while the chain is unfinished, and only if the guide is actually
// in the level — an edited zone with no Burrnip gets silence rather than an unfinishable beat.
const GREETER_KEY = 'burrnip'; // the nook's authored guide — also the GIVER_CHAINS key for the tutorial chain

function startTutorialChain(p) {
  // THE LAST BEAT IS DONE IN THE DREY (quests.js tutBoard), so it is the one beat a graduate can still owe:
  // one who finished the nook before the beat existed and has not left, or one who dropped it. Burrnip
  // cannot be walked back to, so it is put back in their paws here, wherever they log in. nextChainQuest
  // names it only when every beat before it is done, and a veteran has it marked done (persistence.js v4).
  if (p.char.tutorialDone) {
    const last = nextChainQuest(p.char, GREETER_KEY);
    if (last?.id === 'tutBoard' && acceptChainBeat(p, last, { silent: true })) syncQuests(p);
    return;
  }
  if (p.zone !== TUTORIAL_ZONE) return;      // only the nook runs the rest of the chain
  if (!S.zones.get(p.zone)?.npcs?.some((n) => n.key === GREETER_KEY)) return; // no guide authored — stay silent
  // Already carrying a beat? Then this is a reconnect mid-chain and there is nothing to do.
  if (TUTORIAL_QUESTS.some((q) => p.char.quests.active[q.id])) return;
  const next = nextChainQuest(p.char, GREETER_KEY);
  // SILENT: no accept toast. The tracker row IS the notification, and the coach's lit key under it
  // is the instruction — a toast on frame one would be a fourth surface saying the same thing.
  if (next && acceptChainBeat(p, next, { silent: true })) syncQuests(p);
}

export function skipTutorialFor(p) {
  const c = p.char;
  if (!c || c.tutorialDone || c.leftHollow || c.zone !== TUTORIAL_ZONE || c.level !== 1) return false;
  if (!c.quests || !c.quests.active || !Array.isArray(c.quests.done) || c.quests.done.length) return false;
  let xp = 0, acorns = 0;
  for (const q of TUTORIAL_QUESTS) {
    delete c.quests.active[q.id];
    c.quests.done.push(q.id);
    xp += q.rewards?.xp || 0;
    acorns += q.rewards?.acorns || 0;
  }
  if (!c.quests.active.seekElder && !c.quests.done.includes('seekElder')) c.quests.active.seekElder = { n: 0 }; // what the last lesson would have handed over: where to go now
  c.acorns = (c.acorns || 0) + acorns;
  c.xp = (c.xp || 0) + xp;
  while (c.xp >= nextXp(c.level)) { c.xp -= nextXp(c.level); c.level++; }
  if (c.profs && Array.isArray(c.profs.picked) && !c.profs.picked.length) { c.profs.picked.push('forage'); c.profs.auto = 'forage'; }
  if (!c.equip.weapon) c.equip.weapon = { b: 'twigSword', r: 0, s: (Math.random() * 0xffffffff) >>> 0 };
  addItem(c, { b: 'redBerry', q: 3, s: 1 });
  c.tutorialDone = true;
  c.leftHollow = true;
  c.zone = 'drey';
  delete c.x; delete c.z; delete c.elev; // no saved spot in the Drey: the join places them at its spawn
  recompute(p);
  p.hp = p.maxHp;
  markDirty();
  return true;
}

export function joinWorld(p) {
  S.metrics.logins++; // P7-7 telemetry
  if (p.skipTutorial) { skipTutorialFor(p); delete p.skipTutorial; }
  // W-C backfill: characters that graduated BEFORE the one-way flag existed carry no `leftHollow`,
  // and their `visited` list always names their spawn zone — so "not standing in the nook but has
  // been there" is exactly the population the flag would have latched for. Idempotent, and it can
  // never fire for someone currently inside (their char.zone IS the nook).
  if (!p.char.leftHollow && p.char.zone !== TUTORIAL_ZONE && (p.char.visited || []).includes(TUTORIAL_ZONE)) {
    p.char.leftHollow = true;
    markDirty();
  }
  // ZONE REORDER D3 backfill — the exact mirror of the leftHollow one above, and NOT optional.
  // Every character who cleared chapters 3-4 before this flag existed carries no `cellarFound`,
  // and without this they would log in to find their town door mysteriously bolted against a
  // dungeon they have already looted. `visited` naming the cellar is exactly the population the
  // latch would have fired for. Idempotent, and it costs one list scan on login.
  if (!p.char.cellarFound && (p.char.visited || []).includes(CELLAR_ZONE)) {
    p.char.cellarFound = true;
    markDirty();
  }
  // TUTORIAL ONBOARDING §2.8 backfill — the exact mirror of the leftHollow one above, and it must
  // run AFTER it (that line is what makes this one fire for the pre-flag population). Every
  // character who left the nook before `tutorialDone` existed is a graduate BY CONSTRUCTION: the
  // nook is one-way (hollowClosedTo), so they can never re-enter it, can never be offered the
  // chain, and must never meet a bolted door they have no way to unbolt. Reading `leftHollow`
  // rather than `visited` is deliberate — `visited` names a zone you once stood in, `leftHollow`
  // names the transition this door is actually about. Idempotent, one property read.
  if (!p.char.tutorialDone && p.char.leftHollow) {
    p.char.tutorialDone = true;
    markDirty();
  }
  S.metrics.maxLevelSeen = Math.max(S.metrics.maxLevelSeen, p.char.level);
  // CHEEK CARGO: settle the cheeks BEFORE placeInZone, which announces this player to the zone with
  // {t:'pj', p: publicPlayer(p)} — so everyone (and the welcome below) sees the right face on the
  // first frame instead of a corrective rebuild a moment later. This is also the ONLY refresh an
  // offline inventory change ever gets (the Magpie returns stolen gear straight into an offline
  // record — server/enemies.js returnStolenItem) and the one that reconciles a legacy stored
  // `cheeks` from back when it was a creator slider. No broadcast: p has no zone membership yet.
  refreshCheekCargo(p, false);
  const zone = placeInZone(p, p.char.zone, p.char.x || undefined, p.char.z || undefined);
  recompute(p);
  p.hp = p.maxHp;
  // share an active shrine blessing with squirrels who log in during the window
  if (S.shrineBlessUntil && Date.now() < S.shrineBlessUntil) {
    p.buffs = (p.buffs || []).filter((b) => b.k !== 'dmg');
    p.buffs.push({ k: 'dmg', until: S.shrineBlessUntil });
  }
  applyBellBuff(p); // ...and an active Founding Bell buff if you log in to the Drey
  refillBoard();
  send(S.sockets.get(p.id), {
    t: 'welcome',
    id: p.id,
    proto: PROTO, // B9: stale-client detection across deploys
    // GUEST PLAY (wire, additive): TRUE only for a guest session; `undefined` for everybody else,
    // which JSON.stringify DROPS — so a real player's welcome frame is byte-identical to the one
    // this server sent before the feature existed, and an old client simply never sees the field.
    // The client reads it to paint the "progress won't be saved" badge and to stop offering Save.
    guest: p.guest || undefined,
    // TUTORIAL ONBOARDING §2.8 (wire, additive, the EXACT `guest` idiom above): has this character
    // finished the nook's chain? The client reads it to draw the nook's exit portal BOLTED — beam
    // hidden, torus dimmed, label unchanged — for anyone the server would refuse at the door, so
    // what is drawn and what the server will do agree from the first frame. `undefined` for every
    // character who has not earned it, which JSON.stringify drops, so a fresh player's welcome
    // frame is byte-identical to the one this server sent before the field existed; an old client
    // never reads it, draws the ring bright as today, and is refused on the walk — the correct
    // degrade. The SERVER refuses regardless of what any client draws (the portal tick).
    tutorialDone: p.char.tutorialDone || undefined,
    worldId: WORLD_ID,
    worldSeed: S.worldSeed,
    event: S.event,
    resume: issueResumeToken(p.char), // one-click "return to game" credential
    you: publicPlayer(p),
    inv: p.char.inv,
    equip: p.char.equip,
    larder: p.char.larder || {}, // CHEEKS/LARDER: seed the Larder panel on join
    bagSlots: p.char.bagSlots,   // CHEEKS: seed the bag-grid size on join
    // CHEEK CARGO (PROTO 21): the per-character opt-out, so the ⚙ Settings checkbox can render its
    // real state on join. Sent as 0|1; MISSING MEANS ON everywhere it's read (an old server, a
    // dropped field, a pre-feature save), which is the shipping default.
    cheekCargo: p.char.hideCargo ? 0 : 1,
    stats: {
      hp: Math.round(p.hp), maxHp: p.maxHp, xp: p.char.xp, next: nextXp(p.char.level),
      level: p.char.level, acorns: p.char.acorns, kills: p.char.kills, buffs: [],
      // #36: carry the stamina ceiling in the welcome too (it's per-level now, WP-5A) so the
      // stamina bar + the Character Specs sheet read the right max from join, not the flat-100
      // default that stood until the first full sendStats. Additive field; old clients ignore it.
      maxStamina: p.maxStamina,
      // THE TREE CALLING: the same field sendStats carries, so the wings and the touch card are
      // right from the first frame rather than from the first full stats frame.
      treeForm: isTreeSquirrel(p.char) ? 1 : undefined,
    },
    quests: publicQuests(p.char),
    profs: { picked: p.char.profs.picked },
    editor: editorPayload(p), // gate the in-game editor + map picker + Devs dialog
    zone: zonePayload(zone, p),
  });
  syncProfs(p);
  syncQuests(p); // follow the welcome with quest markers for this zone's NPCs
  // X-10: and the mute list, so the client's local filtering (speech bubbles, whisper drops) is
  // rebuilt from the server's copy on every load. A post-welcome sync rather than a `welcome`
  // field, matching syncProfs/syncQuests above — same reason: it keeps the welcome's shape frozen,
  // so this ships without a PROTO bump and an old client simply ignores the extra frame.
  syncMutes(p);
  // TOP SQWIRL: and who is wearing the crown, on that same post-welcome sync idiom and for that
  // same reason. `quiet:1` inside — this frame is state, not a handoff (see sendTopSqwirl).
  sendTopSqwirl(p);
  // TUTORIAL ONBOARDING §2.2: last, so the chain's first beat lands as a `quests` frame on a
  // client that already has the welcome + zone + markers in hand and can render the tracker (and
  // the coach card under it) against a fully-built world. Same position the greeter held.
  startTutorialChain(p);
  // GUEST PLAY: say the one thing a guest must not discover by losing an hour of play. It rides
  // the existing toast channel — no new wire type, no HUD panel — and lands after the greeting so
  // it is the last thing on screen. The PERSISTENT reminder is the badge the client paints off
  // `welcome.guest`, and beside both of those is the 🍃 leaf the client paints onto the nameplate
  // and every chat line from the `guest` flag (the name itself no longer says "Guest" — the owner
  // asked for real sqwirl names, so the marker moved off the name and onto the flag).
  if (p.guest) sendTo(p.id, { t: 'toast', msg: '🍃 You’re playing as a guest. Nothing is saved. Make a sqwirl any time to keep your progress.' });
  // The arrival line carries the leaf INLINE rather than via a flag: it is a system line (id 0,
  // no name field), so there is nothing for the client's name renderer to decorate.
  broadcastAll({ t: 'chat', id: 0, name: '', text: `${guestLabel(p.char.name, p.guest)} scurried into the world` });
}

export function handleGrantDev(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !isGrantOwner(p.char.name)) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  const name = String(msg.name || '').trim();
  if (!grantDev(name, !!msg.revoke)) { send(sock, { t: 'toast', msg: 'Enter a player name.' }); return; }
  for (const pl of S.players.values()) {
    if (String(pl.char.name).toLowerCase() === name.toLowerCase()) {
      pl.isOwner = isOwnerName(pl.char.name);
      sendTo(pl.id, { t: 'editorgrant', ...editorPayload(pl) });
    }
  }
  send(sock, { t: 'toast', msg: `${msg.revoke ? 'Revoked dev from' : 'Granted dev to'} "${name}".` });
  send(sock, { t: 'devlist', devs: devListPayload() }); // refresh the granter's Devs dialog live
}

// Editor-open signal (additive, HZ-EditGod): the owner-gated client editor (editor.js) sends
// this on enter()/exit()/refresh() so the server knows a real editor is live — not just that the
// player HAS access (p.isOwner), which anyone with a granted 🛠 carries around all the time even
// mid-fight. p.editing gates enemy target acquisition/aggro (enemies.js) and damagePlayer's
// invulnerability below; owner-gated here too so a non-owner can never self-flag it (e.g. a
// tampered client). Cleared on close (client sends on:false), disconnect (leaveWorld), and zone
// change (travel()) — refresh() re-sends on:true right after a still-active editor's own zone
// switch, so that's a one-tick blip, not a real gap.
export function handleEditMode(p, msg) {
  if (!EDITOR_ENABLED || !p.isOwner) return; // silent no-op — no need to toast a tamper attempt
  p.editing = !!msg.on;
}

function grantDevLive(p, reason) {
  grantDev(p.char.name);
  p.isOwner = isOwnerName(p.char.name);
  sendTo(p.id, { t: 'editorgrant', ...editorPayload(p) });
  if (reason) console.log(`[editor] ${p.char.name} — ${reason}`);
}
export { grantDevLive };

// #18 emotes: purely-social poses, no gameplay effect. Each is a slash command that broadcasts an
// additive {t:'ev',k:'emote',id,emote} — old clients whose net.js handleEvent switch has no such case
// (and no default) simply ignore it, so no PROTO bump is needed. dance + wave (the "hello") are the
// two the friends asked for; sit is the one persistent state.
// EMOTES 2.0: the roster grew (WP-1 moods/social + WP-4E "other ideas" + the flip Tricks). The
// generic set below covers every emote that's a plain /command with NO extra targeting — each just
// broadcasts its string. Three families are handled by their OWN branches ABOVE this generic one,
// because they need more than a broadcast: the DANCE family (bare /dance cycles a server-owned index
// so every viewer agrees; /dance1../dance3 pick explicitly), /highfive (bonk-style partner targeting
// + a synced pose to both), and /idle (server-revalidated idle roll). The idle FIDGET strings
// (facerub/tailfluff/…) and the unanswered-high-five 'airfive' are intentionally NOT in this set —
// they're broadcast only by the server (the /idle roll and the /highfive fallback), never a direct
// player command.
const EMOTES = new Set([
  'dance', 'wave', 'bow', 'sit', 'cheer',       // #18 classic five (unchanged behaviour)
  'flex', 'point', 'shrug', 'joy', 'sleep',     // WP-4E "other ideas" + WP-4D /joy (moods/social)
  'frontflip', 'backflip', 'sideflip',          // the flip Tricks (scope addition)
  // ARM RIG: directional pointing. /point still works (sweeps across the front); these aim a
  // real arm each way, and /pointback aims the TAIL. Plain additive emote strings on the SAME
  // 'emote' ev — old clients ignore an unknown string, so NO PROTO bump (see EMOTES header).
  'pointleft', 'pointright', 'pointfront', 'pointback',
]);
// Poses that PERSIST (stored in p.emote, ended by clearEmote on any real action — move/attack/
// ability/jump/climb). 'sit' is the shipped one; 'sleep' is the deliberate nap (WP-4E) and
// 'curlnap' the involuntary long-idle nap (WP-3). All three MUST live here AND in every clearEmote
// callsite or a squirrel strands mid-pose (HZ-Persistent-parity).
const PERSISTENT_EMOTES = new Set(['sit', 'sleep', 'curlnap']);
// WP-2: the bare /dance cycles through these in order (server owns p.danceIdx so remotes agree).
// The kinds are the pose-branch names in the client's animateSquirrel.
const DANCES = ['dance', 'dance2', 'dance3'];
// WP-3: the fidget pool the server rolls from on a validated /idle. Every viewer sees the SAME one
// (the server rolls, not the client). 'curlnap' is the deep-idle escalation, rolled separately.
const IDLE_FIDGETS = ['facerub', 'tailfluff', 'earscratch', 'lookabout'];

// #18: clear a stored emote (only ever 'sit') when the player moves or acts, and tell the zone so
// remote views drop the pose. Mirrors how blocking auto-releases — a persistent social state that
// yields the moment the player does something real. A no-op when nothing is stored (timed emotes
// never set p.emote), so it's cheap to call from every movement/action handler.
function clearEmote(p) {
  if (!p.emote) return;
  p.emote = null;
  p.emoteV = 0; // X-12: the nap-shape roll dies with the nap
  const zone = S.zones.get(p.zone);
  if (zone) broadcastZone(zone.id, { t: 'ev', k: 'emote', id: p.id, emote: null }); // emote:null → client stops the pose
}
export { clearEmote };

// X-10: hand a player their OWN mute list back. Owner-only by construction — one sendTo, never a
// broadcast — because who you have muted is nobody else's business (a leaked list is a ready-made
// harassment target). Sent on join, so a reloaded client rebuilds store.mutedPlayers instead of
// starting blank, and after every /mute or /unmute INCLUDING the refused ones: the client mutes
// optimistically on the keystroke, so the "your list is full (50)" path has to be able to pull that
// optimistic entry back out. Additive frame — a stale client has no `case 'muted'` and net.js's
// switch has no `default`, so it ignores this silently and keeps its old behaviour.
export function syncMutes(p) {
  sendTo(p.id, { t: 'muted', list: Array.isArray(p.char.muted) ? p.char.muted.slice() : [] });
}

// Slash-command chat parser. Returns true if the message was a command (and consumed),
// so index.js should NOT broadcast it as normal chat. Keeps the editor discoverable
// (no more silent "the button just isn't there").
export function handleChatCommand(p, text) {
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const sock = S.sockets.get(p.id);
  if (cmd === '/editor') {
    let msg;
    if (!EDITOR_ENABLED) msg = 'The level editor is turned off on this world.';
    else if (p.isOwner) msg = '🛠 You have editor access. Tap the 🛠 button (bottom-left) to start building.';
    else msg = editorClaimCode
      ? "You don't have editor access yet. An owner can grant you (Devs panel), or claim it with  /claimeditor <code>  (the code is in the server logs)."
      : "You don't have editor access. An existing owner can grant you via the editor's Devs panel.";
    send(sock, { t: 'toast', msg });
    return true;
  }
  if (cmd === '/claimeditor') {
    if (!EDITOR_ENABLED) { send(sock, { t: 'toast', msg: 'The level editor is turned off on this world.' }); return true; }
    const code = String(parts[1] || '').toUpperCase();
    if (!editorClaimCode) { send(sock, { t: 'toast', msg: 'No editor claim is available. This world already has an owner.' }); return true; }
    if (!code || code !== editorClaimCode) { send(sock, { t: 'toast', msg: 'Wrong or missing claim code. Find it in the server logs (/claimeditor <code>).' }); return true; }
    editorClaimCode = null; // one-time
    grantDevLive(p, 'claimed editor access via claim code');
    send(sock, { t: 'toast', msg: '👑 Editor access claimed. Tap 🛠 to start building.' });
    return true;
  }
  if (cmd === '/kick' || cmd === '/ban' || cmd === '/unban') {
    const banCmd = cmd === '/ban' || cmd === '/unban';
    if (banCmd ? !isGrantOwner(p.char.name) : !p.isOwner) {
      send(sock, { t: 'toast', msg: banCmd ? 'Only the world owner can ban or unban.' : 'Only owners can use moderation commands.' });
      return true;
    }
    const targetName = parts.slice(1).join(' ').trim();
    if (!targetName) { send(sock, { t: 'toast', msg: `Usage: ${cmd} <name>` }); return true; }
    const key = targetName.toLowerCase();
    if (cmd === '/ban' && isOwnerName(key)) {
      send(sock, { t: 'toast', msg: `"${targetName}" holds editor access. Revoke their dev access first (Devs panel), then ban.` });
      return true;
    }
    // …and a plain dev can't kick one either, so /kick can't be spammed at the owner as griefing.
    if (cmd === '/kick' && isOwnerName(key) && !isGrantOwner(p.char.name)) {
      send(sock, { t: 'toast', msg: 'You cannot kick another owner.' });
      return true;
    }
    if (cmd === '/unban') {
      BANNED_NAMES.delete(key);
      persistBans();
      send(sock, { t: 'toast', msg: `Unbanned "${targetName}" (name only: IP entries are pruned by editing bans.json).` });
      return true;
    }
    const target = findOnlineByName(key);
    if (cmd === '/ban') {
      BANNED_NAMES.add(key);
      // Also ban the live IP of an online target (an IP ban behind CGNAT can catch a whole campus
      // — see SECURITY.md; prefer name bans, reserve IP bans for repeat offenders).
      if (target) { const ip = S.sockets.get(target.id)?.clientIp; if (ip) BANNED_IPS.add(ip); }
      persistBans();
    }
    if (target) kickPlayer(target, cmd === '/ban' ? 'banned' : 'kicked');
    send(sock, { t: 'toast', msg: target
      ? `${cmd === '/ban' ? 'Banned' : 'Kicked'} "${target.char.name}".`
      : (cmd === '/ban' ? `Banned "${targetName}" (offline: the name is refused at join).` : `No online sqwirl named "${targetName}".`) });
    return true;
  }
  // Owner-issued passphrase reset for a locked-out friend. Mints a single-use, 30-min code and
  // toasts it back to the ISSUING owner ONLY, to hand to the player over the same out-of-band
  // channel that already verified their identity. The player redeems it on the title screen.
  // SEC-1: gated on the NARROW isGrantOwner, matching grantdev. The old reasoning ("issuing a
  // reset doesn't cascade privilege the way granting dev does", HZ-F) had it backwards — the
  // privilege is in the TARGET, not in the issuing. On the wide p.isOwner gate, an owner who
  // granted plain dev to a friend had handed them the account: `/resetpass <owner>` toasted them a
  // valid code, the unauthenticated {t:'resetpass'} socket rewrote the owner's passHash and
  // dropped resumeHash, and they logged in with full OWNER_NAMES authority while the real owner
  // was locked out. persistence.issueResetCode enforces the same rule independently (layer 2).
  if (cmd === '/resetpass') {
    if (!isGrantOwner(p.char.name)) { send(sock, { t: 'toast', msg: 'Only the world owner can issue password resets.' }); return true; }
    const targetName = parts.slice(1).join(' ').trim();
    if (!targetName) { send(sock, { t: 'toast', msg: 'Usage: /resetpass <name>' }); return true; }
    const char = getCharacter(targetName);
    // Revealing existence to an OWNER is fine — this is the issuing side; the public consuming side
    // (index.js) stays generic so it can't be used as an account-existence oracle.
    if (!char) { send(sock, { t: 'toast', msg: `No sqwirl named "${targetName}".` }); return true; }
    const issued = issueResetCode(char.name, p.char.name);
    // Layer 2 refused (a privileged target, and this issuer isn't allowed to reset one).
    if (!issued) { send(sock, { t: 'toast', msg: `"${char.name}" holds editor access. Their password can only be reset by the world owner.` }); return true; }
    const { code, expiresAt } = issued;
    send(sock, { t: 'toast', msg: `Reset code for "${char.name}": ${code} (expires in 30 min, single-use). Hand it to them directly. Never post it in a public/shared channel.` });
    // HZ-A: audit the ISSUANCE (who, for whom, expiry) — NEVER the code itself.
    console.log(`[reset] ${p.char.name} issued a reset code for "${char.name}" (expires ${new Date(expiresAt).toISOString()})`);
    return true;
  }
  if (cmd === '/tpto' || cmd === '/tpback') {
    const targetName = parts.slice(1).join(' ').trim();
    if (!canAdminTeleport(p)) {
      // Audit the refusal too (§6). /resetpass's console counterpart logs only successes, but the
      // admin console's ring logs refusals "so a name sweep gets no free tries on its misses" —
      // and this gate WILL be probed. The core would log an identical line; returning here keeps
      // it to exactly one per attempt.
      console.log(`[admintp] REFUSED ${p.char.name} → "${targetName.slice(0, 32)}" — not authorized`);
      send(sock, { t: 'toast', msg: ADMIN_TP_REFUSAL });
      return true;
    }
    if (cmd === '/tpback') { adminTeleportBack(p); return true; }
    if (!targetName) { send(sock, { t: 'toast', msg: 'Usage: /tpto <name>' }); return true; }
    adminTeleport(p, targetName);
    return true;
  }
  if (cmd === '/mute' || cmd === '/unmute') {
    const targetName = parts.slice(1).join(' ').trim();
    if (!targetName) { send(sock, { t: 'toast', msg: `Usage: ${cmd} <name>` }); return true; }
    const key = targetName.toLowerCase();
    if (!Array.isArray(p.char.muted)) p.char.muted = [];
    // X-10: every exit from here syncs the list back, refusals included — the client added this
    // name optimistically the moment the player hit Enter, so "already muted" and "list is full"
    // must both correct that guess rather than leave the two copies disagreeing.
    if (cmd === '/mute') {
      if (p.char.muted.includes(key)) { send(sock, { t: 'toast', msg: `You already muted "${targetName}".` }); syncMutes(p); return true; }
      if (p.char.muted.length >= 50) { send(sock, { t: 'toast', msg: 'Your mute list is full (50). Unmute someone first.' }); syncMutes(p); return true; }
      p.char.muted.push(key);
    } else {
      p.char.muted = p.char.muted.filter((n) => n !== key);
    }
    markDirty();
    syncMutes(p);
    send(sock, { t: 'toast', msg: `${cmd === '/mute' ? 'Muted' : 'Unmuted'} "${targetName}". (Their messages ${cmd === '/mute' ? 'are now hidden from' : 'are visible to'} you.)` });
    return true;
  }
  // X-2 WHISPERS — /w <name> <message> (aliases /whisper, /msg); /r replies to the last whisper
  // you RECEIVED. Private BY CONSTRUCTION: whisperTo() delivers with two direct socket sends and
  // never calls broadcastZone/broadcastAll, so there is no path by which a whisper reaches a third
  // player — the same structural argument that makes a toast private. Online targets only (no
  // mailbox in v1). Rides the SAME 600ms budget as every other slash command: index.js stamps
  // p.lastChatAt BEFORE it calls this, so a whisper flood and a chat flood spend one budget.
  if (cmd === '/w' || cmd === '/whisper' || cmd === '/msg' || cmd === '/r' || cmd === '/reply') {
    // Slice off the command from the ORIGINAL text (not parts.join) so the message keeps its own
    // spacing — a whisper is prose, and "hello    there" shouldn't be silently reflowed.
    const rest = text.trim().slice(cmd.length).trim();
    if (cmd === '/r' || cmd === '/reply') {
      if (!p.lastWhisperFrom) { send(sock, { t: 'toast', msg: 'No one has whispered you yet. Try /w <name> <message>.' }); return true; }
      whisperTo(p, p.lastWhisperFrom, rest, `Usage: ${cmd} <message>`);
      return true;
    }
    const { name, body } = splitWhisperTarget(rest);
    whisperTo(p, name, body, `Usage: ${cmd} <name> <message>`);
    return true;
  }
  // P7-5 the Dare: once you've felled this landing's Warden, tempt fate — each stack curses the
  // landings you descend into (extra affixes) and enriches your own spoils (+20% drop odds). The
  // stack clears when you leave the Depths. Chat-command MVP, no client UI (matches /mute).
  //
  // THE ENDLESS CLIMB reuses the verb rather than mirroring it (plan §3.7): `p.dareStacks` already
  // exists, is already cleared on every exit, is already wired into the loot roll and into the HUD.
  // One verb the player already knows, one field, one clear path. Deliberately NOT a second `/gale`.
  if (cmd === '/dare') {
    const onLadder = isDepths(p.zone) || isClimb(p.zone);
    if (!onLadder) { send(sock, { t: 'toast', msg: 'The Dare only calls in the Endless Depths and the Endless Climb.' }); return true; }
    const climbing = isClimb(p.zone);
    const zone = S.zones.get(p.zone);
    if (!zone?.wardenDown) {
      send(sock, { t: 'toast', msg: climbing
        ? '⚔️ Fell this bough\'s Warden before you tempt the sky.'
        : '⚔️ Fell this landing\'s Warden before you tempt the deep.' });
      return true;
    }
    p.dareStacks = (p.dareStacks || 0) + 1;
    send(sock, { t: 'toast', msg: climbing
      ? `☠️ You take the Dare (×${p.dareStacks}). The sky grows crueler, and its spoils richer.`
      : `☠️ You take the Dare (×${p.dareStacks}). The deep grows crueler, and its spoils richer.` });
    sendStats(p); // WP-2A: dareStacks changed — push it to the HUD promptly
    return true;
  }
  // /unstick — the parkour-pocket escape hatch: teleport to the CURRENT zone's spawn.
  // Geometry pockets narrower than the collision radius can trap a squirrel even with the
  // jump-clears-bumpers rule (every corner test fails in all directions). Same-zone-spawn
  // only (never a cross-zone escape), 3-minute cooldown so it can't be a combat-dodge macro.
  if (cmd === '/unstick') {
    const now2 = Date.now();
    if (now2 < (p.unstickCdAt || 0)) {
      send(sock, { t: 'toast', msg: `🪤 Unstick is resting. Try again in ${Math.ceil(((p.unstickCdAt - now2) / 1000))}s.` });
      return true;
    }
    const zone = S.zones.get(p.zone);
    if (!zone) return true;
    p.unstickCdAt = now2 + 180000;
    p.x = zone.spawnWorld.x;
    p.z = zone.spawnWorld.z;
    p.elev = resolveHeight(zone.dungeon, p.x, p.z, 0) ?? 0;
    // #43 (W-D): a same-zone teleport skips placeInZone, so the companion needs the hook directly
    // — and this is the one that matters most. /unstick exists BECAUSE the owner is wedged in a
    // pocket no walk can leave; leaving the sqwarrior behind wedges it in that same pocket, and
    // the AI's 22u snap is no safety net because an unstick hop is usually shorter than that.
    onOwnerPlaced(p);
    broadcastZone(zone.id, { t: 'ev', k: 'respawn', p: publicPlayer(p) }); // reuse: snaps remote views to the new spot
    send(sock, { t: 'toast', msg: '🪤 Popped free! You\'re back at the zone entrance.' });
    return true;
  }
  // WP-2 DANCE FAMILY: the bare /dance CYCLES through the dance variants (discovery — a new player
  // won't type /dance2, so repeating /dance is how they find there ARE variants), while /dance1..3
  // pick one explicitly (for the player with a favourite). The cycle index is SERVER-owned (p.danceIdx)
  // so every viewer sees the same move the caller triggered — never client-rolled. Same guards +
  // silent-no-op discipline as the generic emote branch below.
  if (cmd === '/dance' || cmd === '/dance1' || cmd === '/dance2' || cmd === '/dance3') {
    if (p.dead || p.blocking || p.climbing) return true; // silent consumed no-op
    const zone = S.zones.get(p.zone);
    if (!zone) return true;
    let kind;
    if (cmd === '/dance') {
      p.danceIdx = p.danceIdx || 0;
      kind = DANCES[p.danceIdx % DANCES.length];
      p.danceIdx++;
    } else {
      kind = { '/dance1': 'dance', '/dance2': 'dance2', '/dance3': 'dance3' }[cmd];
    }
    p.emote = null; // dances are timed (fire-and-forget) — auto-clear on the client past EMOTE_DUR
    broadcastZone(zone.id, { t: 'ev', k: 'emote', id: p.id, emote: kind });
    drillProgress(p, 'emote'); // TUTORIAL ONBOARDING §2.10 — beat 8; see the note on the generic branch below
    return true;
  }
  // WP-4 /highfive — the first POSITIVE player-to-player interaction. Reuse the #41 bonk scan to find
  // the nearest OTHER player you're FACING within reach on the same layer; on a hit, broadcast the
  // synced 'highfive' clap to BOTH ids (the client receive path drives self + remote identically, so
  // both squirrels start the clap on the same authoritative frame) plus one additive {ev,k:'hifive'}
  // contact-spark at the midpoint. No partner in range → a SOLO 'airfive' (the comedy: a hopeful hold
  // that slumps — pure client timing off emoteT, no server state). Touchless + effectless like the
  // bonk (never touches hp/aggro/knockback/position), so no consent gate is needed; rate-limited per
  // pair like the bonk so it can't be spammed as noise. Same guards + silent-no-op discipline.
  if (cmd === '/highfive') {
    if (p.dead || p.blocking || p.climbing) return true; // silent consumed no-op
    const zone = S.zones.get(p.zone);
    if (!zone) return true;
    const now = Date.now();
    const fx = Math.sin(p.rot);
    const fz = Math.cos(p.rot);
    let partner = null;
    let bestD = Infinity;
    for (const pid of zone.players) {
      if (pid === p.id) continue;
      const other = S.players.get(pid);
      if (!other || other.dead) continue;
      const dx = other.x - p.x;
      const dz = other.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > HIGHFIVE_RANGE) continue;
      if (d > 0.4 && (dx / d) * fx + (dz / d) * fz < ATTACK_ARC_DOT) continue; // must be roughly facing them
      if (!sameLayer(p.elev, other.elev)) continue;                            // no high-fiving through a floor
      if (d < bestD) { bestD = d; partner = other; }
    }
    if (partner) {
      p.lastHifiveAt = p.lastHifiveAt || {};
      if (now - (p.lastHifiveAt[partner.id] || 0) < HIGHFIVE_COOLDOWN_MS) return true; // per-pair spam guard
      p.lastHifiveAt[partner.id] = now;
      // both clap in sync (timed — p.emote stays null for both, so neither strands a pose)
      broadcastZone(zone.id, { t: 'ev', k: 'emote', id: p.id, emote: 'highfive' });
      broadcastZone(zone.id, { t: 'ev', k: 'emote', id: partner.id, emote: 'highfive' });
      // the contact celebration at the midpoint — a stale client with no 'hifive' case ignores it
      broadcastZone(zone.id, {
        t: 'ev', k: 'hifive',
        x: round2((p.x + partner.x) / 2), z: round2((p.z + partner.z) / 2),
        elev: round2(((p.elev || 0) + (partner.elev || 0)) / 2),
      });
    } else {
      p.emote = null; // solo air-five is timed (the pose itself times the hopeful-hold → sad-slump)
      broadcastZone(zone.id, { t: 'ev', k: 'emote', id: p.id, emote: 'airfive' });
    }
    drillProgress(p, 'emote'); // TUTORIAL ONBOARDING §2.10 — beat 8; the solo air-five counts too, it is still a pose the zone saw
    return true;
  }
  // WP-3 /idle — the SOUL of the ask: after a genuine idle stretch the squirrel comes alive on its
  // own, and (the charm) everyone nearby sees it. The CLIENT detects idleness (it knows its exact
  // input cadence) and asks; the SERVER RE-VALIDATES real idleness here (anti-grief: never trust the
  // client's "I'm idle" — a modified client strobing /idle while running gets a silent no-op) and
  // ROLLS the fidget authoritatively so every viewer agrees on which one plays. `/idle deep`
  // escalates to a persistent curl-nap (the long-idle "sleeping" gift, L5). Rides the same 600ms chat
  // throttle as every command. Silent consumed no-op on any rejection.
  if (cmd === '/idle') {
    if (p.dead || p.blocking || p.climbing) return true;
    if (p.emote) return true; // already posed (e.g. napping) — don't restart or stack
    const now = Date.now();
    // genuine-idle gate: no real move OR attack within the window. (This /idle send just stamped
    // p.lastChatAt in index.js, so the gate deliberately does NOT read lastChatAt.)
    if (now - (p.lastMoveAt || 0) < IDLE_VALIDATE_MS) return true;
    if (now - (p.lastAttackAt || 0) < IDLE_VALIDATE_MS) return true;
    const zone = S.zones.get(p.zone);
    if (!zone) return true;
    let emote;
    if (parts[1] === 'deep') {
      emote = 'curlnap';
      p.emote = 'curlnap'; // persistent — ends via clearEmote on any real action (like sit/sleep)
      p.emoteV = Math.random() < 0.5 ? 1 : 0; // X-12: the involuntary nap rolls its shape too
    } else {
      emote = IDLE_FIDGETS[Math.floor(Math.random() * IDLE_FIDGETS.length)];
      p.emote = null; // fidgets are timed (fire-and-forget)
    }
    broadcastZone(zone.id, { t: 'ev', k: 'emote', id: p.id, emote, ...(emote === 'curlnap' ? { v: p.emoteV } : {}) });
    return true;
  }
  // #18 emotes (generic): /wave /bow /sit /cheer + the EMOTES 2.0 solo poses. Guards mirror
  // handleAbility (alive + not blocking + not climbing — all three would have both paws committed);
  // every rejection is a silent consumed no-op (return true) so a rejected emote is never shouted to
  // the zone as chat. Rides the SAME 600ms chat throttle as every slash command (index.js gates on
  // p.lastChatAt BEFORE it calls this). No gameplay effect: purely a broadcast of a cosmetic pose.
  // Persistent poses (sit/sleep) are stored in p.emote and cleared on move/action; the rest are
  // fire-and-forget, so p.emote stays null for them.
  if (cmd[0] === '/' && EMOTES.has(cmd.slice(1))) {
    const emote = cmd.slice(1);
    // Locomotion P1 union: a latched climber can't emote either — both paws are on the wall
    // (mirrors the handleAttack/handleAbility p.climbing guards). Silent consumed no-op.
    if (p.dead || p.blocking || p.climbing) return true; // silent no-op, same shape as handleAbility's guard
    const zone = S.zones.get(p.zone);
    if (!zone) return true;
    p.emote = PERSISTENT_EMOTES.has(emote) ? emote : null;
    // X-12: a nap comes in two shapes (the ball, the back-sprawl) and the SERVER rolls which, so
    // every client — including late joiners via publicPlayer — renders the same squirrel the same
    // way. Additive `v` on the existing emote ev; old clients ignore it and just always curl.
    p.emoteV = emote === 'sleep' ? (Math.random() < 0.5 ? 1 : 0) : 0;
    broadcastZone(zone.id, { t: 'ev', k: 'emote', id: p.id, emote, ...(emote === 'sleep' ? { v: p.emoteV } : {}) });
    // TUTORIAL ONBOARDING §2.10 — BEAT 8 (`drill emote`). It has to be fired from INSIDE the three
    // emote branches, and that is a fact about the wire rather than a choice: there is no
    // {t:'emote'} message in this game — every emote rides {t:'chat'} as a slash command — so the
    // signal must be parsed out of the command. It cannot ride the generic `chat` drill either:
    // onChatSent is only reached by a line the zone actually heard, and a CONSUMED command never
    // reaches it (see its own comment). Placed after every guard (dead / blocking / climbing) and
    // after the broadcast, so it counts a pose the zone actually saw, past the 600 ms chat gate.
    drillProgress(p, 'emote');
    return true;
  }
  // WP-5A: owner /give <baseId> [rarity 0-4] [qty] — mint any item (built-in OR custom) into the
  // owner's own pack, to test/seed a custom item into play. Owner-gated (the /kick/ban gate); v1
  // keeps custom items to EXPLICIT injection so they never silently flood the RNG loot economy.
  if (cmd === '/give') {
    if (!p.isOwner) { send(sock, { t: 'toast', msg: 'Only owners can use /give.' }); return true; }
    const baseId = parts[1];
    if (!baseId || !BASES[baseId]) { send(sock, { t: 'toast', msg: `Usage: /give <itemId> [rarity 0-4] [qty]. Unknown item "${baseId || ''}".` }); return true; }
    const r = Math.max(0, Math.min(RARITIES.length - 1, parseInt(parts[2], 10) || 0));
    const qty = Math.max(1, Math.min(99, parseInt(parts[3], 10) || 1));
    const s = (Math.random() * 0x7fffffff) >>> 0;
    if (addItem(p.char, { b: baseId, r, s, q: qty })) {
      sendInv(p);
      send(sock, { t: 'toast', msg: `🎁 Gave you ${qty}× ${BASES[baseId].name}${BASES[baseId].custom ? ' (custom)' : ''}.` });
    } else {
      send(sock, { t: 'toast', msg: 'Your pack is full. Free a slot first.' });
    }
    return true;
  }
  return false;
}

// Find an online player by lowercased name (moderation targets).
function findOnlineByName(key) {
  for (const pl of S.players.values()) if (pl.char.name.toLowerCase() === key) return pl;
  return null;
}

// ---------------------------------------------------------------------------
// X-2 WHISPERS — the private-message core.
// ---------------------------------------------------------------------------
// One cap, matching the 140 index.js already slices a public chat line to. Applied again here
// because the {t:'whisper'} wire path is a DIFFERENT entry point from {t:'chat'} and a cap that
// only exists on one of two doors isn't a cap.
const WHISPER_MAX = 140;

function splitWhisperTarget(rest) {
  const low = String(rest || '').toLowerCase();
  let name = '';
  for (const pl of S.players.values()) {
    const n = pl.char.name;
    const k = n.toLowerCase();
    if ((low === k || low.startsWith(k + ' ')) && n.length > name.length) name = n;
  }
  if (name) return { name, body: rest.slice(name.length).trim() };
  const sp = rest.indexOf(' ');
  return sp < 0 ? { name: rest.trim(), body: '' } : { name: rest.slice(0, sp), body: rest.slice(sp + 1).trim() };
}

// ONBOARDING P2 — Old Burr's `drillWord` proof: a PUBLIC line actually went out. Called from
// index.js's chat case at the point the message has already survived the 600ms rate gate, the
// slash-command parser (a consumed command never reaches here — so /commands don't count) and the
// A7 word blocklist, i.e. the exact instant the Drey is about to hear it. A whisper deliberately
// does not count: the quest asks for a word "where the others can hear it".
// Lives here rather than inline in index.js so the dispatcher keeps its one-line-per-case shape and
// the quest module stays the only thing that knows what a drill signal is.
export function onChatSent(p) {
  drillProgress(p, 'chat');
}

// Deliver one whisper. Shared by the /w /whisper /msg /r slash commands above and by the
// {t:'whisper'} wire message (index.js), so BOTH doors get identical filtering, mute handling and
// caps — the alternative (a second copy in the dispatcher) is how one door ends up unfiltered.
// Always returns true: to handleChatCommand every outcome is "consumed", because a rejected
// whisper falling through to broadcast would shout the private message at the whole zone.
export function whisperTo(p, targetName, body, usage = 'Usage: /w <name> <message>') {
  const sock = S.sockets.get(p.id);
  const name = String(targetName || '').trim();
  const text = String(body || '').slice(0, WHISPER_MAX).trim();
  if (!name || !text) { send(sock, { t: 'toast', msg: usage }); return true; }
  // The chat blocklist. index.js runs checkChat AFTER the slash-command parser (so a passphrase-
  // bearing command isn't mangled), which means a CONSUMED command never reaches it — a whisper
  // has to run the filter itself or it would be the one unfiltered text channel in the game.
  if (!checkChat(text).ok) { send(sock, { t: 'toast', msg: 'Keep it friendly 🐿️' }); return true; }
  const key = name.toLowerCase();
  // Direction 1 — you muted THEM: refuse out loud. That's the sender's own state, so naming it
  // leaks nothing, and silently swallowing the whisper would look exactly like it landed.
  if (p.char.muted?.includes(key)) { send(sock, { t: 'toast', msg: `You've muted «${name}». /unmute them first.` }); return true; }
  const target = findOnlineByName(key);
  if (!target) { send(sock, { t: 'toast', msg: `«${name}» isn't in the oak right now.` }); return true; }
  // Direction 2 — they muted YOU: deliver nothing to them, and tell the sender nothing either.
  // Byte-for-byte what public chat does (index.js skips each receiver whose char.muted holds the
  // sender, with no notice back). Any other shape turns /mute into a "who has blocked me" oracle.
  const muted = target.char.muted?.includes(p.char.name.toLowerCase());
  if (!muted && target.id !== p.id) {
    target.lastWhisperFrom = p.char.name; // the /r target — session state, never persisted
    // GUEST PLAY: the sender's flag rides the frame, the same additive `|| undefined` idiom the
    // player snapshot and the chat line use, so the 🍃 leaf appears beside the name here too. A
    // whisper is the one private surface a guest keeps, which makes it the surface where knowing
    // who you are talking to matters most.
    send(S.sockets.get(target.id), { t: 'whisper', dir: 'in', id: p.id, name: p.char.name, text, guest: p.guest || undefined });
  }
  send(sock, { t: 'whisper', dir: 'out', id: target.id, name: target.char.name, text, guest: target.guest || undefined });
  // Deliberately NO logging of `text`. Public chat content is not logged server-side anywhere
  // today (the only chat-adjacent console line in the tree is the /claimeditor boot hint), and
  // the spec says mirror public chat exactly — so a private channel must not log MORE than the
  // public one does.
  return true;
}

// Boot an online player the same way the "replaced by a newer login" path does — grab the socket
// BEFORE leaveWorld (which deletes it), then close with 4008 so the client stands down and does
// NOT auto-reconnect (a plain /kick is the warning shot; /ban is the escalation that also refuses
// the name + IP at join).
function kickPlayer(target, reason) {
  const sock = S.sockets.get(target.id);
  leaveWorld(target);
  try { sock?.close(4008, reason); } catch { /* socket already gone */ }
}

// B3 (M4): flush shortly after a disconnect so a mid-interval crash (OOM/SIGKILL/swallowed fatal)
// can't roll back up to 20s of every online player's progress. Debounced by a module flag so a
// mass disconnect coalesces into one save instead of a thundering herd; the 20s autosave stays as
// the floor and the SIGTERM handler still does its own synchronous flush (both unchanged).
let saveScheduled = false;
function scheduleSave() {
  if (saveScheduled) return;
  saveScheduled = true;
  setTimeout(() => { saveScheduled = false; saveAll(); }, 2000);
}

export function leaveWorld(p) {
  if (p.ride) endRide(p, 'gone'); // feat/zip-slide: a rider who disconnects frees the line
  p.editing = false; // HZ-EditGod: belt-and-suspenders — p is deleted below anyway, but a clean flag beats a stale one if anything ever keeps a reference
  cancelTrade(p, true);
  dismissCompanion(p); // #43: a hired sqwarrior despawns on logout (session-only, never persisted)
  leaveParty(p);
  // GUEST PLAY: the disconnect flush is skipped for a guest. Not merely because it is pointless
  // (the record is not in `characters`, so a flush would write byte-identical bytes) but because
  // "pointless" is the wrong reason to leave it in: a guest joining and leaving would otherwise
  // schedule a full-store stringify+fsync per session, which is a free DoS amplifier on exactly
  // the surface that needs no credential. The position stamps above are skipped with it — there is
  // nothing left to stamp them onto once this function returns.
  if (!p.guest) {
    p.char.x = round2(p.x);
    p.char.z = round2(p.z);
    p.char.lastSeen = Date.now();
    markDirty();
    scheduleSave(); // B3: make the disconnect durable without waiting for the 20s autosave
  }
  const zone = S.zones.get(p.zone);
  if (zone) zone.players.delete(p.id);
  S.players.delete(p.id);
  S.sockets.delete(p.id);
  broadcastZone(p.zone, { t: 'pl', id: p.id });
  broadcastAll({ t: 'chat', id: 0, name: '', text: `${guestLabel(p.char.name, p.guest)} left the world` });
}

// ---------------------------------------------------------------------------
// SAVE THIS SQWIRL — the world half of a guest becoming an account
// ---------------------------------------------------------------------------
//
// persistence.claimGuest has already done the durable half (credentials minted, record put into
// `characters`, char.guest cleared). Everything left is LIVE state that other players can see, and
// it all has to change WITHOUT the session ending. A disconnect-and-rejoin would be the two-line
// version of this function and it is not acceptable: the player pressed a button called "Save this
// sqwirl", and answering it by throwing them back to a loading screen (dropping their party, their
// zone instance, their companion and their place in a fight) is the opposite of what they asked
// for.
//
// ── HOW THE RENAME REACHES OTHER CLIENTS ────────────────────────────────────────────────────
// There is NO rename path in this codebase. Nothing renames a live player: a name is fixed at
// join, and the only thing that has ever changed one on screen is a relogin, which reaches other
// clients as leaveWorld's {t:'pl'} followed by joinWorld's {t:'pj'}. That pair is the wire's whole
// vocabulary for "this squirrel is now described differently", and entities.js is why nothing
// smaller works: spawnRemotePlayer EARLY-RETURNS when the id is already in store.remotePlayers, so
// re-sending {t:'pj'} on its own is silently dropped and the nameplate keeps the old name and the
// 🍃 leaf forever.
//
// So the snapshot is re-broadcast as the pair, to the zone:
//     {t:'pl', id}  then  {t:'pj', p: publicPlayer(p)}
// which is the SAME two frames a relogin already produces, with none of the session teardown
// between them. Every other client drops the old actor and rebuilds it from a fresh snapshot that
// carries the new name and, because p.guest is cleared FIRST, no `guest` flag at all — which is
// what retires the 🍃 everywhere it is derived (the nameplate here, and from this moment on the
// chat lines, the whisper headers and the join/leave lines, all of which read p.guest live).
// The cost is one actor rebuild per viewer, once per session, at a moment the player chose.
// Sending it to the whole zone (rather than to everyone but the claimer) is safe by construction:
// removeRemotePlayer is a no-op for an id that was never in the map, and spawnRemotePlayer returns
// immediately for `store.myId`, so the claimer's own client ignores both frames.
//
// THE CROWN. syncTopSqwirl() is called last, and it is what lets a claimed sqwirl start counting:
// server/topsqwirl.js excludes `guest` records and reads `allCharacters()`, which the guest was
// never in. After the claim they are in the store with guest:false, so the very next recompute
// (this one) can hand them the crown if they have earned it.
export function claimedGuest(p, prevName) {
  p.guest = false; // BEFORE publicPlayer below: the snapshot's `guest` flag is derived from it
  // The same four stamps saveNow() makes, for the same reason: the record is now durable, so
  // where the player is standing at the moment they saved is worth writing down.
  p.char.x = round2(p.x);
  p.char.z = round2(p.z);
  p.char.zone = p.zone;
  p.char.lastSeen = Date.now();
  markDirty();
  scheduleSave(); // the coalesced backstop; index.js additionally awaits one immediate flush
  broadcastZone(p.zone, { t: 'pl', id: p.id });
  broadcastZone(p.zone, { t: 'pj', p: publicPlayer(p) });
  // The party panel prints member names from its own payload, so a rename inside a party would
  // otherwise leave the old one on every member's screen until the next join or leave.
  const party = getParty(p);
  if (party) pushPartyState(party);
  sendStats(p);
  if (prevName && prevName !== p.char.name) {
    broadcastAll({ t: 'chat', id: 0, name: '', text: `${prevName} is now known as ${p.char.name}` });
  }
  syncTopSqwirl();
}

export const TUTORIAL_ZONE = 'firsthollow';
// ZONE REORDER D3: the zone whose first arrival unbolts the Drey's cellar hatch. Named once
// here, like TUTORIAL_ZONE, rather than spelled as a literal at the latch and the backfill.
export const CELLAR_ZONE = 'cellar';
const hollowName = () => ZONE_DEFS[TUTORIAL_ZONE]?.name || 'the tutorial nook'; // ONE source for the display name — never a second literal

export function hollowClosedTo(p, toZoneId) {
  if (toZoneId !== TUTORIAL_ZONE) return false;
  if (!p.char?.leftHollow) return false; // never walked out — the nook is still theirs
  return !p.isOwner;                     // editor access survives; a player's return does not
}

// A friendly refusal, not silence — a client that sends the travel message anyway must be told
// why nothing happened. Throttled on the same 2s discipline as the seal toasts: periTravel and
// the tick's portal-proximity check can both re-ask many times a second, and the "no" must never
// become its own send amplifier (DOS-3).
function refuseHollow(p) {
  const now = Date.now();
  if (now - (p.lastHollowToastAt || 0) < 2000) return;
  p.lastHollowToastAt = now;
  sendTo(p.id, { t: 'toast', msg: `🌿 ${hollowName()} is behind you now. That door only opens one way. Onward, little one!` });
}

// ZONE REORDER D3 — the refusal for a FLAG-GATED portal (portal.flagGate), on the identical
// throttle discipline as refuseHollow above and for the identical reason: the tick's
// portal-proximity check re-asks many times a second while a player stands on the door, and the
// "no" must never become its own send amplifier (DOS-3).
//
// The copy is flavor, and deliberately gives NO hint about the Bramblewood: the player is going
// there for chapter 3 anyway, so the hatch is a reward for the trip, not a puzzle to solve.
// Keyed off the flag name so a second flag-gated door would get its own line rather than
// inheriting a lie; the fallback stays honest for an authored gate with no bespoke copy.
const FLAG_GATE_REFUSALS = {
  cellarFound: "🔒 A rusted iron cover, bolted from below. Whatever's under the Drey hasn't been opened from this side in a long time.",
  // TUTORIAL ONBOARDING §2.8 — the nook's exit, bolted until Burrnip's chain is finished. It names
  // the PERSON and the CONDITION rather than the mechanism, because the player can see the way to
  // clear it (the tracker is on screen and the objective is in it) and a door you can see and
  // cannot open is a promise, not a puzzle. Rides the SAME 2 s throttle as the hatch's line below,
  // which is the whole reason this table is keyed by flag name: the tick's portal-proximity check
  // re-asks many times a second while a player stands on the door.
  tutorialDone: "🔒 Bolted till Burrnip says you're ready. Finish his lessons.",
};
function refuseFlagGate(p, portal) {
  const now = Date.now();
  if (now - (p.lastFlagGateToastAt || 0) < 2000) return;
  p.lastFlagGateToastAt = now;
  sendTo(p.id, { t: 'toast', msg: FLAG_GATE_REFUSALS[portal.flagGate] || '🔒 This way is shut to you for now.' });
}

// ACT IV — the refusal for a DEED-GATED portal, on the identical 2 s throttle as the two above and
// for the identical reason (DOS-3: the tick's portal-proximity check re-asks many times a second
// while a player stands on the door, and the "no" must never become its own send amplifier).
// Keyed by quest id so a second deed-gated door gets its own line rather than inheriting a lie.
// The copy names the DEED, not the mechanism: the way to clear it is a fight the player can see
// from where they are standing, so a visible-but-shut door is a promise rather than a puzzle.
const DEED_GATE_REFUSALS = {
  spur4: '🔒 The wind off the west face is still full of wings. Take the crown off Stormcrown first.',
};
function refuseDeedGate(p, portal) {
  const now = Date.now();
  if (now - (p.lastFlagGateToastAt || 0) < 2000) return;
  p.lastFlagGateToastAt = now;
  sendTo(p.id, { t: 'toast', msg: DEED_GATE_REFUSALS[portal.deedGate?.quest] || '🔒 This way is shut to you for now.' });
}

// --- THE ENDLESS CLIMB: THE STORY GATE (plan §3.2) ----------------------------------------------
//
// Read the QUEST ID, never the chapter number. 'firstDrey' is Old Mast's fifth beat (kill skyreaver
// x1 at Lv40, server/quests.js), which the four-act renumbering makes chapter 17, the close of Act
// III. The Depths' gate reads `main10` the same way for the same reason, and it is the reason the
// renumbering cannot break either gate.
//
// `highest > 0` is the GRANDFATHER CLAUSE, copied from the Depths' `deepest > 0` for the same
// reason: it is the escape hatch that lets a future re-tune move the gate without stranding anyone
// who already climbed under the old one.
//
// Called from two places, deliberately: zonePayload (which omits the door for an ungated player) and
// travel's climb branch (which refuses it). One function so the two can never disagree.
export function canEnterClimb(char) {
  return (char?.quests?.done || []).includes('firstDrey') || (char?.highest || 0) > 0;
}

// Where a portal sets you down: its own toTile, or (fix/world-notes) the tile a POI of the
// destination level names (`toPoi`: the Bramblewood's door down lands at the cellar's
// pois.bramblewoodLanding, beside the door back up, wherever the cellar's seed put it).
export function portalArrival(portal) {
  if (portal.toTile) return portal.toTile;
  const poi = portal.toPoi && S.zones.get(portal.to)?.dungeon?.pois?.[portal.toPoi];
  return poi && Number.isFinite(poi.tx) && Number.isFinite(poi.ty) ? { tx: poi.tx, ty: poi.ty } : undefined;
}

export function travel(p, toZoneId, toTile, toElev) {
  // W-C: the tutorial nook is one-way once you've left it (see hollowClosedTo above). Checked
  // FIRST, before p.editing is cleared and before the depths branch, so a refused travel is a
  // complete no-op — handleFellThrough's `if (p.zone === from) return` already treats an
  // unchanged zone as "travel refused" and skips its fall billing.
  if (hollowClosedTo(p, toZoneId)) { refuseHollow(p); return; }
  // HZ-EditGod: any zone change drops the edit-invulnerability flag — a real gameplay travel
  // (portal/depths/death/etc.) should never carry it across, and the level editor's OWN
  // zone-picker travel (leveledit.js) is the one case that should keep it: net.js's 'zone'
  // handler calls editor.refresh() when the client's editor is still active, which re-sends
  // {t:'editmode',on:true} right after this — so that path just sees a one-tick blip, not a gap.
  p.editing = false;
  // Endless Depths (P7-2): a `depths:N` destination isn't a static zone — route it to a
  // party-cohesive shard, gate the surface entrance (WP-4C: the Sunless Root, moved from
  // the Canopy), apply the re-entry waypoint, and record the deepest landing reached.
  // Landings always arrive at the shard's spawn (toTile/toElev are meaningless across a
  // regenerated instance).
  const dp = parseDepthsId(toZoneId);
  if (dp) {
    const descending = isDepths(p.zone); // moving landing→landing (hatch), not entering from the surface
    let landing = dp.landing;
    if (!descending) {
      // Surface entrance (now the Sunless Root, WP-4C — see zoneDefOf's matching offset
      // move, HZ-4-D): gate on the main story, then drop in at the re-entry waypoint (§4.2).
      // `char.deepest > 0` grandfathers pre-WP-4D divers who unlocked the Depths under the old
      // main7 gate; fresh players still need main10.
      const canEnterDepths = (p.char.quests?.done || []).includes('main10') || (p.char.deepest || 0) > 0;
      if (!canEnterDepths) {
        // THE GATE IS main10, WHICH IS CHAPTER 12 OF 21, so this line may not call it "the main
        // story". It could, once: when the Depths gate was written the spine ended at the Heartrot
        // and "finish the main story" was literally true. The ACT III FOLD promoted Old Mast's
        // Elderwood chain onto the spine (chapters 13-17) and ACT IV added the Stonebough Spur
        // (18-21), so the sentence now tells a level-29 squirrel the game is over with nine
        // chapters, eleven levels and eight zones still above them: the exact failure
        // shared/acts.js was written to stop the journal committing.
        //
        // WHAT IT SAYS INSTEAD names the same gate in the gate's own words. main10 IS the Heartrot,
        // and main10's text is "End it, and you end the Hollowing for good." So the refusal quotes
        // the chapter it is keyed on rather than claiming a rank in the story that will move again
        // the next time a brief appends an act.
        sendTo(p.id, { t: 'toast', msg: '🌰 The Endless Depths are sealed until the Heartrot falls and the Hollowing is ended.' });
        return;
      }
      // WP-4C/HZ-4-D rescale migration (persistence.js migrateChar): a diver who earned `deepest`
      // against the OLD 15+N enemy scaling gets ONE re-entry dropped at landing 1 instead of the
      // usual max(1, deepest-5) waypoint — `deepest` itself is untouched (leaderboard history).
      // char.reentry is consumed (deleted) right here so it only ever fires once.
      if (p.char.reentry != null) {
        landing = p.char.reentry;
        delete p.char.reentry;
        markDirty();
        sendTo(p.id, { t: 'toast', msg: '🕳️ The Depths have deepened. Your descent starts anew (records kept).' });
      } else {
        landing = Math.max(1, (p.char.deepest || 0) - 5);
      }
      // Daily Dive (§4.2): the first surface entry each UTC day blesses this delve with +25% loot.
      const today = new Date().toISOString().slice(0, 10);
      if (p.char.dailyDive !== today) {
        p.char.dailyDive = today;
        p.diveBonus = 1.25;
        markDirty();
        sendTo(p.id, { t: 'toast', msg: '🌙 Daily Dive: the deep favors you today (+25% loot this delve).' });
      }
    }
    const shardId = resolveShard(p, landing);
    S.metrics.deepestSeen = Math.max(S.metrics.deepestSeen, landing); // P7-7 telemetry
    if ((p.char.deepest || 0) < landing) { p.char.deepest = landing; markDirty(); }
    const zone = placeInZone(p, shardId);
    applyBellBuff(p);
    send(S.sockets.get(p.id), { t: 'zone', zone: zonePayload(zone, p) });
    sendStats(p);
    onZoneEnter(p, zone.id);
    // P7-5: name the floor's affix(es) on arrival (existing toast shape — no protocol change).
    const at = affixToast(zone);
    if (at) sendTo(p.id, { t: 'toast', msg: at });
    return;
  }
  // THE ENDLESS CLIMB (plan §3.2, §3.7): a `climb:N` destination is the Depths branch above,
  // mirrored upward, field for field. Route it to a party-cohesive shard, gate the SUMMIT entrance,
  // apply the re-entry waypoint, and record the highest bough reached. Boughs always arrive at the
  // shard's spawn (its arrival deck): toTile/toElev are meaningless across a regenerated instance.
  const cbp = parseClimbId(toZoneId);
  if (cbp) {
    const ascending = isClimb(p.zone); // bough→bough (the knothole, or a fall), not entering from the summit
    let bough = cbp.bough;
    if (!ascending) {
      // Summit entrance (the Skyward Door at elderwood5's beacon). The door is already absent from
      // an ungated player's payload, so reaching here without the gate means a forged interact or a
      // future second entrance; it is refused, and the refusal names the story beat rather than the
      // mechanism, exactly as the Depths' does.
      if (!canEnterClimb(p.char)) {
        sendTo(p.id, { t: 'toast', msg: '☁️ The sky above the crown is shut until the Redtail falls. Finish Old Mast\'s last errand first.' });
        return;
      }
      // The one-shot re-entry override, reserved for the day CLIMB_LEVEL_BASE moves to 60 (§3.8,
      // consequence 3). Nothing writes `char.reentryClimb` today; it is read, consumed and toasted
      // here so that migration is one line in persistence.js when it comes, with this path already
      // proven. WP-4C's `char.reentry` is the precedent, line for line: the RECORD is left alone
      // (it is the leaderboard's permanent history), only the waypoint moves.
      if (p.char.reentryClimb != null) {
        bough = p.char.reentryClimb;
        delete p.char.reentryClimb;
        markDirty();
        sendTo(p.id, { t: 'toast', msg: '☁️ The sky has been re-measured. Your climb starts anew (records kept).' });
      } else {
        bough = Math.max(1, (p.char.highest || 0) - 5);
      }
      // FIRST LIGHT (§3.7): the first summit entry each UTC day blesses this climb with +25% loot.
      // It sets `p.diveBonus`, the SAME session field the Daily Dive uses, deliberately reused
      // rather than duplicated: it already means "this delve pays more", and a second
      // identically-shaped field would be two things to clear on every exit path instead of one.
      const today = new Date().toISOString().slice(0, 10);
      if (p.char.dailyClimb !== today) {
        p.char.dailyClimb = today;
        p.diveBonus = 1.25;
        markDirty();
        sendTo(p.id, { t: 'toast', msg: '☀️ First Light: the sky is with you today (+25% loot this climb).' });
      }
    }
    const shardId = resolveClimbShard(p, bough);
    S.metrics.highestSeen = Math.max(S.metrics.highestSeen, bough); // telemetry, `deepestSeen`'s twin
    // The persisted record, monotone max. A GUEST has a char record like anybody else but it is
    // never written to disk, so their `highest` is session-only exactly like everything else of
    // theirs: they can climb, the HUD counts their boughs, and nothing survives the logout. No
    // branch is needed for that and none is wanted; markDirty is a no-op for a guest's char.
    const firstEver = !((p.char.highest || 0) > 0); // read BEFORE the record write: see the toast below
    if ((p.char.highest || 0) < bough) { p.char.highest = bough; markDirty(); }
    const zone = placeInZone(p, shardId);
    applyBellBuff(p);
    send(S.sockets.get(p.id), { t: 'zone', zone: zonePayload(zone, p) });
    sendStats(p);
    onZoneEnter(p, zone.id);
    const at = affixToast(zone);
    if (at) sendTo(p.id, { t: 'toast', msg: at });
    // The first time a player ever opens the door, say what the sky is. Keyed on the RECORD rather
    // than on a new persisted flag: `highest` is 0 exactly until the first arrival writes it, and it
    // only ever rises, so this fires once per character and no migration is needed. Read into
    // `firstEver` above the write, because the write has already happened by the time we are here
    // (and `highest === 1` would re-fire every entry for a climber whose record is stuck at 1).
    if (!ascending && firstEver) {
      sendTo(p.id, { t: 'toast', msg: '☁️ The beacon light goes up and does not stop. There is more tree above the crown than the crown ever admitted, and none of it is on any map. Climb.' });
    }
    return;
  }
  // Left the Depths or the Climb for the surface (the Sunless Root return, the Sunthrone return,
  // death→Drey, the periscope): the Dare's curse lifts and the Daily Dive / First Light blessing
  // ends (it re-arms only on the next day's first descent or climb).
  //
  // ONE OF THE THREE CLEAR SITES (plan §3.7: ":1624, :1777, :2044"). Every one of them had to be
  // found and generalised, because a missed one leaks a loot bonus into the overworld: `diveBonus`
  // multiplies rollDepthLoot AND rollClimbLoot, and `dareStacks` rides the HUD.
  if (isDepths(p.zone) || isClimb(p.zone)) { p.dareStacks = 0; p.diveBonus = 1; }
  let x, z, elev;
  const dest = S.zones.get(toZoneId);
  if (toTile && dest) {
    const w = tileToWorld(toTile.tx, toTile.ty);
    x = w.x;
    z = w.z;
    // arrive on the door's own layer: explicit toElev (a localized upper/lower
    // exit), else the top layer at the arrival tile (a deck), not under it.
    elev = toElev !== undefined ? toElev : topHeightAt(dest.dungeon, toTile.tx, toTile.ty);
  }
  const zone = placeInZone(p, toZoneId, x, z, elev);
  applyBellBuff(p); // pick up the live Founding Bell buff when you arrive in the Drey
  send(S.sockets.get(p.id), { t: 'zone', zone: zonePayload(zone, p) });
  sendStats(p);
  onZoneEnter(p, zone.id);
  // P6a-fix: signpost the descent — deadly if you drop in under-levelled. A caution, not a gate.
  if (zone.id === 'hollowdeep' && p.char.level < 14) {
    sendTo(p.id, { t: 'toast', msg: '⚠️ The Hollow Deep is deadly below level 15. Tread carefully, little one.' });
  }
  // W10-B/E8 — the SUMMIT ritual: reaching the Sunthrone (def.summit) records the `summited`
  // flag the first time — the ascending mirror of 'deepest landing'. Surfaced in the Specs panel
  // + the 🏆 ranks beside Deepest (E5); permanent, a story friends compare. sendStats re-sends
  // it so the Specs sheet lights up immediately on arrival.
  if (zone.def?.summit && !p.char.summited) {
    p.char.summited = 1;
    markDirty();
    // "the top of the world TREE", one word added, and the word is load-bearing now in a way it
    // was not when this shipped. The Endless Climb starts on THIS TILE: server/zones.js injects the
    // Skyward Door at the Sunthrone's own pois.beacon for anyone who has finished 'firstDrey', and
    // the Answering Beacon's lit line down in the Hold already says "they say the light kept going
    // up". So a flat "the top of the world" is a promise the game breaks within the hour.
    // shared/acts.js already draws the distinction the copy needed: the Sunthrone is the top of the
    // world TREE (ASCENT_SUMMIT_Y), the Aerie is the top of the stone beside it, and the sky above
    // the crown is not on any map. This is still the altitude climax; it is just no longer the lid.
    sendTo(p.id, { t: 'toast', msg: '🌅 You have reached the top of the Eldertree.' });
    sendStats(p);
  }
}

// ---------------------------------------------------------------------------
// TP-1 — ADMIN TELEPORT-TO-PLAYER (`/tpto <Name>`, `/tpback`)
// ---------------------------------------------------------------------------
// Move the CALLER beside any online player, in any zone, ignoring the gates a gameplay route
// would have to satisfy. It never touches the target's account, inventory, position or state.
//
// WHY THIS IS OWNER-ONLY AND NOT `p.isOwner` LIKE /kick. Read literally, SEC-1's rule ("the
// privilege is in the TARGET, not in the issuing") says this is harmless — nothing about the
// target's privilege changes what the caller gets. That reading is incomplete. SEC-1's deeper
// lesson is ESCALATION CASCADES: what does the new capability reach that it could not before?
// Teleport is an ARBITRARY-ZONE-ENTRY primitive, and three deliberate gates stand between a
// player and a zone —
//   1. the Depths story gate + re-entry waypoint (travel's dp branch): main10, and a landing
//      remapped to max(1, deepest-5). A teleport to a diver on landing 40 walks around BOTH.
//   2. canLeaveZone's boss seal: "a sealed destination keeps you out" — we land inside one.
//   3. hollowClosedTo: the one-way tutorial nook (already exempts p.isOwner, so not newly opened).
// Each was written on purpose and each has a test defending it. A capability whose whole job is
// to step over them belongs at the NARROWEST gate we have, not the widest.
//
// And the abuse case that actually matters: teleport-to-player is the most-abused GM power in the
// genre's history — following someone who wants to be left alone. Every other player-to-player
// capability here is consent-shaped (/mute is the target's own switch; whispers refuse silently
// to a muter; party/trade are offers). Teleport has no consent surface and CANNOT be given one: a
// "refuse teleports" flag would be honoured by every legitimate moderation use and ignored by
// exactly the case the tool exists for. So the mitigation is authorization + legibility + audit:
//   · AUTHORIZATION — owner-only keeps the set of people who can follow you anywhere at exactly
//     one: the person who owns the world. Widening to granted devs multiplies it by a roster that
//     grows for a COMPLETELY UNRELATED reason (dev is granted so somebody can build levels), and
//     the Devs panel gives no hint that build access also grants "I can be standing behind you in
//     ten seconds, in any zone, forever." That say/do mismatch is the exact shape of the SEC-3
//     /ban bug. ADMIN_TP_DEVS=1 exists for a world that runs a real moderation team and is OFF by
//     default, so turning it on is a deliberate act by whoever controls the deploy env — the same
//     "config, not runtime" boundary OWNER_NAMES already draws.
//   · LEGIBILITY — the arrival is already visible (placeInZone broadcasts 'pj'); we make it
//     unmissable by toasting the target. Cost: a mod loses the element of surprise on a cheater.
//     Worth it — an admin power that can be used unnoticed is the one that gets misused.
//   · AUDIT — one [admintp] stdout line per use AND per refusal (§6). Even the owner leaves a trail.
//
// SUMMON (pull a player TO me) is deliberately NOT here, in any form. Moving a non-consenting
// player interrupts whatever they were doing — it can drop them out of a boss fight or a Depths
// run mid-dive — and is a categorically bigger ask. If it is ever wanted it belongs behind an
// accept prompt like a party invite, not behind this command. There is no code path to it.
const TP_DEVS = process.env.ADMIN_TP_DEVS === '1' || process.env.ADMIN_TP_DEVS === 'true';
// ONE predicate, exported, used by EVERY door onto this feature (both chat commands today, the P2
// dropdown's {t:'admintp'} + {t:'whoonline'} tomorrow). Never a second copy of the rule.
// GUEST PLAY: `!p.guest` first, unconditionally, on BOTH sides of the TP_DEVS fork. p.isOwner is
// already guest-proofed in makeRuntimePlayer, but the else-branch reads isGrantOwner(name) — a
// name-string check — and the whole reason guest names are minted rather than chosen is that name
// strings should never be the last line of defence. /tpto is the admin door a guest gets nearest
// to, so it gets the explicit flag rather than an inherited one.
export const canAdminTeleport = (p) => !p.guest && (TP_DEVS ? !!p.isOwner : isGrantOwner(p.char.name));
const ADMIN_TP_REFUSAL = 'Only the world owner can teleport to a player.'; // mirrors /resetpass's wording

// Land BESIDE the target, never inside them: two squirrel models on the same x/z occlude each
// other and the arrival reads as a bug. That routine is `spotNear` in companions.js (imported
// above) — the SAME one a companion arrives by. P1 shipped a private copy here with a NOTE FOR THE
// INTEGRATOR asking for the hoist; this is that hoist. One candidate order (behind → flanks → the
// target's own tile), one 1.7u constant, one collision discipline, so the two can never drift.

// The caller-state guards, shared by /tpto and /tpback. Returns true — having already toasted the
// reason — when the caller must NOT be moved right now.
function adminTpBlocked(p) {
  // A corpse must not travel: the tick's respawn branch would yank you to the Drey moments later,
  // and teleporting a corpse also skips the death cost.
  if (p.dead) { sendTo(p.id, { t: 'toast', msg: '💀 You can\'t teleport while you\'re down. Respawn first.' }); return true; }
  // The trade freeze exists so items can't move under the atomic swap; a zone change strands the
  // counterparty's open window. tradeBusy() toasts the established message itself.
  if (tradeBusy(p)) return true;
  // DOS-3 verbatim. placeInZone stamps portalLockUntil = now + 2500 on EVERY placement; without
  // honouring it, /tpto is unthrottled zone re-entry — a full zonePayload build + JSON.stringify
  // + two broadcastZone sweeps per call. The 600ms chat budget alone is not enough (~1.6/s of
  // full zone payloads into a crowded hub). The "no" is throttled on its own 1s stamp so it can
  // never become its own send amplifier (periTravel's pattern).
  const now = Date.now();
  if (now < p.portalLockUntil) {
    if (now - (p.lastTpToastAt || 0) > 1000) {
      p.lastTpToastAt = now;
      sendTo(p.id, { t: 'toast', msg: '⌛ Let the world settle a moment before teleporting again…' });
    }
    return true;
  }
  return false;
}

// Bring the caller's BODY to a state a placement can accept. Every line here must run BEFORE the
// move, while p.zone still names the zone the broadcasts belong to.
function adminTpPrep(p) {
  // handleMove ignores client x/z for the whole duration of a climb latch, and endClimb broadcasts
  // to p.zone — so this has to happen here, in the old zone, not after the placement. (placeInZone
  // now clears the latch too, as of this change; this is the legible, broadcast-correct half.)
  if (p.climbing) endClimb(p);
  if (p.ride) endRide(p, 'gone'); // feat/zip-slide
  // Cross-zone, placeInZone would reset the glide block silently — but firing endGlide is strictly
  // better: the OLD zone gets a clean {k:'glide',on:0} and the airtime telemetry stays honest.
  // SAME-ZONE it is MANDATORY: none of placeInZone's reset runs on that path, so the caller would
  // keep a live glideY and — worse — a stale glideCeil/glideAnchorAt anchored to their OLD
  // position. Teleporting upward mid-glide would hand them a legal-looking altitude above a
  // ceiling computed somewhere else, violating the server-enforced monotonic-descent invariant
  // (anti-cheat clause 4).
  if (p.gliding) endGlide(p, true);
  // A teleport is a SURFACE arrival, so the next glide is a fresh takeoff — exactly how a wall
  // grab and a wall-jump launch are treated. (endGlide deliberately KEEPS the carry.)
  resetGlideCarry(p);
  // HZ-EditGod invulnerability must never ride across a placement. travel() does the same.
  p.editing = false;
}

// travel()'s tail, for the cross-zone branch. Same list returnThroughPortal mirrors.
function adminTpArrive(p, zone) {
  applyBellBuff(p);
  send(S.sockets.get(p.id), { t: 'zone', zone: zonePayload(zone, p) });
  sendStats(p);
  onZoneEnter(p, zone.id);
  const at = affixToast(zone); // the Depths' curse OR the Climb's, picked off the zone id
  if (at) sendTo(p.id, { t: 'toast', msg: at });
}

// Move `p` to (destZoneId, x, z, elev). Assumes the gates and guards have already run.
// Returns the zone actually landed in.
function adminTpMove(p, destZoneId, x, z, elev) {
  // Leaving the Depths for the surface lifts the Dare's curse and ends the Daily Dive blessing —
  // exactly as travel() and returnThroughPortal do. (Arriving IN the Depths sets neither: nothing
  // touches dareStacks, and diveBonus is a reward for descending, not for teleporting.)
  //
  // CLEAR SITE TWO OF THREE (plan §3.7), generalised to Depths-or-Climb. The condition stays
  // "leaving an endless ladder for something that is not one": a /tpto from a bough to another bough
  // keeps the Dare, exactly as landing-to-landing does, and crossing from the Depths to the Climb (or
  // back) clears it, which is right, since the stacks were earned against the other ladder's wardens.
  const wasEndless = isDepths(p.zone) || isClimb(p.zone);
  const goesEndless = (isDepths(p.zone) && isDepths(destZoneId)) || (isClimb(p.zone) && isClimb(destZoneId));
  if (wasEndless && !goesEndless) { p.dareStacks = 0; p.diveBonus = 1; }
  if (destZoneId === p.zone) {
    // SAME-ZONE — /unstick's shape exactly, and deliberately NOT placeInZone: routing a few-metre
    // hop through it would re-broadcast 'pl' then 'pj' (every client in the zone tears down and
    // rebuilds the actor) and re-send a whole zonePayload.
    const zone = S.zones.get(p.zone);
    p.x = x; p.z = z; p.elev = elev;
    // Same-zone placements skip placeInZone's stamp, so set it here — otherwise a same-zone /tpto
    // is the one door onto this feature with no arrival lock at all (DOS-3).
    p.portalLockUntil = Date.now() + 2500;
    // #43 (W-D): a same-zone teleport skips placeInZone, so the companion needs the hook DIRECTLY
    // — /unstick's comment is the precedent. Without it the sqwarrior is stranded where the owner
    // used to be, and the AI's 22u snap is no safety net across a zone-wide hop.
    onOwnerPlaced(p);
    broadcastZone(p.zone, { t: 'ev', k: 'respawn', p: publicPlayer(p) }); // reuse: snaps remote views to the new spot
    return zone;
  }
  // CROSS-ZONE. Passing an explicit elev selects placeInZone's TRUSTED AUTHORED ARRIVAL branch —
  // required, not incidental: the ground-snap fallback would drop the admin off a Crown deck to
  // the floor below, and sameLayer() means "same zone, wrong layer" is functionally not-there.
  // spotBeside already validated x/z against the destination's collision.
  const zone = placeInZone(p, destZoneId, x, z, elev);
  adminTpArrive(p, zone);
  return zone;
}

// `/tpto <Name>` — the core. Also the function P2's {t:'admintp'} handler will call directly,
// which is why the authorization is re-checked here (LAYER 2, per SEC-1: persistence.issueResetCode
// enforces /resetpass's rule independently so a caller that forgets the command-level check still
// fails closed). Always returns true — to handleChatCommand every outcome is "consumed".
export function adminTeleport(p, targetName) {
  const name = String(targetName || '').trim();
  if (!canAdminTeleport(p)) {
    console.log(`[admintp] REFUSED ${p.char.name} → "${name.slice(0, 32)}" — not authorized`);
    sendTo(p.id, { t: 'toast', msg: ADMIN_TP_REFUSAL });
    return true;
  }
  if (!name) { sendTo(p.id, { t: 'toast', msg: 'Usage: /tpto <name>' }); return true; }
  const target = findOnlineByName(name.toLowerCase());
  // ORACLE NOTE (deliberate, do not "fix" this into a generic message): unlike /resetpass, this
  // reveals only ONLINE PRESENCE — which any player can already learn by typing `/w <name>` and
  // reading this exact toast. Same string, on purpose. No new oracle.
  if (!target) { sendTo(p.id, { t: 'toast', msg: `«${name}» isn't in the oak right now.` }); return true; }
  if (target.id === p.id) { sendTo(p.id, { t: 'toast', msg: "You're already exactly where you are." }); return true; }
  if (adminTpBlocked(p)) return true;
  // W-C: the tutorial nook latch, routed through the SINGLE source of truth rather than an ad-hoc
  // check. hollowClosedTo already exempts p.isOwner and our gate is never WIDER than that
  // exemption, so this opens no new hole today and refuses nobody who passes the gate above — it
  // is here so that the day the gate widens (or a caller arrives with isOwner unset), a teleport
  // is not the one placement path that forgot the nook is one-way.
  if (hollowClosedTo(p, target.zone)) { refuseHollow(p); return true; }
  // THE GATE THIS COMMAND WALKS AROUND, on purpose: canLeaveZone's boss seal, in BOTH directions
  // (sealed origin, sealed destination). It is the single most useful thing /tpto does — the case
  // where you most need to reach a player is the one where they are stuck in a bugged boss fight.
  // The arrival does NOT clear zone.bossLock: the admin is subject to it on the way out like
  // anyone else, and can /tpto or /tpback out again. This is precisely why the command is
  // owner-only and audited.
  const from = p.zone;
  // Session-only, never persisted (the returnThroughPortal record-restore shape).
  p.tpBack = { zone: p.zone, x: p.x, z: p.z, elev: p.elev || 0 };
  adminTpPrep(p);
  const spot = spotNear(S.zones.get(target.zone), target.x, target.z, target.rot || 0);
  // DEPTHS: placeInZone with the target's EXACT shard id, never travel() and never resolveShard.
  //   · travel() treats a non-descending Depths entry as a SURFACE ENTRANCE — it enforces the
  //     main10 story gate and REMAPS the landing to max(1, deepest-5). A /tpto at a diver on
  //     landing 40 would be refused outright (admin never finished the main story) or silently
  //     land the admin on landing 1, in some other shard. returnThroughPortal documents and
  //     sidesteps this exact trap.
  //   · `depths:7` and `depths:7#2` are separate live zones with separate populations, so the
  //     shard id must be used VERBATIM. resolveShard is not consulted at all: it would apply
  //     party cohesion and the soft cap and could hand back a different world. The cap is
  //     deliberately ignored — an admin arriving is not a diver.
  //   · NOTHING is written to char.deepest / S.metrics.deepestSeen / char.dailyDive / diveBonus.
  //     An admin who teleports to a diver on landing 40 must not thereby rank as having REACHED
  //     landing 40 — deepest feeds the 🏆 Deepest rank and the Specs sheet. One line not written
  //     is what keeps a competitive board honest.
  adminTpMove(p, target.zone, spot.x, spot.z, target.elev || 0);
  // LEGIBILITY (§2.2): the target is TOLD, not merely shown. Existing toast shape — no wire change.
  sendTo(target.id, { t: 'toast', msg: `👑 ${p.char.name} just arrived beside you.` });
  sendTo(p.id, { t: 'toast', msg: `📍 Teleported to «${target.char.name}». /tpback returns you.` });
  // AUDIT. Both zones — the origin is what makes a pattern of follow-them-everywhere legible in
  // the log. Raw shard id, never the friendly label (this is an operator artefact). NO COORDINATES:
  // zone granularity is the auditable unit, exact position is surveillance.
  console.log(`[admintp] ${p.char.name} → "${target.char.name}" (${target.zone}) from ${from}`);
  return true;
}

// `/tpback` — the thing you want ten seconds after every single use. Same gate, same guards, same
// audit tag. The record SWAPS rather than clearing, so /tpback is a toggle between the two spots
// (and a second /tpback undoes a mis-aimed first one).
export function adminTeleportBack(p) {
  if (!canAdminTeleport(p)) {
    console.log(`[admintp] REFUSED ${p.char.name} ← back — not authorized`);
    sendTo(p.id, { t: 'toast', msg: ADMIN_TP_REFUSAL });
    return true;
  }
  const ret = p.tpBack;
  if (!ret) { sendTo(p.id, { t: 'toast', msg: 'Nowhere to go back to. Use /tpto first.' }); return true; }
  if (adminTpBlocked(p)) return true;
  if (hollowClosedTo(p, ret.zone)) { refuseHollow(p); return true; }
  // A Depths shard is ephemeral (cullDepths reaps it once it empties), and placeInZone silently
  // falls back to the Drey for an unknown id — which would look like the command misfiring.
  // Say so instead.
  if (!S.zones.has(ret.zone)) {
    p.tpBack = null;
    sendTo(p.id, { t: 'toast', msg: '🕳️ Where you came from is gone. That landing has closed.' });
    return true;
  }
  const from = p.zone;
  p.tpBack = { zone: p.zone, x: p.x, z: p.z, elev: p.elev || 0 };
  adminTpPrep(p);
  // The recorded spot was walkable when we left it, but a zone can change shape underneath you
  // (an editor save), so re-validate exactly as returnThroughPortal does.
  const dest = S.zones.get(ret.zone);
  const valid = canMoveTo(dest.dungeon, ret.x, ret.z, ret.x, ret.z, 0.4);
  const x = valid ? ret.x : dest.spawnWorld.x;
  const z = valid ? ret.z : dest.spawnWorld.z;
  const elev = valid ? ret.elev : (resolveHeight(dest.dungeon, x, z, 0) ?? 0);
  adminTpMove(p, ret.zone, x, z, elev);
  sendTo(p.id, { t: 'toast', msg: '↩️ Back where you were.' });
  console.log(`[admintp] ${p.char.name} ← back to ${ret.zone} from ${from}`);
  return true;
}

// DOS-1: the player-triggered "Save now" cooldown. saveAll() is a SYNCHRONOUS, fsync-durable,
// whole-store write (persistence.atomicWrite: openSync + writeFileSync + fsyncSync + a .bak
// copyFileSync + renameSync + a directory fsyncSync) — ~11ms on local NVMe against a 27KB store,
// and 20-60ms on a Railway network volume. Every one of those milliseconds is the event loop
// frozen for EVERYONE. 10s is far longer than any human taps a Save button and far shorter than
// the 20s autosave floor, so a real player never notices it.
const SAVE_COOLDOWN_MS = Number(process.env.SAVE_COOLDOWN_MS || 10_000);

// Player-triggered "Save now" from the menu — flush the live position + state
// to disk rather than waiting for the 20s autosave.
//
// DOS-1 (CRITICAL): this used to be `markDirty(); saveAll();` — an unthrottled synchronous
// fsync'd full-DB write reachable from `{"t":"save"}`, bounded only by the global 50 msg/s
// bucket. `setInterval(() => ws.send('{"t":"save"}'), 0)` from one devtools console meant
// 50 × ~11ms = ~570ms of BLOCKED EVENT LOOP per second from a single socket; two sockets
// stalled the server outright, the tick starved, everyone pinged out, /healthz stopped
// answering and Railway's healthcheck restart-looped the deploy. It was also a 2x write
// amplifier on the volume.
//
// Two independent brakes, because either alone leaves a hole:
//   (a) the per-player cooldown bounds how OFTEN one player can ask, and — unlike silence —
//       gives a button-masher an answer instead of a dead menu; and
//   (b) the write itself now rides scheduleSave()'s existing 2s coalescer (the same one
//       leaveWorld uses), so even N players saving in the same instant collapse into ONE
//       write. 2s is imperceptible for a "saved!" confirmation and the toast fires
//       immediately either way, so the save still FEELS instant.
// The disconnect flush (leaveWorld → scheduleSave) and the SIGTERM flush (index.js, its own
// synchronous saveAll) are untouched — durability on the paths that matter is unchanged.
export function saveNow(p) {
  const now = Date.now();
  // GUEST PLAY: refused BEFORE the cooldown stamp, so a guest hammering {t:'save'} cannot even
  // reach markDirty()/scheduleSave() — the two lines that would schedule a full-store fsync for a
  // record that is not in the store. The client is told not to send this (net.js drops it), but a
  // client is not a security boundary; this is. The toast is honest rather than an error: the
  // player chose "just play", and being reminded what that means is the whole point of the flow.
  if (p.guest) {
    sendTo(p.id, { t: 'toast', msg: '🍃 You’re playing as a guest, and there’s nothing to save. Nothing is kept when you leave.' });
    return;
  }
  if (now - p.lastSaveAt < SAVE_COOLDOWN_MS) {
    const wait = Math.ceil((SAVE_COOLDOWN_MS - (now - p.lastSaveAt)) / 1000);
    sendTo(p.id, { t: 'toast', msg: `💾 Already saved. Try again in ${wait}s.` });
    return;
  }
  p.lastSaveAt = now;
  p.char.x = round2(p.x);
  p.char.z = round2(p.z);
  p.char.zone = p.zone;
  p.char.lastSeen = now;
  markDirty();
  scheduleSave(); // DOS-1: coalesced (≤1 write per 2s across the whole server), never a sync fsync here
  sendTo(p.id, { t: 'toast', msg: '💾 Progress saved.' });
}

// Boss-fight zone lockdown: a sealed zone refuses portal entry + exit until the
// boss falls (kill) or every defender is gone (wipe → reset).
function sealZone(zone, boss) {
  zone.bossLock = boss.id;
  const name = ENEMY_TYPES[boss.type]?.name || 'The boss';
  broadcastZone(zone.id, { t: 'ev', k: 'seal', on: 1, name });
  for (const pid of zone.players) {
    sendTo(pid, { t: 'toast', msg: `🔒 ${name} blocks the way. The zone is sealed!` });
  }
}

function unsealZone(zone, reset = false) {
  if (!zone.bossLock) return;
  if (reset) {
    const boss = zone.enemies.find((e) => e.id === zone.bossLock);
    if (boss && !boss.dead) { boss.hp = boss.maxHp; boss.targetId = 0; }
  }
  zone.bossLock = 0;
  broadcastZone(zone.id, { t: 'ev', k: 'seal', on: 0 });
}

// Shared gate for any voluntary zone change (portals, return-home scroll, …):
// a sealed current zone traps you; a sealed destination keeps you out.
export function canLeaveZone(p, toZoneId) {
  const here = S.zones.get(p.zone);
  if (here && here.bossLock) return { ok: false, msg: '🔒 The zone is sealed. Defeat the boss to leave!' };
  const dest = S.zones.get(toZoneId);
  if (dest && dest.bossLock) return { ok: false, msg: '🔒 A boss fight rages beyond. The way is sealed.' };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// WP-2E: two-tier town portal scrolls — dynamic temp return portals
// ---------------------------------------------------------------------------

// After travel() has landed `p` in the Drey (base.warp), open a ~90s owner-only return portal
// near their arrival spot that carries them back to `origin` ({zone,x,z,elev}, recorded BEFORE
// the outbound travel). Session-only (never persisted) and broadcast so every squirrel already
// in the Drey can see it appear.
function spawnReturnPortal(p, origin) {
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  // ~2.5u from the arrival spot so it doesn't sit exactly on top of the player; fall back to the
  // arrival spot itself if that offset lands somewhere unwalkable.
  let x = p.x + 2.5;
  let z = p.z;
  if (!isWalkableWorld(zone.dungeon, x, z, 0.4)) { x = p.x; z = p.z; }
  const portal = {
    x, z, temp: true, id: nid(), ownerId: p.id, ret: origin,
    until: Date.now() + 90000,
    label: `Return to ${zoneDefOf(origin.zone)?.name || origin.zone}`,
    elev: p.elev || 0,
  };
  zone.portals.push(portal);
  broadcastZone(zone.id, { t: 'tport', add: { id: portal.id, x: portal.x, z: portal.z, label: portal.label, until: portal.until } });
}

// Send `p` back through a temp return portal to `ret` ({zone,x,z,elev}). Mirrors travel()'s tail
// (zone message + stats + onZoneEnter) for both branches:
//  - depths origin: re-resolve/rebuild the shard at the SAME landing (resolveShard) and arrive at
//    ITS spawn — never travel()'s surface-entrance path, which would remap via the re-entry
//    waypoint (max(1, deepest-5)) instead of honoring the recorded landing.
//  - normal-zone origin: placeInZone's explicit-coords form (a "trusted authored arrival") drops
//    the player back at the EXACT x/z/elev they left, validated with canMoveTo first in case the
//    zone changed shape under them (editor save) since they left.
function returnThroughPortal(p, ret) {
  // W-C: a Greater Return Scroll used FROM the tutorial nook records it as `origin`, so the temp
  // portal it opens in the Drey is a live door back in. Defense in depth — the tick's temp-portal
  // branch refuses (and, importantly, does NOT consume the portal) before it ever gets here, but
  // this is a function that PLACES a player, so it carries the same gate as travel().
  if (hollowClosedTo(p, ret?.zone)) { refuseHollow(p); return; }
  // W12-B (atlas F12): same defense-in-depth for the boss-seal gate. The tick's temp-portal
  // branch already refuses (without consuming the portal) before it ever reaches here, but this
  // is a function that PLACES a player, and every other placement path runs canLeaveZone.
  const gate = canLeaveZone(p, ret?.zone);
  if (!gate.ok) {
    const nowGate = Date.now();
    if (nowGate - (p.lastSealToastAt || 0) > 2000) {
      p.lastSealToastAt = nowGate;
      sendTo(p.id, { t: 'toast', msg: gate.msg });
    }
    return;
  }
  const dp = parseDepthsId(ret.zone);
  // THE ENDLESS CLIMB: a Greater Return Scroll used FROM a bough records that bough as `origin`, so
  // the trip back has to re-resolve the SHARD the same way the Depths' does. travel() is deliberately
  // not used for either: its summit-entrance path would remap the destination via the re-entry
  // waypoint (max(1, highest - 5)) instead of honouring the recorded bough.
  const cbp = parseClimbId(ret.zone);
  let zone;
  if (dp) {
    const shardId = resolveShard(p, dp.landing);
    zone = placeInZone(p, shardId);
  } else if (cbp) {
    const shardId = resolveClimbShard(p, cbp.bough);
    zone = placeInZone(p, shardId);
  } else {
    // CLEAR SITE THREE OF THREE (plan §3.7), generalised to Depths-or-Climb.
    if (isDepths(p.zone) || isClimb(p.zone)) { p.dareStacks = 0; p.diveBonus = 1; } // leaving an endless ladder lifts the Dare/Dive (matches travel())
    const destZone = S.zones.get(ret.zone);
    const valid = destZone && canMoveTo(destZone.dungeon, ret.x, ret.z, ret.x, ret.z, 0.4);
    zone = valid ? placeInZone(p, ret.zone, ret.x, ret.z, ret.elev) : placeInZone(p, ret.zone);
  }
  applyBellBuff(p);
  send(S.sockets.get(p.id), { t: 'zone', zone: zonePayload(zone, p) });
  sendStats(p);
  onZoneEnter(p, zone.id);
  if (dp || cbp) {
    const at = affixToast(zone);
    if (at) sendTo(p.id, { t: 'toast', msg: at });
  }
  sendTo(p.id, { t: 'toast', msg: '↩️ The return portal pulls you back.' });
}

// ---------------------------------------------------------------------------
// Message handlers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// TUTORIAL ONBOARDING §2.10 — "WALKED FOUR WAYS", derived from the wire we already have.
//
// The wire cannot name the KEY. `{t:'m'}` carries a DESTINATION, and its `rot` is the heading of
// MOTION (main.js), not of the camera — and the chase camera trails that heading, so scoring world
// cardinals would credit a player pressing W, S, A, D as three directions, not four. What IS
// honest and server-side is the SHAPE of the walk: accumulate the clamped displacement the server
// actually performed until it reaches one world unit, take that segment's heading, and credit it
// only if it is the first one or at least 60° off the last credited heading. Four such segments is
// "walked four ways" — which W/S/A/D produce and a straight run or a wide arc does not.
//
// Stated limit (plan §5.2): this credits HEADINGS, not keys. A player who walks a slow square
// completes the beat without touching S. The coach's four caps are the lesson; this is the proof.
const MOVE_SEG_MIN = 1;        // world units of walked ground that make one countable segment
const MOVE_SEG_TURN_DOT = 0.5; // cos 60° — a new heading must be at least this far off the last

function noteMoveSegment(p, dx, dz) {
  const seg = p.moveSeg || (p.moveSeg = { x: 0, z: 0 });
  seg.x += dx;
  seg.z += dz;
  const len = Math.hypot(seg.x, seg.z);
  if (len < MOVE_SEG_MIN) return;              // still inside the current segment
  const hx = seg.x / len;
  const hz = seg.z / len;
  seg.x = 0;                                   // the segment is spent either way — a walk that
  seg.z = 0;                                   // merely continues must not bank credit for later
  const last = p.lastMoveHeading;
  if (last && hx * last.x + hz * last.z > MOVE_SEG_TURN_DOT) return; // < 60° off — the same way
  p.lastMoveHeading = { x: hx, z: hz };
  drillProgress(p, 'move');
}

// ---------------------------------------------------------------------------
// TUTORIAL ONBOARDING §2.10 — {t:'coach', step}: the ONE client-reported goal in the game.
//
// The camera is the single verb with no server signal — camYaw/camPitch never leave main.js and
// the body `rot` in an `m` frame is the heading of motion — so beat 2 is the honest exception, and
// it is made VISIBLE rather than hidden: its goal kind is `coach`, never `drill`, so no drill is
// ever client-reported and the exception reads off the data (quests.js COACH_STEPS).
//
// Three lines of validation, none of which is a trust check:
//   · the step must be a string in the allowlist — two entries, `look` and the reserved `map`;
//   · 250 ms throttle, so a client spamming the frame cannot become its own send amplifier;
//   · questProgress advances only an ACTIVE beat whose goal is {kind:'coach', sig:step}, so a
//     frame naming a step that is not the current objective is a NO-OP and can never advance
//     anything else. That is the fence: the message's blast radius is one specific live goal.
// Worst-case forgery is 10 XP, once per character, and it cannot skip the talk that ends the beat.
export function handleCoach(p, step) {
  if (p.dead) return;
  if (typeof step !== 'string' || !COACH_STEPS.has(step)) return;
  const now = Date.now();
  if (now - (p.lastCoachAt || 0) < 250) return;
  p.lastCoachAt = now;
  coachProgress(p, step);
}

// {t:'qreset', id} — RESET THIS STEP, the coach's stall hint (quests.js resetTutorialStep has the
// rules and the blast radius). One per 2 s per player: the button is pressed by a hand, and the
// reply is a whole quests frame, so a client looping it must not become its own amplifier.
export function handleQuestReset(p, id) {
  if (p.dead || typeof id !== 'string') return;
  const now = Date.now();
  if (now - (p.lastQResetAt || 0) < 2000) return;
  p.lastQResetAt = now;
  resetTutorialStep(p, id);
}

export function handleMove(p, d) {
  if (p.dead || !Array.isArray(d)) return;
  // Locomotion P1: while latched the server owns x/z/elev (climb ticks below), so a client
  // move is ignored entirely — this is the anti-teleport guard (a modified client can't send
  // an 'm' to warp across the map or up the wall while climbing). Direction comes via {t:'climb'}.
  if (p.climbing) return;
  if (p.ride) return; // feat/zip-slide: on a ride the server owns x/z/elev (tickRide), exactly as on a wall
  const [x, z, rot, moving, sprint, blocking] = d;
  if (![x, z, rot].every(Number.isFinite)) return;
  const wasBlocking = p.blocking; // ARM WEAPONS P2 — see the transition broadcast a few lines down
  const now = Date.now();
  let dt = Math.min(0.6, Math.max(0.016, (now - p.lastMoveAt) / 1000));
  // THE JUMP ARC (server/jumparc.js). The first move of a LEAP is timed from the leap's start (plus
  // the honest pre-run ARC_CARRY_S), not from the previous move: otherwise up to 0.6 s that passed
  // before the leap began was spent at the leap's widened clamp. A client that was sending moves
  // gets exactly the dt it always did; only a silence before the leap is no longer banked.
  const arc = liveArc(p);
  const dtBanked = dt;
  if (arc && arc.first) {
    arc.first = false;
    if (arc.leap) dt = Math.min(dt, Math.max(0.016, (now - arc.t) / 1000 + ARC_CARRY_S));
  }
  p.lastMoveAt = now;
  // Sprint only counts when actually moving and stamina remains (server-authoritative
  // gate — a hacked client that always sends sprint=1 still gets capped at 0 stamina).
  p.sprinting = !!sprint && !!moving && p.stamina > 0;
  // WP-5D (#38): hold-to-block rides the move array's 6th element. Sprinting breaks block (mutually
  // exclusive), and — like sprint — it's server-authoritative on stamina: you can't hold a block at
  // 0 stamina (blocked hits drain it in damagePlayer; at 0 the guard drops and can't re-arm until it
  // regens). An old pre-Wave-5 client sends a 5-element array → blocking is undefined → false, so it
  // simply never blocks (HZ-C, a safe degrade).
  p.blocking = !!blocking && !p.sprinting && p.stamina > 0;
  // Locomotion P3 (anti-cheat point 3): while GLIDING, sprint/block are off (both paws are wings)
  // and horizontal drift is capped at the GLIDE speed (~1.2× walk, well under any teleport) — the
  // SAME "clamp the proposed move, then walk it through canMoveTo" logic that already bounds a
  // too-fast move now bounds the glide's forward drift. A client proposing a bigger hop is clamped
  // identically to today's over-fast-move clamp.
  if (p.gliding) { p.sprinting = false; p.blocking = false; }
  // ARM WEAPONS P2: tell the zone the moment a guard goes UP or DOWN, so other players see the
  // block pose immediately instead of up to a snapshot tick (100 ms) later. Exactly the shape the
  // climb latch already broadcasts, and paired with the 11th snapshot element the same way: this is
  // the latency truth, the element is the reconciler.
  //
  // ON A TRANSITION ONLY, and that is load-bearing rather than tidy. handleMove runs at the
  // client's INPUT rate — tens of calls per second per player — so broadcasting unconditionally
  // would put one zone-wide message per player per input frame on the wire for as long as anyone
  // holds a guard, a storm that scales with population × guard duration. Placed AFTER the glide
  // clamp above so a guard the glide force-drops is reported as dropped, not silently held.
  if (wasBlocking !== p.blocking) broadcastZone(p.zone, { t: 'ev', k: 'block', id: p.id, on: p.blocking ? 1 : 0 });
  const zone = S.zones.get(p.zone);
  // WP-C — SLOW: multiply the speed clamp by the FROM-tile's slow factor (honey ≈0.5, mud ≈0.8),
  // read from where the player currently IS (p.x/p.z/p.elev) via the SAME shared, layer-gated
  // tileSlowMultAt the client predictor keys off. Keying both off the from-tile is what makes the
  // server clamp and the client's predicted step agree exactly — the client slows itself, so it
  // never over-sends past maxDist and the server never has to truncate → no rubber-band
  // (HZ-SlowDesync, the reason WP-C1 bumps PROTO). A default/absent slowMult reads as 1.
  const tileSlow = zone ? tileSlowMultAt(zone.dungeon, p.x, p.z, p.elev) : 1;
  const walkSpeed = BASE_SPEED * (1 + (p.totals.moveSpeed || 0));
  let speed = walkSpeed * (p.gliding ? GLIDE_SPEED_MULT : (p.sprinting ? SPRINT_MULT : 1)) * tileSlow;
  // LEAP (shared/locomotion.js): while the leap window handleJump opened is still running, the
  // clamp widens to the leap's launch speed plus its small steering budget: same per-move margin
  // (× 1.5), same walked canMoveTo sub-steps below, same all-or-nothing rejection — only the speed
  // the honest arc needs is let through. A teleport-sized hop is clamped exactly as before, just
  // against a slightly larger number for ~1.8 to 2.2 s. WHERE the body may be while it is in the
  // air is the jump arc's job (server/jumparc.js, applied below), for every jump, leap or not.
  // max() rather than a replacement so a sprinting tap-leap keeps its sprint clamp, and honey/mud
  // are not applied to the airborne term (a body in flight is not on the tile it launched from).
  if (now < (p.leapUntil || 0)) speed = Math.max(speed, leapCapSpeed(p.leapSpeed || 0, walkSpeed));
  const maxDist = speed * dt * 1.5;
  const dx = x - p.x;
  const dz = z - p.z;
  const dist = Math.hypot(dx, dz);
  let nx = x;
  let nz = z;
  if (dist > maxDist && dist <= speed * dtBanked * 1.5) arcStats.carry++; // the carry-in cap, not the clamp, cut this one
  if (dist > maxDist) {
    nx = p.x + (dx / dist) * maxDist;
    nz = p.z + (dz / dist) * maxDist;
  }
  // Ledge bumpers: GROUNDED movement uses the same edge rule as enemies (allowDrop=false)
  // — stairs still walk normally (steps within STEP_MAX pass) but you can't drift off a
  // big ledge mid-climb. JUMPING opens the airborne window (handleJump), during which a
  // deliberate leap off any edge is allowed; the fall stays non-lethal via 'fell'. The
  // client mirrors this rule (canDrop = me.jumping) so prediction and validation agree.
  // Locomotion P3: a glider is airborne by definition for the WHOLE glide (which outlasts the
  // jump's airborneUntil window) — it keeps the ledge-drop permission and can drift out over
  // lower ground, but canMoveTo still gates every step (anti-cheat point 5): a glide can never
  // cross a true-void/wall corner a jump couldn't, and never a zone boundary (portal-only).
  const airborne = p.gliding || now < (p.airborneUntil || 0);
  // W10-B Phase 2: a LEAP off a fall-to-below edge — only while airborne AND only in a
  // fellThrough-armed zone (the Elderwood's exterior tiers). Lets a jump carry the mover
  // out over the void off the walkway; the client's void-plane detection then claims the
  // fall-out and the server routes it ONE tier down. Grounded moves + interior/floor tiers
  // keep the invisible edge-wall (allowVoid stays false), so their falls stay in-zone.
  const canLeap = airborne && !!fallTargetOf(p.zone);
  if (arc && zone) arcGlided(arc, p);
  if (arc && zone && !arc.glided && !arc.landed && !airborne) arcExpire(arc, p, zone.dungeon);
  const ballistic = !!(arc && zone && !arc.glided && !arc.landed);
  if (arc && zone && airborne && !arc.landed) {
    const to = arcClampToReach(arc, p.x, p.z, nx, nz, arcReachRadius(arc, (now - arc.t) / 1000));
    if (to.x !== nx || to.z !== nz) { nx = to.x; nz = to.z; arcStats.clock++; }
  }
  // SEC (wall-phasing): the accepted move is WALKED, not endpoint-tested. canMoveTo samples only
  // the DESTINATION tile + the mover's four body corners — it never samples the segment — so one
  // long hop tunnelled straight through solid geometry. And a long hop is client-controllable:
  // dt is (now - p.lastMoveAt) capped at 0.6s, and lastMoveAt is only stamped here, so a client
  // that simply STOPS SENDING 'm' for 600ms earns maxDist ≈ 6.3u walking / 10.1u sprinting —
  // 3 tiles of wall at TILE=2, 5 while sprinting. Stepping it in DASH_STEP increments through the
  // SAME canMoveTo (identical ledge/void/elevation rules per step), stopping at the first blocked
  // step, is exactly what handleDash and wallJumpClimb already do. Sustained speed is untouched:
  // this is a geometry gate, not a speed nerf — at normal cadence the whole move is one sub-step
  // and behaves bit-for-bit as before; worst case is ~26 steps, only on an already-rare long move.
  if (zone) {
    const mdx = nx - p.x;
    const mdz = nz - p.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(mdx, mdz) / DASH_STEP));
    let cx = p.x, cz = p.z, ch = p.elev, clear = true;
    for (let i = 1; i <= steps; i++) {
      const sx = p.x + (mdx * i) / steps;
      const sz = p.z + (mdz * i) / steps;
      // In the air the rule is asked at the surface the body is flying over, and what stands in the way is judged at the
      // highest its feet can be: the client asks the same with its real feet, so an honest step is never refused.
      const flying = airborne && arc && !arc.landed, refH = flying ? Math.max(ch, arc.over) : ch;
      const foot = !airborne ? undefined : ballistic ? Math.max(arcCeiling(arc, sx, sz), refH) : p.gliding ? p.glideY : ch + MAX_JUMP_APEX;
      // (Or lower: under a house that stands out over the edge of its deck there is room at the feet's real height and none at the
      // highest. A step that is free lower down is one an honest body can have taken.)
      const free = (f) => canMoveTo(zone.dungeon, cx, cz, sx, sz, 0.45, refH, airborne, canLeap, f);
      if (!free(foot) && !(foot > refH && (free((foot + refH) / 2) || free(refH)))) { clear = false; break; }
      cx = sx;
      cz = sz;
      if (flying) arcTrack(arc, zone.dungeon, sx, sz, p.gliding ? p.glideY : undefined);
      // AN AIRBORNE MOVER IS A PROJECTILE, NOT A WALKER (HZ-PlatformFall). resolveHeight answers a
      // GROUNDED question — "which layer are my feet on, given they were on `ch`" — and its rule
      // (highest layer within STEP_MAX, else nearest) is meaningless for a body in mid-arc: fly one
      // tile off a suspended stair and the only layer under the flight path is the ground 9 units
      // down, so the march SILENTLY RE-GROUNDED p.elev to it while the player was still in the air.
      // Everything downstream then judged a flying squirrel to be standing on the plaza. So while
      // airborne the layer is HELD at take-off — byte-for-byte the rule the client's predictor has
      // always used (main.js: `refH = store.me.jumping ? store.me.y : resolveHeight(...)`), which is
      // also why the two sides' canMoveTo answers now agree mid-arc instead of only mostly agreeing.
      // The hold ends at the landing report, which is the ONE party that can know where the arc
      // ended — see handleFell. Over void resolveHeight returns null → keep the take-off height too.
      if (!airborne) { const h = resolveHeight(zone.dungeon, sx, sz, ch) ?? ch; if (ch - h > STEP_OFF) p.stepOff = { h: ch, x: cx, z: cz, at: now, zone: p.zone }; ch = h; }
    }
    // THE FORCED LANDING (server/jumparc.js arcForcedLanding), judged where the move ENDS, because
    // that is where the client judges it: it moves a whole frame, then asks what is under its feet.
    // If every layer here is above the arc's ceiling the feet are below all of them, and the
    // client's own landing test has already put them down on the lowest (groundBelow's fallback,
    // the "pop up onto the ledge you flew into"). The server puts them down there too. An honest
    // client has landed and is reporting it with this very move; a forged stream holding the
    // take-off height over ground no arc could still be above is brought down onto it.
    let forced = false;
    if (clear && airborne && ballistic) {
      const down = arcForcedLanding(arc, zone.dungeon, cx, cz);
      if (down !== null) { ch = down; forced = true; }
    }
    // A blocked step rejects the WHOLE move rather than banking the walked prefix — unlike dash,
    // which slides to the obstacle. handleMove already had all-or-nothing semantics (a failing
    // canMoveTo left the player exactly where they were), and keeping them means the ledge-bumper
    // and glide-into-wall behaviour is bit-for-bit unchanged, while rejecting strictly more than
    // before. At normal cadence steps === 1, so this is the identical single canMoveTo call.
    if (clear) {
      // TUTORIAL ONBOARDING §2.10 — BEAT 1 (`drill move`) IS DERIVED HERE, and the position in
      // this function is the whole of its trustworthiness: `cx/cz` is the displacement the SERVER
      // just walked, after the speed clamp and after every canMoveTo step, so a forged `m` frame
      // aiming across the map contributes exactly the clamped `speed·dt·1.5` a legitimate one does.
      // Guarded by drillWanted so the 99.9% of players not on this beat pay one property lookup on
      // the hottest path in the server — the same discipline the `sprint` drill uses.
      if (drillWanted(p.char, 'move')) noteMoveSegment(p, cx - p.x, cz - p.z);
      p.x = cx;
      p.z = cz;
      p.elev = ch;
      // Forced down: the arc is over, and so are the windows it opened (the widened leap clamp and
      // the drop permission), exactly as a landing report would have closed them.
      if (forced) { arc.landed = true; p.airborneUntil = 0; p.leapUntil = 0; p.leapSpeed = 0; arcStats.forced++; }
    }
  }
  if (arc) arcNoteMoved(arc, p);
  // How far the client is ahead of where the server just left it (the per-move clamp cut it short,
  // or a step was refused): openArc relaxes the next take-off by it, walked, so still never past a lip.
  p.moveLag = Math.hypot(x - p.x, z - p.z);
  p.rot = rot;
  p.moving = !!moving;
  if (p.emote && moving) clearEmote(p); // #18: sit ends the moment you actually move (like blocking releasing)
}

// Roll one outgoing player hit — min–max weapon range + attack power, the damage buff, and the
// crit multiplier. Shared by the basic swing (handleAttack) and every ability (handleAbility) so
// their damage math can never drift apart (WP-5B).
function rollPlayerHit(p) {
  const apBonus = 2 * p.char.level;
  const min = (p.totals.dmgMin || FIST_DMG_MIN) + apBonus;
  const max = (p.totals.dmgMax || FIST_DMG_MAX) + apBonus;
  let dmg = min + Math.floor(Math.random() * (max - min + 1));
  if (p.buffs.some((b) => b.k === 'dmg')) dmg = Math.round(dmg * 1.1);
  const crit = Math.random() < (BASE_CRIT + (p.totals.critChance || 0));
  if (crit) dmg = Math.round(dmg * CRIT_MULT);
  return { dmg, crit };
}

// X-6c: THE ranged target decision — the client's named target if it is legal, else today's
// nearest-in-cone sweep — hoisted to module scope because there are TWO ranged attacks in this
// file, not one: handleAttack's bow/sling branch and handleAbility's acorn throw. X-6b lifted the
// five legality checks into a single `shootable` predicate inside handleAttack with an explicit
// reason: one definition means the tid path and the fallback sweep can never drift, and no future
// check can be added to one side and quietly skipped by the other. That reason does not stop at
// the function boundary. The acorn throw carried a byte-for-byte COPY of the same five checks and
// therefore the same nearest-in-cone bug, so writing it a second, parallel predicate would have
// re-opened precisely the drift X-6b closed — with the extra hazard that two copies of the same
// five lines look correct in review right up until one of them is edited.
//
// THE COMPARISON THAT MADE SHARING LEGAL, check by check: dead/burrowed — identical; the cone —
// identical, both `d > 0.4 && dot < ATTACK_ARC_DOT`, the SAME module constant, not two tunings
// that happen to agree today; the layer rule — identical `sameLayer(p.elev, heightAtWorld(...))`;
// line of sight — identical `hasLineOfSight(zone.dungeon, ...)`. The ONLY difference between the
// weapon shot and the acorn throw is the range NUMBER (`wbase.range || 9` vs the ability table's
// `ab.range`). So range is a parameter and nothing else had to be: if a future ability ever wants
// its own cone, it takes another parameter here rather than a second copy of the predicate.
//
// THE RULE, and it is the whole anti-cheat story: the client may say WHICH of the legal targets,
// never WHETHER something is legal. A named target is honoured only after it passes the SAME
// checks the sweep applies, so a tid can never widen anything. Anything that fails — a dead,
// distant, out-of-cone, burrowed, wrong-zone or invented id — falls THROUGH to the nearest-in-cone
// pick: a forged tid gains exactly nothing over the aim alone, and a rejected LEGITIMATE lock (a
// target that died on the wire) still fires the shot rather than eating it. Absent/NaN tid is the
// pre-X-6b path byte for byte, so a stale client is unchanged.
//
// The zone test is structural rather than another `if`: the lookup is `zone.enemies.find`, so an
// id from another zone or instance is not so much rejected as simply not there.
function pickRangedTarget(p, zone, fx, fz, range, tid) {
  // "Is this a legal shot?" — ONE definition, shared by the lock's named target and the fallback
  // sweep, and now by both ranged attacks. Lifted verbatim out of the sweep below (dead/burrowed,
  // range, the aimed cone, the layer, line-of-sight); the only thing NOT lifted is `d >= bestD`,
  // which was never a legality test — it is how the sweep picks the nearest.
  const shootable = (e) => {
    if (!e || e.dead || e.burrowed) return false; // P6a-fix: a burrowed gloom-crawler is untargetable
    const dx = e.x - p.x;
    const dz = e.z - p.z;
    const d = Math.hypot(dx, dz);
    if (!(d <= range)) return false; // NaN-safe form of `d > range`
    if (d > 0.4 && (dx / d) * fx + (dz / d) * fz < ATTACK_ARC_DOT) return false;
    if (!sameLayer(p.elev, mobHeightAt(zone.dungeon, e))) return false;
    if (!hasLineOfSight(zone.dungeon, p.x, p.z, e.x, e.z)) return false; // no shooting through walls
    return true;
  };
  let target = null;
  // The locked target, IF the client named one and it survives every check above.
  if (Number.isFinite(tid) && tid > 0) {
    const named = zone.enemies.find((e) => e.id === tid);
    if (shootable(named)) target = named;
  }
  if (!target) {
    // Unchanged: the nearest enemy in the aimed cone within range. Reached with no tid (every
    // client before this wave) and by any tid that failed — so a rejected lock still fires the
    // shot it would have fired, rather than eating it.
    let bestD = Infinity;
    for (const e of zone.enemies) {
      if (e.dead || e.burrowed) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d >= bestD) continue;   // cheap reject first, exactly as before — keeps LOS off the hot path
      if (!shootable(e)) continue;
      bestD = d;
      target = e;
    }
  }
  return target;
}

// X-6b: `tid` is the OPTIONAL target id a held client-side lock names (see public/js/targetlock.js).
// It exists because {t:'attack'} used to carry only a BEARING, and a bearing is enough to make a lock
// authoritative for MELEE (the server sweeps an arc at the aimed rot, so facing decides who is in it)
// but NOT for a RANGED weapon, which then picks the NEAREST enemy inside that cone — so a spiderling
// standing in line with the Broodmother absorbs every arrow you aimed at her.
//
// THE RULE, and it is the whole anti-cheat story: the client may say WHICH of the legal targets, never
// WHETHER something is legal. A named target is honoured only after it passes the SAME range / cone /
// layer / line-of-sight tests the nearest-in-cone sweep already applied — via one shared `shootable`
// predicate below, so the two can never drift apart and a tid can never widen the check. Anything that
// fails (a dead, distant, out-of-cone, burrowed, wrong-zone or invented id) falls back to today's
// nearest-in-cone pick: a forged tid gains you exactly nothing over the aim alone, and never turns the
// swing into a silent no-op either. Absent/NaN tid → today's behaviour, byte for byte, so a stale
// client is unchanged.
export function handleAttack(p, aim, tid) {
  if (p.dead) return;
  if (p.blocking) return; // WP-5D: can't swing while holding a block (checked before the cooldown stamp)
  if (p.climbing) return; // Locomotion P1 (WP-1E): both paws are on the wall — no attacks while latched
  const now = Date.now();
  const spd = p.totals.spd || 1;
  if (now - p.lastAttackAt < BASE_ATTACK_MS / spd) return;
  p.lastAttackAt = now;
  if (p.emote) clearEmote(p); // #18: any real action ends a persistent emote (sit)
  // Strafe: the swing faces the aimed direction (auto-aim at the nearest enemy),
  // decoupled from movement facing. Falls back to p.rot when no aim is sent.
  if (Number.isFinite(aim)) p.rot = aim;
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  broadcastZone(zone.id, { t: 'ev', k: 'swing', id: p.id });
  const fx = Math.sin(p.rot);
  const fz = Math.cos(p.rot);
  // MMO-style outgoing damage rolls in rollPlayerHit (min–max + attack power + crit), shared with
  // the ability system so the two can never drift.
  const rollDmg = () => rollPlayerHit(p);

  const wbase = p.char.equip.weapon ? BASES[p.char.equip.weapon.b] : null;
  if (wbase?.aoe) {
    // Boomerang: carves a wide arc ACROSS THE FRONT and curves back, striking every
    // enemy within range in that forward sweep (matches the thrown-arc visual — it
    // no longer hits enemies directly behind you, where the boomerang never travels).
    const range = wbase.range || 7;
    broadcastZone(zone.id, { t: 'ev', k: 'boom', id: p.id, rot: p.rot, range, proj: wbase.proj || 'boomerang' });
    const fx = Math.sin(p.rot), fz = Math.cos(p.rot); // facing direction
    for (const e of zone.enemies) {
      if (e.dead || e.burrowed) continue; // P6a-fix: a burrowed gloom-crawler is untargetable
      const dx = e.x - p.x, dz = e.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > range) continue;
      if (d > 0.6 && (dx * fx + dz * fz) / d < -0.17) continue; // forward ~200° sweep; point-blank always hits
      if (!sameLayer(p.elev, mobHeightAt(zone.dungeon, e))) continue;
      if (!hasLineOfSight(zone.dungeon, p.x, p.z, e.x, e.z)) continue; // the boomerang arcs around walls; damage shouldn't
      const { dmg, crit } = rollDmg();
      damageEnemy(zone, e, dmg, p, crit, 'aoe'); // HZ-A: boomerang sweep is the 'aoe' category
    }
    return;
  }
  if (wbase?.ranged) {
    // Ranged: a single projectile at the nearest enemy in the aimed cone within
    // the weapon's range. Damage is resolved here; the 'proj' event is the visual.
    const range = wbase.range || 9;
    // X-6b's named-target-then-fallback pick, unchanged in behaviour — X-6c moved the body to
    // pickRangedTarget so handleAbility's acorn throw runs the IDENTICAL legality checks and the
    // IDENTICAL fallback, instead of a look-alike copy that could drift from this one.
    const target = pickRangedTarget(p, zone, fx, fz, range, tid);
    // ONBOARDING P2 — `drillLock` also counts a locked BOW/SLING shot, not just the acorn throw:
    // the lesson is the lock, and both ranged paths honour it through the same helper. Same
    // read-the-RESULT rule as the throw's copy of this line — see handleAbility.
    if (target && Number.isFinite(tid) && tid > 0 && target.id === tid) drillProgress(p, 'lock');
    if (target) {
      broadcastZone(zone.id, { t: 'ev', k: 'proj', id: p.id, tid: target.id, proj: wbase.proj || 'acorn' });
      const { dmg, crit } = rollDmg();
      damageEnemy(zone, target, dmg, p, crit, 'ranged'); // HZ-A: bow/sling shot is the 'ranged' category
    }
    return;
  }

  // WP-5B (#37) bite-combo — a passive finisher on the BASIC MELEE swing only (the aoe/ranged
  // branches returned above, so they never build it). Every 3rd melee swing within COMBO_WINDOW_MS
  // of the previous one lands +50% damage on everything the swing hits, then the counter resets;
  // a gap longer than the window resets it first. Server-authoritative; the client predicts its own
  // lunge pose from the same swing cadence (the bigger hit number confirms it landed).
  if (now - (p.comboAt || 0) > COMBO_WINDOW_MS) p.comboHits = 0;
  p.comboHits = (p.comboHits || 0) + 1;
  p.comboAt = now;
  const comboFinisher = p.comboHits >= 3;
  if (comboFinisher) p.comboHits = 0;

  for (const e of zone.enemies) {
    if (e.dead || e.burrowed) continue; // P6a-fix: a burrowed gloom-crawler is untargetable
    const dx = e.x - p.x;
    const dz = e.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > ATTACK_RANGE + bossPad(e.type)) continue;
    if (d > 0.4 && (dx / d) * fx + (dz / d) * fz < ATTACK_ARC_DOT) continue;
    if (!sameLayer(p.elev, mobHeightAt(zone.dungeon, e))) continue; // no hitting through floors
    const { dmg, crit } = rollDmg();
    damageEnemy(zone, e, comboFinisher ? Math.round(dmg * COMBO_BONUS) : dmg, p, crit, 'melee'); // HZ-A: basic swing is 'melee'
  }

  // #41 "friendly slap" — pure social feedback, never damage. There is no PvP: this
  // never touches hp/dead/aggro/knockback, it only broadcasts a cosmetic event so
  // nearby clients can play a bonk reaction. Melee-only (aoe/ranged branches above
  // already `return` before reaching here). Rate-limited per attacker→target pair so
  // it can't be spammed as noise.
  for (const pid of zone.players) {
    if (pid === p.id) continue;
    const other = S.players.get(pid);
    if (!other || other.dead) continue;
    const dx = other.x - p.x;
    const dz = other.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > BONK_RANGE) continue;
    if (d > 0.4 && (dx / d) * fx + (dz / d) * fz < ATTACK_ARC_DOT) continue;
    if (!sameLayer(p.elev, other.elev)) continue;
    p.lastBonkAt = p.lastBonkAt || {};
    if (now - (p.lastBonkAt[other.id] || 0) < BONK_COOLDOWN_MS) continue;
    p.lastBonkAt[other.id] = now;
    broadcastZone(zone.id, { t: 'ev', k: 'bonk', id: other.id, by: p.id });
  }
}

// WP-5B (#37): the ability system. The client sends {t:'ability', k, aim}; index.js dispatches
// here. Each ability is level-gated + on its own cooldown (p.abilityCds[k]); the damage it deals
// carries a dmgCategory that WP-5E's susceptibility table + WP-5F's weapon niche consume. You can't
// fire an ability while blocking (WP-5D). Every rejection is a silent no-op — a modified or
// too-early client just does nothing, the same shape handleDash uses.
//
// X-6c: `tid` is the OPTIONAL locked-target id, exactly as X-6b added it to handleAttack, and it
// is read by the ONE ranged ability — the acorn throw — for the same reason: `aim` is a BEARING,
// and the acorn branch then picked the NEAREST enemy inside that cone, so a spiderling wandering
// into the line ate every acorn you threw at the Broodmother. The lock was authoritative for the
// swing (X-6), for the bow (X-6b), and decorative for the throw until now.
//
// MELEE AND AOE ABILITIES IGNORE IT, DELIBERATELY. tailsweep is a 360° whip and bellyflop a 360°
// ground pound: they hit EVERYTHING in range, in all directions, with no cone at all. Handing
// them a tid could only NARROW a sweep to one enemy, which is a nerf dressed up as a feature —
// the same call X-6b made for the boomerang and the melee arc. Both branches return before the
// acorn branch is reached, so the argument is simply never consulted there.
export function handleAbility(p, k, aim, tid) {
  if (p.dead || p.blocking) return;
  if (p.climbing) return; // Locomotion P1 (WP-1E): no abilities while latched (mirrors the blocking guard)
  // SEC-7: OWN keys only. A plain object inherits Object.prototype, so `ABILITIES['toString']` is
  // truthy — the level gate passed (`level < undefined` is false), the cooldown stamped as NaN
  // (never in the future), and {t:'ability',k:'toString'} broadcast to the whole zone at the full
  // 50 msg/s rate limit with no cooldown at all: a 1→N amplifier from one socket.
  const ab = Object.prototype.hasOwnProperty.call(ABILITIES, k) ? ABILITIES[k] : null;
  if (!ab) return;                          // unknown ability key — reject, stamp nothing
  if (p.char.level < ab.level) return;      // level-gated
  const now = Date.now();
  if (now < (p.abilityCds[k] || 0)) return; // still on cooldown
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  if (k === 'bellyflop' && now >= (p.airborneUntil || 0) && !p.gliding) return;
  if (k === 'acorn-throw' && p.char.acorns < 1) {
    sendTo(p.id, { t: 'toast', msg: '🌰 Out of acorns!' });
    return;
  }
  if (ab.stam && p.stamina < ab.stam) return;
  if (Number.isFinite(aim)) p.rot = aim;    // face the aimed direction, like handleAttack's swing
  if (p.emote) clearEmote(p);               // #18: firing an ability ends a persistent emote (sit)
  p.abilityCds[k] = now + ab.cd;            // every gate passed → stamp the cooldown
  if (ab.stam) p.stamina = Math.max(0, p.stamina - ab.stam); // W6-A2: bill the ability's stamina cost
  broadcastZone(zone.id, { t: 'ev', k: 'ability', id: p.id, ability: k, rot: round2(p.rot) });
  // ONBOARDING P2 — Burrnip's `drillThrow` proof. Placed exactly here, past EVERY gate above
  // (unknown key / level / cooldown / airborne / ammo / stamina) and on the same line as the
  // cooldown stamp, so it counts once per ability the server actually fired — never once per
  // message. Any ability counts: the lesson is "you have an ability bar", not "use this one".
  drillProgress(p, 'ability');

  const fx = Math.sin(p.rot);
  const fz = Math.cos(p.rot);

  if (k === 'tailsweep') {
    for (const e of zone.enemies) {
      if (e.dead || e.burrowed) continue;
      if (Math.hypot(e.x - p.x, e.z - p.z) > ab.range + bossPad(e.type)) continue;
      if (!sameLayer(p.elev, mobHeightAt(zone.dungeon, e))) continue;
      if (!hasLineOfSight(zone.dungeon, p.x, p.z, e.x, e.z)) continue;
      const { dmg, crit } = rollPlayerHit(p);
      damageEnemy(zone, e, dmg, p, crit, 'aoe');
    }
    return;
  }
  if (k === 'bellyflop') {
    if (p.gliding) endGlide(p, false);
    // a ground pound at the landing point — a 360° shockwave at the player's feet. Category 'slam'
    // (the category dungbeetle shells crack under, WP-5E). No line-of-sight test: it's a self-centred
    // pound, not a projectile that could clip a wall.
    for (const e of zone.enemies) {
      if (e.dead || e.burrowed) continue;
      if (Math.hypot(e.x - p.x, e.z - p.z) > ab.range + bossPad(e.type)) continue;
      if (!sameLayer(p.elev, mobHeightAt(zone.dungeon, e))) continue;
      const { dmg, crit } = rollPlayerHit(p);
      damageEnemy(zone, e, dmg, p, crit, 'slam');
    }
    return;
  }
  if (k === 'acorn-throw') {
    // HZ-D resolved: acorns-as-ammo, 1 throw = 1 acorn. The gate above guarantees p.char.acorns >= 1
    // here. Spend it on the THROW, not on a confirmed HIT — a miss still costs the acorn (mirrors
    // physical ammo; otherwise the ranged ability would be free to spam against a 'ranged'-vuln
    // enemy until one connects). sendStats mirrors the new acorn count to the HUD immediately
    // (acorn-count reads `stats.acorns`, same field `sendInv` also carries — no inventory slot
    // changed here, so sendStats alone is the right broadcast).
    p.char.acorns -= 1;
    markDirty();
    sendStats(p);
    // X-6c: this no longer MIRRORS handleAttack's ranged targeting — it IS handleAttack's ranged
    // targeting. What stood here was a hand-copy of the same five checks and the same
    // nearest-in-cone pick, which is exactly why it inherited the same bug; the copy is now one
    // call to the shared pickRangedTarget, so the locked target is honoured (after passing every
    // one of those checks) and any failure falls back to the nearest-in-cone acorn this branch has
    // always thrown. The acorn is already spent above either way: a rejected tid must never turn
    // the throw into a silent no-op that eats your ammo. Category 'ranged' (feeds WP-5E's
    // susceptibility table — bats resist it).
    const target = pickRangedTarget(p, zone, fx, fz, ab.range, tid);
    // ONBOARDING P2 — Burrnip's `drillLock` proof: the lock was HONOURED. Not "a tid was sent" —
    // pickRangedTarget only returns the named enemy after it survives the identical alive / range /
    // cone / layer / line-of-sight tests the nearest-in-cone sweep applies, so a forged or illegal
    // tid falls back to the sweep and this comparison fails. Reading the result rather than the
    // input is what makes the drill unspoofable, and it can never drift from the lock's real rule
    // because it IS the lock's real rule.
    if (target && Number.isFinite(tid) && tid > 0 && target.id === tid) drillProgress(p, 'lock');
    if (target) {
      broadcastZone(zone.id, { t: 'ev', k: 'proj', id: p.id, tid: target.id, proj: 'acorn' });
      const { dmg, crit } = rollPlayerHit(p);
      damageEnemy(zone, target, dmg, p, crit, 'ranged');
    }
  }
}

// Jump is a client-side hop; the server just relays it (with a small anti-spam
function handleFlip(p, dx, dz) {
  const now = Date.now(), a = liveArc(p);
  if (!a || p.gliding || now >= (p.airborneUntil || 0) || arcGlided(a, p)) return;
  const steer = BASE_SPEED * (1 + (p.totals.moveSpeed || 0)) * SPRINT_MULT * LEAP_AIR_STEER;
  if (!flipArc(a, p, now, steer)) return;
  p.airborneUntil = now + FLIP_WINDOW_MS + (a.leap ? LEAP_WINDOW_PAD_MS : 0);
  if (a.leap) { p.leapSpeed *= flipLeapK(p.leapSpeed); p.leapUntil = p.airborneUntil; }
  broadcastZone(p.zone, { t: 'ev', k: 'jump', id: p.id, flip: a.leap || normaliseLeapDir(dx, dz) ? 1 : -1 });
}
// THE HOLD: Jump was kept down past a tap ({t:'jump', more:c}, said once, when it was let go or had given all it has). The
// jump the server already took becomes one of that charge, at that charge's price.
const HOLD_SAY_MS = 900;
export function handleJumpHold(p, more) {
  const a = liveArc(p), now = Date.now(), c = p.stamina > 0 && Number.isFinite(more) ? Math.max(0, Math.min(1, more)) : 0;
  if (!a || !c || p.dead || p.climbing || p.ride || p.gliding || arcGlided(a, p) || now - (p.lastJumpAt || 0) > HOLD_SAY_MS) return;
  if (!holdArc(a, c, BASE_SPEED * (1 + (p.totals.moveSpeed || 0)), SPRINT_MULT)) return;
  p.stamina = Math.max(0, p.stamina - c * (JUMP_CHARGE_DRAIN + (a.leap ? LEAP_DRAIN : 0)));
  p.airborneUntil += Math.round(c * JUMP_CHARGE_MAX_MS);
  if (a.leap) { p.leapSpeed = Math.max(p.leapSpeed, leapSpeed(c)); p.leapUntil = p.airborneUntil; }
  broadcastZone(p.zone, { t: 'ev', k: 'jump', id: p.id, up: round2(c) });
  if (c >= 0.6) drillProgress(p, 'leap');
}
export function handleJump(p, charge, dx, dz, air) {
  if (p.dead) return;
  if (air && !p.climbing && !p.ride) return handleFlip(p, dx, dz);
  // Locomotion P1: a jump while latched is handled as a WALL-JUMP (WP-2B) via {t:'climb',a:'jump'};
  // a raw {t:'jump'} mid-climb is ignored (don't open an airborne window on the wall).
  if (p.climbing) return;
  if (p.ride) return; // feat/zip-slide: Jump on the zip line is {t:'ride',a:'drop'}; a raw jump mid-ride is ignored
  const now = Date.now();
  if (now - (p.lastJumpAt || 0) < 450) return;
  p.lastJumpAt = now;
  if (p.emote) clearEmote(p); // #18: jumping ends a persistent emote (sit)
  // Clamp charge to [0,1] (anti-cheat: caps the max arc), gate it on stamina (no juice → a plain
  // jump), then bill stamina proportional to the charge spent.
  let c = Number.isFinite(charge) ? Math.max(0, Math.min(1, charge)) : 0;
  if (p.stamina <= 0) c = 0;
  const dir = normaliseLeapDir(dx, dz); // null for an old client / a release with nothing held
  // A full leap costs 30 (18 for the charge + 12 for the kick): more than a full jump, priced as a
  // charged jump plus the wall-jump's horizontal kick (WALLJUMP_COST 12), which is what it is. A
  // tap leap (c = 0) is free like a tap jump — it only carries the run's own momentum.
  if (c > 0) p.stamina = Math.max(0, p.stamina - c * (JUMP_CHARGE_DRAIN + (dir ? LEAP_DRAIN : 0)));
  // Window in which ledge-drops are allowed (read by handleMove). A plain jump's arc is ~0.83s
  // (2·JUMP_V/GRAVITY on the client); 1300ms covers it plus latency. A charged jump reaches higher
  // and hangs longer, so widen the window monotonically with the charge (capped at +400ms).
  p.airborneUntil = now + 1300 + Math.round(c * JUMP_CHARGE_MAX_MS) + (dir ? LEAP_WINDOW_PAD_MS : 0);
  if (dir) {
    // The horizontal budget: the leap never launches slower than the run it came off (a sprinting
    // tap keeps its momentum on the client, via the same max()), so the cap mirrors that here from
    // the sprint flag the last 'm' carried. Both fields die with the arc (handleFell / placeInZone).
    const run = BASE_SPEED * (1 + (p.totals.moveSpeed || 0)) * (p.sprinting ? SPRINT_MULT : 1);
    p.leapSpeed = Math.max(leapSpeed(c), run);
    p.leapUntil = p.airborneUntil;
  } else {
    p.leapSpeed = 0; p.leapUntil = 0;
  }
  resetGlideCarry(p); // Locomotion P3: a REAL jump launches a FRESH airborne descent — the next glide entry is a takeoff (elev+MAX clamp), not a mid-air re-glide
  // THE JUMP ARC (server/jumparc.js): every jump, leap or not, is bounded by its own arc from here
  // to the landing. It is built from the CLAIMED charge (clamped, before the stamina gate above),
  // because that is what the client launched with; a forged charge buys an honest full jump's arc at
  // most. openArc also takes the arc off real ground: a jump sent in mid-air (which no honest client
  // sends) leaves from where a body can stand, never from a height held in the air.
  const zoneJ = S.zones.get(p.zone);
  // COYOTE TIME: it had only just stepped off a log, and the jump was for the top of it (the client says so by jumping then)
  const off = p.stepOff; p.stepOff = null;
  if (off && off.zone === p.zone && now - off.at < COYOTE_MS + 250 && off.h > (p.elev || 0) && off.h - (p.elev || 0) < 3 && Math.hypot(off.x - p.x, off.z - p.z) < 1.8) p.elev = off.h;
  if (zoneJ) openArc(p, zoneJ, { charge, leap: !!dir, walk: BASE_SPEED * (1 + (p.totals.moveSpeed || 0)), sprintMult: SPRINT_MULT, now });
  // `lp: 1` marks a leap so remote clients play the stretched leap pose (they take the heading from
  // the snapshot's rot; the direction itself is not needed on the wire). Absent on a plain jump so
  // the broadcast is byte-identical to today's for every jump that is not a leap.
  broadcastZone(p.zone, dir ? { t: 'ev', k: 'jump', id: p.id, ch: c > 0 ? round2(c) : 0, lp: 1 } : { t: 'ev', k: 'jump', id: p.id, ch: c > 0 ? round2(c) : 0 });
  // ONBOARDING P2 — Sprig's drills. Counted AFTER every gate above (dead / latched / 450ms
  // cooldown / stamina), so only a jump the server actually performed can score one: a client
  // spamming {t:'jump'} scores at most one hop per 450ms, exactly as it can only jump that often.
  // `leap` reads the POST-CLAMP, post-stamina charge, so a forged charge:9 is still just a 1.
  drillProgress(p, 'jump');
  if (c >= 0.6) drillProgress(p, 'leap');
  // THE TREE CALLING, beat 3 (`drill treeleap`, plan §2.4): any jump the server performed from 9 u
  // or higher in the Drey, which is the Lookout Oak's porch and the decks above it. Old Burr's
  // treeLeap is an `auto` beat, so this line turns it in and grants 'treeform' IN THIS TICK
  // (quests.js autoTurnIn → grantRewards → onUnlock, then sendStats with treeForm:1). The client
  // is holding jump through the arc and may open a glide only past the apex, ~0.4 s from now,
  // which is well after that stats frame lands: the first glide opens in this same jump, and
  // handleGlide accepts it because the unlock landed first. A slow round trip fails safe: the
  // player simply falls (non-lethal) already a tree squirrel, and the next jump glides.
  // `p.elev` is the server's own layer (held at take-off for the whole arc), never the client's.
  if (p.zone === TREE_CALLING_ZONE && (p.elev || 0) >= TREE_LEAP_MIN_ELEV) drillProgress(p, 'treeleap');
}

// THE TREE CALLING's places. The porch is the Lookout Oak's Crown ring at 9 (shared/dungeon.js
// LOOKOUT, the Drey Almanac's station at 33,55); 9 is also every deck above it in the Drey.
const TREE_CALLING_ZONE = 'drey';
const TREE_LEAP_MIN_ELEV = 9;
// The tutorial's climb-only perch is 4.5 u; the deck under it is 1.5 and the ground 0. "On the
// perch" is at or above this, "back down" is below it (tutClimb's `drill perch`).
const PERCH_MIN_ELEV = 4;

// THE TREE CALLING — what happens the moment a character BECOMES a tree squirrel live (the
// quests.js onUnlock hook, fired by grantRewards the first time an unlock is pushed). The
// grandfathered veterans never come through here: the treeV migration grants their unlock at
// load, before the look is derived and before anyone can see them, so nothing tolls for a login.
//   · `treeAt` is stamped (the Specs line's "when");
//   · `look.form` becomes 'tree' (deriveLookForm, the only writer), the cheeks are re-derived for
//     the new form without a second broadcast, and ONE look ev goes to the zone so every client
//     there redraws this squirrel as a tree squirrel at once;
//   · in the Drey, the Founding Bell tolls for them: the existing {ev, k:'bell'} with `tree: 1`
//     so a client can tell this toll from a player ringing it, and NO town buff (the bell's buff
//     and its hour-long rest belong to the bell station, which this does not touch).
function onUnlock(p, key) {
  if (key !== 'treeform' || !p || !p.char) return;
  const char = p.char;
  if (!char.treeAt) char.treeAt = Date.now();
  deriveLookForm(char);
  refreshCheekCargo(p, false); // the tree form's cheeks (the face lane's derivation), folded into the one ev below
  markDirty();
  if (p.zone) broadcastZone(p.zone, { t: 'ev', k: 'look', id: p.id, look: char.look });
  if (p.zone === TREE_CALLING_ZONE) {
    broadcastZone(TREE_CALLING_ZONE, { t: 'ev', k: 'bell', by: char.name, tree: 1 });
    broadcastZone(TREE_CALLING_ZONE, { t: 'chat', id: 0, name: '', text: `🔔 The Founding Bell tolls for ${guestLabel(char.name, p.guest)}. The Drey has a tree squirrel again.` });
  }
}

// Burrow Dash (WP-4F, Act II finale reward): a short burst move, unlocked by main10's
// turn-in (quests.js's generic `unlock` reward chain pushes 'burrowdash' onto
// char.unlocks). Server-authoritative like every other movement message — never
// client-teleport-trust: the destination isn't validated as one long hop, it's WALKED
// in DASH_STEP-sized increments through the exact same canMoveTo collision handleMove
// uses (same ledge-bumper/allowDrop rule, same elevation resolution per step), stopping
// at the first blocked step — so a dash aimed at a wall or off a ledge behaves exactly
// like a very fast multi-frame walk, not a magic teleport. `bearing` mirrors
// handleAttack's `aim` param: optional, falls back to the player's current p.rot when
// absent/non-finite. A modified client without the unlock, or one spamming the
// message inside the cooldown, is silently rejected — no toast, just a no-op, same
// shape handleMove already uses for an over-fast move.
export function handleDash(p, bearing) {
  if (p.dead) return;
  if (!p.char.unlocks?.includes('burrowdash')) return;
  const now = Date.now();
  if (now - (p.lastDashAt || 0) < DASH_COOLDOWN_MS) return;
  p.lastDashAt = now; // stamp before the walk: a dash blocked at step 1 still consumes the cooldown
  if (Number.isFinite(bearing)) p.rot = bearing;
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  const dx = Math.sin(p.rot);
  const dz = Math.cos(p.rot);
  const airborne = now < (p.airborneUntil || 0); // same ledge-bumper rule handleMove uses
  let x = p.x, z = p.z, h = p.elev;
  let remaining = DASH_DIST;
  while (remaining > 1e-9) {
    const step = Math.min(DASH_STEP, remaining); // clip the final step so the burst never overshoots DASH_DIST
    const nx = x + dx * step;
    const nz = z + dz * step;
    if (!canMoveTo(zone.dungeon, x, z, nx, nz, 0.45, h, airborne)) break; // stop at the first blocked step
    x = nx;
    z = nz;
    h = resolveHeight(zone.dungeon, x, z, h) ?? h;
    remaining -= step;
  }
  if (x === p.x && z === p.z) return; // fully blocked at the very first step — nothing moved, nothing to broadcast
  const arc = liveArc(p), fromX = p.x, fromZ = p.z; // THE JUMP ARC: a dash in mid-air carries the arc with it (below)
  p.x = x;
  p.z = z;
  p.elev = h;
  // WP-2D landing rescue convention: if the burst ends against a ledge/pocket the
  // body can't leave, snap to the nearest spot that fits + has an exit — the SAME
  // deterministic helper handleFell already applies, not a new one-off rule.
  const rescue = findLandingSpot(zone.dungeon, p.x, p.z, p.elev);
  if (rescue) {
    p.x = rescue.x;
    p.z = rescue.z;
    p.elev = resolveHeight(zone.dungeon, p.x, p.z, p.elev) ?? p.elev;
  }
  // The server walked this burst itself, so it is a displacement the arc did not make: the arc's
  // take-off moves with the body, and the bound goes on from there (server/jumparc.js arcShift).
  if (arc) arcShift(arc, p, p.x - fromX, p.z - fromZ);
  broadcastZone(p.zone, { t: 'ev', k: 'dash', id: p.id, rot: p.rot });
}

// THE LANDING LAYER (HZ-PlatformFall). Only the client integrates the jump arc, so only the client
// can know WHICH of a tile's stacked layers the arc came down on — shared/dungeon.js groundBelow
// reads the foot's descent, and no server-side function takes an arc. Before this field the server
// had to GUESS by marching resolveHeight (a grounded rule) and the guess was wrong for every jump
// that crossed more than STEP_MAX of elevation: the client stood on the Drey's 9-deck while p.elev
// said 0. Nothing ever reconciled that — {t:'fell'} reported HOW FAR you fell but not ONTO WHAT —
// so the two layers stayed apart until the client walked somewhere the server's phantom ground-level
// self couldn't follow, handleMove rejected the whole move, the gap crossed 4u and net.js's
// teleport-desync correction yanked the player to the server's position AND elevation. That snap is
// what the owner saw as "it drops you to the ground, then you jump back up to the second level".
//
// ANTI-CHEAT. The claim is validated, never trusted, on the two axes that matter:
//  (1) IT MUST BE REAL — `y` has to BE one of the layers at the player's own tile (layersAt). You
//      can't claim a height the geometry doesn't offer, and you can't claim one from a tile away.
//  (2) IT MUST BE REACHABLE — a claim ABOVE the held take-off layer is capped at MAX_LANDING_RISE.
//      DOWNWARD claims are uncapped: falling further is always legal, and it is the only thing a
//      long fall (one that outlives the airborne window and lets the march resume) can produce.
// Together those bound a forged `y` to a layer that exists under the sender's own feet and sits
// within one charged arc of where the server already had them. Note what that is NOT a claim of:
// on a zone whose decks step in 0.5s (the Rotheart) a forged claim can skip a couple of ramp
// steps. It cannot reach a deck outside the cap (the Drey's sit at 3 / 6 / 9 / 12 over a plaza at
// 0), it cannot invent geometry, and it cannot leave the tile — and every authored deck is
// reachability-checked, so the ceiling on the whole exploit is "saved a walk".
// A stale PROTO-23 client sends no `y` → non-finite → skipped → today's exact behavior (safe degrade).
//
// The cap is the arc PLUS one walkable step, and that second term is not padding: the client's
// take-off height is the SMOOTHED me.y, which leads the snapped layer while you walk down a stair,
// so an honest landing can sit a fraction over the bare apex. A 46,416-jump sweep of every layered
// zone put the true worst case at exactly 2.0 — right on a bare-apex cap's edge, where any future
// retune of JUMP_V or of a deck height would start silently refusing honest landings and quietly
// reopening this bug. STEP_MAX of headroom is what keeps that from being a cliff.
//
// (3) IT MUST BE WHERE THE ARC COULD PUT IT (fix/leap-landing-check). The cap above is one number
//     for every landing, however far from the take-off: a forged move stream could hold the
//     take-off height across a gap no arc clears and then claim the far deck, at the same height
//     or up to 2.65 higher. When the landing ends a jump the server opened an arc for, the claim
//     must also sit under that arc's ceiling at this spot (server/jumparc.js arcAllowsLanding),
//     and the rise is counted from the arc's take-off. An honest claim always does: the ceiling
//     is built from upper bounds on the client's own arc and landing test.
//     With no believable claim, a body the server was still holding higher than its arc allows
//     is capped at the arc's ceiling, rescued from there exactly as before, and then settles on
//     the highest real layer under the cap (arcCapHeld / arcSettle, and handleFell below). Held
//     within the arc, it stays where it was, as it always has.
const MAX_JUMP_APEX = 1.9;                         // (JUMP_V·(1+JUMP_CHARGE_BOOST))²/(2·GRAVITY) = (5.4·1.3)²/26
const MAX_LANDING_RISE = STEP_MAX + MAX_JUMP_APEX; // 2.65
// Returns the arc's cap when it had to cap a held height (handleFell settles the body under it
// after the rescue), else null.
function adoptLandingLayer(p, zone, y, arc) {
  const d = zone.dungeon;
  const base = arc ? Math.max(arc.y0, arc.over - MAX_LANDING_RISE - (arc.rise || 0)) : (p.elev || 0);
  // 0.02 (isLayerAt) covers the client's 3-decimal wire rounding (and the Float32 ramp heights it rounds).
  if (Number.isFinite(y) && y <= base + MAX_LANDING_RISE + (arc?.rise || 0) && isLayerAt(d, p.x, p.z, y)) {
    if (!arc || arcAllowsLanding(arc, d, p.x, p.z, y, p.elev || 0)) { p.elev = y; return null; }
    arcStats.refused++;
  }
  if (arc && !arc.landed) {
    const cap = arcCapHeld(arc, p.x, p.z, p.elev || 0);
    if (cap !== null) { p.elev = cap; arcStats.lowered++; return cap; }
  }
  return null;
}

// Fall damage: the client reports the drop height on landing. Scales with the
// fall, NEVER lethal — a drop of ~3 (one deck) is free, the highest perch in the
// Drey (~12) is a solid hit, and it can never take you below 1 HP.
export function handleFell(p, drop, y) {
  if (p.dead || !Number.isFinite(drop) || p.ride) return; // feat/zip-slide: a landing report from before the ride began
  // THE JUMP ARC this landing ends (server/jumparc.js), read before the glide state below is
  // cleared: an arc a glide touched is judged by the glide's rules, not the ballistic ceiling.
  const arc = liveArc(p);
  const ballisticArc = arc && !arcGlided(arc, p) ? arc : null;
  p.jumpArc = null;
  // Locomotion P3: touching down ends any glide — a glide ALWAYS terminates at a surface, where
  // this exact handler (the normal {t:'fell'} + findLandingSpot rescue) takes over. Not forced:
  // landing is the glide's one legitimate exit that needs no client 'off' message.
  if (p.gliding) endGlide(p, false);
  resetGlideCarry(p); // touched down — the airborne descent is over; the next glide starts from a fresh takeoff
  p.airborneUntil = 0; // ...and so is the projectile hold: handleMove marches p.elev normally again from here
  p.leapUntil = 0; p.leapSpeed = 0; // LEAP: touchdown closes the widened horizontal clamp too — the leap is over the moment the arc is
  // WP-2D landing rescue: the client now reports EVERY landing (not just damaging
  // falls), and both sides run the same deterministic findLandingSpot — so if this
  // landing is a pocket the body can't leave, client and server independently snap
  // to the same nearby valid spot and stay in sync. (The "squirrel parkour" trap.)
  const zone = S.zones.get(p.zone);
  if (zone) {
    // The layer FIRST, the rescue second. findLandingSpot is deterministic in (d, x, z, refH) —
    // that determinism is the whole reason PROTO 19 could run it on both sides — and refH is
    // p.elev. Running it before adopting the landing layer fed the server a refH the client never
    // used, so the two "identical" rescues could pick different spots. Now they can't.
    const cap = adoptLandingLayer(p, zone, y, ballisticArc);
    const rescue = findLandingSpot(zone.dungeon, p.x, p.z, p.elev);
    if (rescue) {
      p.x = rescue.x;
      p.z = rescue.z;
      p.elev = resolveHeight(zone.dungeon, p.x, p.z, p.elev) ?? p.elev;
    }
    // THE JUMP ARC (server/jumparc.js arcCapHeld / arcSettle): a body its arc had to cap comes to
    // rest on a real layer under that cap, wherever the rescue (run from the cap) left it. Never
    // above it: resolveHeight's step of headroom is how a capped body could otherwise climb back
    // onto the deck the arc could not reach.
    if (cap !== null) {
      const h = arcSettle(zone.dungeon, p.x, p.z, cap);
      if (h !== null) p.elev = h;
    }
  }
  billFall(p, drop);
}

// W10-B Phase 2 (WP-2B) — THE FALL-TO-BELOW. The client claims a fall-OUT ({t:'fellThrough'})
// when it has sunk past the tier's voidY over null ground. The server owns EVERYTHING that
// matters: it reads the CURRENT zone's authored fall target (fallTargetOf — the tier exactly
// one step below + its catch deck) and NOTHING from the client, so the worst a forged claim
// achieves is dropping the sender one authored tier down, non-lethally — a legal,
// disadvantageous move. Upward is structurally impossible: no field names an UP target, and
// ascent happens only through the real (proximity-gated, optionally sealed) portal.
// Interior/floor tiers carry no fall target, so a fall-out claim there is simply ignored —
// their falls stay in-zone via the normal handleFell rescue. (HZ-Vertical.)
export function handleFellThrough(p, drop) {
  if (p.dead) return;
  const target = fallTargetOf(p.zone); // server-owned; the client's proposed destination (if any) is IGNORED
  if (!target) return;                 // no authored fall edge here (interior/floor tier, or a forged claim)
  const from = p.zone;
  // Arrive at the authored catch deck on the tier below (a wide, flat landing where
  // findLandingSpot always resolves — WP-2D). travel() owns the placement.
  travel(p, target.to, target.tile, target.elev);
  if (p.zone === from) return;         // travel refused (e.g. a seal) — don't bill or toast a non-move
  // The SAME non-lethal fall formula as any jump/climb fall (billFall floors hp at 1), so a
  // tumble stings but can NEVER kill — even a forged huge `drop` is capped and non-lethal.
  billFall(p, Number.isFinite(drop) && drop > 0 ? drop : 8);
  const name = ZONE_DEFS[target.to]?.name || 'the tier below';
  sendTo(p.id, { t: 'toast', msg: `🍂 You tumbled to ${name}` });
}

// The non-lethal fall-damage formula, shared by handleFell and the climb drop-off / knock-off
// (Locomotion P1) so a fall billed via a climb release is identical to a fall billed via a jump:
// a drop of ~3 (one deck) is free, taller drops sting, and it can never take you below 1 HP.
const LEAF_HEAP_R = 4.4;
export function billFall(p, drop) {   // (exported for test/holdup.mjs)
  if (!Number.isFinite(drop) || drop <= 3) return;
  // into a heap of leaves (shared/terraces.js puts one under an edge of every terrace): soft
  const heaps = S.zones.get(p.zone)?.dungeon.pois.leafPiles;
  if (heaps && (p.elev || 0) < 1 && heaps.some((h) => Math.hypot((h.tx + 0.5) * TILE - p.x, (h.ty + 0.5) * TILE - p.z) < LEAF_HEAP_R)) return;
  const dmg = Math.min(Math.round(p.maxHp * 0.6), Math.round((drop - 3) * 5));
  if (dmg <= 0) return;
  p.hp = Math.max(1, p.hp - dmg); // a fall stings but can't kill
  broadcastZone(p.zone, { t: 'ev', k: 'hit', kind: 'p', tid: p.id, dmg, by: 0 });
  sendStats(p);
}

// ---------------------------------------------------------------------------
// Locomotion Phase 1 — CLIMBING. Server-authoritative, the dash pattern applied to VERTICAL
// movement: the client sends climb INTENT ({t:'climb',a}), never a position, and the server
// owns p.elev — walking the climb column through the shared climbColumnAt geometry each tick,
// draining stamina. Because every vertical step is computed here (never trusted from the
// client), a modified client can neither latch an unclimbable wall (latchClimb re-validates)
// nor teleport up (handleMove ignores client x/z while p.climbing). See shared/dungeon.js.

// a: 'on' (latch), 'up'|'down'|'left'|'right' (set held direction), 'stop' (idle on the wall),
// 'off' (voluntary hop-off). Anything else is a silent no-op, the shape every handler here uses.
// THE AIR GRAB'S ONE WIRE FIELD, and it is ADDITIVE. `air` is an OPTIONAL number on the existing
// {t:'climb',a:'on'} message: how far above the sender's take-off layer their feet actually are.
// It exists because the server deliberately HOLDS p.elev at the take-off layer for the whole of an
// airborne arc (handleMove's "an airborne mover is a projectile, not a walker"), so the server
// genuinely does not know how high a jumping player is — and without it, catching a wall in mid-air
// snapped the player back down to the ground they left, which is the opposite of the move. An old
// client simply omits it and gets exactly the latch it always got; the server clamps it to
// AIRGRAB_MAX_RISE and charges for it, so it can only ever buy what a real jump could reach.
// No PROTO change: an unknown optional field on an existing message is what additive means.
// THE LEDGE GRAB (shared/ledge.js). {t:'climb', a:'ledge', at:[x, z, y, feet]}: a jump that came up a little short caught the
// edge ahead of it. Taken from a jump's own arc only, onto a real spot within reach, and only if the arc can still have the
// feet GRAB_UP or less under it here; then it is the same pull-up as any other. Told no, the client goes on falling.
function grabLedge(p, zone, at) {
  const a = liveArc(p), [x, z, y, f] = Array.isArray(at) ? at.map(Number) : [];
  const no = () => sendTo(p, { t: 'ev', k: 'climb', id: p.id, on: 0, no: 1 });
  if (p.climbing) return;
  if (![x, z, y].every(Number.isFinite) || !a || a.landed || p.gliding || arcGlided(a, p) || Date.now() >= (p.airborneUntil || 0)) return no();
  const top = arcCeiling(a, p.x, p.z) - ARC_LAND_REACH + 0.05, feet = Math.min(top, y - 0.2, Math.max(y - GRAB_UP, Number.isFinite(f) ? f : 0));
  if (Math.hypot(x - p.x, z - p.z) > GRAB_OUT + 0.35 || y > top + GRAB_UP || !ledgeAt(zone.dungeon, p.x, p.z, feet, x, z, y)) return no();
  p.jumpArc = null; p.airborneUntil = 0; p.leapUntil = 0; p.leapSpeed = 0; resetGlideCarry(p);
  p.climbing = true; p.climbCol = null; p.climbDir = 0; p.climbRound = null; p.sprinting = false; p.blocking = false;
  p.elev = feet;
  startPull(p, zone, { x, z, elev: y, kind: 'ledge' });
}
export function handleClimb(p, a, air, at) {
  if (p.dead || p.ride) return; // feat/zip-slide: no latching from a ride
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  if (a === 'on') { latchClimb(p, zone, null, air); return; }
  if (a === 'ledge') { grabLedge(p, zone, at); return; }
  if (a === 'round') { startRound(p, zone); return; }
  if (!p.climbing) return;                        // the rest only apply while latched
  if (p.climbPull) return;                        // mid pull-up: the move is committed (fix/climbing)
  if (p.climbRound && a !== 'jump' && a !== 'off') return;   // on the way round: committed too, but a jump or a let-go still gets off
  p.climbRound = null;
  if (a === 'off') { releaseClimb(p, zone, false); return; }
  // OVER THE TOP BY YOUR OWN MOVE (fix/climbing; owner, live: "it teleports you to the platform
  // instead of forcing you to dismount onto the platform"). Climbing up into a top, or into a branch
  // over the climber's own tile, stops at its LIP (shared/climbpath.js climbCeiling) and nothing moves
  // the climber on by itself. Getting off is the player's own move: JUMP at the lip, a FRESH press of
  // up (an `up` that arrives while already at the lip, so holding W through the whole climb still
  // stops at the edge), or pushing round the trunk onto the platform (tickClimb). Each one starts the
  // same visible pull-up (startPull), never a snap.
  if (a === 'jump' || a === 'up') {
    const lip = lipExitOf(p, zone);
    if (lip) { startPull(p, zone, lip); return; }
  }
  // THE DISMOUNT vs THE WALL-JUMP. Owner, live: "when you get to the top it should easily dismount".
  // Jump was ONE move — the chimney wall-jump — which costs 12 stamina, is refused outright at 0,
  // and kicks 2.8 units looking for another wall. At the FOOT of a trunk that is a strange answer
  // to "I would like to get off this tree", and at 0 stamina it was no answer at all: the key did
  // nothing and the player slid down. A jump taken at the foot, or with no stamina to kick with, is
  // now a clean DISMOUNT — a small hop back onto the ground, free, no fall bill.
  // TREE WORLD V2 (step 4): a jump taken level with a limb beside your hands steps onto the limb.
  // That is the climb's "by choice" exit (shared/dungeon.js climbSideExit); with none in reach the
  // key does what it always did.
  if (a === 'jump') {
    const side = sideExitOf(p, zone);
    if (side) { startPull(p, zone, side); return; }
    dismountable(p, zone) ? dismountClimb(p, zone) : wallJumpClimb(p, zone);
    return;
  }
  if (a === 'up' || a === 'down' || a === 'left' || a === 'right') p.climbDir = a;
  else if (a === 'stop') p.climbDir = 0;
}

function startRound(p, zone) {
  if (p.climbing || p.stamina <= 0 || p.gliding || Date.now() < (p.airborneUntil || 0)) return;
  const d = zone.dungeon, here = worldToTile(p.x, p.z);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!climbColumnAt(d, here.tx + dx, here.ty + dy)) continue;
    const r = climbRoundTo(d, climbTrunkAt(d, here.tx + dx, here.ty + dy, p.zone), p.x, p.z, p.elev || 0, Math.sin(p.rot), Math.cos(p.rot));
    if (!r) continue;
    p.jumpArc = null; p.climbing = true; p.climbDir = 0; p.climbRound = r.side;
    p.sprinting = false; p.blocking = false; clearEmote(p);
    p.climbCol = { tx: r.start.tx, ty: r.start.ty }; p.climbFrom = r.start.elev;
    startPull(p, zone, { ...r.start, kind: 'round' }, { round: r.side, c: [r.start.tx, r.start.ty], from: round2(r.start.elev) });
    return;
  }
}

// Try to grab a climbable column: the tile the player FACES, then their 4 tile-neighbours.
// Rejected (silent no-op) if already climbing, out of stamina, or nothing climbable is
// adjacent with headroom above the feet — so a modified client spamming {t:'climb',a:'on'}
// at a plain wall simply never latches.
// `exclude` (optional {tx,ty}) skips one column — a wall-jump passes the wall it just launched
// from so a kick never re-grabs the SAME trunk (it catches the chimney's OTHER wall, or falls).
function latchClimb(p, zone, exclude, air) {
  if (p.climbing || p.stamina <= 0) return;
  const d = zone.dungeon;
  const here = worldToTile(p.x, p.z);
  const fx = here.tx + Math.round(Math.sin(p.rot));
  const fy = here.ty + Math.round(Math.cos(p.rot));
  const cands = [[fx, fy], [here.tx + 1, here.ty], [here.tx - 1, here.ty], [here.tx, here.ty + 1], [here.tx, here.ty - 1]];
  // THE AIR GRAB. Owner, live: "if you jump towards a climbing wall and hit F, you should be able to
  // grab it." You could ALREADY send the request mid-jump — and it latched you back down at the
  // layer you jumped FROM, because p.elev is held at take-off for the whole arc, so the grab read
  // as a punishment. `air` is the client's own reported rise, and it is only honoured on the three
  // conditions that make it not a teleport: the player must actually be airborne by the server's
  // OWN clock (p.airborneUntil, the same signal the belly-flop's mid-air gate uses), the rise is
  // clamped to AIRGRAB_MAX_RISE, and it costs AIRGRAB_COST stamina — the wall-jump's own economy,
  // priced below it because this is the catch without the launch. A forged `air` can buy at most
  // AIRGRAB_MAX_RISE of a column the player is already standing next to, and it still has to pass
  // every latch filter below at that height.
  const rise = airborneRise(p, air);
  const feet = (p.elev || 0) + rise;
  if (inDoorway(d, p.x, p.z, feet)) return;   // in a doorway you go in (shared/dungeon.js)
  for (const [cx, cy] of cands) {
    if (exclude && cx === exclude.tx && cy === exclude.ty) continue; // never re-grab the wall we launched from
    const col = climbColumnAt(d, cx, cy);
    if (!col) continue;
    if (col.top <= feet + STEP_MAX) continue;     // nothing meaningfully above to climb
    // …and nothing out of reach BELOW the hands either (fix/climbing, the climb audit's bug 8): a
    // column whose foot stands more than a step over your feet (the Spiral's vine, 3 u over its
    // deck) is not one you can grab from there. Latching it used to lift the body to its foot at
    // once, for free. An air grab still can: its rise is in `feet`. (shared/dungeon.js
    // climbLatchTargetAt, the cue and the save check ask the same.)
    if (col.base > feet + STEP_MAX) continue;
    const c = tileToWorld(cx, cy);
    if (Math.hypot(c.x - p.x, c.z - p.z) > TILE + CLIMB_LATCH_REACH) continue; // must be right next to it
    if (rise > 0) { p.stamina = Math.max(0, p.stamina - AIRGRAB_COST); p.airborneUntil = 0; } // caught it: the arc is over
    p.jumpArc = null; // a wall grab ends any jump arc's bound (server/jumparc.js): the body is on the bark now, not on the arc
    p.climbing = true;
    p.climbCol = { tx: cx, ty: cy };
    p.climbDir = 0;
    if (p.gliding) endGlide(p, false);            // Locomotion P3: grabbing a wall ends the glide (never both states — tickClimb would shadow the glide budget)
    resetGlideCarry(p);                           // a wall grab is a surface touch — clear the carried ceiling so a later drop-off re-glides from a fresh takeoff, not a stale pre-climb altitude
    p.sprinting = false; p.blocking = false;      // both paws on the wall
    clearEmote(p);                                 // #18 union: a sitting squirrel that latches a wall stops sitting (broadcasts emote:null)
    p.elev = Math.min(col.top, Math.max(feet, col.base)); // …and an air grab lands ON the column, never above its top
    p.climbFrom = p.elev;                          // tree world v2: where the hands went on (a limb exit is a step above it)
    // ALL THE WAY ROUND (fix/climbing): the hands go on the DRAWN bark, so the body is put on the
    // climber's path round it (shared/climbpath.js climbHold), squared to the bark, holding the
    // nearest cell whose column covers the latch height. The rounding to 2 places is what the event
    // carries, so the client starts its prediction from exactly the server's spot.
    const hold = climbHold(d, climbTrunkAt(d, cx, cy, p.zone), p.x, p.z, p.elev, { tx: cx, ty: cy });
    p.x = round2(hold.x); p.z = round2(hold.z); p.rot = hold.rot;
    p.climbCol = { tx: hold.tx, ty: hold.ty };
    p.climbPull = null;
    broadcastZone(p.zone, { t: 'ev', k: 'climb', id: p.id, on: 1, x: p.x, z: p.z, elev: round2(p.elev), c: [hold.tx, hold.ty], from: round2(p.climbFrom) });
    return;
  }
}

// One climb step per server tick: drain stamina, then move the climber by the held direction.
// At 0 stamina you're forced to slide DOWN (a fair, readable failure, never an instant drop).
// fix/climbing: UP stops at the lip of a top or of a branch over the climber's own tile (never
// over it: getting off is the player's own move, handleClimb); LEFT and RIGHT go round the trunk
// on the climber's path at CLIMB_SIDE_SPEED, stopping at whatever is in the way; DOWN onto a
// branch steps onto it, and at the foot steps off. A pull-up in progress is all the tick does.
function tickClimb(p, zone, dt) {
  const d = zone.dungeon;
  if (p.climbPull) { tickPull(p, zone, dt); return; }
  const col = p.climbCol && climbColumnAt(d, p.climbCol.tx, p.climbCol.ty);
  if (!col) { releaseClimb(p, zone, false); return; }  // the column was edited away — safe drop
  const trunk = climbTrunkAt(d, p.climbCol.tx, p.climbCol.ty, p.zone);
  // no regen while latched — never free travel; holding still costs nothing (climbHangIsFree), and
  // a step that could not move the body is a still hang whatever key is down
  if (p.stamina <= 0) p.climbRound = null;
  const dir = p.stamina <= 0 ? 'down' : p.climbRound || p.climbDir;
  // ONE STEP, the same function the client predicts with (shared/climbpath.js climbAdvance). UP
  // climbs to the ceiling at the climber's spot and stops: LIP_HANG under a top with somewhere to
  // step off, or under a branch over the climber's own tile (a free-standing top lets the feet go all
  // the way up, as it always did). LEFT and RIGHT go round the trunk (owner, live: "you should be
  // able to climb 360 degrees on the tree"), the climber's own left and right facing the bark.
  const r = climbAdvance(d, trunk, climbStateOf(p), dir, dt, CLIMB_SPEED, p.climbRound ? ROUND_SPEED : undefined);
  const moved = Math.hypot(r.x - p.x, r.z - p.z, r.elev - (p.elev || 0)) > 1e-4;
  if (moved && !climbHangIsFree(d, p, p.climbDir)) p.stamina = Math.max(0, p.stamina - CLIMB_DRAIN * dt);
  p.x = r.x; p.z = r.z; p.rot = r.rot; p.elev = r.elev; p.climbCol = { tx: r.tx, ty: r.ty };
  if (p.climbRound && !moved && !r.onto) p.climbRound = null;   // something in the way after all: a plain hang, the keys are the player's
  // KEEP PUSHING AND YOU GO OVER. Stopping at the lip and waiting for a second press read as the
  // climb being broken: the squirrel hung there until its stamina ran out, then slid to the ground.
  // Up still held at an edge for LIP_HOLD_S starts the same visible pull-up a fresh press does.
  p.climbLipT = dir === 'up' && !moved ? (p.climbLipT || 0) + dt : 0;
  if (p.climbLipT >= LIP_HOLD_S) {
    p.climbLipT = 0;
    const lip = lipExitOf(p, zone);
    if (lip) { startPull(p, zone, lip); return; }
  }
  // TREE WORLD V2 (step 4): sliding down onto a limb under your own tile puts you on it, now by the
  // same visible step as a pull-up rather than a snap to the tile's centre.
  if (r.land) { startPull(p, zone, { ...r.land, kind: 'down' }); return; }
  // At a top's lip, going round onto the platform is "pushing toward the platform": pull up onto it.
  if (r.onto) { startPull(p, zone, { ...r.onto, kind: 'top' }); return; }
  if (r.foot) dismountClimb(p, zone); // back at the foot → step off with a small hop back, no fall
  // dir 0 / 'stop': hang on the wall (still draining) — a readable rest
}

// fix/climbing: the spot a climber letting go of the bark stands clear of the trunk's cells (the path
// hugs the round bark, so at a corner of a big trunk the body is over the square footprint, where a
// walk, a hop or a kick could not start). Moves p.x/p.z there; a no-op on a face, where it already is.
function stepClearOfTrunk(p, zone) {
  const d = zone.dungeon;
  if (!p.climbCol || !climbColumnAt(d, p.climbCol.tx, p.climbCol.ty)) return;
  const trunk = climbTrunkAt(d, p.climbCol.tx, p.climbCol.ty, p.zone);
  if (!trunk) return;
  const c = climbClearOf(trunk, p.x, p.z, -Math.sin(p.rot), -Math.cos(p.rot));
  p.x = c.x; p.z = c.z;
}

// The latched climber as the shared climb functions read it.
function climbStateOf(p) {
  return { x: p.x, z: p.z, rot: p.rot, elev: p.elev || 0, tx: p.climbCol.tx, ty: p.climbCol.ty, from: p.climbFrom };
}
// TREE WORLD V2 (step 4): the side limb a latched climber can step onto right now, by pressing jump,
// landed as a pull-up from where the climber is (shared/climbpath.js climbSideStep).
function sideExitOf(p, zone) {
  const d = zone.dungeon;
  if (!p.climbCol || !climbColumnAt(d, p.climbCol.tx, p.climbCol.ty)) return null;
  return climbSideStep(d, climbStateOf(p), climbTrunkAt(d, p.climbCol.tx, p.climbCol.ty, p.zone));
}
// The platform or branch the climber is at the lip of, if it is at one (shared/climbpath.js).
function lipExitOf(p, zone) {
  const d = zone.dungeon;
  if (!p.climbCol || !climbColumnAt(d, p.climbCol.tx, p.climbCol.ty)) return null;
  return climbLipExit(d, climbTrunkAt(d, p.climbCol.tx, p.climbCol.ty, p.zone), climbStateOf(p));
}

// THE PULL-UP (fix/climbing). The body goes up over the lip, across and down onto the landing along
// shared/climbpath.js climbPullPath, in roughly half a second, moved by tickPull every tick; the
// client plays the identical path from the two end points this event carries, so neither side
// snaps. Both ends are rounded to the wire's two places FIRST, so both sides build the same curve.
// The climber stays latched until it lands (a hit on the way still knocks it off), and stamina is
// not drained by the pull: it is the end of a climb already paid for.
function startPull(p, zone, to, extra = {}) {
  const from = { x: round2(p.x), z: round2(p.z), elev: round2(p.elev || 0) };
  const dest = { x: round2(to.x), z: round2(to.z), elev: round2(to.elev) };
  p.x = from.x; p.z = from.z; p.elev = from.elev;
  // The first tick of a pull counts only the time since it started: a pull started just before a tick
  // must not get a whole tick of path for no time, or the server would land before the client (which
  // starts the same path when this event reaches it) and the landing would snap its last stretch.
  p.climbPull = { path: climbPullPath(from, dest, to.kind === 'round'), t: 0, t0: Date.now(), first: true, kind: to.kind || 'top' };
  p.climbDir = 0;
  if (to.kind !== 'round') p.climbRound = null;
  if (Math.hypot(dest.x - from.x, dest.z - from.z) > 0.05) p.rot = Math.atan2(dest.x - from.x, dest.z - from.z);
  broadcastZone(p.zone, { t: 'ev', k: 'climb', id: p.id, on: 1, pull: [from.x, from.z, from.elev, dest.x, dest.z, dest.elev], ...extra });
}
function tickPull(p, zone, dt) {
  const pull = p.climbPull;
  pull.t += pull.first ? Math.max(0, Math.min(dt, (Date.now() - pull.t0) / 1000)) : dt;
  pull.first = false;
  const at = climbPullAt(pull.path, pull.t);
  p.x = at.x; p.z = at.z; p.elev = at.elev;
  if (!at.done) return;
  p.climbPull = null;
  if (pull.kind === 'round') return;   // on the bark beside the branch: tickClimb takes it round from here
  endClimb(p, { up: 1 });
  // TUTORIAL BEAT 7, climb-only since THE TREE CALLING (plan §2.5): "reached the perch" is marked
  // HERE, on the server's own top-out, never on a client report. In the nook the only surface at or
  // above PERCH_MIN_ELEV is the authored perch, and it is climb-only, so a pull-up that ends up
  // there IS the climb. tick() then fires `drill perch` the first time the player is back below
  // it. Guarded on the beat being in flight, so a climber anywhere else in the game sets nothing.
  if ((p.elev || 0) >= PERCH_MIN_ELEV && drillWanted(p.char, 'perch')) p.perchSeen = true;
}

// How high above p.elev an air grab may claim. Zero unless the SERVER agrees the player is
// airborne — a grounded client sending `air` buys nothing at all.
function airborneRise(p, air) {
  const v = Number(air);
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (Date.now() >= (p.airborneUntil || 0) && !p.gliding) return 0;
  return Math.min(AIRGRAB_MAX_RISE, v);
}

// Is a latched player at the FOOT of their column (or simply out of stamina to kick with)? Both
// mean the same thing for the jump key: you want off this tree, not onto the next one.
function dismountable(p, zone) {
  if (p.stamina <= 0) return true;
  const col = p.climbCol && climbColumnAt(zone.dungeon, p.climbCol.tx, p.climbCol.ty);
  if (!col) return true;
  return (p.elev || 0) <= col.base + DISMOUNT_FOOT;
}

// THE CLEAN DISMOUNT — let go and take a small hop backwards off the wall. Not a wall-jump (no
// stamina, no re-latch hunt, a quarter of the kick) and not a bare release (which left you standing
// in the bark's own contact zone, where the walk-in auto-latch is waiting to grab it straight
// back). The hop is walked through the SAME canMoveTo dash and the wall-jump use, so it can never
// cross geometry, and it ends with the standard landing rescue and a normal fall bill — which at
// the foot of a column is a drop of ~0, i.e. nothing.
function dismountClimb(p, zone) {
  const d = zone.dungeon;
  stepClearOfTrunk(p, zone);
  const bearing = p.rot + Math.PI;                 // p.rot faces INTO the trunk; hop the other way
  const dx = Math.sin(bearing), dz = Math.cos(bearing);
  const fromH = p.elev || 0;
  let x = p.x, z = p.z, h = fromH, remaining = DISMOUNT_HOP;
  while (remaining > 1e-9) {
    const step = Math.min(DASH_STEP, remaining);
    const nx = x + dx * step, nz = z + dz * step;
    if (!canMoveTo(d, x, z, nx, nz, 0.45, h, true)) break;
    x = nx; z = nz; h = resolveHeight(d, x, z, h) ?? h; remaining -= step;
  }
  p.x = x; p.z = z;
  let gb = groundBelow(d, p.x, p.z, h);
  if (gb === null) gb = resolveHeight(d, p.x, p.z, 0) ?? 0;
  p.elev = gb;
  const rescue = findLandingSpot(d, p.x, p.z, p.elev);
  if (rescue) { p.x = rescue.x; p.z = rescue.z; p.elev = resolveHeight(d, p.x, p.z, p.elev) ?? p.elev; }
  p.rot = bearing;                                  // facing away from the trunk you just let go of
  endClimb(p, { hop: 1 });                          // `hop` is additive and purely cosmetic: the client plays a step-back
  billFall(p, fromH - p.elev);
}

// Locomotion P2 (WP-2B) — WALL-JUMP / chimney climb. A latched jump kicks off the trunk with a
// short horizontal burst (walked through the SAME collision dash uses, so it can never cross a
// wall), opens a brief airborne window, and tries to re-latch a close climbable column at the
// landing — the "chimney climb" between two near bark walls. Costs stamina. If nothing re-latches,
// you're simply airborne and fall normally (non-lethal), the same end state as a plain hop-off but
// with a launch. Only meaningful once climbing (Phase 1) exists — hence a small handleClimb addendum.
function wallJumpClimb(p, zone) {
  if (!p.climbing || p.stamina <= 0) return;
  const now = Date.now();
  p.stamina = Math.max(0, p.stamina - WALLJUMP_COST);
  const bearing = p.rot + Math.PI; // p.rot faces INTO the trunk; kick the opposite way, off the wall
  const launchedFrom = p.climbCol ? { tx: p.climbCol.tx, ty: p.climbCol.ty } : null; // never re-grab this wall
  stepClearOfTrunk(p, zone);
  // Unlatch WITHOUT a fall bill — this is a launch, not a drop.
  p.climbing = false; p.climbCol = null; p.climbDir = 0; p.climbPull = null; p.climbRound = null;
  p.airborneUntil = now + 900; // brief window: the kick arc + the re-latch chance
  resetGlideCarry(p); // P3: a wall-jump is a real surface launch — the next glide is a fresh takeoff, not a re-glide
  // Walk the horizontal kick through the same canMoveTo collision (airborne allowDrop), stopping
  // at the first blocked step — a kick into a solid wall simply goes nowhere.
  //
  // THE BODY IS IN THE AIR, AT THE HEIGHT IT KICKED FROM (fix/climbing, the climb audit's bug 4).
  // The walk used to resolve the height to the ground under each step, so a kick across a chimney
  // arrived at the far wall with its feet on the floor and latchClimb grabbed that wall at its FOOT:
  // the one move the wall-jump exists for lost all the height it was made from. The kick is walked
  // and the catch is tried at the height it flew at; only with nothing to catch is the body put
  // on the ground under the kick's end, as it always was (the client falls there from the kick's
  // height and reports the landing, which bills the drop).
  const d = zone.dungeon;
  const from = { x: p.x, z: p.z };
  const dx = Math.sin(bearing), dz = Math.cos(bearing);
  let x = p.x, z = p.z, remaining = WALLJUMP_DIST;
  const h = p.elev || 0;
  while (remaining > 1e-9) {
    const step = Math.min(DASH_STEP, remaining);
    const nx = x + dx * step, nz = z + dz * step;
    if (!canMoveTo(d, x, z, nx, nz, 0.45, h, true)) break;
    x = nx; z = nz; remaining -= step;
  }
  p.x = round2(x); p.z = round2(z); p.elev = h;
  p.rot = bearing; // now facing the far wall we kicked toward
  // THE KICK REACHES THE CLIENT (the climb audit's bug 3). This went out BEFORE the walk, with the
  // spot on the bark: the client snapped to it, hopped straight up, and its next move report pulled
  // the server's kicked body back to the trunk, so a wall-jump with no second wall was a hop in
  // place. Now it carries where the kick ENDED (where the client is) and where it left the bark
  // (`fx`, `fz`, so the client can play the kick out rather than appear at its end).
  broadcastZone(p.zone, { t: 'ev', k: 'climb', id: p.id, on: 0, x: p.x, z: p.z, elev: round2(h), walljump: 1, fx: round2(from.x), fz: round2(from.z) });
  latchClimb(p, zone, launchedFrom); // grab the chimney's OTHER wall; a no-op (→ fall) if none
  if (!p.climbing) p.elev = resolveHeight(d, p.x, p.z, h) ?? h;
}

// How far a latched climber would fall if they let go here: their feet over the ground under them
// (the open tile beside the bark, where the body is), the same ground releaseClimb lands them on.
function climbDropOf(p, zone) {
  const d = zone.dungeon;
  const h = p.elev || 0;
  const g = groundBelow(d, p.x, p.z, h) ?? resolveHeight(d, p.x, p.z, 0) ?? 0;
  return h - g;
}

// Drop off the wall: fall to the ground below the current face, run the standard landing
// rescue, and bill the (non-lethal) fall. A step-off at the foot bills nothing (drop ~0); a
// voluntary let-go up high, or a combat knock-off, bills the drop. `knocked` flags a combat
// knock-off so the client can play a stumble.
function releaseClimb(p, zone, knocked) {
  const d = zone.dungeon;
  stepClearOfTrunk(p, zone);
  const fromH = p.elev || 0;
  let gb = groundBelow(d, p.x, p.z, fromH);
  if (gb === null) gb = resolveHeight(d, p.x, p.z, 0) ?? 0;
  p.elev = gb;
  const rescue = findLandingSpot(d, p.x, p.z, p.elev);
  if (rescue) { p.x = rescue.x; p.z = rescue.z; p.elev = resolveHeight(d, p.x, p.z, p.elev) ?? p.elev; }
  const drop = fromH - p.elev;
  endClimb(p, knocked ? { knocked: 1 } : {});
  billFall(p, drop);
}

// Reset the latch state and tell the zone (with the authoritative landing spot so the client's
// light climb prediction snaps exactly at the transition — mantle, drop, or knock-off).
function endClimb(p, extra = {}) {
  p.climbing = false;
  p.climbCol = null;
  p.climbDir = 0;
  p.climbPull = null; p.climbRound = null;
  broadcastZone(p.zone, { t: 'ev', k: 'climb', id: p.id, on: 0, x: round2(p.x), z: round2(p.z), elev: round2(p.elev || 0), ...extra });
}

// ---------------------------------------------------------------------------
// Locomotion Phase 3 — GLIDING (WP-3A). The server owns the budget, the sink-rate floor, and the
// horizontal cap; the client only predicts the smooth spread-pose arc for feel. All five anti-cheat
// clauses from the plan live here or in handleMove:
//   1. entry only while airborne (belly-flop's exact gate) AND stamina > 0 — never from standing;
//   2. per-tick stamina drain, force-end at 0 (tickGlide — like sprint/block self-terminate);
//   3. horizontal speed capped per tick (handleMove's GLIDE_SPEED_MULT clamp);
//   4. SERVER-ENFORCED MONOTONIC DESCENT — p.glideCeil sinks GLIDE_MIN_SINK/s and every reported
//      altitude must stay under it AND under the last accepted report; level/rising flight kills
//      the glide (the whole point — the anti-infinite-flight rule);
//   5. canMoveTo still gates every horizontal step (handleMove, airborne=true while gliding).
// Composition with W10-B: a glide that sinks past a tier's voidY still routes {t:'fellThrough'} —
// server-owned destination, exactly one tier DOWN, never up (handleFellThrough + placeInZone reset).

// ---------------------------------------------------------------------------
// THE RIDES (feat/zip-slide): the zip line and the slide. shared/rides.js holds the path and the
// clock (rideAt); the server lets a squirrel on, moves it every tick by that function, and lets it
// off. The client predicts with the same function from the moment it hears {ev,k:'ride',on:1}, and
// every other client sees the rider through the ordinary snapshot plus that event's pose.
//
// {t:'ride', a:'on', id}   get on (F at the top). Refused unless you stand at the top on its layer,
//                          are not dead, latched, gliding or already riding, and the line is free.
// {t:'ride', a:'drop'}     let go of a ZIP LINE partway (Jump). You fall from where you are: the
//                          ordinary airborne window, the client's fall and its {t:'fell'} landing,
//                          with the ordinary fall damage. A slide cannot be left partway.
// ONE RIDER A ZIP LINE (zone.rideRiders: id -> player id): a second grab while someone hangs on it
// is refused with a toast naming them. A SLIDE takes anyone, but not within RIDE.SLIDE_GAP_S of the
// last squirrel who started down it (zone.slideLast), so two never sit on one spot of the chute.
export function handleRide(p, a, id) {
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return;
  if (a === 'drop') { if (p.ride && p.ride.kind === 'zip') endRide(p, 'drop'); return; }
  if (a !== 'on' || typeof id !== 'string' || p.ride || p.climbing || p.gliding) return;
  const r = rideById(zone.dungeon, id);
  if (!r || !canBoard(r, p.x, p.z, p.elev || 0)) return;
  const now = Date.now();
  if (r.kind === 'zip') {
    zone.rideRiders = zone.rideRiders || new Map();
    const holder = zone.rideRiders.get(r.id);
    const hp = holder && S.players.get(holder);
    if (hp && hp.ride && hp.ride.id === r.id && hp.zone === p.zone) {
      sendTo(p.id, { t: 'toast', msg: `🪢 ${hp.char.name} is on the zip line. Grab the handle when they reach the bottom.` });
      return;
    }
    zone.rideRiders.set(r.id, p.id);
  } else {
    zone.slideLast = zone.slideLast || new Map();
    if (now - (zone.slideLast.get(r.id) || 0) < RIDE.SLIDE_GAP_S * 1000) return;
    zone.slideLast.set(r.id, now);
  }
  if (p.emote) clearEmote(p);
  p.ride = { id: r.id, kind: r.kind, at: now };
  p.sprinting = false; p.blocking = false;
  p.airborneUntil = 0; p.leapUntil = 0; p.leapSpeed = 0; p.jumpArc = null;
  resetGlideCarry(p);
  p.x = r.top.x; p.z = r.top.z; p.elev = r.top.y;
  broadcastZone(p.zone, { t: 'ev', k: 'ride', id: p.id, ride: r.id, kind: r.kind, on: 1 });
}
function tickRide(p, zone) {
  const r = rideById(zone.dungeon, p.ride.id);
  if (!r) { endRide(p, 'gone'); return; }
  const st = rideAt(r, (Date.now() - p.ride.at) / 1000);
  p.x = st.x; p.z = st.z; p.elev = st.y; p.rot = st.rot;
  if (st.done) endRide(p, 'end');
}
// Off the ride: 'end' at the bottom (stand on the layer there, no fall), 'drop' partway down a zip line
// (fall from here, honestly), 'gone' (death, a placement, a disconnect: just let go of the line).
function endRide(p, how) {
  const ride = p.ride;
  if (!ride) return;
  p.ride = null;
  const zone = S.zones.get(p.zone);
  if (zone && zone.rideRiders && zone.rideRiders.get(ride.id) === p.id) zone.rideRiders.delete(ride.id);
  if (how === 'end' && zone) {
    const d = zone.dungeon;
    const g = groundBelow(d, p.x, p.z, (p.elev || 0) + 0.5);
    p.elev = g ?? resolveHeight(d, p.x, p.z, p.elev || 0) ?? 0;
    const rescue = findLandingSpot(d, p.x, p.z, p.elev);
    if (rescue) { p.x = rescue.x; p.z = rescue.z; p.elev = resolveHeight(d, p.x, p.z, p.elev) ?? p.elev; }
  }
  if (how === 'drop') {
    // the ordinary fall: held at this height while airborne, landed by the client's {t:'fell'}
    const h = Math.max(0, (p.elev || 0));
    p.airborneUntil = Date.now() + 1200 + Math.round(Math.sqrt((2 * (h + 2)) / 13) * 1000);
  }
  broadcastZone(p.zone, { t: 'ev', k: 'ride', id: p.id, ride: ride.id, on: 0, how, x: round2(p.x), z: round2(p.z), elev: round2(p.elev || 0) });
}

// {t:'glide', on, y}: on=1 is ENTRY (first message) then per-frame ALTITUDE REPORTS; on=0 is a
// voluntary end (jump released). `y` is the client's foot altitude — the server judges its
// LEGALITY (monotonic, under the ceiling) but never trusts it for anything else.
export function handleGlide(p, on, y) {
  if (p.dead || p.climbing || p.ride) return; // feat/zip-slide: no wings on a ride (a dropped zip rider may open them once falling)
  const now = Date.now();
  if (on) {
    if (!p.gliding) {
      // THE TREE CALLING — THE GLIDE GATE (plan §6.4), and the first thing any entry meets. The
      // glide is the tree squirrel's: without 'treeform' every entry is refused, takeoff and
      // mid-air re-glide alike, SILENTLY, like the Burrow Dash without its unlock. This is the ONE
      // place a glide opens (the assignment a few lines below; test/treecalling.mjs pins that there
      // is no other), so a ground squirrel cannot glide by any message: a modified client falls,
      // and handleMove keeps the non-glide speed cap because `p.gliding` never turns on. The honest
      // client never asks (main.js gates the wings on the same `treeForm`), so it never sees this.
      if (!isTreeSquirrel(p.char)) return;
      // ENTRY. Two legitimate shapes, both stamina-gated:
      //   • TAKEOFF (first glide of an airborne descent — no carried ceiling): must come from a
      //     real, recently-registered jump/fall (belly-flop's exact airborne gate), and the claimed
      //     altitude is clamped to [elev, elev + MAX] so a forged sky-high `y` can't buy a huge
      //     descending-ceiling budget.
      //   • MID-AIR RE-GLIDE (fold the wings, then re-open — repeatable until you land): allowed any
      //     time an airborne descent is already in progress (glideAnchorAt set). NO airborne-window
      //     gate (the whole point — a long fall outlasts the jump window), and NO lock. The anti-cheat
      //     is the CARRIED DESCENDING CEILING: glideCeil was kept across the stop and keeps sinking at
      //     GLIDE_MIN_SINK by wall-clock time (below), so the re-glide's ceiling is pinned to the
      //     altitude already descended to. A modified client that re-enters claiming a RAISED `y` is
      //     clamped down to that ceiling — it can never regain or hold height by cycling, no matter how
      //     many times it re-glides (monotonic descent holds across the WHOLE airborne period). The
      //     takeoff clamp above still bounds the very first ceiling, and stamina still drains — so the
      //     "you can glide only for your real descent's worth" invariant is untouched.
      if (p.stamina <= 0) return;
      const base = p.elev || 0;
      let ceiling;
      if ((p.glideAnchorAt || 0) > 0) {
        // RE-GLIDE: the ceiling is the carried one, decayed by the real time elapsed since it was
        // last current — so cycling faster than the tick can't cheat the descent (time-based, not
        // tick-based). Never rises above the carried value.
        ceiling = p.glideCeil - GLIDE_MIN_SINK * Math.max(0, now - p.glideAnchorAt) / 1000;
      } else {
        // TAKEOFF: freshly-airborne gate + the anti-forged-budget clamp.
        if (now >= (p.airborneUntil || 0)) return;
        ceiling = base + GLIDE_MAX_TAKEOFF;
      }
      // The reported `y` can only LOWER the ceiling toward the true altitude (an honest faller pins it
      // exactly), never raise it above `ceiling`; floored at the ground you're over.
      const top = Math.min(ceiling, Number.isFinite(y) ? Math.max(base, y) : ceiling);
      p.gliding = true;
      p.glideY = top;       // authoritative CURRENT glide altitude — monotonically non-increasing
      p.glideCeil = top;    // the anti-hover ceiling — sinks GLIDE_MIN_SINK/s in tickGlide
      p.glideStartAt = now;
      p.glideAnchorAt = now; // an airborne descent is now in progress (drives the mid-air re-glide path)
      p.sprinting = false; p.blocking = false;
      broadcastZone(p.zone, { t: 'ev', k: 'glide', id: p.id, on: 1 });
      // (Tutorial beat 7 was credited here, `drill glide` off the perch. THE TREE CALLING made the
      // glide the tree squirrel's and the beat climb-only: `drill perch` now fires from the perch
      // flag the pull-up (tickPull) sets and tick() reads.)
    } else {
      // ALTITUDE REPORT — the monotonic-descent enforcement. The report must not rise above the
      // last accepted altitude, and must stay under the ever-sinking ceiling. Any violation (a
      // client reporting level or rising flight, or one that stops reporting while the ceiling
      // drops past its last claim — tickGlide catches that) force-ends the glide: the client's own
      // physics then falls at full gravity and reconciles via {t:'fell'} / {t:'fellThrough'}.
      if (!Number.isFinite(y)) return;
      if (y > p.glideY + GLIDE_ALT_EPS || y > p.glideCeil + GLIDE_ALT_EPS) { endGlide(p, true); return; }
      p.glideY = Math.min(p.glideY, y);
    }
  } else if (p.gliding) {
    endGlide(p, false); // voluntary end — a clean transition back to a normal fall
  }
}

// Per-tick glide budget, called from tick() exactly where sprint/block/climb self-terminate.
// Deliberately cheap (HZ-Tick-cost): a drain, a ceiling decrement, two comparisons — NO
// findLandingSpot per tick (that runs only on the landing, in handleFell).
function tickGlide(p, dt) {
  p.stamina = Math.max(0, p.stamina - GLIDE_DRAIN * dt); // no regen while gliding — never free flight
  p.glideCeil -= GLIDE_MIN_SINK * dt;                    // the ceiling keeps sinking: you MUST keep descending
  p.glideAnchorAt = Date.now();                          // keep the carry timestamped to the live ceiling, so a mid-air stop→re-glide decays from HERE (no free altitude in the gap)
  if (p.stamina <= 0) { endGlide(p, true); return; }     // stamina 0 FORCE-ENDS — the hard airtime ceiling (total ≤ maxStamina/GLIDE_DRAIN s)
  if (p.glideY > p.glideCeil + GLIDE_ALT_EPS) endGlide(p, true); // last accepted altitude isn't sinking fast enough → kill the glide
}

// End a glide (voluntary or forced). The server does NOT move the player — their client's own arc
// resumes at full gravity (still locally `jumping`) and reports the landing through the normal
// {t:'fell'} path. The on:0 broadcast drops the glide pose everywhere immediately (`forced` lets
// the glider's client toast the give-out); the 10th snapshot element reconciles any missed event.
function endGlide(p, forced) {
  if (!p.gliding) return;
  const airMs = Date.now() - (p.glideStartAt || Date.now());
  S.metrics.glides++;
  S.metrics.glideMsTotal += airMs;
  S.metrics.glideMsMax = Math.max(S.metrics.glideMsMax, airMs);
  p.gliding = false;
  p.glideY = 0; p.glideStartAt = 0;
  // KEEP p.glideCeil + p.glideAnchorAt — a mid-air stop (voluntary OR forced) leaves an airborne
  // descent in progress, and the carried descending ceiling is exactly what a re-glide must be
  // pinned to (so re-opening the wings can never regain altitude — the monotonic-descent invariant
  // spans the whole fall, not one glide segment). The carry is cleared only on a SURFACE touch
  // (resetGlideCarry: land / jump / grab a wall / change zone). No re-entry LOCK any more — the
  // ceiling itself is the anti-cheat, so a forced end no longer forbids re-opening.
  broadcastZone(p.zone, { t: 'ev', k: 'glide', id: p.id, on: 0, forced: forced ? 1 : 0 });
}

// Clear the carried descending ceiling — an airborne descent has ENDED at a surface (a landing, a
// fresh jump launch, a wall grab, or a zone change), so the next glide is a fresh TAKEOFF (the
// elev+MAX clamp path), not a mid-air re-glide off a stale, higher ceiling. Called wherever the
// player (re)touches solid footing; safe to call whether or not a glide is active.
function resetGlideCarry(p) {
  p.glideCeil = 0; p.glideAnchorAt = 0; // only the CARRY — glideY is live altitude, owned by entry/report/endGlide
}

// Inventory + wallet are frozen while a trade is open, so offered items can't be
// removed before the atomic swap. Enforced at the router too; this is the
// defense-in-depth guard on the handlers themselves.
function tradeBusy(p) {
  if (!p.tradeId) return false;
  sendTo(p.id, { t: 'toast', msg: 'Finish or cancel your trade first.' });
  return true;
}

export function handleUseItem(p, i) {
  i = invSlot(i, p.char.inv.length); // C8 (bound by this pack's real size — CHEEKS)
  const now = Date.now();
  if (p.dead || tradeBusy(p)) return;
  // PB-1: consumables share a cooldown — 1s out of combat, 4.5s IN combat (last dealt/took damage
  // within 8s). Without this, berry-spam outheals every boss (§2.6). HZ-6: the reject is otherwise
  // silent and feels like a bug mid-fight, so nudge — throttled to once per ~2s.
  const inCombat = now - (p.lastCombatAt || 0) < 8000;
  if (now < p.consumableCdAt) {
    if (inCombat && now - (p.lastCdToastAt || 0) > 2000) {
      p.lastCdToastAt = now;
      sendTo(p.id, { t: 'toast', msg: 'Catch your breath! ⏳' });
    }
    return;
  }
  const useCd = inCombat ? 4500 : 1000;
  const item = p.char.inv[i];
  if (!item) return;
  const base = BASES[item.b];
  if (!base || base.slot !== 'consumable') return;
  if (base.fullHeal && now < p.honeycombCdAt) {
    sendTo(p.id, { t: 'toast', msg: 'Honeycomb is still on cooldown.' });
    return;
  }
  // Warp scroll: whisk to the item's own destination — blocked by a boss seal, like portals.
  if (base.warp) {
    // P13-2 WP-2D — THE DESTINATION IS NAMED FROM THE ITEM, NOT HARDCODED. All three of these
    // strings said "the Drey" for every warp item, which was already a live bug: using a
    // Boughmarket Scroll while standing in the Boughmarket answered "You're already home in
    // the Drey." Read the name off ZONE_DEFS so it can never drift from the zone table again
    // (the fallback covers a scroll whose target zone has been retired out from under it).
    const dest = ZONE_DEFS[base.warp]?.name || 'somewhere far away';
    if (p.zone === base.warp) {
      sendTo(p.id, { t: 'toast', msg: `You're already home in ${dest}.` });
      return;
    }
    const gate = canLeaveZone(p, base.warp);
    if (!gate.ok) { sendTo(p.id, { t: 'toast', msg: gate.msg }); return; }
    p.consumableCdAt = now + useCd;
    if ((item.q || 1) <= 1) p.char.inv[i] = null;
    else item.q--;
    // WP-2E: the Greater Return Scroll (twoWay) records where you left off BEFORE traveling —
    // after travel() lands you at the destination, a temp return portal opens near your
    // arrival spot.
    const origin = base.twoWay ? { zone: p.zone, x: p.x, z: p.z, elev: p.elev } : null;
    travel(p, base.warp);
    if (origin) spawnReturnPortal(p, origin);
    sendInv(p);
    sendTo(p.id, {
      t: 'toast',
      msg: origin
        ? `✨ The scroll whisks you away to ${dest}. A return portal opens nearby.`
        : `✨ The scroll whisks you away to ${dest}.`,
    });
    return;
  }
  p.consumableCdAt = now + useCd;
  if ((item.q || 1) <= 1) p.char.inv[i] = null;
  else item.q--;

  if (base.heal) p.hp = Math.min(p.maxHp, p.hp + base.heal);
  if (base.fullHeal) {
    p.hp = p.maxHp;
    p.honeycombCdAt = now + base.cooldown * 1000;
  }
  if (base.hot) {
    const ticks = base.hotSecs;
    p.hots.push({ amount: base.hot / ticks, ticks, nextAt: now + 1000 });
  }
  if (base.buff) {
    p.buffs = p.buffs.filter((b) => b.k !== base.buff);
    p.buffs.push({ k: base.buff, until: now + base.buffSecs * 1000 });
    if (base.backlash) p.pendingFx.push({ at: now + base.buffSecs * 1000, hp: -base.backlash });
  }
  markDirty();
  sendStats(p);
  sendInv(p);
  // ONBOARDING P2 — Old Burr's `drillPack` proof: a consumable actually spent out of the pack.
  // Placed past the death/trade/cooldown/slot/base gates and past the slot decrement, so it counts
  // a real use, never a rejected click. (The warp-scroll branch returns above and deliberately does
  // NOT count — the lesson is "eat something", and a scroll teleports you away from the teacher.)
  drillProgress(p, 'bag');
}

// Explicit pickup (protocol per GDD 3.1) — auto-pickup also exists, but this
// lets a squirrel grab a specific drop (e.g. after making pack space).
export function handlePickup(p, id) {
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return;
  const loot = zone.loots.get(id);
  if (!loot) return;
  if (Math.hypot(p.x - loot.x, p.z - loot.z) > 3 + (p.totals.findRadius || 0)) return;
  if (!sameLayer(p.elev, loot.elev)) return;
  const now = Date.now();
  if (loot.dropGuard === p.id && now < loot.dropGuardUntil) {
    sendTo(p.id, { t: 'toast', msg: 'You just dropped that. Step away first.' });
    return;
  }
  if (loot.ownerId && loot.ownerId !== p.id && now < loot.ownerUntil) {
    sendTo(p.id, { t: 'toast', msg: 'That loot belongs to someone else for a moment longer.' });
    return;
  }
  if (addItem(p.char, loot.item)) {
    removeLoot(zone, loot.id, p.id);
    sendTo(p.id, { t: 'toast', msg: `Picked up: ${BASES[loot.item.b]?.name || '???'}${loot.item.q > 1 ? ` x${loot.item.q}` : ''}` });
    onGain(p, loot.item.b, loot.item.q || 1);
    sendInv(p);
  } else {
    sendTo(p.id, { t: 'toast', msg: 'Your pack is full!' });
  }
}

const NOOK_GEAR_SLOTS = ['weapon', 'head', 'body', 'charm'];
function dressFromNookChest(p, got) {
  const char = p.char;
  const slotOf = (it) => BASES[it?.b]?.slot;
  const worn = [];
  for (const it of got) {
    const slot = slotOf(it);
    if (!NOOK_GEAR_SLOTS.includes(slot) || char.equip[slot]) continue;
    const i = char.inv.findIndex((x) => x && x.b === it.b && x.s === it.s && (x.r || 0) === (it.r || 0));
    if (i !== -1 && equipFromSlotRaw(p, i)) worn.push(it);
  }
  const hasSpare = char.inv.some((x) => x && NOOK_GEAR_SLOTS.includes(slotOf(x)));
  const filled = NOOK_GEAR_SLOTS.filter((s) => char.equip[s]);
  if (!hasSpare && filled.length) {
    for (let tries = 0; tries < 80; tries++) {
      const spare = rollGear(1);
      if (!filled.includes(slotOf(spare))) continue;
      if (addItem(char, spare)) got.push(spare);
      break;
    }
  }
  return worn;
}

export function openChest(p, id) {
  if (p.dead || tradeBusy(p)) return;
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  const chest = zone.chests.find((c) => c.id === id);
  if (!chest || !chest.active) return;
  if (Math.hypot(p.x - chest.x, p.z - chest.z) > 3.6) return;
  if (Math.abs((p.elev || 0) - (chest.elev || 0)) >= 2) return; // same layer only
  chest.active = false;
  chest.respawnAt = Date.now() + (zone.id === 'firsthollow' ? 20000 : CHEST_RESPAWN_MS);
  const { items, acorns } = rollChest(chest.tier);
  // THE ENDLESS CLIMB's REGALIA CHASE (plan §3.8, and the reward decision the plan asks an owner to
  // sign off on rather than let a worker infer: it is signed off by shipping, and the reasoning is
  // recorded at rollClimbMilestone in server/loot.js). From bough 25, the first Empty Above milestone,
  // a milestone hoard carries a small chance at one Stormcrown's Regalia piece, rolled through
  // sets.js's own rollSetPiece with the set's own rarity row and its own dupe protection, so
  // "hold three, get the fourth" is the pity mechanic for free.
  //
  // It rides the CHEST, never a warden: climb wardens are never boss:true, so they cannot reach
  // rollDrops' `set` row at all, and that stays correct. An endless mode that handed out set pieces
  // from trash would trivialise seven authored bosses.
  const boughHere = parseClimbId(zone.id)?.bough ?? 0;
  if (boughHere && chest.tier >= 5) items.push(...rollClimbMilestone(boughHere, p.char));
  p.char.acorns += acorns;
  const got = [];
  for (const it of items) {
    if (addItem(p.char, it)) got.push(it);
    else dropLoot(zone, it, p.x, p.z, p.id, p.elev); // pack full → spill nearby
  }
  const worn = zone.id === TUTORIAL_ZONE && p.char.quests?.done?.includes('tutWear') ? dressFromNookChest(p, got) : [];
  for (const it of got) onGain(p, it.b, it.q || 1);
  broadcastZone(zone.id, { t: 'ev', k: 'chest', id: chest.id, active: false, by: p.id });
  sendInv(p);
  p.syncNeeded = true; // refresh acorns + stats
  const names = got.map((it) => BASES[it.b]?.name || '?').join(', ');
  sendTo(p.id, { t: 'toast', msg: `🎁 ${names || 'Treasure'} + ${acorns} 🌰` });
  for (const it of worn) sendTo(p.id, { t: 'toast', msg: `You put on the ${BASES[it.b]?.name || 'new piece'}.` });
  markDirty();
  drillProgress(p, 'chest'); // the tutorial's chest beat (quests.js tutChest): past every gate above, the server's own open
}

// DOS-4: the SERVER-side resync floor, mirroring net.js's own 700ms client throttle. A client
// that self-throttles is a well-behaved one; a hostile client just deletes that line.
const RESYNC_COOLDOWN_MS = Number(process.env.RESYNC_COOLDOWN_MS || 500);

// Client self-heal: it noticed a snapshot referencing an entity it never
// spawned (a lifecycle event was dropped under backpressure) and asked for a
// fresh roster. Resend the full zone payload; the client merges in what it's
// missing (no reload).
//
// DOS-4 (HIGH): zonePayload() serializes every player, enemy, loot drop, node, acorn, npc and
// chest in the zone — a measured ~25KB in a 150-player Drey. Unthrottled at the 50 msg/s bucket
// that's ~15MB/s of JSON.stringify from a single IP. Note that state.js's send() backpressure
// guard does NOT save us: `zonePayload(zone, p)` is an ARGUMENT, so the whole object graph is
// built and stringified before send() ever gets a chance to drop the frame. The only fix is to
// not do the work. Dropped silently — a hostile client needs no feedback, and the honest client
// already waits 700ms between requests so it never sees this at all.
export function handleResync(p) {
  const now = Date.now();
  if (now - p.lastResyncAt < RESYNC_COOLDOWN_MS) return;
  p.lastResyncAt = now;
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  send(S.sockets.get(p.id), { t: 'resync', zone: zonePayload(zone, p) });
}

// P12-1 P2 — THE QUEST WINDOW: the offer ladder + the turn-in rows, extracted from the `quest`
// branch of handleInteract so that SHOPS AND BANKS can carry them too (PROTO 26 (A)).
//
// It is one function rather than three copies for exactly the reason giverChainsFor is one
// function: the ladder here and the ladder in zoneQuestMarkers have to agree, or a giver shows a
// glyph for a quest its window will not hand over — and once the same ladder had to run in three
// windows instead of one, "keep them in step by hand" stopped being a plan.
//
// Behaviour on the `quest` branch is UNCHANGED, line for line. The rungs keyed on a specific NPC
// (the chapter spine, the greeter's send-off) are still keyed on that NPC, so putting the ladder
// in front of a shopkeeper cannot hand them the story spine; a shop simply has a chain, or has
// nothing, exactly as a townsfolk does. (ACT III FOLD: the spine's NPC is now the chapter's own
// `giver` rather than the constant 'oldburr' — still one named NPC per chapter, still not a shop.)
function questWindow(p, npc) {
  const chain = giverChainsFor(npc); // code beats ∪ anything the owner authored onto this NPC
  let offer = null;
  // ACT III FOLD — the spine's offer rung is keyed on THE NEXT CHAPTER'S OWN GIVER (default
  // 'oldburr'), not on the literal string 'oldburr'. Old Mast runs chapters 13-17 now and his flat
  // chain is empty, so without this he would offer nothing at all from chapter 13 onward. Reading
  // one chapter ahead is unchanged: `MAIN_QUESTS[p.char.chapter]` IS the next chapter, because
  // `chapter` equals index + 1. A shop or a townsfolk still cannot be handed the spine — they are
  // not any chapter's giver, so this rung stays shut for them exactly as it did before.
  const nextMain = MAIN_QUESTS[p.char.chapter];
  if (nextMain && (nextMain.giver || 'oldburr') === npc.key
    && !p.char.quests.active[nextMain.id] && !p.char.quests.done.includes(nextMain.id)
    && !spineHeld(p.char, nextMain)) offer = nextMain; // THE TREE CALLING: chapter 10 waits, and the calling's beat takes the slot below
  if (!offer && chain.length) {
    // A giver-keyed chain NPC (Burrnip's tutorial / Old Mast's First Drey chain, W10-B/E8)
    // walks its flat chain in order, not chapters.
    offer = nextChainQuest(p.char, npc.key);
  }
  // ONBOARDING P2: last of all, this giver's own DRILLS — the spine (and now authored content)
  // always wins the offer slot. nextDrillQuest independently re-checks that the chain is finished.
  if (!offer) offer = nextDrillQuest(p.char, npc.key);

  const row = (qid, st) => { const d = questDef(qid); return { id: qid, name: d.name, n: st.n, need: d.goal?.n ?? d.n ?? 1, ready: questReady(p.char, qid, st) }; };
  // ACT III FOLD — a chapter's turn-in button appears at the giver who can actually take it in,
  // which is what turnInQuest now enforces. Filtering on the chapter's own giver rather than on
  // `npc.key === 'oldburr'` is what keeps the marker and the window in agreement (the invariant
  // this function's header states): a player carrying chapter 13 sees the row at Old Mast and no
  // row at Old Burr, and both answers match the glyph over each of their heads.
  const chapterRows = Object.entries(p.char.quests.active)
    .filter(([qid]) => { const d = questDef(qid); return !!d?.chapter && (d.giver || 'oldburr') === npc.key; })
    .map(([qid, st]) => row(qid, st));
  // Chain rows are filtered against the DERIVED chain, so a reassigned or authored beat gets its
  // turn-in button at the NPC that is actually offering it. ('talk' beats auto-complete via
  // completeTalkQuest on the way in — no button needed.)
  const chainRows = chain.length
    ? Object.entries(p.char.quests.active)
      .filter(([qid]) => { const d = questDef(qid); return chain.some((t) => t.id === qid) && d.goal?.kind !== 'talk' && qid !== 'tutBoard'; }) // (tutBoard is never handed in to him: it closes at the job board)
      .map(([qid, st]) => row(qid, st))
    : [];
  // ONBOARDING P2: this giver's in-flight DRILL gets a turn-in row too, APPENDED rather than woven
  // into the rules above — a drill row can only ever be added by the giver who owns it.
  const drillRows = drillLaneFor(p.char, npc.key)
    .filter((d) => p.char.quests.active[d.id])
    .map((d) => {
      const st = p.char.quests.active[d.id];
      return { id: d.id, name: d.name, n: st.n, need: d.goal.n ?? 1, ready: questReady(p.char, d.id, st) };
    });

  // ONBOARDING P2 (relay): when THIS npc is holding a drill on another giver's behalf, the offer
  // goes out in the relayer's own voice. Chosen here rather than on the wire: the client already
  // just renders `offer.text`. The JOURNAL deliberately keeps the original `text` (publicQuests).
  const relayed = !!(offer && offer.relay === npc.key && offer.textRelay);
  const offerText = relayed ? offer.textRelay : offer?.text;
  // P2 — the `requires` gate, as a SENTENCE rather than a hidden filter. A locked quest is still
  // offered and still says who it is waiting on; acceptQuest is what actually refuses it. Hiding it
  // would leave the player with a marker they cannot explain and no way to learn the chain exists.
  const lock = offer ? questLock(p.char, offer) : null;
  return {
    offer: offer ? {
      id: offer.id, name: offer.name, text: offerText,
      textTouch: relayed ? offer.textRelayTouch : offer.textTouch,
      beats: offer.beats,         // P2 (PROTO 26 (B)): optional prose pages; text is always beats[0]
      locked: lock?.text,         // P2 (PROTO 26 (C)): optional; absent means takeable
      goal: offer.goal,
    } : null,
    turnins: chapterRows.concat(chainRows).concat(drillRows),
  };
}

// What an NPC says to THIS player: the story line they have earned, else the one they have always had (shared/storytalk.js).
const greeting = (p, npc) => greetingFor(npc.key, p.char.chapter, npc.def.idle);

export function handleInteract(p, id, closed = null) {
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return;

  // forage node?
  const node = zone.nodes.find((n) => n.id === id);
  if (node) {
    gatherNode(p, zone, node);
    return;
  }

  const npc = zone.npcs.find((n) => n.id === id);
  if (!npc || Math.hypot(npc.x - p.x, npc.z - p.z) > 4 || !sameLayer(p.elev, npc.elev)) return;

  // LIVING DREY P1: an ambient walker STOPS to talk (zones.js pauseForConversation). Placed
  // right after the range/layer gate so it covers every NPC kind on one line — a stroller
  // that strolls off mid-sentence is the difference between charming and annoying.
  pauseForConversation(npc, Date.now());

  if (npc.kind === 'npc') {
    const def = npc.def;
    // Parcels addressed to this NPC — a delivery turn-in layered onto whatever
    // the NPC normally does (shop / bank / dialog). This is the "second mode".
    const deliveries = Object.entries(p.char.quests.active)
      .filter(([qid, st]) => {
        const def2 = activeDef(qid, st);
        const goal = def2?.goal || def2;
        return goal?.kind === 'deliver' && goal.npc === npc.key;
      }).map(([qid]) => qid);
    if (def.kind === 'shop') {
      if (npc.key === 'merchant' && !S.daily?.merchantHere) return; // moved on for the day
      const rawStock = npc.key === 'merchant' ? (S.daily?.merchant || []) : def.stock;
      const stock = rawStock.map((s) => {
        const item = { ...s, s: 1 };
        return { item, price: Math.max(1, Math.round(itemPrice(item) * 1.2)) };
      });
      // P12-1 P2 — A SHOPKEEPER CAN HOLD A QUEST. Same three lines as the bank branch and the same
      // helper the quest branch uses, so the shop window can never drift out of step with the
      // marker over the shopkeeper's head. completeTalkQuest runs FIRST for the same reason it does
      // on the quest branch: a `talk` goal naming this NPC completes on arrival, before the window
      // is composed, so its turn-in row is never drawn for a quest that just finished.
      completeTalkQuest(p, npc.key);
      const qw = questWindow(p, npc);
      // TUTORIAL ONBOARDING §2.5: `note` is an OPTIONAL per-NPC override of the shop window's
      // generic footnote (ui.js renderShop's appendNote). Undefined for every vendor but Tansy, and
      // JSON.stringify DROPS undefined — so every other shop frame is byte-identical to the one
      // this server sent before the field existed, and a client with no reader for it simply draws
      // today's generic line. Same additive-optional rule as welcome.guest.
      sendTo(p.id, { t: 'shop', npcId: npc.id, key: npc.key, name: def.name, title: def.title, idle: greeting(p, npc), note: def.note || undefined, stock, deliveries, offer: qw.offer, turnins: qw.turnins });
      sendBuyback(p); // so the pack's buy-back list is current while you're at a vendor
    } else if (def.kind === 'quest') {
      // talking to a quest NPC can satisfy a "seek this NPC" objective (Old Burr)
      completeTalkQuest(p, npc.key);
      // P12-1 — THE OFFER LADDER + the turn-in rows now live in questWindow() above, because P2
      // gave the SAME pair to the shop and bank windows. What used to be inline here is unchanged
      // line for line; read that function's header for why it moved rather than being copied.
      const qw = questWindow(p, npc);
      sendTo(p.id, {
        t: 'dialog', npcId: npc.id, key: npc.key, name: def.name, title: def.title,
        // With his last quest out, Burrnip says it again instead of "let me show you the ropes".
        idle: npc.key === GREETER_KEY && p.char.quests.active.tutBoard ? questDef('tutBoard').text : greeting(p, npc),
        offer: qw.offer, turnins: qw.turnins, deliveries, ...closed,
      });
    } else if (def.kind === 'bank') {
      // P12-1 P2 — a BANKER can hold a quest too, on exactly the shop branch's terms (PROTO 26 (A)).
      // THE HOLLOW: a keeper opens your Hollow (hollowPayload carries the stash and the header).
      completeTalkQuest(p, npc.key);
      const qw = questWindow(p, npc);
      sendTo(p.id, { ...hollowPayload(p, npc), deliveries, offer: qw.offer, turnins: qw.turnins });
      hollowOpened(p);
    } else if (def.kind === 'merc') {
      // #43: the Mercenary Captain — hire a sqwarrior companion for acorns.
      sendMercDialog(p, npc, def);
    } else if (def.kind === 'skyward') {
      // THE SKYWARD DOOR (plan §2.2). Interacting with the thing at the Sunthrone's brazier steps
      // you off the beacon into the cloud country above the crown. The whole of the mechanism lives
      // on this side of the wire: the client sent an NPC ID, and the SERVER names the destination,
      // which is how the HZ-Vertical posture ("no field anywhere names an UP target") survives a
      // feature whose entire point is going up.
      //
      // THE GATE IS RE-CHECKED HERE even though zonePayload already omits this npc for an ungated
      // player, and that is not belt-and-braces for its own sake: npc ids come from nid() and are
      // therefore sequential and guessable, so "it is not in your payload" is not a refusal. travel()
      // checks it a THIRD time on its summit-entrance branch, which is the one that would also catch
      // a future second entrance added by somebody who never read this comment.
      if (!canEnterClimb(p.char)) {
        sendTo(p.id, { t: 'toast', msg: '☁️ The sky above the crown is shut until the Redtail falls. Finish Old Mast\'s last errand first.' });
        return;
      }
      travel(p, 'climb:1');
    } else if (def.kind === 'townsfolk') {
      // A varied greeting: the Drey Watch (and any townsfolk that authors one) draws a
      // random line from `idlePool`; others fall back to the single `idle` line.
      const line = (Array.isArray(def.idlePool) && def.idlePool.length)
        ? def.idlePool[Math.floor(Math.random() * def.idlePool.length)]
        : greeting(p, npc);
      sendTo(p.id, { t: 'toast', msg: `${def.name}: “${line}”` });
    }
    return;
  }

  // stations
  const def = npc.def;
  if (def.kind === 'craft') {
    const mastered = hasMastery(p.char);
    const lv = profLevel(p.char.profs.xp[def.prof] || 0, mastered);
    // SECOND TOWN P1: a master trainer (def.master, the Boughmarket) teaches the master-gated
    // Masterwork recipes; an ordinary bench (the Drey) shows only the journeyman recipes. So the
    // mastery-band recipes stay exclusive to the Boughmarket masters — the "master gate".
    const recipes = (RECIPES[def.prof] || []).filter((r) => (def.master ? !!r.master : !r.master));
    sendTo(p.id, {
      t: 'craft', npcId: npc.id, prof: def.prof, name: def.name, known: hasProf(p.char, def.prof), level: lv,
      master: !!def.master, mastered, // client can flag a locked master bench (needs the Master's Introduction)
      // CRAFT UI: `result` is ADDITIVE and optional, riding the same shape/degrade contract
      // `swap` and `textTouch` do. It is the one fact the bench window needed and never got:
      // WHAT A RECIPE MAKES. The old payload named a recipe's inputs and never its output, so
      // every row could only preview as a generic button. Flattened on purpose, because the
      // client needs nothing but the base id, the rarity, and which family a random roll comes
      // from. An older client ignores the field and behaves exactly as it does today.
      recipes: recipes.map((r) => ({
        id: r.id, name: recipeName(r, p.char), lv: r.lv, mats: r.mats, acorns: r.acorns || 0, master: !!r.master, // THE TREE CALLING: the pouch's name follows the form
        result: {
          b: r.result.b || null,
          r: r.result.r ?? 0,
          random: r.result.randomWeapon ? 'weapon' : (r.result.randomCharm ? 'charm' : null),
          pouch: !!r.result.pouchUpgrade,
        },
      })),
    });
  } else if (def.kind === 'hollow') {
    // THE HOLLOW: the Summit Hold's keeperless door (plan §5.3). The same window a keeper opens,
    // minus the quest rows a station has no voice for.
    sendTo(p.id, hollowPayload(p, npc));
    hollowOpened(p);
  } else if (def.kind === 'mirror') {
    sendTo(p.id, { t: 'mirror', npcId: npc.id, cost: def.cost });
  } else if (def.kind === 'board') {
    sendBoard(p, npc);
  } else if (def.kind === 'vista') {
    // W12-B (atlas F2): the survey is relative to where this periscope stands, so the
    // Boughmarket's Vista can offer the Drey while the Drey's own neighbours stay implicit.
    sendTo(p.id, { t: 'vista', zones: surveyZones(p.zone, false, p.char.perches), daily: S.daily?.dungeon || '', visited: p.char.visited || [], current: p.zone });
  } else if (def.kind === 'cache') {
    // THE DREY PLAYGROUND: an acorn cache pays the first time each character finds it each day.
    maybeDailyReset(Date.now());
    const today = S.daily.date;
    if (!p.char.caches || typeof p.char.caches !== 'object') p.char.caches = {};
    const key = `${p.zone}:${npc.cacheId || 'cache'}`;
    if (p.char.caches[key] !== today) {
      p.char.caches[key] = today;
      const n = def.acorns || 12;
      p.char.acorns += n;
      markDirty();
      sendInv(p);
      sendTo(p.id, { t: 'toast', msg: `🌰 An acorn cache! +${n} acorns. It fills again tomorrow.` });
    } else {
      sendTo(p.id, { t: 'toast', msg: '🌰 Empty today. It fills again tomorrow.' });
    }
  } else if (def.kind === 'flight') {
    // cozy treehouses: a crown outpost's GLIDE PERCH. Standing at it DISCOVERS it (once, per zone:
    // char.perches, one perch to a zone), then opens the same survey the Vista opens. The difference
    // is in periTravel: from a perch you may leave the unsafe wild, and a trip to a zone whose perch
    // you have found sets you down on it.
    if (!Array.isArray(p.char.perches)) p.char.perches = [];
    if (!p.char.perches.includes(p.zone)) {
      p.char.perches.push(p.zone);
      markDirty();
      sendTo(p.id, { t: 'toast', msg: `🪶 Perch found: ${ZONE_DEFS[p.zone]?.name || 'this place'}. Glide home from here, and back here from any periscope.` });
    }
    sendTo(p.id, { t: 'vista', zones: surveyZones(p.zone, true, p.char.perches), daily: S.daily?.dungeon || '', visited: p.char.visited || [], current: p.zone });
  } else if (def.kind === 'lookout') {
    maybeDailyReset(Date.now());
    const today = S.daily.date;
    const dDef = ZONE_DEFS[S.daily.dungeon];
    let reward = 0;
    let claimed = false;
    if (p.char.lastDaily !== today) {
      p.char.lastDaily = today;
      reward = 25;
      p.char.acorns += reward;
      const now = Date.now();
      p.buffs = p.buffs.filter((b) => b.k !== 'dmg');
      p.buffs.push({ k: 'dmg', until: now + 10 * 60 * 1000 }); // a daily blessing
      claimed = true;
      markDirty();
      sendInv(p);
      sendStats(p);
    }
    sendTo(p.id, { t: 'lookout', dungeon: S.daily.dungeon, dungeonName: dDef.name, reward, claimed });
    // THE TREE CALLING, beat 2 (`drill lookout`): "climb the Lookout Oak to its porch and look out".
    // The Almanac stands on the porch at 9 u and the interact is range- and layer-gated, so reading
    // it here means standing up there. Kept to the Drey, where the calling happens.
    if (p.zone === TREE_CALLING_ZONE) drillProgress(p, 'lookout');
  } else if (def.kind === 'bell') {
    const now = Date.now();
    if (now < (p.bellCdAt || 0)) return; // per-player anti-spam for the toll itself
    p.bellCdAt = now + 8000;
    broadcastZone('drey', { t: 'ev', k: 'bell', by: p.char.name });
    if (now >= (S.bellBuffReadyAt || 0)) {
      // the toll rouses the whole Drey with a rotating buff for 5 min, then rests an hour
      const buff = BELL_BUFFS[Math.floor(Math.random() * BELL_BUFFS.length)];
      S.bellBuff = { k: buff.k, name: buff.name, until: now + BELL_BUFF_MS };
      S.bellBuffReadyAt = now + BELL_BUFF_CD;
      for (const o of S.players.values()) if (applyBellBuff(o)) sendStats(o);
      broadcastZone('drey', { t: 'chat', id: 0, name: '', text: `🔔 ${p.char.name} rings the Founding Bell. The Drey is roused with ${buff.name} (${buff.text}) for 5 minutes!` });
    } else {
      broadcastZone('drey', { t: 'chat', id: 0, name: '', text: `🔔 ${p.char.name} rings the Founding Bell.` });
      sendTo(p.id, { t: 'toast', msg: `The bell's blessing is spent. ${Math.ceil(((S.bellBuffReadyAt || 0) - now) / 60000)} min until it can rouse the town again.` });
    }
  } else if (def.kind === 'relic') {
    let reward = 0;
    if (!p.char.relicSeen) { p.char.relicSeen = true; reward = 40; p.char.acorns += reward; markDirty(); sendInv(p); }
    sendTo(p.id, { t: 'relic', name: def.name, reward });
  } else if (def.kind === 'carve') {
    sendTo(p.id, { t: 'carve', cost: def.cost, carvings: getWorld().carvings.slice(-12) });
  } else if (def.kind === 'shrine') {
    maybeDailyReset(Date.now());
    sendTo(p.id, { t: 'shrine', ...shrinePayload(p) });
  } else if (def.kind === 'beacon') {
    // P13-2 WP-3H — THE ANSWERING BEACON. Its whole state is one flag the game already keeps:
    // `char.summited`, latched by the Sunthrone's arrival ritual. Lit, it is a persistent,
    // visible payoff for the crown chain's climax standing in a town every climber walks
    // through; cold, it is Old Mast's line about who it is meant to answer — which turns the
    // beacon into a piece of signage for the climb rather than a locked box.
    //
    // Sent as a plain toast, deliberately: no new wire shape, no new UI panel, and therefore no
    // PROTO pressure of its own (a stale client renders a toast it already knows how to render).
    //
    // THE ENDLESS CLIMB: one clause added to the LIT line (plan §2.2, §3.2), so the Hold keeps its
    // job as the climb's signage at no cost. It points UP without naming a mechanic, and it is the
    // only place in the finite game that hints the sky exists. Deliberately on the lit branch only:
    // the cold line is Old Mast telling you what the beacon is FOR, and a player who has not summited
    // should not be told there is something past the summit.
    sendTo(p.id, { t: 'toast', msg: p.char.summited
      ? '🔥 The Answering Beacon burns for you. The Sunthrone answered, and this fire has not gone out since. They say the light kept going up.'
      : '🪵 The beacon is cold. Old Mast: “It answers the one on the Sunthrone. Light that one and this one lights itself, and every squirrel in the Hold will know somebody made it.”' });
  } else if (def.kind === 'nameswall') {
    // P13-2 WP-3I — THE NAMES WALL: the lore anchor, carved into a buttress root. It reads as a
    // wall of carved names because that is what a hold at the foot of something enormous would
    // put there. The names themselves land in WP-6 (Phase 4, the naming); until then this says
    // what it is and points UP, which is the Hold's only job.
    sendTo(p.id, { t: 'toast', msg: '🪵 Names are cut deep into the root: hundreds of them, the oldest worn to grooves. Every squirrel who ever started the climb from this hold, and the tree still growing over all of them.' });
  }
}

// ---- Sqwarriors (#43): the Mercenary Captain hire dialog ----
function sendMercDialog(p, npc, def) {
  const party = getParty(p);
  const size = party ? partyMembers(p).length : 1;
  sendTo(p.id, {
    t: 'merc', npcId: npc.id, name: def.name, title: def.title || 'Mercenary Captain', idle: greeting(p, npc),
    tiers: mercTierList(),
    hired: !!companionOf(p),        // already have one → offer Dismiss instead of Hire
    partyBlocked: size > 2,         // party too big — hiring is gated to solo/duo
    acorns: p.char.acorns,
  });
}

export function handleHire(p, tierId) {
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return;
  // must be at the Captain (proximity-gated, like every other NPC interaction)
  const npc = zone.npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  if (!npc || Math.hypot(npc.x - p.x, npc.z - p.z) > 4 || !sameLayer(p.elev, npc.elev)) return;
  const res = hireCompanion(p, String(tierId));
  if (!res.ok) { sendTo(p.id, { t: 'toast', msg: res.msg }); return; }
  markDirty(); // acorns were spent
  sendInv(p); // refresh the acorn count + hotbar
  sendMercDialog(p, npc, npc.def); // re-render the panel (now showing Dismiss)
}

export function handleDismiss(p) {
  if (dismissCompanion(p, '🫡 Your sqwarrior heads back to the Captain.')) {
    const zone = S.zones.get(p.zone);
    const npc = zone?.npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
    if (npc) sendMercDialog(p, npc, npc.def);
  }
}

// ---- The Acorn Shrine: a communal acorn-sink toward a daily world goal ----
const SHRINE_GOAL = 250;          // acorns to fill the shrine each day
const SHRINE_BLESS_MS = 20 * 60 * 1000; // town blessing window on completion

// Founding Bell: ringing it (off a 1-hour town cooldown) rouses the Drey with a
// rotating world buff for 5 minutes — everyone in the Drey now AND anyone who arrives
// during the window. Effects reuse the working buff hooks (dmg / regen).
const BELL_BUFFS = [
  { k: 'dmg', name: 'the Warsong', text: '+10% damage' },
  { k: 'regen', name: 'the Evensong', text: 'gentle healing' },
];
const BELL_BUFF_MS = 5 * 60 * 1000;   // buff lasts 5 minutes
const BELL_BUFF_CD = 60 * 60 * 1000;  // bell can bless the town once an hour

export function applyBellBuff(p) {
  const bb = S.bellBuff;
  if (!bb || p.zone !== 'drey' || Date.now() >= bb.until) return false;
  p.buffs = (p.buffs || []).filter((b) => b.k !== bb.k);
  p.buffs.push({ k: bb.k, until: bb.until });
  return true;
}

function shrinePayload(p) {
  const sh = getWorld().shrine || { goal: SHRINE_GOAL, progress: 0, donors: {} };
  const top = Object.entries(sh.donors || {})
    .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, amt]) => ({ name, amt }));
  return {
    goal: sh.goal, progress: sh.progress, top,
    yours: (sh.donors || {})[p.char.name] || 0,
    blessMs: Math.max(0, (S.shrineBlessUntil || 0) - Date.now()),
  };
}

export function handleShrineDonate(p, amt) {
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return;
  const station = zone.npcs.find((n) => n.def?.kind === 'shrine');
  if (!station || Math.hypot(station.x - p.x, station.z - p.z) > 4 || !sameLayer(p.elev, station.elev)) return;
  maybeDailyReset(Date.now());
  const give = Math.min(Math.max(0, Math.floor(amt) || 0), p.char.acorns);
  if (give <= 0) { sendTo(p.id, { t: 'toast', msg: 'No acorns to offer.' }); return; }
  p.char.acorns -= give;
  markDirty();
  const sh = getWorld().shrine;
  const wasBelow = sh.progress < sh.goal;
  sh.progress += give;
  sh.donors[p.char.name] = (sh.donors[p.char.name] || 0) + give;
  markWorldDirty();
  sendInv(p);
  broadcastZone('drey', { t: 'ev', k: 'shrine', progress: sh.progress, goal: sh.goal });
  if (wasBelow && sh.progress >= sh.goal) {
    // The goal is met: bless every online squirrel and ring it out to the world.
    S.shrineBlessUntil = Date.now() + SHRINE_BLESS_MS;
    for (const o of S.players.values()) {
      o.buffs = (o.buffs || []).filter((b) => b.k !== 'dmg');
      o.buffs.push({ k: 'dmg', until: S.shrineBlessUntil });
      sendStats(o);
    }
    const top = Object.entries(sh.donors).sort((a, b) => b[1] - a[1])[0];
    broadcastAll({ t: 'chat', id: 0, name: '', text: `✨ The Acorn Shrine overflows. The Drey is blessed! Most generous: ${top ? top[0] : 'the sqwirls'}.` });
    broadcastAll({ t: 'ev', k: 'shrineBloom' });
  }
  sendTo(p.id, { t: 'shrine', ...shrinePayload(p) });
}

// Carve a short message into the Great Oak (spend acorns, moderated, capped list).
export function handleCarveDo(p, raw) {
  // GUEST PLAY: the one authoring surface a guest does not get. Carvings are the closest thing
  // this world has to a public noticeboard — addCarving() writes a 24-slot ring into drey.json and
  // every squirrel who visits the Oak reads it, permanently, signed with a name that will not
  // exist in ten minutes. Zero accountability plus durable world-visible text is precisely the
  // combination guest play exists to keep out; everything else a guest does (fighting, questing,
  // talking) is scoped to their own session or to a channel that already has a filter and a mute.
  if (p.guest) { sendTo(p.id, { t: 'toast', msg: '🍃 Guests can’t carve the Oak. A mark here outlives the session.' }); return; }
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return;
  const station = zone.npcs.find((n) => n.def?.kind === 'carve');
  if (!station || Math.hypot(station.x - p.x, station.z - p.z) > 4 || !sameLayer(p.elev, station.elev)) return;
  const cost = station.def.cost || 5;
  const text = String(raw).replace(/\s+/g, ' ').trim().slice(0, 40);
  if (text.length < 2) { sendTo(p.id, { t: 'toast', msg: 'Your carving needs a few more letters.' }); return; }
  if (!checkName(text).ok) { sendTo(p.id, { t: 'toast', msg: 'Keep it friendly. That carving was rejected.' }); return; }
  if (p.char.acorns < cost) { sendTo(p.id, { t: 'toast', msg: `Carving costs ${cost} acorns.` }); return; }
  p.char.acorns -= cost;
  markDirty();
  const carving = { by: p.char.name, text, at: Date.now() };
  addCarving(carving.by, carving.text);
  sendInv(p);
  broadcastZone('drey', { t: 'ev', k: 'carve', carving });
  sendTo(p.id, { t: 'toast', msg: '🪵 Your mark is carved into the Oak.' });
}

// The dungeons & wilds surveyed from the Vista, with a one-line rumour each. This used to
// be a hand-maintained 5-id list ('meadow','cellar','warren','roots','canopy') that silently
// stopped growing when the Act II / Elderwood / Stonebough content shipped — every zone added
// since was invisible to the periscope even though periTravel (below) already validates
// dynamically against ZONE_DEFS + visited. Fixed by deriving the list from ZONE_DEFS itself,
// so a new zone only needs a ZONE_RUMORS line (test/zones.js's periscope coverage check catches
// a missing one) to show up here — no second hardcoded list to forget.
//
// Exclusions:
//  - PERISCOPE_HUB_IDS (drey/oakheart/roost): the safe hub complex. The original rationale was
//    "you're already standing there (or a few steps from its door) whenever you'd open the
//    periscope" — TRUE while the only Vista sat on the Drey's own perch, and FALSE ever since
//    the Boughmarket shipped one of its own twenty zones up the Elderwood (zone-atlas F2: a
//    master at the Boughmarket Vista could not fast-travel to the Drey, Oakheart or the Roost —
//    the three zones holding Old Burr, the bank, the shrine, the bell and every main-line
//    turn-in — so the only way home was a Drey Return Scroll or the whole descent on foot).
//    W12-B makes the exclusion RELATIVE rather than absolute: a hub is hidden only when you are
//    standing IN it, or in a zone that shares a door with it (ZONE_EDGES) — which is exactly the
//    "already a few steps away" case the rationale was always about. From anywhere else the hubs
//    are ordinary surveyable destinations. periTravel's own gates (visited / safe / canLeaveZone)
//    are unchanged; this only decides what the browser LISTS.
//  - firsthollow: the new-player tutorial nook (level [1,1], a 10-tile no-aggro bubble, only
//    reachable from drey). Once a player has graduated out of it there's nothing to fast-travel
//    back FOR, and surfacing a tutorial pen next to the Elderwood summit in a "periscope across
//    the realm" reads as clutter, not content. Judgment call, not implicit-hub — called out
//    explicitly here.
//  - depths:<n>#<s> landings: not ZONE_DEFS entries at all (they're instanced, parsed via
//    parseDepthsId, never statically keyed), so Object.keys(ZONE_DEFS) can't produce one — the
//    parseDepthsId guard below is a defensive belt-and-suspenders in case that ever changes
//    (HZ-C: shards are never periscope targets).
const ZONE_RUMORS = {
  meadow: 'Toads the size of stumps bask in the long grass, and north through the hedge there is a clearing where nothing hunts at all.',
  // ZONE REORDER D1: the old line ("good for trading whispers, if not treasure") talked the zone
  // DOWN — a rumor that apologises for the place it advertises, and the clearest symptom of a
  // zone with no stated job. The second clause is the ONLY place the respawn hint
  // (ZONE_DEFS.meadow.respawn / .bramblewood.respawn) is ever surfaced to a player, so it is
  // load-bearing, not flavor: without it the sanctuary's one mechanic is undiscoverable.
  glade: 'Sunlight, koi, and not one thing that bites. Young paws who find the glade tend to wake there when the meadow gets the better of them.',
  bramblewood: 'Thorns twist tighter the deeper you go, and the only road down to the cellar runs past the warden.',
  cellar: 'Rats have taken the old root-cellar under the brambles. Their king grows fat.',
  warren: 'Webs choke the tunnels; the broodmother waits in the dark.',
  roots: 'Something glitters in the hollowed roots, and the magpie guards it.',
  canopy: 'Wind and wings far above: the moon-owl rules the high boughs, and past her perch the branches give out onto the Deep.',
  hollowdeep: 'The old warren deepens into something colder. Gnarl has been waiting a long time down there.',
  rotheart: "The roots here don't just hollow, they rot. Something wears the shape of a heart, and it isn't beating right.",
  sunlessroot: 'No sun reaches this far down. Heartrot keeps watch where the roots give out to true dark.',
  elderwood1: "The climb begins at the Roothold, where the Coilmother's coils fill every hollow going up.",
  elderwood2: "Deep in the Underbough's amber light, Sable moves without a sound.",
  elderwood3: "The Spiral winds up into thin air. The Waxen Queen's hive hums somewhere in the turning.",
  elderwood4: 'Storms scour Crownreach bare. Thornbeak nests where the wind never stops.',
  elderwood5: 'The Sunthrone crowns the whole climb, and Skyreaver still rules the sky above it.',
  stonebough: 'A stone causeway branches off the crown climb, cold wind funneling down from higher still.',
  scarp: "Something long and patient stalks the Scarp's ledges. Climbers call it the longshadow, and never for long.",
  // STORMCROWN IS HE EVERYWHERE ELSE: spur4 ("While he sits that nest", "take the crown off him"),
  // enemies.js ("His death grants the Stormfeather charm"), and the fall line that names him the
  // Mountainlord of the Stonebough Spur. This rumour was the one table that said "her", and the
  // periscope is where a player meets the Aerie first, so it was also the earliest thing they read.
  aerie: "Stormcrown's nest crowns the Aerie. The air itself seems to bend around his wings.",
  // ACT IV, THE SHADE. The periscope's line for each of the three, and test/zones.js's coverage
  // sweep is what requires all three to exist. No em dashes: test/noemdash.mjs walks this table.
  shadegate: 'West off the Crossing the bough runs out and the sun stops. Flintmaw keeps the gate, and keeps it well.',
  coldmarrow: 'There is no sky inside the Cold Marrow. The mountain grew something in its own bones, and it is still growing.',
  watchthrone: "The Watcher's Throne stands under a sky with no stars in it. Whatever has been watching the climb sits there, and it has a name: Graveclaw.",
  // TOWN TWO: the Boughmarket is safe, so this rumor is a welcome, not a warning. P13-2 WP-2E
  // rewrote it because the old line ("High in the Elderwood boughs…") described a side room
  // hanging off the Roothold — a place you might hear about and never visit. It is a stop on
  // the road now, and the rumor's job is to name the DOOR: the way out of the Sunless Root.
  boughmarket: 'Climb out of the Sunless Root and the dark opens onto lantern-light and stalls. The masters keep their market where no sun reaches.',
  // TOWN THREE (P13-2 WP-3E). Safe, so a welcome and not a warning — but the Hold's only service
  // is a VIEW, so the rumor sells that and nothing else. Deliberately names no shop and no bench:
  // a line advertising an outfitter would make the Hold sound like a smaller Boughmarket, which
  // is exactly what it must not be.
  summithold: 'Past the market the Rootway climbs to a hold built between six roots, each of them broader than the Great Oak. Stand on its high root and look up, and you will finally see what you have been climbing.',
  // W12-B (atlas F2): the hub complex became surveyable from anywhere that isn't next door, so it
  // needs real lines of its own — these read as "home", not as a warning.
  drey: 'The Great Drey: the bell, the shrine, and the smell of the market. Home, whatever else changes.',
  oakheart: 'Inside the Great Oak, Old Burr keeps the chapter book and the First Acorn rests above the stair.',
  roost: 'The Lookout Oak keeps a quiet balcony where the whole realm fits inside a telescope.',
};
const PERISCOPE_HUB_IDS = new Set(['drey', 'oakheart', 'roost']); // the safe hub complex
const PERISCOPE_EXCLUDED_IDS = new Set(['firsthollow']); // excluded from EVERYWHERE (see above)

// A hub is "implicit" only from where you stand: the zone itself, or one door away.
function hubHiddenFrom(id, fromZoneId) {
  if (!PERISCOPE_HUB_IDS.has(id)) return false;
  if (!fromZoneId) return false;              // no vantage point given → hide nothing
  if (id === fromZoneId) return true;         // you are standing in it
  return (ZONE_EDGES[fromZoneId] || []).includes(id); // it shares a door with where you stand
}

function surveyZones(fromZoneId, allHubs = false, perches = []) {
  const found = new Set(Array.isArray(perches) ? perches : []);
  return Object.keys(ZONE_DEFS)
    .filter((id) => id !== fromZoneId && !PERISCOPE_EXCLUDED_IDS.has(id) && (allHubs || !hubHiddenFrom(id, fromZoneId)) && !parseDepthsId(id))
    .map((id) => {
      const def = ZONE_DEFS[id];
      const camp = found.has(id) && S.zones.get(id)?.npcs.some((n) => n.def?.kind === 'flight') ? (S.zones.get(id).dungeon?.pois?.outposts?.[0]?.name || 'the perch') : null;
      if (camp) return { id, name: `🪶 ${camp}, ${def.name}`, lvl: def.level, perch: true, rumor: `Your perch at ${camp}: you glide in and land on its deck.` };
      // Fallback keeps a future zone that ships without a ZONE_RUMORS line from rendering
      // "undefined" in the client's caption (title.js showPeriZone) instead of failing loudly —
      // test/zones.js still asserts every surveyed id HAS a real entry, so this is a safety net,
      // not a substitute for writing the line.
      return { id, name: def.name, lvl: def.level, rumor: ZONE_RUMORS[id] || "No word yet from the scouts." };
    })
    .sort((a, b) => (!!b.perch - !!a.perch) || (a.lvl?.[0] ?? 0) - (b.lvl?.[0] ?? 0)); // found perches first, then level band ascending
}

// The traveling merchant's special wares — gear & rare consumables you can't buy
// from the regular vendors. Five are offered each merchant-day, rolled by date.
const MERCHANT_POOL = [
  { b: 'twigBow', r: 0 }, { b: 'pineconeLobber', r: 0 }, { b: 'pineconeFlail', r: 0 }, { b: 'oakCrusher', r: 0 },
  { b: 'nutshellHelm', r: 0 }, { b: 'nutshellPlate', r: 0 }, { b: 'mossHood', r: 0 },
  { b: 'berryCharm', r: 0 }, { b: 'wandererCharm', r: 0 }, { b: 'heartOfOak', r: 0 },
  { b: 'emberBerry', q: 1 }, { b: 'moonBerry', q: 1 }, { b: 'moonbloomTonic', q: 1 }, { b: 'honeycomb', q: 1 },
];
function rollMerchant(dayNum) {
  const rand = mulberry32((dayNum * 2654435761) >>> 0);
  const pool = MERCHANT_POOL.slice();
  for (let i = pool.length - 1; i > 0; i--) { // seeded Fisher–Yates
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 5);
}

// Daily reset: rolls the "dungeon of the day", the shrine goal, and the traveling
// merchant over at UTC midnight. One server, one clock — note for future regions.
const DUNGEON_DAYS = ['meadow', 'cellar', 'warren', 'roots', 'canopy'];
export function maybeDailyReset(now) {
  const today = new Date(now).toISOString().slice(0, 10);
  const world = getWorld();
  if (!world.shrine || world.shrine.date !== today) {
    world.shrine = { date: today, goal: SHRINE_GOAL, progress: 0, donors: {} };
    markWorldDirty();
  }
  if (S.daily && S.daily.date === today) return;
  // P7-7: the day is rolling over (or it's first boot). If a day was open, flush its telemetry as
  // one JSON line for the closing day, then reset the counters. Best-effort — never blocks a reset.
  if (S.daily) {
    const rollup = { date: S.daily.date, worldId: WORLD_ID, ...S.metrics, players: S.players.size };
    appendMetrics(rollup);
    // Funnel readout: echo the rollup to stdout so every daily line is greppable in the platform
    // log (`railway logs` → "[metrics]") for as long as retention holds — cheap redundancy for a
    // best-effort file on a volume with no offsite copy of its own. Guarded like appendMetrics.
    try { console.log(`[metrics] ${JSON.stringify(rollup)}`); } catch { /* telemetry is never load-bearing */ }
    S.metrics.logins = 0; S.metrics.newChars = 0; S.metrics.maxLevelSeen = 0; S.metrics.deepestSeen = 0; S.metrics.highestSeen = 0;
    S.metrics.glides = 0; S.metrics.glideMsTotal = 0; S.metrics.glideMsMax = 0; // WP-3C: glide airtime resets with the day
    resetFunnelCounters(S.metrics); // ONBOARDING P1 §9: the five funnel counters zero with the day, same as every counter above
    // Stage 0: the high-water mark resets WITH the day — it is a per-day peak, not an all-time
    // one. Seeded from the CURRENT population rather than 0, because the players standing in the
    // world at the stroke of rollover are already the new day's peak-so-far; zeroing would make
    // the new day under-report until the next join, and on a quiet world that could be hours.
    S.metrics.peakPlayers = S.players.size;

  }
  dailyBackup(now); // O1: snapshot characters.json once per day (persistent volume only)
  const dayNum = Math.floor(now / 86400000);
  S.daily = {
    date: today,
    dungeon: DUNGEON_DAYS[dayNum % DUNGEON_DAYS.length],
    merchantHere: dayNum % 2 === 0, // the merchant passes through every other day
    merchant: rollMerchant(dayNum),
  };
}

// THE TURN-IN KEEPS THE CONVERSATION GOING (fix/small-batch-0927, fix 2). The dispatcher's
// {t:'qturnin'} lands here rather than on quests.js turnInQuest directly. A Turn in (or Deliver)
// button lives in an NPC's window, and the client closes that window on the click, so when the same
// NPC's next quest was waiting (the tutorial's Look Around -> Bonk the Mice at Burrnip, a chain's
// next beat, the next chapter at its giver) the player was left with a "Take the job" card and no
// Accept until they pressed F again. So after a turn-in that SUCCEEDED, if the NPC whose window it
// was (`where` is that window's key) is still in interact range, on the player's layer, and now
// offers a quest the player can take, the server sends that NPC's window again, composed by
// handleInteract exactly as an F press would compose it. Nothing new on the wire: the same dialog,
// shop or bank frame, in answer to the player's own click. A refused turn-in, a board turn-in
// (`where` 'board' names no NPC), an NPC out of range, and an NPC with nothing (or only a locked
// offer) to hand over next all leave the window closed, as it always was.
export function handleTurnIn(p, id, where) {
  const ch = questDef(id);   // read before the turn-in: it is the row being closed
  if (!turnInQuest(p, id, where)) return false;
  const zone = S.zones.get(p.zone);
  if (!zone || p.dead) return true;
  const npc = zone.npcs.find((n) => n.kind === 'npc' && n.key === where);
  if (!npc || !npc.def || !['quest', 'shop', 'bank'].includes(npc.def.kind)) return true;
  if (Math.hypot(npc.x - p.x, npc.z - p.z) > 4 || !sameLayer(p.elev, npc.elev)) return true;
  if (npc.key === 'merchant' && !S.daily?.merchantHere) return true;
  // A CHAPTER ALWAYS GETS ITS ANSWER: the window opens again with the giver's closing line on it, whether or not they have
  // another job. `closed` is optional and additive, so a client that predates it shows the line and no ribbon.
  if (ch?.chapter && npc.def.kind === 'quest') {
    handleInteract(p, npc.id, { idle: closingFor(ch.id) || greeting(p, npc), closed: { chapter: ch.chapter, name: ch.name } });
    return true;
  }
  const next = questWindow(p, npc).offer;
  if (next && !next.locked) handleInteract(p, npc.id);
  return true;
}

export function handleBuy(p, npcId, idx) {
  const zone = S.zones.get(p.zone);
  const npc = zone?.npcs.find((n) => n.id === npcId);
  if (!npc || npc.def.kind !== 'shop' || Math.hypot(npc.x - p.x, npc.z - p.z) > 5 || !sameLayer(p.elev, npc.elev)) return;
  if (npc.key === 'merchant' && !S.daily?.merchantHere) return; // moved on for the day
  const rawStock = npc.key === 'merchant' ? (S.daily?.merchant || []) : npc.def.stock;
  const entry = rawStock[idx];
  if (!entry) return;
  const item = { ...entry, s: (Math.random() * 0xffffffff) >>> 0 };
  const price = Math.max(1, Math.round(itemPrice({ ...entry, s: 1 }) * 1.2));
  if (p.char.acorns < price) {
    sendTo(p.id, { t: 'toast', msg: 'Not enough acorns.' });
    return;
  }
  if (!addItem(p.char, item)) {
    sendTo(p.id, { t: 'toast', msg: 'Your pack is full!' });
    return;
  }
  p.char.acorns -= price;
  markDirty();
  sendStats(p);
  sendInv(p);
}

function nearAnyShop(p) {
  const zone = S.zones.get(p.zone);
  return zone?.npcs.some((n) => n.def.kind === 'shop' && Math.hypot(n.x - p.x, n.z - p.z) < 5 && sameLayer(p.elev, n.elev));
}

// Sell ONE slot (no side-effects beyond inv/acorns/buyback) — shared by single +
// multi sell. Returns the acorns gained, or 0 if it couldn't be sold.
function sellSlot(p, i) {
  const item = p.char.inv[i];
  if (!item || item.b === 'parcel') return 0;
  const value = Math.max(1, Math.round(itemPrice(item) * 0.25));
  p.char.inv[i] = null;
  p.char.acorns += value;
  // remember it for buy-back (at the price you sold it for); keep the last 16
  p.buyback.unshift({ item, price: value });
  if (p.buyback.length > 16) p.buyback.length = 16;
  return value;
}

export function sendBuyback(p) {
  sendTo(p.id, { t: 'buyback', list: p.buyback.map((b) => ({ item: b.item, price: b.price })) });
}

function sellOne(p, i) {
  const item = p.char.inv[i];
  if (!item || item.b === 'parcel') return 0;
  if ((item.q || 1) <= 1) return sellSlot(p, i);
  const unit = { ...item, q: 1 };
  const value = Math.max(1, Math.round(itemPrice(unit) * 0.25));
  item.q -= 1;
  p.char.acorns += value;
  p.buyback.unshift({ item: unit, price: value });
  if (p.buyback.length > 16) p.buyback.length = 16;
  return value;
}

export function handleSell(p, i, one = false) {
  i = invSlot(i, p.char.inv.length); // C8 (CHEEKS: bound by this pack's size)
  if (tradeBusy(p)) return;
  if (!p.char.inv[i]) return;
  if (!nearAnyShop(p)) return;
  if (p.char.inv[i].b === 'parcel') { sendTo(p.id, { t: 'toast', msg: "You probably shouldn't sell that." }); return; }
  const value = one ? sellOne(p, i) : sellSlot(p, i);
  markDirty(); sendStats(p); sendInv(p); sendBuyback(p);
  // COUNT NOUNS, server side. public/js/plural.js is the client's one rule for this and cannot
  // be imported here (it is a browser leaf under public/), so the same rule is written out on the
  // one server toast that carries a count of a plain -s noun: a berry sold for a single acorn read
  // "Sold for 1 acorns.", and the tutorial's LAST beat is exactly that sale.
  sendTo(p.id, { t: 'toast', msg: `Sold for ${value} ${value === 1 ? 'acorn' : 'acorns'}.` });
  // TUTORIAL ONBOARDING §2.10 — BEAT 10 (`drill sell`), the last beat of the chain and the one
  // whose reward latches `tutorialDone` and unbolts the nook's door. Fired past every gate above:
  // a live trade window, an empty slot, the parcel refusal, and — the one that matters — the
  // server's own nearAnyShop proximity check. The price and the pack are the server's; there is
  // nothing here a client can assert.
  drillProgress(p, 'sell');
}

// Multi-sell: a list of slot indices (selling nulls slots, so indices stay valid).
export function handleSellMany(p, indices) {
  if (tradeBusy(p) || !Array.isArray(indices) || !nearAnyShop(p)) return;
  let total = 0, n = 0;
  for (const i of indices) { const v = sellSlot(p, i); if (v) { total += v; n++; } }
  if (!n) return;
  markDirty(); sendStats(p); sendInv(p); sendBuyback(p);
  sendTo(p.id, { t: 'toast', msg: `Sold ${n} item${n > 1 ? 's' : ''} for ${total} acorns.` });
  drillProgress(p, 'sell'); // TUTORIAL ONBOARDING §2.10 — beat 10; a multi-sell is one lesson, not n
}

// Buy back a previously-sold item (at the price you got for it).
export function handleBuyback(p, idx) {
  if (tradeBusy(p) || !nearAnyShop(p)) return;
  const entry = p.buyback[idx];
  if (!entry) return;
  if (p.char.acorns < entry.price) { sendTo(p.id, { t: 'toast', msg: 'Not enough acorns.' }); return; }
  if (!addItem(p.char, entry.item)) { sendTo(p.id, { t: 'toast', msg: 'Your pack is full!' }); return; }
  p.char.acorns -= entry.price;
  p.buyback.splice(idx, 1);
  markDirty(); sendStats(p); sendInv(p); sendBuyback(p);
  sendTo(p.id, { t: 'toast', msg: 'Bought back.' });
}

// LARDER: sell reagents straight from the material ledger near a vendor (materials no longer occupy
// bag slots, so the old slot-based handleSell can't reach them). Quantity is clamped to what's held.
export function handleSellLarder(p, baseId, qty) {
  if (tradeBusy(p)) return;
  if (!isLarderMaterial(baseId)) return;
  if (!nearAnyShop(p)) return;
  const have = (p.char.larder && p.char.larder[baseId]) || 0;
  if (have <= 0) return;
  const n = Math.max(1, Math.min(have, Math.floor(Number(qty) || 0)));
  const value = Math.max(1, Math.round(itemPrice({ b: baseId, q: 1 }) * 0.25)) * n;
  const left = have - n;
  if (left <= 0) delete p.char.larder[baseId]; else p.char.larder[baseId] = left;
  p.char.acorns += value;
  markDirty(); sendStats(p); sendInv(p);
  sendTo(p.id, { t: 'toast', msg: `Sold ${n}× ${BASES[baseId].name} for ${value} acorns.` });
}

const HOLLOW_REACH = 5; // plan §5.3: proximity stays 5 u, same layer (unchanged from the stash)
const isHollowDoor = (n) => n?.def?.kind === 'bank' || n?.def?.kind === 'hollow';

// The nearest Hollow door within reach, on the player's own layer, or null. Nearest, so a reply can
// name the keeper you are actually talking to (the old reply named nobody, and Filbert's window
// turned into "NIBBLES" after one click: plan §1.4 step 5).
export function hollowDoorNear(p) {
  const zone = S.zones.get(p.zone);
  let best = null;
  let bestD = HOLLOW_REACH;
  for (const n of zone?.npcs || []) {
    if (!isHollowDoor(n) || !sameLayer(p.elev, n.elev)) continue;
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (d < bestD) { best = n; bestD = d; }
  }
  return best;
}

// The `bank` frame. Every reply carries the header fields (who, and their line), so the window can
// never forget whose door it is. Additive over the old frame: `hollowSlots` (the derived capacity),
// `back` (the back shelf, withdraw only; empty until caching lands), `door:1` for a keeperless door,
// `treeForm:1` once the tree calling has happened ("Empty your cheeks" reads "Unpack").
function hollowPayload(p, door) {
  const char = p.char;
  if (growHollow(char)) markDirty(); // (the load path re-derives it too; this just keeps the save honest)
  const out = {
    t: 'bank', npcId: door.id, key: door.key, name: door.def.name, idle: greeting(p, door),
    stash: char.stash, hollowSlots: hollowSlots(char), back: char.hollowBack || [],
  };
  if (door.kind === 'station') out.door = 1;
  if (Array.isArray(char.unlocks) && char.unlocks.includes(TREEFORM_UNLOCK)) out.treeForm = 1;
  return out;
}

// {t:'stash', a, i, one?, idx?}. Actions:
//   dep  i      a PACK slot into the Hollow (whole stack: a plain click; `one:1` moves a single
//               unit: shift-click or a long-press)
//   wd   i      a HOLLOW slot into the pack (same)
//   many idx[]  "Empty your cheeks" / "Unpack": the listed pack slots, whole stacks, one message
//               (parcels and whatever is on the hotbar are skipped: server/hollow.js depositMany)
//   back i      one entry off the back shelf into the pack (withdraw only)
// Stacks merge both ways. The reply is the window's redraw, flagged `upd:1` so a client that is not
// showing the Hollow (the pack panel's own Deposit button) updates without being thrown out of the
// pack (plan §1.4 step 4, the old ping-pong).
export function handleStash(p, action, i, opts = {}) {
  if (tradeBusy(p)) return;
  const door = hollowDoorNear(p);
  if (!door) return;
  const char = p.char;
  growHollow(char);
  const one = opts.one === true;
  if (action === 'dep') {
    // C8/CHEEKS + THE HOLLOW (plan §5.5): each index is bounded by the array it indexes. This used
    // to bound both directions by the pack ("stash ≤ 20 < bagSlots"), which a 30-slot Hollow beside
    // a 20-slot pack breaks: slots 20 to 29 would have been unreachable.
    const k = invSlot(i, char.inv.length);
    if (k < 0 || !char.inv[k]) return;
    if (!moveInto(char.inv, k, char.stash, { one })) { sendTo(p.id, { t: 'toast', msg: 'Your Hollow is full.' }); return; }
  } else if (action === 'wd') {
    const k = invSlot(i, char.stash.length);
    if (k < 0 || !char.stash[k]) return;
    if (!moveInto(char.stash, k, char.inv, { one })) { sendTo(p.id, { t: 'toast', msg: 'Your pack is full.' }); return; }
  } else if (action === 'many') {
    const { moved, stayed } = depositMany(char, opts.idx);
    if (!moved) {
      sendTo(p.id, { t: 'toast', msg: stayed ? 'Your Hollow is full.' : 'Nothing to tuck away.' });
      return;
    }
    const things = (n) => `${n} thing${n === 1 ? '' : 's'}`;
    sendTo(p.id, { t: 'toast', msg: stayed
      ? `Tucked ${things(moved)} into your Hollow. It is full, so ${things(stayed)} stayed in your pack.`
      : `Tucked ${things(moved)} into your Hollow.` });
  } else if (action === 'back') {
    if (!takeFromBack(char, i)) {
      if (Array.isArray(char.hollowBack) && char.hollowBack.length && !char.inv.includes(null)) sendTo(p.id, { t: 'toast', msg: 'Your pack is full.' });
      return;
    }
  } else {
    return;
  }
  markDirty();
  sendInv(p);
  sendTo(p.id, { ...hollowPayload(p, door), upd: 1 });
  // THE TREE CALLING, beat 1 (`drill hollow`): "Go empty yours at Nibbles". Any deposit that
  // actually moved something (a click, "Empty your cheeks", the pack's Deposit button) at any
  // Hollow door. Withdrawing is not the lesson.
  if (action === 'dep' || action === 'many') drillProgress(p, 'hollow');
  if (action === 'dep' || action === 'many') drillProgress(p, 'stash');
}

// THE TREE CALLING, beat 1's other half: opening the Hollow with nothing in your pack already IS
// "empty cheeks", so a squirrel who arrives having emptied them is not made to fetch something to
// deposit. Called after the window is sent, at both kinds of door (a keeper, the keeperless one).
function hollowOpened(p) {
  if (!p.char.inv.some(Boolean)) drillProgress(p, 'hollow');
}

export function handleDropItem(p, i) {
  i = invSlot(i, p.char.inv.length); // C8 (CHEEKS: bound by this pack's size)
  if (tradeBusy(p)) return;
  const item = p.char.inv[i];
  if (!item) return;
  const zone = S.zones.get(p.zone);
  if (!zone) return;
  p.char.inv[i] = null;
  markDirty();
  // Drop a step to the player's side (lands beside them, not underfoot) and
  // guard it briefly so auto-pickup can't instantly suck it back in.
  const lx = p.x + Math.cos(p.rot) * 1.6;
  const lz = p.z - Math.sin(p.rot) * 1.6;
  const loot = dropLoot(zone, item, lx, lz, 0, p.elev); // drops land on the dropper's layer
  if (loot) { loot.dropGuard = p.id; loot.dropGuardUntil = Date.now() + 3000; }
  sendInv(p);
}

export function handleSetLook(p, look) {
  const zone = S.zones.get(p.zone);
  const mirror = zone?.npcs.find((n) => n.def.kind === 'mirror');
  if (!mirror || Math.hypot(mirror.x - p.x, mirror.z - p.z) > 5 || !sameLayer(p.elev, mirror.elev)) return;
  if (p.char.acorns < mirror.def.cost) {
    sendTo(p.id, { t: 'toast', msg: `Preening costs ${mirror.def.cost} acorns.` });
    return;
  }
  p.char.acorns -= mirror.def.cost;
  p.char.look = sanitizeLook(look);
  // THE TREE CALLING: `form` is derived, never chosen. sanitizeLook just dropped whatever arrived,
  // and this puts back the server's answer, so the mirror can restyle everything except whether you
  // are a tree squirrel. It goes back FIRST: the cheeks below are derived from the form.
  deriveLookForm(p.char);
  // CHEEK CARGO: `cheeks` is DERIVED, never chosen. The customizer no longer offers the slider, but
  // sanitizeLook still has to accept the field (it's a persisted look value), so a hand-rolled
  // client could otherwise post any cheeks it liked through the mirror and pick its own "I'm
  // hauling a full pack" tell. Overwrite whatever arrived with the server's own answer — the same
  // value refreshCheekCargo would compute — so the mirror can restyle everything EXCEPT this.
  p.char.look.cheeks = cheekTargetFor(p.char);
  markDirty();
  sendStats(p);
  broadcastZone(p.zone, { t: 'ev', k: 'look', id: p.id, look: p.char.look });
  sendTo(p.id, { t: 'toast', msg: 'Looking sharp!' });
}

// CHEEK CARGO — the per-character opt-out (⚙ Settings). WoW's "show helm" model: it governs whether
// YOUR OWN cheeks carry cargo for everyone else, not what you see on other players. OFF parks them
// at CHEEK_RESTING and no inventory change ever moves them again; ON re-derives immediately.
//
// DOS-1/3/4 class: one message here can make EVERY client in the zone rebuild a merged actor mesh,
// so it gets the same per-player cooldown stamp as the other amplifying handlers. The honest client
// flips a checkbox; only a hostile one arrives at 50/s, and it's dropped silently (no feedback
// needed, and the honest client never sees it).
const CHEEK_TOGGLE_COOLDOWN_MS = Number(process.env.CHEEK_TOGGLE_COOLDOWN_MS || 1000);

export function handleCheekCargo(p, on) {
  const now = Date.now();
  if (now - (p.lastCheekToggleAt || 0) < CHEEK_TOGGLE_COOLDOWN_MS) return;
  p.lastCheekToggleAt = now;
  const hide = !on;
  if (!!p.char.hideCargo !== hide) {
    if (hide) p.char.hideCargo = true;
    else delete p.char.hideCargo; // absent is the default (shown) — keeps clean records lean
    markDirty();
  }
  refreshCheekCargo(p); // ON → snap to the real cargo level; OFF → park at rest. Broadcasts iff it moved.
  // Echo the settled value back rather than letting the checkbox trust its own click: the server
  // owns this bit, and a dropped/cooled-down toggle must not leave the box lying about it.
  sendTo(p.id, { t: 'cheekcargo', on: p.char.hideCargo ? 0 : 1 });
}

export function handleLeaderboard(p) {
  const rows = [...allCharacters()]
    // WP-2: custom items are bounded by the stat clamp but un-CI-vetted, so a character who has ever
    // carried/equipped one (sticky char.usedCustom, set in sanitizeChar / addItem / recompute) is
    // excluded from the competitive board — a sandbox toy, not a ranked-integrity surface.
    .filter((c) => !c.usedCustom)
    .sort((a, b) => b.level - a.level || b.xp - a.xp)
    .slice(0, 10)
    .map((c, i) => ({
      name: c.name, level: c.level, kills: c.kills, acorns: c.acorns,
      ...(i < 3 ? { look: c.look, eq: equipSummary(c) } : {}), // the podium draws its three (additive; the same two fields a neighbour already sees)
      deepest: c.deepest || 0, // P7-6: deepest Endless Depths landing reached
      highest: c.highest || 0, // THE ENDLESS CLIMB: highest bough reached, rendered ☁️ Climb N beside 🕳️ Depths N
      summited: !!c.summited, // W10-B/E8: reached the Sunthrone summit (the ascending mirror of deepest, E5)
      mountainlord: !!c.mountainlord, // W10-B/E9: felled Stormcrown, the spur superboss
      online: [...S.players.values()].some((o) => o.char === c),
      // TOP SQWIRL (additive, present only on the holder): the 👑 the row prints next to the name.
      // Derived from the SAME comparator that ordered this list, not re-derived from row index —
      // rank 1 here and the crown can never disagree, including on the tie the index cannot see.
      ...crownFlag(c.name),
    }));
  sendTo(p.id, { t: 'leaderboard', rows });
}

// ---------------------------------------------------------------------------
// TOP SQWIRL — the crown, and the one moment it changes hands
// ---------------------------------------------------------------------------
// server/topsqwirl.js owns the RULE (which record is #1) and the change detector; this is the
// half that knows about sockets. Called on the events that can move the crown and by a slow
// safety timer in index.js — NEVER from tick(). See syncTopSqwirl's callers.
//
// THE WIRE, in full:
//   · {t:'topsqwirl', from, to}  broadcast on a real handoff. The client toasts it, blows the old
//     holder's acorn away as leaves and fades the new one in.
//   · {t:'topsqwirl', to, quiet:1}  sent to ONE player on join, so a client that arrives midway
//     through somebody's reign draws the crown without a handoff animation nobody performed.
//   · `top:1` on publicPlayer / leaderboard rows / the admin roster — present only on the holder,
//     absent (dropped by JSON.stringify) on everyone else.
// NO PROTO BUMP, and net.js's `switch (msg.t)` is why: it has no `default:` case, so a client that
// has never heard of 'topsqwirl' drops the frame and renders exactly what it renders today. The
// `top` flag is an additive optional field on objects that already exist, so no frame changes
// shape and shared/proto.js's rule ("a CHANGED wire shape") never fires. NEW client ↔ OLD server
// degrades the same way: no frame ever arrives, `top` is never set, nobody wears a crown.
export function syncTopSqwirl() {
  refreshTopSqwirl(allCharacters(), (from, to) => {
    broadcastAll({ t: 'topsqwirl', from: from || null, to: to || null });
  });
}

// BOOT SEED, silently. A restart is not a handoff: the crown did not change hands, the process
// merely forgot who was wearing it. Seeding through setTopSqwirl (which never announces) is what
// stops every deploy from firing a world toast at the first player to walk back in.
export function initTopSqwirl() {
  setTopSqwirl(pickTopSqwirl(allCharacters()));
}

// The join half of the same message. `quiet:1` is what separates "here is the state of the world"
// from "it just changed hands": without it every player's own login would fire a world toast and
// a leaf burst for a handoff that happened hours ago.
//
// Sent on EVERY join, including when nobody holds the crown (to: null). The null half is not
// noise: net.js can rejoin an existing PAGE after a disconnect, and the client module keeps its
// holder across that reconnect, so a crown vacated while the socket was down would otherwise stay
// drawn over a squirrel who no longer has it. One frame per join settles it in either direction,
// which is less to reason about than a rule that sends it only sometimes.
export function sendTopSqwirl(p) {
  sendTo(p.id, { t: 'topsqwirl', to: topSqwirlName() || null, quiet: 1 });
}

// #10: the Bestiary window fetches its data lazily on open (a {t:'bestiary'} request →
// this response), same request-response shape as the leaderboard. Chosen over riding the
// tally on sendStats because sendStats fires on nearly every action (combat tick, pickup,
// buff expiry, level-up) — bloating that hot path with a ~30-entry catalog every time — while
// the window is opened only occasionally. This also lets the server deliver the enemy metadata
// the client lacks (names/vuln/stats live only in ENEMY_TYPES) and gate the reveal server-side
// so unearned weakness hints never cross the wire.
export function handleBestiary(p) {
  sendTo(p.id, bestiaryFor(p.char));
}

// TP-1 P2 — THE ONLINE ROSTER, the feed behind the editor's 👁 Players dropdown.
//
// WHY A NEW FEED AT ALL (the honest inventory — the client can derive none of this):
// zonePayload.players + the live pj/pl stream is SAME-ZONE only, which is the entire problem the
// dropdown exists to solve; the party roster is your party (≤5); the minimap and nameplates are
// derived from the first two. {t:'leaderboard'} looks closest and is the trap: it is the top TEN
// by level and it .filter(c => !c.usedCustom)s — so a custom-item carrier is INVISIBLE on it and
// player #11 never appears at all. An admin roster built from those rows would be quietly missing
// exactly the people an admin most often needs to reach. Built from the LIVE S.players map
// instead, which is the only place "who is actually in the oak right now" exists.
//
// SHAPE: the {t:'bestiary'} / {t:'leaderboard'} lazy request→response idiom, and the bestiary's
// comment states the reason verbatim — sendStats fires on nearly every action while this window is
// opened only occasionally, so this rides its own request rather than the hot path. Built ON
// REQUEST only, one pass over S.players (O(P), bounded by MAX_PLAYERS), no broadcast, never on the
// tick, and never sent unsolicited.
//
// GATE: canAdminTeleport — the SAME predicate as the teleport itself, never a second rule. "Where
// is everyone right now" is exactly as sensitive as the ability to go there, so it rides the same
// gate. A non-owner request is a SILENT no-op, matching handleEditMode ("no need to toast a tamper
// attempt") — a refusal toast would confirm to a tampered client that the message type is real.
//
// NEVER COORDINATES. Zone granularity is what the dropdown needs; exact position is strictly more
// surveillance for zero UI benefit, and it is the same line the [admintp] audit draws.
//
// The roster is NEVER logged, by the same rule.
//
// ── PROTO: NO BUMP, and the skew analysis that earns it ────────────────────────────────────────
// The plan reserved PROTO 23 for this phase. 23 and 24 both shipped long ago for other waves, so
// the question had to be re-asked rather than inherited — and re-asked honestly, because "the plan
// said bump" is not an argument. shared/proto.js's RULE fires on a CHANGED wire shape (or a
// shared/ generation change). P2 changes none: it adds two inbound types ('whoonline', 'admintp'),
// one outbound type ('whoonline'), and one additive boolean (`canTp`) on the existing `editor`
// object. Nothing existing changes shape, and shared/ is untouched (LEVEL_FORMAT_VERSION too).
//
// Both skew directions, stated as failures rather than as hopes:
//   · OLD client ↔ NEW server (the tab left open across a deploy — the case PROTO exists for): the
//     old client has no 👁 button, drops `canTp` as an unknown field, and never sends either new
//     type. Nothing is ever pushed to it unsolicited (the roster is a REPLY), so there is no frame
//     for it to choke on. P1's /tpto still works from that same stale tab, because P1 is wire-free.
//   · NEW client ↔ OLD server (a rolling deploy, or a page served by one instance and socketed to
//     another): the old server sends no `canTp` → falsy → the button never renders → neither new
//     type is ever sent. The feature SELF-GATES on a server-declared capability, which is strictly
//     stronger than the additive-degrade precedents already in the tree.
// So neither direction can reach the "silent, confusing half-working behavior" the constant exists
// to prevent. The precedent is exact and one lane old: P12-1's quest editor added TWO new
// server→client types for an owner-only dialog and deliberately did not bump (net.js: "no
// `default:` case, so a stale client that has never heard of them simply drops them") — and
// index.js's inbound switch has no default either, which covers the two new inbound types here.
//
// WHAT WE PAY: an owner on a tab left open across the deploy that ships this sees no 👁 button
// until their next reload. That is the visibility cost the plan wanted the bump for. It lands on
// exactly one person, for a brand-new affordance nobody is mid-task with, and it resolves itself on
// the next wave that bumps for any reason — at which point this feature arrives with zero further
// code. Weighed against spending a PROTO integer (a forced global reload for every player) on a
// change that cannot half-work, no bump is the honest call. If the integrator's wave bumps anyway,
// nothing here needs to change.
export function handleWhoOnline(p) {
  if (!canAdminTeleport(p)) return;
  const rows = [];
  for (const o of S.players.values()) {
    // Self is omitted: /tpto refuses a self-target ("You're already exactly where you are"), so an
    // option that can only ever refuse is worse than no option. The empty state says "no OTHER
    // sqwirls" for the same reason.
    if (o.id === p.id) continue;
    // TOP SQWIRL: same additive `top:1`, present only on the holder — so the 👑 reads the same in
    // the 👁 roster as it does on the board and over the squirrel's head.
    rows.push({ name: o.char.name, level: o.char.level, zone: o.zone, zoneName: zoneLabelFor(o.zone), ...crownFlag(o.char.name) });
  }
  sendTo(p.id, { t: 'whoonline', rows });
}

// zoneName is a server-rendered STRING and the client NEVER re-derives it — the same discipline
// zonePayload's `affix` field documents (WP-2A/HZ-B: "label STRINGS, client never re-derives").
// This is load-bearing here, not stylistic: `depths:7#2` is not a ZONE_DEFS key at all (landings
// are instanced and synthesized by zoneDefOf), so a client has no table to name it from. The SHARD
// suffix is folded in server-side too, because two shards of one landing are two different live
// worlds with different populations and the dropdown must not present them as one place.
function zoneLabelFor(zoneId) {
  const name = S.zones.get(zoneId)?.def?.name || zoneDefOf(zoneId)?.name || zoneId;
  const dp = parseDepthsId(zoneId);
  return dp && dp.shard ? `${name} · shard ${dp.shard}` : name;
}

// ---------------------------------------------------------------------------
// Simulation tick
// ---------------------------------------------------------------------------

// W10-B/E8 — SHADOW-PASSES. On an EXTERIOR Elderwood tier (def.shadowpass) Skyreaver's shadow
// periodically sweeps overhead: a passing darkness + alarm-chirp near-miss that reads as dread by
// silhouette, NOT an attack — the additive {t:'ev',k:'shadowpass'} carries a crossing direction +
// duration and deals ZERO damage (the apex only actually strikes at the summit). A stale client
// with no case for this ev simply ignores it (additive — no PROTO bump). Server-scheduled per zone
// tick on a randomized cadence; the schedule lives on the zone (initialized lazily on first tick).
const SHADOWPASS_MIN_MS = 22000, SHADOWPASS_JITTER_MS = 20000;
function maybeShadowPass(zone, now) {
  if (!zone.def?.shadowpass || zone.players.size === 0) return;
  // W10-B/E8: Skyreaver's death SILENCES the shadow-passes region-wide until she respawns — the
  // sky she cast her shadow over goes quiet (onEnemyDeath sets S.shadowHushUntil = her respawnAt).
  // A global flag, so every exterior tier (Roothold/Spiral/Crownreach) falls still at once.
  if (S.shadowHushUntil && now < S.shadowHushUntil) return;
  if (zone.nextShadowAt === undefined) { // first tick with occupants — arm the first sweep a beat out
    zone.nextShadowAt = now + 6000 + Math.random() * SHADOWPASS_JITTER_MS;
    return;
  }
  if (now < zone.nextShadowAt) return;
  zone.nextShadowAt = now + SHADOWPASS_MIN_MS + Math.random() * SHADOWPASS_JITTER_MS;
  // dir = the crossing bearing (radians); ms = how long the shadow takes to cross the tier.
  broadcastZone(zone.id, { t: 'ev', k: 'shadowpass', dir: round2(Math.random() * Math.PI * 2), ms: 2600 });
}

// THE ENDLESS CLIMB — THE WIND (plan §3.4, "Wind"). The shadow-pass scheduler above, reused shape
// for shape: a per-zone lazily-armed timer broadcasting an additive `{t:'ev',k:'gust'}` that a client
// compiled before this wave simply ignores (net.js handleEvent is a switch with no `default:`, pinned
// by test/barks.mjs, and shadowpass/stalk/emote/bark are the precedent chain). ZERO damage, exactly
// like a shadow-pass: wind makes the climb FEEL high, and that is its whole job on the server side.
//
// TWO DESIGN RULES, both written down because getting either wrong is rage-inducing:
//
//   1. IT IS TELEGRAPHED. `lead` is the rising-sound window before any force applies, and it is sent
//      rather than assumed so the client cannot guess it wrong or drift from it.
//   2. THE VECTOR ALWAYS POINTS INWARD, NEVER OUT OVER THE VOID. A bough is an exterior with void off
//      every edge, so a gust that shoved a player off a platform they were standing still on would
//      make players quit. "Inward" cannot be a single zone-wide bearing, because the switchback
//      platforms alternate either side of the bough's axis: the same vector that pushes a west
//      platform's occupant inward pushes an east platform's occupant off. So the bearing is computed
//      PER RECIPIENT, from where that player is standing toward the bough's own axis, and the frame
//      is sent with sendTo rather than broadcastZone. That is the rule made structural instead of
//      documented: there is no code path here that can produce an outward vector.
//
// The CADENCE is deterministic in the bough (hashStr of the zone id), so every shard of bough N
// breathes on the same clock and two climbers on different shards describe the same bough the same
// way. Only the phase is random, which is what keeps two adjacent boughs from beating in lockstep.
const GUST_MIN_MS = 19000, GUST_JITTER_MS = 13000;
const GUST_LEAD_MS = 1500;   // the telegraph: rising sound before anything moves
const GUST_MS = 2400;        // how long the gust itself blows
function maybeGust(zone, now) {
  if (zone.def?.gen !== 'climb' || zone.players.size === 0) return;
  if (zone.nextGustAt === undefined) { // first tick with occupants: arm the first gust a beat out
    zone.nextGustAt = now + 7000 + Math.random() * GUST_JITTER_MS;
    // The bough's own cadence, drawn once and kept on the zone: min + up to jitter, deterministic
    // in the zone id so a shard and its siblings agree.
    const rng = mulberry32(hashStr('climb:gust:' + zone.id) >>> 0);
    zone.gustEveryMs = GUST_MIN_MS + rng() * GUST_JITTER_MS;
    return;
  }
  if (now < zone.nextGustAt) return;
  zone.nextGustAt = now + (zone.gustEveryMs || GUST_MIN_MS);
  // The bough's axis, in world coords: the centre of the map, which is the line the switchback
  // platforms hang either side of (shared/dungeon.js generateClimbBough's CLIMB_CX).
  const axis = tileToWorld(Math.floor(zone.dungeon.W / 2), Math.floor(zone.dungeon.H / 2));
  for (const pid of zone.players) {
    const p = S.players.get(pid);
    if (!p) continue;
    const dx = axis.x - p.x, dz = axis.z - p.z;
    // Dead on the axis (it happens: the walkways cross it) has no inward direction, so fall back to
    // the bough's own deterministic bearing rather than to Math.atan2(0, 0)'s zero, which would make
    // every such gust blow due north.
    const dir = (dx === 0 && dz === 0)
      ? mulberry32(hashStr('climb:gustdir:' + zone.id) >>> 0)() * Math.PI * 2
      : Math.atan2(dx, dz);
    sendTo(p.id, { t: 'ev', k: 'gust', dir: round2(dir), lead: GUST_LEAD_MS, ms: GUST_MS });
  }
}

// W10-B/E10 — LONGSHADOW'S STALKING PRESENCE. On the Scarp (def.stalk) the Ghost of the Scarp
// haunts the whole level WHILE HE LIVES: a periodic pebble-skitter + a shape slipping between the
// rocks (an additive {t:ev,k:stalk} — dread by suggestion, ZERO damage; old clients ignore it).
// Once he falls the ghost is gone, so it's gated on a live longshadow. Same lazy-scheduled cadence
// as the shadow-passes, on the zone.
const STALK_MIN_MS = 14000, STALK_JITTER_MS = 12000;
function maybeStalk(zone, now) {
  if (!zone.def?.stalk || zone.players.size === 0) return;
  const ghost = zone.enemies.find((e) => e.type === zone.def.boss);
  if (!ghost || ghost.dead) return;                  // he's slain (or not yet spawned) — the stalking stops
  if (zone.nextStalkAt === undefined) { zone.nextStalkAt = now + 5000 + Math.random() * STALK_JITTER_MS; return; }
  if (now < zone.nextStalkAt) return;
  zone.nextStalkAt = now + STALK_MIN_MS + Math.random() * STALK_JITTER_MS;
  broadcastZone(zone.id, { t: 'ev', k: 'stalk', dir: round2(Math.random() * Math.PI * 2), ms: 1800 });
}

// ---------------------------------------------------------------------------
// LIVING DREY P2 — AMBIENT NPC SOCIAL LIFE (post emotes + pair greetings) and BARKS.
// ---------------------------------------------------------------------------
//
// THE WIRE, stated once so nobody has to re-derive it. Both beats below ride ADDITIVE `ev.k`
// values on the existing event channel:
//   · {t:'ev', k:'emote', id, emote} — the SAME message players already send, with an NPC's id
//     in it. Not a new shape at all; the only change is client-side, where the lookup that
//     resolved `ev.id` against {me, remotePlayers} now also consults store.npcs.
//   · {t:'ev', k:'bark', id, text} — a NEW `k` on an existing message. net.js handleEvent is a
//     switch with NO `default:` (pinned by test/whisper.mjs for handleMessage and by
//     test/barks.mjs for handleEvent), so a client compiled before this wave silently ignores
//     the frame. That is the documented, test-pinned degrade path already used by emote, stalk,
//     shadowpass, carve and shrine — the precedent chain is long and this rides it.
//   NO PROTO BUMP. The one thing in this feature that WOULD need one is P3's `elev` element on
//   `np` (a walker rendered at ground height while standing on a deck is visibly wrong, which
//   is exactly the "silent, half-working" outcome the constant exists to prevent). Nothing here
//   changes `np`'s shape, so the SKEW a stale client sees is "no bubble, no pose" — a quiet
//   absence of ambience, never a wrong world state.
const NPC_BARK_MIN_MS = 18000;      // zone-wide floor between barks…
const NPC_BARK_JITTER_MS = 22000;   // …plus jitter → one line every 18-40s for the WHOLE town
const NPC_BARK_COOLDOWN_MS = 90000; // …and a personal floor, so one voice never repeats back-to-back
const NPC_BARK_HEARING = 14;        // a line nobody is close enough to read is wasted budget
const NPC_POST_EMOTE_CHANCE = 0.35; // rolled once per arrival at a post
const NPC_GREET_DIST = 4;           // a standing walker notices another this close
const NPC_GREET_SCAN_MS = 1000;     // …checked once a second, not every tick (see tickNpcSocial)
const NPC_GREET_COOLDOWN_MS = 60000; // per PAIR — the HIGHFIVE_COOLDOWN_MS shape, three orders slower

// The pool an NPC speaks from: a code def's `barkPool`, or a custom NPC's sanitized `barks`
// (server/npcs.js — capped at 8, markup-stripped, moderation-gated). Never both, never merged.
const barkPoolOf = (n) => (n.def && (n.def.barkPool || n.def.barks)) || null;

// Post emotes + pair greetings. Runs only for occupied zones — an empty Drey (which ticks 24/7)
// broadcasts to nobody, so doing the work would be pure waste.
//
// The trigger is `patrol.arrivedAt`, stamped by tickPatrols the tick a walker reaches a post,
// compared against `patrol.socialAt` so each arrival is handled EXACTLY once however many ticks
// the dwell lasts. A yielding walker never sets it, so squeezing past a player does not make a
// townsfolk bow at you.
function tickNpcSocial(zone, now) {
  if (zone.players.size === 0) return;

  // (a) A POSE AT THE POST, chosen from this walker's own list — `lookabout` at a gate,
  // `facerub` at a bench, `flex` for a youngling imagining itself grown. The list is authored
  // (level poi) or coded (NPC_DEFS); both have already been filtered through NPC_EMOTES.
  for (const n of zone.npcs) {
    const pt = n.patrol;
    if (!pt || !pt.arrivedAt || pt.arrivedAt === pt.socialAt) continue;
    pt.socialAt = pt.arrivedAt;
    const emotes = (pt.emotes && pt.emotes.length ? pt.emotes : n.def && n.def.emotes) || null;
    if (emotes && emotes.length && Math.random() < NPC_POST_EMOTE_CHANCE) {
      broadcastZone(zone.id, { t: 'ev', k: 'emote', id: n.id, emote: emotes[Math.floor(Math.random() * emotes.length)] });
    }
  }

  // (b) THE PAIR GREETING — two townsfolk noticing each other. Per the plan, the single most
  // "living world" beat available, and it needs no new systems: a distance check between two
  // entities that are already ticking, plus two emote broadcasts.
  //
  // WHY THIS IS A ONE-PER-SECOND SWEEP RATHER THAN AN ARRIVAL HOOK. The plan's shape was "two
  // strollers whose POSTS are within ~4u and both dwelling". Measured against the loops P1
  // actually shipped, no two posts in the Drey come within 4u of each other — the closest pair
  // is ~10u — so that rule would have been dead code the day it landed. What the same loops DO
  // produce, measured over five live minutes, is walkers passing within 0.08u of one another.
  // So the beat is: one of them is STANDING at a post and the other comes near. Sampling once a
  // second catches that (a 1.5 u/s walker covers 1.5u between sweeps, well inside the 4u
  // radius) for 5×5 distance checks a second — a rounding error against the movement tick.
  //
  // Rate-limited per PAIR, not per NPC, so the same two townsfolk greet once a minute rather
  // than every time one of them stops.
  //
  // KNOWN GAP, deliberately not faked: they do not TURN to face each other. A patrol NPC's
  // facing is derived client-side from its movement delta (main.js) and `np` carries no
  // rotation, so turning them needs a new wire element — P3's business, alongside `elev`.
  if (now < (zone.nextGreetAt || 0)) return;
  zone.nextGreetAt = now + NPC_GREET_SCAN_MS;
  const walkers = zone.npcs.filter((n) => n.patrol);
  if (walkers.length < 2) return;
  for (const n of walkers) {
    if (n.patrol.mode !== 'pause' || n.patrol.yielding) continue; // the greeter is the one standing
    for (const o of walkers) {
      if (o === n) continue;
      if (Math.hypot(o.x - n.x, o.z - n.z) > NPC_GREET_DIST) continue;
      if (!n.lastGreetAt) n.lastGreetAt = {};
      if (!o.lastGreetAt) o.lastGreetAt = {};
      if (now - (n.lastGreetAt[o.id] || 0) < NPC_GREET_COOLDOWN_MS) continue;
      n.lastGreetAt[o.id] = now;
      o.lastGreetAt[n.id] = now; // symmetric, so the pair cools down once rather than twice
      broadcastZone(zone.id, { t: 'ev', k: 'emote', id: n.id, emote: 'wave' });
      broadcastZone(zone.id, { t: 'ev', k: 'emote', id: o.id, emote: 'wave' });
      break; // one greeting per sweep per walker — stopping between two others is not a rally
    }
  }
}

// BARKS — the maybeStalk shape, exactly: one field on the zone, one comparison per tick,
// jittered so two zones never sync.
//
// THE BUDGET IS ZONE-WIDE, and that is the whole design. One line every 18-40 seconds for the
// entire town, no matter how many walkers there are, so P3 adding strollers cannot multiply the
// noise. Each NPC additionally holds a 90-second personal floor, and a bark only fires when
// somebody is close enough to read it — an empty corner of the plaza stays quiet.
//
// Note the re-arm happens BEFORE the candidate search: a tick where nobody is eligible spends
// the slot rather than retrying every 100 ms until one is. That keeps the cost a single clock
// comparison on the overwhelming majority of ticks.
function maybeBark(zone, now) {
  if (zone.players.size === 0) return null;                  // nobody to hear it
  if (zone.nextBarkAt === undefined) { zone.nextBarkAt = now + 8000 + Math.random() * NPC_BARK_JITTER_MS; return null; }
  if (now < zone.nextBarkAt) return null;
  zone.nextBarkAt = now + NPC_BARK_MIN_MS + Math.random() * NPC_BARK_JITTER_MS;

  const candidates = [];
  for (const n of zone.npcs) {
    if (n.kind !== 'npc') continue;
    const pool = barkPoolOf(n);
    if (!pool || !pool.length) continue;
    if (now - (n.lastBarkAt || 0) < NPC_BARK_COOLDOWN_MS) continue;
    let heard = false;
    for (const pid of zone.players) {
      const p = S.players.get(pid);
      if (p && !p.dead && Math.hypot(p.x - n.x, p.z - n.z) <= NPC_BARK_HEARING) { heard = true; break; }
    }
    if (heard) candidates.push(n);
  }
  if (!candidates.length) return null;

  const speaker = candidates[Math.floor(Math.random() * candidates.length)];
  const pool = barkPoolOf(speaker);
  // Never the same line twice running from the same voice (the idlePool trick, one field wider).
  let i = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && i === speaker.lastBarkIdx) i = (i + 1) % pool.length;
  speaker.lastBarkIdx = i;
  speaker.lastBarkAt = now;
  // The text comes from the sanitized pool BY INDEX. There is no path by which a client-supplied
  // string reaches this broadcast, at any phase of this feature.
  broadcastZone(zone.id, { t: 'ev', k: 'bark', id: speaker.id, text: pool[i] });
  return speaker;
}
export { maybeBark, tickNpcSocial };

// W12-C (zone-atlas F4) — WHERE A DEATH SENDS YOU.
//
// Was: every unsafe-zone death returned you to the Drey, so dying to Stormcrown in the Aerie
// (L43-45) put a level-45 squirrel in a level-1 town at the far end of the world — and the
// climb back can mean re-killing tier bosses, because Elderwood `bossGate`s re-arm when their
// guard respawns (see the bossGate check in the portal tick). Now: the nearest SAFE zone you
// have already visited, by graph distance over ZONE_EDGES, falling back to the Drey.
//
// The three carve-outs, in order:
//  1. SAFE-ZONE DEATHS respawn in place — unchanged.
//  2. ENDLESS DEPTHS DEATHS keep their Drey return, DELIBERATELY. Losing the run is the mode's
//     cost: travel() clears `dareStacks`/`diveBonus` on the way out, and the descent restarts
//     from the `deepest-5` waypoint. Surfacing at the nearest town instead would make the Dare
//     a free gamble and quietly rewrite the Depths' risk curve. This is a design decision, not
//     an oversight — if it is ever revisited, revisit the Dare economy with it.
//  3. Everything else routes through nearestVisitedSafeZone (server/respawn.js), which owns the
//     graph derivation and the tie-break. It is given two per-character/per-moment filters that
//     only the live world knows:
//       - isSealed: a safe zone under a live `bossLock` is skipped — waking inside an active
//         seal would trap the player behind canLeaveZone with nothing to kill but the boss that
//         just killed them. (No safe zone carries a boss today; an authored one could.)
//       - isExcluded: `hollowClosedTo` — the firsthollow latch. The nook IS safe and IS in every
//         graduate's `visited` list, and it sits one hop from the Drey, so without this a
//         graduate could be respawned back through a door the game says only opens one way.
//         Reusing hollowClosedTo keeps the latch a single source of truth (owners stay exempt,
//         exactly as they are for every other route into the nook).
//  4. ZONE REORDER (D1) — A ZONE MAY NAME ITS OWN PREFERRED WAKE-UP POINT (`ZONE_DEFS[id].respawn`),
//     consulted BEFORE the graph search and honoured only when the destination passes the SAME
//     eligibility the BFS applies — exists, safe, visited, not sealed, not excluded — via the
//     shared eligibleForRespawn predicate. So a hint can never put a player somewhere the graph
//     search itself would have refused, and an ineligible hint falls through silently.
//
//     This AUGMENTS W12-C rather than overturning it: the tie-break and the BFS are byte-identical,
//     and a zone with no hint behaves exactly as it does today (locked by a sweep in
//     test/respawn.mjs over every un-hinted zone). It is needed because the Sunlit Glade is
//     otherwise STRUCTURALLY unreachable as a respawn target — from the meadow the Drey and the
//     Glade are both one hop, from the bramblewood both two, and the fallback wins every tie, at
//     every distance, forever. That is by design (this module's header names the Glade as the
//     worked example), so the fix is an authored exception in front of the general rule, not a
//     change to the rule.
function respawnZoneFor(p, zone) {
  if (zone.def?.safe) return zone.id;
  // Carve-out 2, now BOTH endless ladders. The Climb is on the Depths' terms and for the Depths'
  // reason: losing the run is the mode's cost (travel clears dareStacks/diveBonus on the way out and
  // the climb restarts from the highest-5 waypoint), and a bough has no graph edges anyway, so
  // nearestVisitedSafeZone would reach the same fallback by a longer road. Stated rather than
  // inherited: if the Dare economy is ever revisited, revisit this with it.
  if (isDepths(zone.id) || isClimb(zone.id)) return RESPAWN_FALLBACK_ZONE; // carve-out 2 — see above
  const opts = {
    isSealed: (id) => !!S.zones.get(id)?.bossLock,
    isExcluded: (id) => hollowClosedTo(p, id),
  };
  const hint = zone.def?.respawn;
  if (hint && eligibleForRespawn(hint, p.char?.visited, opts)) return hint; // carve-out 4
  return nearestVisitedSafeZone(zone.id, p.char?.visited, opts);
}

// THE ENDLESS CLIMB's CULL TICK (plan brief 2). cullClimb reaps bough instances that have been empty
// past their 60 s grace window; a culled bough is rebuilt on demand, because generation is
// deterministic in (N, worldSeed).
//
// WHY IT IS HERE AND NOT BESIDE cullDepths. The Depths' reaper is called from server/index.js's 30 s
// connection-sweep interval, and index.js is not this worker's file to edit (brief 2's file list).
// So the Climb's reaper hangs off tick(), which IS in this file, throttled to the same 30 s rather
// than run at 10 Hz: reaping is bookkeeping over a Map of a handful of shard ids, and doing it three
// hundred times more often than it can possibly matter would be a real per-tick cost for no gain.
// The effect is identical to the Depths' (an empty bough lives at most grace + 30 s), and folding the
// two calls into one site is named in the plan's follow-ups (§5.6, the shared shard manager).
const CLIMB_CULL_EVERY_MS = 30000;
let nextClimbCullAt = 0;

export function tick() {
  const now = Date.now();
  const dt = TICK_MS / 1000;
  maybeDailyReset(now);
  if (now >= nextClimbCullAt) { nextClimbCullAt = now + CLIMB_CULL_EVERY_MS; cullClimb(now); }

  for (const zone of S.zones.values()) {
    // skip empty dungeon zones entirely (interest management for CPU)
    if (zone.players.size === 0 && zone.id !== 'drey') continue;

    hurryBosses(zone, now);
    tickEnemies(zone, now, dt);
    tickCompanions(zone, now, dt); // #43: ally-side AI — follow + assist, after enemies acquire targets
    tickPatrols(zone, now, dt); // Drey Watch ambient patrols (#3)
    tickNpcSocial(zone, now); // LIVING DREY P2: post emotes + pair greetings — reads the arrivals tickPatrols just stamped
    maybeBark(zone, now); // LIVING DREY P2: one ambient line every 18-40s, zone-wide
    maybeShadowPass(zone, now); // W10-B/E8: Skyreaver's shadow sweeps the exterior Elderwood tiers
    maybeStalk(zone, now); // W10-B/E10: Longshadow haunts the Scarp while he lives
    maybeGust(zone, now); // THE ENDLESS CLIMB: the wind, telegraphed, always inward (never out over the void)

    for (const pid of zone.players) {
      const p = S.players.get(pid);
      if (!p) continue;

      if (p.recomputeNeeded) {
        p.recomputeNeeded = false;
        recompute(p);
        sendInv(p);
        sendStats(p);
      }
      if (p.syncNeeded) {
        p.syncNeeded = false;
        sendInv(p);
        sendStats(p);
      }

      if (p.dead) {
        if (now >= p.respawnAt) {
          p.dead = false;
          p.hp = p.maxHp;
          // W12-C (atlas F4): death sends you to the nearest hearth you know, not always home.
          const back = S.zones.get(respawnZoneFor(p, zone)) || S.zones.get(RESPAWN_FALLBACK_ZONE);
          if (back.id !== zone.id) {
            travel(p, back.id);
            // W12-C: say where you woke. Before the nearest-hearth rule the destination was
            // always the Drey, so silence was survivable; now it varies by where you died and
            // what you've discovered, and an unannounced zone change is exactly the mental-map
            // break the atlas logs against the Depths return burrow (F3). Sent AFTER travel(),
            // so it can never land ahead of the zone payload it is describing. The display name
            // is the zone's OWN def.name — the same string zonePayload ships and the same single
            // source the W-C greeter takes hollowName from; never a second literal here.
            sendTo(p.id, { t: 'toast', msg: `🌰 You wake at ${back.def?.name || back.id}` });
          } else {
            p.x = back.spawnWorld.x + (Math.random() - 0.5) * 3;
            p.z = back.spawnWorld.z + (Math.random() - 0.5) * 3;
            p.elev = resolveHeight(back.dungeon, p.x, p.z, 0) ?? 0;
            onOwnerPlaced(p); // #43 (W-D): dying inside a safe zone never calls placeInZone — bring the sqwarrior to the respawn spot too
          }
          broadcastZone(p.zone, { t: 'ev', k: 'respawn', p: publicPlayer(p) });
          sendStats(p);
        }
        continue;
      }

      // dots
      for (let i = p.dots.length - 1; i >= 0; i--) {
        const dot = p.dots[i];
        if (now >= dot.nextAt) {
          dot.nextAt = now + 2000;
          dot.ticks--;
          damagePlayer(p, dot.dmg, null);
          if (dot.ticks <= 0) p.dots.splice(i, 1);
        }
      }
      // WP-C — TILE GAMEPLAY FLAGS (DAMAGE). One layer-gated tile read per player per tick
      // (dt = 0.1s) — the same "what tile-type is under me" read the climb latch uses, guarded so
      // a plain cell costs a single array index + null check. SLOW is read separately in handleMove
      // (client-predicted), so this block only owns damage. Skipped while dead (a dot above may have
      // just killed them), climbing or gliding (you're not standing on the ground). Continuous, not
      // the 2s DoT cadence, so it feels immediate; dt scaling keeps the rate tick-independent.
      if (!p.dead && !p.climbing && !p.gliding) {
        const hz = tileHazardAt(zone.dungeon, p.x, p.z, p.elev); // null on plain / off-surface cells
        if (hz && hz.damage > 0 && !inSafeBubble(zone.dungeon, zone.def, p.x, p.z)) {
          // env source → damagePlayer skips variance/block/armor (HZ-Block); it CAN kill (HZ-DeathByEnv,
          // the anti-instakill rail is the per-tile cap in leveledit, not a floor). The safe-bubble
          // exclusion keeps a tutorial-nook spawn from being weaponized (HZ-Grief).
          damagePlayer(p, hz.damage * dt, { env: true, pierce: true });
          // Throttled feedback: accumulate the fractional per-tick damage and pop ONE hurt floater
          // (+ shake + sfx) ~1/s off the sum, instead of 10 tiny floaters a second.
          p.envDmgAccum = (p.envDmgAccum || 0) + hz.damage * dt;
          if (!p.dead && now - (p.lastEnvHitAt || 0) >= 1000) {
            p.lastEnvHitAt = now;
            broadcastZone(p.zone, { t: 'ev', k: 'hit', kind: 'p', tid: p.id, dmg: Math.max(1, Math.round(p.envDmgAccum)), by: 0, blocked: 0 });
            p.envDmgAccum = 0;
          }
        } else if (p.envDmgAccum || p.lastEnvHitAt) { p.envDmgAccum = 0; p.lastEnvHitAt = 0; } // stepped off → reset so the next contact warns immediately (first-contact feedback)
      }
      // hots
      for (let i = p.hots.length - 1; i >= 0; i--) {
        const hot = p.hots[i];
        if (now >= hot.nextAt) {
          hot.nextAt = now + 1000;
          hot.ticks--;
          p.hp = Math.min(p.maxHp, p.hp + hot.amount);
          if (hot.ticks <= 0) p.hots.splice(i, 1);
          sendStats(p);
        }
      }
      // delayed effects (toadstool backlash)
      for (let i = p.pendingFx.length - 1; i >= 0; i--) {
        if (now >= p.pendingFx[i].at) {
          const fx = p.pendingFx[i];
          p.pendingFx.splice(i, 1);
          if (fx.hp < 0) damagePlayer(p, -fx.hp, null);
        }
      }
      // THE JUMP ARC (server/jumparc.js): a window that closed with no landing report still ends the
      // arc, so a client that falls silent in mid-air is not left standing on a height it cannot hold.
      if (p.jumpArc && !p.jumpArc.landed && !p.gliding && now >= (p.airborneUntil || 0)) {
        const a = liveArc(p);
        if (a && !arcGlided(a, p)) arcExpire(a, p, zone.dungeon);
      }
      // expire buffs
      const hadBuffs = p.buffs.length;
      p.buffs = p.buffs.filter((b) => b.until > now);
      if (p.buffs.length !== hadBuffs) sendStats(p);

      // regen (Spruce Sap = +25% regen rate, per GDD 3.6)
      if (p.hp < p.maxHp && now - p.lastHurtAt > REGEN_DELAY_MS) {
        let perSec = 3 + (p.totals.regen || 0);
        if (p.buffs.some((b) => b.k === 'regen')) perSec *= 1.25;
        p.hp = Math.min(p.maxHp, p.hp + perSec * dt);
      }

      // TUTORIAL BEAT 7 (`drill perch`): back at deck or ground level after standing on the perch,
      // by any way down (the hop, a drop, a dismount). p.elev is held at the take-off layer for a
      // whole jump arc and only moves on the landing, so this fires on touchdown, not mid-air. One
      // property read for everybody who is not standing on the tutorial perch right now.
      if (p.perchSeen && !p.climbing && (p.elev || 0) < PERCH_MIN_ELEV) { p.perchSeen = false; drillProgress(p, 'perch'); }

      // stamina: drain while sprinting, regen otherwise (client predicts the same). Cap is the
      // per-level p.maxStamina (WP-5A/HZ-F) — a flat 100 here would strand leveled squirrels.
      // Locomotion P1: while latched, tickClimb owns the stamina drain AND the vertical advance
      // (and blocks regen), so a climber never regens on the wall — climbing is never free travel.
      if (p.ride) tickRide(p, zone);   // feat/zip-slide: the ride moves the body; stamina rests (no drain, no regen)
      else if (p.climbing) tickClimb(p, zone, dt);
      else if (p.gliding) tickGlide(p, dt); // Locomotion P3: server-owned glide budget — drain (no regen), sink the ceiling, force-end at 0 stamina or a non-sinking altitude
      else if (p.sprinting) {
        p.stamina = Math.max(0, p.stamina - SPRINT_DRAIN * dt);
        // ONBOARDING P2 — Sprig's `drillSprint` proof, DERIVED rather than reported: whole seconds
        // of sprint the server itself ran. `p.sprinting` is handleMove's own conclusion (the flag
        // AND real movement AND stamina remaining), and this sits on the branch that bills the
        // stamina — so a client that pins the sprint flag on still has to move and still runs the
        // bar dry, which is exactly the lesson the quest text names.
        // The drillWanted guard keeps the hot path (every player, every tick, forever) to one
        // property lookup for everyone who is not currently in Sprig's class.
        if (drillWanted(p.char, 'sprint')) {
          p.sprintDrillSec = (p.sprintDrillSec || 0) + dt;
          while (p.sprintDrillSec >= 1) {
            p.sprintDrillSec -= 1;
            drillProgress(p, 'sprint');
          }
        }
      }
      // THE ENDLESS CLIMB's `thinair` curse (plan §3.5), and it is the ONE place the feature touches
      // a per-tick player path. `zone.staminaRegenMult` is 1 for every zone in the game but a
      // thin-air bough, where it is 0.6 (floored in climb.js so no stack of Dares can reach zero and
      // soft-lock a climber with an empty bar). This is the whole of the mechanic on the server side:
      // the curse that changes WHAT YOU DO on a level whose vocabulary is climbing and gliding,
      // rather than a fourth mob-stat multiplier, which §4.2 names as the Depths' standing flaw.
      else if (p.stamina < p.maxStamina) p.stamina = Math.min(p.maxStamina, p.stamina + SPRINT_REGEN * (zone.staminaRegenMult || 1) * dt);

      // acorn pickup (same layer only — no vacuuming through deck floors)
      const reach = 1.4 + (p.totals.findRadius || 0);
      for (const a of zone.acorns) {
        if (!a.active || !sameLayer(p.elev, a.elev)) continue;
        if (Math.hypot(p.x - a.x, p.z - a.z) < reach) {
          a.active = false;
          a.respawnAt = now + zone.respawnDelay(a.x, a.z, 20000);
          const gain = a.golden ? 5 : 1;
          p.char.acorns += gain;
          broadcastZone(zone.id, { t: 'ev', k: 'acorn', id: a.id, active: false, by: p.id });
          awardXp(p, a.golden ? 50 : 10);
        }
      }

      // ground loot pickup (ownership honored for 30s) — frozen during a trade
      if (!p.tradeId) for (const loot of zone.loots.values()) {
        if (Math.hypot(p.x - loot.x, p.z - loot.z) >= reach) continue;
        if (!sameLayer(p.elev, loot.elev)) continue;
        if (loot.dropGuard === p.id && now < loot.dropGuardUntil) continue;
        if (loot.ownerId && loot.ownerId !== p.id && now < loot.ownerUntil) continue;
        if (addItem(p.char, loot.item)) {
          removeLoot(zone, loot.id, p.id);
          sendTo(p.id, { t: 'toast', msg: `Picked up: ${BASES[loot.item.b]?.name || '???'}${loot.item.q > 1 ? ` x${loot.item.q}` : ''}` });
          onGain(p, loot.item.b, loot.item.q || 1);
          sendInv(p);
        } else if (now - (p.lastFullToastAt || 0) > 3000) {
          p.lastFullToastAt = now;
          sendTo(p.id, { t: 'toast', msg: 'Your pack is full!' });
        }
        break; // one pickup per tick keeps it orderly
      }

      // portals — a sealed zone refuses exit; a sealed destination refuses entry
      if (p.inDoor && !doorAt(p, zone, 0.4)) p.inDoor = false;
      if (now >= p.portalLockUntil && !p.inDoor) {
        for (const portal of zone.portals) {
          // WP-2E: a temp return portal is owner-only — anyone else standing on it does nothing
          // (they don't even trigger the range check below, so it can't shadow a real portal).
          if (portal.temp && portal.ownerId !== p.id) continue;
          // layer-aware: a door only fires when you're on its floor, so a ground
          // door and a deck door stacked in 2D no longer cross-trigger.
          if (Math.hypot(p.x - portal.x, p.z - portal.z) < (portal.r || 1.6) && sameLayer(p.elev, portal.elev || 0)) {
            if (portal.temp) {
              // W-C: refuse BEFORE consuming — a graduate standing on a return portal aimed at
              // the tutorial nook keeps their (now inert) portal rather than burning it on a
              // travel that can't happen. The toast throttle covers the re-ask every tick.
              if (hollowClosedTo(p, portal.ret?.zone)) { refuseHollow(p); break; }
              // W12-B (atlas F12): the same destination gate the walk-portal path runs below —
              // a temp return portal must not drop you into (or out of) a sealed boss fight.
              // Checked BEFORE consuming, on W-C's precedent: a refusal that ate the portal
              // would cost the player a Greater Return Scroll for a trip that never happened.
              const tgate = canLeaveZone(p, portal.ret?.zone);
              if (!tgate.ok) {
                if (now - (p.lastSealToastAt || 0) > 2000) {
                  p.lastSealToastAt = now;
                  sendTo(p.id, { t: 'toast', msg: tgate.msg });
                }
                break;
              }
              const idx = zone.portals.indexOf(portal);
              if (idx !== -1) zone.portals.splice(idx, 1);
              broadcastZone(zone.id, { t: 'tport', remove: portal.id });
              returnThroughPortal(p, portal.ret);
              break;
            }
            // W10-B (WP-1D): a def-SEALED portal (the Elderwood summit tease) refuses travel
            // with its authored toast — the crown ascent above the Spiral is not yet open. The
            // seal lives on the portal, so no climb/fall can bypass it (HZ-SeqBreak).
            if (portal.sealed) {
              if (now - (p.lastSealToastAt || 0) > 2000) {
                p.lastSealToastAt = now;
                sendTo(p.id, { t: 'toast', msg: portal.sealMsg || '🌿 The way up is not yet open.' });
              }
              break;
            }
            // W10-B/E8: a BOSS-GATED ascent portal (the Elderwood crown bosses) refuses travel
            // while this zone's def.boss is ALIVE — kill the boss to climb. The gate lives on
            // the portal (never on geometry a climb could beat — HZ-SeqBreak), and it re-arms
            // when the boss respawns (the tier's guardian returns; anyone already above is
            // unaffected — travel only gates the crossing). Distinct from the bossLock
            // fight-seal below, which traps everyone only WHILE a fight rages.
            if (portal.bossGate && zone.def.boss) {
              const guard = zone.enemies.find((e) => e.type === zone.def.boss);
              if (guard && !guard.dead) {
                if (now - (p.lastSealToastAt || 0) > 2000) {
                  p.lastSealToastAt = now;
                  sendTo(p.id, { t: 'toast', msg: `🔒 ${ENEMY_TYPES[zone.def.boss].name} bars the way up. Defeat them to ascend!` });
                }
                break;
              }
            }
            // ZONE REORDER D3: a FLAG-GATED portal — a per-CHARACTER unlock, the third gate kind
            // in this block and enforced in the same place as the other two, for the same reason:
            // the gate lives on the PORTAL, never on geometry a climb or a fall could beat
            // (HZ-SeqBreak). The Drey's cellar hatch is the only user today.
            //
            // The portal exists in the shared geometry for everyone (HZ-A: the client regenerates
            // the zone locally from its id + seed, so per-character geometry is structurally
            // impossible), so a level-1 squirrel sees a bolted cover in the corner of town and
            // cannot open it. That IS the design — a visible-but-shut door is a promise, not a
            // spoiler — which is why the label has to read correctly in both states.
            //
            // Only the TOWN side is gated. The cellar→drey direction carries no flagGate: the
            // hatch is bolted from above and opens freely from below, so a player who walks the
            // spine down and finds the ladder learns the shortcut by using it. The arrival latch
            // (placeInZone) opens it even for a player who never notices the ladder, so both
            // discovery paths converge.
            // OWN property, strict true. `p.char[name]` alone would read up the prototype chain,
            // so an authored flagGate of 'constructor' (or any Object.prototype key) would be
            // truthy for every character and the gate would fail OPEN. Matching sanitizeChar's
            // strict-true-or-absent discipline closes that and costs nothing.
            if (portal.flagGate
              && !(Object.prototype.hasOwnProperty.call(p.char, portal.flagGate) && p.char[portal.flagGate] === true)) {
              refuseFlagGate(p, portal);
              break;
            }
            // ACT IV — A DEED GATE: "you have beaten this boss", proven EITHER by the quest that
            // asks you to or by the persisted flag the kill itself sets. One door needs this and
            // `flagGate` cannot express it: flagGate reads ONE char key and demands strict `true`,
            // while `char.mountainlord` is the integer 1 (test/flows.js pins that exact value, and
            // every reader coerces with `!!`), so riding it through flagGate would fail shut for
            // every squirrel who has already felled Stormcrown. That is the population the gate
            // most needs to let through.
            //
            // Two routes to ONE fact, which is the Depths' own grandfather pattern: read a quest
            // ID plus a persisted flag rather than a CHAPTER NUMBER. Reading a chapter number is
            // what would have broken here, because Act IV renumbered which act chapter 21 belongs
            // to; the quest id `spur4` did not move and neither did the flag.
            //
            // Same security posture as flagGate above, for the same reason: `quests.done` is a
            // sanitized array of strings so `includes` cannot walk a prototype, and the flag is
            // read as an OWN property before it is coerced, so an authored `flag: 'constructor'`
            // is falsy rather than truthy-for-everyone. The gate fails SHUT on a malformed record.
            if (portal.deedGate) {
              const byQuest = Array.isArray(p.char.quests?.done) && p.char.quests.done.includes(portal.deedGate.quest);
              const byFlag = !!(portal.deedGate.flag
                && Object.prototype.hasOwnProperty.call(p.char, portal.deedGate.flag)
                && p.char[portal.deedGate.flag]);
              if (!byQuest && !byFlag) { refuseDeedGate(p, portal); break; }
            }
            const gate = canLeaveZone(p, portal.to);
            if (gate.ok) {
              travel(p, portal.to, portalArrival(portal), portal.toElev);
            } else if (now - (p.lastSealToastAt || 0) > 2000) {
              p.lastSealToastAt = now;
              sendTo(p.id, { t: 'toast', msg: gate.msg });
            }
            break;
          }
        }
      }
    }

    // Boss reset: a sealed zone with no living defenders left (a wipe) heals the
    // boss and lifts the seal, so the next group gets a fresh encounter.
    if (zone.bossLock) {
      let live = false;
      for (const pid of zone.players) {
        const pl = S.players.get(pid);
        if (pl && !pl.dead) { live = true; break; }
      }
      if (!live) unsealZone(zone, true);
    }

    // WP-2E: expire temp return portals (~90s) — owner logout leaves them until expiry (harmless,
    // owner-only). Cheap: the .some() short-circuits every tick a zone has no temp portal at all.
    if (zone.portals.some((pt) => pt.temp)) {
      for (let i = zone.portals.length - 1; i >= 0; i--) {
        const pt = zone.portals[i];
        if (pt.temp && now >= pt.until) {
          zone.portals.splice(i, 1);
          broadcastZone(zone.id, { t: 'tport', remove: pt.id });
        }
      }
    }

    // acorn + node respawns relocate to fresh spots (anti-farming, GDD 3.12)
    for (const a of zone.acorns) {
      if (!a.active && now >= a.respawnAt) {
        const pos = randomFloorWorld(zone.dungeon, Math.random);
        a.x = round2(pos.x);
        a.z = round2(pos.z);
        a.elev = heightAtWorld(zone.dungeon, a.x, a.z);
        a.active = true;
        broadcastZone(zone.id, { t: 'ev', k: 'acorn', id: a.id, active: true, x: a.x, z: a.z });
      }
    }
    for (const n of zone.nodes) {
      if (!n.active && now >= n.respawnAt) {
        // …unless the node was PINNED to an authored tile (zones.js sets `home` on those, and only
        // on those). The tutorial's berry patch is a teaching pocket four tiles from the counter
        // its berries get sold at, and relocating it on the first pick moved the quest away from
        // the words that describe it. Every scattered node still wanders.
        let pos = n.home || randomFloorWorld(zone.dungeon, Math.random);
        for (let i = 0; i < 12 && !n.home && ((zone.spawnWorld && Math.hypot(pos.x - zone.spawnWorld.x, pos.z - zone.spawnWorld.z) < 5) || atTreeFoot(zone.dungeon, pos)); i++) pos = randomFloorWorld(zone.dungeon, Math.random); // (not where people arrive, nor between them and a tree they climb)
        n.x = round2(pos.x);
        n.z = round2(pos.z);
        // tree world v2 (F32): a pinned node that grew on a platform regrows on it
        n.elev = n.home && Number.isFinite(n.home.elev) ? n.home.elev : heightAtWorld(zone.dungeon, n.x, n.z);
        n.active = true;
        broadcastZone(zone.id, { t: 'ev', k: 'node', id: n.id, active: true, x: n.x, z: n.z });
      }
    }
    // chest refills (in place — chests don't relocate like nodes)
    for (const c of zone.chests) {
      if (!c.active && now >= c.respawnAt) {
        c.active = true;
        broadcastZone(zone.id, { t: 'ev', k: 'chest', id: c.id, active: true });
      }
    }
    // loot expiry
    for (const loot of zone.loots.values()) {
      if (now >= loot.despawnAt) removeLoot(zone, loot.id, 0);
    }

    // snapshot — dead enemies are culled (clients learn deaths/revivals from
    // 'kill'/'e~' events), and clients with a backed-up socket skip a frame
    // instead of queueing unboundedly (backpressure guard).
    if (zone.players.size > 0) {
      const data = JSON.stringify({
        t: 's',
        // Server-clock timestamp for the client's interpolation timeline (shared/interp.js):
        // keying remote-entity buffers on when the state was TRUE rather than when it happened
        // to arrive is what makes remote motion immune to delivery jitter and backpressure
        // skips. Additive field — old clients ignore an unknown `ts`, so no PROTO bump
        // (same contract as `np` and `c` below).
        ts: now,
        p: [...zone.players].map((pid) => S.players.get(pid)).filter(Boolean).map((p) => [
          p.id, round2(p.x), round2(p.z), round2(p.rot), Math.round(p.hp), p.moving ? 1 : 0, p.dead ? 1 : 0, round2(p.elev || 0),
          p.climbing ? 1 : 0, // Locomotion P1: 9th element drives the remote climb POSE (PROTO 9)
          p.gliding ? 1 : 0,  // Locomotion P3: 10th element drives the remote GLIDE pose (PROTO 13)
          // ARM WEAPONS P2: 11th element drives the remote BLOCK GUARD pose (PROTO 26). The guard
          // was local-only — the one pose whose entire point is the arms, and nobody else could see
          // it go up. This is the RECONCILER half of the pair; the immediate half is the
          // transition-only {ev,k:'block'} broadcast in handleMove. A client that joined mid-guard,
          // or dropped that event under backpressure, converges here within one tick. Every clear
          // of p.blocking that does NOT broadcast (the stamina floor, the climb latch, the glide
          // clamp) relies on exactly this. See public/js/grip.js's closing section.
          p.blocking ? 1 : 0,
          p.sprinting ? 1 : 0,
        ]),
        e: zone.enemies.filter((e) => !e.dead).map((e) => {
          const row = [e.id, round2(e.x), round2(e.z), Math.round(e.hp)];
          // Up on a bridge or a deck: its height, 5th and only then. Appended, so an older client's
          // destructure is unaffected (it draws the mob on the ground beneath, as it always did).
          const h = mobHeightAt(zone.dungeon, e);
          if (h !== standHeightAt(zone.dungeon, e.x, e.z)) row.push(round2(h));
          return row;
        }),
        c: companionSnapshot(zone), // #43: hired sqwarriors (additive array — old clients ignore it)
        n: S.players.size,
        // Ambient patrol NPCs (#3): stream only the walkers, only when someone's here.
        // [id, x, z, moving] — moving is the authoritative walk/pause state so the
        // client's walk cycle never flickers between 10 Hz frames. Additive field —
        // old clients ignore an unknown `np`, so no PROTO bump.
        // LIVING DREY P2: a YIELDING walker (holding for a player in its path) is standing
        // still, so it must report moving:0 or the client keeps its legs cycling on the spot.
        np: zone.npcs.filter((nc) => nc.patrol).map((nc) => [nc.id, round2(nc.x), round2(nc.z), (nc.patrol.mode === 'walk' && !nc.patrol.yielding) ? 1 : 0]),
      });
      for (const pid of zone.players) {
        const sock = S.sockets.get(pid);
        if (sock && sock.readyState === sock.OPEN && sock.bufferedAmount < 65536) {
          sock.send(data);
        }
      }
    }
  }
}

// A boss somebody else just beat keeps you waiting ten minutes. Not when you stand in its lair with its quest in hand.
const BOSS_HURRY_MS = 30000;
function hurryBosses(zone, now) {
  for (const e of zone.enemies) {
    if (!e.dead || e.temporary || !ENEMY_TYPES[e.type].boss || e.type === 'longshadow' || e.respawnAt <= now + BOSS_HURRY_MS) continue;
    const who = [...zone.players].filter((id) => { const p = S.players.get(id); return p && wantsSlain(p.char, e.type); });
    if (!who.length) continue;
    e.respawnAt = now + BOSS_HURRY_MS;
    for (const id of who) sendTo(id, { t: 'toast', msg: `${ENEMY_TYPES[e.type].name} will be back in half a minute.` });
  }
}

// Build + send the noticeboard view: the shared pool of side jobs (each flagged
// `taken` if THIS squirrel is already on it) plus this squirrel's in-progress
// turn-ins. journalFull lets the client grey the Accept buttons when at 8 quests.
function sendBoard(p, npc) {
  refillBoard();
  const turnins = Object.entries(p.char.quests.active)
    .filter(([qid, st]) => {
      const d = activeDef(qid, st);
      // P12-1: an authored board quest carries its goal under `goal` (the code-def shape) rather
      // than flat on the def (the procedural side-job shape), so read both. `!d.giver` is new and
      // load-bearing: it is what keeps a giver-keyed quest off the board's turn-in list now that
      // an authored quest can be either.
      const kind = d && (d.goal?.kind ?? d.kind);
      return d && !d.chapter && !d.giver && ['kill', 'gather', 'deliverzone'].includes(kind);
    })
    .map(([qid, st]) => {
      const d = activeDef(qid, st);
      const g = d.goal || d, pay = d.reward || d;
      return { id: qid, name: d.name, n: st.n, need: d.goal?.n ?? d.n ?? 1, goal: { kind: g.kind, type: g.type, base: g.base, zone: g.zone, npc: g.npc }, acorns: pay.acorns | 0, xp: pay.xp | 0, ready: questReady(p.char, qid, st) };
    });
  sendTo(p.id, {
    t: 'board', npcId: npc.id,
    // P12-1: the three rotating side-jobs PLUS every authored board posting (an owner-authored
    // quest with no giver). Same row shape, so nothing on the client or the wire changes.
    // P2: `locked` is the `requires` sentence for a posting this squirrel cannot take yet —
    // optional, absent on every procedural side-job (they carry no prerequisites), and ADVISORY:
    // acceptQuest is the refusal. A stale client leaves the button live and gets the toast instead.
    // The jobs nearest your own level come first; a newcomer reads the ones they can finish.
    quests: [...boardQuests()].sort((a, b) => (p.char.level < 8 ? isStarterJob(b) - isStarterJob(a) : 0) || Math.abs(jobLevel(a) - p.char.level) - Math.abs(jobLevel(b) - p.char.level)).map((q) => {
      const lock = questLock(p.char, q);
      // What a sqwirl weighs a job by: where it is and what it pays (`goal` places it, ui.js jobFacts).
      const g = q.goal || q, pay = q.reward || q;
      return { id: q.id, name: q.name, text: q.text, taken: !!p.char.quests.active[q.id], locked: lock?.text,
        goal: { kind: g.kind, type: g.type, base: g.base, zone: g.zone, npc: g.npc }, acorns: pay.acorns | 0, xp: pay.xp | 0 };
    }),
    turnins,
    journalFull: Object.keys(p.char.quests.active).length >= 8,
  });
}

// Accept handler for the qaccept message. acceptQuest now toasts the reason on
// every outcome, and for board side-jobs we re-send the board so it refreshes in
// place (the job moves to "Your jobs", or a stale board after a server restart
// re-syncs) instead of the client closing blind.
// Periscope fast-travel (#10): warp to a zone you've already visited. Gated to
// visited zones reachable via the periscope (the surveyed adventure zones + the
// Drey hub) and only while you're somewhere safe, so it can't be a combat escape.
export function periTravel(p, toZoneId) {
  if (!ZONE_DEFS[toZoneId] || toZoneId === p.zone) return;
  // W-C: the ONE route that needs its own gate rather than relying on travel()'s. The success
  // toast below fires unconditionally after travel() returns, so a refusal inside travel() would
  // still tell the player "🔭 Traveled to …" while leaving them exactly where they stood.
  if (hollowClosedTo(p, toZoneId)) { refuseHollow(p); return; }
  // DOS-3 (HIGH): honor the SAME arrival lock the tick's portal-proximity check honors
  // (placeInZone sets p.portalLockUntil = now + 2500 on every placement). Without it the
  // periscope was unthrottled zone re-entry: every gate it does check ("destination visited",
  // "current zone safe !== false") passes forever when bouncing between two hub zones —
  // drey/glade/boughmarket/oakheart/roost are all safe:true — so `peritravel` ran at the full
  // 50 msg/s. Each call emits broadcastZone('pl') + broadcastZone('pj') (both O(players in
  // zone)) plus a freshly built + stringified full zonePayload. 12 sockets × 50/s into a
  // 150-player hub is ~180,000 ws.send() calls/s and ~15MB/s of JSON.stringify.
  const now = Date.now();
  if (now < p.portalLockUntil) {
    // Tell an honest double-clicker why nothing happened — but throttle the toast itself, or
    // the "you're going too fast" reply becomes its own 50/s send amplifier.
    if (now - p.lastPeriToastAt > 1000) {
      p.lastPeriToastAt = now;
      sendTo(p.id, { t: 'toast', msg: '🔭 Give the periscope a moment to refocus…' });
    }
    return;
  }
  if (!(p.char.visited || []).includes(toZoneId)) { sendTo(p.id, { t: 'toast', msg: "You haven't discovered that place yet." }); return; }
  const here = ZONE_DEFS[p.zone];
  // cozy treehouses: a GLIDE PERCH is the one place in the wild you may set off from. Reach and layer
  // are handleInteract's own (4 units, same layer), re-checked here, so a perch window left open is
  // not a ticket out of a fight you have since walked into.
  const fromPerch = atGlidePerch(p);
  if (here && here.safe === false && !fromPerch) { sendTo(p.id, { t: 'toast', msg: 'You can only use the periscope from somewhere safe.' }); return; }
  // W12-B (atlas F12): DESTINATION-GATE PARITY with the walk portals. The tick's portal loop
  // runs canLeaveZone before every travel(), so a walk portal refuses to drop you into a zone
  // where a boss fight is currently sealed — the periscope called travel() directly and sailed
  // straight in, teleporting a stranger into the middle of someone else's sealed encounter (and
  // out of a seal, in the theoretical case of a safe zone acquiring a bossLock). Same gate, same
  // toast, same 2s throttle the seal refusals use.
  const gate = canLeaveZone(p, toZoneId);
  if (!gate.ok) {
    const nowGate = Date.now();
    if (nowGate - (p.lastSealToastAt || 0) > 2000) {
      p.lastSealToastAt = nowGate;
      sendTo(p.id, { t: 'toast', msg: gate.msg });
    }
    return;
  }
  // cozy treehouses: a zone whose perch you have found sets you down ON the perch (its deck), the
  // way a flight path lands you at the flight master; every other trip arrives at the spawn as before.
  const land = perchLanding(p, toZoneId);
  if (land) travel(p, toZoneId, { tx: land.tx, ty: land.ty }, land.elev);
  else travel(p, toZoneId); // arrive at the destination's spawn
  sendTo(p.id, { t: 'toast', msg: land ? `🪶 Glided to the perch at ${ZONE_DEFS[toZoneId].name}.` : `${fromPerch ? '🪶 Glided' : '🔭 Traveled'} to ${ZONE_DEFS[toZoneId].name}.` });
}

// cozy treehouses — THE GLIDE PERCH's two server rules (STATION_DEFS kind 'flight').
// Is this squirrel standing at a perch in its own zone (handleInteract's reach and layer)?
function atGlidePerch(p) {
  const zone = S.zones.get(p.zone);
  return !!zone?.npcs.some((n) => n.def?.kind === 'flight' && Math.hypot(n.x - p.x, n.z - p.z) <= 4 && sameLayer(p.elev, n.elev));
}
// Where a trip to `toZoneId` sets this squirrel down when they have found that zone's perch: the
// perch station's own tile and the deck it stands on (the zone's live station, spawned at
// topHeightAt). Null when they have not, or the zone has no perch.
export function perchLanding(p, toZoneId) {
  if (!Array.isArray(p.char.perches) || !p.char.perches.includes(toZoneId)) return null;
  const st = S.zones.get(toZoneId)?.npcs.find((n) => n.def?.kind === 'flight');
  if (!st) return null;
  const { tx, ty } = worldToTile(st.x, st.z);
  return { tx, ty, elev: st.elev };
}

export function qAccept(p, id) {
  const def = questDef(id);
  const isBoardJob = !def || def.repeatable; // a side job, or a stale id → refresh the board
  acceptQuest(p, id);
  if (isBoardJob) {
    const npc = (S.zones.get(p.zone)?.npcs || []).find((n) => n.key === 'noticeboard');
    if (npc) sendBoard(p, npc);
  }
}

// TUTORIAL ONBOARDING §2.10 — beat 5 (`drill equip`). loot.js owns the slot resolution and returns
// whether a real, equippable item actually changed slots; this wrapper is the ONE place that
// success is observed, so the signal reads a server-side conclusion exactly like the other nine.
// Nothing to forge: a bad index, a non-equippable item or an empty slot all return false here.
// Same signature, same return value, same call sites (index.js's `equip` case and every internal
// caller) — the wrapper is transparent to all of them.
export function equipFromSlot(p, i) {
  if (!equipFromSlotRaw(p, i)) return false;
  drillProgress(p, 'equip');
  return true;
}

export { TICK_MS, unequipSlot, acceptQuest, turnInQuest, abandonQuest, pickProf, craft, craftStationsNear, salvage, handleTrade, surveyZones, ZONE_RUMORS };
// DOS-1/4: exported so the regression tests assert against the REAL limits rather than a
// hardcoded copy that could silently drift from them.
export { SAVE_COOLDOWN_MS, RESYNC_COOLDOWN_MS, CHEEK_TOGGLE_COOLDOWN_MS };
