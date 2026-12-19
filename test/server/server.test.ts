import { describe, expect, it, vi } from "vitest";
import * as full from "../../src/full";
import * as server from "../../src/server";

describe("server (no-op) build", () => {
  it("exports every runtime name the browser build exports", () => {
    const missing = Object.keys(full).filter((k) => !(k in server));
    expect(missing).toEqual([]);
  });

  it("is inert: no network, empty values, fallbacks", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const i = server.init({ propertyKey: "pk", consent: "granted" as never });
    i.track("x");
    server.track("y");
    expect(await server.flag("checkout", { fallback: "a" })).toBe("a");
    expect(await server.flag("checkout")).toBe("control");
    expect(await server.flagValue("limit", 3)).toBe(3);
    expect(await server.features(["*"])).toEqual({});
    const none = await server.recommend({ candidateIds: ["x"] });
    expect(none).toEqual([]);
    expect(none.items).toEqual([]);
    expect(await server.messages.list()).toEqual([]);
    expect(server.config()).toEqual({});
    expect(server.instance()).toBe(i);
    await server.flush();
    server.createInstance({ propertyKey: "pk" }).destroy();
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
