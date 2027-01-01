
export const ASSET_SPEC_VERSION = 1;
export const SPEC_PRIMS = ['box', 'slab', 'plank', 'post', 'cylinder', 'sphere', 'cone', 'pyramid'];

const MAX_PARTS = 120;
const MAX_SIZE = 24;
const MIN_SIZE = 0.05;
const MAX_COORD = 30;

const isNum = (n) => typeof n === 'number' && isFinite(n);
const triple = (v, d) => {
  if (isNum(v)) return [v, v, v];
  if (Array.isArray(v) && v.length === 3 && v.every(isNum)) return v.slice();
  return d.slice();
};
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const HEX = /^#[0-9a-fA-F]{6}$/;

// Validate a spec without mutating it. Returns { ok, errors }.
export function validateAssetSpec(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object') return { ok: false, errors: ['spec must be an object'] };
  if (!Array.isArray(spec.parts) || spec.parts.length === 0) errors.push('spec.parts must be a non-empty array');
  if (Array.isArray(spec.parts) && spec.parts.length > MAX_PARTS) errors.push(`too many parts (max ${MAX_PARTS})`);
  (spec.parts || []).forEach((p, i) => {
    if (!p || typeof p !== 'object') { errors.push(`part[${i}] is not an object`); return; }
    if (!SPEC_PRIMS.includes(p.prim)) errors.push(`part[${i}].prim invalid: ${p.prim}`);
    if (p.color != null && !(typeof p.color === 'string' && HEX.test(p.color))) errors.push(`part[${i}].color must be #rrggbb`);
  });
  return { ok: errors.length === 0, errors };
}

// Coerce ANY object into a safe, renderable spec — clamping counts, sizes and coordinates,
// dropping invalid prims, normalising colors. This is the gate every LLM/dev-loop spec
// passes through before the engine builds it. Always returns a valid spec (never throws).
export function sanitizeAssetSpec(spec) {
  const src = spec && Array.isArray(spec.parts) ? spec.parts : [];
  const parts = [];
  for (const p of src.slice(0, MAX_PARTS)) {
    if (!p || !SPEC_PRIMS.includes(p.prim)) continue;
    const size = triple(p.size, [1, 1, 1]).map((n) => clamp(n, MIN_SIZE, MAX_SIZE));
    const pos = triple(p.pos, [0, 0, 0]).map((n) => clamp(n, -MAX_COORD, MAX_COORD));
    const rot = triple(p.rot, [0, 0, 0]).map((n) => clamp(n, -Math.PI * 2, Math.PI * 2));
    const color = typeof p.color === 'string' && HEX.test(p.color) ? p.color.toLowerCase() : '#b9b2a4';
    parts.push({ prim: p.prim, pos, size, rot, color });
  }
  if (!parts.length) parts.push({ prim: 'box', pos: [0, 0, 0], size: [1, 1, 1], rot: [0, 0, 0], color: '#b9b2a4' });
  return { v: ASSET_SPEC_VERSION, name: typeof spec?.name === 'string' ? spec.name.slice(0, 60) : 'custom asset', parts };
}

// The system prompt the in-app LLM (track A) is constrained with — kept here so the prompt
// and the validator can't drift apart.
export function assetSpecSystemPrompt() {
  return [
    'You design low-poly 3D assets for a cartoon squirrel game as a JSON "asset spec".',
    'Reply with ONLY a JSON object, no prose, of the form:',
    '{"name":"...","parts":[{"prim":"box","pos":[x,y,z],"size":[sx,sy,sz],"rot":[rx,ry,rz],"color":"#rrggbb"}]}',
    `Allowed prim values: ${SPEC_PRIMS.join(', ')}.`,
    'Units are tiles (~2 world units). y is up; the asset rests on y=0. rot is radians.',
    `Use at most ${MAX_PARTS} parts; sizes ${MIN_SIZE}–${MAX_SIZE}; keep it readable and charming.`,
  ].join('\n');
}
