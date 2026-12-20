import { describe, expect, it } from "vitest";
import { eventMapSource, fromRegistry, type RegistryRow } from "../../src/codegen/index";

// EV-51: a money field that feeds a revenue stream says so in the generated type.
const rows: RegistryRow[] = [
  {
    eventName: "sale_recorded",
    version: 1,
    jsonSchema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        total: {
          type: "object",
          properties: { amount: { type: "string" }, currency: { type: "string" } },
          "x-bv-revenue": { stream: "gmv" },
        },
      },
    },
  },
];

describe("revenue streams in the generated event map", () => {
  it("writes the stream as a doc comment on the tagged field only", () => {
    const src = eventMapSource(fromRegistry(rows));
    expect(src).toContain("Counts as revenue in the stream gmv.");
    expect(src.match(/Counts as revenue/g)).toHaveLength(1);
  });
});
