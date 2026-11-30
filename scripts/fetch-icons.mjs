// Copies the map icons from gta6map.city into public/icons/gta6map.json (git-ignored, never committed).
// They aren't open-licensed; the site owner chose to use them locally. Without the file, the map draws its own icons.
//
//   npm run fetch-icons
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SITE = "https://gta6map.city";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Our categories -> the icon (and colour) gta6map.city uses for the same kind of thing. */
const MAP = {
  secret: ["question", "#ff4fa8"],
  flamingo: ["star", "#ff8fab"],
  card: ["card", "#ff8fab"],
  waink: ["eye", "#38d9a9"],
  magazine: ["magazine", "#e0b07a"],
  meditation: ["lotus", "#c6f08a"],
  underwater: ["anchor", "#6fd0ff"],
  kenton: ["gem", "#e0b07a"],
  playlist: ["note", "#e0b07a"],
  hoop: ["dumbbell", "#94d82d"],
  bret: ["target", "#339af0"],
  stunt: ["ramp", "#22b8cf"],
  race: ["flag", "#748ffc"],
  drone: ["drone", "#748ffc"],
  range: ["target", "#ffa66b"],
  arcade: ["joystick", "#339af0"],
  gang: ["skull", "#f03e3e"],
  bank: ["column", "#51cf66"],
  smash: ["gem", "#51cf66"],
  store: ["basket", "#51cf66"],
  fence: ["phone", "#51cf66"],
  other: ["question", "#339af0"],
  package: ["bag", "#e0b07a"],
  meteorite: ["star", "#e0b07a"],
  treasure: ["key", "#e0b07a"],
  bottle: ["bottle", "#e0b07a"],
  bookswap: ["book", "#e0b07a"],
  mural: ["compass", "#e0b07a"],
  streetart: ["spray", "#e0b07a"],
  vehicle: ["car", "#ffd43b"],
  bridge: ["bridge", "#22b8cf"],
  knife: ["plane", "#22b8cf"],
  basejump: ["ramp", "#22b8cf"],
  fishing: ["anchor", "#339af0"],
  hunting: ["paw", "#339af0"],
  event: ["question", "#339af0"],
  safe: ["bag", "#51cf66"],
  towatm: ["dollar", "#51cf66"],
  payday: ["bag", "#51cf66"],
  weapon: ["gun", "#ff6b6b"],
  safehouse: ["house", "#ced4da"],
  shop: ["basket", "#ced4da"],
  food: ["food", "#ff922b"],
  hotel: ["bed", "#ced4da"],
  transport: ["bus", "#ffd43b"],
  civic: ["column", "#ced4da"],
  leisure: ["star", "#ced4da"],
  nature: ["tree", "#ced4da"],
  building: ["building", "#ced4da"],
};

const get = async (url) => {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
};

/** Every `name: "path"` pair inside the object literals that hold the icon paths (24 × 24 SVG paths). */
function iconPaths(js) {
  const out = {};
  for (const m of js.matchAll(/[A-Za-z$_]{1,3}=\{[a-z0-9]+:"[Mm]/g)) {
    let depth = 0, i = js.indexOf("{", m.index);
    const start = i;
    for (; i < js.length; i++) {
      if (js[i] === "{") depth++;
      else if (js[i] === "}" && --depth === 0) break;
    }
    for (const [, k, v] of js.slice(start, i + 1).matchAll(/([a-zA-Z0-9_]+):"([Mm][^"]*)"/g)) out[k] ??= v;
  }
  return out;
}

const html = await get(`${SITE}/`);
const bundle = html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
if (!bundle) throw new Error("Couldn't find the app bundle on gta6map.city.");
const paths = iconPaths(await get(SITE + bundle));
const kinds = {};
const missing = [];
for (const [kind, [icon, colour]] of Object.entries(MAP)) {
  if (paths[icon]) kinds[kind] = { icon, colour, path: paths[icon] };
  else missing.push(`${kind} (${icon})`);
}
const dir = join(ROOT, "public", "icons");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "gta6map.json"), JSON.stringify({ source: SITE, fetchedAt: new Date().toISOString().slice(0, 10), kinds }));
console.log(`public/icons/gta6map.json: ${Object.keys(kinds).length} categories${missing.length ? `; no icon for ${missing.join(", ")}` : ""}`);
