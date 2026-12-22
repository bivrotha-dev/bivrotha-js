// The recommendBatch section of the one conformance file (RC-48): sdk/conformance.d/rc-p19.json.
import { expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

interface Case {
  name: string;
  call: { body: Record<string, unknown> };
  request: unknown;
  response: unknown;
  result: { personalized: boolean; rails: Array<Record<string, unknown>> };
}

for (const c of (suite as unknown as { recommendBatch: { cases: Case[] } }).recommendBatch.cases) {
  it(`recommendBatch: ${c.name}`, async () => {
    const seen: unknown[] = [];
    vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => {
      seen.push({
        method: i?.method,
        path: new URL(String(u)).pathname,
        body: JSON.parse(String(i?.body)),
      });
      return new Response(JSON.stringify(c.response));
    });
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon-1",
    });
    const r = await f.recommendBatch(c.call.body as never);
    expect(r.personalized).toBe(c.result.personalized);
    expect(
      r.results.map((x) =>
        "error" in x
          ? { error: x.error }
          : {
              ids: x.map((i) => i.id),
              ...(x.fallback === undefined ? {} : { fallback: x.fallback }),
              ...(x.toppedUp === undefined ? {} : { toppedUp: x.toppedUp }),
              ...(x.available === undefined ? {} : { available: x.available }),
            },
      ),
    ).toEqual(c.result.rails);
    expect(seen).toEqual([c.request]);
    vi.unstubAllGlobals();
  });
}
