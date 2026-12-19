import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import type { BivrothaError } from "../../src/core/errors";
import type {
  ConsentGate,
  ConsentStatus,
  RequestInfo,
  ResponseInfo,
  SdkError,
} from "../../src/core/types";
import { createInstance } from "../../src/full";

const ID = "crossly-test-12345678";
const SAFE = /^[A-Za-z0-9._:-]{8,128}$/;

function gate(initial: ConsentStatus) {
  let s = initial;
  const subs = new Set<() => void>();
  const g: ConsentGate & { set(v: ConsentStatus): void } = {
    status: () => s,
    subscribe: (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    set(v) {
      s = v;
      for (const f of subs) f();
    },
  };
  return g;
}

let globalFetch: ReturnType<typeof vi.fn>;
let beacon: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  globalFetch = vi.fn(async () => new Response("{}", { status: 200 }));
  beacon = vi.fn(() => true);
  vi.stubGlobal("fetch", globalFetch);
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

/**
 * A fake edge: answers each route and, with `echo`, returns the id it was sent in X-Request-Id the
 * way the real edge does. `extra` may answer a path itself (that answer is used as it is).
 */
function fakeEdge(extra: (path: string) => Response | undefined = () => undefined, echo = true) {
  const log: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    log.push({ url, init: init ?? {} });
    const path = new URL(url).pathname;
    const sent =
      (init?.headers as Record<string, string> | undefined)?.["X-Request-Id"] ??
      new URL(url).searchParams.get("rid") ??
      "edge-minted-id";
    const own = extra(path);
    let res: Response;
    if (own) res = own;
    else if (path === "/v1/flags")
      res = new Response(JSON.stringify({ flags: [] }), { headers: { etag: '"1"' } });
    else if (path.endsWith("/messages")) res = new Response(JSON.stringify({ messages: [] }));
    else if (path.endsWith("/features")) res = new Response(JSON.stringify({ features: [] }));
    else if (path === "/v1/recommend") res = new Response(JSON.stringify({ items: [] }));
    else if (path === "/v1/batch") res = new Response("{}", { status: 202 });
    else res = new Response("{}", { status: 200 });
    if (echo && !res.headers.has("x-request-id")) res.headers.set("x-request-id", sent);
    return res;
  });
  return { f: f as unknown as typeof fetch, log };
}

