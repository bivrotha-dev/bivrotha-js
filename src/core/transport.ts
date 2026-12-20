// The one http path of the client (DX-18) with its request id (DX-92), and the beacon send. These
// are in the core chunk because the consent.revoke notice must leave in the same tick as the
// denial (the page may be closing); the batch send and the rest of the network half are in
// ./delivery.
import type { InitOptions, RequestInfo, ResponseInfo } from "./types";
import { sentIds } from "./errors";
import { uuidv7 } from "./uuid";

export interface TransportEnv {
  opts: InitOptions;
  dom: boolean;
  url(path: string): string;
  appHeaders: Record<string, string>;
  retry: { maxRetries: number };
  reportError(kind: string, error: unknown): void;
}

export interface Transport {
  http(op: string, u: string, init?: RequestInit, attempt?: number): Promise<Response>;
  mark(
    op: string,
    u: string,
    init: RequestInit,
    attempt: number,
    via?: "query",
  ): { url: string; init: RequestInit; info: RequestInfo };
  /** sendBeacon (or a keepalive fetch where a beacon cannot carry the headers); false: not sent. */
  beacon(body: string, op?: string, t?: string): boolean;
  /** `vt` is the write-proof token where a header cannot be set (EV-23). */
  vtq(t?: string): string;
  hook<T>(f: ((r: T) => void) | undefined, r: T): void;
  /** The request id of the batch or beacon handled last. */
  lastId: string;
  /** The identity token last obtained (IN-71): the only one a page-hide send can use. */
  heldIdentity: string | undefined;
  heldIdentityHeaders(): Record<string, string>;
}

/**
 * True when a cross-origin request with these headers already needs a preflight: any header
 * outside the CORS-safelisted set (a JSON content type is not one).
 */
function preflights(h: Record<string, string>): boolean {
  return Object.entries(h).some(([k, v]) => {
    const n = k.toLowerCase();
    if (n === "accept" || n === "accept-language" || n === "content-language") return false;
    return !(
      n === "content-type" &&
      /^(text\/plain|multipart\/form-data|application\/x-www-form-urlencoded)/i.test(v)
    );
  });
}

export function createTransport(e: TransportEnv): Transport {
  const { opts, dom, url, appHeaders, retry } = e;
  const hook = <T>(f: ((r: T) => void) | undefined, r: T) => {
    try {
      f?.(r);
    } catch (err) {
      e.reportError("hook", err);
    }
  };
  const newId = () => {
    try {
      return (opts.requestId ?? uuidv7)();
    } catch {
      return uuidv7();
    }
  };
  /**
   * Stamps a request with an id and describes it for onRequest. The id travels as the X-Request-Id
   * header when `requestIdHeader` is set or the request already preflights; as the `rid` query
   * parameter on writes, beacons and pixels (`via: "query"`); a plain GET carries none, because a
   * header would add a preflight and a query parameter would defeat the edge's cache.
   */
  const mark: Transport["mark"] = (op, u, init, attempt, via) => {
    const method = init.method ?? "GET";
    const headers = { ...(init.headers as Record<string, string> | undefined) };
    const id = newId();
    let out = u;
    let sent = id;
    if (via !== "query" && (opts.requestIdHeader || (method === "GET" && preflights(headers))))
      headers["X-Request-Id"] = id;
    else if (via === "query" || method !== "GET")
      out = `${u}${u.includes("?") ? "&" : "?"}rid=${encodeURIComponent(id)}`;
    else sent = "";
    let path = out;
    try {
      path = new URL(out).pathname;
    } catch {
      // a relative endpoint: the url is the path
    }
    const info: RequestInfo = {
      op,
      method,
      url: out,
      path,
      attempt,
      requestId: sent,
      client: "edge",
      ...(typeof init.body === "string"
        ? { bytes: new TextEncoder().encode(init.body).length }
        : {}),
    };
    return { url: out, init: { ...init, headers }, info };
  };
  const t: Transport = {
    mark,
    hook,
    lastId: "",
    heldIdentity: undefined,
    vtq: (tok) => (tok ? `&vt=${encodeURIComponent(tok)}` : ""),
    heldIdentityHeaders: () =>
      t.heldIdentity ? { "X-Bivrotha-Identity": t.heldIdentity } : {},
    async http(op, u, init = {}, attempt = 0) {
      const m = mark(op, u, init, attempt);
      hook(opts.onRequest, m.info);
      const t0 = performance.now();
      const answer = (status: number, requestId: string, error?: unknown): ResponseInfo => ({
        ...m.info,
        requestId,
        status,
        durationMs: performance.now() - t0,
        ok: status >= 200 && status < 300,
        // only the batch is retried by the client itself
        willRetry:
          op === "batch" &&
          (status === 0 || status === 408 || status === 429 || status >= 500) &&
          (retry.maxRetries <= 0 || attempt + 1 < retry.maxRetries),
        ...(error === undefined ? {} : { error }),
      });
      try {
        const res = await (opts.fetch ?? fetch)(m.url, m.init);
        if (m.info.requestId) sentIds.set(res, m.info.requestId);
        const rid = res.headers?.get?.("x-request-id") || m.info.requestId;
        hook(opts.onResponse, answer(res.status, rid));
        return res;
      } catch (err) {
        if (err && typeof err === "object" && m.info.requestId)
          Object.assign(err, { requestId: m.info.requestId });
        hook(opts.onResponse, answer(0, m.info.requestId, err));
        throw err;
      }
    },
    // A beacon cannot carry the app id header: with an app id the caller's fetch path is used. With an
    // injected fetch there is no sendBeacon at all: the same send is a keepalive fetch of it.
    beacon(body, op = "batch", tok) {
      if (opts.fetch || t.heldIdentity) {
        void t
          .http(op, url("/v1/batch"), {
            method: "POST",
            body,
            keepalive: true,
            headers: {
              ...appHeaders,
              ...t.heldIdentityHeaders(),
              ...(tok ? { "X-Bivrotha-Visitor": tok } : {}),
            },
          })
          .catch(() => {});
        return true;
      }
      if (opts.appId || !dom || !navigator.sendBeacon) return false;
      const m = mark(op, url("/v1/batch") + t.vtq(tok), { method: "POST", body }, 0, "query");
      hook(opts.onRequest, m.info); // a beacon has no answer to report
      t.lastId = m.info.requestId;
      return navigator.sendBeacon(m.url, body) === true;
    },
  };
  return t;
}
