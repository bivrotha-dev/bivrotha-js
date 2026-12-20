import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consentModeGate,
  cookiebotGate,
  cookieyesGate,
  didomiGate,
  gppGate,
  iubendaGate,
  onetrustGate,
  osanoGate,
  tcfGate,
  termlyGate,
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
  "Osano",
  "Termly",
  "getCkyConsent",
  "_iub",
  "__tcfapi",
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
    // GPC removes advertising here, not analytics: analytics follows the CMP (CS-5)
    expect(onetrustGate().status("advertising")).toBe("denied");
    g.OnetrustActiveGroups = ",C0001,C0002,";
    expect(onetrustGate().status("analytics")).toBe("granted");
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

describe("IAB consent strings (CS-84)", () => {
  it("gppGate hands over the GPP string the CMP published, undefined before it has one", () => {
    let data: Record<string, unknown> | undefined;
    g.__gpp = (cmd: string) => (cmd === "getGPPData" ? data : undefined);
    const gate = gppGate();
    expect(gate.consentString()).toBeUndefined();
    data = { gppString: "DBABzw~1YNN" };
    expect(gate.consentString()).toBe("DBABzw~1YNN");
    data = { gppString: "" };
    expect(gate.consentString()).toBeUndefined();
  });
  it("tcfGate hands over the TC string of the loaded tcData, undefined before it", () => {
    const gate = tcfGate();
    expect(gate.consentString()).toBeUndefined();
    g.__tcfapi = (_c: string, _v: number, cb: (d: unknown, ok: boolean) => void) =>
      cb({ eventStatus: "useractioncomplete", tcString: "CPxyz", purpose: { consents: {} } }, true);
    expect(gate.consentString()).toBe("CPxyz");
  });
  it("a gate with no CMP on the page has no string and does not throw", () => {
    expect(gppGate().consentString()).toBeUndefined();
    expect(tcfGate().consentString()).toBeUndefined();
  });
});

describe("more CMP gates", () => {
  it("Osano maps ACCEPT/DENY; unknown before the CMP loads", () => {
    expect(osanoGate().status("analytics")).toBe("unknown");
    g.Osano = { cm: { getConsent: () => ({ ANALYTICS: "ACCEPT", MARKETING: "DENY" }) } };
    expect(osanoGate().status("measurement")).toBe("granted");
    expect(osanoGate().status("advertising")).toBe("denied");
    expect(osanoGate().status("personalization")).toBe("unknown");
  });
  it("Termly reads getConsentState booleans", () => {
    g.Termly = { getConsentState: () => ({ analytics: true, advertising: false }) };
    expect(termlyGate().status("analytics")).toBe("granted");
    expect(termlyGate().status("advertising")).toBe("denied");
  });
  it("CookieYes is unknown until the visitor acted", () => {
    let done = false;
    g.getCkyConsent = () => ({ isUserActionCompleted: done, categories: { analytics: true } });
    expect(cookieyesGate().status("analytics")).toBe("unknown");
    done = true;
    expect(cookieyesGate().status("analytics")).toBe("granted");
  });
  it("iubenda reads purposes once consent was given", () => {
    g._iub = {
      cs: {
        api: {
          isConsentGiven: () => true,
          getPreferences: () => ({ purposes: { 4: true, 5: false } }),
        },
      },
    };
    expect(iubendaGate().status("analytics")).toBe("granted");
    expect(iubendaGate().status("advertising")).toBe("denied");
  });
  it("TCF needs every mapped purpose; unknown before tcData", () => {
    expect(tcfGate().status("analytics")).toBe("unknown");
    const consents: Record<number, boolean> = { 1: true, 8: true, 3: true };
    g.__tcfapi = (_c: string, _v: number, cb: (d: unknown, ok: boolean) => void) =>
      cb({ eventStatus: "tcloaded", purpose: { consents } }, true);
    const gate = tcfGate();
    expect(gate.status("analytics")).toBe("granted");
    expect(gate.status("advertising")).toBe("denied");
  });
});
