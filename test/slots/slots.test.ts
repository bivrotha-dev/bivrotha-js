import { describe, expect, it, vi } from "vitest";
import { renderTemplate, slotRequest, slots } from "../../src/slots/index";

const tpl = (html: string) => {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t;
};

describe("renderTemplate", () => {
  it("fills attributes and text, never markup or script URLs", () => {
    const html = `<a href="{url}" onclick="x()"><img src="/i/{id}.png"><b data-bv-field="name"></b></a>`;
    const t = tpl(html);
    const host = document.createElement("div");
    host.append(
      renderTemplate(t, [
        { id: "a b", url: "https://shop.example/a", name: "<i>A</i>" },
        { id: "c", url: "java\tscript:alert(1)", name: "C" },
      ]),
    );
    const [a, c] = [...host.querySelectorAll("a")];
    expect(a?.getAttribute("href")).toBe("https://shop.example/a");
    expect(a?.querySelector("img")?.getAttribute("src")).toBe("/i/a%20b.png");
    expect(a?.querySelector("b")?.textContent).toBe("<i>A</i>");
    expect(a?.querySelector("i")).toBeNull();
    expect(a?.hasAttribute("onclick")).toBe(false);
    expect(c?.hasAttribute("href")).toBe(false);
    expect(a?.getAttribute("data-bv-item")).toBe("a b");
  });
});

describe("slots", () => {
  it("fills, applies remote overrides, keeps fallbacks, tracks", async () => {
    document.body.innerHTML = `
      <div id="s1" data-bv-slot="home" data-bv-candidates="a,b,c">
        <h3 data-bv-title>Default</h3><template><a href="/p/{id}" data-bv-field="name"></a></template><p>fallback</p>
      </div>
      <div id="s2" data-bv-slot="empty" data-bv-candidates="z"><p>fallback</p></div>
      <div id="s3" data-bv-slot="off" data-bv-candidates="a"><p>fallback</p></div>`;
    const recommend = vi.fn(async (o: { candidateIds: string[]; limit?: number }) =>
      o.candidateIds.includes("z") ? [] : [{ id: "b", score: 1 }],
    );
    const track = vi.fn();
    const s = slots(
      {
        recommend,
        track,
        config: () => ({ home: { title: "For you", limit: 2 }, off: { enabled: false } }),
      },
      { lookup: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: `Item ${id}` }])) },
    );
    await s.run();
    const s1 = document.getElementById("s1");
    expect(s1?.querySelector("[data-bv-title]")?.textContent).toBe("For you");
    expect(s1?.querySelector("a")?.textContent).toBe("Item b");
    expect(s1?.querySelector("p")).toBeNull();
    expect(recommend).toHaveBeenCalledWith({ candidateIds: ["a", "b", "c"], limit: 2 });
    expect(document.getElementById("s2")?.textContent).toContain("fallback");
    expect((document.getElementById("s3") as HTMLElement).hidden).toBe(true);
    expect(track).toHaveBeenCalledWith("slot_viewed", { slot: "home", items: ["b"] });
    s1?.querySelector("a")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(track).toHaveBeenCalledWith("slot_clicked", { slot: "home", item: "b" });
    await s.run(); // filled slots are not refilled; empty ones are retried
    expect(recommend).toHaveBeenCalledTimes(3);
    s.stop();
  });
});

