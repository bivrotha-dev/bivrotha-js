import { canonicalPurpose, type Purpose } from "../core/purpose";
import type { ConsentGate } from "../core/types";

/**
 * A gate the page sets itself: `set(purposes)` grants exactly those purposes and denies the rest.
 * @since unreleased
 */
export interface ManualGate extends ConsentGate {
  set(purposes: readonly Purpose[]): void;
}

/**
 * The built-in gate of an instance created without a `consent` option (DX-44). Every purpose is
 * `unknown` (fail closed) until `set` is called; then the listed purposes are `granted` and every
 * other one `denied`, so `set([])` withdraws everything. `Instance.setConsent` calls it.
 * @since unreleased
 */
export function manualGate(initial?: readonly Purpose[]): ManualGate {
  let held: ReadonlySet<Purpose> | undefined;
  const subs = new Set<() => void>();
  const parse = (purposes: readonly Purpose[]): ReadonlySet<Purpose> => {
    const out = new Set<Purpose>();
    for (const name of purposes) {
      const p = canonicalPurpose(String(name));
      if (!p) throw new RangeError(`setConsent: unknown purpose "${String(name)}"`);
      out.add(p);
    }
    return out;
  };
  if (initial) held = parse(initial);
  return {
    status: (p) => (held === undefined ? "unknown" : held.has(p) ? "granted" : "denied"),
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    set(purposes) {
      held = parse(purposes);
      for (const fn of [...subs]) fn();
    },
  };
}
