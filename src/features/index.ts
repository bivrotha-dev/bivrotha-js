import type { Trace } from "../debug/index";

type Gate = { status(p: "analytics" | "personalization"): string };

export interface FeaturesCtx {
  endpoint: string;
  propertyKey: string;
  gate: Gate;
  /** Pseudonymous subject id; undefined until one exists. */
  subject(): string | undefined;
  trace?: Trace;
}

export type FeatureMap = Record<string, unknown>;
/** The one recommend body (docs/recommendations.md); the SDK adds the subject. */
export interface RecommendOpts {
  /** A slot defined in config: supplies catalog, strategy, filters, rules and an experiment. */
  slot?: string;
  catalog?: string;
  /** for_you, similar, bought_together, viewed_together, trending, new_for_you, recently_viewed,
   * popular_in_segment, back_in_stock, price_dropped, popular, newest (kebab case accepted). */
  strategy?: string;
  /** Anchor item for similar / viewed_together / bought_together. */
  itemId?: string;
  segmentId?: string;
  /** Re-rank mode: rank only these ids. */
  candidateIds?: string[];
  seenIds?: string[];
  filters?: Record<string, unknown>;
  rules?: Record<string, unknown>;
  limit?: number;
  fields?: string[];
}
/** A renderable recommendation. recId, strategy and slot are for the shown/clicked events. */
export interface RecItem {
  id: string;
  score?: number;
  title?: string;
  url?: string;
  image?: string;
  price?: number;
  currency?: string;
  reason?: { code: string; text: string; itemId?: string };
  recId?: string;
  strategy?: string;
  slot?: string;
  variant?: string;
  [k: string]: unknown;
}

/** 'interest.*' style glob: '*' matches any run of characters. */
export function globMatch(pattern: string, s: string): boolean {
  const re = pattern
    .split("*")
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${re}$`).test(s);
}

export function createFeatures(ctx: FeaturesCtx) {
  const base = ctx.endpoint.replace(/\/$/, "");
  const key = encodeURIComponent(ctx.propertyKey);
  // Personalization outputs require that purpose; anything else fails closed (no network).
  const allowed = () => ctx.gate.status("personalization") === "granted" && ctx.subject();

  async function features(
    patterns: string[],
    opts: { purpose: "personalization" } = { purpose: "personalization" },
  ): Promise<FeatureMap> {
    const subject = allowed();
    if (!subject) return {};
    // Edge `keys` are exact; globs are applied client-side over all permitted features.
    const qs = `k=${key}&purpose=${opts.purpose}`;
    const res = await fetch(`${base}/v1/profiles/${encodeURIComponent(subject)}/features?${qs}`);
    if (!res.ok) throw new Error(`features: status ${res.status}`);
    const list =
      ((await res.json()) as { features?: { key: string; value?: number }[] }).features ?? [];
    const out: FeatureMap = {};
    // protojson omits zero-valued doubles
    for (const f of list) if (patterns.some((p) => globMatch(p, f.key))) out[f.key] = f.value ?? 0;
    ctx.trace?.("features", { patterns, keys: Object.keys(out) });
    return out;
  }

  // Without personalization consent the request carries no subject: the edge answers with
  // non-personal strategies (trending, popular), so a declined visitor still sees a list.
  async function recommend(o: RecommendOpts = {}): Promise<RecItem[]> {
    const subject = allowed() || undefined;
    const res = await fetch(`${base}/v1/recommend?k=${key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...(subject ? { subject } : {}), ...o, limit: o.limit ?? 6 }),
    });
    if (!res.ok) throw new Error(`recommend: status ${res.status}`);
    const r = (await res.json()) as {
      recId?: string;
      strategy?: string;
      slot?: string;
      variant?: string;
      items?: ({ id?: string; itemId?: string; score?: number } & Record<string, unknown>)[];
    };
    const items = (r.items ?? []).map(({ itemId, ...i }) => ({
      ...i,
      id: i.id ?? String(itemId),
      score: i.score ?? 0,
      recId: r.recId,
      strategy: r.strategy,
      slot: r.slot ?? o.slot,
      variant: r.variant,
    }));
    ctx.trace?.("recommend", { n: items.length, strategy: r.strategy });
    return items;
  }

  return { features, recommend };
}
