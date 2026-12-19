import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate } from "../../src/core/types";
import { createInstance } from "../../src/full";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const denied: ConsentGate = { status: () => "denied", subscribe: () => () => {} };
const hero = {
  key: "hero",
  enabled: true,
  default_variant: "control",
  variants: [{ key: "b", weight: 1 }],
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ flags: [hero] })));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("bootstrap (DX-25)", () => {
  it("flagSync answers from the server's variants in the first tick, then from the document", async () => {
    const i = createInstance({
      propertyKey: "pk",
      consent: granted,
      remoteConfig: false,
      bootstrap: { flags: { flags: [hero], variants: { hero: "b" } } },
    });
    expect(i.flagSync("hero")).toBe("b"); // same tick: the chunk has not loaded yet
    await vi.waitFor(() => expect(i.flagsReady()).toBe(true));
    expect(i.flagSync("hero")).toBe("b");
    expect(await i.flag("hero")).toBe("b");
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes("/v1/flags"))).toHaveLength(0);
    i.destroy();
  });

  it("a plain variants map is served as it is", () => {
    const i = createInstance({
      propertyKey: "pk",
      consent: granted,
      remoteConfig: false,
      bootstrap: { flags: { hero: "b" } },
    });
    expect(i.flagSync("hero")).toBe("b");
    expect(i.flagSync("other", { fallback: "off" })).toBe("off");
    i.destroy();
  });

  it("without personalization the fallback wins over the bootstrap", async () => {
    const i = createInstance({
      propertyKey: "pk",
      consent: denied,
      remoteConfig: false,
      bootstrap: { flags: { flags: [hero], variants: { hero: "b" } }, features: { intent: 2 } },
    });
    expect(i.flagSync("hero", { fallback: "off" })).toBe("off");
    await vi.waitFor(() => expect(i.flagsReady()).toBe(true));
    expect(i.flagSync("hero", { fallback: "off" })).toBe("off");
    expect(i.flagValueSync("hero", "off")).toBe("off");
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

  it("flagSync without a bootstrap returns the fallback and starts the load", async () => {
    const i = createInstance({ propertyKey: "pk", consent: granted, remoteConfig: false });
    expect(i.flagSync("hero", { fallback: "off" })).toBe("off");
    expect(i.flagsReady()).toBe(false);
    await vi.waitFor(() => expect(i.flagsReady()).toBe(true));
    expect(i.flagSync("hero")).toBe("b");
    i.destroy();
  });
});
