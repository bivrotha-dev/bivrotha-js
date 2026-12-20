import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate } from "../../src/core/types";
import { createInstance, flag, init, instance, track } from "../../src/full";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const flagsDoc = {
  flags: [
    {
      key: "checkout",
      enabled: true,
      default_variant: "control",
      variants: [
        { key: "control", weight: 0 },
        { key: "b", weight: 1 },
      ],
      rollout_pct: 100,
    },
  ],
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async (u: string) =>
    String(u).includes("/v1/flags")
      ? new Response(JSON.stringify(flagsDoc), { headers: { etag: '"f1"' } })
      : new Response("{}", { status: 202 }),
  );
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

  it("flags: variant, all, and change events", async () => {
    const i = createInstance({ propertyKey: "pk", consent: granted, remoteConfig: false });
    expect(await i.flag("checkout")).toBe("b");
    expect(await i.flags()).toEqual({ checkout: "b" });
    const seen = vi.fn();
    i.on("flags", seen);
    await vi.waitFor(() => expect(seen).toHaveBeenCalledWith({ checkout: "b" }));
    i.destroy();
  });

  it("exposed(key) is on the public instance and sends no event without consent", async () => {
    const i = createInstance({ propertyKey: "pk", remoteConfig: false });
    expect(typeof i.exposed).toBe("function");
    expect(await i.exposed("checkout")).toBe(false);
    i.destroy();
  });

  it("fails closed without personalization consent", async () => {
    const i = createInstance({ propertyKey: "pk", remoteConfig: false });
    expect(await i.flag("checkout", { fallback: "off" })).toBe("off");
    expect(await i.features(["*"])).toEqual({});
    // the flag document is configuration (AJ-P29): fetched without consent and without a subject
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      "https://edge.bivrotha.com/v1/flags?k=pk",
    ]);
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
    expect(await flag("checkout")).toBe("b");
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

describe("live flags over SSE (stream)", () => {
  class FakeES {
    static all: FakeES[] = [];
    fns: ((e: { data: string; lastEventId: string }) => void)[] = [];
    closed = false;
    constructor(public url: string) {
      FakeES.all.push(this);
    }
    addEventListener(_t: string, fn: (e: { data: string; lastEventId: string }) => void) {
      this.fns.push(fn);
    }
    send(doc: unknown, id: string) {
      for (const f of this.fns) f({ data: JSON.stringify(doc), lastEventId: id });
    }
    close() {
      this.closed = true;
    }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("opens while someone listens, emits pushed changes, closes on unsubscribe", async () => {
    FakeES.all = [];
    vi.stubGlobal("EventSource", FakeES);
    const i = createInstance({
      propertyKey: "pk",
      consent: granted,
      remoteConfig: false,
      stream: true,
    });
    const seen: Record<string, string>[] = [];
    const off = i.on("flags", (f) => seen.push(f));
    for (let n = 0; n < 5; n++) await tick();
    const es = FakeES.all[0];
    expect(es?.url).toContain("/v1/flags/stream?k=pk");
    expect(seen.at(-1)).toEqual({ checkout: "b" });
    const variants = [
      { key: "control", weight: 1 },
      { key: "b", weight: 0 },
    ];
    const flipped = { flags: [{ ...flagsDoc.flags[0], variants }] };
    es?.send(flipped, '"f2"');
    for (let n = 0; n < 3; n++) await tick();
    expect(seen.at(-1)).toEqual({ checkout: "control" });
    const count = seen.length;
    es?.send(flipped, '"f2"'); // same ETag: ignored
    for (let n = 0; n < 3; n++) await tick();
    expect(seen.length).toBe(count);
    off();
    expect(es?.closed).toBe(true);
    i.destroy();
  });

  it("stays closed without the option", async () => {
    FakeES.all = [];
    vi.stubGlobal("EventSource", FakeES);
    const i = createInstance({ propertyKey: "pk", consent: granted, remoteConfig: false });
    i.on("flags", () => {});
    for (let n = 0; n < 5; n++) await tick();
    expect(FakeES.all).toHaveLength(0);
    i.destroy();
  });
});

describe("diagnostics and disabled (DX-35, DX-36)", () => {
  it("modules.flags flips to true once a flag has been read", async () => {
    const i = createInstance({ propertyKey: "pk", consent: granted, remoteConfig: false });
    expect(i.diagnostics().modules).toEqual({
      features: false,
      flags: false,
      slots: false,
      overlay: false,
    });
    await i.flag("checkout");
    const d = i.diagnostics();
    expect(d.modules.flags).toBe(true);
    expect(d.plugins).toEqual([]);
    expect(d.stream).toBe(false);
    expect(d.pollMs).toBe(0);
    i.destroy();
  });

  it("disabled: nothing is requested or stored, and every read answers its fallback", async () => {
    const i = createInstance({ propertyKey: "pk", consent: granted, disabled: true });
    i.track("x");
    i.identify({ accountId: "a1" });
    expect(await i.flag("checkout", { fallback: "b" })).toBe("b");
    expect(i.flagSync("checkout", { fallback: "b" })).toBe("b");
    expect(await i.features(["*"])).toEqual({});
    expect((await i.recommend({ slot: "s" })).items).toEqual([]);
    expect(await i.preferences.get()).toBeNull();
    expect(await i.preferences.topics()).toEqual({ topics: [], channels: [] });
    i.on("flags", () => {});
    expect(await i.flush({ wait: "delivered" })).toMatchObject({ sent: 0, reason: "disabled" });
    expect(i.diagnostics()).toMatchObject({ disabled: true, anonymousId: null });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    i.destroy();
  });
});
