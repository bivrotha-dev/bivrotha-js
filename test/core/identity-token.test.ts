import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";

const base = {
  propertyKey: "pk",
  remoteConfig: false,
  consent: { status: () => "granted", subscribe: () => () => {} },
} as never;

const sentHeader = (call: unknown) =>
  ((call as [string, RequestInit])[1].headers as Record<string, string>)["X-Bivrotha-Identity"];

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("identity token (IN-71)", () => {
  it("a token that throws sends no header, and the events still go", async () => {
    const c = createClient({
      ...(base as object),
      identityToken: () => {
        throw new Error("signed out");
      },
    } as never);
    c.track("a");
    await c.flush();
    expect(sentHeader(fetchMock.mock.calls[0])).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    c.destroy();
  });
});

// The shared cases (sdk/conformance.d/in-p37.json): every SDK that takes an identityToken runs them.
type Answer = number | { status: number; error: string };
type Case = {
  name: string;
  sdks?: string[];
  tokens: string[] | null;
  responses: Answer[];
  writes?: number;
  expect: {
    requests: number;
    identityHeaders: (string | null)[];
    tokenCalls: number;
    queued: number;
  };
};
const shared = (suite as unknown as { identityToken: { cases: Case[] } }).identityToken.cases;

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
    const cl = createClient({
      ...(base as object),
      ...(c.tokens ? { identityToken: async () => c.tokens?.[calls++] ?? "idp.jwt.extra" } : {}),
    } as never);
    for (let i = 0; i < (c.writes ?? 1); i++) {
      cl.track("a");
      await cl.flush();
    }
    expect(fetchMock).toHaveBeenCalledTimes(c.expect.requests);
    expect(fetchMock.mock.calls.map(sentHeader).map((h) => h ?? null)).toEqual(
      c.expect.identityHeaders,
    );
    expect(calls).toBe(c.expect.tokenCalls);
    fetchMock.mockImplementation(async () => new Response("{}", { status: 202 }));
    await cl.flush();
    expect(fetchMock.mock.calls.length - c.expect.requests).toBe(c.expect.queued);
    cl.destroy();
  });
}
