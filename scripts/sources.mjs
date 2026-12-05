// Every dataset this site imports. Only sources with an open licence that allows reuse are listed here.
// Sites without one (MapGenie, IGN and others) are linked from the credits page but never copied.

export const DATASETS = [
  {
    id: "open-gta6-map",
    name: "Open GTA 6 Map",
    author: "fbritoferreira and contributors",
    repo: "https://github.com/fbritoferreira/gta6",
    site: "https://fbritoferreira.github.io/gta6/",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    credit: 'Map data from Open GTA 6 Map (fbritoferreira), CC BY 4.0',
    // Pinned so a rebuild always gives the same data. Bump on purpose, then re-run `npm run fetch-data`.
    commit: "bb8394c34725ab8d500c25b5df89c04120b615d1",
    pinnedAt: "2026-12-05",
    path: "public/data",
    files: [
      "locations.json",
      "places.json",
      "categories.json",
      "labels.json",
      "districts.json",
    ],
    screenshotBase: "https://fbritoferreira.github.io/gta6/",
    changes:
      "Coordinates, names, descriptions and categories kept. Easter eggs regrouped into a Secrets layer. " +
      "Coastline, surfaces, roads and railways simplified and extruded into a 3D scene. Building heights are estimates added here. " +
      "Named places that also appear in GTA VI Landmarks use that dataset's newer position and details.",
  },
  {
    id: "gtadb",
    name: "GTA VI Landmarks",
    author: "gtadb.org and all contributors",
    repo: "https://github.com/rolux/gtadb.org",
    site: "https://map.gtadb.org",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    credit: "GTA VI Landmarks Data (CC BY 4.0) — https://map.gtadb.org",
    // gtadb asks people not to fetch live data from gtadb.org, so this reads the file from the git repository.
    commit: "7c64dae0f7ca1a7487b4ef0655b0efafbc2b98c1",
    pinnedAt: "2026-12-05",
    path: "map/data/6",
    files: ["landmarks.json"],
    // Landmark page on the live map (a link for people, never fetched by this site).
    pageUrl: (id) => `https://map.gtadb.org/#VI,${id}`,
    changes:
      "In-game coordinates converted to map units (x / 32 + 512, 512 − y / 32). Names split into name and area. " +
      "Type tags mapped to this map's categories; editor notes dropped. Photos are linked on gtadb.org, not copied.",
  },
];

export const rawUrl = (d, file) =>
  `https://raw.githubusercontent.com/${d.repo.replace("https://github.com/", "")}/${d.commit}/${d.path}/${file}`;

// Map tiles drawn on the 3D ground. Same repository as the landmarks, fetched with git by scripts/fetch-tiles.mjs.
export const TILES = {
  name: "GTA VI Map Tiles",
  author: "gtadb.org and all contributors",
  repo: "https://github.com/rolux/gtadb.org",
  site: "https://map.gtadb.org",
  licence: "CC BY 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
  credit: "GTA VI Map Tiles (CC BY 4.0) — https://map.gtadb.org",
  commit: "7c64dae0f7ca1a7487b4ef0655b0efafbc2b98c1",
  set: "day",
  maxZ: 6,
  changes: "Drawn as the ground of a 3D scene, and colour-graded for the night map; building footprints traced from zoom 5, and the road network routes follow traced from zoom 4.",
};
