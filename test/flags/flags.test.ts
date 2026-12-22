import { describe, expect, it, vi } from "vitest";
import vectors from "../../testdata/flags-v2-vectors.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import {
  bucket,
  createFlags,
  type Decision,
  type EvalContext,
  evaluate,
  evaluateWith,
  type Flag,
  matches,
} from "../../src/flags/index";

const flag: Flag = {
  key: "checkout",
  enabled: true,
  default_variant: "control",
  variants: [
    { key: "control", weight: 50 },
    { key: "b", weight: 50 },
  ],
};

// the shared vectors predate `rule_id` (AJ-71); they pin variant, value and exposure
const withoutRule = ({ rule_id: _r, ...d }: Decision): Decision => d;

describe("flags", () => {
  it("matches the engine hash", () => {
    expect(bucket("variant", "checkout", "u1").toFixed(12)).toBe("0.224690276589");
  });
  it("is sticky per subject", () => {
    for (let i = 0; i < 50; i++)
      expect(evaluate(flag, `u${i}`, true)).toEqual(evaluate(flag, `u${i}`, true));
  });
  it("needs the purpose and audience", () => {
    expect(evaluate(flag, "u1", false)).toEqual({
      variant: "control",
      value: "control",
      exposure: false,
    });
    expect(evaluate({ ...flag, audience: "vip" }, "u1", true).exposure).toBe(false);
  });
  it("emits one exposure, and nothing personal without consent", async () => {
    const track = vi.fn();
    const fetchMock = vi.fn(async (..._a: unknown[]) => ({
      ok: true,
      json: async () => ({ flags: [flag] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const mk = (s: string) =>
      createFlags({
        failed,
        endpoint: "http://x",
        propertyKey: "k",
        gate: { status: () => s },
        subject: () => "u1",
        track,
      });
    expect(await mk("denied").variant("checkout")).toBe("control");
    expect(track).not.toHaveBeenCalled();
    // the flag document is configuration: it is fetched without consent, with no subject in the URL
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://x/v1/flags?k=k");
    const f = mk("granted");
    const v = await f.variant("checkout");
    await f.variant("checkout");
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("$exposure", {
      flag: "checkout",
      variant: v,
      rule_id: "fallthrough",
    });
  });

  it("exposure: false reads the variant; exposed() records it once (AJ-71)", async () => {
    const track = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ flags: [flag] }) })),
    );
    const f = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => "u1",
      track,
    });
    const v = await f.variant("checkout", { exposure: false });
    await f.value("checkout", "x", { exposure: false });
    expect(track).not.toHaveBeenCalled();
    expect(await f.exposed("checkout")).toBe(true);
    expect(await f.exposed("checkout")).toBe(false);
    expect(await f.variant("checkout")).toBe(v); // already exposed: nothing more is sent
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("$exposure", {
      flag: "checkout",
      variant: v,
      rule_id: "fallthrough",
    });
    expect(await f.exposed("nope")).toBe(false);
  });

  it("a changed bucket id or variant is exposed again; reset forgets (AJ-71)", async () => {
    const track = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ flags: [flag] }) })),
    );
    let id = "u1";
    const f = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => id,
      track,
    });
    await f.variant("checkout");
    id = "u2"; // identify: the account id replaces the anonymous id
    await f.variant("checkout");
    expect(track).toHaveBeenCalledTimes(2);
    f.reset();
    await f.variant("checkout");
    expect(track).toHaveBeenCalledTimes(3);
  });

  it("names the rule that decided in the exposure (AJ-71)", () => {
    const ruled: Flag = {
      ...flag,
      rules: [
        { id: "vip", conditions: [{ attr: "audience", op: "in", value: ["vip"] }] },
        { conditions: [{ attr: "subject", op: "eq", value: "u2" }], variant: "b" },
      ],
    };
    const d = evaluateWith(ruled, { subject: "u1", personalization: true, segments: ["vip"] });
    expect(d.exposure).toBe(true);
    expect(d.rule_id).toBe("vip");
    const fixed = evaluateWith(ruled, { subject: "u2", personalization: true });
    expect(fixed).toMatchObject({ variant: "b", exposure: false, rule_id: "rule_1" });
    expect(evaluateWith(ruled, { subject: "u3", personalization: true }).rule_id).toBe(
      "fallthrough",
    );
    expect(evaluateWith(ruled, { subject: "u1", personalization: false }).rule_id).toBeUndefined();
  });

  it("uses the edge's prediction scores as traits with predictedTraits (PRD-4)", async () => {
    const scored: Flag = {
      ...flag,
      rules: [
        {
          conditions: [{ attr: "trait.predicted.churn", op: "gt", value: 0.5 }],
          variant: "b",
        },
      ],
    };
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => ({ flags: [scored], traits: { "predicted.churn": 0.9 } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const f = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => "u1",
      track: vi.fn(),
      predictedTraits: true,
    });
    expect(await f.variant("checkout")).toBe("b");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://x/v1/flags?k=k&subject=u1");
  });
});

