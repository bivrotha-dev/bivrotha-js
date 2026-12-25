import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate } from "../../src/core/types";
import { createInstance, init, instance, track } from "../../src/full";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

type Events = {
  signup: { plan: "free" | "pro" };
  page_viewed: { path?: string };
};

describe("createInstance", () => {
  it("typed events reject unknown names and wrong fields at compile time", () => {
    const i = createInstance<Events>({ propertyKey: "pk", remoteConfig: false });
    i.track("signup", { plan: "pro" });
    i.track("page_viewed");
    // @ts-expect-error unknown event
    i.track("sigup", { plan: "pro" });
    // @ts-expect-error wrong field value
    i.track("signup", { plan: "gold" });
    // @ts-expect-error required attributes missing
    i.track("signup");
    i.destroy();
  });

  it("two instances keep separate queues", async () => {
    const a = createInstance({ propertyKey: "pk_a", consent: granted, remoteConfig: false });
    const b = createInstance({
      propertyKey: "pk_b",
      name: "b",
      consent: granted,
      remoteConfig: false,
    });
    a.track("x");
    b.track("y");
    await Promise.all([a.flush(), b.flush()]);
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("k=pk_a"))).toBe(true);
    expect(urls.some((u) => u.includes("k=pk_b"))).toBe(true);
    expect(a.getAnonymousId()).not.toBe(b.getAnonymousId());
    a.destroy();
    b.destroy();
  });

  it("refuses a second live instance with the same name until the first is destroyed", () => {
    const o = { propertyKey: "pk", name: "dup", consent: granted, remoteConfig: false };
    const a = createInstance(o);
    expect(() => createInstance({ ...o, propertyKey: "pk_other" })).toThrow(/already running/);
    a.destroy();
    a.destroy(); // idempotent: does not free a name someone else holds
    const b = createInstance(o);
    expect(() => createInstance(o)).toThrow(/dup/);
    b.destroy();
  });

  it("fails closed without personalization consent", async () => {
    const i = createInstance({ propertyKey: "pk", remoteConfig: false });
    expect(await i.features(["*"])).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
    // recommend still answers, non-personal: no subject leaves the browser
    const none = await i.recommend({ candidateIds: ["a"] });
    expect(none).toEqual([]);
    expect(none.items).toEqual([]);
    const rec = fetchMock.mock.calls.find((c) => String(c[0]).includes("/v1/recommend"));
    expect(JSON.parse(String(rec?.[1]?.body))).not.toHaveProperty("subject");
    i.destroy();
  });

  it("plugins start and stop with the instance", () => {
    const stop = vi.fn();
    const i = createInstance({
      propertyKey: "pk",
      remoteConfig: false,
      plugins: [{ name: "p", setup: () => stop }],
    });
    i.destroy();
    expect(stop).toHaveBeenCalled();
  });
});

describe("default instance", () => {
  afterAll(() => instance().destroy()); // frees the default name for the next suites
  it("bare functions need init and then delegate", async () => {
    init({ propertyKey: "pk", consent: granted, remoteConfig: false });
    track("x");
    await instance().flush();
    expect(fetchMock.mock.calls.some((c) => String(c.at(0)).includes("/v1/batch"))).toBe(true);
  });
  it("init<E> returns the typed default instance", () => {
    type Ev = { signup: { plan: string } };
    const bv = init<Ev>({ propertyKey: "pk", consent: granted, remoteConfig: false });
    bv.track("signup", { plan: "pro" });
    // @ts-expect-error unknown event name
    bv.track("sigup", { plan: "pro" });
    // @ts-expect-error wrong field type
    instance<Ev>().track("signup", { plan: 1 });
    expect(instance()).toBe(bv);
  });
});

describe("diagnostics and disabled (DX-35, DX-36)", () => {
  it("modules.features flips to true once features have been read", async () => {
    const i = createInstance({ propertyKey: "pk", consent: granted, remoteConfig: false });
    expect(i.diagnostics().modules).toEqual({ features: false, slots: false, overlay: false });
    await i.features(["*"]);
    const d = i.diagnostics();
    expect(d.modules.features).toBe(true);
    expect(d.plugins).toEqual([]);
    expect(d.pollMs).toBe(0);
    i.destroy();
  });

  it("disabled: nothing is requested or stored, and every read answers its fallback", async () => {
    const i = createInstance({ propertyKey: "pk", consent: granted, disabled: true });
    i.track("x");
    i.identify({ accountId: "a1" });
    expect(await i.features(["*"])).toEqual({});
    expect((await i.recommend({ slot: "s" })).items).toEqual([]);
    expect(await i.preferences.get()).toBeNull();
    expect(await i.preferences.topics()).toEqual({ topics: [], channels: [] });
    i.on("profile", () => {});
    expect(await i.flush({ wait: "delivered" })).toMatchObject({ sent: 0, reason: "disabled" });
    expect(i.diagnostics()).toMatchObject({ disabled: true, anonymousId: null });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    i.destroy();
  });
});
