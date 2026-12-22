// The preferenceKeys section of sdk/conformance.json (PF-71): the keys of a preferences read.
import { expect, it } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { applyPreferenceKeys, PREFERENCE_ASPECTS } from "../../src/preference-keys";

type Case = {
  name: string;
  call: { keys?: string[] };
  query?: Record<string, string>;
  error?: string;
};
const cases = (suite as unknown as { preferenceKeys: { cases: Case[] } }).preferenceKeys.cases;

for (const c of cases) {
  it(`preference keys: ${c.name}`, () => {
    const q = new URLSearchParams();
    const run = () => applyPreferenceKeys(q, c.call.keys);
    if (c.error) {
      expect(run).toThrow(c.error);
      return;
    }
    run();
    expect(Object.fromEntries(q)).toEqual(c.query);
  });
}

it("every short name that stands for an aspect names an aspect key", () => {
  for (const [short, aspect] of Object.entries(PREFERENCE_ASPECTS)) {
    expect(aspect).toMatch(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/);
    expect(short).not.toContain(".");
  }
});
