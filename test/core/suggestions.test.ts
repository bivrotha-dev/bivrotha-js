// MK-92, MK-93: the attributes the suggestion helpers send (sdk/conformance.d/mk-p53.json) and the
// profile `set` option.
import { describe, expect, it } from "vitest";
import whole from "../../testdata/conformance.json";
import { applyProfileOptions } from "../../src/core/profile-options";
import { suggestionAttrs } from "../../src/core/suggestions";

type Call = [string, Record<string, unknown>];
const cases = (
  whole as unknown as {
    suggestionFeedback: {
      cases: { name: string; calls: Call[]; expect: { events: [string, unknown][] } }[];
    };
  }
).suggestionFeedback.cases;

describe("suggestionAttrs (conformance suggestionFeedback)", () => {
  for (const c of cases)
    it(c.name, () => {
      const got = c.calls.map(([method, props]) => [
        `suggestion_${method}`,
        suggestionAttrs(props as never),
      ]);
      expect(got).toEqual(c.expect.events);
    });
});

describe("profile set option", () => {
  it("is sent as set and must be a set name", () => {
    const q = new URLSearchParams();
    applyProfileOptions(q, { set: "conversation_signals" });
    expect(q.get("set")).toBe("conversation_signals");
    expect(() => applyProfileOptions(new URLSearchParams(), { set: "Not A Set" })).toThrow(
      /set is a set name/,
    );
  });
});
