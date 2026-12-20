import type { FeaturesCtx } from "./index";

/** Filters of a saved search: an item must fit every one that is given. */
export interface SearchFilters {
  /** The item's category or one above it, `Women > Coats`. */
  category?: string;
  /** Any of these brands (up to 20). */
  brand?: string | string[];
  size?: string | string[];
  condition?: string | string[];
  price_min?: number;
  price_max?: number;
  /** Three capital letters; required with a price bound. */
  currency?: string;
  owner?: string;
  attributes?: Record<string, string | number | boolean>;
}

/** What `searches.save` takes: a text or at least one filter. */
export interface SavedSearchInput {
  /** Default `default`. */
  catalog?: string;
  /** Words an item's title, brand and category contain (simple token matching). */
  query?: string;
  filters?: SearchFilters;
  /** `instant` (default), `daily` (one digest) or `never` (kept as an interest, no alert). */
  alerts?: "instant" | "daily" | "never";
}

/** A saved search as the server stores it. */
export interface SavedSearch extends Required<Pick<SavedSearchInput, "alerts">> {
  id: string;
  catalog: string;
  query: string | null;
  filters: SearchFilters;
  createdAt: string;
  updatedAt: string;
  /** When an item last matched; null until one does. */
  lastMatchedAt: string | null;
}

/**
 * The visitor's saved searches (MK-43): standing queries that alert them to new and back-in-stock
 * items. Like preferences they need only the anonymous id; the alerts themselves need the
 * visitor's consent for recommendations or personalization.
 */
export function createSearchesExt(ctx: FeaturesCtx) {
  const base = ctx.endpoint.replace(/\/$/, "");
  const key = encodeURIComponent(ctx.propertyKey);
  const headers = (h: Record<string, string> = {}): Record<string, string> => {
    const t = ctx.visitorToken?.();
    return t ? { ...h, "x-bivrotha-visitor": t } : h;
  };
  async function call(method: "GET" | "PUT" | "DELETE", id?: string, body?: SavedSearchInput) {
    const s = ctx.subject();
    if (!s) return null;
    const path = `${base}/v1/profiles/${encodeURIComponent(s)}/standing-queries${id ? `/${encodeURIComponent(id)}` : ""}`;
    const res = await fetch(`${path}?k=${key}`, {
      method,
      headers: body ? headers({ "content-type": "application/json" }) : headers(),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`searches: status ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  }
  return {
    /** The visitor's saved searches, oldest first; [] before the visitor has an id. */
    async list(): Promise<SavedSearch[]> {
      const j = (await call("GET")) as { queries?: SavedSearch[] } | null;
      return j?.queries ?? [];
    },
    /** Saves a search (creates or replaces `id`); the others are not touched. */
    save: (id: string, search: SavedSearchInput) => call("PUT", id, search),
    /** Removes a saved search and the alerts it had not yet sent. */
    remove: (id: string) => call("DELETE", id),
  };
}

export type SearchesExt = ReturnType<typeof createSearchesExt>;
