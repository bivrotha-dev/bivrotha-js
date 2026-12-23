// The browser cases of the `profileLimitWarning` section of sdk/conformance.json (PF-112).
import { expect, it } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { profileLimitsOf } from "../../src/profile-limits";

type Case = {
  name: string;
  scope: string;
  warnings: { path?: string; rule?: string }[];
  expect: string[];
};
const cases = (
  suite as unknown as { profileLimitWarning: { cases: Case[] } }
).profileLimitWarning.cases.filter((c) => c.scope === "browser");

for (const c of cases)
  it(`profileLimitWarning: ${c.name}`, () => expect(profileLimitsOf(c.warnings)).toEqual(c.expect));
