import { DEFAULT_KINDS, NEARBY_RADIUS, REPO_URL } from "../config";
import { countByKind, nearby, pinVisible, searchPins, unitsToMetres, youtubeQuery, type FilterState } from "../filters";
import type { PinLayer } from "../scene/pins";
import { markerDataUrl } from "../scene/markers";
import { STATE } from "../scene/pins";
import type { MapView } from "../scene/view";
import { exportProgress, importProgress, save, type Saved } from "../store";
import { STATUS_LABEL, type Credits, type Kind, type Pin, type PinData, type SecretInfo, type Status, type Unplaced } from "../types";
import { el, hostOf, icon, link, safeUrl } from "./dom";

const STATUS_ORDER: Status[] = ["verified", "multi", "single", "myth", "debunked"];
type Tab = "secrets" | "layers" | "progress";

export class App {
  private filter: FilterState;
  private selected: Pin | null = null;
  private tab: Tab = "secrets";
  private kindByKey: Map<string, Kind>;
  private pinById: Map<string, Pin>;
  private refById: Map<string, Credits["references"][number]>;
  private markerUrls = new Map<string, string>();
  private view!: MapView;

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
      statuses: new Set((saved.statuses as Status[] | null) ?? STATUS_ORDER),
      hideFound: saved.hideFound,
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

  // ---------- persistence ----------
  private persist() {
    this.saved.found = [...this.filter.found];
    this.saved.kinds = [...this.filter.kinds];
    this.saved.statuses = [...this.filter.statuses];
    this.saved.hideFound = this.filter.hideFound;
    save(this.saved);
  }

  // ---------- map state ----------
  private applyStates() {
    const sel = this.selected?.id;
    this.layer.setStates((p) => {
      if (p.id === sel) return STATE.selected;
      if (!pinVisible(p, this.filter)) return STATE.hidden;
      return this.filter.found.has(p.id) ? STATE.found : STATE.normal;
    });
  }

  // ---------- chrome: top bar, search, map controls ----------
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
    search.addEventListener("focus", showResults);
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
      if (e.key === "/") { e.preventDefault(); search.focus(); }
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

