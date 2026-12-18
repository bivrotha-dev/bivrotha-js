import { type AuthProvider, type AuthSession, bindAuth } from "../identity/auth";

/** @deprecated Use AuthSession. */
export type AtlasSession = AuthSession;
/** @deprecated Use AuthProvider. */
export type AtlasAuth = AuthProvider;

/**
 * @deprecated Use bindAuth(provider, bv). Adapter kept for existing installs; it now writes the
 * neutral "org:" group prefix (the legacy "suite-org:" ids are still read and were migrated).
 */
export function bindAtlas(atlas: AuthProvider, bv: Parameters<typeof bindAuth>[1]): () => void {
  return bindAuth(atlas, bv, { groupPrefix: "org:" });
}
