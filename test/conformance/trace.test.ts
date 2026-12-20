// The `trace` section of the one conformance file (DX-107): sdk/conformance.json.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json";
import { createClient } from "../../src/core/client";
import type { ConsentGate } from "../../src/core/types";

interface Case {
  name: string;
  sdks?: string[];
  traceparent: string | null;
  expect: { traceparent: string | null };
}

const cases = (suite as unknown as { trace: { cases: Case[] } }).trace.cases;
const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

/** The event named "e" among everything the stubbed fetch received. */
const sentEvent = (): Record<string, unknown> | undefined =>
  fetchMock.mock.calls
    .flatMap(([, init]) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { events?: Record<string, unknown>[] };
      return body.events ?? [];
    })
    .find((e) => e.eventName === "e");

describe("trace conformance", () => {
  for (const c of cases.filter((x) => !x.sdks || x.sdks.includes("js"))) {
    it(c.name, async () => {
      const cl = createClient({
        propertyKey: "pk",
        remoteConfig: false,
        consent: granted,
        transport: "fetch",
        traceparent: () => c.traceparent ?? undefined,
      });
      cl.track("e");
      await cl.flush();
      const sent = sentEvent();
      expect(sent).toBeDefined();
      expect((sent?.traceparent as string | undefined) ?? null).toBe(c.expect.traceparent);
      cl.destroy();
    });
  }

  it("a throwing option sends the event without a traceparent", async () => {
    const cl = createClient({
      propertyKey: "pk",
      remoteConfig: false,
      consent: granted,
      transport: "fetch",
      traceparent: () => {
        throw new Error("tracer down");
      },
    });
    cl.track("e");
    await cl.flush();
    const sent = sentEvent();
    expect(sent).toBeDefined();
    expect(sent?.traceparent).toBeUndefined();
    cl.destroy();
  });
});
