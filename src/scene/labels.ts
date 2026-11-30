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

interface Entry {
  label: MapLabel;
  pos: THREE.Vector3;
  el: HTMLElement | null;
  w: number;
  h: number;
  on: boolean;
  /** Landmarks and places hang under their spot (their pin, when shown, sits above it). */
  below: boolean;
}

/** Names on the map as HTML text, decluttered: the biggest names win and nothing overlaps. */
export class LabelLayer {
  private items: Entry[];
  private v = new THREE.Vector3();

  constructor(private host: HTMLElement, labels: MapLabel[]) {
    // The data is sorted biggest first, which is also the order labels claim space in.
    this.items = labels.map((label) => ({
      label, pos: new THREE.Vector3(toWorldX(label.x), 0, toWorldZ(label.y)), el: null, w: 0, h: 0, on: false,
      below: label.kind === "landmark" || label.kind === "place",
    }));
  }

  /** Elements are made the first time a label could show, so the thousands of small names cost nothing until then. */
  private element(e: Entry): HTMLElement {
    if (!e.el) {
      const el = document.createElement("div");
      el.className = `map-label ${e.label.kind}`;
      el.textContent = e.label.name;
      this.host.append(el);
      e.el = el;
      e.w = el.offsetWidth;
      e.h = el.offsetHeight;
    }
    return e.el;
  }

  /** `blocked`: screen boxes (x0, y0, x1, y1, ...) covered by panels, where no label should go. */
  update(camera: THREE.Camera, width: number, height: number, show: boolean, blocked: number[] = []) {
    const placed: number[] = [...blocked];
    const limit = (MAX_SHOWN + blocked.length / 4) * 4;
    const cam = camera.position;
    for (const e of this.items) {
      let visible = false;
      const [near, far] = RANGE[e.label.kind];
      const d = show && placed.length < limit ? e.pos.distanceTo(cam) : -1;
      if (d >= near && d <= far) {
        this.v.copy(e.pos).project(camera);
        if (this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1) {
          const el = this.element(e);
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
            el.style.transform = `translate(${x0.toFixed(1)}px, ${y0.toFixed(1)}px)`;
            visible = true;
          }
        }
      }
      if (visible !== e.on) {
        e.on = visible;
        e.el?.classList.toggle("on", visible);
      }
    }
  }

  /** Sizes change once the label fonts finish loading. */
  remeasure() {
    for (const e of this.items) if (e.el) { e.w = e.el.offsetWidth; e.h = e.el.offsetHeight; }
  }
}
