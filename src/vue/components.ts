// Vue 3: a consent gate component and two directives, built from the `vue` module you pass (no Vue dependency here).
//   import * as vue from "vue";
//   import { createBivrothaVueComponents } from "@bivrotha/sdk/vue/components";
//   const { ConsentGate, vTrackView, vTrackClick } = createBivrothaVueComponents(vue);
//   <ConsentGate purpose="advertising"><AdBanner /></ConsentGate>
//   <section v-track-view="{ event: 'pricing_seen' }">   <button v-track-click="{ event: 'cta', props: { where: 'hero' } }">

import type { Purpose } from "../core/types";
import type { Instance } from "../full";
import { onView } from "../helpers/view";
import type { VueLike } from "./index";

// the key `app.use(bv.plugin)` provides under (BIVROTHA_KEY of ./index, not imported so this file stays small)
const BIVROTHA_KEY = "bivrotha";

export interface TrackBinding {
  event: string;
  props?: Record<string, unknown>;
  threshold?: number;
}
type Binding = { value: TrackBinding; instance?: { $bv?: Instance } | null };
type Slots = { default?: () => unknown; fallback?: () => unknown };

export function createBivrothaVueComponents(vue: VueLike) {
  const views = new WeakMap<Element, () => void>();
  const clicks = new WeakMap<Element, () => void>();
  const send = (b: Binding) => b.instance?.$bv?.track(b.value.event, b.value.props ?? {});
  return {
    /** The default slot while `purpose` is granted (unknown and denied fail closed); the `fallback` slot otherwise. */
    ConsentGate: {
      props: { purpose: { type: String, required: true } },
      setup(props: { purpose: Purpose }, { slots }: { slots: Slots }) {
        const i = vue.inject<Instance>(BIVROTHA_KEY);
        if (!i) throw new Error("bivrotha: app.use(bv.plugin, options) first");
        const granted = vue.ref(i.consent()[props.purpose] === "granted");
        vue.onScopeDispose(
          i.on("consent", (s) => (granted.value = s[props.purpose] === "granted")),
        );
        return () => (granted.value ? slots.default : slots.fallback)?.();
      },
    },
    /** `v-track-view="{ event, props?, threshold? }"`: tracks once when the element is on screen. */
    vTrackView: {
      mounted(el: Element, b: Binding) {
        views.set(
          el,
          onView(el, () => void send(b), { threshold: b.value.threshold ?? 0.5 }),
        );
      },
      unmounted(el: Element) {
        views.get(el)?.();
      },
    },
    /** `v-track-click="{ event, props? }"`: tracks when the element or anything in it is clicked. */
    vTrackClick: {
      mounted(el: Element, b: Binding) {
        const h = () => void send(b);
        el.addEventListener("click", h, { capture: true });
        clicks.set(el, () => el.removeEventListener("click", h, { capture: true }));
      },
      unmounted(el: Element) {
        clicks.get(el)?.();
      },
    },
  };
}
