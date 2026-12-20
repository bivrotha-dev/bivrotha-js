# Remote config, kill switch, live flags, slots and release channel

Everything here changes at runtime, with no deploy of your site.

## The document

One JSON document per property. The edge serves it publicly at `GET /v1/sdk-config?k=<public key>`
(origin-checked like `/v1/flags`, `ETag`, `Cache-Control: max-age=30`). The SDK fetches it **after analytics
consent**, applies the last cached copy first, and re-checks every 60 s while the page is visible, so a
change reaches open pages within about a minute.

Edit it in the dashboard (Properties -> a property -> Browser SDK: kill switch, kill lists, rollout, promote, roll back, full document), with `bivrotha apply` (kind `sdkConfig`, see docs/config-as-code.md), or with the management API directly:

```
GET /api/v1/sdk-config?orgId=…&propertyId=…
PUT /api/v1/sdk-config?orgId=…&propertyId=…      (permission property.manage; prod properties need header x-confirm-environment: prod)
```

```json
{
  "enabled": true,
  "disabledEvents": ["debug_*"],
  "disabledSdkVersions": ["0.1"],
  "allowEvents": [],
  "denyEvents": ["scroll_depth"],
  "sampling": { "default": 1, "events": { "click": 0.25 } },
  "redact": ["email", "address.*", "card.number"],
  "batch": { "size": 50, "intervalMs": 5000 },
  "endpoint": "https://eu.edge.bivrotha.com",
  "autocapture": { "click": true, "deny": [".account"] },
  "plugins": ["errors", "ecommerce"],
  "purposes": { "recommendation_*": "personalization" },
  "slots": {
    "home-top": { "title": "Picked for you", "limit": 4 },
    "pdp-similar": { "enabled": false }
  },
  "pollMs": 60000,
  "sdkVersions": {
    "bivrotha-js": { "minSupported": "0.3.0", "recommended": "0.4.1", "message": "Please update" }
  },
  "sdk": {
    "stable": "0.2.0",
    "candidate": { "version": "0.3.0", "pct": 10 },
    "integrity": { "0.2.0": "sha384-…", "0.3.0": "sha384-…" }
  }
}
```

