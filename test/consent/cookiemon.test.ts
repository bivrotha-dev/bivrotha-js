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
