// ESM-only bundles. features.js is the lazy chunk (WP-42 adds src/features/index.ts);
// until it exists an empty module keeps the size budget entry resolvable.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const entries = { core: "src/core/index.ts", full: "src/index.ts" };
if (existsSync("src/features/index.ts")) entries.features = "src/features/index.ts";
mkdirSync("dist", { recursive: true });
await build({
  entryPoints: entries,
  outdir: "dist",
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  legalComments: "none",
});
if (!entries.features) writeFileSync("dist/features.js", "export {};\n");
