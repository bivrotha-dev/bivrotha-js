// The `trace-propagation` section of the one conformance file (OP-88): sdk/conformance.json.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json";
import { createClient } from "../../src/core/client";
import type { ConsentGate } from "../../src/core/types";

interface Case {
  name: string;
  sdks?: string[];
  activeSpan: string | null;
  propagateTrace: boolean | null;
  traceparent: string | null;
  expect: { traceparent: string | null };
}

const cases = (suite as unknown as { "trace-propagation": { cases: Case[] } })["trace-propagation"]
  .cases;
const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const OTEL = Symbol.for("opentelemetry.js.api.1");

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as Record<symbol, unknown>)[OTEL];
});

/** What the OpenTelemetry API registers, with an active span of this traceparent. */
const activeSpan = (tp: string) => {
  const [, traceId, spanId, flags] = tp.split("-");
  (globalThis as Record<symbol, unknown>)[OTEL] = {
    context: {
      active: () => ({
        getValue: (k: symbol) =>
          k === Symbol.for("OpenTelemetry Context Key SPAN")
            ? {
                spanContext: () => ({
                  traceId,
                  spanId,
                  traceFlags: Number.parseInt(flags ?? "00", 16),
                }),
              }
            : undefined,
      }),
    },
  };
};

const sentEvent = (): Record<string, unknown> | undefined =>
  fetchMock.mock.calls
    .flatMap(([, init]) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { events?: Record<string, unknown>[] };
      return body.events ?? [];
    })
    .find((e) => e.eventName === "e");

describe("trace-propagation conformance", () => {
  for (const c of cases.filter((x) => !x.sdks || x.sdks.includes("js"))) {
    it(c.name, async () => {
      if (c.activeSpan) activeSpan(c.activeSpan);
      const cl = createClient({
        propertyKey: "pk",
        remoteConfig: false,
        consent: granted,
        transport: "fetch",
        ...(c.propagateTrace ? { propagateTrace: true } : {}),
        ...(c.traceparent ? { traceparent: () => c.traceparent as string } : {}),
      });
      cl.track("e");
      await cl.flush();
      const sent = sentEvent();
      expect(sent).toBeDefined();
      expect((sent?.traceparent as string | undefined) ?? null).toBe(c.expect.traceparent);
      cl.destroy();
    });
  }
});
