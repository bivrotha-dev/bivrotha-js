import { autocapture, type Stop } from "./autocapture/index";
import { type Client, createClient } from "./core/client";
import { failed } from "./core/errors";
import { type RecResponse, withResponse } from "./core/recs";
import type { ProfileDocumentOptions } from "./core/profile-options";
import type {
  Attrs,
  AutocaptureRules,
  ConsentStatus,
  DeclaredFlagKey,
  EventMap,
  FlagKey,
  FlagValue,
  FlagVariant,
  InitOptions,
  Purpose,
  RegisteredEvents,
  RemoteConfig,
  SendOptions,
  TrackFn,
  TrackOptions,
  UndeclaredFlagKey,
} from "./core/types";
import { overlayRequested } from "./debug/index";
import type {
  FeatureMap,
  InAppMessage,
  LookalikeContext,
  LookalikeOpts,
  HiddenItemsPage,
  PreferenceEntry,
  PreferenceWarning,
  PreferenceWrite,
  TruncatedWarning,
  RecItem,
  RecItems,
  RecommendationClickedProps,
  RecommendationShownProps,
  RecommendOpts,
  RemovedItem,
} from "./features/index";
import type { PreferenceOptions, TopicChannel, TopicList } from "./features/preferences-ext";
import type { FlagOptions, FlagsCtx } from "./flags/index";
import {
  features as loadFeatures,
  flags as loadFlags,
  overlay as loadOverlay,
  slots as loadSlots,
} from "./lazy";
import { type Plugin, pluginRunner } from "./plugins/index";
import { proxyEndpoint } from "./proxy/index";
import type { SlotOptions } from "./slots/index";

export { type AutocaptureOptions, autocapture, capturable } from "./autocapture/index";
export {
  type CmpApi,
  cmpGate,
  consentModeGate,
  gpcActive,
  gppGate,
  registerConsentAlias,
  setGpcPolicy,
  tcfGate,
} from "./consent/index";
export type { AspectDomain, AspectKey, AspectTraits } from "./core/aspects";
export type {
  InterestOptions,
  ProfileDocumentOptions,
  ProfileSection,
} from "./core/profile-options";
export { createClient, noopClient, SDK_VERSION } from "./core/client";
export { BivrothaError } from "./core/errors";
export { type Money, money } from "./core/money";
export { canonicalPurpose, PURPOSES } from "./core/purpose";
export { globMatch } from "./core/rules";
export type * from "./core/types";
export { uuidv7 } from "./core/uuid";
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
export { proxyEndpoint } from "./proxy/index";
export type {
  FeatureMap,
  InAppMessage,
  LookalikeContext,
  LookalikeOpts,
  HiddenItemsPage,
  PreferenceEntry,
  PreferenceWarning,
  PreferenceWrite,
  TruncatedWarning,
  RecItem,
  RecItems,
  RecommendationClickedProps,
  RecommendationShownProps,
  RecommendOpts,
  RemovedItem,
  SlotOptions,
};

export interface FullOptions extends Omit<InitOptions, "endpoint"> {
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
  /** Profile feature patterns watched by `onProfileChange` / `profile()`. Default ["*"]. */
  profilePatterns?: string[];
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
  /** Show the debug overlay when the URL has `?bv_debug=1`. Default true. */
  debugOverlay?: boolean;
}

/**
 * `E` defaults to the event map the app declared in `Register`, so one generated file types every
 * instance; without it any name and attributes are accepted.
 */
