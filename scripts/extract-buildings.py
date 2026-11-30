"""Traces building footprints from the GTA VI map tiles (gtadb.org, CC BY 4.0) for the 3D scene.

Buildings are drawn on the tiles in one slate-blue tone, so a colour mask plus contour tracing gives their
outlines. Output: data/buildings.json (map units, see scripts/build-data.mjs). Heights are not in the tiles;
build-data estimates them. Run after `npm run fetch-tiles`:

    py scripts/extract-buildings.py

Needs numpy, pillow and opencv-python.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILES = os.path.join(ROOT, "public", "tiles", "day")
OUT = os.path.join(ROOT, "data", "buildings.json")
Z = 5                     # 256 px per 8 map units: about 1 m per pixel
UNITS = 256 / 2 ** Z      # map units per tile
PPU = 256 / UNITS         # pixels per map unit
BLOCK = 16                # tiles per processing block
MARGIN = 1                # extra tiles around a block so edge buildings aren't cut
MIN_AREA = 90             # px (about m²)
MIN_THICK = 3.0           # area / perimeter, drops thin lines along roads
MAX_ASPECT = 7.0          # long thin strips are shorelines, not buildings


def mask(rgb):
    r, g, b = (rgb[..., i].astype(np.int16) for i in range(3))
    # Slate blue: bluer than the grey ground and roads, far less green than water.
    m = ((b - r) >= 20) & ((g - r) >= 3) & ((g - r) <= 30) & ((b - g) >= 8) & ((b - g) <= 34) & (r > 95) & (r < 225)
    m = m.astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    return cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))


def main():
    meta = json.load(open(os.path.join(TILES, "meta.json")))
    (x0, y0), (x1, y1) = meta["ranges"][str(Z)]
    found = []
    for bx in range(x0, x1 + 1, BLOCK):
        for by in range(y0, y1 + 1, BLOCK):
            tx0, ty0 = bx - MARGIN, by - MARGIN
            n = BLOCK + 2 * MARGIN
            img = np.zeros((n * 256, n * 256, 3), np.uint8)
            any_tile = False
            for i in range(n):
                for j in range(n):
                    f = os.path.join(TILES, str(Z), f"{Z},{ty0 + j},{tx0 + i}.jpg")
                    if os.path.exists(f):
                        img[j * 256:(j + 1) * 256, i * 256:(i + 1) * 256] = np.asarray(Image.open(f).convert("RGB"))
                        any_tile = True
            if not any_tile:
                continue
            contours, _ = cv2.findContours(mask(img), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            lo, hi = MARGIN * 256, (MARGIN + BLOCK) * 256
            for c in contours:
                area = cv2.contourArea(c)
                if area < MIN_AREA or area / max(cv2.arcLength(c, True), 1) < MIN_THICK:
                    continue
                (_, _), (rw, rh), _ = cv2.minAreaRect(c)
                if max(rw, rh) / max(min(rw, rh), 1) > MAX_ASPECT:
                    continue
                mo = cv2.moments(c)
                cx, cy = mo["m10"] / mo["m00"], mo["m01"] / mo["m00"]
                if not (lo <= cx < hi and lo <= cy < hi):
                    continue  # belongs to a neighbouring block
                poly = cv2.approxPolyDP(c, 1.2, True).reshape(-1, 2)
                if len(poly) < 3:
                    continue
                ring = [[round(tx0 * UNITS + px / PPU, 2), round(ty0 * UNITS + py / PPU, 2)] for px, py in poly]
                found.append({"ring": ring, "area": round(area / PPU ** 2, 3)})
            print(f"block {bx},{by}: {len(found)} buildings so far", file=sys.stderr)
    found.sort(key=lambda b: (b["ring"][0][1], b["ring"][0][0]))
    data = {
        "_about": "Building footprints traced from GTA VI Map Tiles (CC BY 4.0, https://map.gtadb.org) by "
                  "scripts/extract-buildings.py. Map units (0..1024, x east, y south). Area in square map units.",
        "zoom": Z,
        "tilesCommit": meta["commit"],
        "buildings": [[b["area"], [c for p in b["ring"] for c in p]] for b in found],
    }
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, separators=(",", ":"))
        f.write("\n")
    print(f"{len(found)} buildings -> data/buildings.json ({os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    main()
