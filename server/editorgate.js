// EDITOR_ENABLED — the one flag that turns the in-game editors on at all.
//
// WHY IT LIVES IN ITS OWN MODULE. It is CONFIG, not game logic, and it used to be declared in
// server/game.js — the single largest module in the server, and the hub of the import graph. Five
// owner-gated stores (palette, assets, items, quests, ai) and leveledit.js import nothing else from
// game.js in some cases, so each of them was paying for an edge into the hub to read one boolean.
// That was survivable until server/quests-store.js needed it: quests.js → quests-store.js →
// game.js → quests.js closed a cycle whose game.js body runs `setQuestHooks(...)` at module scope,
// which blew up on quests.js's `let hooks` still being in its temporal dead zone. Hoisting the
// constant out of the hub deletes that edge for every reader at once, rather than working around
// it once in the newest caller.
//
// game.js re-exports it, so every existing `import { EDITOR_ENABLED } from './game.js'` keeps
// working and there is still exactly ONE declaration.
//
// The real security boundary is NOT this flag — it is the scrypt-proven owner/dev name gate
// (game.js isOwnerName: env OWNER_NAMES ∪ the runtime devs roster). This is ON by default; set
// EDITOR_ENABLED=0 to force every editor off regardless of who is logged in.
export const EDITOR_ENABLED = process.env.EDITOR_ENABLED !== '0' && process.env.EDITOR_ENABLED !== 'false';
