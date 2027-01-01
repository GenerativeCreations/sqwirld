// X-8 · LIE-DOWN CURL — "when you lie down, your tail should curl around you in a ball."
//
// The lie-down itself already existed: the persistent `sleep` emote and the long-idle `curlnap`
// (server/game.js PERSISTENT_EMOTES), both replicated over the existing 'emote' ev and both
// cleared by clearEmote() on any real action — flows.js covers that wire behaviour. What was
// WRONG was the pose, and a pose bug is invisible to a wire test, so this file measures the curl
// against the REAL tail geometry the client builds (public/js/actors.js createSquirrel), for
// every tail style.
//
// PROVEN-FAIL FIRST: section 2 applies the SHIPPED (pre-X-8) pose numbers and asserts they are
// broken — every tail style's tail sinks below the floor and its tip points away from the body
// instead of around it. Section 3 then asserts the new curl fixes exactly those measurements, so
// the test cannot pass vacuously.
//
// PR #96 (tufted tails) changed the curve tables the curl was originally fitted against, and this
// test did exactly its job: it failed loudly on the merge — the plume's tip finished overhead at
// body-local y 0.959 on chonk 0/5/10 — rather than silently shipping a tail through the ground.
// X-11 retuned the POSE to the new geometry (never the reverse: actors.js is the approved shape)
// and extended the bands here to the sixth style, 'curved', which #96 introduced. The floor and
// chest-height bands themselves are UNCHANGED — only the style list grew and the section-2 splay
// tally was recalibrated, both documented at their sites.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

const { createSquirrel } = await import('../public/js/actors.js');
const { tailRest } = await import('../shared/facegeom.js');
const { applyTailShape } = await import('../public/js/armpose.js');
const { trunkSdf, headSdf, NECK, HEAD_POP } = await import('../shared/sqwirlform.js');
const { TAIL_REST, CURL, CURL_IN_S, CURL_OUT_S, stepCurlEase, applyRestCurl, applyRestPose, curlBodyScale } =
  await import('../public/js/restpose.js');
