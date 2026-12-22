// The recommendPages section of the one conformance file (RC-50): sdk/conformance.d/rc-p21.json.
import { expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import { pagesOf } from "../../src/core/recs";
import { createFeatures } from "../../src/features/index";

interface Case {
  name: string;
  call: { body: Record<string, unknown> };
  requestsClient: unknown[];
  responses: unknown[];
  result: { pages: Array<Record<string, unknown>> };
}

for (const c of (suite as unknown as { recommendPages: { cases: Case[] } }).recommendPages.cases) {
  it(`recommendPages: ${c.name}`, async () => {
    const seen: unknown[] = [];
    let n = 0;
    vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => {
      seen.push({
        method: i?.method,
        path: new URL(String(u)).pathname,
        body: JSON.parse(String(i?.body)),
      });
      return new Response(JSON.stringify(c.responses[n++]));
    });
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon-1",
    });
    const { subject: _s, ...opts } = c.call.body;
    const pages: Array<Record<string, unknown>> = [];
    for await (const p of pagesOf((o) => f.recommend(o as never), opts)) {
      pages.push({
        ids: p.map((i) => i.id),
        ...(p.nextCursor === undefined ? {} : { nextCursor: p.nextCursor }),
        strategies: p.map((i) => i.strategy),
      });
    }
    expect(pages).toEqual(c.result.pages);
    // RC-74, RC-79: the first page also carries the visitor's language, every page the edge deadline
    // (the default 300 ms wait less 50); the shared file lists what every SDK sends
    const norm = (seen as Array<{ body: Record<string, unknown> }>).map(({ body, ...r }, i) => {
      const { locale, timeoutMs, ...rest } = body;
      expect(locale).toBe(i === 0 ? navigator.language : undefined);
      expect(timeoutMs).toBe(250);
      return { ...r, body: rest };
    });
    expect(norm).toEqual(c.requestsClient);
    vi.unstubAllGlobals();
  });
}
