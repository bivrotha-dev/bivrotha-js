// A tiny IndexedDB opener shared by the IndexedDB queue and `indexedDbStore`. Each object store is
// created on demand: the database is opened at its current version and, when the store is missing,
// reopened one version higher so the upgrade can create it.

/** Opens `dbName` with object store `store` (keyed by `keyPath`, or out-of-line when omitted). */
export function openIdb(dbName: string, store: string, keyPath?: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("indexedDB is not available"));
    const done = (db: IDBDatabase) => {
      // another tab upgrades the database: let it, and open again on the next use
      db.onversionchange = () => db.close();
      resolve(db);
    };
    const first = indexedDB.open(dbName);
    first.onerror = () => reject(first.error);
    first.onsuccess = () => {
      const db = first.result;
      if (db.objectStoreNames.contains(store)) return done(db);
      const version = db.version + 1;
      db.close();
      const up = indexedDB.open(dbName, version);
      up.onupgradeneeded = () => {
        if (!up.result.objectStoreNames.contains(store))
          up.result.createObjectStore(store, keyPath ? { keyPath } : undefined);
      };
      up.onerror = () => reject(up.error);
      // `blocked` fires while another tab still has the database open; it closes on versionchange
      // and the upgrade then goes on, so it is waited out
      up.onsuccess = () => done(up.result);
    };
  });
}

/** Resolves when the request answers. */
export const idbRequest = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** Resolves when the transaction has committed. */
export const idbDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
