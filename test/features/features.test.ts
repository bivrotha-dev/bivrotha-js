import { afterEach, describe, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createTracer } from "../../src/debug/index";
import { createFeatures, globMatch } from "../../src/features/index";

const mk = (status: string, subject: string | null = "s1") => {
  const f = vi.fn(
    async (_u: string, _i?: RequestInit) =>
      new Response(
        JSON.stringify({
          features: [
            { key: "affinity:commerce.travel", value: 0.9 },
            { key: "intent", value: 2, label: "Ready to buy" },
            { key: "other", value: 1 },
          ],
          items: [{ itemId: "a", score: 0.5 }, { itemId: "b" }],
        }),
      ),
  );
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "k",
      gate: { status: () => status },
      subject: () => subject ?? undefined,
    }),
  };
};
afterEach(() => vi.unstubAllGlobals());

describe("features", () => {
  it("globs", () => {
    expect(globMatch("affinity:*", "affinity:commerce.travel")).toBe(true);
    expect(globMatch("affinity:*", "affinityXtravel")).toBe(false);
  });
  it("filters by pattern and calls the profile endpoint", async () => {
    const { f, api } = mk("granted");
    expect(await api.features(["affinity:*", "intent"])).toEqual({
      "affinity:commerce.travel": 0.9,
      intent: 2,
    });
    expect(String(f.mock.calls[0]?.[0])).toContain("https://e/v1/profiles/s1/features?k=k");
    expect(String(f.mock.calls[0]?.[0])).toContain("&keys=affinity%3A*&keys=intent");
  });
  it("featuresLabelled keeps the org's label next to the number", async () => {
    const { api } = mk("granted");
    expect(await api.featuresLabelled(["affinity:*", "intent"])).toEqual({
      "affinity:commerce.travel": { value: 0.9 },
      intent: { value: 2, label: "Ready to buy" },
    });
  });
  it("fails closed without consent or subject", async () => {
    for (const m of [mk("unknown"), mk("granted", null)]) {
      expect(await m.api.features(["*"])).toEqual({});
      expect(m.f).not.toHaveBeenCalled();
    }
  });
  it("recommends without a subject when personalization is not granted", async () => {
    for (const [status, subject] of [
      ["unknown", "s1"],
      ["granted", null],
    ] as const) {
      const m = mk(status, subject); // one at a time: mk stubs the global fetch
      expect(await m.api.recommend({ slot: "home" })).toHaveLength(2);
      // no subject: the answer is the same for everyone, so it is a GET (RC-78)
      expect(String(m.f.mock.calls[0]?.[0])).toBe("https://e/v1/recommend?k=k&slot=home&limit=6");
      expect(m.f.mock.calls[0]?.[1]?.body).toBeUndefined();
      expect(m.f.mock.calls[0]?.[1]?.method).toBeUndefined();
    }
  });
  it("recommend without a subject is a GET when the query can carry the options", async () => {
    const m = mk("unknown", null);
    await m.api.recommend({
      catalog: "shop",
      strategy: "similar",
      itemId: "sku 1",
      limit: 4,
      fields: ["price", "brand"],
      filters: { categories: ["shoes", "boots"], priceMax: 120, inStock: false },
    });
    const url = new URL(String(m.f.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v1/recommend");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      k: "k",
      catalog: "shop",
      strategy: "similar",
      itemId: "sku 1",
      limit: "4",
      fields: "price,brand",
      categories: "shoes,boots",
      priceMax: "120",
      inStock: "false",
    });
  });
  it("recommend stays a POST with a subject, or with options the query cannot carry", async () => {
    type Opts = Parameters<ReturnType<typeof mk>["api"]["recommend"]>[0];
    const cases: [string, string | null, Opts][] = [
      ["granted", "s1", { slot: "home" }],
      ["unknown", null, { candidateIds: ["a"] }],
      ["unknown", null, { seenIds: ["a"] }],
      ["unknown", null, { rules: { diversity: 1 } }],
      ["unknown", null, { purpose: "recommendations" }],
      ["unknown", null, { filters: { attributes: { color: "red" } } }],
      ["unknown", null, { filters: { brands: ["A, B"] } }],
    ];
    for (const [status, subject, o] of cases) {
      const m = mk(status, subject); // one at a time: mk stubs the global fetch
      await m.api.recommend(o);
      expect(m.f.mock.calls[0]?.[1]?.method).toBe("POST");
      expect(String(m.f.mock.calls[0]?.[0])).toBe("https://e/v1/recommend?k=k");
    }
  });
  it("recommend names its client in X-Bivrotha-Client", async () => {
    const m = mk("unknown", null);
    const api = createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "k",
      version: "1.2.3",
      gate: { status: () => "unknown" },
      subject: () => undefined,
    });
    await api.recommend({ slot: "home" });
    await api.recommend({ slot: "home", client: "widgets" });
    await api.recommend({ candidateIds: ["a"], client: "react-native" });
    const sent = m.f.mock.calls.map(
      (c) => (c[1]?.headers as Record<string, string>)["x-bivrotha-client"],
    );
    expect(sent).toEqual(["sdk/1.2.3", "widgets/1.2.3", "react-native/1.2.3"]);
    // the marker is not part of the request
    expect(String(m.f.mock.calls[1]?.[0])).not.toContain("client");
    expect(String(m.f.mock.calls[2]?.[1]?.body)).not.toContain("client");
  });
  it("recommend maps wire items", async () => {
    const { api } = mk("granted");
    expect(await api.recommend({ candidateIds: ["a", "b"] })).toEqual([
      { id: "a", score: 0.5 },
      { id: "b", score: 0 },
    ]);
  });
  it("recommend carries the whole response on the array", async () => {
    const answer = {
      recId: "r1",
      strategy: "trending",
      slot: "home",
      variant: "b",
      fallback: "no_consent",
      personalized: false,
      removed: [{ id: "z", reason: "seen" }],
      items: [{ itemId: "a", score: 0.5 }, { itemId: "b" }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(answer))),
    );
    const api = createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "k",
      gate: { status: () => "unknown" },
      subject: () => undefined,
    });
    const recs = await api.recommend({ slot: "home" });
    expect(Array.isArray(recs)).toBe(true);
    expect(recs).toHaveLength(2);
    expect(recs.items).toHaveLength(recs.length);
    expect(recs.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(recs.recId).toBe("r1");
    expect(recs.strategy).toBe("trending");
    expect(recs.slot).toBe("home");
    expect(recs.variant).toBe("b");
    expect(recs.fallback).toBe("no_consent");
    expect(recs.personalized).toBe(false);
    expect(recs.removed).toEqual(answer.removed);
    expect(recs.map((i) => i.id)).toEqual(["a", "b"]);
    for (const i of recs) expect(i.recId).toBe("r1");
    // serialising keeps the plain array
    expect(JSON.parse(JSON.stringify(recs))).toHaveLength(2);
    expect(Object.keys(recs)).toEqual(["0", "1"]);
  });
  it("recommend leaves out response fields the edge did not send", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ items: [] }))),
    );
    const api = createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "k",
      gate: { status: () => "unknown" },
      subject: () => undefined,
    });
    const recs = await api.recommend({ slot: "x" });
    expect(recs.items).toEqual([]);
    expect("fallback" in recs).toBe(false);
    expect("removed" in recs).toBe(false);
    expect(recs.slot).toBe("x");
  });
  it("tracer logs and beacons", () => {
    const d = vi.spyOn(console, "debug").mockImplementation(() => {});
    const b = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: b, configurable: true });
    createTracer("https://e/dbg")("x", 1);
    expect(d).toHaveBeenCalled();
    expect(b).toHaveBeenCalled();
  });
});
