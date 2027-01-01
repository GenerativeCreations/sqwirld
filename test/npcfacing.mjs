// NPC FACING regression test. Every static sqwirl NPC used to be hardcoded to
// rotation.y = Math.PI (face -z), so from the default camera you only ever saw
// their backs — they pointed at the backdrop regardless of where they stood.
// spawnNpc now turns each NPC to face the zone spawn (the town centre / where
// players arrive), with an authored poi.rot as a per-NPC override. This guards:
//   1. DEFAULT — an NPC turns toward the town centre, matching the player facing
//      convention rotation.y = atan2(dx, dz) (front = +z).
//   2. AUTHORABLE — an explicit numeric poi.rot wins over the computed default.
//   3. FALLBACK — with no dungeon/spawn known yet, it degrades to the old Math.PI
//      rather than throwing (a mid-load NPC still renders).
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

// entities.js pulls in hud.js → minimap.js, which touches the DOM at import (grabs the
// minimap canvas + wires a wheel listener). Shim just enough that the module graph loads
// headless — npcFacing itself is pure (position + dungeon in, yaw out), no DOM.
const noop = () => {};
// A callable, infinitely-chainable stub: every property access and every call returns
// itself, so el('x').getContext('2d'), el('y').classList.toggle(...), addEventListener(...)
// all no-op without throwing during minimap.js's import-time DOM setup.
const fakeEl = new Proxy(function () {}, { get: () => fakeEl, apply: () => fakeEl });
globalThis.window = globalThis.window || {};
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem: noop };
globalThis.document = globalThis.document || { getElementById: () => fakeEl, addEventListener: noop, hidden: false };

const { npcFacing } = await import('../public/js/entities.js');
const { tileToWorld } = await import('../shared/dungeon.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// A town centred on tile (49,49) — Drey's spawn — with two NPCs on opposite sides.
const spawn = { tx: 49, ty: 49 };
const centre = tileToWorld(spawn.tx, spawn.ty);
const dungeon = { spawn, pois: { npcs: { captain: { tx: 51, ty: 51 }, merchant: { tx: 24, ty: 52 } } } };

// An NPC standing SOUTH-EAST of the centre must turn back toward it (NW), and one to
// the WEST must turn back east — i.e. the computed yaw equals atan2(dx,dz) toward centre.
for (const [key, wx, wz] of [['captain', centre.x + 6, centre.z + 6], ['merchant', centre.x - 40, centre.z + 3]]) {
  const n = { key, x: wx, z: wz };
  const want = Math.atan2(centre.x - wx, centre.z - wz);
  ok(near(npcFacing(n, dungeon), want), `${key} faces the town centre (yaw ${want.toFixed(3)})`);
}

// Not everyone facing the same fixed direction — the old bug was one constant for all.
const a = npcFacing({ key: 'captain', x: centre.x + 6, z: centre.z + 6 }, dungeon);
const b = npcFacing({ key: 'merchant', x: centre.x - 40, z: centre.z + 3 }, dungeon);
ok(!near(a, b, 0.2), 'NPCs on opposite sides face different ways (not one hardcoded constant)');

// AUTHORABLE: an explicit poi.rot overrides the computed default.
const authored = { spawn, pois: { npcs: { hazel: { tx: 52, ty: 42, rot: 0.75 } } } };
ok(near(npcFacing({ key: 'hazel', x: 999, z: 999 }, authored), 0.75), 'authored poi.rot overrides the default');

// FALLBACK: no dungeon → old Math.PI, no throw.
ok(near(npcFacing({ key: 'x', x: 1, z: 1 }, null), Math.PI), 'falls back to Math.PI when no dungeon is known');
// An NPC standing exactly on the spawn has no direction to face → fallback, not NaN.
ok(near(npcFacing({ key: 'onspawn', x: centre.x, z: centre.z }, dungeon), Math.PI), 'degenerate (on the spawn) falls back cleanly');

console.log(failed ? `\nnpcfacing: ${failed} FAILED` : '\nnpcfacing: all passed');
process.exit(failed ? 1 : 0);
