import { loadAudit, registerCommittedLevels, auditZone, buildScene, SEED, CLIP_TOL, BODY_R } from '../scripts/tree-collision-audit.mjs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// Placement that lives in the level document: the tile grid can fix these, so they must be clean.
const SHARED_DATA_SOURCES = new Set(['generator prop', 'decor.js extractDecor']);

const CLIENT_PLACED = {
  warren: { lmBrood: 2 },
};

// Floor coverage before this lane touched anything (checkZoneReachable's pct at the same seed).
// Four zones were never at 100: they carry pockets a walker cannot reach and always did.
const COVERAGE = {
  drey: 100, boughmarket: 100, summithold: 100, oakheart: 98, roost: 98, meadow: 100, bramblewood: 100,
  cellar: 100, warren: 100, roots: 100, canopy: 100, glade: 100, firsthollow: 99, hollowdeep: 100,
  rotheart: 100, sunlessroot: 100, elderwood1: 100, elderwood2: 98, elderwood3: 100, elderwood4: 100,
  elderwood5: 100, stonebough: 100, scarp: 100, aerie: 100, shadegate: 100, coldmarrow: 100, watchthrone: 100,
};

const env = await loadAudit();
registerCommittedLevels(env.dg);
const { dg, reach } = env;

console.log(`TREE COLLISION · seed ${SEED} · body half-width ${BODY_R} · graze tolerance ${CLIP_TOL}`);

let sharedWalk = 0, totalTrees = 0, totalWalk = 0;
for (const zoneId of Object.keys(dg.ZONE_DEFS)) {
  const d = dg.generateZone(zoneId, SEED);
  const res = auditZone(env, d, zoneId);
  totalTrees += res.count;
  totalWalk += res.walk;

  // A tree is covered by the hard gate when the level document places it and the zone is not the
  // Drey. Everything else — client-placed anywhere, plus EVERY walk-through trunk in the Drey,
  // decor records included — is pinned by the ratchet instead, so no tree falls between the two.
  const hardGated = (t) => zoneId !== 'drey' && SHARED_DATA_SOURCES.has(t.source);

  // 1 · THE HARD GATE
  if (zoneId !== 'drey') {
    const bad = res.trees.filter((t) => t.walk && hardGated(t));
    sharedWalk += bad.length;
    if (bad.length) {
      for (const t of bad.slice(0, 6)) {
        console.log(`  ✗ FAIL: ${zoneId}: ${t.kind} ${t.id} at tile ${t.tx},${t.ty} is walkable (a body reaches ${t.pen.toFixed(2)}u inside its bark${t.inside ? ', and can stand on its axis' : ''})`);
      }
      failed++;
    }
  }

  // 2 · THE RATCHET
  const pinned = CLIENT_PLACED[zoneId] || {};
  const actual = {};
  for (const t of res.trees) if (t.walk && !hardGated(t)) actual[t.kind] = (actual[t.kind] || 0) + 1;
  for (const kind of new Set([...Object.keys(pinned), ...Object.keys(actual)])) {
    const want = pinned[kind] || 0, got = actual[kind] || 0;
    if (got > want) ok(false, `${zoneId}: ${kind} walk-through trunks went UP, ${want} -> ${got}. A new tree may not be drawn over walkable tiles`);
    else if (got < want) ok(false, `${zoneId}: ${kind} walk-through trunks went DOWN, ${want} -> ${got} — good news: lower the number in CLIENT_PLACED in this file`);
  }

  // 3 · REACHABILITY
  // (feat/trees-into-crown: a zone may carry crown trees whose boughs only a climb reaches, so the
  // gate here is the climb-aware one test/flows.js holds every shipped zone to: the ground squirrel)
  const chk = reach.checkSaveGate(d, { full: true });
  const base = COVERAGE[zoneId];
  if (!chk.ok) ok(false, `${zoneId}: reachability FAILED — ${chk.failures.map((f) => `${f.kind}:${f.label}`).join(', ')}`);
  else if (base !== undefined && chk.pct < base) ok(false, `${zoneId}: floor coverage regressed ${base}% -> ${chk.pct}% (a solid trunk walled something off)`);
}
ok(sharedWalk === 0, `no shared-data tree is walk-through outside the Drey (generator props and decor records): ${sharedWalk} offender(s)`);
ok(true, `audited ${totalTrees} drawn trunks across ${Object.keys(dg.ZONE_DEFS).length} zones; ${totalWalk} walk-through, every one of them pinned above`);

