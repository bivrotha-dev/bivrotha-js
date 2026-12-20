import type { Purpose } from "./purpose";
import type { REGIONS } from "./routes.gen";
import type { AsyncStore, Store } from "./storage";

export type { Purpose } from "./purpose";
/** A region of the generated REGIONS table (sdk/surface.json "regions"). */
export type Region = keyof typeof REGIONS;
export type ConsentStatus = "granted" | "denied" | "unknown";

/** Consent gate. Anything but "granted" means no storage write and no network. */
export interface ConsentGate {
  status(purpose: Purpose): ConsentStatus;
  subscribe(fn: () => void): () => void;
  /**
   * Only a gate fed by the consent stored for the signed-in person (`storedConsent()`, CS-12): the
   * client hands it a way to read that consent, calls `refresh()` after `identify()` and `clear()`
   * on `reset()`, and `unbind()` on `destroy()`. A CMP gate has none of these.
   */
  bind?(source: StoredConsentSource): void;
  refresh?(): void;
  clear?(): void;
  unbind?(): void;
}

/** The consent section of the visitor's profile document (browser form): what is granted and denied. */
export interface StoredConsent {
  purposes?: string[];
  denied?: string[];
}

/** How a stored-consent gate reads the visitor's stored consent; undefined = could not be read (stays unknown). */
export interface StoredConsentSource {
  read(): Promise<StoredConsent | undefined>;
}

export type Attrs = Record<string, unknown>;

/**
 * Map of event name to its attribute shape, e.g. generated from the tracking plan
 * (`bivrotha generate --live --format ts`). Set it once for the whole app through `Register`,
 * or pass it as `createInstance<MyEvents>()`, so a wrong event name or field fails at compile time.
 */
export type EventMap = Record<string, Attrs>;
/** Loose map used when no tracking plan is given: any name, any attributes. */
export type AnyEvents = Record<string, Attrs>;

/**
 * The one place an app declares its tracking plan and flags. Empty here; a generated file merges
 * into it (`bivrotha generate --live --format ts-augment`, `bivrotha generate flags`):
 *
 *     declare module "@bivrotha/sdk" {
 *       interface Register { events: Events; flags: Flags }
 *     }
 *
 * After that `track`, `useTrack`, plugins, `flag` and `flagValue` are typed with no type parameter.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by declaration merging in the app
export interface Register {}

/** The event map of `Register`, or any name with any attributes when the app declares none. */
export type RegisteredEvents = Register extends { events: infer E extends EventMap } ? E : EventMap;

/**
 * The traits of `Register` (the trait plan, `bivrotha generate`), or any attributes when the app
 * declares none. Names starting with `$` (`$set`, `$inc` ...) are operators and are never checked.
 */
export type RegisteredTraits = Register extends { traits: infer T extends object }
  ? T & { [operator: `$${string}`]: unknown }
  : Attrs;

/** What a flag resolves to: its variant keys and the type of its value. */
export interface FlagShape {
  variant: string;
  value: unknown;
}
/** The flags of `Register`, or any key when the app declares none. */
export type RegisteredFlags = Register extends { flags: infer F } ? F : Record<string, FlagShape>;
/** A flag key: the keys of `Register["flags"]`, or any string. */
export type FlagKey = keyof RegisteredFlags & string;
/** Flag keys the app declared; `never` without `Register["flags"]`. */
export type DeclaredFlagKey = Register extends { flags: infer F } ? keyof F & string : never;
/** Any key while the app declares no flags; `never` once it does, so every key is checked. */
export type UndeclaredFlagKey = Register extends { flags: unknown } ? never : string;
type Variant<F> = F extends { variant: infer V extends string } ? V : string;
type Value<F> = F extends { value: infer V } ? V : unknown;
/** The variant keys of flag `K`. */
export type FlagVariant<K extends FlagKey> = Variant<RegisteredFlags[K]>;
/** The value type of flag `K`. */
export type FlagValue<K extends FlagKey> = Value<RegisteredFlags[K]>;

/**
 * The aggregates an event can be kept out of (MK-104): popularity (trending, popular,
 * popular_in_segment, viewed_together), co_purchase, reputation (computed traits and the counters
 * audiences read), lookalike_outcomes and predictions. The event is still stored and stays in the
 * person's own history.
 */
export type ExcludeFrom =
  | "popularity"
  | "co_purchase"
  | "reputation"
  | "lookalike_outcomes"
  | "predictions";

/** Who caused an event: the `kind` of actor, with its own `id` and who it acted `onBehalfOf`. */
export type ActorKind = "person" | "staff" | "system" | "automation" | "agent";
export interface Actor {
  kind: ActorKind;
  /** The actor's own id (a staff member, an agent); at most 128 bytes. */
  id?: string;
  /** The account or profile the actor acted for. */
  onBehalfOf?: string;
}

/** Per-call options of `track`, `identify` and `group`. */
export interface SendOptions {
  /**
   * Who caused this event, in place of the client's `actor` option. An event with no actor is by a
   * person; events by staff, system, automation or agent actors do not count as the visitor's
   * own activity (last seen, sessions, frequency).
   */
  actor?: Actor;
}

