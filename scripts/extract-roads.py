"""Traces the road network from the GTA VI map tiles (gtadb.org, CC BY 4.0), so routes can follow the roads.

Roads are drawn on the tiles in light grey (highways a pale cream), lighter and less coloured than the ground, parks,
water and buildings. A colour mask of them is thinned to one-pixel centre lines, which are traced into polylines
that meet at junctions. Output: public/data/roads.json, polylines in whole pixels at PPU pixels per map unit.
The browser joins polylines that share a point into a graph and finds paths along it. Run after `npm run fetch-tiles`:

    py scripts/extract-roads.py

Needs numpy, scipy, pillow and opencv-python.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILES = os.path.join(ROOT, "public", "tiles", "day")
OUT = os.path.join(ROOT, "public", "data", "roads.json")
Z = 4                      # source zoom: 256 px per 16 map units
UNITS = 256 / 2 ** Z       # map units per tile
DOWN = 2                   # downsample: 8 px per map unit (4 m per pixel)
TILE_PX = 256 // DOWN
PPU = TILE_PX / UNITS      # pixels per map unit in the output
MIN_BLOB = 80              # px: smaller light specks aren't roads
SPUR = 10                  # px: dead-end stubs shorter than this are thinning noise
EPS = 0.9                  # px: polyline simplification tolerance
WIDE = 13                  # px: light areas wider than this are runways, car parks and plazas, not roads
GAP = 32                   # px: a dead end this close to another road, ahead of it, is joined to it (breaks where
                           # roads fade on bridges and under labels)


def road_mask(rgb):
    """255 where a road is drawn, in two channels: streets (light grey) and highways (pale cream)."""
    r, g, b = (rgb[..., i].astype(np.int16) for i in range(3))
    mn = np.minimum(np.minimum(r, g), b)
    mx = np.maximum(np.maximum(r, g), b)
    # Light and nearly grey. Sand is yellower, buildings bluer.
    road = (mn > 176) & (mx - mn < 30) & (b - r > -22) & (b - r < 20)
    cream = road & (b - r < -7)
    return (road & ~cream).astype(np.uint8) * 255, cream.astype(np.uint8) * 255


def stitch(meta):
    (x0, y0), (x1, y1) = meta["ranges"][str(Z)]
    W, H = (x1 - x0 + 1) * TILE_PX, (y1 - y0 + 1) * TILE_PX
    m = np.zeros((H, W), np.uint8)
    hw = np.zeros((H, W), np.uint8)
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            f = os.path.join(TILES, str(Z), f"{Z},{ty},{tx}.jpg")
            if not os.path.exists(f):
                continue
            street, cream = road_mask(np.asarray(Image.open(f).convert("RGB")))
            at = np.s_[(ty - y0) * TILE_PX:(ty - y0 + 1) * TILE_PX, (tx - x0) * TILE_PX:(tx - x0 + 1) * TILE_PX]
            m[at] = cv2.resize(street, (TILE_PX, TILE_PX), interpolation=cv2.INTER_AREA) >= 110
            hw[at] = cv2.resize(cream, (TILE_PX, TILE_PX), interpolation=cv2.INTER_AREA) >= 110
        print(f"  mask row {ty - y0 + 1}/{y1 - y0 + 1}", end="\r", file=sys.stderr)
    print(file=sys.stderr)
    return m, hw, x0 * UNITS, y0 * UNITS


def clean(m, hw):
    # Wide light-grey areas are runways, car parks and plazas; highways are wide too, but drawn cream.
    disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (WIDE, WIDE))
    wide = cv2.dilate(cv2.morphologyEx(m, cv2.MORPH_OPEN, disk), np.ones((5, 5), np.uint8))
    m = (m & (1 - wide)) | hw
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    keep = np.zeros(n, np.uint8)
    keep[1:] = stats[1:, cv2.CC_STAT_AREA] >= MIN_BLOB
    return keep[lab]


def lut(step):
    """Zhang-Suen deletion table for one sub-iteration, indexed by the 8-neighbour code (P2..P9 = bits 0..7)."""
    t = np.zeros(256, np.uint8)
    for c in range(256):
        p = [(c >> i) & 1 for i in range(8)]  # P2 N, P3 NE, P4 E, P5 SE, P6 S, P7 SW, P8 W, P9 NW
        b = sum(p)
        a = sum(1 for i in range(8) if p[i] == 0 and p[(i + 1) % 8] == 1)
        p2, p3, p4, p5, p6, p7, p8, p9 = p
        if step == 0:
            ok = p2 * p4 * p6 == 0 and p4 * p6 * p8 == 0
        else:
            ok = p2 * p4 * p8 == 0 and p2 * p6 * p8 == 0
        t[c] = 1 if (2 <= b <= 6 and a == 1 and ok) else 0
    return t


def thin(m):
    img = np.pad(m.astype(np.uint8), 1)
    luts = [lut(0), lut(1)]
    it = 0
    while True:
        changed = 0
        for step in (0, 1):
            c = img[1:-1, 1:-1]
            code = (img[:-2, 1:-1] | img[:-2, 2:] << 1 | img[1:-1, 2:] << 2 | img[2:, 2:] << 3 |
                    img[2:, 1:-1] << 4 | img[2:, :-2] << 5 | img[1:-1, :-2] << 6 | img[:-2, :-2] << 7)
            kill = (c == 1) & (luts[step][code] == 1)
            k = int(kill.sum())
            if k:
                c[kill] = 0
                changed += k
        it += 1
        print(f"  thinning pass {it}: {changed} px", end="\r", file=sys.stderr)
        if not changed:
            break
    print(file=sys.stderr)
    return img[1:-1, 1:-1]


NB = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def trace(sk):
    """Polylines between junctions and dead ends of a one-pixel skeleton. Junction pixel clusters become one point."""
    H, W = sk.shape
    deg = cv2.filter2D(sk.astype(np.uint8), -1, np.ones((3, 3), np.float32), borderType=cv2.BORDER_CONSTANT).astype(np.int16) - sk
    deg = np.where(sk == 1, deg, 0)
    node = (sk == 1) & (deg != 2)
    # Junction clusters: adjacent node pixels are one junction, drawn at their middle.
    n, lab = cv2.connectedComponents(node.astype(np.uint8), connectivity=8)
    ys, xs = np.nonzero(node)
    cl = lab[ys, xs]
    sx = np.bincount(cl, xs, n)
    sy = np.bincount(cl, ys, n)
    cnt = np.bincount(cl, None, n)
    centre = {c: (int(round(sx[c] / cnt[c])), int(round(sy[c] / cnt[c]))) for c in range(1, n) if cnt[c]}

    on = sk == 1
    seen = np.zeros_like(sk, bool)
    lines = []
    done_pairs = set()

    def walk(y, x, py, px_, start_c):
        pts = [(x, y)]
        prev = (py, px_)
        cy, cx = y, x
        while True:
            if node[cy, cx]:
                return pts, lab[cy, cx]
            seen[cy, cx] = True
            nxt = None
            for dy, dx in NB:
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < H and 0 <= nx < W and on[ny, nx] and (ny, nx) != prev and not (seen[ny, nx] and not node[ny, nx]):
                    if node[ny, nx] and lab[ny, nx] == start_c and len(pts) < 2:
                        continue
                    nxt = (ny, nx)
                    if node[ny, nx]:
                        break
            if nxt is None:
                return pts, None
            prev = (cy, cx)
            cy, cx = nxt
            pts.append((cx, cy))

    for y, x in zip(ys, xs):
        c = lab[y, x]
        for dy, dx in NB:
            ny, nx = y + dy, x + dx
            if not (0 <= ny < H and 0 <= nx < W) or not on[ny, nx]:
                continue
            if node[ny, nx]:
                c2 = lab[ny, nx]
                if c2 != c and (min(c, c2), max(c, c2)) not in done_pairs:
                    done_pairs.add((min(c, c2), max(c, c2)))
                    lines.append([centre[c], centre[c2]])
                continue
            if seen[ny, nx]:
                continue
            pts, end = walk(ny, nx, y, x, c)
            line = [centre[c]] + pts
            if end is not None:
                line[-1] = centre[end]
            lines.append(line)
    # Loops with no junction at all (e.g. a roundabout drawn on its own).
    for y, x in zip(*np.nonzero(on & ~seen & ~node)):
        if seen[y, x]:
            continue
        seen[y, x] = True
        pts, _ = walk(y, x, -1, -1, -1)
        if len(pts) > 3:
            lines.append([(x, y)] + pts + [(x, y)])
    return lines


def prune(lines):
    """Drops short dead-end stubs: a line whose one end touches nothing else and is shorter than SPUR."""
    for _ in range(2):
        ends = {}
        for ln in lines:
            for p in (ln[0], ln[-1]):
                ends[p] = ends.get(p, 0) + 1
        out = []
        for ln in lines:
            length = sum(abs(a[0] - b[0]) + abs(a[1] - b[1]) for a, b in zip(ln, ln[1:]))
            dead = ends[ln[0]] == 1 or ends[ln[-1]] == 1
            joined = ends[ln[0]] > 1 or ends[ln[-1]] > 1
            if dead and joined and length < SPUR:
                continue
            out.append(ln)
        lines = out
    return lines


def join_gaps(lines):
    """Bridges breaks: each dead end gets a line to the nearest point of another road within GAP that lies ahead of
    it (within 45 degrees of the way the road was going), or within a few pixels in any direction."""
    from scipy.spatial import cKDTree
    ends = {}
    for ln in lines:
        for p in (ln[0], ln[-1]):
            ends[p] = ends.get(p, 0) + 1
    pts, owner = [], []
    for i, ln in enumerate(lines):
        for p in ln:
            pts.append(p)
            owner.append(i)
    tree = cKDTree(np.array(pts, np.float32))
    owner = np.array(owner)
    extra = []
    for i, ln in enumerate(lines):
        for p, back in ((ln[0], ln[min(6, len(ln) - 1)]), (ln[-1], ln[max(-7, -len(ln))])):
            if ends[p] != 1:
                continue
            ahead = np.array(p, float) - back
            ahead /= np.linalg.norm(ahead) or 1
            for d, j in zip(*tree.query(p, k=48, distance_upper_bound=GAP)):
                if not np.isfinite(d):
                    break
                if d < 1 or owner[j] == i:
                    continue
                to = (np.array(pts[j], float) - p) / d
                if d > 6 and to @ ahead < 0.7:
                    continue
                extra.append([p, pts[j]])
                break
    return lines + extra


def main():
    meta = json.load(open(os.path.join(TILES, "meta.json")))
    print("Masking roads...", file=sys.stderr)
    m, hw, ox, oy = stitch(meta)
    m = clean(m, hw)
    print(f"Thinning {int(m.sum())} road pixels...", file=sys.stderr)
    sk = thin(m)
    print("Tracing...", file=sys.stderr)
    lines = join_gaps(prune(trace(sk)))
    out = []
    for ln in lines:
        if len(ln) < 2:
            continue
        a = np.array(ln, np.int32).reshape(-1, 1, 2)
        s = cv2.approxPolyDP(a, EPS, False).reshape(-1, 2) if len(ln) > 2 else a.reshape(-1, 2)
        # Keep the exact end points so lines still meet at junctions.
        pts = [tuple(ln[0])] + [tuple(p) for p in s[1:-1].tolist()] + [tuple(ln[-1])]
        out.append([int(v) for p in pts for v in p])
    data = {
        "source": "Traced from the GTA VI map tiles (gtadb.org, CC BY 4.0) by scripts/extract-roads.py",
        "tilesCommit": meta["commit"],
        "ppu": PPU,
        "origin": [ox, oy],
        "lines": out,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
        f.write("\n")
    pts = sum(len(l) // 2 for l in out)
    print(f"public/data/roads.json: {len(out)} road lines, {pts} points, {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    main()
