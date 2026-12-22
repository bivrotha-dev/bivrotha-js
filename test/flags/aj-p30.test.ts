import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vectors from "../../testdata/flags-v2-vectors.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import {
  createFlags,
  type Decision,
  type EvalContext,
  evaluateWith,
  FLAGS_SDK_LEVEL,
  type Flag,
  parseSemver,
} from "../../src/flags/index";

type Case = { name: string; flag: string; ctx: EvalContext; expect: Decision };
const v4 = (vectors as unknown as { v4: { flags: Flag[]; cases: Case[] } }).v4;

describe("flags level 3 vectors (AJ-70, AJ-73)", () => {
  it.each(v4.cases)("$name", (c) => {
    const f = v4.flags.find((x) => x.key === c.flag) as Flag;
    // rule_id (AJ-P32) names the rule that decided; the shared vectors predate it
    const { rule_id: _r, ...got } = evaluateWith(f, c.ctx);
    expect(got).toEqual(c.expect);
  });
});

describe("min_sdk (AJ-73)", () => {
  const f: Flag = {
    key: "newer",
    enabled: true,
    default_variant: "control",
    variants: [
      { key: "control", weight: 50 },
      { key: "b", weight: 50 },
    ],
  };
  it("serves the default of a flag written for a newer evaluator", () => {
    const ctx = { subject: "u10", personalization: true };
    expect(evaluateWith({ ...f, min_sdk: FLAGS_SDK_LEVEL + 1 }, ctx)).toEqual({
      variant: "control",
      value: "control",
      exposure: false,
    });
    expect(evaluateWith({ ...f, min_sdk: FLAGS_SDK_LEVEL }, ctx).exposure).toBe(true);
  });
  it("logs once per flag", async () => {
    const warn = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ flags: [{ ...f, min_sdk: 9 }] }),
      })),
    );
    const flags = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => "u1",
      track: vi.fn(),
      warn,
    });
    expect(await flags.variant("newer")).toBe("control");
    await flags.variant("newer");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("level 9");
  });
});

describe("parseSemver", () => {
  it("reads up to three integers, ignoring v and a suffix", () => {
    expect(parseSemver("3.10.0")).toEqual([3, 10, 0]);
    expect(parseSemver("v3.2")).toEqual([3, 2, 0]);
    expect(parseSemver("7")).toEqual([7, 0, 0]);
    expect(parseSemver("1.2.3-rc.1+b5")).toEqual([1, 2, 3]);
  });
  it.each(["", "abc", "1..2", "1.2.3.4", "1.x", "-1", "v", 3, null])("%j is not a version", (s) => {
    expect(parseSemver(s)).toBeNull();
  });
});

describe("bucket_by group (AJ-70) through the browser flags module", () => {
  const inv: Flag = {
    key: "inventory_v2",
    enabled: true,
    default_variant: "control",
    bucket_by: "group:store",
    variants: [
      { key: "control", weight: 50 },
      { key: "b", weight: 50 },
    ],
  };
  const mk = (groups: () => Record<string, string>, track = vi.fn()) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ flags: [inv] }) })),
    );
    return {
      track,
      f: createFlags({
        failed,
        endpoint: "http://x",
        propertyKey: "k",
        gate: { status: () => "granted" },
        subject: () => "u_1",
        groups,
        track,
      }),
    };
  };
  it("hashes on the group id and records it on the exposure", async () => {
    const { f, track } = mk(() => ({ store: "s_9" }));
    expect(await f.variant("inventory_v2")).toBe("b");
    expect(await f.variant("inventory_v2")).toBe("b");
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("$exposure", {
      flag: "inventory_v2",
      variant: "b",
      rule_id: "fallthrough",
      group_kind: "store",
      group_id: "s_9",
    });
  });
  it("exposes again when the person switches to another group", async () => {
    let now: Record<string, string> = { store: "s_9" };
    const { f, track } = mk(() => now);
    await f.variant("inventory_v2");
    now = { store: "store-9" }; // hashes to control: a different group, a different exposure
    expect(await f.variant("inventory_v2")).toBe("control");
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenLastCalledWith("$exposure", {
      flag: "inventory_v2",
      variant: "control",
      rule_id: "fallthrough",
      group_kind: "store",
      group_id: "store-9",
    });
  });
  it("serves the default and no exposure without a group of that kind", async () => {
    const { f, track } = mk(() => ({ team: "s_9" }));
    expect(await f.variant("inventory_v2")).toBe("control");
    expect(track).not.toHaveBeenCalled();
  });
  it("takes a per-call override", async () => {
    const { f } = mk(() => ({}));
    expect(await f.variant("inventory_v2", { groups: { store: "s_9" } })).toBe("b");
  });
});

