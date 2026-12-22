import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, noopClient, SDK_VERSION } from "../../src/core/client";
import type { ConsentGate, ConsentStatus } from "../../src/core/types";
import { uuidv7 } from "../../src/core/uuid";
import { queued, queueKeys } from "../support/queue-keys";
import { expandBatch } from "./wire";

const base = { propertyKey: "bvp_test", remoteConfig: false } as const;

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

describe("one client per name", () => {
  const REGISTRY = Symbol.for("bivrotha.instances");
  const g = globalThis as { [k: symbol]: unknown };
  afterEach(() => Reflect.deleteProperty(g, REGISTRY));

  it("a second createClient with one name throws until the first is destroyed", () => {
    const a = createClient({ ...base, name: "one" });
    expect(() => createClient({ ...base, name: "one" })).toThrow(/instance named "one" is already/);
    const other = createClient({ ...base, name: "two" });
    a.destroy();
    a.destroy(); // idempotent: the name is not freed twice
    const again = createClient({ ...base, name: "one" });
    expect(() => createClient({ ...base, name: "one" })).toThrow(/already running/);
    again.destroy();
    other.destroy();
  });

  it("records the SDK version per name in the shared registry", () => {
    const c = createClient({ ...base, name: "v" });
    expect((g[REGISTRY] as Map<string, string>).get("v")).toBe(SDK_VERSION);
    c.destroy();
    expect((g[REGISTRY] as Map<string, string>).has("v")).toBe(false);
  });

  it("names both versions when another copy of the SDK holds the name", () => {
    g[REGISTRY] = new Map([["", "0.4.0"]]); // what an older copy on the page left behind
    expect(() => createClient({ ...base })).toThrow(
      new RegExp(`two copies of @bivrotha/sdk are loaded \\(0\\.4\\.0 and ${SDK_VERSION}\\)`),
    );
    expect(() => createClient({ ...base })).toThrow(/dedupe/);
  });

  it("reads the Set a 0.4 copy keeps and reports it as another copy", () => {
    g[REGISTRY] = new Set([""]);
    expect(() => createClient({ ...base })).toThrow(/two copies of @bivrotha\/sdk/);
    const c = createClient({ ...base, name: "free" });
    expect((g[REGISTRY] as Set<string>).has("free")).toBe(true);
    c.destroy();
  });
});

describe("consent gate", () => {
  it("fails closed when unknown: no storage, no network", async () => {
    const c = createClient({ ...base });
    c.track("x");
    await c.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    c.destroy();
  });

  it("drops events when denied", async () => {
    const g = gate("denied");
    const c = createClient({ ...base, consent: g });
    c.track("x");
    g.set("granted");
    await c.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    c.destroy();
  });

  it("sends held events once granted", async () => {
    const g = gate("unknown");
    const c = createClient({ ...base, consent: g });
    c.track("page_view", { a: 1 });
    g.set("granted");
    await c.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(body.events[0].eventName).toBe("page_view");
    expect(localStorage.getItem("bvr_aid")).toBeTruthy();
    c.destroy();
  });

  it("appId is sent as X-Bivrotha-App and keeps sends off the beacon", async () => {
    const g = gate("granted");
    const c = createClient({
      ...base,
      consent: g,
      appId: "com.example.desktop",
      transport: "beacon",
    });
    c.track("page_view");
    await c.flush();
    const beacon = navigator.sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0]?.[1].headers["X-Bivrotha-App"]).toBe("com.example.desktop");
    g.set("denied"); // the revoke notice carries it too
    expect(beacon).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.at(-1)?.[1].headers["X-Bivrotha-App"]).toBe("com.example.desktop");
    c.destroy();

    const plain = createClient({ ...base, consent: gate("granted") });
    plain.track("page_view");
    await plain.flush();
    const sent = fetchMock.mock.calls.at(-1)?.[1].headers;
    expect(sent).toEqual({ "content-type": "application/json" });
    plain.destroy();
  });

  it("on revoke purges storage and emits a revoke event", async () => {
    const g = gate("granted");
    const c = createClient({ ...base, consent: g, flushIntervalMs: 1e6 });
    c.track("x");
    expect(queueKeys()).not.toEqual([]);
    g.set("denied");
    expect(queueKeys()).toEqual([]);
    expect(localStorage.getItem("bvr_aid")).toBeNull();
    const beacon = navigator.sendBeacon as ReturnType<typeof vi.fn>;
    expect(JSON.parse(beacon.mock.calls[0]?.[1]).events[0].eventName).toBe("consent.revoke");
    c.destroy();
  });

  it("a partial withdrawal keeps the queue and sends a notice for just that purpose (CS-35)", () => {
    const states: Record<string, ConsentStatus> = { analytics: "granted", advertising: "granted" };
    const subs = new Set<() => void>();
    const g: ConsentGate = {
      status: (p) => states[p ?? "analytics"] ?? "unknown",
      subscribe: (f) => {
        subs.add(f);
        return () => subs.delete(f);
      },
    };
    const c = createClient({ ...base, consent: g, flushIntervalMs: 1e6 });
    c.track("x");
    states.advertising = "denied";
    for (const f of subs) f();
    expect(queueKeys()).not.toEqual([]); // the analytics event is still wanted
    expect(localStorage.getItem("bvr_aid")).toBeTruthy(); // the visitor is still known
    const beacon = navigator.sendBeacon as ReturnType<typeof vi.fn>;
    const ev = JSON.parse(beacon.mock.calls[0]?.[1]).events[0];
    expect(ev.eventName).toBe("consent.revoke");
    expect(ev.attributes.purposes).toEqual(["advertising"]);
    c.destroy();
  });

  it("GPC denies advertising and leaves analytics to the banner (CS-5)", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("x");
    await c.flush();
    expect(sentEvents()).toHaveLength(1);
    expect(c.consent().analytics).toBe("granted");
    expect(c.consent().advertising).toBe("denied");
    Reflect.deleteProperty(navigator, "globalPrivacyControl");
    c.destroy();
  });

  it("an explicit respectGpc: true keeps the older rule: GPC denies everything", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const c = createClient({ ...base, respectGpc: true, consent: gate("granted") });
    c.track("x");
    await c.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(c.consent().analytics).toBe("denied");
    Reflect.deleteProperty(navigator, "globalPrivacyControl");
    c.destroy();
  });
});

