// The options of a visitor's profile read (PF-5, PF-6): sections, key globs, and the per-section
// limits, checked here so a bad value fails in the page and not as a 400 on the wire.

/** The sections of a profile document; `audience` is accepted as `segments`. The browser view never has `identities`. `aspects` and `affinities` are returned only when asked for. */
export type ProfileSection =
  | "traits"
  | "preferences"
  | "interests"
  | "segments"
  | "predictions"
  | "flags"
  | "consent"
  | "activity"
  | "identities"
  | "computed"
  | "groups"
  | "behavior"
  | "milestones"
  | "automation"
  | "aspects"
  | "affinities"
  | "state"
  | "freshness"
  | "follows"
  | "risk_flags"
  | "relations"
  | "completeness"
  | "value"
  | "referral";

/** How an aspect value is known: where it came from. */
export type AspectSource =
  | "declared"
  | "observed"
  | "derived"
  | "implied"
  | "inferred"
  | "third_party"
  | "system";

/** One value of the `aspects` section (`include=aspects` or `keys=["aspect.apparel.*"]`). */
export interface AspectValue {
  value: unknown;
  source: AspectSource;
  method: "declared" | "observed" | "inferred";
  /** stated | observed | derived | implied; null for a value written before the basis was kept. */
  basis: "stated" | "observed" | "derived" | "implied" | null;
  /** 0..1 now: an observed value halves every `halfLifeDays`; a stated one never decays. */
  confidence: number;
  observedAt: string | null;
  halfLifeDays: number | null;
  /** When an observed value falls under 0.05 and is removed; null when it does not expire. */
  expiresAt: string | null;
  /** The aspects a derived or implied value was computed from. */
  from?: string[];
  /** Only with `explain`: why the value is there. */
  explain?: Record<string, unknown>;
  /** The org's label for the aspect, else the standard one (PF-122). */
  label?: string;
  /** The aspect's domain, such as `apparel`. */
  domain?: string;
  /** True on an aspect the person asked us not to hold or infer: `value` is null (PF-122). */
  unknown?: boolean;
}

/** The `aspects` section: aspect key to value. */
export type ProfileAspects = Record<string, AspectValue>;

/** One entry of the `affinities` section: an aspect the person probably has, and why. */
export interface AspectAffinity {
  /** 0..1. */
  score: number;
  /** The aspects the person holds that lead to it. */
  via: string[];
  /** The relation type that carries most of the score; null when `via` is empty. */
  relation: string | null;
}