describe("recommendation events from slots", () => {
  const html = `<div id="r" data-bv-slot="home" data-bv-candidates="a,b"><template><a href="/p/{id}" data-bv-field="id"></a></template></div>`;
  it("sends recommendation_shown and recommendation_clicked when the items carry a recId", async () => {
    document.body.innerHTML = html;
    const track = vi.fn();
    const rec = { recId: "r1", strategy: "similar", slot: "home", variant: "b" };
    const s = slots({
      recommend: vi.fn(async () => [
        { id: "a", score: 1, ...rec },
        { id: "b", score: 0.5, ...rec },
      ]),
      track,
      config: () => ({}),
    });
    await s.run();
    expect(track).toHaveBeenCalledWith("recommendation_shown", { ...rec, itemIds: ["a", "b"] });
    document.querySelectorAll("a")[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(track).toHaveBeenCalledWith("slot_clicked", { slot: "home", item: "b" });
    expect(track).toHaveBeenCalledWith("recommendation_clicked", { ...rec, itemId: "b" });
    s.stop();
  });
  it("puts the answer's catalog on recommendation_shown and recommendation_clicked (RC-28)", async () => {
    document.body.innerHTML = html;
    const track = vi.fn();
    const rec = { recId: "r1", strategy: "similar", slot: "home" };
    const s = slots({
      recommend: vi.fn(async () =>
        Object.assign([{ id: "a", score: 1, ...rec }], { catalog: "shop" }),
      ),
      track,
      config: () => ({}),
    });
    await s.run();
    expect(track).toHaveBeenCalledWith("recommendation_shown", {
      ...rec,
      catalog: "shop",
      itemIds: ["a"],
    });
    document.querySelector("a")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(track).toHaveBeenCalledWith("recommendation_clicked", {
      ...rec,
      catalog: "shop",
      itemId: "a",
    });
    s.stop();
  });
  it("sends nothing extra without a recId", async () => {
    document.body.innerHTML = html;
    const track = vi.fn();
    const recommend = vi.fn(async () => [{ id: "a", score: 1 }]);
    const s = slots({ recommend, track, config: () => ({}) });
    await s.run();
    document.querySelector("a")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(track.mock.calls.map((c) => c[0])).toEqual(["slot_viewed", "slot_clicked"]);
    s.stop();
  });
});

describe("message slots", () => {
  const tplHtml = `<template><a href="{url}"><b data-bv-field="title"></b>
    <span data-bv-field="body"></span></a></template><p>fallback</p>`;
  it("fills from the remote message, then from the newest unread in-app message", async () => {
    document.body.innerHTML = `
      <div id="m1" data-bv-slot="promo">${tplHtml}</div>
      <div id="m2" data-bv-slot="inbox" data-bv-slot-type="message">${tplHtml}</div>
      <div id="m3" data-bv-slot="none" data-bv-slot-type="message">${tplHtml}</div>`;
    const track = vi.fn();
    const markRead = vi.fn(async () => 1);
    const inbox = { id: "msg1", journeyId: "j", step: "s", template: "welcome", createdAt: "t" };
    const s = slots({
      recommend: vi.fn(async () => []),
      track,
      config: () => ({
        promo: {
          type: "message",
          message: { title: "Sale", body: "20% off", url: "https://x.test/s" },
        },
        inbox: { inbox: "welcome", message: { title: "Hi" } },
      }),
      messages: { list: async () => [inbox], markRead },
    });
    await s.run();
    const m1 = document.getElementById("m1");
    expect(m1?.querySelector("b")?.textContent).toBe("Sale");
    expect(m1?.querySelector("a")?.getAttribute("href")).toBe("https://x.test/s");
    expect(m1?.querySelector("p")).toBeNull();
    expect(track).toHaveBeenCalledWith("slot_viewed", {
      slot: "promo",
      type: "message",
      items: ["promo"],
    });
    expect(document.getElementById("m2")?.querySelector("b")?.textContent).toBe("Hi");
    expect(markRead).toHaveBeenCalledWith(["msg1"]);
    expect(document.getElementById("m3")?.textContent).toContain("fallback");
    s.stop();
  });
});

describe("slotRequest", () => {
  const div = (attrs: Record<string, string>) => {
    const el = document.createElement("div");
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  it("sends the slot name as the server slot when there are no candidates or strategy", () => {
    expect(slotRequest(div({}), {}, "for_you")).toEqual({ limit: 6, slot: "for_you" });
  });
  it("passes strategy, catalog, item, filters and rules from config over markup", () => {
    const el = div({ "data-bv-strategy": "similar", "data-bv-item-id": "sku1" });
    const rc = { strategy: "trending", catalog: "shoes", filters: { brand: "x" }, limit: 3 };
    expect(slotRequest(el, rc, "home")).toEqual({
      limit: 3,
      strategy: "trending",
      catalog: "shoes",
      itemId: "sku1",
      filters: { brand: "x" },
    });
  });
  it("keeps candidate re-ranking without a server slot", () => {
    const el = div({ "data-bv-candidates": "a, b", "data-bv-server-slot": "pdp" });
    expect(slotRequest(el, {}, "x")).toEqual({ limit: 6, candidateIds: ["a", "b"], slot: "pdp" });
  });
});
