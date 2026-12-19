import { beforeEach, describe, expect, it } from "vitest";
import { Queue } from "../../src/core/queue";
import type { WireEvent } from "../../src/core/types";

const ev = (id: string, purposes: string[]) => ({ eventId: id, purposes }) as unknown as WireEvent;

describe("Queue.purge", () => {
  beforeEach(() => localStorage.clear());

  it("drops everything and the persisted copy without an argument", () => {
    const q = new Queue(10);
    q.persist = true;
    q.push(ev("a", ["PURPOSE_ANALYTICS"]));
    q.purge();
    expect(q.items).toEqual([]);
    expect(localStorage.getItem("bvr_q")).toBeNull();
  });

  it("drops only the events whose purposes are all denied (CS-35)", () => {
    const q = new Queue(10);
    q.persist = true;
    q.push(ev("both", ["PURPOSE_ANALYTICS", "PURPOSE_ADVERTISING"]));
    q.push(ev("ads", ["PURPOSE_ADVERTISING"]));
    q.push(ev("stats", ["PURPOSE_ANALYTICS"]));
    q.purge(new Set(["PURPOSE_ADVERTISING"]));
    expect(q.items.map((e) => e.eventId)).toEqual(["both", "stats"]);
    expect(JSON.parse(localStorage.getItem("bvr_q") ?? "[]")).toHaveLength(2);
    q.purge(new Set(["PURPOSE_ADVERTISING", "PURPOSE_ANALYTICS"]));
    expect(q.items).toEqual([]);
  });
});
