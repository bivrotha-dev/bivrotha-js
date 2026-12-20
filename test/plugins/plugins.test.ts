import { describe, expect, it, vi } from "vitest";
import {
  commerce,
  ecommercePlugin,
  errorPlugin,
  type Plugin,
  pluginRunner,
  replayLinkPlugin,
} from "../../src/plugins/index";

const host = () => ({
  track: vi.fn(),
  trait: vi.fn(),
  getAnonymousId: () => "a",
  log: { warn: vi.fn(), debug: vi.fn() },
});

describe("plugin runner", () => {
  it("starts registered plugins and follows the remote list", () => {
    const stop = vi.fn();
    const p: Plugin = { name: "p", setup: vi.fn(() => stop) };
    const r = pluginRunner(host());
    r.use(p);
    expect(r.running()).toEqual(["p"]);
    r.setRemote(["other"]);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(r.running()).toEqual([]);
    r.setRemote(undefined);
    expect(p.setup).toHaveBeenCalledTimes(2);
    r.destroy();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it("a failing plugin is logged, not thrown", () => {
    const h = host();
    const r = pluginRunner(h);
    r.use({
      name: "bad",
      setup: () => {
        throw new Error("x");
      },
    });
    expect(h.log.warn).toHaveBeenCalled();
    expect(r.running()).toEqual([]);
  });
});

describe("built-in plugins", () => {
  it("errors: message and script path only, capped", () => {
    const h = host();
    const stop = errorPlugin({ max: 1 }).setup(h);
    const ev = new ErrorEvent("error", {
      message: "boom",
      filename: "https://x.example/app.js?token=secret",
      error: new TypeError("boom"),
    });
    window.dispatchEvent(ev);
    window.dispatchEvent(ev);
    expect(h.track).toHaveBeenCalledTimes(1);
    expect(h.track).toHaveBeenCalledWith("$error", {
      name: "TypeError",
      message: "boom",
      source: "/app.js",
    });
    stop?.();
  });

  it("replay link: sends the URL once it exists", () => {
    vi.useFakeTimers();
    const h = host();
    let url: string | undefined;
    const stop = replayLinkPlugin(() => url, 100).setup(h);
    expect(h.trait).not.toHaveBeenCalled();
    url = "https://replay.example/s/1";
    vi.advanceTimersByTime(150);
    vi.advanceTimersByTime(150);
    expect(h.trait).toHaveBeenCalledTimes(1);
    expect(h.trait).toHaveBeenCalledWith({ $replay_url: url });
    stop?.();
    vi.useRealTimers();
  });

  it("ecommerce: declarative clicks and explicit helpers", () => {
    const h = host();
    document.body.innerHTML = `<div data-bv-product-id="p1"><button data-bv-add-to-cart="p1">Add</button><span id="s">x</span></div>`;
    const stop = ecommercePlugin().setup(h);
    document.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.getElementById("s")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(h.track).toHaveBeenNthCalledWith(1, "product_added", { id: "p1" });
    expect(h.track).toHaveBeenNthCalledWith(2, "product_clicked", { id: "p1" });
    commerce(h).orderCompleted({ orderId: "o1", value: 10, currency: "EUR", products: [] });
    expect(h.track).toHaveBeenLastCalledWith(
      "order_completed",
      expect.objectContaining({ orderId: "o1" }),
    );
    commerce(h).orderCancelled("o1", { reason: "fraud", cancelledBy: "support" });
    expect(h.track).toHaveBeenLastCalledWith("order_cancelled", {
      order_id: "o1",
      reason: "fraud",
      cancelled_by: "support",
    });
    commerce(h).orderCancelled("o2");
    expect(h.track).toHaveBeenLastCalledWith("order_cancelled", { order_id: "o2" });
    stop?.();
  });
});
