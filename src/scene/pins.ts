import * as THREE from "three";
import type { Kind, Pin } from "../types";
import { PIN_Y, toWorldX, toWorldZ } from "./coords";
import { makeMarkerAtlas, MARKER_FRAG } from "./markers";

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aIcon;
attribute float aState;
attribute float aSize;
uniform float uDpr;
uniform float uScale;
uniform float uViewH;
uniform float uLift;
/** 1 for the halo layer: only the selected pin gets one. */
uniform float uOnlySelected;
varying vec3 vColor;
varying float vIcon;
varying float vState;
void main() {
  vColor = aColor; vIcon = aIcon; vState = aState;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float s = aSize * uScale;
  if (aState > 1.5) s = aSize * max(uScale, 0.9) * 1.45;
  if (aState < -0.5 || (uOnlySelected > 0.5 && aState < 1.5)) { s = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
  gl_PointSize = s * uDpr;
  // Anchor the marker's tip, not its centre, on the spot: lift the sprite by half its height on screen.
  gl_Position.y += uLift * (s * uDpr / uViewH) * gl_Position.w;
}`;

const HALO_FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vColor;
varying float vState;
void main() {
  // The halo pulses out from the marker, which is centred on the spot.
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float t = fract(uTime * 0.6);
  float ring = smoothstep(0.08, 0.0, abs(r - mix(0.35, 1.0, t))) * (1.0 - t);
  if (ring < 0.01) discard;
  gl_FragColor = vec4(vColor, ring * 0.8);
}`;

export const STATE = { hidden: -1, normal: 0, found: 1, selected: 2 } as const;

export interface PinLayer {
  points: THREE.Points;
  halo: THREE.Points;
  /** World positions, 3 floats per pin, in data order. */
  positions: Float32Array;
  state: Float32Array;
  setStates(fn: (p: Pin, i: number) => number): void;
  /** True once after setStates changed something, so the view knows to draw a frame. */
  takeChanges(): boolean;
  /** A pin is selected, so its pulse animates. */
  readonly pulsing: boolean;
  tick(t: number, cameraDistance: number): void;
  setDpr(d: number): void;
  setViewport(heightPx: number): void;
  /** How far above its spot pin i's badge centre is drawn, in CSS pixels. */
  lift(i: number): number;
}

export function buildPins(pins: Pin[], kinds: Kind[]): PinLayer {
  const kindIndex = new Map(kinds.map((k, i) => [k.key, i]));
  const n = pins.length;
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const icons = new Float32Array(n);
  const sizes = new Float32Array(n);
  const state = new Float32Array(n);
  const tmp = new THREE.Color();
  pins.forEach((p, i) => {
    const secret = p.kind === "secret";
    positions[i * 3] = toWorldX(p.x);
    positions[i * 3 + 1] = PIN_Y;
    positions[i * 3 + 2] = toWorldZ(p.y);
    const k = kinds[kindIndex.get(p.kind) ?? 0];
    tmp.set(k.colour).convertSRGBToLinear();
    colors.set([tmp.r, tmp.g, tmp.b], i * 3);
    icons[i] = kindIndex.get(p.kind) ?? 0;
    sizes[i] = secret ? 38 : 30;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aIcon", new THREE.BufferAttribute(icons, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  const stateAttr = new THREE.BufferAttribute(state, 1);
  stateAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aState", stateAttr);

  const uniforms = {
    uAtlas: { value: makeMarkerAtlas(kinds) }, uDpr: { value: 1 }, uScale: { value: 1 }, uTime: { value: 0 },
    uViewH: { value: 800 }, uLift: { value: 0 }, uOnlySelected: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: MARKER_FRAG, uniforms, transparent: true, depthTest: false, depthWrite: false });
  const points = new THREE.Points(geo, mat);
  points.renderOrder = 10;
  points.frustumCulled = false;

  // Pulsing halo around the selected pin only (secrets already glow in their icon), so an idle map needs no redraws.
  // A second point cloud sharing the same buffers.
  const haloSizes = new Float32Array(n).fill(84);
  const haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute("position", geo.getAttribute("position"));
  haloGeo.setAttribute("aColor", geo.getAttribute("aColor"));
  haloGeo.setAttribute("aIcon", geo.getAttribute("aIcon"));
  haloGeo.setAttribute("aState", stateAttr);
  haloGeo.setAttribute("aSize", new THREE.BufferAttribute(haloSizes, 1));
  // Markers are centred on their spot, so the halo is too.
  const haloUniforms = { ...uniforms, uLift: { value: 0 }, uOnlySelected: { value: 1 } };
  const haloMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: HALO_FRAG, uniforms: haloUniforms, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const halo = new THREE.Points(haloGeo, haloMat);
  halo.renderOrder = 9;
  halo.frustumCulled = false;

  let changed = true;
  let selected = false;
  return {
    points,
    halo,
    positions,
    state,
    get pulsing() { return selected; },
    setStates(fn) {
      selected = false;
      for (let i = 0; i < n; i++) {
        const s = fn(pins[i], i);
        if (s !== state[i]) { state[i] = s; changed = true; }
        if (s === STATE.selected) selected = true;
      }
      if (changed) stateAttr.needsUpdate = true;
    },
    takeChanges() {
      const c = changed;
      changed = false;
      return c;
    },
    tick(t, dist) {
      uniforms.uTime.value = t;
      uniforms.uScale.value = Math.min(1, Math.max(0.5, 340 / dist));
    },
    setDpr(d) {
      uniforms.uDpr.value = d;
    },
    setViewport(h) {
      uniforms.uViewH.value = h * uniforms.uDpr.value;
    },
    lift() {
      // Markers are drawn centred on their spot.
      return 0;
    },
  };
}
