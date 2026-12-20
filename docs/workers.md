# Workers: `@bivrotha/sdk/worker`

The page SDK without a page. `createWorkerInstance` runs in any runtime that has `fetch` and no
`window`: a dedicated or shared web worker, a service worker, an extension's background worker.

The root entry `@bivrotha/sdk` stays the no-op build under the `worker`, `workerd` and `deno` export
conditions, so a server that shares code with a page never starts a client by accident. In a worker
you import this entry explicitly.

```ts
import { createWorkerInstance, staticGate } from "@bivrotha/sdk/worker";
import { indexedDbStore } from "@bivrotha/sdk/storage";

const consent = staticGate(); // nothing is stored or sent until the page says so
export const bv = createWorkerInstance({
  propertyKey: "bvp_...",
  consent,
  storage: indexedDbStore(), // required: a Store or AsyncStore
});

self.addEventListener("message", (e) => {
  if (e.data?.type === "consent")
    consent.set({ analytics: e.data.analytics ? "granted" : "denied" });
  if (e.data?.type === "track") bv.track(e.data.name, e.data.attrs);
});
```

## What it is

|                      |                                                                                                                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same as the page SDK | events, consent gating, remote config (kill switch, rules, redaction), the offline queue and its rules ([the queue](reference.md#the-queue-storage-tabs-and-delivery-guarantees)), `identify`, `group`, `alias`, `trait`, flags, features, recommendations, lookalikes, preferences, messages |
| Not included         | auto-capture, slots, the debug overlay, plugins that touch the DOM, `sendBeacon` and the pixel transport, a CMP read from a window global                                                                                                                                                     |
| `consent`            | must be a gate. `staticGate(state)` holds the answers and has `set(next)`, which tells the SDK: mirror the page's choice into it                                                                                                                                                              |
| `storage`            | required, a `Store` or `AsyncStore` ([custom storage](reference.md#custom-storage)); a worker has no `localStorage` and is stopped often                                                                                                                                                      |
| `context`            | no page URL or referrer: pass what you want sent with `context: () => ({ locale, app })` (default `locale` from `navigator.language`, `timezone`, and `surface: "worker"`)                                                                                                                    |
| Provenance           | `provenance.sdk` is `bivrotha-js`, with the SDK version, like the page SDK                                                                                                                                                                                                                    |

The surface is `track`, `identify`, `alias`, `group`, `trait`, `getAnonymousId`, `setAnonymousId`,
`reset`, `ready`, `consent`, `config`, `flag`, `flagValue`, `flags`, `features`, `recommend`,
`lookalike`, `lookalikeScore`, `profileDocument`, `preferences`, `messages`, `flush` and `destroy`.
`createWorkerClient`, the smaller entry that predates it (`ALARM_NAME`, `onAlarm`), is still exported.

## Flushing in a worker that may be stopped

A worker can be stopped at any moment, so nothing relies on a timer:

- With consent granted and the store read (`await bv.ready()`), every event is written to the store
  before `track` returns. A worker that is stopped loses nothing: the next one starts a new instance,
  finds the stopped one's queue (its Web Lock is released when the worker dies) and sends it.
- `flush()` sends batch after batch in order until the queue is empty or a send fails, then returns
  the usual `FlushResult` (`receipts`, `sent`, `pending`) and leaves no timer behind. Call it from an
  alarm, a push or sync handler, or `event.waitUntil(bv.flush())`.
- The remote config is read at the first flush and again at a flush when the copy is more than 60 s old
  (there is no 60 s timer).
- `track` still schedules a best-effort send while the worker is alive.

```ts
// service worker
self.addEventListener("periodicsync", (e) => e.waitUntil(bv.ready().then(() => bv.flush())));
```

## A web worker next to a page

A dedicated worker is one more context of the same origin: with the same `storage` it keeps its own
queue key like a tab does, and the page and the worker never overwrite each other. Give the worker its
own `name` when it must not share the page's identity keys.

## Extensions

Manifest v3 recipe with `chrome.storage.local`, the alarm and the allowed origin:
[browser extensions](https://bivrotha.com/docs/integrations/browser-extensions#service-worker-build).

## Size

The worker entry is one file with no lazy chunks (the features, flags and preferences modules are
bundled), and is held to 16 KB gzip by `.size-limit.json`.
