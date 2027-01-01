import { FAMILY, CLOCK } from '/js/weaponpose.js';

const NAMES = Object.freeze({
  twigSword: 'Twig Sword', moonpiercer: 'Moonpiercer', stormtalon: 'Stormtalon', thornDagger: 'Thorn Dagger', bogtooth: 'Bogtooth',
  acornMace: 'Acorn Mace', thornward: 'Thornward', oakCrusher: 'Oakheart Crusher', rootpiercer: 'Rootpiercer', pineconeFlail: 'Pinecone Flail',
  twigBow: 'Twig Bow', acornSling: 'Acorn Slingshot', pineconeLobber: 'Pinecone Lobber', silkspinner: 'Silkspinner', boomerang: 'Oak Boomerang', shadetooth: 'Shadetooth', shadepiercer: 'Shadepiercer',
  amberFang: 'Amber Fang', thistleBow: 'Thistle Bow', geodeMaul: 'Geode Maul', emberThorn: 'Ember Thorn', duskBow: 'Dusk Bow',
});
const FAMILY_TITLE = Object.freeze({
  blade: 'BLADES: carried upright beside the head; a forehand diagonal slash', dagger: 'DAGGERS: held low, point first; a stab',
  heavy: 'HEAVY (mace, club, crusher): shouldered; an overhead slam, the impact held, dust', pike: 'THE PIKE: a sentry\'s upright carry; a lunging thrust',
  flail: 'THE FLAIL: carried at the hip, the head hanging on its chain; a whirl, then the sweep', bow: 'THE BOW: in the off paw, held by its middle; draw (the string to the paw), loose',
  sling: 'THE SLINGSHOT: carried low, fork up; raise, draw the band to the cheek, release', launcher: 'THE LAUNCHERS: shouldered; aim, fire, recoil',
  thrown: 'THE BOOMERANG: held flat at the side; a sidearm throw',
});
const RANGED = new Set(['bow', 'sling', 'launcher', 'thrown']);
// what each weapon is worn with, so the sheets show the armour moving too
const WORN = { twigSword: ['leafCap', 'mossCloak'], moonpiercer: ['moonscaleHood', 'moonscaleMantle'], stormtalon: ['galehood', 'thunderplume'], thornDagger: ['mossHood', 'barkVest'], bogtooth: ['wartcrown', 'wallowhide'], shadetooth: ['shroudhelm', 'shroudmantle'], acornMace: ['mossHood', 'barkVest'], thornward: ['briarhelm', 'bramblevest'], oakCrusher: ['oakenHelm', 'oakenPlate'], rootpiercer: ['rootscaleHood', 'rootscaleMantle'], shadepiercer: ['shadescaleHood', 'shadescaleMantle'], pineconeFlail: ['nutshellHelm', 'nutshellPlate'], silkspinner: ['broodmask', 'silkweave'], amberFang: ['foxgloveHood', 'rangerCoat'], thistleBow: ['foxgloveHood', 'rangerCoat'], geodeMaul: ['sunpetalHelm', 'sunpetalPlate'], emberThorn: ['emberHelm', 'emberPlate'], duskBow: ['shadescaleHood', 'shadescaleMantle'] };
const kit = (w) => { const k = WORN[w] || ['leafCap', 'barkVest']; return { w: [w, 2], h: [k[0], 1], b: [k[1], 1] }; };
export const WEAPON_T = Object.freeze({ walk: [0, 0.9], run: [0.9, 1.5], attack: 2.0, guard: 2.9, step: 0.05, frames: 14 });
export function weaponPhase(tm) {
  const T = WEAPON_T;
  if (tm >= T.guard) return 'guard';
  if (tm >= T.attack) return 'attack';
  if (tm >= T.run[0] && tm < T.run[1]) return 'run';
  if (tm >= T.walk[0] && tm < T.walk[1]) return 'walk';
  return 'rest';
}
export function weaponMotions(C) {
  const T = WEAPON_T, plainV = C.BASE_SPEED, shiftV = C.BASE_SPEED * C.SPRINT_MULT;
  const times = [-0.02, 0.55, 0.62, 1.4];
  for (let k = 0; k < T.frames; k++) times.push(+(T.attack + k * T.step).toFixed(3));
  times.push(3.2);
  const out = [];
  // a block's attack clock: the shipped game's (the family's own swing), or a --before tree's 333 ms
  const rate = (blk) => (blk.env === 'before' ? 3 : 1 / CLOCK[blk.fam].dur);
  for (const fam of Object.keys(CLOCK)) {
    const archs = Object.keys(FAMILY).filter((a) => FAMILY[a] === fam && NAMES[a]);
    const label = (a) => `${NAMES[a]} (${Math.round(CLOCK[fam].dur * 1000)} ms, the ${RANGED.has(fam) ? 'shot' : 'blow'} at ${Math.round(CLOCK[fam].dur * CLOCK[fam].hit * 1000)})`;
    const blocks = archs.map((a) => ({ chonk: 5, gear: kit(a), arch: a, fam, label: label(a) }));
    blocks.push({ chonk: 5, gear: kit(archs[0]), arch: archs[0], fam, remote: true, label: `${NAMES[archs[0]]}, REMOTE view` });
    const beforeBlocks = archs.map((a) => ({ chonk: 5, gear: kit(a), arch: a, fam, label: NAMES[a] }));
    const atFor = (blk) => (tm, S) => {
      const ph = weaponPhase(tm);
      const v = ph === 'walk' ? plainV : ph === 'run' ? shiftV : 0;
      S.pz = (S.pz || 0) + v / 60;
      const st = { moving: v > 0, sprinting: ph === 'run', attackAnimT: 1, abilityAnimT: 1 };
      if (ph === 'attack') st.attackAnimT = Math.min(1, (tm - T.attack) * rate(blk));
      if (ph === 'guard') st.blocking = true;
      // the boomerang leaves the paw on the server's reply (net.js hides it for 720 ms): ~120 ms after the click
      const thrown = blk.arch === 'boomerang' && tm >= T.attack + 0.12 && tm < T.attack + 0.84;
      return { st, x: 0, z: S.pz, thrown };
    };
    out.push({
      id: 'weapons-' + fam, title: FAMILY_TITLE[fam], n: times.length, dt: 1 / 60, t0: -0.02, times, cell: 150, gameH: 150,
      note: 'columns: standing; the plain run (7 u/s) twice; the Shift gallop (strapped); the attack every 50 ms from 0 to 650 ms (the old swing ended at 333); the guard',
      blocks, beforeBlocks, at: atFor(blocks[0]), atFor,
    });
  }
  // THE FLAIL'S WIND-UP on its own strip: every 25 ms from the click through the sweep
  const fg = { w: ['pineconeFlail', 1] };
  const wt = []; for (let k = 0; k <= 28; k++) wt.push(+(k * 0.025).toFixed(3));
  const flAt = (blk) => (tm) => ({ st: { moving: false, attackAnimT: tm < 0 ? 1 : Math.min(1, tm * (blk.env === 'before' ? 3 : 1 / CLOCK.flail.dur)), abilityAnimT: 1 }, x: 0, z: 0 });
  out.push({
    id: 'weapons-flail-windup', title: `the flail's wind-up: the head whirls a turn and a half (to ${Math.round(CLOCK.flail.whirl * CLOCK.flail.dur * 1000)} ms), then is let fly into the sweep (crossing the front at ${Math.round(CLOCK.flail.hit * CLOCK.flail.dur * 1000)} ms)`,
    n: wt.length, dt: 1 / 60, t0: 0, times: wt, cell: 140, gameH: 130,
    note: 'every 25 ms from the click; the server resolved the hit on the click, and its damage number comes back 100-160 ms after it, during the whirl',
    blocks: [{ chonk: 5, gear: fg, label: 'chonk 5' }, { chonk: 0, gear: fg, label: 'chonk 0' }, { chonk: 10, gear: fg, label: 'chonk 10' }, { chonk: 5, gear: fg, remote: true, label: 'chonk 5, REMOTE view' }],
    beforeBlocks: [{ chonk: 5, gear: fg, label: 'chonk 5' }],
    at: flAt({}), atFor: flAt,
  });
  // ALTERNATING SWINGS: a blade's three clicks 450 ms apart: forehand, backhand, the bite finisher
  const ct = []; for (let k = 0; k <= 26; k++) ct.push(+(k * 0.05).toFixed(3));
  const combo = (tm) => {
    const k = tm < 0 ? -1 : Math.min(2, Math.floor(tm / 0.45)), s = tm - k * 0.45;
    const st = { moving: false, attackAnimT: k < 0 ? 1 : Math.min(1, s / CLOCK.blade.dur), abilityAnimT: 1 };
    if (k === 2) { st.abilityKind = 'bite'; st.abilityAnimT = Math.min(1, s * 2.5); }
    return st;
  };
  out.push({
    id: 'weapons-combo', title: 'a blade\'s combo: three clicks 450 ms apart (its cooldown): the forehand, the BACKHAND, the bite finisher', n: ct.length, dt: 1 / 60, t0: 0, times: ct, cell: 140, gameH: 130,
    note: 'the third is the bite main.js already plays on the server\'s +50% finisher; another player sees the same three (net.js counts the swings it saw)',
    blocks: [{ chonk: 5, gear: { w: ['twigSword', 1] }, label: 'Twig Sword, chonk 5' }, { chonk: 5, gear: { w: ['stormtalon', 1] }, label: 'Stormtalon, chonk 5' }, { chonk: 5, gear: { w: ['twigSword', 1] }, remote: true, label: 'Twig Sword, REMOTE view' }],
    at: (tm) => ({ st: combo(tm), x: 0, z: 0 }),
  });
  return out;
}
