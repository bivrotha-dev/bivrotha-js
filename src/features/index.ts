import type {
  LookalikeResponse,
  LookalikeScoreResponse,
  Preferences,
  PreferencesCleared,
  Profile,
} from "../core/edge-types.gen";
import type { failed } from "../core/errors";
import {
  applyNextQuestionsOptions,
  applyProfileOptions,
  type NextQuestions,
  type NextQuestionsOptions,
  type ProfileDocumentOptions,
} from "../core/profile-options";
import { withResponse } from "../core/recs";
import { ROUTES } from "../core/routes.gen";
import { globMatch } from "../core/rules";
import { emptyContext, type TargetingContext } from "./context";
import { deadline, hiddenMeta, type ReadMeta, readMeta, type ServerTiming } from "./deadline";

export type { ReadMeta, ServerTiming } from "./deadline";
export { globMatch };

type Gate = { status(p: "analytics" | "personalization" | "recommendations"): string };

export interface FeaturesCtx {
  endpoint: string;
  propertyKey: string;
  /** Test mode: every call carries `test=1`. */
  test?: boolean;
  gate: Gate;
  /** Pseudonymous subject id; undefined until one exists. */
  subject(): string | undefined;
  /** Server-minted proof that this browser is the visitor (X-Bivrotha-Visitor, PRO-6). */
  visitorToken?: () => string | undefined;
  /** The SDK version, sent as `X-Bivrotha-Client: <client>/<version>` on recommend calls. */
  version?: string;
  /** recommend()'s own timeout in ms when a call sets none (RC-79); default 300. */
  recommendTimeoutMs?: number;
  /** The `locale` of a recommend() POST that names none: a tag, or "browser" for navigator.language (RC-74). */
  recommendLocale?: string;
  /** recommend() throws on a 429, a 5xx, a timeout and a network error instead of resolving an empty list. */
  throwOnError?: boolean;
  /** The client's error hook: a failure recommend() swallowed is reported as kind `recommend`. */
  reportError?: (kind: string, error: unknown) => void;
  /** The item events of this visit, oldest first (RC-67): recommend() sends them as `context.events`. */
  visitEvents?: () => { type: string; itemId?: string; query?: string }[];
  /** Passed in, not imported: keeps errors.ts out of a chunk of its own (.size-limit.json). */
  failed: typeof failed;
  /** The client's one http path (`fetch` option, hooks, request id); the global fetch when absent. */
  http?: (op: string, url: string, init?: RequestInit) => Promise<Response>;
}

export type FeatureMap = Record<string, unknown>;
/** A feature with its number and, for `intent` and `lifecycle`, the org's `label` (PF-3). */
export type LabelledFeature = { value: number; label?: string };
export type LabelledFeatureMap = Record<string, LabelledFeature>;

/**
 * A `not_interested` or `category` entry that looks like a node but is neither a network node
 * (dotted, GET /v1/network/taxonomy) nor `private/<kind>/<value>`. The write still succeeds: item
 * ids stay legal. `suggestion` is the dotted form when swapping `/` for `.` names a listed node.
 */
export type PreferenceWarning = {
  code: "unknown_interest_node";
  key: string;
  value: string;
  message?: string;
  suggestion?: string;
};
/** A list was longer than its cap: `dropped` entries went (the oldest of a PATCH, the tail of a PUT). */
/** What a visitor can follow (`preferences.follow`); each kind is one stored list. */
export type FollowKind = "owner" | "brand" | "category";
const FOLLOW_KEYS: Record<FollowKind, string> = {
  owner: "followed_owners",
  brand: "followed_brands",
  category: "followed_categories",
};
export type TruncatedWarning = { code: "truncated"; key: string; cap: number; dropped: number };
/**
 * One element of a list preference (PF-75): a plain value, or the value with its own strength
 * (`weight` 0..1, default 1), an `expiresAt` in the future, a `note` (200 characters) and the
 * `addedAt` it was added (not in the future; set by the server when absent).
 */
export type PreferenceEntry =
  | string
  | {
      value: string;
      weight?: number;
      expiresAt?: string | Date;
      addedAt?: string | Date;
      note?: string;
    };
/** The answer to a preference write: the stored preferences and any warnings. */
export type PreferenceWrite = Preferences & {
  warnings?: Array<PreferenceWarning | TruncatedWarning>;
};
/** One page of the visitor's hide list (`hidden_items`). */
export interface HiddenItemsPage {
  count: number;
  items: Array<{ itemId: string; addedAt: string; expiresAt: string | null }>;
  nextCursor: string | null;
}

/** A rule for one stated preference key (MK-42): off ignores it, lift multiplies a matching item's score by 1 + weight, filter drops an item that carries the field and does not match. */
export interface RecommendPreferenceRule {
  mode: "off" | "lift" | "filter";
  /** Lift only, 0 to 5, default 0.5 (x1.5). */
  weight?: number;
}

/** The intent of one conversation (MK-94), for one call: it overrides the stored preferences, applies without consent and is stored only when `persist` is true. */
export interface RecommendSession {
  /** Replaces the stored brand preference for this call. At most 20. */
  brands?: string[];
  /** Taxonomy nodes or categories asked for. At most 20. */
  categories?: string[];
  /** Replaces the stored size preference for this call. At most 20. */
  sizes?: string[];
  /** A hard filter: nothing outside the range is returned. */
  priceMin?: number;
  priceMax?: number;
  /** ISO 4217; required with a price when the catalog holds more than one currency. */
  currency?: string;
  /** Left out of the answer; at most 100 each. */
  avoid?: { brands?: string[]; categories?: string[]; ids?: string[] };
  /** Items the conversation is about: similar, viewed_together and bought_together rank around them. */
  anchors?: string[];
  /** Also record what the session named as inferred preferences. Server credentials only; needs `actor` and a subject. */
  persist?: boolean;
  /** Who the preferences are recorded as, for example `agent:shop`. */
  actor?: string;
  /** Confidence recorded with persisted preferences, default 0.6. */
  confidence?: number;
}

/** A number range for a typed attribute match; at least one bound. */
export interface RecommendRange {
  gte?: number;
  gt?: number;
  lte?: number;
  lt?: number;
}
/** A comparison on one attribute (MK-107): every part given must hold. The names riskScore, ownerRating, authenticity, kind, price and stock read the item's own field. */
export interface RecommendComparison {
  eq?: string | number | boolean;
  ne?: string | number | boolean;
  in?: Array<string | number | boolean>;
  /** true: the item has the attribute; false: it has not. */
  known?: boolean;
  gte?: number;
  gt?: number;
  lte?: number;
  lt?: number;
}
/** One value of `filters.attributes`: a scalar (equal), a list (any of, at most 100) or a number range. */
export type RecommendAttributeMatch =
  | string
  | number
  | boolean
  | Array<string | number | boolean>
  | RecommendRange
  | RecommendComparison;
/** One listing of an item on a channel (MK-72): its own link, price and availability. Not the buyer's price offer of the offer_* events. */
export interface RecommendOffer {
  /** The channel slug the customer chose, for example own-shop. */
  channel: string;
  /** The listing's own id on the channel. */
  externalId?: string;
  url?: string;
  price?: number;
  currency?: string;
  available: boolean;
  listedAt?: string;
}
/** The filters of a recommend request (docs/recommendations.md, "Every filter, and how it matches"). */
export interface RecommendFilters {
  /** Keep items with a listing (offer) on one of these channels, at most 20, and with `inStock` (the default) an available one; an item with no offers never matches. Each item then carries `offer`, the matching listing. */
  channels?: string[];
  priceMin?: number;
  priceMax?: number;
  /** Keep items priced at least this share of their `referencePrice` (0.8 = at most 20% under). An item with no reference price does not pass. */
  priceVsReferenceMin?: number;
  /** Keep items priced at most this share of their `referencePrice` (0.8 = at least 20% under). */
  priceVsReferenceMax?: number;
  /** Restrict: keep only items priced in this currency; nothing is converted. Not with `displayCurrency`. */
  currency?: string;
  /** Convert: the buyer's ISO 4217 currency. `priceMin` and `priceMax` are amounts in it; items in any currency stay candidates and carry `displayPrice`. A currency without an exchange rate answers 400. Not with `currency`. */
  displayCurrency?: string;
  /** `price_dropped`: keep items whose price fell by at least this percent of the pre-drop price (0 to 100). */
  minDropPercent?: number;
  /** How recent the change must be, in days (1 to 365): `price_dropped` (default 30), `back_in_stock` and `new_for_you` (default 14). */
  withinDays?: number;
  /** A category also covers the ones below it: `Shoes` matches `Shoes > Running` and `Shoes/Running`, not `Shoestring`. */
  categories?: string[];
  brands?: string[];
  owners?: string[];
  locale?: string;
  /** Per attribute: a value, a list (any of) or a range `{gte, gt, lte, lt}`. Every key must match. */
  attributes?: Record<string, RecommendAttributeMatch>;
  /** Drops an item whose attribute matches any entry (same shapes as `attributes`). */
  excludeAttributes?: Record<string, RecommendAttributeMatch>;
  /** At most 1000 owners. */
  excludeOwners?: string[];
  /** At most 100 brands. */
  excludeBrands?: string[];
  /** At most 100 categories; each also excludes the ones below it. */
  excludeCategories?: string[];
  /** RFC 3339: only items listed at or after it. */
  createdSince?: string;
  /** `true`: only items with an image; `false`: only items without. */
  hasImage?: boolean;
  inStock?: boolean;
  /** `bundle_with`: how many items the bundle needs (1 to 100); the answer's `bundle.missing` says how many the owner is short, and the default limit rises to it. */
  minItems?: number;
  excludeSeen?: boolean;
  /** Default true. `false` lets an anchor that also ranks stay in `viewed_together` and `bought_together`. */
  excludeAnchors?: boolean;
  excludePurchased?: boolean;
  excludeIds?: string[];
  /**
   * Keep only items the person viewed, saved or made an offer on within `seenWithinDays`. Needs
   * consent: with no subject or no consent the answer is empty (`fallback` `no_subject` or
   * `no_consent`) and `fallbacks` defaults to `[]`. Allowed with `back_in_stock`, `price_dropped`,
   * `newest`, `popular` and `trending`.
   */
  interactedOnly?: ("viewed" | "saved" | "offered")[];
  /** How far back a view, save or offer counts (1 to 365, default 30). */
  seenWithinDays?: number;
  /** How far back a purchase counts for `excludePurchased` (1 to 400, default 365). */
  purchasedWithinDays?: number;
  /** Keep items of these sale kinds (MK-48): fixed, auction, drop, group_buy, show. */
  kinds?: Array<"fixed" | "auction" | "drop" | "group_buy" | "show">;
  /** The window of the `ending_soon` strategy in hours, 1 to 720 (default 72). */
  endsWithinHours?: number;
  /** The window of the `upcoming` and `upcoming_for_you` strategies in hours, 1 to 720 (default 168). */
  startsWithinHours?: number;
  /** Return items whose authenticity is `flagged` too (MK-107); by default they are left out of every answer. */
  includeFlagged?: boolean;
  /** Re-rank mode: drop candidate ids the catalog does not hold (removed reason `unknown`). */
  knownOnly?: boolean;
  /** The same switch as `knownOnly`. */
  strict?: boolean;
}

