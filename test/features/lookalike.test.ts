import { afterEach, describe, expect, it, vi } from "vitest";
import { BivrothaError, failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

const mk = () => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response('{"status":"ok"}'));
  vi.stubGlobal("fetch", f);
  const api = createFeatures({
    failed,
    endpoint: "https://e",
    propertyKey: "pk",
    gate: { status: () => "granted" },
    subject: () => "a_1",
    visitorToken: () => "v1.9.mac",
  });
  return { f, api };
};

describe("lookalike in the browser", () => {
  it("sends the visitor token with the anonymous subject", async () => {
    const { f, api } = mk();
    await api.lookalike({ localHour: 9 }, { subject: { anonymousId: "a_1" } });
    const h = f.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(h["x-bivrotha-visitor"]).toBe("v1.9.mac");
  });
  it("sends the visitor token on lookalikeScore too", async () => {
    const { f, api } = mk();
    await api.lookalikeScore("best_customers");
    const h = f.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(h["x-bivrotha-visitor"]).toBe("v1.9.mac");
  });
  it("surfaces the edge's 403 server_only as a typed BivrothaError", async () => {
    const { f, api } = mk();
    f.mockImplementation(
      async () => new Response('{"error":"server_only","message":"x"}', { status: 403 }),
    );
    const err = await api.lookalike({}, { subject: { accountId: "u" } }).catch((e) => e);
    expect(err).toBeInstanceOf(BivrothaError);
    expect(err).toMatchObject({
      status: 403,
      code: "server_only",
      message: "lookalike: status 403",
    });
  });
});