describe("fetch, onRequest and onResponse (DX-18)", () => {
  it("every call goes through the injected fetch; nothing reaches the global fetch or sendBeacon", async () => {
    const edge = fakeEdge();
    const g = gate("granted");
    const requests: RequestInfo[] = [];
    const responses: ResponseInfo[] = [];
    const inst = createInstance({
      propertyKey: "bvp_x",
      consent: g,
      fetch: edge.f,
      transport: "beacon",
      onRequest: (r) => requests.push(r),
      onResponse: (r) => responses.push(r),
    });
    inst.track("a");
    await inst.ready();
    await inst.flush();
    await inst.flags();
    await inst.features(["*"]);
    await inst.recommend({ slot: "home" });
    await inst.lookalike({});
    await inst.lookalikeScore("seed");
    await inst.preferences.get();
    await inst.messages.list();
    g.set("denied"); // the revoke notice
    await new Promise((r) => setTimeout(r, 0));
    inst.destroy();

    expect(globalFetch).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    const ops = new Set(requests.map((r) => r.op));
    for (const op of [
      "batch",
      "config",
      "flags",
      "features",
      "recommend",
      "lookalike",
      "lookalikeScore",
      "preferences",
      "messages",
      "revoke",
    ])
      expect(ops, op).toContain(op);
    // nothing the SDK sent is missing from what the hook saw
    expect(requests).toHaveLength(edge.log.length);
    for (const r of responses) {
      expect([200, 202]).toContain(r.status);
      expect(r.ok).toBe(true);
      expect(r.requestId).toMatch(SAFE);
      expect(r.durationMs).toBeGreaterThanOrEqual(0);
      expect(r.willRetry).toBe(false);
      // the answer's id is the one the SDK sent when it sent one (the fake echoes it like the edge)
      const sent = requests.find((q) => q.url === r.url);
      if (sent?.requestId) expect(r.requestId).toBe(sent.requestId);
    }
  });

  it("beacon transport, page hide and revoke are keepalive fetches when fetch is set", async () => {
    const edge = fakeEdge();
    const g = gate("granted");
    const c = createClient({
      propertyKey: "bvp_x",
      consent: g,
      fetch: edge.f,
      transport: "beacon",
      remoteConfig: false,
    });
    c.track("a");
    await c.flush();
    expect(beacon).not.toHaveBeenCalled();
    c.track("b");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(beacon).not.toHaveBeenCalled();
    expect(edge.log.at(-1)?.init.keepalive).toBe(true);
    g.set("denied");
    await new Promise((r) => setTimeout(r, 0));
    expect(edge.log.at(-1)?.init.keepalive).toBe(true);
    expect(globalFetch).not.toHaveBeenCalled();
    c.destroy();
  });

  it("the image transport cannot be combined with fetch", () => {
    expect(() =>
      createClient({ propertyKey: "bvp_x", fetch: fakeEdge().f, transport: "image" }),
    ).toThrow(/image transport cannot be combined with fetch/);
  });

  it("without fetch, a beacon send still calls onRequest and never onResponse", async () => {
    const requests: RequestInfo[] = [];
    const responses: ResponseInfo[] = [];
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      remoteConfig: false,
      transport: "beacon",
      onRequest: (r) => requests.push(r),
      onResponse: (r) => responses.push(r),
    });
    c.track("a");
    await c.flush();
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(requests.map((r) => r.op)).toEqual(["batch"]);
    expect(responses).toHaveLength(0);
    // a beacon cannot carry a header: the id is in the query
    expect(String(beacon.mock.calls[0]?.[0])).toContain(`rid=${requests[0]?.requestId}`);
    c.destroy();
  });

  it("onResponse carries the requestId and the attempt after a 503 then a 200", async () => {
    let n = 0;
    const edge = fakeEdge((p) =>
      p === "/v1/batch" && n++ === 0
        ? new Response(JSON.stringify({ error: "engine_unavailable" }), { status: 503 })
        : undefined,
    );
    const responses: ResponseInfo[] = [];
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      remoteConfig: false,
      fetch: edge.f,
      flushIntervalMs: 1e6,
      retry: { baseDelayMs: 1, maxDelayMs: 1 },
      onResponse: (r) => responses.push(r),
      onError: () => {},
    });
    c.track("a");
    await c.flush(); // 503: kept, and sent again after the backoff
    await new Promise((r) => setTimeout(r, 30));
    await c.flush();
    expect(responses.map((r) => [r.status, r.attempt, r.willRetry])).toEqual([
      [503, 0, true],
      [202, 1, false],
    ]);
    expect(responses[0]?.requestId).toMatch(SAFE);
    expect(responses[1]?.requestId).not.toBe(responses[0]?.requestId);
    c.destroy();
  });

  it("a network error is a response with status 0 and an error", async () => {
    const responses: ResponseInfo[] = [];
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      remoteConfig: false,
      fetch: (async () => {
        throw new TypeError("offline");
      }) as typeof fetch,
      flushIntervalMs: 1e6,
      onResponse: (r) => responses.push(r),
    });
    c.track("a");
    await c.flush();
    expect(responses[0]).toMatchObject({ status: 0, ok: false, willRetry: true });
    expect(responses[0]?.error).toBeInstanceOf(TypeError);
    c.destroy();
  });

  it("a throwing hook is reported as kind hook and never fails the request", async () => {
    const errors: SdkError[] = [];
    const edge = fakeEdge();
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      remoteConfig: false,
      fetch: edge.f,
      onRequest: () => {
        throw new Error("boom");
      },
      onError: (e) => errors.push(e),
    });
    c.track("a");
    await c.flush();
    expect(edge.log).toHaveLength(1);
    expect(errors.map((e) => e.kind)).toEqual(["hook"]);
    c.destroy();
  });
});

