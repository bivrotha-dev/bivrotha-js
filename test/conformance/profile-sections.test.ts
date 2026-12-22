// The profileSections section of sdk/conformance.json (PF-1, PF-2): include and keys of a profile read.
import { expect, it } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { applyProfileOptions, type ProfileDocumentOptions } from "../../src/core/profile-options";

type Case = {
  name: string;
  call: { include?: string[]; keys?: string[] };
  query?: Record<string, string>;
  error?: string;
};
const cases = (suite as unknown as { profileSections: { cases: Case[] } }).profileSections.cases;

for (const c of cases) {
  it(`profile sections: ${c.name}`, () => {
    const q = new URLSearchParams();
    const run = () => applyProfileOptions(q, c.call as ProfileDocumentOptions);
    if (c.error) {
      expect(run).toThrow(c.error);
      return;
    }
    run();
    expect(Object.fromEntries(q)).toEqual(c.query);
  });
}