export interface Instance<E extends EventMap = RegisteredEvents> {
  track: TrackFn<E>;
  identify(ids: { accountId: string }, traits?: Attrs, options?: SendOptions): void;
  alias(previousId: string): void;
  group(groupId: string, traits?: Attrs, options?: SendOptions): void;
  trait(traits: Attrs): void;
  getAnonymousId(): string;
  setAnonymousId(id: string): void;
  flush(): Promise<void>;
  reset(): void;
  /** Resolves once the remote config has loaded (or after 3 s). */
  ready(): Promise<void>;
  consent(): Record<Purpose, ConsentStatus>;
  config(): RemoteConfig;
  /** Profile features matching glob patterns; {} without personalization consent. */
  features(patterns: string[]): Promise<FeatureMap>;
  /** Watched profile features (profilePatterns). */
  profile(): Promise<FeatureMap>;
  /** Ranks your candidate items for this visitor; [] without personalization consent. */
  recommend(o: RecommendOpts): Promise<RecItems>;
  /** What visitors like this one went on to do (POST /v1/lookalike); works for a first visit. */
  lookalike(context?: LookalikeContext, o?: LookalikeOpts): Promise<Record<string, unknown>>;
  /** Similarity to a seed: `{ score, percentile }`. */
  lookalikeScore(
    seed: string,
    o?: { subject?: LookalikeOpts["subject"]; context?: LookalikeContext | null },
  ): Promise<Record<string, unknown>>;
  /** The visitor's profile document; null without personalization consent. */
  profileDocument(o?: ProfileDocumentOptions): Promise<unknown>;
  /** The visitor's stated preferences (get, set with null to clear a key, clear all). */
  preferences: {
    /** `{group}` reads one group's values (a store, a brand), not the visitor's own. */
    get(o?: PreferenceOptions): Promise<unknown>;
    /** `{group, consent}`: stores channel switches for one group and records the opt-in. */
    set(values: Record<string, unknown>, o?: PreferenceOptions): Promise<PreferenceWrite | null>;
    clear(o?: PreferenceOptions): Promise<unknown>;
    /** The topics the org offers, with each channel's default and whether it is required. */
    topics(): Promise<TopicList>;
    /** Switches one topic on or off for one channel (null: back to the default). */
    setTopic(topic: string, channel: TopicChannel, on: boolean | null): Promise<unknown>;
    /** No journey message reaches the visitor before `until`. */
    pause(until: Date | string): Promise<unknown>;
    /** Ends a pause. */
    resume(): Promise<unknown>;
    /** Adds interests (topic or item ids) to `not_interested`; recommendations exclude them. */
    notInterested(ids: string | string[]): Promise<PreferenceWrite | null>;
    /** Adds brands to `hidden_brands`; recommendations never show items of these brands. */
    hideBrand(brands: string | string[]): Promise<PreferenceWrite | null>;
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
  /** In-app messages journeys sent to this visitor (the in_app channel): list unread, mark read. */
  messages: {
    list(o?: { limit?: number }): Promise<InAppMessage[]>;
    markRead(ids: string[]): Promise<number>;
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
  destroy(): void;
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
  const { autocapture: ac, proxy, consent, plugins = [], ...rest } = opts;
  const browser = typeof window !== "undefined";
  const endpoint = proxy ? proxyEndpoint(proxy) : opts.endpoint;
  const c: Client = createClient({
    ...rest,
    ...(consent ? { consent } : {}),
    ...(endpoint ? { endpoint } : {}),
  });
  const schemas = opts.validate === "warn" ? opts.schemas : undefined;
  const track = (n: string, a?: Attrs, o?: TrackOptions) => {
    const schema = schemas?.[n];
    // development check only: warns, never blocks or changes the event
    if (schema) void import("./core/validate").then((m) => m.warnInvalid(schema, n, a, c.log));
    c.track(n, a, o);
  };

  const lazyFeatures = () =>
    loadFeatures().then((m) => m.createFeatures({ ...c.featuresCtx(), failed }));
  const lazyPrefs = () =>
    import("./features/preferences-ext").then((m) =>
      m.createPreferencesExt({ ...c.featuresCtx(), failed }),
    );
  let flagsMod: Promise<ReturnType<typeof import("./flags/index").createFlags>> | undefined;
  const lazyFlags = () =>
    (flagsMod ??= loadFlags().then((m) =>
      m.createFlags({
        ...c.featuresCtx(),
        track,
        predictedTraits: opts.predictedTraits || opts.subjectContext,
      } as FlagsCtx),
    ));
  const features = (p: string[]) => lazyFeatures().then((f) => f.features(p));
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
    const on =
      browser &&
      (c.config().flagsStream ?? opts.stream ?? false) &&
      wantFlags();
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
    const ms = remote.pollMs ?? opts.pollMs ?? 0;
    if (browser && ms > 0) pollTimer = setInterval(() => void poll(), Math.max(10_000, ms));
  };

  const applyRemote = (remote: RemoteConfig) => {
    runner.setRemote(remote.plugins);
    startAutocapture(remote);
    startPolling(remote);
    syncStream();
    if (opts.slots || remote.slots) void fillSlots();
  };

  let closeOverlay: (() => void) | undefined;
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
    if (opts.debugOverlay !== false && overlayRequested()) {
      void loadOverlay().then((m) => {
        closeOverlay = m.mountOverlay({
          onSent: c.onSent,
          consent: c.consent,
          config: c.config,
          getAnonymousId: c.getAnonymousId,
          flags,
          profile,
          test: opts.test === true,
        });
      });
    }
  }

