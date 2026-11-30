// Refreshes the brand assets in public/ (both are committed and published with the site):
// - the Pricedown title font from this PC's installed fonts -> public/fonts/pricedown.otf
// - the game logo, if you point LOGO at it -> public/brand/logo.png (trimmed and resized with Python + Pillow)
// Neither is open-licensed; see README. Without them the site falls back to Barlow Condensed and its own sunset mark.
//
//   npm run fonts
//   LOGO="C:\path\to\logo.png" npm run fonts
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FONTS = [["Pricedown Bl.otf", "pricedown.otf"]];
const dirs = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"), process.env.WINDIR && join(process.env.WINDIR, "Fonts")].filter(Boolean);

const fontsOut = join(ROOT, "public", "fonts");
mkdirSync(fontsOut, { recursive: true });
for (const [name, dest] of FONTS) {
  const src = dirs.map((d) => join(d, name)).find(existsSync);
  if (!src) { console.log(`${name} isn't installed here; titles will use the fallback font.`); continue; }
  copyFileSync(src, join(fontsOut, dest));
  console.log(`public/fonts/${dest}`);
}

const logo = process.env.LOGO;
if (logo) {
  if (!existsSync(logo)) throw new Error(`LOGO not found: ${logo}`);
  const brandOut = join(ROOT, "public", "brand");
  mkdirSync(brandOut, { recursive: true });
  // Trim the transparent margin and keep a 256 px tall copy (sharp on high-DPI screens, small to load).
  const py = "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGBA')\nim=im.crop(im.getbbox())\nh=256\nim=im.resize((round(im.width*h/im.height),h),Image.LANCZOS)\nim.save(sys.argv[2],optimize=True)";
  execFileSync(process.platform === "win32" ? "py" : "python3", ["-I", "-c", py, logo, join(brandOut, "logo.png")], { stdio: "inherit" });
  console.log("public/brand/logo.png");
}
