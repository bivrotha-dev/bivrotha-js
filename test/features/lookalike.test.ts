import { afterEach, describe, expect, it, vi } from "vitest";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

const mk = () => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response('{"status":"ok"}'));
  vi.stubGlobal("fetch", f);
  const api = createFeatures({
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
  it("refuses a known user before any request", async () => {
    const { f, api } = mk();
    const known = { subject: { accountId: "u" } } as never;
    await expect(api.lookalike({}, known)).rejects.toThrow(/server key/);
    await expect(api.lookalikeScore("best_customers", known)).rejects.toThrow(/server key/);
    expect(f).not.toHaveBeenCalled();
  });
});
