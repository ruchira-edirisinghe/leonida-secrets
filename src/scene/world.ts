import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Polygon, WorldData } from "../types";
import { toShape } from "./coords";
import { TileGround, type TileMeta } from "./tiles";

export type ThemeName = "dusk" | "day";

/** Vertical exaggeration for buildings, as most 3D maps use, so the skyline reads from a distance. */
const HEIGHT_SCALE = 2.2;

interface Palette {
  sky: string;
  /** Multiplied into the map tiles. */
  tint: string;
  building: string;
  emissive: string;
  hemiSky: string;
  hemiGround: string;
  sun: string;
}

// The ground is the map tiles; these only set the sky, the light and how the tiles and buildings are tinted.
export const PALETTES: Record<ThemeName, Palette> = {
  dusk: {
    sky: "#2a1838", tint: "#c7a6dc", building: "#b39ad6", emissive: "#2a1640",
    hemiSky: "#ffd2e6", hemiGround: "#2c1d4a", sun: "#ffb486",
  },
  day: {
    sky: "#cfeaf6", tint: "#ffffff", building: "#a8b5cf", emissive: "#000000",
    hemiSky: "#ffffff", hemiGround: "#8e9ab0", sun: "#fff1d8",
  },
};

function shapeFrom(poly: Polygon): THREE.Shape | null {
  const [outer, ...holes] = poly;
  if (!outer || outer.length < 3) return null;
  const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(...toShape(x, y))));
  for (const h of holes) if (h.length >= 3) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(...toShape(x, y)))));
  return s;
}

export interface World {
  group: THREE.Group;
  ground: TileGround;
  buildings: THREE.Mesh | null;
  setTheme(t: ThemeName): void;
  palette(): Palette;
}

export function buildWorld(data: WorldData, tilesUrl: string, tiles: TileMeta): World {
  const group = new THREE.Group();
  const ground = new TileGround(tilesUrl, tiles);
  group.add(ground.group);

  // Buildings: footprints traced from the map tiles, heights estimated (see scripts/build-data.mjs).
  const geos: THREE.BufferGeometry[] = [];
  for (const b of data.buildings) {
    const s = shapeFrom(b.rings);
    if (!s) continue;
    const h = b.h * HEIGHT_SCALE;
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    // Vertex colour: walls darken towards the street so towers read from above.
    const pos = g.getAttribute("position");
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, pos.getY(i) / Math.max(h, 0.01));
      const v = 0.62 + 0.38 * t;
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geos.push(g);
  }
  const buildMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  let buildings: THREE.Mesh | null = null;
  if (geos.length) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    buildings = new THREE.Mesh(merged, buildMat);
    group.add(buildings);
  }

  const hemi = new THREE.HemisphereLight("#ffffff", "#444444", 1.7);
  const sun = new THREE.DirectionalLight("#ffffff", 1.5);
  sun.position.set(-420, 300, 380);
  group.add(hemi, sun);

  let current: Palette = PALETTES.dusk;
  function setTheme(t: ThemeName) {
    const p = (current = PALETTES[t]);
    ground.setTint(p.tint);
    buildMat.color.set(p.building);
    buildMat.emissive.set(p.emissive);
    hemi.color.set(p.hemiSky);
    hemi.groundColor.set(p.hemiGround);
    sun.color.set(p.sun);
  }
  setTheme("dusk");

  return { group, ground, buildings, setTheme, palette: () => current };
}
