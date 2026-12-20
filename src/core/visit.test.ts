import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearVisit, noteVisit, readVisit, VISIT_MAX, visitEvent } from "./visit";

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("the current visit (RC-67)", () => {
  beforeEach(() => vi.stubGlobal("sessionStorage", memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it("reads item events as track() sees them", () => {
    expect(visitEvent("item_viewed", { item_id: "sku1" })).toEqual({
      type: "viewed",
      itemId: "sku1",
    });
    expect(visitEvent("add_to_cart", { itemId: "sku2" })).toEqual({
      type: "added_to_cart",
      itemId: "sku2",
    });
    expect(visitEvent("item_saved", { product_id: "sku3" })).toEqual({
      type: "saved",
      itemId: "sku3",
    });
    expect(visitEvent("search", { query: "wool coat" })).toEqual({
      type: "searched",
      query: "wool coat",
    });
    // not an item event, or an item event with no item: nothing to keep
    expect(visitEvent("page_view", { url: "/" })).toBeUndefined();
    expect(visitEvent("item_viewed", {})).toBeUndefined();
    expect(visitEvent("search", { query: "" })).toBeUndefined();
  });

  it("keeps the last 20, oldest first, and clears on request", () => {
    for (let i = 0; i < VISIT_MAX + 5; i++) noteVisit("bvr_", "item_viewed", { item_id: `s${i}` });
    const kept = readVisit("bvr_");
    expect(kept).toHaveLength(VISIT_MAX);
    expect(kept[0]).toEqual({ type: "viewed", itemId: "s5" });
    expect(kept.at(-1)).toEqual({ type: "viewed", itemId: `s${VISIT_MAX + 4}` });
    clearVisit("bvr_");
    expect(readVisit("bvr_")).toEqual([]);
  });

  it("keeps each client's visit apart and survives blocked storage", () => {
    noteVisit("bvr_a_", "item_viewed", { item_id: "x" });
    expect(readVisit("bvr_b_")).toEqual([]);
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => noteVisit("bvr_", "item_viewed", { item_id: "x" })).not.toThrow();
    expect(readVisit("bvr_")).toEqual([]);
    expect(() => clearVisit("bvr_")).not.toThrow();
  });
});
