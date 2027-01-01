# Host your own SQWIRLD world

A SQWIRLD server is a **complete origin**: one Node process that serves the game client, runs the
world, and owns its own accounts. There is no central service to register with, nothing to sign up
for, and no piece of the game that lives somewhere else. If your machine can reach the internet,
you can run a world.

That also means **your world is yours**: your characters, your saves, your level edits, your rules.
Nothing is shared with any other world.

- Ten-minute version: [Run it locally](#1-run-it-locally) → [Let friends in](#3-let-friends-in).
- Everything you can configure is in the [environment reference](#environment-reference).

---

## 1. Run it locally

**You need [Node.js](https://nodejs.org) 24 or newer.** Not 22, not 20 — the server uses APIs that
only exist from 24 on, and older versions fail in confusing ways rather than cleanly. Check with:

```bash
node --version     # must print v24.x or higher
```

Then:

```bash
git clone https://github.com/GenerativeCreations/sqwirld
cd sqwirld
npm install
npm start
```

Open **http://localhost:3000**. Create a sqwirl. You're playing.

The first sqwirl to log in on a brand-new world becomes its **founder** and is granted the in-game
editor (the 🛠 button, bottom-left) — that's you, and it's deliberate: it's your world. See
[Who owns the world](#4-who-owns-the-world) if you'd rather set that explicitly.

If port 3000 is busy the server picks the next free port and prints it. Set `PORT` yourself to pin
it (which also turns the auto-bump off, so a port clash becomes a loud error instead of a surprise
address).

---

## 2. Keep your world (the one setting you must not skip)

By default the server writes to `./data` inside the checkout. That's fine on your own machine, and
**catastrophic on most hosting platforms**, where the container filesystem is wiped on every
restart or redeploy. Every character, every level edit, gone.

Set `DATA_DIR` to a path on real, persistent storage:

```bash
DATA_DIR=/srv/sqwirld-data npm start
```

Everything lives there: `characters.json` (the accounts and their saves), `devs.json`,
`founder.json`, level drafts, custom items, `metrics.jsonl`, and daily backups under `backups/`.
Back up that directory and you have backed up your world.

The server **refuses to boot** if `DATA_DIR` isn't writable, and warns loudly if it detects it is
running on a hosting platform while writing to an ephemeral path. Those messages are not noise —
read them.

---

## 3. Let friends in

Your server is running on your machine. Two ways to make it reachable.

### Option A — port forwarding (free, no third party, more fiddly)

Forward a port on your router to the machine running the server, then share your public IP.

1. Give the host machine a static local IP (a DHCP reservation in your router is the tidy way).
2. In the router's admin page, forward external port `3000` → that machine's port `3000` (TCP).
3. Find your public IP and share `http://<your-public-ip>:3000`.

**Understand what you're accepting:**

- **It may simply not work.** If your ISP puts you behind CGNAT (increasingly common, and near
  universal on mobile broadband), you have no forwardable public address and no router setting
  will change that. Use a tunnel instead.
- **Plain HTTP.** Browsers show "Not secure" on the address bar. The game works, but players will
  notice, and passwords cross the network unencrypted. Put it behind a reverse proxy with a real
  certificate ([Caddy](https://caddyserver.com) does this in about three lines) if you're running
  anything long-lived.
- **Your home IP is public.** Everyone who joins learns where you live, to a rough approximation.
- **You are exposing a service to the internet.** SQWIRLD ships with per-IP connection caps, rate
  limiting, origin checks and scrypt-hashed passwords — but it is a game server, not a hardened
  appliance. Run it on a machine you'd be relaxed about, and keep it updated.

### Option B — a tunnel (no router config, works behind CGNAT)

A tunnel flips the direction: your machine dials **out** to a relay that has a public HTTPS
address, and players connect to the relay. No port forwarding, no certificate to manage, and your
home IP stays private. This is what the entire Minecraft-hosting industry exists to sell, and it is
the right default in 2026.

**The one thing that decides this for SQWIRLD:** the browser will not let an `https://` page open
a plain `ws://` socket. So the tunnel has to terminate **HTTPS**, not just forward raw TCP. That
single requirement rules out more free tiers than anything else below.

Terms checked 2026-09. They change — re-check before you run a world for other people.

- **[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)**
  (`cloudflared`) — **the recommended option.** WebSockets are supported on all plans including
  free, there is no published bandwidth cap on tunnels, and a named (account-backed) tunnel gives
  you a **stable hostname** that survives restarts. Needs a free Cloudflare account and a domain on
  it.
  - Use a **named tunnel**, not a quick one. TryCloudflare "quick tunnels" mint a **new random
    hostname every run** (so a bookmarked link dies on restart), cap at 200 in-flight requests,
    and Cloudflare's own docs say they are *"intended for testing and development only"*.
  - Cloudflare **does not prohibit game servers** — the widely repeated claim that it does is
    out-of-date folklore about terms that were rewritten in 2023. What their current CDN terms
    *do* restrict on free plans is serving **video and other large files**. Small real-time game
    frames are not that; a very large downloadable asset bundle served through the same hostname
    could be, so keep an eye on it if you add heavy custom assets.
  - Cloudflare closes idle WebSockets and restarts edge servers during their own deploys.
    SQWIRLD's client already reconnects automatically, so this shows up as a blip, not a bug.
- **[Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel)** — free on the
  Personal plan, stable hostname, genuinely the least setup of any option. Two caveats, both
  honest: Tailscale states that Funnel traffic is *"subject to non-configurable bandwidth
  limits"* and **does not publish the number**, and their Funnel docs never mention WebSockets
  either way. Fine for a few friends; unquantifiable beyond that. Personal is non-commercial only.
- **[playit.gg](https://playit.gg)** — built for game hosting and explicitly allows multiplayer
  game servers, **but HTTPS tunnels require playit Premium.** The free tier gives raw TCP with no
  TLS termination, which the mixed-content rule above makes unusable for a browser game unless you
  terminate TLS yourself on your own domain. (Their site publishes no bandwidth figure; the "1 GB"
  number circulating on third-party blogs has no source and looks copied from ngrok.)
- **[ngrok](https://ngrok.com)** — works, permits WebSockets, and free now includes one permanent
  `*.ngrok-free.dev` domain. But free is capped at **1 GB egress and 20,000 HTTP requests a
  month**, and free HTML responses carry an interstitial warning page a player cannot click past
  from a shared link. Fine for a ten-minute test, not for a world.

Whichever you pick, the shape is the same: install the provider's client, point it at
`http://localhost:3000`, and share the HTTPS URL it hands back. Make sure **WebSockets** are
enabled on the tunnel — SQWIRLD is a WebSocket game and will connect to nothing without them.

### Whichever route you take

Set `ALLOWED_ORIGINS` if players will reach you on a hostname different from the one the server
sees. The server refuses cross-origin WebSocket connections by default; a tunnel that rewrites the
`Host` header is the usual reason a world loads but never connects.

---

## 4. Who owns the world

Editor access ("dev") is the union of two things:

- **`OWNER_NAMES`** — a comma-separated list of sqwirl names, read from the environment at boot.
  This is the explicit, always-works answer. `OWNER_NAMES=Nutkin,Hazel`.
- **The founder** — on a brand-new world with an empty character store, the *first* sqwirl to log
  in is auto-granted the editor and recorded permanently in `founder.json`.

The founder rule is a convenience for self-hosting: you clone, you run, you log in, you own it.
It also means that if you stand your world up and walk away before logging in, **whoever gets there
first owns your world**. Two ways to avoid that: log in first, or set `OWNER_NAMES` and never rely
on the founder rule at all.

Set **`OFFICIAL_WORLD=1`** to turn the founder rule off entirely. Then only `OWNER_NAMES` grants
ownership, and a fresh world hands nothing to a stranger. This is what the official SQWIRLD worlds
run. If you set it on an empty world *without* `OWNER_NAMES`, the server warns you at boot that
nobody will be able to open the editor — because nobody will.

If your world already has characters but no owner configured, the server prints a one-time
`/claimeditor <code>` command at boot. Type it in chat to grant yourself the editor.

---

## 5. Naming your world

```bash
WORLD_ID=maple-hollow npm start
```

`WORLD_ID` (default `world1`) is the world's identity. It shows up in `/healthz`, in the boot log,
on the daily metrics line, and — importantly — it is what the browser keys each player's saved
character name on. Two worlds with different ids never confuse each other's saved logins.

Lowercase letters, digits, `_` and `-`, up to 32 characters. Anything else is stripped, with a
warning, rather than being silently accepted.

Change it and returning players on that world get a fresh "create a sqwirl" title screen (their
characters are untouched on the server — the browser just no longer recognises the world). Pick one
and keep it.

---

## 6. Make it private (friends only)

```bash
SERVER_PASSWORD='acorn hoard 2026' npm start
```

By default, anyone who can reach your URL can create a sqwirl and play. `SERVER_PASSWORD` puts one
shared key on the **world** — players are asked for it once per browsing session, before they log
in at all. Share it in your group chat; it is the difference between "my friends and I have a
world" and "strangers from a public list are in my drey."

Three things worth being clear about:

- **It is not a login.** Every sqwirl still has its own passphrase, unchanged. This is a door key
  that everybody who is welcome holds; it proves nothing about *who* you are.
- **Minimum 5 characters, and the server refuses to start below that.** That is deliberate and it
  is the opposite of how `ADMIN_TOKEN` behaves. A weak admin token disables the admin endpoint,
  which is safe. A weak world password that got quietly ignored would leave your world **wide open
  while you believed it was private**, so the server stops and tells you instead. Longer is better
  — a passphrase of a few words beats a short cryptic one.
- **Your world advertises that it is locked, never the password itself.** `/healthz` reports
  `passworded: true`, which is what puts a 🔒 on your row if you ever list your world publicly, and
  it lets players see the door before they walk into it.

To open the world again, unset `SERVER_PASSWORD` and restart. Nothing about your characters
changes either way — the password is a gate in front of the world, not a property of the save.

---

## 7. Is it healthy?

```bash
curl http://localhost:3000/healthz
```

```jsonc
{
  "ok": true,
  "worldId": "world1",
  "proto": 50,          // protocol version — clients on a different one reload themselves
  "players": 3,         // live population
  "cap": 100,           // MAX_PLAYERS
  "ephemeral": false,   // true = YOUR DATA IS NOT SAFE, fix DATA_DIR
  "draining": false,    // true during a graceful shutdown
  "tick": { "p95": 4.1, "max": 12.0 },   // ms; the budget is 100ms, worry past 50
  "characterCount": 12,
  "rssMb": 96,
  "disk": { "freeMb": 40000, "totalMb": 100000, "pctFree": 40 }
}
```

This route is public and cross-origin readable on purpose — it is how a world browser learns a
world exists and how busy it is. It exposes population and version, never anything about
individual players.

**`tick.p95`** is the number that matters. It is how long a simulation step takes; the budget is
100 ms. Below ~10 ms the world is idling. Past ~50 ms it is struggling and players will feel it —
lower `MAX_PLAYERS`, or move to a bigger box.

To find out what *your* hardware actually holds, run the soak against a throwaway server:

```bash
node scripts/soak.mjs --max 400
```

It ramps synthetic players until the tick breaches budget and prints the measured ceiling. Read the
caveats at the top of that file before quoting the number.

---

## 8. Running it as a real service

**Docker** (the same image the official worlds run):

```bash
docker build -t sqwirld .
docker run -p 3000:3000 -v sqwirld-data:/data -e DATA_DIR=/data sqwirld
```

**systemd** — the plain-Node equivalent, on a VPS:

```ini
[Unit]
Description=SQWIRLD
After=network.target

[Service]
WorkingDirectory=/srv/sqwirld
ExecStart=/usr/bin/node server/index.js
Environment=DATA_DIR=/srv/sqwirld-data
Environment=WORLD_ID=maple-hollow
Environment=OWNER_NAMES=Nutkin
Restart=always
User=sqwirld

[Install]
WantedBy=multi-user.target
```

**Behind a reverse proxy**, set `TRUST_PROXY=1` — otherwise every player appears to arrive from the
proxy's single IP address, they all land in one rate-limit bucket, and the twelfth player (including
you) is refused. This is the single most common self-hosting misconfiguration.

**Backups**: the server writes a daily snapshot to `<DATA_DIR>/backups/` and keeps the last seven.
That protects you from a corrupted save, not from losing the disk. With `ADMIN_TOKEN` set you can
also pull the whole world over HTTP whenever you like:

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://your-world/admin/export > world-backup.json
```

For an offsite copy that happens on its own, the server has a **built-in nightly backup**: set five
environment variables and it exports the world in process once a day, encrypts it with AES-256, and
uploads it to a Cloudflare R2 bucket, keeping the last 30 days. No cron job and no CI runner are
involved, and `/healthz` reports whether it ran (`backup: { last, ok, objects }`) so a monitor can
alert when it stops. The setup, the verification steps, and how to decrypt and restore a copy are all
in **`server/offsite.js`**. If you would rather not involve a bucket, copy
`DATA_DIR` somewhere else on a schedule instead.

---

## Not yet available

- **A one-line installer.** `npx sqwirld-host` with tunnel setup built in is planned. For now it's
  git clone and the steps above.
- **A public world list.** A directory that lets players discover community worlds from inside the
  game is planned. Until then, share your URL directly.

---

## Environment reference

| Env var | Default | Effect |
|---|---|---|
| `DATA_DIR` | `./data` | **Where your world lives.** Point at persistent storage. |
| `PORT` | `3000` (auto-bumps if taken) | Setting it explicitly disables the auto-bump. |
| `HOST` | `0.0.0.0` | `127.0.0.1` for a localhost-only session. |
| `WORLD_ID` | `world1` | This world's identity. `[a-z0-9_-]`, max 32. |
| `SERVER_PASSWORD` | — | **Makes the world private.** One shared key, asked for before login. Minimum 5 characters — the server refuses to start below that rather than run open. |
| `OWNER_NAMES` | — | Comma-separated sqwirl names granted the editor. |
| `OFFICIAL_WORLD` | unset | `1` disables the first-player founder grant. Owners come from `OWNER_NAMES` only. |
| `EDITOR_ENABLED` | on | `0` disables the in-game editor entirely. |
| `MAX_PLAYERS` | `100` | Population cap. Measure with `scripts/soak.mjs` before raising it. |
| `MAX_SOCKETS` | `2 × MAX_PLAYERS` | Total socket ceiling, joined or not. |
| `MAX_CONN_PER_IP` | `12` | Connections per IP. Raise for a LAN party behind one NAT. |
| `TRUST_PROXY` | off | `1` behind a reverse proxy or tunnel. **Required**, or every player shares one rate-limit bucket. |
| `ALLOWED_ORIGINS` | same-host only | Extra origins allowed to open a WebSocket. |
| `ADMIN_TOKEN` | — | Enables `/admin/*` (export, owner console, `POST /admin/backup`). Must be long and random or it stays disabled. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `BACKUP_PASSPHRASE` | — | The nightly offsite backup. All five or nothing: with any unset the job logs one line at boot and does nothing. See `server/offsite.js`. |
| `WORLD_SEED` | fixed default | The world layout seed. Changing it reshapes every procedural zone. |
| `EVENT` | — | `golden_acorns` runs the event. |

---

## Getting help

Something in this guide wrong, missing, or hostile to a first-time host? That's a bug in the
document — say so. The goal is that a person who has never run a server can get friends into their
own world without reading anything else.
