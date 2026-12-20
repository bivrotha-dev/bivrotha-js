import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  kvBackend,
  MAX_QUEUE_CEILING,
  Queue,
  type QueueBackend,
  type StoredEvent,
} from "../../src/core/queue";
import { localStore } from "../../src/core/storage";
import type { WireEvent } from "../../src/core/types";
import { queued, queueKeys } from "../support/queue-keys";

const ev = (id: string, purposes: string[] = ["PURPOSE_ANALYTICS"]) =>
  ({ eventId: id, purposes, occurredAt: "2026-12-01T00:00:00.000Z" }) as unknown as WireEvent;
const ids = (q: Queue) => q.items.map((e) => e.eventId);

/** A tab: a Queue persisting to the page's localStorage. */
const tab = (max = 10, key = "bvr_q") => {
  const q = new Queue(max, key, { backend: kvBackend(key, localStore()) });
  q.persist = true;
  return q;
};

/** navigator.locks as the browser has it, as far as the queue uses it: held names, ifAvailable. */
function installLocks() {
  const held = new Set<string>();
  const locks = {
    async request(name: string, a: unknown, b?: unknown) {
      const opts = (typeof a === "function" ? {} : a) as { ifAvailable?: boolean };
      const cb = (typeof a === "function" ? a : b) as (lock: unknown) => Promise<unknown>;
      if (held.has(name)) {
        if (opts.ifAvailable) return cb(null);
        throw new Error("the fake locks do not queue waiters");
      }
      held.add(name);
      try {
        return await cb({ name });
      } finally {
        held.delete(name);
      }
    },
  };
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  return held;
}
/** The tab dies: its lock is released, its key stays. */
const die = async (q: Queue) => {
  (q as unknown as { unlock?: () => void }).unlock?.();
  await new Promise((r) => setTimeout(r, 0)); // the fake releases the name after the callback returns
};

/** BroadcastChannel between the Queue objects of one test (every instance of a name hears the others). */
function installChannel() {
  const open = new Map<string, Set<FakeChannel>>();
  class FakeChannel {
    onmessage: ((m: { data: unknown }) => void) | null = null;
    constructor(public name: string) {
      open.set(name, (open.get(name) ?? new Set()).add(this));
    }
    postMessage(data: unknown) {
      for (const c of open.get(this.name) ?? [])
        if (c !== this) queueMicrotask(() => c.onmessage?.({ data }));
    }
    close() {
      open.get(this.name)?.delete(this);
    }
  }
  vi.stubGlobal("BroadcastChannel", FakeChannel);
}

beforeEach(() => {
  localStorage.clear();
  installChannel();
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "locks");
  vi.unstubAllGlobals();
});

describe("Queue.purge", () => {
  it("drops everything and the persisted copy without an argument", () => {
    const q = tab();
    q.push(ev("a"));
    expect(queueKeys()).toHaveLength(1);
    q.purge();
    expect(q.items).toEqual([]);
    expect(queueKeys()).toEqual([]);
  });

  it("removes this tab's own key from a store that cannot list keys", () => {
    const m = new Map<string, string>();
    const store = {
      get: (k: string) => m.get(k) ?? null,
      set: (k: string, v: string) => void m.set(k, v),
      remove: (k: string) => void m.delete(k),
    };
    const q = new Queue(10, "bvr_q", { backend: kvBackend("bvr_q", store) });
    q.persist = true;
    q.push(ev("a"));
    expect(m.size).toBe(1);
    q.purge();
    expect(m.size).toBe(0);
  });

  it("drops only the events whose purposes are all denied (CS-35)", () => {
    const q = tab();
    q.push(ev("both", ["PURPOSE_ANALYTICS", "PURPOSE_ADVERTISING"]));
    q.push(ev("ads", ["PURPOSE_ADVERTISING"]));
    q.push(ev("stats", ["PURPOSE_ANALYTICS"]));
    q.purge(new Set(["PURPOSE_ADVERTISING"]));
    expect(ids(q)).toEqual(["both", "stats"]);
    expect(queued()).toHaveLength(2);
    q.purge(new Set(["PURPOSE_ADVERTISING", "PURPOSE_ANALYTICS"]));
    expect(q.items).toEqual([]);
    expect(queued()).toEqual([]);
  });
});

