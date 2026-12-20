// Storage-free embed mode (MK-83): recommendations on a page the seller does not own, with an embed
// token its server minted (POST /v1/embed-tokens). This entry links no storage code: nothing is read
// from or written to cookies, localStorage, sessionStorage or IndexedDB, no id is made or kept, and
// every request is sent with credentials omitted. The edge sees the page's Origin and the visitor's
// IP address and learns item ids, the slot and the recommendation id; it never gets an id for the
// visitor. All state is in memory and ends with the page.
import { type RecResponse, withResponse } from "./core/recs";

/** The header the token travels in; the SDK sends it as `?e=` so the CORS preflight can read it. */
export const EMBED_HEADER = "X-Bivrotha-Embed";
const DEFAULT_ENDPOINT = "https://edge.bivrotha.com";

/** Strategies that need no visitor id. A personal strategy answers with `fallback: "no_subject"`. */
export type EmbedStrategy =
  | "similar"
  | "viewed_together"
  | "bought_together"
  | "popular"
  | "trending"
  | "newest";

export interface EmbedOptions {
  /** The property's public key (`bvp_...`). */
  key: string;
  /** The token your server minted with `POST /v1/embed-tokens` for this page's origin. */
  token: string;
  /** The edge base URL. Default `https://edge.bivrotha.com`. */
  endpoint?: string;
  /** The `X-Bivrotha-Client` label, `<name>/<version>`. */
  client?: string;
  /** A fetch to use in place of the global one. */
  fetch?: typeof fetch;
}

export interface EmbedRecommendOpts {
  /** One of the slots the token names. */
  slot: string;
  /** The item the list is about (`similar`, `viewed_together`, `bought_together`). */
  itemId?: string;
  strategy?: EmbedStrategy | (string & {});
  limit?: number;
  /** Catalog fields to return with each item. */
  fields?: string[];
}

export interface EmbedItem {
  id: string;
  score: number;
  recId?: string | undefined;
  strategy?: string | undefined;
  slot?: string | undefined;
  variant?: string | undefined;
  title?: string;
  url?: string;
  image?: string;
  [field: string]: unknown;
}

/** The items, which also carry the response (`recs.recId`, `recs.fallback`...) as the browser SDK's do. */
export type EmbedItems = EmbedItem[] & { items: EmbedItem[] } & RecResponse;

export type EmbedFeedbackKind = "shown" | "clicked" | "converted";

export interface EmbedFeedback {
  /** The `recId` of the recommend answer. */
  recId: string;
  slot: string;
  strategy?: string | undefined;
  variant?: string | undefined;
  /** The catalog of the answer (RC-28); the event then counts in that catalog only. */
  catalog?: string | undefined;
  /** The clicked or converted item. */
  itemId?: string | undefined;
  /** The items shown (in order) or converted. */
  itemIds?: string[] | undefined;
  /** Of `itemIds`, the ones that were in view. */
  viewedItemIds?: string[] | undefined;
  /** 0-based rank of a clicked item. */
  position?: number | undefined;
  /** The signal level behind the answer or item (RC-60): item, product or cluster. */
  level?: "item" | "product" | "cluster" | "group" | undefined;
  revenue?: { amount: string; currency: string } | undefined;
}

/** A refusal from the edge: `code` is its `error` (embed_token_invalid, embed_scope, rate_limited...). */
export class EmbedError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: { path: string; rule: string; message?: string }[] = [],
  ) {
    super(message);
    this.name = "EmbedError";
  }
}

interface Wire extends RecResponse {
  items?: ({ id?: string; itemId?: string; score?: number } & Record<string, unknown>)[];
}

export interface Embed {
  recommend(o: EmbedRecommendOpts): Promise<EmbedItems>;
  /** Reports recommendation_shown, _clicked or _converted for the group of the token. Never sends an id. */
  feedback(kind: EmbedFeedbackKind, f: EmbedFeedback): Promise<void>;
}

export function createEmbed(o: EmbedOptions): Embed {
  if (!o.key || !o.token) throw new TypeError("createEmbed needs a public key and an embed token");
  const base = (o.endpoint ?? DEFAULT_ENDPOINT).replace(/\/+$/, "");
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const url = (path: string) =>
    `${base}${path}?k=${encodeURIComponent(o.key)}&e=${encodeURIComponent(o.token)}`;

  async function post(path: string, body: unknown, keepalive = false): Promise<Response> {
    const res = await doFetch(url(path), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(o.client ? { "x-bivrotha-client": o.client } : {}),
      },
      body: JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
      keepalive,
    });
    if (res.ok) return res;
    const e = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
      fields?: EmbedError["fields"];
    };
    throw new EmbedError(res.status, e.error ?? "error", e.message ?? res.statusText, e.fields);
  }

  return {
    async recommend(r) {
      const body: Record<string, unknown> = { slot: r.slot };
      if (r.itemId) body.itemId = r.itemId;
      if (r.strategy) body.strategy = r.strategy;
      if (r.limit) body.limit = r.limit;
      if (r.fields?.length) body.fields = r.fields;
      const w = (await (await post("/v1/recommend", body)).json()) as Wire;
      const items = (w.items ?? []).map(({ itemId, ...i }) => ({
        ...i,
        id: i.id ?? String(itemId),
        score: i.score ?? 0,
        recId: w.recId,
        strategy: w.strategy,
        slot: w.slot ?? r.slot,
        variant: w.variant,
      }));
      return withResponse(items, {
        recId: w.recId,
        strategy: w.strategy,
        slot: w.slot ?? r.slot,
        variant: w.variant,
        fallback: w.fallback,
        personalized: w.personalized,
        catalog: w.catalog,
        total: w.total,
      }) as EmbedItems;
    },

    async feedback(kind, f) {
      const attributes: Record<string, unknown> = { recId: f.recId, slot: f.slot };
      if (f.strategy) attributes.strategy = f.strategy;
      if (f.variant) attributes.variant = f.variant;
      if (f.catalog) attributes.catalog = f.catalog;
      if (f.itemId) attributes.itemId = f.itemId;
      if (f.itemIds?.length) {
        if (kind === "converted") attributes.items = f.itemIds.map((itemId) => ({ itemId }));
        else attributes.itemIds = f.itemIds;
      }
      if (f.viewedItemIds) attributes.viewedItemIds = f.viewedItemIds;
      if (f.position !== undefined) attributes.position = f.position;
      if (f.level) attributes.level = f.level;
      if (f.revenue) attributes.revenue = f.revenue;
      await post(
        "/v1/events",
        {
          eventName: `recommendation_${kind}`,
          occurredAt: new Date().toISOString(),
          attributes,
        },
        true,
      );
    },
  };
}
