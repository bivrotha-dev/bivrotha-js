import { cmpGate, signalDenies } from "../consent/gate";
import { consentGlobals, GATE_ALIASES } from "../consent/legacy";
import type { ConsentGate, ConsentOption } from "./types";

/**
 * A gate object is used as is (wrapped so a GPC or DNT signal wins for the purposes it removes); a
 * string names the window global of a CMP that exposes has()/onChange(), unless a gate was
 * registered under that string (`"stored"`); `{ global, categoryMap }` is the string form with the
 * page's CMP categories mapped to purposes. The second argument is the older `consentCategoryMap`
 * init option.
 * Omitted = unknown (fail closed).
 */
export function resolveGate(
  c: ConsentOption | undefined,
  categoryMap?: Record<string, string[]>,
): ConsentGate {
  if (!c)
    return { status: (p) => (signalDenies(p) ? "denied" : "unknown"), subscribe: () => () => {} };
  if (typeof c === "string" && GATE_ALIASES[c]) return resolveGate(GATE_ALIASES[c]());
  if (typeof c === "string") return cmpGate(consentGlobals(c), categoryMap ? { categoryMap } : {});
  if ("global" in c) {
    const map = c.categoryMap ?? categoryMap;
    return cmpGate(consentGlobals(c.global), map ? { categoryMap: map } : {});
  }
  return {
    status: (p) => (signalDenies(p) ? "denied" : c.status(p)),
    subscribe: (fn) => c.subscribe(fn),
    // the stored-consent hooks (CS-12) pass through; a plain gate has none
    ...(c.bind ? { bind: (s) => c.bind?.(s) } : {}),
    ...(c.refresh ? { refresh: () => c.refresh?.() } : {}),
    ...(c.clear ? { clear: () => c.clear?.() } : {}),
    ...(c.unbind ? { unbind: () => c.unbind?.() } : {}),
  };
}
