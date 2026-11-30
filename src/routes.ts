/**
 * Routes: every place of one or more categories, in a short order to visit them. The order is worked out here from
 * the pins themselves (nearest stop next, then untangled with 2-opt), starting from the stop nearest where you are
 * looking. Distances are straight lines between stops.
 */
export interface RouteDef {
  id: string;
  name: string;
  kinds: string[];
  group: "Crime" | "Collectibles" | "Activities";
}

export const ROUTES: RouteDef[] = [
  { id: "banks", name: "Banks and vaults", kinds: ["bank"], group: "Crime" },
  { id: "smash", name: "Smash 'n' Grabs", kinds: ["smash"], group: "Crime" },
  { id: "stores", name: "Stores to stick up", kinds: ["store"], group: "Crime" },
  { id: "payday", name: "Payday loans", kinds: ["payday"], group: "Crime" },
  { id: "towatm", name: "Towable ATMs", kinds: ["towatm"], group: "Crime" },
  { id: "safes", name: "Safes", kinds: ["safe"], group: "Crime" },
  { id: "fences", name: "Fences and Pay n Spray", kinds: ["fence"], group: "Crime" },
  { id: "flamingos", name: "Cocaine flamingos", kinds: ["flamingo"], group: "Collectibles" },
  { id: "treasure", name: "Treasures", kinds: ["treasure"], group: "Collectibles" },
  { id: "meteorites", name: "Meteorites", kinds: ["meteorite"], group: "Collectibles" },
  { id: "packages", name: "Hidden packages", kinds: ["package"], group: "Collectibles" },
  { id: "streetart", name: "Ahol Street Art", kinds: ["streetart"], group: "Collectibles" },
  { id: "small-sets", name: "Bottles, book swaps, murals and playlists", kinds: ["bottle", "bookswap", "mural", "playlist"], group: "Collectibles" },
  { id: "meditation", name: "Meditation spots", kinds: ["meditation"], group: "Activities" },
  { id: "fishing", name: "Fishing spots", kinds: ["fishing"], group: "Activities" },
  { id: "hunting", name: "Hunting grounds", kinds: ["hunting"], group: "Activities" },
  { id: "knife", name: "Knife flights", kinds: ["knife"], group: "Activities" },
  { id: "basejump", name: "BASE jumps", kinds: ["basejump"], group: "Activities" },
  { id: "drone", name: "Drone time trials", kinds: ["drone"], group: "Activities" },
  { id: "ranges", name: "Shooting ranges", kinds: ["range"], group: "Activities" },
];

export interface Point {
  x: number;
  y: number;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * A short order to visit every point once, starting with the point nearest `from`. Returns indices into `pts`.
 * Nearest neighbour first, then 2-opt: reverse any stretch of the path that makes it shorter, until none does.
 */
export function orderStops(pts: Point[], from: Point): number[] {
  const n = pts.length;
  if (n === 0) return [];
  let start = 0;
  for (let i = 1; i < n; i++) if (dist(pts[i], from) < dist(pts[start], from)) start = i;
  const order = [start];
  const left = new Set(pts.keys());
  left.delete(start);
  while (left.size) {
    const last = pts[order[order.length - 1]];
    let best = -1;
    for (const i of left) if (best < 0 || dist(pts[i], last) < dist(pts[best], last)) best = i;
    order.push(best);
    left.delete(best);
  }
  // 2-opt on an open path; the first stop stays first, the last may change.
  for (let pass = 0, improved = true; improved && pass < 60; pass++) {
    improved = false;
    for (let i = 1; i < n - 1; i++) {
      for (let k = i + 1; k < n; k++) {
        const a = pts[order[i - 1]], b = pts[order[i]], c = pts[order[k]];
        const d = k + 1 < n ? pts[order[k + 1]] : null;
        const before = dist(a, b) + (d ? dist(c, d) : 0);
        const after = dist(a, c) + (d ? dist(b, d) : 0);
        if (after < before - 1e-9) {
          for (let l = i, r = k; l < r; l++, r--) [order[l], order[r]] = [order[r], order[l]];
          improved = true;
        }
      }
    }
  }
  return order;
}

/** Length of a path through the points in this order, in map units. */
export function pathLength(pts: Point[], order: number[]): number {
  let s = 0;
  for (let i = 1; i < order.length; i++) s += dist(pts[order[i - 1]], pts[order[i]]);
  return s;
}
