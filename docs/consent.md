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

## Global Privacy Control

GPC (`navigator.globalPrivacyControl === true`) forces every purpose to denied. To honour it only where
it is binding, pass `respectGpc: () => inRegionWhereGpcIsBinding()` (or call `setGpcPolicy`). The policy is page-wide.
