import { describe, expect, it, vi } from "vitest";
import { contextProperties, emptyContext, type TargetingContext } from "../features/context";
import { bindLucida } from "./lucida";

const full: TargetingContext = {
  ...emptyContext(""),
  assignment: { personalized: true, reason: null },
  audiences: [
    { id: "1", name: "VIP", version: 2, enteredAt: "t", exportable: true },
    { id: "2", name: "Net", version: 1, enteredAt: "t", exportable: false },
  ],
  traits: { plan: { value: "pro", exportable: true } },
  interests: [{ node: "shoes", score: 1, source: "network", exportable: false }],
};

describe("targeting context for Lucida", () => {
  it("leaves network-derived values out of what is stored", () => {
    expect(contextProperties(full).bivrotha_audiences).toEqual(["VIP", "Net"]);
    const kept = contextProperties(full, { storable: true });
    expect(kept.bivrotha_audiences).toEqual(["VIP"]);
    expect(kept.bivrotha_interests).toEqual([]);
    expect(kept.bivrotha_trait_plan).toBe("pro");
  });

  it("sets the flag properties before the flags load, and stores only the two markers", async () => {
    const calls: string[] = [];
    const lucida = {
      register: vi.fn((p: Record<string, unknown>) => calls.push(Object.keys(p).join(","))),
      setPersonPropertiesForFlags: vi.fn(() => calls.push("props")),
      resetPersonPropertiesForFlags: vi.fn(),
      reloadFlags: vi.fn(async () => void calls.push("reload")),
    };
    await bindLucida(
      { getAnonymousId: () => "a1", context: async () => full, on: () => () => {} },
      lucida,
    );
    expect(calls).toEqual(["bivrotha_anonymous_id,bivrotha_personalized", "props", "reload"]);
  });
});
