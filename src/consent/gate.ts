import { targetCovers } from "../core/purpose";
import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";

/** Purpose -> the banner category (or all of several) the CMP is asked about instead of the purpose name. */
export type CategoryMap = Partial<Record<Purpose, string | string[]>>;

export interface CmpGateOptions {
  /** Ask the CMP for these categories instead of the purpose names; a purpose needs every one granted. */
  map?: CategoryMap;
  /** Ask `has(<purpose>)` first and use the category map only when the CMP gives no boolean (a CMP that already speaks purpose names keeps working). */
  nativeFirst?: boolean;
  /**
   * The other direction (CS-P11): the page's own CMP categories mapped to what they stand for,
   * `{ statistics: ["analytics"] }`. A target is a purpose or a consent scope (`personalization_site`
   * stands for personalization and recommendations, as on the server). Names are matched
   * lower-cased; the same map goes to the property's `categoryMap` setting so the server agrees.
   * The CMP's `has()` is asked about the category. `map` wins for a purpose it names.
   */
  categoryMap?: Record<string, string[]>;
}

/** Any CMP that exposes per-purpose answers and a change listener (the generic gate's contract). */
export interface CmpApi {
  has?(purpose: string): boolean | undefined;
  onChange?(fn: () => void): (() => void) | undefined;
}

let honour: () => boolean = () => true;

/**
 * Page-wide GPC policy (init option `respectGpc`): true, false, or a predicate for per-region rules.
 * Shared by every gate on the page because the signal is page-wide too.
 */
export function setGpcPolicy(p: boolean | (() => boolean)): void {
  honour = typeof p === "function" ? p : () => p;
}

/** Global Privacy Control: an opt-out signal that forces every purpose to denied (unless the policy says not to honour it). */
export const gpcActive = (): boolean =>
  (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl ===
    true && honour();

/** One purpose: its categories when the map names them, else the purpose name. Denied if any is denied, unknown if any is unknown. */
function answer(cmp: CmpApi | undefined, p: Purpose, opts: CmpGateOptions): boolean | undefined {
  const cats = opts.map?.[p];
  if (cats === undefined) {
    // CS-P11 category map: every category that stands for the purpose must be granted
    const via = Object.entries(opts.categoryMap ?? {})
      .filter(([, ts]) => ts.some((t) => targetCovers(t, p)))
      .map(([c]) => c.toLowerCase());
    if (via.length === 0) return cmp?.has?.(p);
    const vs = via.map((c) => cmp?.has?.(c));
    return vs.includes(false) ? false : vs.every((v) => v === true) ? true : undefined;
  }
  if (opts.nativeFirst) {
    const native = cmp?.has?.(p);
    if (typeof native === "boolean") return native;
  }
  const answers = (Array.isArray(cats) ? cats : [cats]).map((c) => cmp?.has?.(c));
  if (answers.includes(false)) return false;
  return answers.length > 0 && answers.every((a) => a === true) ? true : undefined;
}

/**
 * Generic gate over a `CmpApi`: pass the object, or the names of window globals to read (first one
 * present wins, looked up on every call so a CMP that loads later is picked up). Unknown until the CMP
 * answers (fail closed); GPC forces denied. `opts.map` asks the CMP for banner categories instead of
 * purpose names (a CMP whose categories are "statistics", "preferences", "marketing"); `opts.categoryMap`
 * goes the other way, from the page's categories to the purposes and scopes they stand for.
 */
export function cmpGate(api: CmpApi | string | string[], opts: CmpGateOptions = {}): ConsentGate {
  const names = typeof api === "string" ? [api] : Array.isArray(api) ? api : [];
  const g = globalThis as unknown as Record<string, CmpApi | undefined>;
  const cur = (): CmpApi | undefined =>
    names.length ? names.map((n) => g[n]).find((x) => x) : (api as CmpApi);
  return {
    status(p: Purpose): ConsentStatus {
      if (gpcActive()) return "denied";
      const v = answer(cur(), p, opts);
      return v === true ? "granted" : v === false ? "denied" : "unknown";
    },
    subscribe(fn) {
      const off = cur()?.onChange?.(fn);
      return typeof off === "function" ? off : () => {};
    },
  };
}
