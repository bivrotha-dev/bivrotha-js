# @bivrotha/sdk

Browser SDK: consent-first event collection, flags, profile features and recommendations.
Ships TypeScript declarations. Server rendering safe (every call is a no-op without `window`).

```
npm install @bivrotha/sdk
```

```ts
import { init, track, identify, flag, recommend, lookalike } from "@bivrotha/sdk";

// consent: the window global of your CMP (has/onChange), a CMP adapter, or your own gate
init({ propertyKey: "bvp_…", consent: "MyCmp" });
track("signup", { plan: "pro" }); // held in memory until analytics consent is granted
identify({ accountId: "u_123" }, { plan: "pro" });
const variant = await flag("checkout"); // "control" without personalization consent
const items = await recommend({ candidateIds: ["sku1", "sku2", "sku3"], limit: 2 });
// visitors like this one (docs/lookalikes.md); sends the visitor token as X-Bivrotha-Visitor
const like = await lookalike({ landingUrl: location.href }, { scope: "site" });
// items.removed: candidates the edge left out ({ id, reason }); edge failures throw BivrothaError
// with .status and .code (403 "server_only": a known user without a visitor token)
```

Script tag (async loader, Subresource Integrity, `bv.q` queue):

```html
<script>!function(w,d){var b=w.bv=w.bv||function(){(b.q=b.q||[]).push(arguments)};b.q=b.q||[];
b("init",{"propertyKey":"bvp_…","consent":"MyCmp"});var s=d.createElement("script");s.async=1;
s.src="https://cdn.jsdelivr.net/npm/@bivrotha/sdk@0.4.1/dist/bivrotha.global.js";
s.integrity="sha384-UiBSt955/arL1+wwSgEoz29UFWYNtR+RN9h/YFSZe7EHmj+TYemDITlVkN3kGib7";s.crossOrigin="anonymous";d.head.appendChild(s)}(window,document);</script>
<script>bv("track", "page_view");</script>
```

