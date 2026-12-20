import type { ConsentGate } from "../core/types";

/**
 * String values of the `consent` init option that name a CMP rather than its window global. Empty
 * in the core: integration adapters (`@bivrotha/sdk/integrations`) register their deprecated
 * aliases here so published configs keep working. New code passes a gate or the global's name.
 */
export const LEGACY_CONSENT_GLOBALS: Record<string, string[]> = {};

/** Maps a `consent` string to the window globals to read (first present wins). */
export function registerConsentAlias(alias: string, globals: string[]): void {
  LEGACY_CONSENT_GLOBALS[alias] = globals;
}

/** Globals to read for a `consent` string: a registered alias, else the global's own name. */
export const consentGlobals = (s: string): string[] => LEGACY_CONSENT_GLOBALS[s] ?? [s];

/** Gates a `consent` string names (`consent: "stored"`): registered by the module that defines them. */
export const GATE_ALIASES: Record<string, () => ConsentGate> = {};

/** Makes `consent: "<alias>"` build the gate `make()` returns (CS-12: `"stored"`). */
export function registerConsentGate(alias: string, make: () => ConsentGate): void {
  GATE_ALIASES[alias] = make;
}
