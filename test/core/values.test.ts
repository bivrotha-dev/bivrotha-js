import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { duration, quantity } from "../../src/core/values";

// EV-55: the shared vectors every SDK's quantity() and duration() must reproduce.
describe("conformance: valueTypes", () => {
  const file = join(process.cwd(), "..", "conformance.d", "ev-p21.json");
  const section = JSON.parse(readFileSync(file, "utf8")).valueTypes as {
    quantity: {
      name: string;
      value: number | string | null;
      unit: string;
      expect?: unknown;
      throws?: boolean;
    }[];
    duration: { name: string; input: number | string; expect?: number; throws?: boolean }[];
  };
  for (const c of section.quantity)
    it(`quantity: ${c.name}`, () => {
      const v = (c.value === null ? Number.NaN : c.value) as number | string;
      if (c.throws) expect(() => quantity(v, c.unit)).toThrow(TypeError);
      else expect(quantity(v, c.unit)).toEqual(c.expect);
    });
  for (const c of section.duration)
    it(`duration: ${c.name}`, () => {
      if (c.throws) expect(() => duration(c.input)).toThrow(TypeError);
      else expect(duration(c.input)).toBe(c.expect);
    });
});
