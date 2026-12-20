// No-op build for server rendering and non-browser runtimes (WEB-7). package.json points the
// `node`, `react-server`, `worker` and `deno` conditions of "." and "./full" here, so SSR imports
// the same API without the browser SDK: every call is inert and promises resolve to empty values
// (flags to their fallback). Pure helpers (consent adapters, money, uuidv7, plugin factories) are
// the real ones, so config built on the server is identical.
import { noopClient } from "./core/client-base";
import { type RecResponse, withResponse } from "./core/recs";
import type { RefundInput } from "./core/refund";
import type { TouchInput } from "./core/touch";
import type {
  Attrs,
  EventMap,
  RegisteredEvents,
  RegisteredTraits,
  RemoteConfig,
  TrackFn,
} from "./core/types";
// type-only: erased from the bundle, so the browser code never loads
import type {
  FeatureMap,
  FullOptions,
  Instance,
  RecBatch,
  RecItem,
  RecItems,
  RecommendBatchOpts,
  RecommendOpts,
} from "./full";
import type { FirstPartyHandoff } from "./identity/handoff";

export { capturable } from "./autocapture/index";
export {
  type CmpApi,
  cmpGate,
  consentModeGate,
  dntDenies,
  gpcActive,
  gpcDenies,
  gppGate,
  registerConsentAlias,
  setDntPolicy,
  setGpcPolicy,
  tcfGate,
} from "./consent/index";
export { type ManualGate, manualGate } from "./consent/manual";
export { noopClient, SDK_VERSION } from "./core/client-base";
export { BivrothaError, type Fix } from "./core/errors";
export { type Money, money, roundHalfEven, type Units, units } from "./core/money";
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
export { TOUCH_ID_MAX, type TouchInput, touchAttrs } from "./core/touch";
export type * from "./core/types";
export { uuidv7 } from "./core/uuid";
export { duration, type Quantity, quantity } from "./core/values";
export type { Flag, FlagOptions, FlagsDocument } from "./flags/index";
export type {
  FeatureMap,
  FullOptions,
  InAppMessage,
  Instance,
  InstanceDiagnostics,
  InstanceEvents,
  LookalikeContext,
  LookalikeOpts,
  LookalikeResponse,
  LookalikeScoreResponse,
  MessageOutcome,
  Preference,
  Preferences,
  PreferencesCleared,
  PreferencesDocument,
  Profile,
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
  SuggestionRejectReason,
} from "./full";
export {
  type AuthProvider,
  type AuthSession,
  type BindAuthOptions,
  bindAuth,
} from "./identity/auth";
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

const nop = () => {};
const none = async (): Promise<null> => null;

export const createClient = (_o?: unknown) => noopClient();
export const autocapture = (_track?: unknown, _o?: unknown) => nop;

/** Inert instance: same shape as the browser one. */
export function createInstance<E extends EventMap = RegisteredEvents>(
  _o?: FullOptions,
): Instance<E> {
  const c = noopClient();
  return {
    track: nop as TrackFn<E>,
    identify: nop,
    alias: nop,
    group: nop,
    setRole: nop,
    setGroupContext: nop,
    trait: nop,
    getAnonymousId: () => "",
    setAnonymousId: nop,
    flush: c.flush,
    diagnostics: () => ({
      ...c.diagnostics(),
      modules: { features: false, flags: false, slots: false, overlay: false },
      plugins: [],
      stream: false,
      pollMs: 0,
    }),
    reset: nop,
    ready: c.ready,
    consent: c.consent,
    consentState: c.consent,
    setConsent: nop,
    config: () => ({}),
    sdkStatus: c.sdkStatus,
    features: async () => ({}),
    featuresLabelled: async () => ({}),
    profile: async () => ({}),
    recommend: async () => withResponse<RecItem[], RecResponse>([]) as RecItems,
    recommendBatch: async (o) => ({
      personalized: false,
      results: o.requests.map(() => withResponse<RecItem[], RecResponse>([]) as RecItems),
    }),
    recommendPages: async function* () {
      yield withResponse<RecItem[], RecResponse>([]) as RecItems;
    },
    lookalike: async () => ({ status: "insufficient_support" }),
    lookalikeScore: async () => ({ status: "insufficient_support" }),
    profileDocument: none,
    nextQuestions: none,
    wearers: { list: async () => [], set: none, remove: none },
    searches: { list: async () => [], save: none, remove: none },
    preferences: {
      get: none,
      set: none,
      clear: none,
      notInterested: none,
      hideBrand: none,
      hideOwner: none,
      follow: none,
      unfollow: none,
      add: none,
      remove: none,
      hide: none,
      hiddenItems: none,
      topics: async () => ({ topics: [], channels: [] }),
      setTopic: none,
      pause: none,
      setSubscription: none,
      resume: none,
    },
    messages: {
      list: async () => [],
      markRead: async () => 0,
      count: async () => 0,
      track: async () => 0,
    },
    recommendations: { dismiss: nop },
    suggestions: { shown: nop, accepted: nop, edited: nop, rejected: nop, converted: nop },
    flag: (async (_k: string, o?: { fallback?: string }) =>
      o?.fallback ?? "control") as Instance<E>["flag"],
    flagValue: (async (_k: string, fallback: unknown) => fallback) as Instance<E>["flagValue"],
    exposed: async () => false,
    flagSync: ((_k: string, o?: { fallback?: string }) =>
      o?.fallback ?? "control") as Instance<E>["flagSync"],
    flagValueSync: ((_k: string, fallback: unknown) => fallback) as Instance<E>["flagValueSync"],
    flagsReady: () => false,
    featuresSync: () => ({}),
    flags: async () => ({}),
    use: nop,
    on: () => nop,
    fillSlots: async () => {},
    destroy: nop,
  };
}

