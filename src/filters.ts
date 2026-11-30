import type { Pin, Status } from "./types";

export interface FilterState {
  /** Kind keys that are switched on. */
  kinds: Set<string>;
  /** Secret statuses that are switched on (applies to secret pins only). */
  statuses: Set<Status>;
  hideFound: boolean;
  found: Set<string>;
}

export function pinVisible(p: Pin, f: FilterState): boolean {
  if (!f.kinds.has(p.kind)) return false;
  if (p.kind === "secret" && p.status && !f.statuses.has(p.status)) return false;
  if (f.hideFound && f.found.has(p.id)) return false;
  return true;
}

const norm = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Ranked search over name, title, type, area and text. Every word of the query must match somewhere. */
export function searchPins(pins: Pin[], query: string, limit = 40): Pin[] {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const scored: { p: Pin; s: number }[] = [];
  for (const p of pins) {
    const title = norm(`${p.title ?? ""} ${p.name}`);
    const rest = norm(`${p.type} ${p.area} ${p.desc} ${p.summary ?? ""} ${p.real} ${(p.tags ?? []).join(" ")}`);
    let s = 0;
    let ok = true;
    for (const w of words) {
      if (title.startsWith(w)) s += 6;
      else if (title.includes(` ${w}`)) s += 4;
      else if (title.includes(w)) s += 3;
      else if (rest.includes(w)) s += 1;
      else { ok = false; break; }
    }
    if (ok) scored.push({ p, s: s + (p.kind === "secret" ? 0.5 : 0) });
  }
  scored.sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, limit).map((x) => x.p);
}

export interface KindCount {
  total: number;
  found: number;
}

export function countByKind(pins: Pin[], found: Set<string>): Map<string, KindCount> {
  const m = new Map<string, KindCount>();
  for (const p of pins) {
    const c = m.get(p.kind) ?? { total: 0, found: 0 };
    c.total++;
    if (found.has(p.id)) c.found++;
    m.set(p.kind, c);
  }
  return m;
}

/** Pins within `radius` map units of `center`, nearest first, excluding the centre pin itself. */
export function nearby(pins: Pin[], center: Pin, radius: number, limit = 12): { p: Pin; d: number }[] {
  const out: { p: Pin; d: number }[] = [];
  for (const p of pins) {
    if (p.id === center.id) continue;
    const d = Math.hypot(p.x - center.x, p.y - center.y);
    if (d <= radius) out.push({ p, d });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, limit);
}

/** 1 Open GTA 6 Map unit is about 32 in-game metres. */
export const unitsToMetres = (u: number) => Math.round(u * 32);

/** Search words for finding videos of a pin on YouTube. Unnamed places search by type and area instead. */
export function youtubeQuery(p: Pin): string {
  const name = p.title ?? p.name;
  const area = p.area.split(", ")[0] ?? "";
  const base = name.startsWith("Unnamed") ? `${p.type} ${area}` : `${name} ${area}`;
  return `GTA 6 ${base}`.replace(/\s+/g, " ").trim();
}