/** A trait value an operator takes: a string up to 1024 characters, a number or a boolean. */
export type TraitScalar = string | number | boolean;

/**
 * Trait operators (EV-74) of `identify`. Within one call they apply after the plain traits, in the
 * order setOnce, inc, append, remove, unset; one key may be named by one operator. Each applies
 * once per event id, so a retry never counts twice.
 */
export interface TraitOps {
  /** Set a trait only when it has no value yet. */
  setOnce?: Record<string, TraitScalar | TraitScalar[]>;
  /** Add a number to a trait (a missing trait counts as 0). */
  inc?: Record<string, number>;
  /** Add values to a list trait, as a set (up to 100 values). */
  append?: Record<string, TraitScalar | TraitScalar[]>;
  /** Take values out of a list trait. */
  remove?: Record<string, TraitScalar | TraitScalar[]>;
  /** Remove traits (the same as sending null for each). */
  unset?: string[];
  /**
   * Who the write is for (EV-76). `"org"` (default): the value is the person's, read from any
   * property. `"property"`: it belongs to this property; other properties and the org-wide read
   * never show it. A property keeps one value per trait key.
   * @since unreleased
   */
  scope?: TraitScope;
}

/**
 * Who a trait write is for; see {@link TraitOps.scope}.
 * @since unreleased
 */
export type TraitScope = "org" | "property";

/** Per-call options of `identify`: the send options plus the trait operators. */
export interface IdentifyOptions extends SendOptions, TraitOps {}

/** Who an event was about, when not the person themselves (`context.recipient`). */
export type Recipient =
  | "partner"
  | "children"
  | "parents"
  | "friends"
  | "colleagues"
  | "pets"
  | "clients";

/** Per-call options of `track`. */
/** What `setGroupContext` stamps on every later event (EV-91). */
export interface GroupContext {
  /** The group every event is about unless a call names another. */
  groupId?: string;
  /** The groups every event is about, one per kind. */
  groups?: Record<string, string>;
}

export interface TrackOptions extends SendOptions {
  /** The capacity the person acted in (`context.role`): seller, buyer, staff. Overrides `setRole` and `init`. */
  role?: string;
  /**
   * false: the event is about someone else (a gift, a child's shoes). It builds no size or body
   * interest for the person and counts at half weight for taste. Sent as `context.forSelf`.
   */
  forSelf?: boolean;
  /** Whom it was for (`context.recipient`). */
  recipient?: Recipient;
  /** The id of one of the person's wearers (`context.wearer`): the event builds that wearer's sizes. */
  wearer?: string;
  /**
   * The group (store, team, account) this event is about, 1-256 characters; overrides the
   * `groupId` of `init`. It is a label: it does not add the visitor to the group.
   */
  groupId?: string;
  /**
   * Every group this event is about, one per kind: `{ store: "981", business: "12" }` (at most 8
   * kinds; a kind is a lower-case word, an id 1 to 256 characters). Merged over the `groups` of
   * `init` and `setGroupContext`, per kind. Analytics group by `group:<kind>`. A label: it does not
   * add the visitor to the group.
   */
  groups?: Record<string, string>;
  /** Keep this event out of these aggregates (MK-104). */
  excludeFrom?: ExcludeFrom[];
  /**
   * Major version of your registered schema for this event to validate against (EV-56). Omit or 0:
   * the latest active version. Overrides `InitOptions.schemaVersions` for this call.
   */
  schemaVersion?: number;
  /**
   * One fact, one event whichever system reports it (EV-18): the first event of the property with
   * this key and event name is stored, later ones come back `duplicate` with reason `dedupe_key`,
   * whatever their eventId. 1 to 256 characters.
   */
  dedupeKey?: string;
  /**
   * The id your page's ad pixel gives the same conversion (Meta's `eventID`, TikTok's `event_id`):
   * the ad destinations send it as the event id instead of the Bivrotha event id, so the platform
   * counts the browser event and the server event once. 1 to 256 characters; anything else is
   * ignored. Sent as `attributes.$dedupe_id`.
   *
   * @since unreleased
   */
  dedupeId?: string;
  /** Where this event happened (`context.surface`), in place of the `surface` of `init`. */
  surface?: string;
}

/** `track` checked against the event map: unknown names and wrong fields fail at compile time. */
export type TrackFn<E extends EventMap> = <K extends keyof E & string>(
  name: K,
  ...rest: Partial<E[K]> extends E[K]
    ? [attrs?: E[K], opts?: TrackOptions]
    : [attrs: E[K], opts?: TrackOptions]
) => void;

/**
 * An event's JSON Schema as the registry stores it (the subset the edge validates), in the shape
 * `bivrotha generate --validators` writes. Read-only so an `as const` object is accepted.
 */
export interface EventSchema {
  readonly type?: string;
  readonly properties?: { readonly [field: string]: EventSchema };
  readonly required?: readonly string[];
  readonly items?: EventSchema;
  readonly enum?: readonly (string | number)[];
  readonly additionalProperties?: boolean;
}

