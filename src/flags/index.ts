import type { Trace } from "../debug/index";

type Gate = { status(p: "analytics" | "personalization"): string };

export type FlagValueType = "string" | "boolean" | "number" | "json";
export interface Variant {
  key: string;
  weight: number;
  /** Typed payload; absent = the variant key. */
  value?: unknown;
}
export interface Condition {
  /** `audience`, `environment`, `subject`, `trait.<name>` or `preference.<key>` */
  attr: string;
  op: string;
  value?: unknown;
}
export interface Rule {
  id?: string;
  conditions?: Condition[];
  variant?: string;
  rollout_pct?: number;
}
/** Flags ruleset v2 (docs/flags.md); mirrors engine/crates/experiment `Flag`. */
export interface Flag {
  key: string;
  enabled: boolean;
  default_variant: string;
  variants: Variant[];
  audience?: string | null;
  rollout_pct?: number;
  type?: FlagValueType;
  rules?: Rule[];
  environments?: string[] | null;
  start_at?: string | null;
  end_at?: string | null;
  /**
   * `personalization` (default) or `necessary` (AJ-67): an operational flag, evaluated without the
   * personalization purpose; it cannot target by audience or prediction score.
   */
  purpose?: "personalization" | "necessary";
  /** What the bucket is hashed on (AJ-68): `subject` (default), `first_seen_id` or `group:<kind>`. */
  bucket_by?: string;
}
export interface Decision {
  variant: string;
  value: unknown;
  /** True only for a random assignment: one `$exposure` event is due. */
  exposure: boolean;
}
export interface EvalContext {
  /** Account id once known (sticky across devices), else the anonymous id. */
  subject?: string | undefined;
  /** Whether the personalization purpose is granted. */
  personalization: boolean;
  segments?: string[] | undefined;
  traits?: Record<string, unknown> | undefined;
  environment?: string | undefined;
  /** Unix ms for the schedule check; omitted = skip it. */
  now?: number | undefined;
  /** Stated preferences for `preference.<key>` conditions (AJ-69). */
  preferences?: Record<string, unknown> | undefined;
  /**
   * The id a flag with `bucket_by` other than `subject` is hashed on (AJ-68): the person's first
   * seen id or a group id. Absent or empty = `subject`.
   */
  bucket_id?: string | undefined;
}

const MASK = (1n << 64n) - 1n;
const enc = new TextEncoder();

/** FNV-1a 64, identical to engine/crates/experiment `bucket`. */
export function bucket(salt: string, flag: string, subject: string): number {
  let h = 0xcbf29ce484222325n;
  for (const p of [salt, flag, subject]) {
    for (const b of [...enc.encode(p), 0xff]) h = ((h ^ BigInt(b)) * 0x100000001b3n) & MASK;
  }
  return Number(h >> 11n) / 2 ** 53;
}

const variantValue = (f: Flag, key: string): unknown =>
  f.variants.find((v) => v.key === key)?.value ?? key;

/** One targeting condition; a missing attribute only satisfies the negative operators. */
export function matches(c: Condition, ctx: EvalContext): boolean {
  let actual: unknown;
  if (c.attr === "audience") actual = ctx.segments ?? [];
  else if (c.attr === "environment") actual = ctx.environment;
  else if (c.attr === "subject") actual = ctx.subject ?? "";
  else if (c.attr.startsWith("trait.")) actual = ctx.traits?.[c.attr.slice(6)];
  else if (c.attr.startsWith("preference.")) actual = ctx.preferences?.[c.attr.slice(11)];
  const missing = actual === undefined || actual === null;
  const list = Array.isArray(c.value) ? c.value : [c.value];
  const anyIn = (a: unknown) =>
    Array.isArray(a) ? a.some((x) => list.includes(x)) : list.includes(a);
  const cmp = (a: unknown): number | null => {
    const w = c.value;
    if (typeof a === "number" && typeof w === "number") return a === w ? 0 : a < w ? -1 : 1;
    if (typeof a === "string" && typeof w === "string") return a === w ? 0 : a < w ? -1 : 1;
    return null;
  };
  switch (c.op) {
    case "exists":
      return !missing;
    case "not_exists":
      return missing;
    case "not_in":
    case "neq":
      return missing || !anyIn(actual);
  }
  if (missing) return false;
  const o = cmp(actual);
  switch (c.op) {
    case "in":
    case "eq":
      return anyIn(actual);
    case "gt":
      return o !== null && o > 0;
    case "gte":
      return o !== null && o >= 0;
    case "lt":
      return o !== null && o < 0;
    case "lte":
      return o !== null && o <= 0;
    case "contains":
      if (typeof actual !== "string") return Array.isArray(actual) && actual.includes(c.value);
      return typeof c.value === "string" && actual.includes(c.value);
    default:
      return false;
  }
}

