// The browser cases of the `dedupeId` section of sdk/conformance.d/in-p19.json (IN-37).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fragment from "../../testdata/conformance.d/in-p19.json" with { type: "json" };
import { createClient } from "../../src/core/client";
import type { ConsentGate } from "../../src/core/types";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("shared conformance suite: dedupeId", () => {
  for (const c of fragment.dedupeId.cases.filter((x) => x.scope === "browser")) {
    it(c.name, async () => {
      const id = "id" in c ? (c.id as string) : "x".repeat((c as { idLength: number }).idLength);
      const client = createClient({
        propertyKey: "bvp_test",
        remoteConfig: false,
        consent: granted,
      });
      client.track("purchase", { order_id: "o1" }, { dedupeId: id });
      await client.flush();
      const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit)?.body));
      const sent = (body.events ?? [body])[0] as { attributes: Record<string, unknown> };
      expect(sent.attributes.$dedupe_id).toBe(c.expect.carried ? id : undefined);
      client.destroy();
    });
  }
});
