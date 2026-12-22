# Helpers

Code most integrations write around the SDK, ready to import. Each one is opt-in, lives in its own
subpath file (nothing is added to `@bivrotha/sdk` or `@bivrotha/sdk/core`) and does nothing until you
call it. Server code is safe to import: every helper checks for a page first.

```ts
import {
  captureClickIds,
  getClickIds,
  outboundLinks,
  downloads,
  elementViews,
  loadWhenConsented,
  isBot,
  normalizeEmail,
  normalizePhone,
  hashIdentifier,
  scrubPii,
} from "@bivrotha/sdk/helpers";
```

## Click ids

`captureClickIds()` keeps the click ids a paid link appends to the landing URL (`gclid`, `gbraid`,
`wbraid`, `dclid`, `fbclid`, `msclkid`, `ttclid`, `twclid`, `li_fat_id`, `epik`, `rdt_cid`, `sccid`) in
`localStorage` as the first and the latest landing that had any, so a purchase days later can send
them. Call it only for a visitor who agreed to advertising.

```ts
bv.on("consent", () => bv.consentState().advertising === "granted" && captureClickIds());
const ids = getClickIds(); // { first: { gclid }, last: { gclid }, at }
bv.track("purchase", { ...ids?.last, total: 42 });
```

## Capture plugins

Like `autocapture`, they read no text and no query string, skip `[data-bv-no-capture]`, password and
payment fields, and return a function that stops them.

```ts
const stops = [
  outboundLinks(bv.track, { internalHosts: ["shop.example.com"] }), // outbound_click { target_host, path }
  downloads(bv.track), // download { file_id, file_type, path }
  elementViews(bv.track), // element_view { name }, for [data-bv-view="pricing"]
];
```

## A script only after consent

```ts
await loadWhenConsented(bv, "advertising", "https://tags.example.net/t.js", {
  attrs: { "data-id": "1" },
});
```

The tag is added when the purpose is granted (at once if it already is), never before, never twice. It
rejects when the file does not load.

## Identifiers for ad platforms

`normalizeEmail` trims and lower-cases (for gmail.com also drops dots and `+tag`), `normalizePhone`
gives E.164 (give `defaultCallingCode` for national numbers), `hashIdentifier("email" | "phone", raw)`
is the SHA-256 hex of the normalized value. All three return `null` for a value that does not normalize.
`scrubPii(props)` returns a copy with keys like `password`, `token`, `card_number` set to `[redacted]` and
email addresses inside text replaced by `[email]`.

Every SDK has the same four functions, run against one set of vectors (`identifierHelpers` in
`sdk/conformance.json`): `@bivrotha/node/identifiers`, `@bivrotha/react-native/identifiers`, Python
`bivrotha.identifiers`, Go `NormalizeEmail`, and the other server and mobile SDKs.

## Bots

`isBot()` is true for crawlers, monitors and automated browsers (`navigator.webdriver`). It is a
heuristic for skipping tracking, not a way to block anyone.

## Components

| Framework | Import                         | What                                                                               |
| --------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| React     | `@bivrotha/react/components`   | `<ConsentGate purpose>`, `<TrackView event>`, `<TrackClick event>`                 |
| Vue       | `@bivrotha/sdk/vue/components` | `createBivrothaVueComponents(vue)`: `ConsentGate`, `v-track-view`, `v-track-click` |
| Svelte    | `@bivrotha/sdk/svelte/actions` | `use:trackView`, `use:trackClick`, `consentGranted(bv, purpose)` store             |

```tsx
<ConsentGate purpose="advertising"><AdBanner /></ConsentGate>
<TrackView event="pricing_seen" props={{ plan: "pro" }}><Pricing /></TrackView>
<TrackClick event="cta_click" props={{ where: "hero" }}><button>Start</button></TrackClick>
```

```vue
<section v-track-view="{ event: 'pricing_seen' }">
<button v-track-click="{ event: 'cta_click', props: { where: 'hero' } }">
```

```svelte
<section use:trackView={{ i: bv, event: "pricing_seen" }}>
<button use:trackClick={{ i: bv, event: "cta_click" }}>
{#if $adsAllowed}...{/if}   <!-- const adsAllowed = consentGranted(bv, "advertising") -->
```

## Server: request context

`@bivrotha/node/context` binds a request's consent, subject and end-user context once;
`fromContext()` returns that client anywhere below it, across awaits. Python has
`bivrotha.context.with_subject` / `from_context` (contextvars); Go has `WithSubject(ctx, subject)`,
`FromContext(ctx)`, `Client.TrackCtx` and `SubjectMiddleware`.

```ts
app.use(expressContext(bv)); // reads the bvr_aid and bvr_consent cookies
export const signedUp = () => fromContext()?.track("signup", {});
```
