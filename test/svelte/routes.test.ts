import { describe, expect, it, vi } from "vitest";
import { readable, trackPageViews } from "../../src/svelte/index";
import { createBivrothaVue, type RouteLike } from "../../src/vue/index";

describe("svelte trackPageViews", () => {
  it("tracks the first path and each path change, ignoring query and hash", () => {
    let set: (v: { url: URL } | string) => void = () => {};
    const loc = readable<{ url: URL } | string>("/a?x=1", (s) => {
      set = s;
      return () => {};
    });
    const track = vi.fn();
    const off = trackPageViews({ track }, loc);
    set("/a#top");
    set({ url: new URL("https://shop.example/b?y=2") });
    off();
    set("/c");
    expect(track.mock.calls.map((c) => c[1].path)).toEqual(["/a", "/b"]);
    expect(track.mock.calls[0]?.[0]).toBe("page_view");
  });
});

describe("vue trackRouter", () => {
  it("tracks the first navigation (even to /) and path changes only", () => {
    let hook: (to: RouteLike, from: RouteLike) => void = () => {};
    const router = {
      afterEach: (fn: typeof hook) => {
        hook = fn;
        return () => {};
      },
    };
    const vue = { ref: <T>(value: T) => ({ value }), inject: () => undefined, onScopeDispose() {} };
    const track = vi.fn();
    createBivrothaVue(vue).trackRouter({ track }, router);
    const start = { path: "/", matched: [] };
    const home = { path: "/", matched: [{}] };
    hook(home, start);
    hook({ path: "/", matched: [{}] }, home); // query-only change
    hook({ path: "/p/1", matched: [{}] }, home);
    expect(track.mock.calls.map((c) => c[1].path)).toEqual(["/", "/p/1"]);
  });
});
