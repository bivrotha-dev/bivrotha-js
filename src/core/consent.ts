import type { ConsentGate, ConsentStatus, Purpose } from "./types";

type CM = { CookieMunch?: CookieMonLike; CookieMon?: CookieMonLike };
const cmGlobal = () => (globalThis as CM).CookieMunch ?? (globalThis as CM).CookieMon;

interface CookieMonLike {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): void;
}

/** Fail closed: unknown until the CMP answers. GPC forces denied. */
export function resolveGate(
  c: "cookiemunch" | "cookiemon" | ConsentGate | undefined,
): ConsentGate {
  const gpc = () =>
    (globalThis.navigator as { globalPrivacyControl?: boolean })?.globalPrivacyControl === true;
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
            cmGlobal()?.onChange?.(fn);
            return () => {};
          },
        };
  return {
    status: (p) => (gpc() ? "denied" : inner.status(p)),
    subscribe: (fn) => inner.subscribe(fn),
  };
}
