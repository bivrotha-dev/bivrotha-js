// The browser cases of the `quotaStop` section of sdk/conformance.d/op-p7.json (OP-45, OP-46).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fragment from "../../../conformance.d/op-p7.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import type { ConsentGate, SdkError } from "../../src/core/types";
import { queued } from "../support/queue-keys";

type Answer = { status: number; headers?: Record<string, string>; body?: unknown };
type Case = {
  name: string;
  scopes: string[];
  startsAt?: string;
  resumeAfterMs?: number;
  responses: Answer[];
  steps: { do: string; name?: string; ms?: number }[];
  expect: { requests: number; queued?: number; errors?: unknown[]; warnings?: number };
};
const cases = (fragment as unknown as { quotaStop: { cases: Case[] } }).quotaStop.cases.filter(
  (c) => c.scopes.includes("browser"),
);

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
let start: string;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  start = "2026-12-19T12:00:00Z";
  vi.useFakeTimers({ toFake: ["Date"] });
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

for (const c of cases) {
  it(`quotaStop: ${c.name}`, async () => {
    vi.setSystemTime(new Date(c.startsAt ?? start));
    const answers = [...c.responses];
    const fetchMock = vi.fn(async () => {
      const a = answers.shift();
      return a
        ? new Response(JSON.stringify(a.body ?? null), {
            status: a.status,
            headers: { "content-type": "application/json", ...a.headers },
          })
        : new Response(null, { status: 202 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const errors: SdkError[] = [];
    const warn = vi.fn();
    const cl = createClient({
      propertyKey: "bvp_test",
      remoteConfig: false,
      consent: granted,
      flushIntervalMs: 1e9,
      retry: { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 },
      onError: (e) => errors.push(e),
      logger: { error() {}, warn, info() {}, debug() {} },
    });
    for (const s of c.steps) {
      if (s.do === "track") cl.track(s.name ?? "e");
      else if (s.do === "flush") await cl.flush();
      else if (s.do === "advance") vi.setSystemTime(Date.now() + (s.ms ?? 0));
      else throw new Error(`unknown step ${s.do}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(c.expect.requests);
    if (c.expect.queued !== undefined)
      expect(queued()).toHaveLength(c.expect.queued);
    if (c.expect.errors) expect(errors).toMatchObject(c.expect.errors);
    if (c.expect.warnings !== undefined) expect(warn).toHaveBeenCalledTimes(c.expect.warnings);
    if (c.resumeAfterMs !== undefined) {
      // at resetsAt one more flush goes out, with both events
      vi.setSystemTime(new Date(c.startsAt ?? start).getTime() + c.resumeAfterMs);
      await cl.flush();
      expect(fetchMock).toHaveBeenCalledTimes(c.expect.requests + 1);
    }
    cl.destroy();
  });
}
