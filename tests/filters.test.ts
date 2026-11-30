import { describe, expect, it } from "vitest";
import { countByKind, nearby, pinVisible, searchPins, secretGroup, secretMatches, unitsToMetres, youtubeQuery, type FilterState } from "../src/filters";
import type { Pin } from "../src/types";

const pin = (id: string, extra: Partial<Pin> = {}): Pin => ({
  id, kind: "card", x: 100, y: 100, name: id, type: "Card", desc: "", area: "", shot: null, real: "", links: [], src: "open-gta6-map", ...extra,
});

const state = (over: Partial<FilterState> = {}): FilterState => ({
  kinds: new Set(["card", "secret"]),
  secretView: "all",
  hideFound: false,
  hideUnnamed: false,
  found: new Set(),
  ...over,
});

describe("pinVisible", () => {
  it("hides kinds that are switched off", () => {
    expect(pinVisible(pin("a", { kind: "package" }), state())).toBe(false);
    expect(pinVisible(pin("a"), state())).toBe(true);
  });
  it("applies the secret view to secrets only", () => {
    const s = state({ secretView: "confirmed" });
    expect(pinVisible(pin("x", { kind: "secret", status: "myth" }), s)).toBe(false);
    expect(pinVisible(pin("y", { kind: "secret", status: "multi" }), s)).toBe(true);
    expect(pinVisible(pin("z"), s)).toBe(true);
  });
  it("hides found pins only when asked", () => {
    const found = new Set(["a"]);
    expect(pinVisible(pin("a"), state({ found }))).toBe(true);
    expect(pinVisible(pin("a"), state({ found, hideFound: true }))).toBe(false);
  });

  it("hides unnamed places when asked", () => {
    const unnamed = { ...pin("u"), name: "Unnamed building (like Sorrento Tower)" };
    expect(pinVisible(unnamed, state({}))).toBe(true);
    expect(pinVisible(unnamed, state({ hideUnnamed: true }))).toBe(false);
    expect(pinVisible(pin("a"), state({ hideUnnamed: true }))).toBe(true);
  });
});

describe("secret views and groups", () => {
  it("matches quick views", () => {
    expect(secretMatches({ status: "single" }, false, "map")).toBe(false);
    expect(secretMatches({ clips: [{ youtube: "abc" }] }, false, "video")).toBe(true);
    expect(secretMatches({}, true, "video")).toBe(false);
    expect(secretMatches({ status: "verified" }, true, "confirmed")).toBe(true);
    expect(secretMatches({ status: "debunked" }, true, "myth")).toBe(true);
    expect(secretMatches({ status: "single" }, true, "all")).toBe(true);
  });
  it("groups by status, then tags, then name", () => {
    expect(secretGroup({ status: "myth", tags: ["creature"] })).toBe("Myths & theories");
    expect(secretGroup({ tags: ["creature", "puzzle"] })).toBe("Mysteries & creatures");
    expect(secretGroup({ tags: ["puzzle", "gta-history"] })).toBe("Easter eggs & references");
    expect(secretGroup({ tags: ["reward"] })).toBe("Hidden places & loot");
    expect(secretGroup({ name: "Easter Egg: Haunted Marbelle Hotel" })).toBe("Mysteries & creatures");
    expect(secretGroup({ name: "Underwater Facility 3" })).toBe("Hidden places & loot");
    expect(secretGroup({ name: "Easter Egg: Bugstar Van" })).toBe("Easter eggs & references");
  });
});

describe("searchPins", () => {
  const pins = [
    pin("1", { name: "Badger R&D Tower", area: "Key Lento" }),
    pin("2", { name: "Key Lento Marina", area: "Key Lento" }),
    pin("3", { kind: "secret", name: "x", title: "Portal to 2002 Vice City", summary: "starts at the Badger tower" }),
    pin("4", { name: "Café Olé", area: "Vice City" }),
  ];
  it("needs every word to match", () => {
    expect(searchPins(pins, "badger tower").map((p) => p.id)).toEqual(["1", "3"]);
  });
  it("ranks title matches above text matches", () => {
    expect(searchPins(pins, "key lento")[0].id).toBe("2");
  });
  it("ignores accents and case", () => {
    expect(searchPins(pins, "CAFE OLE").map((p) => p.id)).toEqual(["4"]);
  });
  it("returns nothing for an empty query", () => {
    expect(searchPins(pins, "   ")).toEqual([]);
  });
});

describe("helpers", () => {
  it("counts per kind with found totals", () => {
    const c = countByKind([pin("a"), pin("b"), pin("c", { kind: "secret" })], new Set(["a"]));
    expect(c.get("card")).toEqual({ total: 2, found: 1 });
    expect(c.get("secret")).toEqual({ total: 1, found: 0 });
  });
  it("finds nearby pins nearest first and skips the centre", () => {
    const c = pin("c");
    const r = nearby([c, pin("far", { x: 120 }), pin("near", { x: 101 })], c, 30);
    expect(r.map((x) => x.p.id)).toEqual(["near", "far"]);
  });
  it("converts map units to metres", () => {
    expect(unitsToMetres(2.5)).toBe(80);
  });
  it("builds a YouTube search from the name and first area part", () => {
    expect(youtubeQuery(pin("a", { name: "Vice Regal", area: "Washington Beach, Vice Beach" }))).toBe("GTA 6 Vice Regal Washington Beach");
    expect(youtubeQuery(pin("b", { name: "Unnamed residential (like X)", type: "Residential", area: "Ocean Beach, Vice Beach" }))).toBe("GTA 6 Residential Ocean Beach");
    expect(youtubeQuery(pin("c", { kind: "secret", title: "Skunk Ape", area: "" }))).toBe("GTA 6 Skunk Ape");
  });
});
