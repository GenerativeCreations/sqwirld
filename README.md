# SQWIRLD

A 3D multiplayer squirrel RPG that runs in the browser. Everyone who opens the same address plays
together in one lasting world: forage, climb, glide, fight, craft and trade your way up from a
meadow to the top of the Elderwood. Play it at [play.sqwirld.com](https://play.sqwirld.com).

It is built with [Three.js](https://threejs.org/) and plain WebSockets. There is no build step and
no game engine. Every character, monster, item, sound and piece of music is made in code, so there
are no model, picture or audio files to fetch.

## Run it

You need [Node.js](https://nodejs.org) 24 or newer.

```bash
npm install
npm start
```

Open **http://localhost:3000**. If the port is taken, the server uses the next free one and prints
it. Open a second browser tab for a second player.

The first player to log in on a new world becomes its founder and gets the level editor.
[HOSTING.md](HOSTING.md) covers the rest: keeping your world's data, letting friends in, private
worlds, and every setting.

With Docker: `docker build -t sqwirld . && docker run -p 3000:3000 -v sqwirld-data:/data -e DATA_DIR=/data sqwirld`

## Controls

| Input | Action |
|---|---|
| WASD / arrows | Move |
| 1 / left click | Attack |
| Space | Jump (hold to charge) |
| Shift | Sprint |
| B | Block (hold) |
| G | Burrow Dash |
| Tab | Lock on, next target |
| F | Talk, use, forage |
| Q / E, right-drag | Turn the camera |
| 3 to 5 | Use an item |
| 6 to 8 | Abilities |
| I, O, J, K, L | Pack, specs, quests, professions, leaderboard |
| H / N | Bestiary, world map |
| M | Sound on or off |
| Enter | Chat (`/trade Name` to trade) |

Every key can be changed in the Controls tab. Phones get a thumb stick and buttons.

## Where things are

| Folder | What it holds |
|---|---|
| `server/` | The world: combat, enemies, quests, loot, crafting, trading, saves. It checks every move and never trusts the browser |
| `shared/` | Rules both sides use: zones, items, movement, climbing, level files |
| `public/` | The game in the browser: drawing, sound, music, menus, the level editor |
| `test/` | The tests |
| `scripts/` | Level baking, balance reports and other tools |

When a change alters the shape of a network message, raise `PROTO` in `shared/proto.js`. Open tabs
then reload instead of misreading the new messages.

## Tests

```bash
npm test
```

## What it uses from others

[Three.js](https://threejs.org/) (MIT, in `public/vendor/three`), [ws](https://github.com/websockets/ws)
(MIT), and the fonts [Fredoka](https://fonts.google.com/specimen/Fredoka) and
[Lilita One](https://fonts.google.com/specimen/Lilita+One), both under the
[SIL Open Font License](public/fonts/OFL.txt).

## Licence

[AGPL version 3](LICENSE). You may run, change and share it. If you run a changed version for other people,
share your changes with them too. The names SQWIRLD and Generative Creations aren't included.