Smaller script tag: `loaderSnippet({ build: "core", ... })` loads `bivrotha.core.global.js` and fetches
flags, features and slots as separate files only when used. Hosting the SDK yourself under a strict
CSP (one file, the whole `dist/` folder, or the script tag): see [docs/loader-and-csp.md](docs/loader-and-csp.md#self-hosting-under-a-strict-csp).

Formats: ESM only, plus the IIFE script-tag files; source maps ship with every file. Aspect key types:
`import type { AspectKey } from "@bivrotha/sdk/aspects"`.

The snippet above pins the exact version and carries that version's real SRI hash. For another
version, generate the snippet with `loaderSnippet()` from `@bivrotha/sdk/loader`, or copy the hash from
`dist/manifest.json` of the version you pin.

| Doc                                                                | What                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| [docs/reference.md](docs/reference.md)                             | every export, every option, hooks, identity, typed events, multiple instances, SSR, offline queue         |
| [docs/consent.md](docs/consent.md)                                 | the generic consent gate, CMP adapters and the held / released / discarded lifecycle                      |
| [docs/autocapture-and-plugins.md](docs/autocapture-and-plugins.md) | what autocapture records, allow and deny lists, plugins (page views, errors, e-commerce, replay links)    |
| [docs/remote-config.md](docs/remote-config.md)                     | per-property remote config, kill switch, live flags, `data-bv-slot` recommendation slots, release channel |
| [docs/loader-and-csp.md](docs/loader-and-csp.md)                   | loader snippet, SRI, size budget, Content-Security-Policy entries, `?bv_debug=1` overlay                  |
| [docs/frameworks.md](docs/frameworks.md)                           | React (`@bivrotha/react`), Next.js (`@bivrotha/next`), Vue (`@bivrotha/vue`), Svelte (`@bivrotha/svelte`) |

This repository is a read-only mirror of the SDK in the Bivrotha monorepo. Open issues [here](https://github.com/bivrotha-dev/bivrotha-js/issues/new?template=sdk.yml); changes land upstream and sync automatically.

## Flags

```js
import { flag, flagValue } from "@bivrotha/sdk";
await flag("checkout_v2", { fallback: "control" }); // variant key
await flagValue("checkout_limits", { maxItems: 10 }, { traits: { plan: "pro" } }); // typed value
```

Fail-closed: without the `personalization` purpose both return the fallback and nothing is fetched.
After `identify()`, assignment follows the account id, so it is the same on every device.

## Consent

Nothing is sent until the visitor grants a purpose. Events tracked before that are held in memory;
on grant they are sent, on refusal they are discarded.
`consent` takes any of:

- a window global name of your consent management platform (CMP) that has `has(purpose)` and
  `onChange(fn)`, such as `consent: "MyCmp"`;
- a CMP adapter from `@bivrotha/sdk/consent` (one per CMP, see [docs/consent.md](docs/consent.md));
- your own gate: `{ status(purpose), subscribe(fn) }`.

Purposes: `analytics` gates collection, `personalization` gates flags, features and recommendations.

## Identity

The anonymous id lives in `localStorage` (or a first-party cookie with `storage: "cookie"`, which
server code can read). `identify({ accountId })` links it to your user id; `reset()` on logout
starts a new anonymous id. Emails and phones are never accepted from the browser: send them from your
server with `@bivrotha/node`.

## Entry points

| Import                  | Use                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `@bivrotha/sdk`         | everything above (`init`, `track`, `identify`, `flag`, `features`, `recommend`, ...) |
| `@bivrotha/sdk/core`    | the smallest client: collection and consent only                                     |
| `@bivrotha/sdk/consent` | consent gate helpers and CMP adapters                                                |
| `@bivrotha/sdk/flags`   | flag evaluation without the rest of the SDK (server rendering)                       |
| `@bivrotha/sdk/plugins` | page view, error, e-commerce and replay-link plugins                                 |
| `@bivrotha/sdk/worker`  | extension service workers: no DOM, async storage, no auto-capture (about 5 KB)        |

A browser extension's origin (`chrome-extension://<id>`) is declared on the property
(`bivrotha properties origins add`), not verified as a domain; see
[browser extensions](https://bivrotha.com/docs/integrations/browser-extensions).

Events queued longer than `maxEventAgeMs` (default 30 days, the edge's limit) are dropped when the
queue is sent and counted by `droppedExpired()`. Every batch carries `sentAt`, the client clock at
the moment it is sent, so events queued offline keep their `occurredAt` and are corrected for clock skew.

A property pinned to another region is refused with `421 wrong_region`. The client then stops: the
queue is purged, `track` and `flush` do nothing, `client.status()` is `"wrong_region"`,
`client.wrongRegion()` is `{ region, edgeRegion, endpoint }`, and `onError` gets one
`{ kind: "wrong_region", region, endpoint }`. A new page of the same tab does not probe again for an
hour. It never follows `endpoint`: set `region` (for example `region: "eu"`) and redeploy.

## Troubleshooting

- Nothing arrives: check consent first (the `?bv_debug=1` overlay shows it); events wait for
  `analytics`.
- `403 origin_not_allowed`: the page's origin is not a domain of the property.
- Flags always `control`: no `personalization` consent, or the flag is not live.
- Known problems and workarounds: [known issues](https://bivrotha.com/docs/known-issues).

## Test mode

`init({ propertyKey, test: true })` appends `test=1` to the query of every edge call (no header, so no
extra preflight) and stamps `"test": true` on every queued event. The edge keeps test events out of
profiles, audiences, destinations, billing and the network. The script tag takes `data-test="1"`, and
`?bv_debug=1` shows a `TEST MODE` badge. See
[Test mode and sandboxes](https://bivrotha.com/docs/guides/test-mode).

## Links

[Quickstart](https://bivrotha.com/docs/quickstart) ·
[edge API](https://bivrotha.com/docs/edge-api) ·
[SDK matrix](https://bivrotha.com/docs/sdks) ·
[stability](https://bivrotha.com/docs/sdk-stability) · [CHANGELOG.md](CHANGELOG.md)
