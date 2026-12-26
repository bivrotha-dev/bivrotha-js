# Changelog

All notable changes to this SDK. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/) (see STABILITY.md).

## [Unreleased]

### Removed

- **Breaking.** Feature flags and experiments are gone from the SDK: `flag`, `flagValue`, `flags`, `flagSync`, `flagValueSync`, `flagsReady`, `exposed`, the options `stream`, `flagsMaxAgeMs`, `predictedTraits`, `subjectContext`, `segments`, `onFlagsChange` and `bootstrap.flags`, the `"flags"` event of `on()`, the flag types and `Register["flags"]`, the flag bindings of the Vue and Svelte exports, the `@bivrotha/sdk/flags` entry and the `bivrotha.flags.global.js` add-on.

### Migration

- Use a feature flag product (any OpenFeature provider, for example) for flags and experiments; keep `identify` in both with the same subject. `$exposure` can still be tracked as an ordinary event.

## [0.5.0] - 2026-12-22

The deprecation-notice period and the release-candidate week were waived for this pre-1.0 release; see Migration.

### Added

- Opt-in helpers, `import { ... } from "@bivrotha/sdk/helpers"` (own file, nothing added to core or full): `captureClickIds`/`getClickIds`/`parseClickIds` (gclid, fbclid, msclkid and the other ad click ids of the landing URL, first and last touch), `outboundLinks`, `downloads` and `elementViews` capture plugins, `onView`, `loadWhenConsented(client, purpose, src)`, `isBot`, `normalizeEmail`, `normalizePhone`, `hashIdentifier` (SHA-256 of the normalized value) and `scrubPii`.
- Vue and Svelte parity: `createBivrothaVueComponents(vue)` from `@bivrotha/sdk/vue/components` (`ConsentGate`, `v-track-view`, `v-track-click`) and `trackView`, `trackClick`, `consentGranted` from `@bivrotha/sdk/svelte/actions`.
- Prediction names (PF-90): an entry of `profile.predictions` carries `trait` (`predicted.<model>`, what audiences and flag rules read) and `aspect` (the standard aspect the model fills, or null).
- Referral section (MK-58): `ProfileSection` and the list of section names take `referral`, so `include: ["referral"]` returns who referred the person and what the people they referred did (server credentials only).
- The current visit (RC-67): `recommend()` sends the last 20 item events `track()` saw (viewed, added_to_cart, saved, offer_made, searched; kept in sessionStorage) as `context.events`, only for a visitor who allows personalization and never over a `context` of your own; `rules.sessionBlend`, reason code `session` and source `request_context`. The lookalike `context` takes `landingCategory`, `landingItemId` and `landingOwner` (RC-98) and the events `saved`, `offer_made`, `followed_owner` and `filtered` with `owner`, `category`, `brand`, `size`, `priceMin` and `priceMax` (RC-99).
- Exposure epoch (AJ-83): a flag's `epoch` (raised each time an experiment on it starts or resumes) is part of the exposure memory's key, so a new epoch sends each `$exposure` again.
- Vector search (RC-62): `recommend` takes the strategy `visually_similar` (reason code `visually_similar`), `vector` (`{ space?, values?, text? }`: search by photo or by words), `weights.vectors` and `rules.vectorBlend`; the answer's `fallback` may be `no_vector`.
- Touch events (MK-53): `touch(type, id, { campaign, meta })` records a touch of a declared touch type (a partner, a referral or affiliate code, a creator link) that attribution credits for the type's lookback; `touchAttrs` builds the attributes and `TOUCH_ID_MAX` (256) is the longest id.
- Profile read option `networkRecency` (`7d`, `30d`, `90d`) drops network interests whose newest signal is older (PF-36).
- Cancel an order (MK-69): `commerce(instance).orderCancelled(orderId, { reason, cancelledBy })` sends `order_cancelled`; the order's conversions leave revenue, attribution and recommendation signals.
- In-app messages carry `recommendations` (MK-88): per `data` key the `{recId, strategy, slot?}` of the recommend answer the journey send resolved, so a click can be reported with its `recId`.
- Paging and blending (RC-50, RC-58): `recommend` takes `paging`, `cursor` and `mix` (`RecommendMixEntry`); the answer carries `nextCursor` and `mix` (`RecMixServed`) and each item its own `strategy` (the component that supplied it in a blend). `recommendPages(opts)` yields every page of one ranked list by following `nextCursor`. A cursor call carries no `subject`.

### Changed

