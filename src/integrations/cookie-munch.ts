import { type CmpApi, type CmpGateOptions, cmpGate } from "../consent/gate";
import { registerConsentAlias } from "../consent/legacy";
import { warnDeprecated } from "../core/deprecation";
import type { ConsentGate } from "../core/types";

const GLOBALS = ["CookieMunch", "CookieMon"];

// Deprecated `consent: "cookiemunch" | "cookiemon"` strings keep resolving once this adapter loads.
registerConsentAlias("cookiemunch", GLOBALS);
registerConsentAlias("cookiemon", GLOBALS);

/**
 * Cookie Munch (formerly CookieMon): reads the `CookieMunch` global, then `CookieMon`. An ordinary
 * adapter over the generic `cmpGate`; pass an api object to use one directly.
 */
export function cookieMunchGate(api?: CmpApi, opts?: CmpGateOptions): ConsentGate {
  return cmpGate(api ?? GLOBALS, opts);
}

/** @deprecated BV-DEP-0004: use cookieMunchGate (or cmpGate); CookieMon is Cookie Munch's old name. */
export const cookiemonGate: typeof cookieMunchGate = (api) => {
  warnDeprecated("BV-DEP-0004", "cookiemonGate", "0.2.0", "0.6.0", "cookieMunchGate");
  return cookieMunchGate(api);
};

/** @deprecated BV-DEP-0005: use CmpApi. */
export type CookieMonApi = CmpApi;
