// The profileConfidence section of sdk/conformance.json (PF-121, PF-119): minConfidence and next-questions options.
import { expect, it } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import {
  applyNextQuestionsOptions,
  applyProfileOptions,
  type NextQuestionsOptions,
} from "../../src/core/profile-options";

type Case = {
  name: string;
  call: { minConfidence?: number; nextQuestions?: NextQuestionsOptions };
  query?: Record<string, string>;
  error?: string;
};
const cases = (suite as unknown as { profileConfidence: { cases: Case[] } }).profileConfidence
  .cases;

for (const c of cases) {
  it(`profile confidence: ${c.name}`, () => {
    const q = new URLSearchParams();
    const run = () =>
      c.call.nextQuestions
        ? applyNextQuestionsOptions(q, c.call.nextQuestions)
        : applyProfileOptions(q, { minConfidence: c.call.minConfidence });
    if (c.error) {
      expect(run).toThrow(c.error);
      return;
    }
    run();
    expect(Object.fromEntries(q)).toEqual(c.query);
  });
}
