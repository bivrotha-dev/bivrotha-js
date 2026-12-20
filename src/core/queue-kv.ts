// The key-value backend of the offline queue. A lazy chunk: it is loaded once the queue is to be
// mirrored to storage (consent granted), so the core chunk holds only the in-memory queue.
import type { QueueBackend, StoredEvent } from "./queue";
import type { AsyncStore, Store } from "./storage";
import type { WireEvent } from "./types";

const thenable = (v: unknown): v is PromiseLike<unknown> =>
  typeof (v as PromiseLike<unknown> | null)?.then === "function";
/** Runs `f` on the value now when it is a plain one, after it when it is a promise. */
const when = <T, R>(v: T | PromiseLike<T>, f: (x: T) => R | PromiseLike<R>): R | PromiseLike<R> =>
  thenable(v) ? (v as PromiseLike<T>).then(f) : f(v as T);

interface Tab {
  at: number;
  items: Map<string, WireEvent>;
}

/**
 * The key-value backend: each tab owns one key `<key>.<tabId>` holding `{ at, items }`, so no tab
 * ever writes another tab's key (adoption removes a dead tab's key as a whole). Works over any
 * Store or AsyncStore; `keys()` on the store is what lets it see other tabs' keys.
 */
export function kvBackend(
  key: string,
  store: Store | AsyncStore,
  report: (e: unknown) => void = () => {},
): QueueBackend & { settled(): Promise<void> } {
  const tabs = new Map<string, Tab>();
  const nameOf = (tabId: string) => (tabId ? `${key}.${tabId}` : key);
  let tail: Promise<void> | undefined;
  /** Runs writes in order; a sync store stays synchronous until one write returns a promise. */
  const write = (fn: () => unknown) => {
    const run = (): Promise<void> | undefined => {
      try {
        const r = fn();
        return thenable(r) ? Promise.resolve(r).then(() => {}, report) : undefined;
      } catch (e) {
        report(e);
        return undefined;
      }
    };
    if (!tail) {
      const p = run();
      if (!p) return;
      tail = p;
    } else tail = tail.then(run);
    const mine = tail;
    void mine.then(() => {
      if (tail === mine) tail = undefined;
    });
  };
  const tab = (id: string): Tab => {
    let t = tabs.get(id);
    if (!t) {
      t = { at: 0, items: new Map() };
      tabs.set(id, t);
    }
    return t;
  };
  const flush = (id: string) => {
    const t = tab(id);
    if (t.items.size === 0) {
      tabs.delete(id);
      write(() => store.remove(nameOf(id)));
    } else {
      const body = JSON.stringify({ at: t.at, items: [...t.items.values()] });
      write(() => store.set(nameOf(id), body));
    }
  };
  const parse = (id: string, raw: string | null): StoredEvent[] => {
    if (!raw) return [];
    try {
      const v = JSON.parse(raw) as WireEvent[] | { at?: number; items?: WireEvent[] };
      const list = Array.isArray(v) ? v : (v.items ?? []);
      const at = Array.isArray(v) ? 0 : (v.at ?? 0);
      return list
        .filter((e) => e && typeof e.eventId === "string")
        .map((event) => ({ eventId: event.eventId, tabId: id, at, event }));
    } catch {
      return []; // corrupt: nothing to adopt
    }
  };
  return {
    put(...rs) {
      const ids = new Set<string>();
      for (const r of rs) {
        const t = tab(r.tabId);
        t.at = r.at;
        t.items.set(r.eventId, r.event);
        ids.add(r.tabId);
      }
      for (const id of ids) flush(id);
    },
    delete(...rs) {
      const ids = new Set<string>();
      const foreign = new Set<string>();
      for (const r of rs) {
        // another tab's records (adoption) are read from the store first, then rewritten
        if (!tabs.has(r.tabId)) {
          const id = r.tabId;
          if (foreign.has(id)) continue;
          foreign.add(id);
          write(() =>
            when(store.get(nameOf(id)), (raw) => {
              const gone = new Set(rs.filter((x) => x.tabId === id).map((x) => x.eventId));
              const rest = parse(id, raw).filter((x) => !gone.has(x.eventId));
              if (rest.length === 0) return store.remove(nameOf(id));
              const at = rest[0]?.at ?? 0;
              return store.set(nameOf(id), JSON.stringify({ at, items: rest.map((x) => x.event) }));
            }),
          );
          continue;
        }
        tab(r.tabId).items.delete(r.eventId);
        ids.add(r.tabId);
      }
      for (const id of ids) flush(id);
    },
    async all() {
      const names = store.keys ? await store.keys(`${key}.`) : [];
      const out = parse("", await store.get(key));
      for (const n of names) {
        const id = n.slice(key.length + 1);
        if (id) out.push(...parse(id, await store.get(n)));
      }
      return out;
    },
    clear() {
      // this tab's own key goes even when the store cannot list keys
      const own = [...tabs.keys()].map(nameOf);
      tabs.clear();
      write(() =>
        when(store.keys ? store.keys(`${key}.`) : [], (names) => {
          const all = [...new Set([...own, ...names])];
          const rs = [store.remove(key), ...all.map((n) => store.remove(n))];
          return rs.some(thenable) ? Promise.all(rs) : undefined;
        }),
      );
    },
    touch(tabId, at) {
      const t = tabs.get(tabId);
      if (!t) return;
      t.at = at;
      flush(tabId);
    },
    settled: () => tail ?? Promise.resolve(),
  };
}