/** Pure local evaluation of ruleset v2; mirrors the engine so server and SDK agree. */
export function evaluateWith(flag: Flag, ctx: EvalContext): Decision {
  const decide = (variant: string, exposure: boolean): Decision => ({
    variant,
    value: variantValue(flag, variant),
    exposure,
  });
  const def = decide(flag.default_variant, false);
  const total = flag.variants.reduce((s, v) => s + v.weight, 0);
  const necessary = flag.purpose === "necessary";
  if (!flag.enabled || total === 0) return def;
  if (!necessary && (!ctx.personalization || !ctx.subject)) return def;
  // The hash input: the subject, or the stable id of the flag's bucket_by.
  const hashId =
    (flag.bucket_by ?? "subject") === "subject" ? ctx.subject : ctx.bucket_id || ctx.subject;
  const envs = flag.environments ?? [];
  if (envs.length && !(ctx.environment && envs.includes(ctx.environment))) return def;
  if (ctx.now !== undefined) {
    const start = flag.start_at ? Date.parse(flag.start_at) : Number.NaN;
    const end = flag.end_at ? Date.parse(flag.end_at) : Number.NaN;
    if (ctx.now < start || ctx.now >= end) return def; // NaN compares false: no bound
  }
  const split = (pct: number): Decision => {
    if (!hashId || bucket("rollout", flag.key, hashId) * 100 >= Math.min(100, Math.max(0, pct)))
      return def;
    let at = bucket("variant", flag.key, hashId) * total;
    for (const v of flag.variants) {
      if (at < v.weight) return decide(v.key, true);
      at -= v.weight;
    }
    return def;
  };
  for (const r of flag.rules ?? []) {
    if ((r.conditions ?? []).every((c) => matches(c, ctx)))
      return r.variant !== undefined ? decide(r.variant, false) : split(r.rollout_pct ?? 100);
  }
  if (flag.audience && !(ctx.segments ?? []).includes(flag.audience)) return def;
  return split(flag.rollout_pct ?? 100);
}

/** v1 signature, kept for callers: no traits, environment or clock. */
export function evaluate(
  flag: Flag,
  subject: string | undefined,
  personalization: boolean,
  segments: string[] = [],
): Decision {
  return evaluateWith(flag, { subject, personalization, segments });
}

/** The `GET /v1/flags` body: what a server passes to `init({ bootstrap: { flags } })`. */
export interface FlagsDocument {
  flags: Flag[];
  environment?: string;
  traits?: Record<string, unknown>;
  /**
   * What the server decided for this visitor (`serverBootstrap()` fills it): served by `flagSync`
   * in the first tick, before the evaluator has loaded, and ignored once it has.
   */
  variants?: Record<string, string>;
}

export interface FlagsCtx {
  endpoint: string;
  propertyKey: string;
  /** Test mode: every call carries `test=1`. */
  test?: boolean;
  gate: Gate;
  subject(): string | undefined;
  /** Account id once identified, else anon (FLG-3 sticky across devices); falls back to subject(). */
  stickyId?(): string | undefined;
  /**
   * The first anonymous id this browser saw (`bv_fid`, kept in the SDK's consent-gated storage,
   * never overwritten by identify and cleared by reset): what a `bucket_by: first_seen_id` flag
   * is hashed on, so the variant does not change at signup (AJ-68).
   */
  firstSeenId?(): string | undefined;
  /** Emits the auto `$exposure` event. */
  track(name: string, props: Record<string, unknown>): void;
  trace?: Trace;
  /**
   * PRD-4: fetch the document with `&subject=` so the edge adds this visitor's prediction scores
   * (`predicted.<model>`) as traits for `trait.predicted.<model>` rules. The response is then
   * per visitor and not CDN-cached; caller-passed traits win over these.
   */
  predictedTraits?: boolean;
  /** A document to start from (server bootstrap): evaluated at once, replaced by the live one. */
  initial?: FlagsDocument | Flag[];
  /**
   * Variants a server already decided, served for the keys they hold until a document is held.
   * No exposure is sent for these: the live document's evaluation sends it.
   */
  variants?: Record<string, string>;
  /** The last document, kept for return visits while personalization is granted. */
  cache?: { get(): string | null; set(value: string): void };
}