/**
 * `rules.fatigue` (RC-68): demote, or with `exclude` leave out, an item the visitor was shown `after`
 * times within `withinDays` days and never clicked. Needs the org's impression memory and the
 * visitor's consent; otherwise the answer's `warnings` has `fatigue_inactive`. A pinned item is never fatigued.
 *
 * @since 0.5.0
 */
export interface RecommendFatigue {
  /** 1 to 50. */
  after: number;
  /** 1 to 30. */
  withinDays: number;
  /** 0 to 1, default 0.8: the score is cut to score x (1 - weight). */
  weight?: number;
  /** Leave a fatigued item out instead of demoting it. */
  exclude?: boolean;
}

/**
 * One diversity rule (RC-55): at most `max` items per value of `field` (a hard cap) and `minGap` items
 * between two of one value (best effort, so a list is never shortened by it). Send `max`, `minGap` or both.
 *
 * @since 0.5.0
 */
export interface RecommendDiversity {
  field: string;
  max?: number;
  /** 1 to 20. */
  minGap?: number;
}

/** The rules of a recommend request (docs/recommendations.md, "Rules"). @since 0.5.0 */
export interface RecommendRules {
  pin?: string[];
  boost?: Array<RecommendRule | Record<string, unknown>>;
  bury?: Array<RecommendRule | Record<string, unknown>>;
  /** How much the price and condition the person tends to pick lift an item (0 to 1; defaults 0.4 and 0.2; 0 turns a part off). */
  affinity?: { price?: number; condition?: number };
  /** The weight of the stated brand and size (0 to 5, default 0.5); `perField` lifts brand and size separately. */
  statedPreference?: { weight?: number; perField?: boolean };
  /** `false` keeps the network's interests out of the ranking. Sending `rules` replaces the slot's rules, so repeat it. */
  networkInterests?: boolean;
  /** One rule or a list of up to 5, all enforced together (RC-55). */
  diversity?: RecommendDiversity | RecommendDiversity[];
  countOwnerInteractions?: boolean;
  perSubjectDailyCap?: number;
  /** `groupId` (default): one item per variation group; `none`: every member (RC-29). */
  collapse?: "groupId" | "none";
  /** That share (0 to 0.5) of the list is catalog items the strategy did not rank, flagged `exploration` (RC-Q4). */
  explore?: { share: number };
  /** RC-62: for_you and new_for_you: how much the person's recent items lift items that look like them, per vector space (0 to 1, default 0.3). */
  vectorBlend?: number;
  /** RC-67: for_you, new_for_you and re-rank: how much the events of the current visit (`context.events`) add to the stored taste, 0 to 1 (default 0.6; 0 turns the visit off). */
  sessionBlend?: number;
  /** RC-63, `complements`: the weights (0 to 1; 0 turns a term off) of the score: price 0.2, style 0.2, owner 0.1, coBuy 0.15. */
  complements?: { weights?: { price?: number; style?: number; owner?: number; coBuy?: number } };
  /** Shown too often without a click: demote or leave out (needs the org's impression memory). */
  fatigue?: RecommendFatigue;
}

/**
 * `sponsored` (RC-69): paid candidates placed at fixed 1-based `positions` among the organic items.
 * A candidate passes what an organic item passes and must reach `minRelevance` (default 0.3); the best
 * `max` by relevance (ties: higher `bid`, then id) are placed. Placed items have `sponsored: true` and
 * `reason.code` `sponsored`: always show the label. A slot may store `positions`, `minRelevance` and `max`.
 *
 * @since 0.5.0
 */
export interface RecommendSponsored {
  /** At most 200. The bid only breaks ties and is never returned. */
  candidates?: Array<{ id: string; bid?: number }>;
  /** At most 10, each at most `limit`. */
  positions?: number[];
  minRelevance?: number;
  max?: number;
}

/**
 * `similarity` (RC-61): tunes the `similar` strategy. `weights` are -1 to 5 per field (taxonomy, category,
 * brand, owner, price, attributes, department, gender, size, condition, color, material, or
 * `attributes.<key>`; a negative weight is a penalty); a field you leave out keeps its default. `mustMatch`
 * lists fields a candidate must share with the anchor (a size is compared through the size conversion
 * table: a US 10.5 and an EU 44.5 are one size); a field the anchor lacks is void and comes back in
 * `similarityIgnored`. `priceScale` (default 2) is the price ratio at which the price match reaches 0.
 * A slot may store it. `reason.matched` names the fields you weighted (and `mustMatch`) that matched.
 *
 * @since 0.5.0
 */
export interface RecommendSimilarity {
  weights?: Record<string, number>;
  mustMatch?: string[];
  priceScale?: number;
}

/** What became of `sponsored` (RC-69). @since 0.5.0 */
export interface RecommendSponsoredReport {
  requested: number;
  eligible: number;
  placed: number;
  dropped: Array<{
    id: string;
    reason: "unknown_item" | "filtered" | "hidden" | "below_relevance" | "no_position";
  }>;
}

