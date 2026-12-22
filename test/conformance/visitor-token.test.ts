// The visitorTokens section of sdk/conformance.json (CS-79): the retry on a refused token and the
// revoke that reset() sends.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import { failed } from "../../src/core/errors";
import type { ConsentStatus } from "../../src/core/types";
import { createFeatures } from "../../src/features/index";

type Retry = {
  name: string;
  tokens: string[];
  exchanges: { status: number; response: unknown }[];
  expect: { sentTokens: string[]; outcome: "ok" | "error" };
};
type Reset = {
  name: string;
  token: string | null;
  consent: ConsentStatus;
  expect: null | { method: string; path: string; token: string; subject: string };
};
const { retry, reset } = (suite as unknown as { visitorTokens: { retry: Retry[]; reset: Reset[] } })
  .visitorTokens;

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

const sent = (): (string | undefined)[] =>
  fetchMock.mock.calls.map(
    ([, i]) => (i?.headers as Record<string, string> | undefined)?.["x-bivrotha-visitor"],
  );

for (const c of retry) {
  it(`retry: ${c.name}`, async () => {
    const answers = [...c.exchanges];
    fetchMock.mockImplementation(async () => {
      const a = answers.shift();
      if (!a) throw new Error("more calls than the vector allows");
      return new Response(JSON.stringify(a.response), { status: a.status });
    });
    const tokens = [...c.tokens];
    const last = c.tokens.at(-1);
    const api = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "s1",
      visitorToken: () => (tokens.length ? tokens.shift() : last),
    });
    const r = await api.preferences.get().then(
      () => "ok",
      () => "error",
    );
    expect(r).toBe(c.expect.outcome);
    expect(sent().filter((t) => t !== undefined)).toEqual(c.expect.sentTokens);
  });
}

for (const c of reset) {
  it(`reset: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
    localStorage.setItem("bvr_aid", "old-anonymous-id");
    const cl = createClient({
      propertyKey: "pk",
      remoteConfig: false,
      flushIntervalMs: 1e6,
      consent: { status: () => c.consent, subscribe: () => () => {} },
      ...(c.token ? { visitorToken: c.token } : {}),
    });
    fetchMock.mockClear();
    cl.reset();
    const revokes = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/v1/visitor-tokens/revoke"),
    );
    if (c.expect === null) {
      expect(revokes).toHaveLength(0);
    } else {
      expect(revokes).toHaveLength(1);
      const [u, i] = revokes[0] ?? [];
      expect(new URL(String(u)).pathname).toBe(c.expect.path);
      expect(i.method).toBe(c.expect.method);
      expect(i.headers["x-bivrotha-visitor"]).toBe(c.expect.token);
      expect(JSON.parse(String(i.body))).toEqual({ subject: c.expect.subject });
    }
    cl.destroy();
  });
}
