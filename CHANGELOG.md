# Changelog

All notable changes to this SDK. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/) (see STABILITY.md).

## [Unreleased]

### Added

- `messages.list()` / `messages.markRead(ids)`: the native in-app message channel. Journey send
  steps with destination `in_app` are stored for the visitor and read here (no third-party tool).
- `predictedTraits: true`: flag rules can target the visitor's prediction scores
  (`trait.predicted.<model>`); the flags document is then fetched with `&subject=`.

## [0.2.0] - 2026-12-17

### Added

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
