// The options of a visitor's profile read (PF-5, PF-6): sections, key globs, and the per-section
// limits, checked here so a bad value fails in the page and not as a 400 on the wire.

/** The sections of a profile document; `audience` is accepted as `segments`. The browser view never has `identities`. */
export type ProfileSection =
  | "traits" | "preferences" | "interests" | "segments" | "predictions" | "flags" | "consent" | "activity" | "identities" | "computed" | "groups" | "behavior";

/** Options of the `interests` section. */
export interface InterestOptions {
  /** At most this many, strongest first. 1..500, default 50. */
  limit?: number;
  /** Only interests scoring at least this. 0..1. */
  minScore?: number;
  /** Only interests whose node starts with one of these, e.g. `["private/brand/"]`. At most 10. */
  prefix?: string[];
}

/** What `profile()` takes. */
export interface ProfileDocumentOptions {
  /** Sections to return; default all. An unknown name is a 400 listing the valid ones. */
  include?: (ProfileSection | "audience" | "audiences")[];
  /** Globs over `<section>.<key>`, e.g. `["interest.private/brand/*"]`. At most 50, 256 characters each. */
  keys?: string[];
  /** Attach the visitor's own events behind each interest, segment and score. */
  explain?: boolean;
  /**
   * `"merged"` (default) reads the visitor as one profile; `"property"` reads only what this
   * property's own events built (the property is the key's). Audiences, consent and flags do not change.
   */
  scope?: "merged" | "property";
  /**
   * Read each trait as one property holds it (EV-76): `"self"` for this property, or a property
   * id. A trait that property never wrote shows the org-wide value; each trait says which property
   * its value came from in `propertyId`.
   * @since unreleased
   */
  property?: string;
  interests?: InterestOptions;
  /** `lastEvents` in the `activity` section. */
  lastEvents?: { limit?: number };
}

const SECTIONS: readonly string[] = [
  "traits",
  "preferences",
  "interests",
  "segments",
  "predictions",
  "flags",
  "consent",
  "activity",
  "identities",
  "computed",
  "groups",
  "behavior",
];

const fail = (m: string): never => {
  throw new RangeError(`profile: ${m}`);
};
const int = (name: string, v: number, lo: number, hi: number): string =>
  Number.isInteger(v) && v >= lo && v <= hi
    ? String(v)
    : fail(`${name} is an integer ${lo}..${hi}`);

/** Adds the options to the query of GET /v1/profiles/{subject}; throws a RangeError on a bad value. */
export function applyProfileOptions(q: URLSearchParams, o: ProfileDocumentOptions = {}): void {
  if (o.include?.length) {
    for (const s of o.include)
      if (!SECTIONS.includes(s) && s !== "audience" && s !== "audiences")
        fail(`unknown section "${s}"; valid sections: ${SECTIONS.join(", ")}`);
    q.set("include", o.include.join(","));
  }
  if (o.keys?.length) {
    if (o.keys.length > 50) fail("keys takes at most 50 entries");
    for (const k of o.keys)
      if (!k || k.includes(",") || k.length > 256)
        fail("keys entries are 1..256 characters, no comma");
    q.set("keys", o.keys.join(","));
  }
  if (o.scope !== undefined) {
    if (o.scope !== "merged" && o.scope !== "property") fail('scope is "merged" or "property"');
    q.set("scope", o.scope);
  }
  if (o.property !== undefined) {
    if (typeof o.property !== "string" || !o.property.trim() || /\s/.test(o.property))
      fail('property is "self" or a property id');
    q.set("property", o.property);
  }
  // Why: the visitor's own events behind each interest, segment and score (PRO-4).
  if (o.explain) q.set("explain", "1");
  const i = o.interests;
  if (i?.limit !== undefined) q.set("interests.limit", int("interests.limit", i.limit, 1, 500));
  if (i?.minScore !== undefined) {
    if (!(i.minScore >= 0 && i.minScore <= 1)) fail("interests.minScore is a number 0..1");
    q.set("interests.minScore", String(i.minScore));
  }
  if (i?.prefix?.length) {
    if (i.prefix.length > 10) fail("interests.prefix takes at most 10 prefixes");
    for (const p of i.prefix)
      if (!p || p.includes(",") || p.length > 256)
        fail("interests.prefix entries are 1..256 characters, no comma");
    q.set("interests.prefix", i.prefix.join(","));
  }
  if (o.lastEvents?.limit !== undefined)
    q.set("lastEvents.limit", int("lastEvents.limit", o.lastEvents.limit, 0, 50));
}
