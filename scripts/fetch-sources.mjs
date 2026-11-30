// Downloads each open dataset at its pinned commit into data-sources/<id>/ and records checksums in meta.json.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATASETS, rawUrl } from "./sources.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

for (const d of DATASETS) {
  const dir = join(ROOT, "data-sources", d.id);
  await mkdir(dir, { recursive: true });
  const files = {};
  for (const f of d.files) {
    const url = rawUrl(d, f);
    const res = await fetch(url, { headers: { "User-Agent": "leonida-secrets-data-fetch" } });
    if (!res.ok) throw new Error(`${d.id}/${f}: HTTP ${res.status} from ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    JSON.parse(buf.toString("utf8")); // fail early on a broken download
    await writeFile(join(dir, f), buf);
    files[f] = { bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") };
    console.log(`${d.id}/${f}  ${(buf.length / 1024).toFixed(0)} KB`);
  }
  const meta = { id: d.id, commit: d.commit, fetchedAt: new Date().toISOString(), files };
  await writeFile(join(dir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
}
console.log("Done. Now run `npm run data`.");
