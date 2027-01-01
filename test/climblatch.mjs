
import fs from 'node:fs';
import { register } from 'node:module';
import {
  generateZone, worldToTile, tileToWorld, climbColumnAt, mantleTargetAt, climbLatchTargetAt, canMoveTo, airMoveTo, resolveHeight, heightAt, TILE, STEP_MAX,
} from '../shared/dungeon.js';
import * as CPATH from '../shared/climbpath.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
// Code-shape assertions must look at CODE. The comments in main.js quote the very probe they
// replaced, so a naive regex over the raw file matches the explanation instead of the bug.
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const MAIN = codeOnly(fs.readFileSync('public/js/main.js', 'utf8'));
// climbcue.js is a BROWSER module (it imports '/shared/dungeon.js' by root-absolute path); the
// same resolve hook test/coach.mjs uses maps that onto the repo, so the module under test is the
// file that ships.
register('./_threehook.mjs', import.meta.url);
const cue = await import('../public/js/climbcue.js');

// The zone the proof walks, generated the same way the server generates it.
const d = generateZone('firsthollow', 810502026);

// THE CONTACT POINTS, taken from the recorded traces rather than invented: where the client
// actually came to rest when a real keyboard pushed it into the trunk.
const AXIS = { x: 83.00, z: 26.45, dx: 0, dz: -1 };                                // pure -z into the bark face of (41,12)
const DIAG = { x: 83.55, z: 26.45, dx: Math.SQRT1_2, dz: -Math.SQRT1_2 };          // wedged in the bark/perch corner
const FEET = 1.5;   // the deck the player stands on, and the server's p.elev at the latch
const STEP = 0.117; // one frame of BASE_SPEED at 60 fps — the step the client predicts

// ===========================================================================
// 0 · THE GEOMETRY THE WHOLE TEST RESTS ON
// Asserted first so a re-authored nook fails HERE, naming itself, rather than as a confusing
// silence three sections down.
// ===========================================================================
console.log('CLIMB LATCH 0 — the First Hollow still has the trunk this test pushes into');
{
  const near = climbColumnAt(d, 41, 12);
  ok(!!near && near.base === 1.5 && near.top === 4.5, `bark at (41,12): base 1.5, top 4.5 (got ${JSON.stringify(near)})`);
  // THE CORNER THE PLAYER FACES TOPS OUT. fix/climbing stood the tree free so a climber can go all
  // the way round it, and put the perch on the DIAGONAL of its south-east corner, where it is out of
  // the way round: that corner cell tops out onto it (mantleTargetAt, the climb's own rule), so the
  // cell a player on the deck south of the trunk grabs is one that leads somewhere.
  const e = mantleTargetAt(d, 41, 12, near.top);
  const et = e && worldToTile(e.x, e.z);
  ok(!!et && et.tx === 42 && et.ty === 13 && Math.abs(e.elev - 4.5) < 1e-9, `(41,12) tops out at 4.5 onto the perch at (42,13) (got ${JSON.stringify(et)})`);
  ok([[40, 11], [41, 11], [40, 12]].every(([x, y]) => !!climbColumnAt(d, x, y)), 'all four cells of the trunk resolve a column');
  ok(!climbColumnAt(d, 41, 13), 'the deck tile (41,13) the player pushes FROM is not itself climbable');
}