- `RecommendReason.interaction` and the `filters` documentation for `interactedOnly`, `seenWithinDays` and `purchasedWithinDays` (RC-59): only what the person viewed, saved or made an offer on, and how far back it counts.
- Size budgets: the first download (core.js with its static chunks) stays at 7 KB, asserted in `scripts/build.mjs`. The totals follow the measured feature set: core with its lazy chunks 28 KB, full with lazy chunks 58 KB, full single file 46 KB, features 6 KB, worker 35 KB, script tag core 36 KB, script tag 47 KB; root type declarations 300 KB.
- Earlier in this cycle the size budgets were the plan's again (core 7 KB with `coreLimit` 7 KB in `scripts/build.mjs`, full and full single file 20 KB, features 3 KB, worker 9 KB, script tag core 9 KB, script tag 16 KB); the earlier raises are withdrawn. The network half of the client (batch send, remote config, consent calls, page-hide send) is the lazy chunk `core/delivery`; the http path and the beacon stay in the core chunk so the consent.revoke notice leaves in the same tick. `refund`, `touch` and their attribute builders are exports of the default entry (and the server entry), no longer of the core entry. Measured core with static chunks: 15.9 KB gzip (was 21.1 KB), still over budget; the build and size steps are red until the client is split further.
- The offline queue is per tab (DX-34, DX-Q5): each tab mirrors its queue to its own key `bvr_q.<tabId>` (`{ at, items }`) and writes no other tab's key, so a tab can no longer erase another tab's unsent events. A tab holds a Web Lock for its lifetime; when a tab starts, and every 60 s while visible, it adopts the events of every `bvr_q.<id>` whose tab lock is free (without Web Locks: whose `at` is older than 5 minutes) and the shared `bvr_q` key of 0.4 and older, deduped by `eventId`. `reset()`, a consent revoke and a `wrong_region` stop remove every `bvr_q*` key and tell the other tabs on a BroadcastChannel to empty their memory. Code that read `localStorage.bvr_q` directly must read the `bvr_q.*` keys. `destroy()` leaves what is queued for the next instance to adopt, and `ready()` waits for that adoption.
- `onError` gets kind `queue_overflow` (`events` = number dropped) when a full queue drops its oldest events, once per flush window, and kind `storage` when a custom store throws or rejects.
- `debugOverlay` now defaults to off (DX-27). `?bv_debug=1` alone no longer opens the overlay: enable it with `debugOverlay: true` in code, remote config `debugOverlay: true`, `localStorage.bv_debug = "1"` or a signed link (`?bv_debug=<token>` from `POST /api/v1/properties/{id}/debug-links`); `"signed"` accepts only the link. The overlay is built with `createElement`/`textContent` and a constructable stylesheet (CSSOM where a browser has none): no `innerHTML`, no inline `<style>`, so it needs neither a Trusted Types policy nor `style-src 'unsafe-inline'`.
- A remote config `endpoint` is honoured only when its origin is in `allowedEndpoints` (default: the origin of the configured `endpoint`, `proxy` or `region`); otherwise the configured endpoint stays and `onError` gets kind `endpoint` once (DX-26). `onError` also gets kind `csp` when the page's Content-Security-Policy blocks the endpoint or the SDK script.
- `recommend()` follows one rule for failures (RC-79). One attempt, its own timeout (`timeoutMs` 20 to 60000, else the new init option `recommendTimeoutMs`, default 300 ms), never retried. A 429, a 5xx, a timeout and a network error no longer throw: the call resolves an empty list with `fallback: "unavailable"`, `personalized: false` and `error: { status, code }` (status 0, code `timeout` or `network_error`), and the failure goes to `onError`. A 400, 401, 403, 404, 413 and 421 still throw. `throwOnError: true` (init option or per call) restores throwing for everything. The request carries `timeoutMs` 50 ms shorter than the SDK's own, so the edge's deadline answer (`fallback: "deadline"`) arrives first; a call that sets `timeoutMs` is a POST. Behaviour change: a caller that relied on the exception for an outage sets `throwOnError`.

### Added

