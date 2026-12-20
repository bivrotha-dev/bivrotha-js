// The browser section of the one SDK conformance file (MOB-5): sdk/conformance.json.
// The public mirror copies it to testdata/conformance.json and repoints this import (overlay.py).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../../conformance.json" with { type: "json" };
import { checkStepCase, type Recorded, type StepCase } from "../../../conformance-kit/src/compare";
import { cmpGate } from "../../src/consent/gate";
import { createClient } from "../../src/core/client";
import { type BivrothaError, failed } from "../../src/core/errors";
import { globMatch, redact, rejectReason } from "../../src/core/rules";
import type { Attrs, ConsentGate, ConsentStatus, RemoteConfig } from "../../src/core/types";
import { expandBatch } from "../core/wire";

// What a case expects of the requests is compared by the conformance kit (one implementation for this
// test and for `bivrotha-conformance run`); the public mirror imports @bivrotha/conformance.
type Case = StepCase;
type RuleVector = {
  name: string;
  config: RemoteConfig;
  sdkVersion: string;
  visitor: string;
  sampleRate?: number;
  events: { name: string; attributes?: Attrs }[];
  expect: { name: string; attributes: Attrs }[];
};
const { browser, mobile } = suite as unknown as {
  browser: { cases: Case[] };
  mobile: {
    invariants: { eventId: string; purpose: string; schemaVersion: number | null };
    rules: RuleVector[];
  };
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

function gate() {
  let s: ConsentStatus = "unknown";
  const subs = new Set<() => void>();
  const g: ConsentGate & { set(v: ConsentStatus): void } = {
    status: () => s,
    subscribe: (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    set(v) {
      s = v;
      for (const f of subs) f();
    },
  };
  return g;
}

/** The requests the SDK made through the stubbed fetch, as the kit compares them (all accepted). */
const recorded = (): Recorded[] =>
  fetchMock.mock.calls.map(([u, i]) => {
    const url = new URL(String(u));
    return {
      method: String(i?.method ?? "GET"),
      path: url.pathname,
      search: url.search,
      headers: Object.fromEntries(
        Object.entries((i?.headers ?? {}) as Record<string, string>).map(([k, v]) => [
          k.toLowerCase(),
          v,
        ]),
      ),
      body: i?.body ? JSON.parse(String(i.body)) : null,
      status: 202,
    };
  });

const sentBatches = () =>
  fetchMock.mock.calls.map((c) => expandBatch(JSON.parse(String(c[1]?.body ?? "{}"))));

// `restart` (requires ["restart"]): the page closes and a new one opens on the same storage.
for (const c of browser.cases.filter((x) => (x.requires ?? []).every((r) => r === "restart"))) {
  it(c.name, async () => {
    const g = gate();
    const make = () =>
      createClient({ propertyKey: "pk", remoteConfig: false, consent: g, ...c.init });
    let cl = make();
    for (const s of c.steps) {
      if (s.do === "track")
        for (let i = 0; i < (s.times ?? 1); i++) cl.track(s.name ?? "e", undefined, s.options);
      else if (s.do === "consent") g.set(s.state as ConsentStatus);
      else if (s.do === "flush") await cl.flush();
      else if (s.do === "restart") {
        cl.destroy();
        cl = make();
        await cl.ready(); // the new page has read what the old one left
      } else if (s.do === "net")
        fetchMock.mockImplementation(async () =>
          s.state === "ok"
            ? new Response(null, { status: 202 })
            : new Response(null, { status: Number(s.state) || 503 }),
        );
      else throw new Error(`unknown step ${s.do}`);
    }
    await cl.flush();
    const failures = checkStepCase(c, {
      requests: recorded(),
      storageEmpty: localStorage.length === 0,
      queueEmpty: Object.keys(localStorage).every(
        (k) => !/^bvr_(.+_)?q$/.test(k) || JSON.parse(localStorage.getItem(k) || "[]").length === 0,
      ),
    });
    cl.destroy(); // before the assertion, so one failing case does not leave its instance running
    expect(failures).toEqual([]);
  });
}

it("every accepted event meets the shared invariants", async () => {
  const g = gate();
  const cl = createClient({ propertyKey: "pk", remoteConfig: false, consent: g });
  g.set("granted");
  cl.track("a");
  await cl.flush();
  const events = sentBatches().flat();
  expect(events.length).toBeGreaterThan(0);
  for (const e of events) {
    expect(String(e.eventId)).toMatch(new RegExp(mobile.invariants.eventId));
    // null: the field is left off unless the app pins a version (EV-56)
    expect(e.schemaVersion ?? null).toBe(mobile.invariants.schemaVersion);
  }
  cl.destroy();
});

// Remote-config rules, shared with the mobile SDKs (`mobile.rules`): one config drops and redacts
// the same events in a browser and in an app. These are the functions the client sends through.
for (const v of mobile.rules) {
  it(`rules: ${v.name}`, () => {
    const sent = v.events
      .filter((e) => !rejectReason(v.config, e.name, v.sdkVersion, v.visitor, v.sampleRate ?? 1))
      .map((e) => ({ name: e.name, attributes: redact(e.attributes ?? {}, v.config.redact) }));
    expect(sent).toEqual(v.expect);
  });
}

type LookalikeCase = {
  name: string;
  call: {
    op: string;
    seed?: string;
    context?: Record<string, unknown>;
    options?: object;
    body?: object;
  };
  request?: { method: string; path: string; body: unknown; headers?: Record<string, string> };
  response?: unknown;
  result?: unknown;
  status?: number;
  visitorToken?: string;
  error?: boolean | { status: number; code: string };
};
const sentRequests = (withHeaders: boolean) =>
  fetchMock.mock.calls.map(([u, i]) => ({
    method: i?.method,
    path: new URL(String(u)).pathname,
    body: JSON.parse(String(i?.body)),
    ...(withHeaders ? { headers: i?.headers } : {}),
  }));
// RC-77: recommend() adds `timeoutMs` (its timeout minus 50 ms) to a POST body; the shared cases
// compare everything else, so the SDK's own timeout is dropped before the comparison. RC-74: so is
// the locale it adds from the browser's language when the call names none.
const withoutTimeout = (r: { body?: unknown }) => {
  const { timeoutMs: _t, ...body } = (r.body ?? {}) as Record<string, unknown>;
  return { ...r, body };
};
const withoutDefaultLocale = (r: { body?: unknown }, call: unknown) => {
  const sent = withoutTimeout(r);
  if ((call as { locale?: unknown } | undefined)?.locale !== undefined) return sent;
  const { locale: _l, ...body } = sent.body;
  return { ...sent, body };
};
for (const c of (suite as unknown as { lookalike: { cases: LookalikeCase[] } }).lookalike.cases) {
  it(`lookalike: ${c.name}`, async () => {
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify(c.response ?? {}), { status: c.status ?? 200 }),
    );
    const { createFeatures } = await import("../../src/features/index");
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon_1",
      visitorToken: () => c.visitorToken,
    });
    const run = () =>
      c.call.op === "lookalike"
        ? f.lookalike(c.call.context, c.call.options)
        : f.lookalikeScore(c.call.seed ?? "", c.call.options);
    if (typeof c.error === "object") {
      await expect(run()).rejects.toMatchObject({ status: c.error.status, code: c.error.code });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      return;
    }
    if (c.error) {
      await expect(run()).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
      return;
    }
    expect(await run()).toEqual(c.result);
    const { headers, ...want } = c.request ?? { method: "", path: "", body: null };
    const sent = sentRequests(true);
    expect(sent.map(({ headers: _, ...r }) => r)).toEqual([want]);
    // header names are case-insensitive; the SDK sends them lower-case
    for (const [k, v] of Object.entries(headers ?? {}))
      expect(((sent[0]?.headers ?? {}) as Record<string, string>)[k.toLowerCase()]).toBe(v);
  });
}