| Key                          | Effect                                                                                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled: false`             | **kill switch**: nothing is sent or held for the property                                                                                                                                                                                           |
| `disabledEvents`             | kill switch per event (globs)                                                                                                                                                                                                                       |
| `disabledSdkVersions`        | kill switch per SDK version, exact (`0.2.0`) or prefix (`0.1` = every 0.1.x)                                                                                                                                                                        |
| `allowEvents` / `denyEvents` | only / never these events (globs)                                                                                                                                                                                                                   |
| `sampling`                   | `default` share of visitors (sticky per anonymous id), `events` per-event rates (sticky per visitor and event). Consent events are never sampled                                                                                                    |
| `redact`                     | attribute paths removed before sending (`*` = any key at that level); runs before `beforeSend`                                                                                                                                                      |
| `batch`                      | overrides `batchSize` and `flushIntervalMs`                                                                                                                                                                                                         |
| `endpoint`                   | moves collection to another https host (e.g. a regional edge), only if its origin is in the page's `allowedEndpoints` (default: the origin of the configured `endpoint` / `proxy`); otherwise it is ignored and `onError` gets kind `endpoint` once |
| `debugOverlay`               | `true` lets `?bv_debug=1` open the debug overlay on this property (dashboard: "Allow the debug overlay with ?bv_debug=1"); default off                                                                                                              |
| `autocapture`                | merged over the code rules                                                                                                                                                                                                                          |
| `plugins`                    | which registered plugins run                                                                                                                                                                                                                        |
| `purposes`                   | event glob to the purpose it needs (default analytics)                                                                                                                                                                                              |
| `slots`                      | recommendation and message slots, below                                                                                                                                                                                                             |
| `pollMs`                     | live flags and profile interval                                                                                                                                                                                                                     |
| `flagsMaxAgeMs`              | a flag document older than this many ms (default 30000, at least 5000, 0 = never) is revalidated (ETag) on the next evaluation or when the tab becomes visible                                                                                      |
| `flagsStream`                | live flags over Server-Sent Events (overrides the `stream` option)                                                                                                                                                                                  |
| `maxAccountsPerDevice`       | shared-device cap (overrides the option; 0 = off)                                                                                                                                                                                                   |
| `sdkVersions`                | version guidance per SDK name, [below](#version-guidance)                                                                                                                                                                                           |
| `sdk`                        | release channel for the loader, below                                                                                                                                                                                                               |
| `rightsPortal`               | rights portal origin; added by the edge (`BV_RIGHTS_PORTAL_URL`), not edited                                                                                                                                                                        |

Order of checks per event: property kill switch, version kill switch, event kill switch, allow list,
deny list, sampling, purpose consent, redaction, `beforeSend`.

## Version guidance

`sdkVersions` tells every SDK which versions are supported, by SDK name (the `provenance.sdk` of its
events: `bivrotha-js`, `bivrotha-node`, `bivrotha-react-native`, and so on):

```json
{
  "sdkVersions": {
    "bivrotha-js": { "minSupported": "0.3.0", "recommended": "0.4.1", "message": "Please update" }
  }
}
```

`minSupported` and `recommended` are semver (compared by number: 0.10.0 is newer than 0.9.0),
`message` is up to 200 characters, at most 40 names. `minSupported` above `recommended` is refused.

You do not have to set it. `GET /v1/sdk-config` always carries the platform's guidance for every SDK,
even for a property with no saved config: its `minSupported` and the latest release as `recommended`.
An entry you save for an SDK name replaces the platform's for that name, whole; the other names keep
the platform's.

After the config loads, the SDK compares its own version with its entry:

| Standing               | The SDK logs, once per process                      | `client.sdkStatus().status` |
| ---------------------- | --------------------------------------------------- | --------------------------- |
| below `minSupported`   | a warning with the code `sdk_below_min_supported`   | `below_min_supported`       |
| below `recommended`    | an info line with the code `sdk_update_recommended` | `update_recommended`        |
| otherwise, or no entry | nothing                                             | `ok`                        |

Both lines carry the entry's `message` and <https://bivrotha.com/docs/sdk-stability>. The SDK
**keeps sending** in every case: guidance never blocks. To stop a version use `disabledSdkVersions`.

`client.sdkStatus()` returns `{ name, version, status, minSupported, recommended }` (limits are
`null` without an entry; `status` is `ok` until the first config has loaded), for an upgrade prompt
of your own:

```ts
if (client.sdkStatus().status === "below_min_supported") showUpdateBanner();
```

Which versions are in the field, and how many events each sends, is in the dashboard (Data studio,
Data health, "SDK versions (last 24 h)"), at `GET /api/v1/sdk-versions` and in `bivrotha doctor`.

## Live flags and profile

With `pollMs` (option or remote), the SDK revalidates the flag document (ETag) and the watched profile
features on that interval, and also right after consent changes. `onFlagsChange`, `onProfileChange`,
`instance.on("flags" | "profile", fn)` and the React / Vue / Svelte bindings fire only on a real change.

With `stream: true` (option) or `flagsStream: true` (remote), flags arrive over Server-Sent Events
(`GET /v1/flags/stream`) within seconds of a change, instead of on the next poll. The stream is open
only while something listens for flag changes and personalization is granted, and closes when the last
listener goes. The browser reconnects on its own, resuming from the last document's ETag. Profile
changes still follow `pollMs`; browsers without `EventSource` fall back to polling.

## Recommendation slots

```html
<section data-bv-slot="home-top" data-bv-candidates="sku1,sku2,sku3,sku4,sku5" data-bv-limit="4">
  <h3 data-bv-title>Popular</h3>
  <template>
    <a href="/p/{id}"><img src="{image}" alt=""><span data-bv-field="name"></span></a>
  </template>
  <p>Fallback content, kept without consent or results.</p>
