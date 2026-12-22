# Loader snippet, SRI, size budget, CSP and the debug overlay

## Loader snippet

The snippet defines `window.bv`, a function that queues calls in `bv.q` until the SDK arrives, then
loads `dist/bivrotha.global.js` asynchronously with Subresource Integrity. The global build replays the
queue and replaces `bv` with the real API (`bv("track", …)` and `bv.track(…)` both work).

Generate it (Node, build time) so the hash is always right:

```ts
import { loaderSnippet } from "@bivrotha/sdk/loader";
import manifest from "@bivrotha/sdk/manifest.json" with { type: "json" };

const html = loaderSnippet({
  propertyKey: "bvp_…",
  version: manifest.version,
  integrity: manifest.files["bivrotha.global.js"].integrity,
  init: { consent: "MyCmp", autocapture: true },
  // build: "core",   // the small script-tag build, see "Core script-tag build" below
  // channel: true,   // follow the property's release channel (remote-config.md)
  // nonce: cspNonce,  // CSP nonce for the inline snippet and the SDK script it injects
  // global: "bvShop", // a second property on the page (needs its own init.name)
});
```

Two properties on one page: give the second snippet its own `global` and `init.name`, e.g.
`{ global: "bvShop", init: { name: "shop" } }`. It defines `window.bvShop` (calls: `bvShop("track",
…)`) and loads its own SDK copy with `data-bv-global="bvShop"`, which installs there instead of
`window.bv`; storage keys are `bvr_shop_*`. A plain script tag can set `data-bv-global` itself.

With `channel: true` the snippet buckets the visitor with the same anonymous id the SDK stores, so
the rollout is sticky and matches `rolloutBucket()`: it reads `bvr_<name>_aid` when `init.name` is
set (`bvr_aid` otherwise), from the cookie when `init.storage` is `"cookie"`, else localStorage.

`nonce` puts `nonce="…"` on the inline `<script>` and sets the same nonce on the injected SDK
script, so a `script-src 'nonce-…'` policy covers both (characters outside base64 are stripped).

Pinned URL form: `https://cdn.jsdelivr.net/npm/@bivrotha/sdk@<exact version>/dist/bivrotha.global.js`.
Always pin an exact version with SRI; `@0.2` ranges change under you and break SRI.

## Core script-tag build

`bivrotha.global.js` has everything in one file. `bivrotha.core.global.js` is the small alternative:
collection, consent, identify, autocapture and plugins. The rest is loaded only when a call needs
it, as a separate file next to it:

| Call | Loads |
| --- | --- |
| `bv.flag`, `bv.flagValue`, the `onFlagsChange` init option (live flags, polling and the stream) | `bivrotha.flags.global.js` |
| `bv.features`, `bv.profile`, `bv.recommend`, `bv.lookalike`, `bv.messages`, `bv.preferences`, the `onProfileChange` init option | `bivrotha.features.global.js` |
| `bv.fillSlots`, and `slots` on init | `bivrotha.slots.global.js`, plus the features file when a slot asks for recommendations or messages |
| `?bv_debug=1` | `bivrotha.overlay.global.js` |
| `bv.load("integrations")` | `bivrotha.integrations.global.js`: the deprecated consent and auth adapters, merged into `bv` |

Use it with `loaderSnippet({ ..., build: "core", integrity: manifest.files["bivrotha.core.global.js"].integrity })`.
Nothing else changes in the snippet; `build` defaults to `"full"`, so snippets you pinned earlier
keep working. `build: "core"` cannot be combined with `channel: true`, because the release
channel's integrity map pins `bivrotha.global.js`.

The add-ons are loaded from the folder the core file came from, so they share its version, and
each is checked with its own Subresource Integrity hash. Those hashes are embedded in the core file
at build time: pinning the core file with SRI therefore pins the add-ons too, and a changed add-on
is refused by the browser. Calls made while an add-on loads wait for it and resolve afterwards; a
failed load rejects that call and the next call tries again. No new host is involved: add-ons come
from the same `script-src` host as the core file (the page's `nonce`, if the core script had one,
is set on them). `dist/manifest.json` lists the six script-tag files, each with `bytes`, `gzipBytes`
and `integrity`.