/** The one recommend body (docs/recommendations.md); the SDK adds the subject. */
export interface RecommendOpts {
  /** A slot defined in config: supplies catalog, strategy, filters, rules and an experiment. */
  slot?: string;
  catalog?: string;
  /** for_you, similar, bought_together, viewed_together, trending, new_for_you, recently_viewed,
   * popular_in_segment, back_in_stock, price_dropped, popular, newest, recently_updated, lookalike, from_followed, ending_soon (items whose availableUntil is within 72 hours, soonest first), more_from_owner, bundle_with, visually_similar (items whose vector is closest to the anchor's or to `vector`; kebab case accepted), for_query (text search over `query`, widened by taxonomy), saved_search_matches (new items that matched the subject's saved searches: `since` RFC 3339, `savedSearchIds`; the answer's `nextSince` is the next `since`; reasons `saved_search`, `query_match`), next_best (a catalog of actions: the ones the person is eligible for and has not done, by how much taking them lifted reaching their goal; the answer's items carry `expectedLift`). */
  strategy?: string;
  /** Anchor item for similar / viewed_together / bought_together / more_from_owner. */
  itemId?: string;
  /** Anchor items (at most 50), each an id or `{id, weight}`; replace `itemId` (sending both is a 400 naming `itemId`) and, as anchors, `seenIds`. `similar` averages over them; the pair strategies multiply each anchor's counts by its weight. */
  itemIds?: Array<string | { id: string; weight?: number }>;
  /** `bundle_with`: the items in the cart, besides or instead of `itemId` (at most 100). The bundle is of the owner of `itemId`, else the owner most of them share. They are left out of the answer. */
  cartItemIds?: string[];
  segmentId?: string;
  /** Where the answer is shown (MK-86): the word of `context.surface`, for example `embed` or `world`. */
  surface?: string;
  /** Re-rank mode: rank only these ids. */
  candidateIds?: string[];
  /** Re-rank with attributes: brand, size, category, price (number or {amount, currency}) and any other attribute. */
  candidates?: Array<{
    id: string;
    brand?: string;
    size?: string | number;
    category?: string;
    price?: number | { amount: number; currency?: string };
    currency?: string;
    /** Your own score for the candidate (any scale, higher is better): the caller side of `personalWeight`. */
    score?: number;
    /** Re-rank: this candidate's item vector in the catalog's declared space, for an id the catalog does not store. Never stored. */
    vector?: number[];
    [attr: string]: unknown;
  }>;
  /** Rank for one of the visitor's wearers (PF-20): its sizes stand in for the visitor's own. */
  wearer?: string;
  /**
   * The language of `reason.text`: a BCP 47 tag (en, es, fr, de, it, pt, nl, ja ship; `pt-BR` reads as
   * `pt`, anything else as `en`). The texts are the org's explanation templates (MK-98). Without it
   * the default English texts are returned. It also picks the item's `translations`: the exact tag, else the language (`es-MX` reads `es`), else the item's own title, url and image; the item's `locale` then names the tag served. `filters.locale` does the same when this is not sent.
   */
  locale?: string;
  seenIds?: string[];
  /**
   * How long this call waits, in ms (20..60000; default the client's `recommendTimeoutMs`, 300).
   * The SDK makes one attempt and gives up at this time; it asks the edge for an answer 50 ms
   * sooner (`timeoutMs` in the body), so a slow engine gives the non-personal list with
   * `fallback: "deadline"` and `personalized: false` before the browser gives up. A call that sets
   * it is a POST, never the shared GET.
   */
  timeoutMs?: number;
  /**
   * `true` throws when the call fails (a BivrothaError for a status, the fetch error for a timeout
   * or a network failure). By default a 429, a 5xx, a timeout and a network error resolve an empty
   * list with `fallback: "unavailable"` and `error`; a 400, 401, 403, 404, 413 or 421 always throws:
   * it is a mistake in the integration, not an outage.
   */
  throwOnError?: boolean;
  /** priceMin, priceMax, currency, categories (a category also covers the ones below it), brands, owners, locale,
   * attributes, excludeAttributes, excludeOwners, excludeBrands, excludeCategories, createdSince, hasImage, conditions,
   * sizes (with sizeSystem), colors, materials, departments, genders, inStock,
   * excludeSeen, excludeAnchors, excludePurchased, excludeIds, `interactedOnly` (`["viewed" | "saved" | "offered"]`: only what the person touched; needs consent, with `back_in_stock`, `price_dropped`, `newest`, `popular` or `trending`), `seenWithinDays` (1 to 365, default 30), `purchasedWithinDays` (1 to 400, default 365), and `knownOnly` or `strict` (re-rank: drop ids the catalog does not hold). */
  filters?: RecommendFilters | Record<string, unknown>;
  /** pin, boost, bury, diversity, `affinity`, `statedPreference`, `networkInterests` and `explore: {share}` (0 to 0.5: that share of the list is catalog items the strategy did not rank, flagged `exploration`). */
  rules?: RecommendRules | Record<string, unknown>;
  /** Paid candidates placed at fixed positions among the organic items (RC-69). @since 0.5.0 */
  sponsored?: RecommendSponsored;
  /** Weights, required matches and price scale of `similar` (RC-61). @since 0.5.0 */
  similarity?: RecommendSimilarity;
  /**
   * Re-rank mode (needs `candidateIds` or `candidates`): blend your order with the personal ranking,
   * `(1 - w) * caller + w * personal`. 0 keeps your order (by `candidates[].score`, else by position),
   * 1 is the personal order with candidates that have no signal after it. The answer's strategy is
   * `blend` and each item carries `scores`.
   */
  personalWeight?: number;
  /**
   * What the person searched for (at most 256 characters). With `candidateIds` or `candidates` the
   * re-rank is query-aware: taste counts fully only on items that match the query, and each item's
   * `scores.query` says how well it matched. Without candidates the catalog rows whose title, brand
   * or category match the text are the candidates (strategy `for_query`, `personalWeight` defaults
   * to 0.5 with the text rank as the caller side). Token matching only: no typo tolerance, no
   * synonyms. The text is used for this read only and is not stored.
   */
  query?: string;
  /** Your id of this search: echoed on the answer and on every item, and sent as `searchId` on the
   * `searched`, `recommendation_shown` and `recommendation_clicked` events of the search. */
  searchId?: string;
  /**
   * `saved_search_matches` (RC-73): only items that matched a saved search after this time (RFC 3339;
   * default 14 days ago). Send the answer's `nextSince` to read what is new since. Not with another strategy.
   */
  since?: string;
  /** `saved_search_matches`: read only these saved searches (at most 50 ids); default all of the person's. */
  savedSearchIds?: string[];
  /** Skip this many ranked items before `limit` (0 to 900); with `query`, `candidateIds` or `candidates`. */
  offset?: number;
  /**
   * Whose interests from the profile the ranking reads (MK-6): `"buy"` (default, the person's
   * taste), `"sell"` or `"source"`. What a seller lists never raises a buyer's brand affinity.
   */
  interestContext?: "buy" | "sell" | "source";
  /**
   * Item-vector blend (MK-40; needs a declared vector space on the catalog). `vector` (0..1) is the
   * weight of vector similarity: `similar` scores `w * similarity + (1 - w) * catalog score`
   * (default 0.7), `for_you` adds `w * similarity` to the taste score (default 0.3). 0 ignores the
   * vectors. A slot's weights apply unless you set them here.
   */
  weights?: {
    vector?: number;
    /** RC-62: per declared vector space, 0 to 1: how much `similar` adds that space's cosine to the anchor (default 0). */
    vectors?: Record<string, number>;
  };
  /** RC-62, `visually_similar`: rank against this instead of the anchor's stored vector: `values` (exactly the space's dimension; search by photo) or `text` (a computed space; search by words). `space` defaults to `image`, else the catalog's first. */
  vector?: { space?: string; values?: number[]; text?: string };
  /** Stay inside one catalog owner (a store): candidates and popularity come from that owner only. */
  scope?: { owner: string };
  /** Rules per stated preference key, on top of the slot's; a key here overrides the slot's. */
  preferences?: Record<string, RecommendPreferenceRule>;
  /** The intent of this conversation, for this call only (`persist` needs server credentials). */
  session?: RecommendSession;
  /** 1 to 100; up to 1000 in re-rank mode (`candidateIds` or `candidates`). Default 6. */
  limit?: number;
  /** Default recommendations; short or PURPOSE_ form. */
  purpose?: string;
  /**
   * Who is calling, sent as `X-Bivrotha-Client: <client>/<sdk version>`; default `sdk`. The widgets
   * pass `widgets`. Informational: the edge counts calls that start with `widgets/` on a usage meter.
   */
  client?: string;
  /**
   * Catalog fields to return per item (at most 32; an unknown name answers 400 naming `fields[n]`).
   * `id`, `itemId`, `score`, `relevance`, `scores`, `reason`, `source` and `asOf` are always
   * returned. `price` brings `previousPrice` and `currency`; `available` comes with `price`,
   * `stock` or when named; `updatedAt` only when named.
   */
  fields?: Array<RecommendField | RecommendAlwaysField>;
  /**
   * The visitor's first request and session. The lookalike strategy requires it for a visitor with
   * no subject (consent declined or not yet given); for_you, new_for_you and a re-rank read its
   * `events` as the current visit (RC-67); every other strategy ignores it. When you send no
   * `context` and the visitor allows personalization or recommendations, the last 20 item events of this visit
   * (viewed, added_to_cart, saved, offer_made, searched; kept in sessionStorage as track() saw
   * them) are sent as `context.events`. A `context` of your own replaces them. An invalid value
   * answers 400 by field path.
   */
  context?: LookalikeContext;
  /** Lookalike strategy only: the banner state, `{ purposes: ["personalization_site"] }`. Never grants network use or the request purpose. */
  consent?: { purposes: string[] };
  /**
   * The non-personal strategies tried, in order, when the requested one finds nothing (RC-51):
   * `trending`, `popular`, `newest`, `popular_in_segment` (needs `segmentId`), `back_in_stock`,
   * `price_dropped`; at most 5. Absent: trending, popular, newest. `[]`: none, the answer is then
   * empty and `fallback` says why. A slot can store a default.
   */
  fallbacks?: RecommendFallback[];
  /** Fewer items than this (0 to `limit`) answers an empty list with `fallback: "below_min"` and `available`. */
  minItems?: number;
  /** `true` fills a list shorter than `limit` from `fallbacks`; each added item has `fallback: true` and its own `reason.code`. */
  topUp?: boolean;
  /**
   * `true` stores the whole ranked list (up to 1000 items) for 30 minutes after its last read and
   * answers `nextCursor` (RC-50); send it as `cursor` for the next page, or use `recommendPages`.
   * Not with `candidateIds`, `candidates` or `query`. A slot can store a default.
   */
  paging?: boolean;
  /** The `nextCursor` of an earlier paged answer: the next `limit` items of the same list. Only `limit` and `fields` may accompany it; an expired list answers 410 `cursor_expired`. */
  cursor?: string;
  /**
   * Blend 2 to 5 strategies into one list (RC-58), interleaved by `share`; the answer's strategy is
   * `mix`, `recs.mix` says how many items each component served and each item's `strategy` names
   * its component. Not with `strategy`, `candidateIds`, `candidates`, `query`, `offset` or
   * `personalWeight`. A slot can store a default.
   */
  mix?: RecommendMixEntry[];
}
/** One component of a `mix`: the shares are relative and normalised to sum to 1. */
export interface RecommendMixEntry {
  strategy: string;
  /** Greater than 0. */
  share: number;
  /** Anchor item of this component alone. */
  itemId?: string;
  /** Anchor items of this component alone (at most 50). */
  itemIds?: string[];
  /** Segment of this component alone (popular_in_segment). */
  segmentId?: string;
}
/** What one component of a blended answer served. */
export interface RecMixServed {
  strategy: string;
  share: number;
  served: number;
  /** Why it served nothing: `no_subject`, `no_consent`, `cold_start`, `unknown_item` ... */
  fallback?: string;
}
/** A strategy `fallbacks` may name: none reads the visitor's own data. */
export type RecommendFallback =
  | "trending"
  | "popular"
  | "newest"
  | "popular_in_segment"
  | "back_in_stock"
  | "price_dropped";
