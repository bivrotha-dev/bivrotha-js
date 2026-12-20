import { describe, expect, it } from "vitest";
import { type JsonSchema, tsType } from "../../src/codegen/index";

describe("codegen reads the new value types (EV-55, EV-59)", () => {
  const parcel: JsonSchema = {
    type: "object",
    properties: {
      weight: {
        type: "object",
        "x-bv-type": "quantity",
        required: ["value", "unit"],
        additionalProperties: false,
        properties: {
          value: { type: ["number", "string"] } as unknown as JsonSchema,
          unit: { type: "string", enum: ["g", "kg"] },
        },
      },
      transit: { type: "number", minimum: 0, "x-bv-type": "duration" },
      country: { type: "string", pattern: "^[A-Z]{2}$", "x-bv-type": "country" },
    },
    required: ["weight"],
  };
  it("types a quantity as {value, unit}, a duration as number and a country as string", () => {
    const t = tsType(parcel);
    expect(t).toContain("value: number | string");
    expect(t).toContain('unit: "g" | "kg"');
    expect(t).toMatch(/transit\?: number/);
    expect(t).toMatch(/country\?: string/);
  });
});
