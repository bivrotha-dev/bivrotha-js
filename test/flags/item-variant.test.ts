// MK-37: the variant of a catalog item, against the shared itemVariants conformance section.
import { describe, expect, it } from "vitest";
import whole from "../../testdata/conformance.json";
import { type Flag, itemBucket, variantForItem } from "../../src/flags/index";

interface Section {
  bucket: { salt: string; flag: string; item: string; value: string }[];
  cases: { name: string; flag: Flag; variants: Record<string, string> }[];
}
const section = (whole as unknown as { itemVariants: Section }).itemVariants;

describe("variantForItem (item experiments)", () => {
  it("hashes item ids to the shared bucket values", () => {
    expect(section.bucket.length).toBeGreaterThan(0);
    for (const b of section.bucket)
      expect(itemBucket(b.salt, b.flag, b.item).toFixed(12)).toBe(b.value);
  });
  for (const c of section.cases)
    it(c.name, () => {
      for (const [item, want] of Object.entries(c.variants))
        expect(variantForItem(c.flag, item)).toBe(want);
    });
});
