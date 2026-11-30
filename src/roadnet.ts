/**
 * The road network traced from the map tiles (public/data/roads.json, made by scripts/extract-roads.py), and the
 * shortest way along it between two places. Polylines that share a point join there; every polyline point is a node.
 */
import type { Point } from "./routes";

export interface RoadData {
  /** Pixels per map unit of the stored coordinates. */
  ppu: number;
  /** Map point of pixel (0, 0). */
  origin: [number, number];
  /** Polylines as flat [x0, y0, x1, y1, ...] whole pixels. */
  lines: number[][];
}

/** A place snapped onto a road: the nearest point of a road segment between nodes a and b. */
interface Snap {
  a: number;
  b: number;
  x: number;
  y: number;
  /** Distance from the place to the road, in map units. */
  off: number;
}

/** Places further than this from any road (map units, 32 m each) get a straight line instead. */
const MAX_SNAP = 16;
const CELL = 4;

export class RoadNet {
  private xs: Float64Array;
  private ys: Float64Array;
  private start: Int32Array;
  private to: Int32Array;
  private len: Float64Array;
  /** Road segments by grid cell: pairs of node indices. */
  private cells = new Map<number, number[]>();
  // Search state, reused between searches; `stamp` marks which entries belong to the current one.
  private g: Float64Array;
  private from: Int32Array;
  private seen: Uint32Array;
  private closed: Uint32Array;
  private stamp = 0;

  constructor(data: RoadData) {
    const ids = new Map<number, number>();
    const xs: number[] = [], ys: number[] = [];
    const node = (px: number, py: number) => {
      const key = py * 65536 + px;
      let i = ids.get(key);
      if (i === undefined) {
        i = xs.length;
        ids.set(key, i);
        xs.push(data.origin[0] + px / data.ppu);
        ys.push(data.origin[1] + py / data.ppu);
      }
      return i;
    };
    const ea: number[] = [], eb: number[] = [];
    for (const ln of data.lines) {
      let prev = node(ln[0], ln[1]);
      for (let k = 2; k < ln.length; k += 2) {
        const cur = node(ln[k], ln[k + 1]);
        if (cur !== prev) {
          ea.push(prev);
          eb.push(cur);
        }
        prev = cur;
      }
    }
    const n = xs.length;
    this.xs = Float64Array.from(xs);
    this.ys = Float64Array.from(ys);
    // Adjacency in compressed rows: node i's neighbours are to[start[i] .. start[i + 1]).
    const deg = new Int32Array(n + 1);
    for (let e = 0; e < ea.length; e++) {
      deg[ea[e] + 1]++;
      deg[eb[e] + 1]++;
    }
    for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
    this.start = deg.slice();
    this.to = new Int32Array(ea.length * 2);
    this.len = new Float64Array(ea.length * 2);
    const fill = deg.slice();
    for (let e = 0; e < ea.length; e++) {
      const a = ea[e], b = eb[e];
      const d = Math.hypot(this.xs[a] - this.xs[b], this.ys[a] - this.ys[b]);
      this.to[fill[a]] = b;
      this.len[fill[a]++] = d;
      this.to[fill[b]] = a;
      this.len[fill[b]++] = d;
      this.addSegment(a, b);
    }
    this.g = new Float64Array(n);
    this.from = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
  }

  get nodes() {
    return this.xs.length;
  }

  private cellKey(cx: number, cy: number) {
    return cy * 4096 + cx;
  }