// recommend returns the items array (ids normalised) with the whole response attached
for (const c of (suite as unknown as { recommend: { cases: LookalikeCase[] } }).recommend.cases) {
  it(`recommend: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(c.response ?? {})));
    const { createFeatures } = await import("../../src/features/index");
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon-1",
    });
    const items = await f.recommend(c.call.body as never);
    const want = c.result as { items: { id: string }[] } & Record<string, unknown>;
    expect(items.map((i) => i.id)).toEqual(want.items.map((i) => i.id));
    expect(items.items).toEqual(items);
    expect(items.removed).toEqual(want.removed);
    for (const k of ["recId", "strategy", "variant", "fallback", "personalized"] as const)
      expect(items[k], k).toEqual(want[k]);
    // the browser adds the visitor's subject (consent granted) and the default limit to the vector's body
    const body = c.request?.body as Record<string, unknown>;
    expect(sentRequests(false).map((r) => withoutDefaultLocale(r, c.call.body))).toEqual([
      { ...c.request, body: { subject: "anon-1", ...body, limit: body.limit ?? 6 } },
    ]);
  });
}

// RC-78: no subject and options a query can carry is GET /v1/recommend; anything else stays a POST.
for (const c of (suite as unknown as { recommendGet: { cases: LookalikeCase[] } }).recommendGet
  .cases) {
  it(`recommendGet: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(c.response ?? {})));
    const { createFeatures } = await import("../../src/features/index");
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "unknown" },
      subject: () => undefined,
    });
    const items = await f.recommend(c.call.body as never);
    const want = c.result as { items: { id: string }[] } & Record<string, unknown>;
    expect(items.map((i) => i.id)).toEqual(want.items.map((i) => i.id));
    expect(items.recId).toBe(want.recId);
    const sent = fetchMock.mock.calls.map(([u, i]) => {
      const url = new URL(String(u));
      url.searchParams.delete("k");
      return {
        method: i?.method ?? "GET",
        path: url.pathname,
        ...(i?.body === undefined
          ? {}
          : { body: withoutDefaultLocale({ body: JSON.parse(String(i.body)) }, c.call.body).body }),
        ...(url.search ? { query: Object.fromEntries(url.searchParams) } : {}),
      };
    });
    expect(sent).toEqual([c.request]);
  });
}

