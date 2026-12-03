import { describe, expect, it, vi } from "vitest";
import { bucket, createFlags, evaluate, type Flag } from "../../src/flags/index";

const flag: Flag = {
  key: "checkout",
  enabled: true,
  default_variant: "control",
  variants: [
    { key: "control", weight: 50 },
    { key: "b", weight: 50 },
  ],
};

describe("flags", () => {
  it("matches the engine hash", () => {
    expect(bucket("variant", "checkout", "u1").toFixed(12)).toBe("0.224690276589");
  });
  it("is sticky per subject", () => {
    for (let i = 0; i < 50; i++)
      expect(evaluate(flag, `u${i}`, true)).toEqual(evaluate(flag, `u${i}`, true));
  });
  it("needs the purpose and audience", () => {
    expect(evaluate(flag, "u1", false)).toEqual({ variant: "control", exposure: false });
    expect(evaluate({ ...flag, audience: "vip" }, "u1", true).exposure).toBe(false);
  });
  it("emits one exposure and no network without consent", async () => {
    const track = vi.fn();
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ flags: [flag] }) }));
    vi.stubGlobal("fetch", fetchMock);
    const mk = (s: string) =>
      createFlags({
        endpoint: "http://x",
        propertyKey: "k",
        gate: { status: () => s },
        subject: () => "u1",
        track,
      });
    expect(await mk("denied").variant("checkout")).toBe("control");
    expect(fetchMock).not.toHaveBeenCalled();
    const f = mk("granted");
    const v = await f.variant("checkout");
    await f.variant("checkout");
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("$exposure", { flag: "checkout", variant: v });
  });
});
