import { TILE } from '/shared/dungeon.js';
import { FLOOR_MATERIALS, STRUCT_MATERIALS } from '/shared/materials.js';

// The voices audio.js `sfx.step` knows. Every ground resolves to one of them.
export const GROUNDS = Object.freeze(['grass', 'earth', 'stone', 'wood', 'sand', 'snow', 'moss', 'metal']);

const OF_MATERIAL = {
  grass: 'grass', dirt: 'earth', stone: 'stone', sand: 'sand', moss: 'moss', snow: 'snow', ash: 'sand',
  bark: 'wood', amber: 'wood', plank: 'wood', grate: 'metal', rope: 'wood', pale: 'wood',
};
const OF_TILE = { mud: 'earth', rubble: 'stone', glowmoss: 'moss', ember: 'sand', thorn: 'grass', honey: 'moss' };

// A cell with no material of its own wears its zone's floor, so the zone says what that is.
const ZONE_GROUND = {
  drey: 'grass', firsthollow: 'moss', glade: 'grass', meadow: 'grass', bramblewood: 'grass',
  oakheart: 'wood', roost: 'wood', boughmarket: 'wood', canopy: 'wood', summithold: 'moss',
  cellar: 'earth', warren: 'earth', roots: 'earth', hollowdeep: 'earth', rotheart: 'earth', sunlessroot: 'stone',
  elderwood1: 'wood', elderwood2: 'wood', elderwood3: 'wood', elderwood4: 'wood', elderwood5: 'wood',
  stonebough: 'stone', scarp: 'stone', aerie: 'stone', shadegate: 'stone', coldmarrow: 'stone', watchthrone: 'stone',
};
export function zoneGround(zoneId) {
  const z = String(zoneId || '');
  if (ZONE_GROUND[z]) return ZONE_GROUND[z];
  if (z.startsWith('depths')) return 'stone';
  if (z.startsWith('climb')) return 'wood';
  return 'earth';
}

// world.js draws a raised cell nobody named as sawn plank above this height (decor.js TIMBER_MIN_HEIGHT).
const TIMBER_AT = 0.4;

/** The ground under a point: one of GROUNDS. `y` is the height of the feet, which tells a bridge from the floor below it. */
export function groundAt(d, zoneId, x, z, y = 0) {
  const base = zoneGround(zoneId);
  if (!d || !d.tiles) return base;
  const tx = Math.floor(x / TILE), ty = Math.floor(z / TILE);
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return base;
  const i = ty * d.W + tx;
  const h = d.heights ? d.heights[i] : 0, deck = d.bridges ? d.bridges[i] : -1;
  if (deck > 0 && Math.abs(y - deck) <= Math.abs(y - h)) {
    const m = STRUCT_MATERIALS[d.bridgeStyle ? d.bridgeStyle[i] : 0];
    return (m && OF_MATERIAL[m.key]) || 'wood';
  }
  const typeId = d.tileType ? d.tileType[i] : 0;
  if (typeId) {
    const def = (d.tileTypes || []).find((t) => t.id === typeId);
    if (def && OF_TILE[def.key]) return OF_TILE[def.key];
  }
  const style = d.floorStyle ? d.floorStyle[i] : 0;
  if (style) {
    const m = FLOOR_MATERIALS.find((f) => f.id === style);
    return (m && OF_MATERIAL[m.key]) || base;
  }
  return !typeId && h > TIMBER_AT ? 'wood' : base;
}

/**
 * Has a paw come down since the last look? `phase` is the stride clock. A walk puts a paw down twice a
 * stride, evenly. A gallop lands its two pairs close together and then flies: da-dum, da-dum.
 */
export function pawDown(from, to, gallop) {
  if (!(to > from) || to - from > 1.5) return false; // standing, or the clock was reset
  const second = gallop ? 0.66 : 0.5; // the far forepaw of the long run lands two thirds of the way round, the hind feet close behind it
  return Math.floor(to) !== Math.floor(from) || Math.floor(to - second) !== Math.floor(from - second);
}

// How far another squirrel's feet carry, in world units, and how many of them may be heard at once.
export const EARSHOT = 11;
export const OTHERS_GAP = 0.07; // s between two sounds of anybody else's feet: a crowd is a rustle, not a drum roll
