/** A signed-in session as any identity provider's browser client reports it. */
export interface AuthSession {
  accountId: string;
  emailVerified?: boolean;
  orgId?: string;
}

/** An identity provider's auth listener: called with the session, or null on sign-out; returns an unsubscribe. */
export interface AuthProvider {
  onAuthChange(fn: (session: AuthSession | null) => void): () => void;
}

export interface BindAuthOptions {
  /** Prefix for the `group_id` trait set from the session's orgId. Default "org:". */
  groupPrefix?: string;
  /**
   * Prefix an earlier install stored group ids under. When set, the trait also carries
   * `legacy_group_id: <legacyGroupPrefix><orgId>` so rules keyed on the old id keep matching
   * (read-both) while `group_id` uses `groupPrefix` (write-new).
   */
  legacyGroupPrefix?: string;
}

interface Target {
  identify(ids: { accountId: string }): void;
  trait(t: Record<string, unknown>): void;
  reset(): void;
}

/**
 * Wires any identity provider's sign-in to identity: sign-in identifies with the provider's account
 * id and records the organisation as a group trait; sign-out calls reset() so the next visitor on
 * the device starts anonymous. Nothing is tracked here. Returns the unsubscribe.
 */
export function bindAuth(provider: AuthProvider, bv: Target, o: BindAuthOptions = {}): () => void {
  const prefix = o.groupPrefix ?? "org:";
  let current: string | undefined;
  return provider.onAuthChange((s) => {
    if (!s?.accountId) {
      if (current !== undefined) bv.reset();
      current = undefined;
      return;
    }
    if (s.accountId === current) return;
    if (current !== undefined) bv.reset(); // a different account on the same device
    current = s.accountId;
    bv.identify({ accountId: s.accountId });
    if (!s.orgId) return;
    const t: Record<string, unknown> = { group_id: `${prefix}${s.orgId}` };
    if (o.legacyGroupPrefix) t.legacy_group_id = `${o.legacyGroupPrefix}${s.orgId}`;
    bv.trait(t);
  });
}
