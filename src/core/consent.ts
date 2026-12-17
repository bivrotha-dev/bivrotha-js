import { gpcActive } from "../consent/cookiemon";
import type { ConsentGate, ConsentStatus, Purpose } from "./types";

interface CookieMonLike {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

/** Fail closed: unknown until the CMP answers. GPC forces denied (subject to the respectGpc policy). */
export function resolveGate(c: "cookiemon" | ConsentGate | undefined): ConsentGate {
  const inner: ConsentGate =
    c && typeof c === "object"
      ? c
      : {
          status(p: Purpose): ConsentStatus {
            const cm =
              c === "cookiemon"
                ? (globalThis as { CookieMon?: CookieMonLike }).CookieMon
                : undefined;
            const v = cm?.has?.(p);
            return v === true ? "granted" : v === false ? "denied" : "unknown";
          },
          subscribe(fn) {
            const cm = (globalThis as { CookieMon?: CookieMonLike }).CookieMon;
            const off = cm?.onChange?.(fn);
            return typeof off === "function" ? off : () => {};
          },
        };
  return {
    status: (p) => (gpcActive() ? "denied" : inner.status(p)),
    subscribe: (fn) => inner.subscribe(fn),
  };
}
