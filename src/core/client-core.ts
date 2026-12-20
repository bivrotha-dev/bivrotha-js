import type { HandoffOptions } from "../plugins/handoff";
import {
  type Core,
  type CoreCtx,
  DEFAULT_ENDPOINT,
  emptyFlush,
  type FeaturesCtx,
  okStatus,
  SDK_NAME,
  SDK_VERSION,
  type Snap,
} from "./client-base";
import * as ext from "./client-ext";
// type-only: the network half stays out of this module's static graph (see createClient)
import type { Delivery, DeliveryEnv, Shared } from "./delivery";
import { matchAny } from "./glob";
import { canonicalPurpose, PURPOSES, wirePurpose } from "./purpose";
import { kvBackend, Queue, type QueueBackend } from "./queue";
import {
  type AsyncStore,
  cached,
  localStore,
  makeStore,
  persistsQueue,
  type Store,
} from "./storage";
import { validTraceparent } from "./traceparent";
import { createTransport } from "./transport";
import type {
  Attrs,
  CampaignContext,
  ConsentGate,
  ConsentStatus,
  Diagnostics,
  FlushOptions,
  FlushResult,
  GroupContext,
  IdentifyOptions,
  InitOptions,
  Purpose,
  RemoteConfig,
  StorageKind,
  TrackOptions,
  WireEvent,
} from "./types";
import { uuidv7 } from "./uuid";

/** What the client's own code and the extras (`./client-ext`) read and write; one place, no copies. */
export interface State {
  anon: string;
  /** The first anonymous id this browser saw (`bv_fid`, AJ-68); only held while consent is granted. */
  fid: string | undefined;
  accountId: string | undefined;
  groupId: string | undefined;
  /** The ids `group()` set, by kind (default `account`); cleared by reset(). */
  groupsByKind: Record<string, string>;
  role: string | undefined;
  session: { id: string; at: number };
  /** utm_* of the landing URL, kept for the session (EV-21); cleared when the session rolls. */
  campaign: CampaignContext | undefined;
  wasGranted: boolean;
  /** reset() is re-reading the gate: nothing is announced for the old person. */
  quiet: boolean;
  /** A token handed in as a string belongs to the person it was minted for: reset() drops it (CS-14). */
  tokenDropped: boolean;
  lastError: Diagnostics["lastError"];
}

/** Everything the extras and the network half get from the client (it is also the delivery's env). */
export interface Kernel extends DeliveryEnv {
  v: State;
  store: Store;
  custom: boolean;
  storageKind: StorageKind;
  maxQueue: number;
  /** The queue has somewhere to be mirrored to. */
  persistTarget: boolean;
  sessionTimeout: number;
  rawGate: ConsentGate;
  make(name: string, attrs: Attrs, to?: TrackOptions & IdentifyOptions): WireEvent;
  consent(): Record<Purpose, ConsentStatus>;
  hydrated(): boolean;
  via(f: (d: Delivery) => unknown): void;
  firstConfig(): void;
  loadQueue(): Promise<void>;
  getDelivery(): Delivery | undefined;
}

/** What the extras add once they are installed; every part is optional until then. */
export interface Hooks {
  remember?(kind: string, error: unknown, events?: number): NonNullable<Diagnostics["lastError"]>;
  /** The consent state changed (also the first read at start). */
  onConsent?(): void;
  /** Applies what the previous page of this tab left (a 421 wrong_region). */
  restore?(): void;
  /** Shared-device protection (ID-4) before a new account is linked. */
  account?(id: string): void;
  diag?(): Diagnostics;
  fctx?(): FeaturesCtx;
  reset?(): void;
  /** The visit recommend() attaches (RC-67). */
  note?(name: string, attrs: Attrs): void;
  /** The traceparent of the active OpenTelemetry span. */
  otel?(): string | undefined;
}

/** How the client gets its extras: linked in (`now`), or loaded after start (`load`). */
export interface ExtLink {
  now?: { installExt(k: Kernel): Hooks };
  load?: () => Promise<{ installExt(k: Kernel): Hooks }>;
}