const THREE = await import('../public/vendor/three/three.module.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// All SIX styles — 'curved' (5) arrived with the tufted rebuild and never existed when the curl
// was first fitted. Order and names mirror ui.js TAIL_OPTIONS.
const TAIL_STYLES = [[0, 'classic'], [1, 'bushy'], [2, 'skinny'], [3, 'fluffy'], [4, 'plume'], [5, 'curved']];


const makeSq = (tail, chonk = 5, cheeks = 5) =>
  createSquirrel({ fur: 2, belly: 0, eyes: 0, ears: 1, tail, patch: 0, chonk, cheeks });

// The per-frame reset main.js's animateSquirrel does before any pose branch runs, plus the
// neutral base the emote branch establishes. Every pose helper below starts from here.
function resetFrame(e) {
  e.tail.scale.set(1, 1, 1);
  const tr = e.tailRest || TAIL_REST; // X-15: per-body pivot, exactly as main.js resets it
  e.tail.position.set(tr.x, tr.y, tr.z);
  e.tail.rotation.set(0, 0, 0);
  e.body.position.set(0, 0, 0);
  e.body.rotation.set(0, 0, 0);
  e.body.scale.set(1, 1, 1);
}

// The SHIPPED pre-X-8 sleep pose, verbatim, as the proven-fail baseline.
function poseShipped(e, ease = 1, t = 3) {
  resetFrame(e);
  // X-15: resetFrame now plants the tail at this BODY's pivot, but the pre-X-8 rig had one fixed
  // pivot for every chonk. Pin it back to the historical value — a proven-fail baseline has to be
  // the thing that actually shipped, not the old pose re-measured on today's rig, or section 3's
  // per-style hug comparison quietly drifts every time the pivot moves.
  e.tail.position.set(0, 0.18, -0.3);
  e.body.rotation.z = 1.48 * ease;
  e.body.rotation.x = 0.1 * ease;
  e.body.position.y = 0.34 * ease + Math.sin(t * 1.1) * 0.02;
  e.body.scale.set(1 + 0.06 * ease, 1 - 0.06 * ease, 1 + 0.1 * ease);
  e.tail.rotation.set(1.35 * ease, 0, 0.35 * ease + Math.sin(t * 1.1) * 0.04);
  e.tail.scale.set(1 + 0.18 * ease, 1 + 0.18 * ease, 1 + 0.18 * ease);
}

const poseCurl = (e, curl = 1, t = 3) => { resetFrame(e); applyRestCurl(e, curl, t); };

// ---- geometry probes, all of the sqwirl as drawn ----------------------------
// the pose, fully settled: `v` 0 the ball, 1 the sprawl
function nap(e, v = 0, ease = 1, t = 0) {
  resetFrame(e); e.restVariant = undefined;
  applyRestPose(e, ease, t, v);
  for (let i = 0; i < 60; i++) applyTailShape(e, 0, 0);   // (its slimness eases in over a few frames)
  e.head.rotation.set(e.napNod || 0, 0, 0);               // (face.js updateFace)
  e.group.updateMatrixWorld(true);
  return e;
}
const _v = new THREE.Vector3();
// every vertex of a mesh in the world, morphs applied. Yields ONE reused vector: read it, do not keep it.
function* drawn(mesh, step = 1) { const n = mesh.geometry.attributes.position.count; for (let i = 0; i < n; i += step) yield mesh.getVertexPosition(i, _v).applyMatrix4(mesh.matrixWorld); }
const lowest = (mesh) => { let y = Infinity; for (const v of drawn(mesh)) y = Math.min(y, v.y); return y; };
const inv = (o) => new THREE.Matrix4().copy(o.matrixWorld).invert();
// How deep a world point is in the head, or in the trunk: negative inside, in body units. (The head is written in its own
// frame about the neck; the trunk's thickness is its chonk's, so its field is asked at the slim-to-round scale it was built.)
const headDepth = (e) => { const m = inv(e.head); return (w) => { const q = w.clone().applyMatrix4(m); return headSdf([q.x * HEAD_POP + NECK.x, q.y * HEAD_POP + NECK.y, q.z * HEAD_POP + NECK.z]); }; };
// the ground outline of the whole ball: its long side over its short one, over every heading
function outline(e) {
  const pts = [];
  for (const m of [e.trunk, e.headMesh, e.tail]) for (const v of drawn(m, 3)) pts.push([v.x, v.z]);
  let lo = Infinity, hi = 0;
  for (let k = 0; k < 36; k++) { const a = k / 36 * Math.PI, c = Math.cos(a), q = Math.sin(a); let mn = Infinity, mx = -Infinity; for (const [x, z] of pts) { const d = x * c + z * q; mn = Math.min(mn, d); mx = Math.max(mx, d); } lo = Math.min(lo, mx - mn); hi = Math.max(hi, mx - mn); }
  return { long: hi, short: lo, aspect: hi / lo };
}
// how much of the tail lies on the belly's side of the body, where a curled sqwirl keeps it: 0 trailing behind, 1 all round in front
function round(e) { const m = inv(e.body); let f = 0, n = 0; for (const v of drawn(e.tail)) { n++; if (v.applyMatrix4(m).z > 0) f++; } return f / n; }
const toNose = (e) => { const nose = e.head.localToWorld(new THREE.Vector3(0, -0.06, 0.34)); let d = Infinity; for (const v of drawn(e.tail)) d = Math.min(d, v.distanceTo(nose)); return d; };

// ---- 1. the duplicated rest constant can't drift ---------------------------
console.log('X-8 restcurl: 1. the tail pivot contract — one rule, three consumers');
{
  // X-15: the pivot rides bodyW past the midpoint, so there are now THREE places that have to
  // agree — shared/facegeom.js's rule, the pivot createSquirrel actually plants, and the value it
  // stamps on the entity for main.js's per-frame reset. Checked at every chonk, not just one.
  for (const chonk of [0, 3, 5, 7, 10]) {
    const e = makeSq(0, chonk);
    const r = tailRest(chonk);
    ok(near(e.tail.position.x, r.x) && near(e.tail.position.y, r.y) && near(e.tail.position.z, r.z),
      `chonk ${chonk}: createSquirrel plants the tail at tailRest() (${r.x}, ${r.y}, ${r.z.toFixed(3)})`);
    ok(e.tailRest && near(e.tailRest.z, r.z),
      `chonk ${chonk}: ...and stamps the same value on the entity for main.js's per-frame reset`);
  }
  // The restpose.js fallback must stay equal to what the rule returns at the MIDPOINT — the same
  // `?? 1` bodyW default curlBodyScale uses — or a rig built without the field
  // would silently render at a pivot the rule no longer uses.
  {
    const r = tailRest(5);
    ok(near(TAIL_REST.x, r.x) && near(TAIL_REST.y, r.y) && near(TAIL_REST.z, r.z),
      `restpose.js TAIL_REST is still exactly tailRest(5) — the fallback cannot drift from the rule`);
  }
  ok(tailRest(10).z < tailRest(5).z && tailRest(5).z < tailRest(0).z,
    `a chonkier rump carries its tail further back (${tailRest(0).z.toFixed(2)} → ${tailRest(5).z.toFixed(2)} → ${tailRest(10).z.toFixed(2)})`);
}

// ---- 2. PROVEN-FAIL: the pose from before X-8, on this body ----------------
// If this section ever stops failing, section 3 proves nothing.
console.log('X-8 restcurl: 2. PROVEN-FAIL — the pre-X-8 pose: a sqwirl that fell over, its tail through the floor');
{
  let sank = 0, splay = 0;
  for (const [style, name] of TAIL_STYLES) {
    const e = makeSq(style); poseShipped(e); e.group.updateMatrixWorld(true);
    const y = lowest(e.tail), o = outline(e);
    splay = Math.max(splay, o.aspect); if (y < -0.1) sank++;
    console.log(`    ${name.padEnd(8)} lowest tail y ${y.toFixed(3)}  outline ${o.long.toFixed(2)} x ${o.short.toFixed(2)}  ${(round(e) * 100).toFixed(0)}% on the belly side, ${toNose(e).toFixed(2)} from the nose`);
  }
  ok(sank === TAIL_STYLES.length, `every tail style sinks THROUGH the floor under it (${sank}/${TAIL_STYLES.length})`);
  ok(splay > 1.6, `…and the body lies out long, not round (up to ${splay.toFixed(2)} to 1; the ball is held under 1.55 with the longest tail, and is 1.2 with the everyday one)`);
}

// ---- 3. the ball ------------------------------------------------------------
console.log('X-8 restcurl: 3. the ball — all 6 tail styles, chonk 0/5/10');
for (const chonk of [0, 5, 10]) for (const [style, name] of TAIL_STYLES) {
  const e = nap(makeSq(style, chonk)), label = `tail ${name} · chonk ${chonk}`;
  const y = lowest(e.tail), o = outline(e), a = round(e), d = toNose(e);
  ok(y > 0 && y < 0.05, `${label}: the whole tail lies ON the floor, not through it or over it (lowest y ${y.toFixed(3)})`);
  ok(a > 0.5, `${label}: it comes round in front of the belly — a ball, not a flick (${(a * 100).toFixed(0)}% of it)`);
  ok(d < 0.45, `${label}: …and on toward the nose, a blanket (${d.toFixed(2)} u from it)`);
  ok(o.aspect < 1.55 && o.long < 1.72, `${label}: and it HUGS — ${o.long.toFixed(2)} x ${o.short.toFixed(2)} u from above, ${o.aspect.toFixed(2)} to 1`);
}

// ---- 3b. X-13 · THE TAIL MUST NOT RUN THROUGH THE HEAD ----------------------
// Reported from a live screenshot: "the tail's mid-arc runs through the head and its fur tufts emerge out of the face". The
// blanket lies against the cheek, so its fur may press into the head's; what may never happen is the tail going IN: past
// its outermost fur (0.02), anywhere, at any style, chonk or cheeks. PROVEN-FAIL: the same ball with the tail left straight.
console.log('X-13: 3b. the tail goes round the head, never through it, any chonk/cheeks');
{
  const depth = (e) => { const f = headDepth(e); let d = Infinity; for (const v of drawn(e.tail)) d = Math.min(d, f(v)); return d; };
  let worst = Infinity, at = '';
  for (const [style, name] of TAIL_STYLES) for (const chonk of [0, 5, 10]) for (const cheeks of [0, 10]) {
    const d = depth(nap(makeSq(style, chonk, cheeks)));
    if (d < worst) { worst = d; at = `${name}/chonk${chonk}/cheeks${cheeks}`; }
    ok(d > -0.02, `${name}/chonk${chonk}/cheeks${cheeks}: the tail keeps outside the head (deepest ${(-d).toFixed(3)} u, under 0.02)`);
  }
  console.log(`    deepest: ${at} at ${(-worst).toFixed(3)} u`);
  const e = nap(makeSq(0, 5)); e.tail.rotation.set(1.14, 0, -0.16); e.tail.morphTargetInfluences[e.tail.morphTargetDictionary.wrap] = 0; e.group.updateMatrixWorld(true);
  ok(depth(e) < -0.1, `PROVEN FAIL: the pre-X-13 turn of the unwrapped tail runs ${(-depth(e)).toFixed(2)} u into the head`);
}

// …and its tip lies ON the body or beside it, never inside: the tuft at the end is what the eye goes to. Both halves of a
// breath are looked at (t 0 and 3), and the ball must hold at both.
console.log('X-13: 3c. the tip stays out of the torso, and the ball holds through a breath');
for (const chonk of [0, 5, 10]) for (const [style, name] of TAIL_STYLES) for (const t of [0, 3]) {
  const e = nap(makeSq(style, chonk), 0, 1, t), uv = e.tail.geometry.attributes.uv, m = inv(e.trunk), bw = 1 + 0.05 * (chonk - 5); let d = Infinity, i = 0;
  for (const v of drawn(e.tail)) if (uv.getY(i++) > 0.93) { const q = v.clone().applyMatrix4(m); d = Math.min(d, trunkSdf([q.x / bw, q.y, q.z / bw])); }
  const y = lowest(e.tail), o = outline(e);
  ok(d > 0, `${name}/chonk${chonk}/t${t}: the tail's tip keeps out of the torso (${d.toFixed(3)} u)`);
  ok(y > 0 && y < 0.05 && toNose(e) < 0.45 && o.aspect < 1.55, `${name}/chonk${chonk}/t${t}: …and the ball holds (floor ${y.toFixed(3)}, ${o.aspect.toFixed(2)} to 1)`);
}

// ---- 4. the ease, in and out ----------------------------------------------
console.log('X-8 restcurl: 4. smoothstep ease in / out');
{
  const e = makeSq(1);
  let t = 0, prev = -1, rising = true;
  // settle in
  for (let i = 0; i < 40; i++) { t += 0.05; const v = stepCurlEase(e, true, t); if (v < prev - 1e-9) rising = false; prev = v; }
  ok(rising, 'the curl ease rises monotonically while lying down');
  ok(near(stepCurlEase(e, true, t + 0.05), 1, 1e-9), `the curl reaches a full 1.0 (CURL_IN_S = ${CURL_IN_S}s)`);
  ok(e.curlEase === 1, 'raw progress clamps at 1 — it cannot overshoot while the nap persists');
  // stand up
  let falling = true; prev = 2;
  for (let i = 0; i < 20; i++) { t += 0.05; const v = stepCurlEase(e, false, t); if (v > prev + 1e-9) falling = false; prev = v; }
  ok(falling, 'the curl ease falls monotonically once the squirrel is up');
  ok(near(prev, 0, 1e-9), `the curl fully releases (CURL_OUT_S = ${CURL_OUT_S}s)`);
  ok(CURL_OUT_S < CURL_IN_S, 'standing up is brisker than settling down');
  // a long frame hitch / backgrounded tab must not snap the pose
  const e2 = makeSq(1);
  stepCurlEase(e2, true, 0);
  ok(stepCurlEase(e2, true, 60) < 1, 'a 60s frame gap is clamped — a backgrounded tab resumes easing, it does not snap');
}

// ---- 5. MOVEMENT CANCELS: the pose leaves nothing behind -------------------
// The persistent emote is cleared server-side on any move (flows.js), which drops emoteKind and
// decays the ease to 0. At 0 the curl must restore the rig EXACTLY — the tail pivot in particular,
// since it is the one thing the curl moves that no other pose resets.
console.log('X-8 restcurl: 5. movement cancels — the rig is fully restored');
{
  const e = makeSq(3);
  poseCurl(e, 1);
  const curled = { tx: e.tail.position.x, wrap: e.tail.userData.wrap, ty: e.tail.position.y, tz: e.tail.position.z, rx: e.tail.rotation.x, bz: e.body.rotation.z };
  // X-15 note: measured on Y, not Z. The rest pivot moved back with bodyW, and at the midpoint its
  // z (-0.38) now coincides exactly with the curl's own tailPos.z — so "z changed" stopped being
  // evidence the curl ran, for one body size, while the curl was still plainly moving the pivot
  // (y 0.18 → 0.28). Asserting on the axis that genuinely differs keeps this a real check instead
  // of one that passes or fails on a coincidence.
  ok(!near(curled.tx, (e.tailRest || TAIL_REST).x, 1e-3) && Math.abs(curled.rx) > 0.5 && curled.wrap === 1 && curled.bz > 1,
    'the curl really did move the tail pivot and roll the body');

  // one frame later, with the emote gone and the ease back at 0
  poseCurl(e, 0);
  ok(near(e.tail.position.x, TAIL_REST.x) && near(e.tail.position.y, TAIL_REST.y) && near(e.tail.position.z, TAIL_REST.z),
    'the tail pivot returns to its rest position (no pose can inherit a displaced pivot)');
  ok(near(e.tail.rotation.x, 0) && near(e.tail.rotation.z, 0), 'the tail rotation is released');
  ok(near(e.tail.scale.x, 1) && near(e.tail.scale.y, 1) && near(e.tail.scale.z, 1), 'the tail fluff is released');
  ok(near(e.body.rotation.z, 0) && near(e.body.position.y, 0), 'the body stands back up');

  // ...and applyRestCurl at 0 is a true no-op over a LIVE idle pose (the release blend path):
  // it must leave a walking squirrel's wag untouched rather than dragging it toward the curl.
  resetFrame(e);
  e.tail.rotation.x = 0.21; e.tail.rotation.z = -0.07; e.body.position.y = 0.11;
  applyRestCurl(e, 0, 7);
  ok(near(e.tail.rotation.x, 0.21) && near(e.tail.rotation.z, -0.07) && near(e.body.position.y, 0.11),
    'applyRestCurl(…, 0) is a no-op — a squirrel that never lay down is untouched');

  // a mid-release blend must sit strictly BETWEEN the idle pose and the curl
  resetFrame(e);
  e.tail.rotation.x = 0.21;
  applyRestCurl(e, 0.5, 7);
  ok(e.tail.rotation.x < 0.21 && e.tail.rotation.x > CURL.tailRotX + 0.05 && e.tail.userData.wrap > 0 && e.tail.userData.wrap < 1,
    'a half-released curl blends between the idle wag and the ball (no snap)');
}

// ---- 6. SOURCE CONTRACT: the ease must run on a real-seconds clock -------------------
// animateSquirrel's `t` is real seconds for the LOCAL player but each remote's/companion's/NPC's
// own `animT` — an animation PHASE that advances at 2× idle and 10× moving. Every other pose only
// sines off `t`, so the varying rate is invisible there; the curl INTEGRATES it to time the ease,
// so on animT a remote's 0.35s release would run at 10× and snap while the local player's eased.
// That is a desync nobody would see in their own client, which is exactly why it needs pinning.
console.log('X-8 restcurl: 6. source contract — the curl runs on wall-clock seconds');
{
  const src = (await import('node:fs')).readFileSync('public/js/main.js', 'utf8');
  ok(/frameSec\s*=\s*t;/.test(src), 'animate() publishes the frame\'s real seconds as frameSec');
  // X-12: main.js drives the pose through applyRestPose now (curl OR sprawl, dispatched on the
  // server-rolled nap variant) — same three call sites, same wall-clock contract. The variant rides
  // as a 4th argument, so the clock checks match frameSec in ANY argument position followed by a
  // comma or close-paren, not only call-final.
  const calls = src.match(/(?:stepCurlEase|applyRestPose)\([^)]*\)/g) || [];
  ok(calls.length === 3, `the curl is driven from exactly 3 call sites (found ${calls.length})`);
  const onAnimT = calls.filter((c) => /,\s*t\s*[),]/.test(c));
  ok(onAnimT.length === 0,
    `no curl call is passed animateSquirrel's per-entity \`t\` — all use frameSec${onAnimT.length ? ` (offenders: ${onAnimT.join(', ')})` : ''}`);
  ok(calls.every((c) => /frameSec\s*[),]/.test(c)), 'every curl call takes frameSec as its clock');
}

