import { describe, expect, it, vi } from "vitest";
import { autocapture, capturable } from "../../src/autocapture/index";
import { proxyEndpoint } from "../../src/proxy/index";

describe("autocapture", () => {
  it("captures page_view, click (path only), form without values", () => {
    document.body.innerHTML = `<a id="l" href="/x?email=a@b.c">go</a><form id="f"><input name="e" value="secret"></form>`;
    const t = vi.fn();
    const stop = autocapture(t);
    expect(t).toHaveBeenCalledWith("page_view", expect.anything());
    document.getElementById("l")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(t).toHaveBeenCalledWith("click", expect.objectContaining({ tag: "a", href: "/x" }));
    document.getElementById("f")?.dispatchEvent(new Event("submit", { bubbles: true }));
    const call = t.mock.calls.find((c) => c[0] === "form_submit");
    expect(JSON.stringify(call)).not.toContain("secret");
    stop();
  });
  it("toggles off", () => {
    const t = vi.fn();
    autocapture(t, { pageView: false, click: false, form: false, scroll: false })();
    expect(t).not.toHaveBeenCalled();
  });
  it("scroll depth fires milestones once", () => {
    const t = vi.fn();
    const stop = autocapture(t, { pageView: false, click: false, form: false });
    window.dispatchEvent(new Event("scroll")); // no scrollable area => 100
    window.dispatchEvent(new Event("scroll"));
    expect(t.mock.calls.filter((c) => c[1].percent === 100)).toHaveLength(1);
    stop();
  });
});

describe("proxyEndpoint", () => {
  it("normalises and requires https", () => {
    expect(proxyEndpoint("https://t.example.com/bvr/")).toBe("https://t.example.com/bvr");
    expect(() => proxyEndpoint("http://t.example.com")).toThrow();
  });
});

describe("autocapture rules", () => {
  it("never captures password or payment fields, honours deny and allow lists", () => {
    document.body.innerHTML = `
      <input id="pw" type="password"><input id="cc" autocomplete="cc-number">
      <button id="secret" class="private">x</button>
      <div data-bv-no-capture><button id="inside">y</button></div>
      <nav><a id="nav" href="/n">n</a></nav><a id="other" href="/o">o</a>`;
    const t = vi.fn();
    const rules = { pageView: false, scroll: false, deny: [".private"], allow: ["nav *"] };
    const stop = autocapture(t, rules);
    for (const id of ["pw", "cc", "secret", "inside", "other"])
      document.getElementById(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(t).not.toHaveBeenCalled();
    document.getElementById("nav")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(t).toHaveBeenCalledWith("click", expect.objectContaining({ href: "/n" }));
    stop();
  });

  it("capturable fails closed on an invalid selector", () => {
    document.body.innerHTML = `<button id="b">b</button>`;
    const el = document.getElementById("b") as Element;
    expect(capturable(el, { deny: ["[[["] })).toBe(false);
    expect(capturable(el)).toBe(true);
  });

  it("tracks SPA navigations, once per path", () => {
    const t = vi.fn();
    const stop = autocapture(t, { click: false, form: false, scroll: false });
    history.pushState({}, "", "/a");
    history.replaceState({}, "", "/a?x=1");
    history.pushState({}, "", "/b");
    const paths = t.mock.calls.filter((c) => c[0] === "page_view").map((c) => c[1].path);
    expect(paths.slice(-2)).toEqual(["/a", "/b"]);
    stop();
  });
});
