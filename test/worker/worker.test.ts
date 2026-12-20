import { readFileSync } from "node:fs";
import vm from "node:vm";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json" with { type: "json" };
import {
  ALARM_NAME,
  type AsyncStore,
  createWorkerClient,
  WORKER_VERSION,
  type WorkerOptions,
} from "../../src/worker";

const mem = (m = new Map<string, string>()): AsyncStore & { m: Map<string, string> } => ({
  m,
  getItem: async (k) => m.get(k) ?? null,
  setItem: async (k, v) => void m.set(k, v),
  removeItem: async (k) => void m.delete(k),
});

// biome-ignore lint/suspicious/noExplicitAny: wire events are inspected by field name
type Ev = Record<string, any>;
type Sent = { url: string; init: RequestInit; body: { events: Ev[]; sentAt: string } };
/** A recording edge: the remote config is `cfg`; batches answer `status`. */
function edge(status = 202, cfg: object = {}) {
  const sent: Sent[] = [];
  let configReads = 0;
  const f = (async (u: unknown, init: RequestInit = {}) => {
    if (String(u).includes("/v1/sdk-config")) {
      configReads++;
      return new Response(JSON.stringify(cfg));
    }
    sent.push({ url: String(u), init, body: JSON.parse(String(init.body)) });
    return new Response(null, { status });
  }) as typeof fetch;
  return { sent, f, reads: () => configReads };
}

const opts = (e: ReturnType<typeof edge>, over: Partial<WorkerOptions> = {}): WorkerOptions => ({
  key: "bvp_test",
  storage: mem(),
  fetch: e.f,
  ...over,
});

const DAY = 24 * 60 * 60 * 1000;