console.log('X-12 sprawl: the on-the-back nap, all styles × chonk');
{
  const { SPRAWL, applyRestSprawl } = await import('../public/js/restpose.js');
  const poseSprawl = (e, ease = 1, t = 3) => { resetFrame(e); applyRestSprawl(e, ease, t); };
  for (const [tail, name] of TAIL_STYLES) {
    for (const chonk of [0, 5, 10]) {
      const e = makeSq(tail, chonk);
      nap(e, 1);
      const label = `${name}/chonk${chonk}`;
      // (a) nothing through the floor — same band as the ball's floor check.
      const low = lowest(e.tail);
      ok(low > 0, `${label}: the flopped tail stays on/above the floor (lowest y ${low.toFixed(3)})`);
      // (b) genuinely supine: the body's local +Z (the belly normal) points world-UP.
      const belly = new THREE.Vector3(0, 0, 1).transformDirection(e.body.matrixWorld);
      ok(belly.y > 0.9, `${label}: belly faces the sky (up-component ${belly.y.toFixed(3)})`);
      // (c) the tail reads FLOPPED-OUT, not wrapped: its tip lands clearly off the body's midline,
      // out in the ground plane — the silhouette that tells the two naps apart at game distance.
      let far = 0; for (const v of drawn(e.tail)) far = Math.max(far, Math.abs(v.x));
      ok(far > 0.35, `${label}: tail flops out beside the body (|x| ${far.toFixed(3)})`);
      // (d) both paws folded onto the chest, rolled INWARD toward the midline.
      ok(e.armR.rotation.x < -0.8 && e.armL.rotation.x < -0.8, `${label}: paws lifted onto the chest`);
      ok(e.armR.rotation.z < 0 && e.armL.rotation.z > 0, `${label}: paws roll inward to meet at the midline`);
    }
  }
  // (e) the curl now tucks the paws too — the ball no longer renders standing-rest paws inside it.
  {
    const e = makeSq(0, 5);
    poseCurl(e);
    ok(e.armR.rotation.x < -1.5 && e.armL.rotation.x < -1.5, 'curl: both paws fold tight against the chest');
  }
  // (f) dispatch + the variant cache: variant 1 sprawls; the cached variant survives the release
  // decay (main.js calls the release with whatever st still carries), and a fully-released ease
  // forgets it so the NEXT nap takes a fresh roll.
  {
    const a = makeSq(0, 5); const b = makeSq(0, 5);
    resetFrame(a); applyRestPose(a, 1, 3, 1);
    poseSprawl(b);
    ok(near(a.body.rotation.x, b.body.rotation.x) && near(a.tail.rotation.z, b.tail.rotation.z),
      'applyRestPose(…, v=1) IS the sprawl');
    resetFrame(a); applyRestPose(a, 0.5, 3, undefined); // release path: st no longer names a variant
    ok(a.restVariant === 1 && near(a.body.rotation.x, SPRAWL.bodyRotX * 0.5, 0.2),
      'the release decays out of the SPRAWL it was in, off the entity cache');
    a.curlEase = 0.01; a.curlEaseT = undefined; stepCurlEase(a, false, 0); stepCurlEase(a, false, 1);
    ok(a.restVariant === undefined, 'a fully-released ease forgets the nap shape (next nap re-rolls)');
    const c = makeSq(0, 5);
    resetFrame(c); applyRestPose(c, 1, 3, 0);
    const d = makeSq(0, 5); poseCurl(d);
    ok(near(c.body.rotation.z, d.body.rotation.z), 'applyRestPose(…, v=0) IS the curl');
  }
}