const main = createInstance();
export const init = <E extends EventMap = RegisteredEvents>(_o?: FullOptions): Instance<E> =>
  main as unknown as Instance<E>;
export const instance = <E extends EventMap = RegisteredEvents>(): Instance<E> =>
  main as unknown as Instance<E>;
export const config = (): RemoteConfig => ({});
export const track: TrackFn<RegisteredEvents> = (_name: string, _attrs?: Attrs, _o?: unknown) => {};
export const identify = (_ids: { accountId: string }, _traits?: RegisteredTraits) => {};
export const alias = (_previousId: string) => {};
export const refund = (_r: RefundInput, _o?: unknown) => {};
export const touch = (_type: string, _id: string, _input?: TouchInput, _o?: unknown) => {};
export const group = (_groupId: string, _traits?: Attrs) => {};
export const setRole = (_role?: string) => {};
export const setGroupContext = (_ctx?: unknown) => {};
export { FIRST_PARTY_PARAM } from "./identity/handoff";
/** Inert on the server: no token is issued and none is redeemed. */
export const createFirstPartyHandoff = (_o?: unknown): FirstPartyHandoff => ({
  issue: async () => undefined,
  urlFor: async (url: string) => url,
  redeem: none,
  redeemFromUrl: none,
});
export const trait = (_t: Attrs) => {};
export const getAnonymousId = () => "";
export const setAnonymousId = (_id: string) => {};
export const flush = main.flush;
export const diagnostics = main.diagnostics;
export const reset = nop;
export const ready = main.ready;
export const features = (_patterns: string[]): Promise<FeatureMap> => main.features([]);
export const featuresLabelled = (_patterns: string[]) => main.featuresLabelled([]);
export const wearers = main.wearers;
export const searches = main.searches;
export const recommend = (o: RecommendOpts): Promise<RecItems> => main.recommend(o);
export const recommendBatch = (o: RecommendBatchOpts): Promise<RecBatch> => main.recommendBatch(o);
export const recommendPages = (
  o: Omit<RecommendOpts, "paging" | "cursor">,
): AsyncGenerator<RecItems, void, undefined> => main.recommendPages(o);
export const lookalike = (context?: unknown, o?: unknown) =>
  main.lookalike(context as never, o as never);
export const lookalikeScore = (seed: string, o?: unknown) => main.lookalikeScore(seed, o as never);
export const flag: Instance["flag"] = (key, o) => main.flag(key, o);
export const flagValue: Instance["flagValue"] = main.flagValue;
export const exposed: Instance["exposed"] = (key, o) => main.exposed(key, o);
export const flagSync: Instance["flagSync"] = (key, o) => main.flagSync(key, o);
export const flagValueSync: Instance["flagValueSync"] = main.flagValueSync;
export const flagsReady = () => main.flagsReady();
export const featuresSync = (_patterns: string[]) => ({});
export const profile = (_o?: {
  include?: string[];
  keys?: string[];
  explain?: boolean | "display";
  locale?: string;
  explainLocale?: string;
}) => none();
export const nextQuestions = (_o?: unknown) => none();
export const preferences = main.preferences;
export const notInterested = (_ids: string | string[]) => none();
export const hideBrand = (_brands: string | string[]) => none();
export const hideOwner = (_owners: string | string[]) => none();
export const follow = (_kind: string, _ids: string | string[]) => none();
export const unfollow = (_kind: string, _ids: string | string[]) => none();
export const hide = (_ids: string | string[], _o?: { ttlDays?: number }) => none();
export const messages = main.messages;
export const recommendations = main.recommendations;
export const suggestions = main.suggestions;
export const use = (_p: unknown) => {};
export const fillSlots = (_root?: unknown) => Promise.resolve();
