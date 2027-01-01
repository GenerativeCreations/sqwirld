// WP-4A: shared mutable state, hoisted out of main.js so net/entities/hud/minimap/fx
// can all read and write the SAME live references instead of each closing over their
// own stale copy.
//
// Two exports:
//  - `store` — every value that gets REASSIGNED (not just mutated) from more than one
//    module (myId, joined, dungeon, zoneMeshes, minimapBase, worldSeed, currentZoneId,
//    currentZoneLv, nodeTypesInZone, acornMeshes, latestQuestMarkers, trackedQuestId,
//    dreyCarvings), plus the entity registries (Maps) and per-frame FX arrays every
//    module reads/writes, plus `me` and `depthsState` (objects that are only ever
//    mutated in place, but are grouped here since everything else that touches them
//    lives in this object too). Assign via `store.dungeon = x`, never destructure a
//    bare binding and reassign it — a bare `let` re-exported from another module can't
//    be reassigned by an importer, only read (see WP-4A plan HZ-4A-3).
//  - `charState` — the player's own account state (inventory/equip/quests/professions).
//    Never reassigned as a WHOLE object (only its properties change), so it doesn't
//    have the same hazard — importers can safely hold one destructured reference to it
//    for the module's lifetime. Most modules import it aliased back to `state` (its
//    original name in main.js) to keep the diff mechanical.
import { heightAtWorld, resolveHeight } from '/shared/dungeon.js';
import { createPlayoutClock } from '/shared/interp.js';

// The remote-entity playout clock (shared/interp.js): net.js's snapshot ingest observes
// every server timestamp; main.js's render loop advances it each frame and samples the
// per-entity buffers at the time it returns; entities.js stamps spawn-seed samples into
// the same time domain via estNow(). One clock per connection — every remote shares the
// snapshot cadence. Lives here (not net.js) because net→entities is already an edge and
// entities also needs the clock; state.js is the shared home that closes no cycle.
export const playout = createPlayoutClock();

