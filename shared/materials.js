export const STRUCT_MATERIALS = [
  { id: 0, key: 'plank', label: '🪵 Wood plank', hex: 0x5a4028 },
  { id: 1, key: 'stone', label: '🪨 Stone', hex: 0x83796d },
  { id: 2, key: 'dirt', label: '🟫 Dirt trail', hex: 0x6e5436 },
  { id: 3, key: 'grate', label: '▦ Metal grate', hex: 0x3c4046 },
  { id: 4, key: 'rope', label: '🪢 Rope & plank', hex: 0x8a6a3e },
  { id: 5, key: 'pale', label: '🪟 Pale wood', hex: 0x9c7c4e },
];
export const MATERIAL_HEX = STRUCT_MATERIALS.map((m) => m.hex);
// Number of BUILT-IN struct materials, captured before any custom ids are appended (WP-E).
// Custom struct-material ids are allocated at or above this value so they never collide with —
// or overwrite — a built-in, and built-ins stay read-only in the palette editor.
export const STRUCT_BUILTIN_COUNT = STRUCT_MATERIALS.length;
// An unknown id (a newer custom this client hasn't fetched yet — the WP-E desync case) must
// degrade to a SAFE, defined color, never crash or render the id-0 "default" sentinel as black.
// != null (not `||`) so a legitimate hex of 0x000000 is preserved rather than swallowed.
const FALLBACK_STRUCT_HEX = 0x5a4028; // plank — the same neutral a plain deck already uses
export const materialHex = (id) => (MATERIAL_HEX[id] != null ? MATERIAL_HEX[id] : FALLBACK_STRUCT_HEX);

// Per-cell GROUND-floor materials (WP-A). Mirrors STRUCT_MATERIALS exactly, but for the
// floor band rather than the bridge/deck layer. A style id is stored in the optional
// dungeon.floorStyle (Uint8Array; absent = every floor uses the zone palette's floor color).
// It drives the floor InstancedMesh's per-instance COLOR — so many floor looks cost zero
// extra draw calls, the same trick bridgeStyle uses. Id 0 is ALWAYS "default": render with
// the zone palette's floor color exactly as before, so a zone with no floorStyle is
// byte- and pixel-identical to today.
export const FLOOR_MATERIALS = [
  { id: 0, key: 'default', label: '— palette floor', hex: 0x000000 }, // 0 = use pal.floor (never floorHex'd)
  { id: 1, key: 'grass', label: '🌿 Grass', hex: 0x4a7a34 },
  { id: 2, key: 'dirt', label: '🟫 Dirt', hex: 0x6e5436 },
  { id: 3, key: 'stone', label: '🪨 Stone', hex: 0x83796d },
  { id: 4, key: 'sand', label: '🏖️ Sand', hex: 0xc9b585 },
  { id: 5, key: 'moss', label: '🍀 Mossy stone', hex: 0x5c6b3a },
  { id: 6, key: 'snow', label: '❄️ Snow', hex: 0xdfe7ee },
  { id: 7, key: 'ash', label: '🌑 Ash', hex: 0x3a3538 },
  { id: 8, key: 'bark', label: '🌳 Bark', hex: 0x6b4a2b },
  { id: 9, key: 'amber', label: '🍯 Amber knothole', hex: 0xb0742e },
];
export const FLOOR_HEX = FLOOR_MATERIALS.map((m) => m.hex);
export const FLOOR_BUILTIN_COUNT = FLOOR_MATERIALS.length; // WP-E: custom floor ids start here
// Only meaningful for id>0; id 0 means "use the palette floor color" and callers guard on that.
// An UNKNOWN id (a custom floor material a stale client hasn't fetched — the WP-E desync case)
// degrades to a neutral visible ground color instead of the id-0 black sentinel or a crash.
// != null so id 0's legitimate 0x000000 is returned as-is (callers already guard id 0).
const FALLBACK_FLOOR_HEX = 0x8a8f7a; // muted neutral ground — reads as plausible floor, never black
export const floorHex = (id) => (FLOOR_HEX[id] != null ? FLOOR_HEX[id] : (id > 0 ? FALLBACK_FLOOR_HEX : FLOOR_HEX[0]));

// --- WP-E: global custom materials -----------------------------------------------------------
// Custom materials are a GLOBAL visual vocabulary (shared across every zone, like the built-ins —
// STRUCT_MATERIALS has never had per-zone variance), NOT per-zone data. They live in a server-held
// store (DATA_DIR/materials.json), are served like levels, and are merged OVER the hardcoded
// built-ins here at load on BOTH sides (server collision/CI + browser renderer/editor) so an id
// resolves to the same color everywhere. Built-ins are never touched; customs append above the
// built-in id range. Idempotent: re-applying replaces the previously-merged custom set, so a live
// `paletteupdated` broadcast can call this repeatedly without accumulating stale entries.
//
// `custom` shape: { floor: [{id,key,label,hex}], struct: [{id,key,label,hex}] } (either key optional).
// The arrays and *_HEX lookups are mutated IN PLACE (never reassigned) so every module that imported
// them by reference — editor pickers, world.js's materialHex/floorHex closures — sees the update.
export function applyCustomMaterials(custom) {
  const c = custom || {};
  // Drop any previously-merged customs back to the pristine built-in set (in place).
  STRUCT_MATERIALS.length = STRUCT_BUILTIN_COUNT;
  MATERIAL_HEX.length = STRUCT_BUILTIN_COUNT;
  FLOOR_MATERIALS.length = FLOOR_BUILTIN_COUNT;
  FLOOR_HEX.length = FLOOR_BUILTIN_COUNT;
  for (const m of Array.isArray(c.struct) ? c.struct : []) {
    if (!m || typeof m.id !== 'number' || m.id < STRUCT_BUILTIN_COUNT) continue; // never overwrite a built-in
    STRUCT_MATERIALS.push({ id: m.id, key: m.key || `custom-${m.id}`, label: m.label || `Material ${m.id}`, hex: m.hex | 0, custom: true });
    MATERIAL_HEX[m.id] = m.hex | 0; // indexed by id (may leave holes for deleted ids — materialHex falls back)
  }
  for (const m of Array.isArray(c.floor) ? c.floor : []) {
    if (!m || typeof m.id !== 'number' || m.id < FLOOR_BUILTIN_COUNT) continue;
    FLOOR_MATERIALS.push({ id: m.id, key: m.key || `custom-${m.id}`, label: m.label || `Floor ${m.id}`, hex: m.hex | 0, custom: true });
    FLOOR_HEX[m.id] = m.hex | 0;
  }
}