// Same vectors as engine/crates/experiment tests: SDK and engine must agree on ruleset v2.
describe("flags ruleset v2", () => {
  const ctx = (o: Partial<Parameters<typeof evaluateWith>[1]> = {}) => ({
    subject: "u1",
    personalization: true,
    ...o,
  });
  it("orders rules: the first match wins, then the fallthrough", () => {
    const f: Flag = {
      ...flag,
      rollout_pct: 0,
      rules: [
        { conditions: [{ attr: "trait.plan", op: "eq", value: "pro" }], variant: "b" },
        { conditions: [{ attr: "audience", op: "in", value: ["vip"] }], variant: "control" },
        { conditions: [{ attr: "trait.age", op: "gte", value: 18 }], rollout_pct: 100 },
      ],
    };
    expect(evaluateWith(f, ctx({ traits: { plan: "pro", age: 30 } }))).toMatchObject({
      variant: "b",
      exposure: false,
    });
    expect(evaluateWith(f, ctx({ segments: ["vip"] })).variant).toBe("control");
    expect(evaluateWith(f, ctx({ traits: { age: 18 } })).exposure).toBe(true);
    expect(evaluateWith(f, ctx())).toEqual({
      variant: "control",
      value: "control",
      exposure: false,
    });
  });
  it("operators and missing attributes", () => {
    const c = (attr: string, op: string, value?: unknown) =>
      matches(
        { attr, op, value },
        {
          subject: "u1",
          personalization: true,
          environment: "prod",
          traits: { n: 5, s: "beta-user", tags: ["a", "b"] },
        },
      );
    expect(c("trait.n", "gt", 4) && !c("trait.n", "lt", 5) && c("trait.n", "lte", 5)).toBe(true);
    expect(c("trait.n", "in", [1, 5]) && c("trait.s", "contains", "beta")).toBe(true);
    expect(c("trait.tags", "contains", "b") && c("environment", "eq", "prod")).toBe(true);
    expect(c("subject", "in", ["u1"]) && c("trait.missing", "not_exists")).toBe(true);
    expect(c("trait.missing", "neq", 1)).toBe(true);
    expect(c("trait.missing", "eq", 1) || c("trait.missing", "gt", 0)).toBe(false);
    expect(c("trait.n", "gt", "4") || c("trait.n", "bogus", 1)).toBe(false);
  });
  it("typed values, environments and schedule", () => {
    const f: Flag = {
      ...flag,
      type: "number",
      variants: [
        { key: "control", weight: 1, value: 10 },
        { key: "b", weight: 1, value: 20 },
      ],
      environments: ["prod"],
      start_at: "2026-12-17T10:00:00Z",
      end_at: "2026-12-18T10:00:00.500+01:00",
    };
    const start = Date.parse("2026-12-17T10:00:00Z");
    expect(start).toBe(1_797_501_600_000);
    const at = (environment: string | undefined, now: number) =>
      evaluateWith(f, ctx({ environment, now }));
    expect(at("prod", start).exposure).toBe(true);
    expect(typeof at("prod", start).value).toBe("number");
    expect(at("prod", start - 1).value).toBe(10);
    expect(at("dev", start).exposure).toBe(false);
    expect(at(undefined, start).exposure).toBe(false);
    expect(at("prod", start + 86_400_000).exposure).toBe(false);
  });
  it("buckets by the sticky id and returns typed values with a type-checked fallback", async () => {
    const track = vi.fn();
    const bool: Flag = {
      key: "new_nav",
      enabled: true,
      default_variant: "off",
      type: "boolean",
      variants: [
        { key: "off", weight: 0, value: false },
        { key: "on", weight: 1, value: true },
      ],
    };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ version: 2, environment: "prod", flags: [bool] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const f = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => "anon-1",
      stickyId: () => "acct-9",
      track,
    });
    expect(await f.value("new_nav", false)).toBe(true);
    expect(await f.value("new_nav", "x")).toBe("x"); // served boolean, asked for a string
    expect(await f.value("missing", 3)).toBe(3);
    expect(track).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    f.reset();
    await f.variant("new_nav");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenCalledTimes(2);
  });
});

