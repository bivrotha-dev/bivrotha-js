import type { StorageKind } from "./types";

/** Key/value store for the anonymous id and session. Every method swallows storage errors (blocked, quota). */
export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

const memory = (): Store => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};

const local = (): Store => ({
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // blocked or full: the value lives for this page only
    }
  },
  remove: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      // nothing stored
    }
  },
});

/** `raw`: commas stay readable (`analytics,personalization`), not `%2C`; decoding is the same. */
export function cookieStore(domain?: string, days = 365, raw = false): Store {
  const enc = (v: string) =>
    raw ? encodeURIComponent(v).replace(/%2C/gi, ",") : encodeURIComponent(v);
  const attrs = (maxAge: number) =>
    `; Path=/; Max-Age=${maxAge}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}${
      domain ? `; Domain=${domain}` : ""
    }`;
  return {
    get: (k) => {
      for (const c of document.cookie.split("; ")) {
        const i = c.indexOf("=");
        if (c.slice(0, i) === k) return decodeURIComponent(c.slice(i + 1));
      }
      return null;
    },
    set: (k, v) => {
      document.cookie = `${k}=${enc(v)}${attrs(Math.round(days * 86400))}`;
    },
    remove: (k) => {
      // Expires beside Max-Age=0: some DOMs (happy-dom) keep an empty cookie for Max-Age=0 alone
      document.cookie = `${k}=${attrs(0)}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    },
  };
}

/** Identity store for the chosen kind. Only written once analytics consent is granted (enforced by the client). */
export function makeStore(kind: StorageKind, domain?: string, days?: number): Store {
  if (kind === "cookie") return cookieStore(domain, days);
  if (kind === "localStorage") return local();
  return memory();
}

/** Whether the offline queue may be mirrored to localStorage for this kind. */
export const persistsQueue = (kind: StorageKind) => kind === "cookie" || kind === "localStorage";
