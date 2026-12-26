/** One value another product's flag evaluation may read, with whether it may also be stored there. */
export interface Exportable {
  exportable: boolean;
}

/** The targeting input of one person (C4.1): what `bivrotha.context()` resolves with. */
export interface TargetingContext {
  subject: string | null;
  consent: { personalization: boolean; purposes: string[]; denied: string[] };
  /** Not personalized: serve the default and count the person apart. */
  assignment: { personalized: boolean; reason: string | null };
  audiences: (Exportable & { id: string; name: string; version: number; enteredAt: string })[];
  traits: Record<string, Exportable & { value: unknown }>;
  interests: (Exportable & { node: string; score: number; source: "first_party" | "network" })[];
  experiments: { experiment: string; variant: string; since: string; lastAt: string }[];
  lookalike: Partial<Exportable> & Record<string, unknown>;
}

/** What a person without personalization consent has, and what a failed read answers. */
export const emptyContext = (reason: string): TargetingContext => ({
  subject: null,
  consent: { personalization: false, purposes: [], denied: [] },
  assignment: { personalized: false, reason },
  audiences: [],
  traits: {},
  interests: [],
  experiments: [],
  lookalike: {},
});

/**
 * The context as flat person / flag properties. `storable` leaves out what is network-derived: use it
 * wherever the properties are kept, and the full set only for one evaluation that stores nothing.
 */
export function contextProperties(
  c: TargetingContext,
  { storable = false }: { storable?: boolean } = {},
): Record<string, unknown> {
  const keep = (x: Partial<Exportable>) => !storable || x.exportable === true;
  const audiences = c.audiences.filter(keep);
  const out: Record<string, unknown> = {
    bivrotha_personalized: c.assignment.personalized,
    bivrotha_audiences: audiences.map((a) => a.name),
    bivrotha_audience_versions: Object.fromEntries(audiences.map((a) => [a.name, a.version])),
    bivrotha_interests: c.interests.filter(keep).map((i) => i.node),
  };
  for (const [k, t] of Object.entries(c.traits)) if (keep(t)) out[`bivrotha_trait_${k}`] = t.value;
  return out;
}
