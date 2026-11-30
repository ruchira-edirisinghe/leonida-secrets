import type { Pin, SecretInfo } from "./types";

/** Quick views of the secrets list; they also decide which secret pins the map shows. */
export const SECRET_VIEWS = ["all", "map", "video", "confirmed", "myth"] as const;
export type SecretView = (typeof SECRET_VIEWS)[number];

export interface FilterState {
  /** Kind keys that are switched on. */
  kinds: Set<string>;
  /** Which secrets to show (applies to secret pins only). */
  secretView: SecretView;
  hideFound: boolean;
  /** Hide places the data has no name for ("Unnamed building (like ...)"), mostly buildings. */
  hideUnnamed: boolean;
  found: Set<string>;
}

/** Places the data has no name for are called "Unnamed <type> (like <similar place>)". */
export const isUnnamed = (p: Pin) => p.name.startsWith("Unnamed");

/** Does a secret fit a quick view? `placed` is false for secrets nobody has located yet. */
export function secretMatches(s: SecretInfo, placed: boolean, view: SecretView): boolean {
  const status = s.status ?? "single";
  switch (view) {
    case "map": return placed;
    case "video": return !!s.clips?.length;
    case "confirmed": return status === "verified" || status === "multi";
    case "myth": return status === "myth" || status === "debunked";
    default: return true;
  }
}

export const SECRET_GROUPS = ["Mysteries & creatures", "Easter eggs & references", "Hidden places & loot", "Myths & theories"] as const;
export type SecretGroup = (typeof SECRET_GROUPS)[number];

const CREATURE_TAGS = ["creature", "supernatural", "aliens", "creepy", "animal"];
const REFERENCE_TAGS = ["reference", "gta-history", "rockstar-history", "meta", "joke"];
const LOOT_TAGS = ["reward", "trophy", "puzzle", "questline"];
const CREATURE_WORDS = /\b(ghost|haunted|possessed|satan|alien|ufo|spaceship|skunk ape|cult|stalker|skeleton|mutant|mutated|kraken|llorona)\b/i;
const PLACE_WORDS = /\b(underwater|sunken|facility|submarine|semi-submersible|basement|bunker|lab|warehouse|garage|shed|mineshaft)\b/i;

/** Sorts a secret into one of the panel's groups, from its status, curated tags and name. */
export function secretGroup(s: SecretInfo & { name?: string }): SecretGroup {
  const tags = s.tags ?? [];
  const has = (list: string[]) => tags.some((t) => list.includes(t));
  const name = s.title ?? s.name ?? "";
  if (s.status === "myth" || s.status === "debunked" || tags.includes("theory")) return "Myths & theories";
  if (has(CREATURE_TAGS)) return "Mysteries & creatures";
  if (has(REFERENCE_TAGS)) return "Easter eggs & references";
  if (has(LOOT_TAGS)) return "Hidden places & loot";
  if (CREATURE_WORDS.test(name)) return "Mysteries & creatures";
  if (PLACE_WORDS.test(name)) return "Hidden places & loot";
  return "Easter eggs & references";
}

export function pinVisible(p: Pin, f: FilterState): boolean {
  if (!f.kinds.has(p.kind)) return false;
  if (p.kind === "secret" && !secretMatches(p, true, f.secretView)) return false;
  if (f.hideFound && f.found.has(p.id)) return false;
  if (f.hideUnnamed && isUnnamed(p)) return false;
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