/** A catalog field `fields` may select; `price` brings `previousPrice` and `currency` with it. */
export type RecommendField =
  | "title"
  | "url"
  | "image"
  | "price"
  | "previousPrice"
  | "currency"
  | "brand"
  | "category"
  | "attributes"
  | "available"
  | "stock"
  | "owner"
  | "locale"
  | "updatedAt"
  | "listedAt"
  | "description"
  | "condition"
  | "conditionNote"
  | "size"
  | "sizeSystem"
  | "color"
  | "material"
  | "department"
  | "gender"
  | "groupId"
  | "images"
  | "imageWidth"
  | "imageHeight"
  | "availableFrom"
  | "availableUntil"
  | "kind"
  | "authenticity"
  | "riskScore"
  | "ownerStatus"
  | "ownerRating"
  | "referencePrice"
  | "priceVsReference"
  | "offers"
  | "offer";
/** The bounds of a rule `range`: at least one; numbers, or times (RFC 3339 text or unix seconds) on createdAt, updatedAt and restockedAt. */
export interface RecommendRuleRange {
  gte?: number | string;
  gt?: number | string;
  lte?: number | string;
  lt?: number | string;
}

/** A boost or bury entry: `value`, `values`, `range` or `decay` on `field` (or `preference`, naming a stated list), with a `weight`. */
export interface RecommendRule {
  field: string;
  value?: string;
  values?: string[];
  range?: RecommendRuleRange;
  /** createdAt, updatedAt or restockedAt: a half-life from `1h` to `365d` (units h, d, w). */
  decay?: string;
  /** With price, previousPrice or referencePrice: ISO 4217; other currencies never match. */
  currency?: string;
  preference?: string;
  weight?: number;
  op?: "eq" | "lt" | "lte" | "gt" | "gte";
}

/** Answered with every item whatever `fields` selects. */
export type RecommendAlwaysField =
  | "id"
  | "itemId"
  | "score"
  | "relevance"
  | "scores"
  | "reason"
  | "source"
  | "asOf";
/**
 * Every `reason.code`: a closed list (a new strategy adds a value, an additive change). Translate
 * from the code, not from `reason.text`. `interests` is for_you's code, `interest` the re-rank's.
 */
export type RecommendReasonCode =
  | "interests"
  | "viewed_together"
  | "bought_together"
  | "similar"
  | "trending"
  | "popular"
  | "popular_in_segment"
  | "new_for_you"
  | "recently_viewed"
  | "back_in_stock"
  | "price_dropped"
  | "newest"
  | "recently_updated"
  | "lookalike"
  | "pinned"
  | "candidate"
  | "stated_preference"
  | "interest"
  | "followed_owner"
  | "ending_soon"
  | "upcoming"
  | "more_from_owner"
  | "exploration"
  | "sponsored"
  | "bundle_with"
  | "good_price"
  | "visually_similar"
  | "session"
  | "complements"
  | "query_match"
  | "saved_search"
  | "next_best"
  | "lookalike_attributes"
  | "popular_elsewhere";
/** Lookalike query options (POST /v1/lookalike, docs/lookalikes.md); nothing is added for you. */
export interface LookalikeOpts {
  /** Omit for an anonymous, context-only query (no identifier leaves the browser). A known user
   * (accountId) needs the visitor token; without one the edge answers 403 `server_only` (BivrothaError). */
  subject?: { anonymousId?: string; accountId?: string } | null;
  /** The site's consent banner state; without it only non-personal context is used. */
  consent?: { purposes: string[] } | null;
  /** `site` (default): this site only. `network` needs sharing and the visitor's stored consent. `auto`: site first, network when the site has too little support (counts toward the 10 network queries per property and client address per day). A spent daily budget answers `budget_exhausted` with `retryAfter`. */
  scope?: "site" | "network" | "auto";
  outcomes?: string[];
  explain?: boolean;
  /** Edge deadline in ms (20..3000): past it the answer is `{status: "deadline", fallback: "deadline"}`. */
  timeoutMs?: number;
}
/**
 * First request and session: referrer, utm {source, medium, campaign}, userAgent, landingUrl,
 * landingCategory, landingItemId, landingOwner (what the landing page is about, RC-98), localHour
 * (0-23), events (at most 50, each {type: viewed | searched | added_to_cart | saved | offer_made |
 * followed_owner | filtered, itemId, query, owner, category, brand, size, priceMin, priceMax}).
 */
export type LookalikeContext = Record<string, unknown>;

/** An unread in-app message a journey sent to the visitor (the app renders `template`). */
export interface InAppMessage {
  id: string;
  journeyId: string;
  step: string;
  template: string;
  createdAt: string;
  /** What the send step carried: its data, `{recommend}` values resolved at delivery. `{}` when none. */
  data?: Record<string, unknown>;
  /** 0 to 100, higher first (default 50); the list is already in this order. */
  priority?: number;
  /** When the message stops being listed (ISO time). */
  expiresAt?: string;
  /** Journeys that enrol once per object (an `enrolKey`): the object this message is about, e.g. an item id. */
  enrolKey?: string;
  /**
   * The recommend answers `data` carries, by data key: `{recId, strategy, slot?}`. Report a click on
   * one of its items with `recommendation_clicked {recId, slot, itemId}` so the journey's stats count it.
   */
  recommendations?: Record<string, { recId: string; strategy: string; slot?: string }>;
  /** Journeys with a split step: the arm this person is in (the latest split on the path), so the app can render the variant. */
  arm?: string;
  /** Only `true`, and only on a message made by a journey test send: badge it, it is not a real send. */
  test?: boolean;
}

/** What a visitor did with in-app messages (`messages.track`). */
export type MessageOutcome = "shown" | "clicked" | "dismissed";

/** A candidate the edge left out of a recommendation, and why. */
export interface RemovedItem {
  id: string;
  reason:
    | "seen"
    | "viewed"
    | "purchased"
    | "hidden"
    | "excluded"
    | "unavailable"
    | "unknown"
    | "diversity"
    | "avoided"
    | "over_budget"
    | "preference"
    | "not_live"
    | "owner_inactive"
    | "flagged"
    | "not_entitled"
    | "collapsed"
    | "fatigued"
    | "filtered"
    | (string & {});
}
/**
 * What the slot's exposure rule did to an answer (RC-55): `capped` are the owners (or brands) held back
 * for their share of today's impressions, `explored` how many items the exploration positions added.
 *
 * @since 0.5.0
 */
export interface RecommendExposure {
  field: "owner" | "brand";
  capped: string[];
  explored: number;
}
/** The answer's metadata, present when the edge sent it. */
export interface RecMeta {
  /** The candidates left out (re-rank mode, session avoid and budget, preference filters). */
  removed?: RemovedItem[];
  /** Why the answer is not the slot's own ranking, for example `empty_scope`, `empty_catalog` or `below_min`. */
  fallback?: "empty_scope" | "below_min" | (string & {});
  /** `topUp`: how many items were added from the fallbacks (each has `fallback: true`). */
  toppedUp?: number;
  /** `below_min`: how many items were found (the list is empty). */
  available?: number;
  /** `bundle_with`: the owner every item is from and how full the bundle is. */
  bundle?: {
    owner: string;
    anchorCount: number;
    minItems: number;
    missing: number;
    available: number;
  };
  /** Paged answers (RC-50): the cursor of the next page (send it as `cursor`); absent on the last page. */
  nextCursor?: string;
  /** The level of the signal behind the first item (RC-60); absent for strategies with no co-signals. */
  signalLevel?: "item" | "product" | "cluster" | "group";
  /** The catalog the answer was read from (RC-28). */
  catalog?: string;
  /** Blended answers (RC-58): how many items each component served. */
  mix?: RecMixServed[];
  /** `sponsored` sent (RC-69): how many candidates were eligible and placed, and why the others were dropped. */
  sponsored?: RecommendSponsoredReport;
  /** The slot's exposure rule at work (RC-55); absent when the slot has none. */
  exposure?: RecommendExposure;
  /** `similar` with `similarity.mustMatch`: the fields the anchor lacks, which filtered nothing (RC-61). */
  similarityIgnored?: string[];
  /** `fatigue_inactive`: `rules.fatigue` did nothing (no impression memory, no subject or no consent). */
  warnings?: Array<"fatigue_inactive" | (string & {})>;
  /** The request's scope, echoed. */
  scope?: { owner: string };
  /** True when the request's `session` shaped the answer. */
  sessionApplied?: boolean;
  /** `session.persist`: the preference keys written, or why none were. */
  persisted?: { keys?: string[]; error?: string };
  personalized?: boolean;
  /** `spend_cap`: the org's spend cap is reached with `onCap: "non_personal"`: the answer read no profile and was not counted (OP-38). */
  reason?: "spend_cap";
}
/**
 * recommend()'s answer: the items as an array (iterable, `.map`, `.length`) that also carries the
 * whole response, so `recs.items`, `recs.recId` and `recs.fallback` read the same as in the Node
 * SDK. `removed` lists the candidates left out (re-rank mode). Read the extras before serialising:
 * JSON.stringify and structuredClone keep only the array.
 */
