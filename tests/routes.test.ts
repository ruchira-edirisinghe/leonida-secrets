import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orderStops, pathLength, ROUTES, type Point } from "../src/routes";
import type { PinData } from "../src/types";

const data = JSON.parse(readFileSync(new URL("../public/data/pins.json", import.meta.url), "utf8")) as PinData;

const rand = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe("orderStops", () => {
  it("visits every stop once, starting nearest the given point", () => {
    const r = rand(3);
    const pts: Point[] = Array.from({ length: 60 }, () => ({ x: r() * 1000, y: r() * 1000 }));
    const order = orderStops(pts, { x: 0, y: 0 });
    expect(new Set(order).size).toBe(pts.length);
    const nearest = pts.reduce((b, p, i) => (Math.hypot(p.x, p.y) < Math.hypot(pts[b].x, pts[b].y) ? i : b), 0);
    expect(order[0]).toBe(nearest);
  });

  it("walks points on a line in order", () => {
    const pts: Point[] = [5, 1, 9, 3, 7, 0, 2].map((x) => ({ x, y: 0 }));
    const order = orderStops(pts, { x: -1, y: 0 });
    expect(order.map((i) => pts[i].x)).toEqual([0, 1, 2, 3, 5, 7, 9]);
    expect(pathLength(pts, order)).toBe(9);
  });

  it("is never longer than visiting in nearest-neighbour order", () => {
    const r = rand(11);
    const pts: Point[] = Array.from({ length: 120 }, () => ({ x: r() * 1000, y: r() * 1000 }));
    const order = orderStops(pts, { x: 500, y: 500 });
    // Plain nearest neighbour from the same start, for comparison.
    const nn = [order[0]];
    const left = new Set(pts.keys());
    left.delete(order[0]);
    while (left.size) {
      const last = pts[nn[nn.length - 1]];
      let best = -1;
      for (const i of left) if (best < 0 || Math.hypot(pts[i].x - last.x, pts[i].y - last.y) < Math.hypot(pts[best].x - last.x, pts[best].y - last.y)) best = i;
      nn.push(best);
      left.delete(best);
    }
    expect(pathLength(pts, order)).toBeLessThanOrEqual(pathLength(pts, nn));
  });

  it("handles no stops and one stop", () => {
    expect(orderStops([], { x: 0, y: 0 })).toEqual([]);
    expect(orderStops([{ x: 3, y: 4 }], { x: 0, y: 0 })).toEqual([0]);
  });
});

describe("ROUTES", () => {
  it("only uses categories that have places on the map", () => {
    const kinds = new Set(data.pins.map((p) => p.kind));
    for (const r of ROUTES) for (const k of r.kinds) expect(kinds.has(k), `${r.id}: ${k}`).toBe(true);
    expect(new Set(ROUTES.map((r) => r.id)).size).toBe(ROUTES.length);
  });
});
