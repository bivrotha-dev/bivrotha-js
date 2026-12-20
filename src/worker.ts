// Service-worker entry (`@bivrotha/sdk/worker`): the browser SDK for contexts with no DOM, such as a
// browser extension's service worker. It touches no window, document, localStorage, sendBeacon or
// location, and it has no auto-capture at all: nothing here imports src/autocapture and a remote
// config cannot turn it on. Storage is any async key/value store (chrome.storage.local wraps in
// three lines, see docs/integrations/browser-extensions.md), and nothing is stored or sent before
// consent is granted.

import { createClient } from "./core/client";
import { failed } from "./core/errors";
import { canonicalPurpose, wirePurpose } from "./core/purpose";
import { ROUTES } from "./core/routes.gen";
import { matchAny, redact, rejectReason } from "./core/rules";
import type { AsyncStore as BvAsyncStore, Store } from "./core/storage";
import type {
  Attrs,
  ConsentGate,
  ConsentStatus,
  EventMap,
  InitOptions,
  RegisteredEvents,
  RemoteConfig,
  TrackFn,
} from "./core/types";
import { uuidv7 } from "./core/uuid";
import { createFeatures } from "./features/index";
import { createPreferencesExt } from "./features/preferences-ext";
import { createFlags, type FlagsCtx } from "./flags/index";
import type { Instance } from "./full";

export { type StaticGate, staticGate } from "./consent/gate";
export { type Money, money, type Units, units } from "./core/money";
export { duration, type Quantity, quantity } from "./core/values";
export { canonicalPurpose, PURPOSES } from "./core/purpose";
export { globMatch } from "./core/rules";
export type { Attrs, ConsentStatus, RemoteConfig } from "./core/types";
export { uuidv7 } from "./core/uuid";

/** Same version as the package; a test keeps the two equal. */
export const WORKER_VERSION = "0.4.1";
const DEFAULT_ENDPOINT = "https://edge.bivrotha.com";
/** The name of the alarm the app registers so the queue is flushed while the worker is idle. */
export const ALARM_NAME = "bivrotha-flush";
const QUEUE_KEY = "bvr_w_q";
const ID_KEY = "bvr_w_aid";
const CONFIG_KEY = "bvr_w_cfg";
/** The edge refuses an event older than this (GET /v1/limits `maxBackfillAgeSeconds`); older than 30 days goes on its backfill lane. */
const DEFAULT_MAX_AGE_MS = 395 * 24 * 60 * 60 * 1000;

/** Async key/value store: `chrome.storage.local` wrapped, IndexedDB, or a Map in a test. */
export interface AsyncStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface WorkerOptions {
  /** Public property key (bvp_…). The property must list the worker's origin (PUT /properties/{id}/origins). */
  key: string;
  /** Edge base URL. Default https://edge.bivrotha.com; a remote `endpoint` wins. */
  endpoint?: string;
  storage: AsyncStore;
  /**
   * The consent state the app already holds. "granted" loads the anonymous id and the stored queue
   * (await `ready()`, or let the first call wait for it); anything else holds events in memory only.
   */
  consent?: ConsentStatus;
  /** Who acts: sent as the envelope's `actor` (kind person | staff | system | automation | agent). */
  actor?: { kind: string; id?: string; onBehalfOf?: string };
  /** Sent as `context.surface`, for example "extension". */
  surface?: string;
  /** Sent as `X-Bivrotha-App` (a public source's app id). */
  appId?: string;
  /**
   * Event name globs the app allows. Checked before an event is queued, so anything else never
   * reaches storage. Use it to pin the few events a worker sends.
   */
  allowEvents?: string[];
  locale?: string;
  /** Events per request and the size at which track() sends. Default 20; a remote `batch.size` wins. */
  batchSize?: number;
  /** Events held; the oldest are dropped first. Default 500. */
  maxQueue?: number;
  /** Oldest event, in ms, still sent. Default 395 days. */
  maxEventAgeMs?: number;
  /** Abort a request after this many ms. Default 10000. */
  requestTimeoutMs?: number;
  /** Read the remote config (kill switch, event lists, redaction) once per worker start. Default true. */
  remoteConfig?: boolean;
  /** Told about every failure the SDK handles: never throws into your code. */
  onError?: (err: { kind: string; error: unknown; events?: number; status?: number }) => void;
  fetch?: typeof fetch;
  now?: () => number;
}

