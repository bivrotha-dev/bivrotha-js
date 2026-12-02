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
  slot: string;
  catalog: string;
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
    const qs = `key=${key}&purpose=${opts.purpose}&patterns=${encodeURIComponent(patterns.join(","))}`;
    const res = await fetch(`${base}/v1/profiles/${encodeURIComponent(subject)}/features?${qs}`);
    if (!res.ok) throw new Error(`features: status ${res.status}`);
    const all = ((await res.json()) as { features?: FeatureMap }).features ?? {};
    const out: FeatureMap = {};
    for (const k of Object.keys(all)) if (patterns.some((p) => globMatch(p, k))) out[k] = all[k];
    ctx.trace?.("features", { patterns, keys: Object.keys(out) });
    return out;
  }

  async function recommend(o: RecommendOpts): Promise<RecItem[]> {
    const subject = allowed();
    if (!subject) return [];
    const res = await fetch(`${base}/v1/recommend?key=${key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject, slot: o.slot, catalog: o.catalog, limit: o.limit ?? 6 }),
    });
    if (!res.ok) throw new Error(`recommend: status ${res.status}`);
    const items = ((await res.json()) as { items?: RecItem[] }).items ?? [];
    ctx.trace?.("recommend", { slot: o.slot, n: items.length });
    return items.slice(0, o.limit ?? 6);
  }

  return { features, recommend };
}
