import { describe, expect, it } from "vitest";
import { createInstance } from "../../src/full";

describe("groupToken init option (MK-8)", () => {
  it("exposes the group reads with the token as the credential", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const i = createInstance({
      propertyKey: "bvp_x",
      groupToken: "g1.a.b",
      groupId: "store-a",
      endpoint: "https://e",
      disabled: true,
      fetch,
    });
    expect(await i.groupReads?.subjects(["u1"])).toEqual([]);
    expect(calls[0]?.url).toBe("https://e/v1/groups/store-a/subjects/lookup");
    expect(calls[0]?.init.headers).toMatchObject({ authorization: "Bearer g1.a.b" });
    i.destroy();
  });
  it("is absent without a token and needs the group with one", () => {
    expect(createInstance({ propertyKey: "bvp_x", disabled: true }).groupReads).toBeUndefined();
    expect(() => createInstance({ propertyKey: "bvp_x", groupToken: "g1.a.b", disabled: true })).toThrow(
      TypeError,
    );
  });
});
