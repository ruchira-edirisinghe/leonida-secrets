// Per-browser progress, notes and preferences. Storage can be blocked (private mode), so every access is guarded.
const KEY = "leonida-secrets:v1";

export interface Saved {
  found: string[];
  notes: Record<string, string>;
  kinds: string[] | null;
  secretView: string;
  hideFound: boolean;
  /** Hide places without a name (on by default: about 3,400 unnamed buildings and shops clutter the map). */
  hideUnnamed: boolean;
  mode: "3d" | "2d";
  time: "day" | "night";
  labels: boolean;
  /** The left panel is folded away (desktop) or the sheet is down (phones). */
  panelCollapsed: boolean;
  /** The quick guide has been shown once (it opens by itself on the first visit). */
  guideSeen: boolean;
}

const DEFAULTS: Saved = {
  found: [],
  notes: {},
  kinds: null,
  secretView: "all",
  hideFound: false,
  hideUnnamed: true,
  mode: "3d",
  time: "day",
  labels: true,
  panelCollapsed: false,
  guideSeen: false,
};

export function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

let timer: number | undefined;
export function save(s: Saved): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* storage unavailable: progress lasts for this visit only */
    }
  }, 150);
}

/** Progress file for backup or moving to another device. */
export function exportProgress(s: Saved): string {
  return JSON.stringify({ app: "leonida-secrets", version: 1, found: s.found, notes: s.notes }, null, 2);
}

export function importProgress(text: string): Pick<Saved, "found" | "notes"> {
  const j = JSON.parse(text);
  if (j?.app !== "leonida-secrets" || !Array.isArray(j.found)) throw new Error("This isn't a Leonida Secrets progress file.");
  const notes: Record<string, string> = {};
  for (const [k, v] of Object.entries(j.notes ?? {})) if (typeof v === "string") notes[k] = v.slice(0, 2000);
  return { found: j.found.filter((x: unknown) => typeof x === "string"), notes };
}
