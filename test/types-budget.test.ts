// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Runs on a built package (`pnpm build && pnpm test`): without dist/ there is nothing to check.
const root = fileURLToPath(new URL("..", import.meta.url).href);
const file = `${root}dist/manifest.json`;
const manifest = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;

describe.skipIf(!manifest?.types)("type declarations in dist/manifest.json", () => {
  it("keeps the 580 KB aspect key types out of the root graph", () => {
    expect(manifest.types["."].list).not.toContain("core/aspects.d.ts");
    expect(manifest.types["./server"].list).not.toContain("core/aspects.d.ts");
    expect(manifest.types["./aspects"].list).toContain("core/aspects.d.ts");
  });

  it("holds the root entry to its budget", () => {
    expect(manifest.types["."].bytes).toBeLessThanOrEqual(manifest.typesBudget["."]);
    expect(manifest.types["./aspects"].bytes).toBeGreaterThan(500_000);
  });
});

describe("the sources", () => {
  const src = (f: string) => readFileSync(`${root}src/${f}`, "utf8");
  it("the root and server entries do not re-export the aspect types", () => {
    for (const f of ["full.ts", "server.ts", "index.ts"]) expect(src(f)).not.toMatch(/aspects/);
  });
});
