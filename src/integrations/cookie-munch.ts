import { type CategoryMap, type CmpApi, cmpGate } from "../consent/gate";
import { registerConsentAlias } from "../consent/legacy";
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
 * Cookie Munch (formerly CookieMon): reads the `CookieMunch` global, then `CookieMon`. An ordinary
 * adapter over the generic `cmpGate`; pass an api object to use one directly. It asks `has(<purpose>)`
 * first and, when the banner gives no answer, the categories of `COOKIE_MUNCH_CATEGORY_MAP`; `map` replaces
 * that table.
 */
export function cookieMunchGate(
  api?: CmpApi,
  map: CategoryMap = COOKIE_MUNCH_CATEGORY_MAP,
): ConsentGate {
  return cmpGate(api ?? GLOBALS, { map, nativeFirst: true });
}

/** @deprecated Use cookieMunchGate (or cmpGate); CookieMon is Cookie Munch's old name. */
export const cookiemonGate = cookieMunchGate;

/** @deprecated Use CmpApi. */
export type CookieMonApi = CmpApi;
