import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";

const base = {
  propertyKey: "pk",
  remoteConfig: false,
  consent: { status: () => "granted", subscribe: () => () => {} },
} as never;

const refused = (code: string, status = 401) =>
  new Response(JSON.stringify({ error: code, retryable: false }), { status });
const sentHeader = (call: unknown) =>
  ((call as [string, RequestInit])[1].headers as Record<string, string>)["X-Bivrotha-Visitor"];

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("write proof (EV-23)", () => {
  it("sends the provider's token on writes, asked for this anonymous id", async () => {
    const provider = vi.fn(async (id: string) => `v1.99999999999.${id}`);
    const c = createClient({ ...(base as object), visitorTokenProvider: provider } as never);
    c.track("a");
    await c.flush();
    expect(provider).toHaveBeenCalledWith(c.getAnonymousId());
    expect(sentHeader(fetchMock.mock.calls[0])).toBe(`v1.99999999999.${c.getAnonymousId()}`);
    c.track("b");
    await c.flush();
    expect(provider).toHaveBeenCalledTimes(1); // a token that has not expired is kept
    c.destroy();
  });

  it("asks again when the token has expired", async () => {
    let n = 0;
    const provider = vi.fn(async () => (n++ === 0 ? "v1.1.old" : "v1.99999999999.new"));
    const c = createClient({ ...(base as object), visitorTokenProvider: provider } as never);
    c.track("a");
    await c.flush();
    c.track("b");
    await c.flush();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(sentHeader(fetchMock.mock.calls[1])).toBe("v1.99999999999.new");
    c.destroy();
  });

  it("after 401 visitor_token_required asks the provider once and retries the batch", async () => {
    fetchMock.mockResolvedValueOnce(refused("visitor_token_required"));
    let n = 0;
    const provider = vi.fn(async () => `v1.99999999999.t${n++}`);
    const c = createClient({ ...(base as object), visitorTokenProvider: provider } as never);
    c.track("a");
    await c.flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentHeader(fetchMock.mock.calls[0])).toBe("v1.99999999999.t0");
    expect(sentHeader(fetchMock.mock.calls[1])).toBe("v1.99999999999.t1");
    expect(c.droppedExpired()).toBe(0);
    c.destroy();
  });

  it("keeps the events queued when the retry is refused too", async () => {
    fetchMock.mockImplementation(async () => refused("visitor_token_invalid", 403));
    const provider = vi.fn(async () => "v1.99999999999.x");
    const onError = vi.fn();
    const c = createClient({
      ...(base as object),
      visitorTokenProvider: provider,
      retry: { maxRetries: 5 },
      onError,
    } as never);
    c.track("a");
    await c.flush();
    expect(fetchMock).toHaveBeenCalledTimes(2); // one try and one retry, no more
    expect(onError).not.toHaveBeenCalled(); // not dropped: it will be tried again
    c.destroy();
  });

  it("sends no header without a token, and a static visitorToken is used as it is", async () => {
    const c = createClient({ ...(base as object) } as never);
    c.track("a");
    await c.flush();
    expect(sentHeader(fetchMock.mock.calls[0])).toBeUndefined();
    c.destroy();
    const d = createClient({ ...(base as object), visitorToken: "v1.99999999999.s" } as never);
    d.track("a");
    await d.flush();
    expect(sentHeader(fetchMock.mock.calls[1])).toBe("v1.99999999999.s");
    d.destroy();
  });

  it("the image transport sends vt and a referrerPolicy of origin", async () => {
    const imgs: { src: string; referrerPolicy?: string }[] = [];
    vi.stubGlobal(
      "Image",
      class {
        referrerPolicy?: string;
        set src(v: string) {
          imgs.push({
            src: v,
            ...(this.referrerPolicy ? { referrerPolicy: this.referrerPolicy } : {}),
          });
        }
      },
    );
    const c = createClient({
      ...(base as object),
      transport: "image",
      visitorTokenProvider: async () => "v1.99999999999.img",
    } as never);
    c.track("a");
    await c.flush();
    expect(imgs[0]?.referrerPolicy).toBe("origin");
    expect(imgs[0]?.src).toMatch(/&vt=v1\.99999999999\.img(&rid=[\w-]+)?$/);
    c.destroy();
  });

  it("the beacon transport sends vt in the query", async () => {
    const c = createClient({
      ...(base as object),
      transport: "beacon",
      visitorTokenProvider: async () => "v1.99999999999.b",
    } as never);
    c.track("a");
    await c.flush();
    expect(navigator.sendBeacon).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1\/batch\?k=pk&vt=v1\.99999999999\.b(&rid=[\w-]+)?$/),
      expect.any(String),
    );
    c.destroy();
  });
});

// The shared cases (sdk/conformance.d/ev-p7.json): every SDK that takes a visitorTokenProvider runs them.
type Answer = number | { status: number; error: string };
type WriteProofCase = {
  name: string;
  sdks?: string[];
  provider: string[] | null;
  responses: Answer[];
  writes?: number;
  expect: {
    requests: number;
    visitorHeaders: (string | null)[];
    providerCalls: number;
    providerArgIsAnonymousId?: boolean;
    queued: number;
  };
};
const shared = (suite as unknown as { writeProof: { cases: WriteProofCase[] } }).writeProof.cases;

for (const c of shared.filter((x) => !x.sdks || x.sdks.includes("js"))) {
  it(`conformance: ${c.name}`, async () => {
    let n = 0;
    fetchMock.mockImplementation(async () => {
      const a = c.responses[n++] ?? 202;
      return typeof a === "number"
        ? new Response("{}", { status: a })
        : new Response(JSON.stringify({ error: a.error, retryable: false }), { status: a.status });
    });
    let calls = 0;
    const args: string[] = [];
    const provider = c.provider
      ? async (id: string) => {
          args.push(id);
          return c.provider?.[calls++] ?? "v1.99999999999.extra";
        }
      : undefined;
    const cl = createClient({
      ...(base as object),
      ...(provider ? { visitorTokenProvider: provider } : {}),
    } as never);
    for (let i = 0; i < (c.writes ?? 1); i++) {
      cl.track("a");
      await cl.flush();
    }
    expect(fetchMock).toHaveBeenCalledTimes(c.expect.requests);
    expect(fetchMock.mock.calls.map(sentHeader).map((h) => h ?? null)).toEqual(
      c.expect.visitorHeaders,
    );
    expect(calls).toBe(c.expect.providerCalls);
    if (c.expect.providerArgIsAnonymousId) expect(args).toEqual([cl.getAnonymousId()]);
    fetchMock.mockImplementation(async () => new Response("{}", { status: 202 }));
    await cl.flush();
    expect(fetchMock.mock.calls.length - c.expect.requests).toBe(c.expect.queued);
    cl.destroy();
  });
}
