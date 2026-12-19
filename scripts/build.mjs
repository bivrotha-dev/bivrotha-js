// ESM bundles per entry, one IIFE for script tags, then dist/manifest.json: the published size
// budget and SRI hash of every file (WEB-12). Type declarations are emitted by `tsc -p tsconfig.build.json`.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const entries = {
  core: "src/core/index.ts",
  full: "src/index.ts",
  features: "src/features/index.ts",
  consent: "src/consent/index.ts",
  integrations: "src/integrations/index.ts",
  flags: "src/flags/index.ts",
  plugins: "src/plugins/index.ts",
  // the slot card template (also inlined into @bivrotha/widgets)
  template: "src/slots/template.ts",
  loader: "src/loader/index.ts",
  vue: "src/vue/index.ts",
  svelte: "src/svelte/index.ts",
  codegen: "src/codegen/index.ts",
  // no-op build for SSR / non-browser runtimes (package.json node, react-server, worker, deno)
  server: "src/server.ts",
};
const common = { bundle: true, minify: true, target: "es2022", legalComments: "none" };
mkdirSync("dist", { recursive: true });
// splitting: shared code (and the lazy features / flags / slots / overlay modules) become chunks,
// so `@bivrotha/sdk` and `@bivrotha/sdk/vue` share one copy of the SDK.
await build({
  ...common,
  entryPoints: entries,
  outdir: "dist",
  format: "esm",
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
});
// The service-worker entry (`@bivrotha/sdk/worker`) is one self-contained file: a worker imports
// no chunk, and nothing of the page SDK (no DOM code, no auto-capture) is in it.
await build({ ...common, entryPoints: { worker: "src/worker.ts" }, outdir: "dist", format: "esm" });
await build({
  ...common,
  entryPoints: { "bivrotha.global": "src/global.ts" },
  outdir: "dist",
  format: "iife",
});

const files = {};
for (const name of [
  ...Object.keys(entries).map((e) => `${e}.js`),
  "worker.js",
  "bivrotha.global.js",
]) {
  const buf = readFileSync(`dist/${name}`);
  files[name] = {
    bytes: buf.length,
    gzipBytes: gzipSync(buf, { level: 9 }).length,
    integrity: `sha384-${createHash("sha384").update(buf).digest("base64")}`,
  };
}
const cdn = `https://cdn.jsdelivr.net/npm/@bivrotha/sdk@${pkg.version}/dist`;
// The published budget: the .size-limit.json limits (gzip) CI enforces, shipped with every release.
const budget = JSON.parse(readFileSync(".size-limit.json", "utf8")).map((b) => ({
  name: b.name,
  path: b.path,
  gzipLimit: b.limit,
}));
writeFileSync(
  "dist/manifest.json",
  `${JSON.stringify({ version: pkg.version, cdn, budget, files }, null, 2)}\n`,
);
console.log(
  Object.entries(files)
    .map(([n, f]) => `${n.padEnd(22)} ${String(f.gzipBytes).padStart(6)} B gz  ${f.integrity}`)
    .join("\n"),
);
