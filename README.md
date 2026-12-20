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
track("purchase", {}, { dedupeKey: "order:o-1" }); // one fact, one event whichever system reports it
identify({ accountId: "u_123" }, { plan: "pro" });
const variant = await flag("checkout"); // "control" without personalization consent
const items = await recommend({ candidateIds: ["sku1", "sku2", "sku3"], limit: 2 });
// visitors like this one (docs/lookalikes.md); sends the visitor token as X-Bivrotha-Visitor
const like = await lookalike({ landingUrl: location.href }, { scope: "site" });
// items.removed: candidates the edge left out ({ id, reason }). recommend() makes one attempt (300 ms,
// `recommendTimeoutMs` or the call's `timeoutMs`) and never retries: a 429, a 5xx, a timeout or no
// network resolve an empty list with `fallback: "unavailable"` and `error` (reported to `onError`);
// a 400, 401, 403 ("server_only": a known user without a visitor token), 404, 413 or 421 throws
// BivrothaError (.status, .code). `throwOnError: true` makes every failure throw.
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
`import type { AspectKey } from "@bivrotha/sdk/aspects"`. Typed values, one domain at a time:
`import type { ApparelAspects } from "@bivrotha/sdk/aspects/apparel"` (types only; the opt-in
`@bivrotha/sdk/aspects/index` has them all as `AspectValues`).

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

### One answer on every device

`storedConsent(local?)` reads the consent stored for the signed-in person (the profile document's
`consent` section, with the visitor token) and combines it with your CMP gate; a denial anywhere
wins. `init({ consent: storedConsent(cmpGate), visitorToken: () => token })`. With
`recordConsent: true` the visitor's answer is also written with `PUT /v1/consent/self` and
withdrawn with `DELETE /v1/consent/self`, so events are profiled with no call from your server.

### Consent on a shared device

