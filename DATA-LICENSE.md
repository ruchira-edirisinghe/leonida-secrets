# Data licences

## Imported data

**Open GTA 6 Map** by fbritoferreira and contributors
<https://github.com/fbritoferreira/gta6>, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Credit: *Map data from Open GTA 6 Map (fbritoferreira), CC BY 4.0.*

Changes made here: easter eggs regrouped into a Secrets layer; some pins
combined with curated text.
The exact commit used is pinned in `scripts/sources.mjs` and recorded in
`data-sources/open-gta6-map/meta.json`.

**GTA VI Landmarks Data (CC BY 4.0) — https://map.gtadb.org**
by gtadb.org and all contributors, <https://github.com/rolux/gtadb.org>.

Changes made here: in-game coordinates converted to map units
(x / 32 + 512, 512 − y / 32); names split into name and area; type tags
mapped to this map's categories; editor notes dropped; places shared with
Open GTA 6 Map merged. Read from the git repository at the commit pinned in
`scripts/sources.mjs`, never fetched live from gtadb.org. Photos are linked
on map.gtadb.org, not copied.

**GTA VI Map Tiles (CC BY 4.0) — https://map.gtadb.org**
by gtadb.org and all contributors, <https://github.com/rolux/gtadb.org>.

Changes made here: the "day" tiles (zoom 0–6) are drawn as the ground of a
3D scene and tinted per theme; building footprints in `data/buildings.json`
are traced from the zoom-5 tiles, with heights estimated by this project; the
road network in `public/data/roads.json`, which routes follow, is traced from
the zoom-4 tiles.
Fetched with a sparse git checkout at the commit pinned in
`scripts/sources.mjs`, never live from gtadb.org.

These licences don't cover Rockstar's names, logos, map art or in-game
screenshots, and neither does this one.

## Our own data

The text in `data/secrets.json`, `data/references.json` and
`data/related-sites.json` is © 2026 Ruchira Edirisinghe, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Credit: *Leonida Secrets, CC BY 4.0.*

Facts in secrets come from the articles listed in `data/references.json`
and are rewritten in our own words with a link to each source.

## Trademarks

Grand Theft Auto, GTA, Leonida and related names are trademarks of
Take-Two Interactive. This is an unofficial fan project and isn't affiliated
with or endorsed by Rockstar Games or Take-Two Interactive.
