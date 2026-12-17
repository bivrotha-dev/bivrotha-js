/** A signed-in Atlas session as the Atlas browser client reports it. */
export interface AtlasSession {
  accountId: string;
  emailVerified?: boolean;
  orgId?: string;
}

/** The Atlas browser client's auth listener: called with the session, or null on sign-out; returns an unsubscribe. */
export interface AtlasAuth {
  onAuthChange(fn: (session: AtlasSession | null) => void): () => void;
}

interface Target {
  identify(ids: { accountId: string }): void;
  trait(t: Record<string, unknown>): void;
  reset(): void;
}

/**
 * Wires Atlas sign-in to identity (SUITE-2): sign-in identifies with the Atlas account id (the suite's
 * shared person id) and records the organisation as a group trait; sign-out calls reset() so the next
 * visitor on the device starts anonymous. Atlas's own server webhook sends signed_in / signed_out
 * events, so nothing is tracked here. Returns the unsubscribe.
 */
export function bindAtlas(atlas: AtlasAuth, bv: Target): () => void {
  let current: string | undefined;
  return atlas.onAuthChange((s) => {
    if (!s?.accountId) {
      if (current !== undefined) bv.reset();
      current = undefined;
      return;
    }
    if (s.accountId === current) return;
    if (current !== undefined) bv.reset(); // a different account on the same device
    current = s.accountId;
    bv.identify({ accountId: s.accountId });
    if (s.orgId) bv.trait({ group_id: `suite-org:${s.orgId}` });
  });
}
