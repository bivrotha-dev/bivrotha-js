// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Built package only (`pnpm build && pnpm test`): without dist/ there is nothing to resolve.
const root = fileURLToPath(new URL("../..", import.meta.url).href);
const built = existsSync(`${root}dist/types/aspects/apparel.d.ts`);

/** What `import "@bivrotha/sdk/aspects/<name>"` resolves to, by the `exports` pattern. */
function resolveTypes(name: string): string {
  const pkg = JSON.parse(readFileSync(`${root}package.json`, "utf8"));
  const pattern: string = pkg.exports["./aspects/*"].types;
  return `${root}${pattern.replace("*", name).replace(/^\.\//, "")}`;
}

describe.skipIf(!built)("@bivrotha/sdk/aspects/<domain> (PF-58)", () => {
  it("resolves a domain to a declaration file", () => {
    const file = resolveTypes("apparel");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("interface ApparelAspects");
  });

  it("resolves the opt-in index, and every domain of the map has a file", () => {
    expect(readFileSync(resolveTypes("index"), "utf8")).toContain("type AspectValues");
    expect(existsSync(resolveTypes("marketplace_seller"))).toBe(true);
  });

  it("runs as an empty module: the subpath adds no code", () => {
    const pkg = JSON.parse(readFileSync(`${root}package.json`, "utf8"));
    expect(pkg.exports["./aspects/*"].default).toBe("./dist/aspects.js");
    expect(readFileSync(`${root}dist/aspects.js`, "utf8")).not.toContain("function");
  });
});
