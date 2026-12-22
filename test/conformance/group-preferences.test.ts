// The groupPreferences section of sdk/conformance.json (MK-12, MK-89): one request per call.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { failed } from "../../src/core/errors";

type Case = {
  name: string;
  call: {
    op: string;
    values?: Record<string, unknown>;
    group?: string;
    consent?: object;
    definitions?: boolean;
    topic?: string;
    channel?: string;
    on?: boolean;
    until?: string;
  };
  request: { method: string; path: string; query: Record<string, string>; body: unknown };
  response: unknown;
  result: unknown;
};
const cases = (suite as unknown as { groupPreferences: { cases: Case[] } }).groupPreferences.cases;

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

for (const c of cases) {
  it(`group preferences: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(c.response)));
    const { createPreferencesExt } = await import("../../src/features/preferences-ext");
    const p = createPreferencesExt({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon_1",
    });
    const o = {
      ...(c.call.group ? { group: c.call.group } : {}),
      ...(c.call.consent ? { consent: c.call.consent } : {}),
      ...(c.call.definitions ? { definitions: true } : {}),
    };
    const out = await {
      "preferences.set": () => p.set(c.call.values ?? {}, o),
      "preferences.get": () => p.get(o),
      "preferences.clear": () => p.clear(o),
      "preferences.setTopic": () =>
        p.setTopic(c.call.topic ?? "", c.call.channel as "email", c.call.on ?? null),
      "preferences.pause": () => p.pause(c.call.until ?? ""),
      "preferences.resume": () => p.resume(),
      "preferences.topics": () => p.topics(),
    }[c.call.op as "preferences.set"]?.();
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
