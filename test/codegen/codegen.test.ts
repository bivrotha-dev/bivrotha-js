import { describe, expect, it } from "vitest";
import { eventMapSource, fromRegistry, type JsonSchema, tsType } from "../../src/codegen/index";

const obj = (k: string): JsonSchema => ({
  type: "object",
  properties: { [k]: { type: "string" } },
});

describe("codegen", () => {
  it("maps schema types, required fields and enums", () => {
    expect(
      tsType({
        type: "object",
        properties: {
          plan: { type: "string", enum: ["free", "pro"] },
          seats: { type: "integer" },
          "odd-key": { type: "array", items: { type: "boolean" } },
        },
        required: ["plan"],
      }),
    ).toBe(`{\n  plan: "free" | "pro";\n  seats?: number;\n  "odd-key"?: Array<boolean>;\n}`);
    expect(tsType({ type: "object" })).toBe("Record<string, unknown>");
  });

  it("emits one type alias, latest version wins, sorted by name", () => {
    const src = eventMapSource(
      fromRegistry([
        { eventName: "signup", version: 2, jsonSchema: obj("b") },
        { eventName: "signup", version: 1, jsonSchema: obj("a") },
        { title: "about_viewed", type: "object", description: "Viewed */ about" },
      ]),
    );
    expect(src).toContain("export type Events = {");
    expect(src.indexOf("about_viewed")).toBeLessThan(src.indexOf("signup"));
    expect(src).toContain("b?: string;");
    expect(src).not.toContain("a?: string;");
    expect(src).toContain("/** Viewed * / about */");
  });
});
