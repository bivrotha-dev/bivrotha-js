import { ALL_PURPOSES, setDntPolicy, setGpcPolicy } from "../consent/gate";
import type { HandoffOptions } from "../plugins/handoff";
import { resolveGate } from "./consent";
import { BivrothaError } from "./errors";
import { PURPOSES } from "./purpose";
import type {
  Attrs,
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
  TrackOptions,
  WireEvent,
  WrongRegion,
} from "./types";
import { uuidv7 } from "./uuid";
import type { VisitEvent } from "./visit";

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

export type FeaturesCtx = ReturnType<Client["featuresCtx"]>;

/** Where and when a call was made, taken at the call: a call that waits for the client's code keeps it. */
export interface Snap {
  t: number;
  u?: string;
  r?: string;
}

/** The client proper (`./client-core`): the Client, and the event calls take the `Snap` of a call that waited. */
export interface Core extends Client {
  track(name: string, attrs?: Attrs, options?: TrackOptions, at?: Snap): void;
  identify(
    ids: { accountId: string },
    traits?: RegisteredTraits,
    options?: IdentifyOptions,
    at?: Snap,
  ): void;
  alias(previousId: string, at?: Snap): void;
  group(groupId: string, traits?: Attrs, options?: SendOptions, at?: Snap): void;
  trait(traits: RegisteredTraits, at?: Snap): void;
}

/** What this module hands the client proper: the checks and the consent gate are done here. */
export interface CoreCtx {
  log: Logger;
  rawGate: ConsentGate;
  dom: boolean;
  /** The ids; the anonymous id exists from the start, so `getAnonymousId()` never waits. */
  v: { anon: string };
  cfgSubs: Set<(c: RemoteConfig) => void>;
  sentSubs: Set<(e: WireEvent[], requestId: string) => void>;
  /** Gives the instance name back (destroy). */
  release(): void;
}

/** How the client proper is reached: linked in (`now`, the full build), or loaded after start (`load`, the core entry). */
export interface CoreLink {
  now?: { createCore(opts: InitOptions, ctx: CoreCtx): Core };
  load?: () => Promise<{ createCore(opts: InitOptions, ctx: CoreCtx): Core }>;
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

export const emptyFlush = (reason: FlushResult["reason"] = "disabled"): FlushResult => ({
  accepted: 0,
  quarantined: 0,
  rejected: 0,
  receipts: [],
  requestIds: [],
  sent: 0,
  pending: 0,
  ...(reason ? { reason } : {}),
});

/** `sdkStatus()` until a remote config has been read (the version rules are in ./rules, loaded with it). */
export const okStatus = (): SdkStatus => ({
  name: SDK_NAME,
  version: SDK_VERSION,
  status: "ok",
  minSupported: null,
  recommended: null,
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
    sdkStatus: okStatus,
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
 * This module is what a page needs at once: the checks of the options, the consent gate and the
 * calls. The client proper (the queue, storage, the event builder, the consent transitions, the
 * send timer) is `./client-core`: linked in for the full build, loaded right after start by the
 * core entry. A call made before it has loaded waits (with the time and page it was made at) and
 * runs, in order, when it has. The network half is `./delivery`, loaded by the client proper.
 */
export function createClientBase(
  opts: InitOptions,
  env: ClientEnv | undefined,
  link: CoreLink,
): Client {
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
  const rawGate = resolveGate(opts.consent, opts.consentCategoryMap);
  const v = { anon: uuidv7() };
  const cfgSubs = new Set<(c: RemoteConfig) => void>();
  const sentSubs = new Set<(e: WireEvent[], requestId: string) => void>();
  let x: Core | undefined;
  let loading: Promise<unknown> | undefined;
  let gone = false;
  const waiting: ((c: Core) => void)[] = [];
  const born = (m: { createCore(o: InitOptions, c: CoreCtx): Core }) => {
    x = m.createCore(opts, { log, rawGate, dom, v, cfgSubs, sentSubs, release });
    for (const f of waiting.splice(0)) f(x);
  };
  if (link.now) born(link.now);
  else
    loading = link.load?.().then(
      (m) => {
        if (!gone) born(m);
      },
      (e) => log.error("the client could not be loaded", e),
    );
  const snap = (): Snap =>
    dom ? { t: Date.now(), u: location.href, r: document.referrer } : { t: Date.now() };
  /** Runs `f` on the client proper: at once when it is there, else when it has loaded (in order). */
  const run = (f: (c: Core) => void) => (x ? f(x) : void waiting.push(f));
  /** The same for an event call, with the time and page of the call. */
  const at = (f: (c: Core, s: Snap) => void) => {
    if (x) f(x, undefined as unknown as Snap);
    else {
      const s = snap();
      waiting.push((c) => f(c, s));
    }
  };
  const later = <T>(f: (c: Core) => T): Promise<T> =>
    new Promise((resolve) => run((c) => resolve(f(c))));
  const need = <T>(f: (c: Core) => T): T => {
    if (!x) throw new Error("bivrotha: not ready yet; await ready() first");
    return f(x);
  };
  const client: Client = {
    track: (name, attrs, to) => at((c, s) => c.track(name, attrs, to, s)),
    identify: (ids, traits, o) => {
      if (o?.scope !== undefined && o.scope !== "org" && o.scope !== "property")
        throw new RangeError('identify: scope is "org" or "property"');
      at((c, s) => c.identify(ids, traits, o, s));
    },
    alias: (previousId) => at((c, s) => c.alias(previousId, s)),
    group: (id, traits, o) => at((c, s) => c.group(id, traits, o, s)),
    trait: (t) => at((c, s) => c.trait(t, s)),
    getAnonymousId: () => (x ? x.getAnonymousId() : v.anon),
    setAnonymousId: (id) => {
      if (x) x.setAnonymousId(id);
      else if (id) v.anon = id;
    },
    getAccountId: () => x?.getAccountId(),
    flush: (o) => (x ? x.flush(o) : later((c) => c.flush(o)).then((p) => p)),
    droppedExpired: () => x?.droppedExpired() ?? 0,
    status: () => x?.status() ?? "ok",
    wrongRegion: () => x?.wrongRegion(),
    ready: () => (x ? x.ready() : Promise.resolve(loading).then(() => x?.ready())),
    config: () => x?.config() ?? {},
    sdkStatus: () => x?.sdkStatus() ?? okStatus(),
    onConfig(fn) {
      cfgSubs.add(fn);
      return () => cfgSubs.delete(fn);
    },
    consent: () =>
      x
        ? x.consent()
        : (Object.fromEntries(PURPOSES.map((p) => [p, rawGate.status(p)])) as Record<
            Purpose,
            ConsentStatus
          >),
    onSent(fn) {
      sentSubs.add(fn);
      return () => sentSubs.delete(fn);
    },
    log,
    reportError: (kind, error, events, extra) =>
      run((c) => c.reportError(kind, error, events, extra)),
    setRole: (r) => run((c) => c.setRole(r)),
    setGroupContext: (ctx) => run((c) => c.setGroupContext(ctx)),
    reset: () => run((c) => c.reset()),
    diagnostics: () => need((c) => c.diagnostics()),
    featuresCtx: () => need((c) => c.featuresCtx()),
    flagCache: {
      get: () => x?.flagCache.get() ?? null,
      set: (val) => x?.flagCache.set(val),
    },
    destroy() {
      gone = true;
      if (x) x.destroy();
      else release();
    },
  };
  return client;
}