export type Transport = "fetch" | "beacon" | "image";
/**
 * Where the anonymous id, session and offline queue live once analytics consent is granted.
 * cookie: anonymous id in a first-party cookie (set `cookieDomain` to share it across subdomains),
 * queue in localStorage. localStorage: both in localStorage. indexedDB: identity in localStorage,
 * the offline queue in IndexedDB (one record per event; room for 5000 events by default).
 * memory / none: nothing persisted; a new anonymous id per page load.
 */
export type StorageKind = "cookie" | "localStorage" | "indexedDB" | "memory" | "none";
export type LogLevel = "silent" | "error" | "warn" | "info" | "debug";

export interface Logger {
  error(...a: unknown[]): void;
  warn(...a: unknown[]): void;
  info(...a: unknown[]): void;
  debug(...a: unknown[]): void;
}

export interface RetryPolicy {
  /** Consecutive failed sends of one batch before it is dropped. Default 10; 0 = never drop. */
  maxRetries?: number;
  /** First backoff in ms (doubles each failure, full jitter). Default 1000. */
  baseDelayMs?: number;
  /** Backoff ceiling in ms. Default 60000. */
  maxDelayMs?: number;
}

/** What `onError` receives. */
export interface SdkError {
  /**
   * send | config | flags | features | recommend | plugin | hook | wrong_region | endpoint | csp |
   * storage | queue_overflow.
   * `storage`: a custom `storage` or `queueStorage` threw or rejected (quota, a closed database).
   * `queue_overflow`: the queue was full and dropped its oldest events; `events` is how many, reported
   * once per flush window.
   * `endpoint`: the remote config named an endpoint outside `allowedEndpoints`; the configured one
   * stays. `csp`: the page's Content-Security-Policy blocked a request to the endpoint or the SDK
   * script (`error` is `{ directive, blockedURI }`).
   */
  kind: string;
  error: unknown;
  /** Number of events affected, when known. */
  events?: number;
  /** `wrong_region`: the region the property's data is pinned to (use it as the `region` option). */
  region?: string;
  /** `wrong_region`: that region's edge base URL. Informational: the SDK never follows it. */
  endpoint?: string;
  /** The request id of the failed call (the edge's answer, else the id this client sent). */
  requestId?: string;
  /** HTTP status of the failed call, when there was an answer. */
  status?: number;
  /** The edge's error code (the body's `error`), when there was an answer. */
  code?: string;
  /** Ids of the events the failure dropped, for a failed send. */
  eventIds?: string[];
}

/**
 * Receipt `status` values: the edge's (`Receipts` of POST /v1/batch) plus what the SDK decides itself.
 * @since unreleased
 */
export type ReceiptStatus =
  | "accepted"
  | "quarantined"
  | "rejected"
  | "duplicate"
  | "test"
  | "anonymous"
  | "sampled"
  | "overBudget"
  /** removed in the browser before sending (a remote rule, sampling, no consent for its purpose, `beforeSend`) or lost after the retries; `reason` says why */
  | "dropped"
  /** sent, but this transport (beacon, image) gets no answer */
  | "unknown";

/**
 * What happened to one event: one per event of the flush, in send order.
 * @since unreleased
 */
export interface Receipt {
  eventId: string;
  status: ReceiptStatus;
  /** Why, for any status but `accepted`: the edge's code (`schema_rejected`, `bot:<rule>`) or the SDK's (`rule`, `sampled`, `no_consent`, `before_send`, `max_retries`). */
  reason?: string;
  /** The rule paths behind a `rejected` or `quarantined` receipt. */
  fields?: { path: string; rule: string; message?: string }[];
  /** The request that carried the event (the edge's `X-Request-Id`); look it up in the request log. */
  requestId?: string;
}

/**
 * What `flush()` resolves with. The counters are the receipts by status (`accepted`, `quarantined`
 * and `rejected` are the edge's; `test`, `duplicate` and the rest are only in `receipts`).
 * @since unreleased
 */
export interface FlushResult {
  accepted: number;
  quarantined: number;
  rejected: number;
  receipts: Receipt[];
  /** The request id of every batch this flush sent. */
  requestIds: string[];
  /** Events sent by this flush: `receipts.length`. */
  sent: number;
  /** Events still queued when it returned. */
  pending: number;
  /** Why it returned with nothing sent or with work left. */
  reason?: "no_consent" | "offline" | "timeout" | "disabled";
}

/**
 * Options of `flush()`.
 * @since unreleased
 */
export interface FlushOptions {
  /**
   * `"sent"` (default): hand the queue to the transport and return what that send's answer said.
   * `"delivered"`: use fetch, wait until every event queued now has the edge's answer (or `timeoutMs`).
   * @since unreleased
   */
  wait?: "sent" | "delivered";
  /**
   * `wait: "delivered"` only: the longest to wait, in ms. Default 5000.
   * @since unreleased
   */
  timeoutMs?: number;
}

/**
 * What `diagnostics()` returns: a read of the client's state; no network, no storage write, no event payloads.
 * @since unreleased
 */
