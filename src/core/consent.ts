import { cmpGate, signalDenies } from "../consent/gate";
import { consentGlobals } from "../consent/legacy";
import type { ConsentGate, ConsentOption } from "./types";

/**
 * A gate object is used as is (wrapped so a GPC or DNT signal wins for the purposes it removes); a string names the window global of a CMP that
 * exposes has()/onChange(); `{ global, categoryMap }` is the string form with the page's CMP
 * categories mapped to purposes. The second argument is the older `consentCategoryMap` init option.
 * Omitted = unknown (fail closed).
 */
export function resolveGate(
  c: ConsentOption | undefined,
  categoryMap?: Record<string, string[]>,
): ConsentGate {
  if (!c)
    return { status: (p) => (signalDenies(p) ? "denied" : "unknown"), subscribe: () => () => {} };
  if (typeof c === "string") return cmpGate(consentGlobals(c), categoryMap ? { categoryMap } : {});
  if ("global" in c) {
    const map = c.categoryMap ?? categoryMap;
    return cmpGate(consentGlobals(c.global), map ? { categoryMap: map } : {});
  }
  return {
    status: (p) => (signalDenies(p) ? "denied" : c.status(p)),
    subscribe: (fn) => c.subscribe(fn),
  };
}
