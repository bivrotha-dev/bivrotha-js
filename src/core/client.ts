import { ALL_PURPOSES, setDntPolicy, setGpcPolicy } from "../consent/gate";
import type { HandoffOptions } from "../plugins/handoff";
import { resolveGate } from "./consent";
// type-only: the network half stays out of this module's static graph (see createClient)
import type { Delivery, DeliveryEnv, Shared } from "./delivery";
import { BivrothaError } from "./errors";
import { canonicalPurpose, PURPOSES, wirePurpose } from "./purpose";
import { kvBackend, Queue, type QueueBackend } from "./queue";
import { REGIONS } from "./routes.gen";
import { matchAny, sdkStatusOf } from "./rules";
import {
  type AsyncStore,
  cached,
  cookieStore,
  localStore,
  makeStore,
  persistsQueue,
  type Store,
} from "./storage";
import { eventTraceparent } from "./trace";
import { createTransport } from "./transport";
import type {
  Attrs,
  CampaignContext,
  ClientStatus,
  ConsentGate,
  ConsentStatus,
  Diagnostics,
  FlushOptions,
  FlushResult,
  GroupContext,
  IdentifyOptions,
  InitOptions,
  Logger,
  LogLevel,
  Purpose,
  RegisteredTraits,
  RemoteConfig,
  SdkStatus,
  SendOptions,
  StorageKind,
  TrackOptions,
  WireEvent,
  WrongRegion,
} from "./types";
import { uuidv7 } from "./uuid";
import { clearVisit, noteVisit, readVisit, type VisitEvent } from "./visit";

// The option is declared next to the code that reads it; interfaces merge.
declare module "./types" {
  interface InitOptions {
    /**
     * For clients that are not a page on one of the source's allowed origins (a desktop shell, a
     * page loaded from a file, an extension): the app's identifier, as listed in the public
     * source's `appIds`. Sent as `X-Bivrotha-App` on event and remote-config requests. It is a
     * filter against stray clients, not a secret. With it the `beacon` transport falls back to
     * fetch (a beacon cannot carry the header); the `image` transport cannot carry it at all.
     */
    appId?: string;
    /**
     * Test mode (the same switch as `test: true` in every SDK and `BIVROTHA_TEST`). Every edge call
     * carries `test=1` in its query (no header, so no extra preflight) and every queued event is
     * stamped `"test": true`: the edge validates and answers as usual but keeps the events out of
     * profiles, audiences, destinations, billing and the network. Reads return real data. The debug
     * overlay shows a TEST MODE badge.
     */
    test?: boolean;
    /**
     * Oldest event, in ms, that is still sent. Default 395 days, the oldest event the edge accepts
     * (`maxBackfillAgeSeconds` of GET /v1/limits): an event older than 30 days is taken on the
     * edge's backfill lane, one older than 395 days is refused as `max_age`, a permanent error.
     * Older queued events are dropped at flush and counted in `droppedExpired()`.
     */
    maxEventAgeMs?: number;
    /**
     * Cross-domain handoff (docs/network.md): links and forms to the listed domains carry a
     * short-lived token the edge issues (`_bvh` by default; a click waits at most 300 ms for it), and
     * a token on arrival is redeemed, removed from the URL, and the Network ID kept under the
     * `bv_nid` storage key. Needs analytics consent; both properties need handoff on.
     */
    handoff?: HandoffOptions;
    /**
     * Write proof (EV-23): returns the visitor token your server minted for this anonymous id
     * (POST /v1/visitor-tokens; your backend decides whether to mint it). Called when the client
     * has no token, when it has expired, and once after the edge answers 401 visitor_token_required
     * or 403 visitor_token_invalid, after which the batch is retried once. Events stay queued
     * meanwhile. The token is sent as `X-Bivrotha-Visitor` (as `vt` on the beacon and image
     * transports, which cannot set a header). Needed when the property's writeProof is
     * `visitor_token`; harmless otherwise. A static `visitorToken` is used when this is not set.
     */
    visitorTokenProvider?: (anonymousId: string) => string | Promise<string>;
    /**
     * Identity proof (IN-71): returns your identity provider's signed token (a JWT) for the signed-in
     * person, or an empty string when nobody is signed in. Asked before each batch send and sent as
     * `X-Bivrotha-Identity`; the edge checks it against the issuers registered for the property
     * (`PUT /api/v1/properties/{id}/identity-issuers`) and takes `accountId` from its claim, so the
     * account id is proven, not claimed. A token that does not verify keeps the events queued and they
     * are retried with the next token; a property with `requireVerifiedAccount` refuses an `accountId`
     * sent without one. With it the `beacon` transport falls back to fetch once a token was obtained
     * (a beacon cannot carry the header).
     * @since unreleased
     */
    identityToken?: () => string | Promise<string>;
  }
}

export const SDK_VERSION = "0.4.1";
/** `provenance.sdk` of every event this SDK builds. */
export const SDK_NAME = "bivrotha-js";
export const DEFAULT_ENDPOINT = "https://edge.bivrotha.com";
/** The script this bundle was loaded from (script-tag builds only); a CSP block of it is reported. */
export const SCRIPT_URL =
  typeof document !== "undefined" && document.currentScript instanceof HTMLScriptElement
    ? document.currentScript.src
    : "";
export const originOf = (u: string): string | undefined => {
  try {
    return new URL(u, globalThis.location?.href).origin;
  } catch {
    return undefined;
  }
};
export const hostOf = (u: string): string => {
  try {
    return new URL(u, globalThis.location?.href).host;
  } catch {
    return u.slice(0, 80);
  }
};
const LEVELS: LogLevel[] = ["silent", "error", "warn", "info", "debug"];

