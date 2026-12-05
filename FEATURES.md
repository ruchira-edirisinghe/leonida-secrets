# Features

What the other GTA VI maps offer, and where this one stands. Features are compared, not copied: no data, text or design is taken from maps without an open licence.

## Done

| Feature | Seen on other maps | Here |
| --- | --- | --- |
| Category layers with counts | Most maps | ✅ 50 categories in 5 groups; + lists every pin in a layer |
| Search | Most maps | ✅ Ranked, accent-insensitive, <kbd>/</kbd> shortcut |
| Mark as found / progress | MapGenie-style maps | ✅ Per category and overall, hide found |
| Export / import progress | Some | ✅ JSON progress file |
| Notes on pins | leonida-map-marker | ✅ Saved in the browser |
| Easter egg layer | gta6map.city, everyeasteregg, GTABase | ✅ Secrets & Myths with **status per secret** |
| Sources for each pin | Rare | ✅ Dataset + licence + cited articles on every pin, as source cards; a credits dialog with every dataset, article and tool |
| Myths and unplaced secrets | Rare | ✅ Listed separately, never given made-up coordinates |
| Video proof per secret | Rare | ✅ YouTube embeds at a timestamp (add clips in `data/secrets.json`) |
| Nearby radar | lociAI community map | ✅ Nearby pins with distance in metres |
| Real-life counterparts | Open GTA 6 Map, gtadb | ✅ Shown on place pins, marked when unconfirmed |
| Every named landmark | gtadb, gta6map.city | ✅ 5,648 landmarks from GTA VI Landmarks |
| Videos for every location | Rare | ✅ YouTube link on every pin, embedded clips on secrets |
| Share a pin | Most maps | ✅ `#pin=<id>` links |
| 3D map | None found | ✅ Real map tiles as the ground (street-level detail), 3D buildings traced from them, tilt and rotate |
| Pins on the exact spot in 3D | — | ✅ Blips are centred on the ground spot at every tilt |
| 2D map | All | ✅ Flat, north-up map without buildings |
| Place names on the map | All | ✅ 2,666 names from regions down to shops, from in-game addresses; shown by zoom, never overlapping |
| Day / night map | gta6map.city | ✅ Day/Night switch; night grades the map tiles and buildings, with a short fade |
| Category marker icons | All | ✅ Outlined blips, one per category; uses a local copy of gta6map.city's icons when `npm run fetch-icons` has been run, else line icons (Tabler, MIT) |
| Rich pin card | gta6map.city | ✅ Click-to-play clip, tags, sections, keyboard shortcuts (F found, M map, C copy) |
| Compass | Most 3D maps | ✅ Turning rose with bearing and tilt readout; click for north, drag to turn |
| Floating side panel | gta6map.city | ✅ Map and Secrets tabs, progress rows, quick views, secrets grouped by theme, folds away |
| Phone layout | Most maps | ✅ Bottom sheets |
| Suggest a fix | Some | ✅ Prefilled GitHub issue per pin |
| Hide unnamed places | — | ✅ On by default: clears 3,755 unnamed buildings off the map |
| Routes | gta6map.city | ✅ 20 routes drawn along the roads (traced from the map tiles), numbered stops in a short order from where you're looking, distance by road, skip found places |
| Enterable buildings | gtadb | ✅ Own tab: 387 enterable buildings by town, shown alone on the map |
| Quick guide | Some | ✅ Four steps on the first visit, reopened with the ? button; hints in both tabs |
| Intro screen | — | ✅ GTA VI-style sunset intro whose loading bar follows the real loading, then a camera fly-in |

## Planned

| Feature | Notes |
| --- | --- |
| GTA6Maps dataset (CC BY 4.0) | Coordinates are 0–1 with no stated image; needs calibration points first |
| Installable offline app (PWA) | Cache data and the app shell |
| Measure distance | Click two points, show metres |
| Collectible card sets and 100% checklist | Group cards by set; completion requirements |
| Community verification | Votes or "I saw it" reports; needs a small backend |
| Accounts and sync | Optional; the progress file covers moving devices for now |
| More languages | UI strings first, then secrets |
| Terrain elevation | Leonida is mostly flat; gtadb's elevation grid isn't in its repository, so relief waits for an openly published height source |
| Real building heights | Footprints are traced from the tiles; heights are estimates until a source lists them |
| Landmark models | Simple low-poly models for well-known landmarks, made here |

## Won't do

- Copy pins, text or screenshots from maps that don't offer an open licence.
- Host Rockstar map art, logos or in-game screenshots.
- Post leaked or pre-release material.
