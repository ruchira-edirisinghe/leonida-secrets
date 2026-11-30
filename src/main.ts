import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "./styles.css";
import { buildPins } from "./scene/pins";
import { MapView } from "./scene/view";
import { buildWorld } from "./scene/world";
import { load } from "./store";
import type { Credits, PinData, WorldData } from "./types";
import { App } from "./ui/app";

async function getJson<T>(name: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
  if (!res.ok) throw new Error(`Couldn't load ${name} (HTTP ${res.status}).`);
  return res.json() as Promise<T>;
}

async function start() {
  const loading = document.getElementById("loading")!;
  try {
    const [pins, world, credits] = await Promise.all([
      getJson<PinData>("pins.json"),
      getJson<WorldData>("world.json"),
      getJson<Credits>("credits.json"),
    ]);
    const saved = load();
    const layer = buildPins(pins.pins, pins.kinds);
    const app = new App(document.getElementById("app")!, pins, credits, layer, saved);
    const view = new MapView(
      document.getElementById("stage")!,
      document.getElementById("labels")!,
      buildWorld(world),
      layer,
      pins.pins,
      world,
      { onSelect: (p) => app.select(p), onHover: (p, x, y) => app.hover(p, x, y) },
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
