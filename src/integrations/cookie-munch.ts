import { type CategoryMap, type CmpApi, type CmpGateOptions, cmpGate } from "../consent/gate";
import { registerConsentAlias } from "../consent/legacy";
import { warnDeprecated } from "../core/deprecation";
import type { ConsentGate } from "../core/types";

const GLOBALS = ["CookieMunch", "CookieMon"];

// Deprecated `consent: "cookiemunch" | "cookiemon"` strings keep resolving once this adapter loads.
registerConsentAlias("cookiemunch", GLOBALS);
registerConsentAlias("cookiemon", GLOBALS);

/**
 * Banner category -> purpose, as Cookie Munch's default categories answer it. A purpose backed by two
 * categories needs both. The ids `bv_*` are the fixed custom categories of the network scopes: add them
 * to the banner to let visitors choose (see `NETWORK_SCOPE_CATEGORIES`).
 */
export const COOKIE_MUNCH_CATEGORY_MAP: CategoryMap = {
  analytics: "statistics",
  personalization: "preferences",
  recommendations: "preferences",
  advertising: "marketing",
  measurement: "marketing",
  research: "bv_network_contribution",
  clean_room: "bv_network_linking",
};

/** Custom category id of each network consent scope (the server reads the same ids in signed receipts). */
export const NETWORK_SCOPE_CATEGORIES = {
  network_contribution: "bv_network_contribution",
  network_linking: "bv_network_linking",
  personalization_network: "bv_personalization_network",
} as const;

/**
 * The banner holds the category map (its `categories.aliases`), so it is asked by purpose name
 * first; the table above only answers a site that has no alias for a purpose.
 *
 * The banner holds the category map (its `categories.aliases`), so it is asked by purpose name
 * first; the table above only answers a site that has no alias for a purpose.
 *
 * Cookie Munch (formerly CookieMon): reads the `CookieMunch` global, then `CookieMon`. An ordinary
 * adapter over the generic `cmpGate`; pass an api object to use one directly. It asks `has(<purpose>)`
 * first and, when the banner gives no answer, the categories of `COOKIE_MUNCH_CATEGORY_MAP`; `opts.map` or
 * `opts.categoryMap` replaces that table.
 */
export function cookieMunchGate(api?: CmpApi, opts?: CmpGateOptions): ConsentGate {
  // a page's own categoryMap (CS-P11) replaces the default table; otherwise ask by category after the native answer
  return cmpGate(
    api ?? GLOBALS,
    opts?.categoryMap ? opts : { map: COOKIE_MUNCH_CATEGORY_MAP, nativeFirst: true, ...opts },
  );
}

/** @deprecated BV-DEP-0004: use cookieMunchGate (or cmpGate); CookieMon is Cookie Munch's old name. */
export const cookiemonGate: typeof cookieMunchGate = (api) => {
  warnDeprecated("BV-DEP-0004", "cookiemonGate", "0.2.0", "0.6.0", "cookieMunchGate");
  return cookieMunchGate(api);
};

/** @deprecated BV-DEP-0005: use CmpApi. */
export type CookieMonApi = CmpApi;
