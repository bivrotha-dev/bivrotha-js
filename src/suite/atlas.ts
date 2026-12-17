import { type AuthProvider, type AuthSession, bindAuth } from "../identity/auth";

/** @deprecated Use AuthSession. */
export type AtlasSession = AuthSession;
/** @deprecated Use AuthProvider. */
export type AtlasAuth = AuthProvider;

/**
 * @deprecated Use bindAuth(provider, bv, { groupPrefix: "suite-org:" }). Atlas adapter kept for
 * existing installs; its group ids keep the "suite-org:" prefix.
 */
export function bindAtlas(atlas: AuthProvider, bv: Parameters<typeof bindAuth>[1]): () => void {
  return bindAuth(atlas, bv, { groupPrefix: "suite-org:" });
}
