import { describe, expect, it, vi } from "vitest";
import { autocapture } from "../../src/autocapture/index";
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
