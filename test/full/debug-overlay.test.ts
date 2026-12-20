import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate } from "../../src/core/types";
import { createInstance } from "../../src/full";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const panel = () => document.querySelector("[data-bv-debug]");
const tick = () => new Promise((r) => setTimeout(r, 20));
const at = (qs: string) => history.replaceState({}, "", `/${qs}`);

let config: unknown;
let tokenAnswer: { status: number; body: unknown };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  config = {};
  tokenAnswer = { status: 401, body: { error: "bad_token" } };
  fetchMock = vi.fn(async (u: string) => {
    const s = String(u);
    if (s.includes("/v1/debug-token"))
      return new Response(JSON.stringify(tokenAnswer.body), { status: tokenAnswer.status });
    if (s.includes("/v1/sdk-config")) return new Response(JSON.stringify(config));
    return new Response("{}", { status: 202 });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  at("");
  panel()?.remove();
});

const make = (o: object = {}) => createInstance({ propertyKey: "pk", consent: granted, ...o });

describe("debug overlay is off by default (DX-27)", () => {
  it("?bv_debug=1 alone does not open it", async () => {
    at("?bv_debug=1");
    const i = make();
    await tick();
    expect(panel()).toBeNull();
    i.destroy();
  });

  it("opens with debugOverlay: true in code and ?bv_debug=1", async () => {
    at("?bv_debug=1");
    const i = make({ debugOverlay: true });
    await tick();
    expect(panel()).not.toBeNull();
    i.destroy();
    expect(panel()).toBeNull();
  });

  it("opens with the remote config debugOverlay: true and ?bv_debug=1", async () => {
    at("?bv_debug=1");
    config = { debugOverlay: true };
    const i = make();
    await tick();
    expect(panel()).not.toBeNull();
    i.destroy();
  });

  it("opens with localStorage.bv_debug = 1, no URL needed", async () => {
    localStorage.setItem("bv_debug", "1");
    const i = make();
    await tick();
    expect(panel()).not.toBeNull();
    i.destroy();
  });

  it("opens with a signed link the edge accepts", async () => {
    at("?bv_debug=tok.1.2");
    tokenAnswer = { status: 200, body: { ok: true, exp: 9999999999 } };
    const i = make();
    await tick();
    expect(panel()).not.toBeNull();
    const call = fetchMock.mock.calls
      .map(([u]) => String(u))
      .find((u) => u.includes("/v1/debug-token"));
    expect(call).toContain("k=pk");
    expect(call).toContain("t=tok.1.2");
    i.destroy();
  });

  it("an expired or forged token does not open it", async () => {
    at("?bv_debug=forged");
    const i = make({ debugOverlay: true });
    await tick();
    expect(panel()).toBeNull();
    i.destroy();
  });

  it("debugOverlay: false never opens, even with localStorage and a valid link", async () => {
    localStorage.setItem("bv_debug", "1");
    at("?bv_debug=tok");
    tokenAnswer = { status: 200, body: { ok: true, exp: 1 } };
    const i = make({ debugOverlay: false });
    await tick();
    expect(panel()).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/v1/debug-token"))).toBe(false);
    i.destroy();
  });

  it('"signed" ignores ?bv_debug=1 and localStorage', async () => {
    localStorage.setItem("bv_debug", "1");
    at("?bv_debug=1");
    const i = make({ debugOverlay: "signed" });
    await tick();
    expect(panel()).toBeNull();
    i.destroy();
  });
});
