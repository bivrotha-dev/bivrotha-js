import { afterEach, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

const timing = { "server-timing": "edge;dur=3.2, engine;dur=11.8" };
const api = (body: unknown, headers: Record<string, string> = {}) => {
  const f = vi.fn(
    async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(body), { headers }),
  );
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

it("features sends timeoutMs and reports the deadline fallback and the timing without changing the map", async () => {
  const m = api(
    { features: [], fallback: "deadline", personalized: false },
    { ...timing, "x-bivrotha-fallback": "deadline" },
  );
  const out = await m.api.features(["*"], { timeoutMs: 150 });
  expect(String(m.f.mock.calls[0]?.[0])).toContain("&timeoutMs=150");
  expect(m.f.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  expect(out).toEqual({}); // the map itself stays a plain map
  expect(out.fallback).toBe("deadline");
  expect(out.serverTiming).toEqual({ edgeMs: 3.2, engineMs: 11.8 });
});

it("a read without timeoutMs sends none and no abort signal", async () => {
  const m = api({ features: [{ key: "a", value: 1 }] }, timing);
  const out = await m.api.features(["a"]);
  expect(String(m.f.mock.calls[0]?.[0])).not.toContain("timeoutMs");
  expect(m.f.mock.calls[0]?.[1]?.signal ?? undefined).toBeUndefined(); // none, or null (the fetch default)
  expect(out).toEqual({ a: 1 });
  expect(out.fallback).toBeUndefined();
});

it("refuses a timeoutMs the edge would refuse, before any call", async () => {
  const m = api({});
  await expect(m.api.features(["*"], { timeoutMs: 10 })).rejects.toThrow(/timeoutMs/);
  await expect(m.api.recommend({ timeoutMs: 10 })).rejects.toThrow(/timeoutMs/);
  await expect(m.api.recommend({ timeoutMs: 60001 })).rejects.toThrow(/timeoutMs/);
  expect(m.f).not.toHaveBeenCalled();
});

it("recommend sends timeoutMs less 50 ms in the body and carries fallback and serverTiming", async () => {
  const m = api({ recId: "r1", fallback: "deadline", personalized: false, items: [] }, timing);
  const recs = await m.api.recommend({ timeoutMs: 120 });
  expect(JSON.parse(String(m.f.mock.calls[0]?.[1]?.body)).timeoutMs).toBe(70);
  expect(recs.fallback).toBe("deadline");
  expect(recs.serverTiming).toEqual({ edgeMs: 3.2, engineMs: 11.8 });
});

it("lookalike sends timeoutMs in the query, not the body", async () => {
  const m = api(
    { status: "deadline", fallback: "deadline" },
    { "x-bivrotha-fallback": "deadline" },
  );
  const r = await m.api.lookalike({ localHour: 9 }, { timeoutMs: 100 });
  expect(String(m.f.mock.calls[0]?.[0])).toContain("&timeoutMs=100");
  expect(JSON.parse(String(m.f.mock.calls[0]?.[1]?.body))).not.toHaveProperty("timeoutMs");
  expect((r as { fallback?: string }).fallback).toBe("deadline");
});

it("profile at the deadline is an unknown visitor, marked", async () => {
  const m = api({ profile: null, fallback: "deadline" }, { "x-bivrotha-fallback": "deadline" });
  expect(await m.api.profile({ timeoutMs: 100 })).toEqual({ known: false, fallback: "deadline" });
});
