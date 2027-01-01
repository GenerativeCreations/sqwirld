import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const { createSquirrel, applyGear } = await import('../public/js/actors.js'), GP = await import('../public/js/gearplus.js'), GC = await import('../public/js/gearcut.js'), { BASES } = await import('../shared/items.js');
let failed = 0, passed = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (c) passed++; else failed++; };
const bodies = Object.keys(BASES).filter((k) => BASES[k].slot === 'body' && !BASES[k].archetype), heavy = bodies.filter((k) => BASES[k].tier >= 4);
ok(heavy.every((k) => GP.hasTail(k) && GP.hasLeg(k)), `every body piece of tier 4 and up (${heavy.length}) goes on down the tail and plates the thigh: ${heavy.filter((k) => !GP.hasTail(k) || !GP.hasLeg(k)).join(', ') || 'none missing'}`);
const worn = (e) => { const out = []; e.group.traverse((o) => { if (o.isMesh && (o.userData.isGuard || o.userData.isHat || o.userData.isVest)) out.push(o); }); return out; };
const shapes = (m) => { const p = m.geometry.attributes.position, M = m.geometry.morphAttributes.position || []; return [p.array, ...M.map((q) => p.array.map((v, i) => v + q.array[i]))]; };

let left = 0, far = 0, torn = 0, loose = 0, checked = 0, unshared = 0, worst = 0, first = '';
for (const tail of [0, 1, 2, 3, 4, 5]) for (const id of bodies.filter(GP.hasTail)) {
  const e = createSquirrel({ tail, chonk: 5 }); applyGear(e, { b: [id, 2, 3] });
  const skins = shapes(e.tail).map((A) => { const q = []; for (let i = 0; i < 27 * 15; i++) q.push([A[i * 3], A[i * 3 + 1], A[i * 3 + 2]]); return q; });   // (the tail's own grid: sculpt.js tailGeo)
  for (const m of e.tail.children.filter((c) => c.userData.isGuard)) {
    if (m.morphTargetInfluences !== e.tail.morphTargetInfluences) unshared++;
    // (measured to the nearest knot of the tail's grid, which stands up to 0.25 apart on the outside of a tight curl)
    const S = shapes(m), n = S[0].length / 3; if (S.length !== skins.length) loose++;
    const gap = (k, i, w = k) => { let b = 9; for (const q of skins[k]) b = Math.min(b, (q[0] - S[w][i * 3]) ** 2 + (q[1] - S[w][i * 3 + 1]) ** 2 + (q[2] - S[w][i * 3 + 2]) ** 2); return Math.sqrt(b); };
    for (let i = 0; i < n; i += 23) for (let k = 0; k < S.length; k++) { checked++; const g = gap(k, i), g0 = k ? gap(0, i) : g; if (k && gap(k, i, 0) > g0 + 0.3) left++; if (g > g0 + 0.3) { far++; first ||= `${id} tail ${tail} bend ${k}: ${g0.toFixed(2)} to ${g.toFixed(2)}`; } worst = Math.max(worst, g - g0); }
    for (let k = 1; k < S.length; k++) for (let i = 0; i < n; i += 3) { const L = (A, a, b) => Math.hypot(A[a * 3] - A[b * 3], A[a * 3 + 1] - A[b * 3 + 1], A[a * 3 + 2] - A[b * 3 + 2]); if (L(S[k], i, i + 1) > L(S[0], i, i + 1) * 3 + 0.12) torn++; }
  }
}
ok(checked > 5000 && !far && !loose && !unshared, `the tail pieces follow the tail through every bend on all six tails (${checked} corners, at worst ${worst.toFixed(3)} further off than as built)${first ? ' :: ' + first : ''}`);
ok(left > 1000, `PROVEN-FAIL: the same pieces left as built would hang in the air when the tail bends (${left} corners)`);
ok(!torn, `no plate of them is pulled long by a bend (${torn})`);