// EV-70: the app id header. `header` is what every request to the edge carries (null = absent).
type AppIdCase = Omit<Case, "expect"> & {
  appId: string | null;
  expect: { sent?: string[][]; header: string | null };
};
for (const c of (suite as unknown as { appId: { cases: AppIdCase[] } }).appId.cases) {
  it(`appId: ${c.name}`, async () => {
    const g = gate();
    const cl = createClient({
      propertyKey: "pk",
      remoteConfig: false,
      consent: g,
      ...(c.appId ? { appId: c.appId } : {}),
    });
    for (const s of c.steps) {
      if (s.do === "track") cl.track(s.name ?? "e");
      else if (s.do === "consent") g.set(s.state as ConsentStatus);
      else if (s.do === "flush") await cl.flush();
      else throw new Error(`unknown step ${s.do}`);
    }
    await cl.flush();
    if (c.expect.sent) {
      const names = sentBatches().map((b) =>
        b.map((e) => e.eventName).filter((n) => !String(n).startsWith("$")),
      );
      expect(names.filter((b) => b.length)).toEqual(c.expect.sent);
    }
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const [, init] of fetchMock.mock.calls)
      expect((init?.headers ?? {})["X-Bivrotha-App"] ?? null).toBe(c.expect.header);
    cl.destroy();
  });
}