/** What goes on the wire; `actor` and `context.surface` are part of the event envelope. */
export interface WorkerEvent {
  eventId: string;
  eventName: string;
  schemaVersion: number;
  occurredAt: string;
  subject: { propertyIdScoped: string; accountId?: string };
  purposes: string[];
  context: { locale?: string; timezone?: string; surface?: string };
  actor?: { kind: string; id?: string; onBehalfOf?: string };
  attributes: Attrs;
  provenance: { sdk: string; sdkVersion: string };
}

export interface WorkerClient {
  /** Queues an event; resolves once it is stored (and sent, when a batch is full). Pass it to `event.waitUntil`. */
  track(name: string, attrs?: Attrs): Promise<void>;
  /** Ties the anonymous id to your account id; attributes become traits. */
  identify(ids: { accountId: string }, traits?: Attrs): Promise<void>;
  group(groupId: string, traits?: Attrs): Promise<void>;
  /**
   * Sends what is queued, a batch at a time. Resolves when the queue is empty or a send failed (the
   * events stay queued); it never rejects. Safe to call from an alarm handler: the worker stays
   * alive until it settles.
   */
  flush(): Promise<void>;
  /** "granted" loads the stored state and sends what was held; "denied" drops it; revoking purges storage. */
  setConsent(status: ConsentStatus): Promise<void>;
  /** Forgets the account, group, queue and anonymous id. */
  reset(): Promise<void>;
  /** Reads GET /v1/sdk-config and applies it. Resolves to the config in force. */
  refreshConfig(): Promise<RemoteConfig>;
  /** True and a flush started when `name` is the SDK's alarm (ALARM_NAME); false for any other alarm. */
  onAlarm(name: string): boolean;
  /** Resolves once the consent given in the options has been applied. */
  ready(): Promise<void>;
  getAnonymousId(): string;
  readonly consent: ConsentStatus;
  /** Events dropped at flush because the edge no longer accepts them (older than its max age). */
  readonly droppedExpired: number;
}

