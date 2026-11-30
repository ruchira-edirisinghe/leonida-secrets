// Copies the display font used for main titles into public/fonts/ (git-ignored) from this PC's installed fonts.
// The font isn't open-licensed, so it's never committed; without it the titles fall back to Barlow Condensed.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FILES = [["Vipnagorgialla Bd.otf", "vipnagorgialla-bold.otf"]];
const dirs = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"), process.env.WINDIR && join(process.env.WINDIR, "Fonts")].filter(Boolean);
const out = join(ROOT, "public", "fonts");
mkdirSync(out, { recursive: true });
for (const [name, dest] of FILES) {
  const src = dirs.map((d) => join(d, name)).find(existsSync);
  if (!src) { console.log(`${name} isn't installed here; titles will use the fallback font.`); continue; }
  copyFileSync(src, join(out, dest));
  console.log(`public/fonts/${dest}`);
}
