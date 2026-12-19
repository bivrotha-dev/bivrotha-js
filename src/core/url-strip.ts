// Removes the property's `urlStripParams` (remote config, EV-66) from a page URL or a referrer before
// it is sent, so a reset token or a sign-in code never leaves the page. The edge's PII guard removes
// the same parameters again (network/internal/eventpolicy stripParams); both run the `urlStrip`
// vectors of sdk/conformance.json.

/**
 * `url` without the query and fragment parameters named in `names` (case-insensitive, exact). The
 * fragment is treated as parameters only when it holds `=` (`#access_token=...`); a `?` or `#` left
 * with nothing after it is dropped. Everything else is kept byte for byte, so an unrelated
 * parameter is not re-encoded.
 */
export function stripUrlParams(url: string, names: string[] | undefined): string {
  if (!url || !Array.isArray(names) || !names.length) return url; // config is untrusted JSON
  const drop = new Set(names.map((n) => String(n).toLowerCase()));
  const filter = (pairs: string) =>
    pairs
      .split("&")
      .filter((kv) => {
        if (!kv) return true;
        let name = kv.split("=", 1)[0] ?? "";
        try {
          name = decodeURIComponent(name.replace(/\+/g, " "));
        } catch {
          // a malformed escape: compare the name as written
        }
        return !drop.has(name.toLowerCase());
      })
      .join("&");
  const hash = url.indexOf("#");
  const base = hash < 0 ? url : url.slice(0, hash);
  let frag = hash < 0 ? "" : url.slice(hash + 1);
  const q = base.indexOf("?");
  let out = q < 0 ? base : base.slice(0, q);
  if (q >= 0) {
    const query = filter(base.slice(q + 1));
    if (query) out += `?${query}`;
  }
  if (frag.includes("=")) frag = filter(frag);
  return frag ? `${out}#${frag}` : out;
}

/** `ctx` with the page URL and the referrer cleaned by `stripUrlParams`; `ctx` itself when there is no list. */
export function scrubContext<C extends { pageUrl?: string; referrer?: string }>(
  ctx: C,
  names: string[] | undefined,
): C {
  if (!Array.isArray(names) || !names.length) return ctx;
  const out: { pageUrl?: string; referrer?: string } = { ...ctx };
  if (ctx.pageUrl) out.pageUrl = stripUrlParams(ctx.pageUrl, names);
  if (ctx.referrer) out.referrer = stripUrlParams(ctx.referrer, names);
  return out as C;
}
