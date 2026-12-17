import { afterEach, describe, expect, it, vi } from "vitest";
import { cookiemonGate, setGpcPolicy } from "../../src/consent/index";

afterEach(() => {
  Object.defineProperty(navigator, "globalPrivacyControl", {
    value: undefined,
    configurable: true,
  });
});

describe("cookiemonGate", () => {
  it("is unknown without CookieMon (fail closed)", () => {
    expect(cookiemonGate({}).status("analytics")).toBe("unknown");
  });
  it("maps has() and reacts to changes, with unsubscribe", () => {
    let v: boolean | undefined = true;
    let cb = () => {};
    const off = vi.fn();
    const g = cookiemonGate({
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
    expect(cookiemonGate({ has: () => true }).status("analytics")).toBe("denied");
  });
});

describe("respectGpc policy", () => {
  it("can be switched off or decided per region", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const g = cookiemonGate({ has: () => true });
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

describe("cookieMunchGate", () => {
  it("reads the CookieMunch global before the old CookieMon one", async () => {
    const { cookieMunchGate } = await import("../../src/consent/index");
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
