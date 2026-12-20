import { autocapture, type Stop } from "./autocapture/index";
import { type ManualGate, manualGate } from "./consent/manual";
import { type Client, createClient } from "./core/client";
import type { BivrothaClient } from "./core/client.gen";
import type {
  LookalikeIndexBuilding,
  LookalikeInsufficientSupport,
  LookalikeNoConsent,
  LookalikeOk,
  LookalikeResponse,
  LookalikeScoreIndexBuilding,
  LookalikeScoreInsufficientSupport,
  LookalikeScoreNoConsent,
  LookalikeScoreOk,
  LookalikeScoreResponse,
  Preference,
  Preferences,
  PreferencesCleared,
  Profile,
} from "./core/edge-types.gen";
import { failed } from "./core/errors";
import type {
  NextQuestions,
  NextQuestionsOptions,
  ProfileDocumentOptions,
} from "./core/profile-options";
import { pagesOf, type RecResponse, withResponse } from "./core/recs";
import { type RefundInput, refundAttrs } from "./core/refund";
import { globMatch as matchKey } from "./core/rules";
import {
  type SuggestionConvertedProps,
  type SuggestionEditedProps,
  type SuggestionProps,
  type SuggestionRejectedProps,
  suggestionAttrs,
} from "./core/suggestions";
import { type TouchInput, touchAttrs } from "./core/touch";
import type {
  Attrs,
  AutocaptureRules,
  ConsentStatus,
  DeclaredFlagKey,
  Diagnostics,
  EventMap,
  FlagKey,
  FlagValue,
  FlagVariant,
  FlushOptions,
  FlushResult,
  GroupContext,
  IdentifyOptions,
  InitOptions,
  Purpose,
  RegisteredEvents,
  RegisteredTraits,
  RemoteConfig,
  SdkStatus,
  SendOptions,
  TrackFn,
  TrackOptions,
  UndeclaredFlagKey,
} from "./core/types";
import { overlayRequested } from "./debug/index";
import type {
  FeatureMap,
  FollowKind,
  HiddenItemsPage,
  InAppMessage,
  LabelledFeatureMap,
  LookalikeContext,
  LookalikeOpts,
  MessageOutcome,
  PreferenceEntry,
  PreferenceWarning,
  PreferenceWrite,
  ReadMeta,
  RecBatch,
  RecBatchError,
  RecItem,
  RecItems,
  RecMixServed,
  RecommendAlwaysField,
  RecommendAttributeMatch,
  RecommendationClickedProps,
  RecommendationDismissedProps,
  RecommendationShownProps,
  RecommendBatchOpts,
  RecommendFallback,
  RecommendFatigue,
  RecommendField,
  RecommendFilters,
  RecommendMixEntry,
  RecommendOffer,
  RecommendOpts,
  RecommendPreferenceRule,
  RecommendRange,
  RecommendReasonCode,
  RecommendRule,
  RecommendRuleRange,
  RecommendRules,
  RecommendSession,
  RecommendSponsored,
  RecommendSponsoredReport,
  RemovedItem,
  TruncatedWarning,
} from "./features/index";
import type {
  PreferenceOptions,
  SubscriptionChannel,
  SubscriptionState,
  TopicChannel,
  TopicList,
} from "./features/preferences-ext";
import type { SavedSearch, SavedSearchInput } from "./features/searches-ext";
import type { Wearer, WearerInput } from "./features/wearers-ext";
import type { Flag, FlagOptions, FlagsCtx, FlagsDocument } from "./flags/index";
import { type GroupClient, groupClient } from "./group";
import {
  features as loadFeatures,
  flags as loadFlags,
  overlay as loadOverlay,
  slots as loadSlots,
} from "./lazy";
import { type Plugin, pluginRunner } from "./plugins/index";
import { proxyEndpoint } from "./proxy/index";
import type { SlotOptions } from "./slots/index";

/**
 * The `freshness` section of a profile document (`profileDocument({ include: ["freshness"] })`,
 * where the credential allows it): when each part was last computed and when the next scheduled
 * runs are due. ISO times; null when not known.
 */
export interface ProfileFreshness {
  /** The person's last processed event. */
  traits: string | null;
  interests: string | null;
  computed: string | null;
  /** The moment of the read: interest scores and aspect confidence are decayed to it. */
  interestsDecayedAt: string;
  preferences: string | null;
  segments: { computedAt: string | null; nextRunAt: string | null };
  predictions: {
    scoredAt: string | null;
    nextRunAt: string | null;
    models: Record<string, { scoredAt: string | null; trainedAt: string | null }>;
  };
  lookalikes: { scoredAt: string | null; nextRunAt: string | null };
}

export { type AutocaptureOptions, autocapture, capturable } from "./autocapture/index";
export {
  type CmpApi,
  cmpGate,
  consentModeGate,
  dntDenies,
  gpcActive,
  gpcDenies,
  gppGate,
  manualGate,
  registerConsentAlias,
  setDntPolicy,
  setGpcPolicy,
  tcfGate,
} from "./consent/index";
export { createClient, noopClient, SDK_VERSION } from "./core/client";
export type { BivrothaClient } from "./core/client.gen";
export { BivrothaError, type Fix } from "./core/errors";
export { type Money, money, roundHalfEven, type Units, units } from "./core/money";
export type {
  AspectAffinity,
  AspectSource,
  AspectValue,
  InterestOptions,
  NextQuestion,
  NextQuestions,
  NextQuestionsOptions,
  ProfileAffinities,
  ProfileAspects,
  ProfileDocumentOptions,
  ProfileSection,
} from "./core/profile-options";
export { canonicalPurpose, PURPOSES } from "./core/purpose";
export {
  REFUND_KINDS,
  type RefundInput,
  type RefundItem,
  type RefundKind,
  type RefundMoney,
  refundAttrs,
} from "./core/refund";
export {
  type DisputeInput,
  type DisputeKind,
  disputeClosedAttrs,
  disputeOpenedAttrs,
  RETURN_EVENTS,
  RETURN_REASONS,
  type ReturnedLine,
  type ReturnOutcome,
  type ReturnReason,
  type ReturnRequestedInput,
  type ReturnResolvedInput,
  returnRequestedAttrs,
  returnResolvedAttrs,
} from "./core/returns";
export {
  RISK_FLAG_EVENTS,
  type RiskFlagAction,
  type RiskFlagInput,
  riskFlagAttrs,
} from "./core/risk-flag";
export { globMatch } from "./core/rules";
export type { SuggestionRejectReason } from "./core/suggestions";
export { TOUCH_ID_MAX, type TouchInput, touchAttrs } from "./core/touch";
export type * from "./core/types";
export { uuidv7 } from "./core/uuid";
export { duration, type Quantity, quantity } from "./core/values";
export type { Flag, FlagOptions, FlagsDocument } from "./flags/index";
export {
  type AuthProvider,
  type AuthSession,
  type BindAuthOptions,
  bindAuth,
} from "./identity/auth";
export {
  createFirstPartyHandoff,
  FIRST_PARTY_PARAM,
  type FirstPartyClient,
  type FirstPartyHandoff,
  type FirstPartyHandoffOptions,
  type FirstPartyRedeemed,
} from "./identity/handoff";
export {
  commerce,
  ecommercePlugin,
  errorPlugin,
  type Plugin,
  type PluginHost,
  type Product,
  pageViewPlugin,
  replayLinkPlugin,
} from "./plugins/index";
export { PROFILE_LIMIT_RULE, profileLimitsOf } from "./profile-limits";
export { proxyEndpoint } from "./proxy/index";
// Read results, generated from the edge OpenAPI (tools/sdk-gen).
export type {
  FeatureMap,
  FollowKind,
  HiddenItemsPage,
  InAppMessage,
  LookalikeContext,
  LookalikeIndexBuilding,
  LookalikeInsufficientSupport,
  LookalikeNoConsent,
  LookalikeOk,
  LookalikeOpts,
  LookalikeResponse,
  LookalikeScoreIndexBuilding,
  LookalikeScoreInsufficientSupport,
  LookalikeScoreNoConsent,
  LookalikeScoreOk,
  LookalikeScoreResponse,
  MessageOutcome,
  Preference,
  PreferenceEntry,
  Preferences,
  PreferencesCleared,
  PreferenceWarning,
  PreferenceWrite,
  Profile,
  ReadMeta,
  RecBatch,
  RecBatchError,
  RecItem,
  RecItems,
  RecMixServed,
  RecommendAlwaysField,
  RecommendAttributeMatch,
  RecommendationClickedProps,
  RecommendationDismissedProps,
  RecommendationShownProps,
  RecommendBatchOpts,
  RecommendFallback,
  RecommendFatigue,
  RecommendField,
  RecommendFilters,
  RecommendMixEntry,
  RecommendOffer,
  RecommendOpts,
  RecommendPreferenceRule,
  RecommendRange,
  RecommendReasonCode,
  RecommendRule,
  RecommendRuleRange,
  RecommendRules,
  RecommendSession,
  RecommendSponsored,
  RecommendSponsoredReport,
  RemovedItem,
  SlotOptions,
  SuggestionConvertedProps,
  SuggestionEditedProps,
  SuggestionProps,
  SuggestionRejectedProps,
  TruncatedWarning,
};
/** What `preferences.get` and a write answer (the OpenAPI schema `Preferences`). */
export type PreferencesDocument = Preferences;

