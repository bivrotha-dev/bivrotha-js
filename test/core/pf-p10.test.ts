import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../src/core/client";
import { expandBatch } from "./wire";

const granted = { status: () => "granted" as const, subscribe: () => () => {} };
const base = { propertyKey: "bvp_test", remoteConfig: false, consent: granted } as const;

let sent: { context: Record<string, unknown> }[];
beforeEach(() => {
  localStorage.clear();
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_u: unknown, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body ?? "{}"));
      sent.push(...(b.events ? expandBatch(b) : [b]));
      return new Response(null, { status: 202 });
    }),
  );
  Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => true), configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("event context role, forSelf, recipient and wearer (PF-18, PF-19, PF-20)", () => {
  it("carries the init role, setRole, and the per-call fields", async () => {
    const c = createClient({ ...base, role: "buyer" });
    c.track("a");
    c.setRole("seller");
    c.track("b", {}, { forSelf: false, recipient: "children", wearer: "mia" });
    c.track("c", {}, { role: "staff", forSelf: true });
    c.setRole();
    c.track("d");
    await c.flush();
    const [a, b, cc, d] = sent;
    expect(a?.context).toMatchObject({ role: "buyer" });
    expect(a?.context.forSelf).toBeUndefined();
    expect(b?.context).toMatchObject({
      role: "seller",
      forSelf: false,
      recipient: "children",
      wearer: "mia",
    });
    expect(cc?.context).toMatchObject({ role: "staff", forSelf: true });
    expect(d?.context.role).toBeUndefined();
    c.destroy();
  });
});
