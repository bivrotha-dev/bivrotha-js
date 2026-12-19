// Small script-tag build (dist/bivrotha.core.global.js): the same `window.bv` as global.ts, without
// the integrations adapters, and with lazy modules (features, flags, slots, debug overlay) loaded as
// SRI-pinned add-on scripts on first use (lazy.global.ts, swapped in for ./lazy by the build).
// `bv.load("integrations")` adds the deprecated consent and auth adapters on demand.
import * as core from "./full";
import { integrations } from "./lazy.global";

type Fn = (...a: unknown[]) => unknown;
const sdk = { ...core, load } as typeof core & { load: typeof load } & Record<string, unknown>;
type Bv = Fn & typeof sdk & { q?: ArrayLike<unknown>[]; loaded?: boolean };

const w = globalThis as unknown as Record<string, Bv | undefined>;
const tag = typeof document === "undefined" ? null : document.currentScript;
const asked = (tag as HTMLScriptElement | null)?.dataset?.bvGlobal;
const name = asked && /^[A-Za-z_$][\w$]*$/.test(asked) ? asked : "bv";
const queued = w[name]?.q ?? [];

/** The only add-on that is not loaded by a call: the adapters of `@bivrotha/sdk/integrations`. */
async function load(addon: "integrations"): Promise<void> {
  if (addon !== "integrations") throw new Error(`bivrotha: unknown add-on "${String(addon)}"`);
  const { aliases, ...adapters } = await integrations();
  for (const [alias, globals] of Object.entries(aliases)) core.registerConsentAlias(alias, globals);
  Object.assign(sdk, adapters);
  const bv = w[name];
  if (bv) Object.assign(bv, sdk);
}

function call(method: unknown, ...args: unknown[]): unknown {
  const f = (sdk as Record<string, unknown>)[String(method)];
  if (typeof f !== "function") {
    console.warn("[bivrotha] unknown method", method);
    return undefined;
  }
  try {
    return (f as Fn)(...args);
  } catch (e) {
    console.warn("[bivrotha]", e); // e.g. a call before init: never break the page
    return undefined;
  }
}

const fn = (m: unknown, ...a: unknown[]) => call(m, ...a);
const bv = Object.assign(fn, sdk, { loaded: true }) as Bv;
w[name] = bv;
for (const c of Array.from(queued)) {
  const [m, ...a] = Array.from(c);
  call(m, ...a);
}
