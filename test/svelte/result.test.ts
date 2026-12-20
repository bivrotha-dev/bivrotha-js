import { describe, expect, it, vi } from "vitest";
import type { Instance } from "../../src/full";
import {
  flagResultStore,
  flagValueStore,
  messagesStore,
  preferencesStore,
  type Result,
  resultStore,
} from "../../src/svelte/index";

const bus = () => {
  const subs = new Map<string, Set<(v: unknown) => void>>();
  const on = (e: string, fn: (v: unknown) => void) => {
    if (!subs.has(e)) subs.set(e, new Set());
    subs.get(e)?.add(fn);
    return () => {
      subs.get(e)?.delete(fn);
    };
  };
  return {
    on: on as unknown as Instance["on"],
    emit: (e: string, v?: unknown) => {
      for (const f of subs.get(e) ?? []) f(v);
    },
    count: (e: string) => subs.get(e)?.size ?? 0,
  };
};
const asInstance = (x: unknown) => x as Instance;

describe("resultStore", () => {
  it("goes idle, loading, ready and reads again on refresh", async () => {
    const b = bus();
    let n = 0;
    const load = vi.fn(async () => ++n);
    const s = resultStore(b, load, 0);
    expect(s.get()).toEqual({ data: 0, status: "idle" });
    const seen: Result<number>[] = [];
    const off = s.subscribe((r) => seen.push(r));
    expect(seen[0]?.status).toBe("loading");
    await vi.waitFor(() => expect(s.get().status).toBe("ready"));
    expect(s.get().data).toBe(1);
    await s.refresh();
    expect(s.get()).toEqual({ data: 2, status: "ready" });
    off();
  });

  it("an error keeps the last data and never rejects refresh", async () => {
    const b = bus();
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce("a").mockRejectedValue("bad");
    const s = resultStore(b, load, "init");
    const off = s.subscribe(() => {});
    await vi.waitFor(() => expect(s.get().status).toBe("ready"));
    await s.refresh();
    expect(s.get()).toEqual({ data: "a", status: "error", error: "bad" });
    off();
  });

  it("a synchronous throw in load is an error result", async () => {
    const s = resultStore(
      bus(),
      () => {
        throw new Error("sync");
      },
      1,
    );
    await s.refresh();
    expect(s.get().status).toBe("error");
  });

  it("drops a read that a newer one overtook", async () => {
    const b = bus();
    const resolvers: ((v: string) => void)[] = [];
    const s = resultStore(b, () => new Promise<string>((r) => resolvers.push(r)), "x");
    const first = s.refresh();
    const second = s.refresh();
    resolvers[1]?.("new");
    await second;
    resolvers[0]?.("old");
    await first;
    expect(s.get()).toEqual({ data: "new", status: "ready" });
  });

  it("re-reads on a consent change and on its live event, and stops listening after the last unsubscribe", async () => {
    const b = bus();
    const load = vi.fn(async () => 1);
    const s = resultStore(b, load, 0, "flags");
    const off = s.subscribe(() => {});
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    b.emit("consent");
    b.emit("flags");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    off();
    expect(b.count("consent") + b.count("flags")).toBe(0);
  });

  it("pending() starts the first read once and returns its promise", async () => {
    const load = vi.fn(async () => 1);
    const s = resultStore(bus(), load, 0);
    const p = s.pending();
    expect(p).toBeInstanceOf(Promise);
    expect(s.pending()).toBe(p);
    await p;
    expect(load).toHaveBeenCalledTimes(1);
    expect(s.pending()).toBeUndefined();
  });
});

describe("result stores over an instance", () => {
  it("flagValueStore reads a typed JSON value; no consent means the fallback, ready, no request", async () => {
    const b = bus();
    const flagValue = vi.fn(async () => ({ steps: 5 }));
    const on = asInstance({ ...b, consent: () => ({ personalization: "granted" }), flagValue });
    const s = flagValueStore(on, "cfg", { steps: 3 });
    const off = s.subscribe(() => {});
    await vi.waitFor(() => expect(s.get().status).toBe("ready"));
    expect(s.get().data).toEqual({ steps: 5 });
    off();

    const flag = vi.fn(async () => "b");
    const denied = asInstance({
      ...b,
      consent: () => ({ personalization: "denied" }),
      flag,
      flagValue,
    });
    const d = flagResultStore(denied, "hero", "control");
    await d.refresh();
    expect(d.get()).toEqual({ data: "control", status: "ready" });
    const v = flagValueStore(denied, "cfg", 1);
    await v.refresh();
    expect(v.get()).toEqual({ data: 1, status: "ready" });
    expect(flag).not.toHaveBeenCalled();
    expect(flagValue).toHaveBeenCalledTimes(1);
  });

  it("messagesStore.markRead writes then refreshes", async () => {
    let unread = [{ id: "a" }, { id: "b" }];
    const list = vi.fn(async () => unread);
    const markRead = vi.fn(async (ids: string[]) => {
      unread = unread.filter((m) => !ids.includes(m.id));
      return ids.length;
    });
    const s = messagesStore(asInstance({ ...bus(), messages: { list, markRead } }), { limit: 5 });
    await s.refresh();
    expect(list).toHaveBeenCalledWith({ limit: 5 });
    await s.markRead(["a"]);
    expect(s.get().data).toEqual([{ id: "b" }]);
  });

  it("preferencesStore writes then refreshes", async () => {
    let stored: Record<string, unknown> | null = null;
    const preferences = {
      get: vi.fn(async () => stored),
      set: vi.fn(async (v: Record<string, unknown>) => {
        stored = v;
        return null;
      }),
      clear: vi.fn(async () => {
        stored = null;
      }),
      notInterested: vi.fn(async () => null),
      hideBrand: vi.fn(async () => null),
    };
    const s = preferencesStore(asInstance({ ...bus(), preferences }));
    await s.refresh();
    expect(s.get().data).toBeNull();
    await s.set({ size: "M" });
    expect(s.get().data).toEqual({ size: "M" });
    await s.clear();
    expect(s.get().data).toBeNull();
    await s.hideBrand("acme");
    expect(preferences.hideBrand).toHaveBeenCalledWith("acme");
    expect(preferences.get).toHaveBeenCalledTimes(4);
  });
});
