import { afterEach, describe, expect, it, vi } from "vitest";
import { staticGate } from "../../src/consent/gate";
import { startSuite } from "../../src/integrations/suite";

afterEach(() => vi.restoreAllMocks());

/** Scripts "load" as soon as they are appended; their order is recorded. */
function scripts(order: string[]) {
  vi.spyOn(document.head, "appendChild").mockImplementation((n) => {
    const el = n as HTMLScriptElement;
    order.push(el.src);
    queueMicrotask(() => el.onload?.(new Event("load")));
    return n;
  });
}

describe("startSuite", () => {
  it("starts the banner, Bivrotha, then a tool once its purpose is granted, with one id", async () => {
    const order: string[] = [];
    scripts(order);
    const gate = staticGate();
    const start = vi.fn();
    const stop = vi.fn();
    await startSuite({
      client: { init: () => order.push("init"), getAnonymousId: () => "anon-1" },
      init: { propertyKey: "bvp_fake" },
      cmp: { src: "https://cmp.example/c.js", global: "Cmp" },
      gate,
      tools: [{ purpose: "analytics", script: { src: "https://a.example/a.js" }, start, stop }],
    });
    expect(order).toEqual(["https://cmp.example/c.js", "init"]);
    expect(start).not.toHaveBeenCalled();
    gate.set({ analytics: "granted" });
    await vi.waitFor(() => expect(start).toHaveBeenCalledWith({ anonymousId: "anon-1" }));
    expect(order.at(-1)).toBe("https://a.example/a.js");
    gate.set({ analytics: "denied" });
    expect(stop).toHaveBeenCalledOnce();
  });
});
