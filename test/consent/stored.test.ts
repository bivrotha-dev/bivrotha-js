import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cmpGate, storedConsent } from "../../src/consent/index";
import { createClient } from "../../src/core/client";
import { resolveGate } from "../../src/core/consent";
import type { ConsentGate, ConsentStatus, StoredConsent } from "../../src/core/types";

const base = { propertyKey: "bvp_test", remoteConfig: false } as const;
const tick = () => new Promise((r) => setTimeout(r, 0));

function local(initial: ConsentStatus) {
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

type Doc = { current: StoredConsent | undefined };
const source = (doc: Doc) => ({ read: vi.fn(async () => doc.current) });
const granted = (...purposes: string[]): Doc => ({ current: { purposes, denied: [] } });

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(navigator, "globalPrivacyControl", {
    value: undefined,
    configurable: true,
  });
});

describe("storedConsent gate", () => {
  it("is unknown until the document is read, then granted for what it grants", async () => {
    const g = storedConsent();
    expect(g.status("analytics")).toBe("unknown");
    const changed = vi.fn();
    g.subscribe(changed);
    g.bind?.(source(granted("analytics", "personalization_site")));
    await tick();
    expect(g.status("analytics")).toBe("granted");
    expect(g.status("personalization")).toBe("granted"); // the scope covers the purpose
    expect(g.status("advertising")).toBe("unknown"); // not granted is not denied
    expect(changed).toHaveBeenCalledTimes(1);
    g.unbind?.();
  });

  it("a denial in the document is denied on the device", async () => {
    const g = storedConsent();
    g.bind?.(source({ current: { purposes: ["analytics"], denied: ["advertising"] } }));
    await tick();
    expect(g.status("advertising")).toBe("denied");
    expect(g.status("analytics")).toBe("granted");
    g.unbind?.();
  });

  it("a local denial wins over a stored grant; a stored denial wins over a local grant", async () => {
    const cmp = local("denied");
    const g = storedConsent(cmp);
    g.bind?.(source(granted("analytics")));
    await tick();
    expect(g.status("analytics")).toBe("denied");
    cmp.set("granted");
    expect(g.status("analytics")).toBe("granted");
    g.unbind?.();
    const h = storedConsent(local("granted"));
    h.bind?.(source({ current: { purposes: [], denied: ["analytics"] } }));
    await tick();
    expect(h.status("analytics")).toBe("denied");
    h.unbind?.();
  });

  it("GPC denies through the resolved gate", async () => {
    const g = resolveGate(storedConsent());
    g.bind?.(source(granted("advertising", "analytics")));
    await tick();
    expect(g.status("advertising")).toBe("granted");
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    // GPC removes sale and sharing purposes (CS-P4), not analytics
    expect(g.status("advertising")).toBe("denied");
    expect(g.status("analytics")).toBe("granted");
    g.unbind?.();
  });

  it("refresh() and a 60 s timer read again; an unreadable document keeps what was known", async () => {
    vi.useFakeTimers();
    const doc = granted("analytics");
    const src = source(doc);
    const g = storedConsent();
    g.bind?.(src);
    await vi.advanceTimersByTimeAsync(0);
    expect(src.read).toHaveBeenCalledTimes(1);
    g.refresh?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(src.read).toHaveBeenCalledTimes(2);
    doc.current = undefined; // the read failed
    await vi.advanceTimersByTimeAsync(60_000);
    expect(src.read).toHaveBeenCalledTimes(3);
    expect(g.status("analytics")).toBe("granted");
    doc.current = { purposes: [], denied: ["analytics"] };
    await vi.advanceTimersByTimeAsync(60_000);
    expect(g.status("analytics")).toBe("denied");
    g.unbind?.();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(src.read).toHaveBeenCalledTimes(4);
  });

  it("clear() empties it; a read already running does not bring the old answers back", async () => {
    let release: (d: StoredConsent) => void = () => {};
    const g = storedConsent();
    g.bind?.({ read: () => new Promise<StoredConsent>((r) => (release = r)) });
    g.clear?.();
    release({ purposes: ["analytics"], denied: [] });
    await tick();
    expect(g.status("analytics")).toBe("unknown");
    g.unbind?.();
  });

  it('consent: "stored" names it once the module is loaded', () => {
    const g = resolveGate("stored");
    expect(g.status("analytics")).toBe("unknown");
    expect(typeof g.bind).toBe("function");
    expect(cmpGate({}).status("analytics")).toBe("unknown");
  });
});