export const store = {
  // connection / identity
  myId: 0,
  joined: false,
  worldSeed: 0,

  // current zone
  dungeon: null,       // current zone's generated dungeon
  zoneMeshes: null,
  minimapBase: null,
  currentZoneId: 'drey',
  // LP2: last-known level version per zone (from a 'zone' payload's `lv` or a live
  // 'zoneupdated' broadcast) — lets a zone ENTRY detect a stale cached baked level
  // (edited while we were elsewhere) and refetch before building, and lets the zone
  // we're currently standing in ignore stale/duplicate 'zoneupdated' broadcasts. Zones
  // never baked/edited simply stay at 0.
  knownLevelLv: new Map(),
  currentZoneLv: 0,
  nodeTypesInZone: new Set(),
  // W8 (world map): this account's discovered-zone ids, mirrored off every zone
  // payload's additive `visited` field (loadZone). Drives the World Map's
  // visited-vs-unknown shading. Seeded with the current zone on the first load.
  visited: [],

  // local player
  me: {
    x: 0, z: 0, y: 0, rot: 0, moving: false, dead: false,
    hp: 60, maxHp: 60, level: 1, name: '', moveSpeedBonus: 0,
    // #36: xp into the current level / needed for the next — mirrored off the 'stats' message
    // (hud.updateStatsUI) so the Character Specs sheet can show progression without a wire change.
    xp: 0, xpNext: 60,
    // Acorn-throw ammo gate (HZ-D resolved): mirrored off 'stats'/'inv' so trySendAbility can
    // reject a doomed cast client-side before it ever hits the network.
    acorns: 0,
    // W11-E1: kills left the top stat bar, but the server still sends the count on every
    // 'stats' message — mirrored here so anything that wants to show it later (Specs sheet,
    // a panel) reads live state rather than needing a wire change to get it back.
    kills: 0,
    entity: null, tag: null, attackAnimT: 1,
    jumpY: 0, jumpVel: 0, jumping: false, // vertical hop offset (jump is purely additive)
    leaping: false, leapVx: 0, leapVz: 0, leapStart: 0, leapFlight: 0, leapPhase: 0, leapLandedAt: 0, // LEAP: the jump given a direction (main.js launch) — the impulse, the pose clock (0 → 1) and the touchdown stamp its blend-out reads
    climbing: false, climbDir: 0, // Locomotion P1: latched-climb state (server-authoritative; client predicts elev)
    burrowDash: false, // WP-4F: main10's turn-in unlock, read off the 'stats' message
    // THE TREE CALLING: a tree squirrel (the 'treeform' unlock), read off 'stats'/welcome. Only a
    // tree squirrel opens its wings (main.js glide entry). The two pending flags are the
    // transformation's client half, armed by net.js when the flag flips live: the membrane's
    // first unfurl gets a burst of down, and the title card waits for the landing.
    treeForm: false, treeBurstPending: false, treeCardPending: false,
    // WP-5D: hold-to-block state (read from the block key each frame, sent as the move
    // d-array's 6th element, and drives the tuck pose in animateSquirrel).
    blocking: false,
    // WP-5C: ability animation — abilityAnimT eases 0→1 while a pose plays; abilityKind
    // selects which pose (tailsweep spin / bellyflop / bite lunge) in animateSquirrel.
    abilityAnimT: 1, abilityKind: null,
    // #18 emotes: emoteKind selects the social pose (dance/wave/bow/sit/cheer) in animateSquirrel;
    // emoteT is the elapsed seconds the render loop feeds the pose. Timed emotes auto-clear past
    // their duration; 'sit' persists until movement/action clears it (locally + server-confirmed).
    emoteKind: null, emoteT: 0,
    // WP-5G: attack/ability aim-ease target — main.js eases `rot` toward this over
    // ~140ms instead of snapping (see the aim-ease block in animate()).
    aimRotTarget: undefined, aimRotUntil: 0,
  },
  // WP-5D: performance.now() of the last blocked hit — net.js sets it off the hit ev's
  // `blocked` flag; main.js's animate() loop flashes the shield rim for a short window.
  shieldFlashAt: 0,
  // decaying screen-shake amplitude (taking damage) — written from net.js's
  // handleEvent ('hit'/'bonk' cases), read + decayed every frame by main.js's
  // animate() loop.
  camShake: 0,
  // YOUR SQWIRL ON SCREEN: {left, right, top, bottom} in viewport px, written every frame by
  // main.js's measureSelfScreen (hudlayout.js selfBox) and read by ui.js's toast layout, which keeps
  // the stack off it. null when there is no squirrel to keep clear of (pre-join, the editor).
  meScreen: null,
  // names you've /muted. X-10: a CACHE of the server's char.muted, not the list itself —
  // main.js's chat-command handler adds/removes optimistically for instant local filtering, and
  // net.js's `muted` frame (sent on join and after every /mute//unmute) overwrites it with the
  // authoritative copy. Read by net.js's handleChat and handleWhisper.
  mutedPlayers: new Set(),
  // camera cinematics read + decayed every frame by main.js's animate() loop. introZoom is set by
  // title.js startIntroZoom and cleared by main.js's own wheel/pinch-zoom handlers (which cancel an
  // in-progress intro zoom on manual input).
  introZoom: null, // { from, to, t0, dur } while animating, else null
  // Nothing in the game sets vistaSweep (title.js's old startVistaSweep was never called and is
  // gone). The trailer pipeline does: scripts/trailer/pilot.mjs `orbit` writes it to get a seamless
  // eased 360° camera loop, so main.js's read of it stays.
  vistaSweep: null, // { start, dur, fromYaw } while animating, else null

  // entity registries
  remotePlayers: new Map(),
  companions: new Map(), // #43: hired sqwarrior companions (server-driven `co` + snapshot `c`)
  enemies: new Map(),
  npcs: new Map(),
  loots: new Map(),
  nodes: new Map(),
  chests: new Map(),
  tempPortals: new Map(), // WP-2E: server-driven temp return portals ({t:'tport'} + zonePayload.tports)
  acornIndex: new Map(),
  acornMeshes: { normal: null, golden: null },

  // per-frame FX pools — spawned from fx.js/entities.js/net.js, animated in main.js's
  // animate() loop.
  effects: [],
  bonkPulses: [], // #41 friendly-slap squash pulses: { group, t } eased in the render loop
  projectiles: [], // in-flight ranged-attack visuals
  boomerangs: [], // in-flight boomerang arcs (sweep out + return)

  // WP-3A: the latest per-NPC quest-marker states from the server (see
  // entities.js applyQuestMarkers), mirrored here so the minimap's gold !/? layer can
  // read the SAME data the in-world 3D markers use (HZ-2 — no duplicate logic).
  latestQuestMarkers: {},
  // WP-3A/3B: the id of the ONE quest the tracker/minimap locator follows.
  trackedQuestId: null,

  // Player carvings on the Great Oak (drey).
  dreyCarvings: [],

  // Endless Depths HUD cluster (WP-2B, #12) — landing/deepest readout, affix + Daily
  // Dive chips, and the Dare button state.
  depthsState: { landing: null, deepestSession: 0, affix: null, wardenDown: false, dareStacks: 0, diveBonus: 1, deepest: 0 },
};

