# Consent

The SDK reads consent through a gate: `{ status(purpose), subscribe(fn) }`, where `purpose` is
`"analytics"` or `"personalization"` and `status` returns `"granted" | "denied" | "unknown"`.
Anything but `"granted"` means no storage write and no network request for that purpose.

## Adapters

All are named imports from `@bivrotha/sdk` (or `@bivrotha/sdk/consent`), read the CMP's own globals,
re-read on its change events, and treat Global Privacy Control as denied.

| Adapter                                           | CMP                                                          | analytics                   | personalization               |
| ------------------------------------------------- | ------------------------------------------------------------ | --------------------------- | ----------------------------- |
| `cookiemonGate(api?)` (or `consent: "cookiemon"`) | CookieMon                                                    | `has("analytics")`          | `has("personalization")`      |
| `onetrustGate()`                                  | OneTrust                                                     | group `C0002`               | group `C0003`                 |
| `cookiebotGate()`                                 | Cookiebot                                                    | `statistics`                | `preferences`                 |
| `usercentricsGate(event?)`                        | Usercentrics                                                 | category `statistics`       | category `functional`         |
| `didomiGate()`                                    | Didomi                                                       | `audience_measurement`      | `select_personalized_content` |
| `consentModeGate()`                               | Google Consent Mode v2 (`gtag("consent", …)` in `dataLayer`) | `analytics_storage`         | `personalization_storage`     |
| `gppGate()`                                       | IAB GPP `usnat`                                              | opt-outs deny; never grants | same                          |

`cookiemonGate` takes an optional API object (`{ has, onChange }`) for tests or a CookieMon instance that is not on `window`.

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
