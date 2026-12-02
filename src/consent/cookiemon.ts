import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";

export interface CookieMonApi {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

/** Global Privacy Control: an opt-out signal that forces every purpose to denied. */
export const gpcActive = (): boolean =>
  (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl ===
  true;

/** CookieMon adapter: reads state, subscribes to live changes, unknown until the CMP answers (fail closed). */
export function cookiemonGate(cm?: CookieMonApi): ConsentGate {
  const api = () => cm ?? (globalThis as { CookieMon?: CookieMonApi }).CookieMon;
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
