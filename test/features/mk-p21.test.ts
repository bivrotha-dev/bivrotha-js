import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import { expandBatch } from "../core/wire";

afterEach(() => vi.unstubAllGlobals());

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
