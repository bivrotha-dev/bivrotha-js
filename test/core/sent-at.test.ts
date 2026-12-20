import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import type { ConsentGate } from "../../src/core/types";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const DAY = 24 * 60 * 60 * 1000;
const base = { propertyKey: "pk", remoteConfig: false, consent: granted } as const;

let fetchMock: ReturnType<typeof vi.fn>;
let online = true;
beforeEach(() => {
  localStorage.clear();
  online = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
  fetchMock = vi.fn(async () => {
    if (!online) throw new Error("offline");
    return new Response(null, { status: 202 });
  });
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Batch = {
  events: { eventName: string; occurredAt: string }[];
  defaults?: { sentAt?: string };
};
const sent = () => fetchMock.mock.calls.map((c) => JSON.parse(String(c[1]?.body)) as Batch);

describe("batch-level sentAt (MK-82)", () => {
  it("is stamped when the batch is sent, never when the event was queued", async () => {
    const c = createClient({ ...base, retry: { maxRetries: 0 } });
    online = false;
    c.track("queued_offline");
    await c.flush(); // fails: the event stays queued
    vi.setSystemTime(new Date("2026-12-08T00:00:00Z"));
    online = true;
    await c.flush();
    const ok = sent().at(-1);
    expect(ok?.events.map((e) => e.eventName)).toEqual(["queued_offline"]);
    expect(ok?.events[0]?.occurredAt).toBe("2026-12-01T00:00:00.000Z"); // unchanged
    expect(ok?.defaults?.sentAt).toBe("2026-12-08T00:00:00.000Z"); // the flush time
    c.destroy();
  });
});

describe("events past the edge's max age", () => {
  it("are dropped at flush and counted, the rest are sent", async () => {
    const c = createClient({ ...base, maxEventAgeMs: 30 * DAY });
    online = false;
    c.track("ancient");
    await c.flush();
    vi.setSystemTime(new Date("2026-12-31T00:00:00Z")); // 30 days later
    c.track("fresh");
    vi.setSystemTime(new Date("2027-01-02T00:00:00Z")); // ancient is 32 days old, fresh 2
    online = true;
    await c.flush();
    // the first attempt (offline) carried both; the one that got through carries only the fresh one
    expect(
      sent()
        .at(-1)
        ?.events.map((e) => e.eventName),
    ).toEqual(["fresh"]);
    expect(c.droppedExpired()).toBe(1);
    c.destroy();
  });

  it("are sent up to 395 days by default: the edge takes 30 to 395 days on its backfill lane (EV-27)", async () => {
    const c = createClient({ ...base, retry: { maxRetries: 0 } });
    online = false;
    c.track("old");
    await c.flush();
    vi.setSystemTime(new Date("2027-01-15T00:00:00Z")); // old is 45 days old
    online = true;
    await c.flush();
    expect(
      sent()
        .at(-1)
        ?.events.map((e) => e.eventName),
    ).toEqual(["old"]);
    expect(c.droppedExpired()).toBe(0);
    c.track("older");
    vi.setSystemTime(new Date("2028-02-01T00:00:00Z")); // 382 days: still inside the window
    online = false;
    await c.flush();
    online = true;
    await c.flush();
    expect(
      sent()
        .at(-1)
        ?.events.map((e) => e.eventName),
    ).toEqual(["older"]);
    c.track("too_old");
    vi.setSystemTime(new Date("2029-04-01T00:00:00Z")); // over 395 days
    online = false;
    await c.flush();
    online = true;
    await c.flush();
    expect(c.droppedExpired()).toBeGreaterThanOrEqual(1);
    expect(sent().flatMap((b) => b.events.map((e) => e.eventName))).not.toContain("too_old");
    c.destroy();
  });

  it("maxEventAgeMs moves the limit", async () => {
    const c = createClient({ ...base, maxEventAgeMs: DAY });
    c.track("a");
    vi.setSystemTime(new Date("2026-12-03T00:00:00Z"));
    await c.flush();
    expect(sent()).toEqual([]);
    expect(c.droppedExpired()).toBe(1);
    c.destroy();
  });
});
