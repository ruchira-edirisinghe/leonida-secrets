// Builds public/data/*.json from the raw open datasets (data-sources/) and the curated files in data/.
// Run `npm run fetch-data` once first. Fails loudly on anything that would show wrong credit or a broken pin.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATASETS } from "./sources.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "public", "data");
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const STATUSES = ["verified", "multi", "single", "myth", "debunked"];

// ---------- helpers ----------
const r2 = (n) => Math.round(n * 100) / 100;

/** Douglas–Peucker line simplification. */
function simplify(points, tol) {
  if (points.length <= 2) return points.map(([x, y]) => [r2(x), r2(y)]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-12;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      let t = ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > t2) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push([r2(points[i][0]), r2(points[i][1])]);
  return out;
}

const ringArea = (ring) => {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s / 2);
};
const simplifyPoly = (rings, tol, minArea) =>
  rings.map((r) => simplify(r, tol)).filter((r, i) => r.length >= 4 && (i === 0 || ringArea(r) >= minArea));

/** Small deterministic hash -> [0,1). */
const hash01 = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
};

// ---------- load ----------
const ds = DATASETS[0];
const SRC = join("data-sources", ds.id);
for (const f of ds.files) {
  if (!existsSync(join(ROOT, SRC, f))) {
    console.error(`Missing ${SRC}/${f}. Run \`npm run fetch-data\` first.`);
    process.exit(1);
  }
}
const meta = read(join(SRC, "meta.json"));
if (meta.commit !== ds.commit) {
  console.error(`data-sources/${ds.id} is from ${meta.commit}, but sources.mjs pins ${ds.commit}. Run \`npm run fetch-data\`.`);
  process.exit(1);
}
const locations = read(join(SRC, "locations.json"));
const places = read(join(SRC, "places.json"));
const categories = read(join(SRC, "categories.json"));
const land = read(join(SRC, "land.json"));
const surface = read(join(SRC, "surface.json"));
const roads = read(join(SRC, "roads.json"));
const rails = read(join(SRC, "rails.json"));
const labels = read(join(SRC, "labels.json"));
const districts = read(join(SRC, "districts.json"));
const { secrets } = read("data/secrets.json");
const { references } = read("data/references.json");
const { sites } = read("data/related-sites.json");

const errors = [];
const fail = (m) => errors.push(m);

// ---------- categories ----------
const kinds = [
  { key: "secret", name: "Secrets & myths", colour: "#ff5e8a", icon: "👁️", group: "Secrets", pinnable: true },
  ...categories.kinds,
];
const kindKeys = new Set(kinds.map((k) => k.key));
const groups = ["Secrets", ...categories.groups];

// ---------- pins ----------
const isEasterEgg = (l) => l.type === "Easter Egg" || l.id.startsWith("easter-egg-");
const pins = [];
const byId = new Map();
const addPin = (p) => {
  if (byId.has(p.id)) fail(`Duplicate pin id ${p.id}`);
  byId.set(p.id, p);
  pins.push(p);
};

for (const l of locations) {
  if (!kindKeys.has(l.kind)) fail(`Unknown kind ${l.kind} on ${l.id}`);
  const secret = isEasterEgg(l);
  addPin({
    id: l.id,
    kind: secret ? "secret" : l.kind,
    ...(secret ? { origKind: l.kind, status: "single", precision: "exact" } : {}),
    x: r2(l.x),
    y: r2(l.y),
    name: l.name,
    type: secret ? "Easter egg" : l.type,
    desc: l.description || "",
    area: l.area || "",
    shot: l.screenshot ? ds.screenshotBase + l.screenshot : null,
    real: l.real_life || "",
    links: l.source_urls || [],
    src: ds.id,
  });
}
for (const p of places) {
  if (!kindKeys.has(p.kind)) fail(`Unknown kind ${p.kind} on place ${p.id}`);
  addPin({
    id: p.id,
    kind: p.kind,
    x: r2(p.x),
    y: r2(p.y),
    name: p.name,
    type: categories.kinds.find((k) => k.key === p.kind)?.name ?? p.kind,
    desc: p.service || "",
    area: p.area || "",
    shot: null,
    real: p.real_life || "",
    links: p.source_urls || [],
    src: ds.id,
  });
}

