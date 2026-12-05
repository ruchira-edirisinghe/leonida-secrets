// Checks the built data in public/data. Run `npm run data` first (npm run build does it).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Credits, PinData, WorldData } from "../src/types";

const read = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), "utf8"));
const pins = read<PinData>("pins.json");
const credits = read<Credits>("credits.json");
const world = read<WorldData>("world.json");
const curated = JSON.parse(readFileSync(new URL("../data/secrets.json", import.meta.url), "utf8")).secrets as { id: string }[];

describe("built data", () => {
  it("has unique pin ids", () => {
    const ids = pins.pins.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("credits every pin to a dataset or to cited references", () => {
    const datasets = new Set(credits.datasets.map((d) => d.id));
    const bad = pins.pins.filter((p) => !(p.src && datasets.has(p.src)) && !(p.refs?.length));
    expect(bad.map((p) => p.id)).toEqual([]);
  });

  it("resolves every reference a secret cites", () => {
    const refs = new Set(credits.references.map((r) => r.id));
    const all = [...pins.pins, ...pins.unplaced];
    const missing = all.flatMap((p) => (p.refs ?? []).filter((r) => !refs.has(r)).map((r) => `${p.id}->${r}`));
    expect(missing).toEqual([]);
  });

  it("includes every curated secret once, on the map or in the unplaced list", () => {
    const seen = [...pins.pins, ...pins.unplaced].map((p) => p.secretId).filter(Boolean);
    expect(seen.sort()).toEqual(curated.map((s) => s.id).sort());
  });

  it("gives secrets a valid status and a precision when they are on the map", () => {
    for (const p of pins.pins.filter((x) => x.kind === "secret")) {
      expect(["verified", "multi", "single", "myth", "debunked"]).toContain(p.status);
      expect(["exact", "landmark"]).toContain(p.precision);
    }
  });

  it("only links screenshots on the source site (none are hosted here)", () => {
    const shots = pins.pins.map((p) => p.shot).filter(Boolean) as string[];
    expect(shots.length).toBeGreaterThan(0);
    expect(shots.every((s) => s.startsWith("https://fbritoferreira.github.io/gta6/"))).toBe(true);
  });

  it("keeps every pin inside the map", () => {
    expect(pins.pins.every((p) => p.x >= 0 && p.x <= 1024 && p.y >= 0 && p.y <= 1024)).toBe(true);
  });

  it("has buildings traced from the map tiles, inside the map, with a height", () => {
    expect(world.buildings.length).toBeGreaterThan(2000);
    for (const b of world.buildings) {
      expect(b.h).toBeGreaterThan(0);
      expect(b.rings[0].length).toBeGreaterThanOrEqual(3);
      expect(b.rings[0].every(([x, y]) => x >= 0 && x <= 1024 && y >= 0 && y <= 1024)).toBe(true);
    }
  });

  it("names the licence and pinned commit for each dataset and the map tiles", () => {
    for (const d of [...credits.datasets, credits.tiles]) {
      expect(d.licence).toBe("CC BY 4.0");
      expect(d.commit).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it("imports GTA VI Landmarks at their converted in-game position", () => {
    const gt = pins.pins.filter((p) => p.src === "gtadb");
    expect(gt.length).toBeGreaterThan(4500);
    // L1 (Vice Regal Hotel) sits at in-game (1409.40, 2803.21) -> map units (556.04, 424.40).
    const l1 = pins.pins.find((p) => p.id === "L1")!;
    expect(l1).toMatchObject({ name: "Vice Regal Hotel", area: "Washington Beach, Vice Beach", kind: "hotel", x: 556.04, y: 424.4 });
    expect(gt.every((p) => p.page?.startsWith("https://map.gtadb.org/#VI,"))).toBe(true);
  });

  it("never fetches from gtadb.org: landmark photos are links, not files", () => {
    expect(pins.pins.every((p) => !p.shot?.includes("gtadb"))).toBe(true);
  });

  it("names the map's areas from regions down to places", () => {
    const byKind = (k: string) => world.labels.filter((l) => l.kind === k).map((l) => l.name);
    expect(byKind("region")).toEqual(expect.arrayContaining(["Vice City", "Leonida Keys", "Grassrivers"]));
    expect(byKind("town")).toEqual(expect.arrayContaining(["Key Lento", "Port Gellhorn", "Vice Beach", "Hamlet", "Capri"]));
    expect(byKind("district")).toEqual(expect.arrayContaining(["Little Cuba", "Downtown", "Ocean Beach"]));
    expect(byKind("landmark").length).toBeGreaterThan(40);
    expect(byKind("place").length).toBeGreaterThan(1000);
    // Area names appear once, and every label is on the map.
    const areas = world.labels.filter((l) => !["landmark", "place"].includes(l.kind)).map((l) => l.name);
    expect(new Set(areas).size).toBe(areas.length);
    for (const l of world.labels) expect(l.x >= 0 && l.x <= 1024 && l.y >= 0 && l.y <= 1024).toBe(true);
  });

  it("puts Key Lento on the Keys, south of Hamlet", () => {
    const at = (n: string) => world.labels.find((l) => l.name === n)!;
    expect(at("Key Lento").y).toBeGreaterThan(at("Hamlet").y + 50);
  });
});
