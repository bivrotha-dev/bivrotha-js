import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consentModeGate,
  cookiebotGate,
  didomiGate,
  gppGate,
  onetrustGate,
  usercentricsGate,
} from "../../src/consent/index";

const g = globalThis as Record<string, unknown>;
const KEYS = [
  "OnetrustActiveGroups",
  "OneTrust",
  "UC_UI",
  "Didomi",
  "Cookiebot",
  "dataLayer",
  "__gpp",
];
afterEach(() => {
  for (const k of KEYS) delete g[k];
  Object.defineProperty(navigator, "globalPrivacyControl", {
    value: undefined,
    configurable: true,
  });
});

describe("CMP gates", () => {
  it("OneTrust maps C0002/C0003; unknown before the CMP loads; GPC denies", () => {
    expect(onetrustGate().status("analytics")).toBe("unknown");
    g.OnetrustActiveGroups = ",C0001,C0002,";
    expect(onetrustGate().status("analytics")).toBe("granted");
    expect(onetrustGate().status("personalization")).toBe("denied");
    expect(onetrustGate().status("measurement")).toBe("granted"); // rides on the analytics group
    expect(onetrustGate().status("research")).toBe("unknown"); // no OneTrust category: fail closed
    g.OnetrustActiveGroups = ",C0001,C0004,";
    expect(onetrustGate().status("advertising")).toBe("granted");
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    expect(onetrustGate().status("analytics")).toBe("denied");
  });
  it("Usercentrics grants only ALL_ACCEPTED", () => {
    let state = "SOME_ACCEPTED";
    g.UC_UI = {
      getCategoriesBaseInfo: () => [
        { slug: "statistics", state },
        { slug: "functional", state: "NONE_ACCEPTED" },
      ],
    };
    const gate = usercentricsGate();
    expect(gate.status("analytics")).toBe("denied");
    state = "ALL_ACCEPTED";
    expect(gate.status("analytics")).toBe("granted");
    expect(gate.status("personalization")).toBe("denied");
  });
  it("Didomi maps purpose status and unsubscribes", () => {
    const on = vi.fn();
    const off = vi.fn();
    g.Didomi = {
      getUserConsentStatusForPurpose: (id: string) =>
        id === "audience_measurement" ? true : undefined,
      on,
      off,
    };
    const gate = didomiGate();
    expect(gate.status("analytics")).toBe("granted");
    expect(gate.status("personalization")).toBe("unknown");
    const un = gate.subscribe(() => {});
    un();
    expect(on).toHaveBeenCalledWith("consent.changed", expect.any(Function));
    expect(off).toHaveBeenCalled();
  });
  it("Cookiebot is unknown until a response", () => {
    g.Cookiebot = { consent: { statistics: true, preferences: false } };
    expect(cookiebotGate().status("analytics")).toBe("unknown");
    g.Cookiebot = { consented: true, consent: { statistics: true, preferences: false } };
    expect(cookiebotGate().status("analytics")).toBe("granted");
    expect(cookiebotGate().status("personalization")).toBe("denied");
  });
  it("Consent Mode v2 reads dataLayer, later calls win, and notifies on update", () => {
    const dl: unknown[] = [["consent", "default", { analytics_storage: "denied" }]];
    g.dataLayer = dl;
    const gate = consentModeGate();
    expect(gate.status("analytics")).toBe("denied");
    expect(gate.status("personalization")).toBe("unknown");
    const fn = vi.fn();
    const un = gate.subscribe(fn);
    dl.push(["consent", "update", { analytics_storage: "granted" }]);
    expect(fn).toHaveBeenCalledOnce();
    expect(gate.status("analytics")).toBe("granted");
    un();
  });
  it("GPP usnat: opt-out denies, otherwise never grants", () => {
    let sec: Record<string, number> | undefined;
    g.__gpp = () => sec;
    const gate = gppGate();
    expect(gate.status("analytics")).toBe("unknown");
    sec = { SaleOptOut: 2, SharingOptOut: 2, TargetedAdvertisingOptOut: 2 };
    expect(gate.status("analytics")).toBe("unknown");
    sec = { SaleOptOut: 2, SharingOptOut: 1, TargetedAdvertisingOptOut: 2 };
    expect(gate.status("analytics")).toBe("denied");
    sec = { SaleOptOut: 0, SharingOptOut: 2, TargetedAdvertisingOptOut: 2 };
    expect(gate.status("analytics")).toBe("unknown");
  });
});
