// The browser cases of the `wrongRegion` section of sdk/conformance.json (CS-56).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import type { ConsentGate, SdkError } from "../../src/core/types";
import { queued, queueKeys } from "../support/queue-keys";

type Case = {
  name: string;
  scopes: string[];
  response: { status: number; body: unknown };
  steps: { do: string; name?: string; ms?: number }[];
  expect: {
    requests: number;
    status: string;
    region?: string;
    edgeRegion?: string;
    endpoint?: string;
    errors?: { kind: string; region: string; endpoint: string }[];
    queued?: number;
  };
};
const cases = (suite as unknown as { wrongRegion: { cases: Case[] } }).wrongRegion.cases.filter(
  (c) => c.scopes.includes("browser"),
);

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T00:00:00Z"));
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

for (const c of cases) {
  it(`wrongRegion: ${c.name}`, async () => {
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(c.response.body), {
          status: c.response.status,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const errors: SdkError[] = [];
    const make = () =>
      createClient({
        propertyKey: "pk",
        remoteConfig: false,
        consent: granted,
        onError: (e) => errors.push(e),
        logger: { error() {}, warn() {}, info() {}, debug() {} },
      });
    let cl = make();
    for (const s of c.steps) {
      if (s.do === "track") cl.track(s.name ?? "e");
      else if (s.do === "flush") await cl.flush();
      else if (s.do === "advance") vi.setSystemTime(Date.now() + (s.ms ?? 0));
      else if (s.do === "newClient") {
        cl.destroy();
        cl = make();
      } else throw new Error(`unknown step ${s.do}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(c.expect.requests);
    expect(cl.status()).toBe(c.expect.status);
    if (c.expect.status === "wrong_region") {
      expect(cl.wrongRegion()).toMatchObject({
        region: c.expect.region,
        edgeRegion: "us",
        endpoint: c.expect.endpoint ?? "https://edge-eu.bivrotha.com",
      });
    } else expect(cl.wrongRegion()).toBeUndefined();
    if (c.expect.queued !== undefined) {
      expect(queued()).toHaveLength(c.expect.queued);
    }
    // one onError per client that met the 421, never one per refused batch
    if (c.expect.errors)
      expect(errors.filter((e) => e.kind === "wrong_region")).toMatchObject(c.expect.errors);
    cl.destroy();
  });
}

it("wrongRegion: a halt is dropped when the region option changes or the key differs", async () => {
  const f = vi.fn(
    async () =>
      new Response(JSON.stringify({ error: "wrong_region", region: "eu", edgeRegion: "us" }), {
        status: 421,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", f);
  const make = (o: { region?: "eu"; propertyKey?: string }) =>
    createClient({
      propertyKey: o.propertyKey ?? "pk",
      ...(o.region ? { region: o.region } : {}),
      remoteConfig: false,
      consent: granted,
      logger: { error() {}, warn() {}, info() {}, debug() {} },
    });
  let cl = make({});
  cl.track("a");
  await cl.flush();
  expect(cl.status()).toBe("wrong_region");
  cl.destroy();
  cl = make({}); // same config: still halted, no new request
  expect(cl.status()).toBe("wrong_region");
  cl.destroy();
  cl = make({ region: "eu" }); // the fix the error text asks for
  expect(cl.status()).toBe("ok");
  cl.track("b");
  await cl.flush();
  expect(f).toHaveBeenCalledTimes(2);
  cl.destroy();
  sessionStorage.clear();
  cl = make({});
  cl.track("c");
  await cl.flush();
  cl.destroy();
  cl = make({ propertyKey: "other" }); // another property in the same tab
  expect(cl.status()).toBe("ok");
  cl.destroy();
});
