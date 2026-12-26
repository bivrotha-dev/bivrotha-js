// The browser cases of the `testMode` section of sdk/conformance.json (DX-94).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import type { ConsentGate, ConsentStatus } from "../../src/core/types";

type Case = {
  name: string;
  scope: string;
  option: boolean | null;
  steps: { do: string; name?: string; state?: string }[];
  expect: { sent: string[][]; marker: boolean };
};
const cases = (suite as unknown as { testMode: { cases: Case[] } }).testMode.cases.filter(
  (c) => c.scope === "browser",
);

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

for (const c of cases) {
  it(`testMode: ${c.name}`, async () => {
    let s: ConsentStatus = "unknown";
    const subs = new Set<() => void>();
    const gate: ConsentGate = {
      status: () => s,
      subscribe: (f) => {
        subs.add(f);
        return () => subs.delete(f);
      },
    };
    const cl = createClient({
      propertyKey: "pk",
      remoteConfig: false,
      consent: gate,
      ...(c.option === null ? {} : { test: c.option }),
    });
    for (const step of c.steps) {
      if (step.do === "track") cl.track(step.name ?? "e");
      else if (step.do === "consent") {
        s = step.state as ConsentStatus;
        for (const f of subs) f();
      } else if (step.do === "flush") await cl.flush();
      else throw new Error(`unknown step ${step.do}`);
    }
    await cl.flush();
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls.length).toBeGreaterThan(0);
    const events = calls.flatMap(([, i]) => JSON.parse(String(i?.body ?? "{}")).events ?? []);
    for (const [url, init] of calls) {
      expect(new URL(url).searchParams.get("test") === "1").toBe(c.expect.marker);
      expect(JSON.stringify(init?.headers ?? {})).not.toMatch(/test/i); // a query, never a header
    }
    for (const e of events) expect(e.test === true).toBe(c.expect.marker);
    cl.destroy();
  });
}