export interface FlagOptions {
  segments?: string[];
  /** Profile traits for `trait.<name>` conditions. */
  traits?: Record<string, unknown>;
  /** Stated preferences for `preference.<key>` conditions. */
  preferences?: Record<string, unknown>;
  /**
   * The id to bucket on (AJ-67/68). Without it: the account id, else the anonymous id if one
   * exists, else none (fixed-variant rules and the kill switch still apply). The SDK never creates
   * or stores an id for this.
   */
  bucketId?: string;
}

interface Doc {
  flags: Record<string, Flag>;
  environment?: string | undefined;
  /** The subject's server-held context, when fetched with `?subject=` (AJ-69). */
  traits?: Record<string, unknown> | undefined;
  segments?: string[] | undefined;
  preferences?: Record<string, unknown> | undefined;
  bucketId?: string | undefined;
}

const toDoc = (j: {
  flags?: Flag[];
  environment?: string;
  traits?: Record<string, unknown>;
  segments?: string[];
  preferences?: Record<string, unknown>;
  bucketId?: string;
}): Doc => ({
  flags: Object.fromEntries((j.flags ?? []).map((f) => [f.key, f])),
  environment: j.environment,
  traits: j.traits,
  segments: j.segments,
  preferences: j.preferences,
  bucketId: j.bucketId,
});

type EventSourceCtor = new (
  url: string,
) => {
  addEventListener(type: string, fn: (e: { data: string; lastEventId: string }) => void): void;
  close(): void;
};

/** `v` when it is of the fallback's type, else `fallback` (also for null and undefined). */
function typed<T>(v: unknown, fallback: T): T {
  if (v === undefined || v === null) return fallback;
  const same =
    fallback === null || fallback === undefined
      ? true
      : Array.isArray(fallback)
        ? Array.isArray(v)
        : typeof v === typeof fallback;
  return same ? (v as T) : fallback;
}

