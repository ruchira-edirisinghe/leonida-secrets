import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "./styles.css";
import { useIconSet, type IconSet } from "./scene/markers";
import { buildPins } from "./scene/pins";
import { MapView } from "./scene/view";
import { buildWorld } from "./scene/world";
import { load } from "./store";
import type { TileMeta } from "./scene/tiles";
import type { Credits, PinData, WorldData } from "./types";
import { App } from "./ui/app";

const TILES = `${import.meta.env.BASE_URL}tiles/day`;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!res.ok) throw new Error(`Couldn't load ${path} (HTTP ${res.status}).`);
  return res.json() as Promise<T>;
}

async function start() {
  const loading = document.getElementById("loading")!;
  try {
    const [pins, world, credits, tiles] = await Promise.all([
      getJson<PinData>("data/pins.json"),
      getJson<WorldData>("data/world.json"),
      getJson<Credits>("data/credits.json"),
      getJson<TileMeta>("tiles/day/meta.json").catch(() => {
        throw new Error("Map tiles are missing (run `npm run fetch-tiles`).");
      }),
    ]);
    // Optional icons copied locally (`npm run fetch-icons`); without them the map draws its own.
    const icons = await getJson<IconSet>("icons/gta6map.json").catch(() => null);
    useIconSet(icons);
    if (icons) for (const k of pins.kinds) if (icons.kinds[k.key]) k.colour = icons.kinds[k.key].colour;
    const saved = load();
    const layer = buildPins(pins.pins, pins.kinds);
    const app = new App(document.getElementById("app")!, pins, credits, layer, saved);
    const view = new MapView(
      document.getElementById("stage")!,
      document.getElementById("labels")!,
      buildWorld(world, TILES, tiles),
      layer,
      pins.pins,
      world,
      { onSelect: (p) => app.select(p), onHover: (p, x, y) => app.hover(p, x, y), onCamera: () => app.cameraMoved() },
    );
    app.attach(view);
    loading.remove();
  } catch (e) {
    loading.textContent = `The map couldn't load: ${(e as Error).message} Refresh to try again.`;
    loading.classList.add("error");
    console.error(e);
  }
}

start();
