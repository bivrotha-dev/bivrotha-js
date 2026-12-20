import { afterEach, describe, expect, it, vi } from "vitest";
import { createFirstPartyHandoff, FIRST_PARTY_PARAM } from "../../src/identity/handoff";

const client = (analytics = "granted") => ({
  getAnonymousId: () => "anon_a",
  consent: () => ({ analytics }),
});

function edge(answer: { status?: number; body?: unknown } = {}) {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
  });
  return { f: f as unknown as typeof fetch, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe("first-party handoff (MK-80)", () => {
  it("issues a first_party token for the audience property", async () => {
    const e = edge({ body: { token: "t1", expires_at: "2026-12-19T10:00:00Z" } });
    const h = createFirstPartyHandoff({ client: client(), propertyKey: "bvp_x", fetch: e.f });
    expect(await h.issue({ audienceProperty: "prop-b", ttlSeconds: 120 })).toBe("t1");
    expect(e.calls[0]?.url).toBe("https://edge.bivrotha.com/v1/handoff/issue?k=bvp_x");
    expect(e.calls[0]?.body).toEqual({
      kind: "first_party",
      subject: "anon_a",
      audienceProperty: "prop-b",
      ttlSeconds: 120,
    });
  });

  it("sends nothing without analytics consent, and answers undefined on a refusal", async () => {
    const e = edge();
    const off = createFirstPartyHandoff({ client: client("denied"), propertyKey: "k", fetch: e.f });
    expect(await off.issue({ audienceProperty: "b" })).toBeUndefined();
    expect(await off.redeem("t")).toBeNull();
    expect(e.calls).toHaveLength(0);
    const no = edge({ status: 403, body: { error: "not_same_org" } });
    const h = createFirstPartyHandoff({ client: client(), propertyKey: "k", fetch: no.f });
    expect(await h.issue({ audienceProperty: "other-org" })).toBeUndefined();
    expect(await h.urlFor("https://b.example/x?y=1", "other-org")).toBe("https://b.example/x?y=1");
  });

  it("adds the token to a link as bv_h", async () => {
    const e = edge({ body: { token: "t 1" } });
    const h = createFirstPartyHandoff({
      client: client(),
      propertyKey: "k",
      fetch: e.f,
      appId: "com.a",
    });
    expect(await h.urlFor("https://b.example/cart?x=1#top", "prop-b")).toBe(
      `https://b.example/cart?x=1&${FIRST_PARTY_PARAM}=t+1#top`,
    );
    expect((e.calls[0]?.init.headers as Record<string, string>)?.["X-Bivrotha-App"]).toBe("com.a");
  });

  it("redeems with the anonymous id of this property", async () => {
    const e = edge({ body: { linked: true, sourcePropertyId: "prop-a" } });
    const h = createFirstPartyHandoff({ client: client(), propertyKey: "k", fetch: e.f });
    expect(await h.redeem("t1")).toEqual({ linked: true, sourcePropertyId: "prop-a" });
    expect(e.calls[0]?.url).toContain("/v1/handoff/redeem");
    expect(e.calls[0]?.body).toEqual({ token: "t1", subject: "anon_a" });
    const no = edge({ status: 409, body: { error: "replay" } });
    const refused = createFirstPartyHandoff({ client: client(), propertyKey: "k", fetch: no.f });
    expect(await refused.redeem("t1")).toBeNull();
  });

  it("reads bv_h from the page address and removes it from the address bar", async () => {
    const e = edge({ body: { linked: false } });
    const replaceState = vi.fn();
    vi.stubGlobal("location", { href: "https://b.example/p?a=1&bv_h=tok#h" });
    vi.stubGlobal("history", { state: null, replaceState });
    const h = createFirstPartyHandoff({ client: client(), propertyKey: "k", fetch: e.f });
    expect(await h.redeemFromUrl()).toEqual({ linked: false });
    expect(e.calls[0]?.body.token).toBe("tok");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/p?a=1#h");
    expect(await h.redeemFromUrl("https://b.example/none")).toBeNull();
    expect(e.calls).toHaveLength(1);
  });
});
