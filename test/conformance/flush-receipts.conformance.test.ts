// The browser cases of the `flushReceipts` section of sdk/conformance.json (DX-33).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import type { ConsentStatus } from "../../src/core/types";

type Case = {
  name: string;
  scope: string;
  consent: ConsentStatus;
  events: number;
  answer: { status: number; headers: Record<string, string>; body: unknown };
  expect: {
    statuses: string[];
    reasons: (string | null)[];
    accepted: number;
    quarantined: number;
    rejected: number;
    requestIds: string[];
    sent: number;
    pending: number;
    reason: string | null;
  };
};
const cases = (suite as unknown as { flushReceipts: { cases: Case[] } }).flushReceipts.cases.filter(
  (c) => c.scope === "browser",
);

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

for (const c of cases) {
  it(`flushReceipts: ${c.name}`, async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(c.answer.body), {
            status: c.answer.status,
            headers: c.answer.headers,
          }),
      ),
    );
    const client = createClient({
      propertyKey: "bvp_conf",
      remoteConfig: false,
      flushIntervalMs: 1e6,
      consent: { status: () => c.consent, subscribe: () => () => {} },
    });
    for (let i = 0; i < c.events; i++) client.track(`e${i}`);
    const r = await client.flush({ wait: "delivered" });
    expect(r.receipts.map((x) => x.status)).toEqual(c.expect.statuses);
    expect(r.receipts.map((x) => x.reason ?? null)).toEqual(c.expect.reasons);
    expect(r).toMatchObject({
      accepted: c.expect.accepted,
      quarantined: c.expect.quarantined,
      rejected: c.expect.rejected,
      requestIds: c.expect.requestIds,
      sent: c.expect.sent,
      pending: c.expect.pending,
    });
    expect(r.reason ?? null).toBe(c.expect.reason);
    client.destroy();
  });
}
