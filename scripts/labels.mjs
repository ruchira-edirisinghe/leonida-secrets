// Map labels, from big to small: regions, counties, towns, districts, landmarks and named places.
//
// Area names come from the in-game addresses in GTA VI Landmarks ("Name, District, Town"): every landmark adds its
// spot to each area in its address, so an area's label sits where its landmarks are (the median spot, which ignores
// strays). An area listed under another one ("Little Cuba, Vice City") is a district. Towns that Open GTA 6 Map
// marks as a City / Town keep that pin's spot, and its region landmarks (Leonida Keys, Grassrivers...) become regions.

/** Kinds in drawing priority: a smaller label never hides a bigger one. */
export const LABEL_KINDS = ["region", "county", "town", "district", "landmark", "place"];

const STREET = /\b(St|Ave|Dr|Blvd|Rd|Cswy|Cir|Route|Hwy|Ln|Way|Pkwy|Ct|Pl|Ter|Trl|US-\d+|Interstate \d+)\b|^(NE|NW|SE|SW) /;
// Address parts that aren't areas worth a label.
const NOT_AREAS = new Set(["Leonida", "Prison", "Lot", "Mid"]);
const REGIONS = new Set(["Leonida Keys", "Grassrivers", "Mount Kalaga National Park"]);
// Facilities named in addresses read better at district size.
const FACILITY = /\b(Airport|Raceway|Airfield|Park|Base)\b/;
/** Place types not worth a name on the map (there are hundreds and they say nothing about where you are). */
const SKIP_PLACE_TYPES = new Set(["Bus stop", "ATM", "EV charger"]);
/** Place types named first when space is short. */
const PLACE_RANK = ["Airport", "Hotel", "Marina", "Hospital", "Police station", "Fire station", "Train station", "Station", "Government",
  "Leisure", "Natural feature", "Safehouse", "Restaurant", "Bar", "Retail", "Building"];
const MIN_LANDMARKS = 3;

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r1 = (n) => Math.round(n * 10) / 10;

/**
 * @param {{name: string, type: string, area: string, x: number, y: number, src: string|null, kind: string}[]} pins
 * @param {Map<string, string>} groupOf kind key -> layer group
 * @returns {{name: string, x: number, y: number, kind: string, w: number}[]} w: weight, bigger is named first
 */
export function buildLabels(pins, groupOf) {
  const out = [];
  const taken = new Set();
  const add = (name, x, y, kind, w) => { taken.add(name); out.push({ name, x: r1(x), y: r1(y), kind, w }); };

  // Regions and towns from Open GTA 6 Map's own pins.
  for (const p of pins) {
    if (p.src !== "open-gta6-map") continue;
    if (p.type === "Landmark" && REGIONS.has(p.name)) add(p.name, p.x, p.y, "region", 1000);
    if (p.type === "City / Town" && !taken.has(p.name)) add(p.name, p.x, p.y, p.name === "Vice City" ? "region" : "town", 900);
  }

  // Areas from GTA VI Landmarks addresses.
  const spots = new Map();
  const parents = new Map();
  for (const p of pins) {
    if (p.src !== "gtadb" || !p.area) continue;
    const parts = p.area.split(", ").filter((s) => s && !STREET.test(s) && !NOT_AREAS.has(s) && !/[?\d]/.test(s));
    parts.forEach((n, i) => {
      if (!spots.has(n)) { spots.set(n, []); parents.set(n, new Map()); }
      spots.get(n).push([p.x, p.y]);
      const up = parts[i + 1] ?? "";
      parents.get(n).set(up, (parents.get(n).get(up) ?? 0) + 1);
    });
  }
  for (const [name, pts] of spots) {
    if (pts.length < MIN_LANDMARKS || taken.has(name)) continue;
    const [[up]] = [...parents.get(name)].sort((a, b) => b[1] - a[1]);
    const county = /County$/.test(name);
    let x, y;
    if (county) {
      // Counties are wide and their landmarks bunch up in towns, so use the middle of the central 80%.
      const xs = pts.map((q) => q[0]).sort((a, b) => a - b), ys = pts.map((q) => q[1]).sort((a, b) => a - b);
      const lo = Math.floor(pts.length * 0.1), hi = Math.ceil(pts.length * 0.9) - 1;
      x = (xs[lo] + xs[hi]) / 2;
      y = (ys[lo] + ys[hi]) / 2;
    } else {
      x = median(pts.map((q) => q[0]));
      y = median(pts.map((q) => q[1]));
    }
    const kind = county ? "county" : up || FACILITY.test(name) ? "district" : "town";
    add(name, x, y, kind, pts.length);
  }

  // A shorter name next to a longer one that contains it is the same area ("Decor District", "Vice Decor District").
  for (const a of [...out]) {
    const twin = out.find((b) => b !== a && b.name.includes(a.name) && Math.hypot(a.x - b.x, a.y - b.y) < 8);
    if (twin && a.kind === twin.kind && a.w <= twin.w) out.splice(out.indexOf(a), 1);
  }

  // Landmarks and named places, one label per name per spot.
  const near = new Map();
  const seenNear = (name, x, y) => (near.get(name) ?? []).some(([a, b]) => Math.hypot(a - x, b - y) < 4);
  for (const p of pins) {
    if (groupOf.get(p.kind) !== "Places" || p.name.startsWith("Unnamed") || taken.has(p.name) || seenNear(p.name, p.x, p.y)) continue;
    const landmark = p.type === "Landmark";
    if (!landmark && SKIP_PLACE_TYPES.has(p.type)) continue;
    near.set(p.name, [...(near.get(p.name) ?? []), [p.x, p.y]]);
    const rank = PLACE_RANK.indexOf(p.type);
    out.push({ name: p.name, x: r1(p.x), y: r1(p.y), kind: landmark ? "landmark" : "place", w: landmark ? 100 : rank < 0 ? 1 : 50 - rank });
  }

  return out.sort((a, b) => LABEL_KINDS.indexOf(a.kind) - LABEL_KINDS.indexOf(b.kind) || b.w - a.w || a.name.localeCompare(b.name));
}
