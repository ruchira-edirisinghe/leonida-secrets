import * as THREE from "three";
import { CX, CY } from "./coords";

/** public/tiles/<set>/meta.json, written by scripts/fetch-tiles.mjs. Ranges are [[x0, y0], [x1, y1]] per zoom. */
export interface TileMeta {
  set: string;
  commit: string;
  tileSize: number;
  ranges: Record<string, [[number, number], [number, number]]>;
}

/** Map units covered by one tile at zoom z: the whole 1024-unit map is 4 tiles wide at zoom 0. */
export const tileUnits = (z: number) => 256 / 2 ** z;

/** Tile x/y at zoom z that contains map point (u, v). */
export const tileAt = (u: number, v: number, z: number): [number, number] => [Math.floor(u / tileUnits(z)), Math.floor(v / tileUnits(z))];

const BASE_Z = 2;
const MAX_LOADS = 8;
const MAX_CACHED = 500;
/** A tile is split into its four children once it covers more than this many screen pixels. */
const SPLIT_PX = 360;

interface Entry {
  key: string;
  z: number;
  x: number;
  y: number;
  tex: THREE.Texture | null;
  mesh: THREE.Mesh | null;
  state: "queued" | "loading" | "ready" | "error";
  used: number;
}

/**
 * The map ground: GTA VI map tiles (gtadb.org, CC BY 4.0) on a flat plane with level of detail.
 * One stitched low-zoom image is always shown; sharper tiles load on top where the camera looks.
 */
export class TileGround {
  readonly group = new THREE.Group();
  private entries = new Map<string, Entry>();
  private loading = 0;
  private frame = 0;
  private dirty = true;
  private lastCam = new THREE.Matrix4();
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private loader = new THREE.ImageBitmapLoader();
  private tint = new THREE.Color("#ffffff");
  private maxZ: number;
  private anisotropy = 1;
  private baseMat: THREE.MeshBasicMaterial;
  private oceanMat: THREE.MeshBasicMaterial;
  /** Colour of the open sea on the tiles, read from the corner of the base image. */
  ocean = new THREE.Color("#3f97c0");