export type { PreferenceDefinition } from "./features/preferences-ext";

export interface FullOptions extends Omit<InitOptions, "endpoint"> {
  /**
   * A group-bound read token your server minted (POST /v1/group-tokens, MK-8) for the group named
   * by `groupId`. It is the credential of `instance.groupReads` only: it reaches that group's
   * relationship, audience, analytics and recommend routes and nothing else. Needs `groupId`.
   */
  groupToken?: string;
  /** Edge base URL (ignored when `proxy` is set). */
  endpoint?: string;
  /** false disables; object sets rules. Off unless set. Remote config `autocapture` is merged over it. */
  autocapture?: boolean | AutocaptureRules;
  /** First-party proxy base URL (replaces the default endpoint). */
  proxy?: string;
  /** Opt-in modules (see `pageViewPlugin`, `errorPlugin`, `ecommercePlugin`, `replayLinkPlugin`). */
  plugins?: Plugin[];
  /**
   * Live flags and profile: poll interval in ms (0 = off, the default; min 10000). Remote config
   * `pollMs` overrides. Change callbacks fire only when something changed.
   */
  pollMs?: number;
  /**
   * Live flags over Server-Sent Events (`/v1/flags/stream`): changes arrive within seconds instead
   * of on the next poll. Default false; remote config `flagsStream` overrides. Opened only while
   * someone listens for flag changes and personalization is granted; profile changes still follow
   * `pollMs`. Browsers without EventSource fall back to polling.
   */
  stream?: boolean;
  /**
   * How old the flag document may get, in ms, before the next `flag()` / `flagValue()` call (or the
   * tab coming back to the foreground) revalidates it in the background with the ETag (AJ-Q9). The
   * call returns the held document at once; the next one uses the new one, and `onFlagsChange`
   * fires if it changed. Default 30000, at least 5000, 0 = never (the document is fetched once per
   * page load, or kept current by `stream` / `pollMs`). Remote config `flagsMaxAgeMs` overrides.
   * Nothing runs while nobody evaluates a flag, and nothing while the stream is open.
   */
  flagsMaxAgeMs?: number;
  /** Profile feature patterns watched by `onProfileChange` / `profile()`. Default ["*"]. */
  profilePatterns?: string[];
  /**
   * Values the server already knows, so the first render needs no request (DX-25). `flags` is the
   * rule set (`serverBootstrap()` / `flagsDocument()`; evaluated here, with correct `$exposure`
   * events) or a plain `{ key: variant }` map (served as-is until the live document arrives);
   * `features` answers `features()`, `profile()` and `featuresSync()` until the first network
   * answer. Flags are served only while personalization is granted, like every flag read. With
   * `flags` set the flags module is loaded at `init` instead of on first use (about 3 KB).
   */
  bootstrap?: {
    flags?: Flag[] | FlagsDocument | Record<string, string>;
    features?: FeatureMap;
  };
  /** Segments passed to flag evaluation (audience targeting). */
  segments?: string[];
  /**
   * Flags: the edge adds this visitor's context to the flag document (GET /v1/flags?subject=): the
   * audiences they are in (used as the default for `segments`), the stored traits, prediction
   * scores (`predicted.<model>`) and preferences that some rule reads. Explicit options win.
   */
  predictedTraits?: boolean;
  /** Alias of `predictedTraits`, named for what it does now (AJ-69). */
  subjectContext?: boolean;
  onFlagsChange?: (flags: Record<string, string>) => void;
  onProfileChange?: (profile: FeatureMap) => void;
  /** Fill `[data-bv-slot]` elements (true, or options). Off unless set or the remote config declares slots. */
  slots?: boolean | SlotOptions;
  /**
   * The debug overlay is off by default (DX-27). `true` lets `?bv_debug=1` open it; `"signed"` accepts
   * only a link minted with POST /api/v1/properties/{id}/debug-links (`?bv_debug=<token>`);
   * `false` never. Also opened by the remote config `debugOverlay: true` with `?bv_debug=1`, by a
   * signed link, and by `localStorage.bv_debug = "1"` set in the developer's own console.
   * `{ traceLinks: true }` is `true` and also turns each event row into a link to its trace in the
   * dashboard debugger (it needs the remote config's `debuggerUrl`; the link opens for people signed
   * in to the dashboard).
   */
  debugOverlay?: boolean | "signed" | { traceLinks?: boolean };
}

/**
 * `E` defaults to the event map the app declared in `Register`, so one generated file types every
 * instance; without it any name and attributes are accepted.
 */
