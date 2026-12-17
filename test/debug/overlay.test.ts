import { describe, expect, it } from "vitest";
import type { WireEvent } from "../../src/core/types";
import { mountOverlay, overlayRequested } from "../../src/debug/overlay";

describe("debug overlay", () => {
  it("is requested only by bv_debug=1", () => {
    expect(overlayRequested("https://x.example/?bv_debug=1")).toBe(true);
    expect(overlayRequested("https://x.example/?bv_debug=0")).toBe(false);
    expect(overlayRequested("not a url")).toBe(false);
  });

  it("shows events, consent and flags as text, and closes", async () => {
    let push: (e: WireEvent[]) => void = () => {};
    const close = mountOverlay({
      onSent: (fn) => {
        push = fn;
        return () => {};
      },
      consent: () => ({ analytics: "granted" }),
      config: () => ({ enabled: true }),
      getAnonymousId: () => "aid-1",
      flags: async () => ({ checkout: "b" }),
      profile: async () => ({}),
    });
    push([
      {
        eventId: "1",
        eventName: "signup",
        schemaVersion: 1,
        occurredAt: "2026-12-17T10:00:00.000Z",
        subject: { propertyIdScoped: "a" },
        purposes: [],
        context: {},
        attributes: { plan: "<b>pro</b>" },
        provenance: { sdk: "t", sdkVersion: "0" },
      },
    ]);
    const root = document.querySelector("[data-bv-debug]")?.shadowRoot;
    expect(root?.getElementById("e")?.textContent).toContain("signup");
    expect(root?.querySelector("b")).toBeNull(); // attribute HTML is text, not markup
    expect(root?.getElementById("a")?.textContent).toBe("aid-1");
    await new Promise((r) => setTimeout(r, 0));
    expect(root?.getElementById("f")?.textContent).toContain("checkout");
    close();
    expect(document.querySelector("[data-bv-debug]")).toBeNull();
  });
});
