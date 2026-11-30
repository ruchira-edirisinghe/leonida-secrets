import * as THREE from "three";
import type { Kind, Pin } from "../types";
import { PIN_Y, toWorldX, toWorldZ } from "./coords";

const COLS = 8;
const CELL = 64;

/** Draws every kind's emoji into one texture so all pins render in a single draw call. */
function makeAtlas(kinds: Kind[]): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = COLS * CELL;
  const g = c.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `${CELL * 0.62}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  kinds.forEach((k, i) => {
    const x = (i % COLS) * CELL + CELL / 2;
    const y = Math.floor(i / COLS) * CELL + CELL / 2 + CELL * 0.04;
    g.fillText(k.icon, x, y);
  });
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  return t;
}

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aIcon;
attribute float aState;
attribute float aSize;
uniform float uDpr;
uniform float uScale;
uniform float uViewH;
uniform float uLift;
varying vec3 vColor;
varying float vIcon;
varying float vState;
void main() {
  vColor = aColor; vIcon = aIcon; vState = aState;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float s = aSize * uScale;
  if (aState > 1.5) s = aSize * max(uScale, 0.9) * 1.45;
  if (aState < -0.5) { s = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
  gl_PointSize = s * uDpr;
  // Anchor the marker's tip, not its centre, on the spot: lift the sprite by half its height on screen.
  gl_Position.y += uLift * (s * uDpr / uViewH) * gl_Position.w;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec3 vColor;
varying float vIcon;
varying float vState;
void main() {
  // Badge in the upper part of the sprite, a small tip below it that touches the spot.
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  vec2 c = vec2(p.x, (p.y + 0.22) / 0.78);
  float r = length(c);
  float tip = step(0.62, p.y) * step(abs(p.x), (1.0 - p.y) * 0.9);
  if (r > 1.0 && tip < 0.5) discard;
  float edge = r > 1.0 ? 1.0 : 1.0 - smoothstep(0.9, 1.0, r);
  vec3 col = (r > 0.8 || tip > 0.5) ? vec3(1.0) : vColor;
  if (vState > 1.5 && (r > 0.78 || tip > 0.5)) col = vec3(1.0, 0.86, 0.32);
  vec2 local = (vec2(c.x, c.y) * 0.5 + 0.5 - 0.5) * 1.25 + 0.5;
  float cols = ${COLS}.0;
  vec2 cell = vec2(mod(vIcon, cols), floor(vIcon / cols));
  vec4 icon = texture2D(uAtlas, (cell + clamp(local, 0.0, 1.0)) / cols);
  float inside = step(0.0, local.x) * step(local.x, 1.0) * step(0.0, local.y) * step(local.y, 1.0) * step(r, 0.8);
  col = mix(col, icon.rgb, icon.a * inside);
  float a = edge;
  if (vState > 0.5 && vState < 1.5) { col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))), 0.75); a *= 0.42; }
  gl_FragColor = vec4(col, a);
}`;

const HALO_FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vColor;
varying float vState;
void main() {
  // The halo pulses around the badge, which sits in the upper part of the sprite.
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(vec2(p.x, p.y + 0.11));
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
    sizes[i] = secret ? 30 : 22;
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
    uAtlas: { value: makeAtlas(kinds) }, uDpr: { value: 1 }, uScale: { value: 1 }, uTime: { value: 0 },
    uViewH: { value: 800 }, uLift: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, transparent: true, depthTest: false, depthWrite: false });
  const points = new THREE.Points(geo, mat);
  points.renderOrder = 10;
  points.frustumCulled = false;

  // Pulsing halo, secrets only: a second point cloud sharing the same buffers.
  const haloSizes = new Float32Array(n).map((_, i) => (pins[i].kind === "secret" ? 64 : 0));
  const haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute("position", geo.getAttribute("position"));
  haloGeo.setAttribute("aColor", geo.getAttribute("aColor"));
  haloGeo.setAttribute("aIcon", geo.getAttribute("aIcon"));
  haloGeo.setAttribute("aState", stateAttr);
  haloGeo.setAttribute("aSize", new THREE.BufferAttribute(haloSizes, 1));
  // The halo is a bigger sprite, so it is lifted by the badge's half size, not its own.
  const haloUniforms = { ...uniforms, uLift: { value: 30 / 64 } };
  const haloMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: HALO_FRAG, uniforms: haloUniforms, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const halo = new THREE.Points(haloGeo, haloMat);
  halo.renderOrder = 9;
  halo.frustumCulled = false;

  return {
    points,
    halo,
    positions,
    state,
    setStates(fn) {
      for (let i = 0; i < n; i++) state[i] = fn(pins[i], i);
      stateAttr.needsUpdate = true;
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
    lift(i) {
      const s = state[i] > 1.5 ? sizes[i] * Math.max(uniforms.uScale.value, 0.9) * 1.45 : sizes[i] * uniforms.uScale.value;
      // The badge centre sits at 0.22 of the half-height above the sprite centre, which is half a size above the spot.
      return s * 0.5 + s * 0.5 * 0.22;
    },
  };
}
