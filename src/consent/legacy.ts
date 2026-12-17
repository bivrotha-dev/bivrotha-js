/**
 * Deprecated string values of the `consent` init option, kept so published configs keep working.
 * Each maps to the window globals the generic gate reads. New code passes a gate from
 * `@bivrotha/sdk/consent` or the name of its own CMP global instead.
 */
export const LEGACY_CONSENT_GLOBALS: Readonly<Record<string, string[]>> = {
  cookiemunch: ["CookieMunch", "CookieMon"],
  cookiemon: ["CookieMunch", "CookieMon"],
};

/** Globals to read for a `consent` string: a legacy alias, else the string is the global's name. */
export const consentGlobals = (s: string): string[] => LEGACY_CONSENT_GLOBALS[s] ?? [s];