export function createFlags(ctx: FlagsCtx) {
  const base = ctx.endpoint.replace(/\/$/, "");
  const testQ = ctx.test ? "&test=1" : "";
  const flagsUrl = `${base}/v1/flags?k=${encodeURIComponent(ctx.propertyKey)}${testQ}`;
  let doc: Promise<Doc> | undefined;
  /** The document in memory, for synchronous reads. */
  let held: Doc | undefined;
  let cacheTried = false;
  let etag: string | undefined;
  /** One exposure per flag and variant: a post-login variant is exposed too. */
  const exposed = new Set<string>();

  const take = (d: Doc): Doc => {
    held = d;
    // the visitor's own storage, written only while personalization is granted
    if (allowed()) {
      try {
        ctx.cache?.set(JSON.stringify({ ...d, flags: Object.values(d.flags) }));
      } catch {
        // storage full or blocked: the next visit loads the document from the network
      }
    }
    return d;
  };

  if (ctx.initial) {
    held = toDoc(Array.isArray(ctx.initial) ? { flags: ctx.initial } : ctx.initial);
    doc = Promise.resolve(held);
  }

  /** The cached document of an earlier visit, once personalization is granted. */
  const fromCache = (): Doc | undefined => {
    if (held || cacheTried || !allowed()) return held;
    cacheTried = true;
    try {
      const raw = ctx.cache?.get();
      if (!raw) return undefined;
      const j = JSON.parse(raw);
      if (!j || !Array.isArray(j.flags)) return undefined;
      held = toDoc(j);
      doc ??= Promise.resolve(held);
    } catch {
      // unreadable: treated as no cache
    }
    return held;
  };

  /** Fetches the document; null when the server answers 304 to our ETag. */
  const fetchDoc = async (): Promise<Doc | null> => {
    const subj = ctx.predictedTraits ? allowed() : undefined;
    const url = subj ? `${flagsUrl}&subject=${encodeURIComponent(subj)}` : flagsUrl;
    const r = await fetch(url, etag ? { headers: { "if-none-match": etag } } : {});
    if (r.status === 304) return null;
    if (!r.ok) throw new Error(`flags: status ${r.status}`);
    etag = r.headers?.get?.("etag") ?? undefined;
    return take(toDoc(await r.json()));
  };

  // Config is one cached JSON document; evaluation never leaves the browser.
  const load = () =>
    (doc ??= fetchDoc()
      .then((d) => d ?? held ?? { flags: {} })
      .catch((e) => {
        doc = undefined;
        throw e;
      }));

  /** The sticky subject when personalization is granted, else undefined. */
  const allowed = () =>
    ctx.gate.status("personalization") === "granted"
      ? (ctx.stickyId?.() ?? ctx.subject())
      : undefined;

  /**
   * The evaluation context for one flag, or null when the flag cannot be served to this visitor: a
   * personalization flag needs the purpose and an id; a `necessary` flag needs neither (AJ-67), and
   * with no id only its fixed-variant rules and the kill switch decide.
   */
  function contextFor(
    flag: Flag,
    d: Doc,
    opts: FlagOptions,
    segments: string[] | undefined,
  ): EvalContext | null {
    const necessary = flag.purpose === "necessary";
    const consented = allowed() !== undefined;
    if (!necessary && !consented) return null;
    // Account id once known, else the anonymous id the SDK already holds; never created for this.
    const sticky = opts.bucketId ?? ctx.stickyId?.() ?? ctx.subject();
    if (!necessary && !sticky) return null;
    return {
      subject: sticky,
      personalization: consented,
      segments: segments ?? d.segments,
      traits: { ...d.traits, ...opts.traits },
      preferences: { ...d.preferences, ...opts.preferences },
      bucket_id: opts.bucketId ?? ctx.firstSeenId?.() ?? d.bucketId ?? sticky,
      environment: d.environment,
      now: Date.now(),
    };
  }

  /** Decision for `key` against document `d`, or null. Emits `$exposure` once per flag and variant. */
  function decideIn(d: Doc, key: string, opts: FlagOptions): Decision | null {
    const flag = d.flags[key];
    if (!flag) return null;
    const ectx = contextFor(flag, d, opts, opts.segments);
    if (!ectx) return null;
    const out = evaluateWith(flag, ectx);
    // A necessary flag may be served without consent, but its exposure still needs analytics.
    const mayExpose = flag.purpose !== "necessary" || ctx.gate.status("analytics") === "granted";
    const seen = `${key}\u0000${out.variant}`;
    if (out.exposure && mayExpose && !exposed.has(seen)) {
      exposed.add(seen);
      ctx.track("$exposure", { flag: key, variant: out.variant });
    }
    ctx.trace?.("flag", { key, variant: out.variant });
    return out;
  }

  /** Decision for `key`, or null (no consent, no subject or unknown flag). Emits `$exposure` once. */
  async function decide(key: string, opts: FlagOptions): Promise<Decision | null> {
    return decideIn(await load(), key, opts);
  }

  /**
   * Synchronous decision from the document held in memory (bootstrap, cache or an earlier fetch);
   * null when none is held, the flag is unknown or the visitor has not granted personalization.
   */
  function peek(key: string, opts: FlagOptions = {}): Decision | null {
    const d = held ?? fromCache();
    return d ? decideIn(d, key, opts) : null;
  }

  /** True once a document is held, so `peek` can answer. */
  const hasDoc = () => !!(held ?? fromCache());

  /** The server-decided variant of `key` while no document is held; undefined otherwise. */
  const bootVariant = (key: string): string | undefined =>
    !hasDoc() && allowed() !== undefined ? ctx.variants?.[key] : undefined;

  /** Variant for `key`; fails closed to `fallback` (or "control") without the personalization purpose. */
  async function variant(key: string, opts: FlagOptions & { fallback?: string } = {}) {
    return (await decide(key, opts))?.variant ?? opts.fallback ?? "control";
  }

  /**
   * Typed value of `key` (FLG-5): boolean, number, string or JSON config. `fallback` is returned
   * without consent, for an unknown flag, or when the served value is not the fallback's type.
   */
  async function value<T>(key: string, fallback: T, opts: FlagOptions = {}): Promise<T> {
    return typed((await decide(key, opts))?.value, fallback);
  }

  /** Starts loading the document when none is held and the visitor may be served flags. */
  const warm = () => {
    if (!hasDoc() && allowed() !== undefined) void load().catch(() => {});
  };

  /**
   * `variant` without waiting: from the document held in memory, else from the variants the server
   * bootstrapped, else `fallback`. Starts the load when nothing is held.
   */
  function variantSync(key: string, opts: FlagOptions & { fallback?: string } = {}): string {
    const d = peek(key, opts);
    if (d) return d.variant;
    warm();
    return bootVariant(key) ?? opts.fallback ?? "control";
  }

  /** `value` without waiting: `fallback` until a document is held. */
  function valueSync<T>(key: string, fallback: T, opts: FlagOptions = {}): T {
    const d = peek(key, opts);
    if (!d) warm();
    return typed(d?.value, fallback);
  }

  /** Every flag's variant for this visitor, without exposure events (for change detection and the debug overlay). */
  async function all(segments?: string[]): Promise<Record<string, string>> {
    const d = await load();
    const out: Record<string, string> = {};
    for (const [k, f] of Object.entries(d.flags)) {
      const ectx = contextFor(f, d, {}, segments);
      if (ectx) out[k] = evaluateWith(f, ectx).variant;
    }
    return out;
  }

  /** Revalidates the document (ETag); true when it changed. Used by live polling. */
  async function refresh(): Promise<boolean> {
    if (!allowed() && !doc) return false;
    const next = await fetchDoc();
    if (!next) return false;
    doc = Promise.resolve(next);
    return true;
  }

  /**
   * Live updates over Server-Sent Events (WEB-16): `GET /v1/flags/stream` pushes the document
   * whenever it changes; the browser reconnects on its own (Last-Event-ID = the ETag). `onChange`
   * runs after each new document. Returns the closer, or undefined without
   * EventSource (the caller keeps polling then). The document is configuration, not personal data,
   * so it follows a kill switch of a `necessary` flag without any consent too.
   */
  function stream(onChange: () => void): (() => void) | undefined {
    const ES = (globalThis as { EventSource?: EventSourceCtor }).EventSource;
    if (!ES) return undefined;
    const es = new ES(`${base}/v1/flags/stream?k=${encodeURIComponent(ctx.propertyKey)}${testQ}`);
    es.addEventListener("flags", (e) => {
      if (e.lastEventId && e.lastEventId === etag) return; // the copy we already hold
      try {
        const prev = doc;
        const next = toDoc(JSON.parse(e.data));
        // the stream is shared per property: keep this visitor's context from the last fetch
        const p = held;
        const nd = take(
          p
            ? {
                ...next,
                traits: p.traits,
                segments: p.segments,
                preferences: p.preferences,
                bucketId: p.bucketId,
              }
            : next,
        );
        doc = prev
          ? prev.then(
              () => nd,
              () => nd,
            )
          : Promise.resolve(nd);
        etag = e.lastEventId || undefined;
      } catch {
        return; // a malformed message: keep the current document
      }
      onChange();
    });
    return () => es.close();
  }

  /** Drops the cached document and exposure memory (e.g. after identify switches the subject). */
  const reset = () => {
    // the rule set stays (not personal); what was fetched for the old person goes
    if (held)
      held = {
        ...held,
        traits: undefined,
        segments: undefined,
        preferences: undefined,
        bucketId: undefined,
      };
    doc = undefined;
    etag = undefined;
    exposed.clear();
  };
  return { variant, value, all, refresh, reset, stream, peek, hasDoc, variantSync, valueSync };
}
