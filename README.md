# Leylines

A Roads of Avalon mapper for Albion Online guilds and alliances. Players enter portals by hand
(the digital version of pen and paper); the app keeps the map current, routes over the real world
map plus the Roads, and tracks who's contributing.

![The road map: chains of Roads portals around the guild hideout, with blue and gold portals, red dotted portals closing within 2 hours, and the continent beside it](docs/screenshots/map.webp)

<details>
<summary>More screenshots</summary>

**Routing.** Shortest path from your hideout to a city, through mapped portals and the real world map.

![A planned route from Sectun-Qinsom to Martlock, highlighted on the road map and the continent](docs/screenshots/route.webp)

**Stats, silver and zone maps.** Contributions and silver rewards per member, and a Roads zone's layout from the game files.

![The Stats tab with silver balances and contributions, and the zone panel for Sectun-Qinsom](docs/screenshots/stats-and-zone.webp)

**On a phone.** Entry first, with a map strip that follows where you are; the Map tab gives the full map.

![Leylines on a phone: the Add tab and the Map tab](docs/screenshots/phone.webp)

</details>

Screenshots use made-up demo data.

## Run it

    npm install
    npm run dev        # API on :8787, web on :5173
    npm test

Production: `npm run build && npm start` serves the built site and API from one port (`PORT`, default 8787).
The database is a single SQLite file (`DB_FILE`, default `leylines.db`).

## What's here

- **Two entry modes** (Settings): a form with type-and-pick zone search, or one-line entry for power
  users: `qii nus 4:12` (a blue portal unless you add `g` for gold; `zone > zone 4:12` sets where you are).
  Saving makes the destination your next From, so a chain is just destination, time, Enter.
- **Batch entry**: "Read the timer: 2 min ago" corrects the expiry when you enter several hops at once.
- **World map built in**: Royal + Outlands zones placed from the game's own world-map positions, with
  Roads zones laid out next to the zones their portals open on. Royal cities link to their Outlands portal towns.
- **Routing**: shortest path over world adjacency plus mapped portals, skipping portals that close
  before you'd reach them, with an option to prefer safer zones.
- **Find**: pick chests (by size), resources or dungeons to see how many are in the chain connected to your
  home, which zones have them, how many jumps away and how long the way stays open. Matches are
  highlighted on the road map.
- **Contribution stats**: every change is logged. Per member: added, fixed (when a timer changes by
  at least 2 min or the size changes), used in others' routes, and accuracy (entries flagged "Wrong").
- **Silver rewards** (optional, off for new maps): managers set them under Admin → Reward settings. Choose the
  silver per new connection, a daily limit per member, and a daily bonus for the first person to link the
  map's default home to a Royal zone (blue, yellow and/or red). Leylines only tracks what each member is owed; managers pay
  in game and record it. Turning rewards off keeps existing balances so they can still be paid out.
- **Zone panel**: tap any zone. Roads zones show a layout drawn from the game's own zone files (portal
  spots, hideout plots, camps, bosses, dungeons, resource spots), plus resources and mobs by tier.
- **Zone pictures**: Roads zone maps are bundled in `public/zones/<zone id>.webp` and shown in the zone
  panel with overlaid chest, portal, hideout, and resource icons plus a compact icon legend. Set
  `VITE_ZONE_IMAGE_BASE` (e.g. in `.env.local`) to serve them from a different base URL.
- **Personal home & portal lock**: each member can set their own home zone (used by the Home button and
  default route start) and bound Outlands portal city in Settings. Managers set the default home for everyone
  else under Admin → Default home.
- **Live updates** to every open map over server-sent events.

## Discord sign-in & access

Copy `.env.example` to `.env` (or `.env.local` for dev) and fill in your Discord application credentials
from https://discord.com/developers/applications:

- Add your callback URL under **OAuth2 → Redirects**:
  - Production: `https://leylines.rest/api/auth/discord/callback`
  - Local dev: `http://localhost:5173/api/auth/discord/callback`
- Set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `PUBLIC_URL`, and `DISCORD_GUILD_ID`.
- Optionally set `DISCORD_VIEW_ROLE_IDS`, `DISCORD_EDIT_ROLE_IDS`, `DISCORD_ADMIN_ROLE_IDS`, or
  `DISCORD_ADMIN_USER_IDS` (comma-separated IDs). If no role lists are set, every member of
  `DISCORD_GUILD_ID` gets edit access. Put the server owner's user ID in `DISCORD_ADMIN_USER_IDS` (or give
  them an admin role) to make them an admin. Additional per-map grants for single users or roles can be
  added to the `map_access` table.
- Admins review flagged entries. Only **managers** can also change reward settings, the default home and
  silver balances. Managers are listed by user ID in `DISCORD_MANAGER_USER_IDS`; if it's blank, the
  built-in list in `src/server/auth.ts` applies. Roles never grant this.
- Sign-in asks Discord only for `identify` and `guilds.members.read`. Leylines never sees which other
  servers someone is in; it only asks Discord whether they're a member of `DISCORD_GUILD_ID`.
- In local dev (`NODE_ENV !== 'production'`), leaving `DISCORD_CLIENT_ID` unset falls back to a local
  display-name input in Settings.

## Bulk import API

Set `API_KEY` in `.env` (e.g. `openssl rand -hex 32`) to import portals in bulk via
`POST /api/maps/main/connections/bulk` using `Authorization: Bearer <API_KEY>` (or `x-api-key`).
Zones can be given as game IDs or names (minor typos are fuzzy-matched), `size` defaults to `7`,
and timers accept `minutesLeft` or `timeLeft` (`"4:12"`, `"4h 12m"`, `"52m"`). Add `?dryRun=1` to
preview name resolution without writing.

```bash
curl -X POST https://leylines.rest/api/maps/main/connections/bulk \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "seenMinutesAgo": 2,
    "connections": [
      { "from": "Thetford", "to": "Qiient-Al-Nusom", "timeLeft": "4h 12m", "size": 7 },
      { "from": "Qiient-Al-Nusom", "to": "TNL-001", "minutesLeft": 95, "size": 20 }
    ]
  }'
```

## Zone data

`data/zones.json` and `data/zone-details.json` are built from the static game-file dumps at
https://github.com/ao-data/ao-bin-dumps. Re-run after a game patch:

    python3 scripts/build-zones.py path/to/ao-bin-dumps/cluster/world.json data/zones.json
    python3 scripts/build-zone-details.py path/to/ao-bin-dumps/cluster data/zone-details.json

## Deploy

See [deploy/DEPLOY.md](deploy/DEPLOY.md) for DigitalOcean + `systemd` + Caddy (automatic HTTPS) setup.

## Not done yet

- Several maps per server, install-as-app (PWA), hideout markers.
