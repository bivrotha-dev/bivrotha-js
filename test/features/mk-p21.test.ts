import { afterEach, describe, expect, it, vi } from "vitest";
import whole from "../../testdata/conformance.d/mk-p21.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";
import { expandBatch } from "../core/wire";

afterEach(() => vi.unstubAllGlobals());

type Case = { name: string; answer: unknown; returns: unknown[] };
const cases = (whole as unknown as { inAppRecommendations: { cases: Case[] } }).inAppRecommendations
  .cases;

describe("in-app recommendations (MK-88, conformance inAppRecommendations)", () => {
  for (const c of cases)
    it(c.name, async () => {
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify(c.answer)));
      const api = createFeatures({
        failed,
        endpoint: "https://e/",
        propertyKey: "pk",
        gate: { status: () => "granted" },
        subject: () => "a1",
      });
      const got = await api.messages.list();
      expect(got.map((m) => m.recommendations ?? null)).toEqual(c.returns);
    });
});

describe("context.timezone (MK-27, conformance contextTimezone)", () => {
  it("a tracked event carries the device time zone", async () => {
    const f = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", f);
    const c = createClient({
      propertyKey: "bvp_test",
      remoteConfig: false,
      consent: { status: () => "granted", subscribe: () => () => {} },
      flushIntervalMs: 1e6,
    });
    c.track("a");
    await c.flush();
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    const [ev] = expandBatch(JSON.parse(String(init.body)));
    expect(ev.context.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    c.destroy();
  });
});