export interface Instance<E extends EventMap = RegisteredEvents> extends BivrothaClient<E> {
  track: TrackFn<E>;
  identify(ids: { accountId: string }, traits?: RegisteredTraits, options?: IdentifyOptions): void;
  alias(previousId: string): void;
  group(groupId: string, traits?: Attrs, options?: SendOptions): void;
  /** Sets (no argument: clears) the role sent as `context.role` on later events. */
  setRole(role?: string): void;
  /** Sets (no argument: clears) the groups every later event is about: `groupId` and `groups` (one per kind). */
  setGroupContext(ctx?: GroupContext): void;
  trait(traits: RegisteredTraits): void;
  getAnonymousId(): string;
  setAnonymousId(id: string): void;
  /**
   * Sends what is queued and resolves with a receipt per event (`FlushResult`). `{ wait: "delivered" }`
   * waits for the edge's answer to everything queued now (up to `timeoutMs`, default 5000), for
   * example before a redirect. Never rejects: `reason` says when nothing could be sent.
   */
  flush(o?: FlushOptions): Promise<FlushResult>;
  /**
   * A read of the SDK's state for support: version, endpoint, consent, queue, last send, last error,
   * remote config, and which lazy modules are loaded. No network, no storage write, no event payloads.
   */
  diagnostics(): InstanceDiagnostics;
  reset(): void;
  /** Resolves once the remote config has loaded (or after 3 s). */
  ready(): Promise<void>;
  consent(): Record<Purpose, ConsentStatus>;
  /** The answer per purpose; the same as `consent()`, under the name every client has (`BivrothaClient`). */
  consentState(): Record<Purpose, ConsentStatus>;
  /**
   * Grants exactly these purposes and denies the rest (`[]` withdraws everything). Works when the
   * instance has no `consent` option (the built-in manual gate); with a CMP gate it logs a warning
   * and does nothing, because the CMP owns the choice.
   */
  setConsent(purposes: readonly Purpose[]): void;
  config(): RemoteConfig;
  /** This SDK against the remote config's `sdkVersions` guidance (see `Client.sdkStatus`). */
  sdkStatus(): SdkStatus;
  /** Profile features matching glob patterns; {} without personalization consent. */
  features(patterns: string[], opts?: { timeoutMs?: number }): Promise<FeatureMap & ReadMeta>;
  /** Like `features`, but each entry is `{ value, label? }`: `intent` and `lifecycle` carry the org's label. */
  featuresLabelled(
    patterns: string[],
    opts?: { timeoutMs?: number },
  ): Promise<LabelledFeatureMap & ReadMeta>;
  /** Watched profile features (profilePatterns). */
  profile(): Promise<FeatureMap>;
  /** Ranks your candidate items for this visitor; [] without personalization consent. */
  recommend(o: RecommendOpts): Promise<RecItems>;
  /** Up to ten rails in one call (POST /v1/recommend/batch): one entry per rail, in order; counts as one lookup. */
  recommendBatch(o: RecommendBatchOpts): Promise<RecBatch>;
  /**
   * Pages through one ranked list (RC-50): sends `o` with `paging: true`, then each page's
   * `nextCursor`, and yields every page until the last. `limit` (1 to 100) is the page size, so a
   * list reaches up to 1000 items. `for await (const page of bv.recommendPages({ slot: "grid" }))`.
   */
  recommendPages(
    o: Omit<RecommendOpts, "paging" | "cursor">,
  ): AsyncGenerator<RecItems, void, undefined>;
  /** What visitors like this one went on to do (POST /v1/lookalike); works for a first visit. */
  lookalike(context?: LookalikeContext, o?: LookalikeOpts): Promise<LookalikeResponse>;
  /** Similarity to a seed: `{ status: "ok", score, percentile }`, or a status without numbers. Seeds with an exclude group (RC-102) also answer `similarity` and `excludeSimilarity`; the score is their difference. */
  lookalikeScore(
    seed: string,
    o?: {
      subject?: LookalikeOpts["subject"];
      context?: LookalikeContext | null;
      /** Also answer `explain` (the closest dimensions) and `explainValues`. */
      explain?: boolean;
    },
  ): Promise<LookalikeScoreResponse>;
  /** The visitor's profile document; null without personalization consent. */
  profileDocument(o?: ProfileDocumentOptions): Promise<Profile | null>;
  /** The questions worth asking the visitor next, by what the answer adds (PF-119); null without personalization consent. */
  nextQuestions(o?: NextQuestionsOptions): Promise<NextQuestions | null>;
  /** The visitor's wearers: named sub-profiles with their own sizes (PF-20). */
  wearers: {
    list(): Promise<Wearer[]>;
    /** Creates or replaces one wearer; the others are not touched. */
    set(id: string, wearer: WearerInput): Promise<unknown>;
    remove(id: string): Promise<unknown>;
  };
  /** The visitor's saved searches: standing queries that alert them to new and back-in-stock items (MK-43). */
  searches: {
    list(): Promise<SavedSearch[]>;
    /** Saves a search (creates or replaces `id`); the others are not touched. */
    save(id: string, search: SavedSearchInput): Promise<unknown>;
    /** Removes a saved search and the alerts it had not yet sent. */
    remove(id: string): Promise<unknown>;
  };
  /** The visitor's stated preferences (get, set with null to clear a key, clear all). */
  preferences: {
    /** `{group}` reads one group's values (a store, a brand), not the visitor's own. */
    get(o?: PreferenceOptions): Promise<PreferencesDocument | null>;
    /** `{group, consent}`: stores channel switches for one group and records the opt-in. */
    set(
      values: Record<string, unknown>,
      o?: PreferenceOptions,
    ): Promise<PreferencesDocument | null>;
    /** What was removed, per source. */
    clear(o?: PreferenceOptions): Promise<PreferencesCleared | null>;
    /** The topics the org offers, with each channel's default and whether it is required. */
    topics(): Promise<TopicList>;
    /** Switches one topic on or off for one channel (null: back to the default). */
    setTopic(
      topic: string,
      channel: TopicChannel,
      on: boolean | null,
    ): Promise<PreferencesDocument | null>;
    /** No journey message reaches the visitor before `until`. */
    pause(until: Date | string): Promise<PreferencesDocument | null>;
    /** Ends a pause. */
    resume(): Promise<PreferencesDocument | null>;
    /** Sets whether email, SMS or push may message this visitor; messaging destinations obey it. */
    setSubscription(
      channel: SubscriptionChannel,
      state: SubscriptionState,
      reason?: string,
    ): Promise<{ channel: string; state: string } | null>;
    /** Adds interests (topic or item ids) to `not_interested`; recommendations exclude them. */
    notInterested(ids: string | string[]): Promise<PreferencesDocument | null>;
    /** Adds brands to `hidden_brands`; recommendations never show items of these brands. */
    hideBrand(brands: string | string[]): Promise<PreferencesDocument | null>;
    /** Adds owners (sellers, authors) to `hidden_owners`; recommendations never show their items. */
    hideOwner(owners: string | string[]): Promise<PreferenceWrite | null>;
    /** Follows owners, brands or categories (`followed_owners`, `followed_brands`, `followed_categories`). */
    follow(kind: FollowKind, ids: string | string[]): Promise<PreferenceWrite | null>;
    /** Stops following. */
    unfollow(kind: FollowKind, ids: string | string[]): Promise<PreferenceWrite | null>;
    /** Adds entries (a value, or `{value, weight, expiresAt, note}`) to a list preference. */
    add(
      key: string,
      entries: PreferenceEntry | PreferenceEntry[],
      o?: { ttlDays?: number },
    ): Promise<PreferenceWrite | null>;
    /** Removes values from a list preference. */
    remove(key: string, values: string | string[]): Promise<PreferenceWrite | null>;
    /** Hides items: they are never recommended to this visitor again (until `ttlDays`, default 90). */
    hide(ids: string | string[], o?: { ttlDays?: number }): Promise<PreferenceWrite | null>;
    /** A page of the visitor's hide list. */
    hiddenItems(o?: { cursor?: string; limit?: number }): Promise<HiddenItemsPage | null>;
  };
  /** What the visitor does with recommendations besides clicking them. */
  recommendations: {
    /**
     * "Not interested" (RC-68): sends `recommendation_dismissed`. The item (scope `item`, default) or
     * its brand (scope `brand`) goes to the visitor's `not_interested` / `hidden_brands` list and is not
     * recommended again; it needs no consent. Remove the card yourself, or use `<bv-recommended dismissible>`.
     */
    dismiss(p: RecommendationDismissedProps): void;
  };
  /**
   * Feedback on generated suggestions (MK-93): a draft, a price or a reply your product wrote for
   * the visitor. Send `shown` when it is displayed and one of `accepted`, `edited` or `rejected`
   * for what they did; `converted` when it led to an outcome. Every call carries the same
   * `suggestionId`. Send what changed (`fields`, `editDistance`), never the text. Personalisation >
   * Suggestions reports acceptance, edit and reject rates per feature, model and variant.
   *
   * @since unreleased
   */
  suggestions: {
    shown(p: SuggestionProps): void;
    accepted(p: SuggestionProps): void;
    edited(p: SuggestionEditedProps): void;
    rejected(p: SuggestionRejectedProps): void;
    converted(p: SuggestionConvertedProps): void;
  };
  /** In-app messages journeys sent to this visitor (the in_app channel): list unread, mark read. */
  messages: {
    list(o?: { limit?: number }): Promise<InAppMessage[]>;
    markRead(ids: string[]): Promise<number>;
    /** Unread messages, for a badge. */
    count(): Promise<number>;
    /** Records shown (stays unread), clicked or dismissed (both read it); counted once per message. */
    track(ids: string[], outcome: MessageOutcome): Promise<number>;
  };
  /**
   * Sticky variant for a flag; the fallback unless personalization is granted. Emits `$exposure`
   * once. With `Register["flags"]` the key and the variant are checked.
   */
  flag<K extends FlagKey>(
    key: K,
    o?: FlagOptions & { fallback?: FlagVariant<K> },
  ): Promise<FlagVariant<K>>;
  /**
   * Typed flag value (boolean, number, string or JSON config); `fallback` without consent. With
   * `Register["flags"]` the key is checked and the value type comes from the flag.
   */
  flagValue<K extends DeclaredFlagKey>(
    key: K,
    fallback: FlagValue<K>,
    o?: FlagOptions,
  ): Promise<FlagValue<K>>;
  flagValue<T>(key: UndeclaredFlagKey, fallback: T, o?: FlagOptions): Promise<T>;
  /**
   * Records the exposure of a flag now, for a variant read earlier with `{ exposure: false }`.
   * Resolves true when a `$exposure` event was sent.
   */
  exposed(key: string, o?: FlagOptions): Promise<boolean>;
  /**
   * `flag` without waiting (DX-25): from the rule set already in memory (`bootstrap.flags`, the
   * copy kept from the last visit, or an earlier read), else from the variants the server decided,
   * else `fallback` (default "control"), which is also what it returns without the personalization
   * purpose. Starts the load when nothing is held; read again after `flagsReady()` or `on("flags")`.
   */
  flagSync<K extends FlagKey>(
    key: K,
    o?: FlagOptions & { fallback?: FlagVariant<K> },
  ): FlagVariant<K>;
  /** `flagValue` without waiting: `fallback` until a rule set is held. */
  flagValueSync<K extends DeclaredFlagKey>(
    key: K,
    fallback: FlagValue<K>,
    o?: FlagOptions,
  ): FlagValue<K>;
  flagValueSync<T>(key: UndeclaredFlagKey, fallback: T, o?: FlagOptions): T;
  /** True once a rule set is held in memory, so `flagSync` answers from it. */
  flagsReady(): boolean;
  /** `features` without waiting: what `bootstrap.features` and earlier answers hold for the patterns. */
  featuresSync(patterns: string[]): FeatureMap;
  /** Every flag's variant (no exposure events). */
  flags(): Promise<Record<string, string>>;
  /** Registers (and, unless the remote config excludes it, starts) a plugin. */
  use(plugin: Plugin): void;
  /**
   * Subscribes to live changes: "flags" (all variants), "profile" (watched features), "consent".
   * Flags and profile are re-read when consent changes and every `pollMs`. Returns the unsubscriber.
   */
  on<K extends keyof InstanceEvents>(event: K, fn: (v: InstanceEvents[K]) => void): () => void;
  /** Fills `[data-bv-slot]` elements now (e.g. after a client-side render). */
  fillSlots(root?: ParentNode): Promise<void>;
  /** The reads a `groupToken` allows, for the group `groupId` names; absent without a token. */
  readonly groupReads?: GroupClient;
  destroy(): void;
}