// ===========================================================================
// A · ROOT CAUSE 1 — A FALLBACK THAT CANNOT MOVE YOU IS NOT MOVEMENT
//
// The fallback chain is lifted out of the shipped main.js and executed, so this measures what
// ships rather than a transcription of it.
// ===========================================================================
const { sideStep } = await import(new URL('../public/js/sidestep.js', import.meta.url).href);
console.log('\nCLIMB LATCH A — pushing straight into bark no longer reports "moved"');
{
  const start = MAIN.indexOf('const fromX = store.me.x;');
  const endMark = 'const movedThisFrame = store.me.x !== fromX || store.me.z !== fromZ;';
  const end = MAIN.indexOf(endMark, start);
  ok(start > 0 && end > start, 'found the movement fallback chain in main.js');
  const body = start > 0 && end > start ? MAIN.slice(start, end + endMark.length) : '';

  // Everything the slice touches, and nothing else. `store.me` is mutated by the slice, which is
  // the point: the assertion below is about the POSITION, not about what a canMoveTo returned.
  const run = (src, from, to) => {
    const store = { dungeon: d, me: { x: from.x, z: from.z } };
    // eslint-disable-next-line no-new-func
    const f = new Function('store', 'canMoveTo', 'airMoveTo', 'airFoot', 'nx', 'nz', 'refH', 'canDrop', 'canLeap', 'climbLatchTargetAt', 'sideStep', 'wx', 'wz', 'len', 'step', `${src}\n; return movedThisFrame;`);
    const moved = f(store, canMoveTo, airMoveTo, () => undefined, to.nx, to.nz, FEET, false, false, climbLatchTargetAt, sideStep, to.nx - from.x, to.nz - from.z, Math.hypot(to.nx - from.x, to.nz - from.z) || 1, STEP);
    return { moved, x: store.me.x, z: store.me.z };
  };
  // The PRE-FIX shape, written out so the section cannot pass by accident.
  const PREFIX_BODY = `
    let movedThisFrame = false;
    if (canMoveTo(store.dungeon, store.me.x, store.me.z, nx, nz, 0.45, refH, canDrop, canLeap)) {
      store.me.x = nx; store.me.z = nz; movedThisFrame = true;
    } else if (canMoveTo(store.dungeon, store.me.x, store.me.z, nx, store.me.z, 0.45, refH, canDrop, canLeap)) {
      store.me.x = nx; movedThisFrame = true;
    } else if (canMoveTo(store.dungeon, store.me.x, store.me.z, store.me.x, nz, 0.45, refH, canDrop, canLeap)) {
      store.me.z = nz; movedThisFrame = true;
    }`;

  const push = { nx: AXIS.x, nz: AXIS.z - STEP }; // pure -z: nx is EXACTLY the current x
  ok(push.nx === AXIS.x, 'an axis-aligned push leaves the other axis bit-identical — the premise of the whole bug');
  ok(!canMoveTo(d, AXIS.x, AXIS.z, push.nx, push.nz, 0.45, FEET, false, false),
    'the move into the bark is blocked (the body crosses into the trunk tile)');
  ok(canMoveTo(d, AXIS.x, AXIS.z, push.nx, AXIS.z, 0.45, FEET, false, false),
    "…and the x-only fallback is a ZERO-LENGTH move, which canMoveTo answers `true` — correctly, and uselessly");

  const before = run(PREFIX_BODY, AXIS, push);
  ok(before.moved === true && before.x === AXIS.x && before.z === AXIS.z,
    'PRE-FIX: the old chain reports movedThisFrame=true while the position does not change by one bit — the false "moved" that swallowed the auto-latch on every frame');

  const after = run(body, AXIS, push);
  ok(after.moved === false && after.x === AXIS.x && after.z === AXIS.z,
    'SHIPPED: the same push reports movedThisFrame=false, so the latch block below it actually runs');

  // …and the fix must not have turned real movement off. An unobstructed step still moves.
  const openFrom = { x: 83.0, z: 27.0 };
  const openTo = { nx: 83.0, nz: 27.0 + STEP }; // back south along the deck, away from the trunk
  const open = run(body, openFrom, openTo);
  ok(open.moved === true && open.z === openTo.nz, 'an unobstructed axis-aligned step still moves and still reports moved=true');

  // A push that SLIDES along a wall is movement too — only the zero-length case changed.
  const slideFrom = { x: AXIS.x, z: AXIS.z };
  const slide = run(body, slideFrom, { nx: AXIS.x - STEP, nz: AXIS.z - STEP }); // into the bark AND west
  ok(slide.moved === true && slide.x === AXIS.x - STEP && slide.z === AXIS.z,
    'a diagonal push into the wall still slides along it on the free axis, and that still counts as movement');
}

// ===========================================================================
// B · ROOT CAUSE 2 — THE LOOK-AHEAD HAS TO LEAVE THE PLAYER'S OWN TILE
// ===========================================================================
console.log('\nCLIMB LATCH B — the latch look-ahead finds the bark a player is pressed against');
{
  // The probe main.js used to run, reproduced exactly.
  const oldProbe = (p) => {
    const t = worldToTile(p.x + p.dx * 0.6, p.z + p.dz * 0.6);
    const col = climbColumnAt(d, t.tx, t.ty);
    return col && col.top > FEET + STEP_MAX ? { tx: t.tx, ty: t.ty, col } : null;
  };

  const hereDiag = worldToTile(DIAG.x, DIAG.z);
  const probedDiag = worldToTile(DIAG.x + DIAG.dx * 0.6, DIAG.z + DIAG.dz * 0.6);
  ok(probedDiag.tx === hereDiag.tx && probedDiag.ty === hereDiag.ty,
    `PRE-FIX: from the corner contact point the 0.6 u probe lands on the player's OWN tile (${probedDiag.tx},${probedDiag.ty}) — 0.6 on a diagonal is 0.42 per axis, less than the 0.45 body radius holding them off the wall`);
  ok(oldProbe(DIAG) === null, '…so the old probe found nothing climbable and the client never asked for a latch');

  const diag = climbLatchTargetAt(d, DIAG.x, DIAG.z, DIAG.dx, DIAG.dz, FEET);
  ok(!!diag && diag.tx === 41 && diag.ty === 12,
    `SHIPPED: climbLatchTargetAt steps a TILE in the push direction and finds the trunk at (${diag?.tx},${diag?.ty})`);

  // The axis-aligned push is the case the old probe DID get right — which is worth pinning,
  // because it is what makes defect 1 a separate defect rather than the same one twice.
  ok(!!oldProbe(AXIS), 'the old probe was correct for a pure axis-aligned push — defect 1 is what killed that case, not this one');
  const axis = climbLatchTargetAt(d, AXIS.x, AXIS.z, AXIS.dx, AXIS.dz, FEET);
  ok(!!axis && axis.tx === 41 && axis.ty === 12, 'and the helper agrees there: the bark straight ahead at (41,12)');

  // The helper's refusals — the ones that keep a client from asking for latches the server
  // (game.js latchClimb) would only refuse.
  ok(climbLatchTargetAt(d, AXIS.x, AXIS.z, AXIS.dx, AXIS.dz, 4.5) === null,
    'no latch when the feet are already at the column top — latchClimb wants at least STEP_MAX of headroom');
  const mid = tileToWorld(30, 14); // open runway, nothing climbable anywhere near
  ok(climbLatchTargetAt(d, mid.x, mid.z, 1, 0, 0) === null, 'no latch out in the open where there is no column');
  ok(climbLatchTargetAt(d, AXIS.x, AXIS.z, 0, 0, FEET)?.ty === 12,
    'a zero-length direction drops the preference and still finds the trunk among the four neighbours (the touch stick can hand over a dead vector)');
  // Reach, on both sides of the line: standing at the far edge of the deck tile the trunk is
  // 2.8 u away, inside the server's TILE + 1.2 but outside a shortened one.
  ok(!!climbLatchTargetAt(d, 83.0, 27.8, 0, -1, FEET), 'from the far edge of the deck tile the trunk is still within the server\'s TILE + 1.2 reach');
  ok(climbLatchTargetAt(d, 83.0, 27.8, 0, -1, FEET, 0.5) === null,
    '…and a shorter reach refuses it — the parameter is honoured, so the client can never ask for a latch the server would refuse on distance');
  const far = tileToWorld(37, 12);
  ok(climbLatchTargetAt(d, far.x, far.z, 1, 0, FEET) === null, 'and a squirrel three tiles short of the trunk gets nothing, direction or no direction');

  // Never the tile you are standing on, whatever the direction says.
  const onBark = tileToWorld(41, 12);
  const self = climbLatchTargetAt(d, onBark.x, onBark.z, 0, 0, FEET);
  ok(!self || self.tx !== 41 || self.ty !== 12, 'the helper never answers with the tile the player is standing in');
}