describe("worker entry", () => {
  it("version matches the package", () => {
    expect(WORKER_VERSION).toBe(pkg.version);
  });

  it("stores and sends nothing before consent, then delivers after setConsent('granted')", async () => {
    const e = edge();
    const storage = mem();
    const c = createWorkerClient(opts(e, { storage, surface: "extension" }));
    await c.track("extension_signed_in", { plan: "free" });
    await c.flush();
    expect(e.sent).toHaveLength(0);
    expect(e.reads()).toBe(0);
    expect(storage.m.size).toBe(0);
    await c.setConsent("granted");
    expect(e.sent).toHaveLength(1);
    const s = e.sent[0] as Sent;
    expect(s.url).toBe("https://edge.bivrotha.com/v1/batch?k=bvp_test");
    expect(typeof s.body.sentAt).toBe("string");
    const ev = s.body.events[0] as Ev;
    expect(ev.eventName).toBe("extension_signed_in");
    expect(ev.provenance).toEqual({ sdk: "bivrotha-js-worker", sdkVersion: WORKER_VERSION });
    expect(ev.purposes).toEqual(["PURPOSE_ANALYTICS"]);
    expect(Object.keys(ev.context).sort()).toEqual(["locale", "surface", "timezone"]);
    expect(ev.context.surface).toBe("extension");
    expect(storage.m.get("bvr_w_aid")).toBe(ev.subject.propertyIdScoped);
  });

  it("denied drops held events; revoking purges storage", async () => {
    const e = edge();
    const storage = mem();
    const c = createWorkerClient(opts(e, { storage }));
    await c.setConsent("denied");
    await c.track("a");
    await c.setConsent("granted");
    expect(e.sent).toHaveLength(0);
    await c.track("b"); // below the batch size: stored, not sent
    expect(storage.m.get("bvr_w_q")).toContain('"b"');
    await c.setConsent("denied");
    expect([...storage.m.keys()]).toEqual([]);
  });

  it("the queue survives a worker restart through the async store", async () => {
    const storage = mem();
    const down = edge(503);
    const c1 = createWorkerClient(opts(down, { storage, consent: "granted" }));
    await c1.ready();
    await c1.track("a");
    await c1.track("b");
    await c1.flush();
    expect(JSON.parse(storage.m.get("bvr_w_q") ?? "[]")).toHaveLength(2); // kept: 5xx is retried
    const up = edge();
    const c2 = createWorkerClient(opts(up, { storage, consent: "granted" }));
    await c2.ready();
    expect(up.sent[0]?.body.events.map((x) => x.eventName)).toEqual(["a", "b"]);
    expect(c2.getAnonymousId()).toBe(c1.getAnonymousId());
    expect(storage.m.get("bvr_w_q")).toBe("[]");
  });

  it("drops a batch the edge refuses for good, keeps one it answers 5xx or 429", async () => {
    const errors: string[] = [];
    const bad = edge(400);
    const c = createWorkerClient(
      opts(bad, { consent: "granted", onError: (x) => errors.push(`${x.kind}:${x.status}`) }),
    );
    await c.track("a");
    await c.flush();
    expect(bad.sent).toHaveLength(1);
    await c.flush();
    expect(bad.sent).toHaveLength(1); // dropped: nothing left to send
    expect(errors).toEqual(["send:400"]);
  });

  it("sends with keepalive under 60 KB and without it above", async () => {
    const e = edge();
    const c = createWorkerClient(opts(e, { consent: "granted", batchSize: 1 }));
    await c.track("small", { v: "x" });
    await c.track("large", { v: "y".repeat(70_000) });
    expect(e.sent.map((s) => s.init.keepalive)).toEqual([true, false]);
  });

  it("onAlarm flushes for the SDK's alarm and ignores every other", async () => {
    const e = edge();
    const c = createWorkerClient(opts(e, { consent: "granted" }));
    await c.track("a");
    expect(c.onAlarm("somebody-elses")).toBe(false);
    expect(e.sent).toHaveLength(0);
    expect(c.onAlarm(ALARM_NAME)).toBe(true);
    await c.flush(); // waits for the flush the alarm started
    expect(e.sent).toHaveLength(1);
  });

  it("allowEvents keeps every other event out of storage", async () => {
    const e = edge();
    const storage = mem();
    const allowEvents = ["extension_*"];
    const c = createWorkerClient(opts(e, { storage, consent: "granted", allowEvents }));
    await c.track("page_view");
    await c.track("extension_opened");
    const stored = JSON.parse(storage.m.get("bvr_w_q") ?? "[]") as { eventName: string }[];
    expect(stored.map((x) => x.eventName)).toEqual(["extension_opened"]);
  });

  it("applies the remote kill switch and redaction; a remote config cannot widen the allow list", async () => {
    const e = edge(202, { redact: ["email"], denyEvents: ["secret_*"] });
    const c = createWorkerClient(opts(e, { consent: "granted", allowEvents: ["a", "secret_x"] }));
    await c.track("a", { email: "x@y.z", keep: 1 });
    await c.track("secret_x");
    await c.track("not_allowed_locally");
    await c.flush();
    const events = e.sent.flatMap((s) => s.body.events);
    expect(events.map((x) => x.eventName)).toEqual(["a"]);
    expect(events[0]?.attributes).toMatchObject({ keep: 1 });
    expect(events[0]?.attributes.email).toBeUndefined();
    const off = edge(202, { enabled: false });
    const k = createWorkerClient(opts(off, { consent: "granted" }));
    await k.track("a");
    await k.flush();
    expect(off.sent).toHaveLength(0);
  });

  it("stamps sentAt when the batch is sent and keeps occurredAt; drops events past the max age", async () => {
    let clock = Date.parse("2026-12-01T00:00:00Z");
    const e = edge();
    const c = createWorkerClient(
      opts(e, {
        consent: "granted",
        now: () => clock,
        remoteConfig: false,
        maxEventAgeMs: 10 * DAY,
        fetch: (async (u, i) => {
          if (offline) throw new Error("offline");
          return e.f(u, i);
        }) as typeof fetch,
      }),
    );
    let offline = true;
    await c.track("old");
    clock += 11 * DAY;
    await c.track("recent");
    clock += DAY;
    offline = false;
    await c.flush();
    const body = e.sent[0]?.body;
    expect(body?.events.map((x) => x.eventName)).toEqual(["recent"]);
    expect(body?.events[0]?.occurredAt).toBe("2026-12-12T00:00:00.000Z");
    expect(body?.sentAt).toBe("2026-12-13T00:00:00.000Z");
    expect(c.droppedExpired).toBe(1);
  });

  it("actor and identify reach the wire; group sets $group_id", async () => {
    const e = edge();
    const c = createWorkerClient(
      opts(e, { consent: "granted", actor: { kind: "automation", id: "sync" }, batchSize: 3 }),
    );
    await c.identify({ accountId: "acct_1" }, { plan: "pro" });
    await c.group("g1");
    await c.track("x");
    const evs = e.sent[0]?.body.events ?? [];
    expect(evs.map((x) => x.eventName)).toEqual(["identify", "group", "x"]);
    expect(evs[2]?.actor).toEqual({ kind: "automation", id: "sync" });
    expect(evs[2]?.subject.accountId).toBe("acct_1");
    expect(evs[2]?.attributes.$group_id).toBe("g1");
  });
});

