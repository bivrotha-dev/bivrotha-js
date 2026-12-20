import { describe, expect, it } from "vitest";
import { eventMapSource, fromRegistry, type RegistryRow } from "../../src/codegen/index";

// EV-60: a deprecated event or attribute becomes a @deprecated doc comment.
const rows: RegistryRow[] = [
  {
    eventName: "old_checkout",
    version: 1,
    jsonSchema: {
      type: "object",
      properties: { order_id: { type: "string" }, coupon: { type: "string" } },
    },
    deprecated: {
      since: "2026-12-19T00:00:00Z",
      sunset: "2027-03-01T00:00:00Z",
      replacement: "checkout_started",
    },
    deprecatedFields: { coupon: { since: "2026-12-19T00:00:00Z", replacement: "discount_code" } },
  },
];

describe("deprecated events in the generated event map", () => {
  it("marks the schemas with deprecated, x-bv-sunset and x-bv-replacement", () => {
    const [s] = fromRegistry(rows);
    expect(s).toMatchObject({
      deprecated: true,
      "x-bv-sunset": "2027-03-01T00:00:00Z",
      "x-bv-replacement": "checkout_started",
    });
    expect(s?.properties?.coupon).toMatchObject({
      deprecated: true,
      "x-bv-replacement": "discount_code",
    });
    expect(s?.properties?.order_id?.deprecated).toBeUndefined();
  });

  it("writes @deprecated on the event and on the attribute", () => {
    const src = eventMapSource(fromRegistry(rows));
    expect(src).toContain(
      "@deprecated Use checkout_started instead. Stops being accepted after 2027-03-01.",
    );
    expect(src).toContain("@deprecated Use discount_code instead.");
    // the doc comment sits above the attribute it marks: order_id has none, the next line is coupon's
    expect(src).not.toMatch(/@deprecated[^\n]*\n\s*order_id\?: string;/);
    expect(src).toMatch(/@deprecated Use discount_code instead\. \*\/\n\s*coupon\?: string;/);
  });
});
