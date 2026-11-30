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
const MAX_LOADS = 12;
const UPLOADS_PER_FRAME = 2;
const MAX_CACHED = 500;
/** A tile is split into its four children once it covers more than this many screen pixels (256 = pixel for pixel). */
const SPLIT_PX = 300;
/** A download the view stopped wanting this many frames ago is cancelled, so it doesn't hold up the tiles in view. */
const STALE_FRAMES = 20;
/** New tiles fade in over the blurrier tile under them instead of popping in. */
const FADE_MS = 200;

interface Entry {
  key: string;
  z: number;
  x: number;
  y: number;
  tex: THREE.Texture | null;
  mesh: THREE.Mesh | null;
  state: "queued" | "loading" | "ready" | "error";
  used: number;
  /** Distance from the camera when last wanted: nearer tiles load first. */
  near: number;
  /** Cancels the download while it's loading. */
  abort: AbortController | null;
  /** When the tile appeared, for its fade-in (0 once faded in). */
  shownAt: number;
}

/** 0 = day, 1 = night. One uniform shared by every tile material, so the whole map changes together. */
export const NIGHT = { value: 0 };

/**
 * Night grade of the day tiles, in sRGB: the sea goes near-black navy, land a lighter slate blue; bright, grey pixels (roads, plazas, pale roofs)
 * light up warm like street lights. Mirrored by nightColor() for the sky.
 */
const NIGHT_GLSL = /* glsl */ `
uniform float uNight;
vec3 nightGrade(vec3 lin) {
  vec3 c = pow(max(lin, 0.0), vec3(1.0 / 2.2));
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float water = smoothstep(0.03, 0.15, c.b - c.g);
  vec3 land = vec3(0.075, 0.09, 0.18) + l * vec3(0.3, 0.31, 0.44);
  vec3 sea = vec3(0.025, 0.04, 0.11) + c * vec3(0.06, 0.08, 0.14);
  float lit = smoothstep(0.72, 0.93, l) * (1.0 - smoothstep(0.06, 0.2, sat));
  vec3 n = mix(land, sea, water) + vec3(1.0, 0.66, 0.32) * lit * 0.75;
  return pow(n, vec3(2.2));
}`;

