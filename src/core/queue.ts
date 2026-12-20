import type { AsyncStore, Store } from "./storage";
import type { WireEvent } from "./types";
import { uuidv7 } from "./uuid";

/** One persisted event and the tab that owns it. `tabId` "" is the shared key of SDK 0.4 and older. */
export interface StoredEvent {
  eventId: string;
  tabId: string;
  /** When the owning tab last wrote (ms); a tab without Web Locks is dead when this is old. */
  at: number;
  event: WireEvent;
}

/**
 * Where the offline queue is mirrored. Writes are write-behind: the hot path never waits for them.
 * `put` replaces a record with the same eventId.
 */
export interface QueueBackend {
  put(...records: StoredEvent[]): void;
  /** Removes a record only while it still belongs to the given tab (adoption re-puts it under the adopter). */
  delete(...records: Pick<StoredEvent, "eventId" | "tabId">[]): void;
  /** Every record of every tab, the legacy shared key included. */
  all(): Promise<StoredEvent[]>;
  /** Removes every record of every tab. */
  clear(): void;
  /** Sets the `at` of this tab's records (liveness without Web Locks). */
  touch?(tabId: string, at: number): void;
}

/** Hard ceiling of `maxQueue`, whatever the storage. */
export const MAX_QUEUE_CEILING = 20_000;
/** Without Web Locks a tab whose records are older than this is taken for dead. */
const STALE_MS = 5 * 60_000;
/** How often a visible tab looks for dead tabs' leftovers (and refreshes its own `at`). */
const ADOPT_EVERY_MS = 60_000;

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

export interface QueueOptions {
  backend?: QueueBackend;
  /** Look for dead tabs' leftovers every 60 s while visible. Default true; a worker has no such timer. */
  watch?: boolean;
  /** Told when a write to the storage failed. */
  onError?: (e: unknown) => void;
}

