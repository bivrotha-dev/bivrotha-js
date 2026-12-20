import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import { createEmbed, EmbedError } from "../../src/embed";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(reply: () => Response = () => json({})) {
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => reply());
  const embed = createEmbed({
    key: "bvp_k1",
    token: "e1.abc.def",
    endpoint: "https://edge.example/",
    fetch: fetch as unknown as typeof globalThis.fetch,
    client: "embed/1.0.0",
  });
  return { embed, fetch };
}

describe("createEmbed", () => {
  it("recommends with the token in the query, no credentials and no subject", async () => {
    const { embed, fetch } = setup(() =>
      json({
        recId: "r1",
        strategy: "similar",
        slot: "more-from-shop",
        fallback: "no_subject",
        items: [{ itemId: "a", score: 0.9, title: "A" }, { itemId: "b" }],
      }),
    );
    const recs = await embed.recommend({
      slot: "more-from-shop",
      itemId: "sku-1",
      strategy: "similar",
      limit: 4,
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://edge.example/v1/recommend?k=bvp_k1&e=e1.abc.def");
    expect(init?.credentials).toBe("omit");
    expect(JSON.parse(String(init?.body))).toEqual({
      slot: "more-from-shop",
      itemId: "sku-1",
      strategy: "similar",
      limit: 4,
    });
    expect((init?.headers as Record<string, string>)?.["x-bivrotha-client"]).toBe("embed/1.0.0");
    expect(recs.map((i) => i.id)).toEqual(["a", "b"]);
    expect(recs[0]).toMatchObject({ recId: "r1", strategy: "similar", slot: "more-from-shop" });
    expect(recs.recId).toBe("r1");
    expect(recs.fallback).toBe("no_subject");
    expect(recs.items).toHaveLength(2);
  });

  it("puts the catalog of the answer on shown and clicked feedback (RC-28)", async () => {
    const { embed, fetch } = setup();
    await embed.feedback("shown", { recId: "r1", slot: "s", catalog: "shop", itemIds: ["a"] });
    await embed.feedback("clicked", { recId: "r1", slot: "s", catalog: "shop", itemId: "a" });
    await embed.feedback("clicked", { recId: "r1", slot: "s", itemId: "a" });
    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[0].attributes.catalog).toBe("shop");
    expect(bodies[1].attributes.catalog).toBe("shop");
    expect(bodies[2].attributes.catalog).toBeUndefined();
  });

  it("reports feedback as recommendation events with no id", async () => {
    const { embed, fetch } = setup();
    await embed.feedback("clicked", {
      recId: "r1",
      slot: "s",
      strategy: "similar",
      itemId: "a",
      position: 1,
    });
    await embed.feedback("clicked", { recId: "r1", slot: "s", itemId: "b", level: "product" });
    await embed.feedback("shown", {
      recId: "r1",
      slot: "s",
      itemIds: ["a", "b"],
      viewedItemIds: ["a"],
    });
    await embed.feedback("converted", {
      recId: "r1",
      slot: "s",
      itemIds: ["a"],
      revenue: { amount: "12.30", currency: "EUR" },
    });
    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[1].attributes.level).toBe("product");
    bodies.splice(1, 1);
    expect(bodies.map((b) => b.eventName)).toEqual([
      "recommendation_clicked",
      "recommendation_shown",
      "recommendation_converted",
    ]);
    expect(bodies[0].attributes).toEqual({
      recId: "r1",
      slot: "s",
      strategy: "similar",
      itemId: "a",
      position: 1,
    });
    expect(bodies[1].attributes).toMatchObject({ itemIds: ["a", "b"], viewedItemIds: ["a"] });
    expect(bodies[2].attributes).toMatchObject({
      items: [{ itemId: "a" }],
      revenue: { amount: "12.30", currency: "EUR" },
    });
    for (const b of bodies) {
      expect(b.subject).toBeUndefined();
      expect(b.eventId).toBeUndefined();
      expect(JSON.stringify(b)).not.toContain("anon");
    }
  });

  it("throws the edge's refusal with its code", async () => {
    const { embed } = setup(() =>
      json(
        { error: "embed_scope", message: "slot", fields: [{ path: "slot", rule: "embed_scope" }] },
        403,
      ),
    );
    const err = await embed.recommend({ slot: "home" }).catch((e) => e);
    expect(err).toBeInstanceOf(EmbedError);
    expect(err).toMatchObject({ status: 403, code: "embed_scope" });
    expect(err.fields[0].path).toBe("slot");
  });

  it("needs a key and a token", () => {
    expect(() => createEmbed({ key: "", token: "x" })).toThrow(TypeError);
    expect(() => createEmbed({ key: "k", token: "" })).toThrow(TypeError);
  });
});

describe("the embed bundle", () => {
  it("links no storage or cookie code", async () => {
    const out = await build({
      entryPoints: [fileURLToPath(new URL("../../src/embed.ts", import.meta.url))],
      bundle: true,
      write: false,
      format: "esm",
      minify: false,
      legalComments: "none",
    });
    const text = out.outputFiles.map((f) => f.text).join("\n");
    for (const word of ["localStorage", "sessionStorage", "indexedDB", "cookie", "document."])
      expect(text, word).not.toContain(word);
  });
});
