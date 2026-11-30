import * as THREE from "three";
import type { Kind } from "../types";
import { ICON_PATHS } from "./icon-paths";

/** Atlas grid: 8 × 8 cells, one marker per category. */
export const MARKER_COLS = 8;
const CELL = 128;

/** Dark outline shared by every marker so they read on both the day and the dusk map. */
const OUTLINE = "#1a0f2e";

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/**
 * Draws one marker: a rounded badge in the category colour with a white line icon, and a short tip under it that
 * points at the spot. Secrets get a diamond badge with a glow so they stand out from ordinary places.
 */
function drawMarker(g: CanvasRenderingContext2D, k: Kind, cx: number, top: number) {
  const secret = k.key === "secret";
  const size = CELL * 0.66;
  const x = cx - size / 2;
  const y = top + CELL * 0.06;
  g.save();
  g.lineJoin = "round";

  // Tip
  g.beginPath();
  g.moveTo(cx - CELL * 0.11, y + size - 4);
  g.lineTo(cx, top + CELL * 0.97);
  g.lineTo(cx + CELL * 0.11, y + size - 4);
  g.closePath();
  g.fillStyle = OUTLINE;
  g.fill();

  // Badge
  if (secret) {
    g.shadowColor = k.colour;
    g.shadowBlur = 16;
    g.beginPath();
    const r = size * 0.56;
    const my = y + size / 2;
    g.moveTo(cx, my - r); g.lineTo(cx + r, my); g.lineTo(cx, my + r); g.lineTo(cx - r, my); g.closePath();
  } else {
    roundRect(g, x, y, size, size, size * 0.24);
  }
  g.fillStyle = k.colour;
  g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 6;
  g.strokeStyle = OUTLINE;
  g.stroke();
  // A light inner rim gives the badge a little depth.
  g.lineWidth = 2;
  g.strokeStyle = "#ffffff55";
  g.stroke();

  // Icon
  const paths = ICON_PATHS[k.key] ?? ICON_PATHS.other;
  const scale = (secret ? size * 0.5 : size * 0.62) / 24;
  g.translate(cx - 12 * scale, y + size / 2 - 12 * scale);
  g.scale(scale, scale);
  g.lineCap = "round";
  g.lineWidth = 2.3;
  g.strokeStyle = OUTLINE + "66";
  g.translate(0, 0.6);
  for (const d of paths) g.stroke(new Path2D(d));
  g.translate(0, -0.6);
  g.strokeStyle = "#ffffff";
  for (const d of paths) g.stroke(new Path2D(d));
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
