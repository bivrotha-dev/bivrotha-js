import { describe, expect, it } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { eventIdFrom } from "../../src/core/event-id";

type Case = { name: string; namespace: string; parts: string[]; expected: string };
const cases = (suite as unknown as { eventIdFrom: { cases: Case[] } }).eventIdFrom.cases;

describe("shared conformance suite: eventIdFrom (EV-18)", () => {
  for (const c of cases) {
    it(c.name, () => {
      expect(eventIdFrom(c.namespace, ...c.parts)).toBe(c.expected);
    });
  }
  it("refuses an empty namespace", () => {
    expect(() => eventIdFrom("")).toThrow(TypeError);
  });
});
