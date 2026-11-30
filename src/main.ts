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
import { imageReady, Preloader } from "./ui/preloader";

const TILES = `${import.meta.env.BASE_URL}tiles/day`;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!res.ok) throw new Error(`Couldn't load ${path} (HTTP ${res.status}).`);
  return res.json() as Promise<T>;
}

async function start() {
  const intro = new Preloader();
  const base = import.meta.env.BASE_URL;
  try {
    // Fonts and pictures load alongside the data; the intro waits for them so nothing pops in after it.
    const extras = Promise.all([
      intro.track(Promise.allSettled(['700 26px "Leonida Title"', '700 15px "Barlow Condensed"', '600 15px "Barlow Condensed"', '400 15px "Barlow"', '600 15px "Barlow"'].map((f) => document.fonts.load(f))), "Loading fonts"),
      intro.track(imageReady(`${base}brand/logo.png`), "Loading the logo", 0.5),
      intro.track(imageReady(`${base}img/author.webp`), "Loading", 0.25),
    ]);
    const [pins, world, credits, tiles, icons] = await Promise.all([
      intro.track(getJson<PinData>("data/pins.json"), "Loading 10,000+ places", 3),
      intro.track(getJson<WorldData>("data/world.json"), "Loading map names and buildings", 2),
      intro.track(getJson<Credits>("data/credits.json"), "Loading credits", 0.5),
      intro.track(getJson<TileMeta>("tiles/day/meta.json").catch(() => {
        throw new Error("Map tiles are missing (run `npm run fetch-tiles`).");
      }), "Loading the map", 0.5),
      // Optional icons copied locally (`npm run fetch-icons`); without them the map draws its own.
      intro.track(getJson<IconSet>("icons/gta6map.json").catch(() => null), "Loading map icons", 0.5),
    ]);
    useIconSet(icons);
    if (icons) for (const k of pins.kinds) if (icons.kinds[k.key]) k.colour = icons.kinds[k.key].colour;
    const saved = load();
    const layer = buildPins(pins.pins, pins.kinds);
    const app = new App(document.getElementById("app")!, pins, credits, layer, saved);
    const scene = buildWorld(world, TILES, tiles);
    intro.step("Painting Leonida");
    const ground = Promise.all(scene.ground.baseTiles.map((t) => intro.track(t, "Painting Leonida", 0.4)));
    const view = new MapView(
      document.getElementById("stage")!,
      document.getElementById("labels")!,
      scene,
      layer,
      pins.pins,
      world,
      { onSelect: (p) => app.select(p), onHover: (p, x, y) => app.hover(p, x, y), onCamera: () => app.cameraMoved() },
    );
    app.attach(view);
    await Promise.all([ground, extras, intro.track(view.warmUp().catch(() => null), "Warming up the 3D view", 1)]);
    // The camera glides in as the intro lifts.
    const flyIn = !location.hash.startsWith("#pin=");
    if (flyIn) view.intro(true);
    await intro.finish();
    if (flyIn) view.intro();
    app.welcome();
  } catch (e) {
    intro.fail(`The map couldn't load: ${(e as Error).message} Refresh to try again.`);
    console.error(e);
  }
}

start();