export interface Diagnostics {
  sdkVersion: string;
  endpoint: string;
  propertyKey: string;
  name: string;
  disabled: boolean;
  test: boolean;
  consent: Record<Purpose, ConsentStatus>;
  /** null unless analytics is granted */
  anonymousId: string | null;
  identified: boolean;
  online: boolean;
  /** `"custom"` when `storage` is a Store or AsyncStore object. */
  storage: StorageKind | "custom";
  queue: {
    length: number;
    max: number;
    persisted: boolean;
    sending: boolean;
    consecutiveFailures: number;
    nextRetryAt?: string;
  };
  lastSend?: {
    at: string;
    events: number;
    requestId?: string;
    accepted?: number;
    quarantined?: number;
    rejected?: number;
  };
  lastError?: {
    at: string;
    kind: string;
    message: string;
    status?: number;
    code?: string;
    requestId?: string;
    events?: number;
  };
  config: { loaded: boolean; etag?: string; fetchedAt?: string; enabled: boolean };
}

/**
 * Debug tracer signature (the debug overlay and the lazy modules' trace hook were removed; the type stays for code that names it).
 * @since unreleased
 */
export type Trace = (kind: string, data?: unknown) => void;

/** `Client.status()`: `wrong_region` once the edge refused the property as pinned to another region. */
export type ClientStatus = "ok" | "wrong_region";

/** The body of a `421 wrong_region` answer. */
export interface WrongRegion {
  /** The region the property is pinned to. */
  region: string;
  /** The region of the edge that refused it. */
  edgeRegion: string;
  /** The pinned region's edge base URL. */
  endpoint: string;
}

/** One request the client is about to make; the same names in @bivrotha/node and @bivrotha/react-native. */
export interface RequestInfo {
  /** batch | revoke | config | flags | features | recommend | lookalike | lookalikeScore | profile | preferences | messages */
  op: string;
  method: string;
  /** The URL as sent (a `rid` query parameter included when the id travels there). */
  url: string;
  path: string;
  /** 0-based: 0 is the first try of this call, 1 the first retry. */
  attempt: number;
  /**
   * The id sent as `X-Request-Id` or `rid`. Empty when this call carries none (a plain GET: an id
   * would break the edge's cache or force a preflight, see `requestIdHeader`).
   */
  requestId: string;
  /** Body size in bytes, when there is a body. */
  bytes?: number;
  client?: "edge" | "admin";
  idempotencyKey?: string;
}

/** The answer to a request (status 0 on a network error). */
export type ResponseInfo = RequestInfo & {
  status: number;
  durationMs: number;
  ok: boolean;
  /** The caller will try this call again (a retryable failure with tries left). */
  willRetry: boolean;
  error?: unknown;
};

/**
 * The `consent` init option: a gate, the window global of a CMP, or that global with the page's
 * category map (`{ global: "MyCmp", categoryMap: { statistics: ["analytics"] } }`).
 */
export type ConsentOption =
  | string
  | ConsentGate
  | { global: string; categoryMap?: Record<string, string[]> };

