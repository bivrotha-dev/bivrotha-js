import { afterEach, describe, expect, it, vi } from "vitest";
import conformance from "../../testdata/conformance.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import { createFlags, type Flag, type FlagsCtx } from "../../src/flags/index";

const half: Flag = {
  key: "hero",
  enabled: true,
  default_variant: "control",
  variants: [
    { key: "control", weight: 50 },
    { key: "b", weight: 50 },
  ],
};
const all = (key: string): Flag => ({ ...half, variants: [{ key, weight: 1 }] });

const ctx = (o: Partial<FlagsCtx> & { consent?: string } = {}) => {
  const track = vi.fn();
  const { consent = "granted", ...rest } = o;
  return {
    track,
    c: {
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => consent },
      subject: () => "u1",
      track,
      ...rest,
    } as FlagsCtx,
  };
};

const serve = (doc: unknown) => {
  const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => doc }));
  vi.stubGlobal("fetch", f);
  return f;
};

afterEach(() => vi.unstubAllGlobals());

describe("flags: bootstrap and synchronous reads", () => {
  it("peek equals the async read for many subjects and needs no request", async () => {
    const f = serve({ flags: [half] });
    for (let i = 0; i < 300; i++) {
      const { c } = ctx({ initial: { flags: [half] } });
      c.subject = () => `u${i}`;
      const fl = createFlags(c);
      expect(fl.hasDoc()).toBe(true);
      expect(fl.variantSync("hero")).toBe(await fl.variant("hero"));
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("sends exactly one $exposure when the bootstrap and the live document agree", async () => {
    const f = serve({ flags: [half] });
    const { c, track } = ctx({ initial: [half] });
    const fl = createFlags(c);
    const v = fl.variantSync("hero");
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("$exposure", {
      flag: "hero",
      variant: v,
      rule_id: "fallthrough",
    });
    expect(await fl.refresh()).toBe(true);
    await fl.variant("hero");
    expect(f).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("sends a second $exposure only when the live document changes the variant", async () => {
    const { c, track } = ctx({ initial: [all("a")] });
    const fl = createFlags(c);
    expect(fl.variantSync("hero")).toBe("a");
    serve({ flags: [all("b")] });
    await fl.refresh();
    expect(fl.variantSync("hero")).toBe("b");
    expect(fl.variantSync("hero")).toBe("b");
    expect(track.mock.calls.map((x) => x[1])).toEqual([
      { flag: "hero", variant: "a", rule_id: "fallthrough" },
      { flag: "hero", variant: "b", rule_id: "fallthrough" },
    ]);
  });

  it("returns the fallback without personalization consent, even with a bootstrap", () => {
    const { c, track } = ctx({
      consent: "denied",
      initial: [all("b")],
      variants: { hero: "b" },
    });
    const fl = createFlags(c);
    expect(fl.variantSync("hero", { fallback: "off" })).toBe("off");
    expect(fl.valueSync("hero", "off")).toBe("off");
    expect(track).not.toHaveBeenCalled();
  });

  it("serves server-decided variants until a document is held, with no exposure and no request without consent", () => {
    const f = serve({ flags: [all("c")] });
    const { c, track } = ctx({ variants: { hero: "b" } });
    const fl = createFlags(c);
    expect(fl.hasDoc()).toBe(false);
    expect(fl.variantSync("hero")).toBe("b");
    expect(fl.variantSync("other", { fallback: "off" })).toBe("off");
    expect(track).not.toHaveBeenCalled();
    expect(f).toHaveBeenCalled(); // reading warms the document
    const denied = createFlags(ctx({ consent: "denied", variants: { hero: "b" } }).c);
    expect(denied.variantSync("hero")).toBe("control");
  });

  it("keeps the last document for return visits and reads it synchronously", async () => {
    let saved: string | null = null;
    const cache = { get: () => saved, set: (v: string) => (saved = v) };
    serve({ flags: [all("b")], environment: "prod" });
    const first = createFlags(ctx({ cache }).c);
    expect(await first.variant("hero")).toBe("b");
    expect(JSON.parse(saved ?? "null").flags).toHaveLength(1);
    const f = serve({ flags: [] });
    const again = createFlags(ctx({ cache }).c);
    expect(again.variantSync("hero")).toBe("b");
    expect(again.hasDoc()).toBe(true);
    expect(f).not.toHaveBeenCalled();
    // nothing is read from the cache without consent
    expect(createFlags(ctx({ cache, consent: "denied" }).c).hasDoc()).toBe(false);
  });

  it("valueSync returns the typed value and the fallback on another type", () => {
    const typed: Flag = {
      ...half,
      type: "json",
      variants: [{ key: "on", weight: 1, value: { steps: 4 } }],
    };
    const fl = createFlags(ctx({ initial: [typed] }).c);
    expect(fl.valueSync("hero", { steps: 3 })).toEqual({ steps: 4 });
    expect(fl.valueSync("hero", "text")).toBe("text");
  });
});

describe("shared conformance: flagSync", () => {
  type Case = {
    name: string;
    flags: Flag[];
    consent: string[];
    subject: string;
    flag: string;
    fallback?: string;
    ready: boolean;
    reads?: number;
    expect: { variant: string; exposures: number };
  };
  const cases = (conformance as unknown as { flagSync: { cases: Case[] } }).flagSync.cases;
  it.each(cases)("$name", (c) => {
    serve({ flags: c.flags });
    const track = vi.fn();
    const fl = createFlags({
      failed,
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: (p: string) => (c.consent.includes(p) ? "granted" : "denied") },
      subject: () => c.subject,
      track,
      ...(c.ready ? { initial: c.flags } : {}),
    } as FlagsCtx);
    let got = "";
    for (let i = 0; i < (c.reads ?? 1); i++)
      got = fl.variantSync(c.flag, c.fallback ? { fallback: c.fallback } : {});
    expect(got).toBe(c.expect.variant);
    expect(track).toHaveBeenCalledTimes(c.expect.exposures);
  });
});
