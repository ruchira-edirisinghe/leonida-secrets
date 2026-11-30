import * as THREE from "three";
import type { Kind } from "../types";
import { ICON_PATHS } from "./icon-paths";

/** Atlas grid: 8 × 8 cells, one marker per category. */
export const MARKER_COLS = 8;
const CELL = 128;

/** Dark outline around every icon so it reads on land, sea and city alike. */
const OUTLINE = "#14091f";

/** Icons copied locally from gta6map.city (`npm run fetch-icons`), if present: per category, a 24 × 24 SVG path. */
export interface IconSet {
  kinds: Record<string, { icon: string; colour: string; path: string }>;
}
let iconSet: IconSet | null = null;
/** Call before building the atlas. Categories in the set get its icon and colour; the rest keep their own. */
export function useIconSet(set: IconSet | null) {
  iconSet = set;
}

/** True when the map draws a local icon set instead of its own icons (named in the credits). */
export const hasIconSet = () => iconSet !== null;

/** A filled blip: the icon shape in the category colour, a dark outline and soft shadow, a light sheen on the top left. */
function drawBlip(g: CanvasRenderingContext2D, path: string, colour: string, secret: boolean, cx: number, top: number) {
  const box = secret ? 36 : 30; // design size of the sprite in CSS pixels
  const px = CELL / box; // canvas pixels per CSS pixel
  const icon = (secret ? 23 : 22) * px;
  const s = icon / 24;
  const shape = new Path2D(path);
  g.save();
  g.translate(cx - icon / 2, top + (CELL - icon) / 2);
  g.scale(s, s);
  g.lineJoin = "round";
  g.lineCap = "round";
  const line = (w: number) => (w * px) / s;
  if (secret) {
    g.save();
    g.shadowColor = "rgba(255, 79, 168, 0.95)";
    g.shadowBlur = 6 * px;
    g.strokeStyle = "#ff4fa8";
    g.lineWidth = line(6.6);
    g.stroke(shape);
    g.shadowBlur = 0;
    g.strokeStyle = "rgba(255, 214, 236, 0.9)";
    g.lineWidth = line(5);
    g.stroke(shape);
    g.restore();
  }
  g.save();
  g.shadowColor = "rgba(5, 8, 20, 0.55)";
  g.shadowBlur = 2.6 * px;
  g.shadowOffsetY = 1.3 * px;
  g.strokeStyle = "#0b0d18";
  g.lineWidth = line(3.8);
  g.stroke(shape);
  g.restore();
  g.strokeStyle = "#0b0d18";
  g.lineWidth = line(3.8);
  g.stroke(shape);
  g.fillStyle = colour;
  g.fill(shape, "evenodd");
  g.save();
  g.clip(shape, "evenodd");
  g.fillStyle = "rgba(255, 255, 255, 0.3)";
  g.beginPath(); g.moveTo(-2, -2); g.lineTo(27, -2); g.lineTo(-2, 13); g.closePath(); g.fill();
  g.fillStyle = "rgba(10, 12, 24, 0.16)";
  g.beginPath(); g.moveTo(27, 9); g.lineTo(27, 27); g.lineTo(7, 27); g.closePath(); g.fill();
  g.restore();
  g.restore();
}

/**
 * Draws one marker the way game maps draw blips: the category's icon on its own, in the category colour, with a thick
 * dark outline and no box around it. It's centred on the spot. Secrets also glow in their colour.
 */
function drawMarker(g: CanvasRenderingContext2D, k: Kind, cx: number, top: number) {
  const secret = k.key === "secret";
  const blip = iconSet?.kinds[k.key];
  if (blip) return drawBlip(g, blip.path, blip.colour, secret, cx, top);
  const paths = (ICON_PATHS[k.key] ?? ICON_PATHS.other).map((d) => new Path2D(d));
  const scale = (CELL * 0.78) / 24;
  g.save();
  g.translate(cx - 12 * scale, top + CELL / 2 - 12 * scale);
  g.scale(scale, scale);
  g.lineCap = "round";
  g.lineJoin = "round";
  if (secret) {
    g.shadowColor = k.colour;
    g.shadowBlur = 22;
  }
  g.lineWidth = 5.4;
  g.strokeStyle = OUTLINE;
  for (const p of paths) g.stroke(p);
  g.shadowBlur = 0;
  g.lineWidth = 2.7;
  g.strokeStyle = k.colour;
  for (const p of paths) g.stroke(p);
  // A thin light core keeps dark category colours readable against the outline.
  g.lineWidth = 0.8;
  g.strokeStyle = "#ffffff59";
  for (const p of paths) g.stroke(p);
  g.restore();
}

/** One texture holding every category's marker, so all pins render in a single draw call. */
export function makeMarkerAtlas(kinds: Kind[]): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = MARKER_COLS * CELL;
  const g = c.getContext("2d")!;
  kinds.forEach((k, i) => drawMarker(g, k, (i % MARKER_COLS) * CELL + CELL / 2, Math.floor(i / MARKER_COLS) * CELL));
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** A marker as a small image for the HTML panels (lists, search results, detail header). */
export function markerDataUrl(k: Kind, px = 64): string {
  const c = document.createElement("canvas");
  c.width = c.height = CELL;
  drawMarker(c.getContext("2d")!, k, CELL / 2, 0);
  if (px === CELL) return c.toDataURL();
  const s = document.createElement("canvas");
  s.width = s.height = px;
  s.getContext("2d")!.drawImage(c, 0, 0, px, px);
  return s.toDataURL();
}

/** Fragment shader for the pin sprites: samples the marker atlas; found pins fade, the selected one gets a gold rim. */
export const MARKER_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec3 vColor;
varying float vIcon;
varying float vState;
vec4 cellTex(vec2 uv) {
  float cols = ${MARKER_COLS}.0;
  vec2 cell = vec2(mod(vIcon, cols), floor(vIcon / cols));
  return texture2D(uAtlas, (cell + clamp(uv, 0.002, 0.998)) / cols);
}
void main() {
  vec2 uv = gl_PointCoord;
  vec4 c = cellTex(uv);
  if (vState > 1.5) {
    // Gold rim around the selected marker: wherever this pixel is clear but a neighbour isn't.
    float o = 0.035;
    float near = max(max(cellTex(uv + vec2(o, 0.0)).a, cellTex(uv - vec2(o, 0.0)).a), max(cellTex(uv + vec2(0.0, o)).a, cellTex(uv - vec2(0.0, o)).a));
    vec3 gold = vec3(1.0, 0.82, 0.25);
    c = vec4(mix(gold, c.rgb, c.a), max(c.a, near));
  }
  if (c.a < 0.04) discard;
  if (vState > 0.5 && vState < 1.5) { c.rgb = mix(c.rgb, vec3(dot(c.rgb, vec3(0.3, 0.59, 0.11))), 0.75); c.a *= 0.45; }
  gl_FragColor = c;
}`;
