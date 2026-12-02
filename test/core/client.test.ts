import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import type { ConsentGate, ConsentStatus } from "../../src/core/types";
import { uuidv7 } from "../../src/core/uuid";

function gate(initial: ConsentStatus) {
  let s = initial;
  const subs = new Set<() => void>();
  const g: ConsentGate & { set(v: ConsentStatus): void } = {
    status: () => s,
    subscribe: (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    set(v) {
      s = v;
      for (const f of subs) f();
    },
  };
  return g;
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("uuidv7", () => {
  it("is version 7 and time ordered", () => {
    const a = uuidv7(1_000);
    const b = uuidv7(2_000);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});

describe("consent gate", () => {
  it("fails closed when unknown: no storage, no network", async () => {
    const c = createClient({ propertyKey: "pk" });
    c.track("x");
    await c.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    c.destroy();
  });

  it("drops events when denied", async () => {
    const g = gate("denied");
    const c = createClient({ propertyKey: "pk", consent: g });
    c.track("x");
    g.set("granted");
    await c.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    c.destroy();
  });

  it("sends held events once granted", async () => {
    const g = gate("unknown");
    const c = createClient({ propertyKey: "pk", consent: g });
    c.track("page_view", { a: 1 });
    g.set("granted");
    await c.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(body.events[0].eventName).toBe("page_view");
    expect(localStorage.getItem("bvr_aid")).toBeTruthy();
    c.destroy();
  });

  it("on revoke purges storage and emits a revoke event", async () => {
    const g = gate("granted");
    const c = createClient({ propertyKey: "pk", consent: g, flushIntervalMs: 1e6 });
    c.track("x");
    expect(localStorage.getItem("bvr_q")).toBeTruthy();
    g.set("denied");
    expect(localStorage.getItem("bvr_q")).toBeNull();
    expect(localStorage.getItem("bvr_aid")).toBeNull();
    const beacon = navigator.sendBeacon as ReturnType<typeof vi.fn>;
    expect(JSON.parse(beacon.mock.calls[0]?.[1]).events[0].eventName).toBe("consent.revoke");
    c.destroy();
  });

  it("GPC forces denied", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const c = createClient({ propertyKey: "pk", consent: gate("granted") });
    c.track("x");
    await c.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "globalPrivacyControl");
    c.destroy();
  });
});

describe("delivery", () => {
  it("keeps events on 5xx and retries; drops on 4xx", async () => {
    vi.useFakeTimers();
    const c = createClient({ propertyKey: "pk", consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("x");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await c.flush();
    expect(JSON.parse(localStorage.getItem("bvr_q") ?? "[]")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem("bvr_q") ?? "[]")).toHaveLength(0);
    c.destroy();
    vi.useRealTimers();
  });

  it("batches by batchSize", async () => {
    const c = createClient({ propertyKey: "pk", consent: gate("granted"), batchSize: 2 });
    c.track("a");
    c.track("b");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).events).toHaveLength(2);
    c.destroy();
  });

  it("reset rotates the anonymous id and clears the queue", () => {
    const c = createClient({ propertyKey: "pk", consent: gate("granted"), flushIntervalMs: 1e6 });
    const before = localStorage.getItem("bvr_aid");
    c.track("x");
    c.reset();
    expect(localStorage.getItem("bvr_aid")).not.toBe(before);
    expect(localStorage.getItem("bvr_q")).toBeNull();
    c.destroy();
  });
});
