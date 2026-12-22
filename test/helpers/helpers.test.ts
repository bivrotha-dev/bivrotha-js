import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import {
  captureClickIds,
  downloads,
  elementViews,
  getClickIds,
  hashIdentifier,
  isBot,
  loadWhenConsented,
  normalizeEmail,
  normalizePhone,
  outboundLinks,
  parseClickIds,
  scrubPii,
} from "../../src/helpers/index";

type Vec = {
  name: string;
  fn: string;
  kind?: "email" | "phone";
  input: unknown;
  defaultCallingCode?: string;
  allow?: string[];
  deny?: string[];
  expect: unknown;
};
const vectors = (suite as unknown as { identifierHelpers: { cases: Vec[] } }).identifierHelpers
  .cases;

describe("identifier helpers: shared vectors", () => {
  for (const c of vectors)
    it(c.name, async () => {
      const got =
        c.fn === "normalizeEmail"
          ? normalizeEmail(c.input as string)
          : c.fn === "normalizePhone"
            ? normalizePhone(c.input as string, c.defaultCallingCode)
            : c.fn === "hashIdentifier"
              ? await hashIdentifier(c.kind as "email", c.input as string, c.defaultCallingCode)
              : scrubPii(c.input, { allow: c.allow, deny: c.deny });
      expect(got).toEqual(c.expect);
    });
  it("scrubPii does not change its input", () => {
    const i = { password: "x", a: ["b@c.de"] };
    scrubPii(i);
    expect(i).toEqual({ password: "x", a: ["b@c.de"] });
  });
});

describe("isBot", () => {
  it("knows crawlers and automation, not browsers", () => {
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBot("Mozilla/5.0 HeadlessChrome/120")).toBe(true);
    expect(isBot("Mozilla/5.0 (Macintosh) AppleWebKit/605 Safari/605")).toBe(false);
  });
});

describe("click ids", () => {
  const mem = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    };
  };
  it("parses the known ids only", () => {
    expect(parseClickIds("https://x.test/?gclid=a&utm_source=b&fbclid=c#h")).toEqual({
      gclid: "a",
      fbclid: "c",
    });
  });
  it("keeps the first and the latest landing", () => {
    const store = mem();
    captureClickIds({ url: "/?gclid=1", store, now: 1 });
    const r = captureClickIds({ url: "/?gclid=2&msclkid=m", store, now: 2 });
    expect(r).toEqual({ first: { gclid: "1" }, last: { gclid: "2", msclkid: "m" }, at: 2 });
    expect(captureClickIds({ url: "/", store })).toEqual(r);
    expect(getClickIds(store)).toEqual(r);
  });
  it("is null with no ids and nothing stored", () => {
    expect(captureClickIds({ url: "/?a=b", store: mem() })).toBeNull();
  });
});

describe("link captures", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  const click = (id: string) =>
    document.getElementById(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  it("outboundLinks reports another host by host and path only", () => {
    document.body.innerHTML = `<a id="o" href="https://other.test/p?email=a@b.c">x</a><a id="i" href="/in">y</a><a id="m" href="mailto:a@b.c">m</a>`;
    const t = vi.fn();
    const stop = outboundLinks(t);
    click("o");
    click("i");
    click("m");
    stop();
    click("o");
    expect(t.mock.calls).toEqual([["outbound_click", { target_host: "other.test", path: "/p" }]]);
  });
  it("downloads reports a listed extension", () => {
    document.body.innerHTML = `<a id="d" href="/files/Report.PDF?k=1">x</a><a id="n" href="/page">y</a><div data-bv-no-capture><a id="s" href="/a.pdf">z</a></div>`;
    const t = vi.fn();
    downloads(t);
    click("d");
    click("n");
    click("s");
    expect(t.mock.calls).toEqual([
      ["download", { file_id: "Report.PDF", file_type: "pdf", path: "/files/Report.PDF" }],
    ]);
  });
  it("elementViews fires once when an element is on screen", () => {
    let cb: IntersectionObserverCallback = () => {};
    const unobserve = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(f: IntersectionObserverCallback) {
          cb = f;
        }
        observe() {}
        unobserve = unobserve;
        disconnect() {}
      },
    );
    document.body.innerHTML = `<section id="s" data-bv-view="pricing"></section>`;
    const t = vi.fn();
    elementViews(t);
    const target = document.getElementById("s") as Element;
    cb(
      [{ isIntersecting: false, target } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    cb([{ isIntersecting: true, target } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(t.mock.calls).toEqual([["element_view", { name: "pricing" }]]);
    expect(unobserve).toHaveBeenCalledWith(target);
    vi.unstubAllGlobals();
  });
});

describe("loadWhenConsented", () => {
  // happy-dom would fetch the script: keep the elements out of the document
  const added: HTMLScriptElement[] = [];
  beforeEach(() => {
    added.length = 0;
    vi.spyOn(document.head, "appendChild").mockImplementation(((n: HTMLScriptElement) => {
      added.push(n);
      return n;
    }) as never);
  });
  afterEach(() => vi.restoreAllMocks());
  const fake = () => {
    let state: Record<string, string> = {};
    let fn: (s: Record<string, string>) => void = () => {};
    return {
      consentState: () => state as never,
      on: (_: "consent", f: (s: never) => void) => {
        fn = f as never;
        return () => {};
      },
      set: (s: Record<string, string>) => {
        state = s;
        fn(s);
      },
    };
  };
  it("adds the script only after the purpose is granted, once", async () => {
    const c = fake();
    const p = loadWhenConsented(c, "advertising", "https://tags.test/t.js", {
      attrs: { "data-x": "1" },
    });
    expect(added).toHaveLength(0);
    c.set({ analytics: "granted" });
    expect(added).toHaveLength(0);
    c.set({ advertising: "granted" });
    c.set({ advertising: "granted" });
    const s = added[0] as HTMLScriptElement;
    expect(added).toHaveLength(1);
    expect(s.getAttribute("data-x")).toBe("1");
    s.onload?.(new Event("load"));
    expect(await p).toBe(s);
  });
  it("rejects when the script fails", async () => {
    const c = fake();
    c.set({ measurement: "granted" });
    const p = loadWhenConsented(c, "measurement", "https://tags.test/m.js");
    added[0]?.onerror?.(new Event("error"));
    await expect(p).rejects.toThrow(/did not load/);
  });
});
