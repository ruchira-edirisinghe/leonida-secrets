import * as THREE from "three";
import type { LabelKind, MapLabel } from "../types";
import { toWorldX, toWorldZ } from "./coords";

/**
 * How far from the camera (world units, 1 = 32 m) each kind of label is shown. Using each label's own distance means a
 * tilted view names the streets near you and only the big areas towards the horizon.
 */
const RANGE: Record<LabelKind, [number, number]> = {
  region: [250, Infinity],
  county: [340, Infinity],
  town: [0, Infinity],
  district: [0, 440],
  landmark: [0, 240],
  place: [0, 100],
};
/** Upper bound on labels on screen at once. */
const MAX_SHOWN = 160;
/** Minimum gap between two labels, in CSS pixels. */
const GAP = 6;
/** Fade in/out time, seconds. */
const FADE = 0.18;

const TITLE = '"Leonida Title", "Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
const COND = '"Barlow Condensed", "Arial Narrow", "Segoe UI", system-ui, sans-serif';
const BODY = '"Barlow", "Segoe UI", system-ui, sans-serif';

interface Style {
  font: string;
  size: number;
  /** Letter spacing in em. */
  track: number;
  upper: boolean;
  colour: string;
  /** Small dot before the name (landmarks and places). */
  dot: boolean;
}
const STYLE: Record<LabelKind, Style> = {
  region: { font: `700 26px ${TITLE}`, size: 26, track: 0.02, upper: false, colour: "#ffe3f1", dot: false },
  county: { font: `700 12px ${COND}`, size: 12, track: 0.34, upper: true, colour: "#ffc4e1", dot: false },
  town: { font: `700 15px ${COND}`, size: 15, track: 0.12, upper: true, colour: "#ffffff", dot: false },
  district: { font: `700 12px ${COND}`, size: 12, track: 0.16, upper: true, colour: "#f3e6ff", dot: false },
  landmark: { font: `600 12.5px ${BODY}`, size: 12.5, track: 0, upper: false, colour: "#ffd8ea", dot: true },
  place: { font: `500 11.5px ${BODY}`, size: 11.5, track: 0, upper: false, colour: "#efe6f7", dot: true },
};
const HALO = "#1b1030";
const DOT_W = 9;

/** A numbered route stop: a small badge at the top right of the stop's marker. */
interface Stop {
  pos: THREE.Vector3;
  n: string;
  /** Badge width in CSS pixels. */
  w: number;
  x: number;
  y: number;
  on: boolean;
}
const STOP_FONT = '700 11px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
/** Space a stop's marker and badge take on screen, around its spot (left, top, right, bottom). */
const STOP_BOX = [-15, -24, 26, 15];

interface Entry {
  label: MapLabel;
  text: string;
  style: Style;
  pos: THREE.Vector3;
  /** Size in CSS pixels; 0 until measured. */
  w: number;
  h: number;
  /** Top-left corner where it was last placed. */
  x: number;
  y: number;
  on: boolean;
  alpha: number;
  /** Landmarks and places hang under their spot (their pin, when shown, sits on it). */
  below: boolean;
}

/**
 * Names on the map, drawn on one 2D canvas over the 3D view: the biggest names win and nothing overlaps.
 * One canvas instead of hundreds of moving HTML elements keeps panning and zooming smooth.
 */
export class LabelLayer {
  private items: Entry[];
  private shown: Entry[] = [];
  private stops: Stop[] = [];
  private v = new THREE.Vector3();
  private canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  private w = 0;
  private h = 0;
  private dpr = 1;

  constructor(host: HTMLElement, labels: MapLabel[]) {
    this.canvas.className = "labels-canvas";
    host.append(this.canvas);
    // The data is sorted biggest first, which is also the order labels claim space in.
    this.items = labels.map((label) => {
      const style = STYLE[label.kind];
      return {
        label, style, text: style.upper ? label.name.toUpperCase() : label.name,
        pos: new THREE.Vector3(toWorldX(label.x), 0, toWorldZ(label.y)),
        w: 0, h: 0, x: 0, y: 0, on: false, alpha: 0,
        below: label.kind === "landmark" || label.kind === "place",
      };
    });
  }

  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  private measure(e: Entry) {
    const c = this.ctx;
    c.font = e.style.font;
    c.letterSpacing = `${(e.style.track * e.style.size).toFixed(2)}px`;
    e.w = Math.ceil(c.measureText(e.text).width + (e.style.dot ? DOT_W : 0));
    e.h = Math.ceil(e.style.size * 1.15);
  }

  /** Numbers these map points 1, 2, 3... as route stops (an empty list clears them). */
  setStops(points: { x: number; y: number }[]) {
    this.ctx.font = STOP_FONT;
    this.ctx.letterSpacing = "0px";
    this.stops = points.map((p, i) => {
      const n = String(i + 1);
      return { pos: new THREE.Vector3(toWorldX(p.x), 0, toWorldZ(p.y)), n, w: Math.max(16, Math.ceil(this.ctx.measureText(n).width) + 8), x: 0, y: 0, on: false };
    });
  }

