import { afterEach, describe, expect, it, vi } from "vitest";
import { consentGranted, trackClick, trackView } from "../../src/svelte/actions";
import { createBivrothaVueComponents } from "../../src/vue/components";

afterEach(() => vi.unstubAllGlobals());

function io() {
  const cbs: IntersectionObserverCallback[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(f: IntersectionObserverCallback) {
        cbs.push(f);
      }
      observe() {}
      disconnect() {}
    },
  );
  return () =>
    cbs.at(-1)?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
}
const inst = (state: Record<string, string> = {}) => {
  const subs = new Set<(s: Record<string, string>) => void>();
  return {
    track: vi.fn(),
    consent: () => state,
    on: (_: "consent", f: (s: Record<string, string>) => void) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    emit: (s: Record<string, string>) => {
      for (const f of subs) f(s);
    },
  };
};

describe("svelte actions", () => {
  it("trackView tracks once on screen", () => {
    const show = io();
    const i = inst();
    const a = trackView(document.createElement("div"), { i, event: "seen", props: { a: 1 } });
    show();
    expect(i.track).toHaveBeenCalledWith("seen", { a: 1 });
    a.destroy();
  });
  it("trackClick tracks a click and stops on destroy", () => {
    const i = inst();
    const el = document.createElement("button");
    const a = trackClick(el, { i, event: "cta" });
    el.click();
    a.update({ i, event: "cta2" });
    el.click();
    a.destroy();
    el.click();
    expect(i.track.mock.calls).toEqual([
      ["cta", {}],
      ["cta2", {}],
    ]);
  });
  it("consentGranted is a store that fails closed and follows changes", () => {
    const i = inst({ advertising: "unknown" });
    const seen: boolean[] = [];
    const off = consentGranted(i as never, "advertising").subscribe((v) => seen.push(v));
    i.emit({ advertising: "granted" });
    i.emit({ advertising: "denied" });
    off();
    expect(seen).toEqual([false, true, false]);
  });
});

describe("vue components", () => {
  const vue = (i: ReturnType<typeof inst> | undefined) => ({
    ref: <T>(v: T) => ({ value: v }),
    inject: <T>() => i as unknown as T,
    onScopeDispose: () => {},
  });
  it("ConsentGate renders the default slot only when granted", () => {
    const i = inst({ advertising: "denied" });
    const { ConsentGate } = createBivrothaVueComponents(vue(i));
    const render = ConsentGate.setup(
      { purpose: "advertising" },
      { slots: { default: () => "ads", fallback: () => "no" } },
    );
    expect(render()).toBe("no");
    i.emit({ advertising: "granted" });
    expect(render()).toBe("ads");
  });
  it("ConsentGate needs the plugin", () => {
    const { ConsentGate } = createBivrothaVueComponents(vue(undefined));
    expect(() => ConsentGate.setup({ purpose: "analytics" }, { slots: {} })).toThrow(/app.use/);
  });
  it("directives track through the plugin's $bv", () => {
    const show = io();
    const i = inst();
    const { vTrackView, vTrackClick } = createBivrothaVueComponents(vue(i));
    const el = document.createElement("div");
    const b = { value: { event: "e", props: { x: 1 } }, instance: { $bv: i as never } };
    vTrackView.mounted(el, b);
    show();
    vTrackClick.mounted(el, b);
    el.click();
    expect(i.track.mock.calls).toEqual([
      ["e", { x: 1 }],
      ["e", { x: 1 }],
    ]);
    vTrackClick.unmounted(el);
    el.click();
    expect(i.track).toHaveBeenCalledTimes(2);
  });
});