// ---------- curated secrets ----------
const refIds = new Set(references.map((r) => r.id));
const secretIds = new Set();
const unplaced = [];
for (const s of secrets) {
  if (secretIds.has(s.id)) fail(`Duplicate secret id ${s.id}`);
  secretIds.add(s.id);
  if (!STATUSES.includes(s.status)) fail(`Secret ${s.id}: bad status ${s.status}`);
  if (!s.refs?.length && s.status !== "verified") fail(`Secret ${s.id}: needs at least one reference`);
  for (const r of s.refs ?? []) if (!refIds.has(r)) fail(`Secret ${s.id}: unknown reference ${r}`);
  for (const r of s.related ?? []) if (!byId.has(r)) fail(`Secret ${s.id}: unknown related pin ${r}`);
  for (const c of s.clips ?? []) if (!/^[\w-]{11}$/.test(c.youtube ?? "")) fail(`Secret ${s.id}: bad YouTube id ${c.youtube}`);

  const curated = {
    title: s.title,
    status: s.status,
    summary: s.summary,
    how: s.how ?? "",
    tags: s.tags ?? [],
    refs: s.refs ?? [],
    clips: s.clips ?? [],
    related: s.related ?? [],
    secretId: s.id,
  };

  if (!s.anchor) { unplaced.push({ id: s.id, ...curated }); continue; }
  const targetId = s.anchor.pin ?? s.anchor.near;
  const target = byId.get(targetId);
  if (!target) { fail(`Secret ${s.id}: anchor ${targetId} not found`); continue; }

  if (s.anchor.pin) {
    // Upgrade the dataset pin in place; it keeps its dataset credit.
    Object.assign(target, { kind: "secret", origKind: target.origKind ?? target.kind, precision: "exact", ...curated, type: "Easter egg" });
  } else {
    // A new pin beside a landmark. Offset a little so both stay clickable.
    const a = hash01(s.id) * Math.PI * 2;
    addPin({
      id: `s-${s.id}`,
      kind: "secret",
      x: r2(target.x + Math.cos(a) * 1.4),
      y: r2(target.y + Math.sin(a) * 1.4),
      name: s.title,
      type: "Secret",
      desc: "",
      area: target.area,
      shot: null,
      real: "",
      links: [],
      src: null,
      precision: "landmark",
      near: { id: target.id, name: target.name },
      ...curated,
    });
  }
}

// ---------- bounds check ----------
for (const p of pins) if (!(p.x >= 0 && p.x <= 1024 && p.y >= 0 && p.y <= 1024)) fail(`Pin ${p.id} out of bounds (${p.x}, ${p.y})`);

if (errors.length) {
  console.error(`Data check failed (${errors.length}):\n- ` + errors.join("\n- "));
  process.exit(1);
}

// ---------- world geometry ----------
const VICE = [[503.9, 489.7], [558.6, 485.3]];
const world = {
  units: "Open GTA 6 Map units: 0..1024, x east, y south. 1 unit ≈ 32 in-game metres.",
  land: land.map((poly) => simplifyPoly(poly, 0.06, 0.4)).filter((p) => p.length),
  surface: {},
  buildings: [],
  roads: {},
  rails: rails.features.map((f) => simplify(f.geometry.coordinates, 0.08)),
  labels,
  districts: districts.map((d) => ({ name: d.name, x: d.x, y: d.y })),
};
for (const f of surface.features) {
  const layer = f.properties.layer;
  if (layer === "building") {
    const rings = simplifyPoly(f.geometry.coordinates, 0.02, 0.01);
    if (!rings.length) continue;
    const outer = rings[0];
    const cx = outer.reduce((s, p) => s + p[0], 0) / outer.length;
    const cy = outer.reduce((s, p) => s + p[1], 0) / outer.length;
    const area = ringArea(outer);
    const dCore = Math.min(...VICE.map(([x, y]) => Math.hypot(cx - x, cy - y)));
    const core = 1 + 5.5 * Math.exp(-((dCore / 16) ** 2));
    const base = Math.min(1.1, 0.22 + Math.sqrt(area) * 0.09);
    const h = r2(Math.max(0.15, base * core * (0.65 + 0.7 * hash01(`${cx},${cy}`))));
    world.buildings.push({ rings, h });
  } else {
    (world.surface[layer] ??= []).push(simplifyPoly(f.geometry.coordinates, 0.06, 0.05));
  }
}
for (const f of roads.features) {
  const k = f.properties.kind ?? "minor";
  (world.roads[k] ??= []).push(simplify(f.geometry.coordinates, k === "highway" ? 0.05 : 0.08));
}

// ---------- credits ----------
const citeCount = Object.fromEntries(references.map((r) => [r.id, 0]));
for (const s of secrets) for (const r of s.refs ?? []) citeCount[r]++;
const credits = {
  builtAt: new Date().toISOString(),
  datasets: DATASETS.map((d) => ({
    id: d.id, name: d.name, author: d.author, repo: d.repo, site: d.site, licence: d.licence,
    licenceUrl: d.licenceUrl, credit: d.credit, commit: d.commit, changes: d.changes,
    pins: pins.filter((p) => p.src === d.id).length,
  })),
  references: references.map((r) => ({ ...r, cited: citeCount[r.id] })),
  sites,
};

// ---------- write ----------
mkdirSync(OUT, { recursive: true });
const write = (name, obj) => {
  const s = JSON.stringify(obj);
  writeFileSync(join(OUT, name), s);
  console.log(`public/data/${name}  ${(s.length / 1024).toFixed(0)} KB`);
};
write("pins.json", { groups, kinds, pins, unplaced });
write("world.json", world);
write("credits.json", credits);
const sc = pins.filter((p) => p.kind === "secret");
console.log(`${pins.length} pins (${sc.length} secrets on the map, ${unplaced.length} without a location), ${world.buildings.length} buildings.`);