// ---- X-15 · A TAIL MUST STAY ON THE OUTSIDE OF THE BODY, AT EVERY CHONK ----
// Reported from a chonk-10 screenshot of a squirrel STANDING: the tail visibly erupting through the
// back of the torso. Chonk inflates the torso in x and z (0.36·bodyW, 0.378·bodyW) and never
// touched the tail pivot, so past the midpoint the rump grew back over its own tail root and the
// shaft ran up INSIDE the body, its fur surfacing through the back.
//
// This is a REST-pose gate, not a curl gate — the reported pose is the one every squirrel is in
// almost all the time — and it covers the idle and walk sway extremes too, because main.js's base
// branch never leaves the tail at exactly zero (idle rotation.x ±0.08 / z ±0.12, moving x -0.35..
// 0.15 / z ±0.12; see animateSquirrel's locomotion block).
const SWAY = [ // [rotX, rotZ] — rest, then the corners of the idle and walk envelopes
  [0, 0], [0.08, 0.12], [-0.08, -0.12], [0.15, 0.12], [-0.35, -0.12], [-0.35, 0.12], [0.15, -0.12],
];
const restBurial = (style, chonk, pivot, rot = [0, 0]) => {   // FRACTION of the tail swallowed by the trunk as drawn
  const e = makeSq(style, chonk);
  e.tail.position.set(pivot.x, pivot.y, pivot.z);
  e.tail.rotation.set(rot[0], 0, rot[1]);
  e.group.updateMatrixWorld(true);
  const wide = e.bodyW; let inside = 0, n = 0;
  for (const v of drawn(e.tail)) { n++; if (trunkSdf([v.x / wide, v.y, v.z / wide]) < 0) inside++; }
  return inside / n;   // (a tail must attach, so this is never 0; what must not happen is chonk making it grow)
};

