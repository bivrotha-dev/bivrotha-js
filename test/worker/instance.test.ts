// @vitest-environment node
// createWorkerInstance in a runtime with no window, document or localStorage (a service worker's).
import { describe, expect, it, vi } from "vitest";
import type { AsyncStore } from "../../src/core/storage";
import { createWorkerInstance, staticGate, type WorkerInstanceOptions } from "../../src/worker";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An async store over a Map, like chrome.storage.local wrapped. */
const mem = (m = new Map<string, string>()): AsyncStore & { m: Map<string, string> } => ({
  m,
  get: async (k) => m.get(k) ?? null,
  set: async (k, v) => void m.set(k, v),
  remove: async (k) => void m.delete(k),
  keys: async (p) => [...m.keys()].filter((k) => k.startsWith(p)),
});

// biome-ignore lint/suspicious/noExplicitAny: wire fields are read by name
type Ev = Record<string, any>;
type Wire = { events: Ev[]; defaults?: Ev };
/** A recording edge: batches answer 202 while `up`, the flag document is `flags`. */
function edge(flags: object[] = []) {
  const state = { up: true, requests: [] as string[], batches: [] as Wire[] };
  const f = (async (u: unknown, init: RequestInit = {}) => {
    const url = String(u);
    state.requests.push(url);
    if (url.includes("/v1/sdk-config")) return new Response("{}");
    if (url.includes("/v1/flags")) return new Response(JSON.stringify({ flags }));
    if (!state.up) throw new Error("offline");
    state.batches.push(JSON.parse(String(init.body)) as Wire);
    return new Response(JSON.stringify({ events: [] }), { status: 202 });
  }) as typeof fetch;
  /** Events as the edge read them, the batch's shared fields put back. */
  const events = () =>
    state.batches.flatMap((b) =>
      b.events.map(
        (e): Ev => ({
          ...e,
          subject: { ...b.defaults?.subject, ...e.subject },
          context: { ...b.defaults?.context, ...e.context },
          provenance: { ...b.defaults?.provenance, ...e.provenance },
        }),
      ),
    );
  return { f, state, events };
}

const opts = (e: ReturnType<typeof edge>, over: Record<string, unknown> = {}) =>
  ({
    propertyKey: "bvp_test",
    remoteConfig: false,
    fetch: e.f,
    consent: staticGate({ analytics: "granted" }),
    storage: mem(),
    ...over,
  }) as WorkerInstanceOptions;

describe("createWorkerInstance", () => {
  it("runs where there is no window or document", () => {
    expect(typeof window).toBe("undefined");
    expect(typeof document).toBe("undefined");
  });

  it("queues to an async store, flush drains in order and resolves with sent and pending", async () => {
    const e = edge();
    const storage = mem();
    const bv = createWorkerInstance(
      opts(e, { storage, batchSize: 2, context: () => ({ app: { name: "bg" } }) }),
    );
    await bv.ready();
    bv.track("e1");
    // written before track returned, not on a timer: a worker stopped now loses nothing
    expect([...storage.m.keys()].some((k) => k.startsWith("bvr_q."))).toBe(true);
    for (const n of ["e2", "e3", "e4", "e5"]) bv.track(n);
    const r = await bv.flush();
    expect(e.events().map((x) => x.eventName)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(r.pending).toBe(0);
    expect(r.sent).toBeGreaterThan(0);
    const first = e.events()[0];
    expect(first?.context.surface).toBe("worker");
    expect(first?.context.pageUrl).toBeUndefined();
    expect(first?.context.app).toEqual({ name: "bg" });
    expect(first?.provenance.sdk).toBe("bivrotha-js");
    await sleep(0);
    expect([...storage.m.keys()].filter((k) => k.startsWith("bvr_q."))).toEqual([]); // drained
    bv.destroy();
  });

  it("a second instance after a worker restart sends the persisted queue", async () => {
    const e = edge();
    const storage = mem();
    e.state.up = false;
    const first = createWorkerInstance(opts(e, { storage }));
    await first.ready();
    first.track("held");
    const failed = await first.flush(); // the edge is down: the event stays stored
    expect(failed.pending).toBe(1);
    first.destroy(); // the worker is stopped
    await sleep(0);
    e.state.up = true;
    const second = createWorkerInstance(opts(e, { storage }));
    await second.ready();
    const r = await second.flush();
    expect(e.events().map((x) => x.eventName)).toEqual(["held"]);
    expect(r.pending).toBe(0);
    second.destroy();
  });

  it("consent unknown sends nothing and stores nothing; a granted answer releases the held events", async () => {
    const e = edge();
    const storage = mem();
    const consent = staticGate();
    const bv = createWorkerInstance(opts(e, { storage, consent }));
    await bv.ready();
    bv.track("before");
    const r = await bv.flush();
    expect(r.reason).toBe("no_consent");
    expect(e.state.batches).toHaveLength(0);
    expect(storage.m.size).toBe(0);
    consent.set({ analytics: "granted" });
    await bv.flush();
    expect(e.events().map((x) => x.eventName)).toEqual(["before"]);
    expect(storage.m.has("bvr_aid")).toBe(true);
    bv.destroy();
  });

  it("flag() evaluates from the fetched document", async () => {
    const e = edge([
      {
        key: "hero",
        enabled: true,
        default_variant: "off",
        variants: [{ key: "on", weight: 100 }],
      },
    ]);
    const bv = createWorkerInstance(
      opts(e, { consent: staticGate({ analytics: "granted", personalization: "granted" }) }),
    );
    await bv.ready();
    expect(await bv.flag("hero")).toBe("on");
    expect(await bv.flag("unknown-flag", { fallback: "control" })).toBe("control");
    expect(e.state.requests.some((u) => u.includes("/v1/flags"))).toBe(true);
    bv.destroy();
  });

  it("flush leaves no timer and revalidates the remote config only when it is old", async () => {
    const e = edge();
    const bv = createWorkerInstance(opts(e, { remoteConfig: true }));
    await bv.ready();
    bv.track("a");
    await bv.flush();
    const configReads = () => e.state.requests.filter((u) => u.includes("/v1/sdk-config")).length;
    expect(configReads()).toBe(1);
    bv.track("b");
    await bv.flush();
    expect(configReads()).toBe(1); // the copy is young: no second read
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 61_000);
      bv.track("c");
      await bv.flush();
      expect(configReads()).toBe(2); // older than a minute: read again at the flush, no timer
    } finally {
      vi.useRealTimers();
    }
    bv.destroy();
  });

  it("refuses to start without a store or a gate", () => {
    const e = edge();
    expect(() => createWorkerInstance(opts(e, { storage: undefined }))).toThrow(TypeError);
    expect(() => createWorkerInstance(opts(e, { consent: "granted" as never }))).toThrow(TypeError);
  });
});

describe("staticGate", () => {
  it("answers unknown until set, and tells subscribers", () => {
    const g = staticGate();
    let n = 0;
    const off = g.subscribe(() => n++);
    expect(g.status("analytics")).toBe("unknown");
    g.set({ analytics: "granted" });
    expect(g.status("analytics")).toBe("granted");
    expect(g.status("personalization")).toBe("unknown");
    g.set({ analytics: "denied" });
    expect(g.status("analytics")).toBe("denied");
    expect(n).toBe(2);
    off();
    g.set({ analytics: "granted" });
    expect(n).toBe(2);
  });
});