export interface InitOptions {
  /** Public property key (bvp_…). */
  propertyKey: string;
  /**
   * A gate (see `@bivrotha/sdk/consent` for the generic `cmpGate` and CMP adapters), or the name of a
   * window global exposing has(purpose)/onChange(fn). Integration adapters may register deprecated
   * alias strings (`registerConsentAlias`). Omitted = unknown (fail closed).
   */
  consent?: ConsentOption;
  /**
   * Older spelling of `consent: { global, categoryMap }`: your CMP's category names mapped to the
   * purposes or consent scopes they stand for (`{ statistics: ["analytics"] }`). Set the same map on
   * the property (`PUT /v1/consent/settings` `categoryMap`) so the server agrees.
   */
  consentCategoryMap?: Record<string, string[]>;
  /** Edge base URL. Wins over `region`. Default https://edge.bivrotha.com */
  endpoint?: string;
  /** Regional edge host (`edge-<region>.bivrotha.com`); `endpoint` and a remote `endpoint` win. */
  region?: Region;
  /**
   * Origins the remote config `endpoint` may move collection to. Default: the origin of the
   * `endpoint` / `proxy` / `region` the page configured, so a dashboard edit cannot redirect a page
   * that did not allow the new host (a first-party `proxy` cannot be bypassed). A remote `endpoint`
   * outside the list is ignored and reported once through `onError` with kind `endpoint`.
   * @since unreleased
   */
  allowedEndpoints?: string[];
  /**
   * The group every event is about unless `track` names another (a storefront script that
   * serves one store sets it once). Sent as the event's `groupId`.
   */
  groupId?: string;
  /** The groups every event is about, one per kind, unless a call or `setGroupContext` says otherwise (EV-91). */
  groups?: Record<string, string>;
  /**
   * Who causes the events of this client, for a client that runs on behalf of staff, a system or an
   * agent (a person's own browser leaves it unset). A call's `options.actor` overrides it.
   */
  actor?: Actor;
  /**
   * Visitor token your server minted for this visitor's anonymous id (POST /v1/visitor-tokens).
   * Sent on profile, preference, message and feature reads; required when the edge enforces it.
   * A function is called per request, so a refreshed token is picked up.
   */
  visitorToken?: string | (() => string | undefined);
  /** Events per request. Default 20. Remote config `batch.size` overrides. */
  batchSize?: number;
  /** Delay before a partial batch is sent. Default 2000 ms. Remote config `batch.intervalMs` overrides. */
  flushIntervalMs?: number;
  /**
   * Max events held (memory and offline storage); oldest dropped first, and `onError` hears of it
   * (kind `queue_overflow`). Default 500, 5000 with IndexedDB; at most 20000.
   */
  maxQueue?: number;
  retry?: RetryPolicy;
  /** Abort a send after this many ms. Default 10000. */
  requestTimeoutMs?: number;
  /**
   * How long `recommend()` waits, in ms, unless the call sets `timeoutMs`. Default 300. It makes one
   * attempt and asks the edge for an answer 50 ms sooner, so a slow engine still gives a list.
   */
  recommendTimeoutMs?: number;
  /**
   * The `locale` of `recommend()` calls that name none, which words `reason.text` in that language
   * (RC-74): a BCP 47 tag, or `"browser"` for the visitor's `navigator.language`. Default none: the
   * English texts. It applies to calls sent as a POST; the shared GET form (no subject) stays English
   * because its answer is the same for everyone.
   */
  recommendLocale?: string;
  /**
   * `true` makes `recommend()` throw on a 429, a 5xx, a timeout and a network error. By default it
   * resolves an empty list with `fallback: "unavailable"` and `error`, and `onError` gets kind
   * `recommend`; a 400, 401, 403, 404, 413 or 421 always throws. A call's `throwOnError` wins.
   */
  throwOnError?: boolean;
  /** fetch (default, keepalive), beacon (sendBeacon, falls back to fetch), image (GET pixel, one event per request; no response status). */
  transport?: Transport;
  /**
   * Default "localStorage". An object with `get`/`set`/`remove` (a `Store`, or an `AsyncStore`
   * returning promises) keeps the anonymous id, session, remote config copy and offline queue there
   * instead: an extension's `webExtensionStore(chrome.storage.local)`, an app's own store. With an
   * async store the SDK reads it once at start (await `ready()`); events tracked meanwhile are held
   * in memory and take the stored anonymous id.
   */
  storage?: StorageKind | Store | AsyncStore;
  /**
   * Where the offline queue is kept, when not where the identity is: a kind, a store object, or
   * `false` for memory only. Default: localStorage for `cookie` and `localStorage`, the same object
   * as `storage` when that is a store, none for `memory` and `none`.
   * @since unreleased
   */
  queueStorage?: StorageKind | Store | AsyncStore | false;
  /** Cookie domain for storage "cookie", e.g. ".example.com" to share the id across subdomains. */
  cookieDomain?: string;
  /** Cookie lifetime in days. Default 365. */
  cookieDays?: number;
  /**
   * Write the visitor's consent choice to a first-party cookie your server can read (DX-4). `true` =
   * `bvr_consent` (`bvr_<name>_consent` for a named instance), or the cookie name to use. The value
   * is the granted purposes as short names, comma separated (`analytics,personalization`); the
   * cookie is removed when no purpose is granted. It holds no identifier and does not depend on
   * `storage`. `cookieDomain` and `cookieDays` apply. Default false.
   */
  consentCookie?: boolean | string;
  /**
   * Inactivity after which a new session id starts. Default 30 min. The property's
   * `sessionTimeoutSeconds` (event policy, served in the remote config) overrides it, so the
   * client rolls its ids on the rule the engine counts sessions by (EV-22).
   */
  sessionTimeoutMs?: number;
  /**
   * Hand in the host app's own session id (a replay tool's, an app shell's). The SDK then makes
   * none, rolls none and sends the id as `context.sessionId` on every event.
   */
  sessionId?: () => string;
  /**
   * Which kind of client this is, sent as `context.surface`: 1 to 32 characters of a-z, 0-9, _ and
   * -. Default "web"; a browser extension, a desktop shell or an embed sets "extension", "desktop"
   * or "embed". `track` takes it per call too.
   */
  surface?: string;
  /**
   * Fields merged into every event's `context` (after the page fields in a page, instead of them in a
   * worker, where there is no page URL or referrer). Called once per event; a throw is reported as
   * kind `hook` and the event goes without it. Use it for `locale`, `timezone` or `app`.
   * @since unreleased
   */
  context?: () => Partial<WireEvent["context"]>;
  /** The host app of an extension or desktop shell, sent as `context.app`. */
  app?: AppContext;
  /** The capacity this visitor acts in on every event (`context.role`); change it with `setRole`. */
  role?: string;
  /** 0..1 share of visitors whose events are sent (sticky per anonymous id). Default 1. */
  sampleRate?: number;
  /**
   * Honour Global Privacy Control. Left out (default), the SDK follows the region policy of remote
   * config: GPC denies the purposes the visitor's region removes for it (advertising, research and
   * clean_room unless the region row says otherwise), where the region honours it, and analytics
   * follows your banner. When given, it wins over remote config and keeps the older rule: true
   * denies every purpose while GPC is on, false ignores the signal, a predicate
   * (e.g. `() => isCalifornia()`) decides per region. Ignoring GPC may be unlawful where it is binding.
   */
  respectGpc?: boolean | (() => boolean);
  /**
   * Read the region's consent policy (GET /v1/sdk-config, no cookie and no id) before the banner is
   * answered, so that in an opt_out region (the US by default) a purpose the banner has not answered
   * counts as granted when the region lists it in `defaultPurposes`. Default false: nothing leaves
   * the page before consent, and an unanswered banner stays "unknown" everywhere. Needs
   * `remoteConfig` on. "denied" always wins, and GPC / DNT still deny the purposes they remove.
   */
  regionConsent?: boolean;
  /** true = "debug". Default "warn" (errors and warnings only). */
  debug?: boolean | LogLevel;
  /** Custom logger; default console. */
  logger?: Logger;
  /**
   * Edit or drop each event before it is queued. Return the event (possibly changed) to keep it,
   * or null to drop it. Runs after remote-config redaction.
   */
  beforeSend?: (event: WireEvent) => WireEvent | null;
  onError?: (err: SdkError) => void;
  /**
   * Record the visitor's consent on the edge when the gate changes (CS-27): `PUT /v1/consent/self`
   * with the public key before the first batch, and `DELETE /v1/consent/self` on a withdrawal
   * instead of the `consent.revoke` event. For sites without a server-side CMP webhook; the answer
   * is stored as an unverified receipt (source `sdk`) and only first-party purposes can be granted.
   * Needs `visitorToken` once the visitor is known. Default false.
   */
  recordConsent?: boolean;
  /**
   * Turns the SDK off: no storage, no network, no listeners, no overlay. Every call is a no-op,
   * reads return their fallbacks (`flag` the fallback, `features` `{}`, `recommend` no items) and
   * `flush()` resolves with `reason: "disabled"`. For Storybook, previews and tests that must stay quiet.
   * @since unreleased
   */
  disabled?: boolean;
  /** Called whenever the consent gate reports a change, with the status of every purpose (CON-1). */
  onConsentChange?: (state: Record<Purpose, ConsentStatus>) => void;
  /** Storage namespace; set a distinct name for a second instance on the same page. Default "" (keys `bvr_aid`, `bvr_q`). */
  name?: string;
  /**
   * Shared-device protection (ID-4): distinct accounts that may sign in on one device and share its
   * anonymous id. A further account gets a fresh anonymous id, so it is never linked to the
   * others. Default 3; 0 = no cap. Remote config `maxAccountsPerDevice` overrides.
   */
  maxAccountsPerDevice?: number;
  /** Fetch the remote config document at init (WEB-14). Default true. */
  remoteConfig?: boolean;
  /**
   * The fetch every request goes through (a test double, an instrumented fetch, a service-worker
   * bridge). When set nothing bypasses it: the beacon transport and the page-hide and revoke
   * beacons become `keepalive` fetches, the `image` transport throws at init, and the flag stream
   * is not opened (flags poll instead). Default: the global `fetch`.
   */
  fetch?: typeof fetch;
  /** Called before each request. Without `fetch`, a sendBeacon or pixel send also calls it (and never `onResponse`). */
  onRequest?: (r: RequestInfo) => void;
  /** Called after each answer, success or failure, once per attempt. A throwing hook is reported as kind "hook". */
  onResponse?: (r: ResponseInfo) => void;
  /** Makes the client request id (default: a UUIDv7). The edge keeps a safe id: 8-128 of A-Z a-z 0-9 . _ : - */
  requestId?: () => string;
  /**
   * Send the id as the `X-Request-Id` header on every fetch. Default false: a custom header makes a
   * cross-origin GET preflight, so writes, beacons and pixels carry it as the `rid` query
   * parameter and a plain GET carries none.
   */
  requestIdHeader?: boolean;
  /**
   * "warn": check each tracked event against `schemas` and log the field errors. The event is
   * always sent; nothing is blocked or dropped. Default false. For development builds:
   * `validate: process.env.NODE_ENV !== "production" ? "warn" : false`.
   */
  validate?: "warn" | false;
  /** JSON Schemas by event name for `validate` (`bivrotha generate --validators`). */
  schemas?: { readonly [event: string]: EventSchema };
  /**
   * Schema major each event is validated against, e.g. `{ purchase: 2 }` (EV-56): pin an app
   * version to the schema it was built for. Events not listed, and 0, use the latest active
   * version; the field is then left off the event.
   */
  schemaVersions?: { readonly [event: string]: number };
}

