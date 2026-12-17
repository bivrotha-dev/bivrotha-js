import { gpcActive } from "../consent/cookiemon";
import type { ConsentGate, ConsentStatus, Purpose } from "./types";

type CM = { CookieMunch?: CookieMonLike; CookieMon?: CookieMonLike };
const cmGlobal = () => (globalThis as CM).CookieMunch ?? (globalThis as CM).CookieMon;

interface CookieMonLike {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

/** Fail closed: unknown until the CMP answers. GPC forces denied (subject to the respectGpc policy). */
export function resolveGate(
  c: "cookiemunch" | "cookiemon" | ConsentGate | undefined,
): ConsentGate {
  const inner: ConsentGate =
    c && typeof c === "object"
      ? c
      : {
          status(p: Purpose): ConsentStatus {
            const cm = c ? cmGlobal() : undefined;
            const v = cm?.has?.(p);
            return v === true ? "granted" : v === false ? "denied" : "unknown";
          },
          subscribe(fn) {
            const off = cmGlobal()?.onChange?.(fn);
            return typeof off === "function" ? off : () => {};
          },
        };
  return {
    status: (p) => (gpcActive() ? "denied" : inner.status(p)),
    subscribe: (fn) => inner.subscribe(fn),
  };
}
