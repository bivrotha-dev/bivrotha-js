import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import { type AsyncStore, cached, type Store } from "../../src/core/storage";
import type { ConsentGate, ConsentStatus, SdkError } from "../../src/core/types";
import { queueKeys } from "../support/queue-keys";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An async store that answers after `ms`, over a Map the test can look into. */
const slow = (m = new Map<string, string>(), ms = 50): AsyncStore & { m: Map<string, string> } => ({
  m,
  get: async (k) => {
    await sleep(ms);
    return m.get(k) ?? null;
  },
  set: async (k, v) => {
    await sleep(ms);
    m.set(k, v);
  },
  remove: async (k) => {
    await sleep(ms);
    m.delete(k);
  },
  keys: async (p) => {
    await sleep(ms);
    return [...m.keys()].filter((k) => k.startsWith(p));
  },
});

function gate(initial: ConsentStatus = "granted") {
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

// biome-ignore lint/suspicious/noExplicitAny: wire fields are read by name
type Ev = Record<string, any>;
type Wire = { events: Ev[]; defaults?: Ev };
let up = true;
let accepted: Wire[] = [];
/** The events of every batch the edge accepted, with the batch's shared fields put back. */
const sent = () =>
  accepted.flatMap((b) =>
    b.events.map(
      (e): Ev => ({
        ...e,
        subject: { ...b.defaults?.subject, ...e.subject },
        context: { ...b.defaults?.context, ...e.context },
      }),
    ),
  );

const base = { propertyKey: "bvp_test", remoteConfig: false } as const;

beforeEach(() => {
  localStorage.clear();
  up = true;
  accepted = [];
  const fetchMock = vi.fn(async (u: unknown, init?: RequestInit) => {
    if (String(u).includes("/v1/batch")) {
      if (!up) throw new Error("offline");
      accepted.push(JSON.parse(String(init?.body)) as Wire);
    }
    return new Response(JSON.stringify({ events: [] }), { status: 202 });
  });
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("cached()", () => {
  it("serves reads from memory, writes through and reports failures", async () => {
    const backing = new Map([["a", "1"]]);
    const errors: unknown[] = [];
    const store: AsyncStore = {
      get: async (k) => backing.get(k) ?? null,
      set: async () => {
        throw new Error("quota");
      },
      remove: async (k) => void backing.delete(k),
    };
    const c = cached(store, ["a", "b"], (e) => errors.push(e));
    expect(c.sync).toBe(false);
    await c.ready;
    expect(c.store.get("a")).toBe("1");
    expect(c.store.get("b")).toBeNull();
    c.store.set("b", "2");
    expect(c.store.get("b")).toBe("2"); // memory first
    await sleep(0);
    expect(errors).toHaveLength(1);
    c.store.remove("a");
    expect(c.store.get("a")).toBeNull();
    await sleep(0);
    expect(backing.has("a")).toBe(false);
  });

  it("is hydrated at once over a sync store, and a write before the read lands is kept", async () => {
    const sync: Store = { get: (k) => (k === "a" ? "1" : null), set: () => {}, remove: () => {} };
    expect(cached(sync, ["a"]).sync).toBe(true);
    const late: AsyncStore = {
      get: async () => {
        await sleep(20);
        return "old";
      },
      set: async () => {},
      remove: async () => {},
    };
    const c = cached(late, ["k"]);
    c.store.set("k", "new"); // before the read came back
    await c.ready;
    expect(c.store.get("k")).toBe("new");
  });
});

describe("storage as an adapter (DX-19)", () => {
  it("reuses the stored id, and events tracked before the read carry it", async () => {
    const store = slow(new Map([["bvr_aid", "stored-id"]]));
    const c = createClient({ ...base, consent: gate(), storage: store });
    c.track("early"); // the store has not answered yet
    expect(c.getAnonymousId()).not.toBe("stored-id");
    await c.ready();
    expect(c.getAnonymousId()).toBe("stored-id");
    await c.flush();
    const [e] = sent();
    expect(e?.eventName).toBe("early");
    expect(e?.subject.propertyIdScoped).toBe("stored-id");
    expect(c.diagnostics().storage).toBe("custom");
    c.destroy();
  });

  it("writes a new id to the store and keeps it across a restart", async () => {
    const store = slow();
    const first = createClient({ ...base, consent: gate(), storage: store });
    await first.ready();
    const id = first.getAnonymousId();
    await sleep(120);
    expect(store.m.get("bvr_aid")).toBe(id);
    first.destroy();
    const second = createClient({ ...base, consent: gate(), storage: store });
    await second.ready();
    expect(second.getAnonymousId()).toBe(id);
    expect(localStorage.length).toBe(0); // nothing went to localStorage
    second.destroy();
  });

  it("the queue survives a destroy and a new client on the same store", async () => {
    const store = slow();
    up = false;
    const first = createClient({ ...base, consent: gate(), storage: store });
    await first.ready();
    first.track("kept");
    await first.flush(); // the edge is down: the event stays queued
    await sleep(150);
    expect([...store.m.keys()].some((k) => k.startsWith("bvr_q."))).toBe(true);
    first.destroy();
    await sleep(150);
    up = true;
    const second = createClient({ ...base, consent: gate(), storage: store });
    await second.ready(); // the leftovers of the first are adopted
    expect(second.diagnostics().queue.length).toBe(1);
    await second.flush();
    expect(sent().map((e) => e.eventName)).toEqual(["kept"]);
    second.destroy();
  });

  it("revoking consent removes every key from the store", async () => {
    const store = slow();
    const g = gate();
    const c = createClient({ ...base, consent: g, storage: store });
    await c.ready();
    c.track("a");
    await sleep(200);
    expect([...store.m.keys()].sort()).toEqual(
      expect.arrayContaining(["bvr_aid", "bvr_fid", "bvr_sid"]),
    );
    g.set("denied");
    await sleep(300);
    expect([...store.m.keys()]).toEqual([]);
    c.destroy();
  });

  it("a rejected write reaches onError as kind storage and never throws", async () => {
    const errors: SdkError[] = [];
    const store: AsyncStore = {
      get: async () => null,
      set: async () => {
        throw new Error("QuotaExceededError");
      },
      remove: async () => {},
    };
    const c = createClient({
      ...base,
      consent: gate(),
      storage: store,
      onError: (e) => errors.push(e),
    });
    await c.ready();
    c.track("a");
    await sleep(20);
    expect(errors.some((e) => e.kind === "storage")).toBe(true);
    c.destroy();
  });

  it("a sync custom store works like localStorage, and its keys() lets a new client adopt", async () => {
    const m = new Map<string, string>();
    const store: Store = {
      get: (k) => m.get(k) ?? null,
      set: (k, v) => void m.set(k, v),
      remove: (k) => void m.delete(k),
      keys: (p) => [...m.keys()].filter((k) => k.startsWith(p)),
    };
    up = false;
    const first = createClient({ ...base, consent: gate(), storage: store });
    first.track("a");
    await first.flush();
    expect([...m.keys()].some((k) => k.startsWith("bvr_q."))).toBe(true);
    first.destroy();
    up = true;
    const second = createClient({ ...base, consent: gate(), storage: store });
    await second.ready();
    await second.flush();
    expect(sent().map((e) => e.eventName)).toEqual(["a"]);
    second.destroy();
  });

  it("queueStorage: false keeps the queue in memory while the id is stored", async () => {
    const store = slow();
    const c = createClient({ ...base, consent: gate(), storage: store, queueStorage: false });
    await c.ready();
    c.track("a");
    await sleep(150);
    expect(store.m.has("bvr_aid")).toBe(true);
    expect([...store.m.keys()].some((k) => k.startsWith("bvr_q"))).toBe(false);
    expect(c.diagnostics().queue.persisted).toBe(false);
    c.destroy();
  });
});

describe("queue storage and size", () => {
  it("indexedDB: room for 5000, the queue falls back to localStorage where it is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const c = createClient({ ...base, consent: gate(), storage: "indexedDB" });
    expect(c.diagnostics().queue.max).toBe(5000);
    // the IndexedDB open is refused: the localStorage mirror is attached, and mirrors what is held
    await vi.waitFor(() => {
      c.track("probe");
      expect(queueKeys()).toHaveLength(1);
    });
    c.destroy();
  });

  it("maxQueue is capped at 20000", () => {
    const c = createClient({ ...base, consent: gate(), maxQueue: 1_000_000 });
    expect(c.diagnostics().queue.max).toBe(20_000);
    c.destroy();
  });

  it("a full queue reports queue_overflow with the number dropped", async () => {
    const errors: SdkError[] = [];
    const g = gate("unknown"); // held in memory: nothing is sent
    const c = createClient({ ...base, consent: g, maxQueue: 2, onError: (e) => errors.push(e) });
    c.track("1");
    c.track("2");
    c.track("3");
    c.track("4");
    const o = errors.filter((e) => e.kind === "queue_overflow");
    expect(o).toHaveLength(1);
    expect(o[0]?.events).toBe(1);
    c.destroy();
  });
});
