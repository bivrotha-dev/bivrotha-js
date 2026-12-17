# Autocapture and plugins

## Autocapture

Off by default. `autocapture: true` turns everything on; an object sets rules. The remote config
`autocapture` object is merged over the code rules.

```ts
init({
  propertyKey: "bvp_…",
  consent: "cookiemon",
  autocapture: { scroll: false, allow: ["main *", "nav *"], deny: [".account", "[data-private]"] },
});
```

| Event          | When                                                                                         | Attributes                                                |
| -------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `page_view`    | load; `pushState`, `replaceState` to a new path, `popstate`, `hashchange` (single-page apps) | `path`, `title`                                           |
| `click`        | click on `a`, `button`, `[role=button]`, `input[type=submit]`, `[data-bvr]`                  | `tag`, `id`, `name` (from `data-bvr`), `href` (path only) |
| `form_submit`  | form submit                                                                                  | form `id`, `name`                                         |
| `scroll_depth` | 25 / 50 / 75 / 100 % once per page                                                           | `percent`                                                 |

What is never captured, whatever the rules say:

- input values and text content (nothing on the page is read but tag, id, `data-bvr` and link paths);
- query strings of links (they often carry identifiers);
- clicks on or inside password fields, payment fields (`autocomplete="cc-…"`, Stripe and Braintree fields), or anything inside `[data-bv-no-capture]`.

`allow` limits clicks and forms to elements inside a matching selector; `deny` removes them (deny wins).
An invalid selector from the remote config fails closed (the element is not captured).

## Plugins

A plugin is `{ name, setup(host) => teardown | undefined }`. `host` has `track`, `trait`,
`getAnonymousId` and `log`. Register with `plugins: [...]` in options or `use(plugin)` later. If the
remote config has a `plugins` array, only registered plugins named there run; others are torn down, so a
plugin can be switched off without a release.

| Plugin                              | Sends                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `pageViewPlugin()`                  | `page_view` as autocapture does                                                                                   |
| `errorPlugin({ max? })`             | `$error` with `name`, `message` (300 chars) and the script path (no query, no stack), at most `max` (20) per page |
| `ecommercePlugin()`                 | `product_clicked` for clicks in `[data-bv-product-id]`, `product_added` for `[data-bv-add-to-cart="<id>"]`        |
| `replayLinkPlugin(getUrl, pollMs?)` | the `$replay_url` trait once your replay tool has a session URL                                                   |

`commerce(instance)` gives explicit e-commerce events with one naming convention: `productViewed`, `productAdded`, `productRemoved`, `checkoutStarted`, `orderCompleted`.

```ts
import { init, use, errorPlugin, replayLinkPlugin } from "@bivrotha/sdk";
init({ propertyKey: "bvp_…", consent: "cookiemon", plugins: [errorPlugin()] });
use(replayLinkPlugin(() => window.LogRocket?.sessionURL));
```