console.log('X-15: PROVEN-FAIL — the old fixed pivot is swallowed by a chonky rump');
{
  const OLD = { x: 0, y: 0.18, z: -0.3 }; // what createSquirrel planted at every chonk
  let grew = 0;
  for (const [style, name] of TAIL_STYLES) {
    const lean = restBurial(style, 0, OLD), fat = restBurial(style, 10, OLD);
    if (fat > lean * 2) grew++; // (2.5 with the tufted tail; the plume has more skin near its root)
    console.log(`    ${name.padEnd(8)} chonk 0 ${(lean * 100).toFixed(1)}% buried → chonk 10 ${(fat * 100).toFixed(1)}%`);
  }
  ok(grew === TAIL_STYLES.length,
    `under the fixed pivot, EVERY style's tail is swallowed 2x+ more by a chonk-10 torso than a chonk-0 one (${grew}/${TAIL_STYLES.length})`);
}

console.log('X-15: the pivot rides the rump — chonk no longer swallows the tail');
{
  for (const [style, name] of TAIL_STYLES) {
    const lean = restBurial(style, 0, tailRest(0));
    for (const chonk of [5, 10]) {
      const b = restBurial(style, chonk, tailRest(chonk));
      // The join must not get WORSE with chonk. Banded against this style's own chonk-0 join
      // (+3 points of slack) rather than an absolute number, because a fluffy tail legitimately
      // overlaps the rump more than a skinny one — what is a bug is the OVERLAP GROWING with chonk.
      ok(b <= lean + 0.03,
        `${name}/chonk${chonk}: the join holds at ${(b * 100).toFixed(1)}% buried against chonk 0's ${(lean * 100).toFixed(1)}%`);
    }
  }
  // ...and across the whole idle/walk sway envelope, not just the neutral pose.
  let worst = 0, worstAt = '';
  for (const [style, name] of TAIL_STYLES) {
    const lean = Math.max(...SWAY.map((r) => restBurial(style, 0, tailRest(0), r)));
    for (const chonk of [5, 10]) {
      for (const rot of SWAY) {
        const b = restBurial(style, chonk, tailRest(chonk), rot);
        if (b - lean > worst) { worst = b - lean; worstAt = `${name}/chonk${chonk}/rot(${rot[0]},${rot[1]})`; }
      }
    }
  }
  ok(worst <= 0.03, `across every idle and walk sway extreme the worst regression against chonk 0 is ${(worst * 100).toFixed(1)} points (${worstAt})`);
}

