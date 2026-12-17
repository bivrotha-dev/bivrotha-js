import { resolveGate } from "./consent";
import { Queue } from "./queue";
import type { Attrs, ConsentGate, InitOptions, WireEvent } from "./types";
import { uuidv7 } from "./uuid";

const SDK_VERSION = "0.1.1";
const AID = "bvr_aid";
const DEFAULT_ENDPOINT = "https://edge.bivrotha.com";

export interface Client {
  track(name: string, attrs?: Attrs): void;
  identify(ids: { accountId: string }): void;
  trait(traits: Attrs): void;
  flush(): Promise<void>;
  reset(): void;
  destroy(): void;
  /** Context for the lazy features module. */
  featuresCtx(): {
    endpoint: string;
    propertyKey: string;
    gate: ConsentGate;
    subject(): string | undefined;
    /** Flag bucketing id: the account id once identified (sticky across devices), else anon. */
    stickyId(): string | undefined;
  };
}

export function createClient(opts: InitOptions): Client {
  const gate: ConsentGate = resolveGate(opts.consent);
  const endpoint = (opts.endpoint ?? DEFAULT_ENDPOINT).replace(/\/$/, "");
  const batchSize = opts.batchSize ?? 20;
  const q = new Queue(opts.maxQueue ?? 500);
  const log = (...a: unknown[]) => opts.debug && console.debug("[bivrotha]", ...a);
  let anon = uuidv7();
  let accountId: string | undefined;
  let traits: Attrs = {};
  let wasGranted = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;

  const granted = () => gate.status("analytics") === "granted";
  const url = (path: string) => `${endpoint}${path}?k=${encodeURIComponent(opts.propertyKey)}`;

  function schedule(ms: number) {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, ms);
  }

  async function flush(): Promise<void> {
    if (!granted() || sending || q.items.length === 0) return;
    sending = true;
    const batch = q.take(batchSize);
    try {
      const res = await fetch(url("/v1/batch"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: batch }),
        keepalive: true,
      });
      // 4xx (except 408/429) is permanent: drop rather than retry forever. Delivery is at-least-once; eventId dedupes.
      if (
        res.ok ||
        (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)
      ) {
        q.drop(batch.length);
        failures = 0;
      } else throw new Error(`status ${res.status}`);
    } catch (err) {
      failures++;
      log("send failed", err);
      // exponential backoff, capped at 60s, full jitter
      schedule(Math.random() * Math.min(60_000, 1000 * 2 ** failures));
      sending = false;
      return;
    }
    sending = false;
    if (q.items.length > 0) schedule(0);
  }

  /** Called on consent change and at init. */
  function onConsent() {
    const g = granted();
    if (g && !wasGranted) {
      wasGranted = true;
      try {
        const saved = localStorage.getItem(AID);
        if (saved) anon = saved;
        else localStorage.setItem(AID, anon);
      } catch {
        // storage blocked: in-memory id
      }
      q.persist = true;
      q.load();
      schedule(0);
    } else if (!g && wasGranted) {
      wasGranted = false;
      q.persist = false;
      q.purge();
      try {
        localStorage.removeItem(AID);
      } catch {
        // nothing stored
      }
      // Revoke notice: sent without storage, carries no profile data.
      const body = JSON.stringify({ events: [make("consent.revoke", {})] });
      if (!navigator.sendBeacon?.(url("/v1/batch"), body)) {
        void fetch(url("/v1/batch"), { method: "POST", body, keepalive: true }).catch(() => {});
      }
    } else if (!g) {
      // never granted: keep nothing but the small in-memory buffer
      q.persist = false;
    }
  }

  function make(eventName: string, attributes: Attrs): WireEvent {
    return {
      eventId: uuidv7(),
      eventName,
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      subject: accountId ? { propertyIdScoped: anon, accountId } : { propertyIdScoped: anon },
      purposes: ["PURPOSE_ANALYTICS"], // the edge rejects events without a purpose; sent only after analytics consent
      context: {
        pageUrl: location.href,
        referrer: document.referrer,
        locale: navigator.language,
      },
      attributes,
      provenance: { sdk: "bivrotha-js", sdkVersion: SDK_VERSION },
    };
  }

  function enqueue(name: string, attrs: Attrs) {
    if (gate.status("analytics") === "denied") return; // denied: drop outright
    // unknown: hold in memory only (no storage, no network) until a decision arrives
    q.push(make(name, attrs));
    if (granted() && q.items.length >= batchSize) void flush();
    else if (granted()) schedule(opts.flushIntervalMs ?? 2000);
  }

  const onHide = () => {
    if (document.visibilityState !== "hidden" || !granted() || q.items.length === 0) return;
    const body = JSON.stringify({ events: q.take(q.items.length) });
    // eventId dedupes if the beacon and a fetch both land
    if (navigator.sendBeacon?.(url("/v1/batch"), body)) q.drop(q.items.length);
  };
  document.addEventListener("visibilitychange", onHide);
  const unsub = gate.subscribe(onConsent);
  onConsent();

  return {
    track: (name, attrs = {}) => enqueue(name, attrs),
    identify: (ids) => {
      accountId = ids.accountId;
      enqueue("identify", {});
    },
    trait: (t) => {
      traits = { ...traits, ...t };
      enqueue("trait", t);
    },
    flush,
    reset() {
      accountId = undefined;
      traits = {};
      anon = uuidv7();
      q.purge();
      try {
        if (wasGranted) localStorage.setItem(AID, anon);
        else localStorage.removeItem(AID);
      } catch {
        // storage blocked
      }
    },
    featuresCtx: () => ({
      endpoint,
      propertyKey: opts.propertyKey,
      gate,
      subject: () => (granted() ? anon : undefined),
      stickyId: () => (granted() ? (accountId ?? anon) : undefined),
    }),
    destroy() {
      unsub();
      document.removeEventListener("visibilitychange", onHide);
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
