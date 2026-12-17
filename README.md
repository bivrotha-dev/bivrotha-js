# Bivrotha JavaScript SDK

Browser SDK: consent-aware event collection, flags and recommendations.

```
npm install @bivrotha/sdk
```

Docs: https://bivrotha.com/docs

This repository is a read-only mirror of the SDK in the Bivrotha monorepo. Open issues here; changes land upstream and sync automatically.

## Flags

```js
import { flag, flagValue } from "@bivrotha/sdk";
await flag("checkout_v2", { fallback: "control" });                  // variant key
await flagValue("checkout_limits", { maxItems: 10 }, { traits: { plan: "pro" } }); // typed value
```

Fail-closed: without the `personalization` purpose both return the fallback and nothing is fetched.
After `identify()`, assignment follows the account id, so it is the same on every device.
