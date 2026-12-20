import { afterEach, describe, expect, it, vi } from "vitest";
import { cmpGate, dntDenies, gpcDenies, setDntPolicy, setGpcPolicy } from "../../src/consent/index";
import { resolveGate } from "../../src/core/consent";
import { cookiemonGate } from "../../src/integrations/index";

afterEach(() => {
  Object.defineProperty(navigator, "globalPrivacyControl", {
    value: undefined,
    configurable: true,
  });
  Object.defineProperty(navigator, "doNotTrack", { value: undefined, configurable: true });
  setGpcPolicy(true);
  setDntPolicy(false);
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
  it("answers a purpose from the CMP categories mapped to it", () => {
    const answers: Record<string, boolean | undefined> = { statistics: true, marketing: undefined };
    const g = cmpGate(
      { has: (n) => answers[n] },
      { categoryMap: { Statistics: ["analytics"], Marketing: ["advertising", "analytics"] } },
    );
    expect(g.status("analytics")).toBe("unknown"); // statistics yes, marketing not answered
    answers.marketing = true;
    expect(g.status("analytics")).toBe("granted");
    answers.statistics = false;
    expect(g.status("analytics")).toBe("denied");
    expect(g.status("advertising")).toBe("granted");
    // a purpose no category maps to is asked by its own name
    answers.measurement = true;
    expect(g.status("measurement")).toBe("granted");
    expect(g.status("research")).toBe("unknown");
  });
  it("a scope target covers the purposes it grants", () => {
    const answers: Record<string, boolean | undefined> = { preferences: true };
    const g = cmpGate(
      { has: (n) => answers[n] },
      { categoryMap: { Preferences: ["personalization_site"] } },
    );
    expect(g.status("personalization")).toBe("granted");
    expect(g.status("recommendations")).toBe("granted");
    answers.preferences = false;
    expect(g.status("personalization")).toBe("denied");
    expect(g.status("analytics")).toBe("unknown"); // no category covers it
  });
  it("consent: { global, categoryMap } names the global and the map", () => {
    (globalThis as Record<string, unknown>).MyCmp = { has: (n: string) => n === "statistics" };
    const g = resolveGate({ global: "MyCmp", categoryMap: { statistics: ["analytics"] } });
    expect(g.status("analytics")).toBe("granted");
    delete (globalThis as Record<string, unknown>).MyCmp;
  });
  it("init-style resolveGate forwards the map to a named global", () => {
    (globalThis as Record<string, unknown>).MyCmp = { has: (n: string) => n === "statistics" };
    const g = resolveGate("MyCmp", { statistics: ["analytics"] });
    expect(g.status("analytics")).toBe("granted");
    delete (globalThis as Record<string, unknown>).MyCmp;
  });
  it("GPC denies the purposes it removes; analytics follows the CMP", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const g = cmpGate({ has: () => true });
    expect(g.status("analytics")).toBe("granted");
    expect(g.status("personalization")).toBe("granted");
    for (const p of ["advertising", "research", "clean_room"] as const)
      expect(g.status(p)).toBe("denied");
  });
  it("an unset gate stays unknown for a purpose GPC does not remove", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const g = cmpGate({});
    expect(g.status("analytics")).toBe("unknown");
    expect(g.status("advertising")).toBe("denied");
  });
});

describe("respectGpc policy", () => {
  it("can be switched off or decided per region", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const g = cmpGate({ has: () => true });
    setGpcPolicy(false);
    expect(g.status("advertising")).toBe("granted");
    let inRegion = true;
    setGpcPolicy(() => inRegion);
    expect(g.status("advertising")).toBe("denied");
    inRegion = false;
    expect(g.status("advertising")).toBe("granted");
    setGpcPolicy(true);
    expect(g.status("advertising")).toBe("denied");
  });
  it("takes the removed set from the region policy (CS-6)", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const g = cmpGate({ has: () => true });
    setGpcPolicy(true, ["advertising", "measurement"]);
    expect(gpcDenies("measurement")).toBe(true);
    expect(gpcDenies("research")).toBe(false);
    expect(g.status("measurement")).toBe("denied");
    expect(g.status("research")).toBe("granted");
    expect(g.status("analytics")).toBe("granted");
    setGpcPolicy(true, []);
    expect(g.status("advertising")).toBe("granted");
  });
});

describe("Do Not Track policy (CS-6)", () => {
  const dnt = (v: string | null) =>
    Object.defineProperty(navigator, "doNotTrack", { value: v, configurable: true });
  it("is ignored until the region honours it", () => {
    dnt("1");
    const g = cmpGate({ has: () => true });
    expect(g.status("advertising")).toBe("granted");
    setDntPolicy(true, ["analytics"]);
    expect(dntDenies("analytics")).toBe(true);
    expect(g.status("analytics")).toBe("denied");
    expect(g.status("advertising")).toBe("granted"); // only what dntRemoves lists
    dnt("0");
    expect(g.status("analytics")).toBe("granted");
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
