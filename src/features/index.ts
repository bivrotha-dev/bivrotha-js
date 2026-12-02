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
export interface RecommendOpts {
  candidateIds: string[];
  limit?: number;
}
export interface RecItem {
  id: string;
  score?: number;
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

  async function recommend(o: RecommendOpts): Promise<RecItem[]> {
    const subject = allowed();
    if (!subject) return [];
    const res = await fetch(`${base}/v1/recommend?k=${key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subjectId: subject,
        purpose: "PURPOSE_RECOMMENDATIONS",
        candidateIds: o.candidateIds,
        limit: o.limit ?? 6,
      }),
    });
    if (!res.ok) throw new Error(`recommend: status ${res.status}`);
    const raw =
      ((await res.json()) as { items?: { itemId: string; score?: number }[] }).items ?? [];
    const items = raw.map((i) => ({ id: i.itemId, score: i.score ?? 0 }));
    ctx.trace?.("recommend", { n: items.length });
    return items;
  }

  return { features, recommend };
}