// The player's OWN account state — inventory/equip/quests/professions/etc. Distinct
// from `store` above: this object's IDENTITY never changes (only its properties do),
// so it has none of the cross-module reassignment hazard. Kept as its own export
// (rather than nested in `store`) since it's a conceptually different thing — "what my
// squirrel owns" vs. "what the world/net layer is doing right now".
export const charState = {
  inv: new Array(20).fill(null),
  equip: {},
  // WP-5A: per-level max stamina, set from the 'stats' message (hud.updateStatsUI).
  // Defaults to the old flat cap so the bar is sane before the first stats payload /
  // if an older server omits the field.
  maxStamina: 100,
  // The thin-air stamina-regen multiplier from the 'stats' message (hud.updateStatsUI); 1 everywhere
  // but a thin-air bough of the Endless Climb.
  staminaRegen: 1,
  quests: { active: [], done: 0, chapter: 0 },
  profs: { picked: [] },
  myLook: {},
  hotbarMap: [],
  buyback: [], // recently-sold items you can repurchase at a vendor
  nearShop: false,
  nearBank: false,
  inTrade: false,
  // CHEEK CARGO: this character's server-persisted opt-in to cargo-driven cheeks (⚙ Settings).
  // Mirrored off `welcome` and the server's echo — the checkbox renders from here, and the server
  // owns the bit. Defaults true so an absent field (older server, dropped payload) reads as ON.
  cheekCargo: true,
};

// Shared entity-placement helpers — every spawnX function (entities.js) and a few
// FX/minimap functions need "what height does this x/z sit at right now", which
// depends on `store.dungeon`. Centralized here (rather than duplicated per-module) so
// entities.js/fx.js/minimap.js/net.js all agree on the same one definition.
export function entityY(x, z) {
  return store.dungeon ? heightAtWorld(store.dungeon, x, z) : 0;
}

// TREE WORLD V2 (F32): a chest or node the server put on a LAYER (its `elev`) is drawn on that
// layer of its tile (the one nearest it), so the chest in the nest is drawn in the nest. With no
// elev it is entityY, the ground, as it always was.
export function anchorY(x, z, elev) {
  const ground = entityY(x, z);
  if (!store.dungeon || !Number.isFinite(elev) || Math.abs(elev - ground) < 1e-6) return ground; // on the ground: drawn exactly as before
  return resolveHeight(store.dungeon, x, z, elev) ?? ground;
}

// NPCs/stations stand on the TOP layer (the deck) when one exists.
export function deckY(x, z) {
  return store.dungeon ? (resolveHeight(store.dungeon, x, z, 999) ?? 0) : 0;
}