export interface Client {
  track(name: string, attrs?: Attrs, options?: TrackOptions): void;
  /** Ties the anonymous id to your account id. Attributes become traits. */
  identify(ids: { accountId: string }, traits?: RegisteredTraits, options?: IdentifyOptions): void;
  /** Links a previous id (e.g. a pre-login account id) to the current one. */
  alias(previousId: string): void;
  /**
   * Associates the visitor with a group (company, store, team); sent as `$group_id` on later events.
   * `traits.kind` (default `account`) names the kind of group: the id is also what flags with
   * `bucket_by: "group:<kind>"` hash on, one id per kind (AJ-70). The traits become the group's
   * traits only when they are sent from a server SDK; from a browser they stay on the event and
   * the group's traits do not change.
   */
  group(groupId: string, traits?: Attrs, options?: SendOptions): void;
  /**
   * The groups every later event is about, until you call it again (no argument clears it):
   * `{ groupId: "store:981" }` and / or `{ groups: { store: "981", business: "12" } }`. A call's own
   * `groupId` / `groups` win, per kind; the context wins over `init`. Unlike `group()` it does not
   * send an event and `reset()` does not clear it: it describes the page or app, not the visitor.
   */
  setGroupContext(ctx?: GroupContext): void;
  /** Plain trait values only. For `$setOnce`, `$inc`, `$append`, `$remove` and `$unset` use `identify(ids, traits, options)`. */
  trait(traits: RegisteredTraits): void;
  getAnonymousId(): string;
  /** Replaces the anonymous id (e.g. one carried over from your server or another subdomain). */
  setAnonymousId(id: string): void;
  getAccountId(): string | undefined;
  /**
   * Sends what is queued and resolves with what the edge said about each event (`receipts`). The
   * default (`wait: "sent"`) sends one batch and returns its answer; `wait: "delivered"` uses fetch,
   * sends batches until everything queued at the call is answered or `timeoutMs` (default 5000)
   * passes (`pending > 0`, `reason: "timeout"`). It never rejects; `reason` says when nothing could
   * be sent (`no_consent`, `offline`, `disabled`).
   */
  flush(o?: FlushOptions): Promise<FlushResult>;
  /**
   * Events dropped at flush because they were older than the edge accepts (`maxEventAgeMs`,
   * default 395 days, the edge's `max_age`). An event between 30 and 395 days old is sent: the
   * edge takes it on its backfill lane. Older history goes through POST /v1/import.
   */
  droppedExpired(): number;
  /** Sets (or with no argument clears) the role sent as `context.role` on later events. */
  setRole(role?: string): void;
  /** Forgets the account, group, traits and queued events and starts a new anonymous id and session. */
  reset(): void;
  /**
   * `"ok"`, or `"wrong_region"` once the edge answered `421 wrong_region`: the property's data is
   * pinned to another region, so the client stopped (queue purged; track, identify and flush do
   * nothing). Set `region` to `wrongRegion().region` and reload; nothing follows the endpoint on its own.
   */
  status(): ClientStatus;
  /** Where the property's data lives, once `status()` is `"wrong_region"`. */
  wrongRegion(): WrongRegion | undefined;
  /** Resolves once the remote config has loaded (or failed, or timed out after 3 s). */
  ready(): Promise<void>;
  /** Current remote config document ({} until loaded or when disabled). */
  config(): RemoteConfig;
  /**
   * This SDK against the version guidance of the remote config (`sdkVersions`): `ok`,
   * `update_recommended` or `below_min_supported`, with the limits. `ok` until the config has
   * loaded. Use it to show your own upgrade prompt; the SDK itself only logs once and keeps sending.
   */
  sdkStatus(): SdkStatus;
  /** Subscribes to remote config changes; returns the unsubscriber. */
  onConfig(fn: (c: RemoteConfig) => void): () => void;
  consent(): Record<Purpose, ConsentStatus>;
  /**
   * Fires `fn` after each event is handed to the transport (used by the debug overlay), with the
   * request id of the batch that carried them (empty when the request carried none).
   */
  onSent(fn: (events: WireEvent[], requestId: string) => void): () => void;
  log: Logger;
  reportError(kind: string, error: unknown, events?: number, extra?: { eventIds?: string[] }): void;
  /** A read of the client's state for support and tests: no network, no storage write, no event payloads. */
  diagnostics(): Diagnostics;
  destroy(): void;
  /** The last flags document, in the visitor's own storage (key `bvr_flg`); gone on revoke and reset. */
  flagCache: { get(): string | null; set(value: string): void };
  /** Context for the lazy features / flags modules. */
  featuresCtx(): {
    endpoint: string;
    propertyKey: string;
    /** The SDK version, for the `X-Bivrotha-Client` header of recommend calls. */
    version?: string;
    /** recommend()'s own timeout and failure rule (RC-79). */
    recommendTimeoutMs?: number;
    recommendLocale?: string;
    throwOnError?: boolean;
    reportError(kind: string, error: unknown): void;
    /** The item events of this visit (sessionStorage, last 20, oldest first): recommend()'s `context.events` (RC-67). */
    visitEvents?(): VisitEvent[];
    gate: ConsentGate;
    subject(): string | undefined;
    /** Flag bucketing id: the account id once identified (sticky across devices), else anon. */
    stickyId(): string | undefined;
    /** Test mode: every edge call carries `test=1`. */
    test?: boolean;
    /** The first anonymous id this browser saw: what `bucket_by: first_seen_id` flags hash on. */
    firstSeenId(): string | undefined;
    /** The group ids `group()` set, by kind: what `bucket_by: "group:<kind>"` flags hash on. */
    groups(): Record<string, string>;
    /**
     * The one http path: the `fetch` option (else the global fetch), `onRequest` / `onResponse`
     * and the client request id. `op` names the call in the hooks.
     */
    http(op: string, url: string, init?: RequestInit): Promise<Response>;
    /** `fetch` was injected: nothing may bypass it (no event stream). */
    injected?: boolean;
  };
}

function makeLogger(opts: InitOptions): Logger {
  const level = opts.debug === true ? "debug" : opts.debug || "warn";
  const max = LEVELS.indexOf(level);
  const base = opts.logger ?? console;
  const at =
    (l: Exclude<LogLevel, "silent">) =>
    (...a: unknown[]) => {
      if (LEVELS.indexOf(l) <= max) base[l]("[bivrotha]", ...a);
    };
  return {
    error: at("error"),
    warn: at("warn"),
    info: at("info"),
    debug: at("debug"),
  };
}

const emptyFlush = (reason: FlushResult["reason"] = "disabled"): FlushResult => ({
  accepted: 0,
  quarantined: 0,
  rejected: 0,
  receipts: [],
  requestIds: [],
  sent: 0,
  pending: 0,
  ...(reason ? { reason } : {}),
});