let off = 0, sunk = 0, seen = 0;
for (const chonk of [0, 5, 10]) for (const id of bodies.filter(GP.hasLeg)) {
  const e = createSquirrel({ chonk }); applyGear(e, { b: [id, 2, 3] });
  for (const leg of [e.legL, e.legR]) {
    const s = leg.children.find((c) => c.userData.isHindLeg).geometry.attributes.position; let R = 0; for (let i = 0; i < s.count; i++) if (s.getY(i) > -0.1) R = Math.max(R, Math.hypot(s.getX(i), s.getY(i), s.getZ(i)));
    for (const m of leg.children.filter((c) => c.userData.isGuard)) { const p = m.geometry.attributes.position; let out = 0; for (let i = 0; i < p.count; i++) { seen++; const r = Math.hypot(p.getX(i), p.getY(i), p.getZ(i)); if (r > R + 0.26) off++; out = Math.max(out, r); } if (out < R * 0.8) sunk++; }
  }
}
ok(seen > 5000 && !off && !sunk, `the thigh plates lie on the thigh, slim to round (${seen} corners, ${off} too far off, ${sunk} pieces sunk in)`);

let heaviest = 0, who = '', dull = 0, shine = 0;
const hats = Object.keys(BASES).filter((k) => BASES[k].slot === 'head' && !BASES[k].archetype);
for (const b of bodies) for (const h of hats.filter((k) => BASES[k].tier === BASES[b].tier)) { const e = createSquirrel({}); applyGear(e, { h: [h, 3, 1], b: [b, 3, 1] }); let t = 0; for (const m of worn(e)) { t += m.geometry.attributes.position.count / 3; if (m.material.isMeshBasicMaterial) { shine++; if (m.castShadow) dull++; } } if (t > heaviest) { heaviest = t; who = `${h} + ${b}`; } }
ok(heaviest < 19000, `the heaviest suit is ${who} at ${heaviest} triangles (under 19000)`);
ok(shine > 6 && !dull, `what shines is unlit and throws no shadow (${shine})`);
{
  const e = createSquirrel({}); for (let i = 0; i < 4; i++) applyGear(e, { h: ['emberHelm', 2, 1], b: ['emberPlate', 2, 1] }); const n = worn(e).length;
  const f = createSquirrel({}); applyGear(f, { h: ['emberHelm', 2, 1], b: ['emberPlate', 2, 1] }); applyGear(e, {});
  ok(n === worn(f).length && worn(e).length === 0, `put on four times it is there once, and taken off it is gone (${n}, ${worn(e).length})`);
}
{
  const eared = hats.filter((h) => { const e = createSquirrel({}); applyGear(e, { h: [h, 2, 3] }); return e.head.children.some((c) => c.userData.isHatEars); });
  let showing = 0, still = 0, lost = 0, whole = 0;
  for (const h of eared) for (const ears of [0, 1, 2, 3]) for (const tufts of [0, 1]) {
    const e = createSquirrel({ ears, tufts }), f = e.faceMesh, D = f.morphTargetDictionary, all = f.geometry.attributes.position.count, M = f.geometry.morphAttributes.position[D.earL].array;
    const swings = (i) => Math.abs(M[i * 3]) + Math.abs(M[i * 3 + 1]) + Math.abs(M[i * 3 + 2]) > 1e-3, bare = Array.from({ length: all }, (_, i) => i).filter(swings).length; if (!bare) lost++;
    applyGear(e, { h: [h, 2, 3] }); const drawn = Array.from(f.geometry.index.array); showing += drawn.filter(swings).length; if (drawn.length < all * 0.3) whole++;
    const hat = e.head.children.find((c) => c.userData.isHatEars); f.morphTargetInfluences[D.earL] = 0.9; f.morphTargetInfluences[D.earR] = -0.3; hat.onBeforeRender(); if (hat.morphTargetInfluences[0] !== 0.9 || hat.morphTargetInfluences[1] !== -0.3) still++;
    applyGear(e, {}); if (f.geometry.index) lost++;
  }
  ok(eared.length === 9 && !showing && !still && !lost && !whole, `the ${eared.length} helmets with ears put the wearer's own away, eyes and mouth stay, the helmet's ears move for them, and the own ears come back after (${showing} corners showing, ${still} still, ${lost} lost)`);
}
void GC; console.log(`\n${failed ? '✗' : '✓'} ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
