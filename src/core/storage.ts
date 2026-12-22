import type { StorageKind } from "./types";

/**
 * Key/value store for the anonymous id and session.
 * The built-in stores swallow storage errors
 * (blocked, quota); a custom store may throw or reject: the SDK reports it as `onError` kind `storage`.
 * `keys` is optional: it lets the offline queue find the keys of other tabs (adoption); a store
 * without it never adopts.
 *
 * @since unreleased
 */
export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  /** The keys that start with `prefix`. */
  keys?(prefix: string): string[];
}

/**
 * The same shape with promises: `chrome.storage.local`, IndexedDB, an app's own store.
 * @since unreleased
 */
export interface AsyncStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** The keys that start with `prefix`. */
  keys?(prefix: string): Promise<string[]>;
}

const thenable = (v: unknown): v is PromiseLike<unknown> =>
  typeof (v as PromiseLike<unknown> | null)?.then === "function";

/**
 * A write-through memory cache over a store.
 * `ready` reads `keys` once (a sync store is hydrated
 * before this returns), `get` answers from memory, `set` and `remove` update memory and call the
 * backing store; a throw or rejection goes to `onError`. A key written before its read came back
 * is not overwritten by the read.
 *
 * @since unreleased
 */
export function cached(
  backing: Store | AsyncStore,
  keys: string[],
  onError: (e: unknown) => void = () => {},
): {
  store: Store;
  ready: Promise<void> /** true when every key was read synchronously */;
  sync: boolean;
} {
  const mem = new Map<string, string | null>();
  const touched = new Set<string>();
  const fail = (e: unknown) => onError(e);
  const guard = (fn: () => unknown) => {
    try {
      const r = fn();
      if (thenable(r)) Promise.resolve(r).catch(fail);
    } catch (e) {
      fail(e);
    }
  };
  const reads: Promise<void>[] = [];
  for (const k of keys) {
    try {
      const v = backing.get(k);
      if (thenable(v))
        reads.push(
          Promise.resolve(v).then((x) => {
            if (!touched.has(k)) mem.set(k, x ?? null);
          }, fail),
        );
      else mem.set(k, (v as string | null) ?? null);
    } catch (e) {
      fail(e);
    }
  }
  return {
    sync: reads.length === 0,
    ready: reads.length ? Promise.all(reads).then(() => {}) : Promise.resolve(),
    store: {
      get: (k) => mem.get(k) ?? null,
      set(k, v) {
        mem.set(k, v);
        touched.add(k);
        guard(() => backing.set(k, v));
      },
      remove(k) {
        mem.set(k, null);
        touched.add(k);
        guard(() => backing.remove(k));
      },
    },
  };
}

const memory = (): Store => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
    keys: (p) => [...m.keys()].filter((k) => k.startsWith(p)),
  };
};

const local = (): Store => ({
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // blocked or full: the value lives for this page only
    }
  },
  remove: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      // nothing stored
    }
  },
  keys: (p) => {
    try {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(p)) out.push(k);
      }
      return out;
    } catch {
      return [];
    }
  },
});

/** The browser's localStorage as a Store (the queue's default home). */
export const localStore = local;

/**
 * A first-party cookie as a Store. `raw`: commas stay readable (`analytics,personalization`), not
 * `%2C`; decoding is the same.
 * @since unreleased
 */
export function cookieStore(domain?: string, days = 365, raw = false): Store {
  const enc = (v: string) =>
    raw ? encodeURIComponent(v).replace(/%2C/gi, ",") : encodeURIComponent(v);
  const attrs = (maxAge: number) =>
    `; Path=/; Max-Age=${maxAge}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}${
      domain ? `; Domain=${domain}` : ""
    }`;
  return {
    get: (k) => {
      for (const c of document.cookie.split("; ")) {
        const i = c.indexOf("=");
        if (c.slice(0, i) === k) return decodeURIComponent(c.slice(i + 1));
      }
      return null;
    },
    set: (k, v) => {
      // biome-ignore lint/suspicious/noDocumentCookie: the SDK needs a synchronous cookie; cookieStore is async
      document.cookie = `${k}=${enc(v)}${attrs(Math.round(days * 86400))}`;
    },
    remove: (k) => {
      // Expires beside Max-Age=0: some DOMs (happy-dom) keep an empty cookie for Max-Age=0 alone
      // biome-ignore lint/suspicious/noDocumentCookie: the SDK needs a synchronous cookie; cookieStore is async
      document.cookie = `${k}=${attrs(0)}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    },
  };
}

/** Identity store for the chosen kind. Only written once analytics consent is granted (enforced by the client). */
export function makeStore(kind: StorageKind, domain?: string, days?: number): Store {
  if (kind === "cookie") return cookieStore(domain, days);
  // indexedDB: the identity stays in localStorage, only the offline queue goes to IndexedDB
  if (kind === "localStorage" || kind === "indexedDB") return local();
  return memory();
}

/** Whether the offline queue may be mirrored to storage for this kind. */
export const persistsQueue = (kind: StorageKind) =>
  kind === "cookie" || kind === "localStorage" || kind === "indexedDB";
