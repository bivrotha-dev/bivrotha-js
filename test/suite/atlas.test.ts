import { describe, expect, it, vi } from "vitest";
import { type AtlasSession, bindAtlas } from "../../src/suite/atlas";

function fakeAtlas() {
  let cb: (s: AtlasSession | null) => void = () => {};
  const off = vi.fn();
  return {
    atlas: {
      onAuthChange: (f: (s: AtlasSession | null) => void) => {
        cb = f;
        return off;
      },
    },
    emit: (s: AtlasSession | null) => cb(s),
    off,
  };
}
const target = () => ({ identify: vi.fn(), trait: vi.fn(), reset: vi.fn() });

describe("bindAtlas", () => {
  it("identifies on sign-in with the org as a group trait, once per account", () => {
    const a = fakeAtlas();
    const bv = target();
    bindAtlas(a.atlas, bv);
    a.emit({ accountId: "acc_1", orgId: "org_9" });
    a.emit({ accountId: "acc_1", orgId: "org_9" });
    expect(bv.identify).toHaveBeenCalledTimes(1);
    expect(bv.identify).toHaveBeenCalledWith({ accountId: "acc_1" });
    expect(bv.trait).toHaveBeenCalledWith({ group_id: "suite-org:org_9" });
    expect(bv.reset).not.toHaveBeenCalled();
  });
  it("resets on sign-out and on an account switch, not when already anonymous", () => {
    const a = fakeAtlas();
    const bv = target();
    bindAtlas(a.atlas, bv);
    a.emit(null);
    expect(bv.reset).not.toHaveBeenCalled();
    a.emit({ accountId: "acc_1" });
    a.emit({ accountId: "acc_2" });
    expect(bv.reset).toHaveBeenCalledTimes(1);
    a.emit(null);
    expect(bv.reset).toHaveBeenCalledTimes(2);
  });
  it("returns Atlas's unsubscribe", () => {
    const a = fakeAtlas();
    bindAtlas(a.atlas, target())();
    expect(a.off).toHaveBeenCalled();
  });
});
