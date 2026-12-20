import { afterEach, expect, it, vi } from "vitest";
// Fixtures are shared with the Go edge test (network/internal/edge/contract_test.go).
import featuresWire from "../../../../network/internal/edge/testdata/features_wire.json";
import recommendWire from "../../../../network/internal/edge/testdata/recommend_wire.json";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

const api = (body: unknown) => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(body)));
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "s1",
    }),
  };
};

it("features request/response match the edge fixture", async () => {
  const w = featuresWire;
  const m = api(w.response);
  expect(await m.api.features(["affinity:*", "intent"])).toEqual({
    "affinity:commerce.travel": 0.9,
    intent: 2,
  });
  expect(m.f.mock.calls[0]?.[0]).toBe(`https://e${w.request}`);
});

it("recommend request/response match the edge fixture", async () => {
  const w = recommendWire;
  const m = api(w.response);
  const items = await m.api.recommend({
    catalog: "shop",
    candidateIds: ["a", "b"],
    limit: 1,
    locale: "es-MX",
    rules: { collapse: "groupId" },
  });
  expect(items).toEqual([
    {
      id: "a",
      score: 0.5,
      relevance: 0.5,
      source: "profile_interests",
      asOf: "2026-12-17T12:00:00Z",
      reason: { code: "interests", text: "Matches your interests" },
      title: "Trail boots",
      url: "https://shop.example/a",
      price: 89,
      currency: "USD",
      available: true,
      recId: w.response.recId,
      strategy: "for_you",
    },
  ]);
  // the SDK adds its own deadline (300 ms default minus 50); the fixture is everything else
  const { timeoutMs, ...sent } = JSON.parse(String(m.f.mock.calls[0]?.[1]?.body));
  expect(timeoutMs).toBe(250);
  expect(sent).toEqual(w.request);
});
