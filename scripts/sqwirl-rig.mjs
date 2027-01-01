
// ---------------------------------------------------------------------------------------------
// 1. Slicing animateSquirrel out of main.js
// ---------------------------------------------------------------------------------------------
// The rig modules main.js imports for animateSquirrel. motion.js (the transition and spring layer)
// joined the five in the motion build; face.js / pawpose.js are the body lane's modules (its
// updateFace hook and setPawPose), listed so the harness follows that merge without an edit.
const RIG_IMPORTS = /^import\s+\{([^}]+)\}\s+from\s+'(\.\/actors\.js|\/shared\/locomotion\.js|\.\/restpose\.js|\.\/grip\.js|\.\/armpose\.js|\.\/motion\.js|\.\/face\.js|\.\/pawpose\.js|\.\/weaponpose\.js|\.\/charm\.js)';/;
const RIG_REQUIRED = ['./actors.js', '/shared/locomotion.js', './restpose.js', './grip.js', './armpose.js'];

// `resolve(spec)` maps main.js's own specifiers ('./actors.js', '/shared/locomotion.js') to what
// the host can import: '/js/actors.js' in the browser, a file:// URL in Node.
export function animModuleSource(mainSrc, resolve) {
  const imports = [], found = new Set();
  for (const line of mainSrc.split('\n')) {
    const m = line.match(RIG_IMPORTS);
    if (m) { imports.push(`import {${m[1]}} from '${resolve(m[2])}';`); found.add(m[2]); }
  }
  const missing = RIG_REQUIRED.filter((r) => !found.has(r));
  if (missing.length) throw new Error(`sqwirl-rig: main.js no longer imports ${missing.join(', ')} on one line`);
  const emote = mainSrc.match(/const EMOTE_DUR = \{[\s\S]*?\n\};/);
  if (!emote) throw new Error('sqwirl-rig: EMOTE_DUR not found in main.js');
  const a = mainSrc.indexOf('const GLIDE_BANK_PER_RAD');
  const b = mainSrc.indexOf('\nfunction lerpAngle(');
  if (a < 0 || b < 0 || b < a || !/function animateSquirrel\(/.test(mainSrc.slice(a, b))) {
    throw new Error('sqwirl-rig: could not slice glideBankOf .. animateSquirrel out of main.js');
  }
  // The shipped code reads `frameSec` (module global, published once per frame by animate()) and
  // `performance.now()` (the leap-landing blend). Both are shadowed here by a clock the caller owns.
  return [
    ...imports,
    'let frameSec = 0;',
    'let __ms = 0;',
    'const performance = { now: () => __ms };',
    'export function setClock(sec) { frameSec = sec; __ms = sec * 1000; }',
    emote[0],
    mainSrc.slice(a, b),
    'export { animateSquirrel, glideBankOf, climbCyclePhase, EMOTE_DUR };',
  ].join('\n');
}

// The exact field list the REMOTE call site hands animateSquirrel (main.js, the remote-players
// loop). Parsed, so a field added there is added here. Anything a local `st` carries that is not
// in this list is something other players never see.
export function remoteFields(mainSrc) {
  const m = mainSrc.match(/animateSquirrel\(rp\.entity,\s*\{([^}]*)\}/);
  if (!m) throw new Error('sqwirl-rig: remote animateSquirrel call not found in main.js');
  return m[1].split(',').map((kv) => kv.split(':')[0].trim()).filter(Boolean);
}

// main.js / camassist.js constants the simulation and the game camera need. Parsed, never copied.
export function gameConsts(mainSrc, camSrc) {
  const num = (src, name) => {
    const m = src.match(new RegExp(`const ${name}\\s*=\\s*([-\\d.]+)`));
    if (!m) throw new Error(`sqwirl-rig: ${name} not found`);
    return Number(m[1]);
  };
  return {
    VIEW_SIZE: num(mainSrc, 'VIEW_SIZE'), PLAY_ZOOM: num(mainSrc, 'PLAY_ZOOM'),
    PITCH_DEFAULT: num(camSrc, 'PITCH_DEFAULT'),
    BASE_SPEED: num(mainSrc, 'BASE_SPEED'), SPRINT_MULT: num(mainSrc, 'SPRINT_MULT'),
    JUMP_V: num(mainSrc, 'JUMP_V'), GRAVITY: num(mainSrc, 'GRAVITY'),
    CLIMB_SPEED: num(mainSrc, 'CLIMB_SPEED'), GLIDE_SINK_BASE: num(mainSrc, 'GLIDE_SINK_BASE'),
    GLIDE_YAW_RATE: num(mainSrc, 'GLIDE_YAW_RATE'), GLIDE_DRIFT: num(mainSrc, 'GLIDE_DRIFT'),
  };
}

// ---------------------------------------------------------------------------------------------
// 2. The motion catalogue
// ---------------------------------------------------------------------------------------------
// Each motion: frames `n` at fixed spacing `dt` (a multiple of 1/60) starting at `t0` seconds of
// motion time, plus `at(tm, S, C)` → the frame the game would render at motion time tm:
//   st      the object animateSquirrel receives (store.me for the local player)
//   y       group height above the take-off layer the SIM needs (the climb cycle reads it)
//   ry      group height the RENDER uses (treadmill: 0 unless vertical travel is the point)
//   yaw     group yaw relative to the view (0 = facing the close camera's 3/4 side)
//   x, z    group position on the ground the SIM needs (MOTION BUILD: the gait, the springs and
//           the landing read the body's real travel, as they do in the game); the renderers
//           re-centre the group, so the sheets are still a treadmill
//   thrown  the boomerang is out of the paw
// S is per-run scratch (S.hz is the frame rate of the run); C is gameConsts().
export const HZ = 60;
export const T0 = 1000; // wall-clock seconds at motion time 0 (any value; sines just need a start)
const snap = (s) => Math.round(s * HZ) / HZ;
const idleSt = () => ({ moving: false, attackAnimT: 1, abilityAnimT: 1 });
// Integrate the ground position one frame at velocity (vx, vz): at() is called once per frame, in
// order, so a running sum is the path. Returns { x, z } to spread into the frame.
function travel(S, vx, vz) {
  const d = 1 / (S.hz || HZ);
  S.px = (S.px || 0) + vx * d; S.pz = (S.pz || 0) + vz * d;
  return { x: S.px, z: S.pz };
}
// the heading's forward vector (group yaw 0 faces +Z)
const fwd = (yaw, v) => [Math.sin(yaw) * v, Math.cos(yaw) * v];

// a plain vertical arc launched at `v0` at motion time 0; returns height and velocity, clamped at 0
function arc(C, v0, tm) {
  const y = v0 * tm - 0.5 * C.GRAVITY * tm * tm;
  const land = (2 * v0) / C.GRAVITY;
  return tm >= land ? { y: 0, v: 0, air: false, land } : { y, v: v0 - C.GRAVITY * tm, air: true, land };
}
const tapV = (C) => C.JUMP_V;
const UP = () => ({ jumpedAt: T0 * 1000 });      // ...and the gather is the jump's own first tenth of a second

function emoteMotion(kind, dur, extra = {}) {
  const n = extra.n || 8;
  const d = Number.isFinite(dur) ? dur : 3.2;
  return {
    id: 'emote-' + kind, title: `emote /${kind}`, kind: 'emote', n, dt: snap(Math.max(1 / 30, d / n)), t0: 0,
    gameH: extra.gameH, note: extra.note || `EMOTE_DUR ${Number.isFinite(dur) ? dur + ' s' : 'Infinity (persists until a move)'}`,
    at: (tm) => (tm < 0 ? { st: idleSt() } : { st: { ...idleSt(), emoteKind: kind, emoteT: tm } }),
  };
}

export function motions(C, EMOTE_DUR) {
  const M = [];
  M.push({ id: 'idle', title: 'idle (breathing)', n: 8, dt: 0.4, t0: 0, note: 'body bob sin(2t)*0.02, tail sin(1.7t), arms idleArms: one breath = pi s',
    at: () => ({ st: idleSt() }) });
  // `sprint`: Shift held (main.js hands the local player's sprint bit over as store.me.sprinting; a
  // REMOTE row never sees it, the remote call site has no such field, and gallops off its speed)
  const gait = (id, title, v, n, dt, sprint = false, extra = {}) => M.push({ id, title, n, dt: snap(dt), t0: 0, speed: v, remoteRow: !!extra.remoteRow, ...extra,
    note: extra.note || `${v.toFixed(2)} u/s along the heading${sprint ? ', Shift held' : ''} (the body really travels; the sheet re-centres it).`,
    at: (tm, S) => ({ st: { ...idleSt(), moving: true, sprinting: sprint }, ...travel(S, 0, v) }) });
  gait('scamper', `scamper: slow (${(C.BASE_SPEED * 0.45).toFixed(2)} u/s, the crouch-walk and slow-tile speed)`, C.BASE_SPEED * 0.45, 9, 1 / 20);
  gait('walk', `walk: plain movement, no Shift (BASE_SPEED ${C.BASE_SPEED} u/s)`, C.BASE_SPEED, 9, 1 / 30, false, { remoteRow: true });
  gait('sprint', `sprint: Shift held (${(C.BASE_SPEED * C.SPRINT_MULT).toFixed(1)} u/s)`, C.BASE_SPEED * C.SPRINT_MULT, 9, 1 / 30, true, { remoteRow: true });
  // THE GALLOP LANE: one stride of the gallop from the side at 1/60 s with real heights over a floor
  // line, so the contact order reads (hind feet push, the forepaws land one after the other, the hind
  // feet come down ahead)
  gait('gallop-side', `the gallop from the side: one stride at 60 Hz (Shift, ${(C.BASE_SPEED * C.SPRINT_MULT).toFixed(1)} u/s), real heights over the floor line`, C.BASE_SPEED * C.SPRINT_MULT, 14, 1 / 60, true,
    { closeY: true, cell: 230, gameH: 130, closeView: { yaw: -Math.PI / 2, pitch: 0.05 }, note: 'side-on from the near (left) side, the floor a dark line at y = 0; every 60 Hz frame of one stride' });
  gait('fore-stance', `the forepaws from the side: every 60 Hz frame of one stride (Shift, ${(C.BASE_SPEED * C.SPRINT_MULT).toFixed(1)} u/s), the floor a dark line`, C.BASE_SPEED * C.SPRINT_MULT, 14, 1 / 60, true,
    { closeY: true, cell: 240, gameH: 130, closeView: { yaw: -Math.PI / 2, pitch: 0.05 }, zoom: { focus: [0, 0.72, 0.18], half: 0.5 },
      blocks: [{ chonk: 0, label: 'chonk 0' }, { chonk: 5, label: 'chonk 5' }, { chonk: 10, label: 'chonk 10' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }],
      beforeBlocks: [{ chonk: 5, label: 'chonk 5' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }],
      note: 'side-on from the near (left) side, closer on the forelimbs; the left (near) paw lands first, the right one 0.1 of a stride later' });
  gait('gallop-tail', `the tail in the gallop from the side: one stride at 60 Hz (Shift, ${(C.BASE_SPEED * C.SPRINT_MULT).toFixed(1)} u/s), the floor a dark line`, C.BASE_SPEED * C.SPRINT_MULT, 14, 1 / 60, true,
    { closeY: true, cell: 200, gameH: 130, closeView: { yaw: -Math.PI / 2, pitch: 0.05 }, zoom: { focus: [0, -0.45, -0.25], half: 1.12 },
      blocks: [{ chonk: 5, label: 'chonk 5, tail 0 classic' }, { chonk: 0, label: 'chonk 0, tail 0 classic' }, { chonk: 10, label: 'chonk 10, tail 0 classic' },
        { chonk: 5, look: { tail: 1 }, label: 'chonk 5, tail 1 bushy' }, { chonk: 5, look: { tail: 3 }, label: 'chonk 5, tail 3 fluffy' }, { chonk: 5, look: { tail: 4 }, label: 'chonk 5, tail 4 plume' },
        { chonk: 5, look: { tail: 5 }, label: 'chonk 5, tail 5 curved' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }],
      beforeBlocks: [{ chonk: 5, label: 'chonk 5, tail 0 classic' }, { chonk: 5, look: { tail: 4 }, label: 'chonk 5, tail 4 plume' }],
      note: 'side-on from the near (left) side, closer on the tail; it used to be the J laid back, curled up over the back with its tip to the sky' });
  // THE GALLOP LANE'S STRIPS. Speeds are the run block's: plain BASE_SPEED, Shift x SPRINT_MULT.
  const plainV = C.BASE_SPEED, shiftV = C.BASE_SPEED * C.SPRINT_MULT, sword = { w: ['twigSword', 2] };
  const runSt = (sprint) => ({ ...idleSt(), moving: true, sprinting: sprint });
  // walk -> Shift down into the gallop -> release back up -> stop (the tail settles into its S)
  const stripAt = (tm, S) => {
    const v = tm < 0 ? 0 : tm < 0.7 ? plainV : tm < 1.7 ? shiftV : tm < 2.5 ? plainV : 0;
    const go = travel(S, 0, v);
    if (v === 0) return { st: idleSt(), ...go };
    return { st: runSt(v > plainV), ...go };
  };
  M.push({ id: 'gait-strip', title: 'start, walk (no Shift), Shift down into the gallop at 0.7 s, release at 1.7 s, stop at 2.5 s', n: 18, dt: 1 / 60, t0: -0.1,
    times: [-0.1, 0.05, 0.2, 0.45, 0.72, 0.76, 0.82, 0.9, 1.3, 1.72, 1.76, 1.82, 1.9, 2.3, 2.55, 2.7, 3.0, 3.6], cell: 150, gameH: 140,
    note: `plain ${plainV} u/s, Shift ${shiftV.toFixed(1)} u/s (the local player's sprint bit; the REMOTE row has none and gallops off its smoothed speed). A held sword straps to the back in the gallop and is drawn again when it stands up.`,
    blocks: [{ chonk: 5, gear: sword, label: 'chonk 5, a sword in the paw' }, { chonk: 0, label: 'chonk 0' }, { chonk: 10, label: 'chonk 10' },
      { chonk: 5, look: { form: 'tree', cheeks: 10 }, label: 'chonk 5, tree squirrel, acorn in the teeth' }, { chonk: 5, gear: sword, remote: true, label: 'chonk 5, sword, REMOTE view' }],
    at: stripAt });
  // THE STOP: running, then the stick released at t = 0; the tail settles into the S (actors.js TAIL_TUCK)
  const stopAt = (gallop) => (tm, S) => (tm < 0 ? { st: runSt(gallop), ...travel(S, 0, gallop ? shiftV : plainV) } : { st: idleSt(), ...travel(S, 0, 0) });
  M.push({ id: 'stop-tuck', title: 'stop: the stick released at t = 0, and the tail tucks into its S', n: 11, dt: 1 / 60, t0: -0.1,
    times: [-0.1, 0, 0.08, 0.16, 0.25, 0.35, 0.5, 0.7, 1.0, 1.6, 3.6], cell: 160, gameH: 130,
    note: 'the S eases in over ~0.4 s after the stop (motion.js tuckStep) and lets go the moment it moves; from 1.2 s the content curl cants it to one side as before',
    blocks: [{ chonk: 0, label: 'chonk 0' }, { chonk: 5, label: 'chonk 5' }, { chonk: 10, label: 'chonk 10' },
      { chonk: 5, look: { tail: 1 }, label: 'chonk 5, tail 1 bushy' }, { chonk: 5, look: { tail: 3 }, label: 'chonk 5, tail 3 fluffy' }, { chonk: 5, look: { tail: 4 }, label: 'chonk 5, tail 4 plume' },
      { chonk: 5, look: { tail: 5 }, label: 'chonk 5, tail 5 curved' }, { chonk: 5, kind: 'gallop', gear: sword, label: 'chonk 5, sword, stopping out of the gallop' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }],
    at: stopAt(false), atFor: (blk) => stopAt(blk.kind === 'gallop') });
  const fourTimes = [-0.15, -0.05, 0, 0.05, 0.1, 0.2, 0.35, 0.6, 0.9, 1.0, 1.05, 1.1, 1.2, 1.35, 1.6, 2.4];
  M.push({ id: 'stop-four', title: 'Shift held, the stick let go at t = 0: down on all fours with the tail in its S, a second, then up onto the hind legs', n: fourTimes.length, dt: 1 / 60, t0: -0.15,
    times: fourTimes, cell: 160, gameH: 130, closeView: { yaw: -Math.PI / 2 + 0.35, pitch: 0.18 },
    note: `${shiftV.toFixed(1)} u/s to a dead stop (the game has no run-out); the hold is motion.js FOUR_STOP.hold; the S lets go over FOUR_STOP.release as it sits up`,
    blocks: [{ chonk: 0, label: 'chonk 0, tail 0 classic' }, { chonk: 5, label: 'chonk 5, tail 0 classic' }, { chonk: 10, label: 'chonk 10, tail 0 classic' },
      { chonk: 5, look: { tail: 4 }, label: 'chonk 5, tail 4 plume' }, { chonk: 5, look: { tail: 5 }, label: 'chonk 5, tail 5 curved' },
      { chonk: 5, look: { tail: 3 }, gear: sword, label: 'chonk 5, tail 3 fluffy, a sword (strapped through the stop)' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view (its sprint bit)' }],
    beforeBlocks: [{ chonk: 5, label: 'chonk 5, tail 0 classic' }],
    at: stopAt(true) });
  // ...from every point of the stride: the stick let go with each paw at a different point of its step
  // (the run started `off` s earlier), the paw that has to move stepping onto its spot
  const phaseTimes = [-0.05, 0, 0.033, 0.067, 0.1, 0.133, 0.167, 0.2, 0.25, 0.3, 0.4, 0.6];
  const phaseAt = (off) => (tm, S) => { const go = tm < 0; return { st: go ? runSt(true) : idleSt(), ...travel(S, 0, go ? shiftV : 0) }; };
  M.push({ id: 'four-phases', title: 'the stop out of the gallop at five points of the stride (the stick let go at t = 0)', n: phaseTimes.length, dt: 1 / 60, t0: -0.05,
    times: phaseTimes, cell: 170, gameH: 120, closeView: { yaw: -Math.PI / 2, pitch: 0.05 }, closeY: true,
    note: 'side-on, the floor a dark line: a planted paw stays where it stood; a paw in the air steps down onto its spot', warmFor: (blk) => 1 + blk.off,
    blocks: [0, 1, 4, 9, 13].map((k) => ({ chonk: 5, off: k / 60, label: `chonk 5, the stride ${k}/60 s further on` })),
    at: phaseAt(0), atFor: (blk) => phaseAt(blk.off) });
  // ...and what ends it: a movement key, a swing, a jump, the plain walk's stop (no pause at all)
  const cancelAt = (blk) => (tm, S) => {
    if (blk.kind === 'walk') return stopAt(false)(tm, S);
    if (tm < 0) return { st: runSt(true), ...travel(S, 0, shiftV) };
    if (tm < 0.4) return { st: idleSt(), ...travel(S, 0, 0) };
    const u = tm - 0.4;
    if (blk.kind === 'move') return { st: runSt(false), ...travel(S, 0, plainV) };
    if (blk.kind === 'attack') return { st: { ...idleSt(), attackAnimT: Math.min(1, u * 3) }, ...travel(S, 0, 0) };
    const a = arc(C, tapV(C), u);
    return a.air ? { st: { ...idleSt(), jumping: true, jumpVel: a.v }, y: a.y, ry: a.y, ...travel(S, 0, 0) } : { st: idleSt(), ...travel(S, 0, 0) };
  };
  const cancelTimes = [-0.05, 0, 0.15, 0.3, 0.38, 0.4, 0.42, 0.45, 0.5, 0.6, 0.75, 1.0, 1.5];
  M.push({ id: 'four-cancel', title: 'what ends the stop on all fours: at t = 0.4 s (rows 1-3), and the plain walk\'s stop, which never starts one (row 4)', n: cancelTimes.length, dt: 1 / 60, t0: -0.05,
    times: cancelTimes, cell: 160, gameH: 130, closeView: { yaw: -Math.PI / 2 + 0.35, pitch: 0.18 }, gear: sword,
    note: 'the stop is only ever a pose: a movement key, a swing, a jump (an emote, a guard, the bark, a glide) ends it on that frame',
    blocks: [{ chonk: 5, kind: 'move', label: 'W at 0.4 s: off again at once' }, { chonk: 5, kind: 'attack', label: 'a swing at 0.4 s' }, { chonk: 5, kind: 'jump', label: 'a jump at 0.4 s' },
      { chonk: 5, kind: 'walk', label: 'the plain walk stopped at t = 0: straight up, the tail its own curve' }],
    at: cancelAt({}), atFor: (blk) => cancelAt(blk) });
  // OUT OF THE GALLOP: an attack (the swing stands it up, Shift still held), a tap leap (lands back
  // into the gallop), and a tree squirrel opening its glide off the leap
  M.push({ id: 'gallop-attack', title: 'attacking out of the gallop (Shift held, the swing at t = 0)', n: 12, dt: 1 / 20, t0: -0.1, gear: sword,
    note: 'attackAnimT += dt x 3 (333 ms): the sword is drawn off the back-strap for the swing and the body stands up into it, then drops back onto all fours',
    blocks: [{ chonk: 5, label: 'chonk 5' }, { chonk: 10, label: 'chonk 10' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }],
    at: (tm, S) => ({ st: { ...runSt(true), attackAnimT: tm < 0 ? 1 : Math.min(1, tm * 3) }, ...travel(S, 0, shiftV) }) });
  const gallopLeapAt = (glide) => (tm, S) => {
    const v0 = tapV(C), open = (v0 - 0.5) / C.GRAVITY;
    const go = travel(S, 0, shiftV);
    if (tm < 0) return { st: runSt(true), ...go };
    const a = arc(C, v0, tm);
    if (glide && tm >= open) { const y = arc(C, v0, open).y - C.GLIDE_SINK_BASE * (tm - open); return { st: { ...runSt(false), jumping: true, gliding: true, jumpVel: -C.GLIDE_SINK_BASE }, y, ry: y, ...go }; }
    if (a.air) return { st: { ...runSt(true), ...UP(), jumping: true, jumpVel: a.v, leaping: true, leapPhase: Math.min(1, tm / a.land) }, y: a.y, ry: a.y, ...go };
    return { st: { ...runSt(true), leapLandedAt: (T0 + a.land) * 1000 }, y: 0, ry: 0, ...go };
  };
  M.push({ id: 'gallop-leap', title: 'a tap leap out of the gallop, landing back into it', n: 13, dt: 0.07, t0: -0.14, vertical: true, gameH: 200, gear: sword,
    note: `the leap carries the sprint's ${shiftV.toFixed(1)} u/s; it lands forepaws first and hands over to the gallop's hind stance`,
    blocks: [{ chonk: 5, label: 'chonk 5, sword' }, { chonk: 0, label: 'chonk 0' }, { chonk: 10, label: 'chonk 10' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }],
    at: gallopLeapAt(false) });
  M.push({ id: 'gallop-glide', title: 'a tree squirrel leaps out of the gallop and opens its glide', n: 12, dt: 0.07, t0: -0.14, vertical: true, gameH: 200,
    note: 'the wings open the frame jumpVel <= 0.5 (jump held), off the leap',
    blocks: [{ chonk: 5, look: { form: 'tree' }, label: 'chonk 5, tree squirrel' }, { chonk: 10, look: { form: 'tree' }, label: 'chonk 10, tree squirrel' }, { chonk: 5, look: { form: 'tree' }, remote: true, label: 'chonk 5, tree, REMOTE view' }],
    at: gallopLeapAt(true) });
  const turnAt = (sprint, kind) => (tm, S) => {
    const v = sprint ? shiftV : plainV;
    const yaw = kind === 'circle' ? (tm < 0 ? 0 : 2.356 * tm) : tm < 0 ? 0 : tm < 0.5 ? Math.PI / 4 : -Math.PI / 4;
    const [vx, vz] = fwd(yaw, v);
    return { st: runSt(sprint), yaw, ...travel(S, vx, vz) };
  };
  const turnBlocks = [{ chonk: 5, label: 'chonk 5' }, { chonk: 0, label: 'chonk 0' }, { chonk: 10, label: 'chonk 10' }, { chonk: 5, gear: sword, label: 'chonk 5, a sword (strapped)' }, { chonk: 5, remote: true, label: 'chonk 5, REMOTE view' }];
  M.push({ id: 'gallop-turn', title: 'Shift held, A then D on the fixed camera: the heading snaps 45 degrees at t = 0, then 90 degrees back at 0.5 s', n: 20, dt: snap(1 / 30), t0: snap(-0.1),
    cell: 150, gameH: 140, note: `${shiftV.toFixed(1)} u/s; main.js sets the heading on one frame, motion.js turns the body after it`, blocks: turnBlocks, at: turnAt(true, 'snap') });
  M.push({ id: 'gallop-circle', title: 'Shift + W + A held on the chase camera: a steady turn at 2.36 rad/s from t = 0', n: 20, dt: snap(1 / 30), t0: snap(-0.1),
    cell: 150, gameH: 140, note: `${shiftV.toFixed(1)} u/s, a circle 4.8 u across`, blocks: turnBlocks, at: turnAt(true, 'circle') });
  M.push({ id: 'scamper-turn', title: 'no Shift, A then D on the fixed camera: the heading snaps 45 degrees at t = 0, then 90 degrees back at 0.5 s', n: 20, dt: snap(1 / 30), t0: snap(-0.1),
    cell: 150, gameH: 140, note: `${plainV} u/s, the upright scamper`, blocks: turnBlocks.filter((b) => !b.gear), at: turnAt(false, 'snap') });
  M.push({ id: 'turn', title: 'turn: a 180 degree reversal while running', n: 10, dt: snap(1 / 30), t0: -0.1,
    note: 'store.me.rot = atan2(input) every frame (main.js run block): the HEADING snaps at t = 0 (gameplay); the body turns through motion.js.',
    at: (tm, S) => { const yaw = tm < 0 ? 0 : Math.PI; const [vx, vz] = fwd(yaw, C.BASE_SPEED); return { st: { ...idleSt(), moving: true }, yaw, ...travel(S, vx, vz) }; } });
  M.push({ id: 'stop', title: 'stop: running, then the stick released at t = 0', n: 10, dt: snap(1 / 20), t0: -0.1,
    note: 'moving false and the body stops dead at t = 0 (the game has no run-out): the settle is the springs.',
    at: (tm, S) => (tm < 0 ? { st: { ...idleSt(), moving: true }, ...travel(S, 0, C.BASE_SPEED) } : { st: idleSt(), ...travel(S, 0, 0) }) });
  M.push({ id: 'startle', title: 'hit while standing (t = 0): the tail puffs and bristles, the body starts', n: 10, dt: snap(1 / 15), t0: -0.07,
    note: 'net.js stamps entity.startledAt on an unblocked hit (local and remote): render-only, no wire field',
    at: (tm) => ({ st: idleSt(), startle: tm < 0 ? 0 : 1 }) });
  const jumpAt = (tm, S, blk) => {
    const v0 = tapV(C);
    if (tm < 0) return { st: idleSt() };
    const a = arc(C, v0, tm);
    if (a.air) return { st: { ...idleSt(), ...UP(), jumping: true, jumpVel: a.v }, y: a.y, ry: a.y };
    return { st: idleSt(), y: 0, ry: 0 };
  };
  M.push({ id: 'jump', title: 'standing jump (tap): the press is the launch, rise, apex, fall, land', n: 12, dt: 0.1, t0: -0.1, vertical: true, gameH: 230,
    note: `tap -> v0 ${tapV(C).toFixed(2)} u/s, g ${C.GRAVITY}: apex ${(tapV(C) ** 2 / 2 / C.GRAVITY).toFixed(2)} u at ${(tapV(C) / C.GRAVITY).toFixed(2)} s, lands ${(2 * tapV(C) / C.GRAVITY).toFixed(2)} s. (Before the motion build: no landing beat, and remotes saw an idle float.)`,
    at: jumpAt, remoteRow: true, tailContrast: true });
  // HELD ALL THE WAY: the same top as a launch at 1.3 x JUMP_V (test/leapcheck.mjs measures the two against each other).
  const fullV = C.JUMP_V * 1.3;
  M.push({ id: 'jump-full', title: 'standing jump, held: launch, apex, land', n: 13, dt: 0.1, t0: -0.1, vertical: true, gameH: 260,
    note: `v0 ${fullV.toFixed(2)} u/s: apex ${(fullV * fullV / 2 / C.GRAVITY).toFixed(2)} u at ${(fullV / C.GRAVITY).toFixed(2)} s, lands ${(2 * fullV / C.GRAVITY).toFixed(2)} s`,
    at: (tm) => {
      if (tm < 0) return { st: idleSt() };
      const a = arc(C, fullV, tm);
      if (a.air) return { st: { ...idleSt(), ...UP(), jumping: true, jumpVel: a.v }, y: a.y, ry: a.y };
      return { st: idleSt(), y: 0, ry: 0 };
    }, remoteRow: true });
  // THE LANDING, isolated: stepping off a 3 u ledge (a fall with no launch), touchdown at t = 0.
  const dropH = 3;
  const dropT = Math.sqrt(2 * dropH / C.GRAVITY);
  M.push({ id: 'drop', title: `landing: a ${dropH} u fall, touchdown at t = 0`, n: 12, dt: snap(1 / 20), t0: -0.15, vertical: true, gameH: 200,
    note: `impact ${(C.GRAVITY * dropT).toFixed(1)} u/s (a tap jump lands at ${tapV(C).toFixed(1)}). The landing beat scales with impact speed and chonk.`,
    at: (tm) => {
      if (tm < -dropT) return { st: idleSt(), y: dropH, ry: dropH };
      if (tm < 0) { const f = tm + dropT; return { st: { ...idleSt(), jumping: true, jumpVel: -C.GRAVITY * f }, y: dropH - 0.5 * C.GRAVITY * f * f, ry: dropH - 0.5 * C.GRAVITY * f * f }; }
      return { st: idleSt(), y: 0, ry: 0 };
    } });
  M.push({ id: 'leap', title: 'running jump = LEAP (tap with a direction held)', n: 13, dt: 0.1, t0: -0.2, vertical: true, gameH: 230,
    note: 'heldMoveDirWorld() at the press turns every moving jump into a leap: armpose.js leapPose phase 0..1 (push, stretch, the reach over the last third), touchdown on the forepaws, the hind feet a beat later, then the bound',
    at: (tm, S) => {
      const v0 = tapV(C);
      const go = travel(S, 0, C.BASE_SPEED); // running in, leaping at max(leapSpeed(0), run) = 7 u/s, running on
      if (tm < 0) return { st: { ...idleSt(), moving: true }, ...go };
      const a = arc(C, v0, tm);
      if (a.air) return { st: { ...idleSt(), ...UP(), moving: true, jumping: true, jumpVel: a.v, leaping: true, leapPhase: Math.min(1, tm / a.land) }, y: a.y, ry: a.y, ...go };
      return { st: { ...idleSt(), moving: true, leapLandedAt: (T0 + a.land) * 1000 }, y: 0, ry: 0, ...go };
    }, remoteRow: true, tailContrast: true });
  // LEAP-GLIDE LANE: THE TOUCHDOWN, from the side at 1/60 s. The long leap (a full charge: the leap's
  // top speed, LEAP_SPEED_MAX 10.5 u/s across, the charged jump's JUMP_V x 1.3 up), touchdown at
  // t = 0; blocks that run on into the bound and that stop dead. Real heights in the close view too
  // (closeY), over the ground, so the contact order reads.
  const LEAP_MAX = 10.5;
  const leapLand = (v0, hs, stop) => (tm, S) => {
    const F = (2 * v0) / C.GRAVITY;
    const go = travel(S, 0, tm < 0 || !stop ? hs * (tm < -F ? C.BASE_SPEED / hs : 1) : 0);
    if (tm < -F) return { st: { ...idleSt(), moving: true }, ...go };
    if (tm < 0) { const a = arc(C, v0, tm + F); return { st: { ...idleSt(), moving: true, jumping: true, jumpVel: a.v, leaping: true, leapPhase: Math.min(1, (tm + F) / F) }, y: a.y, ry: a.y, ...go }; }
    return { st: { ...idleSt(), moving: !stop, leapLandedAt: T0 * 1000 }, y: 0, ry: 0, ...go };
  };
  M.push({ id: 'leap-touch', title: 'the long leap\'s touchdown, from the side, 1/60 s (touchdown at t = 0)', n: 21, dt: snap(1 / 60), t0: snap(-0.1), closeY: true, groundOn: true, gameH: 190, cell: 220,
    closeView: { yaw: Math.PI / 2, pitch: 0.06 },
    note: `full charge: ${LEAP_MAX} u/s across, ${fullV.toFixed(2)} u/s up; the reach over the last third, forepaws first, the hind feet a beat later, then the bound or rest`,
    blocks: [{ chonk: 5, label: 'chonk 5, runs on' }, { chonk: 5, stop: true, label: 'chonk 5, stops' }, { chonk: 0, label: 'chonk 0, runs on' }, { chonk: 10, label: 'chonk 10, runs on' }],
    beforeBlocks: [{ chonk: 5, label: 'chonk 5, runs on' }],
    at: leapLand(fullV, LEAP_MAX, false), atFor: (blk) => leapLand(fullV, LEAP_MAX, !!blk.stop) });
  // STANDING vs RUNNING vs LEAP landings, touchdown aligned at t = 0 in every block.
  const drop = (h, hs) => (tm, S) => {
    const F = Math.sqrt((2 * h) / C.GRAVITY);
    const go = travel(S, 0, hs);
    if (tm < -F) return { st: { ...idleSt(), moving: hs > 0 }, y: h, ry: h, ...go };
    if (tm < 0) { const f = tm + F; const y = h - 0.5 * C.GRAVITY * f * f; return { st: { ...idleSt(), moving: hs > 0, jumping: true, jumpVel: -C.GRAVITY * f }, y, ry: y, ...go }; }
    return { st: { ...idleSt(), moving: hs > 0 }, y: 0, ry: 0, ...go };
  };
  const standAt = (tm) => { const v0 = tapV(C), F = (2 * v0) / C.GRAVITY; const a = arc(C, v0, tm + F); return tm < -F ? { st: idleSt() } : tm < 0 ? { st: { ...idleSt(), jumping: true, jumpVel: a.v }, y: a.y, ry: a.y } : { st: idleSt(), y: 0, ry: 0 }; };
  const landKinds = {
    stand: standAt,
    scamper: drop(1.2, C.BASE_SPEED * 0.45),
    runoff: drop(3, C.BASE_SPEED),
    leap: leapLand(tapV(C), C.BASE_SPEED, false),
  };
  M.push({ id: 'landings', title: 'landings compared: standing jump, running off a ledge, the leap (touchdown at t = 0)', n: 13, dt: snap(1 / 30), t0: snap(-0.1), closeY: true, groundOn: true, gameH: 190,
    closeView: { yaw: Math.PI / 2, pitch: 0.06 },
    note: 'forepaws-first weight by the motion (armpose.js landingForeK: across over down speed): standing 0, scamper off 1.2 u ~0.4, run off 3 u ~0.8, leap 1',
    blocks: [{ chonk: 5, kind: 'stand', label: 'standing tap jump' }, { chonk: 5, kind: 'scamper', label: 'scamper off a 1.2 u ledge' }, { chonk: 5, kind: 'runoff', label: 'run off a 3 u ledge' }, { chonk: 5, kind: 'leap', label: 'the tap leap (7 u/s)' }],
    beforeBlocks: [{ chonk: 5, kind: 'stand', label: 'standing tap jump' }, { chonk: 5, kind: 'leap', label: 'the tap leap (7 u/s)' }],
    at: landKinds.leap, atFor: (blk) => landKinds[blk.kind] || landKinds.leap });
  // GLIDE: a tap jump, jump pressed again (held) from 0.2 s; the wings open once jumpVel <= 0.5
  // (main.js glide entry). Cruise sinks at GLIDE_SINK_BASE; released at 1.35 s -> a normal fall.
  const glideAt = (tm, S) => {
    const v0 = tapV(C);
    const open = (v0 - 0.5) / C.GRAVITY;
    const rel = 1.35;
    if (tm < 0) return { st: idleSt() };
    if (tm < open) { const a = arc(C, v0, tm); return { st: { ...idleSt(), jumping: true, jumpVel: a.v }, y: a.y }; }
    if (tm < rel) return { st: { ...idleSt(), jumping: true, gliding: true, moving: true, jumpVel: -C.GLIDE_SINK_BASE }, y: 3, ...travel(S, 0, C.GLIDE_DRIFT) };
    const f = tm - rel;
    return { st: { ...idleSt(), jumping: true, moving: false, jumpVel: -C.GLIDE_SINK_BASE - C.GRAVITY * f }, y: 3, ...travel(S, 0, C.GLIDE_DRIFT * 0.6) };
  };
  M.push({ id: 'glide', title: 'glide: jump, hold -> wings open at apex -> cruise -> release -> fall', n: 12, dt: 0.15, t0: 0, air: true,
    note: `wings open the frame jumpVel <= 0.5 (${((tapV(C) - 0.5) / C.GRAVITY).toFixed(2)} s here) and close on release (1.35 s); before the motion build both were one-frame snaps. Treadmill, no ground.`,
    at: glideAt, tailContrast: true });
  // Rows at 30 / 60 / 144 fps (blk.hz): before the motion build the bank eased a per-FRAME yaw delta,
  // so the same steering banked 7.6 / 3.8 / 1.6 deg; the sheet shows the frame rates side by side.
  const fpsRows = [30, 60, 144].map((hz) => ({ chonk: 5, hz, label: `chonk 5 at ${hz} fps` }));
  M.push({ id: 'glide-bank', title: 'glide bank: straight, then full right, then full left', n: 12, dt: 0.2, t0: 0, air: true,
    blocks: [...fpsRows, { chonk: 0, label: 'chonk 0 at 60 fps' }, { chonk: 10, label: 'chonk 10 at 60 fps' }], beforeBlocks: fpsRows,
    note: `steering is ${C.GLIDE_YAW_RATE} rad/s, full right from 0.3 s, full left from 1.3 s; the bank eases on a per-SECOND turn rate now (it eased a per-FRAME yaw delta). Treadmill, no ground.`,
    at: (tm, S) => {
      // integrate the heading the way main.js does (rot += yawIn * GLIDE_YAW_RATE * dt)
      const hz = S.hz || HZ;
      if (S.f === undefined) { S.f = Math.round(tm * hz); S.yaw = 0; }
      const f = Math.round(tm * hz);
      while (S.f < f) { S.f++; const t = S.f / hz; const yin = t < 0.3 ? 0 : t < 1.3 ? 1 : -1; S.yaw += yin * C.GLIDE_YAW_RATE / hz; }
      const [vx, vz] = fwd(S.yaw, C.GLIDE_DRIFT);
      return { st: { ...idleSt(), jumping: true, gliding: true, moving: true, jumpVel: -C.GLIDE_SINK_BASE }, y: 3, yaw: S.yaw, ...travel(S, vx, vz) };
    }, tailContrast: true });
  // LEAP-GLIDE LANE: THE WHOLE GLIDE, seen from ABOVE (where the membrane reads): a tap jump, the
  // wings open at the apex, a straight cruise, a full-right turn, straight again into the flare over
  // the last 1 u, touchdown, rest. The close view follows the heading (the turn is the bank, not a
  // spin of the frame); the game camera keeps the heading.
  const flightAt = (tm, S) => {
    const v0 = tapV(C), open = (v0 - 0.5) / C.GRAVITY, flareFrom = 1.6, land = flareFrom + 1.0 / C.GLIDE_SINK_BASE;
    const hz = S.hz || HZ;
    if (S.f === undefined) { S.f = Math.round(tm * hz); S.yaw = 0; }
    const f = Math.round(tm * hz);
    while (S.f < f) { S.f++; const t = S.f / hz; const yin = t > 0.95 && t < 1.45 ? 1 : 0; S.yaw += yin * C.GLIDE_YAW_RATE / hz; }
    const [vx, vz] = fwd(S.yaw, tm < land ? C.GLIDE_DRIFT : 0);
    const go = { yaw: S.yaw, ...travel(S, vx, vz) };
    if (tm < 0) return { st: idleSt(), ...go };
    if (tm < open) { const a = arc(C, v0, tm); return { st: { ...idleSt(), jumping: true, jumpVel: a.v }, y: a.y, ...go }; }
    if (tm < land) { const gap = tm < flareFrom ? 3 : (land - tm) * C.GLIDE_SINK_BASE; return { st: { ...idleSt(), jumping: true, gliding: true, moving: true, jumpVel: -C.GLIDE_SINK_BASE, airGap: gap }, y: gap, ...go }; }
    return { st: idleSt(), y: 0, ...go };
  };
  M.push({ id: 'glide-flight', title: 'the glider, from above: open at the apex, cruise, full-right bank, flare, touchdown (~2.31 s)', n: 18, dt: 0.15, t0: 0, air: true, follow: true, gameH: 180,
    closeView: { yaw: Math.PI / 2 - 0.45, pitch: 0.95 },
    note: `wings open when jumpVel <= 0.5 (${((tapV(C) - 0.5) / C.GRAVITY).toFixed(2)} s); ${C.GLIDE_YAW_RATE} rad/s right from 0.95 to 1.45 s; the flare over the last 1 u from 1.6 s. Treadmill, no ground.`,
    at: flightAt, tailContrast: true, remoteRow: true });
  // THE JOIN, UP CLOSE (the glider-body lane: the owner's test is "does it look bolted on"). The same
  // glide at five moments: the wings half out (0.46 s), nearly out (0.52), the cruise, the bank, the
  // flare. Each sheet looks at the +X flank from one side (above / below / the side), zoomed on the join
  // (focus: that flank's middle, body-local); a light, a medium and a dark fur across chonk 0 / 5 / 10.
  const joinTimes = [0.46, 0.52, 0.8, 1.3, 2.05];
  const joinAt = (tm, S) => flightAt(tm, S);
  const joinBlocks = [
    { chonk: 5, look: { fur: 2 }, label: 'fur 2 (russet), chonk 5' },
    { chonk: 0, look: { fur: 11, belly: 0 }, label: 'fur 11 (cream), chonk 0' },
    { chonk: 10, look: { fur: 13, belly: 3 }, label: 'fur 13 (sable), chonk 10' },
  ];
  for (const [id, view, what, focus] of [
    ['join-above', { yaw: Math.PI / 2 - 0.3, pitch: 1.15 }, 'from above', [0.3, 0.38, 0]],
    ['join-below', { yaw: Math.PI / 2 - 0.3, pitch: -1.2 }, 'from below (lit from above, as the game lights it: the underside is in shade)', [0.25, 0.38, 0.1]],
    ['join-side', { yaw: Math.PI / 2 + 0.35, pitch: 0.1 }, 'from the side, a little behind', [0.55, 0.36, 0.05]],
  ]) {
    M.push({ id, title: `the join, ${what}: where the wing meets the body (+X flank)`, n: joinTimes.length, dt: 0.01, t0: 0, times: joinTimes, air: true, follow: true, gameH: 150, cell: 230,
      closeView: view, zoom: { focus, half: 0.64 },
      note: 'the glider sheet\'s glide at 0.46 / 0.52 (unfurling) / 0.8 (cruise) / 1.3 (the bank) / 2.05 s (the flare); zoomed on the flank', blocks: joinBlocks, beforeBlocks: [joinBlocks[0], joinBlocks[2]], at: joinAt });
  }
  // THE WING ON EVERY FUR (the glider-body lane): the border must read on a dark fur as on a light one.
  const furBlocks = [[11, 'cream'], [12, 'silver'], [2, 'russet'], [15, 'slate blue-grey'], [5, 'charcoal'], [13, 'sable']].map(([fur, name]) => ({ chonk: 5, look: { fur }, label: `fur ${fur} (${name})` }));
  M.push({ id: 'glide-furs', title: 'the wing on light and dark furs: the soft border goes dark on a light fur and pale on a dark one', n: 4, dt: 0.01, t0: 0, times: [0.8, 1.05, 1.3, 2.05], air: true, follow: true, gameH: 170, cell: 200,
    closeView: { yaw: Math.PI / 2 - 0.45, pitch: 1.05 }, note: 'the cruise, into the bank, the bank, the flare; chonk 5', blocks: furBlocks, beforeBlocks: [furBlocks[0], furBlocks[5]], at: joinAt });
  // THE MEMBRANE ON EVERY BODY: chonk 0 / 5 / 10 across all six tail styles, cruising, banking and in
  // the flare, from above; and in gear (two armour sets and a weapon, which a glide straps to the back).
  const gliderAt = (tm, S) => flightAt(tm, S);
  const tailBlocks = [0, 1, 2, 3, 4, 5].map((tail, i) => ({ chonk: [0, 5, 10][i % 3], look: { tail }, label: `tail ${tail}, chonk ${[0, 5, 10][i % 3]}` }));
  M.push({ id: 'glide-tails', title: 'the glider on every body: six tail styles across chonk 0 / 5 / 10 (cruise, the bank, the flare)', n: 6, dt: 0.3, t0: 0.6, air: true, follow: true, gameH: 170,
    closeView: { yaw: Math.PI / 2 - 0.45, pitch: 0.95 }, note: 'the same glide as the glider sheet, sampled at 0.6 / 0.9 / 1.2 / 1.5 / 1.8 / 2.1 s', blocks: tailBlocks, at: gliderAt });
  const gearBlocks = [
    { chonk: 5, gear: { w: ['thornward', 1], h: ['briarhelm', 1], b: ['bramblevest', 1] }, label: 'Bramble Ward set + its weapon, chonk 5' },
    { chonk: 10, gear: { w: ['silkspinner', 1], h: ['broodmask', 1], b: ['silkweave', 1] }, label: 'Broodsilk set + its weapon, chonk 10' },
    { chonk: 0, gear: { w: ['twigSword', 1] }, label: 'Twig Sword alone, chonk 0' },
  ];
  M.push({ id: 'glide-gear', title: 'the glider in gear: two armour sets and a weapon (the glide straps it to the back; it is back in the paw on landing)', n: 8, dt: 0.3, t0: 0.3, air: true, follow: true, gameH: 170,
    closeView: { yaw: Math.PI / 2 - 0.45, pitch: 0.95 }, note: 'the glider sheet\'s glide, 0.3 to 2.4 s (touchdown ~2.31 s)', blocks: gearBlocks, at: gliderAt });
  // GLIDE LANDING: cruising in at the neutral sink toward the ground, touchdown at t = 0. airGap is
  // the render-only height over the ground the game measures (local physics step, remote loop).
  M.push({ id: 'glide-land', title: 'glide landing: the flare over the last 1 u, touchdown at t = 0', n: 12, dt: snap(1 / 15), t0: -0.6, vertical: true, gameH: 200,
    note: `cruising at sink ${C.GLIDE_SINK_BASE} u/s and ${C.GLIDE_DRIFT} u/s forward; the nose comes up, the limbs reach forward, the tail brakes`,
    at: (tm, S) => {
      const go = travel(S, 0, tm < 0 ? C.GLIDE_DRIFT : C.GLIDE_DRIFT * Math.max(0, 1 - tm * 6));
      if (tm < 0) { const h = -tm * C.GLIDE_SINK_BASE; return { st: { ...idleSt(), jumping: true, gliding: true, moving: true, jumpVel: -C.GLIDE_SINK_BASE, airGap: h }, y: h, ry: h, ...go }; }
      return { st: { ...idleSt(), moving: tm < 0.15 }, y: 0, ry: 0, ...go };
    } });
  // CLIMB: an airborne approach, the latch at t=0, CLIMB_SPEED ascent to 0.9 s, then a hold.
  // Climb and mantle are seen from BEHIND: the close view from behind the +X shoulder, the game
  // camera with the squirrel facing up-screen into the trunk (the owner's "from behind and above").
  const behind = { closeView: { yaw: Math.PI / 2 + 0.7, pitch: 0.25 }, gameYaw: -3 * Math.PI / 4 };
  M.push({ id: 'climb', title: 'climb: airborne approach, latch (t=0), ascent, stop and hang', n: 13, dt: 0.1, t0: -0.1, bark: true, ...behind,
    note: `climb cycle phase advances 4.2 rad per unit climbed (${C.CLIMB_SPEED} u/s): stride 0.62 s; bark plane drawn at the latch contact.`,
    at: (tm) => {
      if (tm < 0) return { st: { ...idleSt(), jumping: true, jumpVel: 1.5 } };
      const up = Math.min(tm, 0.9) * C.CLIMB_SPEED;
      return { st: { ...idleSt(), climbing: true, climbStand: { gap: 0.45, lift: 2 } }, y: up, ry: 0 };
    } });
  const barkSt = () => ({ ...idleSt(), climbing: true, climbStand: { gap: 0.45, lift: 2 } });
  M.push({ id: 'climb-stride', title: 'the trunk bound: one stride and a bit, going up', n: 13, dt: snap(1 / 20), t0: 0.6, bark: true, ...behind, at: (tm) => ({ st: barkSt(), y: Math.max(0, tm) * C.CLIMB_SPEED, ry: 0 }) });
  M.push({ id: 'climb-down', title: 'climbing: up, a stop, then down head first', n: 13, dt: 0.1, t0: 0.5, bark: true, ...behind, at: (tm) => ({ st: { ...barkSt(), climbStand: { gap: 0.45, lift: 5 } }, y: 4 + (tm < 0.6 ? tm : tm < 0.8 ? 0.6 : 1.4 - tm) * C.CLIMB_SPEED, ry: 0 }) });
  // THE TOP: up the bark, over the lip on the pull-up's own path (climbmove.js: `heave` runs 0 to 1 while the body is carried
  // up and in), and onto its feet. It was a one-frame hop from the bark to the deck, which the game stopped doing with the pull-up.
  M.push({ id: 'mantle', title: 'over the lip: the last of the climb, the pull-up, and onto its feet', n: 13, dt: snap(1 / 15), t0: -0.1, groundOn: true, bark: true, ...behind,
    note: 'climbmove.js climbPull: 0.5 s from the bark to the deck, heavePose over it',
    at: (tm) => {
      const T = 0.5, u = Math.min(1, Math.max(0, tm / T)), s = u * u * (3 - 2 * u), a = 1 - s, up = 3 * s * a * a + 3 * s * s * a + s ** 3, inn = 3 * s * s * a + s ** 3;
      if (tm < 0) return { st: barkSt(), y: -0.8 + tm * C.CLIMB_SPEED, ry: 0, barkOn: true };
      if (u < 1) return { st: { ...barkSt(), climbStand: null, heave: u }, y: -0.8 + up * 0.8 + 0.25 * 4 * s * a, z: inn * 0.9, ry: 0, barkOn: false };
      return { st: idleSt(), y: 0, z: 0.9, ry: 0, barkOn: false };
    } });
  M.push({ id: 'climb-back', title: 'a short way down: it backs down, nose up', n: 13, dt: snap(1 / 15), t0: -0.5, warm: 0.2, bark: true, groundOn: true, ...behind,
    at: (tm) => tm < 0 ? { st: { ...barkSt(), climbStand: { gap: 0.45, lift: -tm * C.CLIMB_SPEED } }, y: -tm * C.CLIMB_SPEED, ry: 0, barkOn: true } : { st: idleSt(), y: 0, ry: 0, barkOn: false } });
  M.push({ id: 'climb-foot', title: 'down the trunk head first to its foot, and off onto the ground', n: 13, dt: snap(1 / 15), t0: -1.1, bark: true, groundOn: true, ...behind,
    at: (tm) => tm < 0 ? { st: { ...barkSt(), climbStand: { gap: 0.45, lift: -tm * C.CLIMB_SPEED } }, y: -tm * C.CLIMB_SPEED, ry: 0, barkOn: true } : { st: idleSt(), y: 0, ry: 0, barkOn: false } });
  M.push({ id: 'climb-round', title: 'round the trunk: up, then sideways, then a stop', n: 13, dt: 0.1, t0: 0.4, bark: true, ...behind,
    at: (tm) => ({ st: barkSt(), y: 1 + Math.min(tm, 0.5) * C.CLIMB_SPEED, x: -Math.max(0, Math.min(0.6, tm - 0.5)) * C.CLIMB_SPEED, ry: 0 }) });
  const swing = (gear, thrownAt) => (tm) => {
    const a = tm < 0 ? 1 : Math.min(1, tm * 3); // attackAnimT += dt*3 (main.js)
    return { st: { ...idleSt(), attackAnimT: a }, thrown: thrownAt !== undefined && tm >= thrownAt && tm < thrownAt + 0.72 };
  };
  M.push({ id: 'attack-melee', title: 'attack: the one swing (Twig Sword), 333 ms', n: 12, dt: snap(1 / 30), t0: 0, gear: { w: ['twigSword', 1] },
    note: 'attackAnimT += dt*3 for EVERY weapon; grip.js swingArmR: anticipate 0-83 ms, strike 83-167, settle 167-333. Body lunge sin(a*pi); since the motion build the tail and shoulders follow through on it and the feet stay planted.',
    at: swing() });
  M.push({ id: 'attack-families', title: 'attack: same swing, other weapon families (chonk 5)', n: 12, dt: snap(1 / 30), t0: 0,
    blocks: [
      { chonk: 5, gear: { w: ['acornMace', 1] }, label: 'Acorn Mace (heavy, spd 0.8)' },
      { chonk: 5, gear: { w: ['twigBow', 1] }, label: 'Twig Bow (ranged)' },
      { chonk: 5, gear: { w: ['boomerang', 1] }, label: 'Oak Boomerang (thrown)', thrownAt: 0.1 },
    ],
    note: 'no branch on weapon type anywhere in animateSquirrel: a bow and a boomerang play the overhead chop',
    at: swing(), atFor: (blk) => swing(blk.gear, blk.thrownAt) });
  M.push({ id: 'block', title: 'block (hold to guard)', n: 8, dt: 0.4, t0: 0, gear: { w: ['twigSword', 1] },
    note: 'q = sin(2t): 0.05 rad quiver on the guard arms and the tail. Replicates (snapshot element 11).',
    at: () => ({ st: { ...idleSt(), blocking: true } }) });
  const ability = (kind) => (tm) => ({ st: { ...idleSt(), abilityKind: kind, abilityAnimT: tm < 0 ? 1 : Math.min(1, tm * 2.5) } });
  M.push({ id: 'ability-tailsweep', title: 'ability: tail sweep (400 ms)', n: 13, dt: snap(1 / 30), t0: 0, gear: { w: ['twigSword', 1] },
    note: 'abilityAnimT += dt*2.5; body spins 2 pi, tail scaled up to (1.6, 2.1, 1.6)', at: ability('tailsweep') });
  M.push({ id: 'ability-bellyflop', title: 'ability: belly flop from a jump (held flat until touchdown)', n: 13, dt: 0.1, t0: 0.2, vertical: true, gameH: 230,
    note: 'pressed 0.3 s after a tap jump: abilityAnimT pinned at 0.5 while airborne, then 0.5 -> 1 over 0.2 s after touchdown',
    at: (tm, S) => {
      const v0 = tapV(C);
      const a = arc(C, v0, tm);
      const press = 0.3;
      if (tm < press) return { st: { ...idleSt(), jumping: a.air, jumpVel: a.v }, y: a.y, ry: a.y };
      const since = tm - press;
      let at = Math.min(0.5, since * 2.5);
      if (!a.air) at = Math.min(1, 0.5 + (tm - a.land) * 2.5);
      return { st: { ...idleSt(), jumping: a.air, jumpVel: a.v, abilityKind: 'bellyflop', abilityAnimT: at }, y: a.y, ry: a.y };
    } });
  M.push({ id: 'ability-bite', title: 'ability: bite (the 3rd-hit combo finisher, 400 ms)', n: 13, dt: snap(1 / 30), t0: 0, gear: { w: ['twigSword', 1] },
    note: 'body lunge 0.6 forward + 0.55 pitch (0.7 before the motion build, which drove the chin into the floor); arms and head do nothing of their own', at: ability('bite') });
  M.push({ id: 'ability-acorn-throw', title: 'ability: acorn throw (400 ms)', n: 13, dt: snap(1 / 30), t0: 0, gear: { w: ['twigSword', 1] },
    note: 'the throw is a body lean (-0.4 pitch) and a tail flick: no arm moves', at: ability('acorn-throw') });
  M.push({ id: 'nap-curl', title: 'sleep / curlnap, variant 0 (the ball): ease in 0.85 s, release on a move at 1.8 s', n: 12, dt: 0.2, t0: 0,
    note: 'restpose.js applyRestCurl; release blends out over 0.35 s (only into idle/walk)',
    at: (tm) => (tm < 0 ? { st: idleSt() } : tm < 1.8 ? { st: { ...idleSt(), emoteKind: 'sleep', emoteT: tm, emoteV: 0 } } : { st: { ...idleSt(), moving: true } }) });
  M.push({ id: 'nap-sprawl', title: 'sleep / curlnap, variant 1 (back sprawl): ease in, release at 1.8 s', n: 12, dt: 0.2, t0: 0,
    note: 'restpose.js applyRestSprawl; the variant is server-rolled (emoteV)',
    at: (tm) => (tm < 0 ? { st: idleSt() } : tm < 1.8 ? { st: { ...idleSt(), emoteKind: 'sleep', emoteT: tm, emoteV: 1 } } : { st: { ...idleSt(), moving: true } }) });
  const tall = new Set(['cheer', 'joy', 'frontflip', 'backflip', 'sideflip', 'dance']);
  for (const kind of Object.keys(EMOTE_DUR)) {
    if (kind === 'sleep' || kind === 'curlnap') continue; // the two naps above
    M.push(emoteMotion(kind, EMOTE_DUR[kind], { gameH: tall.has(kind) ? 230 : undefined }));
  }
  return M;
}

// ---------------------------------------------------------------------------------------------
// 3. The driver
// ---------------------------------------------------------------------------------------------
// env = { createSquirrel, applyGear, setWeaponThrown, anim: { animateSquirrel, setClock }, remote }
// blk = { chonk, look, gear, remote, thrownAt }. Calls onFrame(i, tm, ent, fr) right after
// animateSquirrel has posed sheet frame i, and onTick(tm, ent, fr), if given, after EVERY 60 Hz
// frame from t0 on (the measurer's snap detector). A fresh entity per run, so eases start clean.
// blk.hz (default 60) runs the whole motion at another frame rate: the measurer uses it to show
// that motion.js's eases give the same pose at 30, 60 and 144 fps.
export function runMotion(M, env, blk, onFrame, onTick) {
  const look = { fur: 2, tail: 0, ears: 1, ...(blk.look || {}), chonk: blk.chonk };
  const ent = env.createSquirrel(look);
  const gear = blk.gear || M.gear;
  if (gear) env.applyGear(ent, gear);
  const at = M.atFor ? M.atFor(blk) : M.at;
  const hz = blk.hz || HZ;
  const S = { hz };
  const warm = M.warmFor ? M.warmFor(blk) : M.warm ?? 1.0;   // (warmFor: a block's own run-in, so one block can start the same run at another point of its stride)
  const first = Math.round((M.t0 - warm) * hz);
  const step = Math.max(1, Math.round(M.dt * hz));
  const t0f = Math.round(M.t0 * hz);
  // M.times (optional): the sheet frames at these motion times instead of every dt
  const timesF = M.times ? M.times.map((x) => Math.round(x * hz)) : null;
  const last = timesF ? timesF[timesF.length - 1] : t0f + step * (M.n - 1);
  let i = 0;
  for (let f = first; f <= last; f++) {
    const tm = f / hz;
    const fr = at(tm, S, blk);
    env.anim.setClock(T0 + tm);
    ent.group.position.set(fr.x || 0, fr.y || 0, fr.z || 0);
    ent.group.rotation.y = fr.yaw || 0;
    if (env.setWeaponThrown && ent.weaponMesh) env.setWeaponThrown(ent, !!fr.thrown);
    if (fr.startle !== undefined) ent.startledAt = fr.startle; // net.js stamps this on a hit (MOTION: the tail puff)
    let st = fr.st;
    if (blk.remote) { st = {}; for (const k of env.remote) if (fr.st[k] !== undefined) st[k] = fr.st[k]; }
    // local: t is wall seconds (performance.now()/1000); remote: its own animT, real seconds since
    // it spawned (main.js rp.animT += dt), so any offset is honest. 37 s here.
    env.anim.animateSquirrel(ent, st, blk.remote ? 37 + tm : T0 + tm);
    // M.post (optional): a layer drawn over the shipped pose (the weapons design pass poses a proposal
    // this way, so it is drawn beside the game's own motion without touching the game)
    if (M.post) M.post(ent, tm, fr, blk);
    if (onTick && f >= t0f) onTick(tm, ent, fr);
    if (timesF ? timesF[i] === f : f >= t0f && (f - t0f) % step === 0) { onFrame(i, tm, ent, fr); i++; }
  }
  return ent;
}