- Storage as an adapter (DX-19): `storage` takes a `Store` (`get`, `set`, `remove`, optional `keys(prefix)`) or an `AsyncStore` (the same with promises) as well as a kind; the new `queueStorage` option places the offline queue (a kind, a store, or `false`); `cached(store, keys)` is the write-through memory cache the client reads an async store through (events tracked before it has read are held and take the stored anonymous id; `ready()` waits; a failure is `onError` kind `storage`). New entry `@bivrotha/sdk/storage`: `indexedDbStore(dbName)`, `webExtensionStore(area)`, `asyncStorageStore(obj)` and `cookieStore`. The loader snippet's `channel: true` is skipped when `init.storage` is not a string.
- `storage: "indexedDB"` / `queueStorage: "indexedDB"` (DX-34): the queue in database `bivrotha`, one record per event, with room for 5000 events (`maxQueue` default 5000, ceiling 20000 whatever the storage); where IndexedDB is unavailable the queue stays in localStorage.
- `@bivrotha/sdk/worker` gains `createWorkerInstance` (DX-20): the DOM-less page SDK for web workers, service workers and extension background workers (events, consent via `staticGate`, remote config, flags, features, recommendations, preferences and messages), whose `flush()` drains the queue in order, leaves no timer and returns `{ sent, pending }` with the usual receipts; `staticGate(state)` with `set()`; the `context` init option (fields merged into every event's `context`). See `docs/workers.md`.
- One client interface (DX-44): `Instance` extends `BivrothaClient`, the contract the browser, React Native and Node clients share (`sdk/client-interface.ts`; types only, copied to `src/core/client.gen.ts`). New `instance.setConsent(purposes)` (grants exactly the listed purposes and denies the rest; works when the instance has no `consent` option, which now uses the built-in `manualGate()`; with a CMP gate it logs a warning and does nothing) and `instance.consentState()` (the same as `consent()`). `manualGate()` and `ManualGate` from `@bivrotha/sdk/consent`; type `BivrothaClient`.
- `explainLocale` on `profile` and the profile options (PF-103): with `explain: true`, each explained value also carries `reasonText` and `reasonKind` in that locale.
- Property scope (EV-76): `identify(ids, traits, { scope: "property" })` keeps the value for this property only, and `profile({ property: "self" })` reads each trait as this property holds it.
- `storedConsent(local?)` (CS-12): a consent gate fed by the consent stored for the signed-in person, so one answer holds on every device (`init({ consent: storedConsent(cmpGate), visitorToken })`). A denial anywhere wins; an unreadable document leaves what was known. `registerConsentGate`, `STORED_CONSENT_REFRESH_MS`; `consent: "stored"` works once `storedConsent` is imported. Types `StoredConsent`, `StoredConsentSource`; `ConsentGate` has the optional `bind`, `refresh`, `clear`, `unbind`.
- `recordConsent` option (CS-27): the SDK writes the visitor's answer with `PUT /v1/consent/self` (public key) before the first batch and withdraws with `DELETE /v1/consent/self`, instead of the `consent.revoke` event.
- `reset()` on a shared device (CS-14): clears the stored consent gate, drops a static `visitorToken` option (a function token is asked for again) and cached documents, and fires `onConsentChange`. No `consent.revoke` event is sent for the reset itself. Your own CMP keeps its answer; reopen its banner with its own call.
- `RemoteConfig.consent.currentNotice` (CS-Q7): the consent notice version in force for the property, served in the remote config; record consent under it.
- A partial consent withdrawal (CS-35): the client sends a `consent.revoke` notice naming just the purposes that were granted and are now denied, and drops only the queued events whose purposes are all denied now (`Queue.purge(denied)`) instead of the whole queue; withdrawing analytics or leaving granted still purges everything and sends the all-purposes notice. The edge applies the notice as a real revoke of this anonymous id.
- `allowedEndpoints` init option, `SdkError` kinds `endpoint` and `csp`, the internal event `$sdk_endpoint_rejected` `{ host, reason }`, `RemoteConfig.debugOverlay`, and the loader snippet option `trustedTypesPolicy` (default `"bivrotha"`): the snippet and the core build's add-on loader create one Trusted Types policy that accepts only the pinned CDN prefix. The npm bundle creates no policy.
- Flags level 4: `prerequisites` (flags that must serve a listed variant to the same visitor before a flag's rules run) and `exclusion` (the range of an exclusion group a flag owns): the evaluator reads the other flags of the document, records no exposure for a prerequisite, and serves the default when one is not met or a flag is outside its range. `evaluateWith(flag, ctx, flags)` takes the flag set, `evaluateIn(flags, key, ctx)` evaluates by key; `FLAGS_SDK_LEVEL` is 4, so a flag marked `min_sdk` 4 is served only by this release. Types `Prerequisite`, `Exclusion`, `FlagSet`; `MAX_PREREQUISITE_DEPTH`.
- Flag usage (AJ-75): while the visitor has granted the analytics purpose the SDK counts the flag variants it serves and sends the counts, with no subject and no attribute, to `POST /v1/flags/usage` at most once a minute and when the page is hidden. `FLAGS_USAGE_FLUSH_MS`, `FLAGS_USAGE_MAX_ROWS`; the flags module's `flushUsage()`.
- `surface` is any word of 1 to 32 characters (a-z, 0-9, `_`, `-`), not only web, extension or desktop: set it in `init` or per call (`track(name, attrs, { surface })`), and `recommend({ surface })` sends it to the edge (MK-86).
- Version guidance: after the remote config loads the SDK compares its version with `sdkVersions["bivrotha-js"]` and logs one `sdk_below_min_supported` warning or one `sdk_update_recommended` line per process, with the entry's message and the stability page; sending is never stopped. `client.sdkStatus()` (also on the instance) returns `{ name, version, status, minSupported, recommended }`. `RemoteConfig.sdkVersions`; types `SdkStatus` and `SdkVersionGuidance`.
- Flags level 3: `bucket_by: "group:<kind>"` (everyone in a group gets one variant; the groups come from `group(id, { kind })` and the `groups` option of `flag()`; a person with no group of the kind gets the default and no exposure; the `$exposure` event carries `group_kind` and `group_id`), the rule operators `semver_gte`, `semver_lt`, `semver_eq`, `before` and `after`, and the `min_sdk` marker: a flag above `FLAGS_SDK_LEVEL` (3) serves its default and is logged once. `parseSemver` is exported.
- `flagsMaxAgeMs` init option (and remote sdk-config field): a flag document older than this (default 30000, at least 5000, 0 = never) is revalidated in the background with its ETag on the next flag evaluation or when the tab becomes visible again; `onFlagsChange` fires when it changed. Idle pages make no request and the open stream is not interrupted.
- `421 wrong_region` stops the client (CS-56): the queue is purged, `track`, `identify` and `flush` do nothing, `status()` answers `"wrong_region"`, `wrongRegion()` answers `{ region, edgeRegion, endpoint }` and `onError` is called once with `kind: "wrong_region"`, `region` and `endpoint`. The halt is kept in `sessionStorage` for one hour, so a new page of the tab sends nothing. The SDK never follows `endpoint`; set `region`. New types `ClientStatus` and `WrongRegion`; `SdkError` has `region` and `endpoint`.
- Flags without waiting (DX-25): `bootstrap: { flags, features }` on `init`, `flagSync`, `flagValueSync`,
  `flagsReady` and `featuresSync`. `flags` is the rule set a server passes (evaluated here, one
  `$exposure`) or a `{ key: variant }` map; `features()` and `profile()` answer from
  `bootstrap.features` until the first network answer. The last rule set is kept under `bvr_flg`
  while personalization is granted and removed on revoke and `reset()`. With `bootstrap.flags` the
  flags module loads at `init` (about 3 KB), not on first use. New types `FlagsDocument`, `Flag`,
  `FlagOptions`.
- `@bivrotha/sdk/svelte`: `resultStore` (`{ data, status, error }` over one async read, with
  `refresh()` and `pending()`), `flagResultStore`, `flagValueStore`, `profileResultStore`,
  `recommendationsResultStore`, `messagesStore` and `preferencesStore`; `flagStore` starts from the
  value `flagSync` holds. `@bivrotha/sdk/vue` adds `useFlagResult`, `useFlagValue`,
  `useFlagValueResult`, `useProfileResult`, `useRecommendationsResult`, `useMessages` and
  `usePreferences`.
- Options `fetch`, `onRequest` and `onResponse` (DX-18): every request goes through one path. With
  `fetch` set nothing bypasses it (the beacon transports become `keepalive` fetches, `transport: "image"`
  throws at init, the flag stream is not opened). Types `RequestInfo` and `ResponseInfo`.
- Request ids (DX-92): each request carries a client id (option `requestId`, default a UUIDv7), as
  the `rid` query parameter on writes, beacons and pixels or as `X-Request-Id` with `requestIdHeader: true`.
  `BivrothaError.requestId` and `onError`'s `requestId` carry it (the body's, else the answer header's,
  else the one sent); the debug overlay shows each batch's id with a copy button.
- The remote config's `urlStripParams` (the property's event policy; case-insensitive names): the parameters are removed from `context.pageUrl` and `context.referrer`, in the query and in a `key=value` fragment, before an event is sent, so a reset token or a sign-in code never leaves the page. The edge removes the same ones. `stripUrlParams(url, names)` is in `core/url-strip`.
- `recommend()` sends `GET /v1/recommend` when it sends no subject (no personalization consent) and every option fits a query (slot, catalog, strategy, itemId, segmentId, limit, fields, and the filters categories, brands, owners, priceMin, priceMax, currency, locale, inStock); the answer is the same for everyone, so a browser or CDN keeps it for 60 seconds and the widgets' anonymous rails become CDN hits. Candidates, seenIds, rules, weights, a purpose or a subject keep it a `POST`. Every recommend call sends `X-Bivrotha-Client: sdk/<version>` (option `client` names another caller, such as `widgets`); the edge allows the header in CORS preflights. Exports `recommendQuery` from `@bivrotha/sdk/features`.
- `track(name, attrs, { dedupeKey })` (EV-18): one fact, one event whichever system reports it. The key travels in the event envelope; the first event with it is stored and later ones come back `duplicate` (reason `dedupe_key`).
- `@bivrotha/sdk/aspects/<domain>`: one type-only module per aspect domain with the value type of every key (`import type { ApparelAspects } from "@bivrotha/sdk/aspects/apparel"`; `{ "apparel.top_size": "m" } satisfies ApparelAspects`), and `@bivrotha/sdk/aspects/index` with `AspectValues`, the intersection of all of them (opt in: the type checker pays for every key). `AspectKey`, `AspectDomain` and `AspectTraits` do not change. The cost is measured and stated in docs/sdks.md.
- `preferences.add(key, entries, {ttlDays})`, `preferences.remove`, `preferences.hide(ids)` (also exported as `hide`) and `preferences.hiddenItems({cursor, limit})` (PF-73, PF-75): list preference entries carry their own `weight`, `expiresAt` and `note`; a list past its cap is truncated and the answer's `warnings` has a `truncated` entry. Types `PreferenceEntry`, `TruncatedWarning`, `HiddenItemsPage`.
- Init option `consentCookie` (`true` = `bvr_consent`, `bvr_<name>_consent` for a named instance, or a cookie name): the granted purposes are written to a first-party cookie as short names, comma separated, at init and on every consent change, and the cookie is deleted when nothing is granted. It holds no identifier and works with any `storage`. `cookieDomain` and `cookieDays` apply. `@bivrotha/react`, `next`, `vue`, `svelte` and the loader snippet pass it through.
- `@bivrotha/sdk/core` exports `canonicalPurpose` and `PURPOSES`.
- Region policy in remote config (CS-5, CS-6): `RemoteConfig.consent` (type `RemoteConsent`), added by the edge to `GET /v1/sdk-config` per request and never cached. `gpcDenies(purpose)`, `dntDenies(purpose)` and `setDntPolicy(on, removes?)` are exported; `setGpcPolicy(policy, removes?)` takes the purposes the signal removes. `navigator.doNotTrack === "1"` is honoured with the region's `dntRemoves` where the region honours DNT (it was ignored before).
- `regionConsent` init option (CS-1): read the region's policy before the banner is answered, so an unanswered banner counts as granted for the region's `defaultPurposes` in an opt_out region. Off by default; nothing leaves the page before consent unless you turn it on.
- `flush()` resolves with a `FlushResult` (`accepted`, `quarantined`, `rejected`, `receipts`, `requestIds`, `sent`, `pending`, `reason?`): one `Receipt` per event (`eventId`, `status`, `reason?`, `fields?`, `requestId?`; the edge's statuses plus `dropped` and `unknown`). `flush({ wait: "delivered", timeoutMs })` uses fetch, joins a send in progress, sends batches until everything queued at the call is answered and resolves at the timeout with `pending > 0`. It never rejects; `reason` is `no_consent`, `offline`, `timeout` or `disabled`. `onError` carries `status`, `code`, `requestId` and `eventIds` for a failed send. New types `Receipt`, `ReceiptStatus`, `FlushResult`, `FlushOptions`.
- Init option `disabled: true`: no storage, network, listeners, overlay, plugins or autocapture; every call is a no-op and reads return their fallback.
- `@bivrotha/sdk/testing`: `memoryEdge()` and `createTestInstance()` (`instance`, `edge`, `tracked`, `expectTracked`, `expectNotTracked`), named like `@bivrotha/node/testing`. `test: true` logs once at `info`.
- `diagnostics()` on the instance, as a bare function and as `bv.diagnostics()`: version, endpoint, consent, queue, last send, last error, config state and loaded modules, with no network call and no event payloads. The `?bv_debug=1` overlay shows the same Status block. New types `Diagnostics` and `InstanceDiagnostics`.

### Changed

- Behaviour change (CS-5): Global Privacy Control no longer denies every purpose. With `navigator.globalPrivacyControl` true the SDK denies only the purposes the visitor's region removes for GPC (advertising, research and clean_room by default, the same as the edge), where the region honours it; analytics and on-site personalisation follow your banner, so a visitor with GPC who granted analytics now sends analytics events. An explicit `respectGpc` (true, false or a predicate) wins over remote config and keeps the older rule: `true` denies every purpose while GPC is on. Ship as a minor version.

### Removed

- The undocumented `createTracer` and the `trace` field of the lazy modules' contexts (never exported from any entry point). The `Trace` type moved to `core/types`.

### Migration

- `recommend()` no longer throws on 429, 5xx, timeout or network error: check `fallback === "unavailable"`, or set `throwOnError: true` to keep the exception.
- To keep the debug overlay, set `debugOverlay: true` (`?bv_debug=1` alone no longer opens it).
- If remote config points the SDK at another origin, list it in `allowedEndpoints`.
- Global Privacy Control now denies only the purposes your visitor's region removes for it, not every purpose: review your consent handling if you relied on the old behaviour.

## [0.4.1] - 2026-12-19

### Added

- Delivery holds back while the edge reports `RateLimit-Remaining: 0` and after a `429`, for `Retry-After` (or `RateLimit-Reset`) seconds, instead of sending into a refusal.
- `track(name, attrs, { excludeFrom })` (MK-104): keeps one event out of popularity, co_purchase,
  reputation, lookalike_outcomes or predictions; the event is still stored. New types
  `ExcludeFrom`, `TrackOptions`.
- `@bivrotha/sdk/worker`: `createWorkerClient` for a browser extension's service worker (no
  `window`, `document` or `localStorage`, no auto-capture; async storage you pass in; nothing stored
  or sent before consent; `onAlarm` flush). Size budget 5 KB gzip.
