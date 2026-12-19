import { targetCovers } from "../core/purpose";
import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";

/** Any CMP that exposes per-purpose answers and a change listener (the generic gate's contract). */
export interface CmpApi {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

/**
 * A page's own CMP categories mapped to what they stand for: `{ statistics: ["analytics"] }`. A
 * target is a purpose or a consent scope (`personalization_site` stands for personalization and
 * recommendations, as on the server). Names are matched lower-cased; the same map goes to the
 * property's `categoryMap` setting so the server agrees. The CMP's `has()` is asked about the
 * category, not the purpose.
 */
export interface CmpGateOptions {
  categoryMap?: Record<string, string[]>;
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
 * answers (fail closed); GPC forces denied. With `categoryMap`, a purpose is answered from the CMP
 * categories that map to it (all must be granted; any denied denies; otherwise unknown); a purpose no
 * category maps to is asked of the CMP by its own name.
 */
export function cmpGate(api: CmpApi | string | string[], opts: CmpGateOptions = {}): ConsentGate {
  const names = typeof api === "string" ? [api] : Array.isArray(api) ? api : [];
  const g = globalThis as unknown as Record<string, CmpApi | undefined>;
  const cur = (): CmpApi | undefined =>
    names.length ? names.map((n) => g[n]).find((x) => x) : (api as CmpApi);
  const cats = Object.entries(opts.categoryMap ?? {});
  const answer = (name: string): boolean | undefined => cur()?.has?.(name);
  const ask = (p: Purpose): boolean | undefined => {
    const via = cats
      .filter(([, ts]) => ts.some((t) => targetCovers(t, p)))
      .map(([c]) => c.toLowerCase());
    if (via.length === 0) return answer(p);
    const vs = via.map(answer);
    return vs.includes(false) ? false : vs.every((v) => v === true) ? true : undefined;
  };
  return {
    status(p: Purpose): ConsentStatus {
      if (gpcActive()) return "denied";
      const v = ask(p);
      return v === true ? "granted" : v === false ? "denied" : "unknown";
    },
    subscribe(fn) {
      const off = cur()?.onChange?.(fn);
      return typeof off === "function" ? off : () => {};
    },
  };
}