## Size budget

Every build writes `dist/manifest.json`: per file, bytes, gzip bytes and `sha384` SRI. CI enforces
the gzip budgets of `.size-limit.json`:

<!-- facts:bundle-budget:start -->
| Bundle | Files | Budget (gzip) |
| --- | --- | --- |
| core (with its lazy chunks; the first download is held to 7 KB by the build) | `dist/core.js` | 28 KB |
| full (with lazy chunks) | `dist/full.js`, `dist/chunks/*.js` | 58 KB |
| features (lazy) | `dist/features.js` | 6 KB |
| worker (service workers, with the DOM-less client, flags and reads) | `dist/worker.js` | 35 KB |
| helpers (opt-in subpath, not part of core or full) | `dist/helpers.js` | 3 KB |
| storage adapters | `dist/storage.js` | 2 KB |
| full, single file | `dist/full.single.js` | 46 KB |
| script tag core (bivrotha.core.global.js) | `dist/bivrotha.core.global.js` | 36 KB |
| script tag (bivrotha.global.js) | `dist/bivrotha.global.js` | 47 KB |
<!-- facts:bundle-budget:end -->

The manifest also carries those limits (`budget`) and is attached to each GitHub release. It ships
in the npm package, so the budget and the numbers for any version are public at
`https://cdn.jsdelivr.net/npm/@bivrotha/sdk@<version>/dist/manifest.json`.

### Bytes versus totals

`bytes` and `gzipBytes` of an ESM entry are the entry file alone. The bundler splits shared code
into `dist/chunks/`, so a page downloads more than that. For each entry the manifest also lists:

| Field | Meaning |
| --- | --- |
| `chunks` | the chunks the entry imports statically (relative to `dist/`, followed transitively): fetched together with it |
| `lazyChunks` | the chunks reached only through `import()` (flags, features, slots, the debug overlay): fetched when that feature is first used |
| `totalBytes`, `totalGzipBytes` | the entry plus `chunks`; each file is gzipped on its own, as the CDN serves it, and the sizes are summed. This is what the page downloads |
| `totalWithLazyBytes`, `totalWithLazyGzipBytes` | the same with `lazyChunks` added: the most a page can download |

The top-level `chunks` map has `bytes`, `gzipBytes` and `integrity` of every file in
`dist/chunks/`, so a page that preloads modules (`<link rel="modulepreload" integrity="...">`) can
pin them. A script-tag file is its own total; `bivrotha.core.global.js` lists the four add-ons it can
load as `lazyChunks`. The size-limit check measures files one by one and cannot follow the hashed
chunk names, so the build itself fails when `files["core.js"].totalGzipBytes` is over the core
budget above.

### Type declarations

`dist/manifest.json` also has `types`: for each export, the number of `.d.ts` files its import
graph reaches under `dist/types` and their total bytes, and `typesBudget`, which `pnpm build`
enforces (the root entry `.` must stay under 60000 bytes). The aspect key types are generated from
the standard aspect map and are by far the largest declaration file, so they are not part of the
root: `import type { AspectKey, AspectDomain, AspectTraits } from "@bivrotha/sdk/aspects"` loads
them only where you use them. `types["./aspects"]` shows what they cost.

## Self-hosting under a strict CSP

There are three ways to serve the SDK from your own origin. Pick one; each needs these directives.

| Choice | What you serve | `script-src` | `connect-src` |
| --- | --- | --- | --- |
| Single file | one file, `node_modules/@bivrotha/sdk/dist/full.single.js`, copied to e.g. `/sdk/bivrotha-<version>.js` and loaded with `<script type="module">` | `'self'` | `'self'` plus your proxy host, or `https://edge.bivrotha.com` |
| Whole `dist` folder | `dist/` as it is (`full.js` loads `./chunks/*.js` from beside it) | `'self'` | the same |
| Script-tag global | `dist/bivrotha.global.js` (or `bivrotha.core.global.js` with its add-on files), loaded with the loader snippet and its `cdn` option pointing at your folder | `'self'` (or your static host) and the snippet's hash or nonce | the same |