- Every batch carries `sentAt`, stamped when it is sent (not when it was queued).
- `maxEventAgeMs` (default 30 days) and `droppedExpired()`: events the edge would refuse as
  `max_age` are dropped at flush and counted.
- `recommend()` returns the whole response on the items array: `recs.items`, `recs.recId`,
  `recs.strategy`, `recs.slot`, `recs.variant`, `recs.fallback`, `recs.personalized` and
  `recs.removed` read the same as in the Node SDK, and `for (const i of recs)` / `recs.map` still
  work. The extras are not enumerable: `JSON.stringify(recs)` and `structuredClone(recs)` give the
  plain array, so read `recs.recId` before serialising. New type `RecItems`.
- `@bivrotha/sdk/template`: the slot card template function (`renderTemplate`), used by
  `@bivrotha/widgets`.
- Slots (`data-bv-slot`) whose items carry a `recId` also send `recommendation_shown` and
  `recommendation_clicked` beside `slot_viewed` / `slot_clicked`, so slot templates show up in the
  strategy report like the widgets do.
- `Register`: one generated file types every call with no type parameter. A
  `declare module "@bivrotha/sdk" { interface Register { events: Events } }` block types `track`,
  `instance()`, `init()`, `createInstance()`, the `track` of a plugin (`PluginHost`) and the
  wrappers (`useTrack` of `@bivrotha/react` and `@bivrotha/next`). New types `Register`,
  `RegisteredEvents`, `TrackFn` (now exported from the core types too). Without the block nothing
  changes: any event name and attributes compile.