export type RecItems = RecItem[] & {
  items: RecItem[];
  recId?: string;
  strategy?: string;
  slot?: string;
  variant?: string;
  /** The experiment flag the slot is bound to (`variant` is the arm). */
  flagKey?: string;
  /** True when the visitor was really assigned the arm (consent, rollout and audience held): the widgets send `$exposure` for it. */
  /** Why the list is not personal: `no_subject`, `no_consent`, `cold_start`, `unknown_item`, `engine_unavailable`, `deadline` (your timeoutMs ran out), `empty_catalog`, or `unavailable` (the call failed and the SDK resolved an empty list, see `error`); for lookalike also `insufficient_support`, `index_building`, `waiting_for_data` (fewer than 50 eligible profiles) or `not_configured`; treat a value you do not know as "no lookalike numbers". */
  fallback?: string;
  /** With `fallback: "unavailable"`: what failed. `status` is the HTTP status, 0 for a timeout (`code` `timeout`) or a network error (`network_error`). */
  error?: { status: number; code?: string };
  /** The edge's own timing of this call, to subtract from your measured round trip. */
  serverTiming?: ServerTiming;
  /** False when the list was built without the visitor's profile (no consent, or no signal). */
  personalized?: boolean;
  removed?: RemovedItem[];
} & RecMeta & {
    /** The request's `searchId`. */
    searchId?: string;
    /** Query and re-rank modes: candidates kept after the filters, before `offset` and `limit`. */
    total?: number;
    /** `saved_search_matches`: send it as `since` for the next read; absent without consent. */
    nextSince?: string;
  };

/** What the edge answers for one rail (the recommend response). */
interface RecWire {
  recId?: string;
  strategy?: string;
  slot?: string;
  variant?: string;
  flagKey?: string;
  exposed?: boolean;
  fallback?: string;
  personalized?: boolean;
  searchId?: string;
  total?: number;
  nextSince?: string;
  wearer?: string;
  wearerConfidence?: number;
  networkInterests?: boolean;
  fxAsOf?: string;
  items?: ({ id?: string; itemId?: string; score?: number } & Record<string, unknown>)[];
}
type RecWireFull = RecWire & RecMeta;

/** The answer of one rail as `recommend()` returns it: the items with the response on the array. */
function recItems(
  r: RecWireFull,
  o: { slot?: string | undefined; searchId?: string | undefined },
  serverTiming?: ServerTiming,
): RecItems {
  const items = (r.items ?? []).map(({ itemId, ...i }) => ({
    ...i,
    id: i.id ?? String(itemId),
    score: i.score ?? 0,
    recId: r.recId,
    // a blended answer names the component of each item: that is what feedback reports by
    strategy: typeof i.strategy === "string" ? i.strategy : r.strategy,
    slot: r.slot ?? o.slot,
    variant: r.variant,
    searchId: r.searchId ?? o.searchId,
  }));
  return withResponse(items, {
    recId: r.recId,
    strategy: r.strategy,
    slot: r.slot ?? o.slot,
    variant: r.variant,
    flagKey: r.flagKey,
    exposed: r.exposed,
    fallback: r.fallback,
    personalized: r.personalized,
    removed: r.removed,
    scope: r.scope,
    sessionApplied: r.sessionApplied,
    persisted: r.persisted,
    searchId: r.searchId ?? o.searchId,
    total: r.total,
    nextSince: r.nextSince,
    toppedUp: r.toppedUp,
    available: r.available,
    nextCursor: r.nextCursor,
    signalLevel: r.signalLevel,
    catalog: r.catalog,
    mix: r.mix,
    sponsored: r.sponsored,
    exposure: r.exposure,
    similarityIgnored: r.similarityIgnored,
    warnings: r.warnings,
    wearer: r.wearer,
    wearerConfidence: r.wearerConfidence,
    networkInterests: r.networkInterests,
    fxAsOf: r.fxAsOf,
    serverTiming,
  }) as RecItems;
}

/** The options of `recommendBatch`: the visitor is stated once, each rail is a recommend body without it. */
export interface RecommendBatchOpts {
  /** One to ten rails: the options of `recommend()` except `purpose`, `context`, `consent` and `client`. */
  requests: Array<Omit<RecommendOpts, "purpose" | "context" | "consent" | "client">>;
  /** `true`: the rails run in order and an item appears only in the first rail that picks it. */
  dedupe?: boolean;
  /** Item ids left out of every rail. */
  seenIds?: string[];
  /** Default recommendations; short or PURPOSE_ form. */
  purpose?: string;
  /** Lookalike rails: the visitor's first request and session. */
  context?: LookalikeContext;
  /** Lookalike rails: the banner state. */
  consent?: { purposes: string[] };
  /** Who is calling, as on `recommend()`. */
  client?: string;
}
/** A rail that failed on its own (for example `unknown_slot`); the other rails answered. */
export interface RecBatchError {
  error: string;
  message: string;
  fields: Array<{ path: string; rule: string }>;
  docs?: string;
  retryable?: boolean;
}
/** The answer of `recommendBatch`: one entry per rail, in order. */
export interface RecBatch {
  /** `true` when any rail read the visitor's own data. */
  personalized: boolean;
  results: Array<RecItems | RecBatchError>;
}

/** A renderable recommendation. recId, strategy and slot are for the shown/clicked events. */
export interface RecItem {
  id: string;
  /** Orders items within one answer; use `relevance` for thresholds. */
  score?: number;
  /** The strategy's own score on 0..1 before any rule; comparable across requests for one strategy. */
  relevance?: number;
  /** Re-rank with `personalWeight` or `candidates[].score`: the two sides of the blend, each 0..1. */
  scores?: { caller: number; personal: number; query?: number };
  /** The request's `searchId`, for the shown/clicked events of the search. */
  searchId?: string | undefined;
  title?: string;
  url?: string;
  image?: string;
  /** Every image of the item in display order (at most 10); the first is `image`. Returned with `image`. */
  images?: string[];
  /** Size in pixels of the primary image, so a card can reserve its space. */
  imageWidth?: number;
  imageHeight?: number;
  /** The variation group of the item (one member per group in a collapsing answer). */
  groupId?: string;
  /** The window the item is served in (ISO 8601); `availableUntil` is what `ending_soon` ranks by. */
  availableFrom?: string;
  availableUntil?: string;
  /** How the item is sold; absent for a fixed-price item. */
  kind?: "auction" | "drop" | "group_buy" | "show";
  /** The item's authenticity status; a `flagged` item is returned only with `filters.includeFlagged`. */
  authenticity?: "verified" | "unverified" | "flagged";
  /** 0 (safe) to 1 (risky), as stored on the item. */
  riskScore?: number;
  /** The status of the item's owner record, when it has one. */
  ownerStatus?: "active" | "paused" | "suspended";
  /** The owner's rating, 0 to 5. */
  ownerRating?: number;
  price?: number;
  currency?: string;
  /** The price in `filters.displayCurrency`, rounded to its minor unit. Indicative (the daily reference rate, see `fxAsOf`); never a charge amount. */
  displayPrice?: number;
  /** The currency of `displayPrice`. */
  displayCurrency?: string;
  /** When the price last fell (the latest drop; a second drop inside 30 days keeps `previousPrice` at the original price). With `price`. */
  priceDroppedAt?: string;
  /** Percent under `previousPrice`, one decimal (30 = 30% off). With `price`, whenever `previousPrice` is above `price`. */
  dropPercent?: number;
  reason?: {
    code: RecommendReasonCode;
    text: string;
    itemId?: string;
    signal?: "vector" | "catalog";
    matched?: string[];
    /** `followed_owner`: what the person follows that this item came from. */
    target?: { type: "seller" | "store" | "owner" | "brand" | "category"; id: string };
    /** The item `itemId` names, ready to show (RC-74): title, image and url are in the request's locale. */
    anchor?: { id: string; title?: string; image?: string; url?: string };
    /** What a stated preference or an interest matched on (`brand`, `size`, `category`) and its value (`Nike`). */
    field?: string;
    value?: string;
    /** `followed_owner`: the owner of this item that the visitor follows. */
    owner?: string;
    /** `back_in_stock` and `price_dropped`: how the person touched the item (the strongest wins). */
    interaction?: "offered" | "saved" | "viewed";
    /** The level of the signal behind this item (RC-60): the item itself, its productKey or its cluster. */
    level?: "item" | "product" | "cluster" | "group";
  };
  /** With `fields: ["productKey"]` (RC-60). */
  productKey?: string;
  /** With `fields: ["referencePrice"]`: the item's usual price in its currency, as sent or computed. */
  referencePrice?: number;
  /** With `fields: ["priceVsReference"]`: price / referencePrice (below 1 is under the usual price). */
  priceVsReference?: number;
  /** With `filters.channels` (and, when `fields` is set, `fields: ["offer"]`): the listing that matched, the first channel of your list the item is on, then the lowest price. Read it for the price and link of that channel: the item's own price and url may be another channel's. */
  offer?: RecommendOffer;
  /** With `fields: ["offers"]`: every listing of the item. */
  offers?: RecommendOffer[];
  /** The stated preference keys that lifted this item (a preference rule matched). */
  preferences?: string[];
  /** `true` on an item `rules.explore` added; its `reason.code` is `exploration`. */
  exploration?: boolean;
  /** `true` on an item `topUp` added from a fallback strategy; its `reason.code` says which. */
  fallback?: boolean;
  /** `true` on an item placed by `sponsored` (reason code `sponsored`): show the Sponsored label (RC-69). */
  sponsored?: boolean;
  /** Provenance of the reason: first_party, profile_interests, request_context or catalog. */
  source?: "first_party" | "profile_interests" | "catalog" | "request_context";
  /** When the ranking was computed (ISO 8601). */
  asOf?: string;
  recId?: string | undefined;
  strategy?: string | undefined;
  slot?: string | undefined;
  variant?: string | undefined;
  [k: string]: unknown;
}