/** The client for a service worker. Create it on every worker start: its state is in `storage`. */
export function createWorkerClient(opts: WorkerOptions): WorkerClient {
  const store = opts.storage;
  const now = () => opts.now?.() ?? Date.now();
  const doFetch = (u: string, i: RequestInit) => (opts.fetch ?? fetch)(u, i);
  const maxQueue = opts.maxQueue ?? 500;
  const maxAge = opts.maxEventAgeMs ?? DEFAULT_MAX_AGE_MS;
  let status: ConsentStatus = "unknown";
  let anon = uuidv7(now());
  let accountId: string | undefined;
  let groupId: string | undefined;
  let cfg: RemoteConfig = {};
  let cfgRead = false;
  let held: WorkerEvent[] = []; // before consent: memory only
  let queue: WorkerEvent[] = [];
  let expired = 0;
  let flushing: Promise<void> | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  let init: Promise<void> = Promise.resolve();

  const report = (kind: string, error: unknown, events?: number, st?: number) => {
    try {
      const e: { kind: string; error: unknown; events?: number; status?: number } = { kind, error };
      if (events !== undefined) e.events = events;
      if (st !== undefined) e.status = st;
      opts.onError?.(e);
    } catch {
      // a throwing hook never breaks tracking
    }
  };
  const endpoint = () => (cfg.endpoint ?? opts.endpoint ?? DEFAULT_ENDPOINT).replace(/\/$/, "");
  const url = (path: string) => `${endpoint()}${path}?k=${encodeURIComponent(opts.key)}`;
  const batchSize = () => Math.max(1, Math.floor(cfg.batch?.size ?? opts.batchSize ?? 20));
  const headers = (extra: Record<string, string> = {}) =>
    opts.appId ? { ...extra, "X-Bivrotha-App": opts.appId } : extra;
  // reads and writes of the queue run one at a time, so concurrent track() calls lose nothing
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };
  const save = () => store.setItem(QUEUE_KEY, JSON.stringify(queue));

  const make = (name: string, attrs: Attrs): WorkerEvent => {
    const t = now();
    const context: WorkerEvent["context"] = {};
    const locale = opts.locale ?? Intl.DateTimeFormat().resolvedOptions().locale;
    if (locale) context.locale = locale;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) context.timezone = tz;
    if (opts.surface) context.surface = opts.surface;
    const attributes: Attrs = { ...attrs };
    if (groupId !== undefined && !("$group_id" in attributes)) attributes.$group_id = groupId;
    const e: WorkerEvent = {
      eventId: uuidv7(t),
      eventName: name,
      schemaVersion: 1,
      occurredAt: new Date(t).toISOString(),
      subject: accountId ? { propertyIdScoped: anon, accountId } : { propertyIdScoped: anon },
      purposes: [wirePurpose("analytics")],
      context,
      attributes,
      provenance: { sdk: "bivrotha-js-worker", sdkVersion: WORKER_VERSION },
    };
    if (opts.actor) e.actor = opts.actor;
    return e;
  };

  /** Remote rules and redaction; null = the event is not queued. */
  const admit = (e: WorkerEvent): WorkerEvent | null => {
    const why = rejectReason(cfg, e.eventName, WORKER_VERSION, anon);
    if (why) return null;
    // The worker holds analytics consent only: an event the config maps to another purpose (or to
    // a name that is no purpose) is never sent. The first matching glob decides, as in the browser SDK.
    for (const [glob, p] of Object.entries(cfg.purposes ?? {}))
      if (matchAny([glob], e.eventName)) {
        if (canonicalPurpose(p) !== "analytics") return null;
        break;
      }
    return { ...e, attributes: redact(e.attributes, cfg.redact) };
  };

  const applyConfig = async (next: RemoteConfig, fresh: boolean) => {
    cfg = next && typeof next === "object" ? next : {};
    if (fresh && status === "granted") await store.setItem(CONFIG_KEY, JSON.stringify(cfg));
    if (cfg.enabled === false) {
      // kill switch: nothing held either
      held = [];
      queue = [];
      if (status === "granted") await store.removeItem(QUEUE_KEY);
    }
  };

  async function refreshConfig(): Promise<RemoteConfig> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opts.requestTimeoutMs ?? 10_000);
    try {
      const res = await doFetch(url(ROUTES.sdkConfig), { signal: ctl.signal, headers: headers() });
      if (!res.ok) throw new Error(`sdk-config: status ${res.status}`);
      await serial(async () => applyConfig((await res.json()) as RemoteConfig, true));
    } catch (e) {
      report("config", e);
    } finally {
      clearTimeout(t);
    }
    cfgRead = true;
    return cfg;
  }

  async function grant(): Promise<void> {
    const saved = await store.getItem(ID_KEY);
    if (saved) anon = saved;
    else await store.setItem(ID_KEY, anon);
    try {
      const c = await store.getItem(CONFIG_KEY);
      if (c) cfg = JSON.parse(c) as RemoteConfig; // the last known kill switch applies before the network answers
    } catch {
      // corrupt cache: wait for the network copy
    }
    try {
      const q = JSON.parse((await store.getItem(QUEUE_KEY)) ?? "[]") as unknown;
      if (Array.isArray(q)) queue = q as WorkerEvent[];
    } catch {
      report("queue_corrupt", new Error("stored queue does not parse"));
    }
    // events held before consent meet the rules now, under this install's id
    for (const e of held) {
      const a = admit({ ...e, subject: { ...e.subject, propertyIdScoped: anon } });
      if (a) queue.push(a);
    }
    held = [];
    if (queue.length > maxQueue) queue.splice(0, queue.length - maxQueue);
    await save();
  }

  async function setConsent(next: ConsentStatus): Promise<void> {
    const was = status;
    status = next;
    if (next === "granted" && was !== "granted") {
      await serial(grant);
      if (opts.remoteConfig !== false) await refreshConfig();
      await flushNow();
    } else if (next !== "granted" && was === "granted") {
      await serial(async () => {
        held = [];
        queue = [];
        for (const k of [QUEUE_KEY, ID_KEY, CONFIG_KEY]) await store.removeItem(k);
      });
    }
    if (next === "denied") held = [];
  }

  async function enqueue(name: string, attrs: Attrs): Promise<void> {
    await init;
    if (status === "denied" || cfg.enabled === false) return;
    // the app's own allow-list first: an event it did not list never reaches storage
    if (opts.allowEvents && !matchAny(opts.allowEvents, name)) return;
    const made = make(name, attrs);
    if (status === "unknown") {
      held = [...held, made].slice(-maxQueue); // memory only, until a decision arrives
      return;
    }
    const e = admit(made);
    if (!e) return;
    const n = await serial(async () => {
      queue.push(e);
      if (queue.length > maxQueue) queue.splice(0, queue.length - maxQueue);
      await save();
      return queue.length;
    });
    if (n >= batchSize()) await flushNow();
  }

  async function drain(): Promise<void> {
    if (status !== "granted") return; // nothing is read or sent before consent
    if (!cfgRead && opts.remoteConfig !== false) await refreshConfig();
    for (;;) {
      if (status !== "granted" || cfg.enabled === false) return;
      const batch = await serial(async () => {
        const t = now();
        const live = queue.filter((e) => t - Date.parse(e.occurredAt) <= maxAge);
        if (live.length !== queue.length) {
          expired += queue.length - live.length;
          queue = live;
          await save();
        }
        return queue.slice(0, batchSize());
      });
      if (batch.length === 0) return;
      const body = JSON.stringify({ events: batch, sentAt: new Date(now()).toISOString() });
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), opts.requestTimeoutMs ?? 10_000);
      let res: Response;
      try {
        res = await doFetch(url(ROUTES.batch), {
          method: "POST",
          headers: headers({ "content-type": "application/json" }),
          body,
          keepalive: body.length < 60_000, // keepalive bodies are capped at 64 KB
          signal: ctl.signal,
        });
      } catch (e) {
        report("send", e, batch.length); // offline or timed out: the events stay queued
        return;
      } finally {
        clearTimeout(timer);
      }
      const transient = res.status === 408 || res.status === 429 || res.status >= 500;
      if (!res.ok && transient) {
        report("send", new Error(`status ${res.status}`), batch.length, res.status);
        return;
      }
      // accepted, or refused for good (a 4xx never succeeds however often it is sent): drop it
      if (!res.ok) report("send", new Error(`status ${res.status}`), batch.length, res.status);
      await serial(async () => {
        queue = queue.filter((e) => !batch.includes(e));
        await save();
      });
    }
  }

  /** One drain at a time; a caller during a drain waits for it, then drains what came since. */
  async function flushNow(): Promise<void> {
    while (flushing) await flushing;
    flushing = drain()
      .catch((e: unknown) => report("send", e))
      .finally(() => {
        flushing = undefined;
      });
    return flushing;
  }

  /** flushNow() after the consent given in the options has been applied (setConsent itself runs flushNow). */
  async function flush(): Promise<void> {
    await init;
    return flushNow();
  }

  const client: WorkerClient = {
    track: (name, attrs = {}) => enqueue(name, attrs),
    identify(ids, traits = {}) {
      accountId = ids.accountId;
      return enqueue("identify", traits);
    },
    group(id, traits = {}) {
      groupId = id;
      return enqueue("group", { ...traits, groupId: id });
    },
    flush,
    setConsent,
    async reset() {
      accountId = undefined;
      groupId = undefined;
      anon = uuidv7(now());
      await serial(async () => {
        held = [];
        queue = [];
        if (status === "granted") {
          await store.removeItem(QUEUE_KEY);
          await store.setItem(ID_KEY, anon);
        }
      });
    },
    refreshConfig,
    onAlarm(name) {
      if (name !== ALARM_NAME) return false;
      void flush();
      return true;
    },
    ready: () => init,
    getAnonymousId: () => anon,
    get consent() {
      return status;
    },
    get droppedExpired() {
      return expired;
    },
  };
  if (opts.consent && opts.consent !== "unknown")
    init = setConsent(opts.consent).catch((e: unknown) => report("send", e));
  return client;
}

