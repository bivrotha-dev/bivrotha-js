// Cross-domain handoff (spec 7.2 step 4): decorates links and forms to your other domains with a
// short-lived token the edge issues, and redeems the token on arrival. The edge mints the Network ID
// and answers whether the token came from your own org; nothing here chooses an id.
import { ROUTES } from "../core/routes.gen";
import type { ConsentGate, Logger } from "../core/types";

export interface HandoffOptions {
  /**
   * Hosts that get a handoff token on links and forms: `shop.example.com`, or `*.example.com` for
   * every subdomain. A host must be an allowed origin of a property with handoff on (PUT /api/v1/handoff).
   */
  domains: string[];
  /** Query parameter that carries the token. Default `_bvh`. */
  param?: string;
  /**
   * The domains are all your own organization's: the token carries the anonymous id (no Network ID,
   * no TCF purposes) and the default parameter is `_bvf`. The remote config sets this.
   */
  firstParty?: boolean;
}

/** What the plugin needs from a client; `createClient` supplies it. */
export interface HandoffHost {
  endpoint(): string;
  propertyKey: string;
  test?: boolean;
  appId?: string;
  gate: ConsentGate;
  /** The anonymous id while analytics is granted, else undefined. */
  subject(): string | undefined;
  log: Logger;
  /** TCF purpose consents, when the page has a CMP (see `tcfPurposeConsents`). */
  tcfPurposes?: () => Promise<boolean[] | undefined>;
}

/** localStorage key of the Network ID; the Prebid ID module reads the same key. */
export const NID_KEY = "bv_nid";
export const DEFAULT_PARAM = "_bvh";
/** A click waits at most this long for a token, then goes on without it. */
export const WAIT_MS = 300;
/** A prepared token is used within this time (tokens live 60 s). */
const FRESH_MS = 45_000;

/** Whether `host` is listed: exact, or `*.example.com` for any subdomain of it. */
export function hostListed(host: string, domains: string[]): boolean {
  const h = host.toLowerCase();
  return domains.some((d) => {
    const x = d.trim().toLowerCase();
    return x.startsWith("*.") ? h.endsWith(x.slice(1)) : h === x;
  });
}

/** `href` with the token set; undefined when `href` is not a web URL. */
export function withToken(href: string, param: string, token: string): string | undefined {
  try {
    const u = new URL(href, location.href);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    u.searchParams.set(param, token);
    return u.href;
  } catch {
    return undefined;
  }
}

interface Prepared {
  at: number;
  token?: string;
  done: Promise<string | undefined>;
}

