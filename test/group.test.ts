import { describe, expect, it } from "vitest";
import { GroupTokenError, groupClient } from "../src/group";

describe("groupClient", () => {
  const mk = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return {
      calls,
      c: groupClient({ token: "g1.a.b", group: "s 1", host: "https://e/", fetch: f }),
    };
  };
  it("sends the token as a bearer on the group's own path", async () => {
    const { c, calls } = mk(200, { subject: "u1", known: true });
    await c.subject("u1");
    expect(calls[0]?.url).toBe("https://e/v1/groups/s%201/subjects/u1");
    expect(calls[0]?.init.headers).toMatchObject({ authorization: "Bearer g1.a.b" });
  });
  it("returns the batch in order and refuses a bad size before any request", async () => {
    const { c, calls } = mk(200, {
      results: [
        { subject: "a", known: true },
        { subject: "b", known: false },
      ],
    });
    expect((await c.subjects(["a", "b"])).map((s) => s.subject)).toEqual(["a", "b"]);
    await expect(c.subjects([])).rejects.toThrow(RangeError);
    await expect(c.subjects(Array(101).fill("x"))).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(1);
  });
  it("throws the edge's code", async () => {
    const { c } = mk(403, { error: "group_mismatch" });
    await expect(c.read()).rejects.toMatchObject({ status: 403, code: "group_mismatch" });
    await expect(c.read()).rejects.toBeInstanceOf(GroupTokenError);
  });
  it("refuses a value that is no group token", () => {
    expect(() => groupClient({ token: "bvk_x", group: "g" })).toThrow(TypeError);
  });
});
