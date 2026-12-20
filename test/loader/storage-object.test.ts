import { describe, expect, it } from "vitest";
import { loaderSnippet } from "../../src/loader/index";

const base = { propertyKey: "bvp_test", version: "0.4.1", integrity: "sha384-abc" } as const;

describe("loaderSnippet with a storage object (DX-19)", () => {
  it("skips the channel bucketing: the id is in a store the snippet cannot read", () => {
    const withChannel = loaderSnippet({ ...base, channel: true, init: { storage: "cookie" } });
    expect(withChannel).toContain("/v1/sdk-config");
    const withObject = loaderSnippet({
      ...base,
      channel: true,
      init: { storage: { kind: "store" } },
    });
    expect(withObject).not.toContain("/v1/sdk-config");
    expect(withObject).toContain(`L("0.4.1","sha384-abc")`); // the pinned version loads
  });

  it("keeps the bucketing for the string kinds and for no storage option", () => {
    expect(loaderSnippet({ ...base, channel: true, init: { storage: "indexedDB" } })).toContain(
      "/v1/sdk-config",
    );
    expect(loaderSnippet({ ...base, channel: true })).toContain("/v1/sdk-config");
  });
});