/**
 * The browser client. Without `env` it is for a page: where there is no `window` (server, worker)
 * it answers with the inert client. `@bivrotha/sdk/worker` passes `{ dom: false }`.
 *
 * This is the half that builds and queues events: the queue, the consent gate, the event builder
 * and the send timer. What is not needed to do that (consent transitions, diagnostics, device
 * accounts, reset, the features context) is `./client-ext`: linked in for the full build, loaded
 * right after start by the core entry. The network half (batch send, remote config, consent calls,
 * page-hide send) is `./delivery`, a lazy chunk loaded when the first of them is needed.
 */
export function createCore(opts: InitOptions, ctx: CoreCtx): Core {
  const link: ExtLink = { now: ext };
  // the options were checked, the name claimed and the consent gate resolved by ./client-base
  const { dom, log, rawGate, release, cfgSubs, sentSubs } = ctx;
  // What the halves of the client read and write (see ./delivery).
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
  const v: State = {
    anon: ctx.v.anon,
    fid: undefined,
    accountId: undefined,
    groupId: undefined,
    groupsByKind: {},
    role: opts.role,
    session: { id: uuidv7(), at: 0 },
    campaign: undefined,
    wasGranted: false,
    quiet: false,
    tokenDropped: false,
    lastError: undefined,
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
  /** What `setGroupContext` set: stamped on every later event (EV-91). */
  let groupContext: GroupContext = {};
  let snapped: Snap | undefined;
  let timerAt = 0;

  // The page's own endpoint (option, proxy or region), else the default. The remote config may move
  // collection only to an origin the page allowed (DX-26): `allowedEndpoints`, default this one.
  // `region` is resolved by the extras (the region table is not core code); nothing is sent before they are in.
  const configured = (opts.endpoint ?? DEFAULT_ENDPOINT).replace(/\/$/, "");
  // The delivery chunk installs the rule for a remote endpoint (it must be in `allowedEndpoints`);
  // until it has loaded, nothing is sent, so the page's own endpoint is the one in use.
  let remote: (() => string | undefined) | undefined;
  const endpoint = () => (remote?.() ?? k.configured).replace(/\/$/, "");
  const granted = (p: Purpose = "analytics") => gate.status(p) === "granted";
  // A function is asked again, so the next person's token is picked up.
  const visitorToken = (): string | undefined =>
    typeof opts.visitorToken === "function"
      ? opts.visitorToken()
      : v.tokenDropped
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

  // The extras: installed at once when linked in, else after their chunk has loaded. Calls that need
  // them before that wait in `pending` (in order).
  const h: Hooks = {};
  let installed = false;
  const pending: (() => void)[] = [];
  const when = (f: () => void) => (installed ? f() : void pending.push(f));
  const need = <T>(f: (() => T) | undefined): T => {
    if (!f) throw new Error("bivrotha: not ready yet; await ready() first");
    return f();
  };
  let extP: Promise<unknown> | undefined;

  function reportError(
    kind: string,
    error: unknown,
    events?: number,
    extra?: { eventIds?: string[] },
  ) {
    log.warn(kind, error);
    const d = h.remember?.(kind, error, events);
    try {
      opts.onError?.({
        kind,
        error,
        ...(events === undefined ? {} : { events }),
        ...(d?.requestId ? { requestId: d.requestId } : {}),
        ...(d?.status === undefined ? {} : { status: d?.status }),
        ...(d?.code ? { code: d.code } : {}),
        ...(extra?.eventIds ? { eventIds: extra.eventIds } : {}),
      });
    } catch (e) {
      log.error("onError threw", e);
    }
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
    (dvP ??= Promise.resolve(extP) // the extras first: the delivery uses them
      .then(() => import("./delivery"))
      .then((m) => {
        const d = m.createDelivery(k);
        if (s.destroyed) d.destroy();
        dv = d;
        return d;
      }));
  /** Runs `f` on the network half: at once when it is loaded, else when it has loaded. */
  const via = (f: (d: Delivery) => unknown) => {
    if (dv) f(dv);
    else
      void load()
        .then(f)
        .catch((e) => reportError("sdk", e));
  };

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

  function touchSession(): string {
    if (opts.sessionId) return opts.sessionId(); // the host app owns the id
    const now = Date.now();
    // the property's timeout (event policy) wins over the option, so client and engine agree
    const timeout = s.cfg.sessionTimeoutSeconds
      ? s.cfg.sessionTimeoutSeconds * 1000
      : sessionTimeout;
    if (now - v.session.at > timeout) {
      v.session = { id: uuidv7(), at: now };
      v.campaign = undefined;
    }
    v.session.at = now;
    if (v.wasGranted) store.set(`${ns}sid`, JSON.stringify(v.session));
    return v.session.id;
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

  const consent = (): Record<Purpose, ConsentStatus> =>
    Object.fromEntries(PURPOSES.map((p) => [p, gate.status(p)])) as Record<Purpose, ConsentStatus>;

  /** utm_* and community of the current URL, remembered for the session; undefined when none was ever seen. */
  function campaignOf(): CampaignContext | undefined {
    if (!dom) return v.campaign;
    const qs = new URLSearchParams(snapped?.u ? new URL(snapped.u).search : location.search);
    const found: CampaignContext = {};
    for (const [k, p] of [
      ["source", "utm_source"],
      ["medium", "utm_medium"],
      ["name", "utm_campaign"],
      ["term", "utm_term"],
      ["content", "utm_content"],
      ["community", "community"],
    ] as const) {
      const x = qs.get(p);
      if (x) found[k] = x.slice(0, 128);
    }
    if (Object.keys(found).length) v.campaign = found;
    return v.campaign;
  }

  /** Where the event happened: the page's URL, referrer and language; in a worker only language and time zone. */
  function surroundings(): WireEvent["context"] {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (dom)
      return {
        pageUrl: snapped?.u ?? location.href,
        referrer: snapped?.r ?? document.referrer,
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

  /** The valid traceparent for this event: the option's, else (propagateTrace) the active span's (DX-107, OP-88). */
  function traceOf(): string | undefined {
    try {
      return (
        validTraceparent(opts.traceparent?.()) ?? (opts.propagateTrace ? h.otel?.() : undefined)
      );
    } catch {
      return undefined;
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
    if (v.groupId !== undefined) attrs.$group_id = v.groupId;
    if (typeof to?.dedupeId === "string" && to.dedupeId && to.dedupeId.length <= 256)
      attrs.$dedupe_id = to.dedupeId; // IN-37
    // per call, then setGroupContext, then init, then group()
    const group = to?.groupId ?? groupContext.groupId ?? opts.groupId ?? v.groupId;
    const named = { ...opts.groups, ...groupContext.groups, ...to?.groups };
    const p = purposeOf(eventName) ?? "analytics"; // unknown purposes are filtered before send
    const tp = traceOf(); // DX-107: asked once per event
    const role = to?.role ?? v.role;
    return {
      eventId: uuidv7(),
      eventName,
      ...(pin !== undefined && Number.isInteger(pin) && pin > 0 ? { schemaVersion: pin } : {}),
      ...(to?.dedupeKey ? { dedupeKey: to.dedupeKey } : {}),
      occurredAt: new Date(snapped?.t ?? Date.now()).toISOString(),
      subject: v.accountId
        ? { propertyIdScoped: v.anon, accountId: v.accountId }
        : { propertyIdScoped: v.anon },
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
        ...(role ? { role } : {}),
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
      h.note?.(name, attrs);
    if (s.destroyed || s.halted || gate.status("analytics") === "denied") return; // denied: drop outright
    if (s.cfg.enabled === false) return; // kill switch: not even held
    // unknown: hold in memory only (no storage, no network) until a decision arrives
    q.push(make(name, attrs, to));
    if (granted() && q.items.length >= batchSize()) void flush();
    else if (granted()) schedule(interval());
  }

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
          h.onConsent?.();
        })
      : Promise.resolve();
  const k: Kernel = {
    opts,
    dom,
    s,
    q,
    log,
    gate,
    rawGate,
    ns,
    configured,
    retry,
    appHeaders,
    tr,
    cfgStore,
    configKey,
    cfgSubs,
    sentSubs,
    endpoint,
    url,
    granted,
    anon: () => v.anon,
    visitorToken,
    reportError,
    remember: (kind, error, events) => void h.remember?.(kind, error, events),
    batchSize,
    interval,
    purposeOf,
    onConsent: () => h.onConsent?.(),
    readyDone: () => readyResolve(),
    preflight: async () => {
      if (!hydrated) await hydration; // a custom async store is read before anything is sent
      await loading; // and what an earlier tab left is in the queue
    },
    schedule,
    enqueue,
    setRemote: (f) => {
      remote = f;
    },
    v,
    store,
    custom,
    storageKind,
    maxQueue,
    persistTarget: queueTarget !== undefined,
    sessionTimeout,
    make,
    consent,
    hydrated: () => hydrated,
    via,
    firstConfig: () => via((d) => d.firstConfig()),
    loadQueue,
    getDelivery: () => dv,
  };
  const start = () => {
    installed = true;
    for (const f of pending.splice(0)) f();
  };
  const install = (x: { installExt(k: Kernel): Hooks }) => {
    Object.assign(h, x.installExt(k));
    h.restore?.();
  };
  setUp = true;
  for (const e of early) reportError("storage", e);
  const unsub = gate.subscribe(() => h.onConsent?.());
  gate.bind?.({ read: () => load().then((d) => d.readStored()) });
  if (link.now) {
    install(link.now);
    h.onConsent?.();
    start();
  } else
    extP = link.load?.().then(
      (x) => {
        if (s.destroyed) return;
        install(x);
        h.onConsent?.();
        start();
      },
      (e) => reportError("sdk", e),
    );

  /** Runs an event call with the time and page it was made at (a call that waited for this code keeps them). */
  const at = (s: Snap | undefined, f: () => void) => {
    snapped = s;
    try {
      f();
    } finally {
      snapped = undefined;
    }
  };
  const client: Core = {
    track: (name, attrs = {}, to, s) => at(s, () => enqueue(name, attrs, to)),
    identify: (ids, traits: Attrs = {}, o, s) =>
      when(() =>
        at(s, () => {
          if (ids.accountId !== v.accountId) h.account?.(ids.accountId);
          v.accountId = ids.accountId;
          enqueue("identify", traits, o);
          gate.refresh?.(); // a stored-consent gate reads the signed-in person's answers again
        }),
      ),
    alias: (previousId, s) => at(s, () => enqueue("alias", { previousId })),
    group: (id, traits = {}, o, s) => {
      v.groupId = id;
      const kind = typeof traits.kind === "string" && traits.kind ? traits.kind : "account";
      v.groupsByKind = { ...v.groupsByKind, [kind]: id };
      at(s, () => enqueue("group", { ...traits, groupId: id }, o));
    },
    trait: (t, s) => at(s, () => enqueue("trait", t)),
    getAnonymousId: () => v.anon,
    setAnonymousId(id) {
      if (!id) return;
      v.anon = id;
      if (v.wasGranted) store.set(`${ns}aid`, id);
    },
    getAccountId: () => v.accountId,
    flush,
    droppedExpired: () => s.expired,
    status: () => (s.halted ? "wrong_region" : "ok"),
    wrongRegion: () => s.halted,
    ready: () => Promise.all([extP, hydration, readyP]).then(() => loading),
    config: () => s.cfg,
    sdkStatus: () => (dv ? dv.sdkStatus() : okStatus()),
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
      v.role = r || undefined;
    },
    diagnostics: () => need(h.diag),
    setGroupContext(ctx) {
      groupContext = ctx ? { ...ctx } : {};
    },
    reset: () => when(() => need(h.reset)),
    flagCache: {
      get: () => (v.wasGranted ? cfgStore.get(`${ns}flg`) : null),
      set: (val) => {
        if (v.wasGranted) cfgStore.set(`${ns}flg`, val);
      },
    },
    featuresCtx: () => need(h.fctx),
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
    },
  };
  // cross-domain handoff: its own chunk, started by the delivery chunk, so pages without the option never load it
  if (opts.handoff?.domains?.length) via((d) => d.startHandoff(opts.handoff as HandoffOptions));
  return client;
}
