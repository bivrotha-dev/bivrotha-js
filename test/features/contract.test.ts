import { afterEach, expect, it, vi } from "vitest";
// Fixtures are shared with the Go edge test (network/internal/edge/contract_test.go).
import featuresWire from "../../../../network/internal/edge/testdata/features_wire.json";
import recommendWire from "../../../../network/internal/edge/testdata/recommend_wire.json";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

const api = (body: unknown) => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(body)));
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createFeatures({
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
  expect(await m.api.features(["interest.*", "intent"])).toEqual({
    "interest.travel": 0.9,
    intent: 2,
  });
  expect(m.f.mock.calls[0]?.[0]).toBe(`https://e${w.request}`);
});

it("recommend request/response match the edge fixture", async () => {
  const w = recommendWire;
  const m = api(w.response);
  expect(await m.api.recommend({ candidateIds: ["a", "b"], limit: 1 })).toEqual([
    { id: "a", score: 0.5 },
  ]);
  expect(JSON.parse(String(m.f.mock.calls[0]?.[1]?.body))).toEqual(w.request);
});
