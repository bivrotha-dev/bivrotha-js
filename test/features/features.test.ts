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
            { key: "intent", value: 2 },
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
    expect(globMatch("interest.*", "affinity:commerce.travel")).toBe(true);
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
      const body = JSON.parse(String(m.f.mock.calls[0]?.[1]?.body));
      expect(body).toEqual({ slot: "home", limit: 6 });
    }
  });
  it("recommend maps wire items", async () => {
    const { api } = mk("granted");
    expect(await api.recommend({ candidateIds: ["a", "b"] })).toEqual([
      { id: "a", score: 0.5 },
      { id: "b", score: 0 },
    ]);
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
