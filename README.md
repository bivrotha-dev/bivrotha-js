# @bivrotha/sdk

Browser SDK for Bivrotha: consent-gated event collection, profile features, recommendations and feature flags. 6 KB core, 10 KB full (gzip); features and flags load lazily.

```
npm install @bivrotha/sdk
```

Or without a build step: `import { init, track } from "https://cdn.jsdelivr.net/npm/@bivrotha/sdk@0.1/dist/full.js"`.

## Quick start

```js
import { init, track, identify, features, recommend, flag } from "@bivrotha/sdk";

init({ propertyKey: "bvp_...", consent: "cookiemon", autocapture: true });

track("product_view", { item_id: "sku_1", category: "shoes" });
identify({ accountId: "u_123" });                                  // after sign-in

const f = await features(["affinity:*", "intent"]);               // {} without personalisation consent
const items = await recommend({ candidateIds: ["sku_1", "sku_2"], limit: 6 }); // [] without consent
const variant = await flag("checkout_copy");                       // default variant without consent
```

The page's origin must be a verified domain of the property. Use the public `bvp_` key only; never a `bvk_` secret.

## Consent

Nothing touches storage or the network until the `analytics` purpose is `granted`. Before that, events wait in memory; on `denied` they are discarded. Global Privacy Control counts as denied.

- `consent: "cookiemon"` reads the Cookie Munch (CookieMon) global and follows its changes.
- Any other consent tool: pass a gate `{ status(purpose) => "granted" | "denied" | "unknown", subscribe(fn) => unsubscribe }`, where `purpose` is `"analytics"` or `"personalization"`.
- Omitted: unknown, so nothing is sent.

Features, recommendations and flags need `personalization` granted; otherwise they return an empty result without a request.

## API

| Export | Signature | Notes |
|---|---|---|
| `init` | `(opts) => void` | Call once; calling again replaces the client. |
| `track` | `(name, attrs?) => void` | Queued; sent in batches to `/v1/batch`. |
| `identify` | `({ accountId }) => void` | Links the anonymous id to your user id. |
| `trait` | `(attrs) => void` | Sends a `traits` event. |
| `flush` | `() => Promise<void>` | Sends the queue now. |
| `reset` | `() => void` | New anonymous id and empty queue; call on sign-out. |
| `features` | `(patterns: string[]) => Promise<Record<string, number>>` | Globs over feature keys: `affinity:*`, `intent`, `lifecycle`, `events`, `sessions`. |
| `recommend` | `({ candidateIds, limit? }) => Promise<{ id, score }[]>` | Ranks your candidate ids for this visitor. |
| `flag` | `(key, { segments?, fallback? }?) => Promise<string>` | Local, sticky evaluation of the property's flag document; sends one `$exposure` per flag. |
| `autocapture` | `(track, opts?) => stop` | Usually enabled through `init`. |
| `cookiemonGate`, `gpcActive` | | Consent helpers. |
| `proxyEndpoint` | `(base) => string` | Validates an https base for a first-party proxy. |
| `uuidv7` | `() => string` | The id generator the SDK uses. |

The `@bivrotha/sdk/core` entry exports only `init, track, identify, trait, flush, reset, uuidv7` for the smallest bundle.

### `init` options

| Option | Default | Meaning |
|---|---|---|
| `propertyKey` | required | `bvp_...` public key. |
| `consent` | unknown | `"cookiemon"` or a gate. |
| `autocapture` | off | `true`, or `{ pageView, click, form, scroll }` booleans. Clicks record the element tag, id, `data-bvr` name and link path (no query string, no text); forms record id and name only, never values. |
| `proxy` | none | Your first-party proxy base URL, forwarding `/v1/*` to `https://edge.bivrotha.com`. |
| `batchSize` | SDK default | Events per request (max 100). |
| `flushIntervalMs` | SDK default | How often the queue is sent. |
| `maxQueue` | SDK default | Oldest events are dropped beyond this. |
| `debug` | `false` | Logs each step to the console. |

## TypeScript

0.1.1 ships no `.d.ts` files. Until it does, add `declare module "@bivrotha/sdk";` to a `.d.ts` in your project, or copy the signatures above.

## Content-Security-Policy

`script-src https://cdn.jsdelivr.net` (CDN only) and `connect-src https://edge.bivrotha.com` (or your proxy).

## Documentation

- [HTML quickstart](https://bivrotha.com/docs/quickstarts/html)
- [Next.js quickstart](https://bivrotha.com/docs/quickstarts/nextjs)
- [Purposes and consent](https://bivrotha.com/docs/concepts/purposes)
- [Recommendation carousel](https://bivrotha.com/docs/recipes/recommendation-carousel)
- [A/B test recipe](https://bivrotha.com/docs/recipes/ab-test)
- [Edge API reference](https://bivrotha.com/docs/reference/edge)
- [Known issues](https://bivrotha.com/docs/known-issues)
- Changelog: https://bivrotha.com/docs/changelog

## License

Apache-2.0.

This repository is a read-only mirror of the package in the Bivrotha monorepo. Open issues here; changes land upstream and sync automatically.
