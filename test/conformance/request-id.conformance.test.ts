// The browser cases of the `requestId` section of sdk/conformance.json (DX-92).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import suite from "../../testdata/conformance.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import type { ConsentGate, RequestInfo, ResponseInfo, SdkError } from "../../src/core/types";

type Case = {
  name: string;
  scope: string;
  options: { requestId?: string; requestIdHeader?: boolean };
  answer: { status: number; headers: Record<string, string>; body: unknown };
  expect: {
    wire: "header" | "query";
    sent: string;
    error?: { requestId: string };
    response?: { status: number; requestId: string };
  };
};
const cases = (suite as unknown as { requestId: { cases: Case[] } }).requestId.cases.filter(
  (c) => c.scope === "browser",
);

const SAFE = /^[A-Za-z0-9._:-]{8,128}$/;
let fetchMock: ReturnType<typeof vi.fn>;
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
});

for (const c of cases) {
  it(`requestId: ${c.name}`, async () => {
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(c.answer.body), {
          status: c.answer.status,
          headers: c.answer.headers,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const gate: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
    const errors: SdkError[] = [];
    const responses: ResponseInfo[] = [];
    const requests: RequestInfo[] = [];
    const fixed = c.options.requestId;
    const cl = createClient({
      propertyKey: "bvp_conf",
      remoteConfig: false,
      consent: gate,
      onError: (e) => errors.push(e),
      onResponse: (r) => responses.push(r),
      onRequest: (r) => requests.push(r),
      ...(fixed ? { requestId: () => fixed } : {}),
      ...(c.options.requestIdHeader ? { requestIdHeader: true } : {}),
    });
    cl.track("a");
    await cl.flush();
    cl.destroy();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const header = (init.headers as Record<string, string>)["X-Request-Id"];
    const rid = new URL(url).searchParams.get("rid");
    if (c.expect.wire === "header") {
      expect(rid).toBeNull();
      if (c.expect.sent === "generated") expect(header).toMatch(SAFE);
      else expect(header).toBe(c.expect.sent);
    } else {
      expect(header).toBeUndefined(); // a header would force a preflight
      if (c.expect.sent === "generated") expect(rid).toMatch(SAFE);
      else expect(rid).toBe(c.expect.sent);
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]?.requestId).toBe(header ?? rid);
    if (c.expect.error) expect(errors[0]?.requestId).toBe(c.expect.error.requestId);
    // a refused batch (4xx) is reported once through onError (DX-81); the vector then names no error
    else if (c.answer.status < 400) expect(errors).toHaveLength(0);
    if (c.expect.response) {
      expect(responses[0]).toMatchObject(c.expect.response);
      expect(responses[0]?.durationMs).toBeGreaterThanOrEqual(0);
    }
  });
}