  private addSegment(a: number, b: number) {
    const x0 = Math.floor(Math.min(this.xs[a], this.xs[b]) / CELL), x1 = Math.floor(Math.max(this.xs[a], this.xs[b]) / CELL);
    const y0 = Math.floor(Math.min(this.ys[a], this.ys[b]) / CELL), y1 = Math.floor(Math.max(this.ys[a], this.ys[b]) / CELL);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const k = this.cellKey(cx, cy);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(a, b);
      }
    }
  }

  /** The nearest point on any road to p, within MAX_SNAP. */
  snap(p: Point): Snap | null {
    let best: Snap | null = null;
    const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
    const rings = Math.ceil(MAX_SNAP / CELL);
    for (let r = 0; r <= rings; r++) {
      // Anything in ring r is at least (r - 1) cells away; stop once the best found is nearer than that.
      if (best && best.off < (r - 1) * CELL) break;
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
          const list = this.cells.get(this.cellKey(x, y));
          if (!list) continue;
          for (let i = 0; i < list.length; i += 2) {
            const a = list[i], b = list[i + 1];
            const ax = this.xs[a], ay = this.ys[a], dx = this.xs[b] - ax, dy = this.ys[b] - ay;
            const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
            const sx = ax + t * dx, sy = ay + t * dy;
            const off = Math.hypot(p.x - sx, p.y - sy);
            if (off <= MAX_SNAP && (!best || off < best.off)) best = { a, b, x: sx, y: sy, off };
          }
        }
      }
    }
    return best;
  }

  /**
   * The shortest way by road from p to q: p, the road points in between, then q. Null when either place is far from
   * a road or no road joins them (islands).
   */
  path(p: Point, q: Point): Point[] | null {
    const s = this.snap(p), t = this.snap(q);
    if (!s || !t) return null;
    const ends = (n: number) => (n === t.a || n === t.b ? Math.hypot(this.xs[n] - t.x, this.ys[n] - t.y) : Infinity);
    // Both on the same segment: straight along it.
    if ((s.a === t.a && s.b === t.b) || (s.a === t.b && s.b === t.a)) return [p, { x: s.x, y: s.y }, { x: t.x, y: t.y }, q];

    const id = ++this.stamp;
    const { g, from, seen, closed, xs, ys } = this;
    const heap = new Heap();
    const h = (n: number) => Math.hypot(xs[n] - t.x, ys[n] - t.y);
    for (const n of [s.a, s.b]) {
      const d = Math.hypot(xs[n] - s.x, ys[n] - s.y);
      if (seen[n] !== id || d < g[n]) {
        seen[n] = id;
        g[n] = d;
        from[n] = -1;
        heap.push(n, d + h(n));
      }
    }
    let best = Infinity, last = -1;
    while (heap.size) {
      const [n, f] = heap.pop();
      if (f >= best) break;
      if (closed[n] === id) continue;
      closed[n] = id;
      const done = g[n] + ends(n);
      if (done < best) {
        best = done;
        last = n;
      }
      for (let k = this.start[n]; k < this.start[n + 1]; k++) {
        const m = this.to[k];
        const gm = g[n] + this.len[k];
        if (seen[m] !== id || gm < g[m]) {
          seen[m] = id;
          g[m] = gm;
          from[m] = n;
          heap.push(m, gm + h(m));
        }
      }
    }
    if (last < 0) return null;
    const mid: Point[] = [];
    for (let n = last; n >= 0; n = from[n]) mid.push({ x: xs[n], y: ys[n] });
    mid.reverse();
    return [p, { x: s.x, y: s.y }, ...mid, { x: t.x, y: t.y }, q];
  }
}

/** A binary min-heap of (node, priority). */
class Heap {
  private n: number[] = [];
  private f: number[] = [];

  get size() {
    return this.n.length;
  }

  push(node: number, pri: number) {
    const { n, f } = this;
    let i = n.length;
    n.push(node);
    f.push(pri);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[p] <= pri) break;
      n[i] = n[p];
      f[i] = f[p];
      i = p;
    }
    n[i] = node;
    f[i] = pri;
  }

  pop(): [number, number] {
    const { n, f } = this;
    const top: [number, number] = [n[0], f[0]];
    const node = n.pop()!, pri = f.pop()!;
    if (n.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let c = i, cf = pri;
        if (l < n.length && f[l] < cf) { c = l; cf = f[l]; }
        if (r < n.length && f[r] < cf) { c = r; cf = f[r]; }
        if (c === i) break;
        n[i] = n[c];
        f[i] = f[c];
        i = c;
      }
      n[i] = node;
      f[i] = pri;
    }
    return top;
  }
}

/**
 * Evens out a road path for drawing: drops sharp there-and-back spikes (where a place snaps onto the road just behind
 * a junction) and rounds the pixel steps of the traced roads off with two passes of corner cutting. The ends stay put.
 */
export function smooth(pts: Point[]): Point[] {
  let p = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 1e-6);
  for (let changed = true; changed && p.length > 2; ) {
    changed = false;
    for (let i = 1; i < p.length - 1; i++) {
      const ax = p[i].x - p[i - 1].x, ay = p[i].y - p[i - 1].y, bx = p[i + 1].x - p[i].x, by = p[i + 1].y - p[i].y;
      const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
      if (cos < -0.94) {
        p.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  for (let pass = 0; pass < 2 && p.length > 2; pass++) {
    const out: Point[] = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      if (i > 0) out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      if (i < p.length - 2) out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}

/** Joins the legs between consecutive stops: by road where there is one, straight otherwise. */
export function routeLine(net: RoadNet | null, stops: Point[]): { points: Point[]; length: number; byRoad: number } {
  const points: Point[] = stops.length ? [stops[0]] : [];
  let length = 0, byRoad = 0;
  for (let i = 1; i < stops.length; i++) {
    const road = net?.path(stops[i - 1], stops[i]);
    const leg = road ? smooth(road) : [stops[i - 1], stops[i]];
    let d = 0;
    for (let k = 1; k < leg.length; k++) d += Math.hypot(leg[k].x - leg[k - 1].x, leg[k].y - leg[k - 1].y);
    length += d;
    if (leg.length > 2) byRoad++;
    for (let k = 1; k < leg.length; k++) points.push(leg[k]);
  }
  return { points, length, byRoad };
}
