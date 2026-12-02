import type { ConsentGate, ConsentStatus, Purpose } from "./types";

interface CookieMonLike {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): void;
}

/** Fail closed: unknown until the CMP answers. GPC forces denied. */
export function resolveGate(c: "cookiemon" | ConsentGate | undefined): ConsentGate {
  const gpc = () =>
    (globalThis.navigator as { globalPrivacyControl?: boolean })?.globalPrivacyControl === true;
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
            cm?.onChange?.(fn);
            return () => {};
          },
        };
  return {
    status: (p) => (gpc() ? "denied" : inner.status(p)),
    subscribe: (fn) => inner.subscribe(fn),
  };
}
