import type { failed } from "../core/errors";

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
   * Exposure epoch (AJ-83): raised each time an experiment on the flag starts or resumes. It is part
   * of the exposure memory's key, so a new epoch sends each exposure again. Absent: 0.
   */
  epoch?: number;
  /**
   * `personalization` (default) or `necessary` (AJ-67): an operational flag, evaluated without the
   * personalization purpose; it cannot target by audience or prediction score.
   */
  purpose?: "personalization" | "necessary";
  /** What the bucket is hashed on (AJ-68): `subject` (default), `first_seen_id` or `group:<kind>`. */
  bucket_by?: string;
  /**
   * The flags SDK level this flag needs (AJ-73), set by the edge when a rule uses a level 3
   * operator or the flag buckets by group. An SDK below it serves the default; see `FLAGS_SDK_LEVEL`.
   */
  min_sdk?: number;
  /**
   * Flags that must serve the listed variant to the same subject before this flag's rules run
   * (AJ-74); otherwise the default, no exposure. Needs the whole flag set: see `evaluateIn`.
   */
  prerequisites?: Prerequisite[];
  /** The slice of an exclusion group this flag owns (AJ-74). */
  exclusion?: Exclusion;
}
/** A flag a prerequisite names (AJ-74): `prerequisites: [{ flag, variant }]`, at most 5. */
export interface Prerequisite {
  flag: string;
  variant: string;
}
/**
 * The slice of an exclusion group the flag owns (AJ-74): a subject whose
 * `bucket("layer", group, bucket id) * 100` is outside [lo, hi) gets the default, no exposure.
 */
export interface Exclusion {
  group: string;
  lo: number;
  hi: number;
}
/** How many flags deep a chain of prerequisites is followed; a longer chain counts as not met. */
export const MAX_PREREQUISITE_DEPTH = 5;
/** The flags a prerequisite can name: a document's map, a Map or the list of the document. */
export type FlagSet = Record<string, Flag> | ReadonlyMap<string, Flag> | readonly Flag[];
const findFlag = (flags: FlagSet | undefined, key: string): Flag | undefined => {
  if (!flags) return undefined;
  if (flags instanceof Map) return flags.get(key);
  if (Array.isArray(flags)) return (flags as readonly Flag[]).find((f) => f.key === key);
  return (flags as Record<string, Flag>)[key];
};
/**
 * The flags SDK level of this evaluator: 3 = group bucketing, `semver_*`, `before` and `after`;
 * 4 = `prerequisites` and `exclusion`.
 */
export const FLAGS_SDK_LEVEL = 4;
export interface Decision {
  variant: string;
  value: unknown;
  /** True only for a random assignment: one `$exposure` event is due. */
  exposure: boolean;
  /**
   * What decided (AJ-71): the matched rule's `id` (`rule_<n>` for a rule saved without one, n
   * counting from 0) or `fallthrough`; absent when the default was served before any rule applied.
   * Sent in `$exposure` as `rule_id`.
   */
  rule_id?: string;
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
  /**
   * The person's group id per group kind (AJ-70): what a `bucket_by: "group:<kind>"` flag is
   * hashed on. A kind with no id has no bucket: the flag serves its default, no exposure.
   */
  groups?: Record<string, string> | undefined;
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

/**
 * `3.10.0`, `v3.2`, `1.2.3-rc.1+b5`: up to three dot-separated integers after an optional `v`, any
 * `-pre` or `+build` suffix ignored, missing parts 0. Anything else is not a version (null).
 */
export function parseSemver(s: unknown): [number, number, number] | null {
  if (typeof s !== "string") return null;
  const core = (s.replace(/^[vV]/, "").split(/[-+]/, 1)[0] ?? "").split(".");
  if (core.length > 3 || !core.every((p) => /^\d+$/.test(p))) return null;
  const n = core.map(Number);
  if (!n.every(Number.isSafeInteger)) return null;
  return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0];
}

function compareSemver(a: unknown, b: unknown): number | null {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++)
    if (x[i] !== y[i]) return (x[i] as number) < (y[i] as number) ? -1 : 1;
  return 0;
}

const RELATIVE = /^([+-])(\d+)([smhdw])$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
const UNIT_MS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 } as const;