/** The `affinities` section: aspect key to entry, the strongest 50. */
export type ProfileAffinities = Record<string, AspectAffinity>;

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
  /**
   * Sections to return; default all. An unknown name is a 400 listing the valid ones. `computed.meta`
   * is `computed` plus `computedMeta`: per computed trait its type, when it was computed, the start
   * of its window, the first and last event it read, and its source.
   */
  include?: (ProfileSection | "audience" | "audiences" | "computed.meta")[];
  /** Globs over `<section>.<key>`, e.g. `["interest.private/brand/*"]`. At most 50, 256 characters each. */
  keys?: string[];
  /**
   * `true` attaches the visitor's own events behind each interest, segment and score. `"display"`
   * returns one sentence per value instead (`reasonText`, `reasonCode`) and no evidence: safe to show
   * to the person (MK-98). Costs the same as `true`.
   */
  explain?: boolean | "display";
  /** With `explain: "display"`: the language of `reasonText` (a BCP 47 tag; en, es, fr, de, it, pt, nl, ja ship; default en). */
  locale?: string;
  /**
   * With `explain: true`: also `reasonText` and `reasonKind` on each explained value, in this locale (PF-103).
   * @since unreleased
   */
  explainLocale?: string;
  /**
   * With the interests section: drop network interests whose newest signal is older than this bucket.
   * A network interest carries `recency` (`7d`, `30d`, `90d` or `older`), never a time (PF-36).
   * @since unreleased
   */
  networkRecency?: "7d" | "30d" | "90d";
  /**
   * Read one installed set of computed traits (MK-92), for example `"listing_priors"`: the `computed`
   * section and only the traits named `<set>_*`, a narrow read that costs one state row. The set
   * must be installed (`POST /computed-traits/sets/{name}`); an unknown set answers no traits.
   * @since unreleased
   */
  set?: string;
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
  /**
   * A number 0..1 (PF-121): leave out every trait, aspect, preference, interest and affinity held
   * below this confidence now, after decay. A stated value is 1 and never decays.
   */
  minConfidence?: number | undefined;
  /** Which interests `interests` lists: `"buy"` (default, the visitor's taste), `"sell"`, `"source"` or `"all"`. */
  interestContext?: "buy" | "sell" | "source" | "all";
  interests?: InterestOptions;
  /** `lastEvents` in the `activity` section. */
  lastEvents?: { limit?: number };
  /** Edge deadline in ms (20..3000): past it the answer is `{known: false, fallback: "deadline"}`. */
  timeoutMs?: number;
  /**
   * An event id (the `id` of an event you sent): the read waits until that event is processed before
   * the document is built, so a page can show what the visitor just did (PF-7). The answer carries
   * `consistent` and `consistency`; a wait that runs out is `consistent: false`, never an error.
   */
  afterEvent?: string;
  /** With `afterEvent`: the longest wait in ms. 0..2000, default 500. */
  waitMs?: number;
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
  "milestones",
  "automation",
  "aspects",
  "affinities",
  "state",
  "freshness",
  "completeness",
  "follows",
  "risk_flags",
  "relations",
  "value",
  "referral",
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
      if (!SECTIONS.includes(s) && s !== "audience" && s !== "audiences" && s !== "computed.meta")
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
  if (o.minConfidence !== undefined) {
    if (!(o.minConfidence >= 0 && o.minConfidence <= 1)) fail("minConfidence is a number 0..1");
    q.set("minConfidence", String(o.minConfidence));
  }
  if (o.interestContext !== undefined) {
    if (!["buy", "sell", "source", "all"].includes(o.interestContext))
      fail('interestContext is "buy", "sell", "source" or "all"');
    q.set("interestContext", o.interestContext);
  }
  // Why: the visitor's own events behind each interest, segment and score (PRO-4).
  if (o.explain === "display") q.set("explain", "display");
  else if (o.explain) q.set("explain", "1");
  if (o.locale !== undefined) {
    if (!/^[A-Za-z0-9_-]{1,35}$/.test(o.locale)) fail("locale is a BCP 47 tag such as en or pt-BR");
    q.set("locale", o.locale);
  }
  if (o.explainLocale !== undefined) {
    if (!/^[A-Za-z0-9_-]{1,35}$/.test(o.explainLocale))
      fail("explainLocale is a BCP 47 tag such as en or pt-BR");
    q.set("explainLocale", o.explainLocale);
  }
  if (o.networkRecency !== undefined) {
    if (!["7d", "30d", "90d"].includes(o.networkRecency))
      fail('networkRecency is "7d", "30d" or "90d"');
    q.set("networkRecency", o.networkRecency);
  }
  if (o.set !== undefined) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(o.set)) fail("set is a set name such as listing_priors");
    q.set("set", o.set);
  }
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
  if (o.afterEvent) {
    q.set("afterEvent", o.afterEvent);
    if (o.waitMs !== undefined) q.set("waitMs", int("waitMs", o.waitMs, 0, 2000));
  }
}

/** One aspect worth asking the visitor next (PF-119). */
export interface NextQuestion {
  key: string;
  domain: string;
  label: string;
  type: string;
  /** The allowed answers of an enum aspect; null for the other types. */
  values: string[] | null;
  /** What the answer would add to the profile; larger asks first. */
  score: number;
  /** The aspects the answer would help fill in, strongest first (at most 5). */
  unlocks: string[];
  reason: "unknown" | "low_confidence";
}

/** What `nextQuestions` returns. */
export interface NextQuestions {
  subject: string;
  known: boolean;
  consent: "stored" | "assumed" | "missing";
  questions: NextQuestion[];
}

/** What `nextQuestions()` takes (the browser asks about the current visitor). */
export interface NextQuestionsOptions {
  /** Only aspects of these domains. */
  domain?: string | string[];
  /** Only aspects of this completeness set. */
  set?: string;
  /** Aspect keys to leave out: the ones just asked. At most 100. */
  exclude?: string[];
  /** 1..20, default 3. */
  limit?: number;
}

/** Adds the options to the query of GET /v1/profiles/{subject}/next-questions; throws a RangeError on a bad value. */
export function applyNextQuestionsOptions(q: URLSearchParams, o: NextQuestionsOptions = {}): void {
  const list = (name: string, v: string | string[], max: number) => {
    const a = Array.isArray(v) ? v : [v];
    if (a.length > max || a.some((x) => !x || x.includes(",")))
      fail(`${name} takes 1..${max} names, no comma`);
    q.set(name, a.join(","));
  };
  if (o.domain !== undefined) list("domain", o.domain, 50);
  if (o.set !== undefined) q.set("set", o.set);
  if (o.exclude?.length) list("exclude", o.exclude, 100);
  if (o.limit !== undefined) q.set("limit", int("limit", o.limit, 1, 20));
}
