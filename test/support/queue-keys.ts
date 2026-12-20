import type { WireEvent } from "../../src/core/types";

/** Keys of the offline queue in localStorage for a namespace: the legacy shared key and every tab's `<ns>q.<tabId>`. */
export const queueKeys = (ns = "bvr_"): string[] => {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k === `${ns}q` || k?.startsWith(`${ns}q.`)) out.push(k);
  }
  return out;
};

/** Every event persisted by any tab of a namespace, in key order. */
export const queued = (ns = "bvr_"): WireEvent[] =>
  queueKeys(ns).flatMap((k) => {
    const v = JSON.parse(localStorage.getItem(k) ?? "[]");
    return (Array.isArray(v) ? v : (v.items ?? [])) as WireEvent[];
  });