    const tDay = this.q<HTMLButtonElement>("#theme-day"), tDusk = this.q<HTMLButtonElement>("#theme-dusk");
    const setTheme = (t: "day" | "dusk") => {
      this.saved.theme = t;
      document.documentElement.dataset.map = t;
      tDay.setAttribute("aria-pressed", String(t === "day"));
      tDusk.setAttribute("aria-pressed", String(t === "dusk"));
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "day" ? "#fffaf3" : "#1b1030");
      this.view.setTheme(t);
      save(this.saved);
    };
    tDay.addEventListener("click", () => setTheme("day"));
    tDusk.addEventListener("click", () => setTheme("dusk"));
    setTheme(this.saved.theme);

    this.q("#zoom-in").addEventListener("click", () => this.view.zoom(0.6));
    this.q("#zoom-out").addEventListener("click", () => this.view.zoom(1.6));
    this.q("#home").addEventListener("click", () => this.view.home());
    this.bindCompass();

    this.q("#open-credits").addEventListener("click", () => this.openCredits());
    this.q("#sheet-toggle").addEventListener("click", () => this.root.classList.toggle("sheet-open"));
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => { this.tab = b.dataset.tab as Tab; this.renderSide(); }),
    );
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
    const tick = () => {
      const rot = (this.view.heading() * 180) / Math.PI;
      rose.setAttribute("transform", `rotate(${rot.toFixed(2)} 50 50)`);
      // Keep the letters upright while the rose turns.
      for (const l of letters) l.setAttribute("transform", `rotate(${(-rot).toFixed(2)} ${l.getAttribute("x")} ${l.getAttribute("y")})`);
      const bearing = Math.round((((-rot) % 360) + 360) % 360) % 360;
      const tilt = Math.round((this.view.pitch() * 180) / Math.PI);
      const text = `${CARD[Math.round(bearing / 45) % 8]} ${bearing}°|${this.saved.mode === "2d" || tilt < 3 ? "Top" : `Tilt ${tilt}°`}`;
      if (text !== last) {
        last = text;
        const [b, t] = text.split("|");
        read.replaceChildren(b, el("span", { class: "tilt" }, t));
      }
      requestAnimationFrame(tick);
    };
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

  hover(p: Pin | null, x: number, y: number) {
    const tip = this.q<HTMLElement>("#tip");
    if (!p) { tip.hidden = true; return; }
    tip.replaceChildren(el("b", {}, p.title ?? p.name), el("small", {}, p.kind === "secret" && p.status ? STATUS_LABEL[p.status] : p.type));
    tip.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
    tip.hidden = false;
  }

  // ---------- sidebar ----------
  private renderSide() {
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === this.tab)));
    const body = this.q<HTMLElement>("#side-body");
    body.replaceChildren(this.tab === "secrets" ? this.secretsTab() : this.tab === "layers" ? this.layersTab() : this.progressTab());
  }

  private secretsTab(): HTMLElement {
    const secrets = this.data.pins.filter((p) => p.kind === "secret");
    const all = [...secrets, ...this.data.unplaced];
    const count = (s: Status) => all.filter((x) => (x.status ?? "single") === s).length;

    const chips = el("div", { class: "chips", role: "group", "aria-label": "Filter by status" },
      ...STATUS_ORDER.map((s) =>
        el("button", {
          type: "button", class: `chip st-${s}`, "aria-pressed": String(this.filter.statuses.has(s)),
          onclick: () => {
            this.filter.statuses.has(s) ? this.filter.statuses.delete(s) : this.filter.statuses.add(s);
            this.persist(); this.applyStates(); this.renderSide();
          },
        }, STATUS_LABEL[s], el("span", { class: "n" }, count(s))),
      ),
    );

    const onMapOff = !this.filter.kinds.has("secret");
    const sorted = secrets
      .filter((p) => this.filter.statuses.has(p.status ?? "single"))
      .sort((a, b) => STATUS_ORDER.indexOf(a.status ?? "single") - STATUS_ORDER.indexOf(b.status ?? "single") || (a.title ?? a.name).localeCompare(b.title ?? b.name));
    const unplaced = this.data.unplaced.filter((u) => this.filter.statuses.has(u.status ?? "single"));

    return el("div", { class: "tab" },
      el("p", { class: "lede" }, `${all.length} secrets, easter eggs and myths. Each one says how sure we are and where the information came from.`),
      chips,
      onMapOff && el("button", { type: "button", class: "notice", onclick: () => { this.filter.kinds.add("secret"); this.persist(); this.applyStates(); this.renderSide(); } }, "Secrets are hidden on the map. Show them"),
      el("h3", { class: "sub" }, `On the map · ${sorted.length}`),
      el("ul", { class: "list" }, ...sorted.map((p) => this.secretRow(p))),
      el("h3", { class: "sub" }, `No location yet · ${unplaced.length}`),
      el("p", { class: "hint" }, "Reported, but nobody has published where. Found one? Add it."),
      el("ul", { class: "list" }, ...unplaced.map((u) => this.unplacedRow(u))),
    );
  }

  private secretRow(p: Pin) {
    const found = this.filter.found.has(p.id);
    return el("li", {},
      el("button", { type: "button", class: `row${found ? " done" : ""}${this.selected?.id === p.id ? " on" : ""}`, onclick: () => this.select(p, true) },
        el("span", { class: `pill st-${p.status ?? "single"}` }, STATUS_LABEL[p.status ?? "single"]),
        el("span", { class: "row-title" }, p.title ?? p.name),
        el("small", {}, [p.area || p.near?.name, p.precision === "landmark" ? "approx." : ""].filter(Boolean).join(" · ")),
      ),
    );
  }

  private unplacedRow(u: Unplaced) {
    return el("li", {},
      el("button", { type: "button", class: "row", onclick: () => this.showDetail(null, u) },
        el("span", { class: `pill st-${u.status ?? "single"}` }, STATUS_LABEL[u.status ?? "single"]),
        el("span", { class: "row-title" }, u.title ?? u.id),
      ),
    );
  }

  private layersTab(): HTMLElement {
    const counts = countByKind(this.data.pins, this.filter.found);
    const groups = this.data.groups.map((g) => {
      const kinds = this.data.kinds.filter((k) => k.group === g && counts.get(k.key)?.total);
      if (!kinds.length) return null;
      const allOn = kinds.every((k) => this.filter.kinds.has(k.key));
      return el("section", { class: "group" },
        el("div", { class: "group-head" },
          el("h3", {}, g),
          el("button", {
            type: "button", class: "link-btn",
            onclick: () => { kinds.forEach((k) => (allOn ? this.filter.kinds.delete(k.key) : this.filter.kinds.add(k.key))); this.persist(); this.applyStates(); this.renderSide(); },
          }, allOn ? "Hide all" : "Show all"),
        ),
        el("div", { class: "kinds" },
          ...kinds.map((k) => {
            const c = counts.get(k.key)!;
            const id = `k-${k.key}`;
            const input = el("input", { type: "checkbox", id, checked: this.filter.kinds.has(k.key) }) as HTMLInputElement;
            input.addEventListener("change", () => { input.checked ? this.filter.kinds.add(k.key) : this.filter.kinds.delete(k.key); this.persist(); this.applyStates(); });
            return el("label", { class: "kind", for: id }, input,
              this.marker(k.key),
              el("span", { class: "k-name" }, k.name),
              el("span", { class: "k-count" }, k.pinnable && c.found ? `${c.found}/${c.total}` : c.total),
            );
          }),
        ),
      );
    });

    const hide = el("input", { type: "checkbox", id: "hide-found", checked: this.filter.hideFound }) as HTMLInputElement;
    hide.addEventListener("change", () => { this.filter.hideFound = hide.checked; this.persist(); this.applyStates(); });
    const labels = el("input", { type: "checkbox", id: "show-labels", checked: this.saved.labels }) as HTMLInputElement;
    labels.addEventListener("change", () => { this.saved.labels = labels.checked; this.view.showLabels = labels.checked; save(this.saved); });

    return el("div", { class: "tab" },
      el("div", { class: "toggles" },
        el("label", { class: "switch", for: "hide-found" }, hide, "Hide what I've found"),
        el("label", { class: "switch", for: "show-labels" }, labels, "Area names"),
      ),
      ...groups,
    );
  }

  private progressTab(): HTMLElement {
    const counts = countByKind(this.data.pins, this.filter.found);
    const trackable = this.data.kinds.filter((k) => k.pinnable && counts.get(k.key)?.total);
    let total = 0, found = 0;
    trackable.forEach((k) => { const c = counts.get(k.key)!; total += c.total; found += c.found; });
    const pct = total ? Math.round((found / total) * 100) : 0;

    const file = el("input", { type: "file", accept: "application/json,.json", id: "import-file", class: "visually-hidden" }) as HTMLInputElement;
    const status = el("p", { class: "hint", role: "status" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const r = importProgress(await f.text());
        r.found.forEach((id) => this.pinById.has(id) && this.filter.found.add(id));
        Object.assign(this.saved.notes, r.notes);
        this.persist(); this.applyStates(); this.renderSide();
        this.q<HTMLElement>("#side-body .hint[role=status]")?.replaceChildren(`Imported ${r.found.length} found places.`);
      } catch (e) {
        status.textContent = (e as Error).message;
      }
    });

    return el("div", { class: "tab" },
      el("div", { class: "big-progress" },
        el("b", {}, `${pct}%`),
        el("span", {}, `${found} of ${total} collectibles, activities and secrets found`),
        el("div", { class: "bar" }, el("i", { style: `width:${pct}%` })),
      ),
      el("ul", { class: "progress-list" },
        ...trackable.map((k) => {
          const c = counts.get(k.key)!;
          const p = Math.round((c.found / c.total) * 100);
          return el("li", {},
            this.marker(k.key),
            el("span", { class: "k-name" }, k.name),
            el("span", { class: "k-count" }, `${c.found}/${c.total}`),
            el("div", { class: "bar thin" }, el("i", { style: `width:${p}%;--c:${k.colour}` })),
          );
        }),
      ),
      el("div", { class: "actions" },
        el("button", {
          type: "button", class: "btn",
          onclick: () => {
            const blob = new Blob([exportProgress(this.saved)], { type: "application/json" });
            const a = el("a", { href: URL.createObjectURL(blob), download: `leonida-secrets-progress-${new Date().toISOString().slice(0, 10)}.json` });
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          },
        }, "Save progress file"),
        el("label", { class: "btn", for: "import-file" }, "Load progress file"), file,
      ),
      status,
      el("p", { class: "hint" }, "Progress and notes stay in this browser. Save a progress file to move them to another device."),
    );
  }

  // ---------- selection & detail ----------
  select(p: Pin | null, fly = false) {
    this.selected = p;
    this.applyStates();
    if (p) {
      if (fly) this.view.flyToPin(p);
      if (location.hash !== `#pin=${p.id}`) history.replaceState(null, "", `#pin=${encodeURIComponent(p.id)}`);
      this.showDetail(p);
    } else {
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      this.q<HTMLElement>("#detail").hidden = true;
    }
    if (this.tab === "secrets") this.renderSide();
  }

  private openFromHash() {
    const m = location.hash.match(/^#pin=(.+)$/);
    const p = m && this.pinById.get(decodeURIComponent(m[1]));
    if (p && p.id !== this.selected?.id) {
      if (!pinVisible(p, this.filter)) { this.filter.kinds.add(p.kind); this.filter.statuses.add(p.status ?? "single"); this.filter.hideFound = false; }
      this.select(p, true);
    }
  }

  private showDetail(p: Pin | null, unplaced?: Unplaced) {
    const box = this.q<HTMLElement>("#detail");
    const info: SecretInfo & { id: string } = p ?? unplaced!;
    const kindKey = p?.kind ?? "secret";
    const kind = this.kindByKey.get(kindKey);
    const isSecret = !p || p.kind === "secret";
    const title = info.title ?? p?.name ?? "";
    const clips = info.clips ?? [];
    const close = () => (p ? this.select(null) : (box.hidden = true));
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
    if (p?.shot) parts.push(sec("Screenshot", link(p.shot, "View it on Open GTA 6 Map ↗", "ext")));
    if (p?.page && p.photos) parts.push(sec("Photos", link(p.page, "In-game and real-life photos on GTA VI Landmarks ↗", "ext")));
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
          onclick: () => { found ? this.filter.found.delete(p.id) : this.filter.found.add(p.id); this.persist(); this.applyStates(); this.showDetail(p); if (this.tab !== "layers") this.renderSide(); },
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

  private sourcesBlock(p: Pin | null, info: SecretInfo & { id: string }, title: string) {
    const items: HTMLElement[] = [];
    const ds = p?.src ? this.credits.datasets.find((d) => d.id === p.src) : null;
    if (ds) items.push(el("li", {}, link(ds.repo, ds.name), ` by ${ds.author} · `, link(ds.licenceUrl, ds.licence)));
    for (const r of info.refs ?? []) {
      const ref = this.refById.get(r);
      if (ref) items.push(el("li", {}, link(ref.url, ref.title), ` · ${ref.author ? `${ref.author}, ` : ""}${ref.publisher}`));
    }
    for (const u of p?.links ?? []) if (safeUrl(u)) items.push(el("li", {}, link(u, hostOf(u))));
    if (p?.page) items.push(el("li", {}, link(p.page, "This place on GTA VI Landmarks")));
    if (p?.near) {
      const nearSrc = this.credits.datasets.find((d) => d.id === this.pinById.get(p.near!.id)?.src)?.name ?? "the map data";
      items.push(el("li", {}, `Position: next to “${p.near.name}” from ${nearSrc}`));
    }

    const issue = REPO_URL
      ? `${REPO_URL}/issues/new?title=${encodeURIComponent(`Fix: ${title}`)}&body=${encodeURIComponent(`Pin: ${info.id}\n\nWhat's wrong or missing:\n\nSource or clip (link):\n`)}`
      : "";
    return el("section", { class: "d-sec d-sources" },
      el("h3", {}, "Sources"),
      el("ul", {}, ...items),
      issue && link(issue, "Suggest a fix or add a clip ↗", "ext"),
    );
  }

  // ---------- credits ----------
  private openCredits() {
    const dlg = this.q<HTMLDialogElement>("#credits");
    const c = this.credits;
    dlg.querySelector(".credits-body")!.replaceChildren(
      el("p", {}, "This map only copies data whose licence allows it, and credits every source. Text for secrets is written here; facts link back to where they were reported."),
      el("h3", {}, "Map data"),
      ...c.datasets.map((d) => el("div", { class: "credit" },
        el("b", {}, link(d.repo, d.name)), ` by ${d.author}. `, link(d.licenceUrl, d.licence), `. ${d.pins.toLocaleString()} pins.`,
        el("br"), el("small", {}, `Pinned to commit `, link(`${d.repo}/tree/${d.commit}`, d.commit.slice(0, 7)), `. Changes: ${d.changes}`),
      )),
      el("h3", {}, "Map tiles"),
      el("div", { class: "credit" },
        el("b", {}, link(c.tiles.site, c.tiles.name)), ` by ${c.tiles.author}. `, link(c.tiles.licenceUrl, c.tiles.licence),
        `. The 3D ground, and the ${c.tiles.buildings.toLocaleString()} building footprints traced from it.`,
        el("br"), el("small", {}, `Pinned to commit `, link(`${c.tiles.repo}/tree/${c.tiles.commit}`, c.tiles.commit.slice(0, 7)), `. Changes: ${c.tiles.changes} Building heights are estimates.`),
      ),
      el("h3", {}, "Articles and guides cited for secrets"),
      el("ul", { class: "ref-list" }, ...c.references.map((r) => el("li", {}, link(r.url, r.title), ` · ${r.author ? `${r.author}, ` : ""}${r.publisher} · cited ${r.cited}×`))),
      el("h3", {}, "Other GTA VI maps"),
      el("p", { class: "hint" }, "Listed so you can compare. Nothing is copied from maps that don't offer an open licence."),
      el("ul", { class: "ref-list" }, ...c.sites.map((s) => el("li", {}, link(s.url, s.name), ` · ${s.licence} · ${s.imported ? "imported" : "not copied"}. ${s.note}`))),
      el("h3", {}, "Software"),
      el("p", {}, link("https://threejs.org", "three.js"), " (MIT) renders the 3D map. Marker icons are drawn from ", link("https://tabler.io/icons", "Tabler Icons"), " (MIT). Text is set in ", link("https://fonts.google.com/specimen/Barlow", "Barlow"), " (SIL Open Font License)."),
      el("h3", {}, "Disclaimer"),
      el("p", { class: "hint" }, "Fan-made and unofficial. Not affiliated with or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto and related names are trademarks of Take-Two Interactive. No Rockstar map art, logos or in-game screenshots are hosted here; screenshots open on their source site."),
      el("p", { class: "hint" }, `Map data pinned on ${c.dataPinnedAt}.`),
    );
    dlg.showModal();
  }
}