// ── The three zones this lane made solid, asserted by name ─────────────────────────────────
{
  const g = dg.generateZone('glade', SEED);
  const trees = g.props.filter((p) => p.kind === 'tree' || p.kind === 'pine');
  ok(trees.length > 0 && trees.every((p) => !dg.isFloor(g, p.tx, p.ty)),
    `every Glade tree and pine stands on a solid tile (${trees.length} of them)`);
  // feat/trees-into-crown: and NOT climbable any more. A climb to 3 under a crown at 4 to 8 ended
  // short of its tree with nowhere to be; the Glade's climbable trees are its crown birches now.
  ok(trees.every((p) => !dg.isClimbable(g, p.tx, p.ty)),
    'and none of them is climbable now: their crowns could not be reached, so they are solid (test/treeheight.mjs)');
  ok(g.props.some((p) => p.kind === 'bush' && dg.isFloor(g, p.tx, p.ty)),
    'bushes stay walkable: ground cover is not a tree, and a solid tile under every shrub is a maze');
}
{
  const f = dg.generateZone('firsthollow', SEED);
  const tree = f.props.find((p) => p.kind === 'tree');
  ok(!!tree && !dg.isFloor(f, tree.tx, tree.ty), 'the First Hollow den-mouth broadleaf is solid');
  ok(!!tree && !dg.isClimbable(f, tree.tx, tree.ty),
    '…and deliberately NOT climbable: the nook teaches the climb at beat 7, on the bark trunk across the map');
}
{
  const s = dg.generateZone('sunlessroot', SEED);
  const sb = s.pois.sunbeam;
  const trees = s.props.filter((p) => p.kind === 'tree');
  ok(trees.every((p) => !dg.isFloor(s, p.tx, p.ty)), 'both Sunless Root saplings are solid');
  ok(dg.isFloor(s, sb.tx, sb.ty) && dg.isFloor(s, sb.tx - 1, sb.ty),
    'and the Rootstair tile and its approach lane stay walkable — the door is a door, not a tree');
}

// ── Phase 2: the stands the generators plant, asserted by name ─────────────────────────────
{
  for (const [zoneId, kinds, count] of [['meadow', ['sapling'], 54], ['glade', ['sapling'], 22],
    ['bramblewood', ['snag', 'sapling'], 96], ['warren', ['snag'], 24]]) {
    const d = dg.generateZone(zoneId, SEED);
    const stand = d.props.filter((p) => kinds.includes(p.kind));
    ok(stand.length === count, `${zoneId}: the generator plants ${count} trees where the client used to scatter them (${stand.length})`);
    ok(stand.every((p) => !dg.isFloor(d, p.tx, p.ty)), `${zoneId}: every planted tree stands on a solid tile`);
    ok(stand.every((p) => !dg.isClimbable(d, p.tx, p.ty)),
      `${zoneId}: and none of them is climbable — a climb column on a sapling would stand taller than the tree`);
    ok(stand.every((p) => p.color !== undefined),
      `${zoneId}: each carries the colour its dressing row used, so the zone's palette is unchanged`);
    // ground cover is deliberately left walkable: a solid tile under every shrub is a maze
    const cover = d.props.filter((p) => p.kind === 'bush' || p.kind === 'mushroom');
    ok(cover.every((p) => dg.isFloor(d, p.tx, p.ty)), `${zoneId}: ground cover stays walkable (${cover.length} pieces)`);
  }
}

// ── fix/small-batch-0927, fix 4: the great boles give way to the decks that hug them ─────────
// world.js holdBoleClearOfDecks holds every bole vertex to the nearest walkable tile EDGE (the
// ratchet above is what proves the three boles now graze nothing). It must be a no-op on a bole that
// never overhung: the Drey's Great Oak gives way to no deck, so it carries no `under` profile and is
// drawn exactly as it was. The three that did carry one, the girth they keep below the lowest deck.
for (const [zoneId, gave] of [['drey', false], ['boughmarket', true], ['elderwood1', true], ['elderwood3', true]]) {
  const b = buildScene(env, dg.generateZone(zoneId, SEED), zoneId);
  const pr = b.boleFade && b.boleFade.profile;
  ok(!!pr && !!pr.under === gave, gave
    ? `${zoneId}: the bole gave way to its decks, and keeps its old girth below the lowest of them (ledge at ${pr && pr.ledgeY})`
    : `${zoneId}: the bole gave way to no deck, so it is drawn exactly as before`);
}

console.log(failed ? `TREE COLLISION FAIL (${failed})` : 'TREE COLLISION OK');
process.exit(failed ? 1 : 0);
