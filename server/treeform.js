
import { TREEFORM_UNLOCK } from '../shared/hollow.js';

export { TREEFORM_UNLOCK };
export const TREE_FORM = 'tree';

// Is this character a tree squirrel? Garbage-shaped unlocks read as a ground squirrel.
export function isTreeSquirrel(char) {
  return !!char && Array.isArray(char.unlocks) && char.unlocks.includes(TREEFORM_UNLOCK);
}

// Write (or clear) `look.form` from the unlock. The only writer of the field anywhere. Returns
// true iff the look changed, so a caller knows whether a look broadcast is owed.
export function deriveLookForm(char) {
  const look = char && char.look;
  if (!look || typeof look !== 'object') return false;
  if (isTreeSquirrel(char)) {
    if (look.form === TREE_FORM) return false;
    look.form = TREE_FORM;
    return true;
  }
  if (!('form' in look)) return false;
  delete look.form;
  return true;
}
