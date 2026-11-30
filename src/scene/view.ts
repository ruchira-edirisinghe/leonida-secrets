import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { Pin, WorldData } from "../types";
import { CX, CY, toWorldX, toWorldZ } from "./coords";
import { LabelLayer } from "./labels";
import type { PinLayer } from "./pins";
import { STATE } from "./pins";
import { tileUnits } from "./tiles";
import type { MapTime, World } from "./world";

export interface ViewEvents {
  onSelect(pin: Pin | null): void;
  onHover(pin: Pin | null, x: number, y: number): void;
  /** The camera moved (for the compass). */
  onCamera?(): void;
}

/**
 * How far past the most detailed map tiles you can zoom in (1 = a tile pixel per screen pixel). Further in, the tiles
 * only get blurrier: there's no sharper map to load.
 */
const MAX_OVERZOOM = 1.4;
/** Highest render resolution: sharper than this costs a lot of GPU time for little visible gain. */
const MAX_DPR = 1.75;
/** The selected pin's pulse is redrawn at about 30 fps while nothing else moves. */
const PULSE_MS = 33;

/** Wheel zoom: how much one pixel of wheel movement zooms (a mouse notch of 100 px is about 1.27x). */
const ZOOM_RATE = 0.0024;
/** How quickly a queued zoom glides in (per second; higher is snappier). */
const ZOOM_EASE = 14;
/** How long a flicked map keeps gliding (ms for the speed to drop to about a third). */
const GLIDE_MS = 240;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const POLAR_3D = 0.98;
const POLAR_2D = 0.0001;
/** How far past the outermost pins (map units, 1 = 32 m) the centre of the view may go. */
const PAN_MARGIN = 24;

