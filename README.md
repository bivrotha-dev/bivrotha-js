# @bivrotha/sdk

Browser SDK: consent-first event collection, flags, profile features and recommendations.
Ships TypeScript declarations. Server rendering safe (every call is a no-op without `window`).

```
npm install @bivrotha/sdk
```

```ts
import { init, track, identify, flag, recommend } from "@bivrotha/sdk";

init({ propertyKey: "bvp_…", consent: "cookiemon" }); // or onetrustGate(), cookiebotGate(), your own gate
track("signup", { plan: "pro" }); // held in memory until analytics consent is granted
identify({ accountId: "u_123" }, { plan: "pro" });
const variant = await flag("checkout"); // "control" without personalization consent
const items = await recommend({ candidateIds: ["sku1", "sku2", "sku3"], limit: 2 });
```

Script tag (async loader, Subresource Integrity, `bv.q` queue):

```html
<script>!function(w,d){var b=w.bv=w.bv||function(){(b.q=b.q||[]).push(arguments)};b.q=b.q||[];
b("init",{"propertyKey":"bvp_…","consent":"cookiemon"});var s=d.createElement("script");s.async=1;
s.src="https://cdn.jsdelivr.net/npm/@bivrotha/sdk@0.2.0/dist/bivrotha.global.js";
s.integrity="sha384-…";s.crossOrigin="anonymous";d.head.appendChild(s)}(window,document);</script>
<script>bv("track", "page_view");</script>
```

Generate the exact snippet (with the real SRI hash) with `loaderSnippet()` from `@bivrotha/sdk/loader`,
or copy it from `dist/manifest.json` of the version you pin.

| Doc                                                                | What                                                                                                                                     |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [docs/reference.md](docs/reference.md)                             | every export, every option, hooks, identity, typed events, multiple instances, SSR, offline queue                                        |
| [docs/consent.md](docs/consent.md)                                 | consent adapters (CookieMon, OneTrust, Cookiebot, Usercentrics, Didomi, Consent Mode, GPP) and the held / released / discarded lifecycle |
| [docs/autocapture-and-plugins.md](docs/autocapture-and-plugins.md) | what autocapture records, allow and deny lists, plugins (page views, errors, e-commerce, replay links)                                   |
| [docs/remote-config.md](docs/remote-config.md)                     | per-property remote config, kill switch, live flags, `data-bv-slot` recommendation slots, release channel                                |
| [docs/loader-and-csp.md](docs/loader-and-csp.md)                   | loader snippet, SRI, size budget, Content-Security-Policy entries, `?bv_debug=1` overlay                                                 |
| [docs/frameworks.md](docs/frameworks.md)                           | React (`@bivrotha/react`), Next.js (`@bivrotha/next`), Vue, Svelte                                                                       |

This repository is a read-only mirror of the SDK in the Bivrotha monorepo. Open issues here; changes land upstream and sync automatically.

## Flags

```js
import { flag, flagValue } from "@bivrotha/sdk";
await flag("checkout_v2", { fallback: "control" }); // variant key
await flagValue("checkout_limits", { maxItems: 10 }, { traits: { plan: "pro" } }); // typed value
```

Fail-closed: without the `personalization` purpose both return the fallback and nothing is fetched.
After `identify()`, assignment follows the account id, so it is the same on every device.
