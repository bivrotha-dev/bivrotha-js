import { afterEach, describe, expect, it, vi } from "vitest";
import { cmpGate, setGpcPolicy } from "../../src/consent/index";
import { resolveGate } from "../../src/core/consent";
import { cookiemonGate } from "../../src/integrations/index";

afterEach(() => {
  Object.defineProperty(navigator, "globalPrivacyControl", {
    value: undefined,
    configurable: true,
  });
});

describe("cmpGate", () => {
  it("is unknown with an empty api (fail closed)", () => {
    expect(cmpGate({}).status("analytics")).toBe("unknown");
  });
  it("maps has() and reacts to changes, with unsubscribe", () => {
    let v: boolean | undefined = true;
    let cb = () => {};
    const off = vi.fn();
    const g = cmpGate({
      has: () => v,
      onChange: (f) => {
        cb = f;
        return off;
      },
    });
    expect(g.status("analytics")).toBe("granted");
    const fn = vi.fn();
    const un = g.subscribe(fn);
    v = false;
    cb();
    expect(g.status("analytics")).toBe("denied");
    un();
    expect(off).toHaveBeenCalled();
  });
  it("GPC overrides granted", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    expect(cmpGate({ has: () => true }).status("analytics")).toBe("denied");
  });
});

describe("respectGpc policy", () => {
  it("can be switched off or decided per region", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const g = cmpGate({ has: () => true });
    setGpcPolicy(false);
    expect(g.status("analytics")).toBe("granted");
    let inRegion = true;
    setGpcPolicy(() => inRegion);
    expect(g.status("analytics")).toBe("denied");
    inRegion = false;
    expect(g.status("analytics")).toBe("granted");
    setGpcPolicy(true);
    expect(g.status("analytics")).toBe("denied");
  });
});

describe("cmpGate by global name", () => {
  it("reads the first present global, looked up on every call", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: false, configurable: true });
    const g = globalThis as { MyCmp?: unknown };
    const gate = cmpGate("MyCmp");
    expect(gate.status("analytics")).toBe("unknown");
    g.MyCmp = { has: () => true };
    try {
      expect(gate.status("analytics")).toBe("granted");
      expect(resolveGate("MyCmp").status("analytics")).toBe("granted");
    } finally {
      delete g.MyCmp;
    }
  });
  it("resolveGate: nothing = unknown; deprecated aliases still resolve", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: false, configurable: true });
    expect(resolveGate(undefined).status("analytics")).toBe("unknown");
    const g = globalThis as { CookieMon?: unknown };
    g.CookieMon = { has: () => false };
    try {
      expect(resolveGate("cookiemon").status("analytics")).toBe("denied");
      expect(cookiemonGate().status("analytics")).toBe("denied");
    } finally {
      delete g.CookieMon;
    }
  });
});

describe("cookieMunchGate", () => {
  it("reads the CookieMunch global before the old CookieMon one", async () => {
    const { cookieMunchGate } = await import("../../src/integrations/index");
    Object.defineProperty(navigator, "globalPrivacyControl", { value: false, configurable: true });
    const g = globalThis as { CookieMunch?: unknown; CookieMon?: unknown };
    g.CookieMon = { has: () => false };
    g.CookieMunch = { has: () => true };
    try {
      expect(cookieMunchGate().status("analytics")).toBe("granted");
      delete g.CookieMunch;
      expect(cookieMunchGate().status("analytics")).toBe("denied");
    } finally {
      delete g.CookieMunch;
      delete g.CookieMon;
    }
  });
});

describe("registerConsentAlias", () => {
  it("maps a consent string to globals; unknown strings name the global", async () => {
    const { consentGlobals, registerConsentAlias } = await import("../../src/consent/index");
    expect(consentGlobals("SomeCmp")).toEqual(["SomeCmp"]);
    registerConsentAlias("somecmp", ["SomeCmp", "OldCmp"]);
    expect(consentGlobals("somecmp")).toEqual(["SomeCmp", "OldCmp"]);
    expect(consentGlobals("cookiemon")).toEqual(["CookieMunch", "CookieMon"]); // via integrations
  });
});

describe("category map", () => {
  const banner = (answers: Record<string, boolean>) => ({ has: (c: string) => answers[c] });
  it("asks the mapped category and needs every one granted", async () => {
    const { COOKIE_MUNCH_CATEGORY_MAP } = await import("../../src/integrations/index");
    Object.defineProperty(navigator, "globalPrivacyControl", { value: false, configurable: true });
    const g = cmpGate(banner({ statistics: true, marketing: false }), {
      map: COOKIE_MUNCH_CATEGORY_MAP,
    });
    expect(g.status("analytics")).toBe("granted");
    expect(g.status("advertising")).toBe("denied");
    expect(g.status("personalization")).toBe("unknown");
    const map = { advertising: ["a", "b"] };
    expect(cmpGate(banner({ a: true }), { map }).status("advertising")).toBe("unknown");
    expect(cmpGate(banner({ a: true, b: false }), { map }).status("advertising")).toBe("denied");
  });
  it("cookieMunchGate: has('statistics') true and has('analytics') undefined grants analytics", async () => {
    const { cookieMunchGate } = await import("../../src/integrations/index");
    Object.defineProperty(navigator, "globalPrivacyControl", { value: false, configurable: true });
    const g = cookieMunchGate(banner({ statistics: true, bv_network_contribution: true }));
    expect(g.status("analytics")).toBe("granted");
    expect(g.status("research")).toBe("granted");
    expect(g.status("clean_room")).toBe("unknown");
    // a banner that speaks purpose names wins over the categories
    const named = cookieMunchGate(banner({ analytics: false, statistics: true }));
    expect(named.status("analytics")).toBe("denied");
  });
});
