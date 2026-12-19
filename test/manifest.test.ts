import { describe, expect, it } from "vitest";
import { entryTotals, typesGraph } from "../scripts/manifest.mjs";

// A metafile as esbuild writes it for the ESM build: core and full share chunk a; full pulls b
// statically through a and loads c (which itself imports d) with import(); an external is ignored.
const metafile = {
  outputs: {
    "dist/core.js": { imports: [{ path: "dist/chunks/a.js", kind: "import-statement" }] },
    "dist/full.js": {
      imports: [
        { path: "dist/chunks/a.js", kind: "import-statement" },
        { path: "dist/chunks/c.js", kind: "dynamic-import" },
        { path: "left-pad", kind: "import-statement", external: true },
      ],
    },
    "dist/chunks/a.js": {
      imports: [
        { path: "dist/chunks/b.js", kind: "import-statement" },
        { path: "dist/chunks/e.js", kind: "dynamic-import" },
      ],
    },
    "dist/chunks/b.js": { imports: [] },
    "dist/chunks/c.js": { imports: [{ path: "dist/chunks/d.js", kind: "import-statement" }] },
    "dist/chunks/d.js": { imports: [] },
    "dist/chunks/e.js": { imports: [{ path: "dist/chunks/b.js", kind: "import-statement" }] },
    "dist/core.js.map": {},
  },
};
const bytes: Record<string, number> = {
  "dist/core.js": 10,
  "dist/full.js": 20,
  "dist/chunks/a.js": 100,
  "dist/chunks/b.js": 1000,
  "dist/chunks/c.js": 10_000,
  "dist/chunks/d.js": 100_000,
  "dist/chunks/e.js": 1_000_000,
};
const sizeOf = (p: string) => ({ bytes: bytes[p] ?? 0, gzipBytes: (bytes[p] ?? 0) / 10 });

describe("entryTotals", () => {
  it("counts the entry and its static chunks, transitively", () => {
    const t = entryTotals(metafile, "core.js", sizeOf);
    expect(t.chunks).toEqual(["chunks/a.js", "chunks/b.js"]);
    expect(t.totalBytes).toBe(10 + 100 + 1000);
    expect(t.totalGzipBytes).toBe(111);
  });

  it("keeps lazy chunks apart, with what they import", () => {
    const t = entryTotals(metafile, "full.js", sizeOf);
    expect(t.chunks).toEqual(["chunks/a.js", "chunks/b.js"]);
    expect(t.lazyChunks).toEqual(["chunks/c.js", "chunks/d.js", "chunks/e.js"]);
    expect(t.totalBytes).toBe(20 + 100 + 1000);
    expect(t.totalWithLazyBytes).toBe(20 + 100 + 1000 + 10_000 + 100_000 + 1_000_000);
    expect(t.totalWithLazyGzipBytes).toBe(t.totalWithLazyBytes / 10);
  });

  it("never lists a chunk as both static and lazy", () => {
    const t = entryTotals(metafile, "full.js", sizeOf);
    expect(t.lazyChunks.filter((c) => t.chunks.includes(c))).toEqual([]);
  });

  it("rejects an entry the build did not write", () => {
    expect(() => entryTotals(metafile, "nope.js", sizeOf)).toThrow(/nope\.js/);
  });
});

describe("typesGraph", () => {
  const files: Record<string, string> = {
    "dist/types/index.d.ts": 'export * from "./full";',
    "dist/types/full.d.ts":
      'import type { T } from "./core/types";\nexport type * from "./core/types";',
    "dist/types/core/types.d.ts": 'export type T = import("../util").U;',
    "dist/types/util/index.d.ts": "export type U = 1;",
    "dist/types/aspects.d.ts": 'export type { K } from "./core/aspects";',
    "dist/types/core/aspects.d.ts": "export type K = 'a' | 'b';",
  };
  const read = (f: string) => files[f];

  it("sizes each entry by the declaration files it reaches", () => {
    const g = typesGraph({ ".": "index.d.ts", "./aspects": "aspects.d.ts" }, read);
    expect(g["."]?.list).toEqual(["core/types.d.ts", "full.d.ts", "index.d.ts", "util/index.d.ts"]);
    expect(g["."]?.list).not.toContain("core/aspects.d.ts");
    expect(g["./aspects"]?.files).toBe(2);
    expect(g["./aspects"]?.bytes).toBe(
      Buffer.byteLength(files["dist/types/aspects.d.ts"] ?? "") +
        Buffer.byteLength(files["dist/types/core/aspects.d.ts"] ?? ""),
    );
  });

  it("fails on a missing entry file", () => {
    expect(() => typesGraph({ ".": "gone.d.ts" }, read)).toThrow(/gone\.d\.ts/);
  });
});
