import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate } from "../src/core/types";

// The core script-tag build swaps ./lazy for ./lazy.global (scripts/build.mjs); do the same here.
vi.mock("../src/lazy", () => import("../src/lazy.global"));

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };
const SRI = { flags: "sha384-flags-hash", features: "sha384-features-hash" };

type Fn = (...a: unknown[]) => unknown;
type Bv = Fn & {
  track: Fn;
  flag: Fn;
  load: Fn;
  cookieMunchGate: Fn;
  instance: Fn;
  loaded: boolean;
};
const bv = () => (window as unknown as { bv: Bv }).bv;

let appended: HTMLScriptElement[];
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules(); // each test gets a fresh core file and a fresh add-on cache
  localStorage.clear();
  appended = [];
  vi.stubGlobal("__BV_SRI__", SRI);
  fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  // Capture the add-on <script> instead of letting the DOM fetch it.
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(n: T): T => {
    appended.push(n as unknown as HTMLScriptElement);
    return n;
  });
});
afterEach(() => {
  try {
    (bv().instance?.() as { destroy(): void })?.destroy();
  } catch {
    // no instance was started
  }
  Reflect.deleteProperty(globalThis, Symbol.for("bivrotha.addons"));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("bivrotha.core.global.js (src/global-core.ts)", () => {
  it("collects with no add-on; a flag call loads the flags add-on with its SRI", async () => {
    await import("../src/global-core");
    const b = bv();
    expect(b.loaded).toBe(true);
    b("init", { propertyKey: "pk", consent: granted, remoteConfig: false });
    b.track("x");
    await b("flush");
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/v1/batch"))).toBe(true);
    expect(appended).toHaveLength(0);

    void b.flag("k");
    void b.flag("other"); // a second call must not inject a second script
    expect(appended).toHaveLength(1);
    expect(appended[0]?.src).toMatch(/\/bivrotha\.flags\.global\.js$/);
    expect(appended[0]?.integrity).toBe(SRI.flags);
    expect(appended[0]?.crossOrigin).toBe("anonymous");
  });

  it("does not know the integrations adapters until bv.load('integrations')", async () => {
    await import("../src/global-core");
    const b = bv();
    expect(b.cookieMunchGate).toBeUndefined();
    expect(typeof b.load).toBe("function");
    void b.load("integrations");
    expect(appended).toHaveLength(1);
    expect(appended[0]?.src).toMatch(/\/bivrotha\.integrations\.global\.js$/);
  });

  it("merges the adapters and their consent aliases once the add-on has registered", async () => {
    await import("../src/global-core");
    const b = bv();
    const done = b.load("integrations") as Promise<void>;
    await import("../src/addons/integrations"); // what the add-on script does when it runs
    appended[0]?.onload?.(new Event("load"));
    await done;
    expect(typeof b.cookieMunchGate).toBe("function");
  });
});
