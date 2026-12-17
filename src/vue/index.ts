// Vue 3 bindings that take Vue as an argument, so the SDK has no Vue dependency:
//   import * as vue from "vue";
//   import { createBivrothaVue } from "@bivrotha/sdk/vue";
//   export const bv = createBivrothaVue(vue);
//   app.use(bv.plugin, { propertyKey: "pk_…", consent: cmpGate("MyCmp") });
//   const variant = bv.useFlag("checkout");          // Ref<string>
import { createInstance, type FullOptions, type Instance, type RecommendOpts } from "../full";
import {
  consentStore,
  flagStore,
  profileStore,
  type Readable,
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

export const BIVROTHA_KEY = "bivrotha";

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
    useFlag: (key: string, fallback = "control") =>
      toRef(flagStore(use(), key, fallback), fallback),
    useProfile: (patterns?: string[]) => toRef(profileStore(use(), patterns), {}),
    useRecommendations: (o: RecommendOpts) => toRef(recommendationsStore(use(), o), []),
    useConsent: () => {
      const i = use();
      return toRef(consentStore(i), i.consent());
    },
  };
}