/** `context.app`: the app, extension or desktop shell that sent the event. */
export interface AppContext {
  name: string;
  version?: string;
  build?: string;
  namespace?: string;
}

/** `context.campaign`: the utm_* parameters and `community` of the landing URL. */
export interface CampaignContext {
  source?: string;
  medium?: string;
  name?: string;
  term?: string;
  content?: string;
  /** `?community=` of the landing URL: the community the person arrived from. */
  community?: string;
}

export interface WireEvent {
  eventId: string;
  eventName: string;
  /** Left off unless pinned (`schemaVersions` or the `track` option). */
  schemaVersion?: number;
  /** The `dedupeKey` track option (EV-18); the edge reads and removes it. */
  dedupeKey?: string;
  occurredAt: string;
  subject: { propertyIdScoped: string; accountId?: string };
  purposes: string[];
  context: {
    pageUrl?: string;
    referrer?: string;
    locale?: string;
    timezone?: string;
    surface?: string;
    sessionId?: string;
    app?: AppContext;
    campaign?: CampaignContext;
    role?: string;
    forSelf?: boolean;
    recipient?: Recipient;
    wearer?: string;
  };
  /** The aggregates the event is kept out of (MK-104); absent when none. */
  excludeFrom?: ExcludeFrom[];
  /** The group the event is about (`track` option or the `groupId` of init). */
  groupId?: string;
  /** The groups the event is about, by kind (EV-91). */
  groups?: Record<string, string>;
  attributes: Attrs;
  /** Trait operators of an identify event (EV-74), as the edge reads them. */
  $setOnce?: Record<string, unknown>;
  $inc?: Record<string, number>;
  $append?: Record<string, unknown>;
  $remove?: Record<string, unknown>;
  $unset?: string[];
  /** Set to "property" by `identify({ scope: "property" })` (EV-76); the edge keeps the value for this property only. */
  scope?: "property";
  /**
   * Your sequence number for this event within one subject (EV-26): a non-negative whole number
   * that grows with each event you send for that subject. When two writes of one trait carry one,
   * the higher wins whatever their `occurredAt`. Never set by the SDK; a `beforeSend` hook can add it.
   */
  seq?: number;
  provenance: { sdk: string; sdkVersion: string };
  /** Test mode: the edge keeps this event out of profiles, destinations, billing and the network. */
  test?: boolean;
  actor?: Actor;
}

