import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import { createFeatures } from "../../src/features/index";

const make = (status: "granted" | "denied") =>
  createClient({
    propertyKey: "pk",
    remoteConfig: false,
    consent: { status: () => status, subscribe: () => () => {} },
  } as never);

afterEach(() => vi.unstubAllGlobals());

describe("targeting context (C4.1)", () => {
  it("without consent is empty and makes no request", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const c = make("denied");
    const got = await createFeatures(c.featuresCtx() as never).context();
    expect(got.assignment.personalized).toBe(false);
    expect(got.audiences).toEqual([]);
    expect(f.mock.calls.filter(([u]) => String(u).includes("/targeting"))).toEqual([]);
    c.destroy();
  });

  it("a failed read answers the empty context, it does not throw", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const c = make("granted");
    const got = await createFeatures(c.featuresCtx() as never).context();
    expect(got.assignment).toEqual({ personalized: false, reason: "unavailable" });
    c.destroy();
  });
});
