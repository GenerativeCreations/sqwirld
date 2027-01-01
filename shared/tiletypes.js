// WP-B — custom tile TYPES. A tile type couples a ground cell's LOOK to its WALKABILITY
// (and an optional surface rise/sink), unlike floorStyle/bridgeStyle which are cosmetic
// only. Runs in both Node (server collision + CI) and the browser (renderer + editor).
//
// The per-zone registry lives in the level document as `dungeon.tileTypes` — an array of
//   { id, key, label, walkable, heightDelta, materialId, hex, climbable?, climbTop? }
// entries (id >= 1; 0 is the implicit "plain floor/wall" that every existing cell already
// is). A per-cell `dungeon.tileType` Uint8Array holds an id per cell (0 = plain). The
// resolution + collision helpers live in shared/dungeon.js next to the rest of collision.
//
// Locomotion Phase 1 (climbing) adds two OPTIONAL registry fields — `climbable` (bool) and
// `climbTop` (world-Y the climb column rises to; absent = auto, the tallest adjacent
// walkable layer). Tree world v2 adds a third, `trunkH`: how tall the trunk is DRAWN over its
// foot, apart from where the climb ends (tree-world F15: a tall oak with a low first limb), and the
// climb now leaves at every limb it passes (shared/dungeon.js climbExitsUp). Both are sparse: leveledit only writes `climbable` when true and
// `climbTop` when finite, so a non-climbable type serializes byte-identically to before the
// field existed, and an untyped/unedited zone carries no tileTypes at all. A climbable type's
// WALL FACE is what you scale — see climbColumnAt/isClimbable in shared/dungeon.js.
//
// These STARTER types are the day-one palette the editor offers. They are NOT baked into
// any zone — the editor copies the ones the owner actually paints into that zone's
// tileTypes registry (assigning a stable id then), so an unedited zone carries none and
// serializes exactly as before. Authored the same hardcoded way STRUCT_MATERIALS was.
//
// WP-C — TILE GAMEPLAY FLAGS. Two OPTIONAL, SPARSE registry fields join climbable/climbTop:
//   `damage`   — dmg/sec applied continuously while a player stands on this cell's own ground
//                layer (server-authoritative, routed through damagePlayer as an env hit — see
//                server/game.js tick()). Absent/0 = harmless.
//   `slowMult` — a move-speed multiplier (<1 = slower) the CLIENT predicts and the server
//                clamp enforces from the same layer-gated tile, so the two never rubber-band
//                (HZ-SlowDesync — the reason WP-C1 bumps PROTO). Absent/1 = normal speed.
// Both are sparse like climbable (leveledit writes them only when non-default), so a pre-WP-C
// or unedited zone's registry serializes byte-identically and LEVEL_FORMAT_VERSION stays 2.
//
// Anti-grief rails (HZ-Grief): `damage` is clamped to [0, TILE_DAMAGE_MAX] so even a
// walkable damage-carpet across the only path is escapable, never an instakill wall (the real
// trust boundary is owner-only editing; this cap is defence in depth). `slowMult` is clamped to
// [TILE_SLOW_MIN, 1] — a hazard can slow you to a crawl but never freeze you solid or, via a
// bad/hostile def, speed you up.
export const TILE_DAMAGE_MAX = 25;   // dmg/sec ceiling per hazard tile
export const TILE_SLOW_MIN = 0.1;    // slowest a tile may make you (10% speed)

// A `heightDelta` lets a walkable type sit a little above (rubble mound) or below (a walkable
// mud sink) the base ground; a non-walkable type's delta is inert (you never stand on it).
export const STARTER_TILE_TYPES = [
  { key: 'water',    label: '💧 Water',      walkable: false, heightDelta: 0,   materialId: 0, hex: 0x2f6f9f },
  { key: 'mud',      label: '🟤 Mud',        walkable: true,  heightDelta: -0.25, materialId: 0, hex: 0x5a4630, slowMult: 0.8 }, // WP-C: mud already sinks via heightDelta — a mild drag makes it read as sticky, not just low
  { key: 'rubble',   label: '🪨 Rubble',     walkable: true,  heightDelta: 0.25,  materialId: 0, hex: 0x7c756b },
  { key: 'glowmoss', label: '🌟 Glow-moss',  walkable: true,  heightDelta: 0,   materialId: 0, hex: 0x6fd08a },
  // WP-C — day-one hazard palette. ember/thorn deal continuous damage while stood on; honey
  // drags you to half speed. All walkable (you stand ON them to be hurt/slowed), all sparse.
  { key: 'ember',    label: '🔥 Embers',     walkable: true,  heightDelta: 0,   materialId: 0, hex: 0xc23a1f, damage: 8 },
  { key: 'thorn',    label: '🌵 Thorns',     walkable: true,  heightDelta: 0,   materialId: 0, hex: 0x6b7c3a, damage: 4 },
  { key: 'honey',    label: '🍯 Honey',      walkable: true,  heightDelta: 0,   materialId: 0, hex: 0xd79a24, slowMult: 0.5 },
  // Locomotion Phase 1 — day-one climb surfaces. Non-walkable (their face is a wall you can't
  // stand on) but `climbable`: paint a column of these up a trunk footprint and a squirrel can
  // latch and scale it. climbTop auto-resolves to the tallest adjacent deck/branch (a bark
  // column beside an L2 deck climbs to that deck), so no per-type height authoring is needed.
  { key: 'bark',     label: '🌳 Tree bark',  walkable: false, heightDelta: 0,   materialId: 0, hex: 0x6b4a2b, climbable: true },
  { key: 'vine',     label: '🌿 Climbing vine', walkable: false, heightDelta: 0, materialId: 0, hex: 0x4c7a3a, climbable: true },
  // W10-B/E9 — CRAG: the stone cousin of bark, for the Stonebough Spur's cliff climbs (the Scarp).
  // A non-walkable climbable rock face — paint a column up a cliff and a squirrel scales it exactly
  // as it does bark (climbTop auto-resolves to the ledge above). No new climb code, per E9.
  { key: 'crag',     label: '🪨 Crag',       walkable: false, heightDelta: 0,   materialId: 0, hex: 0x8a8790, climbable: true },
];

// The color a typed cell renders with: an explicit materialId (>0) borrows a FLOOR_MATERIALS
// hex so the two systems share a vocabulary; otherwise the type's own hex. Kept here so the
// renderer and any future consumer resolve it identically. `floorHexFn` is materials.js's
// floorHex, passed in to avoid a shared/materials <-> shared/tiletypes import cycle risk.
export function tileTypeHex(def, floorHexFn) {
  if (!def) return null;
  if (def.materialId && floorHexFn) return floorHexFn(def.materialId);
  return def.hex != null ? def.hex : 0x888888;
}
