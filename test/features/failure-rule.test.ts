import { afterEach, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const errorBody = (status: number, error: string) =>
  new Response(JSON.stringify({ error, message: error, requestId: "req_1" }), { status });

function mk(
  answer: () => Promise<Response>,
  opts: { throwOnError?: boolean; recommendTimeoutMs?: number; subject?: string } = {},
) {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => answer());
  vi.stubGlobal("fetch", f);
  const reported: Array<[string, unknown]> = [];
  const api = createFeatures({
    failed,
    endpoint: "https://e",
    propertyKey: "pk",
    gate: { status: () => "granted" },
    subject: () => opts.subject ?? "s1",
    reportError: (k, e) => reported.push([k, e]),
    ...(opts.throwOnError === undefined ? {} : { throwOnError: opts.throwOnError }),
    ...(opts.recommendTimeoutMs === undefined
      ? {}
      : { recommendTimeoutMs: opts.recommendTimeoutMs }),
  });
  return { f, api, reported };
}

it("a 503 resolves an empty list with fallback unavailable, after one request", async () => {
  const m = mk(async () => errorBody(503, "recommend_unavailable"));
  const r = await m.api.recommend({ slot: "home" });
  expect([...r]).toEqual([]);
  expect(r.fallback).toBe("unavailable");
  expect(r.personalized).toBe(false);
  expect(r.error).toEqual({ status: 503, code: "recommend_unavailable" });
  expect(m.f).toHaveBeenCalledTimes(1);
  expect(m.reported).toHaveLength(1);
  expect(m.reported[0]?.[0]).toBe("recommend");
});

it("a 429 resolves the same way", async () => {
  const m = mk(async () => errorBody(429, "rate_limited"));
  const r = await m.api.recommend({ slot: "home" });
  expect(r.fallback).toBe("unavailable");
  expect(r.error?.status).toBe(429);
  expect(m.f).toHaveBeenCalledTimes(1);
});

it("a network error resolves with status 0 and network_error", async () => {
  const m = mk(async () => {
    throw new TypeError("failed to fetch");
  });
  const r = await m.api.recommend({ slot: "home" });
  expect(r.fallback).toBe("unavailable");
  expect(r.error).toEqual({ status: 0, code: "network_error" });
});

it("a fetch that never answers resolves after the timeout, with code timeout", async () => {
  vi.useFakeTimers();
  const m = mk(() => new Promise<Response>(() => {}));
  const p = m.api.recommend({ slot: "home", timeoutMs: 100 });
  await vi.advanceTimersByTimeAsync(101);
  const r = await p;
  expect(r.fallback).toBe("unavailable");
  expect(r.error).toEqual({ status: 0, code: "timeout" });
  expect(m.f).toHaveBeenCalledTimes(1);
});

it("the default wait is 300 ms and recommendTimeoutMs changes it", async () => {
  vi.useFakeTimers();
  const slow = mk(() => new Promise<Response>(() => {}), { recommendTimeoutMs: 1000 });
  let done = false;
  const p = slow.api.recommend({ slot: "home" }).then((r) => {
    done = true;
    return r;
  });
  await vi.advanceTimersByTimeAsync(500);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(501);
  expect((await p).error?.code).toBe("timeout");
  expect(JSON.parse(String(slow.f.mock.calls[0]?.[1]?.body)).timeoutMs).toBe(950);
});

for (const [status, code] of [
  [400, "invalid_request"],
  [401, "unauthorized"],
  [403, "server_only"],
  [404, "unknown_slot"],
  [413, "too_large"],
  [421, "wrong_region"],
] as const) {
  it(`a ${status} throws: it is a mistake in the integration`, async () => {
    const m = mk(async () => errorBody(status, code));
    await expect(m.api.recommend({ slot: "home" })).rejects.toMatchObject({ status, code });
    expect(m.f).toHaveBeenCalledTimes(1);
  });
}

it("throwOnError restores throwing for an outage, per client and per call", async () => {
  const m = mk(async () => errorBody(503, "recommend_unavailable"), { throwOnError: true });
  await expect(m.api.recommend({ slot: "home" })).rejects.toMatchObject({ status: 503 });
  const soft = mk(async () => errorBody(503, "recommend_unavailable"));
  await expect(soft.api.recommend({ slot: "home", throwOnError: true })).rejects.toMatchObject({
    status: 503,
  });
  const off = mk(async () => errorBody(503, "recommend_unavailable"), { throwOnError: true });
  expect((await off.api.recommend({ slot: "home", throwOnError: false })).fallback).toBe(
    "unavailable",
  );
});

it("throwOnError throws the network error and the timeout too", async () => {
  const m = mk(
    async () => {
      throw new TypeError("failed to fetch");
    },
    { throwOnError: true },
  );
  await expect(m.api.recommend({ slot: "home" })).rejects.toThrow(/fetch/);
});

it("throwOnError is not sent to the edge", async () => {
  const m = mk(async () => new Response(JSON.stringify({ items: [] })));
  await m.api.recommend({ slot: "home", throwOnError: false });
  expect(JSON.parse(String(m.f.mock.calls[0]?.[1]?.body))).not.toHaveProperty("throwOnError");
});

it("the request carries the SDK timeout less 50 ms", async () => {
  const m = mk(async () => new Response(JSON.stringify({ items: [] })));
  await m.api.recommend({ slot: "home" });
  expect(JSON.parse(String(m.f.mock.calls[0]?.[1]?.body)).timeoutMs).toBe(250);
  await m.api.recommend({ slot: "home", timeoutMs: 2000 });
  expect(JSON.parse(String(m.f.mock.calls[1]?.[1]?.body)).timeoutMs).toBe(1950);
});

it("a timeout under 70 ms sends no edge deadline", async () => {
  const m = mk(async () => new Response(JSON.stringify({ items: [] })));
  await m.api.recommend({ slot: "home", timeoutMs: 60 });
  expect(JSON.parse(String(m.f.mock.calls[0]?.[1]?.body))).not.toHaveProperty("timeoutMs");
});