describe("delivery", () => {
  it("keeps events on 5xx and retries; drops on 4xx", async () => {
    vi.useFakeTimers();
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("x");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await c.flush();
    expect(queued()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(queued()).toHaveLength(0);
    c.destroy();
    vi.useRealTimers();
  });

  it("backs off while the edge reports no tokens left, and after a 429", async () => {
    vi.useFakeTimers();
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("a");
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 202,
        headers: { "RateLimit-Remaining": "0", "RateLimit-Reset": "5" },
      }),
    );
    await c.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    c.track("b");
    await c.flush(); // inside the 5 s the edge asked for: nothing goes out
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    c.track("c");
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
    );
    await c.flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await c.flush(); // the 429 held sends for 30 s, and the event is kept
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    c.destroy();
    vi.useRealTimers();
  });

  it("drops a batch the body says is not retryable, even on a 500 (DX-81)", async () => {
    vi.useFakeTimers();
    const body = JSON.stringify({ error: "internal", retryable: false });
    fetchMock.mockImplementation(async () => new Response(body, { status: 500 }));
    const onError = vi.fn();
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6, onError });
    c.track("x");
    await c.flush();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ kind: "send", events: 1 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queued()).toHaveLength(0);
    c.destroy();
    vi.useRealTimers();
  });

  it("waits the retryAfter the body names before sending again (DX-81)", async () => {
    vi.useFakeTimers();
    const body = JSON.stringify({ error: "rate_limited", retryable: true, retryAfter: 30 });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 429 }));
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      retry: { maxRetries: 5, baseDelayMs: 10, maxDelayMs: 10 },
    });
    c.track("x");
    await c.flush();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    c.destroy();
    vi.useRealTimers();
  });

  it("batches by batchSize", async () => {
    const c = createClient({ ...base, consent: gate("granted"), batchSize: 2 });
    c.track("a");
    c.track("b");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).events).toHaveLength(2);
    c.destroy();
  });

  it("reset rotates the anonymous id and clears the queue", () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    const before = localStorage.getItem("bvr_aid");
    c.track("x");
    c.reset();
    expect(localStorage.getItem("bvr_aid")).not.toBe(before);
    expect(queueKeys()).toEqual([]);
    c.destroy();
  });

  it("caps accounts per device: a new account past the cap gets a fresh anonymous id", () => {
    const c = createClient({ ...base, consent: gate("granted"), maxAccountsPerDevice: 2 });
    const first = c.getAnonymousId();
    c.identify({ accountId: "a" });
    c.identify({ accountId: "b" });
    c.identify({ accountId: "a" }); // known account: no rotation
    expect(c.getAnonymousId()).toBe(first);
    c.reset(); // logout keeps the device's account list
    const afterReset = c.getAnonymousId();
    c.identify({ accountId: "c" });
    expect(c.getAnonymousId()).not.toBe(afterReset);
    expect(localStorage.getItem("bvr_aid")).toBe(c.getAnonymousId());
    expect(JSON.parse(localStorage.getItem("bvr_acc") ?? "[]")).toEqual(["b", "c"]);
    c.destroy();
  });

  it("maxAccountsPerDevice 0 turns the cap off", () => {
    const c = createClient({ ...base, consent: gate("granted"), maxAccountsPerDevice: 0 });
    const id = c.getAnonymousId();
    for (const a of ["a", "b", "c", "d", "e"]) c.identify({ accountId: a });
    expect(c.getAnonymousId()).toBe(id);
    c.destroy();
  });
});

const sentEvents = () =>
  fetchMock.mock.calls
    .filter((c) => String(c[0]).includes("/v1/batch"))
    .flatMap((c) => expandBatch(JSON.parse(c[1].body)));

