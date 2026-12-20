// Storage adapters for `init({ storage })` and `createWorkerInstance({ storage })`: where the
// anonymous id, session, remote-config copy and offline queue live when localStorage is not there
// (an extension's service worker, a desktop shell that keeps the id in its own store) or not
// enough (IndexedDB). The SDK never names a global such as `chrome`: you pass the object in.
import { idbDone, idbRequest, openIdb } from "../core/idb";
import type { AsyncStore } from "../core/storage";

export { type AsyncStore, cookieStore, type Store } from "../core/storage";

/** Name of the database `indexedDbStore` and the IndexedDB queue use unless told otherwise. */
const DB = "bivrotha";
const KV = "kv";

/**
 * A key-value store in IndexedDB (database `dbName`, object store `kv`), for a page or worker that
 * wants the id and queue out of localStorage. It is the plain adapter for custom use: with
 * `storage: "indexedDB"` the SDK keeps the identity in localStorage and only the queue here.
 * @since unreleased
 */
export function indexedDbStore(dbName = DB): AsyncStore {
  let dbp: Promise<IDBDatabase> | undefined;
  const use = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>) => {
    dbp ??= openIdb(dbName, KV);
    let db = await dbp;
    let tx: IDBTransaction;
    try {
      tx = db.transaction(KV, mode);
    } catch {
      // closed for another tab's upgrade: open again once
      dbp = openIdb(dbName, KV);
      db = await dbp;
      tx = db.transaction(KV, mode);
    }
    const done = idbDone(tx);
    const out = await fn(tx.objectStore(KV));
    await done;
    return out;
  };
  return {
    get: (k) =>
      use("readonly", (s) => idbRequest(s.get(k))).then((v) => (typeof v === "string" ? v : null)),
    set: (k, v) =>
      use("readwrite", async (s) => {
        s.put(v, k);
      }),
    remove: (k) =>
      use("readwrite", async (s) => {
        s.delete(k);
      }),
    keys: (prefix) =>
      use("readonly", (s) => idbRequest(s.getAllKeys())).then((ks) =>
        ks.filter((k): k is string => typeof k === "string" && k.startsWith(prefix)),
      ),
  };
}

/**
 * The part of a WebExtensions `StorageArea` (`chrome.storage.local`, `browser.storage.local`) the adapter uses.
 * @since unreleased
 */
export interface StorageAreaLike {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

/**
 * A WebExtensions storage area as an AsyncStore. Values are stored as strings.
 * @since unreleased
 */
export function webExtensionStore(area: StorageAreaLike): AsyncStore {
  return {
    async get(k) {
      const v = (await area.get(k))?.[k];
      return v === undefined || v === null ? null : String(v);
    },
    set: (k, v) => area.set({ [k]: v }),
    remove: (k) => area.remove(k),
    async keys(prefix) {
      return Object.keys((await area.get(null)) ?? {}).filter((k) => k.startsWith(prefix));
    },
  };
}

/**
 * The `getItem`/`setItem`/`removeItem` shape (React Native's AsyncStorage, `localForage`, a hand-made store).
 * @since unreleased
 */
export interface ItemStoreLike {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
  /** When it has one, other tabs' queue keys can be adopted. */
  getAllKeys?(): Promise<readonly string[]> | readonly string[];
}

/**
 * An object with `getItem`/`setItem`/`removeItem` as an AsyncStore.
 * @since unreleased
 */
export function asyncStorageStore(obj: ItemStoreLike): AsyncStore {
  const keys = obj.getAllKeys?.bind(obj);
  return {
    get: async (k) => (await obj.getItem(k)) ?? null,
    set: async (k, v) => void (await obj.setItem(k, v)),
    remove: async (k) => void (await obj.removeItem(k)),
    ...(keys
      ? { keys: async (prefix: string) => (await keys()).filter((k) => k.startsWith(prefix)) }
      : {}),
  };
}
