# Frameworks

All bindings share one model: an `Instance` (from `createInstance`), and reactive reads of flags,
profile features, recommendations and consent that return safe fallbacks until the instance exists
and whenever consent is missing. None of them create anything during server rendering.

## One copy of the SDK

`@bivrotha/react`, `@bivrotha/next`, `@bivrotha/vue` and `@bivrotha/svelte` take `@bivrotha/sdk` as a
peer dependency (`>=0.4.0 <1`), so you install both and your app and the binding share one copy.
Two copies would each keep their own queue, consent state and storage keys. When two copies start an
instance with the same `name`, the second one throws
`two copies of @bivrotha/sdk are loaded (0.4.0 and 0.5.0); dedupe so the framework packages and your app resolve one copy`.

Find the copies with `pnpm why @bivrotha/sdk` or `npm ls @bivrotha/sdk`. With pnpm, force one
version for the whole workspace:

```json
{ "pnpm": { "overrides": { "@bivrotha/sdk": "0.5.0" } } }
```

(npm: `"overrides": { "@bivrotha/sdk": "0.5.0" }`; Yarn: `"resolutions"`.) The script-tag build keeps
its own copy per window global; give each its own `name` (see [loader-and-csp.md](loader-and-csp.md)).

## React: `@bivrotha/react`

`npm i @bivrotha/sdk @bivrotha/react`

```tsx
import {
  BivrothaProvider,
  useFlag,
  useProfile,
  useRecommendations,
  useConsent,
  useTrack,
} from "@bivrotha/react";

<BivrothaProvider options={{ propertyKey: "bvp_…", consent: "MyCmp", pollMs: 60000 }}>
  <App />
</BivrothaProvider>;
```

`options` creates the instance on mount and destroys it on unmount (re-created only when `propertyKey`
or `name` changes). Or pass `instance={bv}` to use one you created, for example a typed
`createInstance<Events>()`; the provider never destroys an instance it did not create.

| Hook                                                   | Value                                                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `useFlag(key, fallback = "control")`                   | variant                                                                                             |
| `useFlagValue<T>(key, fallback: T, opts?)`             | typed flag value (boolean, number, string, JSON)                                                    |
| `useProfile(patterns = ["*"])`                         | feature map                                                                                         |
| `useRecommendations({ candidateIds, limit, seenIds })` | `{ id, score }[]`                                                                                   |
| `useFlagResult(key, fallback, { suspense? })`          | `Result<string>`                                                                                    |
| `useFlagValueResult<T>(key, fallback, opts)`           | `Result<T>`                                                                                         |
| `useProfileResult(patterns, { suspense? })`            | `Result<FeatureMap>`                                                                                |
| `useRecommendationsResult(opts, { suspense? })`        | `Result<RecItem[]>`                                                                                 |
| `useMessages({ limit, suspense })`                     | `Result<InAppMessage[]>` + `markRead`, `refresh`                                                    |
| `usePreferences({ suspense })`                         | `Result<Record<string, unknown> \| null>` + `set`, `clear`, `notInterested`, `hideBrand`, `refresh` |
| `useConsent()`                                         | `{ analytics, personalization }`                                                                    |
| `useTrack()`                                           | stable `track`, typed by `bivrotha generate`                                                        |
| `useBivrotha()`                                        | the instance or null                                                                                |

### Loading and error state

`Result<T>` is `{ data: T; status: "idle" | "loading" | "ready" | "error"; error?: unknown }`.
`status` is `idle` before the instance exists (server render, first client render) and `data` is the
fallback until it is `ready`; an error keeps the last `data`. Without the personalization purpose a
flag result is `ready` with the fallback and no request is sent. The reads run again on a consent
change and, for flags, when the rule set changes.

```tsx
import { Suspense } from "react";
import { useFlagValueResult, useMessages } from "@bivrotha/react";

function Checkout() {
  const cfg = useFlagValueResult("checkout_cfg", { steps: 3 });
  if (cfg.status === "loading") return <Spinner />;
  return <Steps count={cfg.data.steps} />;
}

function Inbox() {
  const { data, markRead } = useMessages({ limit: 10 });
  return data.map((m) => <Message key={m.id} {...m} onSeen={() => markRead([m.id])} />);
}

// Suspense: the hook throws the pending read to <Suspense> and an error to the error boundary
function Steps2() {
  const { data } = useFlagValueResult("checkout_cfg", { steps: 3 }, { suspense: true });
  return <Steps count={data.steps} />;
}
<Suspense fallback={<Spinner />}>
  <Steps2 />
</Suspense>;
```

Vue returns the same shape as a ref (`const cfg = bv.useFlagValueResult("checkout_cfg", { steps: 3 })`,
`cfg.value.status`, with `bv.useMessages()` and `bv.usePreferences()` next to it) and Svelte as a
store (`bv.flagValueResult(...)`, `bv.messages()`, `bv.preferences()`; `$store.status`). Each result
also has `refresh()`.

### No flicker: bootstrap

