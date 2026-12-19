/**
 * One-time runtime warnings for deprecated symbols (DX-53). Every code is listed in
 * sdk/deprecations.json with the version it goes in and what to use instead; the policy is
 * https://bivrotha.com/docs/deprecation-policy. A symbol warns once per process, and
 * BIVROTHA_SILENCE_DEPRECATIONS=1 (a variable, or `globalThis.BIVROTHA_SILENCE_DEPRECATIONS = "1"`
 * on a page) turns the warnings off.
 */
const seen = new Set<string>();

const silenced = (): boolean => {
  try {
    const g = globalThis as {
      process?: { env?: Record<string, string | undefined> };
      BIVROTHA_SILENCE_DEPRECATIONS?: unknown;
    };
    return (
      g.process?.env?.BIVROTHA_SILENCE_DEPRECATIONS === "1" ||
      g.BIVROTHA_SILENCE_DEPRECATIONS === "1"
    );
  } catch {
    return false; // an environment that refuses env reads is not silenced
  }
};

/** Warns with `message` the first time `code` is seen in this process. */
export function warnOnce(code: string, message: string): void {
  if (seen.has(code) || silenced()) return;
  seen.add(code);
  console.warn(message);
}

/** `[bivrotha] BV-DEP-0003: bindAtlas is deprecated since 0.2.0 and is removed in 0.6.0; use bindAuth. <link>` */
export const deprecationMessage = (
  code: string,
  symbol: string,
  since: string,
  removeIn: string,
  successor: string,
): string =>
  `[bivrotha] ${code}: ${symbol} is deprecated since ${since} and is removed in ${removeIn}; use ${successor}. https://bivrotha.com/docs/deprecation-policy#${code.toLowerCase()}`;

/** Warns once that `symbol` is deprecated; the numbers are the ones of its sdk/deprecations.json entry. */
export const warnDeprecated = (
  code: string,
  symbol: string,
  since: string,
  removeIn: string,
  successor: string,
): void => warnOnce(code, deprecationMessage(code, symbol, since, removeIn, successor));