describe("options and hooks", () => {
  it("beforeSend edits and drops events; a throwing hook drops and reports", async () => {
    const onError = vi.fn();
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      onError,
      beforeSend: (e) => {
        if (e.eventName === "drop") return null;
        if (e.eventName === "boom") throw new Error("x");
        return { ...e, attributes: { ...e.attributes, edited: true } };
      },
    });
    c.track("keep");
    c.track("drop");
    c.track("boom");
    await c.flush();
    const evs = sentEvents();
    expect(evs.map((e) => e.eventName)).toEqual(["keep"]);
    expect(evs[0].attributes.edited).toBe(true);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ kind: "hook" }));
    c.destroy();
  });

  it("drops a batch after maxRetries and reports it", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));
    const onError = vi.fn();
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      retry: { maxRetries: 2, baseDelayMs: 10, maxDelayMs: 10 },
      onError,
    });
    c.track("x");
    await c.flush();
    await vi.advanceTimersByTimeAsync(100);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ kind: "send", events: 1 }));
    expect(queued()).toHaveLength(0);
    c.destroy();
    vi.useRealTimers();
  });

  it("names the groups an event is about: init, setGroupContext and the call, per kind (EV-91)", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      groups: { business: "12", store: "1" },
    });
    c.track("a");
    c.setGroupContext({ groupId: "store:2", groups: { store: "2", region: "west" } });
    c.track("b");
    c.track("c", {}, { groups: { store: "3" }, groupId: "store:3" });
    c.setGroupContext();
    c.track("d");
    await c.flush();
    const [a, b, cc, d] = sentEvents();
    expect(a.groups).toEqual({ business: "12", store: "1" });
    expect(a.groupId).toBeUndefined();
    expect(b.groups).toEqual({ business: "12", store: "2", region: "west" });
    expect(b.groupId).toBe("store:2");
    expect(cc.groups).toEqual({ business: "12", store: "3", region: "west" });
    expect(cc.groupId).toBe("store:3");
    expect(d.groups).toEqual({ business: "12", store: "1" });
    c.destroy();
    const bare = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    bare.track("e");
    await bare.flush();
    expect(sentEvents().at(-1)).not.toHaveProperty("groups");
    bare.destroy();
  });

  it("stamps session, group and timezone; alias and identify carry ids", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.group("acme");
    c.identify({ accountId: "u1" }, { plan: "pro" });
    c.alias("old-id");
    await c.flush();
    const [g, id, al] = sentEvents();
    expect(g.attributes).toMatchObject({ groupId: "acme", $group_id: "acme" });
    expect(id.subject.accountId).toBe("u1");
    expect(id.attributes.plan).toBe("pro");
    expect(al.attributes.previousId).toBe("old-id");
    expect(g.attributes.$session_id).toBe(al.attributes.$session_id);
    expect(typeof g.context.timezone).toBe("string");
    c.destroy();
  });

  it("setAnonymousId persists only after consent; getAnonymousId returns it", () => {
    const g = gate("unknown");
    const c = createClient({ ...base, consent: g });
    c.setAnonymousId("aid-1");
    expect(c.getAnonymousId()).toBe("aid-1");
    expect(localStorage.getItem("bvr_aid")).toBeNull();
    g.set("granted");
    expect(localStorage.getItem("bvr_aid")).toBe("aid-1");
    c.destroy();
  });

  it("cookie storage writes a first-party cookie with the configured domain", () => {
    const set = vi.spyOn(document, "cookie", "set");
    const c = createClient({
      ...base,
      consent: gate("granted"),
      storage: "cookie",
      cookieDomain: ".example.com",
      cookieDays: 30,
    });
    const call = set.mock.calls.find((a) => String(a[0]).startsWith("bvr_aid="));
    expect(call?.[0]).toContain("Domain=.example.com");
    expect(call?.[0]).toContain(`Max-Age=${30 * 86400}`);
    c.destroy();
    set.mockRestore();
  });

  it("memory storage keeps nothing in localStorage", async () => {
    const c = createClient({ ...base, consent: gate("granted"), storage: "memory" });
    c.track("x");
    expect(localStorage.getItem("bvr_aid")).toBeNull();
    expect(queueKeys()).toEqual([]);
    c.destroy();
  });

  it("a named instance uses its own storage keys", () => {
    const c = createClient({
      ...base,
      name: "shop",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    c.track("x");
    expect(localStorage.getItem("bvr_shop_aid")).toBeTruthy();
    expect(queueKeys("bvr_shop_")).not.toEqual([]);
    expect(localStorage.getItem("bvr_aid")).toBeNull();
    c.destroy();
  });

  it("holds sends while offline and drains on reconnect", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("x");
    await c.flush();
    expect(sentEvents()).toHaveLength(0);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(sentEvents()).toHaveLength(1));
    c.destroy();
    online.mockRestore();
  });

  it("logger honours the level", () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const c = createClient({ ...base, logger, debug: "error" });
    c.log.warn("w");
    c.log.error("e");
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith("[bivrotha]", "e");
    c.destroy();
  });

  it("onConsentChange reports every CON-1 purpose", () => {
    const g = gate("unknown");
    const onConsentChange = vi.fn();
    const c = createClient({ ...base, consent: g, onConsentChange });
    g.set("granted");
    expect(onConsentChange).toHaveBeenLastCalledWith({
      personalization: "granted",
      analytics: "granted",
      advertising: "granted",
      recommendations: "granted",
      measurement: "granted",
      research: "granted",
      security: "granted",
      clean_room: "granted",
      messaging: "granted",
      ai_assist: "granted",
      ai_improvement: "granted",
    });
    c.destroy();
  });

  it("noopClient is inert", async () => {
    const c = noopClient();
    c.track("x");
    await c.flush();
    expect(c.getAnonymousId()).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("region policy in remote config (CS-5, CS-6)", () => {
  const region = (over: Record<string, unknown> = {}) => ({
    country: "US",
    subdivision: "",
    policyRegion: "US",
    mode: "opt_out",
    defaultPurposes: ["analytics"],
    honorGpc: true,
    gpcRemoves: ["advertising", "clean_room", "research"],
    honorDnt: false,
    dntRemoves: ["advertising", "clean_room", "research"],
    ...over,
  });
  const serve = (consent: unknown) =>
    fetchMock.mockImplementation(async (u: string) =>
      String(u).includes("/v1/sdk-config")
        ? new Response(JSON.stringify({ consent }), { headers: { etag: '"1"' } })
        : new Response(null, { status: 202 }),
    );
  afterEach(() => Reflect.deleteProperty(navigator, "globalPrivacyControl"));

  it("honorGpc false: advertising follows the banner again", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    serve(region({ honorGpc: false }));
    const c = createClient({
      propertyKey: "bvp_test",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    expect(c.consent().advertising).toBe("denied"); // safe default until the answer
    await c.ready();
    expect(c.consent().advertising).toBe("granted");
    c.destroy();
  });

  it("gpcRemoves of the region decide what GPC denies", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    serve(region({ gpcRemoves: ["advertising", "measurement"] }));
    const c = createClient({
      propertyKey: "bvp_test",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    await c.ready();
    expect(c.consent().measurement).toBe("denied");
    expect(c.consent().research).toBe("granted");
    expect(c.consent().analytics).toBe("granted");
    c.destroy();
  });

  it("an explicit respectGpc wins over the remote block", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    serve(region({ honorGpc: false }));
    const c = createClient({
      propertyKey: "bvp_test",
      respectGpc: true,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    await c.ready();
    expect(c.consent().advertising).toBe("denied");
    c.destroy();
  });

  it("honours Do Not Track with dntRemoves where the region says so", async () => {
    Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
    serve(region({ honorDnt: true, dntRemoves: ["analytics"] }));
    const c = createClient({
      propertyKey: "bvp_test",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    await c.ready();
    expect(c.consent().analytics).toBe("denied");
    expect(c.consent().advertising).toBe("granted");
    Object.defineProperty(navigator, "doNotTrack", { value: undefined, configurable: true });
    c.destroy();
  });

  it("a purpose the region runs on legitimate interest or contract counts as granted until denied (CS-2)", async () => {
    serve(
      region({
        mode: "opt_in",
        defaultPurposes: [],
        purposeBasis: { analytics: "contract", measurement: "legitimate_interest" },
      }),
    );
    const g = gate("unknown");
    const c = createClient({
      propertyKey: "bvp_test",
      consent: g,
      regionConsent: true,
      flushIntervalMs: 1e6,
    });
    await c.ready();
    const s = c.consent();
    expect(s.analytics).toBe("granted");
    expect(s.measurement).toBe("granted");
    // consent-only purposes still need an answer
    expect(s.advertising).toBe("unknown");
    expect(s.personalization).toBe("unknown");
    c.destroy();
  });

  it("a denial still wins over a region basis (the objection, CS-2)", async () => {
    serve(region({ mode: "opt_in", defaultPurposes: [], purposeBasis: { analytics: "contract" } }));
    const c = createClient({
      propertyKey: "bvp_test",
      consent: {
        status: (p) => (p === "analytics" ? "denied" : "unknown"),
        subscribe: () => () => {},
      },
      regionConsent: true,
      flushIntervalMs: 1e6,
    });
    await c.ready();
    expect(c.consent().analytics).toBe("denied");
    c.destroy();
  });

  it("is not written to the config cache", async () => {
    serve(region());
    const c = createClient({
      propertyKey: "bvp_test",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    await c.ready();
    expect(c.config().consent?.policyRegion).toBe("US");
    const cached = Object.entries(localStorage).filter(([k]) => k.includes("cfg"));
    for (const [, v] of cached) expect(v).not.toContain("policyRegion");
    c.destroy();
  });
});

describe("remote config", () => {
  const withConfig = (cfg: unknown) =>
    fetchMock.mockImplementation(async (u: string) =>
      String(u).includes("/v1/sdk-config")
        ? new Response(JSON.stringify(cfg), { headers: { etag: '"1"' } })
        : new Response(null, { status: 202 }),
    );

  it("is not fetched before analytics consent", async () => {
    withConfig({});
    const c = createClient({ propertyKey: "bvp_test" });
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).not.toHaveBeenCalled();
    c.destroy();
  });

  it("kill switch stops sending and purges the queue", async () => {
    withConfig({ enabled: false });
    const c = createClient({
      propertyKey: "bvp_test",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    c.track("x");
    await c.ready();
    await c.flush();
    c.track("y");
    expect(sentEvents()).toHaveLength(0);
    expect(c.config().enabled).toBe(false);
    c.destroy();
  });

  it("applies event deny lists, redaction and per-event purposes", async () => {
    withConfig({
      denyEvents: ["debug_*"],
      redact: ["email", "address.*"],
      purposes: { "reco_*": "personalization" },
    });
    const g: ConsentGate = {
      status: (p) => (p === "analytics" ? "granted" : "denied"),
      subscribe: () => () => {},
    };
    const c = createClient({ propertyKey: "bvp_test", consent: g, flushIntervalMs: 1e6 });
    await c.ready();
    c.track("debug_x");
    c.track("reco_click");
    c.track("signup", { email: "a@b.c", address: { city: "X", zip: "1" }, plan: "pro" });
    await c.flush();
    const evs = sentEvents();
    expect(evs.map((e) => e.eventName)).toEqual(["signup"]);
    expect(evs[0].attributes).toMatchObject({ address: {}, plan: "pro" });
    expect(evs[0].attributes.email).toBeUndefined();
    c.destroy();
  });

  it("maps config purposes in any CON-1 spelling; unknown purposes never send", async () => {
    withConfig({ purposes: { "ad_*": "PURPOSE_ADVERTISING", "odd_*": "tracking" } });
    const g: ConsentGate = {
      status: (p) => (p === "analytics" || p === "advertising" ? "granted" : "denied"),
      subscribe: () => () => {},
    };
    const c = createClient({ propertyKey: "bvp_test", consent: g, flushIntervalMs: 1e6 });
    await c.ready();
    c.track("ad_click");
    c.track("odd_thing");
    await c.flush();
    const evs = sentEvents();
    expect(evs.map((e) => e.eventName)).toEqual(["ad_click"]);
    expect(evs[0].purposes).toEqual(["PURPOSE_ANALYTICS", "PURPOSE_ADVERTISING"]);
    c.destroy();
  });

  it("caches the document once consented and notifies subscribers", async () => {
    withConfig({ batch: { size: 5 } });
    const c = createClient({ propertyKey: "bvp_test", consent: gate("granted") });
    const seen = vi.fn();
    c.onConfig(seen);
    await c.ready();
    expect(seen).toHaveBeenCalledWith({ batch: { size: 5 } });
    expect(JSON.parse(localStorage.getItem("bvr_cfg") ?? "{}")).toEqual({ batch: { size: 5 } });
    c.destroy();
  });
});

describe("typed context and the session (EV-21, EV-22)", () => {
  it("sends the session id and the surface in context, and keeps $session_id", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("a");
    c.track("b");
    await c.flush();
    const [a, b] = sentEvents();
    expect(a.context.surface).toBe("web");
    expect(a.context.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.context.sessionId).toBe(b.context.sessionId);
    expect(a.attributes.$session_id).toBe(a.context.sessionId);
    c.destroy();
  });

  it("takes surface and app from init options for an extension or desktop shell", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      surface: "extension",
      app: { name: "helper", version: "1.4.0" },
    });
    c.track("a");
    await c.flush();
    const [a] = sentEvents();
    expect(a.context.surface).toBe("extension");
    expect(a.context.app).toEqual({ name: "helper", version: "1.4.0" });
    c.destroy();
  });

  it("takes a surface per call and any valid surface word at init (MK-86)", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      surface: "embed",
    });
    c.track("a");
    c.track("b", {}, { surface: "world" });
    await c.flush();
    const [a, b] = sentEvents();
    expect(a.context.surface).toBe("embed");
    expect(b.context.surface).toBe("world");
    c.destroy();
  });

  it("uses the host app's session id when one is handed in", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      sessionId: () => "host-7",
    });
    c.track("a");
    await c.flush();
    expect(sentEvents()[0].context.sessionId).toBe("host-7");
    c.destroy();
  });

  it("rolls the session on the property's timeout from the remote config", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T10:00:00Z"));
    fetchMock.mockImplementation(async (u: string) =>
      String(u).includes("/v1/sdk-config")
        ? new Response(JSON.stringify({ sessionTimeoutSeconds: 60 }), { status: 200 })
        : new Response(null, { status: 202 }),
    );
    const c = createClient({
      propertyKey: "pk",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    await c.ready();
    c.track("a");
    vi.setSystemTime(new Date("2026-12-19T10:00:30Z"));
    c.track("b");
    vi.setSystemTime(new Date("2026-12-19T10:01:40Z")); // 70 s after b: past 60 s, far inside 30 min
    c.track("c");
    await c.flush();
    const [a, b, d] = sentEvents();
    expect(a.context.sessionId).toBe(b.context.sessionId);
    expect(d.context.sessionId).not.toBe(b.context.sessionId);
    c.destroy();
    vi.useRealTimers();
  });

  it("sends the landing URL's utm parameters as context.campaign for the session", async () => {
    window.history.pushState({}, "", "/?utm_source=News&utm_campaign=spring");
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("a");
    window.history.pushState({}, "", "/next");
    c.track("b");
    await c.flush();
    const [a, b] = sentEvents();
    expect(a.context.campaign).toEqual({ source: "News", name: "spring" });
    expect(b.context.campaign).toEqual({ source: "News", name: "spring" });
    c.destroy();
    window.history.pushState({}, "", "/");
  });

  it("sends ?community= as context.campaign.community for the session", async () => {
    window.history.pushState({}, "", "/?community=discord:5550001");
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    c.track("a");
    window.history.pushState({}, "", "/next");
    c.track("b");
    await c.flush();
    const [a, b] = sentEvents();
    expect(a.context.campaign).toEqual({ community: "discord:5550001" });
    expect(b.context.campaign).toEqual({ community: "discord:5550001" });
    c.destroy();
    window.history.pushState({}, "", "/");
  });
});

describe("dedupeKey (EV-18)", () => {
  it("travels in the envelope of the event that sets it and no other", async () => {
    const c = createClient({ ...base, consent: gate("granted") });
    c.track("purchase", {}, { dedupeKey: "order:o-1" });
    c.track("purchase");
    await c.flush();
    const sent = fetchMock.mock.calls.flatMap((call) => {
      const b = JSON.parse(String((call[1] as RequestInit).body));
      return (b.events ?? [b]) as Record<string, unknown>[];
    });
    expect(sent.map((e) => e.dedupeKey)).toEqual(["order:o-1", undefined]);
    c.destroy();
  });
});

describe("excludeFrom (MK-104)", () => {
  it("rides on the event that sets it and on no other", async () => {
    const c = createClient({ ...base, consent: gate("granted") });
    c.track("item_viewed", {}, { excludeFrom: ["popularity", "reputation"] });
    c.track("item_viewed", {}, { excludeFrom: [] });
    c.track("item_viewed");
    await c.flush();
    const sent = fetchMock.mock.calls.flatMap((call) => {
      const b = JSON.parse(String((call[1] as RequestInit).body));
      return (b.events ?? [b]) as Record<string, unknown>[];
    });
    const lists = sent.filter((e) => e.eventName === "item_viewed").map((e) => e.excludeFrom);
    expect(lists).toEqual([["popularity", "reputation"], undefined, undefined]);
    c.destroy();
  });
});

describe("actor (F-P10)", () => {
  const sent = async (c: ReturnType<typeof createClient>) => {
    await c.flush();
    return JSON.parse(fetchMock.mock.calls[0]?.[1].body).events as { actor?: unknown }[];
  };

  it("sends no actor unless one is set: an event with none is by a person", async () => {
    const c = createClient({ ...base, consent: gate("granted") });
    c.track("page_view");
    expect((await sent(c))[0]?.actor).toBeUndefined();
    c.destroy();
  });

  it("the client's actor goes on every event, and a call's actor replaces it", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      actor: { kind: "automation", id: "rule_1" },
    });
    c.track("a");
    c.track("b", {}, { actor: { kind: "agent", id: "agt_1", onBehalfOf: "acct_1" } });
    c.identify({ accountId: "acct_1" }, {}, { actor: { kind: "staff", id: "st_9" } });
    c.group("store-1", {}, { actor: { kind: "system" } });
    const [a, b, i, g] = await sent(c);
    expect(a?.actor).toEqual({ kind: "automation", id: "rule_1" });
    expect(b?.actor).toEqual({ kind: "agent", id: "agt_1", onBehalfOf: "acct_1" });
    expect(i?.actor).toEqual({ kind: "staff", id: "st_9" });
    expect(g?.actor).toEqual({ kind: "system" });
    c.destroy();
  });
});