  return {
    track: track as unknown as TrackFn<E>,
    identify: c.identify,
    alias: c.alias,
    group: c.group,
    trait: c.trait,
    getAnonymousId: c.getAnonymousId,
    setAnonymousId: c.setAnonymousId,
    flush: c.flush,
    reset() {
      c.reset();
      void flagsMod?.then((f) => f.reset()); // the subject changed: new document, new exposures
      lastFlags = "";
      lastProfile = "";
    },
    ready: c.ready,
    consent: c.consent,
    config: c.config,
    features: (p) => (browser ? features(p) : Promise.resolve({})),
    profile: () => (browser ? profile() : Promise.resolve({})),
    recommend: (o) =>
      browser ? lazyFeatures().then((f) => f.recommend(o)) : Promise.resolve(noRecs()),
    lookalike: (x, o) =>
      browser
        ? lazyFeatures().then((f) => f.lookalike(x, o))
        : Promise.resolve({ status: "insufficient_support" }),
    lookalikeScore: (seed, o) =>
      browser
        ? lazyFeatures().then((f) => f.lookalikeScore(seed, o))
        : Promise.resolve({ score: 0, percentile: 0 }),
    flag: ((key: string, o?: FlagOptions & { fallback?: string }) =>
      browser
        ? lazyFlags().then((f) => f.variant(key, o))
        : Promise.resolve(o?.fallback ?? "control")) as Instance<E>["flag"],
    flagValue: ((key: string, fallback: unknown, o?: FlagOptions) =>
      browser
        ? lazyFlags().then((f) => f.value(key, fallback, o))
        : Promise.resolve(fallback)) as Instance<E>["flagValue"],
    profileDocument: (o) =>
      browser ? lazyFeatures().then((f) => f.profile(o)) : Promise.resolve(null),
    preferences: {
      get: (o) => lazyPrefs().then((p) => p.get(o)),
      set: (values, o) => lazyPrefs().then((p) => p.set(values, o)),
      clear: (o) => lazyPrefs().then((p) => p.clear(o)),
      topics: () => lazyPrefs().then((p) => p.topics()),
      setTopic: (topic, channel, on) => lazyPrefs().then((p) => p.setTopic(topic, channel, on)),
      pause: (until) => lazyPrefs().then((p) => p.pause(until)),
      resume: () => lazyPrefs().then((p) => p.resume()),
      notInterested: (ids) => lazyFeatures().then((f) => f.preferences.notInterested(ids)),
      hideBrand: (brands) => lazyFeatures().then((f) => f.preferences.hideBrand(brands)),
      add: (key, entries, o) => lazyFeatures().then((f) => f.preferences.add(key, entries, o)),
      remove: (key, values) => lazyFeatures().then((f) => f.preferences.remove(key, values)),
      hide: (ids, o) => lazyFeatures().then((f) => f.preferences.hide(ids, o)),
      hiddenItems: (o) => lazyFeatures().then((f) => f.preferences.hiddenItems(o)),
    },
    messages: {
      list: (o) => (browser ? lazyFeatures().then((f) => f.messages.list(o)) : Promise.resolve([])),
      markRead: (ids) =>
        browser ? lazyFeatures().then((f) => f.messages.markRead(ids)) : Promise.resolve(0),
    },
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
    destroy() {
      offCfg();
      offConsent();
      stopAc?.();
      slotStop?.();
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
export const identify = (ids: { accountId: string }, traits?: Attrs, options?: SendOptions) =>
  need().identify(ids, traits, options);
export const alias = (previousId: string) => need().alias(previousId);
export const group = (groupId: string, traits?: Attrs, options?: SendOptions) =>
  need().group(groupId, traits, options);
export const trait = (t: Attrs) => need().trait(t);
export const getAnonymousId = () => need().getAnonymousId();
export const setAnonymousId = (id: string) => need().setAnonymousId(id);
export const flush = () => need().flush();
export const reset = () => need().reset();
export const ready = () => need().ready();
export const features = (patterns: string[]): Promise<FeatureMap> => need().features(patterns);
/** What a build without a browser answers: no items, still shaped like the response. */
const noRecs = (): RecItems => withResponse<RecItem[], RecResponse>([]) as RecItems;

export const recommend = (o: RecommendOpts): Promise<RecItems> => need().recommend(o);
export const lookalike = (context?: LookalikeContext, o?: LookalikeOpts) =>
  need().lookalike(context, o);
export const lookalikeScore = (seed: string, o?: Parameters<Instance["lookalikeScore"]>[1]) =>
  need().lookalikeScore(seed, o);
/** Sticky variant for a flag; the default unless personalization is granted. Emits `$exposure` once. */
export const flag: Instance["flag"] = (key, o) => need().flag(key, o);
/** Typed flag value (boolean, number, string or JSON config); `fallback` without consent. */
export const flagValue = ((key: string, fallback: unknown, o?: FlagOptions) =>
  need().flagValue(key, fallback, o)) as Instance["flagValue"];
/** The current visitor's profile document; null without personalization consent. */
export const profile = (o?: ProfileDocumentOptions) => need().profileDocument(o);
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
  notInterested: (ids: string | string[]) => need().preferences.notInterested(ids),
  hideBrand: (brands: string | string[]) => need().preferences.hideBrand(brands),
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
/** In-app messages journeys sent to this visitor: list unread, mark read once shown. */
export const messages = {
  list: (o?: { limit?: number }) => need().messages.list(o),
  markRead: (ids: string[]) => need().messages.markRead(ids),
};
export const use = (p: Plugin) => need().use(p);
export const fillSlots = (root?: ParentNode) => need().fillSlots(root);
