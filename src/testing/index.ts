/**
 * Test kit for the browser SDK: `import { createTestInstance } from "@bivrotha/sdk/testing"`.
 * An in-memory edge that records every event and answers reads, plus assertion helpers. The names
 * and messages match `@bivrotha/node/testing`, so a server test and a browser test read the same.
 * It needs a DOM (the jsdom or happy-dom environment of your test runner).
 */
import type { ConsentGate, EventMap, WireEvent } from "../core/types";
import {
  createInstance,
  type Flag,
  type FullOptions,
  type InAppMessage,
  type Instance,
} from "../full";

/** @since unreleased */
export interface MemoryEdge {
  /** Every event received, in order, as the SDK built it (batch defaults merged back in). */
  readonly events: WireEvent[];
  /** Every request: method, path with query, parsed body and headers (names lower-cased). */
  readonly requests: {
    method: string;
    path: string;
    body: unknown;
    headers: Record<string, string>;
  }[];
  /** Serve these from GET /v1/flags. */
  flags: Flag[];
  /** Serve this from GET /v1/profiles/{subject}/features: feature key to value, by subject. */
  profiles: Record<string, Record<string, unknown>>;
  /** Serve these items from POST /v1/recommend. */
  recommendations: ({ id: string; score?: number } & Record<string, unknown>)[];
  /** Serve these from GET /v1/profiles/{subject}/messages. */
  messages: InAppMessage[];
  /** Make the next n requests fail with this status. */
  failNext(status: number, n?: number): void;
  /** Forgets recorded events, requests and queued failures (the served data stays). */
  reset(): void;
  fetch: typeof fetch;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

/** The events of a POST /v1/batch body with its `defaults` merged back in, as the edge reads them. */
function unbatch(body: { events?: Record<string, unknown>[]; defaults?: Record<string, unknown> }) {
  const d = body.defaults ?? {};
  return (body.events ?? []).map((e) => {
    const out: Record<string, unknown> = { ...e };
    for (const k of ["context", "subject", "provenance"])
      if (d[k] && typeof d[k] === "object")
        out[k] = { ...(d[k] as object), ...(e[k] as object | undefined) };
    for (const k of ["purposes", "consentRef"])
      if (out[k] === undefined && d[k] !== undefined) out[k] = d[k];
    return out as unknown as WireEvent;
  });
}

/** An in-memory edge: records every event and request, answers the read routes. @since unreleased */
export function memoryEdge(): MemoryEdge {
  const failures: number[] = [];
  let minted = 0;
  const edge: MemoryEdge = {
    events: [],
    requests: [],
    flags: [],
    profiles: {},
    recommendations: [],
    messages: [],
    failNext(status, n = 1) {
      for (let i = 0; i < n; i++) failures.push(status);
    },
    reset() {
      edge.events.length = 0;
      edge.requests.length = 0;
      failures.length = 0;
    },
    fetch: async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      const headers = Object.fromEntries(
        [...new Headers(init?.headers).entries()].map(([k, v]) => [k.toLowerCase(), v]),
      );
      edge.requests.push({ method, path: url.pathname + url.search, body, headers });
      // like the edge: the caller's id (header, or `rid` in the query) is kept, else one is minted
      const rid = headers["x-request-id"] ?? url.searchParams.get("rid") ?? `mem-${++minted}`;
      const res = answer(method, url, body, rid);
      res.headers.set("x-request-id", rid);
      return res;
    },
  };
  const answer = (method: string, url: URL, body: unknown, requestId: string): Response => {
    const fail = failures.shift();
    if (fail) return json({ error: `http_${fail}`, message: "injected failure", requestId }, fail);
    const p = url.pathname;
    if (method === "POST" && p === "/v1/batch") {
      const events = unbatch(body as Parameters<typeof unbatch>[0]);
      edge.events.push(...events);
      // the real 202 shape: nine counters, one receipt per event in request order
      const status = url.searchParams.get("test") === "1" ? "test" : "accepted";
      const counters = {
        accepted: 0,
        quarantined: 0,
        duplicate: 0,
        test: 0,
        rejected: 0,
        valid: 0,
        anonymous: 0,
        sampled: 0,
        overBudget: 0,
        [status]: events.length,
      };
      return json(
        {
          ...counters,
          dryRun: false,
          warnings: [],
          events: events.map((e, index) => ({ index, id: e.eventId, status })),
          requestId,
        },
        202,
      );
    }
    if (p === "/v1/sdk-config") return json({});
    if (p === "/v1/flags") return json({ flags: edge.flags });
    if (method === "POST" && p === "/v1/recommend")
      return json({ recId: "mem-rec", strategy: "memory", items: edge.recommendations });
    let m = p.match(/^\/v1\/profiles\/([^/]+)\/features$/);
    if (m) {
      const f = edge.profiles[decodeURIComponent(m[1] ?? "")] ?? {};
      return json({ features: Object.entries(f).map(([key, value]) => ({ key, value })) });
    }
    m = p.match(/^\/v1\/profiles\/([^/]+)\/messages(\/read)?$/);
    if (m) {
      if (m[2]) return json({ read: ((body as { ids?: string[] })?.ids ?? []).length });
      return json({ messages: edge.messages });
    }
    return json({ ok: true });
  };
  return edge;
}

