import { cmpGate, gpcActive } from "../consent/gate";
import { consentGlobals } from "../consent/legacy";
import type { ConsentGate } from "./types";

/**
 * A gate object is used as is (wrapped so GPC wins); a string names the window global of a CMP that
 * exposes has()/onChange(). Omitted = unknown (fail closed).
 */
export function resolveGate(
  c: string | ConsentGate | undefined,
  categoryMap?: Record<string, string[]>,
): ConsentGate {
  if (!c) return { status: () => (gpcActive() ? "denied" : "unknown"), subscribe: () => () => {} };
  if (typeof c === "string") return cmpGate(consentGlobals(c), categoryMap ? { categoryMap } : {});
  return {
    status: (p) => (gpcActive() ? "denied" : c.status(p)),
    subscribe: (fn) => c.subscribe(fn),
  };
}