- Typed flags: `Register["flags"]` (written by `bivrotha generate flags`) types the key and the
  variant of `flag()` and the key and value of `flagValue()`; `flagStore` and `useFlag` check the
  key. New types `RegisteredFlags`, `FlagKey`, `FlagVariant`, `FlagValue`.
- `validate: "warn"` and `schemas` options: each tracked event is checked against its JSON Schema
  (`bivrotha generate --validators`) and the field errors are logged. The event is always sent.
  Off by default; the checker is a lazy chunk, so the default bundle is unchanged.
- `bivrotha-events`: `--register[=pkg,pkg]` (default `@bivrotha/sdk`) and `--no-register`;
  `--profile <name>`; follows `X-Next-Cursor`, so a plan of more than one page is complete.
- `@bivrotha/sdk/codegen`: `eventMapSource(schemas, typeName, { register })`, `registryRows()`,
  `DEFAULT_API`, `eventsCli()`.
- `dist/full.single.js` (export `@bivrotha/sdk/full.single`): the full entry as one self-contained
  file, with the lazy modules (features, flags, slots, debug overlay) inlined. Copy that one file to
  your own host or first-party proxy path; `dist/full.js` still needs its `./chunks/` folder. Its SRI
  hash is `files["full.single.js"].integrity` in `dist/manifest.json`, and it has a size budget.
