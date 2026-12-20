// Tab liveness and adoption for the offline queue: a tab holds a Web Lock for its lifetime; the next
// tab that starts (or a visible one, every minute) adopts the records of tabs whose lock is free.
// A lazy chunk: it is loaded with the first mirror of the queue to storage (`Queue.load`).
import type { Queue, StoredEvent } from "./queue";
import type { WireEvent } from "./types";

/** Without Web Locks a tab whose records are older than this is taken for dead. */
const STALE_MS = 5 * 60_000;
/** How often a visible tab looks for dead tabs' leftovers (and refreshes its own `at`). */
const ADOPT_EVERY_MS = 60_000;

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

export interface Tabs {
  /** Adopts what dead tabs left (one tab at a time). */
  adoptLocked(): Promise<void>;
  /** Leaves the lock and the timer. */
  stop(): void;
}

/** Joins the tab-liveness lock, opens the purge channel and starts the adoption timer. */
export function openTabs(q: Queue): Tabs {
  let unlock: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const locks = locksApi();
  // released while this chunk was loading: no lock, no timer, nothing to adopt
  if (q.released) return { adoptLocked: async () => {}, stop() {} };
  if (locks) {
    locks
      .request(
        `${q.ns}tab.${q.tabId}`,
        () =>
          new Promise<void>((r) => {
            if (q.released) r();
            else unlock = r;
          }),
      )
      .catch(() => {});
  }
  q.channel();

  /** Is the tab dead: its lock is free (or, without Web Locks, its records are old). */
  const gone = async (tabId: string, at: number): Promise<boolean> => {
    if (tabId === "") return true; // the shared key of an older SDK
    if (!locks) return Date.now() - at > STALE_MS;
    return (await locks.request(
      `${q.ns}tab.${tabId}`,
      { ifAvailable: true },
      async (l) => l !== null,
    )) as boolean;
  };

  const adopt = async (): Promise<void> => {
    const b = q.backend;
    if (!b || !q.persist) return;
    const foreign = new Map<string, StoredEvent[]>();
    for (const r of await b.all()) {
      if (r.tabId === q.tabId) continue;
      foreign.set(r.tabId, [...(foreign.get(r.tabId) ?? []), r]);
    }
    const taken: StoredEvent[] = [];
    for (const [id, list] of foreign)
      if (await gone(id, Math.max(...list.map((r) => r.at)))) taken.push(...list);
    if (taken.length === 0 || q.released) return;
    const have = new Set(q.items.map((e) => e.eventId));
    const at = (r: StoredEvent) => Date.parse(r.event.occurredAt) || 0;
    const fresh: WireEvent[] = [];
    for (const r of [...taken].sort((x, y) => at(x) - at(y))) {
      if (have.has(r.eventId)) continue;
      have.add(r.eventId);
      fresh.push(r.event);
    }
    const merged = [...fresh, ...q.items];
    const over = merged.length - q.max;
    q.items = over > 0 ? merged.slice(over) : merged;
    if (over > 0) q.overflow(over, merged.slice(0, over));
    // first into this tab's own records, then out of the dead tab's: a crash between duplicates
    const mine = new Set(fresh);
    b.put(...q.items.filter((e) => mine.has(e)).map((e) => q.rec(e)));
    b.delete(...taken);
  };

  const adoptLocked = (): Promise<void> => {
    const run = () => adopt().catch((e) => q.onError(e));
    if (!locks) return run();
    // one tab adopts at a time; a tab that finds the lock taken skips this round
    return locks
      .request(`${q.ns}adopt`, { ifAvailable: true }, async (lock) => {
        if (lock) await run();
      })
      .then(
        () => {},
        (e) => q.onError(e),
      );
  };

  if (q.watch && typeof setInterval === "function") {
    timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (!locks && q.items.length) q.backend?.touch?.(q.tabId, Date.now());
      void adoptLocked();
    }, ADOPT_EVERY_MS);
    (timer as { unref?: () => void }).unref?.();
  }
  return {
    adoptLocked,
    stop() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      unlock?.();
    },
  };
}