/**
 * Attributes of `recommendation_shown` (RC-82). `recId` is the recId of the recommend answer; the
 * edge reads it as the vocabulary's `recommendation_id` (the snake_case names `recommendation_id`,
 * `item_ids` and `viewed_item_ids` are accepted too). Send `itemIds` in the order shown.
 * `viewedItemIds` is the part of the list that was at least half visible; a later
 * `recommendation_shown` with the same `recId` and only `viewedItemIds` adds the ones that came
 * into view afterwards.
 */
export interface RecommendationShownProps {
  recId: string;
  slot?: string;
  strategy?: string;
  variant?: string;
  itemIds?: string[];
  viewedItemIds?: string[];
  /**
   * The sponsored items of the list (RC-69), kept apart from `itemIds` so the report counts them as
   * their own line: send `answer.items.filter((i) => i.sponsored)` here and the rest in `itemIds`.
   */
  sponsoredItemIds?: string[];
  /** The items of `itemIds` with `exploration: true` (RC-55): the exposure report counts them as explored. */
  exploredItemIds?: string[];
  /** The `searchId` of the search that produced the list. */
  searchId?: string;
  /** The catalog the props' item ids belong to (RC-28): from the answer's `catalog`; send it when two catalogs share ids. */
  catalog?: string;
}

/**
 * Attributes of `recommendation_clicked` (RC-82). `position` is the 0-based rank of the item in
 * the answer; when it is left out it is worked out from the shown list.
 */
export interface RecommendationClickedProps {
  recId: string;
  itemId: string;
  slot?: string;
  strategy?: string;
  variant?: string;
  position?: number;
  /** `true` when the item was a sponsored placement (RC-69). */
  sponsored?: boolean;
  /** The `searchId` of the search that produced the list. */
  searchId?: string;
  /** The catalog the props' item ids belong to (RC-28): from the answer's `catalog`; send it when two catalogs share ids. */
  catalog?: string;
}

/**
 * Attributes of `recommendation_dismissed` (RC-68): the visitor said "not interested". With scope
 * `item` (default) the item goes to the visitor's `not_interested` list, with `brand` its brand goes
 * to `hidden_brands`; both stop it being recommended again. It needs no consent: it is the visitor's
 * own choice.
 *
 * @since 0.5.0
 */
export interface RecommendationDismissedProps {
  recId: string;
  itemId: string;
  slot?: string;
  strategy?: string;
  variant?: string;
  scope?: "item" | "brand";
}

export type {
  SuggestionConvertedProps,
  SuggestionEditedProps,
  SuggestionProps,
  SuggestionRejectedProps,
  SuggestionRejectReason,
} from "../core/suggestions";

/** The locale the client option names: its tag, or the visitor's language for "browser" (RC-74). */
function defaultLocale(option: string | undefined = "browser"): string | undefined {
  const tag =
    option === "browser"
      ? typeof navigator !== "undefined"
        ? navigator.language
        : undefined
      : option;
  return tag && /^[A-Za-z0-9_-]{1,35}$/.test(tag) ? tag : undefined;
}

/** The filters GET /v1/recommend reads (RC-78); any other filter, and any non-scalar value, needs POST. */
const GET_FILTERS = [
  "categories",
  "brands",
  "owners",
  "priceMin",
  "priceMax",
  "currency",
  "locale",
  "inStock",
];

/**
 * The query string of GET /v1/recommend for these options, or undefined when only the POST body can
 * carry them (candidates, seenIds, rules, weights, purpose, personalWeight, a filter the query has no
 * name for, a list value with a comma in it). A call with no subject and such options is not cacheable
 * anyway, so it stays a POST.
 */
export function recommendQuery(o: RecommendOpts): string | undefined {
  const {
    slot,
    catalog,
    strategy,
    itemId,
    segmentId,
    limit,
    fields,
    filters,
    client: _client,
    throwOnError: _throw,
    ...rest
  } = o;
  if (Object.values(rest).some((v) => v !== undefined)) return undefined;
  const q = new URLSearchParams();
  const set = (name: string, v: unknown): boolean => {
    if (v === undefined || v === null) return true;
    const list = Array.isArray(v) ? v : [v];
    if (list.some((x) => typeof x === "object" || String(x).includes(","))) return false;
    q.set(name, list.join(","));
    return true;
  };
  const plain = { slot, catalog, strategy, itemId, segmentId, limit, fields };
  for (const [name, v] of Object.entries(plain)) if (!set(name, v)) return undefined;
  for (const [name, v] of Object.entries(filters ?? {}))
    if (!GET_FILTERS.includes(name) || !set(name, v)) return undefined;
  return q.toString();
}

/** recommend()'s own timeout when neither the call nor the client sets one (RC-79). */
const RECOMMEND_TIMEOUT_MS = 300;