- `dist/bivrotha.core.global.js`: a small script-tag build (collection, consent, identify,
  autocapture, plugins). Flags, features, slots and the debug overlay load as separate
  `bivrotha.<name>.global.js` add-on files on first use, each pinned with an SRI hash embedded in the
  core file; `bv.load("integrations")` adds the deprecated adapters. `bivrotha.global.js` is unchanged
  (all in one file), so pinned snippets keep working. `loaderSnippet({ build: "core" })` picks the
  core file (default `"full"`; not with `channel`). The manifest lists all six script-tag files.
- `dist/manifest.json`: per ESM entry `chunks`, `lazyChunks`, `totalBytes`, `totalGzipBytes`,
  `totalWithLazyBytes` and `totalWithLazyGzipBytes` (what a page downloads, chunks included), a
  top-level `chunks` map with the size and SRI hash of every chunk, `types` (declaration files and
  bytes each export reaches) and `typesBudget`. The build fails when `core.js` with its static chunks
  is over its gzip budget, or when the root type graph is over 60000 bytes.
- `@bivrotha/sdk/aspects`: the aspect key types (`AspectKey`, `AspectDomain`, `AspectTraits`).
- Source maps (linked, with sources) for every `.js` file, including chunks and the script-tag files.
- Two copies of the SDK: an instance whose `name` is already held by another copy of the package
  throws `two copies of @bivrotha/sdk are loaded (<a> and <b>); dedupe so the framework packages and
  your app resolve one copy`. The registry on `globalThis` now maps name to SDK version.
