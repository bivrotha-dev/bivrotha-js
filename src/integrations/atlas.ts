import { warnDeprecated } from "../core/deprecation";
import { type AuthProvider, type AuthSession, bindAuth } from "../identity/auth";

/** @deprecated BV-DEP-0001: use AuthSession. */
export type AtlasSession = AuthSession;
/** @deprecated BV-DEP-0002: use AuthProvider. */
export type AtlasAuth = AuthProvider;

/** Group-id prefix older installs of this adapter stored; still written as `legacy_group_id`. */
export const LEGACY_GROUP_PREFIX = "suite-org:";

/**
 * @deprecated BV-DEP-0003: use bindAuth. Atlas adapter kept for existing installs. Group ids migrate
 * read-both/write-new: `group_id` gets the generic `org:` prefix and `legacy_group_id` keeps the
 * stored `suite-org:` id, so audiences and destinations keyed on either keep matching.
 */
export function bindAtlas(atlas: AuthProvider, bv: Parameters<typeof bindAuth>[1]): () => void {
  warnDeprecated("BV-DEP-0003", "bindAtlas", "0.2.0", "0.6.0", "bindAuth");
  return bindAuth(atlas, bv, { legacyGroupPrefix: LEGACY_GROUP_PREFIX });
}
