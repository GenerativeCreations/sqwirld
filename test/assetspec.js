// Checks for the declarative asset spec: validation, and the sanitizer that every
// LLM / dev-loop spec must pass through before the engine renders it.
// Run: node test/assetspec.js
import { validateAssetSpec, sanitizeAssetSpec, SPEC_PRIMS, ASSET_SPEC_VERSION } from '../shared/assetspec.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } };

// --- validation ---
ok(validateAssetSpec({ parts: [{ prim: 'box' }] }).ok, 'a one-box spec validates');
ok(!validateAssetSpec({ parts: [] }).ok, 'an empty parts list is rejected');
ok(!validateAssetSpec({ parts: [{ prim: 'banana' }] }).ok, 'an unknown prim is rejected');
ok(!validateAssetSpec({ parts: [{ prim: 'box', color: 'red' }] }).ok, 'a non-hex color is rejected');
ok(!validateAssetSpec(null).ok, 'null is rejected');
ok(SPEC_PRIMS.includes('cylinder') && SPEC_PRIMS.includes('pyramid'), 'the prim vocabulary is exported');

// --- sanitizer (never throws, always returns a valid spec) ---
const dirty = { name: 'x'.repeat(200), parts: [
  { prim: 'box', pos: [999, 0, 0], size: 50, color: 'nope' }, // out-of-range, bad color
  { prim: 'evil', pos: [0, 0, 0] },                            // dropped (bad prim)
  { prim: 'sphere', size: [0.001, 1, 1] },                     // size clamped up
] };
const clean = sanitizeAssetSpec(dirty);
ok(validateAssetSpec(clean).ok, 'sanitized output always validates');
ok(clean.v === ASSET_SPEC_VERSION, 'sanitized spec carries the version');
ok(clean.name.length <= 60, 'name is truncated');
ok(clean.parts.length === 2, 'invalid prims are dropped');
ok(clean.parts[0].pos[0] <= 30 && clean.parts[0].size[0] <= 24, 'coords + sizes are clamped');
ok(clean.parts[0].color === '#b9b2a4', 'a bad color falls back to the default');
ok(clean.parts[1].size[0] >= 0.05, 'tiny sizes are clamped up to the minimum');
ok(sanitizeAssetSpec({}).parts.length === 1, 'an empty spec yields a safe single-box fallback');
ok(sanitizeAssetSpec(null).parts.length === 1, 'null yields a safe fallback (never throws)');

console.log(failures === 0 ? 'ASSETSPEC PASS' : `ASSETSPEC FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