`dist/full.js` imports its chunks by relative path, so copying only that file breaks the first
lazy feature. `full.single.js` has the lazy modules (features, flags, slots, debug overlay) inlined
and loads nothing else: copy that one file, pin it with `files["full.single.js"].integrity` from
`dist/manifest.json` if you preload it, and update the copy when you update the package. Its
version is in the file name you choose, so a new release is a new URL and a cache never serves the
old one.

## Content-Security-Policy

The script-tag build is one file and loads nothing else: `bivrotha.global.js` is a single IIFE with
the lazy modules (features, flags, slots, the debug overlay) inlined, it contains no `import()` and
no script injection, and the only URL in it is the default edge host. The `chunks/` files in `dist`
belong to the npm (ESM) build and are loaded by your bundler, never from the CDN by the script tag.
The only code that adds a script to the page is the inline loader snippet (and, in
`bivrotha.core.global.js`, the add-on loader described above).

| Directive     | Entry                                                                             | Needed for                                                            |
| ------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `script-src`  | `https://cdn.jsdelivr.net`                                                        | the script-tag build (skip if you bundle the npm package)             |
| `script-src`  | `'sha256-…'` of your inline snippet, or a `nonce` on its `<script>`               | the inline loader snippet                                             |
| `connect-src` | `https://edge.bivrotha.com`                                                       | events (`/v1/batch`, by `fetch` and by `navigator.sendBeacon`), remote config, flags and their `EventSource` stream (`/v1/flags/stream`), features, recommendations |
| `connect-src` | your regional or proxy host, e.g. a regional edge host or `https://t.example.com` | when `endpoint` / `proxy` / remote `endpoint` is set                  |
| `connect-src` | the same `endpoint` host                                                          | release channel (`channel: true`): the snippet fetches `/v1/sdk-config` before it loads the SDK |
| `img-src`     | `https://edge.bivrotha.com`                                                       | only with `transport: "image"` (`/v1/pixel`)                          |
| `style-src`   | nothing                                                                           | the SDK adds no inline `<style>` and no `style` attribute; the debug overlay is styled with a constructable stylesheet (or CSSOM), which `style-src` does not govern |
| `trusted-types` | `bivrotha`                                                                      | only the CDN loader snippet and the core build's add-on loader, with `require-trusted-types-for 'script'`: they create the one policy `bivrotha` (see below) |

`sendBeacon` is governed by `connect-src`, like `fetch`. There is no font, frame, worker or
WebSocket use. Slots clone your own `<template>` and need no extra directive; the images they render
come from your own lookup data.

**Release channel.** With `channel: true` the snippet first fetches
`<endpoint>/v1/sdk-config?k=<public key>` (default endpoint `https://edge.bivrotha.com`), then loads
the `stable` or `candidate` version the channel names, from the same CDN host and path, with the hash
from the channel's `integrity` map. A candidate never comes from another host. The file can change
under the channel, so allow the host (or the `nonce` option, which is also set on the injected
script) in `script-src`, and do not pin the SDK file by hash in the policy.

**Remote `endpoint`.** A remote config `endpoint` value moves collection to another host at run
time, but only if its origin is in the page's `allowedEndpoints` (default: the origin of the
`endpoint`, `proxy` or `region` the page configured). So a dashboard edit cannot send a page that did
not allow the host, or a first-party proxy, to another host. To follow a remote `endpoint` the host
must be in both places: `allowedEndpoints` in `init` and `connect-src` in the policy.

```ts
init({ propertyKey: "bvp_…", allowedEndpoints: ["https://edge.bivrotha.com"] });
```

Two error kinds reach `onError`: `endpoint` (the remote `endpoint` is outside `allowedEndpoints`; the
configured one stays, reported once per distinct value, also when the value comes from the cached
config) and `csp` (the browser's `securitypolicyviolation` event named the endpoint or the SDK script:
`error` is `{ directive, blockedURI }`; when the blocked host was the remote `endpoint` the page
falls back to its configured one for the rest of the page). Either one also sends one internal event
`$sdk_endpoint_rejected` `{ host, reason: "not_allowed" | "csp" }` with the next batch, under analytics
consent, so the dashboard can show that some pages ignore the host; the property page then shows a
banner.

Example, npm bundle with a first-party proxy:

```
Content-Security-Policy: script-src 'self'; connect-src 'self' https://t.example.com
```