/**
 * The consent policy of the visitor's region, added to the sdk-config answer by the edge (read-only,
 * resolved per request, never cached by the SDK).
 */
export interface RemoteConsent {
  country: string;
  subdivision: string;
  /** The region row that applies (`US`, `CA-QC`, a group, `*`). */
  policyRegion: string;
  mode: "opt_in" | "opt_out";
  /** What a visitor with no stored answer gets (opt_out regions). */
  defaultPurposes: string[];
  honorGpc: boolean;
  /** Purposes a GPC signal denies where honorGpc is true. */
  gpcRemoves: string[];
  honorDnt: boolean;
  /** Purposes navigator.doNotTrack === "1" denies where honorDnt is true. */
  dntRemoves: string[];
  /** The consent notice version in force for the property (CS-Q7): record consent under it. Absent when no notice is configured. */
  currentNotice?: string;
  /**
   * Purposes the region runs on `legitimate_interest` or `contract` instead of consent (CS-2). A
   * purpose listed here counts as granted until the visitor denies it; a denial, GPC and DNT win.
   */
  purposeBasis?: Record<string, "legitimate_interest" | "contract">;
}

/** Per-property document served by `GET edge /v1/sdk-config?k=` and edited via `PUT /api/v1/sdk-config`. */
export interface RemoteConfig {
  /** The region policy of the caller (read-only; see RemoteConsent). */
  consent?: RemoteConsent;
  /** Kill switch: false stops all collection for the property. */
  enabled?: boolean;
  /** Events never sent (kill switch per event). Supports `*` globs. */
  disabledEvents?: string[];
  /** SDK versions that must not collect: exact ("0.2.0") or prefix ("0.1"). */
  disabledSdkVersions?: string[];
  /** If set, only these events are sent (globs). */
  allowEvents?: string[];
  /** Events dropped (globs). */
  denyEvents?: string[];
  /** Sampling: `default` rate and per-event overrides (0..1, sticky per anonymous id). */
  sampling?: { default?: number; events?: Record<string, number> };
  /** Attribute keys removed before sending; dotted paths, `*` matches one segment. */
  redact?: string[];
  /** The property's session timeout in seconds (event policy, 60 to 86400). Absent: 1800. */
  sessionTimeoutSeconds?: number;
  /**
   * Query and fragment parameters removed from `context.pageUrl` and `context.referrer` before an
   * event is sent (event policy `urlStripParams`, case-insensitive). The edge removes the same ones.
   */
  urlStripParams?: string[];
  batch?: { size?: number; intervalMs?: number };
  /**
   * Overrides the edge endpoint (e.g. a regional host). Honoured only when its origin is in the
   * page's `allowedEndpoints` (default: the configured endpoint's origin).
   */
  endpoint?: string;
  /**
   * Allow the debug overlay to open with `?bv_debug=1` (the dashboard's "Allow the debug overlay" toggle).
   * @since unreleased
   */
  debugOverlay?: boolean;
  /** Autocapture rules; merged over the code options. */
  autocapture?: AutocaptureRules;
  /** Plugin names to enable among those registered in code; others are torn down. */
  plugins?: string[];
  /**
   * Event glob to the purpose it needs; default analytics. Any CON-1 spelling is accepted
   * ("advertising", "ads", "PURPOSE_ADVERTISING"); an unknown name keeps the event unsent.
   */
  purposes?: Record<string, string>;
  /** Recommendation slots filled from `data-bv-slot`. */
  slots?: Record<string, SlotConfig>;
  /** Overrides the `maxAccountsPerDevice` option (ID-4). */
  maxAccountsPerDevice?: number;
  /** Live flags/profile poll interval in ms (0 = off). */
  pollMs?: number;
  /** Live flags over Server-Sent Events (overrides the `stream` option). */
  flagsStream?: boolean;
  /** How old the flag document may get before the next evaluation revalidates it (overrides the `flagsMaxAgeMs` option). */
  flagsMaxAgeMs?: number;
  /** Release channel for the loader snippet (WEB-18). */
  sdk?: SdkChannel;
  /**
   * Version guidance per SDK name (its `provenance.sdk`, e.g. "bivrotha-js"). After the config
   * loads the SDK compares its own version with its entry: below `minSupported` it warns once
   * (`sdk_below_min_supported`), below `recommended` it logs one info line
   * (`sdk_update_recommended`), and `sdkStatus()` tells the app. Nothing stops sending; only
   * `disabledSdkVersions` does. The platform fills in every SDK's entry; a property's own wins.
   */
  sdkVersions?: Record<string, SdkVersionGuidance>;
  /**
   * Origin of the hosted rights portal for this deployment (the preference centre posts access /
   * deletion requests there). Filled by the edge from its configuration; not set in the dashboard.
   */
  rightsPortal?: string;
  /**
   * The dashboard debugger's address (`https://app.example/developers/debugger`). The debug overlay
   * links each event to `<debuggerUrl>?event=<eventId>` when `debugOverlay.traceLinks` is on.
   */
  debuggerUrl?: string;
}

