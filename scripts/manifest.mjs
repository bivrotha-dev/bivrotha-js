// Pure helpers of scripts/build.mjs (kept apart so test/manifest.test.ts can run them on a fixture).

/**
 * What a page downloads for one ESM entry. `metafile` is esbuild's, `entry` the file name under
 * `dir` ("core.js"), `sizeOf(path)` gives `{ bytes, gzipBytes }` of an output path of the metafile.
 * Static chunks (import statements, followed transitively) are fetched with the entry; lazy chunks
 * (reached through `import()`, from the entry or from a static or lazy chunk) only when the feature
 * is used. Each file is gzipped on its own, as the CDN serves it, and the sizes are summed.
 */
export function entryTotals(metafile, entry, sizeOf, dir = "dist") {
  const out = metafile.outputs;
  const root = `${dir}/${entry}`;
  if (!out[root]) throw new Error(`entryTotals: ${root} is not an output of the metafile`);
  const edges = (p, kinds) =>
    (out[p]?.imports ?? [])
      .filter((i) => !i.external && kinds.includes(i.kind) && out[i.path])
      .map((i) => i.path);
  const walk = (starts, kinds, seen) => {
    const todo = [...starts];
    while (todo.length) {
      const p = todo.pop();
      for (const n of edges(p, kinds)) {
        if (seen.has(n)) continue;
        seen.add(n);
        todo.push(n);
      }
    }
  };
  const staticSet = new Set();
  walk([root], ["import-statement"], staticSet);
  staticSet.delete(root);
  const lazySet = new Set();
  const lazyStarts = [root, ...staticSet].flatMap((p) => edges(p, ["dynamic-import"]));
  for (const p of lazyStarts) if (!staticSet.has(p) && p !== root) lazySet.add(p);
  walk([...lazySet], ["import-statement", "dynamic-import"], lazySet);
  for (const p of staticSet) lazySet.delete(p);
  lazySet.delete(root);

  const rel = (p) => p.slice(dir.length + 1);
  const sum = (paths, key) => paths.reduce((n, p) => n + sizeOf(p)[key], 0);
  const stat = [...staticSet].sort();
  const lazy = [...lazySet].sort();
  return {
    chunks: stat.map(rel),
    lazyChunks: lazy.map(rel),
    totalBytes: sum([root, ...stat], "bytes"),
    totalGzipBytes: sum([root, ...stat], "gzipBytes"),
    totalWithLazyBytes: sum([root, ...stat, ...lazy], "bytes"),
    totalWithLazyGzipBytes: sum([root, ...stat, ...lazy], "gzipBytes"),
  };
}

/**
 * The type cost of each exported entry: the declaration files its import graph reaches under
 * `typesDir`. `read(file)` returns a .d.ts source or undefined when it does not exist;
 * `entries` maps an export name ("." , "./aspects") to its declaration file (relative to typesDir).
 */
export function typesGraph(entries, read, typesDir = "dist/types") {
  const spec = /(?:from|import)\s*(?:\(\s*)?["'](\.{1,2}\/[^"']*)["']/g;
  const resolve = (from, rel) => {
    const parts = from.split("/").slice(0, -1);
    for (const s of rel.split("/")) {
      if (s === "..") parts.pop();
      else if (s !== ".") parts.push(s);
    }
    const base = parts.join("/").replace(/\.(js|d\.ts)$/, "");
    return [`${base}.d.ts`, `${base}/index.d.ts`].find(
      (c) => read(`${typesDir}/${c}`) !== undefined,
    );
  };
  const result = {};
  for (const [name, start] of Object.entries(entries)) {
    const seen = new Map();
    const todo = [start];
    while (todo.length) {
      const f = todo.pop();
      if (seen.has(f)) continue;
      const src = read(`${typesDir}/${f}`);
      if (src === undefined) throw new Error(`typesGraph: ${typesDir}/${f} is missing`);
      seen.set(f, Buffer.byteLength(src));
      for (const m of src.matchAll(spec)) {
        const next = resolve(f, m[1]);
        if (next) todo.push(next);
      }
    }
    result[name] = {
      files: seen.size,
      bytes: [...seen.values()].reduce((a, b) => a + b, 0),
      list: [...seen.keys()].sort(),
    };
  }
  return result;
}
