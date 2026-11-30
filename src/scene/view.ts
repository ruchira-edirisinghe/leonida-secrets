import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { Pin, WorldData } from "../types";
import { toWorldX, toWorldZ } from "./coords";
import type { PinLayer } from "./pins";
import { STATE } from "./pins";
import type { ThemeName, World } from "./world";

export interface ViewEvents {
  onSelect(pin: Pin | null): void;
  onHover(pin: Pin | null, x: number, y: number): void;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const POLAR_3D = 0.98;
const POLAR_2D = 0.0001;

export class MapView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  private labelEls: { el: HTMLElement; pos: THREE.Vector3 }[] = [];
  private tween: null | { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; t0: number; dur: number } = null;
  private mode: "3d" | "2d" = "3d";
  private down: { x: number; y: number } | null = null;
  private screen = new Float32Array(0);
  private screenDirty = true;
  private hoverIdx = -1;
  private v = new THREE.Vector3();
  showLabels = true;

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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.prepend(this.renderer.domElement);
    layer.setDpr(this.renderer.getPixelRatio());
    world.ground.setAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 8000);
    this.scene.add(world.group, layer.halo, layer.points);
    this.scene.fog = new THREE.Fog(0x000000, 600, 2000);

    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 1100;
    this.controls.maxPolarAngle = 1.25;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", () => (this.screenDirty = true));

    for (const l of data.labels) {
      const el = document.createElement("div");
      el.className = "map-label";
      el.textContent = l.name;
      labelLayer.append(el);
      this.labelEls.push({ el, pos: new THREE.Vector3(toWorldX(l.x), 0, toWorldZ(l.y)) });
    }

    this.home(false);
    this.bindPointer();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  setTheme(t: ThemeName) {
    this.world.setTheme(t);
    const sky = this.world.palette().sky;
    this.scene.background = new THREE.Color(sky);
    (this.scene.fog as THREE.Fog).color.set(sky);
  }

  /** Overview of the whole state. */
  home(animate = true) {
    const target = new THREE.Vector3(0, 0, 10);
    const dist = 620;
    this.goTo(target, dist, animate);
  }

  setMode(m: "3d" | "2d") {
    this.mode = m;
    const c = this.controls;
    c.enableRotate = m === "3d";
    const dist = this.camera.position.distanceTo(c.target);
    c.minPolarAngle = 0;
    c.maxPolarAngle = m === "3d" ? 1.25 : POLAR_2D;
    this.goTo(c.target.clone(), dist, true);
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
    this.screenDirty = true;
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
      return;
    }
    this.tween = { from: [this.camera.position.clone(), this.controls.target.clone()], to: [cam, target], t0: performance.now(), dur };
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.layer.setViewport(h);
    this.screenDirty = true;
  }

  private frame(t: number) {
    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur);
      const e = ease(k);
      this.camera.position.lerpVectors(this.tween.from[0], this.tween.to[0], e);
      this.controls.target.lerpVectors(this.tween.from[1], this.tween.to[1], e);
      this.camera.lookAt(this.controls.target);
      if (k >= 1) this.tween = null;
      this.screenDirty = true;
    } else {
      this.controls.update();
    }
    const dist = this.camera.position.distanceTo(this.controls.target);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = dist * 1.1;
    fog.far = dist * 3.2 + 400;
    this.layer.tick(t / 1000, dist);
    this.camera.updateMatrixWorld();
    this.world.ground.update(this.camera, this.host.clientHeight * this.renderer.getPixelRatio());
    this.renderer.render(this.scene, this.camera);
    this.placeLabels(dist);
    if (this.screenDirty) this.projectPins();
  }

  private placeLabels(dist: number) {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const show = this.showLabels && dist > 90;
    for (const { el, pos } of this.labelEls) {
      this.v.copy(pos).project(this.camera);
      const visible = show && this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
      el.style.opacity = visible ? "1" : "0";
      if (visible) el.style.transform = `translate(${((this.v.x + 1) / 2) * w}px, ${((1 - this.v.y) / 2) * h}px) translate(-50%, -50%)`;
    }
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
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    el.addEventListener("pointerdown", (e) => (this.down = local(e)));
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      if (this.screenDirty) this.projectPins();
      const { x, y } = local(e);
      const i = this.pick(x, y);
      if (i !== this.hoverIdx) {
        this.hoverIdx = i;
        el.style.cursor = i >= 0 ? "pointer" : "";
      }
      this.events.onHover(i >= 0 ? this.pins[i] : null, x, y);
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
