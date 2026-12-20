# @bivrotha/sdk reference (0.4)

Entry points:

| Import                                      | Contents                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `@bivrotha/sdk`                             | everything below (default)                                                                     |
| `@bivrotha/sdk/core`                        | collection only (`init`, `track`, `identify`, …): smallest bundle, no flags or recommendations |
| `@bivrotha/sdk/consent`                     | consent adapters                                                                               |
| `@bivrotha/sdk/plugins`                     | plugins                                                                                        |
| `@bivrotha/sdk/flags`                       | `evaluate`, `bucket`, `createFlags` (pure flag evaluation, usable on a server)                 |
| `@bivrotha/sdk/loader`                      | `loaderSnippet`, `pickVersion`                                                                 |
| `@bivrotha/sdk/codegen`                     | `eventMapSource` (tracking plan to TypeScript)                                                 |
| `@bivrotha/sdk/vue`, `@bivrotha/sdk/svelte` | framework bindings, see [frameworks.md](frameworks.md)                                         |
| `@bivrotha/sdk/full.single`                 | `dist/full.single.js`: the full entry as one file with no chunks, to copy to your own host     |
| `@bivrotha/sdk/aspects`                     | types only: `AspectKey`, `AspectDomain`, `AspectTraits` (no longer exported by the root entry) |
| `@bivrotha/sdk/global`                      | `dist/bivrotha.global.js`, the script-tag build that installs `window.bv`                      |
| `@bivrotha/sdk/manifest.json`               | sizes and SRI hashes of every built file                                                       |