  constructor(private url: string, private meta: TileMeta) {
    this.maxZ = Math.max(...Object.keys(meta.ranges).map(Number));
    this.loader.setOptions({ imageOrientation: "flipY" });

    this.oceanMat = new THREE.MeshBasicMaterial({ color: this.ocean, depthTest: false });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2), this.oceanMat);
    sea.renderOrder = -200;
    this.group.add(sea);

    // Base layer: every tile of BASE_Z stitched into one canvas, drawn as one quad.
    const [[x0, y0], [x1, y1]] = meta.ranges[BASE_Z];
    const canvas = document.createElement("canvas");
    canvas.width = (x1 - x0 + 1) * 256;
    canvas.height = (y1 - y0 + 1) * 256;
    const ctx = canvas.getContext("2d")!;
    const baseTex = new THREE.CanvasTexture(canvas);
    baseTex.colorSpace = THREE.SRGBColorSpace;
    this.baseMat = new THREE.MeshBasicMaterial({ map: baseTex, depthTest: false });
    const S = tileUnits(BASE_Z);
    const base = new THREE.Mesh(this.geo, this.baseMat);
    base.scale.set((x1 - x0 + 1) * S, 1, (y1 - y0 + 1) * S);
    base.position.set(x0 * S + base.scale.x / 2 - CX, 0, y0 * S + base.scale.z / 2 - CY);
    base.renderOrder = -150;
    this.group.add(base);
    let pending = (x1 - x0 + 1) * (y1 - y0 + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256);
          if (x === x0 && y === y0) {
            const [r, g, b] = ctx.getImageData(4, 4, 1, 1).data;
            this.ocean.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
            this.applyTint();
          }
          if (--pending % 12 === 0 || pending === 0) baseTex.needsUpdate = true;
        };
        img.onerror = () => { if (--pending === 0) baseTex.needsUpdate = true; };
        img.src = this.tileUrl(BASE_Z, x, y);
      }
    }
  }

  setAnisotropy(a: number) {
    this.anisotropy = a;
  }

  /** Multiplies the tiles by a colour: white for day, a blue-violet for night. */
  setTint(c: THREE.ColorRepresentation) {
    this.tint.set(c);
    this.applyTint();
  }

  private applyTint() {
    this.baseMat.color.copy(this.tint);
    this.oceanMat.color.copy(this.ocean).multiply(this.tint);
    for (const e of this.entries.values()) (e.mesh?.material as THREE.MeshBasicMaterial | undefined)?.color.copy(this.tint);
  }

  private tileUrl(z: number, x: number, y: number) {
    return `${this.url}/${z}/${z},${y},${x}.jpg`;
  }

  private inRange(z: number, x: number, y: number) {
    const r = this.meta.ranges[z];
    return !!r && x >= r[0][0] && x <= r[1][0] && y >= r[0][1] && y <= r[1][1];
  }

  /** Picks the tiles to show for this camera and loads what's missing. Cheap when nothing moved. */
  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    this.frame++;
    if (!this.dirty && camera.matrixWorld.equals(this.lastCam)) return;
    this.lastCam.copy(camera.matrixWorld);
    this.dirty = false;

    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const pxPerUnitAt1 = viewportH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const want: Entry[] = [];
    const cam = camera.position;

    const visit = (z: number, x: number, y: number) => {
      if (!this.inRange(z, x, y)) return;
      const S = tileUnits(z);
      const wx = x * S - CX, wz = y * S - CY;
      this.box.min.set(wx, -0.5, wz);
      this.box.max.set(wx + S, 0.5, wz + S);
      if (!this.frustum.intersectsBox(this.box)) return;
      const d = Math.max(1, this.box.distanceToPoint(cam));
      const px = (S / d) * pxPerUnitAt1;
      if (px > SPLIT_PX && z < this.maxZ) {
        for (let i = 0; i < 4; i++) visit(z + 1, x * 2 + (i & 1), y * 2 + (i >> 1));
        return;
      }
      if (z > BASE_Z) want.push(this.entry(z, x, y));
    };
    const [[x0, y0], [x1, y1]] = this.meta.ranges[BASE_Z];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) visit(BASE_Z, x, y);

    // Show each wanted tile, or while it loads, its nearest loaded ancestor above the base layer.
    const show = new Set<Entry>();
    for (const e of want) {
      e.used = this.frame;
      if (e.state === "ready") { show.add(e); continue; }
      for (let z = e.z - 1, x = e.x >> 1, y = e.y >> 1; z > BASE_Z; z--, x >>= 1, y >>= 1) {
        const a = this.entries.get(`${z}/${x}/${y}`);
        if (a?.state === "ready") { a.used = this.frame; show.add(a); break; }
      }
    }
    for (const e of this.entries.values()) if (e.mesh) e.mesh.visible = show.has(e);

    // Load the coarsest missing tiles first, nearest first within a level.
    const queue = want.filter((e) => e.state === "queued");
    queue.sort((a, b) => a.z - b.z);
    for (const e of queue) {
      if (this.loading >= MAX_LOADS) break;
      this.load(e);
    }
    if (queue.length) this.dirty = true; // keep going until everything wanted is in
    this.evict();
  }

  private entry(z: number, x: number, y: number): Entry {
    const key = `${z}/${x}/${y}`;
    let e = this.entries.get(key);
    if (!e) {
      e = { key, z, x, y, tex: null, mesh: null, state: "queued", used: this.frame };
      this.entries.set(key, e);
    }
    return e;
  }

  private load(e: Entry) {
    e.state = "loading";
    this.loading++;
    this.loader.load(
      this.tileUrl(e.z, e.x, e.y),
      (bitmap) => {
        this.loading--;
        if (!this.entries.has(e.key)) { bitmap.close(); return; }
        const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.anisotropy;
        tex.flipY = false; // already flipped by the loader
        tex.needsUpdate = true;
        const mat = new THREE.MeshBasicMaterial({ map: tex, color: this.tint, depthTest: false });
        const mesh = new THREE.Mesh(this.geo, mat);
        const S = tileUnits(e.z);
        mesh.scale.set(S, 1, S);
        mesh.position.set(e.x * S + S / 2 - CX, 0, e.y * S + S / 2 - CY);
        mesh.renderOrder = -140 + e.z;
        mesh.visible = false;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        this.group.add(mesh);
        e.tex = tex;
        e.mesh = mesh;
        e.state = "ready";
        this.dirty = true;
      },
      undefined,
      () => {
        this.loading--;
        e.state = "error";
      },
    );
  }

  private evict() {
    if (this.entries.size <= MAX_CACHED) return;
    const old = [...this.entries.values()].filter((e) => e.used < this.frame && e.state !== "loading").sort((a, b) => a.used - b.used);
    for (const e of old.slice(0, this.entries.size - MAX_CACHED)) {
      if (e.mesh) {
        this.group.remove(e.mesh);
        (e.mesh.material as THREE.Material).dispose();
      }
      if (e.tex) {
        (e.tex.image as ImageBitmap | undefined)?.close?.();
        e.tex.dispose();
      }
      this.entries.delete(e.key);
    }
  }
}
