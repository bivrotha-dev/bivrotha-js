/**
 * The one Trusted Types policy of the script-tag build (DX-27). Only code that injects a script
 * (the loader snippet, the core build's add-on loader) uses it; the npm bundle creates none.
 * The policy only passes URLs under an allowed prefix, so it is no general script-URL escape hatch.
 */
export const POLICY_NAME = "bivrotha";

interface Policy {
  createScriptURL(u: string): unknown;
}
interface Registry {
  policy?: Policy;
  /** Prefixes the policy accepts: the pinned CDN and each `src` a snippet was given. */
  allowed: string[];
}
interface TT {
  createPolicy(name: string, rules: { createScriptURL(u: string): string }): Policy;
}

const KEY = "__bvTrustedTypes";

/**
 * `url` as a TrustedScriptURL when the page enforces Trusted Types, else the string. Throws when
 * the URL is not under `prefix`. A page whose CSP does not list the policy name (or forbids a
 * duplicate) gets the plain string back, which its own policy then accepts or blocks.
 */
export function trustedScriptUrl(
  url: string,
  prefix: string,
  name: string | false = POLICY_NAME,
): string {
  if (!url.startsWith(prefix)) throw new TypeError(`bivrotha: script URL not allowed: ${url}`);
  const tt = (globalThis as { trustedTypes?: TT }).trustedTypes;
  if (!name || !tt?.createPolicy) return url;
  const g = globalThis as unknown as Record<string, Registry | undefined>;
  const reg = g[KEY] ?? { allowed: [] };
  g[KEY] = reg;
  if (!reg.allowed.includes(prefix)) reg.allowed.push(prefix);
  try {
    reg.policy ??= tt.createPolicy(name, {
      createScriptURL: (u) => {
        if (reg.allowed.some((p) => u.startsWith(p))) return u;
        throw new TypeError("bivrotha: script URL not allowed");
      },
    });
    return reg.policy.createScriptURL(url) as string;
  } catch {
    return url;
  }
}
