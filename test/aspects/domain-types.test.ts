// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApparelAspectKey, ApparelAspects } from "../../src/aspects/apparel";
import type { MarketplaceSellerAspects } from "../../src/aspects/marketplace_seller";
import type { AspectValues } from "../../src/aspects/index";
import type { AspectKey } from "../../src/aspects";

// These are type tests: `tsc --noEmit -p .` (pnpm typecheck) is what fails when one breaks. The
// `@ts-expect-error` lines must stay errors; if a type loosens, tsc reports the unused directive.
describe("per-domain aspect types (PF-58)", () => {
  it("accepts a valid object of one domain", () => {
    const t = {
      "marketplace_seller.fulfilment_method": "self_ship",
      "marketplace_seller.is_seller": true,
    } satisfies MarketplaceSellerAspects;
    expect(t["marketplace_seller.fulfilment_method"]).toBe("self_ship");
  });

  it("rejects a wrong enum value, naming the allowed ones", () => {
    const t = {
      // @ts-expect-error "teleport" is not one of the six fulfilment methods
      "marketplace_seller.fulfilment_method": "teleport",
    } satisfies MarketplaceSellerAspects;
    expect(Object.keys(t)).toHaveLength(1);
  });

  it("rejects a wrong value type and a key the domain does not have", () => {
    const t = {
      // @ts-expect-error a boolean aspect takes a boolean
      "marketplace_seller.is_seller": "yes",
    } satisfies MarketplaceSellerAspects;
    const u = {
      // @ts-expect-error a misspelt key of a known domain
      "marketplace_seller.fulfilment_methd": "self_ship",
    } satisfies MarketplaceSellerAspects;
    expect(Object.keys(t).length + Object.keys(u).length).toBe(2);
  });

  it("the key type of a domain is the keys of its interface, and is one of the AspectKey union", () => {
    const k: ApparelAspectKey = "apparel.top_size_alpha";
    const all: AspectKey = k;
    const a: ApparelAspects = { [k]: "m" };
    expect(all).toBe("apparel.top_size_alpha");
    expect(a).toBeDefined();
  });

  it("AspectValues is the intersection of every domain", () => {
    const v: AspectValues = {};
    const sellers: MarketplaceSellerAspects = v;
    expect(sellers).toBe(v);
  });

  it("the generated files are what the package exports point at", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    expect(pkg.exports["./aspects/*"].types).toBe("./dist/types/aspects/*.d.ts");
    // `./aspects/apparel` resolves to dist/types/aspects/apparel.d.ts, which tsc writes from this file
    expect(
      readFileSync(new URL("../../src/aspects/apparel.ts", import.meta.url), "utf8"),
    ).toContain("export interface ApparelAspects");
  });
});
