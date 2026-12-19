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
  /** `audience`, `environment`, `subject` or `trait.<name>` */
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
  const subject = ctx.subject;
  if (!ctx.personalization || !flag.enabled || total === 0 || !subject) return def;
  const envs = flag.environments ?? [];
  if (envs.length && !(ctx.environment && envs.includes(ctx.environment))) return def;
  if (ctx.now !== undefined) {
    const start = flag.start_at ? Date.parse(flag.start_at) : Number.NaN;
    const end = flag.end_at ? Date.parse(flag.end_at) : Number.NaN;
    if (ctx.now < start || ctx.now >= end) return def; // NaN compares false: no bound
  }
  const split = (pct: number): Decision => {
    if (bucket("rollout", flag.key, subject) * 100 >= Math.min(100, Math.max(0, pct))) return def;
    let at = bucket("variant", flag.key, subject) * total;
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

export interface FlagsCtx {
  endpoint: string;
  propertyKey: string;
  /** Test mode: every call carries `test=1`. */
  test?: boolean;
  gate: Gate;
  subject(): string | undefined;
  /** Account id once identified, else anon (FLG-3 sticky across devices); falls back to subject(). */
  stickyId?(): string | undefined;
  /** Emits the auto `$exposure` event. */
  track(name: string, props: Record<string, unknown>): void;
  trace?: Trace;
  /**
   * PRD-4: fetch the document with `&subject=` so the edge adds this visitor's prediction scores
   * (`predicted.<model>`) as traits for `trait.predicted.<model>` rules. The response is then
   * per visitor and not CDN-cached; caller-passed traits win over these.
   */
  predictedTraits?: boolean;
}

export interface FlagOptions {
  segments?: string[];
  /** Profile traits for `trait.<name>` conditions. */
  traits?: Record<string, unknown>;
}

interface Doc {
  flags: Record<string, Flag>;
  environment?: string | undefined;
  /** The subject's server-held traits (prediction scores), when fetched with `?subject=`. */
  traits?: Record<string, unknown> | undefined;
}

const toDoc = (j: {
  flags?: Flag[];
  environment?: string;
  traits?: Record<string, unknown>;
}): Doc => ({
  flags: Object.fromEntries((j.flags ?? []).map((f) => [f.key, f])),
  environment: j.environment,
  traits: j.traits,
});

type EventSourceCtor = new (
  url: string,
) => {
  addEventListener(type: string, fn: (e: { data: string; lastEventId: string }) => void): void;
  close(): void;
};

export function createFlags(ctx: FlagsCtx) {
  const base = ctx.endpoint.replace(/\/$/, "");
  const testQ = ctx.test ? "&test=1" : "";
  const flagsUrl = `${base}/v1/flags?k=${encodeURIComponent(ctx.propertyKey)}${testQ}`;
  let doc: Promise<Doc> | undefined;
  let etag: string | undefined;
  const exposed = new Set<string>();

  /** Fetches the document; null when the server answers 304 to our ETag. */
  const fetchDoc = async (): Promise<Doc | null> => {
    const subj = ctx.predictedTraits ? allowed() : undefined;
    const url = subj ? `${flagsUrl}&subject=${encodeURIComponent(subj)}` : flagsUrl;
    const r = await fetch(url, etag ? { headers: { "if-none-match": etag } } : {});
    if (r.status === 304) return null;
    if (!r.ok) throw new Error(`flags: status ${r.status}`);
    etag = r.headers?.get?.("etag") ?? undefined;
    return toDoc(await r.json());
  };

  // Config is one cached JSON document; evaluation never leaves the browser.
  const load = () =>
    (doc ??= fetchDoc()
      .then((d) => d ?? { flags: {} })
      .catch((e) => {
        doc = undefined;
        throw e;
      }));

  /** The sticky subject when personalization is granted, else undefined. */
  const allowed = () =>
    ctx.gate.status("personalization") === "granted"
      ? (ctx.stickyId?.() ?? ctx.subject())
      : undefined;

  /** Decision for `key`, or null (no consent, no subject or unknown flag). Emits `$exposure` once. */
  async function decide(key: string, opts: FlagOptions): Promise<Decision | null> {
    const subject = allowed();
    if (!subject) return null;
    const d = await load();
    const flag = d.flags[key];
    if (!flag) return null;
    const out = evaluateWith(flag, {
      subject,
      personalization: true,
      segments: opts.segments,
      traits: { ...d.traits, ...opts.traits },
      environment: d.environment,
      now: Date.now(),
    });
    if (out.exposure && !exposed.has(key)) {
      exposed.add(key);
      ctx.track("$exposure", { flag: key, variant: out.variant });
    }
    ctx.trace?.("flag", { key, variant: out.variant });
    return out;
  }

  /** Variant for `key`; fails closed to `fallback` (or "control") without the personalization purpose. */
  async function variant(key: string, opts: FlagOptions & { fallback?: string } = {}) {
    return (await decide(key, opts))?.variant ?? opts.fallback ?? "control";
  }

  /**
   * Typed value of `key` (FLG-5): boolean, number, string or JSON config. `fallback` is returned
   * without consent, for an unknown flag, or when the served value is not the fallback's type.
   */
  async function value<T>(key: string, fallback: T, opts: FlagOptions = {}): Promise<T> {
    const v = (await decide(key, opts))?.value;
    if (v === undefined || v === null) return fallback;
    const same =
      fallback === null || fallback === undefined
        ? true
        : Array.isArray(fallback)
          ? Array.isArray(v)
          : typeof v === typeof fallback;
    return same ? (v as T) : fallback;
  }

  /** Every flag's variant for this visitor, without exposure events (for change detection and the debug overlay). */
  async function all(segments: string[] = []): Promise<Record<string, string>> {
    const subject = allowed();
    if (!subject) return {};
    const d = await load();
    const out: Record<string, string> = {};
    for (const [k, f] of Object.entries(d.flags))
      out[k] = evaluateWith(f, {
        subject,
        personalization: true,
        segments,
        traits: d.traits,
        environment: d.environment,
        now: Date.now(),
      }).variant;
    return out;
  }

  /** Revalidates the document (ETag); true when it changed. Used by live polling. */
  async function refresh(): Promise<boolean> {
    if (!allowed()) return false;
    const next = await fetchDoc();
    if (!next) return false;
    doc = Promise.resolve(next);
    return true;
  }

  /**
   * Live updates over Server-Sent Events (WEB-16): `GET /v1/flags/stream` pushes the document
   * whenever it changes; the browser reconnects on its own (Last-Event-ID = the ETag). `onChange`
   * runs after each new document. Returns the closer, or undefined without personalization
   * consent or without EventSource (the caller keeps polling then).
   */
  function stream(onChange: () => void): (() => void) | undefined {
    const ES = (globalThis as { EventSource?: EventSourceCtor }).EventSource;
    if (!ES || !allowed()) return undefined;
    const es = new ES(`${base}/v1/flags/stream?k=${encodeURIComponent(ctx.propertyKey)}${testQ}`);
    es.addEventListener("flags", (e) => {
      if (e.lastEventId && e.lastEventId === etag) return; // the copy we already hold
      try {
        const prev = doc;
        const next = toDoc(JSON.parse(e.data));
        // the stream is shared per property: keep this visitor's scores from the last fetch
        doc = prev
          ? prev.then(
              (p) => ({ ...next, traits: p.traits }),
              () => next,
            )
          : Promise.resolve(next);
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
    doc = undefined;
    etag = undefined;
    exposed.clear();
  };
  return { variant, value, all, refresh, reset, stream };
}