  /** Decides which labels show and where. `blocked`: screen boxes (x0, y0, x1, y1, ...) covered by panels. */
  layout(camera: THREE.Camera, show: boolean, blocked: number[] = []) {
    const placed: number[] = [...blocked];
    const { w: width, h: height } = this;
    // Route stops first, in order: names keep clear of them. Where stops crowd together (zoomed out), a badge that would
    // cover an earlier one is left out; the route line still goes through that stop.
    const badges: number[] = [];
    for (const s of this.stops) {
      this.v.copy(s.pos).project(camera);
      s.on = this.v.z < 1 && Math.abs(this.v.x) < 1.05 && Math.abs(this.v.y) < 1.05;
      if (!s.on) continue;
      s.x = ((this.v.x + 1) / 2) * width;
      s.y = ((1 - this.v.y) / 2) * height;
      const bx0 = s.x + 12 - s.w / 2, by0 = s.y - 21, bx1 = bx0 + s.w, by1 = by0 + 16;
      for (let i = 0; s.on && i < badges.length; i += 4) {
        if (bx0 < badges[i + 2] + 2 && bx1 + 2 > badges[i] && by0 < badges[i + 3] + 2 && by1 + 2 > badges[i + 1]) s.on = false;
      }
      if (!s.on) continue;
      badges.push(bx0, by0, bx1, by1);
      placed.push(s.x + STOP_BOX[0], s.y + STOP_BOX[1], s.x + STOP_BOX[2], s.y + STOP_BOX[3]);
    }
    const limit = (MAX_SHOWN + placed.length / 4) * 4;
    const cam = camera.position;
    for (const e of this.items) {
      let visible = false;
      const [near, far] = RANGE[e.label.kind];
      const d = show && placed.length < limit ? e.pos.distanceTo(cam) : -1;
      if (d >= near && d <= far) {
        this.v.copy(e.pos).project(camera);
        if (this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1) {
          if (!e.w) this.measure(e);
          const x = ((this.v.x + 1) / 2) * width;
          const y = ((1 - this.v.y) / 2) * height;
          const x0 = x - e.w / 2, y0 = e.below ? y + 3 : y - e.h / 2;
          const x1 = x0 + e.w, y1 = y0 + e.h;
          let free = x0 > 2 && y0 > 2 && x1 < width - 2 && y1 < height - 2;
          for (let i = 0; free && i < placed.length; i += 4) {
            if (x0 < placed[i + 2] + GAP && x1 + GAP > placed[i] && y0 < placed[i + 3] + GAP && y1 + GAP > placed[i + 1]) free = false;
          }
          if (free) {
            placed.push(x0, y0, x1, y1);
            e.x = x0;
            e.y = y0;
            visible = true;
          }
        }
      }
      e.on = visible;
    }
    this.shown = this.items.filter((e) => e.on || e.alpha > 0);
  }

  /** Draws the labels, fading them in and out. Returns true while a fade is still running. */
  draw(dt: number): boolean {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    c.textBaseline = "middle";
    c.lineJoin = "round";
    const step = dt > 0 ? Math.min(1, dt / FADE) : 1;
    let fading = false;
    for (const e of this.shown) {
      const target = e.on ? 1 : 0;
      if (e.alpha !== target) {
        e.alpha = e.alpha < target ? Math.min(target, e.alpha + step) : Math.max(target, e.alpha - step);
        if (e.alpha !== target) fading = true;
      }
      if (e.alpha <= 0) continue;
      const s = e.style;
      c.globalAlpha = e.alpha;
      c.font = s.font;
      c.letterSpacing = `${(s.track * s.size).toFixed(2)}px`;
      const cy = e.y + e.h / 2;
      let tx = e.x;
      if (s.dot) {
        c.beginPath();
        c.arc(e.x + 2.5, cy, 2.5, 0, Math.PI * 2);
        c.fillStyle = s.colour;
        c.strokeStyle = HALO;
        c.lineWidth = 3;
        c.stroke();
        c.fill();
        tx += DOT_W;
      }
      if (e.label.kind === "region") {
        // Big area names: a pink drop and a soft glow, like the in-game map titles.
        c.shadowColor = "#ff4fa088";
        c.shadowBlur = 14;
        c.fillStyle = "#9a1d5a";
        c.fillText(e.text, tx, cy + 2);
        c.shadowBlur = 0;
        c.shadowColor = "transparent";
      }
      c.strokeStyle = HALO;
      c.lineWidth = e.label.kind === "region" ? 4 : 3.2;
      c.strokeText(e.text, tx, cy);
      c.fillStyle = s.colour;
      c.fillText(e.text, tx, cy);
    }
    c.globalAlpha = 1;
    this.drawStops();
    if (!fading) this.shown = this.shown.filter((e) => e.on);
    return fading;
  }

  private drawStops() {
    if (!this.stops.length) return;
    const c = this.ctx;
    c.font = STOP_FONT;
    c.letterSpacing = "0px";
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const s of this.stops) {
      if (!s.on) continue;
      const w = s.w;
      const x = s.x + 12, y = s.y - 13;
      c.beginPath();
      c.roundRect(x - w / 2, y - 8, w, 16, 8);
      c.fillStyle = "#ff4fa0";
      c.strokeStyle = HALO;
      c.lineWidth = 2.5;
      c.stroke();
      c.fill();
      c.fillStyle = "#ffffff";
      c.fillText(s.n, x, y + 0.5);
    }
    c.textAlign = "start";
  }

  /** Sizes change once the label fonts finish loading. */
  remeasure() {
    for (const e of this.items) e.w = 0;
  }
}
