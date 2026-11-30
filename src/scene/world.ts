import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Polygon, WorldData } from "../types";
import { toShape } from "./coords";
import { NIGHT, nightColor, TileGround, type TileMeta } from "./tiles";

/** Vertical exaggeration for buildings, as most 3D maps use, so the skyline reads from a distance. */
const HEIGHT_SCALE = 2.2;

export type MapTime = "day" | "night";

// Day: the map tiles in their true colours, buildings in the tiles' own pale grey.
// Night: the tiles graded to deep blue with warm street light (see tiles.ts), and dark, faintly lit buildings.
const LOOK = {
  day: { building: "#e6e4ef", emissive: "#000000", hemiSky: "#ffffff", hemiGround: "#8f97ad", sun: "#fff3e4", hemi: 1.7, sunI: 1.5 },
  night: { building: "#3a4466", emissive: "#2a2340", hemiSky: "#6f7fc0", hemiGround: "#141a33", sun: "#8fa2ff", hemi: 1.1, sunI: 0.5 },
};
type Colours = "building" | "emissive" | "hemiSky" | "hemiGround" | "sun";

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
  /** Sky and haze colour: the sea colour of the tiles, graded like the map at night. */
  sky: THREE.Color;
  setTime(t: MapTime): void;
  /** Steps the day/night fade; call every frame with the seconds since the last one. True while it changed something. */
  update(dt: number): boolean;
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

  ground.setTint("#ffffff");
  const sky = new THREE.Color();
  const tmp = new THREE.Color();
  const tmp2 = new THREE.Color();
  const mix = (k: Colours, n: number) => new THREE.Color(LOOK.day[k]).lerp(new THREE.Color(LOOK.night[k]), n);
  let target = 0;
  let shown = -1;
  function apply(n: number) {
    NIGHT.value = n;
    buildMat.color.copy(mix("building", n));
    buildMat.emissive.copy(mix("emissive", n));
    hemi.color.copy(mix("hemiSky", n));
    hemi.groundColor.copy(mix("hemiGround", n));
    sun.color.copy(mix("sun", n));
    hemi.intensity = LOOK.day.hemi + (LOOK.night.hemi - LOOK.day.hemi) * n;
    sun.intensity = LOOK.day.sunI + (LOOK.night.sunI - LOOK.day.sunI) * n;
    shown = n;
  }
  apply(0);

  return {
    group, ground, buildings, sky,
    setTime(t) {
      target = t === "night" ? 1 : 0;
    },
    update(dt) {
      let changed = false;
      if (shown !== target) {
        const step = Math.min(dt, 0.1) / 0.7; // a 0.7 s fade
        apply(shown < target ? Math.min(target, shown + step) : Math.max(target, shown - step));
        changed = true;
      }
      // The sea colour arrives with the base tiles, so the sky follows it.
      tmp.copy(ground.ocean).lerp(nightColor(ground.ocean, tmp2), shown);
      if (!tmp.equals(sky)) { sky.copy(tmp); changed = true; }
      return changed;
    },
  };
}
