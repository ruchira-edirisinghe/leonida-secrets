import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { Pin, WorldData } from "../types";
import { PIN_H, toWorldX, toWorldZ } from "./coords";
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
/** How far past the outermost pins (map units, 1 = 32 m) the centre of the view may go. */
const PAN_MARGIN = 24;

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
  /** The area the centre of the view stays in, in world units, so you can't pan off into empty sea. */
  private bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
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
      this.labelEls.push({ el, pos: new THREE.Vector3(toWorldX(l.x), PIN_H + 3, toWorldZ(l.y)) });
    }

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

  /** Pans and zooms that would take the centre of the view off the map stop at its edge. */
  private keepInBounds() {
    const t = this.controls.target, b = this.bounds;
    if (b.minX === b.maxX) return;
    const x = THREE.MathUtils.clamp(t.x, b.minX, b.maxX);
    const z = THREE.MathUtils.clamp(t.z, b.minZ, b.maxZ);
    if (x === t.x && z === t.z) return;
    // Move the camera with the target so the view slides along the edge instead of turning.
    this.camera.position.x += x - t.x;
    this.camera.position.z += z - t.z;
    t.x = x;
    t.z = z;
    this.screenDirty = true;
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
      this.keepInBounds();
    }
    const dist = this.camera.position.distanceTo(this.controls.target);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = dist * 1.1;
    fog.far = dist * 3.2 + 400;
    this.layer.tick(t / 1000, dist);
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
      this.screen[i * 2 + 1] = ((1 - this.v.y) / 2) * h;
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
