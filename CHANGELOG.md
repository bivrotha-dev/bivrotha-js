# Changelog

All notable changes to this SDK. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/) (see STABILITY.md).

## [0.2.0] - 2026-12-17

### Added

- Typed options, plugins, remote config (`GET /v1/sdk-config`) with kill switch and event kill lists, slots, loader with SRI.
- Flags, profile features and recommendations (`recommend` sends the one recommend body; non-personal without personalization consent).
- Dashboard editor for the SDK remote config (rollout, promote, rollback).
