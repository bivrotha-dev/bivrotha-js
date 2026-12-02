import { afterEach, describe, expect, it, vi } from "vitest";
import { createTracer } from "../../src/debug/index";
import { createFeatures, globMatch } from "../../src/features/index";

const mk = (status: string, subject: string | null = "s1") => {
  const f = vi.fn(
    async (_u: string) =>
      new Response(
        JSON.stringify({
          features: { "interest.travel": 0.9, intent: "buy", other: 1 },
          items: [{ id: "a" }, { id: "b" }],
        }),
      ),
  );
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createFeatures({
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
    expect(globMatch("interest.*", "interest.travel")).toBe(true);
    expect(globMatch("interest.*", "interestXtravel")).toBe(false);
  });
  it("filters by pattern and calls the profile endpoint", async () => {
    const { f, api } = mk("granted");
    expect(await api.features(["interest.*", "intent"])).toEqual({
      "interest.travel": 0.9,
      intent: "buy",
    });
    expect(String(f.mock.calls[0]?.[0])).toContain("https://e/v1/profiles/s1/features?key=k");
  });
  it("fails closed without consent or subject", async () => {
    for (const m of [mk("unknown"), mk("granted", null)]) {
      expect(await m.api.features(["*"])).toEqual({});
      expect(await m.api.recommend({ slot: "s", catalog: "c" })).toEqual([]);
      expect(m.f).not.toHaveBeenCalled();
    }
  });
  it("recommend honors limit", async () => {
    const { api } = mk("granted");
    expect(await api.recommend({ slot: "s", catalog: "c", limit: 1 })).toEqual([{ id: "a" }]);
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
