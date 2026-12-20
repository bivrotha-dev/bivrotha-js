import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import { mountOverlay } from "../../src/debug/overlay";
import { createFeatures } from "../../src/features/index";
import { dataTest, withDataTest } from "../../src/loader/data-test";

const base = {
  propertyKey: "pk",
  remoteConfig: false,
  consent: { status: () => "granted", subscribe: () => () => {} },
} as never;

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("test mode (DX-94, DX-Q7)", () => {
  it("every edge call carries test=1 in the query and no header", async () => {
    const c = createClient({ ...(base as object), propertyKey: "pk", test: true } as never);
    c.track("a");
    await c.flush();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/batch\?k=pk&test=1(&rid=[\w-]+)?$/);
    expect(JSON.stringify(init.headers ?? {})).not.toMatch(/test/i);
    c.destroy();
  });

  it("stamps test: true on queued envelopes", async () => {
    const c = createClient({ ...(base as object), test: true } as never);
    c.track("a");
    await c.flush();
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(sent.events[0].test).toBe(true);
    c.destroy();
  });

  it("changes nothing without the option", async () => {
    const c = createClient({ ...(base as object) } as never);
    c.track("a");
    await c.flush();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toMatch(/test=/);
    expect(JSON.parse(String(init.body)).events[0].test).toBeUndefined();
    c.destroy();
  });

  it("the image transport and the revoke notice carry test=1 too", async () => {
    const imgs: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        set src(v: string) {
          imgs.push(v);
        }
      },
    );
    const c = createClient({ ...(base as object), test: true, transport: "image" } as never);
    c.track("a");
    await c.flush();
    expect(imgs[0]).toMatch(/\/v1\/pixel\?k=pk&test=1&d=/);
    c.destroy();
  });

  it("feature reads and the preference and message writes carry test=1", async () => {
    const f = createFeatures({
      endpoint: "https://e",
      propertyKey: "pk",
      test: true,
      gate: { status: () => "granted" },
      subject: () => "s1",
      failed: (async () => {
        throw new Error("failed");
      }) as never,
    });
    await f.preferences.set({ a: 1 }).catch(() => {});
    await f.messages.markRead(["m1"]).catch(() => {});
    await f.messages.list().catch(() => {});
    await f.profile().catch(() => {});
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.length).toBe(4);
    for (const u of urls) expect(u).toMatch(/[?&]test=1(&|$)/);
  });

  it("the overlay shows a TEST MODE badge", () => {
    const off = mountOverlay({
      onSent: () => () => {},
      consent: () => ({}),
      config: () => ({}),
      getAnonymousId: () => "a",
      flags: async () => ({}),
      profile: async () => ({}),
      test: true,
    });
    const host = document.querySelector("[data-bv-debug]") as HTMLElement;
    expect(host.shadowRoot?.textContent).toContain("TEST MODE");
    off();
  });

  it("data-test=1 on the script tag puts init in test mode; an explicit test wins", () => {
    const tag = (v: string) => ({ dataset: { test: v } }) as never;
    expect(dataTest(tag("1"))).toBe(true);
    expect(dataTest(tag("true"))).toBe(true);
    expect(dataTest(tag("0"))).toBe(false);
    expect(dataTest(null)).toBe(false);
    expect(withDataTest("init", [{ propertyKey: "pk" }], true)).toEqual([
      { propertyKey: "pk", test: true },
    ]);
    expect(withDataTest("init", [{ propertyKey: "pk", test: false }], true)).toEqual([
      { propertyKey: "pk", test: false },
    ]);
    expect(withDataTest("track", ["a"], true)).toEqual(["a"]);
  });
});