describe("consent cookie (DX-4)", () => {
  const clearCookies = () => {
    for (const c of document.cookie.split("; ")) {
      const n = c.split("=")[0];
      // biome-ignore lint/suspicious/noDocumentCookie: the code under test reads document.cookie synchronously; the test DOM has no cookieStore
      if (n) document.cookie = `${n}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    }
  };
  /** A gate whose per-purpose answers can change. */
  function purposeGate(initial: Record<string, ConsentStatus>) {
    let s = initial;
    const subs = new Set<() => void>();
    const g: ConsentGate & { set(v: Record<string, ConsentStatus>): void } = {
      status: (p) => s[p] ?? "denied",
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
  beforeEach(clearCookies);
  afterEach(clearCookies);

  it("is written when a purpose is granted and removed on revoke", () => {
    const g = purposeGate({ analytics: "unknown" });
    const c = createClient({ ...base, consent: g, storage: "cookie", consentCookie: true });
    expect(document.cookie).not.toContain("bvr_consent");
    g.set({ analytics: "granted" });
    expect(document.cookie).toContain("bvr_consent=analytics");
    expect(document.cookie).toContain("bvr_aid=");
    g.set({ analytics: "denied" });
    expect(document.cookie).not.toContain("bvr_consent");
    c.destroy();
  });

  it("lists every granted purpose as short names, commas readable", () => {
    const g = purposeGate({
      analytics: "granted",
      personalization: "granted",
      advertising: "denied",
    });
    const set = vi.spyOn(document, "cookie", "set");
    const c = createClient({ ...base, consent: g, consentCookie: true });
    const call = set.mock.calls.find((a) => String(a[0]).startsWith("bvr_consent="));
    expect(String(call?.[0])).toContain("bvr_consent=personalization,analytics;");
    set.mockRestore();
    c.destroy();
  });

  it("works with the default storage and holds no identifier", () => {
    const c = createClient({
      ...base,
      consent: purposeGate({ analytics: "granted" }),
      consentCookie: true,
    });
    expect(document.cookie).toContain("bvr_consent=analytics");
    expect(document.cookie).not.toContain("bvr_aid");
    c.destroy();
  });

  it("uses bvr_<name>_consent for a named instance and the given name for a string", () => {
    const a = createClient({
      ...base,
      name: "shop",
      consent: purposeGate({ analytics: "granted" }),
      consentCookie: true,
    });
    expect(document.cookie).toContain("bvr_shop_consent=analytics");
    a.destroy();
    const b = createClient({
      ...base,
      consent: purposeGate({ analytics: "granted" }),
      consentCookie: "my_consent",
    });
    expect(document.cookie).toContain("my_consent=analytics");
    b.destroy();
  });

  it("applies cookieDomain and cookieDays", () => {
    const set = vi.spyOn(document, "cookie", "set");
    const c = createClient({
      ...base,
      consent: purposeGate({ analytics: "granted" }),
      consentCookie: true,
      cookieDomain: ".example.com",
      cookieDays: 30,
    });
    const call = String(set.mock.calls.find((a) => String(a[0]).startsWith("bvr_consent="))?.[0]);
    expect(call).toContain("Domain=.example.com");
    expect(call).toContain("Path=/");
    expect(call).toContain("SameSite=Lax");
    expect(call).toContain(`Max-Age=${30 * 86400}`);
    set.mockRestore();
    c.destroy();
  });

  it("is off by default", () => {
    const c = createClient({ ...base, consent: purposeGate({ analytics: "granted" }) });
    expect(document.cookie).not.toContain("consent");
    c.destroy();
  });
});

describe("credential prefix (DX-11)", () => {
  it.each(["bvk_x", "bvpat_x"])("refuses %s in a client SDK", (key) => {
    expect(() => createClient({ propertyKey: key, remoteConfig: false })).toThrowError(
      expect.objectContaining({ code: "secret_key_in_client" }),
    );
  });

  it("never prints the key it refused", () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    try {
      createClient({ propertyKey: "bvk_topsecret", logger });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("topsecret");
    }
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("topsecret");
  });

  it("warns once for a key that is not bvp_ and still initialises", () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const c = createClient({ propertyKey: "pk_live_x", remoteConfig: false, logger });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith("[bivrotha]", "propertyKey should start with bvp_");
    c.destroy();
  });

  it("does not warn for a bvp_ key", () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const c = createClient({ propertyKey: "bvp_x", remoteConfig: false, logger });
    expect(logger.warn).not.toHaveBeenCalled();
    c.destroy();
  });
});

describe("schemaVersion pinning (EV-56)", () => {
  async function sentEvent(opts: object, options?: { schemaVersion?: number }) {
    const g = gate("granted");
    const c = createClient({ ...base, consent: g, ...opts });
    c.track("purchase", {}, options);
    await c.flush();
    const events = fetchMock.mock.calls.flatMap(([, init]) =>
      init?.body ? (JSON.parse(String(init.body)).events ?? []) : [],
    );
    c.destroy();
    return events.findLast((e: { eventName: string }) => e.eventName === "purchase");
  }
  it("leaves the field off by default", async () => {
    expect(await sentEvent({})).not.toHaveProperty("schemaVersion");
  });
  it("pins from the per-event map; the call overrides it", async () => {
    expect(await sentEvent({ schemaVersions: { purchase: 2 } })).toHaveProperty("schemaVersion", 2);
    expect(
      await sentEvent({ schemaVersions: { purchase: 2 } }, { schemaVersion: 3 }),
    ).toHaveProperty("schemaVersion", 3);
    expect(await sentEvent({ schemaVersions: { other: 2 } })).not.toHaveProperty("schemaVersion");
  });
  it("treats 0 as the latest", async () => {
    expect(await sentEvent({}, { schemaVersion: 0 })).not.toHaveProperty("schemaVersion");
  });
});

/** An edge that answers a batch with one receipt per event, statuses from `statuses` (default accepted). */
function receiptEdge(statuses: string[] = [], reasons: Record<number, string> = {}) {
  let n = 0;
  return vi.fn(async (_u: string, init?: RequestInit) => {
    const events = JSON.parse(String(init?.body ?? "{}")).events ?? [];
    return new Response(
      JSON.stringify({
        accepted: events.length,
        events: events.map((e: { eventId: string }, index: number) => ({
          index,
          id: e.eventId,
          status: statuses[index] ?? "accepted",
          ...(reasons[index]
            ? { reason: reasons[index], fields: [{ path: "attributes.sku", rule: "required" }] }
            : {}),
        })),
      }),
      { status: 202, headers: { "x-request-id": `req-${++n}` } },
    );
  });
}

describe("flush receipts (DX-33)", () => {
  it("wait delivered over 45 queued events makes 3 requests and returns 45 receipts", async () => {
    const g = gate("unknown");
    const c = createClient({ ...base, consent: g, flushIntervalMs: 1e6 });
    fetchMock = receiptEdge();
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 45; i++) c.track(`e${i}`);
    g.set("granted");
    const r = await c.flush({ wait: "delivered" });
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("/v1/batch"))).toHaveLength(3);
    expect(r).toMatchObject({ accepted: 45, quarantined: 0, rejected: 0, sent: 45, pending: 0 });
    expect(r.receipts).toHaveLength(45);
    expect(r.requestIds).toEqual(["req-1", "req-2", "req-3"]);
    expect(r.reason).toBeUndefined();
    c.destroy();
  });

  it("a 202 with one quarantined and one rejected event is reflected per event id", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    fetchMock = receiptEdge(["accepted", "quarantined", "rejected"], {
      1: "bot:headless",
      2: "schema_rejected",
    });
    vi.stubGlobal("fetch", fetchMock);
    c.track("a");
    c.track("b");
    c.track("c");
    const r = await c.flush();
    const sent = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).events as {
      eventId: string;
    }[];
    expect(r.receipts.map((x) => [x.eventId, x.status, x.reason ?? null])).toEqual([
      [sent[0]?.eventId, "accepted", null],
      [sent[1]?.eventId, "quarantined", "bot:headless"],
      [sent[2]?.eventId, "rejected", "schema_rejected"],
    ]);
    expect(r.receipts[2]?.fields).toEqual([{ path: "attributes.sku", rule: "required" }]);
    expect(r).toMatchObject({ accepted: 1, quarantined: 1, rejected: 1, requestIds: ["req-1"] });
    c.destroy();
  });

  it("a 400 body gives onError the request id, status, code and the event ids", async () => {
    const onError = vi.fn();
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6, onError });
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "bad_batch", requestId: "r1" }), { status: 400 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    c.track("a");
    c.track("b");
    const r = await c.flush();
    const ids = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).events.map(
      (e: { eventId: string }) => e.eventId,
    );
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "send",
        status: 400,
        code: "bad_batch",
        requestId: "r1",
        eventIds: ids,
      }),
    );
    expect(r.receipts.map((x) => [x.status, x.reason, x.requestId])).toEqual([
      ["rejected", "bad_batch", "r1"],
      ["rejected", "bad_batch", "r1"],
    ]);
    expect(r).toMatchObject({ rejected: 2, requestIds: ["r1"], pending: 0 });
    c.destroy();
  });

  it("wait delivered gives up at timeoutMs with the events still pending", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    c.track("a");
    const r = await c.flush({ wait: "delivered", timeoutMs: 30 });
    expect(r.reason).toBe("timeout");
    expect(r.pending).toBeGreaterThan(0);
    expect(r.sent).toBe(0);
    c.destroy();
  });

  it("the beacon transport has no answer to read: receipts are unknown", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      transport: "beacon",
    });
    c.track("a");
    const r = await c.flush();
    expect(r.receipts.map((x) => x.status)).toEqual(["unknown"]);
    expect(navigator.sendBeacon).toHaveBeenCalled();
    c.destroy();
  });

  it("an event removed in the browser gets a dropped receipt with the reason", async () => {
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      beforeSend: (e) => (e.eventName === "secret" ? null : e),
    });
    c.track("secret");
    c.track("ok");
    const r = await c.flush();
    expect(r.receipts.map((x) => [x.status, x.reason ?? null])).toEqual([
      ["dropped", "before_send"],
      ["unknown", null],
    ]);
    expect(r.sent).toBe(2);
    c.destroy();
  });

  it("without consent nothing is sent and the reason says so", async () => {
    const c = createClient({ ...base, consent: gate("unknown"), flushIntervalMs: 1e6 });
    c.track("a");
    const r = await c.flush({ wait: "delivered" });
    expect(r).toMatchObject({ sent: 0, pending: 1, reason: "no_consent" });
    expect(fetchMock).not.toHaveBeenCalled();
    c.destroy();
  });
});

describe("disabled and test options (DX-35)", () => {
  it("disabled sends nothing, writes no storage key and registers no listener", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const c = createClient({ ...base, consent: gate("granted"), disabled: true });
    c.track("a");
    c.identify({ accountId: "u1" });
    expect(await c.flush()).toMatchObject({ sent: 0, reason: "disabled" });
    c.destroy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(navigator.sendBeacon).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(add).not.toHaveBeenCalled();
    expect(c.getAnonymousId()).toBe("");
    add.mockRestore();
  });

  it("test adds test=1 to fetch, beacon and pixel urls", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6, test: true });
    c.track("a");
    await c.flush();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/v1/batch?k=bvp_test&test=1");
    c.destroy();

    const b = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      test: true,
      transport: "beacon",
    });
    b.track("a");
    await b.flush();
    expect(String((navigator.sendBeacon as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).toContain(
      "test=1",
    );
    b.destroy();

    const imgs: { src: string }[] = [];
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        constructor() {
          imgs.push(this);
        }
      },
    );
    const p = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      test: true,
      transport: "image",
    });
    p.track("a");
    await p.flush();
    expect(imgs[0]?.src).toContain("/v1/pixel?k=bvp_test&test=1");
    p.destroy();
  });

  it("a fetch override receives every request and sendBeacon is never called", async () => {
    const own = vi.fn(async () => new Response(null, { status: 202 }));
    const c = createClient({
      ...base,
      consent: gate("granted"),
      flushIntervalMs: 1e6,
      transport: "beacon",
      fetch: own as unknown as typeof fetch,
    });
    c.track("a");
    await c.flush();
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    c.track("b");
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(own).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(navigator.sendBeacon).not.toHaveBeenCalled();
    c.destroy();
  });
});

describe("diagnostics (DX-36)", () => {
  it("before consent the anonymous id is null and held events count in the queue", () => {
    const c = createClient({ ...base, consent: gate("unknown"), flushIntervalMs: 1e6 });
    c.track("a");
    c.track("b");
    const d = c.diagnostics();
    expect(d).toMatchObject({
      sdkVersion: SDK_VERSION,
      propertyKey: "bvp_test",
      disabled: false,
      test: false,
      anonymousId: null,
      identified: false,
      storage: "localStorage",
      endpoint: "https://edge.bivrotha.com",
    });
    expect(d.consent.analytics).toBe("unknown");
    expect(d.queue).toMatchObject({ length: 2, max: 500, sending: false, consecutiveFailures: 0 });
    expect(localStorage.length).toBe(0); // a pure read
    c.destroy();
  });

  it("after a 202 lastSend carries the answer's request id and the queue is empty", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    fetchMock = vi.fn(
      async () => new Response("{}", { status: 202, headers: { "x-request-id": "rid-9" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    c.identify({ accountId: "acct-secret" });
    await c.flush();
    const d = c.diagnostics();
    expect(d.lastSend).toMatchObject({ requestId: "rid-9", events: 1 });
    expect(d.queue.length).toBe(0);
    expect(typeof d.anonymousId).toBe("string");
    expect(d.identified).toBe(true);
    expect(JSON.stringify(d)).not.toContain("acct-secret");
    c.destroy();
  });

  it("after a 400 lastError has the status, code and request id", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "bad_batch", requestId: "r1" }), { status: 400 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    c.track("a");
    await c.flush();
    expect(c.diagnostics().lastError).toMatchObject({
      kind: "send",
      status: 400,
      code: "bad_batch",
      requestId: "r1",
      events: 1,
    });
    c.destroy();
  });

  it("a retried failure shows in lastError and the queue keeps the events", async () => {
    const c = createClient({ ...base, consent: gate("granted"), flushIntervalMs: 1e6 });
    fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    c.track("a");
    await c.flush();
    const d = c.diagnostics();
    expect(d.queue).toMatchObject({ length: 1, consecutiveFailures: 1 });
    expect(d.queue.nextRetryAt).toBeDefined();
    expect(d.lastError).toMatchObject({ kind: "send", status: 503 });
    c.destroy();
  });

  it("the remote config's etag and kill switch show in config", async () => {
    fetchMock = vi.fn(async (u: string) =>
      String(u).includes("/v1/sdk-config")
        ? new Response(JSON.stringify({ enabled: false }), { headers: { etag: '"c1"' } })
        : new Response(null, { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const c = createClient({
      propertyKey: "bvp_test",
      consent: gate("granted"),
      flushIntervalMs: 1e6,
    });
    expect(c.diagnostics().config.loaded).toBe(false);
    await c.ready();
    expect(c.diagnostics().config).toMatchObject({
      loaded: true,
      etag: '"c1"',
      enabled: false,
    });
    expect(c.diagnostics().config.fetchedAt).toBeDefined();
    c.destroy();
  });

  it("the no-op client reports itself disabled", () => {
    expect(noopClient({ propertyKey: "bvp_x" }).diagnostics()).toMatchObject({
      disabled: true,
      propertyKey: "bvp_x",
      queue: { length: 0 },
    });
  });
});
