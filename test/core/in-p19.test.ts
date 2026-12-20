import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import type { ConsentGate } from "../../src/core/types";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const base = { propertyKey: "bvp_test", remoteConfig: false } as const;

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

// IN-37: the id your page's ad pixel gives a conversion rides on the event, so the ad destinations
// send the same id and the platform counts the browser and the server event once.
describe("dedupeId", () => {
  it("is sent as $dedupe_id on the event that sets it and on no other", async () => {
    const c = createClient({ ...base, consent: granted });
    c.track("purchase", { order_id: "o1" }, { dedupeId: "pixel-77" });
    c.track("purchase", { order_id: "o2" });
    c.track("purchase", { order_id: "o3" }, { dedupeId: "x".repeat(257) }); // too long: ignored
    await c.flush();
    const sent = fetchMock.mock.calls.flatMap((call) => {
      const b = JSON.parse(String((call[1] as RequestInit).body));
      return (b.events ?? [b]) as { attributes: Record<string, unknown> }[];
    });
    expect(sent.map((e) => e.attributes.$dedupe_id)).toEqual(["pixel-77", undefined, undefined]);
    c.destroy();
  });
});
