// Svelte actions and a store for the three things apps write by hand. Import from `@bivrotha/sdk/svelte/actions`.
//   <section use:trackView={{ i: bv, event: "pricing_seen" }}>
//   <button use:trackClick={{ i: bv, event: "cta", props: { where: "hero" } }}>
//   {#if $adsAllowed} ... {/if}   with   const adsAllowed = consentGranted(bv, "advertising")

import type { ConsentStatus, Purpose } from "../core/types";
import { onView } from "../helpers/view";
import { type Readable, readable } from "./index";

type Track = { track(name: string, attrs?: Record<string, unknown>): unknown };
export interface TrackParams {
  i: Track;
  event: string;
  props?: Record<string, unknown>;
  /** trackView only: the share of the element that must be on screen (default 0.5). */
  threshold?: number;
}

/** `i.track(event, props)` once when the element is on screen. */
export function trackView(node: Element, p: TrackParams) {
  let stop = () => {};
  const arm = (q: TrackParams) => {
    stop();
    stop = onView(node, () => void q.i.track(q.event, q.props ?? {}), {
      threshold: q.threshold ?? 0.5,
    });
  };
  arm(p);
  return { update: arm, destroy: () => stop() };
}

/** `i.track(event, props)` when the element or anything in it is clicked. */
export function trackClick(node: Element, p: TrackParams) {
  let q = p;
  const h = () => void q.i.track(q.event, q.props ?? {});
  node.addEventListener("click", h, { capture: true });
  return {
    update: (n: TrackParams) => (q = n),
    destroy: () => node.removeEventListener("click", h, { capture: true }),
  };
}

/** `true` while `purpose` is granted (fail closed), following every consent change. */
export const consentGranted = (
  i: {
    consent(): Partial<Record<Purpose, ConsentStatus>>;
    on(e: "consent", f: (s: Partial<Record<Purpose, ConsentStatus>>) => void): () => void;
  },
  purpose: Purpose,
): Readable<boolean> =>
  readable(i.consent()[purpose] === "granted", (set) =>
    i.on("consent", (s) => set(s[purpose] === "granted")),
  );
