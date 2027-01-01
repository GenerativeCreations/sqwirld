// ZONE EDGES · IN-GAME VISIBILITY — a gate on how much the edge pass hides.
//
// The owner asked whether the new zone edges hurt what a player can see. scripts/visibility-sweep.mjs
// measures it headlessly (its header has the model): for every walkable tile P near a rim, with the
// play camera on P, the share of the tiles in frame where an actor would be HIDDEN by the edge pass,
// and the share of P from which something within three tiles is hidden. This pins the build's numbers
// for the seven assigned zones at the camera every player starts with (yaw π/4, desktop), so a later
// change to the edges or to the dissolve that makes visibility worse fails here by name. The pins sit a
// hair above the measured values (PAD) so float noise cannot trip them; they are meant to be LOWERED
// whenever visibility improves, never raised without a reason in the commit.
//
// The control: the same sweep with the dissolve switched off must land ABOVE the pins somewhere, or
// the gate would pass a build that had lost the dissolve entirely.
//
// Run: node test/visibility.mjs   (from the repo root: the sweep loads the client from the cwd)
const { sweepZone, ZONES, YAWS } = await import('../scripts/visibility-sweep.mjs');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const PINS = {
  firsthollow: [0.8, 0.0, 0.2, 0.0],
  meadow: [0.1, 0.0, 0.0, 0.0],
  glade: [0.4, 0.0, 0.0, 0.0],
  canopy: [2.1, 0.0, 3.2, 0.0],
  elderwood1: [0.2, 0.0, 0.9, 0.0],
  stonebough: [0.0, 0.0, 0.0, 0.0],
  scarp: [0.0, 0.0, 0.0, 0.0],
};
const PAD = 0.1; // percentage points
const pct = (v) => +(v * 100).toFixed(1);

console.log('the build at yaw π/4, desktop, against its pins:');
let offAbove = 0;
for (const z of ZONES) {
  const [run] = sweepZone(z, { yaws: [YAWS[0]], presets: ['desktop'], worst: 0 }).runs;
  const got = [pct(run.pairsHidden), pct(run.nearHidden), pct(run.tPairsHidden), pct(run.tNearHidden)];
  const pin = PINS[z];
  const worse = got.map((g, i) => g > pin[i] + PAD);
  ok(!worse.some(Boolean), `${z.padEnd(11)} hidden: pairs ${got[0]}% (pin ${pin[0]}), near ${got[1]}% (${pin[1]}), targets ${got[2]}% (${pin[2]}), near a target ${got[3]}% (${pin[3]})`);
  const [off] = sweepZone(z, { yaws: [YAWS[0]], presets: ['desktop'], worst: 0, model: 'none' }).runs;
  if (pct(off.pairsHidden) > pin[0] + PAD || pct(off.nearHidden) > pin[1] + PAD) offAbove++;
}
ok(offAbove >= 3, `PROVEN-FAIL: with the dissolve switched off, ${offAbove} of ${ZONES.length} zones land above their pins`);
{
  // …and with only the player's own sightline (the dissolve as it first shipped), the actor holes'
  // job is visible: the near-hidden share climbs back above its pin.
  let above = 0;
  for (const z of ['firsthollow', 'glade', 'canopy']) {
    const [r] = sweepZone(z, { yaws: [YAWS[0]], presets: ['desktop'], worst: 0, model: 'actors:0' }).runs;
    if (pct(r.nearHidden) > PINS[z][1] + PAD) above++;
  }
  ok(above === 3, `PROVEN-FAIL: without the actor sightlines the First Hollow, the Glade and the Canopy all go back above their near-hidden pins (${above} of 3)`);
}

// ── THE FEED. The shader can only open a hole for an actor it is told about. ──────────────────
console.log('\nthe actor feed (world.js updateEdgeFade, via updateBoleFade):');
{
  const THREE = await import('../public/vendor/three/three.module.js');
  const world = await import('../public/js/world.js');
  const { store } = await import('../public/js/state.js');
  const { generateZone, tileToWorld } = await import('../shared/dungeon.js');
  const d = generateZone('glade', 810502026);
  const built = world.buildZoneMeshes({ ...d, exits: [] }, 'glade', new THREE.Scene(), { touch: false });
  const u = built.group.userData.edgeFade.uniforms;
  const F = world.EDGE_FADE;
  ok(Array.isArray(u.uEdgeA.value) && u.uEdgeA.value.length === F.maxActors, `the shader has ${F.maxActors} actor slots`);
  const p = tileToWorld(20, 20);
  const put = (map, id, dx, dz, visible = true) => { const g = new THREE.Object3D(); g.position.set(p.x + dx, 0, p.z + dz); g.visible = visible; map.set(id, { entity: { group: g } }); };
  put(store.enemies, 'near', 3, 4);                    // 5 units off: gets a slot
  put(store.enemies, 'far', F.actors + 2, 0);          // beyond the radius: does not
  put(store.enemies, 'dead', 1, 1, false);             // not drawn: does not
  put(store.npcs, 'npc', -2, 0);                       // NPCs count
  put(store.remotePlayers, 'rp', 0, -6);               // other players count
  world.updateBoleFade(built, p.x + 30, p.z + 30, p.x, p.z);
  const on = u.uEdgeA.value.filter((a) => a.w > 0.5).map((a) => [+(a.x - p.x).toFixed(2), +(a.z - p.z).toFixed(2)]);
  const want = [[3, 4], [-2, 0], [0, -6]];
  ok(on.length === 3 && want.every(([x, z]) => on.some(([a, b]) => a === x && b === z)), `exactly the three visible actors inside ${F.actors} units get a slot (${JSON.stringify(on)})`);
  for (let i = 0; i < F.maxActors + 3; i++) put(store.enemies, 'crowd' + i, 1 + i * 0.5, 0);
  world.updateBoleFade(built, p.x + 30, p.z + 30, p.x, p.z);
  const used = u.uEdgeA.value.filter((a) => a.w > 0.5).map((a) => Math.hypot(a.x - p.x, a.z - p.z));
  ok(used.length === F.maxActors && Math.max(...used) <= 1 + (F.maxActors - 1) * 0.5 + 1e-6, `a crowd fills the ${F.maxActors} slots with the NEAREST actors (farthest used ${Math.max(...used).toFixed(2)})`);
  store.enemies.clear(); store.npcs.clear(); store.remotePlayers.clear();
  world.updateBoleFade(built, p.x + 30, p.z + 30, p.x, p.z);
  ok(u.uEdgeA.value.every((a) => a.w === 0), 'and an empty zone leaves every slot off');
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  built.group.userData.edge && built.group.traverse((o) => { if (o.isMesh && o.userData.edgeTreatment) o.material.onBeforeCompile(shader); });
  ok(/uniform vec4 uEdgeA\[\d+\];/.test(shader.fragmentShader) && /edgeKeep\(vec3\(uEdgeA\[i\]/.test(shader.fragmentShader) && shader.uniforms.uEdgeA,
    'the fragment shader takes the slots and runs every live one through the same edgeKeep as the player');
}

console.log(failed ? `\nVISIBILITY FAIL (${failed})` : '\nVISIBILITY PASS');
process.exit(failed ? 1 : 0);
