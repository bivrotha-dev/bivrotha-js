import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";

/** Any CMP that exposes per-purpose answers and a change listener (the generic gate's contract). */
export interface CmpApi {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

let honour: () => boolean = () => true;

/**
 * Page-wide GPC policy (init option `respectGpc`): true, false, or a predicate for per-region rules.
 * Shared by every gate on the page because the signal is page-wide too.
 */
export function setGpcPolicy(p: boolean | (() => boolean)): void {
  honour = typeof p === "function" ? p : () => p;
}

/** Global Privacy Control: an opt-out signal that forces every purpose to denied (unless the policy says not to honour it). */
export const gpcActive = (): boolean =>
  (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl ===
    true && honour();

/**
 * Generic gate over a `CmpApi`: pass the object, or the names of window globals to read (first one
 * present wins, looked up on every call so a CMP that loads later is picked up). Unknown until the CMP
 * answers (fail closed); GPC forces denied.
 */
export function cmpGate(api: CmpApi | string | string[]): ConsentGate {
  const names = typeof api === "string" ? [api] : Array.isArray(api) ? api : [];
  const g = globalThis as unknown as Record<string, CmpApi | undefined>;
  const cur = (): CmpApi | undefined =>
    names.length ? names.map((n) => g[n]).find((x) => x) : (api as CmpApi);
  return {
    status(p: Purpose): ConsentStatus {
      if (gpcActive()) return "denied";
      const v = cur()?.has?.(p);
      return v === true ? "granted" : v === false ? "denied" : "unknown";
    },
    subscribe(fn) {
      const off = cur()?.onChange?.(fn);
      return typeof off === "function" ? off : () => {};
    },
  };
}
