import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };

const g = globalThis as { BIVROTHA_SILENCE_DEPRECATIONS?: unknown };

// A fresh module per test: the set of codes already warned about is process-wide.
const load = async () => {
  vi.resetModules();
  return {
    dep: await import("../../src/core/deprecation"),
    integrations: await import("../../src/integrations/index"),
  };
};

describe("deprecation warnings (DX-53)", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllEnvs();
    delete g.BIVROTHA_SILENCE_DEPRECATIONS;
  });

  it("names the code, the versions and the successor, and links the policy", async () => {
    const { dep } = await load();
    expect(dep.deprecationMessage("BV-DEP-0003", "bindAtlas", "0.2.0", "0.6.0", "bindAuth")).toBe(
      "[bivrotha] BV-DEP-0003: bindAtlas is deprecated since 0.2.0 and is removed in 0.6.0; use bindAuth. https://bivrotha.com/docs/deprecation-policy#bv-dep-0003",
    );
  });

  it("bindAtlas warns exactly once with BV-DEP-0003", async () => {
    const { integrations } = await load();
    const atlas = { onAuthChange: () => () => {} };
    const bv = { identify: vi.fn(), trait: vi.fn(), reset: vi.fn() };
    integrations.bindAtlas(atlas, bv);
    integrations.bindAtlas(atlas, bv);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("BV-DEP-0003");
    expect(String(warn.mock.calls[0]?.[0])).toContain("removed in 0.6.0");
  });

  it("cookiemonGate warns exactly once with BV-DEP-0004 and still returns the gate", async () => {
    const { integrations } = await load();
    const a = integrations.cookiemonGate({ has: () => true });
    integrations.cookiemonGate({ has: () => true });
    expect(a.status("analytics")).toBe("granted");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("BV-DEP-0004");
  });

  it("the supported names do not warn", async () => {
    const { integrations } = await load();
    integrations.cookieMunchGate({ has: () => true });
    expect(warn).not.toHaveBeenCalled();
  });

  it("is silent with BIVROTHA_SILENCE_DEPRECATIONS=1, as a variable or a page global", async () => {
    vi.stubEnv("BIVROTHA_SILENCE_DEPRECATIONS", "1");
    const a = await load();
    a.dep.warnOnce("BV-DEP-9001", "x");
    vi.unstubAllEnvs();
    g.BIVROTHA_SILENCE_DEPRECATIONS = "1";
    const b = await load();
    b.dep.warnOnce("BV-DEP-9002", "y");
    expect(warn).not.toHaveBeenCalled();
  });
});

// The `deprecations` section of the one conformance file: every SDK that warns writes these lines.
type DeprecationCase = {
  name: string;
  code: string;
  symbol: string;
  since: string;
  removeIn: string;
  successor: string;
  env: Record<string, string>;
  calls: number;
  writes: number;
  message?: string;
};
const { deprecations } = suite as unknown as { deprecations: { cases: DeprecationCase[] } };

describe("conformance: deprecations", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllEnvs();
  });
  for (const c of deprecations.cases)
    it(c.name, async () => {
      for (const [k, v] of Object.entries(c.env)) vi.stubEnv(k, v);
      const { dep } = await load();
      for (let i = 0; i < c.calls; i++)
        dep.warnDeprecated(c.code, c.symbol, c.since, c.removeIn, c.successor);
      expect(warn).toHaveBeenCalledTimes(c.writes);
      if (c.message) expect(warn.mock.calls[0]?.[0]).toBe(c.message);
    });
});
