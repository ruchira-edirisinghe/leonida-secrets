# Leonida Secrets

A fan-made **3D map of GTA VI**: every location, collectible and activity in Leonida, plus a **Secrets & Myths** layer where each easter egg says how sure we are and where the information came from.

- **6,864 pins**: collectibles, activities, crimes, places and real-life counterparts.
- **84 secrets, easter eggs and myths**, each with a status: *Verified in-game*, *Multiple sources*, *Single source*, *Myth or theory* or *Debunked*.
- **The real map in 3D**: the community-made GTA VI map tiles from [gtadb.org](https://map.gtadb.org) (CC BY 4.0) as the ground, sharp down to street level, with 3D buildings traced from those tiles.
- **Credit on every pin** and a full credits page. Only open-licensed data is imported.

> Unofficial and fan-made. Not affiliated with or endorsed by Rockstar Games or Take-Two Interactive.

## What you can do

| | |
| --- | --- |
| **Explore in 3D or 2D** | Tilt, rotate and zoom over Leonida, or switch to a flat, north-up 2D map. Day and night modes. |
| **Find secrets** | Secrets grouped by theme, quick views (on the map, with video, confirmed, myths), the ones with no published location yet, and a jump to any of them. |
| **Search everything** | Places, secrets and collectibles, ranked. Press <kbd>/</kbd> to search. |
| **Read the map** | Regions, counties, towns, districts, landmarks and places are named on the map, more as you zoom in. |
| **Toggle layers** | 50 categories in 5 groups, with counts. Open any layer to list its pins. Unnamed buildings are hidden until you ask for them. |
| **Follow a route** | 20 routes (banks, stores, flamingos, hidden packages, BASE jumps...) drawn along the roads, with numbered stops in a short order to visit and the distance by road. |
| **Go inside** | An Enterable tab with the 386 buildings you can enter, by town, and only those on the map. |
| **Track progress** | Mark pins as found, hide found ones, see progress per category, and save or load a progress file. |
| **Pin details** | How to find it, video proof, connected and nearby pins (with distance), real-life inspiration, your own notes, a share link, and every source. |

See [FEATURES.md](FEATURES.md) for how this compares with other GTA VI maps and what's planned.

## Where the data comes from

| Source | Licence | Used for |
| --- | --- | --- |
| [Open GTA 6 Map](https://github.com/fbritoferreira/gta6) by fbritoferreira and contributors | CC BY 4.0 | Locations, places, categories, area names |
| [GTA VI Landmarks](https://map.gtadb.org) by gtadb.org and all contributors | CC BY 4.0 | Every named landmark: in-game name and address, real-life counterpart, type, links to its photos |
| [GTA VI Map Tiles](https://map.gtadb.org) by gtadb.org and all contributors | CC BY 4.0 | The 3D ground (zoom 0–6) and the building footprints traced from it |
| Articles and guides listed in [`data/references.json`](data/references.json) | Cited, not copied | Facts behind curated secrets, rewritten in our own words with a link back |

Each dataset is pinned to one commit in [`scripts/sources.mjs`](scripts/sources.mjs). Maps without an open licence (MapGenie/IGN, GTABase and others) are listed on the credits page but **never copied**. Giving credit doesn't make copying someone's database allowed; a licence does.

Screenshots are not hosted here. Pins link to them on the source site.

## Adding a secret or a clip

Secrets live in [`data/secrets.json`](data/secrets.json):

```jsonc
{
  "id": "ufo-abduction",
  "title": "UFO abduction near the Starlet Motel",
  "status": "multi",                     // verified | multi | single | myth | debunked
  "summary": "In your own words.",
  "how": "Optional: how to trigger it.",
  "anchor": { "near": "safehouse-003" }, // { "pin": id } exact | { "near": id } beside a landmark | null unknown
  "related": ["easter-egg-019"],
  "refs": ["universe-magazine"],         // ids from data/references.json
  "clips": [{ "youtube": "VIDEO_ID", "start": 42, "title": "…", "channel": "…" }]
}
```

- Only add a clip you've watched. A clip that shows the secret in-game is what moves it to **verified**.
- Positions come from dataset pins. Never guess coordinates: use `near` with a landmark, or `null`.
- `npm run data` refuses to build if a reference, anchor or status is wrong.

## Develop

```bash
npm install
npm run fetch-data   # download the pinned open datasets into data-sources/
npm run fetch-tiles  # sparse git checkout of the gtadb map tiles into public/tiles/ (about 160 MB)
npm run data         # build public/data/*.json
npm run fonts        # optional: copy Pricedown from this PC into public/fonts/ (never committed);
                     # LOGO="path/to/logo.png" npm run fonts also puts a logo in public/brand/
npm run fetch-icons  # optional: copy gta6map.city's map icons into public/icons/ (never committed)
npm run dev          # http://127.0.0.1:5181
npm run check        # type-check + tests
npm run build        # data + type-check + production build in dist/
```

Stack: Vite, TypeScript, three.js. No backend: progress and notes stay in the browser.

Building footprints are traced from the tiles by `py scripts/extract-buildings.py` (numpy, pillow, opencv-python), and the road network routes follow by `py scripts/extract-roads.py` (also scipy). Their output, `data/buildings.json` and `public/data/roads.json`, is committed, so you only need them after changing the tile commit. A deploy must run `npm run fetch-tiles` before `npm run build`, because the tiles aren't in git.

## Licence

- Code: [MIT](LICENSE).
- Our own text in `data/secrets.json`: [CC BY 4.0](DATA-LICENSE.md).
- Imported data keeps its own licence (CC BY 4.0, see [DATA-LICENSE.md](DATA-LICENSE.md)).
- Grand Theft Auto, Leonida and related names are trademarks of Take-Two Interactive.
