import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  Instance,
  LookalikeOk,
  LookalikeResponse,
  LookalikeScoreResponse,
  PreferencesCleared,
  PreferencesDocument,
  Profile,
} from "../../src/full";

describe("typed read results (generated from the edge OpenAPI)", () => {
  it("lookalike().status is the union the edge OpenAPI declares", () => {
    type R = Awaited<ReturnType<Instance["lookalike"]>>;
    expectTypeOf<R>().toEqualTypeOf<LookalikeResponse>();
    expectTypeOf<R["status"]>().toEqualTypeOf<
      | "ok"
      | "insufficient_support"
      | "no_consent"
      | "index_building"
      | "waiting_for_data"
      | "budget_exhausted"
    >();
  });

  it("narrowing on status exposes the numbers only on ok", () => {
    const r = { status: "ok", conversion: { rate: 0.1 } } as LookalikeResponse;
    if (r.status === "ok") {
      expectTypeOf(r).toEqualTypeOf<LookalikeOk>();
      expectTypeOf(r.conversion?.rate).toEqualTypeOf<number | undefined>();
    }
    // @ts-expect-error a status the edge never sends
    expect((r as LookalikeResponse).status === "nope").toBe(false);
    expect(r.status === "ok" && r.conversion?.rate).toBe(0.1);
  });

  it("the score, profile and preferences reads are typed", () => {
    expectTypeOf<
      Awaited<ReturnType<Instance["lookalikeScore"]>>
    >().toEqualTypeOf<LookalikeScoreResponse>();
    expectTypeOf<
      Awaited<ReturnType<Instance["profileDocument"]>>
    >().toEqualTypeOf<Profile | null>();
    expectTypeOf<
      Awaited<ReturnType<Instance["preferences"]["get"]>>
    >().toEqualTypeOf<PreferencesDocument | null>();
    expectTypeOf<
      Awaited<ReturnType<Instance["preferences"]["clear"]>>
    >().toEqualTypeOf<PreferencesCleared | null>();
  });
});
