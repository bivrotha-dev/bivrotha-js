// PF-36: the profile network recency section of the one conformance file (sdk/conformance.d/pf-p17.json).
// The browser client reads its own visitor, so the case's subject, method and path do not apply;
// the query and the failure before the call do.
import { afterEach, describe, expect, it, vi } from "vitest";
import whole from "../../testdata/conformance.json";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

interface Case {
  name: string;
  call: { opts: Record<string, unknown> };
  expect?: { query?: Record<string, string>; queryAbsent?: string[] };
  error?: string;
}

afterEach(() => vi.unstubAllGlobals());

describe("shared conformance suite: profile network recency", () => {
  for (const c of (whole as unknown as { profileNetworkRecency: { cases: Case[] } })
    .profileNetworkRecency.cases) {
    it(c.name, async () => {
      const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response("{}"));
      vi.stubGlobal("fetch", f);
      const api = createFeatures({
        failed,
        endpoint: "https://e/",
        propertyKey: "pk",
        gate: { status: () => "granted" },
        subject: () => "a1",
      });
      if (c.error) {
        await expect(api.profile(c.call.opts as never)).rejects.toThrow(c.error);
        expect(f).not.toHaveBeenCalled();
        return;
      }
      await api.profile(c.call.opts as never);
      expect(f).toHaveBeenCalledTimes(1);
      const q = new URL(String(f.mock.calls[0]?.[0])).searchParams;
      for (const [k, v] of Object.entries(c.expect?.query ?? {})) expect(q.get(k)).toBe(v);
      for (const k of c.expect?.queryAbsent ?? []) expect(q.has(k)).toBe(false);
    });
  }
});
