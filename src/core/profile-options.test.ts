import { describe, expect, it } from "vitest";
import { applyProfileOptions } from "./profile-options";

const q = (o: Parameters<typeof applyProfileOptions>[1]) => {
  const p = new URLSearchParams();
  applyProfileOptions(p, o);
  return Object.fromEntries(p);
};

describe("profile options", () => {
  it("scope is merged or property, and anything else fails before the call (PF-17)", () => {
    expect(q({ scope: "property" })).toEqual({ scope: "property" });
    expect(q({ scope: "merged", include: ["behavior"] })).toEqual({
      scope: "merged",
      include: "behavior",
    });
    expect(() => q({ scope: "tenant" as never })).toThrow(/scope is/);
  });

  it("ask for display explanations in a locale (MK-98)", () => {
    expect(q({ explain: "display", locale: "pt-BR" })).toEqual({
      explain: "display",
      locale: "pt-BR",
    });
    expect(() => q({ locale: "en US" })).toThrow(/locale is/);
  });

  it("accepts computed.meta beside the sections (PF-89)", () => {
    expect(q({ include: ["computed.meta"] })).toEqual({ include: "computed.meta" });
    expect(() => q({ include: ["computed.nope" as never] })).toThrow(/unknown section/);
  });

  it("become the API's query parameters", () => {
    expect(
      q({
        include: ["interests", "audience", "groups", "automation"],
        keys: ["interest.private/brand/*"],
        explain: true,
        interests: { limit: 5, minScore: 0.5, prefix: ["private/brand/", "fashion/"] },
        lastEvents: { limit: 0 },
      }),
    ).toEqual({
      include: "interests,audience,groups,automation",
      keys: "interest.private/brand/*",
      explain: "1",
      "interests.limit": "5",
      "interests.minScore": "0.5",
      "interests.prefix": "private/brand/,fashion/",
      "lastEvents.limit": "0",
    });
    expect(q({})).toEqual({});
  });

  it("carry the event a read waits for, and for how long", () => {
    expect(q({ afterEvent: "e1" })).toEqual({ afterEvent: "e1" });
    expect(q({ afterEvent: "e1", waitMs: 800 })).toEqual({ afterEvent: "e1", waitMs: "800" });
    // waitMs without an event means nothing and is not sent
    expect(q({ waitMs: 800 })).toEqual({});
    expect(() => q({ afterEvent: "e1", waitMs: 2001 })).toThrow(RangeError);
    expect(() => q({ afterEvent: "e1", waitMs: -1 })).toThrow(RangeError);
  });

  it("refuse bad values with a RangeError", () => {
    const bad: Parameters<typeof applyProfileOptions>[1][] = [
      { include: ["interest" as never] },
      { keys: Array(51).fill("a") },
      { keys: ["a".repeat(257)] },
      { interests: { limit: 0 } },
      { interests: { limit: 501 } },
      { interests: { minScore: 2 } },
      { interests: { prefix: Array(11).fill("a/") } },
      { lastEvents: { limit: 51 } },
    ];
    for (const o of bad) expect(() => q(o), JSON.stringify(o)).toThrow(RangeError);
    expect(() => q({ include: ["nope" as never] })).toThrow(/valid sections: traits/);
  });
});
