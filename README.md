<div align="center">

<img src="public/brand/logo.png" alt="Grand Theft Auto VI" height="150" />

# Leonida Secrets

**The 3D map of every GTA VI secret, easter egg, myth and collectible in Leonida.**<br />
Routes drawn along the roads, a status on every secret, and a source on every pin.

[![Open the map](https://img.shields.io/badge/Open_the_map-gtavi--leonida--secrets.netlify.app-ff4fa0?style=for-the-badge&labelColor=1b1030)](https://gtavi-leonida-secrets.netlify.app)

![Places](https://img.shields.io/badge/places-13%2C036-ffb05a?labelColor=1b1030)
![Secrets](https://img.shields.io/badge/secrets_%26_myths-179-ff4fa0?labelColor=1b1030)
![Routes](https://img.shields.io/badge/routes-20-c79bff?labelColor=1b1030)
![Data](https://img.shields.io/badge/data-CC_BY_4.0-3ee0a5?labelColor=1b1030)
![Code](https://img.shields.io/badge/code-MIT-5cc8ff?labelColor=1b1030)

<img src="docs/img/sunset.svg" alt="" width="100%" />

</div>

<p align="center"><img src="docs/img/hero.webp" alt="Leonida Secrets: the side panel with Map, Secrets, Routes and Enterable tabs beside a 3D map of Leonida with secrets marked" width="100%" /></p>

Somewhere in the Grassrivers swamps something big is eating deer. A UFO beams people up in the woods by the Starlet Motel, and a lab in Pelican Valley kept a monster crab. Some of it is real, some is a rumour that won't die, and some was made up the week the game came out.

**Leonida Secrets** puts all of it on one map, the real map of Leonida in 3D, and says honestly how sure anyone is about each one.

> [!NOTE]
> Unofficial and fan-made. Not affiliated with or endorsed by Rockstar Games or Take-Two Interactive.

---

## 🌴 A tour of the map

### Every secret, with a straight answer

<img src="docs/img/secret.webp" alt="The Skunk Ape secret open in its card: where it is, what it is, how to get there, and its status" width="100%" />

179 secrets, easter eggs and myths, grouped by theme: creatures, aliens, glitches, references. Each one carries a status so you know what you're chasing before you drive out to a swamp at 3 a.m.:

<p align="center"><img src="docs/img/status.svg" alt="Statuses: Verified in-game, Multiple sources, Single source, Myth or theory, Debunked" width="760" /></p>

A secret moves to **Verified** only when a clip shows it in the game. Thirteen have no published location yet; they're listed, never given made-up coordinates.

### Routes that follow the roads

<img src="docs/img/route.webp" alt="The bank route drawn street by street through Vice City with numbered stops" width="100%" />

Pick one of 20 routes (banks, stores to stick up, cocaine flamingos, all 270 hidden packages, BASE jumps, shooting ranges) and it's drawn **along the streets**, stops numbered in a short order from wherever you're looking, with the distance by road. Tick "Skip found places" and it re-plans around what you've already got.

The road network is traced from the map tiles themselves: the streets are picked out by colour, thinned to centre lines and joined across bridges, then the shortest way between stops is found by road.

### Leonida after dark

<img src="docs/img/night.webp" alt="Night mode over Port Vice City and Vice Beach, tilted in 3D with buildings" width="100%" />

Tilt, turn and fly over 2,797 buildings traced from the map, flip to a flat north-up 2D map, or switch the whole island to night. 2,666 place names, from regions down to single bars, appear as you zoom in and never overlap.

### Every door you can open

<img src="docs/img/enter.webp" alt="The Enterable tab listing buildings you can go inside, grouped by town" width="100%" />

The Enterable tab shows only the 387 buildings you can walk into, grouped by town.

### In your pocket

<table>
<tr>
<td width="260"><img src="docs/img/phone.webp" alt="The map on a phone, with the panel as a bottom sheet" width="240" /></td>
<td>

On a phone the panel becomes a bottom sheet you swipe up and down, and the map works with your fingers: drag to move, pinch to zoom.

**Also in the box**

- 🔎 Search across places, secrets and collectibles. Press <kbd>/</kbd>.
- 🗂️ 50 layers in 5 groups, each with counts and a full list.
- ✅ Mark things found, see progress per category, save and load a progress file.
- 📍 Pin cards with how to find it, video, nearby pins in metres, real-life inspiration, your own notes and a share link.
- 🧭 A compass that turns with the camera; click it for north.

</td>
</tr>
</table>

See [FEATURES.md](FEATURES.md) for how this compares with other GTA VI maps and what's next.

<p align="center"><img src="docs/img/sunset.svg" alt="" width="100%" /></p>

## 🗺️ Where it all comes from

Only open-licensed data is imported, and every pin says where it came from.

```mermaid
flowchart LR
  A["Open GTA 6 Map<br/>CC BY 4.0"] --> D["npm run data"]
  B["GTA VI Landmarks<br/>gtadb.org, CC BY 4.0"] --> D
  S["Curated secrets<br/>data/secrets.json"] --> D
  T["GTA VI Map Tiles<br/>gtadb.org, CC BY 4.0"] --> G["Ground of the 3D map"]
  T --> E["Traced buildings<br/>and roads"]
  D --> P["13,036 pins<br/>+ place names"]
  P --> M(["Leonida Secrets"])
  G --> M
  E --> M
```

| Source | Licence | Used for |
| --- | --- | --- |
| [Open GTA 6 Map](https://github.com/fbritoferreira/gta6) by fbritoferreira and contributors | CC BY 4.0 | Locations, places, categories, area names |
| [GTA VI Landmarks](https://map.gtadb.org) by gtadb.org and all contributors | CC BY 4.0 | Every named landmark: in-game name and address, real-life counterpart, type, links to its photos |
| [GTA VI Map Tiles](https://map.gtadb.org) by gtadb.org and all contributors | CC BY 4.0 | The 3D ground (zoom 0–6), and the buildings and roads traced from it |
| Articles and guides listed in [`data/references.json`](data/references.json) | Cited, not copied | Facts behind curated secrets, rewritten in our own words with a link back |

Each dataset is pinned to one commit in [`scripts/sources.mjs`](scripts/sources.mjs). Maps without an open licence (MapGenie/IGN, GTABase and others) are listed on the credits page but **never copied**: giving credit doesn't make copying someone's database allowed; a licence does. Screenshots aren't hosted here; pins link to them on the source site.

## 👽 Add a secret or a clip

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

Spotted something wrong on the map? Every pin card has a **Suggest a fix** link that opens a prefilled issue.

## 🛠️ Run it yourself

```bash
npm install
npm run fetch-data   # download the pinned open datasets into data-sources/
npm run fetch-tiles  # sparse git checkout of the gtadb map tiles into public/tiles/ (about 160 MB)
npm run data         # build public/data/*.json
npm run dev          # http://127.0.0.1:5181
npm run check        # type-check + tests
npm run build        # data + type-check + production build in dist/
npm run preview      # serve the built dist/ at http://127.0.0.1:5182
```

Optional extras:

```bash
npm run fonts        # refresh public/fonts/pricedown.otf from this PC's installed Pricedown;
                     # LOGO="path/to/logo.png" npm run fonts also refreshes public/brand/logo.png
npm run fetch-icons  # copy gta6map.city's map icons into public/icons/ (never committed)
```

**Stack:** Vite, TypeScript and three.js, with no backend: progress and notes stay in your browser. The map renders only when something moves, so it sits idle at zero cost and stays smooth while you fly.

Building footprints are traced from the tiles by `py scripts/extract-buildings.py` (numpy, pillow, opencv-python), and the road network by `py scripts/extract-roads.py` (also scipy). Their output, `data/buildings.json` and `public/data/roads.json`, is committed, so you only need them after changing the tile commit.

The live site is built by Netlify from [`netlify.toml`](netlify.toml): it fetches the datasets and tiles, then builds, since the tiles aren't in git.

## 📜 Licence

- Code: [MIT](LICENSE).
- Our own text in `data/secrets.json`: [CC BY 4.0](DATA-LICENSE.md).
- Imported data keeps its own licence (CC BY 4.0, see [DATA-LICENSE.md](DATA-LICENSE.md)).
- The GTA VI logo, Grand Theft Auto, Leonida and related names are trademarks of Take-Two Interactive. The Pricedown title font is by Typodermic.

<div align="center">
<br />
<img src="docs/img/sunset.svg" alt="" width="100%" />

Made by **[Ruchira Edirisinghe](https://ruchiraedirisinghe.vercel.app)** · See you in Vice City.

</div>
