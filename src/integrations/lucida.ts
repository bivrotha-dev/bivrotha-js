// The bridge into the Lucida browser SDK (C4.1): the targeting context becomes the person properties
// of the flag request, which Lucida evaluates with and does not store, so network-derived values may
// be in them. Only two plain markers are stored on captured events.
import { contextProperties, type TargetingContext } from "../features/context";

/** What the bridge reads from the Bivrotha client. */
interface Source {
  getAnonymousId(): string;
  context(): Promise<TargetingContext>;
  on(event: "consent", fn: () => void): () => void;
}

/** What it calls on the Lucida client. */
export interface LucidaClient {
  register(props: Record<string, unknown>): void;
  setPersonPropertiesForFlags(props: Record<string, unknown>, reload?: boolean): void;
  resetPersonPropertiesForFlags(): void;
  reloadFlags(): Promise<void>;
}

/** Options for Lucida's `init`: the same visitor id in both, and no flag request before the context. */
export const lucidaOptions = (bv: Pick<Source, "getAnonymousId">) => ({
  bootstrap: { distinctId: bv.getAnonymousId() },
  disableFlagsOnFirstLoad: true,
});

/**
 * Loads Lucida's flags with the visitor's context, and again when consent changes. Resolves once the
 * first load is in. Without personalization consent the context is empty and
 * `bivrotha_personalized` is false: a targeted flag requires it true, so the person gets the default.
 */
export async function bindLucida(bv: Source, lucida: LucidaClient): Promise<() => void> {
  const apply = async () => {
    const c = await bv.context();
    // exposures carry these: who the visitor is here, and whether to count them apart
    lucida.register({
      bivrotha_anonymous_id: bv.getAnonymousId(),
      bivrotha_personalized: c.assignment.personalized,
    });
    lucida.resetPersonPropertiesForFlags(); // a withdrawal must not leave the old values behind
    lucida.setPersonPropertiesForFlags(contextProperties(c), false);
    await lucida.reloadFlags();
  };
  const off = bv.on("consent", () => void apply());
  await apply();
  return off;
}