Not an export, but on the CDN: `dist/bivrotha.core.global.js` (the small script-tag build; its
add-ons `dist/bivrotha.<name>.global.js` load on first use, see
[loader-and-csp.md](loader-and-csp.md#core-script-tag-build)).

Module formats: ESM only (`"type": "module"`) plus the IIFE script-tag files; every `.js` file ships
a `.js.map` (with the sources). Jest cannot load an ESM-only package by default: add
`@bivrotha/sdk` to `transformIgnorePatterns`, or run Jest with `--experimental-vm-modules`; Vitest
needs nothing. `AspectKey` and its siblings come from the types-only subpath:
`import type { AspectKey } from "@bivrotha/sdk/aspects"`.

## Functions (default instance)

Call `init(options)` once; the bare functions act on that instance. Calling one before `init` throws
`bivrotha: call init() first` (the script-tag `bv(...)` logs instead of throwing).

| Function                                                                                   | Does                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init(options)`                                                                            | starts the default instance (destroys a previous one)                                                                                                                                                                      |
| `track(name, attrs?)`                                                                      | queues an event                                                                                                                                                                                                            |
| `identify({ accountId }, traits?)`                                                         | sets the account id on this and later events; sends an `identify` event carrying `traits`                                                                                                                                  |
| `trait(traits)`                                                                            | sends a `trait` event (profile traits)                                                                                                                                                                                     |
| `alias(previousId)`                                                                        | sends an `alias` event linking `previousId` (e.g. a pre-login account id) to the current subject                                                                                                                           |
| `group(groupId, traits?)`                                                                  | sends a `group` event; later events carry `$group_id`                                                                                                                                                                      |
| `getAnonymousId()`                                                                         | the visitor's anonymous id (a UUIDv7)                                                                                                                                                                                      |
| `setAnonymousId(id)`                                                                       | replaces it, e.g. with one your server or another subdomain issued; stored only after consent                                                                                                                              |
| `reset()`                                                                                  | forgets account, group and queued events; new anonymous id and session. Call on logout                                                                                                                                     |
| `flush()`                                                                                  | sends queued events now (resolves when the batch is handed to the network)                                                                                                                                                 |
| `ready()`                                                                                  | resolves once the remote config loaded (or after 3 s)                                                                                                                                                                      |
| `features(patterns)`                                                                       | profile features whose key matches a glob (`["affinity:*", "intent"]`; `*` matches any run of characters, [rules](https://bivrotha.com/docs/guides/profiles#feature-keys-and-globs)); `{}` without personalization consent |
| `recommend({ candidateIds, limit?, seenIds? })`                                            | `{ id, score }[]` ranked for this visitor; `[]` without personalization consent                                                                                                                                            |
| `messages.list({ limit? })` / `messages.markRead(ids)`                                     | unread in-app messages journeys sent to this visitor (`{ id, journeyId, step, template, createdAt }[]`, newest first); render `template` yourself and mark read once shown. `[]` before an anonymous id exists             |
| `lookalike(context?, opts?)`                                                               | `Promise<LookalikeResponse>`: one type per `status` (`ok`, `insufficient_support`, `no_consent`, `index_building`); numbers exist only on `ok`                                                                             |
| `lookalikeScore(seed, opts?)`                                                              | `Promise<LookalikeScoreResponse>`: `score` and `percentile` exist only when `status` is `ok`                                                                                                                               |
| `profileDocument(opts?)`                                                                   | `Promise<Profile \| null>`; null without personalization consent                                                                                                                                                           |
| `preferences.get/set/clear()`                                                              | `Promise<PreferencesDocument \| null>` (`clear` answers `PreferencesCleared`); work without personalization consent (only an anonymous id)                                                                                 |
| `notInterested(ids)` / `hideBrand(brands)`                                                 | add to the stated `not_interested` / `hidden_brands` lists (also `preferences.notInterested` / `preferences.hideBrand`); recommendations exclude them                                                                      |
| `config()`                                                                                 | the default instance's remote config (e.g. `rightsPortal`)                                                                                                                                                                 |
| `flag(key, { fallback?, segments? })`                                                      | sticky variant; `fallback` (default `"control"`) without personalization consent. Emits `$exposure` once per flag                                                                                                          |
| `flagSync(key, { fallback?, segments? })`                                                  | `flag` without waiting: from the rule set in memory (`bootstrap.flags`, the copy kept from the last visit, or an earlier read), else the server's bootstrapped variant, else `fallback`; starts the load when none is held |
| `flagValueSync(key, fallback, opts?)`                                                      | `flagValue` without waiting; `fallback` until a rule set is held                                                                                                                                                           |
| `flagsReady()`                                                                             | `true` once a rule set is held in memory                                                                                                                                                                                   |
| `featuresSync(patterns)`                                                                   | `features` without waiting: `bootstrap.features` and earlier answers; `{}` without personalization consent                                                                                                                 |
| `use(plugin)`                                                                              | registers a plugin                                                                                                                                                                                                         |
| `fillSlots(root?)`                                                                         | fills `[data-bv-slot]` elements now                                                                                                                                                                                        |
| `instance()`                                                                               | the default `Instance` object                                                                                                                                                                                              |
| `createInstance(options)`                                                                  | an independent instance (see below)                                                                                                                                                                                        |
| `uuidv7()`                                                                                 | a UUIDv7 (the edge requires v7 event ids)                                                                                                                                                                                  |
| `cmpGate`, the CMP adapters (`…Gate`), `gpcActive`, `setGpcPolicy`, `registerConsentAlias` | consent, see [consent.md](consent.md)                                                                                                                                                                                      |
| `autocapture(track, rules)`, `capturable(el, rules)`                                       | autocapture, see [autocapture-and-plugins.md](autocapture-and-plugins.md)                                                                                                                                                  |
| `pageViewPlugin`, `errorPlugin`, `ecommercePlugin`, `replayLinkPlugin`, `commerce`         | plugins                                                                                                                                                                                                                    |
| `proxyEndpoint(base)`                                                                      | validates and normalises a first-party proxy URL (https only)                                                                                                                                                              |
| `createClient`, `noopClient`                                                               | the low-level collection client used by instances                                                                                                                                                                          |

## Options

| Option                 | Default                                                    | Meaning                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `propertyKey`          | required                                                   | public property key (`bvp_…`); never a `bvk_` secret                                                                                                                                                                                                                                                                                     |
| `consent`              | unknown (fail closed)                                      | a CMP window global name (has/onChange) or any `ConsentGate`                                                                                                                                                                                                                                                                             |
| `endpoint`             | `https://edge.bivrotha.com`                                | edge base URL (e.g. the EU host)                                                                                                                                                                                                                                                                                                         |
| `proxy`                | none                                                       | first-party proxy base URL; replaces `endpoint`                                                                                                                                                                                                                                                                                          |
| `batchSize`            | 20                                                         | events per request                                                                                                                                                                                                                                                                                                                       |
| `flushIntervalMs`      | 2000                                                       | wait before sending a partial batch                                                                                                                                                                                                                                                                                                      |
| `maxQueue`             | 500                                                        | events held (memory and offline storage); oldest dropped first                                                                                                                                                                                                                                                                           |
| `retry`                | `{ maxRetries: 10, baseDelayMs: 1000, maxDelayMs: 60000 }` | exponential backoff with full jitter; a batch is dropped (and `onError` called) after `maxRetries` consecutive failures; `0` retries forever. 4xx other than 408/429 is never retried. After a 429, or an answer with `RateLimit-Remaining: 0`, no batch is sent until the `Retry-After` (or `RateLimit-Reset`) seconds have passed      |
| `requestTimeoutMs`     | 10000                                                      | abort a send or config fetch after this                                                                                                                                                                                                                                                                                                  |
| `fetch`                | global `fetch`                                             | the fetch every request goes through (a test double, an instrumented fetch). When set nothing bypasses it: `transport: "beacon"`, the page-hide beacon and the revoke notice become `keepalive` fetches, `transport: "image"` throws at init, and the flag stream is not opened (flags poll with `pollMs`). See "Wrapping every request" |
| `onRequest`            | none                                                       | `(r: RequestInfo) => void`, before each request                                                                                                                                                                                                                                                                                          |
| `onResponse`           | none                                                       | `(r: ResponseInfo) => void`, after each answer, once per attempt, for failures too (`status` 0 on a network error)                                                                                                                                                                                                                       |
| `requestId`            | a UUIDv7                                                   | `() => string`: the id sent with each request, 8 to 128 of `A-Z a-z 0-9 . _ : -`                                                                                                                                                                                                                                                         |
| `requestIdHeader`      | `false`                                                    | `true` sends the id as the `X-Request-Id` header on every fetch instead of `rid` in the query                                                                                                                                                                                                                                            |
| `transport`            | `"fetch"`                                                  | `"fetch"` (keepalive), `"beacon"` (sendBeacon, falls back to fetch), `"image"` (GET `/v1/pixel`, one event per request, for pages that block both)                                                                                                                                                                                       |
| `storage`              | `"localStorage"`                                           | `"cookie"` (id in a first-party cookie, queue in localStorage), `"localStorage"`, `"memory"` / `"none"` (nothing persisted, new id each page)                                                                                                                                                                                            |
| `cookieDomain`         | current host                                               | e.g. `".example.com"` to share the id across subdomains (needs `storage: "cookie"`)                                                                                                                                                                                                                                                      |
| `cookieDays`           | 365                                                        | cookie lifetime                                                                                                                                                                                                                                                                                                                          |
| `sessionTimeoutMs`     | 1800000                                                    | inactivity before a new `$session_id`                                                                                                                                                                                                                                                                                                    |
| `sampleRate`           | 1                                                          | share of visitors whose events are sent (sticky per anonymous id)                                                                                                                                                                                                                                                                        |
| `respectGpc`           | `true`                                                     | `false`, or a predicate such as `() => visitorInCalifornia()`, to decide per region. Ignoring GPC can be unlawful where it is binding                                                                                                                                                                                                    |
| `debug`                | `"warn"`                                                   | `true` (= `"debug"`), or `"silent" \| "error" \| "warn" \| "info" \| "debug"`                                                                                                                                                                                                                                                            |
| `logger`               | `console`                                                  | `{ error, warn, info, debug }`                                                                                                                                                                                                                                                                                                           |
| `name`                 | `""`                                                       | storage namespace; required to differ for a second instance on the page                                                                                                                                                                                                                                                                  |
| `remoteConfig`         | `true`                                                     | fetch the property's remote config after consent ([remote-config.md](remote-config.md))                                                                                                                                                                                                                                                  |
| `autocapture`          | off                                                        | `true` or rules ([autocapture-and-plugins.md](autocapture-and-plugins.md))                                                                                                                                                                                                                                                               |
| `plugins`              | `[]`                                                       | plugins to start                                                                                                                                                                                                                                                                                                                         |
| `pollMs`               | 0                                                          | live flags and profile: poll interval (minimum 10000)                                                                                                                                                                                                                                                                                    |
| `stream`               | `false`                                                    | live flags over Server-Sent Events while a flag listener exists (remote `flagsStream` overrides)                                                                                                                                                                                                                                         |
| `maxAccountsPerDevice` | 3                                                          | distinct accounts sharing one device's anonymous id; a further account gets a fresh id and is never linked. `0` = no cap                                                                                                                                                                                                                 |
| `profilePatterns`      | `["*"]`                                                    | features watched by `onProfileChange` and `profile()`                                                                                                                                                                                                                                                                                    |
| `predictedTraits`      | `false`                                                    | flags: fetch the document with `&subject=` so rules see the visitor's `predicted.<model>` scores (not CDN-cached)                                                                                                                                                                                                                        |
| `segments`             | `[]`                                                       | segments passed to flag evaluation (audience targeting)                                                                                                                                                                                                                                                                                  |
| `slots`                | off                                                        | `true` or `{ lookup, render }` to fill `data-bv-slot` elements                                                                                                                                                                                                                                                                           |
| `debugOverlay`         | `true`                                                     | show the overlay on `?bv_debug=1`                                                                                                                                                                                                                                                                                                        |
| `validate`             | `false`                                                    | `"warn"`: check each tracked event against `schemas` and log the field errors; the event is still sent ([Typed events](#checking-events-in-development))                                                                                                                                                                                 |
| `schemas`              | none                                                       | JSON Schemas by event name for `validate`, as `bivrotha generate --validators` writes them                                                                                                                                                                                                                                               |

Local development: `endpoint: "http://127.0.0.1:8787"` points the SDK at `bivrotha dev` (the CLI's
local edge). It accepts events and also serves the remote config (`/v1/sdk-config`), flags
(`/v1/flags` and its stream), profiles, features, preferences, recommendations and lookalike answers
from a fixtures file, so `init`, `flags.variant`, `recommend` and the other reads complete with no
failed request and no network. See the `dev` section of the CLI README for the fixtures format.

### Bootstrap

`bootstrap?: { flags?: Flag[] | FlagsDocument | Record<string, string>; features?: FeatureMap }`
(DX-25). `flags` is the rule set (`GET /v1/flags` body, from `serverBootstrap()` of
`@bivrotha/next/server` or `flagsDocument()` of the Node SDK), evaluated in the browser, or a
`{ key: variant }` map served as it is until the live document arrives. A `FlagsDocument` may carry
`variants` (the server's answers for this visitor), which `flagSync` serves in the first tick before
the flags chunk has loaded. With `bootstrap.flags` the flags module (about 3 KB) is imported at
`init` instead of on first use. The last document is kept under `bvr_flg` while personalization is
granted and removed on revoke and `reset()`. Everything fails closed: without personalization
consent `flagSync` returns the fallback. See
[flags](https://bivrotha.com/docs/flags#no-flicker-bootstrap-and-synchronous-reads).

### Options by release

The release that added each option of the public option types (TSDoc `@since`, or `sdk/since/js.json`).
Generated by `node tools/sdk-since.mjs`; `node tools/sdk-surface.mjs --check` fails when an option or
exported symbol has no release.

<!-- since:options:start -->
| Type                     | Option                  | Since      |
| ------------------------ | ----------------------- | ---------- |
| `BindAuthOptions`        | `groupPrefix`           | 0.3.0      |
| `BindAuthOptions`        | `legacyGroupPrefix`     | 0.3.0      |
| `CmpGateOptions`         | `map`                   | 0.4.1      |
| `CmpGateOptions`         | `nativeFirst`           | 0.4.1      |
| `CmpGateOptions`         | `categoryMap`           | 0.4.1      |
| `FlagOptions`            | `exposure`              | 0.4.1      |
| `FlagOptions`            | `segments`              | 0.3.0      |
| `FlagOptions`            | `traits`                | 0.3.0      |
| `FlagOptions`            | `preferences`           | 0.4.1      |
| `FlagOptions`            | `bucketId`              | 0.4.1      |
| `FlagOptions`            | `groups`                | 0.4.1      |
| `FullOptions`            | `endpoint`              | 0.2.0      |
| `FullOptions`            | `autocapture`           | 0.2.0      |
| `FullOptions`            | `proxy`                 | 0.2.0      |
| `FullOptions`            | `plugins`               | 0.2.0      |
| `FullOptions`            | `pollMs`                | 0.2.0      |
| `FullOptions`            | `stream`                | 0.3.0      |
| `FullOptions`            | `flagsMaxAgeMs`         | unreleased |
| `FullOptions`            | `profilePatterns`       | 0.2.0      |
| `FullOptions`            | `bootstrap`             | 0.4.1      |
| `FullOptions`            | `segments`              | 0.2.0      |
| `FullOptions`            | `predictedTraits`       | 0.3.0      |
| `FullOptions`            | `subjectContext`        | 0.4.1      |
| `FullOptions`            | `onFlagsChange`         | 0.2.0      |
| `FullOptions`            | `onProfileChange`       | 0.2.0      |
| `FullOptions`            | `slots`                 | 0.2.0      |
| `FullOptions`            | `debugOverlay`          | 0.2.0      |
| `InitOptions`            | `propertyKey`           | 0.2.0      |
| `InitOptions`            | `consent`               | 0.2.0      |
| `InitOptions`            | `consentCategoryMap`    | 0.4.1      |
| `InitOptions`            | `endpoint`              | 0.2.0      |
| `InitOptions`            | `region`                | 0.4.1      |
| `InitOptions`            | `groupId`               | 0.4.1      |
| `InitOptions`            | `actor`                 | 0.4.1      |
| `InitOptions`            | `visitorToken`          | 0.3.0      |
| `InitOptions`            | `batchSize`             | 0.2.0      |
| `InitOptions`            | `flushIntervalMs`       | 0.2.0      |
| `InitOptions`            | `maxQueue`              | 0.2.0      |
| `InitOptions`            | `retry`                 | 0.2.0      |
| `InitOptions`            | `requestTimeoutMs`      | 0.2.0      |
| `InitOptions`            | `transport`             | 0.2.0      |
| `InitOptions`            | `storage`               | 0.2.0      |
| `InitOptions`            | `cookieDomain`          | 0.2.0      |
| `InitOptions`            | `cookieDays`            | 0.2.0      |
| `InitOptions`            | `consentCookie`         | unreleased |
| `InitOptions`            | `sessionTimeoutMs`      | 0.2.0      |
| `InitOptions`            | `sessionId`             | 0.4.1      |
| `InitOptions`            | `surface`               | 0.4.1      |
| `InitOptions`            | `app`                   | 0.4.1      |
| `InitOptions`            | `role`                  | 0.4.1      |
| `InitOptions`            | `sampleRate`            | 0.2.0      |
| `InitOptions`            | `respectGpc`            | 0.2.0      |
| `InitOptions`            | `debug`                 | 0.2.0      |
| `InitOptions`            | `logger`                | 0.2.0      |
| `InitOptions`            | `beforeSend`            | 0.2.0      |
| `InitOptions`            | `onError`               | 0.2.0      |
| `InitOptions`            | `onConsentChange`       | 0.2.0      |
| `InitOptions`            | `name`                  | 0.2.0      |
| `InitOptions`            | `maxAccountsPerDevice`  | 0.3.0      |
| `InitOptions`            | `remoteConfig`          | 0.2.0      |
| `InitOptions`            | `fetch`                 | 0.4.1      |
| `InitOptions`            | `onRequest`             | unreleased |
| `InitOptions`            | `onResponse`            | unreleased |
| `InitOptions`            | `requestId`             | unreleased |
| `InitOptions`            | `requestIdHeader`       | unreleased |
| `InitOptions`            | `validate`              | 0.4.1      |
| `InitOptions`            | `schemas`               | 0.4.1      |
| `InitOptions`            | `schemaVersions`        | 0.4.1      |
| `InterestOptions`        | `limit`                 | 0.4.1      |
| `InterestOptions`        | `minScore`              | 0.4.1      |
| `InterestOptions`        | `prefix`                | 0.4.1      |
| `LookalikeOpts`          | `subject`               | 0.4.0      |
| `LookalikeOpts`          | `consent`               | 0.4.0      |
| `LookalikeOpts`          | `scope`                 | 0.4.0      |
| `LookalikeOpts`          | `outcomes`              | 0.4.0      |
| `LookalikeOpts`          | `explain`               | 0.4.0      |
| `LookalikeOpts`          | `timeoutMs`             | 0.4.1      |
| `ProfileDocumentOptions` | `include`               | 0.4.1      |
| `ProfileDocumentOptions` | `keys`                  | 0.4.1      |
| `ProfileDocumentOptions` | `explain`               | 0.4.1      |
| `ProfileDocumentOptions` | `scope`                 | 0.4.1      |
| `ProfileDocumentOptions` | `interests`             | 0.4.1      |
| `ProfileDocumentOptions` | `lastEvents`            | 0.4.1      |
| `ProfileDocumentOptions` | `timeoutMs`             | 0.4.1      |
| `ProfileDocumentOptions` | `afterEvent`            | 0.4.1      |
| `ProfileDocumentOptions` | `waitMs`                | 0.4.1      |
| `RecommendOpts`          | `slot`                  | 0.3.0      |
| `RecommendOpts`          | `catalog`               | 0.3.0      |
| `RecommendOpts`          | `strategy`              | 0.3.0      |
| `RecommendOpts`          | `itemId`                | 0.3.0      |
| `RecommendOpts`          | `segmentId`             | 0.3.0      |
| `RecommendOpts`          | `candidateIds`          | 0.2.0      |
| `RecommendOpts`          | `candidates`            | 0.4.0      |
| `RecommendOpts`          | `wearer`                | 0.4.1      |
| `RecommendOpts`          | `seenIds`               | 0.2.0      |
| `RecommendOpts`          | `timeoutMs`             | 0.4.1      |
| `RecommendOpts`          | `filters`               | 0.3.0      |
| `RecommendOpts`          | `rules`                 | 0.3.0      |
| `RecommendOpts`          | `personalWeight`        | 0.4.1      |
| `RecommendOpts`          | `query`                 | 0.4.1      |
| `RecommendOpts`          | `searchId`              | 0.4.1      |
| `RecommendOpts`          | `offset`                | 0.4.1      |
| `RecommendOpts`          | `weights`               | 0.4.1      |
| `RecommendOpts`          | `scope`                 | 0.4.1      |
| `RecommendOpts`          | `preferences`           | 0.4.1      |
| `RecommendOpts`          | `session`               | 0.4.1      |
| `RecommendOpts`          | `limit`                 | 0.2.0      |
| `RecommendOpts`          | `purpose`               | 0.3.0      |
| `RecommendOpts`          | `client`                | 0.4.1      |
| `RecommendOpts`          | `fields`                | 0.3.0      |
| `RecommendOpts`          | `context`               | 0.4.1      |
| `RecommendOpts`          | `consent`               | 0.4.1      |
| `RegistryOptions`        | `token`                 | 0.4.1      |
| `RegistryOptions`        | `org`                   | 0.4.1      |
| `RegistryOptions`        | `base`                  | 0.4.1      |
| `RegistryOptions`        | `fetch`                 | 0.4.1      |
| `RemoteConfig`           | `enabled`               | 0.2.0      |
| `RemoteConfig`           | `disabledEvents`        | 0.2.0      |
| `RemoteConfig`           | `disabledSdkVersions`   | 0.2.0      |
| `RemoteConfig`           | `allowEvents`           | 0.2.0      |
| `RemoteConfig`           | `denyEvents`            | 0.2.0      |
| `RemoteConfig`           | `sampling`              | 0.2.0      |
| `RemoteConfig`           | `redact`                | 0.2.0      |
| `RemoteConfig`           | `sessionTimeoutSeconds` | 0.4.1      |
| `RemoteConfig`           | `urlStripParams`        | unreleased |
| `RemoteConfig`           | `batch`                 | 0.2.0      |
| `RemoteConfig`           | `endpoint`              | 0.2.0      |
| `RemoteConfig`           | `autocapture`           | 0.2.0      |
| `RemoteConfig`           | `plugins`               | 0.2.0      |
| `RemoteConfig`           | `purposes`              | 0.2.0      |
| `RemoteConfig`           | `slots`                 | 0.2.0      |
| `RemoteConfig`           | `maxAccountsPerDevice`  | 0.3.0      |
| `RemoteConfig`           | `pollMs`                | 0.2.0      |
| `RemoteConfig`           | `flagsStream`           | 0.3.0      |
| `RemoteConfig`           | `flagsMaxAgeMs`         | unreleased |
| `RemoteConfig`           | `sdk`                   | 0.2.0      |
| `RemoteConfig`           | `sdkVersions`           | unreleased |
| `RemoteConfig`           | `rightsPortal`          | 0.3.0      |
| `SendOptions`            | `actor`                 | 0.4.1      |
| `SlotConfig`             | `enabled`               | 0.2.0      |
| `SlotConfig`             | `type`                  | 0.3.0      |
| `SlotConfig`             | `message`               | 0.3.0      |
| `SlotConfig`             | `inbox`                 | 0.3.0      |
| `SlotConfig`             | `title`                 | 0.2.0      |
| `SlotConfig`             | `limit`                 | 0.2.0      |
| `SlotConfig`             | `candidates`            | 0.2.0      |
| `SlotConfig`             | `slot`                  | 0.3.0      |
| `SlotConfig`             | `strategy`              | 0.3.0      |
| `SlotConfig`             | `catalog`               | 0.3.0      |
| `SlotConfig`             | `itemId`                | 0.3.0      |
| `SlotConfig`             | `filters`               | 0.3.0      |
| `SlotConfig`             | `rules`                 | 0.3.0      |
| `SlotOptions`            | `lookup`                | 0.2.0      |
| `SlotOptions`            | `render`                | 0.2.0      |
| `SnippetOptions`         | `propertyKey`           | 0.2.0      |
| `SnippetOptions`         | `version`               | 0.2.0      |
| `SnippetOptions`         | `integrity`             | 0.2.0      |
| `SnippetOptions`         | `build`                 | 0.4.1      |
| `SnippetOptions`         | `init`                  | 0.2.0      |
| `SnippetOptions`         | `channel`               | 0.2.0      |
| `SnippetOptions`         | `cdn`                   | 0.2.0      |
| `SnippetOptions`         | `endpoint`              | 0.2.0      |
| `SnippetOptions`         | `nonce`                 | 0.3.0      |
| `SnippetOptions`         | `global`                | 0.3.0      |
| `TrackOptions`           | `role`                  | 0.4.1      |
| `TrackOptions`           | `forSelf`               | 0.4.1      |
| `TrackOptions`           | `recipient`             | 0.4.1      |
| `TrackOptions`           | `wearer`                | 0.4.1      |
| `TrackOptions`           | `groupId`               | 0.4.1      |
| `TrackOptions`           | `excludeFrom`           | 0.4.1      |
| `TrackOptions`           | `schemaVersion`         | 0.4.1      |
| `TrackOptions`           | `dedupeKey`             | unreleased |
| `WorkerOptions`          | `key`                   | 0.4.1      |
| `WorkerOptions`          | `endpoint`              | 0.4.1      |
| `WorkerOptions`          | `storage`               | 0.4.1      |
| `WorkerOptions`          | `consent`               | 0.4.1      |
| `WorkerOptions`          | `actor`                 | 0.4.1      |
| `WorkerOptions`          | `surface`               | 0.4.1      |
| `WorkerOptions`          | `appId`                 | 0.4.1      |
| `WorkerOptions`          | `allowEvents`           | 0.4.1      |
| `WorkerOptions`          | `locale`                | 0.4.1      |
| `WorkerOptions`          | `batchSize`             | 0.4.1      |
| `WorkerOptions`          | `maxQueue`              | 0.4.1      |
| `WorkerOptions`          | `maxEventAgeMs`         | 0.4.1      |
| `WorkerOptions`          | `requestTimeoutMs`      | 0.4.1      |
| `WorkerOptions`          | `remoteConfig`          | 0.4.1      |
| `WorkerOptions`          | `onError`               | 0.4.1      |
| `WorkerOptions`          | `fetch`                 | 0.4.1      |
| `WorkerOptions`          | `now`                   | 0.4.1      |
<!-- since:options:end -->

## Hooks

| Hook                       | Called with                            | Notes                                                                                                                               |
| -------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `beforeSend(event)`        | the wire event, after remote redaction | return the event (edited) to send it, `null` to drop it. A hook that throws drops the event and reports `onError({ kind: "hook" })` |
| `onError(err)`             | `{ kind, error, events?, requestId? }` | `kind` is `send`, `config`, `flags`, `hook`, …                                                                                      |
| `onConsentChange(state)`   | `{ analytics, personalization }`       | after every gate change and once at start                                                                                           |
| `onFlagsChange(flags)`     | `{ [key]: variant }`                   | when any variant changes (after consent, on each poll)                                                                              |
| `onProfileChange(profile)` | feature map                            | when watched features change                                                                                                        |
| `ready()`                  | promise                                | remote config loaded or 3 s passed                                                                                                  |

`instance.on("flags" | "profile" | "consent", fn)` subscribes the same events at runtime and returns the unsubscriber.

## Wrapping every request

Every request the SDK makes (`batch`, `config`, `flags`, `features`, `recommend`, `lookalike`,
`lookalikeScore`, `profile`, `preferences`, `messages` and `revoke`) goes through one internal path.
Pass `fetch` to replace the global fetch and `onRequest` / `onResponse` to watch it:

```ts
init({
  propertyKey: "bvp_...",
  consent: grantedGate,
  fetch: (url, init) => tracedFetch(url, init), // a test double, an instrumented fetch
  onRequest: (r) => log.debug(r.op, r.method, r.path, r.requestId),
  onResponse: (r) => metrics.timing(`bivrotha.${r.op}`, r.durationMs, { status: r.status }),
});
```

`RequestInfo` is `{ op, method, url, path, attempt, requestId, bytes? }` (`attempt` is 0 on the first
try of a batch and counts retries). `ResponseInfo` adds `status` (0 on a network error),
`durationMs`, `ok`, `willRetry` and `error?`. `requestId` is the answer's `X-Request-Id`, else the id
the SDK sent. A hook that throws is reported to `onError` as kind `hook` and never fails the request.

With `fetch` set nothing bypasses it, so `transport: "image"` is refused at init, and the page-hide
and revoke beacons are `keepalive` fetches. Without `fetch`, a `sendBeacon` or image-pixel send still
calls `onRequest`; there is no answer, so `onResponse` does not fire for it.

### Request ids

Each request carries a client-made id (`requestId` makes it; the default is a UUIDv7). The edge keeps
it, returns it in `X-Request-Id`, echoes it as `requestId` in every error body and stores it with the
request, so `GET /api/v1/requests?requestId=<id>&source=edge` finds a call you can see in your logs.

A custom request header makes a cross-origin request that is otherwise simple wait for a preflight,
and `sendBeacon` and an image pixel cannot set headers. So by default the id travels as the `rid`
query parameter on writes, beacons and pixels, and a plain GET (flags, features, profile) carries no
id at all; its answer still has the edge's `X-Request-Id`. A request that already preflights (it has
`If-None-Match` or a visitor token) carries the header. `requestIdHeader: true` sends the header on
every fetch.

The id surfaces on errors: `BivrothaError.requestId` is the body's `requestId`, else the answer's
`X-Request-Id`, else the id the SDK sent (a network error has no answer). `onError` receives it as
`requestId`, and the debug overlay shows the id of the batch beside each event with a copy button.

## Wire format

Each event is the edge envelope: `eventId` (UUIDv7), `eventName`, `schemaVersion: 1`, `occurredAt`,
`subject.propertyIdScoped` (anonymous id) and `subject.accountId` after `identify`, `purposes`
(`PURPOSE_ANALYTICS`, plus `PURPOSE_PERSONALIZATION` for events mapped to it in the remote config),
`context` (`pageUrl`, `referrer`, `locale`, `timezone`), `attributes` (yours, plus `$session_id` and
`$group_id`), `provenance` (`bivrotha-js` and its version). Delivery is at least once; the edge dedupes on `eventId`.

## Consent helpers (`@bivrotha/sdk/consent`)

Besides the CMP gates (`tcfGate`, `gppGate`, `onetrustGate`, …, `cmpGate`, `gpcActive`,
`setGpcPolicy`):

| Export                                 | Is                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `CmpApi`                               | type of a CMP global `cmpGate` reads: `has?(purpose)`, `onChange?(fn)` (returns unsubscribe)           |
| `LEGACY_CONSENT_GLOBALS`               | map of deprecated `consent` strings to the window globals they read (filled by `registerConsentAlias`) |
| `consentGlobals(s)`                    | globals read for a `consent` string: its registered alias, else `[s]`                                  |
| `registerConsentAlias(alias, globals)` | adds a `consent` string alias (integration packages use it)                                            |

## Integration adapters

Owner-product and vendor adapters live in `@bivrotha/sdk/integrations`, not the root entry:
`cookieMunchGate` (deprecated alias `cookiemonGate`, type `CookieMonApi`) and `bindAtlas` (types
`AtlasAuth`, `AtlasSession`). Importing it also registers the deprecated `consent` strings
`"cookiemunch"` / `"cookiemon"`. The script-tag build includes it. See
[the integration guides](https://bivrotha.com/docs/integrations).

## Identity semantics

- The anonymous id is created in memory at start and **stored only after analytics consent**
  (cookie or localStorage, per `storage`). Revoking consent deletes it and sends one `consent.revoke` event without an identifier store.
- `identify` attaches `accountId` to this and every later event in the page. The edge links the anonymous id and account id.
- `bindAuth(provider, instance, { groupPrefix? })` wires any identity provider that exposes
  `onAuthChange(fn)` (session `{ accountId, orgId? }` or null): sign-in calls `identify` and sets the
  `group_id` trait (`org:<orgId>` by default), sign-out calls `reset`. `legacyGroupPrefix` also
  sets `legacy_group_id` with an older prefix, so rules keyed on previously stored ids keep matching.
  `bindAtlas` is a deprecated alias of it.
- `alias(previousId)` tells the identity graph that `previousId` and the current subject are the same person.
- `group(groupId)` is sticky for the page; `reset()` clears it.
- `reset()` rotates the anonymous id and session and empties the queue. Use it on logout or account switch.
- Cross-subdomain: `storage: "cookie", cookieDomain: ".example.com"` gives every subdomain the same anonymous id.

## Typed events

One generated file types every call in the app, with no type parameter and no import:

```sh
npm i -D @bivrotha/cli
npx bivrotha login                                           # once
npx bivrotha generate --live --format ts-augment --out src   # writes src/bivrotha-events.d.ts
```

Keep the file inside a folder your `tsconfig.json` includes. It holds the `Events` type and a
`declare module "@bivrotha/sdk" { interface Register { events: Events } }` block, which the SDK
reads:

```ts
import { init, track } from "@bivrotha/sdk";

init({ propertyKey: "bvp_…", consent: "MyCmp" });
track("signup", { plan: "pro" });
track("sigup", {}); // compile error: unknown event
track("signup", { plan: 1 }); // compile error: wrong field type
```

The same file types `instance().track`, `createInstance()`, the `track` a plugin receives, and
`useTrack()` of `@bivrotha/react` and `@bivrotha/next`. `--register=@bivrotha/sdk,@bivrotha/node,@bivrotha/react-native`
adds a block for each package named (each must be installed), so a monorepo types its web app,
mobile apps and API from one file. Without the file nothing changes: any event name and
attributes compile.

`Events` is a type alias `{ [eventName]: { …fields } }`; a field is optional unless `required` in
its schema, and extra fields are errors unless the schema sets `additionalProperties: true`. To
type one instance only, pass the map yourself: `createInstance<Events>({…})`, `init<Events>({…})`
or `instance<Events>()`.

`npx bivrotha-events --api [out.ts]` is the older name of the same generator and still works. It
prints `bivrotha-events is now: bivrotha generate --live --format ts-augment` and uses the CLI when
it is installed. It signs in with your `bivrotha login` profile (`--profile <name>` picks one), or
with `BIVROTHA_TOKEN` (a `bvpat_…` token) and `BIVROTHA_ORG`. `BIVROTHA_API_URL` sets the
management API host; the default is `https://app.bivrotha.com`. Up to 0.4.0 the default was
`https://bivrotha.com`, which answers the same request today but is not an API host: set the
variable or upgrade. A failed request prints the URL it called, the status, the error code and the
request id. `--no-register` writes only the `Events` type.

### Typed flags

`bivrotha generate flags --live --property <id> --out src` writes `flags.ts`: the `FlagKey` union
and each flag's variant keys and value type, merged into `Register["flags"]`. After that
`flag("checkuot")` is a compile error, `flag("checkout")` resolves to that flag's variants, and
`flagValue("checkout_limits", fallback)` takes and returns the flag's value type. `flagValue<T>()`
with a type of your own stays available while no flags file is in the project.

### Checking events in development

`validate: "warn"` checks each tracked event against its JSON Schema and logs one warning that
lists the wrong fields. The event is always sent; nothing is blocked or changed. It is off by
default, and the checker is loaded only when the option is set.

```ts
// bivrotha generate --live --format ts-augment --validators --out src
import { schemas } from "./events.validators";

init({
  propertyKey: "bvp_…",
  validate: process.env.NODE_ENV !== "production" ? "warn" : false,
  schemas,
});
track("signup", { plan: 1 }); // [bivrotha] "signup" does not match its schema: $.plan: expected string
```

## Multiple instances and SSR

```ts
const shop = createInstance({ propertyKey: "bvp_shop", consent: gate });
const blog = createInstance({ propertyKey: "bvp_blog", consent: gate, name: "blog" });
```

Each instance has its own queue, anonymous id, config and plugins; `name` keeps their storage keys apart
(`bvr_blog_aid`, `bvr_blog_q`). Two live instances with the same `name` (or both without one) would
share those keys, so the second `createInstance` throws until the first is `destroy()`ed (`init`
replaces the default instance, which frees its name).

On the server, `import "@bivrotha/sdk"` resolves to a separate no-op build (`dist/server.js`, also
`@bivrotha/sdk/server`) through the `node`, `react-server`, `worker`, `workerd` and `deno` export
conditions; bundlers targeting the browser take the `browser` condition and get the full SDK. The
no-op build exports the same API without the browser code: tracking does nothing, `flag` resolves
to the fallback, `features` to `{}` and `recommend` to `[]`. The browser build also stays inert when
there is no `window`.

## Offline queue

Events are kept in memory and, once analytics consent is granted and `storage` is `cookie` or
`localStorage`, mirrored to localStorage (`bvr_q`) so they survive reloads. The queue holds at most
`maxQueue` events (oldest dropped). While `navigator.onLine` is false nothing is sent; the queue drains on
the `online` event. When the page is hidden, the queue is sent with `sendBeacon`.

## Typed read results

`lookalike`, `lookalikeScore`, `profileDocument` and `preferences.*` return types generated from the edge OpenAPI (`components.schemas`), the same in `@bivrotha/sdk`, `@bivrotha/node` and `@bivrotha/react-native`: `LookalikeResponse`, `LookalikeScoreResponse`, `Profile`, `Preference`, `Preferences` (alias `PreferencesDocument`) and `PreferencesCleared`. The answer of a lookalike is a union on `status`, so a check narrows it:

```ts
const r = await bivrotha.lookalike({ landingPage: "/sale" });
if (r.status === "ok")
  console.log(r.conversion?.rate); // number | undefined
else console.log(r.status); // "insufficient_support" | "no_consent" | "index_building": no numbers
```

`r.status === "nope"` does not compile. The types are regenerated by `node tools/sdk-gen/index.mjs` (`--check` in CI), so a field added to the API reaches the SDKs without a hand edit.
