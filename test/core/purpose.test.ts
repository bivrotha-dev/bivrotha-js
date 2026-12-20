import { describe, expect, it } from "vitest";
import { canonicalPurpose, PURPOSES, targetCovers, wirePurpose } from "../../src/core/purpose";

describe("purpose vocabulary (CON-1)", () => {
  it("lists the eleven purposes in proto order", () => {
    expect(PURPOSES).toEqual([
      "personalization",
      "analytics",
      "advertising",
      "recommendations",
      "measurement",
      "research",
      "security",
      "clean_room",
      "messaging",
      "ai_assist",
      "ai_improvement",
    ]);
  });
  it("accepts short, long and alias spellings", () => {
    expect(canonicalPurpose("PURPOSE_ADVERTISING")).toBe("advertising");
    expect(canonicalPurpose(" Ads ")).toBe("advertising");
    expect(canonicalPurpose("clean-room")).toBe("clean_room");
    expect(canonicalPurpose("personalisation")).toBe("personalization");
    expect(canonicalPurpose("necessary")).toBe("security");
    expect(canonicalPurpose("PURPOSE_MESSAGING")).toBe("messaging");
    expect(canonicalPurpose("PURPOSE_AI_ASSIST")).toBe("ai_assist");
    expect(canonicalPurpose("ai")).toBe("ai_assist");
    expect(canonicalPurpose("AI-Training")).toBe("ai_improvement");
    expect(canonicalPurpose("tracking")).toBeUndefined();
  });
  it("wires the long proto form", () => {
    expect(wirePurpose("clean_room")).toBe("PURPOSE_CLEAN_ROOM");
    expect(wirePurpose("messaging")).toBe("PURPOSE_MESSAGING");
    expect(wirePurpose("ai_assist")).toBe("PURPOSE_AI_ASSIST");
    expect(wirePurpose("ai_improvement")).toBe("PURPOSE_AI_IMPROVEMENT");
  });
  it("a scope covers its own AI purpose and nothing else", () => {
    expect(targetCovers("ai_assist", "ai_assist")).toBe(true);
    expect(targetCovers("personalization_site", "ai_assist")).toBe(false);
    expect(targetCovers("advertising", "ai_improvement")).toBe(false);
  });
});