/** Starts the handoff; returns the function that stops it. */
export function startHandoff(host: HandoffHost, o: HandoffOptions): () => void {
  const param = o.param || (o.firstParty ? "_bvf" : DEFAULT_PARAM);
  const domains = o.domains;
  const prepared = new Map<string, Prepared>();
  const base = () =>
    `${host.endpoint()}%PATH%?k=${encodeURIComponent(host.propertyKey)}${host.test ? "&test=1" : ""}`;
  const call = (path: string, body: unknown, ms: number) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    return fetch(base().replace("%PATH%", path), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(host.appId ? { "X-Bivrotha-App": host.appId } : {}),
      },
      body: JSON.stringify(body),
      keepalive: true,
      signal: ctl.signal,
    }).finally(() => clearTimeout(t));
  };
  const open = () => host.gate.status("analytics") === "granted";

  async function issue(audience: string): Promise<string | undefined> {
    const subject = host.subject();
    if (!subject) return undefined;
    try {
      const tcf = await host.tcfPurposes?.();
      const res = await call(
        ROUTES.handoffIssue,
        {
          subject,
          audience,
          ...(o.firstParty ? { kind: "first_party" } : {}),
          ...(tcf ? { tcf_purposes: tcf } : {}),
        },
        5000,
      );
      if (!res.ok) {
        host.log.debug("handoff issue refused", res.status);
        return undefined;
      }
      const j = (await res.json()) as { token?: unknown; network_id?: unknown };
      // the visitor's own Network ID, where the Prebid ID module reads it
      if (typeof j.network_id === "string") localStorage.setItem(NID_KEY, j.network_id);
      return typeof j.token === "string" ? j.token : undefined;
    } catch (e) {
      host.log.debug("handoff issue failed", e);
      return undefined;
    }
  }

  /** The URL to decorate when `url` is a listed host on another origin. */
  const listed = (href: string): URL | undefined => {
    try {
      const u = new URL(href, location.href);
      const web = u.protocol === "https:" || u.protocol === "http:";
      return web && u.origin !== location.origin && hostListed(u.hostname, domains) ? u : undefined;
    } catch {
      return undefined;
    }
  };

  function prepare(audience: string): Prepared {
    const cur = prepared.get(audience);
    if (cur && Date.now() - cur.at < FRESH_MS) return cur;
    const p: Prepared = { at: Date.now(), done: Promise.resolve(undefined) };
    p.done = issue(audience).then((t) => {
      if (t) p.token = t;
      return t;
    });
    prepared.set(audience, p);
    return p;
  }
  /** A token that is already here, used up by this call (one token per navigation). */
  function takeReady(audience: string): string | undefined {
    const p = prepared.get(audience);
    if (!p?.token || Date.now() - p.at >= FRESH_MS) return undefined;
    prepared.delete(audience);
    return p.token;
  }
  /** Waits for the token of `audience`, at most WAIT_MS. */
  async function takeWithin(audience: string): Promise<string | undefined> {
    const p = prepare(audience);
    const t = await Promise.race([p.done, new Promise<undefined>((r) => setTimeout(r, WAIT_MS))]);
    prepared.delete(audience);
    return t;
  }

  const warm = (e: Event) => {
    if (!open()) return;
    const a = (e.target as Element | null)?.closest?.("a[href], form");
    const href = a instanceof HTMLFormElement ? a.action : a?.getAttribute("href");
    const u = href ? listed(href) : undefined;
    if (u) prepare(u.origin);
  };

  /** Puts a ready token on the link for the navigation that follows; the href is restored after. */
  function decorateReady(a: HTMLAnchorElement): boolean {
    const u = listed(a.href);
    if (!u || !open()) return false;
    const tok = takeReady(u.origin);
    const next = tok && withToken(a.href, param, tok);
    if (!next) return false;
    const orig = a.getAttribute("href");
    a.setAttribute("href", next);
    setTimeout(() => orig !== null && a.setAttribute("href", orig), 0);
    return true;
  }

  const anchor = (e: Event) =>
    (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;

  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    const a = anchor(e);
    if (!a || !open()) return;
    const u = listed(a.href);
    if (!u) return;
    if (decorateReady(a)) return;
    const plain =
      e.button === 0 &&
      !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) &&
      (!a.target || a.target === "_self") &&
      !a.hasAttribute("download");
    if (!plain) {
      prepare(u.origin); // the next click on it is decorated; this one opens undecorated
      return;
    }
    e.preventDefault();
    const href = a.href;
    void takeWithin(u.origin).then((t) => {
      location.assign((t && withToken(href, param, t)) || href);
    });
  };
  const onAux = (e: MouseEvent) => {
    const a = anchor(e);
    if (a) decorateReady(a);
  };

  /** The form as it will be sent, with the token in its URL (restored right after). */
  function decorateForm(f: HTMLFormElement, tok: string): void {
    if ((f.method || "get").toLowerCase() === "get") {
      const i = document.createElement("input");
      i.type = "hidden";
      i.name = param;
      i.value = tok;
      f.appendChild(i);
      setTimeout(() => i.remove(), 0);
      return;
    }
    const next = withToken(f.action, param, tok);
    if (!next) return;
    const orig = f.getAttribute("action");
    f.setAttribute("action", next);
    setTimeout(() => {
      if (orig === null) f.removeAttribute("action");
      else f.setAttribute("action", orig);
    }, 0);
  }
  const onSubmit = (e: Event) => {
    const f = e.target as HTMLFormElement | null;
    if (!(f instanceof HTMLFormElement) || e.defaultPrevented || !open()) return;
    const u = listed(f.action);
    if (!u) return;
    const tok = takeReady(u.origin);
    if (tok) return decorateForm(f, tok);
    e.preventDefault();
    void takeWithin(u.origin).then((t) => {
      if (t) decorateForm(f, t);
      // does not fire `submit` again; the submit button's own name and value are not sent
      f.submit();
    });
  };

  // ---- arrival ----
  let incoming: string | undefined;
  let redeeming = false;
  async function redeem(): Promise<void> {
    const token = incoming;
    const subject = host.subject();
    if (!token || !subject || redeeming || !open()) return;
    redeeming = true;
    incoming = undefined;
    try {
      const tcf = await host.tcfPurposes?.();
      const res = await call(
        ROUTES.handoffRedeem,
        { token, subject, ...(tcf ? { tcf_purposes: tcf } : {}) },
        5000,
      );
      if (!res.ok) return host.log.debug("handoff redeem refused", res.status);
      const j = (await res.json()) as { network_id?: unknown };
      if (typeof j.network_id === "string") localStorage.setItem(NID_KEY, j.network_id);
    } catch (e) {
      host.log.debug("handoff redeem failed", e);
    } finally {
      redeeming = false;
    }
  }
  try {
    const u = new URL(location.href);
    const tok = u.searchParams.get(param);
    if (tok) {
      incoming = tok; // kept in memory until consent is granted; the URL is cleaned at once
      u.searchParams.delete(param);
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
  } catch (e) {
    host.log.debug("handoff arrival failed", e);
  }
  const off = host.gate.subscribe(() => void redeem());
  void redeem();

  const cap = { capture: true } as const;
  document.addEventListener("pointerdown", warm, cap);
  document.addEventListener("touchstart", warm, cap);
  document.addEventListener("focusin", warm, cap);
  document.addEventListener("click", onClick, cap);
  document.addEventListener("auxclick", onAux, cap);
  document.addEventListener("submit", onSubmit, cap);
  return () => {
    off();
    document.removeEventListener("pointerdown", warm, cap);
    document.removeEventListener("touchstart", warm, cap);
    document.removeEventListener("focusin", warm, cap);
    document.removeEventListener("click", onClick, cap);
    document.removeEventListener("auxclick", onAux, cap);
    document.removeEventListener("submit", onSubmit, cap);
    prepared.clear();
  };
}
