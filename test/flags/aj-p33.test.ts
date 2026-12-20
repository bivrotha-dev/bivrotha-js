import { afterEach, describe, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFlags, type Flag } from "../../src/flags/index";

const flag: Flag = {
  key: "usage_me",
  enabled: true,
  default_variant: "control",
  variants: [{ key: "control", weight: 1 }],
};

describe("flag usage counters (AJ-75)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const mk = (analytics: "granted" | "denied") => {
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posts.push({ url, body: JSON.parse(String(init.body)) });
          return { ok: true, status: 202, json: async () => ({}) };
        }
        return { ok: true, status: 200, json: async () => ({ flags: [flag] }) };
      }),
    );
    const f = createFlags({
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: (p: string) => (p === "analytics" ? analytics : "granted") },
      subject: () => "u1",
      failed,
      track: vi.fn(),
    });
    return { f, posts };
  };

  it("sends the counts of served decisions when analytics is granted", async () => {
    const { f, posts } = mk("granted");
    await f.variant("usage_me");
    await f.variant("usage_me");
    await f.flushUsage();
    expect(posts).toEqual([
      {
        url: "http://x/v1/flags/usage?k=k",
        body: { counts: [{ key: "usage_me", variant: "control", n: 2 }] },
      },
    ]);
  });

  it("counts nothing without the analytics purpose", async () => {
    const { f, posts } = mk("denied");
    await f.variant("usage_me");
    await f.flushUsage();
    expect(posts).toEqual([]);
  });
});
