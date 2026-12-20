// The IndexedDB queue backend (`storage: "indexedDB"`): database `bivrotha`, object store `<ns>q`,
// one record per event `{ eventId, tabId, at, event }`. A separate module so a page that keeps its
// queue in localStorage never loads it. Writes are write-behind: the queue's hot path stays
// synchronous and a failed write goes to `report`.
import { idbDone, idbRequest, openIdb } from "./idb";
import type { QueueBackend, StoredEvent } from "./queue";

export const IDB_NAME = "bivrotha";

/** Opens the backend; rejects when IndexedDB is unavailable (the client then keeps the localStorage mirror). */
export async function idbBackend(
  key: string,
  report: (e: unknown) => void = () => {},
  dbName = IDB_NAME,
): Promise<QueueBackend> {
  let dbp: Promise<IDBDatabase> | undefined;
  const open = () => {
    dbp ??= openIdb(dbName, key, "eventId");
    return dbp;
  };
  await open();
  // every operation runs after the previous one, so a put is never overtaken by its delete
  let tail: Promise<unknown> = Promise.resolve();
  const run = <T>(
    mode: IDBTransactionMode,
    fn: (s: IDBObjectStore) => Promise<T> | T,
  ): Promise<T> => {
    const p = tail.then(async () => {
      let db = await open();
      let tx: IDBTransaction;
      try {
        tx = db.transaction(key, mode);
      } catch {
        // the database was closed for another tab's upgrade: open it again once
        dbp = undefined;
        db = await open();
        tx = db.transaction(key, mode);
      }
      const done = idbDone(tx);
      const out = await fn(tx.objectStore(key));
      await done;
      return out;
    });
    tail = p.catch(() => {});
    return p;
  };
  const bg = (p: Promise<unknown>) => void p.catch(report);
  return {
    put(...rs) {
      bg(
        run("readwrite", (s) => {
          for (const r of rs) s.put(r);
        }),
      );
    },
    delete(...rs) {
      bg(
        run("readwrite", async (s) => {
          for (const r of rs) {
            // adoption re-puts a record under the adopter: only the old owner's record is deleted
            const cur = await idbRequest(s.get(r.eventId) as IDBRequest<StoredEvent | undefined>);
            if (cur && cur.tabId === r.tabId) s.delete(r.eventId);
          }
        }),
      );
    },
    all: () => run("readonly", (s) => idbRequest(s.getAll() as IDBRequest<StoredEvent[]>)),
    clear() {
      bg(run("readwrite", (s) => void s.clear()));
    },
    touch(tabId, at) {
      bg(
        run("readwrite", async (s) => {
          const all = await idbRequest(s.getAll() as IDBRequest<StoredEvent[]>);
          for (const r of all) if (r.tabId === tabId) s.put({ ...r, at });
        }),
      );
    },
  };
}