/**
 * `Diagnostics` of the client plus what only the full instance knows.
 * @since unreleased
 */
export interface InstanceDiagnostics extends Diagnostics {
  /** Which lazy modules have loaded. */
  modules: { features: boolean; flags: boolean; slots: boolean; overlay: boolean };
  /** Names of the plugins in use. */
  plugins: string[];
  /** The live flag stream (SSE) is open. */
  stream: boolean;
  /** The polling interval in ms; 0 = off. */
  pollMs: number;
}

export interface InstanceEvents {
  flags: Record<string, string>;
  profile: FeatureMap;
  consent: Record<Purpose, ConsentStatus>;
}

/**
 * Creates an independent instance (its own property, queue and storage namespace). Use it for two
 * properties on one page (`name` must differ). Events are typed from `Register` (one generated
 * file for the app) or, for this instance only, from `createInstance<MyEvents>(…)`.
 * On the server (no `window`) every method is a no-op and promises resolve to empty values.
 */
export function createInstance<E extends EventMap = RegisteredEvents>(
  opts: FullOptions,
): Instance<E> {
  const { autocapture: ac, proxy, consent, plugins = [], groupToken, ...rest } = opts;
  if (groupToken && !opts.groupId)
    throw new TypeError("groupToken needs groupId, the group it is bound to");
  // `disabled`: the client is inert and so is everything built on it (no plugins, autocapture, polling,
  // overlay or slots); every read answers its fallback
  const browser = typeof window !== "undefined" && !opts.disabled;
  const endpoint = proxy ? proxyEndpoint(proxy) : opts.endpoint;
  // no `consent` option: the page answers through `setConsent` (fail closed until it does)
  const manual: ManualGate | undefined = consent ? undefined : manualGate();
  const c: Client = createClient({
    ...rest,
    ...(consent ? { consent } : manual ? { consent: manual } : {}),
    ...(endpoint ? { endpoint } : {}),
  });
  const schemas = opts.validate === "warn" ? opts.schemas : undefined;
  const track = (n: string, a?: Attrs, o?: TrackOptions) => {
    const schema = schemas?.[n];
    // development check only: warns, never blocks or changes the event
    if (schema) void import("./core/validate").then((m) => m.warnInvalid(schema, n, a, c.log));
    c.track(n, a, o);
  };

  let featuresLoaded = false;
  const lazyFeatures = () =>
    loadFeatures().then((m) => {
      featuresLoaded = true;
      return m.createFeatures({ ...c.featuresCtx(), failed });
    });
  const lazyPrefs = () =>
    import("./features/preferences-ext").then((m) =>
      m.createPreferencesExt({ ...c.featuresCtx(), failed }),
    );
  const lazySearches = () =>
    import("./features/searches-ext").then((m) =>
      m.createSearchesExt({ ...c.featuresCtx(), failed }),
    );
  const lazyWearers = () =>
    import("./features/wearers-ext").then((m) =>
      m.createWearersExt({ ...c.featuresCtx(), failed }),
    );
  const boot = opts.bootstrap?.flags;
  const bootDoc =
    boot && (Array.isArray(boot) || Array.isArray((boot as FlagsDocument).flags))
      ? (boot as Flag[] | FlagsDocument)
      : undefined;
  const bootVariants = bootDoc
    ? Array.isArray(bootDoc)
      ? undefined
      : bootDoc.variants
    : (boot as Record<string, string> | undefined);
  type FlagsApi = ReturnType<typeof import("./flags/index").createFlags>;
  let flagsMod: Promise<FlagsApi> | undefined;
  /** The flags module once it has loaded (the sync reads use it). */
  let flagsNow: FlagsApi | undefined;
  const lazyFlags = () =>
    (flagsMod ??= loadFlags().then((m) => {
      const f = m.createFlags({
        ...c.featuresCtx(),
        failed,
        track,
        predictedTraits: opts.predictedTraits || opts.subjectContext,
        flagsMaxAgeMs: () => c.config().flagsMaxAgeMs ?? opts.flagsMaxAgeMs,
        warn: (m: string) => c.log.warn(m),
        onRefreshed: () => {
          if (wantFlags()) void checkFlags(false).catch((e) => c.reportError("flags", e));
        },
        ...(bootDoc ? { initial: bootDoc } : {}),
        ...(bootVariants ? { variants: bootVariants } : {}),
        cache: c.flagCache,
      } as FlagsCtx);
      flagsNow = f;
      return f;
    }));
  const personalized = () => c.featuresCtx().gate.status("personalization") === "granted";
  const flagSync = (key: string, o?: FlagOptions & { fallback?: string }): string => {
    const fallback = o?.fallback ?? "control";
    if (!browser) return fallback;
    if (flagsNow) return flagsNow.variantSync(key, o);
    // the module is still loading: serve what the server decided, for a consenting visitor
    // the module reads once it is here, which starts the document load
    void lazyFlags()
      .then((f) => f.variantSync(key, o))
      .catch((e) => c.reportError("flags", e));
    return (personalized() ? bootVariants?.[key] : undefined) ?? fallback;
  };
  // ---- bootstrapped features: answer reads until the network has ----
  let bootFeatures: FeatureMap | undefined = opts.bootstrap?.features;
  let bootSeen = false;
  const wanted = (patterns: string[]): FeatureMap =>
    !bootFeatures || !personalized()
      ? {}
      : Object.fromEntries(
          Object.entries(bootFeatures).filter(([k]) => patterns.some((p) => matchKey(p, k))),
        );
  // a held document makes the first synchronous read answer: the module must not wait for a call
  if (browser && (bootDoc || c.flagCache.get()))
    void lazyFlags().catch((e) => c.reportError("flags", e));
  const featuresLabelled = (p: string[], o?: { timeoutMs?: number }) =>
    lazyFeatures().then((f) => f.featuresLabelled(p, o));
  const features = (p: string[], o?: { timeoutMs?: number }) => {
    const net = lazyFeatures().then((f) => f.features(p, o));
    if (!bootFeatures || !personalized()) return net;
    // the server's answer now; the network's answer replaces it for every later read
    void net.then(
      (r) => {
        bootFeatures = { ...bootFeatures, ...r };
        bootSeen = true;
      },
      () => {},
    );
    return bootSeen ? net : Promise.resolve(wanted(p));
  };
  const profile = () => features(opts.profilePatterns ?? ["*"]);
  const flags = () => lazyFlags().then((f) => f.all(opts.segments));

  // ---- plugins (WEB-4) ----
  const runner = pluginRunner({
    track,
    trait: (t) => c.trait(t),
    getAnonymousId: () => c.getAnonymousId(),
    log: c.log,
  });

  // ---- autocapture (WEB-5): code rules, remote rules merged over them ----
  let stopAc: Stop | undefined;
  let acRules = "";
  const startAutocapture = (remote: RemoteConfig) => {
    const local = ac === true ? {} : ac || undefined;
    const rules = local || remote.autocapture ? { ...local, ...remote.autocapture } : undefined;
    const key = JSON.stringify(rules ?? null);
    if (key === acRules) return; // unchanged: restarting would emit a second page_view
    acRules = key;
    stopAc?.();
    stopAc = undefined;
    if (browser && rules) stopAc = autocapture(track, rules);
  };

  // ---- slots (WEB-17) ----
  let slotsP: Promise<(root?: ParentNode) => Promise<void>> | undefined;
  let slotStop: (() => void) | undefined;
  const fillSlots = async (root?: ParentNode) => {
    if (!browser) return;
    slotsP ??= loadSlots().then((m) => {
      const so = typeof opts.slots === "object" ? opts.slots : {};
      const doc = m.slots(
        {
          recommend: (o: RecommendOpts) => lazyFeatures().then((f) => f.recommend(o)),
          track,
          config: () => c.config().slots,
          messages: {
            list: (o?: { limit?: number }) => lazyFeatures().then((f) => f.messages.list(o)),
            markRead: (ids: string[]) => lazyFeatures().then((f) => f.messages.markRead(ids)),
            count: () => lazyFeatures().then((f) => f.messages.count()),
            track: (ids: string[], outcome: MessageOutcome) =>
              lazyFeatures().then((f) => f.messages.track(ids, outcome)),
          },
        },
        so,
      );
      slotStop = doc.stop;
      return doc.run;
    });
    await (await slotsP)(root);
  };

  // ---- live flags and profile (WEB-16) ----
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let pollMsNow = 0;
  let lastFlags = "";
  let lastProfile = "";
  const subs: { [K in keyof InstanceEvents]: Set<(v: InstanceEvents[K]) => void> } = {
    flags: new Set(),
    profile: new Set(),
    consent: new Set(),
  };
  const emit = <K extends keyof InstanceEvents>(k: K, v: InstanceEvents[K]) => {
    for (const f of subs[k]) {
      try {
        f(v);
      } catch (e) {
        c.reportError("hook", e);
      }
    }
  };
  const wantFlags = () => !!opts.onFlagsChange || subs.flags.size > 0;
  async function checkFlags(refetch: boolean) {
    const f = await lazyFlags();
    if (refetch) await f.refresh();
    const now = await f.all(opts.segments);
    const s = JSON.stringify(now);
    if (s !== lastFlags) {
      lastFlags = s;
      opts.onFlagsChange?.(now);
      emit("flags", now);
    }
  }
  async function poll(initial = false) {
    if (!browser) return;
    try {
      // The flag document is configuration: it is read without consent, so the kill switch of a
      // `necessary` flag reaches every visitor. A live stream already holds the latest document.
      if (wantFlags()) await checkFlags(!initial && !closeStream);
      // The profile is personal data: only with the personalization purpose.
      if (c.consent().personalization !== "granted") return;
      if (opts.onProfileChange || subs.profile.size) {
        const p = await profile();
        const s = JSON.stringify(p);
        if (s !== lastProfile) {
          lastProfile = s;
          opts.onProfileChange?.(p);
          emit("profile", p);
        }
      }
    } catch (e) {
      c.reportError("flags", e);
    }
  }
  // ---- flag stream (SSE) ----
  let closeStream: (() => void) | undefined;
  let streamGen = 0;
  const syncStream = () => {
    const on = browser && (c.config().flagsStream ?? opts.stream ?? false) && wantFlags();
    if (!on) {
      streamGen++;
      closeStream?.();
      closeStream = undefined;
      return;
    }
    if (closeStream) return;
    const gen = ++streamGen;
    void lazyFlags().then((f) => {
      if (gen !== streamGen || closeStream) return; // turned off (or opened) meanwhile
      closeStream = f.stream(() => void checkFlags(false).catch((e) => c.reportError("flags", e)));
    });
  };
  const startPolling = (remote: RemoteConfig) => {
    if (pollTimer !== undefined) clearInterval(pollTimer);
    pollTimer = undefined;
    pollMsNow = 0;
    const ms = remote.pollMs ?? opts.pollMs ?? 0;
    if (browser && ms > 0) {
      pollMsNow = Math.max(10_000, ms);
      pollTimer = setInterval(() => void poll(), pollMsNow);
    }
  };

  const applyRemote = (remote: RemoteConfig) => {
    runner.setRemote(remote.plugins);
    startAutocapture(remote);
    startPolling(remote);
    syncStream();
    if (opts.slots || remote.slots) void fillSlots();
  };

  let closeOverlay: (() => void) | undefined;
  let offOverlayCfg: (() => void) | undefined;
  let destroyedFlag = false;
  // A tab coming back to the foreground revalidates an old flag document (AJ-Q9).
  const onVisible = () => {
    if (document.visibilityState === "visible") void flagsMod?.then((f) => f.touch());
  };
  if (browser) document.addEventListener("visibilitychange", onVisible);
  const offCfg = c.onConfig(applyRemote);
  const offConsent = c.featuresCtx().gate.subscribe(() => {
    emit("consent", c.consent());
    syncStream();
    void poll(true);
  });
  if (browser) {
    for (const p of plugins) runner.use(p);
    applyRemote(c.config());
    void c.ready().then(() => poll(true));
    const mountPanel = () =>
      loadOverlay().then((m) => {
        closeOverlay = m.mountOverlay({
          onSent: c.onSent,
          consent: c.consent,
          config: c.config,
          getAnonymousId: c.getAnonymousId,
          flags,
          profile,
          test: opts.test === true,
          diagnostics,
          traceUrl:
            typeof opts.debugOverlay === "object" && opts.debugOverlay.traceLinks
              ? () => c.config()?.debuggerUrl
              : undefined,
        });
      });
    // One decision per page: the URL value alone never opens it (DX-27).
    let overlayDecided = opts.debugOverlay === false;
    const decideOverlay = async () => {
      if (overlayDecided) return;
      const raw = overlayRequested();
      const mode = opts.debugOverlay;
      let open = false;
      if (mode !== "signed") {
        try {
          open = localStorage.getItem("bv_debug") === "1";
        } catch {
          // storage blocked: the other enablers still work
        }
        if (
          raw === "1" &&
          (mode === true || typeof mode === "object" || c.config().debugOverlay === true)
        )
          open = true;
      }
      if (!open && raw && raw !== "1") {
        overlayDecided = true; // one check of the token, whatever the answer
        open = await signedLinkOk(raw);
      } else if (open) overlayDecided = true;
      if (open && !destroyedFlag) await mountPanel();
    };
    const signedLinkOk = async (token: string) => {
      const ctx = c.featuresCtx();
      try {
        const res = await ctx.http(
          "debug-token",
          `${ctx.endpoint}/v1/debug-token?k=${encodeURIComponent(ctx.propertyKey)}&t=${encodeURIComponent(token)}`,
        );
        return res.ok && ((await res.json()) as { ok?: unknown }).ok === true;
      } catch {
        return false;
      }
    };
    void decideOverlay();
    // the remote config (debugOverlay: true) arrives after consent: ask again when it does
    offOverlayCfg = c.onConfig(() => void decideOverlay());
  }

  const diagnostics = (): InstanceDiagnostics => ({
    ...c.diagnostics(),
    modules: {
      features: featuresLoaded,
      flags: flagsNow !== undefined,
      slots: slotsP !== undefined,
      overlay: closeOverlay !== undefined,
    },
    plugins: plugins.map((p) => p.name),
    stream: closeStream !== undefined,
    pollMs: pollMsNow,
  });

  return {
    track: track as unknown as TrackFn<E>,
    identify: c.identify,
    alias: c.alias,
    group: c.group,
    setRole: c.setRole,
    setGroupContext: c.setGroupContext,
    trait: c.trait,
    getAnonymousId: c.getAnonymousId,
    setAnonymousId: c.setAnonymousId,
    flush: c.flush,
    diagnostics,
    reset() {
      c.reset();
      void flagsMod?.then((f) => f.reset()); // the subject changed: new document, new exposures
      lastFlags = "";
      lastProfile = "";
    },
    ready: c.ready,
    consent: c.consent,
    consentState: c.consent,
    setConsent: (purposes) => {
      if (manual) manual.set(purposes);
      else
        c.log.warn(
          "setConsent has no effect: this instance uses a consent gate (CMP), which owns the choice",
        );
    },
    config: c.config,
    sdkStatus: c.sdkStatus,
    features: (p, o) => (browser ? features(p, o) : Promise.resolve({})),
    featuresLabelled: (p, o) => (browser ? featuresLabelled(p, o) : Promise.resolve({})),
    profile: () => (browser ? profile() : Promise.resolve({})),
    recommend: (o) =>
      browser ? lazyFeatures().then((f) => f.recommend(o)) : Promise.resolve(noRecs()),
    recommendBatch: (o) =>
      browser
        ? lazyFeatures().then((f) => f.recommendBatch(o))
        : Promise.resolve({ personalized: false, results: o.requests.map(() => noRecs()) }),
    recommendPages: (o) =>
      pagesOf(
        (x) =>
          browser
            ? lazyFeatures().then((f) => f.recommend(x as RecommendOpts))
            : Promise.resolve(noRecs()),
        o,
      ),
    lookalike: (x, o) =>
      browser
        ? lazyFeatures().then((f) => f.lookalike(x, o))
        : Promise.resolve<LookalikeResponse>({ status: "insufficient_support" }),
    lookalikeScore: (seed, o) =>
      browser
        ? lazyFeatures().then((f) => f.lookalikeScore(seed, o))
        : Promise.resolve<LookalikeScoreResponse>({ status: "insufficient_support" }),
    flag: ((key: string, o?: FlagOptions & { fallback?: string }) =>
      browser
        ? lazyFlags().then((f) => f.variant(key, o))
        : Promise.resolve(o?.fallback ?? "control")) as Instance<E>["flag"],
    flagValue: ((key: string, fallback: unknown, o?: FlagOptions) =>
      browser
        ? lazyFlags().then((f) => f.value(key, fallback, o))
        : Promise.resolve(fallback)) as Instance<E>["flagValue"],
    exposed: (key, o) =>
      browser ? lazyFlags().then((f) => f.exposed(key, o)) : Promise.resolve(false),
    profileDocument: (o) =>
      browser ? lazyFeatures().then((f) => f.profile(o)) : Promise.resolve(null),
    nextQuestions: (o) =>
      browser ? lazyFeatures().then((f) => f.nextQuestions(o)) : Promise.resolve(null),
    wearers: {
      list: () => (browser ? lazyWearers().then((w) => w.list()) : Promise.resolve([])),
      set: (id, wearer) => lazyWearers().then((w) => w.set(id, wearer)),
      remove: (id) => lazyWearers().then((w) => w.remove(id)),
    },
    searches: {
      list: () => (browser ? lazySearches().then((x) => x.list()) : Promise.resolve([])),
      save: (id, search) => lazySearches().then((x) => x.save(id, search)),
      remove: (id) => lazySearches().then((x) => x.remove(id)),
    },
    recommendations: {
      dismiss: (p) => {
        const { recId, itemId, ...rest } = p;
        track("recommendation_dismissed", { recId, itemId, ...rest });
      },
    },
    suggestions: {
      shown: (p) => track("suggestion_shown", suggestionAttrs(p) as Attrs),
      accepted: (p) => track("suggestion_accepted", suggestionAttrs(p) as Attrs),
      edited: (p) => track("suggestion_edited", suggestionAttrs(p) as Attrs),
      rejected: (p) => track("suggestion_rejected", suggestionAttrs(p) as Attrs),
      converted: (p) => track("suggestion_converted", suggestionAttrs(p) as Attrs),
    },
    preferences: {
      get: (o) => (browser ? lazyPrefs().then((p) => p.get(o)) : Promise.resolve(null)),
      set: (values, o) =>
        browser ? lazyPrefs().then((p) => p.set(values, o)) : Promise.resolve(null),
      clear: (o) => (browser ? lazyPrefs().then((p) => p.clear(o)) : Promise.resolve(null)),
      topics: () =>
        browser
          ? lazyPrefs().then((p) => p.topics())
          : Promise.resolve<TopicList>({ topics: [], channels: [] }),
      setTopic: (topic, channel, on) =>
        browser ? lazyPrefs().then((p) => p.setTopic(topic, channel, on)) : Promise.resolve(null),
      pause: (until) => (browser ? lazyPrefs().then((p) => p.pause(until)) : Promise.resolve(null)),
      resume: () => (browser ? lazyPrefs().then((p) => p.resume()) : Promise.resolve(null)),
      setSubscription: (channel, state, reason) =>
        browser
          ? lazyPrefs().then((p) => p.setSubscription(channel, state, reason))
          : Promise.resolve(null),
      notInterested: (ids) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.notInterested(ids))
          : Promise.resolve(null),
      hideBrand: (brands) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.hideBrand(brands))
          : Promise.resolve(null),
      hideOwner: (owners) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.hideOwner(owners))
          : Promise.resolve(null),
      follow: (kind, ids) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.follow(kind, ids))
          : Promise.resolve(null),
      unfollow: (kind, ids) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.unfollow(kind, ids))
          : Promise.resolve(null),
      add: (key, entries, o) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.add(key, entries, o))
          : Promise.resolve(null),
      remove: (key, values) =>
        browser
          ? lazyFeatures().then((f) => f.preferences.remove(key, values))
          : Promise.resolve(null),
      hide: (ids, o) =>
        browser ? lazyFeatures().then((f) => f.preferences.hide(ids, o)) : Promise.resolve(null),
      hiddenItems: (o) =>
        browser ? lazyFeatures().then((f) => f.preferences.hiddenItems(o)) : Promise.resolve(null),
    },
    messages: {
      list: (o) => (browser ? lazyFeatures().then((f) => f.messages.list(o)) : Promise.resolve([])),
      markRead: (ids) =>
        browser ? lazyFeatures().then((f) => f.messages.markRead(ids)) : Promise.resolve(0),
      count: () => (browser ? lazyFeatures().then((f) => f.messages.count()) : Promise.resolve(0)),
      track: (ids, outcome) =>
        browser ? lazyFeatures().then((f) => f.messages.track(ids, outcome)) : Promise.resolve(0),
    },
    flagSync: flagSync as Instance<E>["flagSync"],
    flagValueSync: ((key: string, fallback: unknown, o?: FlagOptions) => {
      if (!browser) return fallback;
      if (flagsNow) return flagsNow.valueSync(key, fallback, o);
      void lazyFlags().catch((e) => c.reportError("flags", e));
      return fallback;
    }) as Instance<E>["flagValueSync"],
    flagsReady: () => !!flagsNow?.hasDoc(),
    featuresSync: (p) => (browser ? wanted(p) : {}),
    flags: () => (browser ? flags() : Promise.resolve({})),
    use: (p) => browser && runner.use(p),
    on(event, fn) {
      subs[event].add(fn);
      if (event === "flags") syncStream();
      if (event !== "consent") void poll(true);
      return () => {
        subs[event].delete(fn);
        if (event === "flags") syncStream();
      };
    },
    fillSlots,
    ...(opts.groupToken
      ? {
          groupReads: groupClient({
            token: opts.groupToken,
            group: opts.groupId ?? "",
            ...(endpoint ? { host: endpoint } : {}),
            ...(opts.fetch ? { fetch: opts.fetch } : {}),
          }),
        }
      : {}),
    destroy() {
      offCfg();
      offConsent();
      if (browser) document.removeEventListener("visibilitychange", onVisible);
      stopAc?.();
      slotStop?.();
      destroyedFlag = true;
      offOverlayCfg?.();
      closeOverlay?.();
      if (pollTimer !== undefined) clearInterval(pollTimer);
      streamGen++;
      closeStream?.();
      closeStream = undefined;
      runner.destroy();
      c.destroy();
    },
  };
}

