import { describe, expect, it } from "vitest";
import { applyProfileOptions } from "./profile-options";

const q = (o: Parameters<typeof applyProfileOptions>[1]) => {
  const p = new URLSearchParams();
  applyProfileOptions(p, o);
  return Object.fromEntries(p);
};

describe("profile options", () => {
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
