import { describe, expect, it, vi } from "vitest";
import type { WireEvent } from "../../src/core/types";
import { mountOverlay, overlayRequested, traceLink } from "../../src/debug/overlay";

describe("debug overlay", () => {
  it("overlayRequested returns the raw bv_debug value and decides nothing", () => {
    expect(overlayRequested("https://x.example/?bv_debug=1")).toBe("1");
    expect(overlayRequested("https://x.example/?bv_debug=tok.1.2")).toBe("tok.1.2");
    expect(overlayRequested("https://x.example/?bv_debug=")).toBeNull();
    expect(overlayRequested("https://x.example/")).toBeNull();
    expect(overlayRequested("not a url")).toBeNull();
  });

  it("mounts with a strict stub: no innerHTML or inline <style> is ever written", () => {
    const sink = vi.fn(() => {
      throw new Error("innerHTML is a Trusted Types sink");
    });
    const protos = [Element.prototype, ShadowRoot.prototype];
    const saved = protos.map((p) => Object.getOwnPropertyDescriptor(p, "innerHTML"));
    for (const p of protos)
      Object.defineProperty(p, "innerHTML", { configurable: true, get: () => "", set: sink });
    const close = mountOverlay({
      onSent: () => () => {},
      consent: () => ({}),
      config: () => ({}),
      getAnonymousId: () => "a",
      flags: async () => ({}),
      profile: async () => ({}),
      test: true,
    });
    const root = document.querySelector("[data-bv-debug]")?.shadowRoot;
    expect(root?.querySelector("style")).toBeNull();
    expect(root?.textContent).toContain("TEST MODE");
    expect(sink).not.toHaveBeenCalled();
    expect(root?.querySelectorAll("div,pre,h4").length).toBeGreaterThan(5);
    close();
    protos.forEach((p, i) => {
      const d = saved[i];
      if (d) Object.defineProperty(p, "innerHTML", d);
      else Reflect.deleteProperty(p, "innerHTML");
    });
  });

  it("without constructable stylesheets it styles through CSSOM, still no <style>", () => {
    vi.stubGlobal("CSSStyleSheet", undefined);
    const close = mountOverlay({
      onSent: () => () => {},
      consent: () => ({}),
      config: () => ({}),
      getAnonymousId: () => "a",
      flags: async () => ({}),
      profile: async () => ({}),
    });
    const root = document.querySelector("[data-bv-debug]")?.shadowRoot;
    expect(root?.querySelector("style")).toBeNull();
    expect((root?.querySelector(".p") as HTMLElement)?.style.getPropertyValue("position")).toBe(
      "fixed",
    );
    close();
    vi.unstubAllGlobals();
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

  it("links each event to its trace when traceLinks is on and the address is http(s)", () => {
    expect(traceLink("https://app.example/developers/debugger", "e1")).toBe(
      "https://app.example/developers/debugger?event=e1",
    );
    expect(traceLink("javascript:alert(1)", "e1")).toBeUndefined();
    expect(traceLink(undefined, "e1")).toBeUndefined();
    let push: (e: WireEvent[]) => void = () => {};
    const close = mountOverlay({
      onSent: (fn) => {
        push = fn;
        return () => {};
      },
      consent: () => ({}),
      config: () => ({}),
      getAnonymousId: () => "a",
      flags: async () => ({}),
      profile: async () => ({}),
      traceUrl: () => "https://app.example/developers/debugger",
    });
    push([
      {
        eventId: "e1",
        eventName: "signup",
        occurredAt: "2026-12-17T10:00:00.000Z",
        subject: { propertyIdScoped: "a" },
        purposes: [],
        context: {},
        attributes: {},
        provenance: { sdk: "t", sdkVersion: "0" },
      },
    ]);
    const root = document.querySelector("[data-bv-debug]")?.shadowRoot;
    expect(root?.querySelector("#e a")?.getAttribute("href")).toBe(
      "https://app.example/developers/debugger?event=e1",
    );
    close();
  });
});
