
import fs from 'node:fs';
import { register } from 'node:module';

register('./_threehook.mjs', import.meta.url);
const THREE = await import('three');
const cue = await import('../public/js/climbcue.js');
const decor = await import('../public/js/decor.js');
const dz = await import('../shared/dungeon.js');
const le = await import('../shared/leveledit.js');
const { generateZone, climbColumnAt, climbLatchTargetAt, tileToWorld, worldToTile, layersAt, isClimbable, STEP_MAX, ZONE_DEFS, registerBakedLevel } = dz;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const SEED = 810502026;

// A bark type painted into a copy of the First Hollow, the way the level editor paints one.
function withBark(cells, bridges = []) {
  const d = generateZone('firsthollow', SEED);
  const id = le.addTileType(d, { key: 'bark', label: 'Tree bark', walkable: false, hex: 0x6b4a2b, climbable: true });
  le.setTileType(d, cells.map(([tx, ty]) => ({ tx, ty })), id);
  for (const [tx, ty, h] of bridges) le.setBridge(d, tx, ty, h);
  return d;
}
const at = (tx, ty) => tileToWorld(tx, ty);

// ===========================================================================
// 1 · WHICH FACE — the trunk you are at, and the cell of it that leads somewhere
// ===========================================================================
console.log('CLIMB CUE 1 — the face a squirrel is pointed at');
{
  const d = generateZone('firsthollow', SEED);
  const deck = at(41, 13);
  const f = cue.nearestClimbFace(d, deck.x, deck.z, 1.5);
  // TWO LANES MET HERE, and both answers are kept. PR #184 re-authored the First Hollow's trunk
  // (the perch became its whole west face, and `climbTop: 4.5` is authored on the bark type), which
  // moved the tiles, the aim and the prompt's anchor — those numbers are main's and they are the
  // geometry's truth. fix/climb-feel changed what "tops out" MEANS: it is no longer "advertises a
  // mantle" (climbColumnAt's four-orthogonal-neighbour scan) but "a climber arriving at this lip can
  // step off it", which is the question server/game.js tickClimb asks through shared/dungeon.js
  // mantleTargetAt and the cue asks through cue.topsOutAt. On THIS trunk the two now agree, because
  // the re-author gave both halves an orthogonal perch; the predicate is asserted anyway, here and
  // on the synthetic den below where they still come apart.
  ok(f?.tx === 41 && f?.ty === 12 && f.topsOut, `on the tutorial deck the cue points at (41,12), the cell under the paw, which tops out (got ${f && [f.tx, f.ty]})`);
  ok(f && f.aimX === 0 && f.aimZ === -1, '…with the GRID step to it as the aim, so the latch helper and the server both face exactly that cell');
  ok(f && Math.abs(f.faceX - 83) < 1e-9 && Math.abs(f.faceZ - 26) < 1e-9, '…and the prompt stands on the nearest point of that cell, the south face the player is pressed against');
  // The corner that tops out advertises NO mantle (the perch is diagonal to it, past the four
  // orthogonal neighbours climbColumnAt scans) and tops out anyway: the arrival rule. The other
  // three cells top out nowhere, and strand nobody, because the climber can go round to the corner.
  const corner = climbColumnAt(d, 41, 12);
  ok(!corner.mantle && cue.topsOutAt(d, 41, 12, corner), '(41,12) advertises no mantle and tops out anyway, onto the diagonal perch (the arrival rule)');
  ok([[40, 11], [41, 11], [40, 12]].every(([tx, ty]) => !cue.topsOutAt(d, tx, ty, climbColumnAt(d, tx, ty))),
    '…and the other three cells top out nowhere: the way up is round to that corner');
  const back = at(41, 14);
  ok(!!cue.nearestClimbFace(d, back.x, back.z, 1.5), 'one tile back on the deck, the trunk is still named: the cue sees three tiles');
  const far = at(36, 13);
  ok(cue.nearestClimbFace(d, far.x, far.z, 1.5) === null, 'four tiles back, across the gap, it is not');
  // From the west, across the gap, the cue names the near (west) face, never the far corner's
  // inside seam: a face is a side that is not more bark (facePoint with the zone).
  const west = at(38, 12);
  const wf = cue.nearestClimbFace(d, west.x, west.z, 1.5);
  ok(wf?.tx === 40 && Math.abs(wf.faceX - 80) < 1e-9, `from the west deck the cue names the west face of the trunk, the side you can touch (got ${wf && [wf.tx, wf.ty, wf.faceX, wf.faceZ]})`);
  const perch = at(42, 13);
  ok(cue.nearestClimbFace(d, perch.x, perch.z, 4.5) === null, 'on the perch at the top there is nothing left to climb, and nothing is named');

  // THE SAME TRUNK, NEVER ANOTHER TREE. Two trees side by side in the den: a free-standing stub A a
  // tile from the squirrel, and a tree B that carries a deck, a tile further. B tops out and is
  // exactly one tile further, the preference's full reach, but it is a DIFFERENT tree.
  const two = withBark([[5, 25], [8, 25]], [[9, 25, 3]]);
  const p = at(6, 25);
  ok(!climbColumnAt(two, 5, 25).mantle && !!climbColumnAt(two, 8, 25).mantle, 'PREMISE: tree A is a dead-end stub and tree B tops out onto its deck');
  // …and the WIDER predicate agrees, which is what keeps it honest now that the tutorial's own
  // trunk no longer separates the two: a free-standing stub with nothing level with its lip tops
  // out at nothing, whether you ask climbColumnAt's mantle or the arrival question.
  ok(!cue.topsOutAt(two, 5, 25, climbColumnAt(two, 5, 25)) && cue.topsOutAt(two, 8, 25, climbColumnAt(two, 8, 25)),
    '…and cue.topsOutAt says the same: the stub leads nowhere, B leads onto its deck');
  const g = cue.nearestClimbFace(two, p.x, p.z, 0);
  ok(g?.tx === 5 && g?.ty === 25, `between them, the cue points at the nearer tree A, and never reaches across to B for the better climb (got ${g && [g.tx, g.ty]})`);
  // …and the SAME geometry joined into one trunk flips it, which is what shows the rule has teeth.
  const one = withBark([[5, 25], [6, 24], [7, 24], [8, 25]], [[9, 25, 3]]);
  const h = cue.nearestClimbFace(one, p.x, p.z, 0);
  ok(h?.tx === 8 && h?.ty === 25 && h.topsOut, `PROVEN: joined into one trunk, the same squirrel is pointed at B's cell, the one that tops out (got ${h && [h.tx, h.ty]})`);
  ok(cue.sameTrunk(one, { tx: 5, ty: 25 }, { tx: 8, ty: 25 }) && !cue.sameTrunk(two, { tx: 5, ty: 25 }, { tx: 8, ty: 25 }),
    'sameTrunk agrees: one trunk when joined through bark, two when apart (main.js asks it before a walk-in borrows the aim)');
  ok(cue.nearestClimbFace({ W: 4, H: 4, tiles: new Uint8Array(16) }, 2, 2, 0) === null, 'a zone with no tile-type registry answers null without scanning');
}