describe("the built worker file", () => {
  async function bundle() {
    const r = await build({
      entryPoints: ["src/worker.ts"],
      bundle: true,
      minify: true,
      target: "es2022",
      format: "iife",
      globalName: "W",
      write: false,
      legalComments: "none",
    });
    return r.outputFiles[0]?.text ?? "";
  }

  // The entry also holds the DOM-less page client (createWorkerInstance), which names `document`,
  // `localStorage` or `sendBeacon` in code its `dom: false` mode never reaches: what stays true is
  // that the page-only modules are not in it and that it runs with none of those globals (below).
  it("has no auto-capture code", async () => {
    const code = await bundle();
    for (const word of ["autocapture", "querySelector"])
      expect(code, word).not.toContain(word);
  });

  it("loads and delivers in a bare context with none of those globals", async () => {
    const code = await bundle();
    const calls: string[] = [];
    const ctx = vm.createContext({
      crypto: globalThis.crypto,
      // what any worker has: the page client reads them when it is created
      TextEncoder,
      TextDecoder,
      URL,
      URLSearchParams,
      performance,
      Headers,
      setTimeout,
      clearTimeout,
      AbortController,
      Response,
      console,
      fetch: async (u: string) => {
        calls.push(u);
        return new Response(null, { status: 202 });
      },
    });
    const W = vm.runInContext(`${code};W`, ctx) as {
      createWorkerClient: typeof createWorkerClient;
    };
    for (const g of ["window", "document", "localStorage", "navigator", "location"])
      expect(vm.runInContext(`typeof ${g}`, ctx), g).toBe("undefined");
    const store = new Map<string, string>();
    const c = W.createWorkerClient({
      key: "bvp_test",
      consent: "granted",
      remoteConfig: false,
      storage: {
        getItem: async (k) => store.get(k) ?? null,
        setItem: async (k, v) => void store.set(k, v),
        removeItem: async (k) => void store.delete(k),
      },
    });
    await c.track("extension_signed_in");
    await c.flush();
    expect(calls).toEqual(["https://edge.bivrotha.com/v1/batch?k=bvp_test"]);
  });

  it("is published as @bivrotha/sdk/worker with a size budget", () => {
    expect(pkg.exports["./worker"]).toEqual({
      types: "./dist/types/worker.d.ts",
      default: "./dist/worker.js",
    });
    const budget = JSON.parse(readFileSync(".size-limit.json", "utf8")) as { path: string }[];
    expect(budget.some((b) => b.path === "dist/worker.js")).toBe(true);
  });
});