describe("one key per tab (DX-34, DX-Q5)", () => {
  it("two queues on one namespace never overwrite each other's key", () => {
    const a = tab();
    const b = tab();
    for (const i of [1, 2, 3]) a.push(ev(`a${i}`));
    for (const i of [1, 2]) b.push(ev(`b${i}`));
    const keys = queueKeys();
    expect(keys).toHaveLength(2);
    expect(keys.sort()).toEqual([`bvr_q.${a.tabId}`, `bvr_q.${b.tabId}`].sort());
    expect(JSON.parse(localStorage.getItem(`bvr_q.${a.tabId}`) ?? "{}").items).toHaveLength(3);
    expect(JSON.parse(localStorage.getItem(`bvr_q.${b.tabId}`) ?? "{}").items).toHaveLength(2);
    a.drop(3); // A sends its events: B's key is untouched
    expect(JSON.parse(localStorage.getItem(`bvr_q.${b.tabId}`) ?? "{}").items).toHaveLength(2);
    expect(queueKeys()).toEqual([`bvr_q.${b.tabId}`]);
  });

  it("a closed tab's events are adopted by the next tab, and A's are sent by A only", async () => {
    installLocks();
    const a = tab();
    const b = tab();
    await a.load();
    await b.load();
    for (const i of [1, 2, 3]) a.push(ev(`a${i}`));
    for (const i of [1, 2]) b.push(ev(`b${i}`));
    await die(b); // B is dropped without flushing
    const c = tab();
    await c.load();
    expect(ids(c)).toEqual(["b1", "b2"]); // C adopts B's two, and not A's (A's lock is held)
    expect(ids(a)).toEqual(["a1", "a2", "a3"]);
    expect(queueKeys().sort()).toEqual([`bvr_q.${a.tabId}`, `bvr_q.${c.tabId}`].sort());
    expect(
      queued()
        .map((e) => e.eventId)
        .sort(),
    ).toEqual(["a1", "a2", "a3", "b1", "b2"]);
  });

  it("an orphan key is adopted exactly once when two live queues race", async () => {
    installLocks();
    const dead = tab();
    await dead.load();
    dead.push(ev("x1"));
    dead.push(ev("x2"));
    await die(dead);
    const a = tab();
    const c = tab();
    await Promise.all([a.load(), c.load()]);
    const got = [...ids(a), ...ids(c)];
    expect(got.sort()).toEqual(["x1", "x2"]); // each once, by one of them
    expect(
      queued()
        .map((e) => e.eventId)
        .sort(),
    ).toEqual(["x1", "x2"]);
    expect(queueKeys()).toHaveLength(1);
  });

  it("the legacy shared key bvr_q is migrated by exactly one of two tabs that start together", async () => {
    installLocks();
    localStorage.setItem("bvr_q", JSON.stringify(["l1", "l2", "l3", "l4"].map((i) => ev(i))));
    const a = tab();
    const c = tab();
    await Promise.all([a.load(), c.load()]);
    expect(ids(a).length + ids(c).length).toBe(4);
    expect(Math.min(ids(a).length, ids(c).length)).toBe(0);
    expect(localStorage.getItem("bvr_q")).toBeNull();
    expect(queued()).toHaveLength(4);
  });

  it("without Web Locks a key is adopted once its tab left or went quiet for 5 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const live = tab();
      live.push(ev("live"));
      const c = tab();
      await c.load();
      expect(ids(c)).toEqual([]); // a fresh `at`: that tab is alive
      vi.setSystemTime(Date.now() + 6 * 60_000);
      await c.load();
      expect(ids(c)).toEqual(["live"]); // quiet for 6 minutes: gone
      const left = tab();
      left.push(ev("left"));
      left.release(); // destroy(): adoptable at once
      const d = tab();
      await d.load();
      expect(ids(d)).toEqual(["left"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adopted events are not duplicated when the adopter already holds them", async () => {
    installLocks();
    const dead = tab();
    await dead.load();
    dead.push(ev("same"));
    dead.push(ev("only-dead"));
    await die(dead);
    const c = tab();
    c.push(ev("same")); // sent twice by two tabs before: one eventId
    await c.load();
    expect(ids(c).sort()).toEqual(["only-dead", "same"]);
  });

  it("purge() leaves no bvr_q key and empties the sibling's memory", async () => {
    const a = tab();
    const b = tab();
    await a.load();
    await b.load();
    a.push(ev("a1"));
    b.push(ev("b1"));
    a.purge();
    expect(queueKeys()).toEqual([]);
    await Promise.resolve();
    await Promise.resolve();
    expect(b.items).toEqual([]);
    expect(a.items).toEqual([]);
  });

  it("keeps the newest maxQueue events when adoption brings more than fit", async () => {
    installLocks();
    const dead = tab(50);
    await dead.load();
    for (let i = 1; i <= 5; i++)
      dead.push({ ...ev(`d${i}`), occurredAt: `2026-12-01T00:00:0${i}.000Z` });
    await die(dead);
    const c = tab(3);
    await c.load();
    expect(ids(c)).toEqual(["d3", "d4", "d5"]);
    expect(queued()).toHaveLength(3);
  });
});

describe("overflow (DX-Q5)", () => {
  it("is reported once per flush window with the number dropped", () => {
    const q = new Queue(2);
    const seen: number[] = [];
    q.onOverflow = (n) => seen.push(n);
    q.push(ev("1"));
    q.push(ev("2"));
    q.push(ev("3")); // drops 1
    expect(seen).toEqual([1]);
    q.push(ev("4")); // same window: counted, not reported
    q.push(ev("5"));
    expect(seen).toEqual([1]);
    q.drop(1); // a batch left: the window is over
    q.push(ev("6"));
    q.push(ev("7"));
    expect(seen).toEqual([1, 3]);
    expect(ids(q)).toEqual(["6", "7"]);
  });

  it("never holds more than the hard ceiling", () => {
    const q = new Queue(MAX_QUEUE_CEILING * 3);
    for (let i = 0; i < MAX_QUEUE_CEILING + 5; i++) q.push(ev(String(i)));
    expect(q.items).toHaveLength(MAX_QUEUE_CEILING);
  });
});

describe("a record backend (the IndexedDB shape: put, delete, all, clear)", () => {
  /** An in-memory stand-in for the IndexedDB backend: one record per event. */
  function stub() {
    const rows = new Map<string, StoredEvent>();
    const b: QueueBackend = {
      put: (...rs) =>
        rs.forEach((r) => {
          rows.set(r.eventId, r);
        }),
      delete: (...rs) =>
        rs.forEach((r) => {
          if (rows.get(r.eventId)?.tabId === r.tabId) rows.delete(r.eventId);
        }),
      all: async () => [...rows.values()],
      clear: () => rows.clear(),
      touch: (tabId, at) => {
        for (const [k, r] of rows) if (r.tabId === tabId) rows.set(k, { ...r, at });
      },
    };
    return { rows, b };
  }

  it("mirrors push and drop, one record per event", () => {
    const { rows, b } = stub();
    const q = new Queue(10, "bvr_q", { backend: b });
    q.persist = true;
    q.push(ev("a"));
    q.push(ev("b"));
    expect([...rows.keys()]).toEqual(["a", "b"]);
    expect(rows.get("a")?.tabId).toBe(q.tabId);
    q.drop(1);
    expect([...rows.keys()]).toEqual(["b"]);
    q.purge();
    expect(rows.size).toBe(0);
  });

  it("adopts the records of a tab whose lock is free", async () => {
    installLocks();
    const { rows, b } = stub();
    const dead = new Queue(10, "bvr_q", { backend: b });
    dead.persist = true;
    await dead.load();
    dead.push(ev("d1"));
    await die(dead);
    const c = new Queue(10, "bvr_q", { backend: b });
    c.persist = true;
    await c.load();
    expect(ids(c)).toEqual(["d1"]);
    expect(rows.get("d1")?.tabId).toBe(c.tabId); // now this tab's record
  });

  it("is attached later and mirrors what the memory queue already holds", () => {
    const { rows, b } = stub();
    const q = new Queue(10);
    q.persist = true;
    q.push(ev("early"));
    q.use(b);
    expect([...rows.keys()]).toEqual(["early"]);
  });
});
