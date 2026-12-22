import type { ConsentStatus, Purpose } from "../core/types";

/** The part of an instance `loadWhenConsented` needs. */
export interface ConsentSource {
  consentState(): Partial<Record<Purpose, ConsentStatus>>;
  on(event: "consent", fn: (s: Partial<Record<Purpose, ConsentStatus>>) => void): () => void;
}

/**
 * Adds `<script src>` to the page once `purpose` is granted (now if it already is), e.g. an ad or
 * measurement tag. Resolves with the element when it has loaded; rejects if it fails to load. Never
 * adds it for a denied or unknown purpose, and never twice. SSR: resolves null.
 */
export function loadWhenConsented(
  client: ConsentSource,
  purpose: Purpose,
  src: string,
  o: { async?: boolean; attrs?: Record<string, string> } = {},
): Promise<HTMLScriptElement | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    let off = () => {};
    let done = false;
    const go = () => {
      if (done || client.consentState()[purpose] !== "granted") return;
      done = true;
      off();
      const s = document.createElement("script");
      s.src = src;
      s.async = o.async !== false;
      for (const [k, v] of Object.entries(o.attrs ?? {})) s.setAttribute(k, v);
      s.onload = () => resolve(s);
      s.onerror = () => reject(new Error(`bivrotha: ${src} did not load`));
      document.head.appendChild(s);
    };
    off = client.on("consent", go);
    go();
  });
}
