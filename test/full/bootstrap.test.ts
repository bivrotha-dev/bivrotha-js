import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate } from "../../src/core/types";
import { createInstance } from "../../src/full";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const denied: ConsentGate = { status: () => "denied", subscribe: () => () => {} };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("bootstrap (DX-25)", () => {
  it("without personalization the bootstrap is not served", () => {
    const i = createInstance({
      propertyKey: "pk",
      consent: denied,
      remoteConfig: false,
      bootstrap: { features: { intent: 2 } },
    });
    expect(i.featuresSync(["*"])).toEqual({});
    i.destroy();
  });

  it("features and featuresSync read bootstrap.features before the network has answered", async () => {
    const i = createInstance({
      propertyKey: "pk",
      consent: granted,
      remoteConfig: false,
      bootstrap: { features: { intent: 2, "affinity:commerce.fashion": 0.7 } },
    });
    expect(i.featuresSync(["affinity:*"])).toEqual({ "affinity:commerce.fashion": 0.7 });
    expect(await i.features(["intent"])).toEqual({ intent: 2 });
    i.destroy();
  });
});