Example, CDN loader (the complete list for the script tag, with or without a release channel):

```
Content-Security-Policy: script-src 'self' https://cdn.jsdelivr.net 'nonce-r4nd0m'; connect-src 'self' https://edge.bivrotha.com
```

### Trusted Types

| Part | Policy it needs under `require-trusted-types-for 'script'` |
| --- | --- |
| npm bundle | none: it creates no policy and has no DOM sink |
| CDN loader snippet | `trusted-types bivrotha`: the snippet creates the policy `bivrotha`, whose `createScriptURL` accepts only the pinned CDN prefix (`https://cdn.jsdelivr.net/npm/@bivrotha/sdk@`, or the `cdn` you gave `loaderSnippet`) and is used for `script.src`. Rename it with `trustedTypesPolicy: "name"`; `false` creates none and leaves it to your own policy. Every snippet on a page shares the one policy |
| Core build add-ons (`bivrotha.core.global.js`) | the same `bivrotha` policy, for the add-on files next to the core file |
| Debug overlay | none: it is built with `createElement` and `textContent` and writes no markup |
| Slots | none: they clone your own `<template>` and set text; your own template markup is yours |

Example for a page that enforces both:

```
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types bivrotha; style-src 'self'; script-src 'self' https://cdn.jsdelivr.net 'nonce-r4nd0m'; connect-src https://edge.bivrotha.com
```

The edge must also allow your origin: add it to the property's allowed origins (a website: verify the domain; an extension or desktop webview: declare it under `appOrigins`, see [where a public key can be used](https://bivrotha.com/docs/concepts/keys#where-a-public-key-can-be-used-origins)), or the edge answers `403 origin_not_allowed`.

Check a deployed page: `bivrotha doctor --url https://example.com` fetches it and reports whether its
policy (header or `<meta>`) allows the edge or the proxy the page names in `connect-src` and the SDK
script in `script-src` (for the inline snippet it prints the hash to add), whether the script's version
and `integrity` match the manifest of that version, whether the edge accepts a preflight from the
page's origin, and whether a `bvk_` secret is in the HTML or its same-origin scripts.

## Vite plugin

`@bivrotha/vite` writes this table for your build: with `mode: "snippet"` it injects the loader snippet
with the `integrity` hash of the installed SDK version, hashes the inline snippet for `script-src`,
and writes `dist/bivrotha-csp.json` (or a CSP `<meta>` with `csp: { emit: "meta" }`) with the
directives above for your edge. It also fails the build when a `bvk_` secret reaches the output.

```ts
// vite.config.ts
import bivrotha from "@bivrotha/vite";
export default { plugins: [bivrotha({ propertyKey: "bvp_…", mode: "snippet" })] };
```

## Debug overlay

The overlay is **off by default**. It is a panel (in a shadow root, bottom right) showing the events
sent (newest first), consent state, anonymous id, flag variants, profile features and the remote
config. It reads only what the SDK already fetched under consent and sends nothing itself. The URL
parameter alone never opens it. Four ways to enable it:

| Enabler | How |
| --- | --- |
| In code | `init({ debugOverlay: true })`, then open the page with `?bv_debug=1` |
| Remote config | `debugOverlay: true` in the property's SDK config (dashboard: "Allow the debug overlay with ?bv_debug=1"), then open the page with `?bv_debug=1` |
| Your own console | `localStorage.bv_debug = "1"` on that origin; the panel opens on every page load until you remove it |
| Signed link | `?bv_debug=<token>`, a link that expires (at most 1 hour) minted with `POST /api/v1/properties/{id}/debug-links` (CLI: `bivrotha properties debug-link <id>`, dashboard: "Open site with debug overlay"). The SDK asks the edge to check it (`GET /v1/debug-token`); an expired or forged token opens nothing |

`debugOverlay: "signed"` honours only the signed link; `debugOverlay: false` turns every enabler off.
The panel is built without HTML sinks and inline styles, so it works under the policy above with no
extra directive. Combine with `debug: true` for console logs. The panel's Status block is the same data as
`bv.diagnostics()` (queue, last send, last error with its request id); see [diagnostics](reference.md#diagnostics).
