import type { Trace } from "../debug/index";

type Gate = { status(p: "analytics" | "personalization"): string };

export interface Variant {
  key: string;
  weight: number;
}
export interface Flag {
  key: string;
  enabled: boolean;
  default_variant: string;
  variants: Variant[];
  audience?: string | null;
  rollout_pct?: number;
}
export interface Decision {
  variant: string;
  exposure: boolean;
}

export interface FlagsCtx {
  endpoint: string;
  propertyKey: string;
  gate: Gate;
  subject(): string | undefined;
  /** Emits the auto `$exposure` event. */
  track(name: string, props: Record<string, unknown>): void;
  trace?: Trace;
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

/** Pure local evaluation; mirrors the engine so server and SDK agree. */
export function evaluate(
  flag: Flag,
  subject: string | undefined,
  personalization: boolean,
  segments: string[] = [],
): Decision {
  const def = { variant: flag.default_variant, exposure: false };
  const total = flag.variants.reduce((s, v) => s + v.weight, 0);
  if (!personalization || !flag.enabled || total === 0 || !subject) return def;
  if (flag.audience && !segments.includes(flag.audience)) return def;
  const pct = Math.min(100, Math.max(0, flag.rollout_pct ?? 100));
  if (bucket("rollout", flag.key, subject) * 100 >= pct) return def;
  let at = bucket("variant", flag.key, subject) * total;
  for (const v of flag.variants) {
    if (at < v.weight) return { variant: v.key, exposure: true };
    at -= v.weight;
  }
  return def;
}

export function createFlags(ctx: FlagsCtx) {
  const base = ctx.endpoint.replace(/\/$/, "");
  const flagsUrl = `${base}/v1/flags?k=${encodeURIComponent(ctx.propertyKey)}`;
  let doc: Promise<Record<string, Flag>> | undefined;
  let etag: string | undefined;
  const exposed = new Set<string>();

  const fetchDoc = async (): Promise<Record<string, Flag> | null> => {
    const r = await fetch(flagsUrl, etag ? { headers: { "if-none-match": etag } } : {});
    if (r.status === 304) return null;
    if (!r.ok) throw new Error(`flags: status ${r.status}`);
    etag = r.headers?.get?.("etag") ?? undefined;
    const j = (await r.json()) as { flags?: Flag[] };
    return Object.fromEntries((j.flags ?? []).map((f) => [f.key, f]));
  };

  // Config is one cached JSON document; evaluation never leaves the browser.
  const load = () =>
    (doc ??= fetchDoc()
      .then((d) => d ?? {})
      .catch((e) => {
        doc = undefined;
        throw e;
      }));

  const allowed = () =>
    ctx.gate.status("personalization") === "granted" ? ctx.subject() : undefined;

  /** Variant for `key`; fails closed to `fallback` (or "control") without the personalization purpose. */
  async function variant(key: string, opts: { segments?: string[]; fallback?: string } = {}) {
    const fallback = opts.fallback ?? "control";
    const subject = allowed();
    if (!subject) return fallback;
    const flag = (await load())[key];
    if (!flag) return fallback;
    const d = evaluate(flag, subject, true, opts.segments);
    if (d.exposure && !exposed.has(key)) {
      exposed.add(key);
      ctx.track("$exposure", { flag: key, variant: d.variant });
    }
    ctx.trace?.("flag", { key, variant: d.variant });
    return d.variant;
  }

  /** Every flag's variant for this visitor, without exposure events (for change detection and the debug overlay). */
  async function all(segments: string[] = []): Promise<Record<string, string>> {
    const subject = allowed();
    const d = subject ? await load() : {};
    const out: Record<string, string> = {};
    for (const [k, f] of Object.entries(d)) out[k] = evaluate(f, subject, true, segments).variant;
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

  return { variant, all, refresh };
}