`reset()` on sign-out clears the stored gate, drops a static `visitorToken` option and cached
documents, and fires `onConsentChange`. Your CMP keeps its own answer: reopen its banner with the
CMP's own call (for example `OneTrust.ToggleInfoDisplay()`) if the next person should be asked.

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
| `@bivrotha/sdk/testing` | `memoryEdge()` and `createTestInstance()` for unit tests (see docs/testing.md)       |
| `@bivrotha/sdk/flags`   | flag evaluation without the rest of the SDK (server rendering)                       |
| `@bivrotha/sdk/plugins` | page view, error, e-commerce and replay-link plugins                                 |
| `@bivrotha/sdk/worker`  | extension service workers: no DOM, async storage, no auto-capture (about 5 KB)       |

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
- Still stuck: `bv.diagnostics()` shows the version, consent, queue, last send and last error with
  its request id (`copy(JSON.stringify(bv.diagnostics()))` for a support ticket); see
  [docs/reference.md](docs/reference.md#diagnostics). `await bv.flush({ wait: "delivered" })` returns
  the edge's receipt for each event.
- Unit tests and Storybook: `init({ ..., disabled: true })` or `@bivrotha/sdk/testing`
  ([docs/testing.md](docs/testing.md)).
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

## Options by release

The release that added each option of the public option types (TSDoc `@since`, or `sdk/since/js.json`).
Generated by `node tools/sdk-since.mjs`; `node tools/sdk-surface.mjs --check` fails when an option or
exported symbol has no release.

<!-- since:options:start -->
| Type                       | Option                  | Since      |
| -------------------------- | ----------------------- | ---------- |
| `BindAuthOptions`          | `groupPrefix`           | 0.3.0      |
| `BindAuthOptions`          | `legacyGroupPrefix`     | 0.3.0      |
| `CmpGateOptions`           | `map`                   | 0.4.1      |
| `CmpGateOptions`           | `nativeFirst`           | 0.4.1      |
| `CmpGateOptions`           | `categoryMap`           | 0.4.1      |
| `EmbedOptions`             | `key`                   | ?          |
| `EmbedOptions`             | `token`                 | ?          |
| `EmbedOptions`             | `endpoint`              | ?          |
| `EmbedOptions`             | `client`                | ?          |
| `EmbedOptions`             | `fetch`                 | ?          |
| `EmbedRecommendOpts`       | `slot`                  | ?          |
| `EmbedRecommendOpts`       | `itemId`                | ?          |
| `EmbedRecommendOpts`       | `strategy`              | ?          |
| `EmbedRecommendOpts`       | `limit`                 | ?          |
| `EmbedRecommendOpts`       | `fields`                | ?          |
| `FirstPartyHandoffOptions` | `client`                | unreleased |
| `FirstPartyHandoffOptions` | `propertyKey`           | unreleased |
| `FirstPartyHandoffOptions` | `endpoint`              | unreleased |
| `FirstPartyHandoffOptions` | `appId`                 | unreleased |
| `FirstPartyHandoffOptions` | `fetch`                 | unreleased |
| `FirstPartyHandoffOptions` | `param`                 | unreleased |
| `FlagOptions`              | `exposure`              | unreleased |
| `FlagOptions`              | `segments`              | 0.3.0      |
| `FlagOptions`              | `traits`                | 0.3.0      |
| `FlagOptions`              | `preferences`           | 0.4.1      |
| `FlagOptions`              | `bucketId`              | 0.4.1      |
| `FlagOptions`              | `groups`                | unreleased |
| `FlushOptions`             | `wait`                  | unreleased |
| `FlushOptions`             | `timeoutMs`             | unreleased |
| `FullOptions`              | `groupToken`            | ?          |
| `FullOptions`              | `endpoint`              | 0.2.0      |
| `FullOptions`              | `autocapture`           | 0.2.0      |
| `FullOptions`              | `proxy`                 | 0.2.0      |
| `FullOptions`              | `plugins`               | 0.2.0      |
| `FullOptions`              | `pollMs`                | 0.2.0      |
| `FullOptions`              | `stream`                | 0.3.0      |
| `FullOptions`              | `flagsMaxAgeMs`         | unreleased |
| `FullOptions`              | `profilePatterns`       | 0.2.0      |
| `FullOptions`              | `bootstrap`             | unreleased |
| `FullOptions`              | `segments`              | 0.2.0      |
| `FullOptions`              | `predictedTraits`       | 0.3.0      |
| `FullOptions`              | `subjectContext`        | 0.4.1      |
| `FullOptions`              | `onFlagsChange`         | 0.2.0      |
| `FullOptions`              | `onProfileChange`       | 0.2.0      |
| `FullOptions`              | `slots`                 | 0.2.0      |
| `FullOptions`              | `debugOverlay`          | 0.2.0      |
| `GroupClientOptions`       | `token`                 | ?          |
| `GroupClientOptions`       | `group`                 | ?          |
| `GroupClientOptions`       | `host`                  | ?          |
| `GroupClientOptions`       | `fetch`                 | ?          |
| `InitOptions`              | `propertyKey`           | 0.2.0      |
| `InitOptions`              | `consent`               | 0.2.0      |
| `InitOptions`              | `consentCategoryMap`    | 0.4.1      |
| `InitOptions`              | `endpoint`              | 0.2.0      |
| `InitOptions`              | `region`                | 0.4.1      |
| `InitOptions`              | `allowedEndpoints`      | unreleased |
| `InitOptions`              | `groupId`               | 0.4.1      |
| `InitOptions`              | `groups`                | unreleased |
| `InitOptions`              | `actor`                 | 0.4.1      |
| `InitOptions`              | `visitorToken`          | 0.3.0      |
| `InitOptions`              | `batchSize`             | 0.2.0      |
| `InitOptions`              | `flushIntervalMs`       | 0.2.0      |
| `InitOptions`              | `maxQueue`              | 0.2.0      |
| `InitOptions`              | `retry`                 | 0.2.0      |
| `InitOptions`              | `requestTimeoutMs`      | 0.2.0      |
| `InitOptions`              | `recommendTimeoutMs`    | unreleased |
| `InitOptions`              | `throwOnError`          | unreleased |
| `InitOptions`              | `transport`             | 0.2.0      |
| `InitOptions`              | `storage`               | 0.2.0      |
| `InitOptions`              | `queueStorage`          | unreleased |
| `InitOptions`              | `cookieDomain`          | 0.2.0      |
| `InitOptions`              | `cookieDays`            | 0.2.0      |
| `InitOptions`              | `consentCookie`         | unreleased |
| `InitOptions`              | `sessionTimeoutMs`      | 0.2.0      |
| `InitOptions`              | `sessionId`             | 0.4.1      |
| `InitOptions`              | `surface`               | 0.4.1      |
| `InitOptions`              | `context`               | unreleased |
| `InitOptions`              | `app`                   | 0.4.1      |
| `InitOptions`              | `role`                  | unreleased |
| `InitOptions`              | `sampleRate`            | 0.2.0      |
| `InitOptions`              | `respectGpc`            | 0.2.0      |
| `InitOptions`              | `regionConsent`         | unreleased |
| `InitOptions`              | `debug`                 | 0.2.0      |
| `InitOptions`              | `logger`                | 0.2.0      |
| `InitOptions`              | `beforeSend`            | 0.2.0      |
| `InitOptions`              | `onError`               | 0.2.0      |
| `InitOptions`              | `recordConsent`         | unreleased |
| `InitOptions`              | `disabled`              | unreleased |
| `InitOptions`              | `onConsentChange`       | 0.2.0      |
| `InitOptions`              | `name`                  | 0.2.0      |
| `InitOptions`              | `maxAccountsPerDevice`  | 0.3.0      |
| `InitOptions`              | `remoteConfig`          | 0.2.0      |
| `InitOptions`              | `fetch`                 | unreleased |
| `InitOptions`              | `onRequest`             | unreleased |
| `InitOptions`              | `onResponse`            | unreleased |
| `InitOptions`              | `requestId`             | unreleased |
| `InitOptions`              | `requestIdHeader`       | unreleased |
| `InitOptions`              | `validate`              | 0.4.1      |
| `InitOptions`              | `schemas`               | 0.4.1      |
| `InitOptions`              | `schemaVersions`        | 0.4.1      |
| `InterestOptions`          | `limit`                 | 0.4.1      |
| `InterestOptions`          | `minScore`              | 0.4.1      |
| `InterestOptions`          | `prefix`                | 0.4.1      |
| `LookalikeOpts`            | `subject`               | 0.4.0      |
| `LookalikeOpts`            | `consent`               | 0.4.0      |
| `LookalikeOpts`            | `scope`                 | 0.4.0      |
| `LookalikeOpts`            | `outcomes`              | 0.4.0      |
| `LookalikeOpts`            | `explain`               | 0.4.0      |
| `LookalikeOpts`            | `timeoutMs`             | unreleased |
| `NextQuestionsOptions`     | `domain`                | ?          |
| `NextQuestionsOptions`     | `set`                   | ?          |
| `NextQuestionsOptions`     | `exclude`               | ?          |
| `NextQuestionsOptions`     | `limit`                 | ?          |
| `ProfileDocumentOptions`   | `include`               | 0.4.1      |
| `ProfileDocumentOptions`   | `keys`                  | 0.4.1      |
| `ProfileDocumentOptions`   | `explain`               | 0.4.1      |
| `ProfileDocumentOptions`   | `locale`                | unreleased |
| `ProfileDocumentOptions`   | `explainLocale`         | unreleased |
| `ProfileDocumentOptions`   | `scope`                 | unreleased |
| `ProfileDocumentOptions`   | `property`              | unreleased |
| `ProfileDocumentOptions`   | `minConfidence`         | ?          |
| `ProfileDocumentOptions`   | `interestContext`       | unreleased |
| `ProfileDocumentOptions`   | `interests`             | 0.4.1      |
| `ProfileDocumentOptions`   | `lastEvents`            | 0.4.1      |
| `ProfileDocumentOptions`   | `timeoutMs`             | unreleased |
| `ProfileDocumentOptions`   | `afterEvent`            | unreleased |
| `ProfileDocumentOptions`   | `waitMs`                | unreleased |
| `RecommendBatchOpts`       | `requests`              | unreleased |
| `RecommendBatchOpts`       | `dedupe`                | unreleased |
| `RecommendBatchOpts`       | `seenIds`               | unreleased |
| `RecommendBatchOpts`       | `purpose`               | unreleased |
| `RecommendBatchOpts`       | `context`               | unreleased |
| `RecommendBatchOpts`       | `consent`               | unreleased |
| `RecommendBatchOpts`       | `client`                | unreleased |
| `RecommendOpts`            | `slot`                  | 0.3.0      |
| `RecommendOpts`            | `catalog`               | 0.3.0      |
| `RecommendOpts`            | `strategy`              | 0.3.0      |
| `RecommendOpts`            | `itemId`                | 0.3.0      |
| `RecommendOpts`            | `segmentId`             | 0.3.0      |
| `RecommendOpts`            | `surface`               | unreleased |
| `RecommendOpts`            | `candidateIds`          | 0.2.0      |
| `RecommendOpts`            | `candidates`            | 0.4.0      |
| `RecommendOpts`            | `wearer`                | unreleased |
| `RecommendOpts`            | `locale`                | unreleased |
| `RecommendOpts`            | `seenIds`               | 0.2.0      |
| `RecommendOpts`            | `timeoutMs`             | unreleased |
| `RecommendOpts`            | `throwOnError`          | unreleased |
| `RecommendOpts`            | `filters`               | 0.3.0      |
| `RecommendOpts`            | `rules`                 | 0.3.0      |
| `RecommendOpts`            | `personalWeight`        | 0.4.1      |
| `RecommendOpts`            | `query`                 | unreleased |
| `RecommendOpts`            | `searchId`              | unreleased |
| `RecommendOpts`            | `offset`                | unreleased |
| `RecommendOpts`            | `interestContext`       | unreleased |
| `RecommendOpts`            | `weights`               | 0.4.1      |
| `RecommendOpts`            | `scope`                 | unreleased |
| `RecommendOpts`            | `preferences`           | unreleased |
| `RecommendOpts`            | `session`               | unreleased |
| `RecommendOpts`            | `limit`                 | 0.2.0      |
| `RecommendOpts`            | `purpose`               | 0.3.0      |
| `RecommendOpts`            | `client`                | unreleased |
| `RecommendOpts`            | `fields`                | 0.3.0      |
| `RecommendOpts`            | `context`               | unreleased |
| `RecommendOpts`            | `consent`               | unreleased |
| `RecommendOpts`            | `fallbacks`             | unreleased |
| `RecommendOpts`            | `minItems`              | unreleased |
| `RecommendOpts`            | `topUp`                 | unreleased |
| `RecommendOpts`            | `paging`                | ?          |
| `RecommendOpts`            | `cursor`                | ?          |
| `RecommendOpts`            | `mix`                   | ?          |
| `RemoteConfig`             | `consent`               | unreleased |
| `RemoteConfig`             | `enabled`               | 0.2.0      |
| `RemoteConfig`             | `disabledEvents`        | 0.2.0      |
| `RemoteConfig`             | `disabledSdkVersions`   | 0.2.0      |
| `RemoteConfig`             | `allowEvents`           | 0.2.0      |
| `RemoteConfig`             | `denyEvents`            | 0.2.0      |
| `RemoteConfig`             | `sampling`              | 0.2.0      |
| `RemoteConfig`             | `redact`                | 0.2.0      |
| `RemoteConfig`             | `sessionTimeoutSeconds` | 0.4.1      |
| `RemoteConfig`             | `urlStripParams`        | unreleased |
| `RemoteConfig`             | `batch`                 | 0.2.0      |
| `RemoteConfig`             | `endpoint`              | 0.2.0      |
| `RemoteConfig`             | `debugOverlay`          | unreleased |
| `RemoteConfig`             | `autocapture`           | 0.2.0      |
| `RemoteConfig`             | `plugins`               | 0.2.0      |
| `RemoteConfig`             | `purposes`              | 0.2.0      |
| `RemoteConfig`             | `slots`                 | 0.2.0      |
| `RemoteConfig`             | `maxAccountsPerDevice`  | 0.3.0      |
| `RemoteConfig`             | `pollMs`                | 0.2.0      |
| `RemoteConfig`             | `flagsStream`           | 0.3.0      |
| `RemoteConfig`             | `flagsMaxAgeMs`         | unreleased |
| `RemoteConfig`             | `sdk`                   | 0.2.0      |
| `RemoteConfig`             | `sdkVersions`           | unreleased |
| `RemoteConfig`             | `rightsPortal`          | 0.3.0      |
| `RemoteConfig`             | `debuggerUrl`           | unreleased |
| `SendOptions`              | `actor`                 | 0.4.1      |
| `SlotConfig`               | `enabled`               | 0.2.0      |
| `SlotConfig`               | `type`                  | 0.3.0      |
| `SlotConfig`               | `message`               | 0.3.0      |
| `SlotConfig`               | `inbox`                 | 0.3.0      |
| `SlotConfig`               | `title`                 | 0.2.0      |
| `SlotConfig`               | `limit`                 | 0.2.0      |
| `SlotConfig`               | `candidates`            | 0.2.0      |
| `SlotConfig`               | `slot`                  | 0.3.0      |
| `SlotConfig`               | `strategy`              | 0.3.0      |
| `SlotConfig`               | `catalog`               | 0.3.0      |
| `SlotConfig`               | `itemId`                | 0.3.0      |
| `SlotConfig`               | `filters`               | 0.3.0      |
| `SlotConfig`               | `rules`                 | 0.3.0      |
| `SlotOptions`              | `lookup`                | 0.2.0      |
| `SlotOptions`              | `render`                | 0.2.0      |
| `SnippetOptions`           | `propertyKey`           | 0.2.0      |
| `SnippetOptions`           | `version`               | 0.2.0      |
| `SnippetOptions`           | `integrity`             | 0.2.0      |
| `SnippetOptions`           | `build`                 | 0.4.1      |
| `SnippetOptions`           | `init`                  | 0.2.0      |
| `SnippetOptions`           | `channel`               | 0.2.0      |
| `SnippetOptions`           | `cdn`                   | 0.2.0      |
| `SnippetOptions`           | `endpoint`              | 0.2.0      |
| `SnippetOptions`           | `nonce`                 | 0.3.0      |
| `SnippetOptions`           | `global`                | 0.3.0      |
| `SnippetOptions`           | `trustedTypesPolicy`    | unreleased |
| `TrackOptions`             | `role`                  | unreleased |
| `TrackOptions`             | `forSelf`               | unreleased |
| `TrackOptions`             | `recipient`             | unreleased |
| `TrackOptions`             | `wearer`                | unreleased |
| `TrackOptions`             | `groupId`               | 0.4.1      |
| `TrackOptions`             | `groups`                | unreleased |
| `TrackOptions`             | `excludeFrom`           | 0.4.1      |
| `TrackOptions`             | `schemaVersion`         | 0.4.1      |
| `TrackOptions`             | `dedupeKey`             | unreleased |
| `TrackOptions`             | `surface`               | unreleased |
| `WorkerInstanceOptions`    | `consent`               | unreleased |
| `WorkerInstanceOptions`    | `storage`               | unreleased |
| `WorkerInstanceOptions`    | `queueStorage`          | unreleased |
| `WorkerInstanceOptions`    | `segments`              | unreleased |
| `WorkerInstanceOptions`    | `predictedTraits`       | unreleased |
| `WorkerInstanceOptions`    | `flagsMaxAgeMs`         | unreleased |
| `WorkerOptions`            | `key`                   | 0.4.1      |
| `WorkerOptions`            | `endpoint`              | 0.4.1      |
| `WorkerOptions`            | `storage`               | 0.4.1      |
| `WorkerOptions`            | `consent`               | 0.4.1      |
| `WorkerOptions`            | `actor`                 | 0.4.1      |
| `WorkerOptions`            | `surface`               | 0.4.1      |
| `WorkerOptions`            | `appId`                 | 0.4.1      |
| `WorkerOptions`            | `allowEvents`           | 0.4.1      |
| `WorkerOptions`            | `locale`                | 0.4.1      |
| `WorkerOptions`            | `batchSize`             | 0.4.1      |
| `WorkerOptions`            | `maxQueue`              | 0.4.1      |
| `WorkerOptions`            | `maxEventAgeMs`         | 0.4.1      |
| `WorkerOptions`            | `requestTimeoutMs`      | 0.4.1      |
| `WorkerOptions`            | `remoteConfig`          | 0.4.1      |
| `WorkerOptions`            | `onError`               | 0.4.1      |
| `WorkerOptions`            | `fetch`                 | 0.4.1      |
| `WorkerOptions`            | `now`                   | 0.4.1      |
<!-- since:options:end -->
