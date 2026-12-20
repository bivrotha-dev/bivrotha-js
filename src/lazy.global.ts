// Script-tag core build: the same loaders as lazy.ts, but each module is a separate add-on script
// (`bivrotha.<name>.global.js`) next to the core file, injected on first use with the SRI hash the
// build embedded (`__BV_SRI__`). Nothing is requested until a call needs the module.
import { ADDONS, type Registry } from "./addons/register";
import { trustedScriptUrl } from "./loader/trusted-types";

declare const __BV_SRI__: Record<string, string>;

// document.currentScript is only set while the core file runs, so capture the base now.
const here =
  typeof document === "undefined" ? null : (document.currentScript as HTMLScriptElement | null);
const base = (here?.src || globalThis.location?.href || "").replace(/[^/]*$/, "");
const pending = new Map<string, Promise<unknown>>();

function load<T>(name: string): Promise<T> {
  const have = () =>
    (globalThis as { [k: symbol]: Registry | undefined })[ADDONS]?.[name] as T | undefined;
  const done = have();
  if (done) return Promise.resolve(done);
  let p = pending.get(name) as Promise<T> | undefined;
  if (!p) {
    p = new Promise<T>((resolve, reject) => {
      const s = document.createElement("script");
      s.async = true;
      // under require-trusted-types-for the URL goes through the "bivrotha" policy, which accepts only this folder
      s.src = trustedScriptUrl(`${base}bivrotha.${name}.global.js`, base);
      const sri = __BV_SRI__[name];
      if (sri) s.integrity = sri;
      s.crossOrigin = "anonymous";
      if (here?.nonce) s.nonce = here.nonce;
      s.onload = () => {
        const m = have();
        if (m) resolve(m);
        else reject(new Error(`bivrotha: add-on "${name}" did not register`));
      };
      s.onerror = () => reject(new Error(`bivrotha: could not load add-on "${name}"`));
      document.head.appendChild(s);
    });
    pending.set(name, p);
    // a failed load must not stick: the next call tries again
    p.catch(() => pending.delete(name));
  }
  return p;
}

export const features = () => load<typeof import("./features/index")>("features");
export const flags = () => load<typeof import("./flags/index")>("flags");
export const slots = () => load<typeof import("./slots/index")>("slots");
export const overlay = () => load<typeof import("./debug/overlay")>("overlay");
export const integrations = () =>
  load<typeof import("./integrations/index") & { aliases: Record<string, string[]> }>(
    "integrations",
  );
