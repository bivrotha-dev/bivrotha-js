// The network half of the client: the one http path, the batch send and its answers, the remote
// config, the consent calls and the page-hide send. It is a lazy chunk: `createClient` (client.ts)
// holds the queue, the consent state and the event builder, and loads this module when the first
// batch, config read or consent call needs the network (`import("./delivery")`, so a page that
// never reaches consent never downloads it). Behaviour is client.ts's of old; only the module
// boundary moved. The state both halves read and write lives in `Shared`.
import { setDntPolicy, setGpcPolicy } from "../consent/gate";
import { toWireBatch } from "./batch";
import { type Client, hostOf, originOf, SCRIPT_URL, SDK_NAME, SDK_VERSION } from "./client";
import { BivrothaError, failed, sentIds } from "./errors";
import type { Queue } from "./queue";
import { noteSdkVersion, redact, rejectReason, sdkStatusOf } from "./rules";
import type { Store } from "./storage";
import type {
  ConsentGate,
  ConsentStatus,
  Diagnostics,
  FlushOptions,
  FlushResult,
  InitOptions,
  Logger,
  Purpose,
  Receipt,
  RemoteConfig,
  RequestInfo,
  ResponseInfo,
  StoredConsent,
  WireEvent,
  WrongRegion,
} from "./types";
import { scrubContext } from "./url-strip";
import { uuidv7 } from "./uuid";

