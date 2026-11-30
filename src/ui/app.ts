import { AUTHOR, DEFAULT_KINDS, NEARBY_RADIUS, REPO_URL } from "../config";
import { countByKind, isUnnamed, nearby, pinVisible, searchPins, secretGroup, secretMatches, SECRET_GROUPS, SECRET_VIEWS, unitsToMetres, youtubeQuery, type FilterState, type SecretView } from "../filters";
import { routeLine, RoadNet, type RoadData } from "../roadnet";
import { orderStops, ROUTES, type Point, type RouteDef } from "../routes";
import type { PinLayer } from "../scene/pins";
import { hasIconSet, markerDataUrl } from "../scene/markers";
import { STATE } from "../scene/pins";
import type { MapView } from "../scene/view";
import { exportProgress, importProgress, save, type Saved } from "../store";
import { STATUS_LABEL, type Credits, type Kind, type Pin, type PinData, type SecretInfo, type Status, type Unplaced } from "../types";
import { el, hostOf, icon, link, safeUrl } from "./dom";

const STATUS_ORDER: Status[] = ["verified", "multi", "single", "myth", "debunked"];
const VIEW_LABEL: Record<SecretView, string> = { all: "All", map: "On the map", video: "With video", confirmed: "Confirmed", myth: "Myths" };
/** How many pins an expanded layer lists before "Show more". */
const LIST_STEP = 100;
type Tab = "map" | "secrets" | "routes" | "enter";
const ROUTE_GROUPS: RouteDef["group"][] = ["Crime", "Collectibles", "Activities"];
type SecretEntry = { info: SecretInfo & { id: string; name?: string }; pin: Pin | null };

export class App {
  private filter: FilterState;
  private selected: Pin | null = null;
  private tab: Tab = "secrets";
  private kindByKey: Map<string, Kind>;
  private pinById: Map<string, Pin>;
  private refById: Map<string, Credits["references"][number]>;
  private markerUrls = new Map<string, string>();
  private view!: MapView;
  /** Layers whose pin list is open, and groups folded shut, in the panel. */
  private openKinds = new Set<string>();
  /** How many places each open layer list shows ("Show more" adds LIST_STEP), kept across re-renders. */
  private listShown = new Map<string, number>();
  /** The open card added a history entry (so closing it steps back instead of leaving a stale #pin). */
  private cardEntry = false;
  private closedGroups = new Set<string>();
  private hasLogo = false;
  private compassTick = () => {};
  private switchTimer = 0;
  private closeTimer = 0;
  private phone = window.matchMedia("(max-width: 820px)");
  /** The route drawn on the map (shown while the Routes tab is open). */
  private route: { def: RouteDef; stops: Pin[]; km: number; line: Point[]; byRoad: boolean } | null = null;
  /** The road network routes follow, loaded the first time the Routes tab opens. */
  private roads: RoadNet | null = null;
  private roadsLoading = false;
  /** Leave found places out of routes. */
  private skipFound = false;
  /** Enterable places' town groups start folded, except the biggest; set up on the first visit to the tab. */
  private enterFolded = false;

  constructor(
    private root: HTMLElement,
    private data: PinData,
    private credits: Credits,
    private layer: PinLayer,
    private saved: Saved,
  ) {
    this.kindByKey = new Map(data.kinds.map((k) => [k.key, k]));
    this.pinById = new Map(data.pins.map((p) => [p.id, p]));
    this.refById = new Map(credits.references.map((r) => [r.id, r]));
    this.filter = {
      kinds: new Set(saved.kinds ?? DEFAULT_KINDS),
      secretView: (SECRET_VIEWS as readonly string[]).includes(saved.secretView) ? (saved.secretView as SecretView) : "all",
      hideFound: saved.hideFound,
      hideUnnamed: saved.hideUnnamed,
      found: new Set(saved.found),
    };
  }

  attach(view: MapView) {
    this.view = view;
    view.showLabels = this.saved.labels;
    this.bindChrome();
    this.renderSide();
    this.applyStates();
    this.openFromHash();
    window.addEventListener("hashchange", () => this.openFromHash());
  }

  /** After the intro: on the first visit, the quick guide (unless a shared link opened a pin). */
  welcome() {
    if (!this.saved.guideSeen && !this.selected) setTimeout(() => this.openGuide(), 900);
  }

  // ---------- persistence ----------
  private persist() {
    this.saved.found = [...this.filter.found];
    this.saved.kinds = [...this.filter.kinds];
    this.saved.secretView = this.filter.secretView;
    this.saved.hideFound = this.filter.hideFound;
    this.saved.hideUnnamed = this.filter.hideUnnamed;
    save(this.saved);
  }

  // ---------- map state ----------
  /**
   * Which pins the map shows. The Routes tab shows only the drawn route's stops, the Enterable tab only the buildings
   * you can go inside; the other tabs follow the layer filters.
   */
  private applyStates() {
    const sel = this.selected?.id;
    const onRoute = this.tab === "routes" && this.route ? new Set(this.route.stops.map((p) => p.id)) : null;
    const enter = this.tab === "enter";
    this.layer.setStates((p) => {
      if (p.id === sel) return STATE.selected;
      if (onRoute) return onRoute.has(p.id) ? (this.filter.found.has(p.id) ? STATE.found : STATE.normal) : STATE.hidden;
      if (enter) return p.enter ? STATE.normal : STATE.hidden;
      if (!pinVisible(p, this.filter)) return STATE.hidden;
      return this.filter.found.has(p.id) ? STATE.found : STATE.normal;
    });
  }

  /** The route line is on the map only while the Routes tab is open. */
  private syncRoute() {
    const r = this.tab === "routes" ? this.route : null;
    this.view.setRoute(r ? r.stops : null, r?.line);
  }

  // ---------- chrome: panel header, search, map controls ----------
  private q<T extends HTMLElement>(sel: string) {
    return this.root.querySelector(sel) as T;
  }

  /** The category's map marker as an image, for lists and panels. */
  private marker(kindKey: string, big = false) {
    let url = this.markerUrls.get(kindKey);
    const k = this.kindByKey.get(kindKey);
    if (!url && k) this.markerUrls.set(kindKey, (url = markerDataUrl(k, 96)));
    return el("img", { class: big ? "mk big" : "mk", src: url ?? "", alt: "", width: big ? 44 : 28, height: big ? 44 : 28 });
  }

