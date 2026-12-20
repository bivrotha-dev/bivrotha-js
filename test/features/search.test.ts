import { afterEach, expect, it, vi } from "vitest";
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

// RC-72, RC-Q10: query, searchId and offset pass through; each item and the answer carry the searchId.
it("recommend sends the query and searchId, and the answer and every item carry the searchId and total", async () => {
  const f = vi.fn(
    async (_u: string, _i?: RequestInit) =>
      new Response(
        JSON.stringify({
          recId: "r1",
          catalog: "shop",
          strategy: "for_query",
          personalized: false,
          searchId: "s-1",
          total: 7,
          items: [
            { id: "j", itemId: "j", score: 0.5, scores: { caller: 1, personal: 0, query: 1 } },
          ],
        }),
      ),
  );
  vi.stubGlobal("fetch", f);
  const api = createFeatures({
    failed,
    endpoint: "https://e",
    propertyKey: "pk",
    gate: { status: () => "granted" },
    subject: () => "s1",
  });
  const recs = await api.recommend({ query: "501 jeans", searchId: "s-1", offset: 20, limit: 2 });
  expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({
    timeoutMs: 250,
    locale: navigator.language, // RC-74: the visitor's language, unless the call names one
    subject: "s1",
    query: "501 jeans",
    searchId: "s-1",
    offset: 20,
    limit: 2,
  });
  expect(recs.searchId).toBe("s-1");
  expect(recs.total).toBe(7);
  expect(recs.strategy).toBe("for_query");
  expect(recs[0]?.searchId).toBe("s-1");
  expect(recs[0]?.scores?.query).toBe(1);
});
