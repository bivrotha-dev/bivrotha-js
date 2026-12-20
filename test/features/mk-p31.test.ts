import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createSearchesExt, type SavedSearchInput } from "../../src/features/searches-ext";

afterEach(() => vi.unstubAllGlobals());

const mk = (subject: string | null = "a1") => {
  const f = vi.fn(async (_u: string, i?: RequestInit) =>
    i?.method === "GET"
      ? new Response(JSON.stringify({ subject: "a1", queries: [{ id: "s1", alerts: "daily" }] }))
      : new Response(JSON.stringify({ subject: "a1", created: true })),
  );
  vi.stubGlobal("fetch", f);
  return {
    f,
    api: createSearchesExt({
      failed,
      endpoint: "https://e/",
      propertyKey: "pk",
      gate: { status: () => "granted" },
      subject: () => subject ?? undefined,
    }),
  };
};

describe("saved searches (MK-43)", () => {
  it("lists, saves and removes against the standing-queries route", async () => {
    const { f, api } = mk();
    expect((await api.list()).map((s) => s.id)).toEqual(["s1"]);
    await api.save("s 1", { query: "red coat", alerts: "daily" });
    await api.remove("s 1");
    const calls = f.mock.calls.map(([u, i]) => [i?.method, new URL(String(u)).pathname]);
    expect(calls).toEqual([
      ["GET", "/v1/profiles/a1/standing-queries"],
      ["PUT", "/v1/profiles/a1/standing-queries/s%201"],
      ["DELETE", "/v1/profiles/a1/standing-queries/s%201"],
    ]);
    expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
      query: "red coat",
      alerts: "daily",
    });
  });

  it("does nothing before the visitor has an id", async () => {
    const { f, api } = mk(null);
    expect(await api.list()).toEqual([]);
    expect(await api.save("s1", { query: "x" })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

// the shared cases of sdk/conformance.d/mk-p31.json
const shared = JSON.parse(
  readFileSync(join(process.cwd(), "..", "conformance.d", "mk-p31.json"), "utf8"),
).savedSearches.cases as {
  name: string;
  call: { method: "list" | "save" | "remove"; id?: string; search?: SavedSearchInput };
  request: { method: string; path: string; body?: unknown };
  answer: unknown;
  returns: unknown;
}[];

describe("saved searches conformance", () => {
  for (const c of shared) {
    it(c.name, async () => {
      const f = vi.fn(
        async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(c.answer)),
      );
      vi.stubGlobal("fetch", f);
      const api = createSearchesExt({
        failed,
        endpoint: "https://e/",
        propertyKey: "pk",
        gate: { status: () => "granted" },
        subject: () => "a1",
      });
      const got =
        c.call.method === "list"
          ? await api.list()
          : c.call.method === "save"
            ? await api.save(c.call.id ?? "", c.call.search ?? {})
            : await api.remove(c.call.id ?? "");
      if (c.call.method === "list") expect(got).toEqual(c.returns);
      const init = f.mock.calls[0]?.[1];
      expect(new URL(String(f.mock.calls[0]?.[0])).pathname).toBe(c.request.path);
      expect(init?.method ?? "GET").toBe(c.request.method);
      if (c.request.body) expect(JSON.parse(String(init?.body))).toEqual(c.request.body);
    });
  }
});
