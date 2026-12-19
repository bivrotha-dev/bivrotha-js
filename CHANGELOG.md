# Changelog

All notable changes to this SDK. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/) (see STABILITY.md).

## [Unreleased]

### Changed

- Docs: the full-bundle size budget (full with lazy chunks) is 20 KB gzip since 0.4.0, as
  `.size-limit.json` and `dist/manifest.json` (`budget`) say. The 0.3.0 entry below and
  docs/sdks.md said 16 KB; 16 KB is the script-tag budget. The budget tables in the docs are now
  generated from `.size-limit.json`.
- `engines.node` is `>=20`: the minimum for the `bivrotha-events` command and the build tooling
  (the SDK itself runs in the browser).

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