/** Inert client for server rendering, non-browser runtimes and `disabled: true`: every call is a no-op. */
export function noopClient(opts?: Pick<InitOptions, "propertyKey" | "name" | "test">): Client {
  const nop = () => {};
  const unknownConsent = () =>
    Object.fromEntries(PURPOSES.map((p) => [p, "unknown"])) as Record<Purpose, ConsentStatus>;
  const silent: Logger = { error: nop, warn: nop, info: nop, debug: nop };
  return {
    track: nop,
    identify: nop,
    alias: nop,
    group: nop,
    trait: nop,
    getAnonymousId: () => "",
    setAnonymousId: nop,
    getAccountId: () => undefined,
    flush: async () => emptyFlush(),
    droppedExpired: () => 0,
    reset: nop,
    status: () => "ok",
    wrongRegion: () => undefined,
    setRole: nop,
    setGroupContext: nop,
    ready: async () => {},
    config: () => ({}),
    sdkStatus: () => sdkStatusOf({}, SDK_NAME, SDK_VERSION),
    onConfig: () => nop,
    consent: unknownConsent,
    onSent: () => nop,
    log: silent,
    reportError: nop,
    diagnostics: () => ({
      sdkVersion: SDK_VERSION,
      endpoint: DEFAULT_ENDPOINT,
      propertyKey: opts?.propertyKey ?? "",
      name: opts?.name ?? "",
      disabled: true,
      test: opts?.test === true,
      consent: unknownConsent(),
      anonymousId: null,
      identified: false,
      online: false,
      storage: "none",
      queue: { length: 0, max: 0, persisted: false, sending: false, consecutiveFailures: 0 },
      config: { loaded: false, enabled: true },
    }),
    destroy: nop,
    flagCache: { get: () => null, set: nop },
    featuresCtx: () => ({
      endpoint: DEFAULT_ENDPOINT,
      propertyKey: "",
      reportError: nop,
      gate: { status: () => "unknown", subscribe: () => nop },
      subject: () => undefined,
      stickyId: () => undefined,
      firstSeenId: () => undefined,
      groups: () => ({}),
      http: (_op, u, init) => fetch(u, init),
    }),
  };
}

/** Names this module copy holds: tells a clash inside one copy from a clash with another copy. */
const claimed = new Set<string>();

/**
 * Two live clients with one `name` would share storage keys (`bvr_aid`, `bvr_q`…) and corrupt each
 * other's queue and ids, so the second one throws. The registry (name -> SDK version) is on
 * globalThis, so separate script-tag copies (one per `window` global, see the loader `global`
 * option) and a second copy of the package (two versions in one bundle) see each other too.
 */
function claimName(name: string | undefined): () => void {
  const g = globalThis as {
    [k: symbol]: Map<string, string> | Set<string> | undefined;
  };
  const key = Symbol.for("bivrotha.instances");
  // a 0.4 copy keeps a Set of names: still readable, it just carries no version
  const live = g[key] ?? new Map<string, string>();
  g[key] = live;
  const n = name ?? "";
  if (live.has(n)) {
    if (claimed.has(n))
      throw new Error(
        `bivrotha: an instance named "${n || "(default)"}" is already running; give each ` +
          "property its own `name`, or destroy() the old instance first",
      );
    const other = live instanceof Map ? live.get(n) : "0.4.0 or older";
    throw new Error(
      `bivrotha: two copies of @bivrotha/sdk are loaded (${other} and ${SDK_VERSION}); dedupe so ` +
        "the framework packages and your app resolve one copy",
    );
  }
  if (live instanceof Map) live.set(n, SDK_VERSION);
  else live.add(n);
  claimed.add(n);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    live.delete(n);
    claimed.delete(n);
  };
}

/**
 * Credential kind by prefix (DX-11): a secret (`bvk_`) or management (`bvpat_`) token in a client SDK
 * is refused; anything but a public `bvp_` key is warned about once. Never prints the key.
 */
function checkPropertyKey(key: string, warn: (msg: string) => void): void {
  if (key.startsWith("bvk_") || key.startsWith("bvpat_"))
    throw new BivrothaError(
      "a secret key was passed to a client SDK; use the public bvp_ key and rotate this secret",
      0,
      "secret_key_in_client",
    );
  if (!key.startsWith("bvp_")) warn("propertyKey should start with bvp_");
}

/** What the client runs in. */
export interface ClientEnv {
  /**
   * A page with `window` and `document`. `false` is a worker (web worker, service worker, extension
   * background): no listeners, no beacon or pixel, no page fields, no timers for the remote config.
   */
  dom: boolean;
}

/**
 * The browser client. Without `env` it is for a page: where there is no `window` (server, worker)
 * it answers with the inert client. `@bivrotha/sdk/worker` passes `{ dom: false }`.
 *
 * This is the half that holds state: the queue, consent, ids, the session and the event builder.
 * The network half (batch send, remote config, consent calls, page-hide send) is `./delivery`, a
 * lazy chunk loaded when the first of them is needed.
 */