/** @since unreleased */
export interface TestInstance<E extends EventMap = EventMap> {
  instance: Instance<E>;
  edge: MemoryEdge;
  /** Flushes, then the events named `name` (optionally with attributes that include `attrs`). */
  tracked(name: string, attrs?: Record<string, unknown>): Promise<WireEvent[]>;
  /** Flushes, then throws unless `name` was tracked (with attributes that include `attrs`). */
  expectTracked(name: string, attrs?: Record<string, unknown>): Promise<WireEvent>;
  /** Flushes, then throws if `name` was tracked. */
  expectNotTracked(name: string): Promise<void>;
}

const includes = (a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
  Object.entries(b).every(([k, v]) => JSON.stringify(a[k]) === JSON.stringify(v));

/** Consent granted for every purpose, whatever the page says. */
const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
let made = 0;

/**
 * An instance wired to an in-memory edge: consent granted for every purpose (override with
 * `consent`), no remote config, memory storage, and events leave the queue at once. Call
 * `instance.destroy()` when the test ends. Needs a DOM environment.
 * @since unreleased
 */
export function createTestInstance<E extends EventMap = EventMap>(
  o: Partial<FullOptions> = {},
): TestInstance<E> {
  if (typeof window === "undefined" || typeof document === "undefined")
    throw new Error(
      "bivrotha: createTestInstance needs a DOM; set the test environment to jsdom or happy-dom",
    );
  const edge = memoryEdge();
  const instance = createInstance<E>({
    propertyKey: "bvp_test",
    endpoint: "https://edge.test",
    consent: granted,
    remoteConfig: false,
    storage: "memory",
    flushIntervalMs: 0,
    // two live instances may not share a name (and so a storage namespace)
    name: `test-${++made}`,
    ...o,
    fetch: edge.fetch,
  });
  const tracked = async (name: string, attrs?: Record<string, unknown>) => {
    await instance.flush({ wait: "delivered" });
    return edge.events.filter(
      (e) => e.eventName === name && (!attrs || includes(e.attributes, attrs)),
    );
  };
  return {
    instance,
    edge,
    tracked,
    async expectTracked(name, attrs) {
      const [hit] = await tracked(name, attrs);
      if (!hit) {
        const names = edge.events.map((e) => e.eventName).join(", ") || "none";
        throw new Error(
          `expected "${name}"${attrs ? ` with ${JSON.stringify(attrs)}` : ""} to be tracked; sent: ${names}`,
        );
      }
      return hit;
    },
    async expectNotTracked(name) {
      if ((await tracked(name)).length) throw new Error(`expected "${name}" not to be tracked`);
    },
  };
}