`init({ bootstrap: { flags } })` (or `options={{ bootstrap: { flags } }}` on the provider) takes
what the server already decided, and `useFlag` shows it on its first render, on the server and in
the browser, so there is no control frame. In the Next.js App Router, in a server layout:

```tsx
import { anonymousIdFrom, consentFrom, serverBootstrap } from "@bivrotha/next/server";
import { cookies } from "next/headers";
import { BivrothaNext } from "@bivrotha/next/client";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const { flags } = await serverBootstrap({
    propertyKey: "bvp_…",
    origin: "https://shop.example.com",
    subject: anonymousIdFrom(jar),
    personalization: consentFrom(jar).includes("personalization"),
  });
  return (
    <BivrothaNext options={{ propertyKey: "bvp_…", consentCookie: true, bootstrap: { flags } }}>
      {children}
    </BivrothaNext>
  );
}
```

Exposure order: the bootstrapped rule set is evaluated in the browser, so the first `flagSync` or
`useFlag` queues the one `$exposure` for the variant; the live document later sends a second
event only if it changes the variant. See [flags](https://bivrotha.com/docs/flags#no-flicker-bootstrap-and-synchronous-reads).

## Next.js: `@bivrotha/next`

`npm i @bivrotha/sdk @bivrotha/react @bivrotha/next`

Client (`"use client"` file): `BivrothaNext` is the provider with page views on load and on every App
Router and Pages Router navigation; all React hooks are re-exported from `@bivrotha/next/client`.

Pages Router, from the router's own events instead of `history.pushState`:

```tsx
// pages/_app.tsx
import { useRouter } from "next/router";
import { BivrothaNext } from "@bivrotha/next/client";

export default function App({ Component, pageProps }) {
  const router = useRouter();
  return (
    <BivrothaNext router={router} options={{ propertyKey: "bvp_…", consent: "MyCmp" }}>
      <Component {...pageProps} />
    </BivrothaNext>
  );
}
```

With `router`, page views come from `routeChangeComplete` (and the first page once the router is
ready), and autocapture page views are turned off so nothing counts twice. Or call
`usePagesRouterTracking(router)` yourself inside a provider.

Server: `serverFlag(key, { propertyKey, origin, subject, personalization })` and `serverFlags(...)`
evaluate flags with the same hash as the browser, so the server render matches the client.
`anonymousIdFrom(await cookies())` reads the `bvr_aid` cookie (browser `storage: "cookie"`) and
`consentFrom(await cookies())` returns the granted purposes from the `bvr_consent` cookie (browser
`consentCookie: true`, see [consent](consent.md#sharing-the-choice-with-your-server)).
`personalization` must come from a consent record: `consentFrom(...).includes("personalization")` or your own;
anything but `true` returns defaults. Every framework's `init` takes the same options, so
`consentCookie` works in React, Next, Vue and Svelte as in plain JS.

## Vue 3: `@bivrotha/vue`

`npm i @bivrotha/sdk @bivrotha/vue` (the same bindings are also `@bivrotha/sdk/vue`).

```ts
import * as vue from "vue";
import { createBivrothaVue } from "@bivrotha/vue";

export const bv = createBivrothaVue(vue); // no Vue dependency in the SDK: you pass it in
app.use(bv.plugin, { propertyKey: "bvp_…", consent: "MyCmp" });

// in setup():
const variant = bv.useFlag("checkout"); // Ref<string>
const profile = bv.useProfile(["affinity:*", "intent"]);
const items = bv.useRecommendations({ candidateIds });
```

The instance is also `this.$bv` and `inject("bivrotha")`.

Route tracking with vue-router: `bv.trackRouter(instance, router)` after `app.use(router)` sends
`page_view` after the first navigation and each change of path. Turn `autocapture.pageView` off.

## Svelte: `@bivrotha/svelte`

`npm i @bivrotha/sdk @bivrotha/svelte` (the stores are also `@bivrotha/sdk/svelte`). Stores
follow the Svelte store contract, so `$store` works in Svelte 4 and 5. Shortest form:

```svelte
<script>
  import { bivrotha } from "@bivrotha/svelte";
  const bv = bivrotha({ propertyKey: "bvp_…", consent: "MyCmp" });
  const checkout = bv.flag("checkout");
</script>
```

Or with the stores directly:

```svelte
<script>
  import { createInstance } from "@bivrotha/sdk";
  import { flagStore, profileStore, recommendationsStore, consentStore } from "@bivrotha/sdk/svelte";
  const bv = createInstance({ propertyKey: "bvp_…", consent: "MyCmp" });
  const checkout = flagStore(bv, "checkout");
</script>
{#if $checkout === "b"}<NewCheckout />{:else}<Checkout />{/if}
```

SvelteKit: create the instance in a browser-only module or `onMount`; on the server it is inert.
Route tracking: `trackPageViews(bv, page)` (with `page` from `$app/stores`, or any store of a URL or
path) sends `page_view` for the first path and each change; turn `autocapture.pageView` off.