/**
 * A time as Unix ms: an RFC 3339 string or a number of ms. A condition's value may also be a
 * relative offset (`-30d`, `+2h`), resolved against `now`: without `now` it matches nothing.
 */
function timeMs(v: unknown, now: number | undefined, relative: boolean): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const r = relative ? RELATIVE.exec(v) : null;
  if (r) {
    if (now === undefined) return null;
    const ms = Number(r[2]) * UNIT_MS[r[3] as keyof typeof UNIT_MS];
    return now + (r[1] === "-" ? -ms : ms);
  }
  if (!RFC3339.test(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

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
    case "known":
      return !missing;
    case "not_exists":
    case "unknown":
      return missing;
    case "not_in":
    case "neq":
      return missing || !anyIn(actual);
  }
  if (missing) return false;
  const o = cmp(actual);
  switch (c.op) {
    case "semver_gte":
    case "semver_lt":
    case "semver_eq": {
      const s = compareSemver(actual, c.value);
      if (s === null) return false;
      return c.op === "semver_gte" ? s >= 0 : c.op === "semver_lt" ? s < 0 : s === 0;
    }
    case "before":
    case "after": {
      const a = timeMs(actual, ctx.now, false);
      const w = timeMs(c.value, ctx.now, true);
      if (a === null || w === null) return false;
      return c.op === "before" ? a < w : a > w;
    }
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

/**
 * The hash input of a flag: the subject, the stable id of its `bucket_by` or, for `group:<kind>`,
 * the person's group id of that kind: no fallback to the subject, so two people of one group share
 * a variant and a person with no such group is not assigned (AJ-70).
 */
export function bucketIdOf(flag: Flag, ctx: EvalContext): string | undefined {
  const by = flag.bucket_by ?? "subject";
  if (by === "subject") return ctx.subject;
  if (by.startsWith("group:")) return ctx.groups?.[by.slice(6)] || undefined;
  return ctx.bucket_id || ctx.subject;
}

/**
 * Pure local evaluation of ruleset v2; mirrors the engine so server and SDK agree. A flag with
 * `prerequisites` needs `flags` (the document's flags) to find them: without it, or when one is
 * missing, the prerequisite is not met and the flag serves its default (AJ-74).
 */
export function evaluateWith(flag: Flag, ctx: EvalContext, flags?: FlagSet): Decision {
  return evaluateAt(flag, ctx, flags, 0);
}

/** `evaluateWith` for the flag `key` of `flags`; undefined when it is not there (AJ-74). */
export function evaluateIn(flags: FlagSet, key: string, ctx: EvalContext): Decision | undefined {
  const flag = findFlag(flags, key);
  return flag ? evaluateAt(flag, ctx, flags, 0) : undefined;
}

function evaluateAt(
  flag: Flag,
  ctx: EvalContext,
  flags: FlagSet | undefined,
  depth: number,
): Decision {
  const decide = (variant: string, exposure: boolean, rule_id?: string): Decision => ({
    variant,
    value: variantValue(flag, variant),
    exposure,
    ...(rule_id !== undefined && { rule_id }),
  });
  const def = decide(flag.default_variant, false);
  const total = flag.variants.reduce((s, v) => s + v.weight, 0);
  const necessary = flag.purpose === "necessary";
  if (!flag.enabled || total === 0) return def;
  if ((flag.min_sdk ?? 0) > FLAGS_SDK_LEVEL) return def; // written for a newer evaluator
  if (!necessary && (!ctx.personalization || !ctx.subject)) return def;
  const hashId = bucketIdOf(flag, ctx);
  const envs = flag.environments ?? [];
  if (envs.length && !(ctx.environment && envs.includes(ctx.environment))) return def;
  if (ctx.now !== undefined) {
    const start = flag.start_at ? Date.parse(flag.start_at) : Number.NaN;
    const end = flag.end_at ? Date.parse(flag.end_at) : Number.NaN;
    if (ctx.now < start || ctx.now >= end) return def; // NaN compares false: no bound
  }
  const met = (p: Prerequisite): boolean => {
    const other = depth < MAX_PREREQUISITE_DEPTH ? findFlag(flags, p.flag) : undefined;
    // the prerequisite is evaluated for the same context; its own exposure is not recorded
    return !!other && evaluateAt(other, ctx, flags, depth + 1).variant === p.variant;
  };
  if (!(flag.prerequisites ?? []).every(met)) return def;
  if (flag.exclusion) {
    const at = hashId ? bucket("layer", flag.exclusion.group, hashId) * 100 : Number.NaN;
    if (!(at >= flag.exclusion.lo && at < flag.exclusion.hi)) return def;
  }
  const split = (pct: number, rule: string): Decision => {
    if (!hashId || bucket("rollout", flag.key, hashId) * 100 >= Math.min(100, Math.max(0, pct)))
      return def;
    let at = bucket("variant", flag.key, hashId) * total;
    for (const v of flag.variants) {
      if (at < v.weight) return decide(v.key, true, rule);
      at -= v.weight;
    }
    return def;
  };
  const rules = flag.rules ?? [];
  for (const [i, r] of rules.entries()) {
    if ((r.conditions ?? []).every((c) => matches(c, ctx))) {
      const id = r.id ?? `rule_${i}`;
      return r.variant !== undefined
        ? decide(r.variant, false, id)
        : split(r.rollout_pct ?? 100, id);
    }
  }
  if (flag.audience && !(ctx.segments ?? []).includes(flag.audience)) return def;
  return split(flag.rollout_pct ?? 100, "fallthrough");
}

/**
 * Bucket of a catalog item (MK-37). FNV-1a alone leaves ids that differ in their last characters
 * (sku-1001, sku-1002, ...) in one narrow band of [0, 1), which would put neighbouring items in one
 * arm; the splitmix64 finaliser (as in bv-predict's sample_key) spreads them.
 */
export function itemBucket(salt: string, flag: string, id: string): number {
  let h = 0xcbf29ce484222325n;
  for (const p of [salt, flag, id]) {
    for (const b of [...enc.encode(p), 0xff]) h = ((h ^ BigInt(b)) * 0x100000001b3n) & MASK;
  }
  h = ((h ^ (h >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
  h = ((h ^ (h >> 27n)) * 0x94d049bb133111ebn) & MASK;
  h ^= h >> 31n;
  return Number(h >> 11n) / 2 ** 53;
}

/**
 * The variant of one catalog item (MK-37): the flag's weights and rollout hashed on the item id.
 * Item experiments ignore targeting rules, audience, environments and the schedule, so every SDK
 * and the management API agree on the arm of an item without a request. Records no `$exposure`.
 */
export function variantForItem(flag: Flag, itemId: string): string {
  const total = flag.variants.reduce((s, v) => s + v.weight, 0);
  if (!flag.enabled || total === 0 || !itemId) return flag.default_variant;
  const pct = Math.min(100, Math.max(0, flag.rollout_pct ?? 100));
  if (itemBucket("rollout", flag.key, itemId) * 100 >= pct) return flag.default_variant;
  let at = itemBucket("variant", flag.key, itemId) * total;
  for (const v of flag.variants) {
    if (at < v.weight) return v.key;
    at -= v.weight;
  }
  return flag.default_variant;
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
  /** Throws the BivrothaError for a failed response (requestId: body, header, sent id). */
  failed: typeof failed;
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
  /**
   * PRD-4: fetch the document with `&subject=` so the edge adds this visitor's prediction scores
   * (`predicted.<model>`) as traits for `trait.predicted.<model>` rules. The response is then
   * per visitor and not CDN-cached; caller-passed traits win over these.
   */
  predictedTraits?: boolean;
  /** The person's group id per kind, as `group(id, { kind })` set them (AJ-70). */
  groups?(): Record<string, string> | undefined;
  /**
   * How old the held document may get before the next evaluation revalidates it in the
   * background (AJ-Q9): default 30000, at least 5000, 0 = never. A function so the remote
   * sdk-config value can change it after init.
   */
  flagsMaxAgeMs?(): number | undefined;
  /** Called once when an evaluator meets a flag whose `min_sdk` is above `FLAGS_SDK_LEVEL`. */
  warn?(message: string): void;
  /** Called after a background revalidation brought a changed document (flag listeners re-read). */
  onRefreshed?(): void;
  /** A document to start from (server bootstrap): evaluated at once, replaced by the live one. */
  initial?: FlagsDocument | Flag[];
  /**
   * Variants a server already decided, served for the keys they hold until a document is held.
   * No exposure is sent for these: the live document's evaluation sends it.
   */
  variants?: Record<string, string>;
  /** The last document, kept for return visits while personalization is granted. */
  cache?: { get(): string | null; set(value: string): void };
  /** The client's one http path (`fetch` option, hooks, request id); the global fetch when absent. */
  http?: (op: string, url: string, init?: RequestInit) => Promise<Response>;
  /** `fetch` was injected: nothing may bypass it, so the event stream is not opened. */
  injected?: boolean;
}

/**
 * How often the usage counters are sent at most (AJ-75).
 * @since unreleased
 */
export const FLAGS_USAGE_FLUSH_MS = 60_000;
/**
 * The most counters one usage request carries.
 * @since unreleased
 */
export const FLAGS_USAGE_MAX_ROWS = 500;

/** Default and floor of `flagsMaxAgeMs`: the HTTP cache already holds a document for 30 s. */
export const FLAGS_MAX_AGE_MS = 30_000;
export const FLAGS_MAX_AGE_MIN_MS = 5_000;

export interface FlagOptions {
  /**
   * Send the `$exposure` event for a random assignment (default true). `false` reads the variant
   * without recording that the visitor saw it; call `exposed(key)` at the moment it is shown.
   */
  exposure?: boolean;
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
  /** Group ids per kind for `group:<kind>` flags; wins over what `group()` set. */
  groups?: Record<string, string>;
}

interface Doc {
  flags: Record<string, Flag>;
  environment?: string | undefined;
  /** The subject's server-held context, when fetched with `?subject=` (AJ-69). */
  traits?: Record<string, unknown> | undefined;
  segments?: string[] | undefined;
  preferences?: Record<string, unknown> | undefined;
  bucketId?: string | undefined;
  groups?: Record<string, string> | undefined;
}

const toDoc = (j: {
  flags?: Flag[];
  environment?: string;
  traits?: Record<string, unknown>;
  segments?: string[];
  preferences?: Record<string, unknown>;
  bucketId?: string;
  groups?: Record<string, string>;
}): Doc => ({
  flags: Object.fromEntries((j.flags ?? []).map((f) => [f.key, f])),
  environment: j.environment,
  traits: j.traits,
  segments: j.segments,
  preferences: j.preferences,
  bucketId: j.bucketId,
  groups: j.groups,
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
  /** When the held document was last confirmed current (a 200 or a 304), Unix ms; 0 = never. */
  let fetchedAt = 0;
  let revalidating = false;
  /** True while the change stream is open: it already pushes every change. */
  let live = false;
  /**
   * Exposure memory (AJ-71): one `$exposure` per flag, variant and bucket id for this page load, so
   * a changed variant or a new bucket id after identify is exposed again. No time window.
   */
  const exposedKeys = new Set<string>();
  const warned = new Set<string>();

  // ---- usage counters (AJ-75): which variant was served how often, no subject, no attribute ----
  const usage = new Map<string, number>();
  let usageTimer: ReturnType<typeof setTimeout> | undefined;
  let usageHooked = false;
  const usageUrl = `${base}/v1/flags/usage?k=${encodeURIComponent(ctx.propertyKey)}`;
  /** Counters are telemetry: kept and sent only while the visitor has granted analytics, never in test mode. */
  const countsUsage = () => !ctx.test && ctx.gate.status("analytics") === "granted";

  /** Sends what was counted, at most FLAGS_USAGE_MAX_ROWS rows a request; a failed send drops those counts. */
  async function flushUsage(leaving = false): Promise<void> {
    usageTimer = undefined;
    const rows = [...usage].map(([k, n]) => {
      const [key = "", variant = ""] = k.split("\u0000");
      return { key, variant, n };
    });
    usage.clear();
    if (!rows.length || !countsUsage()) return;
    for (let i = 0; i < rows.length; i += FLAGS_USAGE_MAX_ROWS) {
      const init: RequestInit = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ counts: rows.slice(i, i + FLAGS_USAGE_MAX_ROWS) }),
        // a page that is closing still gets its last counts out
        ...(leaving ? { keepalive: true } : {}),
      };
      try {
        await (ctx.http ? ctx.http("flags-usage", usageUrl, init) : fetch(usageUrl, init));
      } catch {
        // telemetry never surfaces: the counts of this batch are lost
      }
    }
  }

  /** Counts one served decision; the first count of a minute starts the timer that sends them. */
  function countUsage(key: string, variant: string): void {
    if (!countsUsage()) return;
    const k = `${key}\u0000${variant}`;
    usage.set(k, (usage.get(k) ?? 0) + 1);
    if (!usageTimer) usageTimer = setTimeout(() => void flushUsage(), FLAGS_USAGE_FLUSH_MS);
    if (!usageHooked) {
      usageHooked = true;
      (globalThis as { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.(
        "pagehide",
        () => void flushUsage(true),
      );
    }
  }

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
    const init = etag ? { headers: { "if-none-match": etag } } : {};
    const r = await (ctx.http ? ctx.http("flags", url, init) : fetch(url, init));
    if (r.status === 304) {
      fetchedAt = Date.now();
      return null;
    }
    if (!r.ok) return ctx.failed(r, "flags");
    etag = r.headers?.get?.("etag") ?? undefined;
    const next = take(toDoc(await r.json()));
    fetchedAt = Date.now();
    return next;
  };

  /** The age after which the document is revalidated; 0 = never (AJ-Q9). */
  const maxAge = (): number => {
    const v = ctx.flagsMaxAgeMs?.() ?? FLAGS_MAX_AGE_MS;
    return v > 0 ? Math.max(FLAGS_MAX_AGE_MIN_MS, v) : 0;
  };

  /**
   * One background revalidation (conditional on the ETag) when the held document is older than the
   * max age. Called from an evaluation or a tab coming back to the foreground, never from a timer:
   * an instance nobody evaluates makes no request. The caller keeps the held document; the next
   * evaluation uses the new one.
   */
  function revalidate(): void {
    const age = maxAge();
    if (!age || live || revalidating || !fetchedAt || Date.now() - fetchedAt <= age) return;
    revalidating = true;
    void refresh()
      .then((changed) => changed && ctx.onRefreshed?.())
      .catch(() => {
        fetchedAt = Date.now(); // offline: keep the held document and try again after one max age
      })
      .finally(() => {
        revalidating = false;
      });
  }

  // Config is one cached JSON document; evaluation reads it locally and revalidates it when old.
  const load = () => {
    const had = doc;
    doc ??= fetchDoc()
      .then((d) => d ?? held ?? { flags: {} })
      .catch((e) => {
        doc = undefined;
        throw e;
      });
    if (had) revalidate();
    return doc;
  };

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
      groups: { ...d.groups, ...ctx.groups?.(), ...opts.groups },
      bucket_id: opts.bucketId ?? ctx.firstSeenId?.() ?? d.bucketId ?? sticky,
      environment: d.environment,
      now: Date.now(),
    };
  }

  /** Decision for `key` against document `d` with what an exposure needs, or null (no consent, no subject, unknown flag). */
  function evaluateIn(d: Doc, key: string, opts: FlagOptions) {
    const flag = d.flags[key];
    if (!flag) return null;
    const ectx = contextFor(flag, d, opts, opts.segments);
    if (!ectx) return null;
    if ((flag.min_sdk ?? 0) > FLAGS_SDK_LEVEL && !warned.has(key)) {
      warned.add(key);
      ctx.warn?.(
        `flag "${key}" needs flags SDK level ${flag.min_sdk} and this SDK is level ${FLAGS_SDK_LEVEL}: serving its default variant; update the SDK`,
      );
    }
    return { flag, ectx, out: evaluateWith(flag, ectx, d.flags) };
  }

  /**
   * Sends the `$exposure` of a random assignment once per flag, variant and bucket id. True when it
   * was sent now: false for a fixed rule, a default, no analytics consent for a `necessary` flag, or
   * an exposure already sent.
   */
  function expose(key: string, flag: Flag, ectx: EvalContext, out: Decision): boolean {
    // A necessary flag may be served without consent, but its exposure still needs analytics.
    const mayExpose = flag.purpose !== "necessary" || ctx.gate.status("analytics") === "granted";
    if (!out.exposure || !mayExpose) return false;
    const by = flag.bucket_by ?? "subject";
    const bucketId = bucketIdOf(flag, ectx) ?? ""; // a group flag: the group id, never the subject
    const seen = `${key}\u0000${out.variant}\u0000${bucketId}\u0000${flag.epoch ?? 0}`;
    if (exposedKeys.has(seen)) return false;
    exposedKeys.add(seen);
    const group =
      by.startsWith("group:") && bucketId !== ""
        ? { group_kind: by.slice(6), group_id: bucketId }
        : {};
    ctx.track("$exposure", {
      flag: key,
      variant: out.variant,
      ...(out.rule_id !== undefined && { rule_id: out.rule_id }),
      ...group,
    });
    return true;
  }

  const evaluateFlag = async (key: string, opts: FlagOptions) =>
    evaluateIn(await load(), key, opts);

  /** Decision for `key` against document `d`, or null. Emits `$exposure` once unless `exposure: false`. */
  function decideIn(d: Doc, key: string, opts: FlagOptions): Decision | null {
    const r = evaluateIn(d, key, opts);
    if (!r) return null;
    countUsage(key, r.out.variant);
    if (opts.exposure !== false) expose(key, r.flag, r.ectx, r.out);
    return r.out;
  }

  /**
   * Records the exposure of `key` now (AJ-71): the visitor has just been shown the variant. Pair it
   * with `flag(key, { exposure: false })` read earlier. Re-evaluates locally and sends one
   * `$exposure` when the decision is a random assignment, with the same once-per-page-load rule as
   * `flag()`. Resolves true when an event was sent.
   */
  async function exposed(key: string, opts: FlagOptions = {}): Promise<boolean> {
    const r = await evaluateFlag(key, opts);
    return r ? expose(key, r.flag, r.ectx, r.out) : false;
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

  /** Variant of a catalog item (MK-37): needs no consent, sends no exposure; `fallback` for an unknown flag. */
  async function itemVariant(key: string, itemId: string, fallback = "control"): Promise<string> {
    const flag = (await load()).flags[key];
    return flag ? variantForItem(flag, itemId) : fallback;
  }

  /** Every flag's variant for this visitor, without exposure events (for change detection and the debug overlay). */
  async function all(segments?: string[]): Promise<Record<string, string>> {
    const d = await load();
    const out: Record<string, string> = {};
    for (const [k, f] of Object.entries(d.flags)) {
      const ectx = contextFor(f, d, {}, segments);
      if (ectx) out[k] = evaluateWith(f, ectx, d.flags).variant;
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

  /** A tab came back to the foreground: revalidate if the held document is older than the max age. */
  const touch = () => revalidate();

  /**
   * Live updates over Server-Sent Events (WEB-16): `GET /v1/flags/stream` pushes the document
   * whenever it changes; the browser reconnects on its own (Last-Event-ID = the ETag). `onChange`
   * runs after each new document. Returns the closer, or undefined without
   * EventSource (the caller keeps polling then). The document is configuration, not personal data,
   * so it follows a kill switch of a `necessary` flag without any consent too.
   */
  function stream(onChange: () => void): (() => void) | undefined {
    const ES = (globalThis as { EventSource?: EventSourceCtor }).EventSource;
    if (!ES || ctx.injected) return undefined; // an EventSource would bypass the injected fetch
    const es = new ES(`${base}/v1/flags/stream?k=${encodeURIComponent(ctx.propertyKey)}${testQ}`);
    live = true;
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
                groups: p.groups,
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
        fetchedAt = Date.now();
      } catch {
        return; // a malformed message: keep the current document
      }
      onChange();
    });
    return () => {
      live = false;
      fetchedAt = Date.now(); // the stream held it current until now
      es.close();
    };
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
        groups: undefined,
      };
    doc = undefined;
    etag = undefined;
    fetchedAt = 0;
    exposedKeys.clear();
  };
  return {
    variant,
    itemVariant,
    value,
    exposed,
    all,
    refresh,
    reset,
    stream,
    touch,
    peek,
    hasDoc,
    variantSync,
    valueSync,
    /** Sends the counted decisions now (tests, a page that is going away). */
    flushUsage,
  };
}
