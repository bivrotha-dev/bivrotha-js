# Testing and switching the SDK off

Three tools, from quietest to most realistic:

| You want                                                                                    | Use                     |
| ------------------------------------------------------------------------------------------- | ----------------------- |
| a component to render with no SDK activity (Storybook, previews, SSR snapshots)             | `disabled: true`        |
| a unit test that checks what your code tracks, with no network                              | `@bivrotha/sdk/testing` |
| a real browser test (Playwright, Cypress) against the real edge, without polluting profiles | `test: true`            |

## Unit tests: `createTestInstance`

```ts
import { createTestInstance } from "@bivrotha/sdk/testing";

it("tracks signup", async () => {
  const t = createTestInstance();
  t.instance.track("signup", { plan: "pro" });
  await t.expectTracked("signup", { plan: "pro" });
  await t.expectNotTracked("refund");
  t.instance.destroy();
});
```

`createTestInstance(options?)` returns `{ instance, edge, tracked, expectTracked, expectNotTracked }`:

- `instance` is a normal instance with consent granted for every purpose (pass `consent` to change
  that), `remoteConfig: false`, `storage: "memory"`, `flushIntervalMs: 0` and its `fetch` pointed at
  the in-memory edge. Nothing leaves the process. Any other option you pass wins, except `fetch`.
- `tracked(name, attrs?)` flushes (`wait: "delivered"`), then returns the events with that name whose
  attributes include `attrs`.
- `expectTracked(name, attrs?)` throws `expected "signup" with {...} to be tracked; sent: a, b` unless
  there is one, and returns it. `expectNotTracked(name)` throws if there is one. The names and
  messages are those of `@bivrotha/node/testing`, so a server test and a browser test read the same.

It needs a DOM: use the `jsdom` or `happy-dom` environment of your runner (the SDK is inert without a
`window`, and `createTestInstance` says so). Call `instance.destroy()` at the end of a test; two live
instances may not share a name, and each test instance gets its own.

### The in-memory edge

`memoryEdge()` is the fetch double behind it, usable alone as `init({ fetch: edge.fetch })`:

| Member                                             | Does                                                                                                                                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `events`                                           | every event received, in order, with the batch's shared `defaults` merged back in                                                                                                    |
| `requests`                                         | every request: `method`, `path` with query, parsed `body`, `headers` (lower-cased)                                                                                                   |
| `flags`, `profiles`, `recommendations`, `messages` | what the read routes answer (`GET /v1/flags`, `GET /v1/profiles/{subject}/features`, `POST /v1/recommend`, `GET /v1/profiles/{subject}/messages`)                                    |
| `failNext(status, n = 1)`                          | the next `n` requests fail with `status` (retry and `onError` paths)                                                                                                                 |
| `reset()`                                          | forgets events, requests and queued failures                                                                                                                                         |
| `fetch`                                            | answers `POST /v1/batch` with the real `202` receipts body (every counter, one receipt per event, `test` status when the request carries `test=1`) and keeps the caller's request id |

```ts
const t = createTestInstance();
t.edge.flags = [
  /* a flag document */
];
t.edge.failNext(503);
t.instance.track("x");
const r = await t.instance.flush({ wait: "delivered" });
```

## Storybook and previews: `disabled`

```tsx
<BivrothaProvider options={{ propertyKey: "bvp_x", disabled: true }}>
  <Checkout />
</BivrothaProvider>;
```

With `disabled: true` the SDK reads no storage and writes none, makes no request, starts no plugin,
autocapture, polling, overlay or slot, and registers no listener. `track`, `identify` and the rest do
nothing; `flag(key, { fallback: "b" })` resolves `"b"`, `features()` `{}`, `recommend()` no items,
`consent()` every purpose `"unknown"`, and `flush()` resolves with `reason: "disabled"`. The Vue plugin
and the React provider pass `disabled` through like any option. A common switch:
`disabled: import.meta.env.STORYBOOK === "true"`.

## Browser automation: `test: true`

`init({ propertyKey, test: true })` makes `/v1/batch` and `/v1/pixel` carry `test=1` (the page-hide
beacon and the revoke notice too) and stamps `"test": true` on each event. The edge validates and
answers as usual, with receipt status `test`, and keeps the events out of profiles, audiences,
destinations and billing. Reads return real data. Drive it from an environment flag:

```ts
init({ propertyKey, test: process.env.E2E === "1" });
```

See the test events afterwards with `GET /v1/events?test=1` (property secret) or the live debugger;
`GET /v1/events/{eventId}` reports the event as a test event.

## Related

- `flush({ wait: "delivered" })` returns the receipt of every event: [Before a redirect](reference.md#before-a-redirect).
- `diagnostics()` for what the SDK is doing right now: [Diagnostics](reference.md#diagnostics).
