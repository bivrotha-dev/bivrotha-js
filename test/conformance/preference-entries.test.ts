// The preferenceEntries section of sdk/conformance.json (PF-73, PF-75): one request per call.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import { createFeatures, type PreferenceEntry } from "../../src/features/index";

type Case = {
  name: string;
  call: {
    op: string;
    key?: string;
    entries?: PreferenceEntry[];
    values?: string[];
    ids?: string;
    ttlDays?: number;
    cursor?: string;
    limit?: number;
  };
  request: { method: string; path: string; query: Record<string, string>; body: unknown };
  response: unknown;
  result: unknown;
};
const cases = (suite as unknown as { preferenceEntries: { cases: Case[] } }).preferenceEntries
  .cases;

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

for (const c of cases) {
  it(`preference entries: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(c.response)));
    const p = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon_1",
    }).preferences;
    const o = c.call.ttlDays ? { ttlDays: c.call.ttlDays } : {};
    const out = await {
      "preferences.add": () => p.add(c.call.key ?? "", c.call.entries ?? [], o),
      "preferences.remove": () => p.remove(c.call.key ?? "", c.call.values ?? []),
      "preferences.hide": () => p.hide(c.call.ids ?? "", o),
      "preferences.hiddenItems": () =>
        p.hiddenItems({
          ...(c.call.cursor ? { cursor: c.call.cursor } : {}),
          ...(c.call.limit ? { limit: c.call.limit } : {}),
        }),
    }[c.call.op as "preferences.add"]?.();
    expect(out).toEqual(c.result);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [u, init] = fetchMock.mock.calls[0] ?? [];
    const url = new URL(String(u));
    expect({
      method: init?.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    }).toEqual(c.request);
  });
}