- Docs: loader-and-csp.md covers self-hosting under a strict CSP (single file, `dist/` folder, script
  tag), the core script-tag build, bytes versus totals and the type budget, and states that
  `bivrotha.global.js` is one file that loads nothing else, with the release-channel and overlay rows
  of the CSP table.

### Changed

- A secret key (`bvk_`) or management token (`bvpat_`) passed as the property key is refused with the error code `secret_key_in_client`; a key that does not start with `bvp_` logs one warning, `propertyKey should start with bvp_`. The key is never printed. Docs and examples spell the keys `bvp_...` (public), `bvk_...` (secret) and `bvpat_...` (management).
- Feature-key examples use `features(["affinity:*", "intent"])` and a result like `{ "affinity:commerce.fashion": 0.7, intent: 2 }` instead of `interest.*`, which the edge never served. Glob rule: `*` matches any run of characters, including `/`, `.` and `:`.
- Docs: the full-bundle size budget (full with lazy chunks) is 20 KB gzip since 0.4.0, as
  `.size-limit.json` and `dist/manifest.json` (`budget`) say. The 0.3.0 entry below and
  docs/sdks.md said 16 KB; 16 KB is the script-tag budget. The budget tables in the docs are now
  generated from `.size-limit.json`.
- `engines.node` is `>=20`: the minimum for the `bivrotha-events` command and the build tooling
  (the SDK itself runs in the browser).
- `bivrotha-events` is now an alias of `bivrotha generate --live --format ts-augment` (it says so
  on stderr). With `@bivrotha/cli` installed it uses your `bivrotha login` profile and the CLI
  writes the file; without it, it works as before from `BIVROTHA_TOKEN` and `BIVROTHA_ORG`.
- The generated file now sets `Register["events"]` by default, so the bare `track` is typed once
  the file is in the project. `--no-register` keeps the old output (the `Events` type only).
- Every JS file now ends with a `//# sourceMappingURL=` comment, so the SRI hash of every file of
  this release differs from what the same code would have hashed to before: re-read the hashes from
  the new `dist/manifest.json` (the loader snippet generator does).
- `createClient` (not only `createInstance`) claims the instance name, so the default-instance
  `@bivrotha/sdk/core` entry and a second client of the same name now clash too. `destroy()` frees it.
- `@bivrotha/react`, `@bivrotha/next`, `@bivrotha/vue` and `@bivrotha/svelte` take this package as a
  peer dependency (`>=0.4.0 <1`); see their changelogs.

### Fixed

- `bivrotha-events --api` defaulted to `https://bivrotha.com`; the default is now
  `https://app.bivrotha.com`, like the CLI, the Node admin client and the MCP server.
  `BIVROTHA_API_URL` still overrides it. A failed request prints the URL, the status, the error
  code and the request id. The header comment named the token prefix `bvr_pat_`; tokens are
  `bvpat_`.

### Breaking (types only)

- `AspectKey`, `AspectDomain` and `AspectTraits` are no longer exported by `@bivrotha/sdk` or
  `@bivrotha/sdk/server`: the 580 KB of declarations they need were part of every project that
  imported the root. Import them from the new subpath: `import type { AspectKey } from
  "@bivrotha/sdk/aspects"`. Nothing changes at run time.

### Migration

- Aspect types: change `import type { AspectKey } from "@bivrotha/sdk"` to
  `import type { AspectKey } from "@bivrotha/sdk/aspects"` (the same for `AspectDomain` and
  `AspectTraits`).
- Framework packages: install `@bivrotha/sdk` yourself next to the binding (`npm i @bivrotha/sdk
  @bivrotha/react`), and keep one copy (`npm ls @bivrotha/sdk`).
