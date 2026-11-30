// Tiny element builder. Text always goes in as textContent: pin data comes from third-party datasets.
type Child = Node | string | number | false | null | undefined;
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") e.className = String(v);
    else if (v === true) e.setAttribute(k, "");
    else e.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== false && c !== null && c !== undefined) e.append(c instanceof Node ? c : String(c));
  return e;
}

/** Only http(s) links are rendered as links. */
export function safeUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function link(href: string, text: string, cls = ""): HTMLElement {
  const u = safeUrl(href);
  if (!u) return el("span", { class: cls }, text);
  return el("a", { href: u, target: "_blank", rel: "noopener noreferrer", class: cls }, text);
}

export const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

const ICON_SVG: Record<string, string> = {
  play: '<path d="M7 4v16l13 -8z" fill="currentColor" stroke="none"/>',
  x: '<path d="M18 6l-12 12M6 6l12 12"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
};

/** A small inline UI icon (fixed markup from the table above, never data). */
export function icon(name: keyof typeof ICON_SVG): SVGSVGElement {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_SVG[name]}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}
