// The subscriptions section of sdk/conformance.json (IN-21): one request per call.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { failed } from "../../src/core/errors";

type Case = {
  name: string;
  call: {
    channel: "email" | "sms" | "push";
    state: "subscribed" | "unsubscribed";
    reason?: string;
  };
  request: { method: string; path: string; body: Record<string, unknown> };
};
const cases = (suite as unknown as { subscriptions: { cases: Case[] } }).subscriptions.cases;

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

for (const c of cases) {
  it(`subscriptions: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(c.call)));
    const { createPreferencesExt } = await import("../../src/features/preferences-ext");
    const p = createPreferencesExt({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "denied" },
      subject: () => "anon_1",
    });
    await p.setSubscription(c.call.channel, c.call.state, c.call.reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [u, init] = fetchMock.mock.calls[0] ?? [];
    expect({
      method: init?.method,
      path: new URL(String(u)).pathname,
      body: JSON.parse(String(init?.body)),
    }).toEqual({
      ...c.request,
      body: JSON.parse(JSON.stringify(c.request.body).replace("<subject>", "anon_1")),
    });
  });
}

it("subscriptions: without a subject nothing is sent", async () => {
  const { createPreferencesExt } = await import("../../src/features/preferences-ext");
  const p = createPreferencesExt({
    failed,
    endpoint: "https://e",
    propertyKey: "pk",
    gate: { status: () => "denied" },
    subject: () => undefined,
  });
  expect(await p.setSubscription("email", "unsubscribed")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
