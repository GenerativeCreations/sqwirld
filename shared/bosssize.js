export const BOSS_SIZE = Object.freeze({
  toadking: { k: 2.05, pad: 0.9 },
  bramblewarden: { k: 1.35, pad: 0.4 },
  ratking: { k: 2.05, pad: 1.1 },
  broodmother: { k: 1.7, pad: 0.8 },
  magpie: { k: 1.9, pad: 0.6 },
  moonowl: { k: 1.6, pad: 0.4 },
  gnarl: { k: 1.4, pad: 0.4 },
  heartofhollowing: { k: 1.85, pad: 0.6 },
  heartrot: { k: 1.35, pad: 0.6 },
  coilmother: { k: 1.9, pad: 1.0 },
  sable: { k: 2.1, pad: 1.2 },
  waxenqueen: { k: 1.75, pad: 1.0 },
  thornbeak: { k: 1.75, pad: 0.7 },
  skyreaver: { k: 1.4, pad: 0.5 },
  longshadow: { k: 2.1, pad: 1.3 },
  stormcrown: { k: 1.4, pad: 0.6 },
  flintmaw: { k: 2.7, pad: 1.5 },
  marrowmother: { k: 2.2, pad: 1.3 },
  graveclaw: { k: 2.3, pad: 1.4 },
});
// the guardian of a fifth landing in the Depths or on the Climb: an ordinary creature, grown
export const WARDEN_SIZE = 1.6;
export const bossPad = (type) => BOSS_SIZE[type]?.pad ?? 0;
