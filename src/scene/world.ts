import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Polygon, Ring, WorldData } from "../types";
import { LAND_H, toShape, toWorldX, toWorldZ } from "./coords";

export type ThemeName = "dusk" | "day";

/** Vertical exaggeration for buildings, as most 3D maps use, so the skyline reads from a distance. */
const HEIGHT_SCALE = 2.4;

interface Palette {
  sky: string;
  water: string;
  shallow: string;
  land: string;
  sand: string;
  park: string;
  urban: string;
  paved: string;
  building: string;
  buildingTop: string;
  highway: string;
  main: string;
  street: string;
  minor: string;
  rail: string;
  hemiSky: string;
  hemiGround: string;
  sun: string;
}

// Original palettes: a pastel sunset ("dusk") and a bright beach day. No game map art is used.
export const PALETTES: Record<ThemeName, Palette> = {
  dusk: {
    sky: "#231d3f", water: "#2c2f6e", shallow: "#3e4f96", land: "#6b587f", sand: "#c99a86",
    park: "#4f7568", urban: "#75638c", paved: "#806d95", building: "#f0dcff", buildingTop: "#ffd3b0",
    highway: "#ffb07a", main: "#f3cfe0", street: "#a997c4", minor: "#8b7aa6", rail: "#e3c9ff",
    hemiSky: "#ffd9e8", hemiGround: "#2a2350", sun: "#ffc8a0",
  },
  day: {
    sky: "#bfe6f5", water: "#45a9d6", shallow: "#8bd5ea", land: "#e9dcc0", sand: "#f6e6ba",
    park: "#a6cf8b", urban: "#ddd2c2", paved: "#cfc6b8", building: "#fbf7f0", buildingTop: "#ffffff",
    highway: "#f2964a", main: "#ffffff", street: "#fffaf1", minor: "#f3ede2", rail: "#7d8592",
    hemiSky: "#ffffff", hemiGround: "#b9a98a", sun: "#fff3dc",
  },
};

function shapeFrom(poly: Polygon): THREE.Shape | null {
  const [outer, ...holes] = poly;
  if (!outer || outer.length < 3) return null;
  const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(...toShape(x, y))));
  for (const h of holes) if (h.length >= 3) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(...toShape(x, y)))));
  return s;
}

function extrude(polys: Polygon[], depth: number, baseY: number): THREE.BufferGeometry | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const p of polys) {
    const s = shapeFrom(p);
    if (!s) continue;
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, baseY, 0);
    geos.push(g);
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return merged;
}

function flat(polys: Polygon[], y: number): THREE.BufferGeometry | null {
  const shapes = polys.map(shapeFrom).filter((s): s is THREE.Shape => !!s);
  if (!shapes.length) return null;
  const g = new THREE.ShapeGeometry(shapes, 1);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function lines(rings: Ring[], y: number): THREE.BufferGeometry {
  let n = 0;
  for (const r of rings) n += Math.max(0, r.length - 1);
  const pos = new Float32Array(n * 6);
  let i = 0;
  for (const r of rings) {
    for (let k = 0; k < r.length - 1; k++) {
      pos[i++] = toWorldX(r[k][0]); pos[i++] = y; pos[i++] = toWorldZ(r[k][1]);
      pos[i++] = toWorldX(r[k + 1][0]); pos[i++] = y; pos[i++] = toWorldZ(r[k + 1][1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return g;
}

export interface World {
  group: THREE.Group;
  setTheme(t: ThemeName): void;
  palette(): Palette;
}

export function buildWorld(data: WorldData): World {
  const group = new THREE.Group();
  const lambert = (opts: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial(opts);
  const offset = (m: THREE.Material, units: number) => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -units;
    m.polygonOffsetUnits = -units;
    return m;
  };

  // Water
  const waterMat = lambert();
  const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), waterMat);
  group.add(water);

  const shallowMat = offset(lambert({ transparent: true, opacity: 0.85 }), 1) as THREE.MeshLambertMaterial;
  const shallowGeo = flat(data.surface.shallow ?? [], 0.02);
  if (shallowGeo) group.add(new THREE.Mesh(shallowGeo, shallowMat));

  // Land
  const landMat = lambert();
  const landGeo = extrude(data.land, LAND_H, 0);
  if (landGeo) group.add(new THREE.Mesh(landGeo, landMat));

  // Surfaces on top of the land
  const surfMats: Record<string, THREE.MeshLambertMaterial> = {};
  const order = ["sand", "urban", "paved", "park"];
  order.forEach((layer, i) => {
    const g = flat(data.surface[layer] ?? [], LAND_H + 0.01 + i * 0.006);
    if (!g) return;
    surfMats[layer] = offset(lambert(), 2 + i) as THREE.MeshLambertMaterial;
    group.add(new THREE.Mesh(g, surfMats[layer]));
  });

  // Roads and railways
  const roadMats: Record<string, THREE.LineBasicMaterial> = {};
  for (const kind of ["minor", "street", "main", "highway"]) {
    const rs = data.roads[kind];
    if (!rs?.length) continue;
    roadMats[kind] = new THREE.LineBasicMaterial({ transparent: kind === "minor", opacity: 0.7 });
    const seg = new THREE.LineSegments(lines(rs, LAND_H + 0.05 + (kind === "highway" ? 0.02 : 0)), roadMats[kind]);
    seg.renderOrder = 2;
    group.add(seg);
  }
  const railMat = new THREE.LineDashedMaterial({ dashSize: 0.8, gapSize: 0.5 });
  const rails = new THREE.LineSegments(lines(data.rails, LAND_H + 0.07), railMat);
  rails.computeLineDistances();
  group.add(rails);

  // Buildings: footprints from the data, heights estimated at build time (see scripts/build-data.mjs).
  const bGeos: THREE.BufferGeometry[] = [];
  for (const b of data.buildings) {
    const s = shapeFrom(b.rings);
    if (!s) continue;
    const h = b.h * HEIGHT_SCALE;
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, LAND_H, 0);
    // Vertex colour: brighter towards the roof so tall towers read well from above.
    const pos = g.getAttribute("position");
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, (pos.getY(i) - LAND_H) / Math.max(h, 0.01));
      const v = 0.72 + 0.28 * t;
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    bGeos.push(g);
  }
  const buildMat = lambert({ vertexColors: true });
  if (bGeos.length) {
    const merged = mergeGeometries(bGeos, false);
    bGeos.forEach((g) => g.dispose());
    group.add(new THREE.Mesh(merged, buildMat));
  }

  // Lights
  const hemi = new THREE.HemisphereLight("#ffffff", "#444444", 1.6);
  const sun = new THREE.DirectionalLight("#ffffff", 1.6);
  sun.position.set(-420, 300, 380);
  group.add(hemi, sun);

  let current: Palette = PALETTES.dusk;
  function setTheme(t: ThemeName) {
    const p = (current = PALETTES[t]);
    waterMat.color.set(p.water);
    shallowMat.color.set(p.shallow);
    landMat.color.set(p.land);
    for (const [k, m] of Object.entries(surfMats)) m.color.set(p[k as keyof Palette]);
    for (const [k, m] of Object.entries(roadMats)) m.color.set(p[k as keyof Palette]);
    railMat.color.set(p.rail);
    buildMat.color.set(p.building);
    buildMat.emissive.set(t === "dusk" ? "#2a1a3a" : "#000000");
    hemi.color.set(p.hemiSky);
    hemi.groundColor.set(p.hemiGround);
    sun.color.set(p.sun);
  }
  setTheme("dusk");

  return { group, setTheme, palette: () => current };
}