export function createClient(opts: InitOptions, env?: ClientEnv): Client {
  if (opts.disabled) return noopClient(opts); // nothing is read, written, sent or listened to
  if (opts.fetch && opts.transport === "image")
    throw new Error("image transport cannot be combined with fetch");
  if (opts.propertyKey) checkPropertyKey(opts.propertyKey, (m) => makeLogger(opts).warn(m));
  const dom = env?.dom ?? (typeof window !== "undefined" && typeof document !== "undefined");
  if (!env && !dom) return noopClient(opts);
  const release = claimName(opts.name);
  // An explicit respectGpc is the old rule (the signal denies everything) and wins over remote
  // config; without it the page starts on the safe default (honour GPC, the built-in three) until
  // the region policy of the sdk-config answer is applied.
  if (opts.respectGpc !== undefined) setGpcPolicy(opts.respectGpc, ALL_PURPOSES);
  else setGpcPolicy(true);
  setDntPolicy(false);
  const log = makeLogger(opts);
  if (opts.test) log.info("test mode: events go to the test stream");
  const rawGate: ConsentGate = resolveGate(opts.consent, opts.consentCategoryMap);
  // What the two halves of the client read and write (see ./delivery).
  const s: Shared = {
    cfg: {},
    cfgLoaded: false,
    halted: undefined, // 421 wrong_region: the client has stopped (CS-56)
    destroyed: false,
    failures: 0,
    sending: false,
    lastSend: undefined,
    nextRetryAt: undefined,
    cfgFetchedAt: undefined,
    etag: undefined,
    expired: 0,
    cspBlocked: undefined,
    timer: undefined,
  };
  // CS-1: where the region's policy (remote config `consent`) is opt_out, a purpose the gate has no
  // answer for counts as granted when the region lists it in defaultPurposes. "denied" (a banner
  // refusal, or a GPC/DNT purpose) always wins; with no remote block the gate stays fail closed.
  // CS-2: the same for a purpose the region runs on legitimate interest or contract, in any mode.
  const gate: ConsentGate = {
    status: (p) => {
      const st = rawGate.status(p);
      const c = s.cfg.consent;
      if (st !== "unknown" || !c) return st;
      return (c.mode === "opt_out" && c.defaultPurposes.includes(p)) || c.purposeBasis?.[p]
        ? "granted"
        : st;
    },
    subscribe: (fn) => rawGate.subscribe(fn),
    // a stored-consent gate (CS-12) is bound, refreshed and cleared through this wrapper too
    bind: (src) => rawGate.bind?.(src),
    refresh: () => rawGate.refresh?.(),
    clear: () => rawGate.clear?.(),
    unbind: () => rawGate.unbind?.(),
  };
  const ns = opts.name ? `bvr_${opts.name}_` : "bvr_";
  const custom = typeof opts.storage === "object" && opts.storage !== null;
  const storageKind: StorageKind = custom
    ? "memory"
    : ((opts.storage as StorageKind | undefined) ?? "localStorage");
  // Errors of a custom store before the end of setup (reportError needs the state declared below).
  let setUp = false;
  const early: unknown[] = [];
  const storageFail = (e: unknown) => {
    if (setUp) reportError("storage", e);
    else early.push(e);
  };
  // A custom store is read once into memory (writes go through); an async one hydrates after start.
  const hydrate = custom
    ? cached(
        opts.storage as Store | AsyncStore,
        ["aid", "sid", "acc", "fid", "cfg", "flg"].map((k) => `${ns}${k}`),
        storageFail,
      )
    : undefined;
  let hydrated = hydrate ? hydrate.sync : true;
  let loading: Promise<void> = Promise.resolve(); // the queue's load: mirror and adoption
  const store = hydrate?.store ?? makeStore(storageKind, opts.cookieDomain, opts.cookieDays);
  // The consent choice for the server (DX-4): its own cookie, whatever `storage` is.
  const consentCookieName =
    opts.consentCookie === true ? `${ns}consent` : opts.consentCookie || undefined;
  const consentCookie = consentCookieName
    ? cookieStore(opts.cookieDomain, opts.cookieDays, true)
    : undefined;
  let consentCookieValue: string | undefined;
  // Where the offline queue lives: a store, IndexedDB, or nowhere.
  const asQueue = (k: StorageKind): { store: Store } | { idb: true } | undefined =>
    k === "indexedDB" ? { idb: true } : persistsQueue(k) ? { store: localStore() } : undefined;
  const qs = opts.queueStorage;
  const queueTarget =
    qs === false
      ? undefined
      : typeof qs === "object"
        ? { store: qs }
        : typeof qs === "string"
          ? asQueue(qs)
          : custom
            ? { store: opts.storage as Store | AsyncStore }
            : asQueue(storageKind);
  const idbQueue = queueTarget !== undefined && "idb" in queueTarget;
  const maxQueue = Math.min(opts.maxQueue ?? (idbQueue ? 5000 : 500), 20_000);
  const q = new Queue(maxQueue, `${ns}q`, { watch: dom, onError: storageFail });
  q.onOverflow = (n) =>
    reportError("queue_overflow", new Error(`the queue is full: ${n} oldest event(s) dropped`), n);
  if (queueTarget && "store" in queueTarget)
    q.use(kvBackend(`${ns}q`, queueTarget.store, storageFail));
  else if (queueTarget) {
    const attach = (b: QueueBackend) => {
      if (s.destroyed) return;
      q.use(b);
      if (q.persist) void loadQueue();
    };
    void import("./queue-idb")
      .then((m) => m.idbBackend(`${ns}q`, storageFail))
      .then(attach)
      .catch((e) => {
        // private mode or no IndexedDB: keep the queue in localStorage
        log.info("indexedDB is not available, the offline queue stays in localStorage", e);
        attach(kvBackend(`${ns}q`, localStore(), storageFail));
      });
  }
  const retry = {
    maxRetries: 10,
    baseDelayMs: 1000,
    maxDelayMs: 60_000,
    ...opts.retry,
  };
  const sessionTimeout = opts.sessionTimeoutMs ?? 30 * 60_000;
  const configKey = `${ns}cfg`;
  // The config cache can be a few KB: never in a cookie (sent with every request to the site).
  const cfgStore = hydrate ? store : persistsQueue(storageKind) ? makeStore("localStorage") : store;
  const cfgSubs = new Set<(c: RemoteConfig) => void>();
  const sentSubs = new Set<(e: WireEvent[], requestId: string) => void>();
  let anon = uuidv7();
  /** The first anonymous id this browser saw (`bv_fid`, AJ-68); only held while consent is granted. */
  let fid: string | undefined;
  let accountId: string | undefined;
  let groupId: string | undefined;
  /** What `setGroupContext` set: stamped on every later event (EV-91). */
  let groupContext: GroupContext = {};
  /** The ids `group()` set, by kind (default `account`); cleared by reset(). */
  let groupsByKind: Record<string, string> = {};
  let role: string | undefined = opts.role;
  let session = { id: uuidv7(), at: 0 };
  // utm_* of the landing URL, kept for the session (EV-21); cleared when the session rolls.
  let campaign: CampaignContext | undefined;
  let wasGranted = false;
  let quietRevoke = false; // reset() is re-reading the gate: nothing is announced for the old person
  let timerAt = 0;
  // what diagnostics() reports
  let lastError: Diagnostics["lastError"];

  // The page's own endpoint (option, proxy or region), else the default. The remote config may move
  // collection only to an origin the page allowed (DX-26): `allowedEndpoints`, default this one.
  const configured = (
    opts.endpoint ??
    (opts.region ? REGIONS[opts.region] : undefined) ??
    DEFAULT_ENDPOINT
  ).replace(/\/$/, "");
  const allowedOrigins = new Set(
    (opts.allowedEndpoints ?? [configured]).map(originOf).filter((o): o is string => !!o),
  );
  const noted = new Set<string>(); // remote endpoint values and CSP blocks already reported
  /** Reports once per distinct value and sends the internal event with the next batch (analytics consent). */
  const rejectEndpoint = (key: string, host: string, reason: "not_allowed" | "csp") => {
    if (noted.has(key)) return false;
    noted.add(key);
    queueMicrotask(() => enqueue("$sdk_endpoint_rejected", { host, reason }));
    return true;
  };
  const remoteEndpoint = (): string | undefined => {
    const r = typeof s.cfg.endpoint === "string" ? s.cfg.endpoint : undefined;
    if (!r) return undefined;
    const o = originOf(r);
    if (o && o === s.cspBlocked) return undefined;
    if (o && (allowedOrigins.has(o) || o === originOf(configured))) return r;
    if (rejectEndpoint(`ep:${r}`, hostOf(r), "not_allowed"))
      reportError("endpoint", new Error(`remote endpoint ${hostOf(r)} is not in allowedEndpoints`));
    return undefined;
  };
  const endpoint = () => (remoteEndpoint() ?? configured).replace(/\/$/, "");
  const granted = (p: Purpose = "analytics") => gate.status(p) === "granted";
  // A token handed in as a string belongs to the person it was minted for: reset() drops it (CS-14).
  // A function is asked again, so the next person's token is picked up.
  let tokenDropped = false;
  const visitorToken = (): string | undefined =>
    typeof opts.visitorToken === "function"
      ? opts.visitorToken()
      : tokenDropped
        ? undefined
        : opts.visitorToken;
  const url = (path: string) =>
    `${endpoint()}${path}?k=${encodeURIComponent(opts.propertyKey)}${opts.test ? "&test=1" : ""}`;
  const appHeaders: Record<string, string> = opts.appId ? { "X-Bivrotha-App": opts.appId } : {};
  const tr = createTransport({ opts, dom, url, appHeaders, retry, reportError });
  const batchSize = () => s.cfg.batch?.size ?? opts.batchSize ?? 20;
  const interval = () => s.cfg.batch?.intervalMs ?? opts.flushIntervalMs ?? 2000;
  // undefined = the config names an unknown purpose: fail closed, the event is never sent
  const purposeOf = (name: string): Purpose | undefined => {
    for (const [glob, p] of Object.entries(s.cfg.purposes ?? {}))
      if (matchAny([glob], name)) return canonicalPurpose(p);
    return "analytics";
  };

  function reportError(
    kind: string,
    error: unknown,
    events?: number,
    extra?: { eventIds?: string[] },
  ) {
    log.warn(kind, error);
    const d = remember(kind, error, events);
    try {
      opts.onError?.({
        kind,
        error,
        ...(events === undefined ? {} : { events }),
        ...(d.requestId ? { requestId: d.requestId } : {}),
        ...(d.status === undefined ? {} : { status: d.status }),
        ...(d.code ? { code: d.code } : {}),
        ...(extra?.eventIds ? { eventIds: extra.eventIds } : {}),
      });
    } catch (e) {
      log.error("onError threw", e);
    }
  }
  /** Keeps the latest failure for diagnostics(): the message and ids only, never an event payload. */
  function remember(kind: string, error: unknown, events?: number): NonNullable<typeof lastError> {
    const e = error as Record<string, unknown> | null | undefined;
    lastError = {
      at: new Date().toISOString(),
      kind,
      message: typeof e?.message === "string" ? e.message : String(error),
      ...(typeof e?.status === "number" ? { status: e.status } : {}),
      ...(typeof e?.code === "string" ? { code: e.code } : {}),
      ...(typeof e?.requestId === "string" && e.requestId ? { requestId: e.requestId } : {}),
      ...(events === undefined ? {} : { events }),
    };
    return lastError;
  }

  // A 421 wrong_region is remembered for the tab's session for an hour, so a new page does not probe again.
  const haltKey = `${ns}wr`;
  try {
    const kept = JSON.parse(sessionStorage.getItem(haltKey) ?? "null") as
      | (WrongRegion & { at: number; used?: string; key?: string })
      | null;
    // the record only holds for the endpoint and key it was made for: a fixed region option retries
    if (
      kept &&
      Date.now() - kept.at < 3_600_000 &&
      kept.used === endpoint() &&
      kept.key === opts.propertyKey
    ) {
      s.halted = {
        region: kept.region,
        edgeRegion: kept.edgeRegion,
        endpoint: kept.endpoint,
      };
      q.purge();
    } else sessionStorage.removeItem(haltKey);
  } catch {
    // no sessionStorage: the first 421 of this page halts it
  }

  // Last known config first, so a kill switch applies before the network answers.
  try {
    const cachedCfg = cfgStore.get(configKey);
    if (cachedCfg) {
      s.cfg = JSON.parse(cachedCfg) as RemoteConfig;
      s.cfgLoaded = true;
    }
  } catch {
    // corrupt cache: wait for the network copy
  }
  let readyResolve: () => void = () => {};
  const readyP = new Promise<void>((r) => {
    readyResolve = r;
  });
  const readyTimer = setTimeout(() => readyResolve(), 3000);
  if (opts.remoteConfig === false) readyResolve();

  // ---- the network half, loaded when first needed ----
  let dv: Delivery | undefined;
  let dvP: Promise<Delivery> | undefined;
  const load = (): Promise<Delivery> =>
    (dvP ??= import("./delivery").then((m) => {
      const d = m.createDelivery(denv);
      if (s.destroyed) d.destroy();
      return (dv = d);
    }));
  /** Runs `f` on the network half: at once when it is loaded, else when it has loaded. */
  const via = (f: (d: Delivery) => unknown) => {
    if (dv) f(dv);
    else
      void load()
        .then(f)
        .catch((e) => reportError("sdk", e));
  };
  const firstConfig = () => via((d) => d.firstConfig());

  function schedule(ms: number) {
    if (s.destroyed) return;
    // the earliest wanted send wins: a retry backoff must not wait behind a long flush interval
    if (s.timer !== undefined) {
      if (timerAt <= Date.now() + ms) return;
      clearTimeout(s.timer);
    }
    timerAt = Date.now() + ms;
    // setTimeout overflows past 2^31 ms (about 25 days) and then fires at once: flush() re-checks holdUntil
    s.timer = setTimeout(
      () => {
        s.timer = undefined;
        void flush();
      },
      Math.min(ms, 2 ** 31 - 1),
    );
  }

  function flush(o: FlushOptions = {}): Promise<FlushResult> {
    const mine = new Set(q.items.map((e) => e.eventId)); // what "delivered" waits for
    return load().then(
      (d) => d.flush(o, mine),
      (e) => {
        reportError("sdk", e);
        return { ...emptyFlush("offline"), pending: q.items.length };
      },
    );
  }

  // ---- identity and session ----
  function touchSession(): string {
    if (opts.sessionId) return opts.sessionId(); // the host app owns the id
    const now = Date.now();
    // the property's timeout (event policy) wins over the option, so client and engine agree
    const timeout = s.cfg.sessionTimeoutSeconds ? s.cfg.sessionTimeoutSeconds * 1000 : sessionTimeout;
    if (now - session.at > timeout) {
      session = { id: uuidv7(), at: now };
      campaign = undefined;
    }
    session.at = now;
    if (wasGranted) store.set(`${ns}sid`, JSON.stringify(session));
    return session.id;
  }

  /**
   * Shared-device protection (ID-4): the device remembers the accounts that signed in on it. A new
   * account beyond the cap gets a fresh anonymous id first, so the edge never links it to the
   * device's earlier accounts. 0 = no cap.
   */
  let devAccounts: string[] = [];
  function deviceAccount(id: string) {
    if (wasGranted) {
      try {
        const saved = JSON.parse(store.get(`${ns}acc`) ?? "[]");
        if (Array.isArray(saved)) devAccounts = saved.filter((x) => typeof x === "string");
      } catch {
        // corrupt: start over
      }
    }
    const cap = s.cfg.maxAccountsPerDevice ?? opts.maxAccountsPerDevice ?? 3;
    if (devAccounts.includes(id)) return;
    if (cap > 0 && devAccounts.length >= cap) {
      log.warn(`identify: more than ${cap} accounts on this device; not linking this one`);
      anon = uuidv7();
      session = { id: uuidv7(), at: 0 };
      campaign = undefined;
      if (wasGranted) store.set(`${ns}aid`, anon);
      devAccounts = devAccounts.slice(1); // the oldest is forgotten so the list stays at the cap
    }
    devAccounts.push(id);
    if (wasGranted) store.set(`${ns}acc`, JSON.stringify(devAccounts));
  }

  /** What each purpose read at the last consent change: a notice goes out only for a purpose that was granted. */
  const seen: Partial<Record<Purpose, ConsentStatus>> = {};

  /**
   * The consent.revoke notice (CS-35): sent without storage, carries no profile data. The edge turns
   * it into a revoke of this anonymous id for `purposes`, or for every purpose when none are named.
   */
  function sendRevokeNotice(purposes?: readonly Purpose[]) {
    const body = JSON.stringify({
      events: [make("consent.revoke", purposes ? { purposes: [...purposes] } : {})],
    });
    if (!tr.beacon(body, "revoke")) {
      void tr
        .http("revoke", url("/v1/batch"), {
          method: "POST",
          body,
          keepalive: true,
          headers: { ...appHeaders, ...tr.heldIdentityHeaders() },
        })
        .catch(() => {});
    }
  }

  /** Called on consent change and at init. */
  function onConsent() {
    const g = granted() && hydrated; // a custom async store has to answer first
    // regionConsent: ask the edge which policy the visitor's region has before the banner is answered
    if (
      !g &&
      opts.regionConsent &&
      opts.remoteConfig !== false &&
      rawGate.status("analytics") === "unknown"
    )
      firstConfig();
    if (g && !wasGranted) {
      wasGranted = true;
      const saved = store.get(`${ns}aid`);
      if (saved) {
        // events held before this answer carry the provisional id: they belong to the stored one
        if (saved !== anon)
          for (const e of q.items)
            if (e.subject.propertyIdScoped === anon) e.subject.propertyIdScoped = saved;
        anon = saved;
      } else store.set(`${ns}aid`, anon);
      // Kept the first time an id exists and never overwritten after: identify() and a new
      // device id (shared-device cap) leave it alone; reset() and a revoke clear it.
      fid = store.get(`${ns}fid`) ?? undefined;
      if (!fid) {
        fid = anon;
        store.set(`${ns}fid`, fid);
      }
      try {
        const sv = JSON.parse(store.get(`${ns}sid`) ?? "null");
        if (sv?.id && Date.now() - sv.at < sessionTimeout) session = sv;
      } catch {
        // no session yet
      }
      firstConfig();
      q.persist = queueTarget !== undefined;
      if (s.halted) q.purge();
      else if (q.persist) void loadQueue();
      schedule(0);
    } else if (!g && wasGranted) {
      wasGranted = false;
      q.persist = false;
      q.purge();
      for (const k of ["aid", "sid", "acc", "fid"]) store.remove(`${ns}${k}`);
      fid = undefined;
      cfgStore.remove(configKey);
      cfgStore.remove(`${ns}flg`);
      // Revoke notice: sent without storage, carries no profile data. With recordConsent it is the
      // withdrawal route (DELETE /v1/consent/self); a reset() sends none: the new anonymous id has
      // answered nothing.
      if (!opts.recordConsent && !quietRevoke) sendRevokeNotice();
    } else if (!g) {
      // never granted: keep nothing but the small in-memory buffer
      q.persist = false;
    } else {
      // still granted, some other purpose withdrawn: the edge revokes just those (CS-35)
      const withdrawn = PURPOSES.filter(
        (p) => seen[p] === "granted" && gate.status(p) === "denied",
      );
      if (withdrawn.length && !opts.recordConsent && !quietRevoke) sendRevokeNotice(withdrawn);
    }
    for (const p of PURPOSES) seen[p] = gate.status(p);
    if (
      gate.status("personalization") !== "granted" &&
      gate.status("recommendations") !== "granted"
    )
      clearVisit(ns);
    if (gate.status("analytics") === "denied")
      q.purge(); // held events are discarded on denial
    else {
      // a partial withdrawal drops only the queued events nothing is left to send for (CS-35)
      const denied = PURPOSES.filter((p) => gate.status(p) === "denied").map(wirePurpose);
      if (denied.length) q.purge(new Set(denied));
    }
    if (opts.recordConsent && !quietRevoke) via((d) => d.record());
    if (consentCookie && consentCookieName) {
      const v = PURPOSES.filter((p) => granted(p)).join(",");
      if (v !== consentCookieValue) {
        consentCookieValue = v;
        if (v) consentCookie.set(consentCookieName, v);
        else consentCookie.remove(consentCookieName);
      }
    }
    notifyConsent();
  }

  /** Mirrors the memory queue to storage and adopts the leftovers of tabs that are gone. */
  function loadQueue(): Promise<void> {
    loading = q
      .load()
      .then(() => {
        if (q.items.length > 0 && granted() && !s.destroyed) schedule(0);
      })
      .catch(storageFail);
    return loading;
  }

  function notifyConsent() {
    try {
      opts.onConsentChange?.(consent());
    } catch (e) {
      reportError("hook", e);
    }
  }

  const consent = (): Record<Purpose, ConsentStatus> =>
    Object.fromEntries(PURPOSES.map((p) => [p, gate.status(p)])) as Record<Purpose, ConsentStatus>;

  /** utm_* and community of the current URL, remembered for the session; undefined when none was ever seen. */
  function campaignOf(): CampaignContext | undefined {
    if (!dom) return campaign;
    const qs = new URLSearchParams(location.search);
    const found: CampaignContext = {};
    for (const [k, v] of [
      ["source", "utm_source"],
      ["medium", "utm_medium"],
      ["name", "utm_campaign"],
      ["term", "utm_term"],
      ["content", "utm_content"],
      ["community", "community"],
    ] as const) {
      const x = qs.get(v);
      if (x) found[k] = x.slice(0, 128);
    }
    if (Object.keys(found).length) campaign = found;
    return campaign;
  }

  /** Where the event happened: the page's URL, referrer and language; in a worker only language and time zone. */
  function surroundings(): WireEvent["context"] {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (dom)
      return {
        pageUrl: location.href,
        referrer: document.referrer,
        locale: navigator.language,
        timezone,
      };
    const locale = typeof navigator !== "undefined" ? navigator.language : undefined;
    return { ...(locale ? { locale } : {}), timezone };
  }

  /** The `context` option's fields; a throwing hook is reported and the event goes without them. */
  function extraContext(): Partial<WireEvent["context"]> {
    if (!opts.context) return {};
    try {
      return opts.context() ?? {};
    } catch (e) {
      reportError("hook", e);
      return {};
    }
  }

  function make(
    eventName: string,
    attributes: Attrs,
    to?: TrackOptions & IdentifyOptions,
  ): WireEvent {
    const sessionId = touchSession();
    // `$session_id` stays for one more minor version for consumers that read the attribute; the
    // edge and engine read context.sessionId first.
    const attrs: Attrs = { ...attributes, $session_id: sessionId };
    const landing = campaignOf();
    const pin = to?.schemaVersion ?? opts.schemaVersions?.[eventName];
    if (groupId !== undefined) attrs.$group_id = groupId;
    if (typeof to?.dedupeId === "string" && to.dedupeId && to.dedupeId.length <= 256)
      attrs.$dedupe_id = to.dedupeId; // IN-37
    // per call, then setGroupContext, then init, then group()
    const group = to?.groupId ?? groupContext.groupId ?? opts.groupId ?? groupId;
    const named = { ...opts.groups, ...groupContext.groups, ...to?.groups };
    const p = purposeOf(eventName) ?? "analytics"; // unknown purposes are filtered before send
    const tp = eventTraceparent(opts); // DX-107: asked once per event
    return {
      eventId: uuidv7(),
      eventName,
      ...(pin !== undefined && Number.isInteger(pin) && pin > 0 ? { schemaVersion: pin } : {}),
      ...(to?.dedupeKey ? { dedupeKey: to.dedupeKey } : {}),
      occurredAt: new Date().toISOString(),
      subject: accountId ? { propertyIdScoped: anon, accountId } : { propertyIdScoped: anon },
      // the edge rejects events without a purpose; sent only after that purpose's consent
      purposes: p === "analytics" ? [wirePurpose(p)] : [wirePurpose("analytics"), wirePurpose(p)],
      context: {
        ...surroundings(),
        ...extraContext(),
        surface: opts.surface ?? (dom ? "web" : "worker"),
        sessionId,
        ...(to?.surface ? { surface: to.surface } : {}),
        ...(opts.app ? { app: opts.app } : {}),
        ...(landing ? { campaign: landing } : {}),
        ...((to?.role ?? role) ? { role: (to?.role ?? role) as string } : {}),
        ...(to?.forSelf !== undefined ? { forSelf: to.forSelf } : {}),
        ...(to?.recipient ? { recipient: to.recipient } : {}),
        ...(to?.wearer ? { wearer: to.wearer } : {}),
      },
      ...(group ? { groupId: group } : {}),
      ...(Object.keys(named).length ? { groups: named } : {}),
      attributes: attrs,
      ...(to?.setOnce ? { $setOnce: to.setOnce } : {}),
      ...(to?.inc ? { $inc: to.inc } : {}),
      ...(to?.append ? { $append: to.append } : {}),
      ...(to?.remove ? { $remove: to.remove } : {}),
      ...(to?.unset ? { $unset: to.unset } : {}),
      ...(to?.scope === "property" ? { scope: "property" as const } : {}),
      ...(to?.excludeFrom?.length ? { excludeFrom: to.excludeFrom } : {}),
      provenance: { sdk: SDK_NAME, sdkVersion: SDK_VERSION },
      ...(tp ? { traceparent: tp } : {}),
      ...(opts.test ? { test: true } : {}),
      ...((to?.actor ?? opts.actor) ? { actor: to?.actor ?? opts.actor } : {}),
    };
  }

  function enqueue(name: string, attrs: Attrs, to?: TrackOptions & IdentifyOptions) {
    // the visit recommend() attaches (RC-67): only what a visitor who allows personalization or recommendations did
    if (
      !s.destroyed &&
      (gate.status("personalization") === "granted" || gate.status("recommendations") === "granted")
    )
      noteVisit(ns, name, attrs);
    if (s.destroyed || s.halted || gate.status("analytics") === "denied") return; // denied: drop outright
    if (s.cfg.enabled === false) return; // kill switch: not even held
    // unknown: hold in memory only (no storage, no network) until a decision arrives
    q.push(make(name, attrs, to));
    if (granted() && q.items.length >= batchSize()) void flush();
    else if (granted()) schedule(interval());
  }

  setUp = true;
  for (const e of early) reportError("storage", e);
  // An async custom store answers after start: events tracked meanwhile are held in memory, the
  // consent answer is read again once the stored ids are in, and the stored config copy is used.
  const hydration: Promise<void> =
    hydrate && !hydrate.sync
      ? hydrate.ready.then(() => {
          hydrated = true;
          if (s.destroyed) return;
          try {
            const c = cfgStore.get(configKey);
            if (c && !s.cfgLoaded) {
              s.cfg = JSON.parse(c) as RemoteConfig;
              s.cfgLoaded = true;
            }
          } catch {
            // corrupt cache: wait for the network copy
          }
          onConsent();
        })
      : Promise.resolve();
  const denv: DeliveryEnv = {
    opts,
    dom,
    s,
    q,
    log,
    gate,
    ns,
    configured,
    retry,
    appHeaders,
    tr,
    cfgStore,
    configKey,
    cfgSubs,
    sentSubs,
    noted,
    endpoint,
    url,
    granted,
    anon: () => anon,
    visitorToken,
    reportError,
    remember,
    batchSize,
    interval,
    purposeOf,
    onConsent,
    readyDone: () => readyResolve(),
    preflight: async () => {
      if (!hydrated) await hydration; // a custom async store is read before anything is sent
      await loading; // and what an earlier tab left is in the queue
    },
    schedule,
    rejectEndpoint,
  };
  const unsub = gate.subscribe(onConsent);
  gate.bind?.({ read: () => load().then((d) => d.readStored()) });
  onConsent();

  let stopHandoff: (() => void) | undefined;
  const client: Client = {
    track: (name, attrs = {}, to) => enqueue(name, attrs, to),
    identify: (ids, traits: Attrs = {}, o) => {
      if (o?.scope !== undefined && o.scope !== "org" && o.scope !== "property")
        throw new RangeError('identify: scope is "org" or "property"');
      if (ids.accountId !== accountId) deviceAccount(ids.accountId);
      accountId = ids.accountId;
      enqueue("identify", traits, o);
      gate.refresh?.(); // a stored-consent gate reads the signed-in person's answers again
    },
    alias: (previousId) => enqueue("alias", { previousId }),
    group: (id, traits = {}, o) => {
      groupId = id;
      const kind = typeof traits.kind === "string" && traits.kind ? traits.kind : "account";
      groupsByKind = { ...groupsByKind, [kind]: id };
      enqueue("group", { ...traits, groupId: id }, o);
    },
    trait: (t) => enqueue("trait", t),
    getAnonymousId: () => anon,
    setAnonymousId(id) {
      if (!id) return;
      anon = id;
      if (wasGranted) store.set(`${ns}aid`, anon);
    },
    getAccountId: () => accountId,
    flush,
    droppedExpired: () => s.expired,
    status: () => (s.halted ? "wrong_region" : "ok"),
    wrongRegion: () => s.halted,
    ready: () => Promise.all([hydration, readyP]).then(() => loading),
    config: () => s.cfg,
    sdkStatus: () => sdkStatusOf(s.cfg, SDK_NAME, SDK_VERSION),
    onConfig(fn) {
      cfgSubs.add(fn);
      return () => cfgSubs.delete(fn);
    },
    consent,
    onSent(fn) {
      sentSubs.add(fn);
      return () => sentSubs.delete(fn);
    },
    log,
    reportError,
    setRole(r) {
      role = r || undefined;
    },
    diagnostics: () => ({
      sdkVersion: SDK_VERSION,
      endpoint: endpoint(),
      propertyKey: opts.propertyKey,
      name: opts.name ?? "",
      disabled: false,
      test: opts.test === true,
      consent: consent(),
      anonymousId: granted() ? anon : null,
      identified: accountId !== undefined,
      online: typeof navigator === "undefined" || navigator.onLine !== false,
      storage: custom ? "custom" : storageKind,
      queue: {
        length: q.items.length,
        max: maxQueue,
        persisted: q.persist,
        sending: s.sending,
        consecutiveFailures: s.failures,
        ...(s.nextRetryAt !== undefined && s.failures > 0
          ? { nextRetryAt: new Date(s.nextRetryAt).toISOString() }
          : {}),
      },
      ...(s.lastSend ? { lastSend: { ...s.lastSend } } : {}),
      ...(lastError ? { lastError: { ...lastError } } : {}),
      config: {
        loaded: s.cfgLoaded,
        ...(s.etag ? { etag: s.etag } : {}),
        ...(s.cfgFetchedAt ? { fetchedAt: s.cfgFetchedAt } : {}),
        enabled: s.cfg.enabled !== false,
      },
    }),
    setGroupContext(ctx) {
      groupContext = ctx ? { ...ctx } : {};
    },
    reset() {
      // CS-79: the old anonymous id's visitor tokens stop working. Fire and forget: reset never waits
      // on the network, and the token expires on its own if this call is lost.
      const vt = visitorToken();
      if (vt && granted()) {
        fetch(url("/v1/visitor-tokens/revoke"), {
          method: "POST",
          keepalive: true,
          headers: {
            ...appHeaders,
            "content-type": "application/json",
            "x-bivrotha-visitor": vt,
          },
          body: JSON.stringify({ subject: anon }),
        }).catch(() => {});
      }
      accountId = undefined;
      groupId = undefined;
      groupsByKind = {};
      role = opts.role;
      anon = uuidv7();
      session = { id: uuidv7(), at: 0 };
      campaign = undefined;
      q.purge();
      if (wasGranted) store.set(`${ns}aid`, anon);
      else store.remove(`${ns}aid`);
      store.remove(`${ns}sid`);
      // a new person on this device: their first id is the new anonymous id
      fid = wasGranted ? anon : undefined;
      if (fid) store.set(`${ns}fid`, fid);
      else store.remove(`${ns}fid`);
      cfgStore.remove(`${ns}flg`);
      // CS-14: the next person starts with nothing: the stored-consent gate is emptied, a static
      // visitor token goes with the old person, and the gate is read again so storage written under
      // the old answers is removed if nothing grants any more. onConsentChange fires either way.
      gate.clear?.();
      tokenDropped = true;
      tr.heldIdentity = undefined; // the next person's token is asked for
      dv?.forget(); // the write proof and the recorded answer of the old person
      quietRevoke = true;
      try {
        onConsent();
      } finally {
        quietRevoke = false;
      }
      // only the revoke notice is skipped: a CMP that still answers is written for the new person
      if (opts.recordConsent) via((d) => d.record());
    },
    flagCache: {
      get: () => (wasGranted ? cfgStore.get(`${ns}flg`) : null),
      set: (v) => {
        if (wasGranted) cfgStore.set(`${ns}flg`, v);
      },
    },
    featuresCtx: () => ({
      endpoint: endpoint(),
      propertyKey: opts.propertyKey,
      version: SDK_VERSION,
      ...(opts.recommendTimeoutMs === undefined
        ? {}
        : { recommendTimeoutMs: opts.recommendTimeoutMs }),
      ...(opts.recommendLocale === undefined ? {} : { recommendLocale: opts.recommendLocale }),
      ...(opts.throwOnError === undefined ? {} : { throwOnError: opts.throwOnError }),
      reportError,
      visitEvents: () => readVisit(ns),
      gate,
      test: opts.test === true,
      subject: () => (granted() ? anon : undefined),
      stickyId: () => (granted() ? (accountId ?? anon) : undefined),
      firstSeenId: () => (granted() ? fid : undefined),
      groups: () => ({
        ...(opts.groupId ? { account: opts.groupId } : {}),
        ...groupsByKind,
      }),
      http: (op, u, init) => tr.http(op, u, init),
      injected: opts.fetch !== undefined,
      visitorToken,
    }),
    destroy() {
      s.destroyed = true;
      release();
      unsub();
      gate.unbind?.();
      dv?.destroy();
      q.release(); // what is still queued stays stored for the next tab or instance
      if (s.timer !== undefined) clearTimeout(s.timer);
      clearTimeout(readyTimer);
      s.timer = undefined;
      cfgSubs.clear();
      sentSubs.clear();
      stopHandoff?.();
      stopHandoff = undefined;
    },
  };
  const handoff = opts.handoff;
  if (handoff?.domains?.length)
    // a chunk of its own: pages without the option never load it
    void Promise.all([import("../plugins/handoff"), import("../consent/adapters")]).then(
      ([h, a]) => {
        if (s.destroyed) return;
        stopHandoff = h.startHandoff(
          {
            endpoint,
            propertyKey: opts.propertyKey,
            test: opts.test === true,
            ...(opts.appId ? { appId: opts.appId } : {}),
            gate,
            subject: () => (granted() ? anon : undefined),
            log,
            tcfPurposes: () => a.tcfPurposeConsents(),
          },
          handoff,
        );
      },
    );
  return client;
}
