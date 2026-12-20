# Consent

The SDK reads consent through a gate: `{ status(purpose), subscribe(fn) }`, where `purpose` is
`"analytics"` or `"personalization"` and `status` returns `"granted" | "denied" | "unknown"`.
Anything but `"granted"` means no storage write and no network request for that purpose.

## The generic gate

`consent: "MyCmp"` (or `cmpGate("MyCmp")` / `cmpGate(["NewName", "OldName"])`) reads a window global
that exposes `has(purpose) -> boolean | undefined` and `onChange(fn) -> unsubscribe`. The global is
looked up on every check, so a CMP that loads after the SDK is picked up. `cmpGate(api)` also takes
the API object directly (useful in tests).

### Your own category names

A CMP that names its categories its own way (`statistics`, `marketing`) is mapped to purposes with
`cmpGate(api, { categoryMap: { statistics: ["analytics"], marketing: ["advertising"] } })`, or
`init({ consent: { global: "MyCmp", categoryMap } })` (`consentCategoryMap` is the older spelling of
the same). A target is a purpose or a consent scope: `{ preferences: ["personalization_site"] }`
answers `personalization` and `recommendations`, as the server does. A purpose is granted when every category mapped to
it is granted, denied when any is denied, unknown otherwise; a purpose no category maps to is asked of
the CMP by its own name. `functional` is a category name here, never a purpose: map it to
`personalization` (or whichever you mean). Put the same map on the property
(`PUT /api/v1/consent/settings` with `propertyId` and `categoryMap`) so webhook receipts agree.

## CMP adapters

Named imports from `@bivrotha/sdk` (or `@bivrotha/sdk/consent`), one per consent management
platform: each reads that CMP's own globals, re-reads on its change events and treats Global Privacy
Control as denied. Which adapter maps which CMP category to which purpose is listed in the
[CMP integration guide](https://bivrotha.com/docs/integrations/consent-management-platforms).

Product-specific adapters (and their deprecated `consent` string aliases) live in
`@bivrotha/sdk/integrations`, not here; importing that entry registers the aliases. Your own
aliases: `registerConsentAlias("mycmp", ["MyCmp", "OldCmpName"])`.

Your own CMP:

```ts
init({
  propertyKey: "bvp_…",
  consent: {
    status: (p) => (myCmp.allowed(p) ? "granted" : myCmp.decided() ? "denied" : "unknown"),
    subscribe: (fn) => myCmp.onChange(fn), // return an unsubscribe function
  },
});
```

## Lifecycle of queued events

| State                       | Events                                                                             | Storage                         | Network                                           |
| --------------------------- | ---------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------- |
| **unknown** (no answer yet) | **held** in memory, up to `maxQueue`                                               | none                            | none (not even the remote config)                 |
| **granted**                 | held events are **released**: stamped with the stored or new anonymous id and sent | id, session and queue persisted | yes                                               |
| **denied**                  | held events are **discarded**; new events are dropped                              | none                            | none                                              |
| **granted, then revoked**   | queue **discarded**; id, session and config cache deleted                          | cleared                         | one `consent.revoke` event (no stored id is kept) |

Per purpose: an event mapped to `personalization` in the remote config (`purposes`) is sent only when that purpose is granted as well, and is dropped at send time otherwise.
Flags, profile features and recommendations need `personalization`; without it they return the fallback, `{}` and `[]` and make no request.

## Sharing the choice with your server

The SDK keeps the consent state in memory and gives it to your app through `onConsentChange`. To let
your own server see the choice (for example `@bivrotha/node/middleware`, `consentFrom()` in
`@bivrotha/next/server`), have the SDK write it to a first-party cookie:

```ts
init({ propertyKey: "bvp_…", storage: "cookie", consentCookie: true });
```

`consentCookie: true` writes `bvr_consent` (`bvr_<name>_consent` for a named instance; a string sets
the name) every time the consent gate reports a change, and once at init. The value is the granted
purposes as short names, comma separated: `analytics,personalization`. `Path=/; SameSite=Lax`,
plus `Secure` on https; `Domain` comes from `cookieDomain` and the lifetime from `cookieDays`. When no
purpose is granted the cookie is deleted. It records only the visitor's choice, never an identifier, and
works with any `storage` value. With `storage: "cookie"` the anonymous id is in `bvr_aid`; the server
helpers read both names by default. A `consentCookie` set through the loader snippet
(`loaderSnippet({ init: { consentCookie: true } })`) reaches the full bundle with the other options.

## Global Privacy Control

GPC (`navigator.globalPrivacyControl === true`) denies the purposes your region's policy row removes for
it, by default `advertising`, `research` and `clean_room`; analytics and the rest keep following the CMP.
The browser SDK learns the row from the `consent` block of `GET /v1/sdk-config` (country and subdivision
come from the edge), and starts on that default until the block arrives. Do Not Track
(`navigator.doNotTrack === "1"`) does the same with the row's `dntRemoves`, only where `honorDnt` is on.

`respectGpc` is the older, blunt switch and wins over the remote block: `respectGpc: true` denies every
purpose under GPC, `respectGpc: () => inRegionWhereGpcIsBinding()` decides per page, `false` ignores GPC.
`setGpcPolicy(on, removes?)` and `setDntPolicy(on, removes?)` set the same page-wide policy by hand.

In an `opt_out` region a purpose in the block's `defaultPurposes` counts as granted until the visitor
answers, when you pass `regionConsent: true` (the SDK then fetches the config before the banner is
answered). Without it nothing is sent before the CMP answers.
