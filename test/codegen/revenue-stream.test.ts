import { describe, expect, it } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { eventMapSource, fromRegistry, type JsonSchema } from "../../src/codegen/index";

// EV-51: a money field that feeds a revenue stream says so in the generated type. The cases are
// the `revenueStreamCodegen` section of sdk/conformance.json (sdk/conformance.d/f-p12.json).
const section = (
  suite as unknown as {
    revenueStreamCodegen: {
      cases: {
        name: string;
        schema: JsonSchema;
        expect: { comments: number; contains?: string };
      }[];
    };
  }
).revenueStreamCodegen;

describe("revenue streams in the generated event map", () => {
  for (const c of section.cases)
    it(c.name, () => {
      const src = eventMapSource(
        fromRegistry([{ eventName: "sale_recorded", version: 1, jsonSchema: c.schema }]),
      );
      expect(src.match(/Counts as revenue/g) ?? []).toHaveLength(c.expect.comments);
      if (c.expect.contains) expect(src).toContain(c.expect.contains);
    });
});