export function createFeatures(ctx: FeaturesCtx) {
  const { failed } = ctx;
  const http = ctx.http ?? ((_op: string, u: string, i?: RequestInit) => fetch(u, i));
  const base = ctx.endpoint.replace(/\/$/, "");
  // `k=${key}` is how every URL below names the property; test mode rides in it as `&test=1`.
  const key = encodeURIComponent(ctx.propertyKey) + (ctx.test ? "&test=1" : "");
  const withTest = (q: URLSearchParams) => {
    if (ctx.test) q.set("test", "1");
    return q;
  };
  // Personalization outputs require that purpose; anything else fails closed (no network).
  const allowed = () => ctx.gate.status("personalization") === "granted" && ctx.subject();
  // The visitor token proves this browser is the visitor it names (PRO-6). One that expired or was
  // revoked is answered 403 visitor_token_invalid / visitor_token_revoked: the app's token function
  // is asked again and the call is retried once, only when it now returns a different token.
  type Init = RequestInit & { headers?: Record<string, string> };
  const send = async (op: string, url: string, init: Init = {}) => {
    const go = (t?: string) =>
      http(op, url, t ? { ...init, headers: { ...init.headers, "x-bivrotha-visitor": t } } : init);
    const old = ctx.visitorToken?.();
    const res = await go(old);
    if (res.status !== 403 || !old) return res;
    try {
      const code = ((await res.clone().json()) as { error?: string }).error;
      const fresh = ctx.visitorToken?.();
      const stale = code === "visitor_token_invalid" || code === "visitor_token_revoked";
      if (stale && fresh && fresh !== old) return await go(fresh);
    } catch {
      // an unreadable body is not a stale-token answer: the 403 stands
    }
    return res;
  };

  async function fetchFeatures(
    patterns: string[],
    opts: { purpose?: "personalization"; timeoutMs?: number } = {},
  ): Promise<LabelledFeatureMap & ReadMeta> {
    const subject = allowed();
    if (!subject) return {};
    // Edge filters by `keys` (exact or glob); the local match below is a safety net.
    const qs = [
      `k=${key}`,
      `purpose=${opts.purpose ?? "personalization"}`,
      ...patterns.map((p) => `keys=${encodeURIComponent(p)}`),
    ].join("&");
    // timeoutMs: the edge answers an empty `fallback: "deadline"` map when its engine is slower
    const { qs: dl, signal } = deadline(opts.timeoutMs);
    const res = await send(
      "features",
      `${base}/v1/profiles/${encodeURIComponent(subject)}/features?${qs}${dl}`,
      { signal },
    );
    if (!res.ok) return failed(res, "features");
    const list =
      (
        (await res.json()) as {
          features?: { key: string; value?: number; label?: string }[];
        }
      ).features ?? [];
    const out: LabelledFeatureMap = {};
    for (const f of list) {
      // protojson omits zero-valued doubles
      if (patterns.some((p) => globMatch(p, f.key)))
        out[f.key] = { value: f.value ?? 0, ...(f.label ? { label: f.label } : {}) };
    }
    return hiddenMeta(out, readMeta(res));
  }

  async function features(
    patterns: string[],
    opts: { purpose?: "personalization"; timeoutMs?: number } = {},
  ): Promise<FeatureMap & ReadMeta> {
    const got = await fetchFeatures(patterns, opts);
    const { fallback, serverTiming } = got;
    return hiddenMeta(
      Object.fromEntries(Object.entries(got as LabelledFeatureMap).map(([k, f]) => [k, f.value])),
      {
        ...(fallback ? { fallback } : {}),
        ...(serverTiming ? { serverTiming } : {}),
      },
    );
  }

  /** Like `features`, but each entry is `{ value, label? }`: `intent` and `lifecycle` carry the org's label. */
  async function featuresLabelled(
    patterns: string[],
    opts: { purpose?: "personalization"; timeoutMs?: number } = {},
  ): Promise<LabelledFeatureMap & ReadMeta> {
    return fetchFeatures(patterns, opts);
  }

  // Without personalization consent the request carries no subject: the edge answers with
  // non-personal strategies (trending, popular), so a declined visitor still sees a list.
  // With no subject and options the query can carry, the call is GET /v1/recommend: the answer is the
  // same for everyone, so a browser or CDN may keep it for 60 seconds (RC-78).
  async function recommend(o: RecommendOpts = {}): Promise<RecItems> {
    const subject = allowed() || undefined;
    const { client, timeoutMs, throwOnError, ...o2 } = o;
    // RC-67: the events of this visit rank for_you, new_for_you and a re-rank with no wait for the
    // profile. Attached only for a visitor who allows personalization or recommendations, and never
    // over a context of the caller's own. With no subject the consent purposes ride along, as the
    // edge reads them for a visitor it cannot look up.
    const grants = (["recommendations", "personalization"] as const).filter(
      (p) => ctx.gate.status(p) === "granted",
    );
    const visit = o2.context === undefined && grants.length > 0 ? (ctx.visitEvents?.() ?? []) : [];
    const opts =
      visit.length > 0
        ? {
            ...o2,
            context: { events: visit },
            ...(o2.consent === undefined && !subject ? { consent: { purposes: [...grants] } } : {}),
          }
        : o2;
    const mark = { "x-bivrotha-client": `${client ?? "sdk"}/${ctx.version ?? "0.0.0"}` };
    const wait = timeoutMs ?? ctx.recommendTimeoutMs ?? RECOMMEND_TIMEOUT_MS;
    if (!Number.isInteger(wait) || wait < 20 || wait > 60000)
      throw new RangeError("timeoutMs must be an integer from 20 to 60000");
    const strict = throwOnError ?? ctx.throwOnError === true;
    // the edge answers 50 ms before the browser gives up (RC-77); it takes 20..5000
    const edgeMs = wait - 50 >= 20 ? Math.min(wait - 50, 5000) : undefined;
    // a call that sets timeoutMs is a POST: the deadline rides in the body (the GET form is for shared answers)
    const query =
      subject || timeoutMs !== undefined
        ? undefined
        : recommendQuery({ ...opts, limit: opts.limit ?? 6 });
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One attempt: no retry. The race also ends a fetch that ignores the abort signal.
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctl.abort();
        reject(Object.assign(new Error("recommend: timed out"), { name: "TimeoutError" }));
      }, wait);
    });
    const unavailable = (error: { status: number; code?: string | undefined }, cause: unknown) => {
      ctx.reportError?.("recommend", cause);
      return withResponse([] as RecItem[], {
        fallback: "unavailable",
        personalized: false,
        error: error as { status: number; code?: string },
        slot: o.slot,
        searchId: o.searchId,
      }) as RecItems;
    };
    const run = async (): Promise<RecItems> => {
      const res =
        query === undefined
          ? await http("recommend", `${base}/v1/recommend?k=${key}`, {
              method: "POST",
              headers: { "content-type": "application/json", ...mark },
              body: JSON.stringify({
                // a cursor continues its list: the person is the one it was issued for
                ...(subject && !opts.cursor ? { subject } : {}),
                // reason.text in the client's recommendLocale unless the call names one; the shared
                // GET form above stays English: its answer is the same for everyone
                ...(opts.locale === undefined && opts.cursor === undefined
                  ? { locale: defaultLocale(ctx.recommendLocale) }
                  : {}),
                ...opts,
                ...(edgeMs === undefined ? {} : { timeoutMs: edgeMs }),
                limit: opts.limit ?? 6,
              }),
              signal: ctl.signal,
            })
          : await http("recommend", `${base}/v1/recommend?k=${key}&${query}`, {
              headers: mark,
              signal: ctl.signal,
            });
      if (!res.ok) {
        const err = (await failed(res, "recommend").catch((e) => e)) as {
          status: number;
          code?: string;
        };
        // an integration mistake (400, 401, 403, 404, 413, 421) always throws; an outage resolves
        if (strict || !(res.status === 408 || res.status === 429 || res.status >= 500)) throw err;
        return unavailable({ status: res.status, code: err.code }, err);
      }
      const r = (await res.json()) as RecWireFull;
      const out = recItems(r, o, readMeta(res).serverTiming);
      return out;
    };
    const attempt = run();
    attempt.catch(() => {}); // a call that lost the race to the timer must not reject unseen
    try {
      return await Promise.race([attempt, expired]);
    } catch (e) {
      // a status the edge answered is thrown (or was resolved above); what is left is a timeout or a network error
      if (strict || (e as { name?: string })?.name === "BivrothaError") throw e;
      const timedOut = (e as { name?: string })?.name === "TimeoutError";
      return unavailable({ status: 0, code: timedOut ? "timeout" : "network_error" }, e);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Several rails in one call (RC-48): POST /v1/recommend/batch with this visitor as the subject.
   * `results` has one entry per rail in order: the rail's items (as `recommend()` answers them) or
   * `{ error, message, fields }` for a rail that failed on its own, so one bad rail does not fail
   * the page. The call counts as one lookup however many rails it holds.
   */
  async function recommendBatch(o: RecommendBatchOpts): Promise<RecBatch> {
    const subject = allowed() || undefined;
    const { client, requests, ...rest } = o;
    const mark = { "x-bivrotha-client": `${client ?? "sdk"}/${ctx.version ?? "0.0.0"}` };
    const res = await http("recommend", `${base}/v1/recommend/batch?k=${key}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...mark },
      body: JSON.stringify({
        ...(subject ? { subject } : {}),
        ...rest,
        requests: requests.map((r) => ({ ...r, limit: r.limit ?? 6 })),
      }),
    });
    if (!res.ok) return failed(res, "recommend");
    const r = (await res.json()) as {
      personalized?: boolean;
      results?: (RecWireFull | RecBatchError)[];
    };
    const results = (r.results ?? []).map((x, i) =>
      "error" in x ? x : recItems(x, requests[i] ?? {}),
    );
    return { personalized: r.personalized ?? false, results };
  }

  async function post<T>(
    route: string,
    { timeoutMs, ...fields }: Record<string, unknown> & { timeoutMs?: number },
    what: string,
  ): Promise<T> {
    const body = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined && v !== null),
    );
    const { qs, signal } = deadline(timeoutMs);
    const res = await send(what, `${base}${route}?k=${key}${qs}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) return failed(res, what);
    return { ...((await res.json()) as Record<string, unknown>), ...readMeta(res) } as T;
  }

  /** What visitors like this one went on to do; aggregates over >= 50 neighbours, no ids. */
  async function lookalike(
    context?: LookalikeContext,
    o: LookalikeOpts = {},
  ): Promise<LookalikeResponse> {
    const r = await post<LookalikeResponse>(ROUTES.lookalike, { ...o, context }, "lookalike");
    return r;
  }

  /** Similarity to a seed: `{ status: "ok", score, percentile }`, or a status without numbers. Seeds with an exclude group (RC-102) also answer `similarity` and `excludeSimilarity`; the score is their difference. */
  async function lookalikeScore(
    seed: string,
    o: {
      subject?: LookalikeOpts["subject"];
      context?: LookalikeContext | null;
      /** Also answer `explain` (the closest dimensions) and `explainValues`. */
      explain?: boolean;
    } = {},
  ): Promise<LookalikeScoreResponse> {
    if (!seed) throw new Error("lookalikeScore: seed is required");
    return post<LookalikeScoreResponse>(ROUTES.lookalikeScore, { seed, ...o }, "lookalikeScore");
  }

  /**
   * The targeting input of the current visitor (C4.1), for another product's flag evaluation. Without
   * personalization consent it is empty and no request is made. It never throws: flags must still
   * evaluate (to their defaults) when this cannot be read.
   */
  async function context(o: { timeoutMs?: number } = {}): Promise<TargetingContext> {
    const subject = allowed();
    if (!subject) return emptyContext("no_consent");
    try {
      const res = await send(
        "profile",
        `${base}/v1/profiles/${encodeURIComponent(subject)}/targeting?k=${key}`,
        { signal: AbortSignal.timeout(o.timeoutMs ?? 500) },
      );
      if (!res.ok) {
        ctx.reportError("profile", new Error(`targeting read answered ${res.status}`));
        return emptyContext("unavailable");
      }
      return (await res.json()) as TargetingContext;
    } catch (e) {
      ctx.reportError("profile", e);
      return emptyContext("unavailable");
    }
  }

  /**
   * The current visitor's profile document (browser view: only purposes they granted, never
   * identifiers). Null without personalization consent or before an anonymous id exists.
   */
  async function profile(o: ProfileDocumentOptions = {}): Promise<Profile | null> {
    const subject = allowed();
    if (!subject) return null;
    const q = withTest(new URLSearchParams({ k: ctx.propertyKey, purpose: "personalization" }));
    applyProfileOptions(q, o);
    const { qs, signal } = deadline(o.timeoutMs);
    const res = await send(
      "profile",
      `${base}/v1/profiles/${encodeURIComponent(subject)}?${q}${qs}`,
      {
        signal,
      },
    );
    if (!res.ok) return failed(res, "profile");
    const meta = readMeta(res);
    // at the deadline the edge answers {profile: null, fallback: "deadline"}: an unknown visitor, marked
    const doc = (
      meta.fallback ? { known: false, ...meta } : { ...((await res.json()) as Profile), ...meta }
    ) as Profile;
    return doc;
  }

  /**
   * The aspects worth asking the current visitor next, ranked by what the answer would add to the
   * profile (PF-119). Null without personalization consent or before an anonymous id exists;
   * `consent: "missing"` answers no questions. Write the answer with `preferences.set({ [key]: value })`: the aspect key is the preference key (PF-71).
   */
  async function nextQuestions(o: NextQuestionsOptions = {}): Promise<NextQuestions | null> {
    const subject = allowed();
    if (!subject) return null;
    const q = withTest(new URLSearchParams({ k: ctx.propertyKey, purpose: "personalization" }));
    applyNextQuestionsOptions(q, o);
    const res = await send(
      "profile",
      `${base}${ROUTES.profileNextQuestions.replace("{subject}", encodeURIComponent(subject))}?${q}`,
    );
    if (!res.ok) return failed(res, "profile");
    return (await res.json()) as NextQuestions;
  }

  // A person can always see, set and clear what they told us: no personalization grant needed,
  // only an anonymous id (the preference centre works for people who declined profiling).
  const prefUrl = (path = "") => {
    const s = ctx.subject();
    return s
      ? `${base}/v1/profiles/${encodeURIComponent(s)}/preferences${path}?k=${key}`
      : undefined;
  };
  async function prefCall<T = Preferences>(
    method: "GET" | "PUT" | "PATCH" | "DELETE",
    body?: unknown,
    query: Record<string, string> = {},
    path = "",
  ): Promise<T | null> {
    const base = prefUrl(path);
    if (!base) return null;
    const url = `${base}${Object.entries(query)
      .map(([k, v]) => `&${k}=${encodeURIComponent(v)}`)
      .join("")}`;
    const res = await send("preferences", url, {
      method,
      ...(body
        ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    if (!res.ok) return failed(res, "preferences");
    return (await res.json()) as T;
  }
  const entryOf = (e: PreferenceEntry) =>
    typeof e === "string"
      ? e
      : {
          ...e,
          ...(e.expiresAt instanceof Date ? { expiresAt: e.expiresAt.toISOString() } : {}),
          ...(e.addedAt instanceof Date ? { addedAt: e.addedAt.toISOString() } : {}),
        };
  /** Adds values to a stated list preference (read, merge without duplicates, write). */
  async function addTo(k: "not_interested" | "hidden_brands", add: string | string[]) {
    const extra = (Array.isArray(add) ? add : [add]).filter((x) => typeof x === "string" && x);
    if (!extra.length) return null;
    const doc = await prefCall("GET");
    const e = doc?.preferences?.[k];
    const cur = e && "value" in e ? e.value : undefined;
    const prev = Array.isArray(cur) ? cur.filter((x): x is string => typeof x === "string") : [];
    return prefCall("PUT", { values: { [k]: [...new Set([...prev, ...extra])] } });
  }
  const followKey = (kind: FollowKind): string => {
    const k = FOLLOW_KEYS[kind];
    if (!k) throw new TypeError("follow: kind must be owner, brand or category");
    return k;
  };
  const preferences = {
    /** `{definitions: true}` also returns the org's preference vocabulary (labels, groups, order). */
    get: (o: { definitions?: boolean } = {}): Promise<Preferences | null> =>
      prefCall("GET", undefined, o.definitions ? { include: "definitions" } : {}),
    /** `null` clears one key. A write answers `warnings` for node-like entries that are not nodes. */
    set: (values: Record<string, unknown>): Promise<Preferences | null> =>
      prefCall("PUT", { values }),
    /**
     * Clears what the person told us (`stated`, the default), or `source`: `inferred`, `network`,
     * `all`, or a list such as `inferred,network`. Interests and the read-time inferred category
     * are not touched. `aspect: "<key>"` removes one entry of the `aspects` preference, back to
     * "let the data decide" (PF-122).
     */
    clear: (o: { source?: string; aspect?: string } = {}): Promise<PreferencesCleared | null> =>
      prefCall<PreferencesCleared>(
        "DELETE",
        undefined,
        o.aspect ? { aspect: o.aspect } : o.source ? { source: o.source } : {},
      ),
    /** Recommendations exclude these interests / item ids (`not_interested`). */
    notInterested: (ids: string | string[]): Promise<Preferences | null> =>
      addTo("not_interested", ids),
    /** Recommendations never show items of these brands (`hidden_brands`). */
    hideBrand: (brands: string | string[]): Promise<Preferences | null> =>
      addTo("hidden_brands", brands),
    /**
     * Adds entries to a list preference without sending the whole list (PF-73). An entry may carry
     * its own `weight`, `expiresAt` and `note`; `ttlDays` is how long a `hidden_items` entry
     * without `expiresAt` lasts (default 90). A list past its cap loses its oldest entries and the
     * answer's `warnings` says so.
     */
    add: (
      key: string,
      entries: PreferenceEntry | PreferenceEntry[],
      o: { ttlDays?: number } = {},
    ): Promise<PreferenceWrite | null> =>
      prefCall("PATCH", {
        add: { [key]: (Array.isArray(entries) ? entries : [entries]).map(entryOf) },
        ...(o.ttlDays ? { ttlDays: o.ttlDays } : {}),
      }),
    /** Removes values from a list preference. */
    remove: (key: string, values: string | string[]): Promise<PreferenceWrite | null> =>
      prefCall("PATCH", { remove: { [key]: Array.isArray(values) ? values : [values] } }),
    /** Recommendations never show items of these owners (sellers, authors; `hidden_owners`, up to 5,000). */
    hideOwner: (owners: string | string[]): Promise<PreferenceWrite | null> =>
      preferences.add("hidden_owners", owners),
    /**
     * Follows owners, brands or categories (`followed_owners`, `followed_brands`, `followed_categories`,
     * up to 5,000 each): the `from_followed` strategy and a recommend rule with `preference` read them
     * for a visitor who consented to recommendations.
     */
    follow: (kind: FollowKind, ids: string | string[]): Promise<PreferenceWrite | null> =>
      preferences.add(followKey(kind), ids),
    /** Stops following: removes the values from the list `follow` wrote. */
    unfollow: (kind: FollowKind, ids: string | string[]): Promise<PreferenceWrite | null> =>
      preferences.remove(followKey(kind), ids),
    /** Hides items: recommendations never show them to this visitor (`hidden_items`). */
    hide: (ids: string | string[], o: { ttlDays?: number } = {}): Promise<PreferenceWrite | null> =>
      preferences.add("hidden_items", ids, o),
    /** A page of the hide list, newest first; `cursor` is the previous page's `nextCursor`. */
    async hiddenItems(
      o: { cursor?: string; limit?: number } = {},
    ): Promise<HiddenItemsPage | null> {
      const q: Record<string, string> = {};
      if (o.cursor) q.cursor = o.cursor;
      if (o.limit) q.limit = String(o.limit);
      return (await prefCall("GET", undefined, q, "/hidden-items")) as HiddenItemsPage | null;
    },
  };

  // JRN-2 native in-app channel: journey sends to "in_app" wait here for the app to show them.
  // Sending already required the journey's consent purpose, so reading needs only a subject.
  const msgBase = () => {
    const s = ctx.subject();
    return s ? `${base}/v1/profiles/${encodeURIComponent(s)}/messages` : undefined;
  };
  const messages = {
    /** Unread messages, newest first; [] before an anonymous id exists. */
    async list(o: { limit?: number } = {}): Promise<InAppMessage[]> {
      const url = msgBase();
      if (!url) return [];
      const q = withTest(new URLSearchParams({ k: ctx.propertyKey }));
      if (o.limit) q.set("limit", String(o.limit));
      const res = await send("messages", `${url}?${q}`);
      if (!res.ok) return failed(res, "messages");
      const list = ((await res.json()) as { messages?: InAppMessage[] }).messages ?? [];
      return list;
    },
    /** Marks messages read once shown or dismissed; returns how many changed. */
    async markRead(ids: string[]): Promise<number> {
      const url = msgBase();
      if (!url || ids.length === 0) return 0;
      const res = await send("messages", `${url}/read?k=${key}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: ids.slice(0, 100) }),
      });
      if (!res.ok) return failed(res, "messages");
      return ((await res.json()) as { read?: number }).read ?? 0;
    },
    /** How many messages are unread (the badge), without fetching them; 0 before an anonymous id exists. */
    async count(): Promise<number> {
      const url = msgBase();
      if (!url) return 0;
      const res = await send(
        "messages",
        `${url}/count?${withTest(new URLSearchParams({ k: ctx.propertyKey }))}`,
      );
      if (!res.ok) return failed(res, "messages");
      return ((await res.json()) as { unread?: number }).unread ?? 0;
    },
    /**
     * Records what the visitor did: `shown` (stays unread), `clicked` or `dismissed` (both read it).
     * Each is counted once per message and reaches the journey's stats; returns how many changed.
     */
    async track(ids: string[], outcome: MessageOutcome): Promise<number> {
      const url = msgBase();
      if (!url || ids.length === 0) return 0;
      const res = await send("messages", `${url}/read?k=${key}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: ids.slice(0, 100), outcome }),
      });
      if (!res.ok) return failed(res, "messages");
      return ((await res.json()) as { read?: number }).read ?? 0;
    },
  };

  return {
    features,
    featuresLabelled,
    recommend,
    recommendBatch,
    lookalike,
    lookalikeScore,
    profile,
    context,
    nextQuestions,
    preferences,
    messages,
  };
}