/** What both halves of the client read and write. */
export interface Shared {
  cfg: RemoteConfig;
  cfgLoaded: boolean;
  halted: WrongRegion | undefined;
  destroyed: boolean;
  failures: number;
  sending: boolean;
  lastSend: Diagnostics["lastSend"];
  nextRetryAt: number | undefined;
  cfgFetchedAt: string | undefined;
  etag: string | undefined;
  expired: number;
  /** Origin of a remote endpoint the page's CSP refused. */
  cspBlocked: string | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export interface DeliveryEnv {
  opts: InitOptions;
  dom: boolean;
  s: Shared;
  q: Queue;
  log: Logger;
  gate: ConsentGate;
  ns: string;
  /** The page's own endpoint (option, proxy or region), else the default. */
  configured: string;
  retry: { maxRetries: number; baseDelayMs: number; maxDelayMs: number };
  appHeaders: Record<string, string>;
  cfgStore: Store;
  configKey: string;
  cfgSubs: Set<(c: RemoteConfig) => void>;
  sentSubs: Set<(e: WireEvent[], requestId: string) => void>;
  noted: Set<string>;
  endpoint(): string;
  url(path: string): string;
  granted(p?: Purpose): boolean;
  anon(): string;
  visitorToken(): string | undefined;
  reportError: Client["reportError"];
  remember(kind: string, error: unknown, events?: number): void;
  batchSize(): number;
  interval(): number;
  purposeOf(name: string): Purpose | undefined;
  onConsent(): void;
  /** The remote config has loaded, failed or timed out: `ready()` may resolve. */
  readyDone(): void;
  /** A custom async store has answered and the queue's load is done. */
  preflight(): Promise<void>;
  schedule(ms: number): void;
  rejectEndpoint(key: string, host: string, reason: "not_allowed" | "csp"): boolean;
}

export interface Delivery {
  flush(o: FlushOptions, mine: Set<string>): Promise<FlushResult>;
  firstConfig(): Promise<void>;
  /** The consent answer goes to the edge (CS-27). */
  record(): void;
  /** Sends the consent.revoke notice (CS-35) whose body the client built. */
  revoke(body: string): void;
  /** The consent section of the visitor's profile document, for a stored-consent gate (CS-12). */
  readStored(): Promise<StoredConsent | undefined>;
  http(op: string, u: string, init?: RequestInit): Promise<Response>;
  /** reset(): what was held for the old person goes. */
  forget(): void;
  destroy(): void;
}

/** The oldest event the edge accepts: 395 days (GET /v1/limits `maxBackfillAgeSeconds`). */
const DEFAULT_MAX_AGE_MS = 395 * 864e5;

const b64url = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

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

/** The edge's receipt statuses; anything else it might add is reported as `unknown`. */
const RECEIPT_STATUSES = [
  "accepted",
  "quarantined",
  "rejected",
  "duplicate",
  "test",
  "anonymous",
  "sampled",
  "overBudget",
];
const ruleFields = (v: unknown): Receipt["fields"] => {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .filter((f) => f && typeof f.path === "string" && typeof f.rule === "string")
    .map((f) => ({
      path: f.path as string,
      rule: f.rule as string,
      ...(typeof f.message === "string" ? { message: f.message } : {}),
    }));
  return out.length ? out : undefined;
};
/** A receipt per event of the batch from the 2xx answer's `events` (request order); `unknown` when it has none. */
async function receiptsOf(res: Response, batch: WireEvent[], requestId?: string) {
  const body = await Promise.resolve()
    .then(() => res.json())
    .catch(() => undefined);
  const list: unknown[] = Array.isArray(body?.events) ? body.events : [];
  return batch.map((e, i): Receipt => {
    const r = list[i] as Record<string, unknown> | undefined;
    const status = RECEIPT_STATUSES.includes(r?.status as string)
      ? (r?.status as Receipt["status"])
      : "unknown";
    const fields = ruleFields(r?.fields);
    return {
      eventId: e.eventId,
      status,
      ...(typeof r?.reason === "string" ? { reason: r.reason } : {}),
      ...(fields ? { fields } : {}),
      ...(requestId ? { requestId } : {}),
    };
  });
}
const receiptsFor = (
  batch: WireEvent[],
  status: Receipt["status"],
  extra: Omit<Receipt, "eventId" | "status"> = {},
): Receipt[] => batch.map((e) => ({ eventId: e.eventId, status, ...extra }));

interface Answer {
  receipts: Receipt[];
  requestId?: string;
}
/** What one pass of the send loop did. */
interface Step {
  receipts: Receipt[];
  requestIds: string[];
  /** nothing can be sent now */
  blocked?: "no_consent" | "offline";
  /** ms until a retry or the edge's hold passes (`failed`: a batch failed and was kept) */
  waitMs?: number;
  failed?: boolean;
}
const idle = (): Step => ({ receipts: [], requestIds: [] });

/** Resolves with `p`, or with undefined after `ms`. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, Math.max(0, ms), undefined);
    const done = (v?: T) => {
      clearTimeout(t);
      resolve(v);
    };
    p.then(done, () => done());
  });

export function createDelivery(env: DeliveryEnv): Delivery {
  const { opts, dom, s, q, log, gate, ns, configured, retry, appHeaders } = env;
  const { cfgStore, configKey, cfgSubs, sentSubs, noted } = env;
  const { endpoint, url, granted, reportError } = env;
  let lastId = ""; // the request id of the batch send() or a beacon handled last
  let holdUntil = 0; // the edge said the bucket is empty: no send before this time
  let quotaWarned = false; // 429 quota_exceeded: the one console warning (OP-45)
  let quotaPaused = false; // the last send met quota_exceeded: the queue is kept, nothing is retried
  let cfgAt = 0; // when the config was last confirmed (a worker revalidates on flush, not on a timer)

  // ---- one http path (DX-18) and the client request id (DX-92) ----
  const hook = <T>(f: ((r: T) => void) | undefined, r: T) => {
    try {
      f?.(r);
    } catch (e) {
      reportError("hook", e);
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
  function mark(op: string, u: string, init: RequestInit, attempt: number, via?: "query") {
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
  }
  async function http(op: string, u: string, init: RequestInit = {}, attempt = 0) {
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
    } catch (e) {
      if (e && typeof e === "object" && m.info.requestId)
        Object.assign(e, { requestId: m.info.requestId });
      hook(opts.onResponse, answer(0, m.info.requestId, e));
      throw e;
    }
  }
  // `vt` is the write-proof token where a header cannot be set (EV-23).
  const vtq = (t?: string) => (t ? `&vt=${encodeURIComponent(t)}` : "");
  // A beacon cannot carry the app id header: with an app id the caller's fetch path is used. With an
  // injected fetch there is no sendBeacon at all: the same send is a keepalive fetch of it.
  const beacon = (body: string, op = "batch", t?: string): boolean => {
    if (opts.fetch || heldIdentity) {
      void http(op, url("/v1/batch"), {
        method: "POST",
        body,
        keepalive: true,
        headers: {
          ...appHeaders,
          ...heldIdentityHeaders(),
          ...(t ? { "X-Bivrotha-Visitor": t } : {}),
        },
      }).catch(() => {});
      return true;
    }
    if (opts.appId || !dom || !navigator.sendBeacon) return false;
    const m = mark(op, url("/v1/batch") + vtq(t), { method: "POST", body }, 0, "query");
    hook(opts.onRequest, m.info); // a beacon has no answer to report
    lastId = m.info.requestId;
    return navigator.sendBeacon(m.url, body) === true;
  };
  // ---- write proof (EV-23) ----
  let proofToken: string | undefined;
  // "v1.<expiry seconds>.<mac>": expired (or about to) tokens are asked for again
  const stale = (t: string) =>
    Number(/^v1\.(\d+)\./.exec(t)?.[1] ?? Number.POSITIVE_INFINITY) * 1000 < Date.now() + 3e4;
  const staticProof = () => env.visitorToken() || undefined;
  /** The token to send right now without asking (the page-hide beacon cannot wait). */
  const heldProof = () => (proofToken && !stale(proofToken) ? proofToken : staticProof());
  async function writeProof(renew?: boolean): Promise<string | undefined> {
    if (proofToken && !renew && !stale(proofToken)) return proofToken;
    if (!opts.visitorTokenProvider) return staticProof();
    try {
      proofToken = (await opts.visitorTokenProvider(env.anon())) || undefined;
    } catch (e) {
      proofToken = undefined;
      reportError("visitorTokenProvider", e);
    }
    return proofToken;
  }
  // ---- identity proof (IN-71) ----
  let heldIdentity: string | undefined; // the last token obtained: the only one a page-hide send can use
  async function identityHeaders(): Promise<Record<string, string>> {
    if (!opts.identityToken) return {};
    try {
      heldIdentity = (await opts.identityToken()) || undefined;
    } catch (e) {
      heldIdentity = undefined;
      reportError("identityToken", e);
    }
    return heldIdentity ? { "X-Bivrotha-Identity": heldIdentity } : {};
  }
  const heldIdentityHeaders = (): Record<string, string> =>
    heldIdentity ? { "X-Bivrotha-Identity": heldIdentity } : {};

