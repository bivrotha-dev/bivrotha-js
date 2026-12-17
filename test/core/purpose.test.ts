import { describe, expect, it } from "vitest";
import { canonicalPurpose, PURPOSES, wirePurpose } from "../../src/core/purpose";

describe("purpose vocabulary (CON-1)", () => {
  it("lists the eight purposes in proto order", () => {
    expect(PURPOSES).toEqual([
      "personalization",
      "analytics",
      "advertising",
      "recommendations",
      "measurement",
      "research",
      "security",
      "clean_room",
    ]);
  });
  it("accepts short, long and alias spellings", () => {
    expect(canonicalPurpose("PURPOSE_ADVERTISING")).toBe("advertising");
    expect(canonicalPurpose(" Ads ")).toBe("advertising");
    expect(canonicalPurpose("clean-room")).toBe("clean_room");
    expect(canonicalPurpose("personalisation")).toBe("personalization");
    expect(canonicalPurpose("necessary")).toBe("security");
    expect(canonicalPurpose("tracking")).toBeUndefined();
  });
  it("wires the long proto form", () => {
    expect(wirePurpose("clean_room")).toBe("PURPOSE_CLEAN_ROOM");
  });
});
