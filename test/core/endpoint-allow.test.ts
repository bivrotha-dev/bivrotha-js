import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, DEFAULT_ENDPOINT } from "../../src/core/client";

const granted = { status: () => "granted", subscribe: () => () => {} } as never;
const EU = "https://edge-eu.bivrotha.com";

let fetchMock: ReturnType<typeof vi.fn>;
const serve = (cfg: unknown) =>
  fetchMock.mockImplementation(async (u: string) =>
    String(u).includes("/v1/sdk-config")
      ? new Response(JSON.stringify(cfg), { headers: { etag: '"1"' } })
      : new Response(null, { status: 202 }),
  );
const batchUrls = () =>
  fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.includes("/v1/batch"));
const sentNames = () =>
  fetchMock.mock.calls
    .filter(([u]) => String(u).includes("/v1/batch"))
    .flatMap(([, init]) =>
      (JSON.parse(String((init as RequestInit).body)).events as { eventName: string }[]).map(
        (e) => e.eventName,
      ),
    );

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("remote endpoint under allowedEndpoints (DX-26)", () => {
  it("ignores a remote endpoint outside the list and reports it once", async () => {
    serve({ endpoint: EU });
    const onError = vi.fn();
    const c = createClient({ propertyKey: "bvp_t", consent: granted, onError });
    await c.ready();
    c.track("a");
    await c.flush();
    c.track("b");
    await c.flush();
    expect(batchUrls().every((u) => u.startsWith(`${DEFAULT_ENDPOINT}/v1/batch`))).toBe(true);
    const ep = onError.mock.calls.filter(([e]) => e.kind === "endpoint");
    expect(ep).toHaveLength(1);
    expect(String(ep[0]?.[0].error)).toContain("edge-eu.bivrotha.com");
    // the next batch carries the internal event, once
    expect(sentNames().filter((n) => n === "$sdk_endpoint_rejected")).toHaveLength(1);
    c.destroy();
  });

  it("also ignores it when it comes from the cached config", async () => {
    localStorage.setItem("bvr_cfg", JSON.stringify({ endpoint: EU }));
    serve({});
    const onError = vi.fn();
    const c = createClient({ propertyKey: "bvp_t", consent: granted, onError });
    c.track("a");
    await c.flush();
    expect(batchUrls()[0]?.startsWith(DEFAULT_ENDPOINT)).toBe(true);
    expect(onError.mock.calls.filter(([e]) => e.kind === "endpoint")).toHaveLength(1);
    c.destroy();
  });

  it("uses a remote endpoint inside the list", async () => {
    serve({ endpoint: EU });
    const onError = vi.fn();
    const c = createClient({
      propertyKey: "bvp_t",
      consent: granted,
      onError,
      allowedEndpoints: [DEFAULT_ENDPOINT, EU],
    });
    await c.ready();
    c.track("a");
    await c.flush();
    expect(batchUrls()[0]?.startsWith(`${EU}/v1/batch`)).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    c.destroy();
  });

  it("a first-party endpoint (proxy) is not bypassed by the remote config", async () => {
    serve({ endpoint: EU });
    const onError = vi.fn();
    const c = createClient({
      propertyKey: "bvp_t",
      consent: granted,
      onError,
      endpoint: "https://t.example.com",
    });
    await c.ready();
    c.track("a");
    await c.flush();
    expect(batchUrls()[0]?.startsWith("https://t.example.com/v1/batch")).toBe(true);
    expect(onError.mock.calls.some(([e]) => e.kind === "endpoint")).toBe(true);
    c.destroy();
  });

  it("a securitypolicyviolation on the remote endpoint is onError csp and falls back", async () => {
    serve({ endpoint: EU });
    const onError = vi.fn();
    const c = createClient({
      propertyKey: "bvp_t",
      consent: granted,
      onError,
      allowedEndpoints: [DEFAULT_ENDPOINT, EU],
    });
    await c.ready();
    const ev = new Event("securitypolicyviolation") as Event & Record<string, unknown>;
    Object.assign(ev, { blockedURI: `${EU}/v1/batch`, effectiveDirective: "connect-src" });
    document.dispatchEvent(ev);
    const csp = onError.mock.calls.filter(([e]) => e.kind === "csp");
    expect(csp).toHaveLength(1);
    expect(csp[0]?.[0].error).toEqual({ directive: "connect-src", blockedURI: `${EU}/v1/batch` });
    c.track("a");
    await c.flush();
    expect(batchUrls()[0]?.startsWith(`${DEFAULT_ENDPOINT}/v1/batch`)).toBe(true);
    expect(sentNames()).toContain("$sdk_endpoint_rejected");
    c.destroy();
    // destroyed: the listener is gone
    document.dispatchEvent(ev);
    expect(onError.mock.calls.filter(([e]) => e.kind === "csp")).toHaveLength(1);
  });
});
