import { describe, expect, it, vi } from "vitest";
import { type AtlasSession, bindAtlas } from "../../src/integrations/index";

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

describe("bindAtlas (deprecated adapter over bindAuth)", () => {
  it("writes the org: group id and keeps the stored suite-org: one (read-both/write-new)", () => {
    const a = fakeAtlas();
    const bv = target();
    bindAtlas(a.atlas, bv);
    a.emit({ accountId: "acc_1", orgId: "org_9" });
    expect(bv.identify).toHaveBeenCalledWith({ accountId: "acc_1" });
    expect(bv.trait).toHaveBeenCalledWith({
      group_id: "org:org_9",
      legacy_group_id: "suite-org:org_9",
    });
  });
});
