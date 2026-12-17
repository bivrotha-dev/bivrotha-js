import { describe, expect, it } from "vitest";
import { globMatch, redact, rejectReason, unit, versionKilled } from "../../src/core/rules";

describe("rules", () => {
  it("globs", () => {
    expect(globMatch("interest.*", "interest.travel")).toBe(true);
    expect(globMatch("a.b", "aXb")).toBe(false);
  });

  it("kills by exact version or prefix", () => {
    expect(versionKilled("0.1.3", ["0.1"])).toBe(true);
    expect(versionKilled("0.10.0", ["0.1"])).toBe(false);
    expect(versionKilled("0.2.0", ["0.2.0"])).toBe(true);
    expect(versionKilled("0.2.0", undefined)).toBe(false);
  });

  it("checks property, version, event, allow, deny in order", () => {
    expect(rejectReason({ enabled: false }, "x", "0.2.0", "v")).toBe("property_disabled");
    expect(rejectReason({ disabledSdkVersions: ["0.2"] }, "x", "0.2.0", "v")).toBe(
      "sdk_version_disabled",
    );
    expect(rejectReason({ disabledEvents: ["x*"] }, "xy", "0.2.0", "v")).toBe("event_disabled");
    expect(rejectReason({ allowEvents: ["a"] }, "b", "0.2.0", "v")).toBe("not_allowed");
    expect(rejectReason({ denyEvents: ["b"] }, "b", "0.2.0", "v")).toBe("denied");
    expect(rejectReason({}, "b", "0.2.0", "v")).toBeNull();
  });

  it("samples stickily and never samples consent events", () => {
    const visitors = Array.from({ length: 2000 }, (_, i) => `v${i}`);
    const cfg = { sampling: { default: 0.25 } };
    const kept = visitors.filter((v) => !rejectReason(cfg, "e", "1", v));
    expect(kept.length / visitors.length).toBeGreaterThan(0.2);
    expect(kept.length / visitors.length).toBeLessThan(0.3);
    for (const v of visitors.slice(0, 50))
      expect(rejectReason({}, "a", "1", v, 0.5)).toBe(rejectReason({}, "b", "1", v, 0.5));
    expect(rejectReason({ sampling: { default: 0 } }, "consent.revoke", "1", "v")).toBeNull();
    expect(rejectReason({ sampling: { events: { e: 0 } } }, "e", "1", "v")).toBe("sampled");
    expect(unit("a")).toBeGreaterThanOrEqual(0);
    expect(unit("a")).toBeLessThan(1);
  });

  it("redacts dotted paths with one-level wildcards and leaves the input alone", () => {
    const input = { email: "x", a: { b: 1, c: { d: 2 } }, keep: true };
    const out = redact(input, ["email", "a.*.d", "missing.path"]);
    expect(out).toEqual({ a: { b: 1, c: {} }, keep: true });
    expect(input.email).toBe("x");
  });
});
