import { afterEach, describe, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

const mk = (status: string, subject: string | null = "anon 1") => {
  const f = vi.fn(
    async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ known: true })),
  );
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "pk",
      gate: { status: () => status },
      subject: () => subject ?? undefined,
    }),
  };
};
afterEach(() => vi.unstubAllGlobals());

describe("profile", () => {
  it("reads the visitor's document with the public key", async () => {
    const { f, api } = mk("granted");
    expect(await api.profile({ include: ["interests"] })).toEqual({ known: true });
    const url = new URL(String(f.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v1/profiles/anon%201");
    expect(url.searchParams.get("k")).toBe("pk");
    expect(url.searchParams.get("include")).toBe("interests");
  });
  it("asks for the evidence with explain", async () => {
    const { f, api } = mk("granted");
    await api.profile({ explain: true });
    expect(new URL(String(f.mock.calls[0]?.[0])).searchParams.get("explain")).toBe("1");
  });
  it("sends the section options and refuses a bad one before any call", async () => {
    const { f, api } = mk("granted");
    await api.profile({
      interests: { limit: 5, minScore: 0.5, prefix: ["a/"] },
      lastEvents: { limit: 3 },
    });
    const q = new URL(String(f.mock.calls[0]?.[0])).searchParams;
    expect(q.get("interests.limit")).toBe("5");
    expect(q.get("interests.minScore")).toBe("0.5");
    expect(q.get("interests.prefix")).toBe("a/");
    expect(q.get("lastEvents.limit")).toBe("3");
    await expect(api.profile({ interests: { limit: 501 } })).rejects.toThrow(RangeError);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("waits for an event with afterEvent and is never sent as no-store (PF-7)", async () => {
    const { f, api } = mk("granted");
    await api.profile({ afterEvent: "e1", waitMs: 800 });
    const q = new URL(String(f.mock.calls[0]?.[0])).searchParams;
    expect([q.get("afterEvent"), q.get("waitMs")]).toEqual(["e1", "800"]);
    // the browser may keep the answer under the edge's own cache headers: no `cache` override
    expect(f.mock.calls[0]?.[1]?.cache).toBeUndefined();
    await expect(api.profile({ afterEvent: "e1", waitMs: 5000 })).rejects.toThrow(RangeError);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("is null without consent and makes no call", async () => {
    const { f, api } = mk("denied");
    expect(await api.profile()).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("preferences", () => {
  it("work without personalization consent (the person's own input)", async () => {
    const { f, api } = mk("denied");
    await api.preferences.set({ size: ["M"], brand: null });
    await api.preferences.clear();
    expect(f.mock.calls[0]?.[1]?.method).toBe("PUT");
    expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({
      values: { size: ["M"], brand: null },
    });
    expect(f.mock.calls[1]?.[1]?.method).toBe("DELETE");
    expect(new URL(String(f.mock.calls[1]?.[0])).searchParams.has("source")).toBe(false);
  });
  it("get asks for the org's definitions only when told to", async () => {
    const { f, api } = mk("denied");
    await api.preferences.get();
    await api.preferences.get({ definitions: true });
    expect(new URL(String(f.mock.calls[0]?.[0])).searchParams.has("include")).toBe(false);
    expect(new URL(String(f.mock.calls[1]?.[0])).searchParams.get("include")).toBe("definitions");
    expect(f.mock.calls[1]?.[1]?.method).toBe("GET");
  });
  it("clear can name the source to forget (stated is the default)", async () => {
    const { f, api } = mk("denied");
    await api.preferences.clear({ source: "inferred,network" });
    expect(f.mock.calls[0]?.[1]?.method).toBe("DELETE");
    expect(new URL(String(f.mock.calls[0]?.[0])).searchParams.get("source")).toBe(
      "inferred,network",
    );
  });
  it("notInterested and hideBrand merge into the stated lists", async () => {
    const stored = {
      preferences: {
        not_interested: { value: ["a"], source: "stated" },
        hidden_brands: { value: ["X"], source: "stated" },
      },
    };
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(stored)));
    vi.stubGlobal("fetch", f);
    const api = createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "pk",
      gate: { status: () => "denied" },
      subject: () => "s",
    });
    await api.preferences.notInterested(["a", "b"]);
    await api.preferences.hideBrand("Y");
    expect(f.mock.calls[1]?.[1]?.method).toBe("PUT");
    expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
      values: { not_interested: ["a", "b"] },
    });
    expect(JSON.parse(String(f.mock.calls[3]?.[1]?.body))).toEqual({
      values: { hidden_brands: ["X", "Y"] },
    });
    expect(await api.preferences.hideBrand([])).toBeNull();
  });
  it("add, remove, hide and hiddenItems use PATCH and the hidden-items route", async () => {
    const { f, api } = mk("denied");
    await api.preferences.add(
      "followed_sellers",
      ["a", { value: "b", weight: 0.5, expiresAt: new Date("2031-01-31T00:00:00Z") }],
      { ttlDays: 30 },
    );
    expect(f.mock.calls[0]?.[1]?.method).toBe("PATCH");
    expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({
      add: {
        followed_sellers: ["a", { value: "b", weight: 0.5, expiresAt: "2031-01-31T00:00:00.000Z" }],
      },
      ttlDays: 30,
    });
    await api.preferences.remove("followed_sellers", "a");
    expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
      remove: { followed_sellers: ["a"] },
    });
    await api.preferences.hide("sku-1");
    expect(JSON.parse(String(f.mock.calls[2]?.[1]?.body))).toEqual({
      add: { hidden_items: ["sku-1"] },
    });
    await api.preferences.hiddenItems({ cursor: "c1", limit: 50 });
    const u = new URL(String(f.mock.calls[3]?.[0]));
    expect(u.pathname).toBe("/v1/profiles/anon%201/preferences/hidden-items");
    expect(u.searchParams.get("cursor")).toBe("c1");
    expect(u.searchParams.get("limit")).toBe("50");
  });
  it("hideOwner, follow and unfollow write the owner, brand and category lists (RC-53, RC-54)", async () => {
    const { f, api } = mk("denied");
    await api.preferences.hideOwner(["seller-12", "seller-13"]);
    await api.preferences.follow("owner", "seller-3");
    await api.preferences.follow("brand", ["Acme"]);
    await api.preferences.follow("category", ["Shoes"]);
    await api.preferences.unfollow("owner", ["seller-3"]);
    const bodies = f.mock.calls.map((c) => JSON.parse(String(c[1]?.body)));
    expect(f.mock.calls.every((c) => c[1]?.method === "PATCH")).toBe(true);
    expect(bodies).toEqual([
      { add: { hidden_owners: ["seller-12", "seller-13"] } },
      { add: { followed_owners: ["seller-3"] } },
      { add: { followed_brands: ["Acme"] } },
      { add: { followed_categories: ["Shoes"] } },
      { remove: { followed_owners: ["seller-3"] } },
    ]);
    expect(() => api.preferences.follow("shop" as never, "x")).toThrow(/owner, brand or category/);
  });
  it("need an anonymous id", async () => {
    const { f, api } = mk("granted", null);
    expect(await api.preferences.get()).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("in-app messages", () => {
  const msg = { id: "m1", journeyId: "j", step: "s", template: "welcome", createdAt: "t" };
  it("lists unread messages and marks them read", async () => {
    const f = vi.fn(async (u: string, _i?: RequestInit) =>
      String(u).includes("/read")
        ? new Response(JSON.stringify({ read: 1 }))
        : new Response(JSON.stringify({ messages: [msg] })),
    );
    vi.stubGlobal("fetch", f);
    const api = createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "pk",
      gate: { status: () => "denied" },
      subject: () => "a1",
    });
    expect(await api.messages.list({ limit: 5 })).toEqual([msg]);
    const url = new URL(String(f.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v1/profiles/a1/messages");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(await api.messages.markRead(["m1"])).toBe(1);
    expect(f.mock.calls[1]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({ ids: ["m1"] });
  });
  it("needs an anonymous id and makes no call for nothing to mark", async () => {
    const { f, api } = mk("granted", null);
    expect(await api.messages.list()).toEqual([]);
    expect(await api.messages.markRead(["m1"])).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("visitor token", () => {
  it("sends the server-minted token on profile and preference calls", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", f);
    const api = createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "a1",
      visitorToken: () => "v1.9.mac",
    });
    await api.profile();
    await api.preferences.set({ size: "M" });
    for (const c of f.mock.calls) {
      const headers = c[1]?.headers as Record<string, string>;
      expect(headers["x-bivrotha-visitor"]).toBe("v1.9.mac");
    }
  });
});