- Own copy of the SDK files: copy `dist/full.single.js` instead of `dist/full.js` (or the whole
  `dist/`), and re-pin SRI hashes.

## [0.4.0] - 2026-12-18

### Added

- Lookalikes: `lookalike(context, options)` and `lookalikeScore(seed)`; aggregates over at least
  50 neighbours (docs/lookalikes.md). Both send the visitor token (`X-Bivrotha-Visitor`). An
  `accountId` subject is no longer refused locally: the edge accepts it with a valid visitor token
  and answers 403 `server_only` without one.
- `BivrothaError` (`status`, `code`, `body`): lookalike, lookalikeScore and recommend failures carry
  the edge's error code (`server_only`, `visitor_token_invalid`, `network_not_enabled`, ...).
- `recommend()` results carry `removed` (`RemovedItem[]`: candidates left out and why); new types
  `RecItems`, `RemovedItem`. `candidates` with attributes were already accepted.
- `lookalikeScoreStore` (`@bivrotha/sdk/svelte`) and `useLookalikeScore` (`@bivrotha/sdk/vue`).
- `lookalikeStore` (`@bivrotha/sdk/svelte`) and `useLookalike` (`@bivrotha/sdk/vue`).

## [0.3.0] - 2026-12-18

### Added

- No-op server build `dist/server.js` (`@bivrotha/sdk/server`), picked by the `node`,
  `react-server`, `worker`, `workerd` and `deno` export conditions, so SSR never loads the browser SDK.
- A second live instance with the same `name` now throws (they would share storage keys).
- Loader `global` option and `data-bv-global` on the script tag: a second property on the page
  through the snippet (`window.bvShop`, own `init.name`).

### Changed

- Full-bundle size budget back to 16 KB gzip (0.2.0 measures 14.5 KB).
- `predictedTraits: true`: flag rules can target the visitor's prediction scores
  (`trait.predicted.<model>`); the flags document is then fetched with `&subject=`.
- Slots: remote `slots[name]` takes `slot`, `strategy`, `catalog`, `itemId`, `filters`, `rules`
  (markup: `data-bv-strategy`, `data-bv-catalog`, `data-bv-item-id`, `data-bv-server-slot`); a
  slot without candidates asks the server slot of its name (for_you, trending…).

## [0.2.0] - 2026-12-17

### Changed

- Vendor and owner-product adapters moved out of the core: `cookieMunchGate`, `cookiemonGate`,
  `CookieMonApi` and `bindAtlas` / `AtlasAuth` / `AtlasSession` are now imported from
  `@bivrotha/sdk/integrations` (deprecated aliases kept there; the script-tag build still has
  them). The `consent: "cookiemunch" | "cookiemon"` strings resolve once that entry is imported.
- `bindAtlas` writes `group_id: "org:<id>"` and keeps the old id as `legacy_group_id`
  (`suite-org:<id>`); `bindAuth` takes `legacyGroupPrefix` for the same read-both migration.

### Added

- `init<Events>()` returns the typed default instance; `instance<Events>()` gives it anywhere.
- `notInterested(ids)` / `hideBrand(brands)` (and on `preferences`): add to the stated
  `not_interested` / `hidden_brands` lists recommendations honour.
- Message slots: remote config `slots[name].type: "message"` with `message` content or `inbox`
  (the newest unread in-app message).
- Loader: channel mode reads the anonymous id of a named instance and from cookie storage, so the
  rollout bucket matches `rolloutBucket()`; `nonce` option for CSP.
- `config()` on the default instance; remote config `rightsPortal` (set by the edge).
- `registerConsentAlias(alias, globals)` for `consent` string aliases.
- `messages.list()` / `messages.markRead(ids)`: the native in-app message channel. Journey send
  steps with destination `in_app` are stored for the visitor and read here (no third-party tool).
- Typed options, plugins, remote config (`GET /v1/sdk-config`) with kill switch and event kill lists, slots, loader with SRI.
- Flags, profile features and recommendations (`recommend` sends the one recommend body; non-personal without personalization consent).
- Dashboard editor for the SDK remote config (rollout, promote, rollback).
- Live flags over Server-Sent Events: `stream: true` (or remote config `flagsStream`) keeps an
  EventSource on `/v1/flags/stream` while someone listens for flag changes.
- Shared-device protection: `maxAccountsPerDevice` (default 3, remote config overrides). A new
  account past the cap gets a fresh anonymous id, so it is never linked to the device's others.
- Route tracking for routers the SDK cannot observe: `trackRouter` (Vue bindings) and
  `trackPageViews` (Svelte / SvelteKit `page` store).
- `dist/manifest.json` carries the size budget next to each file's gzip size and SRI hash.
