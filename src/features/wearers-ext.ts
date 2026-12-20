import type { FeaturesCtx } from "./index";

/** How a wearer relates to the visitor; `self` is the visitor, every other value is someone else. */
export type WearerRelation = "self" | "child" | "partner" | "parent" | "friend" | "pet" | "other";

/** A named sub-profile of the visitor with its own sizes (a child, a partner, a pet). */
export interface Wearer {
  id: string;
  label: string;
  relation: WearerRelation;
  /** Aspect key -> sizes, e.g. `{ "footwear.size_kids": ["3Y"] }`. */
  sizes?: Record<string, string[]>;
  /** 7 to 730; default 120 for a child, 365 otherwise. */
  halfLifeDays?: number;
  /** Set by the server when the sizes last changed. */
  updatedAt?: string;
  /** 0.5^(age/halfLifeDays) since `updatedAt`. */
  confidence?: number;
  /** True when `confidence` is below 0.25: ask again before relying on the sizes. */
  stale?: boolean;
}

/** What `wearers.set` takes: the wearer without its server-set fields. */
export type WearerInput = Pick<Wearer, "label" | "relation" | "sizes" | "halfLifeDays">;

/**
 * The visitor's wearers (PF-20). Like preferences they need only the anonymous id, no
 * personalization grant: a person can always see and change what they told us.
 */
export function createWearersExt(ctx: FeaturesCtx) {
  const base = ctx.endpoint.replace(/\/$/, "");
  const key = encodeURIComponent(ctx.propertyKey);
  const headers = (h: Record<string, string> = {}): Record<string, string> => {
    const t = ctx.visitorToken?.();
    return t ? { ...h, "x-bivrotha-visitor": t } : h;
  };
  async function call(method: "GET" | "PUT" | "DELETE", id?: string, body?: WearerInput) {
    const s = ctx.subject();
    if (!s) return null;
    const path = `${base}/v1/profiles/${encodeURIComponent(s)}/wearers${id ? `/${encodeURIComponent(id)}` : ""}`;
    const res = await fetch(`${path}?k=${key}`, {
      method,
      headers: body ? headers({ "content-type": "application/json" }) : headers(),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`wearers: status ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  }
  return {
    /** The visitor's wearers, each with its confidence; [] before the visitor has an id. */
    async list(): Promise<Wearer[]> {
      const j = (await call("GET")) as { wearers?: Wearer[] } | null;
      return j?.wearers ?? [];
    },
    /** Creates or replaces one wearer; the others are not touched. */
    set: (id: string, wearer: WearerInput) => call("PUT", id, wearer),
    /** Removes one wearer. */
    remove: (id: string) => call("DELETE", id),
  };
}

export type WearersExt = ReturnType<typeof createWearersExt>;
