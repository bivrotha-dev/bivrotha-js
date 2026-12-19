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

## Size budget

Every build writes `dist/manifest.json`: per file, bytes, gzip bytes and `sha384` SRI. CI enforces
the gzip budgets of `.size-limit.json`:

<!-- facts:bundle-budget:start -->
| Bundle | Files | Budget (gzip) |
| --- | --- | --- |
| core | `dist/core.js` | 7 KB |
| full (with lazy chunks) | `dist/full.js`, `dist/chunks/*.js` | 20 KB |
| features (lazy) | `dist/features.js` | 3 KB |
| script tag (bivrotha.global.js) | `dist/bivrotha.global.js` | 16 KB |
<!-- facts:bundle-budget:end -->

The manifest also carries those limits (`budget`) and is attached to each GitHub release. It ships
in the npm package, so the budget and the numbers for any version are public at
`https://cdn.jsdelivr.net/npm/@bivrotha/sdk@<version>/dist/manifest.json`.

## Content-Security-Policy

| Directive     | Entry                                                                             | Needed for                                                            |
| ------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `script-src`  | `https://cdn.jsdelivr.net`                                                        | the script-tag build (skip if you bundle the npm package)             |
| `script-src`  | `'sha256-…'` of your inline snippet, or a `nonce` on its `<script>`               | the inline loader snippet                                             |
| `connect-src` | `https://edge.bivrotha.com`                                                       | events (`/v1/batch`), remote config, flags, features, recommendations |
| `connect-src` | your regional or proxy host, e.g. a regional edge host or `https://t.example.com` | when `endpoint` / `proxy` / remote `endpoint` is set                  |
| `img-src`     | `https://edge.bivrotha.com`                                                       | only with `transport: "image"`                                        |

Example, npm bundle with a first-party proxy:

```
Content-Security-Policy: script-src 'self'; connect-src 'self' https://t.example.com
```

Example, CDN loader:

```
Content-Security-Policy: script-src 'self' https://cdn.jsdelivr.net 'nonce-r4nd0m'; connect-src 'self' https://edge.bivrotha.com
```

Trusted Types: the npm bundle collects without any DOM sink. The loader snippet sets `script.src`, and the
debug overlay and slots use `innerHTML` / template cloning with static or text-only content; under
`require-trusted-types-for 'script'` give them a policy or leave the overlay and slots off.

The edge must also allow your origin: add it to the property's allowed origins, or the edge answers `403 origin_not_allowed`.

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

Open any page with `?bv_debug=1`. A panel (in a shadow root, bottom right) shows the events sent (newest
first), consent state, anonymous id, flag variants, profile features and the remote config. It reads only
what the SDK already fetched under consent and sends nothing itself. Disable with `debugOverlay: false`.
Combine with `debug: true` for console logs.
