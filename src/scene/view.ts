import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { Pin, WorldData } from "../types";
import { toWorldX, toWorldZ } from "./coords";
import { LabelLayer } from "./labels";
import type { PinLayer } from "./pins";
import { STATE } from "./pins";
import type { MapTime, World } from "./world";

export interface ViewEvents {
  onSelect(pin: Pin | null): void;
  onHover(pin: Pin | null, x: number, y: number): void;
  /** The camera moved (for the compass). */
  onCamera?(): void;
}

/** Highest render resolution: sharper than this costs a lot of GPU time for little visible gain. */
const MAX_DPR = 1.75;
/** The selected pin's pulse is redrawn at about 30 fps while nothing else moves. */
const PULSE_MS = 33;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const POLAR_3D = 0.98;
const POLAR_2D = 0.0001;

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
    this.controls.addEventListener("change", () => { this.controlsMoved = true; });
    // The user grabbed the map (drag, wheel or pinch) during a flight: stop the flight and hand over from here,
    // instead of queueing their input and jumping when the flight ends.
    this.controls.addEventListener("start", () => { this.tween = null; });

    this.labels = new LabelLayer(labelLayer, data.labels);
    // Labels are drawn on a canvas, which only uses a font once it has loaded: measure again when they're in.
    const fonts = ['700 26px "Leonida Title"', '700 15px "Barlow Condensed"', '600 12.5px "Barlow"', '500 11.5px "Barlow"'];
    Promise.allSettled(fonts.map((f) => document.fonts.load(f))).then(() => { this.labels.remeasure(); this.labelsDirty = true; });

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

  zoom(factor: number) {
    const c = this.controls;
    const dist = THREE.MathUtils.clamp(this.camera.position.distanceTo(c.target) * factor, c.minDistance, c.maxDistance);
    this.goTo(c.target.clone(), dist, true, 280);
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

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.origin = { x: r.left, y: r.top };
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.layer.setViewport(h);
    this.labels.resize(w, h, Math.min(window.devicePixelRatio, 2));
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
    } else if (this.controls.update()) {
      moved = true;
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
    const local = (e: PointerEvent) => ({ x: e.clientX - this.origin.x, y: e.clientY - this.origin.y });
    el.addEventListener("pointerdown", (e) => (this.down = local(e)));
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
