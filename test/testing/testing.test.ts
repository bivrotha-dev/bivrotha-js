import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestInstance, memoryEdge } from "../../src/testing/index";

afterEach(() => vi.unstubAllGlobals());

describe("createTestInstance (DX-35)", () => {
  it("expectTracked passes for a tracked event with matching attributes, with no network", async () => {
    const real = vi.fn();
    vi.stubGlobal("fetch", real);
    const t = createTestInstance();
    t.instance.track("signup", { plan: "pro", seats: 3 });
    const hit = await t.expectTracked("signup", { plan: "pro" });
    expect(hit.attributes).toMatchObject({ plan: "pro", seats: 3 });
    await t.expectNotTracked("refund");
    expect(real).not.toHaveBeenCalled();
    t.instance.destroy();
  });

  it("fails with the Node kit's message format", async () => {
    const t = createTestInstance();
    t.instance.track("a");
    t.instance.track("b", { x: 1 });
    await expect(t.expectTracked("signup", { plan: "pro" })).rejects.toThrow(
      'expected "signup" with {"plan":"pro"} to be tracked; sent: a, b',
    );
    await expect(t.expectTracked("c")).rejects.toThrow('expected "c" to be tracked; sent: a, b');
    await expect(t.expectNotTracked("a")).rejects.toThrow('expected "a" not to be tracked');
    await expect(t.expectTracked("b", { x: 2 })).rejects.toThrow(/to be tracked/);
    t.instance.destroy();
  });

  it("says nothing was sent when nothing was", async () => {
    const t = createTestInstance();
    await expect(t.expectTracked("a")).rejects.toThrow("sent: none");
    t.instance.destroy();
  });

  it("keeps batch defaults merged back and answers the real 202 receipt shape", async () => {
    const t = createTestInstance();
    t.instance.track("a");
    t.instance.track("b");
    const r = await t.instance.flush({ wait: "delivered" });
    expect(r).toMatchObject({ accepted: 2, sent: 2, pending: 0 });
    expect(t.edge.events.map((e) => e.eventName)).toEqual(["a", "b"]);
    expect(t.edge.events[0]?.subject.propertyIdScoped).toBeTruthy();
    expect(t.edge.events[0]?.purposes).toEqual(t.edge.events[1]?.purposes);
    expect(t.edge.requests[0]?.path).toContain("/v1/batch");
    t.instance.destroy();
  });

  it("test: true makes the edge answer status test", async () => {
    const t = createTestInstance({ test: true });
    t.instance.track("a");
    const r = await t.instance.flush({ wait: "delivered" });
    expect(r.receipts.map((x) => x.status)).toEqual(["test"]);
    t.instance.destroy();
  });

  it("serves flags and profile features, and failNext fails the next request", async () => {
    const t = createTestInstance();
    t.edge.flags = [
      {
        key: "hero",
        enabled: true,
        default_variant: "control",
        variants: [{ key: "b", weight: 1 }],
        rollout_pct: 100,
      },
    ] as never;
    expect(await t.instance.flag("hero")).toBe("b");
    await t.instance.flush({ wait: "delivered" }); // the exposure event
    t.edge.reset();
    t.edge.failNext(400);
    t.instance.track("a");
    const r = await t.instance.flush({ wait: "delivered" });
    expect(r.receipts.map((x) => x.status)).toEqual(["rejected"]);
    t.instance.destroy();
  });

  it("two test instances can live at once", () => {
    const a = createTestInstance();
    const b = createTestInstance();
    a.instance.destroy();
    b.instance.destroy();
  });
});

describe("memoryEdge", () => {
  it("echoes the caller's request id and records requests with lower-case headers", async () => {
    const e = memoryEdge();
    const res = await e.fetch("https://edge.test/v1/batch?k=x&rid=abc12345", {
      method: "POST",
      headers: { "X-Test": "1" },
      body: JSON.stringify({ events: [] }),
    });
    expect(res.status).toBe(202);
    expect(res.headers.get("x-request-id")).toBe("abc12345");
    expect(e.requests[0]).toMatchObject({ method: "POST", headers: { "x-test": "1" } });
  });
});