// ---- default instance: `init()` then the bare functions ----
let main: Instance | undefined;
const need = (): Instance => {
  if (!main) throw new Error("bivrotha: call init() first");
  return main;
};

/**
 * Starts the default instance (replacing any previous one) and returns it, typed by the event map
 * of `Register` (or by `init<MyEvents>({…})`): `bv.track("signup", { plan: "pro" })` checks names
 * and fields.
 */
export function init<E extends EventMap = RegisteredEvents>(opts: FullOptions): Instance<E> {
  main?.destroy();
  main = createInstance(opts);
  return main as unknown as Instance<E>;
}
/**
 * The default instance, for code that wants an object (framework bindings). Pass your event map
 * for a typed handle elsewhere in the app: `instance<MyEvents>().track(…)`.
 */
export const instance = <E extends EventMap = RegisteredEvents>(): Instance<E> =>
  need() as unknown as Instance<E>;
/** The default instance's remote config (e.g. `rightsPortal` for the preference centre). */
export const config = (): RemoteConfig => need().config();
/** Typed by `Register["events"]` when the app declares it; any name and attributes otherwise. */
export const track: TrackFn<RegisteredEvents> = (
  name: string,
  attrs?: Attrs,
  options?: TrackOptions,
) => need().track(name, attrs, options);
export const identify = (
  ids: { accountId: string },
  traits?: RegisteredTraits,
  options?: IdentifyOptions,
) => need().identify(ids, traits, options);
export const alias = (previousId: string) => need().alias(previousId);
/**
 * Records that money went back for an order (EV-105): a `refund` event naming the order. The edge
 * stores it as negative revenue, so the revenue report, experiments and lifetime value are net of
 * it. With no `amount`, everything the purchase has left is refunded. Throws a TypeError on a bad
 * order id, kind or amount. For a once-only refund send it from a server SDK with a deterministic
 * event id, or use the management API with a `refundId`.
 */
