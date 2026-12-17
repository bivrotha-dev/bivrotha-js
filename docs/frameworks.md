# Frameworks

All bindings share one model: an `Instance` (from `createInstance`), and reactive reads of flags,
profile features, recommendations and consent that return safe fallbacks until the instance exists
and whenever consent is missing. None of them create anything during server rendering.

## React: `@bivrotha/react`

```tsx
import {
  BivrothaProvider,
  useFlag,
  useProfile,
  useRecommendations,
  useConsent,
  useTrack,
} from "@bivrotha/react";

<BivrothaProvider options={{ propertyKey: "bvp_…", consent: "cookiemon", pollMs: 60000 }}>
  <App />
</BivrothaProvider>;
```

`options` creates the instance on mount and destroys it on unmount (re-created only when `propertyKey`
or `name` changes). Or pass `instance={bv}` to use one you created, for example a typed
`createInstance<Events>()`; the provider never destroys an instance it did not create.

| Hook                                                   | Value                                            |
| ------------------------------------------------------ | ------------------------------------------------ |
| `useFlag(key, fallback = "control")`                   | variant                                          |
| `useProfile(patterns = ["*"])`                         | feature map                                      |
| `useRecommendations({ candidateIds, limit, seenIds })` | `{ id, score }[]`                                |
| `useConsent()`                                         | `{ analytics, personalization }`                 |
| `useTrack()`                                           | stable `track` (typed with `useTrack<Events>()`) |
| `useBivrotha()`                                        | the instance or null                             |

## Next.js: `@bivrotha/next`

Client (`"use client"` file): `BivrothaNext` is the provider with page views on load and on every App
Router and Pages Router navigation; all React hooks are re-exported from `@bivrotha/next/client`.

Server: `serverFlag(key, { propertyKey, origin, subject, personalization })` and `serverFlags(...)`
evaluate flags with the same hash as the browser, so the server render matches the client.
`anonymousIdFrom(await cookies())` reads the `bvr_aid` cookie (browser `storage: "cookie"`).
`personalization` must come from your own consent record; anything but `true` returns defaults.

## Vue 3: `@bivrotha/sdk/vue`

```ts
import * as vue from "vue";
import { createBivrothaVue } from "@bivrotha/sdk/vue";

export const bv = createBivrothaVue(vue); // no Vue dependency in the SDK: you pass it in
app.use(bv.plugin, { propertyKey: "bvp_…", consent: "cookiemon" });

// in setup():
const variant = bv.useFlag("checkout"); // Ref<string>
const profile = bv.useProfile(["interest.*"]);
const items = bv.useRecommendations({ candidateIds });
```

The instance is also `this.$bv` and `inject("bivrotha")`.

## Svelte: `@bivrotha/sdk/svelte`

Stores follow the Svelte store contract, so `$store` works in Svelte 4 and 5:

```svelte
<script>
  import { createInstance } from "@bivrotha/sdk";
  import { flagStore, profileStore, recommendationsStore, consentStore } from "@bivrotha/sdk/svelte";
  const bv = createInstance({ propertyKey: "bvp_…", consent: "cookiemon" });
  const checkout = flagStore(bv, "checkout");
</script>
{#if $checkout === "b"}<NewCheckout />{:else}<Checkout />{/if}
```

SvelteKit: create the instance in a browser-only module or `onMount`; on the server it is inert.
