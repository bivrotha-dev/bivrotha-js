// Preference keys (PF-71): a stated preference and a stated aspect value are one record. A key is a
// short name (`brand`) or an aspect key (`commerce.favorite_brands`); either names the same entry,
// which is stored under the short name when the aspect has one. Checked here so a bad key fails in
// the page and not as a 422 on the wire.
import type { AspectKey, CustomAspectKey } from "./core/aspects";

/** The standard preference names. */
export type StandardPreferenceKey =
  | "size"
  | "sizes"
  | "brand"
  | "category"
  | "price_band"
  | "price_bands"
  | "condition"
  | "locale"
  | "channel_email"
  | "channel_sms"
  | "channel_push"
  | "channel_in_app"
  | "automated_decision_opt_out"
  | "channel_discord"
  | "channel_post"
  | "global_opt_out"
  | "message_frequency"
  | "quiet_hours"
  | "message_timezone"
  | "message_format"
  | "not_interested"
  | "hidden_brands"
  | "hidden_items"
  | "hidden_sellers"
  | "followed_sellers"
  | "hidden_owners"
  | "followed_owners"
  | "followed_brands"
  | "followed_categories"
  | "topics"
  | "paused_until"
  | "wearers"
  | "saved_searches"
  | "aspects";

/** One entry of the `sizes` preference (PF-72): a size in one garment domain. At most 100 entries, none twice. */
export interface SizeEntry {
  /** shoes (or footwear), tops, bottoms, dresses or outerwear. */
  domain: "shoes" | "footwear" | "tops" | "bottoms" | "dresses" | "outerwear";
  /** The size as written in its system: `10.5`, `44.5`, `M`. 1 to 32 characters. */
  value: string;
  /** us, uk, eu, fr, it, jp, au, intl, alpha, cm, in or mondopoint; without one the catalog's or org's system is assumed. */
  system?: string;
  /** Which table of the domain the value is read in; the men's table (dresses: the women's) when left out. */
  scale?: "mens" | "womens" | "kids" | "unisex";
  /** Kept with the entry, not compared. */
  width?: string;
  length?: string;
}

/**
 * A key of `preferences.set`, `preferences.get({ keys })` and an audience `preference` leaf: a
 * standard name, an aspect key a person can state (its sources include `declared`), or an org's
 * own key. Other strings are accepted: the org's custom keys are not known to the SDK.
 */
export type PreferenceKey = StandardPreferenceKey | AspectKey | CustomAspectKey | (string & {});

/** The pattern of a preference key: a name, or `domain.field`. */
export const PREFERENCE_KEY = /^[a-z][a-z0-9_]{0,63}(\.[a-z][a-z0-9_]{0,63})?$/;

/** Most keys one read may ask for. */
export const MAX_PREFERENCE_KEYS = 50;

/**
 * The standard names that stand for an aspect (short name -> aspect key). A write or read under
 * either name is one entry; `preferences.get()` answers it under the short name with `aspect`.
 */
export const PREFERENCE_ASPECTS: Readonly<Record<string, string>> = {
  brand: "commerce.favorite_brands",
  hidden_brands: "commerce.avoided_brands",
  locale: "communication_preferences.preferred_language",
  channel_email: "communication_preferences.email_opt_in",
  channel_sms: "communication_preferences.sms_opt_in",
  channel_push: "communication_preferences.push_opt_in",
  channel_in_app: "communication_preferences.in_app_messages_enabled",
  condition: "marketplace_buyer.preferred_item_condition",
  automated_decision_opt_out: "predictions_scores.automated_decision_opt_out",
};

/**
 * The `keys` query parameter of a preferences read: 1..50 keys, each a preference key, as a comma
 * list. Throws a RangeError naming the problem.
 */
export function preferenceKeysParam(keys: readonly string[]): string {
  if (keys.length < 1 || keys.length > MAX_PREFERENCE_KEYS)
    throw new RangeError(`preferences.get: keys takes 1..${MAX_PREFERENCE_KEYS} keys`);
  const bad = keys.find((k) => !PREFERENCE_KEY.test(k));
  if (bad !== undefined)
    throw new RangeError(
      `preferences.get: ${JSON.stringify(bad)} is not a preference key (a name, or an aspect key such as commerce.favorite_brands)`,
    );
  return [...new Set(keys)].join(",");
}

/** Adds `keys` to the query of a preferences read; leaves it alone when none are asked for. */
export function applyPreferenceKeys(q: URLSearchParams, keys: readonly string[] | undefined): void {
  if (keys !== undefined) q.set("keys", preferenceKeysParam(keys));
}