describe("flags v3: purpose, bucket id, preferences (AJ-67, AJ-68, AJ-69)", () => {
  const two = [
    { key: "control", weight: 50 },
    { key: "b", weight: 50 },
  ];
  const doc = (flags: Flag[], extra: object = {}) => {
    const fetchMock = vi.fn(async (_u: string) => ({
      ok: true,
      json: async () => ({ version: 2, flags, ...extra }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  type Opts = Partial<Parameters<typeof createFlags>[0]> & { personalization?: string };
  const mk = (o: Opts = {}) => {
    const track = vi.fn();
    const { personalization = "denied", ...rest } = o;
    const f = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: (p: string) => (p === "personalization" ? personalization : "denied") },
      subject: () => undefined,
      track,
      ...rest,
    });
    return { f, track };
  };
  const nec: Flag = {
    key: "release",
    enabled: true,
    default_variant: "control",
    purpose: "necessary",
    variants: two,
  };

  it("serves a necessary flag without consent, from the id the caller gives", async () => {
    doc([nec]);
    const { f, track } = mk();
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) seen.add(await f.variant("release", { bucketId: `${i}id` }));
    expect([...seen].sort()).toEqual(["b", "control"]);
    // exposures need analytics consent, which is denied here
    expect(track).not.toHaveBeenCalled();
  });
  it("serves a necessary flag's exposure when analytics is granted", async () => {
    doc([nec]);
    const track = vi.fn();
    const f = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: (p: string) => (p === "analytics" ? "granted" : "denied") },
      subject: () => undefined,
      track,
    });
    const v = await f.variant("release", { bucketId: "id1" });
    await f.variant("release", { bucketId: "id1" });
    const expected = evaluateWith(nec, { subject: "id1", personalization: false }).exposure;
    expect(track).toHaveBeenCalledTimes(expected ? 1 : 0);
    if (expected)
      expect(track).toHaveBeenCalledWith("$exposure", {
        flag: "release",
        variant: v,
        rule_id: "fallthrough",
      });
  });
  it("uses only fixed rules and the kill switch when there is no id", async () => {
    const fixed: Flag = {
      ...nec,
      key: "fixed",
      rollout_pct: 100,
      rules: [{ conditions: [{ attr: "environment", op: "eq", value: "prod" }], variant: "b" }],
    };
    doc([nec, fixed], { environment: "prod" });
    const { f } = mk();
    expect(await f.variant("fixed")).toBe("b");
    expect(await f.variant("release")).toBe("control"); // a split needs an id
    doc([{ ...nec, enabled: false }]);
    f.reset();
    expect(await f.variant("release", { bucketId: "id1" })).toBe("control");
  });
  it("leaves personalization flags closed without consent", async () => {
    doc([{ ...nec, key: "plain", purpose: "personalization" }]);
    const { f, track } = mk();
    expect(await f.variant("plain", { bucketId: "id1" })).toBe("control");
    expect(track).not.toHaveBeenCalled();
  });
  it("hashes first_seen_id flags on the browser's first id, not the account id", async () => {
    const fsi: Flag = {
      ...nec,
      key: "fsi",
      purpose: "personalization",
      bucket_by: "first_seen_id",
    };
    doc([fsi]);
    let sticky = "anon-1";
    const { f } = mk({
      personalization: "granted",
      subject: () => "anon-1",
      stickyId: () => sticky,
      firstSeenId: () => "anon-1",
    });
    const before = await f.variant("fsi");
    sticky = "account-9"; // identify()
    expect(await f.variant("fsi")).toBe(before);
    // a server-known first id fills in on a device that never saw the first one
    doc([fsi], { bucketId: "anon-1" });
    const { f: other } = mk({
      personalization: "granted",
      subject: () => "anon-2",
      stickyId: () => "account-9",
      predictedTraits: true,
    });
    expect(await other.variant("fsi")).toBe(before);
  });
  it("reads audiences and preferences from the document; explicit options win", async () => {
    const vip: Flag = {
      ...nec,
      key: "vip",
      purpose: "personalization",
      rollout_pct: 0,
      rules: [
        { conditions: [{ attr: "audience", op: "in", value: ["seg-1"] }], variant: "b" },
        { conditions: [{ attr: "preference.tier", op: "eq", value: "gold" }], variant: "b" },
      ],
    };
    doc([vip], { segments: ["seg-1"], preferences: { tier: "basic" } });
    const { f } = mk({
      personalization: "granted",
      subject: () => "u1",
      predictedTraits: true,
    });
    expect(await f.variant("vip")).toBe("b"); // the audience from the document
    expect(await f.variant("vip", { segments: [] })).toBe("control"); // explicit options win
    expect(await f.variant("vip", { segments: [], preferences: { tier: "gold" } })).toBe("b");
  });
});

describe("shared v2 vectors (sdk/flags-v2-vectors.json)", () => {
  const v = vectors as unknown as {
    bucket: { salt: string; flag: string; subject: string; value: string }[];
    flags: Flag[];
    cases: { name: string; flag: string; ctx: EvalContext; expect: Decision }[];
  };
  it.each(v.bucket)("bucket($salt, $flag, $subject)", (b) => {
    expect(bucket(b.salt, b.flag, b.subject).toFixed(12)).toBe(b.value);
  });
  it.each(v.cases)("$name", (c) => {
    const f = v.flags.find((x) => x.key === c.flag) as Flag;
    expect(withoutRule(evaluateWith(f, c.ctx))).toEqual(c.expect);
  });
  // v3: purpose, bucket_by with bucket_id, preference.<key>
  const v3 = (vectors as unknown as { v3: { flags: Flag[]; cases: typeof v.cases } }).v3;
  it.each(v3.cases)("v3: $name", (c) => {
    const f = v3.flags.find((x) => x.key === c.flag) as Flag;
    expect(withoutRule(evaluateWith(f, c.ctx))).toEqual(c.expect);
  });
});
