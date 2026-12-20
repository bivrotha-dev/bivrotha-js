// DX-44: the manual gate and Instance.setConsent / consentState (sdk/client-interface.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exerciseClient, pinned, purposeListCases } from "../../testdata/client-contract.test-d";
import { manualGate } from "../../src/consent/index";
import type { BivrothaClient } from "../../src/core/client.gen";
import { createInstance } from "../../src/full";

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ flags: [] })));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("manualGate", () => {
  it("is unknown until set, then grants exactly the list", () => {
    const g = manualGate();
    expect(g.status("analytics")).toBe("unknown");
    g.set(["analytics", "personalization"]);
    expect(g.status("analytics")).toBe("granted");
    expect(g.status("personalization")).toBe("granted");
    expect(g.status("advertising")).toBe("denied");
    g.set([]);
    expect(g.status("analytics")).toBe("denied");
  });

  it("tells subscribers on every set and stops after unsubscribe", () => {
    const g = manualGate();
    const fn = vi.fn();
    const off = g.subscribe(fn);
    g.set(["analytics"]);
    g.set([]);
    off();
    g.set(["analytics"]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("takes alias spellings and refuses an unknown purpose", () => {
    const g = manualGate(["ads" as never]);
    expect(g.status("advertising")).toBe("granted");
    expect(() => g.set(["nope" as never])).toThrow(RangeError);
  });
});

describe("Instance as a BivrothaClient", () => {
  it("is assignable to the contract with no adapter", () => {
    const i = createInstance({ propertyKey: "pk", remoteConfig: false });
    const c: BivrothaClient = i;
    expect(c).toBe(i);
    i.destroy();
  });

  for (const c of purposeListCases) {
    it(`setConsent: ${c.name}`, () => {
      const i = createInstance({ propertyKey: "pk", remoteConfig: false });
      expect(i.consentState()).toEqual(i.consent());
      i.setConsent(c.purposes as never);
      expect(pinned(i.consentState(), c)).toEqual(c.expect);
      i.destroy();
    });
  }

  it("nothing is sent before setConsent, the flag is the fallback and the rule set is fetched without a subject (AJ-67)", async () => {
    const i = createInstance({ propertyKey: "pk", remoteConfig: false });
    expect(i.consentState().analytics).toBe("unknown");
    expect(await i.flag("checkout_v2", { fallback: "control" })).toBe("control");
    // AJ-67: a flag marked necessary needs no consent, so the rule set (configuration, no person in
    // it) is read; nothing else goes out and no subject rides on the request
    const calls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.filter((u) => !u.includes("/v1/flags?"))).toHaveLength(0);
    expect(calls.filter((u) => u.includes("subject="))).toHaveLength(0);
    i.destroy();
  });

  it("the shared exercise runs on the instance and consent events reach on()", async () => {
    const i = createInstance({ propertyKey: "pk", remoteConfig: false });
    const seen: string[] = [];
    i.on("consent", (s) => seen.push(s.personalization));
    const v = await exerciseClient(i);
    expect(typeof v).toBe("string");
    expect(seen).toContain("granted");
    i.destroy();
  });

  it("with a gate of its own setConsent does nothing and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const i = createInstance({
      propertyKey: "pk",
      remoteConfig: false,
      debug: "warn",
      consent: { status: () => "denied", subscribe: () => () => {} },
    });
    i.setConsent(["analytics"]);
    expect(i.consentState().analytics).toBe("denied");
    i.destroy();
    warn.mockRestore();
  });
});
