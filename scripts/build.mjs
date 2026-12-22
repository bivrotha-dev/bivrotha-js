// ESM bundles per entry (plus dist/full.single.js, the whole full entry in one file), the script-tag
// IIFEs (bivrotha.global.js all-in-one; bivrotha.core.global.js plus one add-on file per lazy
// module) and dist/manifest.json: the published size budget and SRI hash of every file (WEB-12).
// Every JS file has a linked source map. Type declarations are emitted by
// `tsc -p tsconfig.build.json`, then scripts/types-manifest.mjs adds their sizes to the manifest.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { entryTotals } from "./manifest.mjs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const entries = {
  core: "src/core/index.ts",
  full: "src/index.ts",
  features: "src/features/index.ts",
  consent: "src/consent/index.ts",
  integrations: "src/integrations/index.ts",
  flags: "src/flags/index.ts",
  plugins: "src/plugins/index.ts",
  // storage-free embed mode for pages of other sites: no storage code is linked (MK-83)
  embed: "src/embed.ts",
  // the slot card template (also inlined into @bivrotha/widgets)
  template: "src/slots/template.ts",
  loader: "src/loader/index.ts",
  vue: "src/vue/index.ts",
  svelte: "src/svelte/index.ts",
  codegen: "src/codegen/index.ts",
  // the in-memory edge and test instance for unit tests (`@bivrotha/sdk/testing`)
  testing: "src/testing/index.ts",
  // aspect key types only (the root entry no longer re-exports them): an empty module at run time
  aspects: "src/aspects.ts",
  // adapters for init({ storage }): IndexedDB, WebExtensions storage areas, AsyncStorage-shaped objects
  storage: "src/storage/index.ts",
  // no-op build for SSR / non-browser runtimes (package.json node, react-server, worker, deno)
  server: "src/server.ts",
};
// sourcemap "linked" adds a trailing `//# sourceMappingURL=` comment (so every SRI hash changed once,
// in 0.5.0) and writes <file>.map next to each file; sourcesContent lets a debugger show the code.
const common = {
  bundle: true,
  minify: true,
  target: "es2022",
  legalComments: "none",
  sourcemap: "linked",
  sourcesContent: true,
};
mkdirSync("dist", { recursive: true });
// splitting: shared code (and the lazy features / flags / slots / overlay modules) become chunks,
// so `@bivrotha/sdk` and `@bivrotha/sdk/vue` share one copy of the SDK.
const esm = await build({
  ...common,
  entryPoints: entries,
  outdir: "dist",
  format: "esm",
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  metafile: true,
});
// The full entry as one self-contained file: the lazy modules are inlined, so it can be copied to a
// static host or a first-party proxy path on its own (docs/guides/identity.md).
await build({
  ...common,
  entryPoints: { "full.single": "src/index.ts" },
  outdir: "dist",
  format: "esm",
  splitting: false,
});
// The service-worker entry (`@bivrotha/sdk/worker`) is one self-contained file: a worker imports
// no chunk, and nothing of the page SDK (no DOM code, no auto-capture) is in it.
await build({ ...common, entryPoints: { worker: "src/worker.ts" }, outdir: "dist", format: "esm" });
// The opt-in helpers: one self-contained file each (no shared chunk), so they add nothing to the chunks of
// core and full: click ids, outbound/download/view capture, identifier hashing, PII scrub, bot check,
// consent-gated script (helpers); ConsentGate, v-track-view, v-track-click for Vue (vueComponents);
// trackView, trackClick, consentGranted for Svelte (svelteActions).
const optIn = {
  helpers: "src/helpers/index.ts",
  vueComponents: "src/vue/components.ts",
  svelteActions: "src/svelte/actions.ts",
};
await build({ ...common, entryPoints: optIn, outdir: "dist", format: "esm", splitting: false });
await build({
  ...common,
  entryPoints: { "bivrotha.global": "src/global.ts" },
  outdir: "dist",
  format: "iife",
});
// Script-tag core build: the lazy modules are separate IIFE add-ons, built first so their SRI
// hashes can be embedded in the core file (src/lazy.global.ts loads them on first use).
const addons = ["features", "flags", "slots", "overlay", "integrations"];
const addonFile = (n) => `bivrotha.${n}.global.js`;
await build({
  ...common,
  entryPoints: Object.fromEntries(
    addons.map((n) => [`bivrotha.${n}.global`, `src/addons/${n}.ts`]),
  ),
  outdir: "dist",
  format: "iife",
});
const sriOf = (buf) => `sha384-${createHash("sha384").update(buf).digest("base64")}`;
const addonSri = Object.fromEntries(
  addons.map((n) => [n, sriOf(readFileSync(`dist/${addonFile(n)}`))]),
);
await build({
  ...common,
  entryPoints: { "bivrotha.core.global": "src/global-core.ts" },
  outdir: "dist",
  format: "iife",
  define: { __BV_SRI__: JSON.stringify(addonSri) },
  plugins: [
    {
      // full.ts imports the lazy loaders from ./lazy; the core build gets the script-injecting ones
      name: "lazy-global",
      setup: (b) =>
        b.onResolve({ filter: /^\.\/lazy$/ }, () => ({ path: resolve("src/lazy.global.ts") })),
    },
  ],
});