export class MapView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  private labels: LabelLayer;
  private labelsDirty = true;
  private labelsFading = false;
  private labelsOn = true;
  /** Something changed that needs a new frame (the map only renders when something changed). */
  private needsRender = true;
  /**
   * The controls moved the camera outside the frame loop. Wheel zoom (and some touch gestures) apply the move inside
   * the input event, so the controls.update() in the next frame has nothing left to report.
   */
  private controlsMoved = false;
  /** Zoom still to glide in (natural log of the distance factor), about a fixed ground point under the cursor. */
  private zoomAnim: { at: THREE.Vector3; left: number } | null = null;
  /** The map still gliding after a flick (world units per ms). */
  private inertia: { x: number; z: number } | null = null;
  /** The drawn route: a dark outline line under a pink one, both a fixed width on screen. */
  private route: Line2[] = [];
  private ray = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private ndc = new THREE.Vector2();
  /** Screen boxes of panels over the map, cached until a panel or the window changes. */
  private covered: number[] | null = null;
  private lastPulse = 0;
  private tween: null | { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; t0: number; dur: number } = null;
  private mode: "3d" | "2d" = "3d";
  private down: { x: number; y: number } | null = null;
  private screen = new Float32Array(0);
  private screenDirty = true;
  private hoverIdx = -1;
  private v = new THREE.Vector3();
  /** The area the centre of the view stays in, in world units, so you can't pan off into empty sea. */
  private bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  private lastFrame = 0;
  private origin = { x: 0, y: 0 };
  get showLabels() { return this.labelsOn; }
  set showLabels(on: boolean) { this.labelsOn = on; this.labelsDirty = true; }

  /** Ask for a new frame, e.g. after pins were shown, hidden or selected. */
  invalidate() { this.needsRender = true; }

  constructor(
    private host: HTMLElement,
    labelLayer: HTMLElement,
    private world: World,
    private layer: PinLayer,
    private pins: Pin[],
    data: WorldData,
    private events: ViewEvents,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.prepend(this.renderer.domElement);
    layer.setDpr(this.renderer.getPixelRatio());
    world.ground.setAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 8000);
    this.scene.add(world.group, layer.halo, layer.points);
    // The sky and the haze are the sea colour of the tiles (read once the base tiles load), so the map has no edge.
    this.scene.background = world.sky;
    this.scene.fog = new THREE.Fog(world.sky, 600, 2000);
    (this.scene.fog as THREE.Fog).color = world.sky;

    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 1100;
    this.controls.maxPolarAngle = 1.25;
    this.controls.zoomToCursor = true;
    // Left drag and the mouse wheel are handled here (grab panning, gliding zoom); the controls keep rotate and touch.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.addEventListener("change", () => { this.controlsMoved = true; });
    // The user grabbed the map (drag, wheel or pinch) during a flight: stop the flight and hand over from here,
    // instead of queueing their input and jumping when the flight ends.
    this.controls.addEventListener("start", () => { this.tween = null; });

    this.labels = new LabelLayer(labelLayer, data.labels);
    // Labels are drawn on a canvas, which only uses a font once it has loaded: measure again when they're in.
    const fonts = ['700 26px "Leonida Title"', '700 15px "Barlow Condensed"', '600 12.5px "Barlow"', '500 11.5px "Barlow"'];
    Promise.allSettled(fonts.map((f) => document.fonts.load(f))).then(() => { this.labels.remeasure(); this.labelsDirty = true; });

    // Keep the view over Leonida: the box around every pin, plus a margin.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pins) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    if (pins.length) {
      this.bounds = { minX: toWorldX(x0 - PAN_MARGIN), maxX: toWorldX(x1 + PAN_MARGIN), minZ: toWorldZ(y0 - PAN_MARGIN), maxZ: toWorldZ(y1 + PAN_MARGIN) };
    }
    this.home(false);
    this.bindPointer();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }


  /** Compiles every shader before the map is shown, so the first frames don't stutter. */
  warmUp(): Promise<unknown> {
    this.camera.updateMatrixWorld();
    return this.renderer.compileAsync(this.scene, this.camera);
  }

  /** Opening shot: the camera starts high and turned, then glides down onto Leonida. `setup` only places it. */
  intro(setup = false) {
    const c = this.controls;
    const target = new THREE.Vector3(0, 0, 10);
    this.camera.position.setFromSphericalCoords(1050, 0.35, -0.55).add(target);
    c.target.copy(target);
    this.camera.lookAt(target);
    c.update();
    this.needsRender = this.labelsDirty = true;
    if (setup) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return this.home(false);
    const polar = this.mode === "2d" ? POLAR_2D : POLAR_3D;
    const cam = new THREE.Vector3().setFromSphericalCoords(620, polar, 0).add(target);
    this.tween = { from: [this.camera.position.clone(), c.target.clone()], to: [cam, target], t0: performance.now(), dur: 2400 };
  }

  /** Overview of the whole state. */
  home(animate = true) {
    const target = new THREE.Vector3(0, 0, 10);
    const dist = 620;
    this.goTo(target, dist, animate);
  }

  /** Day or night map; it fades between the two. */
  setTime(t: MapTime) {
    this.world.setTime(t);
  }

  /** 3D: tilted, with buildings. 2D: a flat, north-up map like a paper map, without buildings. */
  setMode(m: "3d" | "2d") {
    this.mode = m;
    const c = this.controls;
    c.enableRotate = m === "3d";
    const dist = this.camera.position.distanceTo(c.target);
    c.minPolarAngle = 0;
    c.maxPolarAngle = m === "3d" ? 1.25 : POLAR_2D;
    if (this.world.buildings) this.world.buildings.visible = m === "3d";
    this.needsRender = true;
    this.goTo(c.target.clone(), dist, true, 900, m === "2d" ? 0 : undefined);
  }

  flyToPin(p: Pin, dist = 70) {
    this.goTo(new THREE.Vector3(toWorldX(p.x), 0, toWorldZ(p.y)), dist, true);
  }

  /** The map point in the middle of the view (map units). */
  centre() {
    const t = this.controls.target;
    return { x: t.x + CX, y: t.z + CY };
  }

  /** Draws a route through these places in order, with numbered stops; null clears it. `path`: the line to draw
   * (map points, e.g. along the roads); without it the stops are joined by straight lines. */
  setRoute(stops: Pin[] | null, path?: { x: number; y: number }[]) {
    for (const line of this.route) {
      this.scene.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
    this.route = [];
    this.labels.setStops(stops ?? []);
    if (stops && stops.length > 1) {
      const pos: number[] = [];
      for (const p of path ?? stops) pos.push(toWorldX(p.x), 0.02, toWorldZ(p.y));
      const w = this.host.clientWidth, h = this.host.clientHeight;
      for (const [width, colour, opacity, order] of [[7, 0x1b1030, 0.75, 4], [3.5, 0xff4fa0, 1, 5]] as const) {
        const geo = new LineGeometry();
        geo.setPositions(pos);
        const mat = new LineMaterial({ color: colour, linewidth: width, worldUnits: false, transparent: true, opacity, depthTest: false, depthWrite: false });
        mat.resolution.set(w, h);
        const line = new Line2(geo, mat);
        line.renderOrder = order;
        line.frustumCulled = false;
        this.scene.add(line);
        this.route.push(line);
      }
    }
    this.needsRender = this.labelsDirty = true;
  }

  /** Flies to show all these places, in the part of the screen the panel doesn't cover. */
  fit(places: Pin[]) {
    if (!places.length) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of places) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const W = this.host.clientWidth, H = this.host.clientHeight;
    // Width covered by a side panel on the left of the map (tall boxes only: not the small credit line, not a bottom sheet).
    const boxes = this.coveredBoxes();
    let cover = 0;
    for (let i = 0; i < boxes.length; i += 4) {
      if (boxes[i] < 40 && boxes[i + 2] < W * 0.6 && boxes[i + 3] - boxes[i + 1] > H * 0.5) cover = Math.max(cover, boxes[i + 2]);
    }
    const tanH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const spanX = x1 - x0 + 24, spanY = y1 - y0 + 24;
    const c = this.controls;
    const dist = THREE.MathUtils.clamp(Math.max(spanY / (2 * tanH), (spanX * H) / (2 * tanH * Math.max(200, W - cover))) * 1.2, 60, c.maxDistance);
    // Shift the target left so the places sit in the middle of the uncovered part.
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    const shift = (cover / 2) * ((2 * tanH * dist) / H);
    const target = new THREE.Vector3(toWorldX((x0 + x1) / 2), 0, toWorldZ((y0 + y1) / 2)).addScaledVector(right, -shift);
    this.goTo(target, dist, true, 1100);
  }

  /** Zoom buttons: glide in or out around the middle of the view. */
  zoom(factor: number) {
    this.queueZoom(this.controls.target.clone(), Math.log(factor));
  }

  private distance() {
    return this.camera.position.distanceTo(this.controls.target);
  }

  /** The point on the ground under a screen position (false when that's sky or too far towards the horizon). */
  private groundAt(x: number, y: number, out: THREE.Vector3): boolean {
    this.ndc.set((x / this.host.clientWidth) * 2 - 1, 1 - (y / this.host.clientHeight) * 2);
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(this.ndc, this.camera);
    if (!this.ray.ray.intersectPlane(this.ground, out)) return false;
    return out.distanceTo(this.controls.target) < this.distance() * 8;
  }

  /** Adds zoom to glide in about a ground point. Wheel notches add up, within the zoom limits. */
  private queueZoom(at: THREE.Vector3, amount: number) {
    this.tween = null;
    this.inertia = null;
    const c = this.controls, d = this.distance();
    const left = THREE.MathUtils.clamp((this.zoomAnim?.left ?? 0) + amount, Math.log(c.minDistance / d), Math.log(c.maxDistance / d));
    this.zoomAnim = { at, left };
  }

  /** Moves the camera and the point it looks at together, across the ground. */
  private shift(dx: number, dz: number) {
    this.camera.position.x += dx;
    this.camera.position.z += dz;
    this.controls.target.x += dx;
    this.controls.target.z += dz;
  }

  /** One frame of gliding zoom and of a flick's momentum. True when the camera moved. */
  private glide(dt: number): boolean {
    let moved = false;
    const z = this.zoomAnim;
    if (z) {
      let step = z.left * (1 - Math.exp(-dt * ZOOM_EASE));
      if (Math.abs(z.left - step) < 0.002) { step = z.left; this.zoomAnim = null; } else z.left -= step;
      // Scaling camera and target about the ground point keeps that point fixed on screen (zoom to the cursor).
      const c = this.controls, d = this.distance();
      const s = THREE.MathUtils.clamp(d * Math.exp(step), c.minDistance, c.maxDistance) / d;
      this.camera.position.sub(z.at).multiplyScalar(s).add(z.at);
      c.target.sub(z.at).multiplyScalar(s).add(z.at);
      moved = true;
    }
    const v = this.inertia;
    if (v) {
      const ms = dt * 1000;
      this.shift(v.x * ms, v.z * ms);
      const decay = Math.exp(-ms / GLIDE_MS);
      v.x *= decay;
      v.z *= decay;
      if (Math.hypot(v.x, v.z) * 16 < this.distance() * 2e-4) this.inertia = null;
      moved = true;
    }
    return moved;
  }

  resetNorth() {
    const c = this.controls;
    this.goTo(c.target.clone(), this.camera.position.distanceTo(c.target), true, 500, 0);
  }

  /** Current compass heading in radians (0 = north up). */
  heading() {
    return this.controls.getAzimuthalAngle();
  }

  /** Camera tilt in radians (0 = looking straight down). */
  pitch() {
    return this.controls.getPolarAngle();
  }

  /** Turns the map around the point in the middle of the screen (used when dragging the compass). */
  rotateBy(rad: number) {
    if (this.tween) return;
    const c = this.controls;
    const off = this.camera.position.clone().sub(c.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), rad);
    this.camera.position.copy(c.target).add(off);
    this.camera.lookAt(c.target);
    c.update();
    this.screenDirty = this.labelsDirty = this.needsRender = true;
    this.events.onCamera?.();
  }

  private goTo(target: THREE.Vector3, dist: number, animate: boolean, dur = 900, azimuth?: number) {
    const cur = this.controls.getPolarAngle();
    const polar = this.mode === "2d" ? POLAR_2D : cur < 0.05 ? POLAR_3D : Math.min(cur, 1.1);
    const az = azimuth ?? this.controls.getAzimuthalAngle();
    const cam = new THREE.Vector3().setFromSphericalCoords(dist, polar, az).add(target);
    if (!animate) {
      this.controls.target.copy(target);
      this.camera.position.copy(cam);
      this.controls.update();
      this.screenDirty = this.labelsDirty = this.needsRender = true;
      return;
    }
    this.tween = { from: [this.camera.position.clone(), this.controls.target.clone()], to: [cam, target], t0: performance.now(), dur };
  }

  /** Pans and zooms that would take the centre of the view off the map stop at its edge. */
  private keepInBounds(): boolean {
    const t = this.controls.target, b = this.bounds;
    if (b.minX === b.maxX) return false;
    const x = THREE.MathUtils.clamp(t.x, b.minX, b.maxX);
    const z = THREE.MathUtils.clamp(t.z, b.minZ, b.maxZ);
    if (x === t.x && z === t.z) return false;
    this.inertia = null; // a flick that reaches the edge stops there
    // Move the camera with the target so the view slides along the edge instead of turning.
    this.camera.position.x += x - t.x;
    this.camera.position.z += z - t.z;
    t.x = x;
    t.z = z;
    return true;
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.origin = { x: r.left, y: r.top };
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Closest zoom: where a tile of the most detailed level is drawn at MAX_OVERZOOM screen pixels per tile pixel.
    const pxPerUnitAt1 = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    this.controls.minDistance = Math.max(6, (tileUnits(this.world.ground.maxZoom) * pxPerUnitAt1) / (256 * MAX_OVERZOOM));
    this.layer.setViewport(h);
    this.labels.resize(w, h, Math.min(window.devicePixelRatio, 2));
    for (const line of this.route) line.material.resolution.set(w, h);
    this.covered = null;
    this.screenDirty = this.labelsDirty = this.needsRender = true;
  }

  /**
   * One animation frame. The map is only drawn when something changed: the camera moved (or is still easing), tiles
   * arrived, day/night is fading, pins changed, or the selected pin's pulse is due. When nothing changes, the frame
   * costs almost nothing, so an idle map leaves the CPU, GPU and battery alone.
   */
  private frame(t: number) {
    const dt = this.lastFrame ? Math.min(0.1, (t - this.lastFrame) / 1000) : 0;
    this.lastFrame = t;
    let render = this.needsRender;
    this.needsRender = false;
    let moved = false;
    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur);
      const e = ease(k);
      this.camera.position.lerpVectors(this.tween.from[0], this.tween.to[0], e);
      this.controls.target.lerpVectors(this.tween.from[1], this.tween.to[1], e);
      this.camera.lookAt(this.controls.target);
      if (k >= 1) this.tween = null;
      moved = true;
    } else {
      if (this.glide(dt)) moved = true;
      if (this.controls.update()) moved = true;
      if (this.keepInBounds()) moved = true;
    }
    if (this.controlsMoved) {
      this.controlsMoved = false;
      moved = true;
    }
    if (moved) render = this.screenDirty = this.labelsDirty = true;
    if (this.world.update(dt)) render = true;
    if (this.layer.takeChanges()) render = true;
    if (this.world.ground.wantsUpdate()) render = true;
    if (this.layer.pulsing && t - this.lastPulse >= PULSE_MS) render = true;

    if (render) {
      this.lastPulse = t;
      const dist = this.camera.position.distanceTo(this.controls.target);
      const fog = this.scene.fog as THREE.Fog;
      fog.near = dist * 1.1;
      fog.far = dist * 3.2 + 400;
      this.layer.tick(t / 1000, dist);
      this.camera.updateMatrixWorld();
      this.world.ground.update(this.camera, this.host.clientHeight * this.renderer.getPixelRatio());
      this.renderer.render(this.scene, this.camera);
    }
    if (moved) this.events.onCamera?.();
    if (this.labelsDirty) {
      this.labelsDirty = false;
      this.labels.layout(this.camera, this.labelsOn, this.coveredBoxes());
      this.labelsFading = true;
    }
    if (this.labelsFading) this.labelsFading = this.labels.draw(dt);
  }

  /** Screen boxes of the panels floating over the map (marked data-covers-map), so labels go around them. */
  private coveredBoxes(): number[] {
    if (this.covered) return this.covered;
    const host = this.host.getBoundingClientRect();
    const out: number[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("[data-covers-map]")) {
      if (el.hidden || el.closest("[hidden]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) out.push(r.left - host.left, r.top - host.top, r.right - host.left, r.bottom - host.top);
    }
    return (this.covered = out);
  }

  /** Lay the labels out again, e.g. after a panel opens, closes or moves. */
  refreshLabels() {
    this.covered = null;
    this.labelsDirty = true;
  }

  /** Screen positions of all pins, recomputed only when the camera moves. Used for picking. */
  private projectPins() {
    const n = this.pins.length;
    if (this.screen.length !== n * 2) this.screen = new Float32Array(n * 2);
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const P = this.layer.positions;
    for (let i = 0; i < n; i++) {
      this.v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).project(this.camera);
      if (this.v.z > 1) { this.screen[i * 2] = -1e6; continue; }
      this.screen[i * 2] = ((this.v.x + 1) / 2) * w;
      // Pick on the badge, which is drawn above the spot.
      this.screen[i * 2 + 1] = ((1 - this.v.y) / 2) * h - this.layer.lift(i);
    }
    this.screenDirty = false;
  }

  private pick(x: number, y: number): number {
    const S = this.layer.state;
    let best = -1, bestD = 16 * 16;
    for (let i = 0; i < this.pins.length; i++) {
      if (S[i] === STATE.hidden) continue;
      const dx = this.screen[i * 2] - x, dy = this.screen[i * 2 + 1] - y;
      let d = dx * dx + dy * dy;
      if (this.pins[i].kind === "secret") d *= 0.6; // secrets win close calls
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  private bindPointer() {
    const el = this.renderer.domElement;
    // The canvas fills the stage, so its position only changes on resize: no layout reads per pointer event.
    const local = (e: MouseEvent) => ({ x: e.clientX - this.origin.x, y: e.clientY - this.origin.y });

    // Mouse wheel: zoom glides towards the point under the cursor. Caught before the controls see it.
    this.host.addEventListener("wheel", (e) => {
      if (e.target !== el) return;
      e.preventDefault();
      e.stopPropagation();
      let d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 600 : 1);
      if (e.ctrlKey) d *= 3; // a trackpad pinch sends small steps
      const p = local(e);
      const at = new THREE.Vector3();
      if (!this.groundAt(p.x, p.y, at)) at.copy(this.controls.target);
      this.queueZoom(at, THREE.MathUtils.clamp(d, -300, 300) * ZOOM_RATE);
    }, { capture: true, passive: false });

    // Grab panning: the ground point under the cursor stays under it, and a flick keeps the map gliding.
    const grab = { on: false, id: 0, at: new THREE.Vector3(), now: new THREE.Vector3(), trail: [] as { t: number; x: number; z: number }[] };
    el.addEventListener("pointerdown", (e) => {
      this.down = local(e);
      if (e.pointerType === "touch" || e.button !== 0) return;
      this.tween = null;
      this.inertia = null;
      this.zoomAnim = null;
      if (!this.groundAt(this.down.x, this.down.y, grab.at)) return;
      grab.on = true;
      grab.id = e.pointerId;
      grab.trail.length = 0;
      el.setPointerCapture(e.pointerId);
      el.style.cursor = "grabbing";
    });
    el.addEventListener("pointermove", (e) => {
      if (!grab.on || e.pointerId !== grab.id) return;
      const p = local(e);
      if (!this.groundAt(p.x, p.y, grab.now)) return;
      const dx = grab.at.x - grab.now.x, dz = grab.at.z - grab.now.z;
      this.shift(dx, dz);
      this.controlsMoved = true;
      grab.trail.push({ t: e.timeStamp, x: dx, z: dz });
      if (grab.trail.length > 12) grab.trail.shift();
    });
    const release = (e: PointerEvent) => {
      if (!grab.on || e.pointerId !== grab.id) return;
      grab.on = false;
      el.style.cursor = this.hoverIdx >= 0 ? "pointer" : "";
      // Speed over the last moments of the drag; a drag that stopped before release doesn't glide.
      const now = e.timeStamp, recent = grab.trail.filter((s) => now - s.t < 100);
      if (e.type !== "pointerup" || recent.length < 3 || now - recent[recent.length - 1].t > 50) return;
      const span = recent[recent.length - 1].t - recent[0].t;
      if (span <= 0) return;
      let x = 0, z = 0;
      for (let i = 1; i < recent.length; i++) { x += recent[i].x; z += recent[i].z; }
      const max = this.distance() * 0.004, speed = Math.hypot(x, z) / span;
      const k = speed > max ? max / speed : 1;
      this.inertia = { x: (x / span) * k, z: (z / span) * k };
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
    // Hover is checked at most once per frame, and not while dragging the map.
    let hoverAt: { x: number; y: number } | null = null;
    const hover = () => {
      const at = hoverAt;
      hoverAt = null;
      if (!at) return;
      if (this.screenDirty) this.projectPins();
      const i = this.pick(at.x, at.y);
      if (i !== this.hoverIdx) {
        this.hoverIdx = i;
        el.style.cursor = i >= 0 ? "pointer" : "";
      }
      this.events.onHover(i >= 0 ? this.pins[i] : null, at.x, at.y);
    };
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      if (e.buttons) {
        if (this.hoverIdx >= 0) { this.hoverIdx = -1; el.style.cursor = ""; this.events.onHover(null, 0, 0); }
        return;
      }
      if (!hoverAt) requestAnimationFrame(hover);
      hoverAt = local(e);
    });
    el.addEventListener("pointerleave", () => this.events.onHover(null, 0, 0));
    el.addEventListener("pointerup", (e) => {
      const p = local(e);
      if (!this.down || Math.hypot(p.x - this.down.x, p.y - this.down.y) > 6) return;
      if (this.screenDirty) this.projectPins();
      const i = this.pick(p.x, p.y);
      this.events.onSelect(i >= 0 ? this.pins[i] : null);
    });
  }
}