// ===========================================================================
// 2 · ANY BARK — a trunk that carries two decks, and every shipped zone's
// ===========================================================================
console.log('\nCLIMB CUE 2 — a trunk with a deck at 3 and another at 6, and every shipped climbable column');
{
  // T at (4,20): a deck at 3 on its east side, a deck at 6 on its west, open ground on the others.
  const d = withBark([[4, 20]], [[5, 20, 3], [3, 20, 6]]);
  const col = climbColumnAt(d, 4, 20);
  ok(col && col.base === 0 && col.top === 6 && !!col.mantle, `PREMISE: the column rises from the ground to the 6 deck and mantles onto it (${JSON.stringify(col && { base: col.base, top: col.top })})`);
  const c = cue.climbColumns(d).find((q) => q.tx === 4 && q.ty === 20);
  const eastSide = c?.sides.find((s) => s.dx === 1);
  const westSide = c?.sides.find((s) => s.dx === -1);
  ok(eastSide && eastSide.stands.join() === '0,3', `the east side is climbable from the ground AND from the 3 deck, so it carries a rim at both (${eastSide?.stands})`);
  ok(westSide && westSide.stands.join() === '0', `the west side is climbable from the ground only: the 6 deck is the top, and you do not climb onto where you stand (${westSide?.stands})`);
  ok(eastSide && eastSide.lo === 0, 'the bark is drawn from the ground up on the side the lower deck hangs over, not from the deck, so nothing shows through under it');
  const onLow = at(5, 20);
  const fLow = cue.nearestClimbFace(d, onLow.x, onLow.z, 3);
  ok(fLow?.tx === 4 && fLow.topsOut, 'standing on the 3 deck, the cue names the trunk: there are three more units of it above');
  const tLow = fLow && climbLatchTargetAt(d, onLow.x, onLow.z, fLow.aimX, fLow.aimZ, 3);
  ok(tLow?.tx === 4 && tLow?.ty === 20, '…and the latch helper, handed its aim from there, grants the climb');
  const onHigh = at(3, 20);
  ok(cue.nearestClimbFace(d, onHigh.x, onHigh.z, 6) === null, 'standing on the 6 deck at its top, nothing is named');

  let zones = 0; let spots = 0; let missed = 0; const miss = [];
  for (const zid of Object.keys(ZONE_DEFS)) {
    const lvl = `shared/levels/${zid}.json`;
    if (fs.existsSync(lvl)) registerBakedLevel(zid, JSON.parse(fs.readFileSync(lvl, 'utf8')));
    let z;
    try { z = generateZone(zid, SEED); } catch { continue; }
    const cols = cue.climbColumns(z);
    if (!cols.length) continue;
    zones++;
    const g = cue.buildClimbCue(z, zid);
    const rims = g?.children.filter((o) => o.name === 'climbCueRim').length || 0;
    const shells = g?.children.filter((o) => o.name === 'climbCueShell').length || 0;
    ok(!!g && rims >= 1 && (decor.climbShellCells(z, zid).size ? shells >= 1 : shells === 0),
      `${zid}: ${cols.length} climbable cell(s) get a cue (${rims} rim mesh(es), ${shells} bark shell(s))`);
    for (const k of cols) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = k.tx + dx, ny = k.ty + dy;
          if ((!dx && !dy) || isClimbable(z, nx, ny)) continue;
          for (const hh of layersAt(z, nx, ny)) {
            const q = at(nx, ny);
            const grant = climbLatchTargetAt(z, q.x, q.z, -dx, -dy, hh);
            if (!grant || grant.tx !== k.tx || grant.ty !== k.ty) continue;
            spots++;
            if (!cue.nearestClimbFace(z, q.x, q.z, hh)) { missed++; if (miss.length < 3) miss.push([zid, nx, ny, hh]); }
          }
        }
      }
    }
  }
  ok(zones >= 5, `the sweep covered every shipped zone with a climbable column (${zones})`);
  ok(spots > 0 && missed === 0, `from all ${spots} standing spots where the latch would grant a grab, the cue names a face (${missed} missed${miss.length ? ' ' + JSON.stringify(miss) : ''})`);
}