describe("a document older than the max age is revalidated on the next evaluation (AJ-Q9)", () => {
  const live: Flag = {
    key: "kill_me",
    enabled: true,
    default_variant: "off",
    variants: [
      { key: "on", weight: 1 },
      { key: "off", weight: 0 },
    ],
  };
  let killed = false;
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    killed = false;
    fetchMock = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      if (init?.headers?.["if-none-match"] && !killed) return { status: 304, ok: false };
      const tag = killed ? '"2"' : '"1"';
      return {
        status: 200,
        ok: true,
        headers: { get: (n: string) => (n === "etag" ? tag : null) },
        json: async () => ({ flags: [killed ? { ...live, enabled: false } : live] }),
      };
    });
    // the usage counters (AJ-75) go to their own route: fetchMock counts the document fetches only
    vi.stubGlobal("fetch", (url: string, init?: unknown) =>
      String(url).includes("/v1/flags/usage")
        ? Promise.resolve({ status: 204, ok: true })
        : (fetchMock as (...a: unknown[]) => unknown)(url, init),
    );
  });
  afterEach(() => vi.useRealTimers());
  const mk = (extra: Partial<Parameters<typeof createFlags>[0]> = {}) =>
    createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => "u1",
      track: vi.fn(),
      ...extra,
    });
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it("default: after 31 s one conditional fetch, then the killed flag serves its default", async () => {
    const f = mk();
    expect(await f.variant("kill_me")).toBe("on");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(31_000);
    killed = true;
    expect(await f.variant("kill_me")).toBe("on"); // the held document answers at once
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual({ headers: { "if-none-match": '"1"' } });
    expect(await f.variant("kill_me")).toBe("off");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("a document younger than the max age is not refetched", async () => {
    const f = mk();
    await f.variant("kill_me");
    await tick(29_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("a 304 renews the document for another max age", async () => {
    const f = mk();
    await f.variant("kill_me");
    await tick(31_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 304
    await tick(20_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await tick(11_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("flagsMaxAgeMs 0 never refetches, and an idle instance makes no request", async () => {
    const f = mk({ flagsMaxAgeMs: () => 0 });
    await f.variant("kill_me");
    await tick(3_600_000);
    killed = true;
    expect(await f.variant("kill_me")).toBe("on");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const idle = mk();
    await tick(3_600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    f.touch();
    idle.touch();
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("an idle instance never fetches at all", async () => {
    mk();
    await tick(3_600_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("the value is at least 5 s", async () => {
    const f = mk({ flagsMaxAgeMs: () => 100 });
    await f.variant("kill_me");
    await tick(3_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(3_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("a longer max age holds the document longer", async () => {
    const f = mk({ flagsMaxAgeMs: () => 120_000 });
    await f.variant("kill_me");
    await tick(100_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("a tab coming back revalidates an old document, and tells the listeners when it changed", async () => {
    const onRefreshed = vi.fn();
    const f = mk({ onRefreshed });
    await f.variant("kill_me");
    await tick(60_000);
    killed = true;
    f.touch();
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onRefreshed).toHaveBeenCalledTimes(1);
    expect(await f.variant("kill_me")).toBe("off");
  });
  it("does not stack requests while one is running", async () => {
    const f = mk();
    await f.variant("kill_me");
    await tick(60_000);
    killed = true;
    await Promise.all([f.variant("kill_me"), f.variant("kill_me"), f.variant("kill_me")]);
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("keeps the held document when the revalidation fails, and retries after one max age", async () => {
    const f = mk();
    await f.variant("kill_me");
    fetchMock.mockImplementationOnce(async () => {
      throw new Error("offline");
    });
    await tick(31_000);
    expect(await f.variant("kill_me")).toBe("on");
    await tick(0);
    expect(await f.variant("kill_me")).toBe("on");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await tick(31_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("does not revalidate while the change stream is open", async () => {
    class ES {
      static last: ES | undefined;
      constructor(public url: string) {
        ES.last = this;
      }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal("EventSource", ES);
    const f = mk();
    await f.variant("kill_me");
    const close = f.stream(() => {});
    await tick(120_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    close?.();
    await tick(31_000);
    await f.variant("kill_me");
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
