# Leylines

A Roads of Avalon mapper for Albion Online guilds and alliances. Players enter portals by hand
(the digital version of pen and paper); the app keeps the map current, routes over the real world
map plus the Roads, and tracks who's contributing.

## Run it

    npm install
    npm run dev        # API on :8787, web on :5173
    npm test

Production: `npm run build && npm start` serves the built site and API from one port (`PORT`, default 8787).
The database is a single SQLite file (`DB_FILE`, default `leylines.db`).

## What's here

- **Two entry modes** (Settings): a form with type-and-pick zone search, or one-line entry for power
  users: `qii nus 4:12` (size 7 unless you add 2 or 20; `zone > zone 4:12` sets where you are).
  Saving makes the destination your next From, so a chain is just destination, time, Enter.
- **Batch entry**: "Read the timer: 2 min ago" corrects the expiry when you enter several hops at once.
- **World map built in**: Royal + Outlands zones placed from the game's own world-map positions, with
  Roads zones laid out next to the zones their portals open on. Royal cities link to their Outlands portal towns.
- **Routing**: shortest path over world adjacency plus mapped portals, skipping portals that close
  before you'd reach them, with an option to prefer safer zones.
- **Contribution stats**: every change is logged. Per member: added, verified (only when the timer
  actually moved or after 30 min), fixed, used in others' routes, and accuracy (entries flagged "Wrong").
- **Zone panel**: tap any zone. Roads zones show a layout drawn from the game's own zone files (portal
  spots, hideout plots, camps, bosses, dungeons, resource spots), plus resources and mobs by tier.
- **Zone pictures**: Roads zone maps are bundled in `public/zones/<zone id>.webp` and shown in the zone
  panel with a Picture / Layout switch, falling back to the drawn layout if an image is missing. Set
  `VITE_ZONE_IMAGE_BASE` (e.g. in `.env.local`) to serve them from a different base URL, or set it empty to
  use the drawn layout only.
- **Guild home**: set once in Settings (shared with the whole map); the Home button centers on it.
- **Live updates** to every open map over server-sent events.

## Zone data

`data/zones.json` and `data/zone-details.json` are built from the static game-file dumps at
https://github.com/ao-data/ao-bin-dumps. Re-run after a game patch:

    python3 scripts/build-zones.py path/to/ao-bin-dumps/cluster/world.json data/zones.json
    python3 scripts/build-zone-details.py path/to/ao-bin-dumps/cluster data/zone-details.json

## Not done yet

- Discord sign-in (today the client sends a display name) and map access: the `map_access` table
  is in place for guild / role / user grants with view, edit or admin.
- Several maps per server, install-as-app (PWA), hideout markers, deploy config.
