// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Runs on a built package (`pnpm build && pnpm test`): without dist/ there is nothing to check.
const dist = fileURLToPath(new URL("../../dist", import.meta.url).href);
const built = existsSync(`${dist}/full.single.js`);

describe.skipIf(!built)("dist/full.single.js", () => {
  const text = built ? readFileSync(`${dist}/full.single.js`, "utf8") : "";

  it("loads nothing else: no relative static or dynamic import", () => {
    expect(text).not.toContain('from"./');
    expect(text).not.toContain('from "./');
    expect(text).not.toContain('import("./');
    expect(text).not.toContain("chunks/");
  });

  it("exports the full API", async () => {
    const m = await import(/* @vite-ignore */ pathToFileURL(`${dist}/full.single.js`).href);
    for (const f of ["init", "track", "identify", "features", "flag"]) {
      expect(typeof m[f], f).toBe("function");
    }
  });

  it("has an SRI hash and a size budget in the manifest", () => {
    const manifest = JSON.parse(readFileSync(`${dist}/manifest.json`, "utf8"));
    expect(manifest.files["full.single.js"].integrity).toMatch(/^sha384-[A-Za-z0-9+/]+=*$/);
    expect(manifest.budget.some((b: { path: unknown }) => b.path === "dist/full.single.js")).toBe(
      true,
    );
  });
});