describe("client request ids (DX-92)", () => {
  const send = async (o: Record<string, unknown>, answer?: Response) => {
    // an explicit answer is what the edge said: the fake adds no id of its own to it
    const edge = fakeEdge((p) => (p === "/v1/batch" ? answer : undefined), answer === undefined);
    const errors: SdkError[] = [];
    const responses: ResponseInfo[] = [];
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      remoteConfig: false,
      fetch: edge.f,
      onError: (e) => errors.push(e),
      onResponse: (r) => responses.push(r),
      ...o,
    });
    c.track("a");
    await c.flush();
    c.destroy();
    return { edge, errors, responses };
  };

  it("writes carry the id in the query and no custom header: no extra preflight", async () => {
    const { edge } = await send({ requestId: () => ID });
    const { url, init } = edge.log[0] as { url: string; init: RequestInit };
    expect(new URL(url).searchParams.get("rid")).toBe(ID);
    expect(Object.keys(init.headers as object).map((k) => k.toLowerCase())).toEqual([
      "content-type",
    ]);
  });

  it("requestIdHeader sends X-Request-Id and no rid", async () => {
    const { edge } = await send({ requestId: () => ID, requestIdHeader: true });
    const { url, init } = edge.log[0] as { url: string; init: RequestInit };
    expect(new URL(url).searchParams.has("rid")).toBe(false);
    expect((init.headers as Record<string, string>)["X-Request-Id"]).toBe(ID);
  });

  it("a default id is one the edge keeps", async () => {
    const { edge } = await send({});
    expect(new URL(edge.log[0]?.url ?? "https://x").searchParams.get("rid")).toMatch(SAFE);
  });

  it("a plain GET carries no id; one that already preflights carries the header", async () => {
    const edge = fakeEdge();
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      fetch: edge.f,
      requestId: () => ID,
      onError: () => {},
    });
    await c.ready(); // sdk-config: no custom header
    const cfg = edge.log.find((l) => l.url.includes("/v1/sdk-config"));
    expect(new URL(cfg?.url ?? "https://x").searchParams.has("rid")).toBe(false);
    expect(JSON.stringify(cfg?.init.headers)).not.toMatch(/request-id/i);
    c.destroy();

    const h = fakeEdge();
    const c2 = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      fetch: h.f,
      appId: "com.example.app", // a custom header: the request preflights anyway
      requestId: () => ID,
      onError: () => {},
    });
    await c2.ready();
    expect((h.log[0]?.init.headers as Record<string, string>)["X-Request-Id"]).toBe(ID);
    c2.destroy();
  });

  it("an error carries the body's requestId, else the answer header's, else the one sent", async () => {
    const withBody = await send(
      { requestId: () => ID },
      new Response(JSON.stringify({ error: "invalid_envelope", requestId: "srv-req-87654321" }), {
        status: 400,
        headers: { "x-request-id": "hdr-req-87654321" },
      }),
    );
    expect(withBody.errors[0]?.requestId).toBe("srv-req-87654321");
    expect((withBody.errors[0]?.error as BivrothaError).requestId).toBe("srv-req-87654321");

    const header = await send(
      { requestId: () => ID },
      new Response(JSON.stringify({ error: "invalid_envelope" }), {
        status: 400,
        headers: { "x-request-id": "hdr-req-87654321" },
      }),
    );
    expect(header.errors[0]?.requestId).toBe("hdr-req-87654321");

    const sent = await send(
      { requestId: () => ID },
      new Response(JSON.stringify({ error: "invalid_envelope" }), { status: 400 }),
    );
    expect(sent.errors[0]?.requestId).toBe(ID);
  });

  it("onResponse fires for success and failure with the status and the id", async () => {
    const ok = await send({ requestId: () => ID });
    expect(ok.responses[0]).toMatchObject({ status: 202, requestId: ID, op: "batch" });
    expect(ok.responses[0]?.method).toBe("POST");
    expect(ok.responses[0]?.path).toBe("/v1/batch");
    const bad = await send(
      { requestId: () => ID },
      new Response("{}", { status: 400, headers: { "x-request-id": "hdr-req-87654321" } }),
    );
    expect(bad.responses[0]).toMatchObject({
      status: 400,
      ok: false,
      requestId: "hdr-req-87654321",
    });
  });

  it("a network error carries the id that was sent", async () => {
    const errors: SdkError[] = [];
    const c = createClient({
      propertyKey: "bvp_x",
      consent: gate("granted"),
      remoteConfig: false,
      fetch: (async () => {
        throw new TypeError("offline");
      }) as typeof fetch,
      requestId: () => ID,
      retry: { maxRetries: 1 },
      onError: (e) => errors.push(e),
    });
    c.track("a");
    await c.flush();
    expect(errors[0]?.requestId).toBe(ID);
    c.destroy();
  });
});
