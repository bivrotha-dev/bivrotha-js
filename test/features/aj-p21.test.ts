import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

const mk = (subject: string | null = "a1") => {
  const f = vi.fn(async (u: string, _i?: RequestInit) => {
    const p = new URL(String(u)).pathname;
    if (p.endsWith("/count")) return new Response(JSON.stringify({ subject: "a1", unread: 3 }));
    if (p.endsWith("/read")) return new Response(JSON.stringify({ read: 2 }));
    return new Response(
      JSON.stringify({
        messages: [
          {
            id: "m1",
            journeyId: "j",
            step: "s",
            template: "banner",
            createdAt: "t",
            data: { item_id: "J1", recs: [{ item_id: "I1", score: 1, attributes: {} }] },
            priority: 80,
            expiresAt: "2027-01-01T00:00:00Z",
          },
        ],
      }),
    );
  });
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createFeatures({
      failed,
      endpoint: "https://e/",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => subject ?? undefined,
    }),
  };
};

describe("in-app message data, count and outcomes (AJ-44, AJ-54)", () => {
  it("lists the data, priority and expiry the edge sends", async () => {
    const { api } = mk();
    const [m] = await api.messages.list();
    expect(m?.data).toMatchObject({ item_id: "J1" });
    expect(m?.priority).toBe(80);
    expect(m?.expiresAt).toBe("2027-01-01T00:00:00Z");
  });
  it("counts unread messages without listing them", async () => {
    const { f, api } = mk();
    expect(await api.messages.count()).toBe(3);
    const url = new URL(String(f.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v1/profiles/a1/messages/count");
    expect(url.searchParams.get("k")).toBe("pk");
  });
  it("tracks an outcome once per call, as the edge's outcome word", async () => {
    const { f, api } = mk();
    expect(await api.messages.track(["m1", "m2"], "clicked")).toBe(2);
    const init = f.mock.calls[0]?.[1];
    expect(new URL(String(f.mock.calls[0]?.[0])).pathname).toBe("/v1/profiles/a1/messages/read");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ ids: ["m1", "m2"], outcome: "clicked" });
  });
  it("makes no call without an id or anything to track", async () => {
    const { f, api } = mk(null);
    expect(await api.messages.count()).toBe(0);
    expect(await api.messages.track(["m1"], "shown")).toBe(0);
    const again = mk();
    expect(await again.api.messages.track([], "shown")).toBe(0);
    expect(f).not.toHaveBeenCalled();
    expect(again.f).not.toHaveBeenCalled();
  });
});

// the shared cases of sdk/conformance.d/aj-p21.json
const shared = JSON.parse(
  readFileSync(join(process.cwd(), "..", "conformance.d", "aj-p21.json"), "utf8"),
).inAppOutcomes.cases as {
  name: string;
  call: { method: "count" | "track"; ids?: string[]; outcome?: "shown" | "clicked" | "dismissed" };
  request: { method: string; path: string; body?: unknown } | null;
  answer?: unknown;
  returns: number;
}[];

describe("in-app outcomes conformance", () => {
  for (const c of shared) {
    it(c.name, async () => {
      const f = vi.fn(
        async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(c.answer ?? {})),
      );
      vi.stubGlobal("fetch", f);
      const api = createFeatures({
        failed,
        endpoint: "https://e/",
        propertyKey: "pk",
        gate: { status: () => "granted" },
        subject: () => "a1",
      });
      const got =
        c.call.method === "count"
          ? await api.messages.count()
          : await api.messages.track(c.call.ids ?? [], c.call.outcome ?? "shown");
      expect(got).toBe(c.returns);
      if (!c.request) return expect(f).not.toHaveBeenCalled();
      const init = f.mock.calls[0]?.[1];
      expect(new URL(String(f.mock.calls[0]?.[0])).pathname).toBe(c.request.path);
      expect(init?.method ?? "GET").toBe(c.request.method);
      if (c.request.body) expect(JSON.parse(String(init?.body))).toEqual(c.request.body);
    });
  }
});