/**
 * Options of `createWorkerInstance`: the browser SDK's options, with the two the runtime changes.
 * `consent` must be a gate (there is no CMP in a worker: use `staticGate()` and mirror the page's
 * choice with `set()`), and `storage` is required and must be a Store or AsyncStore (the
 * `@bivrotha/sdk/storage` adapters), because a worker has no localStorage and is stopped often.
 * `queueStorage` may also be `"indexedDB"` (IndexedDB exists in workers).
 *
 * @since unreleased
 */
export interface WorkerInstanceOptions
  extends Omit<InitOptions, "consent" | "storage" | "queueStorage" | "transport" | "disabled"> {
  /** @since unreleased */
  consent: ConsentGate;
  /** @since unreleased */
  storage: Store | BvAsyncStore;
  /** @since unreleased */
  queueStorage?: "indexedDB" | Store | BvAsyncStore | false;
  /**
   * Segments passed to flag evaluation (audience targeting).
   * @since unreleased
   */
  segments?: string[];
  /**
   * The edge adds this visitor's prediction scores and preferences to the flag document.
   * @since unreleased
   */
  predictedTraits?: boolean;
  /**
   * How old the flag document may get before it is revalidated, in ms. Default 30000.
   * @since unreleased
   */
  flagsMaxAgeMs?: number;
}

