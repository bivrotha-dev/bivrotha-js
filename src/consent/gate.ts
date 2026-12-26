import { PURPOSES, targetCovers } from "../core/purpose";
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
  /** A banner's own names for the two above; `consentState` answers null until the visitor decided. */
  consentState?(name: string): boolean | null | undefined;
  onConsentChange?(fn: () => void): (() => void) | undefined;
}

const ask = (cmp: CmpApi | undefined, name: string): boolean | undefined =>
  cmp?.consentState ? (cmp.consentState(name) ?? undefined) : cmp?.has?.(name);

/** What GPC and DNT remove when nothing says otherwise (sale/sharing and cross-site use), as on the edge. */
export const BUILTIN_SIGNAL_REMOVES: readonly Purpose[] = ["advertising", "research", "clean_room"];

let honour: () => boolean = () => true;
let removed: ReadonlySet<string> = new Set(BUILTIN_SIGNAL_REMOVES);
let honourDnt = false;
let dntRemoved: ReadonlySet<string> = new Set(BUILTIN_SIGNAL_REMOVES);

/**
 * Page-wide GPC policy (init option `respectGpc`, or the region policy in remote config): true,
 * false, or a predicate for per-region rules. `removes` is the set of purposes the signal denies
 * (default advertising, research, clean_room); every other purpose follows the CMP. Shared by every
 * gate on the page because the signal is page-wide too.
 */
export function setGpcPolicy(p: boolean | (() => boolean), removes?: readonly string[]): void {
  honour = typeof p === "function" ? p : () => p;
  removed = new Set(removes ?? BUILTIN_SIGNAL_REMOVES);
}

/** Page-wide DNT policy (remote config `consent.honorDnt` / `dntRemoves`): off until the region policy says so. */
export function setDntPolicy(on: boolean, removes?: readonly string[]): void {
  honourDnt = on;
  dntRemoved = new Set(removes ?? BUILTIN_SIGNAL_REMOVES);
}

/** The init option `respectGpc` was given: the signal denies every purpose, as before the region policy existed. */
export const ALL_PURPOSES: readonly Purpose[] = PURPOSES;

/** Global Privacy Control is on and the policy honours it. */
export const gpcActive = (): boolean =>
  (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl ===
    true && honour();

/** Does the GPC signal deny this purpose here: GPC is on, honoured, and the region removes the purpose. */
export const gpcDenies = (p: Purpose): boolean => gpcActive() && removed.has(p);

/** Does Do Not Track deny this purpose here: the browser says "1", the region honours it and removes the purpose. */
export const dntDenies = (p: Purpose): boolean =>
  honourDnt &&
  (globalThis.navigator as { doNotTrack?: string | null } | undefined)?.doNotTrack === "1" &&
  dntRemoved.has(p);

/** GPC or DNT denies the purpose: the gates answer "denied" without asking the CMP. */
export const signalDenies = (p: Purpose): boolean => gpcDenies(p) || dntDenies(p);

/** One purpose: its categories when the map names them, else the purpose name. Denied if any is denied, unknown if any is unknown. */
function answer(cmp: CmpApi | undefined, p: Purpose, opts: CmpGateOptions): boolean | undefined {
  const cats = opts.map?.[p];
  if (cats === undefined) {
    // CS-P11 category map: every category that stands for the purpose must be granted
    const via = Object.entries(opts.categoryMap ?? {})
      .filter(([, ts]) => ts.some((t) => targetCovers(t, p)))
      .map(([c]) => c.toLowerCase());
    if (via.length === 0) return ask(cmp, p);
    const vs = via.map((c) => ask(cmp, c));
    return vs.includes(false) ? false : vs.every((v) => v === true) ? true : undefined;
  }
  if (opts.nativeFirst) {
    const native = ask(cmp, p);
    if (typeof native === "boolean") return native;
  }
  const answers = (Array.isArray(cats) ? cats : [cats]).map((c) => ask(cmp, c));
  if (answers.includes(false)) return false;
  return answers.length > 0 && answers.every((a) => a === true) ? true : undefined;
}

/**
 * Generic gate over a `CmpApi`: pass the object, or the names of window globals to read (first one
 * present wins, looked up on every call so a CMP that loads later is picked up). Unknown until the CMP
 * answers (fail closed); a GPC or DNT signal forces denied for the purposes it removes. `opts.map` asks the CMP for banner categories instead of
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
      if (signalDenies(p)) return "denied";
      const v = answer(cur(), p, opts);
      return v === true ? "granted" : v === false ? "denied" : "unknown";
    },
    subscribe(fn) {
      const cmp = cur();
      const off = cmp?.onChange ? cmp.onChange(fn) : cmp?.onConsentChange?.(fn);
      return typeof off === "function" ? off : () => {};
    },
  };
}

/**
 * A gate with a fixed answer per purpose that `set()` changes (and announces to subscribers).
 * @since 0.5.0
 */
export interface StaticGate extends ConsentGate {
  /** Replaces the answers of the purposes named; the others keep theirs. Subscribers are told. */
  set(state: Partial<Record<Purpose, ConsentStatus>>): void;
}

/**
 * The gate of a worker, which has no CMP of its own.
 * The page tells the worker what the visitor
 * chose (a message, a storage change) and the worker calls `set()`. A purpose not named is
 * "unknown" (fail closed); a GPC or DNT signal still denies the purposes it removes.
 *
 * @since 0.5.0
 */
export function staticGate(state: Partial<Record<Purpose, ConsentStatus>> = {}): StaticGate {
  let now: Partial<Record<Purpose, ConsentStatus>> = { ...state };
  const subs = new Set<() => void>();
  return {
    status: (p) => (signalDenies(p) ? "denied" : (now[p] ?? "unknown")),
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    set(next) {
      now = { ...now, ...next };
      for (const fn of [...subs]) fn();
    },
  };
}
