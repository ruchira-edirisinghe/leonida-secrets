// Copies the GTA VI map tiles (gtadb.org, CC BY 4.0) into public/tiles/ from the gtadb git repository.
// gtadb asks people not to fetch live media from gtadb.org, so this uses a sparse git checkout at a pinned commit.
// Needs git. The checkout is cached in .cache/gtadb; public/tiles/ is git-ignored.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TILES } from "./sources.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CACHE = join(ROOT, ".cache", "gtadb");
const git = (...args) => execFileSync("git", ["-C", CACHE, ...args], { stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
const sparsePath = `maps/tiles/6/${TILES.set}`;

if (!existsSync(join(CACHE, ".git"))) {
  mkdirSync(CACHE, { recursive: true });
  git("init", "-q");
  git("remote", "add", "origin", TILES.repo + ".git");
}
git("sparse-checkout", "set", "--no-cone", sparsePath);
let head = "";
try { head = git("rev-parse", "HEAD"); } catch { /* empty repo */ }
if (head !== TILES.commit) {
  console.log(`Fetching ${TILES.repo} at ${TILES.commit.slice(0, 10)} (sparse: ${sparsePath}) ...`);
  git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", TILES.commit);
  git("checkout", "-q", "--force", TILES.commit);
} else {
  git("checkout", "-q", "--force", TILES.commit);
}

const src = join(CACHE, sparsePath);
const out = join(ROOT, "public", "tiles", TILES.set);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Tile files are named "{z},{y},{x}.jpg"; record the x/y range per zoom level for the viewer.
const ranges = {};
let count = 0;
for (const z of readdirSync(src).map(Number).filter((z) => z <= TILES.maxZ).sort((a, b) => a - b)) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of readdirSync(join(src, String(z)))) {
    const m = /^(\d+),(\d+),(\d+)\.jpg$/.exec(f);
    if (!m) continue;
    const y = Number(m[2]), x = Number(m[3]);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    count++;
  }
  ranges[z] = [[x0, y0], [x1, y1]];
  cpSync(join(src, String(z)), join(out, String(z)), { recursive: true });
}
writeFileSync(join(out, "meta.json"), JSON.stringify({ set: TILES.set, commit: TILES.commit, tileSize: 256, ranges }) + "\n");
console.log(`public/tiles/${TILES.set}: ${count} tiles, zoom 0-${TILES.maxZ}.`);