type Locks = {
  request(
    name: string,
    opts: { ifAvailable: boolean },
    cb: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown>;
  // biome-ignore lint/suspicious/noExplicitAny: the two overloads of navigator.locks.request
  request(name: string, cb: () => Promise<any>): Promise<unknown>;
};
const locksApi = (): Locks | undefined =>
  (globalThis as { navigator?: { locks?: Locks } }).navigator?.locks;

/**
 * In-memory queue of this tab, mirrored to a backend only while `persist` is true (consent granted).
 * The mirror is per tab: no tab writes another tab's records. A tab holds a Web Lock for its
 * lifetime; the next tab that starts (or a visible one, every minute) adopts the records of tabs
 * whose lock is free, and a purge is announced to the other tabs on a BroadcastChannel.
 */
export class Queue {
  items: WireEvent[] = [];
  persist = false;
  readonly tabId = uuidv7();
  /** Called with the number of events dropped for lack of room, once per flush window. */
  onOverflow: (lost: number) => void = () => {};
  private backend: QueueBackend | undefined;
  private max: number;
  private ns: string;
  private watch: boolean;
  private onError: (e: unknown) => void;
  private lost = 0;
  private reported = false;
  private unlock: (() => void) | undefined;
  private released = false;
  private chan: BroadcastChannel | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private started = false;
  private at = 0;

  constructor(
    max: number,
    private key = "bvr_q",
    o: QueueOptions = {},
  ) {
    this.max = Math.max(1, Math.min(max, MAX_QUEUE_CEILING));
    // the key is `<namespace>q`: the lock names share the namespace
    this.ns = key.endsWith("q") ? key.slice(0, -1) : key;
    this.backend = o.backend;
    this.watch = o.watch !== false;
    this.onError = o.onError ?? (() => {});
  }

  /** Attaches the backend once it is open (IndexedDB opens asynchronously) and mirrors what is held. */
  use(backend: QueueBackend): void {
    this.backend = backend;
    if (this.persist && this.items.length) backend.put(...this.items.map((e) => this.rec(e)));
  }

  private rec(e: WireEvent): StoredEvent {
    this.at = Date.now();
    return { eventId: e.eventId, tabId: this.tabId, at: this.at, event: e };
  }
  private ref = (e: WireEvent) => ({ eventId: e.eventId, tabId: this.tabId });

  /** Mirrors what is held, joins the tab-liveness lock and adopts dead tabs' leftovers. */
  async load(): Promise<void> {
    const b = this.backend;
    if (!b || this.released) return;
    if (this.items.length) b.put(...this.items.map((e) => this.rec(e)));
    this.start();
    await this.adoptLocked();
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    const locks = locksApi();
    if (locks) {
      locks
        .request(
          `${this.ns}tab.${this.tabId}`,
          () =>
            new Promise<void>((r) => {
              if (this.released) r();
              else this.unlock = r;
            }),
        )
        .catch(() => {});
    }
    this.channel();
    if (this.watch && typeof setInterval === "function") {
      this.timer = setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        if (!locks && this.items.length) this.backend?.touch?.(this.tabId, Date.now());
        void this.adoptLocked();
      }, ADOPT_EVERY_MS);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  private channel(): BroadcastChannel | undefined {
    if (this.chan || typeof BroadcastChannel === "undefined") return this.chan;
    try {
      this.chan = new BroadcastChannel(this.key);
      this.chan.onmessage = (m: MessageEvent) => {
        if ((m.data as { t?: string } | null)?.t === "purge") this.items = [];
      };
    } catch {
      // no channel: a purge reaches the stored copies only
    }
    return this.chan;
  }

  private adoptLocked(): Promise<void> {
    const run = () => this.adopt().catch((e) => this.onError(e));
    const locks = locksApi();
    if (!locks) return run();
    // one tab adopts at a time; a tab that finds the lock taken skips this round
    return locks
      .request(`${this.ns}adopt`, { ifAvailable: true }, async (lock) => {
        if (lock) await run();
      })
      .then(
        () => {},
        (e) => this.onError(e),
      );
  }

  /** Is the tab dead: its lock is free (or, without Web Locks, its records are old). */
  private async gone(tabId: string, at: number): Promise<boolean> {
    if (tabId === "") return true; // the shared key of an older SDK
    const locks = locksApi();
    if (!locks) return Date.now() - at > STALE_MS;
    return (await locks.request(
      `${this.ns}tab.${tabId}`,
      { ifAvailable: true },
      async (l) => l !== null,
    )) as boolean;
  }

  private async adopt(): Promise<void> {
    const b = this.backend;
    if (!b || !this.persist) return;
    const foreign = new Map<string, StoredEvent[]>();
    for (const r of await b.all()) {
      if (r.tabId === this.tabId) continue;
      foreign.set(r.tabId, [...(foreign.get(r.tabId) ?? []), r]);
    }
    const taken: StoredEvent[] = [];
    for (const [id, list] of foreign)
      if (await this.gone(id, Math.max(...list.map((r) => r.at)))) taken.push(...list);
    if (taken.length === 0 || this.released) return;
    const have = new Set(this.items.map((e) => e.eventId));
    const at = (r: StoredEvent) => Date.parse(r.event.occurredAt) || 0;
    const fresh: WireEvent[] = [];
    for (const r of [...taken].sort((x, y) => at(x) - at(y))) {
      if (have.has(r.eventId)) continue;
      have.add(r.eventId);
      fresh.push(r.event);
    }
    const merged = [...fresh, ...this.items];
    const over = merged.length - this.max;
    this.items = over > 0 ? merged.slice(over) : merged;
    if (over > 0) this.overflow(over, merged.slice(0, over));
    // first into this tab's own records, then out of the dead tab's: a crash between duplicates
    const mine = new Set(fresh);
    b.put(...this.items.filter((e) => mine.has(e)).map((e) => this.rec(e)));
    b.delete(...taken);
  }

  private overflow(n: number, gone: WireEvent[]): void {
    if (this.persist) this.backend?.delete(...gone.map(this.ref));
    this.lost += n;
    if (this.reported) return;
    this.reported = true;
    const c = this.lost;
    this.lost = 0;
    this.onOverflow(c);
  }

  push(e: WireEvent): void {
    this.items.push(e);
    if (this.persist) this.backend?.put(this.rec(e));
    if (this.items.length > this.max) {
      const n = this.items.length - this.max;
      this.overflow(n, this.items.splice(0, n));
    }
  }

  take(n: number): WireEvent[] {
    return this.items.slice(0, n);
  }

  drop(n: number): void {
    const gone = this.items.splice(0, n);
    this.reported = false; // a batch left: the next overflow is reported again
    if (this.persist && gone.length) this.backend?.delete(...gone.map(this.ref));
  }

  /** Removes events that happened before `oldest` (epoch ms); returns how many. */
  expire(oldest: number): number {
    const gone = this.items.filter((e) => Date.parse(e.occurredAt) < oldest);
    if (gone.length === 0) return 0;
    this.items = this.items.filter((e) => !gone.includes(e));
    if (this.persist) this.backend?.delete(...gone.map(this.ref));
    return gone.length;
  }

  /**
   * Discards held events. With `denied` (wire purpose names, CS-35) only the events whose purposes
   * are all denied now go and the rest stay queued; without it everything is dropped, the stored
   * copies of every tab are removed and the other tabs are told to empty their memory.
   */
  purge(denied?: ReadonlySet<string>): void {
    if (denied) {
      const gone = this.items.filter(
        (e) => e.purposes.length !== 0 && e.purposes.every((p) => denied.has(p)),
      );
      if (gone.length === 0) return;
      this.items = this.items.filter((e) => !gone.includes(e));
      if (this.persist) this.backend?.delete(...gone.map(this.ref));
      return;
    }
    this.items = [];
    // announce even while the backend (IndexedDB) is still opening: other tabs hold events too
    this.backend?.clear();
    this.channel()?.postMessage({ t: "purge" });
  }

  /** Leaves the lock and the channel; what is still held is left for the next tab to adopt. */
  release(): void {
    if (this.released) return;
    this.released = true;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.persist && this.items.length) this.backend?.touch?.(this.tabId, 0);
    this.unlock?.();
    this.chan?.close();
    this.chan = undefined;
  }
}
