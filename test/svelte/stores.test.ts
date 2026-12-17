import { describe, expect, it, vi } from "vitest";
import type { Instance } from "../../src/full";
import { consentStore, flagStore, readable } from "../../src/svelte/index";

describe("readable", () => {
  it("starts on the first subscriber and stops after the last", () => {
    const stop = vi.fn();
    const start = vi.fn((set: (v: number) => void) => {
      set(1);
      return stop;
    });
    const r = readable(0, start);
    const a = vi.fn();
    const b = vi.fn();
    const offA = r.subscribe(a);
    const offB = r.subscribe(b);
    expect(start).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenLastCalledWith(1);
    expect(b).toHaveBeenLastCalledWith(1);
    offA();
    expect(stop).not.toHaveBeenCalled();
    offB();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("instance stores", () => {
  const fake = () => {
    const subs = new Map<string, Set<(v: unknown) => void>>();
    return {
      flag: vi.fn(async () => "b"),
      consent: () => ({ analytics: "granted", personalization: "unknown" }),
      on: (e: string, fn: (v: unknown) => void) => {
        if (!subs.has(e)) subs.set(e, new Set());
        subs.get(e)?.add(fn);
        return () => subs.get(e)?.delete(fn);
      },
      emit: (e: string, v: unknown) => {
        for (const f of subs.get(e) ?? []) f(v);
      },
    };
  };

  it("flag store reads then follows flag changes", async () => {
    const i = fake();
    const seen: string[] = [];
    const off = flagStore(i as unknown as Instance, "checkout").subscribe((v) => seen.push(v));
    await vi.waitFor(() => expect(seen).toContain("b"));
    i.emit("flags", { checkout: "c" });
    expect(seen.at(-1)).toBe("c");
    off();
  });

  it("consent store starts from the current state", () => {
    const seen: unknown[] = [];
    consentStore(fake() as unknown as Instance).subscribe((v) => seen.push(v));
    expect(seen[0]).toEqual({ analytics: "granted", personalization: "unknown" });
  });
});
