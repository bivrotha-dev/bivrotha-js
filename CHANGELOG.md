# Changelog

All notable changes to this SDK. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/) (see STABILITY.md).

## [Unreleased]

### Added

- `messages.list()` / `messages.markRead(ids)`: the native in-app message channel. Journey send
  steps with destination `in_app` are stored for the visitor and read here (no third-party tool).

## [0.2.0] - 2026-12-17

### Added

- Typed options, plugins, remote config (`GET /v1/sdk-config`) with kill switch and event kill lists, slots, loader with SRI.
- Flags, profile features and recommendations (`recommend` sends the one recommend body; non-personal without personalization consent).
- Dashboard editor for the SDK remote config (rollout, promote, rollback).