export const refund = (r: RefundInput, options?: TrackOptions) =>
  need().track("refund", refundAttrs(r), options);
/**
 * Records a touch of a declared touch type (MK-53): a `touch` event naming the type and the id of a
 * partner, a code or a creator link. Attribution credits it like a marketing touch for the type's
 * lookback. Throws a TypeError on a bad type or an id over 256 characters.
 * @since unreleased
 */
export const touch = (type: string, id: string, input?: TouchInput, options?: TrackOptions) =>
  need().track("touch", touchAttrs(type, id, input), options);
export const group = (groupId: string, traits?: Attrs, options?: SendOptions) =>
  need().group(groupId, traits, options);
/** Sets (no argument: clears) the role sent as `context.role` on later events. */
export const setRole = (role?: string) => need().setRole(role);
/** Sets (no argument: clears) the groups every later event is about: `groupId` and `groups` (one per kind). */
export const setGroupContext = (ctx?: GroupContext) => need().setGroupContext(ctx);
export const trait = (t: RegisteredTraits) => need().trait(t);
export const getAnonymousId = () => need().getAnonymousId();
export const setAnonymousId = (id: string) => need().setAnonymousId(id);
export const flush = (o?: FlushOptions) => need().flush(o);
/**
 * A read of the SDK's state: queue, last send, last error, consent, config, loaded modules. On `window.bv` as `bv.diagnostics()`.
 * @since unreleased
 */
