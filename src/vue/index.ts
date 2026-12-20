// Vue 3 bindings that take Vue as an argument, so the SDK has no Vue dependency:
//   import * as vue from "vue";
//   import { createBivrothaVue } from "@bivrotha/sdk/vue";
//   export const bv = createBivrothaVue(vue);
//   app.use(bv.plugin, { propertyKey: "bvp_…", consent: cmpGate("MyCmp") });
//   const variant = bv.useFlag("checkout");          // Ref<string>

import type { FlagOptions } from "../flags/index";
import {
  createInstance,
  type FeatureMap,
  type FlagKey,
  type FullOptions,
  type InAppMessage,
  type Instance,
  type LookalikeContext,
  type LookalikeOpts,
  type LookalikeResponse,
  type LookalikeScoreResponse,
  type RecItem,
  type RecommendOpts,
} from "../full";
import {
  consentStore,
  flagResultStore,
  flagStore,
  flagValueStore,
  lookalikeScoreStore,
  lookalikeStore,
  messagesStore,
  preferencesStore,
  profileResultStore,
  profileStore,
  type Readable,
  type Result,
  recommendationsResultStore,
  recommendationsStore,
} from "../svelte/index";

/** The slice of the `vue` module used here. */
export interface VueLike {
  ref<T>(v: T): { value: T };
  inject<T>(key: string | symbol): T | undefined;
  onScopeDispose(fn: () => void): void;
}
interface AppLike {
  provide(key: string | symbol, v: unknown): unknown;
  config: { globalProperties: Record<string, unknown> };
  onUnmount?(fn: () => void): void;
}

/** The slice of a vue-router route location used by `trackRouter`. */
export interface RouteLike {
  path: string;
  matched?: unknown[];
}

export const BIVROTHA_KEY = "bivrotha";

const dataOf = <T>(s: Readable<Result<T>>): Readable<T> => ({
  subscribe: (run) => s.subscribe((r) => run(r.data)),
});

export function createBivrothaVue(vue: VueLike) {
  const use = (): Instance => {
    const i = vue.inject<Instance>(BIVROTHA_KEY);
    if (!i) throw new Error("bivrotha: app.use(bv.plugin, options) first");
    return i;
  };
  const toRef = <T>(store: Readable<T>, initial: T) => {
    const r = vue.ref(initial);
    vue.onScopeDispose(store.subscribe((v) => (r.value = v)));
    return r;
  };
  /** A ref of `{ data, status, error }` over a result store, plus the store's own methods. */
  const toResult = <T, S extends Readable<Result<T>>>(store: S, initial: T) => {
    const r = vue.ref<Result<T>>({ data: initial, status: "idle" });
    vue.onScopeDispose(store.subscribe((v) => (r.value = v)));
    return Object.assign(r, store) as unknown as { value: Result<T> } & Omit<S, "subscribe">;
  };
  return {
    plugin: {
      install(app: AppLike, opts: FullOptions) {
        const i = createInstance(opts);
        app.provide(BIVROTHA_KEY, i);
        app.config.globalProperties.$bv = i;
        app.onUnmount?.(() => i.destroy());
      },
    },
    useBivrotha: use,
    useFlag: (key: FlagKey, fallback = "control") =>
      toRef(flagStore(use(), key, fallback), fallback),
    useProfile: (patterns?: string[]) => toRef(profileStore(use(), patterns), {}),
    /** Flag variant as `Ref<{ data, status, error }>`. */
    useFlagResult: (key: FlagKey, fallback = "control") =>
      toResult(flagResultStore(use(), key, fallback), fallback),
    /** Typed flag value (boolean, number, string or JSON); `fallback` until known and without consent. */
    useFlagValue: <T>(key: string, fallback: T, o?: FlagOptions) =>
      toRef(dataOf(flagValueStore<T>(use(), key, fallback, o)), fallback),
    /** The same as `{ data, status, error }`; `data` is `fallback` until `status` is `ready`. */
    useFlagValueResult: <T>(key: string, fallback: T, o?: FlagOptions) =>
      toResult(flagValueStore<T>(use(), key, fallback, o), fallback),
    useProfileResult: (patterns?: string[]) =>
      toResult(profileResultStore(use(), patterns), {} as FeatureMap),
    useRecommendationsResult: (o: RecommendOpts) =>
      toResult(recommendationsResultStore(use(), o), [] as RecItem[]),
    /** In-app messages as `Ref<{ data, status, error }>`; `.markRead(ids)` and `.refresh()`. */
    useMessages: (o?: { limit?: number }) =>
      toResult(messagesStore(use(), o), [] as InAppMessage[]),
    /** Stated preferences as `Ref<{ data, status, error }>`; `.set`, `.clear`, `.notInterested`, `.hideBrand`. */
    usePreferences: () =>
      toResult<Record<string, unknown> | null, ReturnType<typeof preferencesStore>>(
        preferencesStore(use()),
        null,
      ),
    useRecommendations: (o: RecommendOpts) => toRef(recommendationsStore(use(), o), []),
    useLookalike: (context?: LookalikeContext, o?: LookalikeOpts) =>
      toRef<LookalikeResponse | null>(lookalikeStore(use(), context, o), null),
    useLookalikeScore: (seed: string, o?: Parameters<Instance["lookalikeScore"]>[1]) =>
      toRef<LookalikeScoreResponse | null>(lookalikeScoreStore(use(), seed, o), null),
    /**
     * vue-router route tracking: `page_view` after each navigation that changes the path. Call it
     * once after `app.use(router)` with `autocapture.pageView` off. Returns the unsubscriber.
     */
    trackRouter: (
      i: Pick<Instance, "track">,
      router: { afterEach(fn: (to: RouteLike, from: RouteLike) => void): () => void },
    ) =>
      router.afterEach((to, from) => {
        // the first navigation comes from START_LOCATION (no matched records), also for "/"
        if (from.matched?.length && to.path === from.path) return;
        i.track("page_view", { path: to.path, title: document.title });
      }),
    useConsent: () => {
      const i = use();
      return toRef(consentStore(i), i.consent());
    },
  };
}