/** Lets a tile material blend to the night grade. */
export function withNight<T extends THREE.MeshBasicMaterial>(mat: T): T {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = NIGHT;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${NIGHT_GLSL}`)
      .replace("#include <map_fragment>", "#include <map_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, nightGrade(diffuseColor.rgb), uNight);");
  };
  mat.customProgramCacheKey = () => "tile-night";
  return mat;
}

/** The night grade on the CPU (same maths as the shader), for the sky colour. */
export function nightColor(c: THREE.Color, out = new THREE.Color()): THREE.Color {
  const s = { r: 0, g: 0, b: 0 };
  c.getRGB(s, THREE.SRGBColorSpace);
  const l = 0.299 * s.r + 0.587 * s.g + 0.114 * s.b;
  const sat = Math.max(s.r, s.g, s.b) - Math.min(s.r, s.g, s.b);
  const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const lit = sm(0.72, 0.93, l) * (1 - sm(0.06, 0.2, sat)) * 0.75;
  const w = sm(0.03, 0.15, s.b - s.g);
  const ch = (land: number, sea: number) => land + (sea - land) * w;
  return out.setRGB(
    ch(0.075 + l * 0.3, 0.025 + s.r * 0.06) + lit,
    ch(0.09 + l * 0.31, 0.04 + s.g * 0.08) + 0.66 * lit,
    ch(0.18 + l * 0.44, 0.11 + s.b * 0.14) + 0.32 * lit,
    THREE.SRGBColorSpace,
  );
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
  /** Tiles that finished downloading, turned into textures a few per frame so uploads don't stall the frame. */
  private arrived: { e: Entry; bitmap: ImageBitmap }[] = [];
  /** Tiles still fading in. */
  private fading = new Set<Entry>();
  private lastCam = new THREE.Matrix4();
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private tint = new THREE.Color("#ffffff");
  private maxZ: number;
  private anisotropy = 1;
  private baseMat: THREE.MeshBasicMaterial;
  private oceanMat: THREE.MeshBasicMaterial;
  /** One promise per base-layer tile, settled when it has loaded (or failed): the intro's loading bar follows them. */
  readonly baseTiles: Promise<void>[] = [];
  /** Colour of the open sea on the tiles, read from the corner of the base image. */
  ocean = new THREE.Color("#3f97c0");

  constructor(private url: string, private meta: TileMeta) {
    this.maxZ = Math.max(...Object.keys(meta.ranges).map(Number));

    this.oceanMat = withNight(new THREE.MeshBasicMaterial({ color: this.ocean, depthTest: false }));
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
    this.baseMat = withNight(new THREE.MeshBasicMaterial({ map: baseTex, depthTest: false }));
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
        let settle!: () => void;
        this.baseTiles.push(new Promise<void>((r) => (settle = r)));
        img.onload = () => {
          settle();
          ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256);
          if (x === x0 && y === y0) {
            const [r, g, b] = ctx.getImageData(4, 4, 1, 1).data;
            this.ocean.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
            this.applyTint();
          }
          if (--pending % 12 === 0 || pending === 0) { baseTex.needsUpdate = true; this.dirty = true; }
        };
        img.onerror = () => { settle(); if (--pending === 0) { baseTex.needsUpdate = true; this.dirty = true; } };
        img.src = this.tileUrl(BASE_Z, x, y);
      }
    }
  }

  /** The most detailed zoom level the tiles have. */
  get maxZoom() {
    return this.maxZ;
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

  /** True when update() has work to do even if the camera didn't move (tiles arrived, or more are wanted). */
  wantsUpdate() {
    return this.dirty || this.arrived.length > 0 || this.fading.size > 0;
  }

  /** Picks the tiles to show for this camera and loads what's missing. Cheap when nothing moved. */
  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    this.frame++;
    this.upload();
    this.fade();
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
      if (z > BASE_Z) {
        const e = this.entry(z, x, y);
        e.near = d;
        want.push(e);
      }
    };
    const [[x0, y0], [x1, y1]] = this.meta.ranges[BASE_Z];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) visit(BASE_Z, x, y);

    // Show each wanted tile. While it loads or fades in, its nearest loaded ancestor above the base layer shows under it.
    const show = new Set<Entry>();
    for (const e of want) {
      e.used = this.frame;
      if (e.state === "ready") {
        show.add(e);
        if (!e.shownAt) continue;
      }
      for (let z = e.z - 1, x = e.x >> 1, y = e.y >> 1; z > BASE_Z; z--, x >>= 1, y >>= 1) {
        const a = this.entries.get(`${z}/${x}/${y}`);
        if (a?.state === "ready") { a.used = this.frame; show.add(a); break; }
      }
    }
    for (const e of this.entries.values()) if (e.mesh) e.mesh.visible = show.has(e);

    // Cancel downloads for tiles the view has moved away from, so the tiles in view get the connections.
    for (const e of this.entries.values()) {
      if (e.state === "loading" && this.frame - e.used > STALE_FRAMES) {
        e.abort?.abort();
        this.entries.delete(e.key);
      }
    }
    // Load the tiles in view, nearest the camera first: those are the biggest on screen.
    const queue = want.filter((e) => e.state === "queued");
    queue.sort((a, b) => a.near - b.near);
    for (const e of queue) {
      if (this.loading >= MAX_LOADS) break;
      this.load(e);
    }
    // Keep going while tiles we want can still be started (the rest restart the loop when they arrive).
    if (queue.length > 0 && this.loading < MAX_LOADS) this.dirty = true;
    this.evict();
  }

  /** At most UPLOADS_PER_FRAME new tiles become textures per frame, so a burst of downloads doesn't cause a hitch. */
  private upload() {
    for (const { e, bitmap } of this.arrived.splice(0, UPLOADS_PER_FRAME)) {
      if (!this.entries.has(e.key)) { bitmap.close(); continue; }
      const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.anisotropy;
      tex.flipY = false; // already flipped by the loader
      tex.needsUpdate = true;
      // Blended in the opaque pass (custom blending, not `transparent`), so tiles keep their draw order under the buildings.
      const mat = withNight(new THREE.MeshBasicMaterial({ map: tex, color: this.tint, depthTest: false, blending: THREE.CustomBlending, opacity: 0 }));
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
      e.shownAt = performance.now();
      this.fading.add(e);
      this.dirty = true;
    }
  }

  /** Steps the fade-in of new tiles. A finished fade hides the blurrier tile under it on the next update. */
  private fade() {
    if (!this.fading.size) return;
    const now = performance.now();
    for (const e of this.fading) {
      const mat = e.mesh?.material as THREE.MeshBasicMaterial | undefined;
      const k = mat ? Math.min(1, (now - e.shownAt) / FADE_MS) : 1;
      if (mat) mat.opacity = k;
      if (k >= 1) {
        e.shownAt = 0;
        this.fading.delete(e);
        this.dirty = true;
      }
    }
  }

  private entry(z: number, x: number, y: number): Entry {
    const key = `${z}/${x}/${y}`;
    let e = this.entries.get(key);
    if (!e) {
      e = { key, z, x, y, tex: null, mesh: null, state: "queued", used: this.frame, near: 0, abort: null, shownAt: 0 };
      this.entries.set(key, e);
    }
    return e;
  }

  /** Downloads a tile and decodes it off the main thread. The download can be cancelled if the view moves on. */
  private load(e: Entry) {
    e.state = "loading";
    this.loading++;
    const ctl = new AbortController();
    e.abort = ctl;
    fetch(this.tileUrl(e.z, e.x, e.y), { signal: ctl.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`tile ${r.status}`);
        return r.blob();
      })
      .then((blob) => createImageBitmap(blob, { imageOrientation: "flipY" }))
      .then((bitmap) => {
        if (!this.entries.has(e.key) || ctl.signal.aborted) { bitmap.close(); return; }
        this.arrived.push({ e, bitmap });
      })
      .catch(() => {
        if (ctl.signal.aborted) return;
        e.state = "error";
        this.dirty = true;
      })
      .finally(() => {
        this.loading--;
        e.abort = null;
        this.dirty = true;
      });
  }

  private evict() {
    if (this.entries.size <= MAX_CACHED) return;
    const old = [...this.entries.values()].filter((e) => e.used < this.frame && e.state !== "loading").sort((a, b) => a.used - b.used);
    for (const e of old.slice(0, this.entries.size - MAX_CACHED)) {
      this.fading.delete(e);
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