// EV-21, EV-22: typed context and the session id. `expect.context` is contained in the context of
// every sent event; `expect.sessionId` is "same" (one id for all of them) or the exact id.
type TypedContextCase = Omit<Case, "expect"> & {
  sdks?: string[];
  init?: Record<string, unknown>;
  /** The page URL (path and query) the client starts on; the test resets it afterwards. */
  landing?: string;
  expect: { sent?: string[][]; sessionId?: string; context?: Record<string, unknown> };
};
for (const c of (
  suite as unknown as { typedContext: { cases: TypedContextCase[] } }
).typedContext.cases.filter((x) => !x.sdks || x.sdks.includes("js"))) {
  it(`typedContext: ${c.name}`, async () => {
    if (c.landing) window.history.pushState({}, "", c.landing);
    const g = gate();
    const cl = createClient({
      propertyKey: "pk",
      remoteConfig: false,
      consent: g,
      ...(c.init as object),
      // the vector names the host's id as a string; the browser option is a function returning it
      ...(typeof (c.init as { sessionId?: unknown })?.sessionId === "string"
        ? { sessionId: () => (c.init as { sessionId: string }).sessionId }
        : {}),
    });
    for (const s of c.steps) {
      if (s.do === "track") cl.track(s.name ?? "e");
      else if (s.do === "consent") g.set(s.state as ConsentStatus);
      else if (s.do === "flush") await cl.flush();
      else throw new Error(`unknown step ${s.do}`);
    }
    await cl.flush();
    const events = sentBatches().flat();
    if (c.expect.sent) {
      const names = sentBatches().map((b) =>
        b.map((e) => e.eventName).filter((n) => !String(n).startsWith("$")),
      );
      expect(names.filter((b) => b.length)).toEqual(c.expect.sent);
    }
    expect(events.length).toBeGreaterThan(0);
    const ctx = events.map((e) => e.context as Record<string, unknown>);
    for (const x of ctx) if (c.expect.context) expect(x).toMatchObject(c.expect.context);
    if (c.expect.sessionId === "same") {
      expect(new Set(ctx.map((x) => x.sessionId)).size).toBe(1);
      expect(String(ctx[0]?.sessionId)).toMatch(/^[0-9a-f-]{36}$/);
    } else if (c.expect.sessionId) {
      for (const x of ctx) expect(x.sessionId).toBe(c.expect.sessionId);
    }
    cl.destroy();
    if (c.landing) window.history.pushState({}, "", "/");
  });
}

// DX-3: the region option picks the host from the generated REGIONS table; an explicit endpoint wins.
type RegionCase = {
  name: string;
  region: "us" | "eu" | "uk" | "apac";
  baseUrl: string | null;
  host: string;
  requires?: string[];
};
for (const c of (suite as unknown as { regions: { cases: RegionCase[] } }).regions.cases.filter(
  (x) => !x.requires?.length,
)) {
  it(`regions: ${c.name}`, async () => {
    const g = gate();
    g.set("granted");
    const cl = createClient({
      propertyKey: "pk",
      remoteConfig: false,
      consent: g,
      region: c.region,
      ...(c.baseUrl ? { endpoint: c.baseUrl } : {}),
    });
    cl.track("a");
    await cl.flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const [u] of fetchMock.mock.calls) expect(new URL(String(u)).host).toBe(c.host);
    cl.destroy();
  });
}

// DX-5: feature-key globs and DX-11: credential prefixes (client SDKs), from the shared file.
const dx = suite as unknown as {
  featureGlob: { cases: { name: string; pattern: string; key: string; matches: boolean }[] };
  credentialPrefix: {
    cases: {
      name: string;
      client: string;
      key: string;
      throws?: string;
      warnings?: number;
      warning?: string;
    }[];
  };
};
for (const c of dx.featureGlob.cases)
  it(`feature glob: ${c.name}`, () => {
    expect(globMatch(c.pattern, c.key)).toBe(c.matches);
  });
for (const c of dx.credentialPrefix.cases.filter((x) => x.client === "browser"))
  it(`credential prefix: ${c.name}`, () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const init = () => createClient({ propertyKey: c.key, remoteConfig: false, logger });
    if (c.throws) {
      expect(init).toThrowError(expect.objectContaining({ code: c.throws }));
      return;
    }
    init().destroy();
    expect(logger.warn).toHaveBeenCalledTimes(c.warnings ?? 0);
    if (c.warning) expect(logger.warn.mock.calls[0]?.[1]).toContain(c.warning);
  });

type ErrorModelCase = {
  name: string;
  status: number;
  headers: Record<string, string>;
  body: unknown;
  expect: {
    code?: string;
    retryable?: boolean;
    retryAfter?: number | null;
    fix?: Record<string, unknown> | null;
  };
};
for (const c of (suite as unknown as { errorModel: { cases: ErrorModelCase[] } }).errorModel
  .cases) {
  it(`errorModel: ${c.name}`, async () => {
    const text = typeof c.body === "string" ? c.body : JSON.stringify(c.body);
    const e = await failed(new Response(text, { status: c.status, headers: c.headers }), "x").catch(
      (x: unknown) => x as BivrothaError,
    );
    if (c.expect.code !== undefined) expect(e.code).toBe(c.expect.code);
    if (c.expect.retryable !== undefined) expect(e.retryable).toBe(c.expect.retryable);
    if (c.expect.retryAfter !== undefined) expect(e.retryAfter ?? null).toBe(c.expect.retryAfter);
    if (c.expect.fix === null) expect(e.fix).toBeUndefined();
    else if (c.expect.fix !== undefined) expect(e.fix).toMatchObject(c.expect.fix);
  });
}

