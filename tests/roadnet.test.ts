import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RoadNet, routeLine, type RoadData } from "../src/roadnet";
import type { PinData } from "../src/types";

// A square of roads, 10 map units a side (ppu 1, origin 0), with the left side missing: from the bottom left corner
// to the top left the way round is 30 units.
const square: RoadData = { ppu: 1, origin: [0, 0], lines: [[0, 10, 10, 10], [10, 10, 10, 0], [10, 0, 0, 0]] };

const length = (pts: { x: number; y: number }[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);

describe("RoadNet", () => {
  it("goes round by road", () => {
    const net = new RoadNet(square);
    const path = net.path({ x: 0, y: 10 }, { x: 0, y: 0 })!;
    expect(path).not.toBeNull();
    expect(length(path)).toBeCloseTo(30);
    expect(path).toContainEqual({ x: 10, y: 10 });
    expect(path).toContainEqual({ x: 10, y: 0 });
  });

  it("joins a place off the road to the nearest point on it", () => {
    const net = new RoadNet(square);
    const path = net.path({ x: 5, y: 12 }, { x: 12, y: 5 })!;
    expect(path[1]).toEqual({ x: 5, y: 10 });
    expect(path[path.length - 2]).toEqual({ x: 10, y: 5 });
    expect(length(path)).toBeCloseTo(2 + 5 + 5 + 2);
  });

  it("gives up on places far from any road", () => {
    const net = new RoadNet(square);
    expect(net.path({ x: 5, y: 5 }, { x: 300, y: 300 })).toBeNull();
    const { points } = routeLine(net, [{ x: 5, y: 5 }, { x: 300, y: 300 }]);
    expect(points).toEqual([{ x: 5, y: 5 }, { x: 300, y: 300 }]);
  });
});

describe("the traced roads", () => {
  const roads = JSON.parse(readFileSync(new URL("../public/data/roads.json", import.meta.url), "utf8")) as RoadData;
  const data = JSON.parse(readFileSync(new URL("../public/data/pins.json", import.meta.url), "utf8")) as PinData;
  const net = new RoadNet(roads);

  it("reach almost every bank, and the way by road is never shorter than straight", () => {
    const banks = data.pins.filter((p) => p.kind === "bank");
    let byRoad = 0;
    for (let i = 1; i < banks.length; i++) {
      const path = net.path(banks[i - 1], banks[i]);
      if (!path) continue;
      byRoad++;
      expect(length(path)).toBeGreaterThanOrEqual(Math.hypot(banks[i].x - banks[i - 1].x, banks[i].y - banks[i - 1].y) - 1e-6);
    }
    expect(byRoad / (banks.length - 1)).toBeGreaterThan(0.8);
  });
});