</section>
```

`init({ …, slots: { lookup: (ids) => fetchCatalog(ids) } })` (or any `slots` entry in the remote config)
fills every `[data-bv-slot]`: it ranks the candidates with `recommend`, merges your `lookup` details, and
renders the `<template>` once per item. `{field}` placeholders fill attributes (a whole-value placeholder is
inserted raw, others URL-encoded); `data-bv-field` fills text. Values never become markup, `on*`
attributes are removed and only `http(s)` or relative URLs are kept. The remote `slots[name]` can disable a
slot, change its title and limit, replace its candidates, or set `strategy` (`for_you`, `trending`,
`similar`, …), `catalog`, `itemId` (anchor item), `filters`, `rules` and `slot` (the server-side
slot), so marketing changes what a slot shows without a release. Markup equivalents:
`data-bv-strategy`, `data-bv-catalog`, `data-bv-item-id`, `data-bv-server-slot`. A slot with no
candidates and no strategy asks the server slot of the same name, so `<div data-bv-slot="for_you">`
works once `for_you` is defined server-side (see [recommendations](https://bivrotha.com/docs/recommendations)).
The dashboard (property, Browser SDK) edits these per slot without touching JSON.

```json
{
  "slots": {
    "home-top": {
      "strategy": "trending",
      "catalog": "products",
      "limit": 4,
      "filters": { "inStock": true }
    },
    "pdp": { "strategy": "similar", "itemId": "sku1" }
  }
}
```
The SDK sends `slot_viewed` (`slot`, `items`) and `slot_clicked` (`slot`, `item`). Call `fillSlots()` after
rendering new slots client-side, or pass `render(el, items, name)` to draw them yourself.

### Message slots

A slot with `"type": "message"` (or `data-bv-slot-type="message"` on the element) shows content
instead of ranked items. Its template is filled once with `message` (`title`, `body`, `url`,
`image`, `cta`; https images, http(s) links), or, with `"inbox": true` (or a template id), with
the newest unread in-app message a journey sent the visitor, merged over `message` and marked read
once shown. With neither, the fallback stays. It sends `slot_viewed` with `type: "message"`.

```json
{
  "slots": {
    "banner": {
      "type": "message",
      "message": { "title": "Spring sale", "url": "https://shop.example/sale" }
    },
    "inbox": { "type": "message", "inbox": "welcome", "message": { "title": "Welcome" } }
  }
}
```

## Release channel (latest-stable)

Every stable release (no prerelease suffix) moves the npm `latest-stable` dist-tag; prereleases
never get it, and the dashboard refuses a prerelease even if the tag pointed at one.

The loader snippet in channel mode (`loaderSnippet({ …, channel: true })`) fetches the remote config,
loads `sdk.stable`, or `sdk.candidate.version` for `pct` percent of visitors, and always with the SRI hash
from `sdk.integrity`. Rolling out is raising `pct`; rolling back is removing `candidate` (effective within a
minute). A version without an SRI hash, or any error, loads the version pinned in the snippet. Visitors with a
stored anonymous id are bucketed stickily; others per page load.

Setting the versions: in the dashboard (property, Browser SDK), **Set stable** with a blank version
takes the `latest-stable` release, and a blank hash is read from that release's
`dist/manifest.json` on the CDN; **Roll out** does the same for a candidate. So the integrity map is
always filled from the release manifests, never typed by hand.

npm and ESM installs bundle a fixed version, so the channel cannot swap their code. Their remote
rollback is `disabledSdkVersions`: a listed version (exact, or a prefix like `0.3`) stops collecting
within a minute on every page that runs it, whichever way it was installed, until you ship a fix.