  // A 421 wrong_region is remembered for the tab's session for an hour, so a new page does not probe again.
  const haltKey = `${ns}wr`;
  function halt(body: unknown) {
    const b = (body ?? {}) as Partial<WrongRegion>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    s.halted = {
      region: str(b.region),
      edgeRegion: str(b.edgeRegion),
      endpoint: str(b.endpoint),
    };
    q.purge();
    try {
      sessionStorage.setItem(
        haltKey,
        JSON.stringify({
          at: Date.now(),
          used: endpoint(),
          key: opts.propertyKey,
          ...s.halted,
        }),
      );
    } catch {
      // storage blocked: the halt lasts for this page only
    }
    const { region, endpoint: pinned } = s.halted;
    log.warn(`wrong_region: this property's data lives in "${region}"; set region: "${region}"`);
    try {
      opts.onError?.({
        kind: "wrong_region",
        error: new BivrothaError(`wrong_region: use ${pinned}`, 421, "wrong_region", body),
        region,
        endpoint: pinned,
      });
    } catch (e) {
      log.error("onError threw", e);
    }
  }

  // ---- remote config (WEB-14/15) ----
  async function loadConfig(): Promise<void> {
    if (opts.remoteConfig === false || s.halted) return;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opts.requestTimeoutMs ?? 10_000);
    try {
      const res = await http("config", url("/v1/sdk-config"), {
        signal: ctl.signal,
        headers: { ...appHeaders, ...(s.etag ? { "if-none-match": s.etag } : {}) },
      });
      if (res.status === 304) {
        s.cfgFetchedAt = new Date().toISOString();
        cfgAt = Date.now();
        return;
      }
      if (res.status === 421) {
        const body = await res.json().catch(() => undefined);
        if (body?.error === "wrong_region") return halt(body);
      }
      if (!res.ok) return await failed(res, "sdk-config");
      s.etag = res.headers.get("etag") ?? undefined;
      cfgAt = Date.now();
      applyConfig((await res.json()) as RemoteConfig, true);
    } catch (e) {
      reportError("config", e);
    } finally {
      clearTimeout(t);
    }
  }
  function applyConfig(next: RemoteConfig, fresh: boolean) {
    s.cfg = next && typeof next === "object" ? next : {};
    s.cfgLoaded = true;
    if (fresh) s.cfgFetchedAt = new Date().toISOString();
    // The region policy applies to this page load only: it is not cached, because the visitor's
    // region can differ on the next visit. respectGpc, when given, wins over its GPC half.
    const { consent: region, ...cacheable } = s.cfg;
    if (region && typeof region === "object") {
      if (opts.respectGpc === undefined) setGpcPolicy(region.honorGpc, region.gpcRemoves);
      setDntPolicy(region.honorDnt === true, region.dntRemoves);
      env.onConsent(); // what the signals deny may have changed
    }
    // config is not personal data, but storage still waits for consent
    if (fresh && granted()) cfgStore.set(configKey, JSON.stringify(cacheable));
    for (const f of cfgSubs) f(s.cfg);
    log.debug("config", s.cfg);
    // DX-56: one warning or info line per process, shown at the default level ("silent" mutes it)
    if (fresh && opts.debug !== "silent")
      noteSdkVersion(s.cfg, sdkStatusOf(s.cfg, SDK_NAME, SDK_VERSION), {
        warn: (...a) => (opts.logger ?? console).warn("[bivrotha]", ...a),
        info: (...a) => (opts.logger ?? console).info("[bivrotha]", ...a),
      });
    if (s.cfg.enabled === false) q.purge(); // kill switch: nothing held either
  }
  // Fetched only after analytics consent: before that nothing is sent, so nothing needs the rules,
  // and an unconsented visitor causes no network request at all.
  let cfgFirst: Promise<void> | undefined;
  const firstConfig = () =>
    (cfgFirst ??= Promise.race([loadConfig(), new Promise<void>((r) => setTimeout(r, 3000))]).then(
      () => env.readyDone(),
    ));
  // Re-check every minute so a kill switch reaches long-lived pages within a minute (edge caches 30 s).
  const cfgTimer =
    opts.remoteConfig === false || !dom
      ? undefined
      : setInterval(
          () => cfgFirst && document.visibilityState !== "hidden" && void loadConfig(),
          60_000,
        );

  // ---- delivery ----
  /**
   * The batch body: shared fields once in `defaults` (EV-20) and one `sentAt`, stamped here when the
   * batch leaves, never when an event was queued: the edge shifts each event's occurredAt by
   * (its clock - sentAt), so an event held offline for a week keeps its time and a skewed device
   * clock is corrected.
   */
  const wire = (batch: WireEvent[]) => JSON.stringify(toWireBatch(batch, new Date().toISOString()));

  /**
   * Sends one batch and says what the edge answered per event. Throws for a failure worth retrying.
   * `viaFetch` forces the fetch transport (a beacon or a pixel has no answer to read).
   */
  async function send(batch: WireEvent[], viaFetch = false): Promise<Answer> {
    const body = wire(batch);
    const transport = viaFetch || !dom ? "fetch" : (opts.transport ?? "fetch");
    // with an injected fetch the send below is already a keepalive fetch, and its answer is checked
    lastId = "";
    let tok = await writeProof();
    // beacon and image transports are fire and forget: no answer to read, so every receipt is unknown
    const unanswered = (): Answer => {
      const requestId = lastId || undefined;
      s.lastSend = {
        at: new Date().toISOString(),
        events: batch.length,
        ...(requestId ? { requestId } : {}),
      };
      return {
        receipts: receiptsFor(batch, "unknown", requestId ? { requestId } : {}),
        ...(requestId ? { requestId } : {}),
      };
    };
    if (transport === "beacon" && !opts.fetch && beacon(body, "batch", tok)) return unanswered();
    if (transport === "image") {
      // One request per event keeps the URL well under the edge's 8,192-byte cap.
      for (const e of batch) {
        const img = new Image();
        // the Referer's origin is what the edge checks on an image request that has no Origin
        img.referrerPolicy = "origin";
        const m = mark(
          "batch",
          `${url("/v1/pixel")}&d=${b64url(JSON.stringify({ events: [e] }))}${vtq(tok)}`,
          {},
          s.failures,
          "query",
        );
        hook(opts.onRequest, m.info);
        img.src = m.url;
      }
      return unanswered();
    }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opts.requestTimeoutMs ?? 10_000);
    const post = async (proof?: string) =>
      http(
        "batch",
        url("/v1/batch"),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...appHeaders,
            ...(await identityHeaders()),
            ...(proof ? { "X-Bivrotha-Visitor": proof } : {}),
          },
          body,
          keepalive: body.length < 60_000, // keepalive bodies are capped at 64 KB
          signal: ctl.signal,
        },
        s.failures,
      );
    // the property asks for write proof and the token is missing or wrong
    const proofRefused = (r: Response) => r.status === 401 || r.status === 403;
    try {
      let res = await post(tok);
      let perr: BivrothaError | undefined;
      if (!res.ok && proofRefused(res)) {
        perr = await failed(res.clone(), "send").catch((e: BivrothaError) => e);
        // IN-71: the identity token is expired or missing: keep the events, the next send asks for a fresh one
        if (
          opts.identityToken &&
          (perr.code === "identity_token_invalid" || perr.code === "identity_token_required")
        )
          throw perr;
        if (perr.code === "visitor_token_required" || perr.code === "visitor_token_invalid") {
          if (opts.visitorTokenProvider) {
            tok = await writeProof(true); // once: a fresh token, then the same batch
            res = await post(tok);
            perr = res.ok
              ? undefined
              : await failed(res.clone(), "send").catch((e: BivrothaError) => e);
          }
          // events stay queued and are retried with backoff: the app can still supply a token
          if (perr) throw perr;
        }
      }
      lastId = res.headers?.get?.("x-request-id") || sentIds.get(res) || "";
      const requestId = lastId || undefined;
      // an answer with nothing left, or a 429, says how long until a request passes
      if (res.status === 429 || res.headers.get("ratelimit-remaining") === "0") {
        const wait = Number(res.headers.get("retry-after") ?? res.headers.get("ratelimit-reset"));
        holdUntil = Date.now() + 1000 * (wait > 0 ? wait : 1);
      }
      // An answer that is not retryable (the body says so; else a 4xx other than 408/429) is
      // permanent: drop rather than retry forever. Delivery is at-least-once; eventId dedupes.
      if (res.ok) {
        const receipts = await receiptsOf(res, batch, requestId);
        const n = (st: Receipt["status"]) => receipts.filter((r) => r.status === st).length;
        s.lastSend = {
          at: new Date().toISOString(),
          events: batch.length,
          ...(requestId ? { requestId } : {}),
          accepted: n("accepted"),
          quarantined: n("quarantined"),
          rejected: n("rejected"),
        };
        return { receipts, ...(requestId ? { requestId } : {}) };
      }
      const err = await failed(res, "send").catch((e: BivrothaError) => e);
      if (res.status === 421 && err.code === "wrong_region") {
        halt(err.body); // not retried and not repeated: the client is stopped
        return { receipts: receiptsFor(batch, "dropped", { reason: "wrong_region" }) };
      }
      if (err.code === "quota_exceeded") {
        // OP-45: the plan's quota is used up until resetsAt. Retrying every interval cannot help, and
        // dropping the batch loses the events: keep the queue (its size cap still applies) and stop
        // flushing until the quota is back.
        const at = Date.parse((err.body as { resetsAt?: string } | undefined)?.resetsAt ?? "");
        if (at > Date.now()) holdUntil = at;
        quotaPaused = true;
        if (!quotaWarned) {
          quotaWarned = true;
          log.warn(
            "the plan's quota is used up; events are kept and sending stops until the quota resets",
            err.body,
          );
        }
        return { receipts: [] };
      }
      if (res.status < 400 || err.retryable) throw err;
      reportError("send", err, batch.length, { eventIds: batch.map((e) => e.eventId) });
      const fields = ruleFields((err.body as { fields?: unknown } | undefined)?.fields);
      return {
        receipts: receiptsFor(batch, "rejected", {
          reason: err.code ?? `http_${err.status}`,
          ...(fields ? { fields } : {}),
          ...(err.requestId ? { requestId: err.requestId } : {}),
        }),
        ...(err.requestId ? { requestId: err.requestId } : {}),
      };
    } finally {
      clearTimeout(t);
    }
  }

  /** Drops queued events the edge would refuse as `max_age`; they are counted in droppedExpired(). */
  const expire = () => {
    s.expired += q.expire(Date.now() - (opts.maxEventAgeMs ?? DEFAULT_MAX_AGE_MS));
  };

  /** Applies remote rules, redaction and beforeSend; returns the events to send. Removed events get a `dropped` receipt in `dropped`. */
  function prepare(batch: WireEvent[], dropped: Receipt[] = []): WireEvent[] {
    const out: WireEvent[] = [];
    const drop = (e: WireEvent, reason: string) =>
      dropped.push({ eventId: e.eventId, status: "dropped", reason });
    for (const e of batch) {
      const why = rejectReason(s.cfg, e.eventName, SDK_VERSION, env.anon(), opts.sampleRate ?? 1);
      if (why) {
        log.debug("dropped", e.eventName, why);
        drop(e, String(why));
        continue;
      }
      const need = env.purposeOf(e.eventName);
      if (!need || !granted(need)) {
        drop(e, "no_consent");
        continue;
      }
      let ev: WireEvent | null = {
        ...e,
        context: scrubContext(e.context, s.cfg.urlStripParams),
        attributes: redact(e.attributes, s.cfg.redact),
      };
      if (opts.beforeSend) {
        try {
          ev = opts.beforeSend(ev);
        } catch (err) {
          reportError("hook", err, 1);
          ev = null; // a failing hook must not leak an event it meant to scrub
        }
      }
      if (ev) out.push(ev);
      else drop(e, "before_send");
    }
    return out;
  }

  let running: Promise<Step> | undefined;
  /** One batch. Callers during a send join it instead of starting a second. */
  function step(viaFetch = false): Promise<Step> {
    running ??= run(viaFetch).finally(() => {
      running = undefined;
    });
    return running;
  }
  let recording: Promise<void> | undefined; // the consent answer's write (recordConsent)
  async function run(viaFetch: boolean): Promise<Step> {
    await env.preflight(); // a custom async store is read, and what an earlier tab left is in the queue
    if (s.destroyed || s.halted) return idle();
    if (!granted()) return { ...idle(), blocked: "no_consent" };
    if (q.items.length === 0) return idle();
    if (holdUntil > Date.now()) {
      env.schedule(holdUntil - Date.now());
      return { ...idle(), waitMs: holdUntil - Date.now() };
    }
    // offline: the queue drains on the "online" event
    if (typeof navigator !== "undefined" && navigator.onLine === false)
      return { ...idle(), blocked: "offline" };
    await recording; // the answer is on the edge before the first batch (recordConsent)
    await firstConfig(); // the kill switch and rules must be known before the first send
    // no timer keeps a worker's copy fresh: it is checked when it is about to be used
    if (!dom && cfgAt && Date.now() - cfgAt > 60_000) await loadConfig();
    if (s.destroyed || s.halted || q.items.length === 0) return idle();
    s.sending = true;
    expire();
    const head = q.take(env.batchSize());
    const dropped: Receipt[] = [];
    const batch = prepare(head, dropped);
    const ordered = (rs: Receipt[]) => {
      const by = new Map(rs.map((r) => [r.eventId, r]));
      return head.flatMap((e) => by.get(e.eventId) ?? []);
    };
    try {
      const answer: Answer = batch.length > 0 ? await send(batch, viaFetch) : { receipts: [] };
      if (s.halted) {
        s.sending = false; // wrong_region: halt() emptied the queue
        return idle();
      }
      if (quotaPaused) {
        // quota_exceeded: the batch stays queued, the next try is at holdUntil
        quotaPaused = false;
        s.sending = false;
        env.schedule(Math.max(holdUntil - Date.now(), 60_000));
        return idle();
      }
      q.drop(head.length);
      s.failures = 0;
      s.nextRetryAt = undefined;
      if (batch.length) for (const f of sentSubs) f(batch, lastId);
      s.sending = false;
      if (q.items.length > 0) env.schedule(0);
      return {
        receipts: ordered([...dropped, ...answer.receipts]),
        requestIds: answer.requestId ? [answer.requestId] : [],
      };
    } catch (err) {
      s.failures++;
      const rid = (err as BivrothaError).requestId;
      let receipts: Receipt[] = [];
      if (retry.maxRetries > 0 && s.failures >= retry.maxRetries) {
        q.drop(head.length);
        s.failures = 0;
        reportError("send", err, head.length, { eventIds: head.map((e) => e.eventId) });
        const lost = { reason: "max_retries", ...(rid ? { requestId: rid } : {}) };
        receipts = ordered([...receiptsFor(batch, "dropped", lost), ...dropped]);
      } else {
        log.info("send failed, will retry", err);
        env.remember("send", err, head.length);
      }
      // exponential backoff with full jitter, and never sooner than the server asked
      const wait = ((err as BivrothaError).retryAfter ?? 0) * 1000;
      if (wait > 0) holdUntil = Math.max(holdUntil, Date.now() + wait); // a send already queued must wait too
      const jitter =
        Math.random() * Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** s.failures);
      const delay = Math.max(wait, jitter);
      env.schedule(delay);
      s.nextRetryAt = Date.now() + delay;
      s.sending = false;
      return {
        receipts,
        requestIds: rid && receipts.length ? [rid] : [],
        waitMs: delay,
        failed: true,
      };
    }
  }

  async function flush(o: FlushOptions, mine: Set<string>): Promise<FlushResult> {
    const delivered = o.wait === "delivered";
    const receipts: Receipt[] = [];
    const requestIds: string[] = [];
    let reason: FlushResult["reason"];
    const deadline = Date.now() + (o.timeoutMs ?? 5000);
    const take = (st: Step) => {
      receipts.push(...st.receipts);
      requestIds.push(...st.requestIds);
    };
    const clearTimer = () => {
      if (s.timer !== undefined) clearTimeout(s.timer);
      s.timer = undefined;
    };
    try {
      if (!delivered) {
        let st = await step();
        take(st);
        reason = st.blocked;
        if (!dom) {
          // a worker may be stopped any moment: drain the batches in order, then leave no timer
          while (!st.blocked && !st.failed && !st.waitMs && st.receipts.length && q.items.length > 0) {
            st = await step();
            take(st);
            reason = st.blocked;
          }
          clearTimer();
        }
      } else {
        while (q.items.some((e) => mine.has(e.eventId))) {
          const st = await within(step(true), deadline - Date.now());
          if (!st) {
            reason = "timeout";
            break;
          }
          take(st);
          if (st.blocked) {
            reason = st.blocked;
            break;
          }
          if (!st.receipts.length && !st.waitMs) break; // stopped (destroyed, wrong region): no progress to wait for
          if (st.waitMs) {
            // the backoff or hold is served here, not by the timer: this call is the one waiting
            if (st.waitMs >= deadline - Date.now()) {
              reason = "timeout";
              break;
            }
            await new Promise((r) => setTimeout(r, st.waitMs));
            clearTimer();
            holdUntil = 0;
          }
        }
      }
    } catch (e) {
      reportError("send", e);
    }
    const n = (st: Receipt["status"]) => receipts.filter((r) => r.status === st).length;
    return {
      accepted: n("accepted"),
      quarantined: n("quarantined"),
      rejected: n("rejected"),
      receipts,
      requestIds: [...new Set(requestIds)],
      sent: receipts.length,
      pending: q.items.length,
      ...(reason ? { reason } : {}),
    };
  }

  // ---- consent calls ----
  async function readStored(): Promise<StoredConsent | undefined> {
    if (s.halted || s.destroyed) return undefined;
    const vt = env.visitorToken();
    const res = await http(
      "consent",
      `${endpoint()}/v1/profiles/${encodeURIComponent(env.anon())}?k=${encodeURIComponent(opts.propertyKey)}&sections=consent${opts.test ? "&test=1" : ""}`,
      { headers: { ...appHeaders, ...(vt ? { "x-bivrotha-visitor": vt } : {}) } },
    );
    if (!res.ok) return undefined; // stays unknown (fail closed); a later refresh tries again
    return ((await res.json()) as { consent?: StoredConsent }).consent;
  }

  // ---- recordConsent (CS-27): the answer goes to the edge before the first batch ----
  const RECORDED: Purpose[] = ["analytics", "measurement", "personalization", "advertising"];
  let recorded = ""; // the answer last written: only a change is written again
  function record() {
    const answer: Record<string, boolean> = {};
    for (const p of RECORDED) {
      const st: ConsentStatus = gate.status(p);
      if (st !== "unknown") answer[p] = st === "granted";
    }
    const key = JSON.stringify(answer);
    if (key === "{}" || key === recorded) return;
    recorded = key;
    // everything denied is a withdrawal: DELETE, not an answer of "no" to each
    const withdraw = Object.values(answer).every((v) => !v);
    const vt = env.visitorToken();
    const subject = env.anon();
    recording = http("consent", url("/v1/consent/self"), {
      method: withdraw ? "DELETE" : "PUT",
      keepalive: true,
      headers: {
        "content-type": "application/json",
        ...appHeaders,
        ...(vt ? { "x-bivrotha-visitor": vt } : {}),
      },
      body: JSON.stringify(withdraw ? { subject } : { subject, purposes: answer }),
    })
      .then(async (res) => {
        if (res.ok) return;
        recorded = ""; // written again on the next change
        reportError("consent", await failed(res, "consent").catch((e: BivrothaError) => e));
      })
      .catch((e) => {
        recorded = "";
        reportError("consent", e);
      });
  }

  /** The consent.revoke notice (CS-35): sent without storage, carries no profile data. */
  function revoke(body: string) {
    if (!beacon(body, "revoke")) {
      void http("revoke", url("/v1/batch"), {
        method: "POST",
        body,
        keepalive: true,
        headers: { ...appHeaders, ...heldIdentityHeaders() },
      }).catch(() => {});
    }
  }

  // ---- page events ----
  const onHide = () => {
    if (document.visibilityState !== "hidden" || !granted() || q.items.length === 0 || s.halted)
      return;
    // no valid token: the events stay queued, a beacon the edge refuses would be lost
    if (opts.visitorTokenProvider && !heldProof()) return;
    expire();
    const head = q.take(q.items.length);
    const batch = prepare(head);
    if (batch.length === 0) return void q.drop(head.length);
    // eventId dedupes if the beacon and a fetch both land
    if (beacon(wire(batch), "batch", heldProof())) {
      q.drop(head.length);
      for (const f of sentSubs) f(batch, lastId);
    }
  };
  const onOnline = () => {
    s.failures = 0;
    env.schedule(0);
  };
  // DX-26: a Content-Security-Policy block of the endpoint or of this script is reported as kind
  // "csp"; when the blocked origin is the remote endpoint the page falls back to its own endpoint.
  const onCsp = (e: SecurityPolicyViolationEvent) => {
    const blocked = e.blockedURI;
    if (!blocked || s.destroyed) return;
    const remoteOrigin = typeof s.cfg.endpoint === "string" ? originOf(s.cfg.endpoint) : undefined;
    const mine = [originOf(endpoint()), remoteOrigin].filter((o): o is string => !!o);
    const hit =
      mine.find((o) => blocked.startsWith(o)) ??
      (SCRIPT_URL && blocked.startsWith(SCRIPT_URL) ? SCRIPT_URL : undefined);
    if (!hit) return;
    if (!noted.has(`csp:${hit}:${e.effectiveDirective}`)) {
      noted.add(`csp:${hit}:${e.effectiveDirective}`);
      reportError("csp", { directive: e.effectiveDirective, blockedURI: blocked });
    }
    if (hit === remoteOrigin && hit !== originOf(configured)) {
      s.cspBlocked = hit;
      env.rejectEndpoint(`cspev:${hit}`, hostOf(hit), "csp");
    }
  };
  if (dom) {
    document.addEventListener("securitypolicyviolation", onCsp);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("online", onOnline);
  }

  return {
    flush,
    firstConfig,
    record,
    revoke,
    readStored,
    http,
    forget() {
      proofToken = undefined;
      heldIdentity = undefined; // the next person's token is asked for
      recorded = "";
    },
    destroy() {
      if (dom) {
        document.removeEventListener("securitypolicyviolation", onCsp);
        document.removeEventListener("visibilitychange", onHide);
        window.removeEventListener("online", onOnline);
      }
      if (cfgTimer !== undefined) clearInterval(cfgTimer);
    },
  };
}
