import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loaderSnippet, pickVersion, rolloutBucket } from "../../src/loader/index";

const SRI = "sha384-abc";
const fallback = { version: "0.2.0", integrity: SRI };
const chOpts = { propertyKey: "pk", version: "0.2.0", integrity: SRI, channel: true };
const inner = (html: string) => html.replace(/^<script>/, "").replace(/<\/script>$/, "");

// Capture the SDK <script> instead of letting the DOM fetch it.
let loaded: HTMLScriptElement[] = [];
beforeEach(() => {
  loaded = [];
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(n: T): T => {
    loaded.push(n as unknown as HTMLScriptElement);
    return n;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "bv");
  localStorage.clear();
});

describe("pickVersion", () => {
  const ch = {
    stable: "0.2.0",
    candidate: { version: "0.3.0", pct: 10 },
    integrity: { "0.2.0": "sha384-s", "0.3.0": "sha384-c" },
  };
  it("rolls out the candidate to pct of buckets", () => {
    expect(pickVersion(ch, fallback, 0.05)).toEqual({ version: "0.3.0", integrity: "sha384-c" });
    expect(pickVersion(ch, fallback, 0.5)).toEqual({ version: "0.2.0", integrity: "sha384-s" });
  });
  it("never loads a version without SRI", () => {
    expect(pickVersion({ stable: "9.9.9" }, fallback, 0.5)).toBe(fallback);
    expect(pickVersion(undefined, fallback, 0.5)).toBe(fallback);
  });
  it("buckets stickily by anonymous id", () => {
    expect(rolloutBucket("aid-1")).toBe(rolloutBucket("aid-1"));
  });
});

describe("loaderSnippet", () => {
  it("pinned: queues calls in bv.q and loads the pinned file with SRI", () => {
    const html = loaderSnippet({ propertyKey: "pk_1", version: "0.2.0", integrity: SRI });
    new Function(inner(html))();
    const w = window as unknown as { bv: ((...a: unknown[]) => void) & { q: IArguments[] } };
    w.bv("track", "signup");
    expect(Array.from(w.bv.q[0] ?? [])).toEqual(["init", { propertyKey: "pk_1" }]);
    expect(Array.from(w.bv.q[1] ?? [])).toEqual(["track", "signup"]);
    expect(loaded[0]?.src).toBe(
      "https://cdn.jsdelivr.net/npm/@bivrotha/sdk@0.2.0/dist/bivrotha.global.js",
    );
    expect(loaded[0]?.integrity).toBe(SRI);
  });

  it("escapes </script> in init options", () => {
    const html = loaderSnippet({
      propertyKey: "pk",
      version: "0.2.0",
      integrity: SRI,
      init: { x: "</script><script>alert(1)" },
    });
    expect(inner(html)).not.toContain("</script>");
  });

  it("channel: follows the remote channel with the same bucket as rolloutBucket", async () => {
    localStorage.setItem("bvr_aid", "aid-1");
    const pct = rolloutBucket("aid-1") * 100 + 0.001; // just inside the rollout
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              sdk: {
                stable: "0.2.0",
                candidate: { version: "0.3.0", pct },
                integrity: { "0.2.0": "sha384-s", "0.3.0": "sha384-c" },
              },
            }),
          ),
      ),
    );
    new Function(inner(loaderSnippet(chOpts)))();
    await vi.waitFor(() => expect(loaded).toHaveLength(1));
    expect(loaded[0]?.integrity).toBe("sha384-c");
  });

  it("channel: falls back to the pinned version when the edge fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 500 })),
    );
    new Function(inner(loaderSnippet(chOpts)))();
    await vi.waitFor(() => expect(loaded).toHaveLength(1));
    expect(loaded[0]?.integrity).toBe(SRI);
  });
});
