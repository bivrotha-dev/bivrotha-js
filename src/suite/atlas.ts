import { type AuthProvider, type AuthSession, bindAuth } from "../identity/auth";

/** @deprecated Use AuthSession. */
export type AtlasSession = AuthSession;
/** @deprecated Use AuthProvider. */
export type AtlasAuth = AuthProvider;

/**
 * @deprecated Use bindAuth(provider, bv, { groupPrefix: "org:" }). Atlas adapter kept for
 * existing installs; group ids use the neutral "org:" prefix (stored "suite-org:" values were
 * migrated server-side and are still read).
 */
export function bindAtlas(atlas: AuthProvider, bv: Parameters<typeof bindAuth>[1]): () => void {
  return bindAuth(atlas, bv, { groupPrefix: "org:" });
}