/**
 * The browser SDK for a runtime with fetch and no page.
 * A web worker, a service worker, an
 * extension's background worker. Same events, consent rules, remote config, flags and reads as the
 * page SDK; no auto-capture, slots, overlay or plugins, no listeners, no beacon, no page URL or
 * referrer in `context` (supply what you want with the `context` option). `flush()` drains the
 * queue in order and returns `{ sent, pending }` among the usual receipts; it leaves no timer, so
 * call it from an alarm or a push handler. Every event is stored before `track` returns once
 * consent is granted and the store has been read (`await ready()`), so a worker that is stopped
 * loses nothing: the next one adopts the queue of the one that went.
 *
 * @since unreleased
 */
export type WorkerInstance<E extends EventMap = RegisteredEvents> = Pick<
  Instance<E>,
  | "identify"
  | "alias"
  | "group"
  | "trait"
  | "getAnonymousId"
  | "setAnonymousId"
  | "reset"
  | "ready"
  | "consent"
  | "config"
  | "flag"
  | "flagValue"
  | "flags"
  | "features"
  | "recommend"
  | "lookalike"
  | "lookalikeScore"
  | "profileDocument"
  | "preferences"
  | "messages"
  | "flush"
  | "destroy"
> & { track: TrackFn<E> };

/** @since unreleased */
export function createWorkerInstance<E extends EventMap = RegisteredEvents>(
  opts: WorkerInstanceOptions,
): WorkerInstance<E> {
  const st = opts.storage as unknown;
  if (typeof st !== "object" || st === null || typeof (st as Store).get !== "function")
    throw new TypeError(
      "createWorkerInstance: `storage` is required: a Store or AsyncStore (see @bivrotha/sdk/storage)",
    );
  const gate = opts.consent as unknown;
  if (
    typeof gate !== "object" ||
    gate === null ||
    typeof (gate as ConsentGate).status !== "function"
  )
    throw new TypeError(
      "createWorkerInstance: `consent` must be a gate, for example staticGate({ analytics: 'granted' })",
    );
  const c = createClient({ ...opts, transport: "fetch" } as InitOptions, { dom: false });
  const ctx = () => ({ ...c.featuresCtx(), failed });
  // static: a worker bundle has no lazy chunks
  const feats = createFeatures(ctx());
  const prefs = createPreferencesExt(ctx());
  const flagsApi = createFlags({
    ...ctx(),
    track: (n: string, a: Record<string, unknown>) => c.track(n, a as Attrs),
    predictedTraits: opts.predictedTraits,
    flagsMaxAgeMs: () => c.config().flagsMaxAgeMs ?? opts.flagsMaxAgeMs,
    warn: (m: string) => c.log.warn(m),
    cache: c.flagCache,
  } as FlagsCtx);
  return {
    track: ((n: string, a?: Attrs, o?: Parameters<typeof c.track>[2]) =>
      c.track(n, a, o)) as unknown as TrackFn<E>,
    identify: c.identify,
    alias: c.alias,
    group: c.group,
    trait: c.trait,
    getAnonymousId: c.getAnonymousId,
    setAnonymousId: c.setAnonymousId,
    reset() {
      c.reset();
      flagsApi.reset(); // the subject changed: new document, new exposures
    },
    ready: c.ready,
    consent: c.consent,
    config: c.config,
    flag: ((key: string, o?: Parameters<typeof flagsApi.variant>[1]) =>
      flagsApi.variant(key, o)) as WorkerInstance<E>["flag"],
    flagValue: ((key: string, fallback: unknown, o?: Parameters<typeof flagsApi.value>[2]) =>
      flagsApi.value(key, fallback, o)) as WorkerInstance<E>["flagValue"],
    flags: () => flagsApi.all(opts.segments),
    features: (p, o) => feats.features(p, o),
    recommend: (o) => feats.recommend(o),
    lookalike: (x, o) => feats.lookalike(x, o),
    lookalikeScore: (seed, o) => feats.lookalikeScore(seed, o),
    profileDocument: (o) => feats.profile(o),
    preferences: { ...feats.preferences, ...prefs } as unknown as WorkerInstance<E>["preferences"],
    messages: feats.messages,
    flush: c.flush,
    destroy: c.destroy,
  };
}