const sizes = new Map();
const sizeOf = (path) => {
  let s = sizes.get(path);
  if (!s) {
    const buf = readFileSync(path);
    s = {
      bytes: buf.length,
      gzipBytes: gzipSync(buf, { level: 9 }).length,
      integrity: sriOf(buf),
    };
    sizes.set(path, s);
  }
  return s;
};
// One file is its own total; the core script-tag file also lists the add-ons it can pull in.
const standalone = (name, lazy = []) => {
  const own = sizeOf(`dist/${name}`);
  const extra = (k) => lazy.reduce((n, f) => n + sizeOf(`dist/${f}`)[k], 0);
  return {
    ...own,
    chunks: [],
    lazyChunks: lazy,
    totalBytes: own.bytes,
    totalGzipBytes: own.gzipBytes,
    totalWithLazyBytes: own.bytes + extra("bytes"),
    totalWithLazyGzipBytes: own.gzipBytes + extra("gzipBytes"),
  };
};

const files = {};
for (const e of Object.keys(entries)) {
  const name = `${e}.js`;
  files[name] = { ...sizeOf(`dist/${name}`), ...entryTotals(esm.metafile, name, sizeOf) };
}
files["full.single.js"] = standalone("full.single.js");
files["bivrotha.global.js"] = standalone("bivrotha.global.js");
files["worker.js"] = standalone("worker.js");
for (const e of Object.keys(optIn)) files[`${e}.js`] = standalone(`${e}.js`);
files["bivrotha.core.global.js"] = standalone(
  "bivrotha.core.global.js",
  ["features", "flags", "slots", "overlay"].map(addonFile),
);
for (const n of addons) files[addonFile(n)] = standalone(addonFile(n));
// Every chunk too, so module-preload users can pin them with SRI.
const chunks = {};
for (const out of Object.keys(esm.metafile.outputs).sort()) {
  if (out.startsWith("dist/chunks/") && out.endsWith(".js"))
    chunks[out.slice("dist/".length)] = sizeOf(out);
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
  `${JSON.stringify({ version: pkg.version, cdn, budget, files, chunks }, null, 2)}\n`,
);
console.log(
  Object.entries(files)
    .map(([n, f]) => `${n.padEnd(34)} ${String(f.gzipBytes).padStart(6)} B gz  ${f.integrity}`)
    .join("\n"),
);

// size-limit cannot list the static chunks of dist/core.js (their names are hashed), so the build
// holds the core entry, as a page downloads it (entry + static chunks, each gzipped), to its budget.
const coreLimit = 7 * 1024;
const core = files["core.js"];
// where the core's bytes are: each file of the page's download and the modules in it (minified bytes)
for (const f of ["core.js", ...core.chunks]) {
  const out = esm.metafile.outputs[`dist/${f}`];
  const own = sizeOf(`dist/${f}`);
  const mods = Object.entries(out?.inputs ?? {})
    .map(([m, i]) => [m, i.bytesInOutput])
    .filter(([, b]) => b > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([m, b]) => `${m.replace(/^src\//, "")} ${b}`)
    .join(", ");
  console.log(`core static: ${f} ${own.bytes} B, ${own.gzipBytes} B gz: ${mods}`);
}
if (core.totalGzipBytes > coreLimit)
  throw new Error(
    `core.js with its static chunks is ${core.totalGzipBytes} B gzip, over the ${coreLimit} B budget`,
  );
