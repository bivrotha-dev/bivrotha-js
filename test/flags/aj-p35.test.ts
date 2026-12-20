import { afterEach, describe, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFlags, type Flag } from "../../src/flags/index";

const flag = (epoch?: number): Flag => ({
  key: "checkout",
  enabled: true,
  default_variant: "control",
  variants: [
    { key: "control", weight: 50 },
    { key: "b", weight: 50 },
  ],
  ...(epoch === undefined ? {} : { epoch }),
});

describe("exposure epoch (AJ-83)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the exposure again after the epoch was raised, and not before", async () => {
    let doc = flag();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ flags: [doc] }) })),
    );
    const track = vi.fn();
    const f = createFlags({
      endpoint: "http://x",
      propertyKey: "k",
      gate: { status: () => "granted" },
      subject: () => "u1",
      failed,
      track,
    });
    await f.variant("checkout");
    await f.variant("checkout");
    expect(track).toHaveBeenCalledTimes(1);
    doc = flag(1);
    await f.refresh();
    await f.variant("checkout");
    await f.variant("checkout");
    expect(track).toHaveBeenCalledTimes(2);
  });
});
