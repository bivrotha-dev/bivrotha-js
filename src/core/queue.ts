import type { Tabs } from "./queue-tabs";
import type { WireEvent } from "./types";
import { uuidv7 } from "./uuid";

// the key-value backend is a lazy chunk; tests and adapters import it from here
export { kvBackend } from "./queue-kv";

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

export interface QueueOptions {
  backend?: QueueBackend;
  /** Look for dead tabs' leftovers every 60 s while visible. Default true; a worker has no such timer. */
  watch?: boolean;
  /** Told when a write to the storage failed. */
  onError?: (e: unknown) => void;
}

/**
 * In-memory queue of this tab, mirrored to a backend only while `persist` is true (consent granted).
 * The mirror is per tab: no tab writes another tab's records. The tab-liveness lock and the
 * adoption of dead tabs' records are the lazy chunk `./queue-tabs` (loaded by `load()`); a purge is
 * announced to the other tabs on a BroadcastChannel.
 */
export class Queue {
  items: WireEvent[] = [];
  persist = false;
  readonly tabId = uuidv7();
  /** Called with the number of events dropped for lack of room, once per flush window. */
  onOverflow: (lost: number) => void = () => {};
  backend: QueueBackend | undefined;
  max: number;
  ns: string;
  watch: boolean;
  onError: (e: unknown) => void;
  released = false;
  private lost = 0;
  private reported = false;
  private chan: BroadcastChannel | undefined;
  private tabs: Promise<Tabs> | undefined;
  private open: Tabs | undefined;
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

  rec(e: WireEvent): StoredEvent {
    this.at = Date.now();
    return { eventId: e.eventId, tabId: this.tabId, at: this.at, event: e };
  }
  private ref = (e: WireEvent) => ({ eventId: e.eventId, tabId: this.tabId });

  /** Mirrors what is held, joins the tab-liveness lock and adopts dead tabs' leftovers. */
  async load(): Promise<void> {
    const b = this.backend;
    if (!b || this.released) return;
    if (this.items.length) b.put(...this.items.map((e) => this.rec(e)));
    this.tabs ??= import("./queue-tabs").then((m) => (this.open = m.openTabs(this)));
    await (await this.tabs).adoptLocked();
  }

  channel(): BroadcastChannel | undefined {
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

  overflow(n: number, gone: WireEvent[]): void {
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
    this.open?.stop();
    if (this.persist && this.items.length) this.backend?.touch?.(this.tabId, 0);
    this.chan?.close();
    this.chan = undefined;
  }
}