// cmp-category-map: the gate asks the CMP for banner categories instead of purpose names.
type CmpMapCase = {
  name: string;
  cmp: Record<string, boolean>;
  map: Record<string, string | string[]>;
  nativeFirst?: boolean;
  purpose: string;
  expect: ConsentStatus;
};
for (const c of (suite as unknown as { cmpCategoryMap: { cases: CmpMapCase[] } }).cmpCategoryMap
  .cases) {
  it(`cmpCategoryMap: ${c.name}`, () => {
    const gate = cmpGate(
      { has: (n: string) => c.cmp[n] },
      { map: c.map, ...(c.nativeFirst ? { nativeFirst: true } : {}) },
    );
    expect(gate.status(c.purpose as Parameters<typeof gate.status>[0])).toBe(c.expect);
  });
}

// PF-3: a feature's label survives featuresLabelled(); features() stays numbers only
for (const c of (
  suite as unknown as {
    featureLabel: {
      cases: { name: string; patterns: string[]; response: unknown; result: unknown }[];
    };
  }
).featureLabel.cases) {
  it(`featureLabel: ${c.name}`, async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(c.response)));
    const { createFeatures } = await import("../../src/features/index");
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "anon-1",
    });
    expect(await f.featuresLabelled(c.patterns)).toEqual(c.result);
  });
}

// RC-79: one rule for failures. One attempt; 429, 5xx, timeout and network failure resolve an empty
// list with fallback "unavailable"; 400, 401, 403, 404, 413 and 421 throw; throwOnError throws all.
type FailureCase = {
  name: string;
  call: {
    op: "recommend";
    body: Record<string, unknown>;
    options?: { throwOnError?: boolean; clientThrowOnError?: boolean };
  };
  request: { method: string; path: string; body: unknown };
  response: { status?: number; body?: unknown; networkError?: boolean; hang?: boolean };
  result?: Record<string, unknown>;
  error?: { status: number; code: string };
  sentTimeoutMs?: number;
};
for (const c of (suite as unknown as { recommendFailure: { cases: FailureCase[] } })
  .recommendFailure.cases) {
  it(`recommendFailure: ${c.name}`, async () => {
    const r = c.response;
    fetchMock.mockImplementation(async () => {
      if (r.networkError) throw new TypeError("failed to fetch");
      if (r.hang) return new Promise<Response>(() => {});
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
    });
    const { createFeatures } = await import("../../src/features/index");
    const f = createFeatures({
      failed,
      endpoint: "https://e",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => "u1",
      ...(c.call.options?.clientThrowOnError ? { throwOnError: true } : {}),
    });
    const { subject: _s, ...body } = c.call.body;
    const o = c.call.options?.throwOnError;
    const run = () =>
      f.recommend({ ...body, ...(o === undefined ? {} : { throwOnError: o }) } as never);
    if (c.error) {
      await expect(run()).rejects.toMatchObject(c.error);
    } else {
      const got = await run();
      const want = c.result as { items: unknown[] } & Record<string, unknown>;
      expect([...got]).toEqual(want.items);
      for (const k of ["fallback", "personalized", "error", "recId"])
        if (k in want) expect(got[k as "fallback"], k).toEqual(want[k]);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [u, init] = fetchMock.mock.calls[0] ?? [];
    expect(new URL(String(u)).pathname).toBe(c.request.path);
    expect(init?.method).toBe(c.request.method);
    const { timeoutMs, locale, ...sent } = JSON.parse(String(init?.body));
    // RC-74: a POST without a locale of its own carries the visitor's language (the browser default)
    expect(locale).toBe(navigator.language);
    // the browser SDK reads the subject from its own state, not from the call
    expect(sent).toEqual(c.request.body);
    if (c.sentTimeoutMs !== undefined) expect(timeoutMs).toBe(c.sentTimeoutMs);
  });
}