export const diagnostics = () => need().diagnostics();
export const reset = () => need().reset();
export const ready = () => need().ready();
export const features = (
  patterns: string[],
  opts?: { timeoutMs?: number },
): Promise<FeatureMap & ReadMeta> => need().features(patterns, opts);
export const featuresLabelled = (
  patterns: string[],
  opts?: { timeoutMs?: number },
): Promise<LabelledFeatureMap & ReadMeta> => need().featuresLabelled(patterns, opts);
/** What a build without a browser answers: no items, still shaped like the response. */
const noRecs = (): RecItems => withResponse<RecItem[], RecResponse>([]) as RecItems;

export const recommend = (o: RecommendOpts): Promise<RecItems> => need().recommend(o);
export const recommendBatch = (o: RecommendBatchOpts): Promise<RecBatch> =>
  need().recommendBatch(o);
export const recommendPages = (
  o: Omit<RecommendOpts, "paging" | "cursor">,
): AsyncGenerator<RecItems, void, undefined> => need().recommendPages(o);
export const lookalike = (context?: LookalikeContext, o?: LookalikeOpts) =>
  need().lookalike(context, o);
export const lookalikeScore = (seed: string, o?: Parameters<Instance["lookalikeScore"]>[1]) =>
  need().lookalikeScore(seed, o);
