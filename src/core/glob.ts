/** 'affinity:*' style glob: '*' matches any run of characters. */
export function globMatch(pattern: string, s: string): boolean {
  const re = pattern
    .split("*")
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${re}$`).test(s);
}

export const matchAny = (patterns: string[] | undefined, s: string): boolean =>
  !!patterns?.some((p) => globMatch(p, s));
