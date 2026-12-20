// Type-check cost, fixture 2 of 3: one domain's types, used with `satisfies` (what application code does).
import type { MarketplaceSellerAspects } from "../../src/aspects/marketplace_seller";

export const traits = {
  "marketplace_seller.fulfilment_method": "self_ship",
  "marketplace_seller.is_seller": true,
} satisfies MarketplaceSellerAspects;
