import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aidKey, loaderSnippet, pickVersion, rolloutBucket } from "../../src/loader/index";

const SRI = "sha384-abc";
const fallback = { version: "0.2.0", integrity: SRI };
const chOpts = { propertyKey: "pk", version: "0.2.0", integrity: SRI, channel: true };
const inner = (html: string) => html.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");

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

  it("passes consentCookie to init so the full bundle writes the cookie", () => {
    const html = loaderSnippet({
      propertyKey: "bvp_1",
      version: "0.2.0",
      integrity: SRI,
      init: { storage: "cookie", consentCookie: true },
    });
    new Function(inner(html))();
    const w = window as unknown as { bv: { q: IArguments[] } };
    expect(Array.from(w.bv.q[0] ?? [])).toEqual([
      "init",
      { propertyKey: "bvp_1", storage: "cookie", consentCookie: true },
    ]);
  });

  it("second property: own global, own name, data-bv-global on the SDK script", () => {
    const html = loaderSnippet({
      propertyKey: "pk_shop",
      version: "0.2.0",
      integrity: SRI,
      global: "bvShop",
      init: { name: "shop" },
    });
    new Function(inner(html))();
    const w = window as unknown as Record<string, { q: IArguments[] } | undefined>;
    expect(Array.from(w.bvShop?.q[0] ?? [])).toEqual([
      "init",
      { propertyKey: "pk_shop", name: "shop" },
    ]);
    expect(w.bv).toBeUndefined();
    expect(loaded[0]?.getAttribute("data-bv-global")).toBe("bvShop");
    Reflect.deleteProperty(window, "bvShop");
    const base = { propertyKey: "pk", version: "0.2.0", integrity: SRI };
    expect(() => loaderSnippet({ ...base, global: "bvShop" })).toThrow(/init.name/);
    expect(() => loaderSnippet({ ...base, global: "x;alert(1)", init: { name: "a" } })).toThrow();
  });

  it('build: "core" loads the core file with its own SRI; "full" is the default', () => {
    const core = loaderSnippet({
      propertyKey: "pk_1",
      version: "0.2.0",
      integrity: "sha384-core",
      build: "core",
    });
    new Function(inner(core))();
    expect(loaded[0]?.src).toBe(
      "https://cdn.jsdelivr.net/npm/@bivrotha/sdk@0.2.0/dist/bivrotha.core.global.js",
    );
    expect(loaded[0]?.integrity).toBe("sha384-core");
    expect(
      loaderSnippet({ propertyKey: "pk", version: "0.2.0", integrity: SRI, build: "full" }),
    ).toBe(loaderSnippet({ propertyKey: "pk", version: "0.2.0", integrity: SRI }));
  });

  it("build: rejects an unknown build and core with a channel", () => {
    const base = { propertyKey: "pk", version: "0.2.0", integrity: SRI };
    expect(() => loaderSnippet({ ...base, build: "tiny" as "core" })).toThrow(/invalid build/);
    expect(() => loaderSnippet({ ...base, build: "core", channel: true })).toThrow(/channel/);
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

  it("channel: reads the named instance's anonymous id", async () => {
    expect(aidKey("shop")).toBe("bvr_shop_aid");
    expect(aidKey(undefined)).toBe("bvr_aid");
    localStorage.setItem("bvr_shop_aid", "aid-1");
    const pct = rolloutBucket("aid-1") * 100 + 0.001;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(chan(pct)))),
    );
    new Function(inner(loaderSnippet({ ...chOpts, init: { name: "shop" } })))();
    await vi.waitFor(() => expect(loaded).toHaveLength(1));
    expect(loaded[0]?.integrity).toBe("sha384-c");
  });

  it("channel: reads the anonymous id from the cookie with storage: cookie", async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: the code under test reads document.cookie synchronously; the test DOM has no cookieStore
    document.cookie = "bvr_aid=aid-1; Path=/";
    const pct = rolloutBucket("aid-1") * 100 + 0.001;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(chan(pct)))),
    );
    try {
      new Function(inner(loaderSnippet({ ...chOpts, init: { storage: "cookie" } })))();
      await vi.waitFor(() => expect(loaded).toHaveLength(1));
      expect(loaded[0]?.integrity).toBe("sha384-c");
    } finally {
      // biome-ignore lint/suspicious/noDocumentCookie: the code under test reads document.cookie synchronously; the test DOM has no cookieStore
      document.cookie = "bvr_aid=; Path=/; Max-Age=0";
    }
  });

  it("nonce: on the inline script and the injected one", () => {
    const html = loaderSnippet({ ...chOpts, channel: false, nonce: "r4nd0m" });
    expect(html.startsWith('<script nonce="r4nd0m">')).toBe(true);
    new Function(inner(html))();
    expect(loaded[0]?.nonce).toBe("r4nd0m");
    expect(loaderSnippet({ ...chOpts, nonce: '"><x' }).startsWith('<script nonce="x">')).toBe(true);
  });
});

const chan = (pct: number) => ({
  sdk: {
    stable: "0.2.0",
    candidate: { version: "0.3.0", pct },
    integrity: { "0.2.0": "sha384-s", "0.3.0": "sha384-c" },
  },
});
