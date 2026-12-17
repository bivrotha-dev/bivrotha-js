import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";

export interface CookieMonApi {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

/** Global Privacy Control: an opt-out signal that forces every purpose to denied. */
export const gpcActive = (): boolean =>
  (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl ===
  true;

/**
 * Cookie Munch adapter (the suite's consent tool, formerly CookieMon): reads state, subscribes to live
 * changes, unknown until the CMP answers (fail closed). Reads the `CookieMunch` global, then `CookieMon`.
 */
export function cookieMunchGate(cm?: CookieMonApi): ConsentGate {
  const api = () => {
    const g = globalThis as { CookieMunch?: CookieMonApi; CookieMon?: CookieMonApi };
    return cm ?? g.CookieMunch ?? g.CookieMon;
  };
  return {
    status(p: Purpose): ConsentStatus {
      if (gpcActive()) return "denied";
      const v = api()?.has?.(p);
      return v === true ? "granted" : v === false ? "denied" : "unknown";
    },
    subscribe(fn) {
      const off = api()?.onChange?.(fn);
      return typeof off === "function" ? off : () => {};
    },
  };
}

/** @deprecated Use cookieMunchGate; CookieMon is Cookie Munch's old name. */
export const cookiemonGate = cookieMunchGate;
