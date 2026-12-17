import { describe, expect, it, vi } from "vitest";
import { type AuthSession, bindAuth } from "../../src/identity/auth";

function fakeProvider() {
  let cb: (s: AuthSession | null) => void = () => {};
  const off = vi.fn();
  return {
    provider: {
      onAuthChange: (f: (s: AuthSession | null) => void) => {
        cb = f;
        return off;
      },
    },
    emit: (s: AuthSession | null) => cb(s),
    off,
  };
}
const target = () => ({ identify: vi.fn(), trait: vi.fn(), reset: vi.fn() });

describe("bindAuth", () => {
  it("identifies on sign-in with the org as a group trait, once per account", () => {
    const a = fakeProvider();
    const bv = target();
    bindAuth(a.provider, bv);
    a.emit({ accountId: "acc_1", orgId: "org_9" });
    a.emit({ accountId: "acc_1", orgId: "org_9" });
    expect(bv.identify).toHaveBeenCalledTimes(1);
    expect(bv.identify).toHaveBeenCalledWith({ accountId: "acc_1" });
    expect(bv.trait).toHaveBeenCalledWith({ group_id: "org:org_9" });
    expect(bv.reset).not.toHaveBeenCalled();
  });
  it("resets on sign-out and on an account switch, not when already anonymous", () => {
    const a = fakeProvider();
    const bv = target();
    bindAuth(a.provider, bv);
    a.emit(null);
    expect(bv.reset).not.toHaveBeenCalled();
    a.emit({ accountId: "acc_1" });
    a.emit({ accountId: "acc_2" });
    expect(bv.reset).toHaveBeenCalledTimes(1);
    a.emit(null);
    expect(bv.reset).toHaveBeenCalledTimes(2);
  });
  it("returns the provider's unsubscribe", () => {
    const a = fakeProvider();
    bindAuth(a.provider, target())();
    expect(a.off).toHaveBeenCalled();
  });
});

it("bindAuth honours a custom group prefix", () => {
  const a = fakeProvider();
  const bv = target();
  bindAuth(a.provider, bv, { groupPrefix: "tenant:" });
  a.emit({ accountId: "acc_1", orgId: "o" });
  expect(bv.trait).toHaveBeenCalledWith({ group_id: "tenant:o" });
});
