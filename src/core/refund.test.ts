import { describe, expect, it } from "vitest";
import { refundAttrs } from "./refund";

describe("refundAttrs (EV-105, EV-106)", () => {
  it("names the order and a positive amount", () => {
    expect(
      refundAttrs({
        orderId: "o7",
        amount: { amount: 5, currency: "eur" },
        kind: "return",
        reason: "damaged",
      }),
    ).toEqual({
      refund_of: "o7",
      amount: { amount: "5", currency: "EUR" },
      reason: "damaged",
      kind: "return",
    });
  });
  it("sends no amount for a full refund", () => {
    expect(refundAttrs({ orderId: "o8" })).toEqual({ refund_of: "o8" });
  });
  it("keeps the lines", () => {
    expect(
      refundAttrs({
        orderId: "o9",
        items: [
          { item_id: "a", quantity: 2, amount: { amount: "1.50", currency: "USD" } },
          { item_id: "b" },
        ],
      }).items,
    ).toEqual([
      { item_id: "a", quantity: 2, amount: { amount: "1.50", currency: "USD" } },
      { item_id: "b" },
    ]);
  });
  it("refuses a bad order id, kind, amount or line", () => {
    expect(() => refundAttrs({ orderId: "" })).toThrow(TypeError);
    expect(() => refundAttrs({ orderId: "x".repeat(257) })).toThrow(TypeError);
    // @ts-expect-error not a kind
    expect(() => refundAttrs({ orderId: "o", kind: "gift" })).toThrow(TypeError);
    expect(() => refundAttrs({ orderId: "o", amount: { amount: "-1", currency: "EUR" } })).toThrow(
      TypeError,
    );
    expect(() => refundAttrs({ orderId: "o", amount: { amount: "1", currency: "EURO" } })).toThrow(
      TypeError,
    );
    expect(() => refundAttrs({ orderId: "o", items: [{ item_id: "" }] })).toThrow(TypeError);
    expect(() =>
      refundAttrs({
        orderId: "o",
        items: Array.from({ length: 101 }, (_, i) => ({ item_id: `i${i}` })),
      }),
    ).toThrow(TypeError);
  });
});