const headersOf = (call: unknown[] | undefined) => (call?.[1] as RequestInit | undefined)?.headers;
const bodyOf = (call: unknown[] | undefined) =>
  String((call?.[1] as RequestInit | undefined)?.body);
const methodOf = (call: unknown[]) => (call[1] as RequestInit | undefined)?.method ?? "GET";
const isRead = ([u]: unknown[]) => String(u).includes("/v1/profiles/");

describe("a client over the stored gate and reset()", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    const doc = JSON.stringify({ consent: { purposes: ["analytics"], denied: [] } });
    fetchMock = vi.fn(async (u: string) =>
      String(u).includes("/v1/profiles/")
        ? new Response(doc, { status: 200 })
        : new Response(null, { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "sendBeacon", {
      value: vi.fn(() => true),
      configurable: true,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads with the visitor token; reset() clears the gate and a static token, and fires onConsentChange", async () => {
    const onConsentChange = vi.fn();
    const c = createClient({
      ...base,
      consent: storedConsent(),
      visitorToken: "tok-1",
      onConsentChange,
    });
    await tick();
    await tick();
    const read = fetchMock.mock.calls.find(isRead);
    expect(String(read?.[0])).toContain(`/v1/profiles/${c.getAnonymousId()}?`);
    expect(String(read?.[0])).toContain("sections=consent");
    expect(headersOf(read)).toMatchObject({ "x-bivrotha-visitor": "tok-1" });
    expect(c.consent().analytics).toBe("granted");

    const old = c.getAnonymousId();
    onConsentChange.mockClear();
    fetchMock.mockClear();
    c.reset();
    expect(c.getAnonymousId()).not.toBe(old);
    expect(c.consent().analytics).toBe("unknown"); // the next person starts with nothing
    expect(onConsentChange.mock.calls.at(-1)?.[0].analytics).toBe("unknown");
    // the revoke of the old id used the old token once; no later read carries it
    c.identify({ accountId: "u1" });
    await tick();
    await tick();
    const later = fetchMock.mock.calls.filter(isRead);
    expect(later.length).toBeGreaterThan(0);
    for (const call of later) expect(headersOf(call)).not.toHaveProperty("x-bivrotha-visitor");
    // nothing was announced for the new anonymous id
    expect(fetchMock.mock.calls.some((x) => bodyOf(x).includes("consent.revoke"))).toBe(false);
    c.destroy();
  });

  it("a function visitor token is asked again after reset()", async () => {
    const tok = vi.fn(() => "t");
    const c = createClient({ ...base, consent: storedConsent(), visitorToken: tok });
    await tick();
    await tick();
    const before = tok.mock.calls.length;
    c.reset();
    c.identify({ accountId: "u2" });
    await tick();
    await tick();
    expect(tok.mock.calls.length).toBeGreaterThan(before);
    c.destroy();
  });
});

describe("recordConsent", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "sendBeacon", {
      value: vi.fn(() => true),
      configurable: true,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("PUTs the answer before the first batch and DELETEs on withdrawal, with no revoke event", async () => {
    const g = local("unknown");
    const c = createClient({ ...base, consent: g, recordConsent: true });
    const id = c.getAnonymousId();
    c.track("page_view");
    g.set("granted");
    await tick();
    await c.flush();
    const paths = fetchMock.mock.calls.map(
      (x) => `${methodOf(x)} ${new URL(String(x[0])).pathname}`,
    );
    expect(paths.indexOf("PUT /v1/consent/self")).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf("PUT /v1/consent/self")).toBeLessThan(paths.indexOf("POST /v1/batch"));
    const put = fetchMock.mock.calls.find((x) => methodOf(x) === "PUT");
    expect(JSON.parse(bodyOf(put))).toEqual({
      subject: id,
      purposes: { analytics: true, measurement: true, personalization: true, advertising: true },
    });
    fetchMock.mockClear();
    g.set("denied");
    await tick();
    const del = fetchMock.mock.calls.find((x) => methodOf(x) === "DELETE");
    expect(new URL(String(del?.[0])).pathname).toBe("/v1/consent/self");
    expect(JSON.parse(bodyOf(del))).toEqual({ subject: id });
    expect(fetchMock.mock.calls.some((x) => bodyOf(x).includes("consent.revoke"))).toBe(false);
    const beacons = (navigator.sendBeacon as ReturnType<typeof vi.fn>).mock.calls;
    expect(beacons.some((x) => String(x[1]).includes("consent.revoke"))).toBe(false);
    c.destroy();
  });
});
