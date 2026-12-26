import { cmpGate } from "../consent/gate";
import type { ConsentGate, InitOptions, Purpose } from "../core/types";

/** A script of the page: `integrity` is its SRI hash when the vendor pins one. */
export interface SuiteScript {
  src: string;
  integrity?: string;
  nonce?: string;
}

/** A tool started after Bivrotha, only once its purpose is granted, with Bivrotha's anonymous id. */
export interface SuiteTool {
  purpose: Purpose;
  script?: SuiteScript;
  start(ids: { anonymousId: string }): void;
  /** Called when the purpose is withdrawn after the start. */
  stop?(): void;
}

export interface SuiteOptions {
  /** The page's Bivrotha client: the module's exports, or `window.bv`. */
  client: { init(o: InitOptions): unknown; getAnonymousId(): string };
  init: Omit<InitOptions, "consent">;
  /** The consent banner: loaded first. `global` is the window object with `has` and `onChange`. */
  cmp: SuiteScript & { global: string; categoryMap?: Record<string, string[]> };
  /** Replaces the gate built from `cmp.global` (e.g. `cookieMunchGate()`). */
  gate?: ConsentGate;
  tools?: SuiteTool[];
}

const loadScript = (s: SuiteScript) =>
  new Promise<void>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = s.src;
    if (s.integrity) {
      el.integrity = s.integrity;
      el.crossOrigin = "anonymous";
    }
    if (s.nonce) el.nonce = s.nonce;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`bivrotha: could not load ${s.src}`));
    document.head.appendChild(el);
  });

/**
 * Starts the consent banner, then Bivrotha, then each tool, behind one consent gate and with one
 * anonymous id. A banner that does not load leaves every purpose unknown: Bivrotha starts closed and
 * no tool runs.
 */
export async function startSuite(o: SuiteOptions): Promise<void> {
  await loadScript(o.cmp).catch((e) => console.warn(e));
  const gate =
    o.gate ??
    cmpGate(o.cmp.global, o.cmp.categoryMap ? { categoryMap: o.cmp.categoryMap } : {});
  o.client.init({ ...o.init, consent: gate });
  for (const tool of o.tools ?? []) {
    let loaded: Promise<void> | undefined;
    let running = false;
    const apply = () => {
      if (gate.status(tool.purpose) !== "granted") {
        if (running) tool.stop?.();
        running = false;
        return;
      }
      if (running) return;
      loaded ??= tool.script ? loadScript(tool.script) : Promise.resolve();
      loaded
        .then(() => {
          // withdrawn while the script was loading
          if (running || gate.status(tool.purpose) !== "granted") return;
          running = true;
          tool.start({ anonymousId: o.client.getAnonymousId() });
        })
        .catch((e) => console.warn(e));
    };
    gate.subscribe(apply);
    apply();
  }
}