  private bindChrome() {
    const search = this.q<HTMLInputElement>("#search");
    const results = this.q<HTMLElement>("#search-results");
    const showResults = () => {
      const hits = searchPins(this.data.pins, search.value, 30);
      results.replaceChildren(
        ...hits.map((p) =>
          el("button", { class: "result", type: "button", onclick: () => { this.select(p, true); results.hidden = true; search.blur(); } },
            this.marker(p.kind),
            el("span", { class: "r-main" }, el("b", {}, p.title ?? p.name), el("small", {}, [p.type, p.area].filter(Boolean).join(" · "))),
          ),
        ),
      );
      if (!hits.length && search.value.trim()) results.append(el("p", { class: "empty" }, "No matches. Try a place name, like Key Lento."));
      results.hidden = !search.value.trim();
    };
    search.addEventListener("input", showResults);
    search.addEventListener("focus", () => { if (this.phone.matches) this.setPanel(false, false); showResults(); });
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (results.querySelector(".result") as HTMLElement | null)?.click();
      if (e.key === "Escape") { search.value = ""; results.hidden = true; search.blur(); }
    });
    document.addEventListener("pointerdown", (e) => {
      if (!(e.target as HTMLElement).closest(".search")) results.hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      const typing = (e.target as HTMLElement).closest("input, textarea");
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); this.setPanel(false); search.focus(); }
      if (e.key === "Escape") this.select(null);
      // Shortcuts shown on the detail card's buttons.
      const k = e.key.toLowerCase();
      if (this.selected && (k === "f" || k === "m" || k === "c")) {
        this.root.querySelector<HTMLButtonElement>(`#detail [data-key="${k}"]`)?.click();
      }
    });

    const m2 = this.q<HTMLButtonElement>("#mode-2d"), m3 = this.q<HTMLButtonElement>("#mode-3d");
    const setMode = (m: "2d" | "3d") => {
      this.saved.mode = m;
      m2.setAttribute("aria-pressed", String(m === "2d"));
      m3.setAttribute("aria-pressed", String(m === "3d"));
      this.view.setMode(m);
      save(this.saved);
    };
    m2.addEventListener("click", () => setMode("2d"));
    m3.addEventListener("click", () => setMode("3d"));
    setMode(this.saved.mode);

    const tDay = this.q<HTMLButtonElement>("#time-day"), tNight = this.q<HTMLButtonElement>("#time-night");
    const setTime = (t: "day" | "night") => {
      this.saved.time = t;
      tDay.setAttribute("aria-pressed", String(t === "day"));
      tNight.setAttribute("aria-pressed", String(t === "night"));
      this.view.setTime(t);
      save(this.saved);
    };
    tDay.addEventListener("click", () => setTime("day"));
    tNight.addEventListener("click", () => setTime("night"));
    setTime(this.saved.time === "night" ? "night" : "day");

    this.q("#zoom-in").addEventListener("click", () => this.view.zoom(0.6));
    this.q("#zoom-out").addEventListener("click", () => this.view.zoom(1.6));
    this.q("#home").addEventListener("click", () => this.view.home());
    this.bindCompass();

    this.q("#open-credits").addEventListener("click", () => this.openCredits());
    this.q("#open-guide").addEventListener("click", () => this.openGuide());
    this.root.querySelectorAll("[data-open-credits]").forEach((b) => b.addEventListener("click", () => this.openCredits()));
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        if (this.tab === b.dataset.tab) return;
        this.tab = b.dataset.tab as Tab;
        this.renderSide();
        this.applyStates();
        this.syncRoute();
        const body = this.q<HTMLElement>("#side-body");
        body.scrollTop = 0;
        // Slide the new tab in (once: later re-renders of the same tab stay still).
        body.classList.remove("switching");
        void body.offsetWidth;
        body.classList.add("switching");
        clearTimeout(this.switchTimer);
        this.switchTimer = window.setTimeout(() => body.classList.remove("switching"), 450);
        if (this.phone.matches) this.setPanel(false, false);
      }),
    );
    this.q("#count-map").textContent = this.data.pins.length.toLocaleString();
    this.q("#count-secrets").textContent = (this.data.pins.filter((p) => p.kind === "secret").length + this.data.unplaced.length).toLocaleString();
    this.q("#count-routes").textContent = String(ROUTES.length);
    this.q("#count-enter").textContent = this.data.pins.filter((p) => p.enter).length.toLocaleString();
    this.q("#tab-routes").prepend(icon("route"));
    this.q("#tab-enter").prepend(icon("door"));
    this.bindPanel();
    this.bindLogo();
    // Map labels keep clear of the panel and the pin card: lay them out again when either opens, closes or moves.
    let settle = 0;
    const relayout = () => { this.view.refreshLabels(); clearTimeout(settle); settle = window.setTimeout(() => this.view.refreshLabels(), 340); };
    const watch = new MutationObserver(relayout);
    watch.observe(this.root, { attributes: true, attributeFilter: ["class"] });
    watch.observe(this.q("#detail"), { attributes: true, attributeFilter: ["hidden"] });
  }

  /** Fold the panel away (wide screens) or lower the sheet to its header (phones). */
  private setPanel(collapsed: boolean, remember = true) {
    const phone = this.phone.matches;
    this.root.classList.toggle("panel-collapsed", collapsed);
    const t = this.q<HTMLButtonElement>("#panel-toggle");
    const label = phone ? (collapsed ? "Open the panel" : "Lower the panel") : "Hide the panel";
    t.setAttribute("aria-expanded", String(!collapsed));
    t.setAttribute("aria-label", label);
    t.title = label;
    this.q<HTMLButtonElement>("#panel-open").hidden = !collapsed || phone;
    if (remember && !phone && this.saved.panelCollapsed !== collapsed) { this.saved.panelCollapsed = collapsed; save(this.saved); }
  }

  private bindPanel() {
    const collapsed = () => this.root.classList.contains("panel-collapsed");
    this.q("#panel-toggle").addEventListener("click", () => {
      this.setPanel(!collapsed());
      if (!collapsed() && !this.phone.matches) this.q<HTMLElement>("#panel-toggle").focus();
    });
    this.q("#panel-open").addEventListener("click", () => { this.setPanel(false); this.q<HTMLElement>("#panel-toggle").focus(); });
    // Phones: tapping the sheet's header raises or lowers it.
    this.q(".p-head").addEventListener("click", (e) => {
      if (this.phone.matches && !(e.target as HTMLElement).closest("a, button")) this.setPanel(!collapsed(), false);
    });
    const fit = () => this.setPanel(this.phone.matches || this.saved.panelCollapsed, false);
    this.phone.addEventListener("change", fit);
    fit();
  }

  /** The game logo is optional and never committed (`LOGO=... npm run fonts`); without it the sunset mark stays. */
  private bindLogo() {
    const src = `${import.meta.env.BASE_URL}brand/logo.png`;
    const img = this.q<HTMLImageElement>("#logo");
    const mini = this.q<HTMLImageElement>(".po-logo");
    img.addEventListener("load", () => {
      this.hasLogo = true;
      img.hidden = false;
      img.closest(".p-brand")?.classList.add("has-logo");
      img.alt = "Grand Theft Auto VI";
      mini.src = src;
      mini.hidden = false;
    }, { once: true });
    img.src = src;
  }

  /**
   * Compass: the rose turns with the map so N always points to north; the orange mark on the bezel is where you face.
   * Click to face north. Drag sideways (or use the arrow keys) to turn the map. The readout shows bearing and tilt.
   */
  private bindCompass() {
    const btn = this.q<HTMLButtonElement>("#compass");
    const rose = this.root.querySelector<SVGGElement>("#compass-rose")!;
    const read = this.q<HTMLElement>("#compass-read");
    const NS = "http://www.w3.org/2000/svg";
    const svg = (tag: string, attrs: Record<string, string | number>, text?: string) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      if (text) n.textContent = text;
      return n;
    };
    for (let d = 0; d < 360; d += 15) {
      if (d % 90 === 0) continue; // the letters sit there
      const mid = d % 45 === 0;
      const r1 = 40, r0 = mid ? 34 : 37;
      const a = (d * Math.PI) / 180;
      rose.append(svg("line", { class: mid ? "tick major" : "tick", x1: 50 + Math.sin(a) * r0, y1: 50 - Math.cos(a) * r0, x2: 50 + Math.sin(a) * r1, y2: 50 - Math.cos(a) * r1 }));
    }
    const letters: SVGElement[] = [];
    for (const [t, d] of [["N", 0], ["E", 90], ["S", 180], ["W", 270]] as const) {
      const a = (d * Math.PI) / 180;
      const lbl = svg("text", { class: t === "N" ? "card n" : "card", x: (50 + Math.sin(a) * 35).toFixed(2), y: (50 - Math.cos(a) * 35).toFixed(2) }, t);
      letters.push(lbl);
      rose.append(lbl);
    }
    rose.append(
      svg("path", { class: "needle-n", d: "M50 21 L56 50 L44 50 Z" }),
      svg("path", { class: "needle-s", d: "M50 79 L56 50 L44 50 Z" }),
      svg("circle", { class: "hub", cx: 50, cy: 50, r: 4.5 }),
    );
    const CARD = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    let last = "";
    let lastRot = NaN;
    const tick = () => {
      const rot = (this.view.heading() * 180) / Math.PI;
      if (Math.abs(rot - lastRot) > 0.05) {
        lastRot = rot;
        rose.setAttribute("transform", `rotate(${rot.toFixed(2)} 50 50)`);
        // Keep the letters upright while the rose turns.
        for (const l of letters) l.setAttribute("transform", `rotate(${(-rot).toFixed(2)} ${l.getAttribute("x")} ${l.getAttribute("y")})`);
      }
      const bearing = Math.round((((-rot) % 360) + 360) % 360) % 360;
      const tilt = Math.round((this.view.pitch() * 180) / Math.PI);
      const text = `${CARD[Math.round(bearing / 45) % 8]} ${bearing}°|${this.saved.mode === "2d" || tilt < 3 ? "Top" : `Tilt ${tilt}°`}`;
      if (text !== last) {
        last = text;
        const [b, t] = text.split("|");
        read.replaceChildren(b, el("span", { class: "tilt" }, t));
      }
    };
    // Updated when the camera moves, not on every frame.
    this.compassTick = tick;
    tick();

    let drag: { x: number; moved: boolean } | null = null;
    btn.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, moved: false }; btn.setPointerCapture(e.pointerId); });
    btn.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 2) drag.moved = true;
      if (drag.moved) { this.view.rotateBy(-dx * 0.012); drag.x = e.clientX; }
    });
    btn.addEventListener("pointerup", () => { const moved = drag?.moved; drag = null; if (!moved) this.view.resetNorth(); });
    btn.addEventListener("pointercancel", () => (drag = null));
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { e.preventDefault(); this.view.rotateBy(0.15); }
      if (e.key === "ArrowRight") { e.preventDefault(); this.view.rotateBy(-0.15); }
    });
    btn.addEventListener("click", (e) => { if (e.detail === 0) this.view.resetNorth(); }); // Enter or Space
  }

  /** The map camera moved. */
  cameraMoved() {
    this.compassTick();
  }

  hover(p: Pin | null, x: number, y: number) {
    const tip = this.q<HTMLElement>("#tip");
    if (!p) { tip.hidden = true; return; }
    tip.replaceChildren(el("b", {}, p.title ?? p.name), el("small", {}, p.kind === "secret" && p.status ? STATUS_LABEL[p.status] : p.type));
    tip.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
    tip.hidden = false;
  }

  // ---------- panel body ----------
  private renderSide() {
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === this.tab)));
    const body = this.q<HTMLElement>("#side-body");
    body.setAttribute("aria-labelledby", `tab-${this.tab}`);
    const tabs: Record<Tab, () => HTMLElement> = { map: () => this.mapTab(), secrets: () => this.secretsTab(), routes: () => this.routesTab(), enter: () => this.enterTab() };
    body.replaceChildren(tabs[this.tab]());
  }

  private refresh() {
    this.persist();
    this.applyStates();
    this.renderSide();
  }

  /** "Label  12 / 345" with a bar under it. */
  private progress(label: string, found: number, total: number) {
    const pct = total ? (found / total) * 100 : 0;
    return el("div", { class: "prog" },
      el("span", { class: "label" }, label),
      el("span", { class: "prog-n" }, found.toLocaleString(), el("small", {}, ` / ${total.toLocaleString()}`)),
      el("div", { class: "bar", role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": found },
        el("i", { style: `width:${pct.toFixed(2)}%` })),
    );
  }

  /** One line of help at the top of a tab, with a link to the full guide. */
  private tabHint(ic: Parameters<typeof icon>[0], text: string) {
    return el("p", { class: "tab-hint" }, icon(ic), el("span", {}, text),
      el("button", { type: "button", class: "link-btn", onclick: () => this.openGuide() }, "Guide"));
  }

  /** A section with a pink header that folds open and shut. */
  private group(id: string, title: string, count: string, tools: HTMLElement[], body: HTMLElement[]) {
    const open = !this.closedGroups.has(id);
    // Folds with a height animation (grid rows 1fr -> 0fr); `inert` keeps a folded group out of the tab order.
    const inner = el("div", { class: `grp-body${open ? "" : " shut"}` }, el("div", { class: "grp-inner" }, ...body));
    inner.inert = !open;
    const head = el("button", {
      type: "button", class: "grp-head", "aria-expanded": String(open),
      onclick: () => {
        const now = head.getAttribute("aria-expanded") !== "true";
        head.setAttribute("aria-expanded", String(now));
        inner.classList.toggle("shut", !now);
        inner.inert = !now;
        now ? this.closedGroups.delete(id) : this.closedGroups.add(id);
      },
    }, icon("chev"), el("h3", {}, title), el("span", { class: "n" }, count));
    head.querySelector("svg")?.classList.add("chev");
    return el("section", { class: "grp" }, el("div", { class: "grp-line" }, head, ...tools), inner);
  }

  private checkbox(id: string, label: string, checked: boolean, onchange: (on: boolean) => void) {
    const input = el("input", { type: "checkbox", id, checked }) as HTMLInputElement;
    input.addEventListener("change", () => onchange(input.checked));
    return el("label", { class: "check", for: id }, input, label);
  }

  // Map tab: every layer, grouped, with show/hide, counts and a list of its pins.
  private mapTab(): HTMLElement {
    const counts = countByKind(this.data.pins, this.filter.found);
    const present = this.data.kinds.filter((k) => counts.get(k.key)?.total);
    const trackable = present.filter((k) => k.pinnable && k.key !== "secret");
    let total = 0, found = 0;
    for (const k of trackable) { const c = counts.get(k.key)!; total += c.total; found += c.found; }
    const unnamed = this.data.pins.filter(isUnnamed).length;
    const setKinds = (keys: string[], on: boolean) => {
      for (const k of keys) on ? this.filter.kinds.add(k) : this.filter.kinds.delete(k);
      this.refresh();
    };

    const groups = this.data.groups.map((g) => {
      const kinds = present.filter((k) => k.group === g);
      if (!kinds.length) return null;
      const keys = kinds.map((k) => k.key);
      const allOn = keys.every((k) => this.filter.kinds.has(k));
      let gt = 0, gf = 0;
      for (const k of kinds) { const c = counts.get(k.key)!; gt += c.total; gf += c.found; }
      const tracked = kinds.every((k) => k.pinnable);
      return this.group(`map:${g}`, g, tracked ? `${gf.toLocaleString()} / ${gt.toLocaleString()}` : gt.toLocaleString(),
        [el("button", { type: "button", class: "link-btn", onclick: () => setKinds(keys, !allOn) }, allOn ? "Hide" : "Show")],
        kinds.map((k) => this.kindRow(k, counts.get(k.key)!)));
    });

    return el("div", { class: "tab" },
      this.progress("Collectibles & activities found", found, total),
      this.tabHint("layers", "Tap a layer to show or hide it on the map. + lists every place in it."),
      el("div", { class: "toolbar" },
        el("button", { type: "button", class: "mini-btn", onclick: () => setKinds(present.map((k) => k.key), true) }, "Show all"),
        el("button", { type: "button", class: "mini-btn", onclick: () => setKinds(present.map((k) => k.key), false) }, "Hide all"),
        this.checkbox("hide-found", "Hide found", this.filter.hideFound, (on) => { this.filter.hideFound = on; this.persist(); this.applyStates(); }),
        this.checkbox("hide-unnamed", `Hide unnamed (${unnamed.toLocaleString()})`, this.filter.hideUnnamed, (on) => { this.filter.hideUnnamed = on; this.persist(); this.applyStates(); }),
        this.checkbox("show-labels", "Place names", this.saved.labels, (on) => { this.saved.labels = on; this.view.showLabels = on; save(this.saved); }),
      ),
      ...groups.filter((x): x is HTMLElement => !!x),
      this.saveBox(),
    );
  }

  /** A layer: click to show or hide it on the map; + lists its pins. */
  private kindRow(k: Kind, c: { total: number; found: number }) {
    const on = this.filter.kinds.has(k.key);
    const open = this.openKinds.has(k.key);
    const list = el("ul", { class: "k-list", "aria-label": k.name });
    list.hidden = !open;
    if (open) this.fillKindList(list, k.key);
    const more = el("button", {
      type: "button", class: "k-more", "aria-expanded": String(open), "aria-label": `List every place in ${k.name}`, title: "List them",
      onclick: () => {
        const now = !this.openKinds.has(k.key);
        now ? this.openKinds.add(k.key) : this.openKinds.delete(k.key);
        more.setAttribute("aria-expanded", String(now));
        list.hidden = !now;
        if (now && !list.childElementCount) this.fillKindList(list, k.key);
      },
    }, icon("plus"));
    return el("div", { class: "k-item" },
      el("div", { class: "k-row" },
        el("button", {
          type: "button", class: "k-toggle", "aria-pressed": String(on), title: `${on ? "Hide" : "Show"} ${k.name} on the map`,
          onclick: () => { on ? this.filter.kinds.delete(k.key) : this.filter.kinds.add(k.key); this.refresh(); },
        },
          this.marker(k.key),
          el("span", { class: "k-name" }, k.name),
          el("span", { class: "k-count" }, k.pinnable ? `${c.found.toLocaleString()} / ${c.total.toLocaleString()}` : c.total.toLocaleString()),
        ),
        more,
      ),
      list,
    );
  }

  private fillKindList(list: HTMLElement, kindKey: string) {
    const label = (p: Pin) => p.title ?? p.name;
    const pins = this.data.pins.filter((p) => p.kind === kindKey).sort((a, b) =>
      Number(a.name.startsWith("Unnamed")) - Number(b.name.startsWith("Unnamed")) || label(a).localeCompare(label(b)));
    const add = (from: number) => {
      list.querySelector(".k-step")?.remove();
      for (const p of pins.slice(from, from + LIST_STEP)) {
        list.append(el("li", {}, el("button", {
          type: "button", class: this.filter.found.has(p.id) ? "done" : "",
          onclick: () => {
            if (!pinVisible(p, this.filter)) { this.filter.kinds.add(p.kind); this.filter.hideFound = false; this.filter.secretView = "all"; if (isUnnamed(p)) this.filter.hideUnnamed = false; this.persist(); }
            this.select(p, true);
          },
        }, el("span", {}, label(p)), el("small", {}, p.area.split(", ")[0] ?? ""))));
      }
      const left = pins.length - from - LIST_STEP;
      if (left > 0) list.append(el("li", { class: "k-step" }, el("button", {
        type: "button", class: "link-btn",
        onclick: () => { this.listShown.set(kindKey, from + 2 * LIST_STEP); add(from + LIST_STEP); },
      }, `Show ${Math.min(left, LIST_STEP)} more of ${left.toLocaleString()}`)));
    };
    // Re-open at the length it had, so toggling a layer doesn't fold "Show more" back up.
    const shown = this.listShown.get(kindKey) ?? LIST_STEP;
    for (let from = 0; from < shown; from += LIST_STEP) add(from);
  }

  private saveBox() {
    const file = el("input", { type: "file", accept: "application/json,.json", id: "import-file", class: "visually-hidden" }) as HTMLInputElement;
    const status = el("p", { class: "hint", role: "status" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const r = importProgress(await f.text());
        r.found.forEach((id) => this.pinById.has(id) && this.filter.found.add(id));
        Object.assign(this.saved.notes, r.notes);
        this.refresh();
        this.q<HTMLElement>(".save-box [role=status]")?.replaceChildren(`Loaded ${r.found.length} found places.`);
      } catch (e) {
        status.textContent = (e as Error).message;
      }
    });
    return el("section", { class: "save-box" },
      el("h3", { class: "label" }, "Your progress"),
      el("p", { class: "hint" }, "Found places and notes stay in this browser. Save a file to move them to another device."),
      el("div", { class: "actions" },
        el("button", {
          type: "button", class: "btn small",
          onclick: () => {
            const blob = new Blob([exportProgress(this.saved)], { type: "application/json" });
            const a = el("a", { href: URL.createObjectURL(blob), download: `leonida-secrets-progress-${new Date().toISOString().slice(0, 10)}.json` });
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          },
        }, "Save progress"),
        el("label", { class: "btn small ghost", for: "import-file" }, "Load progress"), file,
      ),
      status,
    );
  }

  // Routes tab: pick a route to draw it; the drawn route lists its stops in order.
  private routePins(def: RouteDef) {
    return this.data.pins.filter((p) => def.kinds.includes(p.kind) && !(this.skipFound && this.filter.found.has(p.id)));
  }

  /** Draws a route, starting from the stop nearest the middle of the view, and flies to show it. */
  private pickRoute(def: RouteDef, fly = true) {
    const pins = this.routePins(def);
    const order = orderStops(pins, this.view.centre());
    this.route = { def, stops: order.map((i) => pins[i]), km: 0, line: [], byRoad: false };
    this.routeAlongRoads();
    this.applyStates();
    this.syncRoute();
    // On phones, lower the sheet so the drawn route shows; the stop list is a swipe up.
    if (fly && this.phone.matches) this.setPanel(true, false);
    if (fly && this.route.stops.length) this.view.fit(this.route.stops);
    this.renderSide();
    // A newly picked route's summary and stops are at the top of the tab.
    if (fly) this.q<HTMLElement>("#side-body").scrollTop = 0;
  }

  /** Works out the drawn line of the current route: along the roads once they are loaded, straight until then. */
  private routeAlongRoads() {
    const r = this.route;
    if (!r) return;
    const { points, length } = routeLine(this.roads, r.stops);
    r.line = points;
    r.km = unitsToMetres(length) / 1000;
    r.byRoad = !!this.roads;
  }

  private loadRoads() {
    if (this.roads || this.roadsLoading) return;
    this.roadsLoading = true;
    fetch(`${import.meta.env.BASE_URL}data/roads.json`)
      .then((res) => (res.ok ? (res.json() as Promise<RoadData>) : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        this.roads = new RoadNet(data);
        if (!this.route) return;
        this.routeAlongRoads();
        this.syncRoute();
        if (this.tab === "routes") this.renderSide();
      })
      .catch((err) => {
        // Routes still work without the roads, in straight lines.
        console.warn("Couldn't load the roads:", err);
        this.roadsLoading = false;
      });
  }

  private clearRoute() {
    this.route = null;
    this.applyStates();
    this.syncRoute();
    this.renderSide();
  }

  private routesTab(): HTMLElement {
    this.loadRoads();
    const r = this.route;
    const now = r && el("section", { class: "route-now", "aria-label": "Route on the map" },
      el("h3", {}, r.def.name),
      el("div", { class: "route-meta" },
        el("span", {}, el("b", {}, String(r.stops.length)), " stops"),
        el("span", {}, el("b", {}, r.km < 10 ? r.km.toFixed(1) : String(Math.round(r.km))), r.byRoad ? " km by road" : " km in straight lines"),
        el("span", {}, el("b", {}, String(r.stops.filter((p) => this.filter.found.has(p.id)).length)), " found"),
      ),
      el("div", { class: "actions" },
        el("button", { type: "button", class: "btn small", onclick: () => this.pickRoute(r.def) }, "Start from the middle of the view"),
        el("button", { type: "button", class: "btn small ghost", onclick: () => this.clearRoute() }, "Clear route"),
      ),
      r.stops.length
        ? el("ol", { class: "k-list route-stops", "aria-label": "Stops in order" },
          ...r.stops.map((p, i) => el("li", {}, el("button", {
            type: "button", class: `${this.filter.found.has(p.id) ? "done" : ""}${this.selected?.id === p.id ? " on" : ""}`,
            onclick: () => this.select(p, true),
          }, el("b", { class: "stop-n" }, String(i + 1)), el("span", {}, p.title ?? p.name), el("small", {}, p.area.split(", ")[0] ?? "")))))
        : el("p", { class: "hint" }, "Every stop on this route is found. Untick “Skip found places” to see them again."),
    );
    const groups = ROUTE_GROUPS.map((g) => {
      const defs = ROUTES.filter((d) => d.group === g);
      return this.group(`routes:${g}`, g, String(defs.length), [], [el("div", { class: "route-grid" }, ...defs.map((d) => {
        const all = this.data.pins.filter((p) => d.kinds.includes(p.kind));
        const found = all.filter((p) => this.filter.found.has(p.id)).length;
        return el("button", {
          type: "button", class: "route-card", "aria-pressed": String(r?.def.id === d.id),
          onclick: () => (r?.def.id === d.id ? this.view.fit(r.stops) : this.pickRoute(d)),
        }, this.marker(d.kinds[0]), el("b", {}, d.name), el("small", {}, `${all.length} stops${found ? ` · ${found} found` : ""}`));
      }))]);
    });
    return el("div", { class: "tab" },
      this.tabHint("route", "Pick a route to draw it on the map, its stops numbered in a short order to visit."),
      now || false,
      el("div", { class: "toolbar" },
        this.checkbox("skip-found", "Skip found places", this.skipFound, (on) => { this.skipFound = on; if (this.route) this.pickRoute(this.route.def, false); }),
      ),
      ...groups,
      el("p", { class: "hint" }, "Routes start at the stop nearest the middle of the map and go to the nearest stop next, then are straightened out. The line follows the roads between stops, and goes straight where there is no road (across water, or to places far off the road)."),
    );
  }

  // Enterable tab: every building you can go inside, by town; the map shows only these.
  private enterTab(): HTMLElement {
    const pins = this.data.pins.filter((p) => p.enter);
    const byTown = new Map<string, Pin[]>();
    for (const p of pins) {
      const town = p.area.split(", ").pop() || "Elsewhere";
      byTown.set(town, [...(byTown.get(town) ?? []), p]);
    }
    const towns = [...byTown.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    if (!this.enterFolded) {
      this.enterFolded = true;
      for (const [town] of towns.slice(1)) this.closedGroups.add(`enter:${town}`);
    }
    const label = (p: Pin) => p.title ?? p.name;
    return el("div", { class: "tab" },
      this.tabHint("door", "The map shows only buildings you can go inside. Tap one to fly to it."),
      el("p", { class: "enter-sum" }, el("b", {}, pins.length.toLocaleString()), " buildings you can enter, in ", String(towns.length), " towns. From GTA VI Landmarks (gtadb.org)."),
      ...towns.map(([town, list]) => this.group(`enter:${town}`, town, String(list.length), [], [
        el("ul", { class: "k-list enter-list" }, ...list.sort((a, b) => label(a).localeCompare(label(b))).map((p) => el("li", {}, el("button", {
          type: "button", class: this.selected?.id === p.id ? "on" : "",
          onclick: () => this.select(p, true),
        }, this.marker(p.kind), el("span", {}, label(p)), el("small", {}, p.area.split(", ")[0] === town ? p.type : p.area.split(", ")[0]))))),
      ])),
    );
  }

  // Secrets tab: quick views, then the secrets grouped by theme.
  private secretsTab(): HTMLElement {
    const placed = this.data.pins.filter((p) => p.kind === "secret");
    const all: SecretEntry[] = [...placed.map((p) => ({ info: p, pin: p })), ...this.data.unplaced.map((u) => ({ info: u, pin: null }))];
    const view = this.filter.secretView;
    const found = placed.filter((p) => this.filter.found.has(p.id)).length;
    const shown = all.filter((x) => secretMatches(x.info, !!x.pin, view));

    const chips = el("div", { class: "chips", role: "group", "aria-label": "Which secrets to show" },
      ...SECRET_VIEWS.map((v) => el("button", {
        type: "button", class: "chip", "aria-pressed": String(v === view),
        onclick: () => { this.filter.secretView = v; this.refresh(); },
      }, VIEW_LABEL[v], el("span", { class: "n" }, all.filter((x) => secretMatches(x.info, !!x.pin, v)).length))),
    );
    const rank = (x: SecretEntry) => STATUS_ORDER.indexOf(x.info.status ?? "single");
    const name = (x: SecretEntry) => x.info.title ?? x.pin?.name ?? x.info.id;
    const groups = SECRET_GROUPS.map((g) => {
      const items = shown.filter((x) => secretGroup(x.info) === g).sort((a, b) => Number(!a.pin) - Number(!b.pin) || rank(a) - rank(b) || name(a).localeCompare(name(b)));
      if (!items.length) return null;
      const onMap = items.filter((x) => x.pin);
      const done = onMap.filter((x) => this.filter.found.has(x.pin!.id)).length;
      return this.group(`secrets:${g}`, g, `${done} / ${items.length}`, [], [el("ul", { class: "list" }, ...items.map((x) => this.secretRow(x)))]);
    }).filter((x): x is HTMLElement => !!x);

    return el("div", { class: "tab" },
      this.progress("Secrets & myths found", found, placed.length),
      this.tabHint("sparkle", "Filter with the chips, then tap a secret to fly to it."),
      chips,
      !this.filter.kinds.has("secret") && el("button", { type: "button", class: "notice", onclick: () => { this.filter.kinds.add("secret"); this.refresh(); } }, "Secrets are hidden on the map. Show them"),
      ...(groups.length ? groups : [el("p", { class: "hint" }, view === "video" ? "No clips linked yet. Know one? Use “Suggest a fix” on a secret." : "Nothing here yet.")]),
      el("p", { class: "hint legend" }, "How sure we are: ",
        ...STATUS_ORDER.flatMap((st) => [el("span", { class: `dot st-${st}` }), ` ${STATUS_LABEL[st]}  `])),
    );
  }

  private secretRow({ info, pin }: SecretEntry) {
    const st = info.status ?? "single";
    const found = !!pin && this.filter.found.has(pin.id);
    const where = pin ? [pin.area.split(", ")[0] || pin.near?.name, pin.precision === "landmark" ? "approx." : ""].filter(Boolean).join(" · ") : "No location yet";
    return el("li", {},
      el("button", {
        type: "button", class: `row${found ? " done" : ""}${pin && this.selected?.id === pin.id ? " on" : ""}`, title: STATUS_LABEL[st],
        onclick: () => (pin ? this.select(pin, true) : this.showDetail(null, info)),
      },
        el("span", { class: `dot st-${st}` }),
        el("span", { class: "row-title" }, info.title ?? pin?.name ?? info.id),
        found ? icon("check") : false,
        el("small", {}, [STATUS_LABEL[st], where].filter(Boolean).join(" · ")),
      ),
    );
  }

  // ---------- selection & detail ----------
  /**
   * Opens a pin's card (or closes it with null). The address follows as #pin=<id>: opening a card adds one history
   * entry and moving between cards replaces it, so the browser's Back button closes the card. `fromHistory` is set
   * when Back/Forward or an edited address asked for it, and then history is left alone.
   */
  select(p: Pin | null, fly = false, fromHistory = false) {
    this.selected = p;
    this.applyStates();
    if (p) {
      if (fly) this.view.flyToPin(p);
      if (this.phone.matches) this.setPanel(true, false);
      const hash = `#pin=${encodeURIComponent(p.id)}`;
      if (!fromHistory && location.hash !== hash) {
        if (this.cardEntry) history.replaceState({ card: true }, "", hash);
        else { history.pushState({ card: true }, "", hash); this.cardEntry = true; }
      }
      this.showDetail(p);
    } else {
      if (!fromHistory) {
        if (this.cardEntry && history.state?.card) history.back(); // the hashchange that follows finds nothing to close
        else if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      }
      this.cardEntry = false;
      this.hideDetail();
    }
    if (this.tab !== "map") this.renderSide();
  }

  private openFromHash() {
    const m = location.hash.match(/^#pin=(.+)$/);
    const p = m && this.pinById.get(decodeURIComponent(m[1]));
    if (p && p.id !== this.selected?.id) {
      if (!pinVisible(p, this.filter)) { this.filter.kinds.add(p.kind); this.filter.secretView = "all"; this.filter.hideFound = false; if (isUnnamed(p)) this.filter.hideUnnamed = false; }
      this.select(p, true, true);
    } else if (!p && this.selected) {
      this.select(null, false, true);
    }
  }

  /** The pin card slides away, then hides. */
  private hideDetail() {
    const box = this.q<HTMLElement>("#detail");
    if (box.hidden) return;
    box.classList.add("closing");
    clearTimeout(this.closeTimer);
    this.closeTimer = window.setTimeout(() => { box.hidden = true; box.classList.remove("closing"); }, 180);
  }

  private showDetail(p: Pin | null, unplaced?: Unplaced) {
    const box = this.q<HTMLElement>("#detail");
    clearTimeout(this.closeTimer);
    box.classList.remove("closing");
    // Switching from one pin to another: fade the new content in.
    const swapping = !box.hidden;
    const info: SecretInfo & { id: string } = p ?? unplaced!;
    const kindKey = p?.kind ?? "secret";
    const kind = this.kindByKey.get(kindKey);
    const isSecret = !p || p.kind === "secret";
    const title = info.title ?? p?.name ?? "";
    const clips = info.clips ?? [];
    const close = () => (p ? this.select(null) : this.hideDetail());
    // Videos for every pin: a YouTube search, since no open dataset lists clips per location.
    const ytSearch = p ? `https://www.youtube.com/results?search_query=${encodeURIComponent(youtubeQuery(p))}` : "";

    // Media: the first clip as a click-to-play preview (the player only loads on click), or a sunset banner.
    let media: HTMLElement;
    if (clips.length) {
      const c = clips[0];
      const holder = el("div", { class: "d-media" });
      const start = Math.floor(c.start ?? 0);
      const play = () => holder.replaceChildren(el("iframe", {
        src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(c.youtube)}?start=${start}&autoplay=1&rel=0`,
        title: c.title ?? `Clip of ${title}`, allow: "autoplay; encrypted-media; picture-in-picture", allowfullscreen: true,
        referrerpolicy: "strict-origin-when-cross-origin",
      }));
      holder.append(
        el("img", { src: `https://i.ytimg.com/vi/${encodeURIComponent(c.youtube)}/hqdefault.jpg`, alt: "", loading: "lazy" }),
        el("span", { class: "shade" }),
        el("span", { class: "media-chip top" }, `YouTube${c.channel ? ` · ${c.channel}` : ""}`),
        ...(start ? [el("span", { class: "media-chip bottom" }, `Where it is · ${Math.floor(start / 60)}:${String(start % 60).padStart(2, "0")}`)] : []),
        el("button", { type: "button", class: "play", "aria-label": `Play the clip of ${title}`, onclick: play }, icon("play")),
      );
      media = holder;
    } else {
      media = el("div", { class: "d-banner" },
        el("span", { class: "sun" }),
        ytSearch && el("a", { class: "btn small yt", href: ytSearch, target: "_blank", rel: "noopener noreferrer" }, icon("play"), "Find videos on YouTube"),
      );
    }

    const tags: (HTMLElement | false)[] = [
      el("span", { class: "tag" }, kind?.name ?? "Secret"),
      isSecret && el("span", { class: `pill st-${info.status ?? "single"}` }, STATUS_LABEL[info.status ?? "single"]),
      el("span", { class: "tag dim" }, p?.precision === "landmark" ? "Approximate spot" : p ? "Exact spot" : "No location yet"),
      !!p && this.filter.found.has(p.id) && el("span", { class: "pill st-verified" }, "Found"),
    ];

    const sec = (label: string, ...body: (HTMLElement | string | false | null | undefined)[]) =>
      el("section", { class: "d-sec" }, el("h3", {}, label), ...body.filter((b): b is HTMLElement | string => !!b));

    const parts: (HTMLElement | false)[] = [];
    // Location
    let where = p ? [p.area, p.precision === "landmark" && p.near ? `next to ${p.near.name}` : ""].filter(Boolean).join(", ") : "";
    if (p && !where) {
      // No area in the source: name the closest named place instead.
      const place = nearby(this.data.pins.filter((x) => this.kindByKey.get(x.kind)?.group === "Places" && !x.name.startsWith("Unnamed")), p, 40, 1)[0];
      if (place) where = `About ${unitsToMetres(place.d)} m from ${place.p.name}${place.p.area ? `, ${place.p.area}` : ""}`;
    }
    parts.push(sec("Location", el("p", {}, where || (p ? "Marked on the map; the source names no area." : "Reported, but nobody has published where yet."))));
    // What it is
    const text = info.summary || p?.desc;
    if (text) parts.push(sec("What it is", el("p", {}, text),
      info.summary && p?.desc && p.desc !== info.summary ? el("p", { class: "muted" }, `Open GTA 6 Map says: ${p.desc}`) : false));
    if (info.how) parts.push(sec("How to get there", el("p", {}, info.how)));
    if (p?.real) parts.push(sec(p.realUnconfirmed ? "Real-life inspiration (unconfirmed)" : "Real-life inspiration", el("p", {}, p.real)));
    // Videos
    const moreClips = clips.slice(1);
    // The banner already offers a YouTube search when there are no clips, so this section is for clips and secrets.
    if (isSecret || clips.length) {
      parts.push(sec("Videos",
        moreClips.length ? el("div", { class: "d-clips" }, ...moreClips.map((c) =>
          el("a", { class: "clip-row", href: `https://www.youtube.com/watch?v=${encodeURIComponent(c.youtube)}&t=${Math.floor(c.start ?? 0)}s`, target: "_blank", rel: "noopener noreferrer" },
            el("img", { src: `https://i.ytimg.com/vi/${encodeURIComponent(c.youtube)}/mqdefault.jpg`, alt: "", loading: "lazy" }),
            el("span", {}, c.title ?? "Clip", c.channel ? el("small", {}, c.channel) : false),
          ))) : false,
        isSecret && !clips.length ? el("p", { class: "muted" }, "No clip yet. A clip that shows it in-game moves this to Verified.") : false,
        ytSearch && clips.length ? link(ytSearch, "More videos on YouTube ↗", "ext") : false,
      ));
    }
    if (p?.shot) parts.push(sec("Screenshot", this.sourceCard("link", "In-game screenshot", "Opens on Open GTA 6 Map", p.shot)));
    if (p?.page && p.photos) parts.push(sec("Photos", this.sourceCard("place", "In-game and real-life photos", "Opens on GTA VI Landmarks", p.page)));
    // Connected & nearby
    const related = (info.related ?? []).map((id) => this.pinById.get(id)).filter((x): x is Pin => !!x);
    if (related.length) parts.push(sec("Connected", this.pinButtons(related)));
    if (p) {
      const near = nearby(this.data.pins.filter((x) => pinVisible(x, this.filter) || x.kind === "secret"), p, NEARBY_RADIUS, 6);
      if (near.length) parts.push(sec("Nearby", this.pinButtons(near.map((n) => n.p), near.map((n) => `${unitsToMetres(n.d)} m`))));
      const notes = el("textarea", { id: "pin-notes", rows: 2, placeholder: "Saved in this browser only", maxlength: 2000 }) as HTMLTextAreaElement;
      notes.value = this.saved.notes[p.id] ?? "";
      notes.addEventListener("input", () => { notes.value.trim() ? (this.saved.notes[p.id] = notes.value) : delete this.saved.notes[p.id]; save(this.saved); });
      parts.push(sec("Your notes", notes));
    }
    parts.push(this.sourcesBlock(p, info, title));

    // Actions, with the keyboard shortcut on each button
    const msg = el("span", { class: "status-msg", role: "status" });
    const actions = el("footer", { class: "d-actions" });
    if (p) {
      const found = this.filter.found.has(p.id);
      const pinnable = this.kindByKey.get(p.kind)?.pinnable;
      actions.append(
        pinnable ? el("button", {
          type: "button", class: `btn${found ? " on" : ""}`, "aria-pressed": String(found), "data-key": "f",
          onclick: () => { found ? this.filter.found.delete(p.id) : this.filter.found.add(p.id); this.persist(); this.applyStates(); this.showDetail(p); this.renderSide(); },
        }, found ? "Found" : "Mark as found", el("kbd", {}, "F")) : "",
        el("button", { type: "button", class: "btn ghost", "data-key": "m", onclick: () => this.view.flyToPin(p) }, "On the map", el("kbd", {}, "M")),
        el("button", {
          type: "button", class: "btn ghost", "data-key": "c",
          onclick: async () => {
            const url = `${location.origin}${location.pathname}#pin=${encodeURIComponent(p.id)}`;
            try { await navigator.clipboard.writeText(url); msg.textContent = "Link copied."; } catch { msg.textContent = url; }
          },
        }, "Copy link", el("kbd", {}, "C")),
        msg,
      );
    }

    box.replaceChildren(
      el("div", { class: "d-scroll" },
        media,
        el("div", { class: "d-body" },
          el("header", { class: "d-head" },
            this.marker(kindKey, true),
            el("h2", { id: "detail-title" }, title),
            el("button", { type: "button", class: "close", "aria-label": "Close", onclick: close }, icon("x")),
          ),
          el("div", { class: "d-tags" }, ...tags.filter((t): t is HTMLElement => !!t)),
          ...parts.filter((x): x is HTMLElement => !!x),
        ),
      ),
      ...(p ? [actions] : []),
    );
    box.hidden = false;
    (box.firstElementChild as HTMLElement).scrollTop = 0;
    if (swapping) {
      box.classList.remove("swap");
      void box.offsetWidth;
      box.classList.add("swap");
    }
    this.view.refreshLabels(); // the card's height may have changed
  }

  private pinButtons(pins: Pin[], extra?: string[]) {
    return el("ul", { class: "mini-list" }, ...pins.map((x, i) =>
      el("li", {}, el("button", { type: "button", onclick: () => this.select(x, true) },
        this.marker(x.kind),
        el("span", {}, x.title ?? x.name),
        extra && el("small", {}, extra[i]),
      )),
    ));
  }

  /** One source as a card: icon, title, a line of detail, and a licence badge or an outbound arrow. The whole card is the link. */
  private sourceCard(kind: "data" | "article" | "link" | "place" | "position" | "site", title: string, sub: string, href?: string, badge?: string) {
    const ICON = { data: "db", article: "article", link: "link", place: "pin", position: "pin", site: "globe" } as const;
    const body: (HTMLElement | false)[] = [
      el("span", { class: "src-ic" }, icon(ICON[kind])),
      el("span", { class: "src-main" }, el("b", {}, title), sub ? el("small", {}, sub) : false),
      badge ? el("span", { class: "src-badge" }, badge) : href ? el("span", { class: "src-go" }, icon("ext")) : false,
    ];
    const url = href && safeUrl(href);
    return url
      ? el("a", { class: `src src-${kind}`, href: url, target: "_blank", rel: "noopener noreferrer" }, ...body)
      : el("div", { class: `src src-${kind}` }, ...body);
  }

  private sourcesBlock(p: Pin | null, info: SecretInfo & { id: string }, title: string) {
    const items: HTMLElement[] = [];
    const ds = p?.src ? this.credits.datasets.find((d) => d.id === p.src) : null;
    if (ds) items.push(this.sourceCard("data", ds.name, `Map data by ${ds.author}`, ds.repo, ds.licence));
    for (const r of info.refs ?? []) {
      const ref = this.refById.get(r);
      if (ref) items.push(this.sourceCard("article", ref.title, [ref.publisher, ref.author].filter(Boolean).join(" · "), ref.url));
    }
    for (const u of p?.links ?? []) if (safeUrl(u)) items.push(this.sourceCard("link", hostOf(u), "Linked by the map data", u));
    if (p?.page) items.push(this.sourceCard("place", "This place on GTA VI Landmarks", "Photos, notes and the exact in-game address", p.page));
    if (p?.near) {
      const nearSrc = this.credits.datasets.find((d) => d.id === this.pinById.get(p.near!.id)?.src)?.name ?? "the map data";
      items.push(this.sourceCard("position", `Placed next to “${p.near.name}”`, `The report names no exact spot, so the pin uses that place from ${nearSrc}.`));
    }

    const issue = REPO_URL
      ? `${REPO_URL}/issues/new?title=${encodeURIComponent(`Fix: ${title}`)}&body=${encodeURIComponent(`Pin: ${info.id}\n\nWhat's wrong or missing:\n\nSource or clip (link):\n`)}`
      : "";
    return el("section", { class: "d-sec d-sources" },
      el("h3", {}, "Sources"),
      items.length ? el("ul", { class: "src-list" }, ...items.map((i) => el("li", {}, i))) : el("p", { class: "muted" }, "No source listed yet."),
      issue && el("a", { class: "src-fix", href: issue, target: "_blank", rel: "noopener noreferrer" },
        icon("edit"),
        el("span", {}, el("b", {}, "Spotted a mistake or have a clip?"), el("small", {}, "Suggest a fix on GitHub")),
        icon("ext"),
      ),
    );
  }

  // ---------- dialogs ----------
  /** Dialogs fade and rise in, and fade out on close (Escape, the close button or a click on the dimmed backdrop). */
  private bindModal(dlg: HTMLDialogElement) {
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); this.closeModal(dlg); });
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg || (e.target as HTMLElement).closest("[data-close]")) this.closeModal(dlg);
    });
  }

  private openModal(dlg: HTMLDialogElement) {
    dlg.classList.remove("closing");
    if (!dlg.open) dlg.showModal();
    const body = dlg.querySelector<HTMLElement>(".m-body");
    if (body) body.scrollTop = 0;
    // Start on the main action (or the content), not on the close button.
    dlg.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true }) ?? body?.focus({ preventScroll: true });
  }

  private closeModal(dlg: HTMLDialogElement) {
    if (!dlg.open || dlg.classList.contains("closing")) return;
    const done = () => { dlg.classList.remove("closing"); dlg.close(); };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
    dlg.classList.add("closing");
    dlg.addEventListener("animationend", done, { once: true });
    setTimeout(() => dlg.classList.contains("closing") && done(), 400);
  }

  /** Jump chips over a dialog's sections; the chip for the section in view lights up. */
  private sectionNav(dlg: HTMLDialogElement, sections: { id: string; label: string }[]) {
    const body = dlg.querySelector<HTMLElement>(".m-body")!;
    const chips = sections.map((s) => el("button", {
      type: "button", class: "m-chip",
      onclick: () => body.querySelector(`#${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    }, s.label));
    dlg.querySelector(".m-nav")!.replaceChildren(...chips);
    const mark = () => {
      let on = 0;
      sections.forEach((s, i) => {
        const sec = body.querySelector<HTMLElement>(`#${s.id}`);
        if (sec && sec.offsetTop - body.offsetTop <= body.scrollTop + 48) on = i;
      });
      if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) on = sections.length - 1;
      chips.forEach((c, i) => c.setAttribute("aria-current", String(i === on)));
    };
    body.onscroll = mark;
    mark();
  }

  // ---------- quick guide ----------
  private openGuide() {
    const dlg = this.q<HTMLDialogElement>("#guide");
    if (!dlg.dataset.bound) {
      this.bindModal(dlg);
      dlg.addEventListener("close", () => { if (!this.saved.guideSeen) { this.saved.guideSeen = true; save(this.saved); } });
      dlg.dataset.bound = "1";
    }
    const touch = matchMedia("(pointer: coarse)").matches;
    const k = (key: string) => el("kbd", { class: "g-key" }, key);
    const row = (keys: HTMLElement[], text: string | (HTMLElement | string)[]) =>
      el("li", { class: "g-row" }, el("span", { class: "g-keys" }, ...keys), el("span", {}, ...(Array.isArray(text) ? text : [text])));
    const step = (n: number, ic: Parameters<typeof icon>[0], title: string, rows: HTMLElement[], note?: string) =>
      el("li", { class: "g-step" },
        el("div", { class: "g-head" }, el("span", { class: "g-n" }, String(n)), el("h3", {}, title), el("span", { class: "g-ic" }, icon(ic))),
        el("ul", { class: "g-rows" }, ...rows),
        note ? el("p", { class: "hint" }, note) : false,
      );
    const dots = STATUS_ORDER.map((st) => el("span", { class: "g-dot" }, el("span", { class: `dot st-${st}` }), STATUS_LABEL[st]));

    dlg.querySelector(".m-body")!.replaceChildren(
      el("ol", { class: "g-steps" },
        step(1, "hand", "Move around", touch
          ? [row([k("Drag")], "Slide the map"), row([k("Pinch")], "Zoom in and out"), row([k("Two fingers")], "Drag to turn and tilt"), row([k("Compass")], "Tap to face north")]
          : [row([k("Drag")], "Slide the map"), row([k("Scroll")], "Zoom in and out"), row([k("Right-drag")], "Turn and tilt (3D)"), row([k("Compass")], "Click to face north, drag to turn")],
          "2D / 3D and Day / Night sit at the bottom right."),
        step(2, "layers", "Choose what's on the map", [
          row([k("Map tab")], "Every kind of place is a row. Tap a row to show or hide it."),
          row([k("+")], "Lists every place in that layer. Tap one to fly there."),
          row([k("Show all"), k("Hide all")], "Switch every layer at once."),
          row([k("Hide found")], "Hides the places you've ticked off."),
          row([k("Hide unnamed")], "Hides buildings and places the map data has no name for."),
        ]),
        step(3, "sparkle", "Hunt secrets", [
          row([k("Secrets tab")], "Easter eggs, mysteries and myths, grouped by theme."),
          row([k("Chips")], "Filter: on the map, with video, confirmed, myths."),
          el("li", { class: "g-row g-legend" }, el("span", { class: "g-keys" }, k("Dots")), el("span", { class: "g-dots" }, ...dots)),
        ]),
        step(4, "pin", "Open a pin", [
          row([k(touch ? "Tap" : "Click")], "Any icon opens its card: where, what, videos and sources."),
          row([k("F")], "Mark it as found"),
          row([k("M")], "Fly back to it"),
          row([k("C")], "Copy a link to share"),
        ], "Found places and notes stay in this browser. Save progress (Map tab) moves them to another device."),
      ),
      el("p", { class: "g-tip" }, icon("search"), el("span", {}, "Looking for something? Press ", k("/"), " or use the search box to find any place, secret or collectible.")),
    );
    dlg.querySelector(".m-foot")!.replaceChildren(
      el("span", {}, "Fan-made map of GTA VI's Leonida."),
      el("button", { type: "button", class: "btn", "data-close": "", "data-autofocus": "" }, "Got it, show me the map"),
    );
    this.openModal(dlg);
  }

  // ---------- credits ----------
  private openCredits() {
    const dlg = this.q<HTMLDialogElement>("#credits");
    if (!dlg.dataset.bound) { this.bindModal(dlg); dlg.dataset.bound = "1"; }
    const c = this.credits;
    const pins = c.datasets.reduce((n, d) => n + d.pins, 0);

    const section = (id: string, title: string, ic: Parameters<typeof icon>[0], intro: string, ...body: (HTMLElement | false)[]) =>
      el("section", { class: "m-sec", id: `cr-${id}` }, el("h3", {}, icon(ic), title), intro ? el("p", { class: "hint" }, intro) : false, ...body);
    const changes = (repo: string, commit: string, text: string) => el("details", { class: "cr-more" },
      el("summary", {}, "What was changed"),
      el("p", {}, text),
      el("p", {}, "Pinned to commit ", link(`${repo}/tree/${commit}`, commit.slice(0, 7), "mono"), "."));
    const card = (cls: string, ic: Parameters<typeof icon>[0], name: string, href: string, author: string, licence: string, licenceUrl: string, stat: string, more: HTMLElement) =>
      el("article", { class: `cr-card ${cls}` },
        el("div", { class: "cr-top" },
          el("span", { class: "src-ic" }, icon(ic)),
          el("div", { class: "cr-name" }, link(href, name), el("small", {}, `by ${author}`)),
          link(licenceUrl, licence, "src-badge"),
        ),
        el("p", { class: "cr-stat" }, stat),
        more,
      );
    const stat = (n: number, text: string) => el("div", { class: "cr-stat-tile" }, el("b", {}, n.toLocaleString()), el("span", {}, text));
    const sw = (name: string, note: string, href: string) => el("li", {}, el("a", { href, target: "_blank", rel: "noopener noreferrer" }, name, el("small", {}, note)));

    const sections = [
      { id: "cr-data", label: "Map data" },
      { id: "cr-tiles", label: "Map tiles" },
      { id: "cr-articles", label: "Articles" },
      { id: "cr-maps", label: "Other maps" },
      { id: "cr-software", label: "Software" },
      { id: "cr-legal", label: "Disclaimer" },
    ];
    dlg.querySelector(".m-body")!.replaceChildren(
      el("div", { class: "cr-stats" },
        stat(pins, "pins from open map data"),
        stat(c.tiles.buildings, "buildings traced from the map tiles"),
        stat(c.references.length, "articles and guides cited"),
      ),
      section("data", "Map data", "db", "Places, collectibles and activities, copied only because their licences allow it.",
        el("div", { class: "cr-grid" }, ...c.datasets.map((d) =>
          card("src-data", "db", d.name, d.repo, d.author, d.licence, d.licenceUrl, `${d.pins.toLocaleString()} pins`, changes(d.repo, d.commit, d.changes))))),
      section("tiles", "Map tiles", "tiles", "The ground you fly over, in 2D and 3D.",
        el("div", { class: "cr-grid" },
          card("src-place", "tiles", c.tiles.name, c.tiles.site, c.tiles.author, c.tiles.licence, c.tiles.licenceUrl, `${c.tiles.buildings.toLocaleString()} buildings traced`,
            changes(c.tiles.repo, c.tiles.commit, `${c.tiles.changes} Building heights are estimates.`)))),
      section("articles", "Articles & guides", "article", "Where each secret was reported. Secret descriptions are written here and link back to these.",
        el("ul", { class: "src-list" }, ...c.references.map((r) =>
          el("li", {}, this.sourceCard("article", r.title, [r.publisher, r.author].filter(Boolean).join(" · "), r.url, `cited ${r.cited}×`))))),
      section("maps", "Other GTA VI maps", "globe", "Listed so you can compare. Nothing is copied from maps that don't offer an open licence.",
        el("ul", { class: "src-list" }, ...c.sites.map((s) =>
          el("li", {}, this.sourceCard("site", s.name, `${s.licence} · ${s.note}`, s.url, s.imported ? "Imported" : "Linked only"))))),
      section("software", "Software & fonts", "code", "",
        el("ul", { class: "cr-chips" },
          sw("three.js", "MIT · renders the map", "https://threejs.org"),
          sw("Tabler Icons", "MIT · interface icons", "https://tabler.io/icons"),
          sw("Barlow", "SIL OFL · text", "https://fonts.google.com/specimen/Barlow"),
          sw("Pricedown", "Typodermic · titles, if installed on your device", "https://typodermicfonts.com/pricedown/"),
        ),
        hasIconSet() && el("p", { class: "hint" }, "Map icons on this copy are a local copy of ", link("https://gta6map.city", "gta6map.city"), "'s, which follow the in-game blips. They aren't published with the site."),
      ),
      section("legal", "Disclaimer", "shield", "",
        el("div", { class: "cr-legal" },
          el("p", {}, el("b", {}, "Fan-made and unofficial. "), "Not affiliated with or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto and related names are trademarks of Take-Two Interactive."),
          el("p", {}, this.hasLogo
            ? "The Grand Theft Auto VI logo shown on this copy is their trademark too, used only to name the game. No Rockstar map art or in-game screenshots are hosted here; screenshots open on their source site."
            : "No Rockstar map art, logos or in-game screenshots are hosted here; screenshots open on their source site."),
        ),
      ),
    );
    dlg.querySelector(".m-foot")!.replaceChildren(
      el("span", {}, `Map data pinned on ${c.dataPinnedAt}`),
      el("a", { class: "mb-inline", href: AUTHOR.url, target: "_blank", rel: "noopener" }, "Made by ", el("b", {}, AUTHOR.name), icon("ext")),
    );
    this.openModal(dlg);
    this.sectionNav(dlg, sections);
  }
}
