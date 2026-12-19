import { describe, expect, it } from "vitest";
import { toWireBatch } from "../../src/core/batch";

const ev = (name: string, over: Record<string, unknown> = {}) => ({
  eventId: `id-${name}`,
  eventName: name,
  occurredAt: "2026-12-19T10:00:00Z",
  subject: { propertyIdScoped: "a1" },
  purposes: ["PURPOSE_ANALYTICS"],
  context: { pageUrl: `https://x/${name}`, locale: "en-GB", timezone: "UTC" },
  attributes: { n: name },
  provenance: { sdk: "bivrotha-js", sdkVersion: "0.4.0" },
  ...over,
});

describe("toWireBatch (EV-20)", () => {
  it("hoists what every event shares and keeps what differs", () => {
    const b = toWireBatch([ev("a"), ev("b")], "2026-12-19T10:00:05Z");
    expect(b.defaults).toEqual({
      sentAt: "2026-12-19T10:00:05Z",
      purposes: ["PURPOSE_ANALYTICS"],
      subject: { propertyIdScoped: "a1" },
      context: { locale: "en-GB", timezone: "UTC" },
      provenance: { sdk: "bivrotha-js", sdkVersion: "0.4.0" },
    });
    expect(b.events).toEqual([
      {
        eventId: "id-a",
        eventName: "a",
        occurredAt: "2026-12-19T10:00:00Z",
        context: { pageUrl: "https://x/a" },
        attributes: { n: "a" },
      },
      {
        eventId: "id-b",
        eventName: "b",
        occurredAt: "2026-12-19T10:00:00Z",
        context: { pageUrl: "https://x/b" },
        attributes: { n: "b" },
      },
    ]);
  });

  it("merges the shared sub-keys of subject, so an identify mid-batch keeps its accountId", () => {
    const b = toWireBatch(
      [ev("a"), ev("b", { subject: { propertyIdScoped: "a1", accountId: "u1" } })],
      "t",
    );
    expect(b.defaults.subject).toEqual({ propertyIdScoped: "a1" });
    expect((b.events[1] as { subject: unknown }).subject).toEqual({ accountId: "u1" });
    expect("subject" in (b.events[0] as object)).toBe(false);
  });

  it("does not hoist a whole value that differs, and leaves a single event alone", () => {
    const b = toWireBatch([ev("a"), ev("b", { purposes: ["PURPOSE_ADVERTISING"] })], "t");
    expect("purposes" in b.defaults).toBe(false);
    expect((b.events[1] as { purposes: string[] }).purposes).toEqual(["PURPOSE_ADVERTISING"]);
    const one = toWireBatch([ev("a")], "t");
    expect(one.defaults).toEqual({ sentAt: "t" });
    expect(one.events[0]).toEqual(ev("a"));
  });

  it("applying defaults back gives the long form (the edge's rule)", () => {
    const events = [ev("a"), ev("b", { subject: { propertyIdScoped: "a1", accountId: "u1" } })];
    const b = toWireBatch(events, "t");
    const back = b.events.map((e) => {
      const out: Record<string, unknown> = { ...e };
      for (const [k, v] of Object.entries(b.defaults)) {
        if (k === "sentAt") continue;
        const merges = !Array.isArray(v) && typeof v === "object";
        if (!(k in out)) out[k] = v;
        else if (merges) out[k] = { ...v, ...(out[k] as object) };
      }
      return out;
    });
    expect(back).toEqual(events);
  });
});