/** The guidance for one SDK in `RemoteConfig.sdkVersions`. */
export interface SdkVersionGuidance {
  /** The oldest version still supported, `0.2.0`. */
  minSupported?: string;
  /** The version to run. */
  recommended?: string;
  /** Shown next to the log line, at most 200 characters. */
  message?: string;
}

export type SdkStatusName = "ok" | "update_recommended" | "below_min_supported";

/** What `client.sdkStatus()` returns: this SDK against the guidance of the remote config. */
export interface SdkStatus {
  /** `provenance.sdk` of this SDK, e.g. "bivrotha-js". */
  name: string;
  version: string;
  status: SdkStatusName;
  minSupported: string | null;
  recommended: string | null;
}

export interface SdkChannel {
  /** Version every visitor gets unless in the candidate rollout. */
  stable: string;
  /** Rolled out to `pct` percent of visitors (sticky by anonymous id). Remove to roll back. */
  candidate?: { version: string; pct: number };
  /** SRI hash per version (`sha384-…`), from the release manifest. */
  integrity?: Record<string, string>;
}

export interface SlotConfig {
  /** false hides the slot (its fallback content stays). */
  enabled?: boolean;
  /** "recommendations" (default) ranks candidates; "message" shows content or an in-app message. */
  type?: "recommendations" | "message";
  /** Message slot content, written into the template's {title}, {body}, {url}, {image}, {cta}. */
  message?: SlotMessage;
  /**
   * Message slot: show the newest unread in-app message instead (true, or only messages with this
   * template id), merged over `message`; it is marked read once shown.
   */
  inbox?: boolean | string;
  /** Heading written into the slot's `[data-bv-title]` child. */
  title?: string;
  limit?: number;
  /** Candidate item ids; if absent, ids are read from the slot's `data-bv-candidates`. */
  candidates?: string[];
  /** Server-side slot (catalog, strategy, filters, rules, experiment). Default: the slot name
   * when neither candidates nor strategy are set. Markup: `data-bv-server-slot`. */
  slot?: string;
  /** Recommendation strategy (for_you, trending, similar…). Markup: `data-bv-strategy`. */
  strategy?: string;
  catalog?: string;
  /** Anchor item for similar / viewed_together / bought_together / more_from_owner. Markup: `data-bv-item-id`. */
  itemId?: string;
  /** Anchor items (at most 50), each an id or `{id, weight}`; not with `itemId`. */
  itemIds?: Array<string | { id: string; weight?: number }>;
  filters?: Record<string, unknown>;
  rules?: Record<string, unknown>;
}

export interface SlotMessage {
  id?: string;
  title?: string;
  body?: string;
  url?: string;
  image?: string;
  cta?: string;
}

export interface AutocaptureRules {
  pageView?: boolean;
  click?: boolean;
  form?: boolean;
  scroll?: boolean;
  /** Only elements matching one of these selectors are captured (clicks and forms). */
  allow?: string[];
  /** Elements matching one of these selectors (or inside one) are never captured. */
  deny?: string[];
}

/**
 * What a server-side profile read adds when the subject was the id of a profile that was merged
 * away (EV-87, EV-Q9). The browser never receives these fields; they are typed here so a server
 * that shares the core types can read them.
 */
export interface ProfileRetirement {
  /** The profile the subject resolves to; after a merge, the kept profile's id. */
  profileId?: string | null;
  /** The profile the retired id went into (the same as `profileId`). */
  mergedInto?: string;
  /** The retired profile id the subject named. */
  requestedProfileId?: string;
  /** The retired profile ids that resolve to this profile. */
  mergedFrom?: string[];
}