/** Sticky variant for a flag; the default unless personalization is granted. Emits `$exposure` once. */
export const flag: Instance["flag"] = (key, o) => need().flag(key, o);
/** Typed flag value (boolean, number, string or JSON config); `fallback` without consent. */
export const flagValue = ((key: string, fallback: unknown, o?: FlagOptions) =>
  need().flagValue(key, fallback, o)) as Instance["flagValue"];
/** Records the exposure of a flag now (after reading it with `{ exposure: false }`). */
export const exposed = (key: string, o?: FlagOptions) => need().exposed(key, o);
/** The current visitor's profile document; null without personalization consent. */
export const profile = (o?: ProfileDocumentOptions) => need().profileDocument(o);
/** The questions worth asking the current visitor next, ranked by what the answer adds (PF-119). */
export const nextQuestions = (o?: NextQuestionsOptions) => need().nextQuestions(o);
/** The visitor's wearers: named sub-profiles with their own sizes (PF-20). */
export const wearers = {
  list: () => need().wearers.list(),
  set: (id: string, wearer: WearerInput) => need().wearers.set(id, wearer),
  remove: (id: string) => need().wearers.remove(id),
};
/** The visitor's saved searches: standing queries that alert them to new and back-in-stock items (MK-43). */
export const searches = {
  list: () => need().searches.list(),
  save: (id: string, search: SavedSearchInput) => need().searches.save(id, search),
  remove: (id: string) => need().searches.remove(id),
};
/** The visitor's stated preferences (get, set with null to clear a key, clear all). */
export const preferences = {
  get: (o?: PreferenceOptions) => need().preferences.get(o),
  set: (values: Record<string, unknown>, o?: PreferenceOptions) =>
    need().preferences.set(values, o),
  clear: (o?: PreferenceOptions) => need().preferences.clear(o),
  topics: () => need().preferences.topics(),
  setTopic: (topic: string, channel: TopicChannel, on: boolean | null) =>
    need().preferences.setTopic(topic, channel, on),
  pause: (until: Date | string) => need().preferences.pause(until),
  resume: () => need().preferences.resume(),
  setSubscription: (channel: SubscriptionChannel, state: SubscriptionState, reason?: string) =>
    need().preferences.setSubscription(channel, state, reason),
  notInterested: (ids: string | string[]) => need().preferences.notInterested(ids),
  hideBrand: (brands: string | string[]) => need().preferences.hideBrand(brands),
  hideOwner: (owners: string | string[]) => need().preferences.hideOwner(owners),
  follow: (kind: FollowKind, ids: string | string[]) => need().preferences.follow(kind, ids),
  unfollow: (kind: FollowKind, ids: string | string[]) => need().preferences.unfollow(kind, ids),
  add: (key: string, entries: PreferenceEntry | PreferenceEntry[], o?: { ttlDays?: number }) =>
    need().preferences.add(key, entries, o),
  remove: (key: string, values: string | string[]) => need().preferences.remove(key, values),
  hide: (ids: string | string[], o?: { ttlDays?: number }) => need().preferences.hide(ids, o),
  hiddenItems: (o?: { cursor?: string; limit?: number }) => need().preferences.hiddenItems(o),
};
/** Hides items for this visitor: recommendations never show them (shorthand for `preferences.hide`). */
export const hide = (ids: string | string[], o?: { ttlDays?: number }) =>
  need().preferences.hide(ids, o);
/** Adds interests to `not_interested` (shorthand for `preferences.notInterested`). */
export const notInterested = (ids: string | string[]) => need().preferences.notInterested(ids);
/** Adds brands to `hidden_brands` (shorthand for `preferences.hideBrand`). */
export const hideBrand = (brands: string | string[]) => need().preferences.hideBrand(brands);
/** Adds owners to `hidden_owners` (shorthand for `preferences.hideOwner`). */
export const hideOwner = (owners: string | string[]) => need().preferences.hideOwner(owners);
/** Follows owners, brands or categories (shorthand for `preferences.follow`). */
export const follow = (kind: FollowKind, ids: string | string[]) =>
  need().preferences.follow(kind, ids);
/** Stops following (shorthand for `preferences.unfollow`). */
export const unfollow = (kind: FollowKind, ids: string | string[]) =>
  need().preferences.unfollow(kind, ids);
/** "Not interested" on a recommended item (RC-68): shorthand for `recommendations.dismiss`. */
export const recommendations = {
  dismiss: (p: RecommendationDismissedProps) => need().recommendations.dismiss(p),
};
/**
 * Feedback on generated suggestions (MK-93): shorthand for `suggestions`.
 *
 * @since unreleased
 */
export const suggestions = {
  shown: (p: SuggestionProps) => need().suggestions.shown(p),
  accepted: (p: SuggestionProps) => need().suggestions.accepted(p),
  edited: (p: SuggestionEditedProps) => need().suggestions.edited(p),
  rejected: (p: SuggestionRejectedProps) => need().suggestions.rejected(p),
  converted: (p: SuggestionConvertedProps) => need().suggestions.converted(p),
};
/** In-app messages journeys sent to this visitor: list unread, mark read once shown. */
export const messages = {
  list: (o?: { limit?: number }) => need().messages.list(o),
  markRead: (ids: string[]) => need().messages.markRead(ids),
  count: () => need().messages.count(),
  track: (ids: string[], outcome: MessageOutcome) => need().messages.track(ids, outcome),
};
/** `flag` without waiting: the held rule set or the bootstrapped variant, else `fallback`. */
export const flagSync: Instance["flagSync"] = (key, o) => need().flagSync(key, o);
/** `flagValue` without waiting: `fallback` until a rule set is held. */
export const flagValueSync = ((key: string, fallback: unknown, o?: FlagOptions) =>
  need().flagValueSync(key, fallback, o)) as Instance["flagValueSync"];
/** True once a rule set is held in memory. */
export const flagsReady = () => need().flagsReady();
/** `features` without waiting: bootstrapped and earlier answers. */
export const featuresSync = (patterns: string[]): FeatureMap => need().featuresSync(patterns);
export const use = (p: Plugin) => need().use(p);
export const fillSlots = (root?: ParentNode) => need().fillSlots(root);