// ---- X-16 · THE CHONKY CURL IS A BALL, NOT A SQUIRREL THAT FELL OVER -------
// Reported: "this level of chonk and lying on your side makes it feel like the sqwirl fell over.
// Even a chonky sqwirl should have an animation where it curls up in a ball, where its head is
// closer to its feet." Two numbers say it: the skull's distance from the haunches (the literal
// ask) and how square the lying silhouette is from above (the ball).
console.log('X-16: the chonky curl reads as a ball');
{
  const shape = (chonk) => {
    const e = nap(makeSq(0, chonk)), o = outline(e);
    const head = e.headMesh.localToWorld(new THREE.Vector3(0, 0.1, 0.08)), hip = e.legR.getWorldPosition(new THREE.Vector3()).add(e.legL.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
    return { gap: head.distanceTo(hip), aspect: o.aspect, o };
  };
  const lean = shape(0), mid = shape(5), fat = shape(10);
  // UNTOUCHED below the midpoint — the crunch is gated on max(0, bodyW - 1), and nobody reported
  // a slim or midpoint squirrel. If this ever fails, someone made the term linear in bodyW.
  const s0 = curlBodyScale(makeSq(0, 0)), s5 = curlBodyScale(makeSq(0, 5));
  ok(near(s0.x, CURL.bodyScale.x) && near(s0.y, CURL.bodyScale.y) && near(s5.y, CURL.bodyScale.y),
    'chonk 0 and 5 curl at exactly the shipped body scale — the crunch is past-the-midpoint only');
  ok(curlBodyScale({}).y === CURL.bodyScale.y, 'a rig with no bodyW falls back to the shipped scale');
  // ...and the chonky one actually pulls its head in and squares up.
  ok(fat.gap < mid.gap - 0.05, `chonk 10 pulls the skull in toward the haunches (${mid.gap.toFixed(3)} → ${fat.gap.toFixed(3)})`);
  ok(fat.aspect < 1.3, `...and its outline from above is round enough to read as a ball (${fat.o.long.toFixed(2)} x ${fat.o.short.toFixed(2)}, ${fat.aspect.toFixed(2)} to 1; slim ${lean.aspect.toFixed(2)}, middle ${mid.aspect.toFixed(2)})`);
  ok(curlBodyScale(makeSq(0, 10)).y < 0.85, `the crunch is real, not cosmetic (scale.y ${curlBodyScale(makeSq(0, 10)).y.toFixed(2)})`);
}

// ---- X-14 · A NAP CAN CHANGE SHAPE UNDER YOU -------------------------------
// Reported live on 3784: "belly sleep works, but I'm not seeing the curled up ball sleep working."
// The server re-rolls emoteV on EVERY /sleep — including one typed while already asleep — and
// broadcasts the new v, but the ease never returns to 0 during a nap, so the entity cache that
// X-12 added was never cleared and the first-rolled shape stuck. Roll the sprawl once, spam
// /sleep, and the ball is unreachable for the rest of that nap. This section drives the ease the
// way main.js's animate() does — frame by frame, on wall-clock seconds — because the bug lives
// entirely in the interaction between the cache and the ease and neither one shows it alone.
console.log('X-14 restpose: a fresh roll mid-nap re-settles into the other shape');
{
  const { SPRAWL } = await import('../public/js/restpose.js');
  // one frame of main.js: advance the ease, then pose by it. `v` is what the emote ev last said.
  const frame = (e, lying, t, v) => { const ease = stepCurlEase(e, lying, t); applyRestPose(e, ease, 3, v); return ease; };
  const settle = (e, t0, v, frames = 90) => { let t = t0; for (let i = 0; i < frames; i++) { t += 1 / 60; frame(e, true, t, v); } return t; };

  // (a) PROVEN-FAIL FIRST: the pre-X-14 cache rule, applied to the exact reported sequence.
  {
    const e = makeSq(0, 5);
    let t = settle(e, 0, 1);            // asleep, sprawled
    const oldRule = (ent, val) => { if (val !== undefined && ent.restVariant === undefined) ent.restVariant = val; return ent.restVariant ?? val ?? 0; };
    for (let i = 0; i < 120; i++) { t += 1 / 60; stepCurlEase(e, true, t); } // /sleep re-rolled to 0; two seconds pass
    ok(oldRule(e, 0) === 1,
      'PROVEN FAIL: under the pre-X-14 rule a fresh roll of 0 still resolves to the SPRAWL — the ball is unreachable for the whole nap');
  }

  // (b) the fix: a differing roll mid-nap re-eases into the other pose, and does NOT teleport.
  {
    const e = makeSq(0, 5);
    let t = settle(e, 0, 1);
    ok(e.curlEase === 1 && e.restVariant === 1, 'setup: fully settled into the sprawl');
    const sprawlRotX = e.body.rotation.x;

    // the frame the new roll lands: the pose must be UNCHANGED (no jump-cut to the other shape)…
    t += 1 / 60; frame(e, true, t, 0);
    ok(near(e.body.rotation.x, sprawlRotX, 1e-3),
      'the frame a new roll arrives still renders the OLD shape — the switch never jump-cuts');
    ok(e.restVariantNext === 0 && e.restVariant === 1, '…it is queued as a pending switch instead');

    // …and the ease now FALLS, which is the squirrel standing up before it lies back down.
    const easeAtSwitch = e.curlEase;
    t += 1 / 60; frame(e, true, t, 0);
    ok(e.curlEase < easeAtSwitch, `the ease reverses instead of holding at 1 (${easeAtSwitch.toFixed(3)} → ${e.curlEase.toFixed(3)})`);

    // it must reach a real 0 — that is the reset — and commit the NEW shape there, still napping.
    let framesToZero = 2;
    while (e.curlEase > 0 && framesToZero < 300) { t += 1 / 60; frame(e, true, t, 0); framesToZero++; }
    ok(e.curlEase === 0, `the ease reaches a true 0 (the reset), in ${framesToZero} frames ≈ ${(framesToZero / 60).toFixed(2)}s`);
    ok(framesToZero / 60 < CURL_IN_S, `…standing up uses the brisk CURL_OUT_S path, not the slow settle (${(framesToZero / 60).toFixed(2)}s < ${CURL_IN_S}s)`);
    ok(e.restVariant === 0 && e.restVariantNext === undefined, 'the pending shape is committed at the bottom of the ease');

    // then it settles all the way into the ball, through the normal ease — never snapping.
    let rising = true, prev = e.curlEase;
    for (let i = 0; i < 90; i++) { t += 1 / 60; const ease = frame(e, true, t, 0); if (ease < prev - 1e-9) rising = false; prev = ease; }
    ok(rising && e.curlEase === 1, 'the squirrel then settles monotonically into the new shape');
    const ref = makeSq(0, 5); poseCurl(ref);
    ok(near(e.body.rotation.z, ref.body.rotation.z, 1e-3) && near(e.tail.rotation.z, ref.tail.rotation.z, 1e-3),
      'and the pose it lands in IS the ball — the reported bug, fixed');
  }

  // (c) a re-roll to the SAME shape is a no-op — no pointless get-up mid-nap.
  {
    const e = makeSq(0, 5);
    let t = settle(e, 0, 1);
    t += 1 / 60; frame(e, true, t, 1);
    ok(e.curlEase === 1 && e.restVariantNext === undefined,
      're-rolling the shape already showing changes nothing — the squirrel does not stand up for it');
    // …and it CANCELS a switch already in flight (the roll changed its mind back)
    t += 1 / 60; frame(e, true, t, 0);
    ok(e.restVariantNext === 0, 'setup: a switch is queued');
    t += 1 / 60; frame(e, true, t, 1);
    ok(e.restVariantNext === undefined && e.restVariant === 1, 'a roll back to the current shape aborts the queued switch');
  }

  // (d) UNCHANGED BY X-14: the release decay still rises out of the pose it was actually in, and a
  // real stand-up still forgets the shape — including one that happens mid-switch, which must NOT
  // smuggle the pending roll into the next nap.
  {
    const e = makeSq(0, 5);
    let t = settle(e, 0, 1);
    resetFrame(e); applyRestPose(e, 0.5, 3, undefined);
    ok(e.restVariant === 1 && near(e.body.rotation.x, SPRAWL.bodyRotX * 0.5, 0.2),
      'the release still decays out of the SPRAWL it was in');

    const f = makeSq(0, 5);
    t = settle(f, 0, 1);
    t += 1 / 60; frame(f, true, t, 0);                    // queue a switch…
    ok(f.restVariantNext === 0, 'setup: a switch is queued');
    for (let i = 0; i < 60; i++) { t += 1 / 60; stepCurlEase(f, false, t); } // …then WALK AWAY
    ok(f.curlEase === 0 && f.restVariant === undefined && f.restVariantNext === undefined,
      'walking away mid-switch forgets BOTH shapes — the next nap takes a fresh roll, not the abandoned one');
  }
}

console.log(failed ? `\nX-8 restcurl: ${failed} FAILED` : '\nX-8 restcurl: all checks passed');
process.exit(failed ? 1 : 0);