// ===========================================================================
// C · THE CALL SITE — what main.js does with the two fixes, and who reaches it
// ===========================================================================
console.log('\nCLIMB LATCH C — the shipped call site, the debounce, and the touch path');
{
  ok(/climbLatchTargetAt\(store\.dungeon, store\.me\.x, store\.me\.z, wx \/ len, wz \/ len, refH\)/.test(MAIN),
    'main.js asks climbLatchTargetAt with the push direction and refH — the SNAPPED floor layer the server uses as p.elev, not the smoothed visual me.y');
  ok(!/worldToTile\(store\.me\.x \+ \(wx \/ len\) \* 0\.6/.test(MAIN), 'the 0.6 u probe is gone from main.js');
  ok(/if \(target\) \{\s*const aim = climbCommandTarget\(\);\s*climbCommandLatch\(aim && sameTrunk\(store\.dungeon, aim, target\) \? aim : target\);/.test(MAIN),
    'the walk-in hands its target to climbCommandLatch, borrowing the F command\'s aim only within the same trunk (§D, §E)');
  ok(!/movedThisFrame = true/.test(MAIN),
    'nothing ASSIGNS movedThisFrame any more — it is derived from the position delta, so no future fallback can claim a move it did not make');
  ok(/const movedThisFrame = store\.me\.x !== fromX \|\| store\.me\.z !== fromZ;/.test(MAIN), '…and that derivation is the shipped one');
  ok(/nx !== fromX && airMoveTo/.test(MAIN) && /nz !== fromZ && airMoveTo/.test(MAIN),
    'each single-axis fallback is skipped outright when its axis does not change — a zero-length canMoveTo is never even asked');

  // The debounce survives the change: a fresh drop-off must not instantly re-grab the wall.
  ok(/now >= \(store\.me\.climbReadyAt \|\| 0\)/.test(MAIN) && /store\.me\.climbReadyAt = now \+ 500;/.test(MAIN),
    'the 500 ms latch debounce is intact on both sides — the guard and the stamp');

  // MOBILE PARITY, structurally. The joystick does not have a path of its own to keep in step: it
  // writes the SAME ix/iz the keys write, upstream of the one movement block, and the latch lives
  // inside that block. So there is one code path, and this asserts it by position rather than by
  // asserting that two copies happen to match.
  const iTouch = MAIN.indexOf('ix = touchVec.x;');
  const iGate = MAIN.indexOf('!store.me.dead && !store.me.climbing && !store.me.gliding && !store.me.ride && (ix || iz)'); // zip-slide: a ride owns the body too
  const iLatch = MAIN.indexOf('climbLatchTargetAt(store.dungeon, store.me.x, store.me.z, wx / len, wz / len, refH)');
  ok(iTouch > 0 && iGate > iTouch && iLatch > iGate,
    'the touch stick assigns ix/iz ABOVE the single movement gate, and the auto-latch sits inside that gate — the joystick reaches this code by being the same code');
  ok(/iz = -touchVec\.y;/.test(MAIN), '…with screen-up mapped to forward, so a thumb pushed at the trunk is a walk into the trunk');
  const asks = [...MAIN.matchAll(/!store\.me\.climbing && !climbLatchTargetAt\(/g)].map((m) => m.index + m[0].length - 'climbLatchTargetAt('.length);
  ok(asks.length === 1 && asks[0] > iGate && asks[0] < iLatch, 'one more asks and does not grab: the side-step, inside the movement gate');
  const sites = [...MAIN.matchAll(/climbLatchTargetAt\(/g)].map((m) => m.index).filter((i) => !asks.includes(i));
  ok(sites.length === 4, `exactly FOUR call sites: the F command's, the angled walk-in, the square walk-in and the leap's (found ${sites.length})`);
  const iLeapBlock = MAIN.indexOf('store.me.leaping && store.me.jumping && !store.me.climbing && !store.me.gliding && !store.me.dead');
  const iCmd = MAIN.indexOf('function climbCommandTarget() {');
  const iCmdEnd = iCmd > 0 ? MAIN.indexOf('\n}\n', iCmd) : -1;
  ok(iCmd > 0 && iLeapBlock > 0 && sites.length === 4
    && sites[0] > iCmd && sites[0] < iCmdEnd
    && sites[1] > iGate && sites[1] < iLeapBlock
    && sites[2] > iGate && sites[2] < iLeapBlock
    && sites[3] > iLeapBlock,
    'the first sits inside climbCommandTarget (the F command), the next two inside the movement gate (the walk-in latch, angled and square) and the last inside the leap displacement block, and no fifth for a touch path to drift into');
}


// THE SHIPPED LATCH DECISION, LIFTED. climbCommandTarget (the F command's aim), climbCommandLatch
// (what goes on the wire) and the walk-in's choice between them are sliced out of main.js and run
// against the real zone with the rest of the client stubbed, so §D and §E measure what ships.
function liftLatch() {
  const start = MAIN.indexOf('function climbCommandTarget() {');
  const latchAt = MAIN.indexOf('function climbCommandLatch(target) {');
  const end = latchAt > 0 ? MAIN.indexOf('\n}\n', latchAt) : -1;
  const walk = /if \(target\) \{\s*const aim = climbCommandTarget\(\);\s*climbCommandLatch\(aim && sameTrunk\(store\.dungeon, aim, target\) \? aim : target\);\s*\}/.exec(MAIN);
  if (!(start > 0 && latchAt > start && end > latchAt) || !walk) return null;
  const src = MAIN.slice(start, end + 2);
  // AIR GRAB (§G): climbCommandLatch now reports the arc height it is latching from, through
  // main.js's own airGrabRise(). That function lives just BELOW climbCommandLatch, outside this
  // slice, so it is injected here the same way resolveHeight and sendMove are — the pin is
  // EXTENDED to cover the new collaborator rather than relaxed to ignore it. §G asserts that the
  // shipped airGrabRise is the one being modelled.
  const riseOf = (st) => () => (st.me.jumping ? Math.max(0, st.me.jumpY || 0) : 0);
  // TREE WORLD V2 F28: the feet are main.js's standLayerH(), the snapped layer it CARRIES between
  // frames. A lifted slice has no frame before it, so the carried value is absent and standLayerH
  // falls back to exactly the resolve below (main.js's own fallback line, pinned in test/stairwalk.mjs).
  const standOf = (st) => () => resolveHeight(st.dungeon, st.me.x, st.me.z, st.me.y) ?? st.me.y;
  return (store, wire) => new Function('store', 'ui', 'resolveHeight', 'nearestClimbFace', 'climbLatchTargetAt', 'faceDistance', 'worldToTile', 'sameTrunk', 'sendMove', 'net', 'airGrabRise', 'facePoint', 'topsOutAt', 'standLayerH',
    `${src}\n; return { climbCommandTarget, climbCommandLatch, walkIn: (target) => { ${walk[0]} } };`)(
    store, { anyWindowOpen: () => false }, resolveHeight, cue.nearestClimbFace, climbLatchTargetAt, cue.faceDistance, worldToTile, cue.sameTrunk,
    () => wire.push({ t: 'm', rot: store.me.rot, x: store.me.x, z: store.me.z }), { netSend: (m) => wire.push(m) }, riseOf(store), cue.facePoint, cue.topsOutAt, standOf(store));
}
const freshMe = (x, z) => ({ x, z, y: FEET, rot: 0, dead: false, climbing: false, gliding: false, jumping: false, climbReadyAt: 0 });
// latchClimb's candidate walk (server/game.js), with the faced tile read off the heading the
// client last sent: the tile the server grabs, or null.
const serverLatches = (x, z, feet, rot) => {
  const here = worldToTile(x, z);
  for (const [cx, cy] of [[here.tx + Math.round(Math.sin(rot)), here.ty + Math.round(Math.cos(rot))],
    [here.tx + 1, here.ty], [here.tx - 1, here.ty], [here.tx, here.ty + 1], [here.tx, here.ty - 1]]) {
    const col = climbColumnAt(d, cx, cy);
    if (!col || col.top <= feet + STEP_MAX) continue;
    const c = tileToWorld(cx, cy);
    if (Math.hypot(c.x - x, c.z - z) > TILE + 1.2) continue;
    return { tx: cx, ty: cy, col };
  }
  return null;
};

// ===========================================================================
// D · THE HELPER MIRRORS THE SERVER'S CANDIDATE SET
// A client that asks about tiles the server never considers is a client whose requests are
// refused in silence, which is its own version of "the mechanic does not work".
// ===========================================================================
console.log('\nCLIMB LATCH D — the client asks about the tiles the server would answer for');
{
  const GAME = fs.readFileSync('server/game.js', 'utf8');
  ok(/const cands = \[\[fx, fy\], \[here\.tx \+ 1, here\.ty\], \[here\.tx - 1, here\.ty\], \[here\.tx, here\.ty \+ 1\], \[here\.tx, here\.ty - 1\]\];/.test(GAME),
    "latchClimb still walks the faced tile then the four neighbours — the set climbLatchTargetAt mirrors");
  ok(/const CLIMB_LATCH_REACH = 1\.2;/.test(GAME),
    'and still reaches TILE + 1.2, the default the helper carries (the server keeps its own constant: the codex guide extracts tuning from server/game.js)');

  const lift = liftLatch();
  ok(!!lift, 'found climbCommandTarget, climbCommandLatch and the walk-in decision in main.js');
  let asked = 0; let disagreed = 0; let reaimed = 0; const bad = []; const reaimedAll = [];
  for (let tx = 38; tx <= 43; tx++) {
    for (let ty = 9; ty <= 15; ty++) {
      const c = tileToWorld(tx, ty);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [Math.SQRT1_2, -Math.SQRT1_2], [Math.SQRT1_2, Math.SQRT1_2]]) {
        // stand at the contact offset a blocked push leaves you at, not at the tile centre
        const px = c.x + dx * 0.53; const pz = c.z + dz * 0.53;
        const target = climbLatchTargetAt(d, px, pz, dx, dz, FEET);
        if (!target || !lift) continue;
        asked++;
        const wire = [];
        const store = { dungeon: d, me: freshMe(px, pz) };
        lift(store, wire).walkIn(target);
        const m = wire.find((w) => w.t === 'm');
        const on = wire.find((w) => w.t === 'climb' && w.a === 'on');
        const chosen = m && worldToTile(m.x, m.z);
        const faced = m && { tx: chosen.tx + Math.round(Math.sin(m.rot)), ty: chosen.ty + Math.round(Math.cos(m.rot)) };
        const got = m && serverLatches(px, pz, FEET, m.rot);
        if (!on || !got || got.tx !== faced.tx || got.ty !== faced.ty) { disagreed++; if (bad.length < 3) bad.push({ at: [tx, ty, dx, dz], faced, got: got && [got.tx, got.ty] }); }
        if (got && (got.tx !== target.tx || got.ty !== target.ty)) { reaimed++; reaimedAll.push({ tx: got.tx, ty: got.ty }); }
      }
    }
  }
  ok(asked > 0, `the sweep around the trunk found ${asked} positions where the client would ask for a latch`);
  ok(disagreed === 0, `…and at every one the server grabs exactly the cell the client turned to face (${disagreed} disagreements${bad.length ? ' ' + JSON.stringify(bad) : ''})`);
  const trunkCells = new Set(CPATH.climbTrunkAt(d, 41, 12).cells.map(([x, y]) => `${x},${y}`));
  ok(reaimed >= 0 && reaimedAll.every((r) => trunkCells.has(`${r.tx},${r.ty}`)),
    `…and where the aim moved the player to another cell (${reaimed} of them), it stayed on this trunk`);
}


// ===========================================================================
// E · THE F COMMAND — Interact latches, aimed at the half of the trunk that tops out
//
// Owner, live: "What is the climbing command? ... W being the command to climb (which doesn't work
// because it just moves you forward)". There was none: the walk-in above was the only way on, so W
// meant "up" only once you were already pressed against the right face. The command is Interact,
// and it is executed here, lifted out of main.js, rather than described.
// ===========================================================================
console.log('\nCLIMB LATCH E — Interact (F, or the touch ✋ pill) latches, aimed at the face that tops out');
{
  const { nearestClimbFace, faceDistance } = cue;
  const deckC = tileToWorld(41, 13);
  const DECK = { x: deckC.x, z: deckC.z };

  // TWO LANES MET HERE, and both survive. PR #184's perch re-author removed the dead half of this
  // trunk instead of routing around it: the perch became the trunk's whole west face and
  // `climbTop: 4.5` is authored on the bark type, so the NEAREST cell to a player on the deck now
  // advertises a mantle exactly as its twin does, and the tiles, the aim and the contact points
  // below are main's numbers. fix/climb-feel changed what "tops out" MEANS — server/game.js
  // tickClimb asks shared/dungeon.js mantleTargetAt at the lip, not climbColumnAt's advertised
  // mantle, and the cue and the F command ask the same through climbcue.js topsOutAt. On this
  // trunk the two answers now coincide; the predicate is asserted anyway, because it is what the
  // server does and because test/climbcue.mjs §1's synthetic den is where they still come apart.
  //
  // WHAT THE AIM USED TO HAVE TO RESCUE, and no longer does: this section's premise was "the bark
  // NEAREST the deck is (42,12), and it has NO mantle", so the aim had to reach past the cell the
  // player was touching, and tutorialwalk §7 had to shuffle sideways at 4.5 when it could not.
  // fix/climbing: the tree stands free at 40..41, 11..12 so a climber can go all the way round it, and
  // its perch is DIAGONAL to the south-east corner (41,12), the cell a player on the deck south of
  // it is pressed against. That cell advertises no orthogonal mantle and tops out anyway (the
  // arrival rule, climbcue.topsOutAt); its neighbour (40,12) does not top out, and the aim prefers
  // the one that does.
  ok(faceDistance(AXIS.x, AXIS.z, 41, 12) < faceDistance(AXIS.x, AXIS.z, 40, 12)
    && cue.topsOutAt(d, 41, 12, climbColumnAt(d, 41, 12)) && !cue.topsOutAt(d, 40, 12, climbColumnAt(d, 40, 12)),
    'PREMISE: the bark nearest the deck point is (41,12), the corner that tops out onto the perch; its twin (40,12) does not');
  const nearestAim = climbLatchTargetAt(d, AXIS.x, AXIS.z, 0, -1, FEET);
  ok(nearestAim?.tx === 41 && nearestAim?.ty === 12 && cue.topsOutAt(d, 41, 12, nearestAim.col),
    'a latch aimed straight at the nearest face grabs it, and that is a climb that ends on the perch');

  for (const [label, p] of [['the deck tile centre', DECK], ['the axis-aligned contact point', AXIS], ['the corner contact point', DIAG]]) {
    const face = nearestClimbFace(d, p.x, p.z, FEET);
    ok(face?.tx === 41 && face?.ty === 12 && face.topsOut === true, `from ${label}, climbcue names a cell of the trunk that TOPS OUT (got ${face && [face.tx, face.ty]})`);
    const t = face && climbLatchTargetAt(d, p.x, p.z, face.aimX, face.aimZ, FEET);
    ok(t?.tx === face?.tx && t?.ty === face?.ty && cue.topsOutAt(d, t.tx, t.ty, t.col),
      `…and climbLatchTargetAt, handed that direction, agrees with the cell the cue named, a column that tops out (${t && [t.tx, t.ty]})`);
  }

  // The prompt can see further than the latch can reach, and must never be mistaken for it.
  const west = tileToWorld(38, 12); // the west deck, across the gap
  const seen = nearestClimbFace(d, west.x, west.z, FEET);
  ok(!!seen, 'from the west deck across the gap the trunk is already NAMED (the cue range is three tiles)');
  ok(seen && climbLatchTargetAt(d, west.x, west.z, seen.aimX, seen.aimZ, FEET) === null,
    '…but the latch helper refuses it from there, so F does nothing until the player crosses (no request the server would refuse on distance)');
  const perch = tileToWorld(42, 13);
  ok(nearestClimbFace(d, perch.x, perch.z, 4.5) === null, 'standing on the perch at 4.5, the trunk is not offered: nothing left above the feet');
  const slot = tileToWorld(39, 13);
  // fix/climbing (the climb audit's bug 8): a column whose foot stands more than a step over your
  // feet is not one you can grab from there, and the cue does not name what the latch refuses. The
  // trunk's foot is the deck at 1.5, so from the slot floor it is a jump to grab, not a walk-in.
  ok(nearestClimbFace(d, slot.x, slot.z, 0) === null && !!nearestClimbFace(d, slot.x, slot.z, 1.0),
    'down in the slot at 0 the trunk is NOT named: its foot is 1.5 over your feet, out of reach (a jump that rises 1 is in reach of it)');
  ok(nearestClimbFace({ W: 4, H: 4, tiles: new Uint8Array(16) }, 2, 2, 0) === null, 'a zone with no tile-type registry answers null without scanning');

  // THE SHIPPED CODE, RUN (liftLatch, above §D): which column F picks, and what goes on the wire,
  // in what order.
  const wire = [];
  const store = { dungeon: d, me: freshMe(AXIS.x, AXIS.z) };
  const lifted = liftLatch()(store, wire);
  const target = lifted.climbCommandTarget();
  ok(target?.kind === 'climb' && target.tx === 41 && target.ty === 12 && cue.topsOutAt(d, 41, 12, target.col) && target.label === 'Climb',
    `SHIPPED: pressed against the bark, the F command's target is the cell under the paw and it tops out, labelled "Climb" (got ${JSON.stringify(target)})`);
  ok(target && Number.isFinite(target.faceX) && Number.isFinite(target.faceZ),
    '…carrying the FACE point, which is what nearestInteractable scores the facing bonus against');
  ok(target && target.dist < 3.5, '…at a face distance that beats the 3.5 u interact radius, so it wins nearestInteractable when nothing is nearer');
  lifted.climbCommandLatch(target);
  ok(wire.length === 2 && wire[0].t === 'm' && wire[1].t === 'climb' && wire[1].a === 'on',
    `the wire gets the new heading FIRST, then the latch request (${JSON.stringify(wire)})`);
  // The server's own candidate order, with the heading the client just sent: the faced tile is
  // the one a diagonal column can only be named by.
  const here = worldToTile(AXIS.x, AXIS.z);
  const faced = [here.tx + Math.round(Math.sin(wire[0]?.rot ?? 0)), here.ty + Math.round(Math.cos(wire[0]?.rot ?? 0))];
  ok(faced[0] === target.tx && faced[1] === target.ty && faced[0] === 41 && faced[1] === 12,
    `the server's latchClimb, reading that heading, faces (${faced}) first — exactly the column the client chose`);
  ok(Math.abs(Math.sin(wire[0]?.rot ?? 0) - (target.tx - here.tx)) < 1e-9 && Math.abs(Math.cos(wire[0]?.rot ?? 0) - (target.ty - here.ty)) < 1e-9,
    '…because the heading is the GRID step to the chosen cell, which rounds to itself from anywhere in the tile — the rule that makes a DIAGONAL cell nameable at all');
  ok(Math.abs(Math.sin(wire[0]?.rot ?? 0)) < 1e-9 && Math.cos(wire[0]?.rot ?? 0) < -0.99,
    '…and on the re-authored trunk that step is a clean AXIS (0,-1): the client no longer has to reach past the cell under the paw for a half that tops out');
  lifted.climbCommandLatch(target);
  ok(wire.length === 2, 'a second press inside the 500 ms debounce sends nothing');
  store.me.climbing = true;
  ok(lifted.climbCommandTarget() === null, 'already on the wall, F offers no climb (it falls through to whatever else Interact would do)');

  // F WAITS A STEP RATHER THAN STRANDING — the refusal is still shipped (climbCommandTarget
  // declines when the aim tops out and the helper can only reach a cell that does not; the
  // predicate behind it is climbcue.js topsOutAt), and it is now UNREACHABLE ON THIS TRUNK,
  // because the perch re-author left no cell of it that fails to top out. So what this block pins
  // is the outcome the refusal existed to guarantee: from every standable tile around the trunk, F
  // either declines outright or hands back a column that ends on the perch. It can no longer light
  // on a climb that strands the player at 4.5.
  //
  // WHAT USED TO BE HERE: four hand-picked probes asserting F REFUSED at three of them, because the
  // only cell in reach advertised no exit. test/climbcue.mjs §1's synthetic two-tree den is where
  // the reach-past preference and the refusal are still measured against geometry that has a dead
  // half; this block sweeps the tutorial's own trunk instead, which is stronger than four probes.
  const aimFrom = (x, z) => { const w = []; const st = { dungeon: d, me: freshMe(x, z) }; return liftLatch()(st, w).climbCommandTarget(); };
  let lit = 0; let stranding = 0;
  for (let tx = 38; tx <= 43; tx++) {
    for (let ty = 9; ty <= 15; ty++) {
      if (Math.abs(heightAt(d, tx, ty) - FEET) > 1e-9) continue; // only the deck the player can stand on
      for (const [ox, oz] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) {
        const c = tileToWorld(tx, ty);
        const t = aimFrom(c.x + ox, c.z + oz);
        if (!t) continue;
        lit++;
        // BOTH QUESTIONS, because they are not the same question anywhere else in the game: the
        // column must ADVERTISE a mantle (what the cue's aim reads) and it must top out under the
        // ARRIVAL rule the server applies at the lip (climbcue.js topsOutAt → mantleTargetAt).
        // fix/climbing: a climber can go round the trunk now, so a column strands nobody as long as
        // its TRUNK tops out somewhere (the perch is reached by going round to that corner).
        if (!cue.topsOutAt(d, t.tx, t.ty, t.col) && !CPATH.climbTrunkAt(d, t.tx, t.ty).cells.some(([x, y]) => cue.topsOutAt(d, x, y, climbColumnAt(d, x, y)))) stranding++;
      }
    }
  }
  ok(lit > 0, `F lights on the trunk from ${lit} of the standing spots swept around it`);
  ok(stranding === 0, `…and at none of them does it offer a column that tops out onto nothing (${stranding})`);
  ok(aimFrom(83.0, 27.8)?.ty === 12, 'from the far edge of (41,13) it lights on the cell under the paw');

  // …and the walk-in keeps its genre rule: bark you push into is the bark you grab, and on this
  // trunk that is always a climb that ends on the perch.
  {
    const s41 = tileToWorld(41, 13);
    const w = []; const st = { dungeon: d, me: freshMe(s41.x, 26.45) };
    const push = climbLatchTargetAt(d, s41.x, 26.45, 0, -1, FEET);
    liftLatch()(st, w).walkIn(push);
    const m = w.find((x) => x.t === 'm');
    const g = m && serverLatches(s41.x, 26.45, FEET, m.rot);
    ok(push?.ty === 12 && g?.tx === 41 && g?.ty === 12, 'pushed north into (41,12) from (41,13), the walk-in grabs it: bark you push into is grabbed');
  }
  for (const [label, p] of [['axis-aligned', AXIS], ['corner', DIAG]]) {
    const w = []; const st = { dungeon: d, me: freshMe(p.x, p.z) };
    const push = climbLatchTargetAt(d, p.x, p.z, p.dx, p.dz, FEET);
    liftLatch()(st, w).walkIn(push);
    const m = w.find((x) => x.t === 'm');
    const g = m && serverLatches(p.x, p.z, FEET, m.rot);
    ok(g?.tx === 41 && cue.topsOutAt(d, g.tx, g.ty, g.col),
      `the ${label} walk-in from the deck is grabbed by a cell that tops out onto the perch, by the arrival rule (got ${g && [g.tx, g.ty]})`);
  }

  // WHO REACHES IT. One path for every device: the key and the pill both call tryInteract, and
  // nearestInteractable is where the climb competes with everything else Interact does.
  ok(/action === 'interact'\) \{\s*tryInteract\(\);/.test(MAIN), 'the Interact key (F by default, rebindable) calls tryInteract');
  ok(/for \(const id of \['btn-interact', 'interact-hint'\]\) \{\s*el\(id\)\.addEventListener\('touchstart', \(e\) => \{\s*tryInteract\(\);/.test(MAIN),
    '…and so do the touch ✋ pill and its twin, so the phone reaches the same command');
  ok(/const climb = climbCommandTarget\(\);/.test(MAIN) && /const score = Math\.max\(0, climb\.dist - aim \* INTERACT_FACING_BONUS\);\s*if \(score < bestD && !\(best && bestD <= INTERACT_AT_FEET\)\) best = climb;\s*\}\s*return best;/.test(MAIN),
    'nearestInteractable offers the climb against the same bestD as everything else, scored by face distance LESS a facing bonus (never below 0), and never over something at your feet — which is also what writes "F: Climb" / "✋ Climb" into the on-screen hint');
  ok(/const aim = len > 1e-6 \? \(Math\.sin\(store\.me\.rot\) \* dx \+ Math\.cos\(store\.me\.rot\) \* dz\) \/ len : 1;/.test(MAIN),
    '…and the bonus is the dot product of the heading with the direction to the FACE: continuous, +1 looking straight at the bark, -1 looking away');
  ok(/const INTERACT_FACING_BONUS = 2;/.test(MAIN), '…worth exactly one tile, so turning toward a bush a pace past the bark hands it the key');
  ok(/if \(target\.kind === 'climb'\) \{\s*climbCommandLatch\(target\);\s*\} else if \(target\.kind === '(?:ride|loot)'\)/.test(MAIN),
    'tryInteract performs it before any other kind');
}

console.log('\nCLIMB LATCH F — the push that grabbed the wall climbs it; W is up whatever the camera does');
{
  const startMark = 'if (store.me.climbing && !typingInUI() && !ui.anyWindowOpen()) {';
  const endMark = 'if (!store.me.climbing) store.me.climbLatchHeld = undefined;';
  const s0 = MAIN.indexOf(startMark);
  const e0 = MAIN.indexOf(endMark, s0);
  ok(s0 > 0 && e0 > s0, 'found the latched-input block in main.js');
  const block = s0 > 0 && e0 > s0 ? MAIN.slice(s0, e0 + endMark.length) : '';
  ok(!/camBasis|camYaw/.test(block), 'the block reads no camera at all: up the wall is W / the stick pushed up, wherever the camera points');
  const PREFIX = block.replace(/if \(store\.me\.climbLatchHeld === undefined\)[^\n]*\n\s*if \(dir && dir === store\.me\.climbLatchHeld\) dir = 'up';\s*else store\.me\.climbLatchHeld = 0;/, '');
  ok(PREFIX !== block, 'the pre-fix shape is the same block without the two latch-push lines');

  const makeRun = (src) => {
    const me = { climbing: true, climbDir: 0, y: FEET };
    const sent = [];
    // eslint-disable-next-line no-new-func
    const f = new Function('store', 'typingInUI', 'ui', 'net', 'ix', 'iz', 'meStamina', 'CLIMB_SPEED', 'dt', 'predictClimb', 'overTheLip', src);
    // fix/climbing: the block now predicts through climbmove.js predictClimb (up, down and round the
    // trunk on the shared climb step). This section is about which DIRECTION the keys mean, so the
    // body's motion is stood in for by the plain vertical slide the block used to do inline.
    const predictClimb = (m, d, z, dir, dt2) => { const y0 = m.y; if (dir === 'up') m.y += 2.4 * dt2; else if (dir === 'down') m.y -= 2.4 * dt2; return Math.abs(m.y - y0); };
    const frame = (ix, iz) => f({ me }, () => false, { anyWindowOpen: () => false }, { netSend: (m) => sent.push(m.a) }, ix, iz, 100, 2.4, 1 / 60, predictClimb, () => false);
    return { me, sent, frame };
  };

  const before = makeRun(PREFIX);
  before.frame(1, -1); // S+D, the first latched frame
  ok(before.sent[0] === 'down', `PRE-FIX: the first latched frame with S+D held sends "${before.sent[0]}" — at the foot of a column that is a release`);

  const r = makeRun(block);
  r.frame(1, -1);
  ok(r.sent[0] === 'up', `SHIPPED: the same frame sends "${r.sent[0]}" — still pushing into the bark means climbing it`);
  const y0 = r.me.y;
  for (let i = 0; i < 30; i++) r.frame(1, -1);
  ok(r.sent.length === 1 && r.me.y > y0 + 1, 'holding the push keeps climbing without re-sending, and the predicted body rises');
  r.frame(0, 0);
  ok(r.sent[1] === 'stop', 'letting go hangs on the wall');
  r.frame(0, -1);
  ok(r.sent[2] === 'down', '…and after that S means down again: the first change of input hands the keys back');
  r.frame(0, 1);
  ok(r.sent[3] === 'up', 'W is up');
  r.me.climbing = false;
  r.frame(0, 0);
  ok(r.me.climbLatchHeld === undefined, 'releasing the wall re-arms it for the next latch');
  r.me.climbing = true; r.me.climbDir = 0;
  r.frame(-1, 0); // a latch taken while holding A
  ok(r.sent[4] === 'up', 'a latch taken while holding a sideways push climbs too, rather than shuffling off along the trunk');
  const w = makeRun(block);
  w.frame(0, 1);
  ok(w.sent[0] === 'up', 'and a latch with W held (the camera looking at the trunk) is up, as it always was');
  const idle = makeRun(block);
  idle.frame(0, 0);
  idle.frame(0, -1);
  ok(idle.sent[0] === 'down', 'a latch with nothing held (the F command) leaves S meaning down from the first press');
}

console.log(failed ? `\nCLIMB LATCH FAIL (${failed})` : '\nCLIMB LATCH PASS');
process.exit(failed ? 1 : 0);