// ===========================================================================
// 3 · THE RIM EVERYWHERE, AND THE BARK BOX ONLY WHERE THE DRAWN TREE IS NOT SIZED TO ITS COLUMN
// ===========================================================================
// Since the zone-walls Lane B pass decor.js draws a body for every climbable column in every zone
// (decor.js climbBodyPlan), so the cue's bark box would be a second body standing in the first.
// The box is kept only where decor.js says the tree on the column is a generator prop (the Sunlit
// Glade's ten), because a prop tree is not sized to its column and the box is what gives the climb
// a face there. The rule is decor.js's; this section holds the cue to it, both ways.
console.log('\nCLIMB CUE 3 — the rims, and the bark box only where the tree is a prop');
{
  const d = generateZone('firsthollow', SEED);
  const g = cue.buildClimbCue(d, 'firsthollow');
  const names = g ? g.children.map((o) => o.name) : [];
  ok(names.length >= 1 && names.every((n) => n === 'climbCueRim'),
    `the tutorial trunk gets its rim and nothing else: decor.js draws the tree itself now (${names.join(', ')})`);
  ok(decor.extractDecor(d, 'firsthollow').filter((r) => r.type === 'climbTree' && r.style === 'wild').length === 1,
    '…and that tree is one wild climb body over the four bark cells');
  const cols = cue.climbColumns(d);
  // fix/climbing: the trunk stands free, so every outer side of its four cells gets a rim and no
  // inner seam does (eight sides, two per cell).
  const trunkCols = cols.filter((k) => k.tx >= 40 && k.tx <= 41 && k.ty >= 11 && k.ty <= 12);
  ok(trunkCols.length === 4 && trunkCols.every((k) => k.sides.length === 2),
    `the free-standing trunk's four cells each carry two outer sides, eight in all (${trunkCols.map((k) => k.sides.length).join(',')})`);

  // THE BOX, where it is still drawn: a climb column under a generator prop tree. The Sunlit Glade's
  // two-tree clump at (40,40) and (41,40) WAS one until feat/trees-into-crown made the Glade's lawn
  // trees solid but not climbable (they ended short of their crowns); no shipped zone has one now,
  // so the fixture paints that clump's two tiles back to climbable bark, as an editor could.
  const glade = generateZone('glade', SEED);
  {
    const barkId = glade.tileTypes.reduce((m, t) => Math.max(m, t.id), 0) + 1;
    glade.tileTypes.push({ id: barkId, key: 'bark', label: 'bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true });
    for (const tx of [40, 41]) glade.tileType[40 * glade.W + tx] = barkId;
  }
  const gg = cue.buildClimbCue(glade, 'glade');
  const gnames = gg ? gg.children.map((o) => o.name) : [];
  ok(gnames.includes('climbCueShell') && gnames.includes('climbCueScratches') && gnames.includes('climbCueRim'),
    `a column under a generator prop tree keeps its bark box, claw scratches and rim (${gnames.join(', ')})`);
  const shell = gg?.children.find((o) => o.name === 'climbCueShell');
  shell?.geometry.computeBoundingBox();
  const bb = shell?.geometry.boundingBox;
  ok(bb && Math.abs(bb.min.y - 0) < 1e-6 && Math.abs(bb.max.y - 3) < 1e-6, `the box stands from the lawn (0) to the column top (3) (${bb && [bb.min.y, bb.max.y]})`);
  // Every OUTER face is held 0.04 inside the cell edge (coplanar with a neighbour's own edge it
  // would z-fight it), and the seam between the clump's two cells is FLUSH, so the box is
  // watertight rather than a pair of boxes with a hairline slit to see the hollow interior through.
  const pos = shell?.geometry.getAttribute('position');
  const xs = new Set(); const zs = new Set();
  for (let i = 0; pos && i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    if (x < 79.9 || x > 84.1 || z < 79.9 || z > 82.1) continue;   // the clump's own two cells
    xs.add(+x.toFixed(2)); zs.add(+z.toFixed(2));
  }
  ok([...xs].sort().join() === '80.04,82,83.96', `its east and west faces sit 0.04 inside the cells, and the two cells JOIN flush at x 82 (x planes ${[...xs].sort().join()})`);
  ok([...zs].sort().join() === '80.04,81.96', `…its north and south faces likewise (z planes ${[...zs].sort().join()})`);
  const scratches = gg?.children.find((o) => o.name === 'climbCueScratches');
  ok(scratches && scratches.count >= 9 && scratches.count % 3 === 0, `the claw scratches come in threes on every visible face tall enough to hold them (${scratches?.count} strokes)`);
  ok(cue.buildClimbCue(generateZone('drey', SEED), 'drey').children.every((o) => o.name === 'climbCueRim'), 'in the Drey the trunks get RIMS only: its trunks have bodies, as they always did');
  ok(cue.buildClimbCue(generateZone('oakheart', SEED), 'oakheart') === null,
    'a zone with nothing climbable gets no cue at all');

  // THE ONE RULE, BOTH WAYS, in every zone with a climbable cell and on a bough of the Climb: no
  // cell gets both a decor body and a box, and none is left with neither. Before this pass the
  // test read decor.js's zone gate with a regex; the gate is gone, so the answer is asked of the
  // plan itself.
  let bad = 0; const badAt = [];
  for (const zid of [...Object.keys(ZONE_DEFS), 'climb:1', 'climb:12']) {
    let z;
    try { z = generateZone(zid, SEED); } catch { continue; }
    if (!cue.climbColumns(z).length) continue;
    const boxed = decor.climbShellCells(z, zid);
    for (const p of decor.climbBodyPlan(z, zid)) {
      const inBox = p.cluster.cells.map(([x, y]) => boxed.has(x + ',' + y));
      const want = p.by === 'propTree';
      if (!inBox.every((v) => v === want)) { bad++; if (badAt.length < 3) badAt.push([zid, p.by, p.cluster.cells[0]]); }
    }
  }
  ok(bad === 0, `every climbable cluster is drawn exactly once: a decor body, a great bole or canopy tree, or a prop tree with its box (${bad} wrong${badAt.length ? ' ' + JSON.stringify(badAt) : ''})`);
}

// ===========================================================================
// 4 · REDUCED MOTION — the near rim breathes, or holds still
// ===========================================================================
console.log('\nCLIMB CUE 4 — prefers-reduced-motion: a static cue instead of a pulse');
{
  ok(cue.cuePulse(0, true) === cue.CUE_STATIC && cue.cuePulse(1.37, true) === cue.CUE_STATIC && cue.cuePulse(99.1, true) === cue.CUE_STATIC,
    'under reduced motion the pulse is a CONSTANT, the same at every moment');
  const moving = [0, 0.3, 0.6, 0.9].map((t) => cue.cuePulse(t, false));
  ok(new Set(moving.map((v) => v.toFixed(3))).size > 1 && moving.every((v) => v >= 0.4 - 1e-9 && v <= 1 + 1e-9),
    `without it the pulse breathes between 0.4 and 1 (${moving.map((v) => v.toFixed(2)).join(', ')})`);

  // The media query, stubbed the way a browser presents it: one MediaQueryList whose `matches`
  // follows the OS setting while the game is open.
  const mql = { matches: true };
  globalThis.matchMedia = (q) => (q === '(prefers-reduced-motion: reduce)' ? mql : { matches: false });
  ok(cue.prefersReducedMotion() === true, 'prefersReducedMotion reads the reduce query');
  mql.matches = false;
  ok(cue.prefersReducedMotion() === false, '…at USE time, so a setting changed mid-session is honoured');

  // The live path, run: attach the tutorial zone's cue to a scene, stand the player at the trunk,
  // and tick it at different moments. The near rim is what animates.
  const scene = new THREE.Scene();
  const d = generateZone('firsthollow', SEED);
  const deck = at(41, 12);
  cue.attachClimbCue(scene, d, 'firsthollow');
  ok(scene.children.some((o) => o.name === 'climbCue'), 'attachClimbCue puts the cue in the scene');
  cue.setClimbFace(cue.nearestClimbFace(d, deck.x, deck.z, 1.5), true);
  mql.matches = true;
  const still = [0, 0.31, 0.77, 5.2].map((t) => cue.tickClimbCue(null, null, t, false));
  ok(still.every((v) => Math.abs(v - still[0]) < 1e-12) && still[0] > cue.RIM_REST,
    `REDUCED: the near rim holds one bright level at every tick (${still.map((v) => v.toFixed(3)).join(', ')})`);
  mql.matches = false;
  const live = [0, 0.31, 0.77, 5.2].map((t) => cue.tickClimbCue(null, null, t, false));
  ok(new Set(live.map((v) => v.toFixed(3))).size > 1, `NOT REDUCED: the same rim breathes (${live.map((v) => v.toFixed(3)).join(', ')})`);
  ok(cue.tickClimbCue(null, null, 1, true) === -1, 'hidden (a window open, on the wall, gliding) no rim is lit and nothing breathes');
  const rims = scene.children.find((o) => o.name === 'climbCue').userData.rims;
  ok(rims.every((m) => m.opacity === cue.RIM_REST), '…and every rim is back at rest');
  cue.attachClimbCue(null, d, 'firsthollow');
  ok(!scene.children.some((o) => o.name === 'climbCue'), 'attachClimbCue(null) takes it back out (logout, or a zone with no world group)');
  delete globalThis.matchMedia;

  // The prompt pill's own animation (the lit key's blink) is CSS, so its reduced-motion branch is
  // a stylesheet rule: the blink is switched off and the key is held at its bright colour instead.
  const css = cue.PROMPT_STYLE;
  const reduce = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css);
  ok(/animation: climbCueBlink/.test(css), 'the lit prompt key blinks');
  ok(!!reduce && /#climb-prompt\.is-ready \.cp-key \{[^}]*animation: none/.test(reduce[1]) && /background: #/.test(reduce[1]),
    '…and under prefers-reduced-motion it does not: a static bright key instead');
}

// ===========================================================================
// 5 · THE PROMPT'S WORDS, AND THE WIRING IN main.js
// ===========================================================================
console.log('\nCLIMB CUE 5 — the prompt names the key, and main.js drives it from the one answer');
{
  const { BIND, keyName } = await import('../public/js/keybinds.js');
  ok(cue.promptKeyLabel(false) === keyName(BIND.interact) && cue.promptKeyLabel(false) === 'F', 'on a keyboard the prompt names the Interact key, F (read off the live bind, so a rebind shows)');
  ok(cue.promptKeyLabel(true) === '✋', 'on touch it names the ✋ pill, which is the control there');
  const SRC = fs.readFileSync('public/js/climbcue.js', 'utf8');
  ok(/l\.textContent = 'Climb';/.test(SRC), 'the one word is "Climb"');
  ok(cue.promptAnchorY({ base: 1.5, top: 4.5 }) === 3.9 && cue.promptAnchorY({ base: 0, top: 1.5 }) === 1.5, 'the pill stands a little over head height, and never above a short stump');

  const MAIN = codeOnly(fs.readFileSync('public/js/main.js', 'utf8'));
  ok(/if \(worldGroup\.current !== climbCueWorld\) \{\s*climbCueWorld = worldGroup\.current;\s*attachClimbCue\(climbCueWorld \? scene : null, store\.dungeon, store\.currentZoneId\);/.test(MAIN),
    'the cue follows the zone meshes: rebuilt whenever the world group is (zone load, editor remesh), dropped with it');
  ok(/const climbLit = !!target && target\.kind === 'climb'/.test(MAIN) && /setClimbFace\(face, climbLit\);/.test(MAIN),
    'the prompt is lit from nearestInteractable, the same answer the F key acts on, so it cannot promise a climb F will not do');
  ok(/tickClimbCue\(camera, renderer\.domElement, t,\s*!!\(editor\.active \|\| store\.me\.dead \|\| store\.me\.climbing \|\| store\.me\.gliding \|\| ui\.anyWindowOpen\(\)\),/.test(MAIN),
    'it is stood on its face every frame, and hidden in the editor, when dead, on the wall, gliding or under a window');
  // fix/climbing: ON the wall, the same prompt names the move over a LIP (jump), standing on the platform
  // the pull-up lands on, every frame, from the client's own prediction of the server's lip rule.
  ok(/setClimbLip\(store\.me\.climbing && !editor\.active \? lipOfMe\(store\.me, store\.dungeon, store\.currentZoneId\) : null\);/.test(MAIN)
    && /!!\(editor\.active \|\| store\.me\.dead \|\| !store\.me\.climbing \|\| ui\.anyWindowOpen\(\)\)\);/.test(MAIN),
    'and at a lip, on the wall, it names the jump that pulls you over, standing on the platform you will land on');
  ok(/\} else \{\s*hideClimbCue\(\);/.test(MAIN), 'and hidden outright whenever the player is not in the world');
}

console.log(failed ? `\nCLIMB CUE FAIL (${failed})` : '\nCLIMB CUE PASS');
process.exit(failed ? 1 : 0);
