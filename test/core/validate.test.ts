import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { init as coreInit, track as coreTrack } from "../../src/core/index";
import type { ConsentGate, EventSchema, Logger } from "../../src/core/types";
import { validateValue } from "../../src/core/validate";
import { createInstance } from "../../src/full";

const granted: ConsentGate = { status: () => "granted", subscribe: () => () => {} };

// the shape `bivrotha generate --validators` writes
const schemas = {
  signup: {
    type: "object",
    properties: {
      plan: { type: "string", enum: ["free", "pro"] },
      seats: { type: "integer" },
      tags: { type: "array", items: { type: "string" } },
    },
    required: ["plan"],
    additionalProperties: false,
  },
} as const;

let fetchMock: ReturnType<typeof vi.fn>;
let warns: unknown[][];
const logger = (): Logger => ({
  error: () => {},
  warn: (...a) => void warns.push(a),
  info: () => {},
  debug: () => {},
});
beforeEach(() => {
  localStorage.clear();
  warns = [];
  fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const sentNames = () =>
  fetchMock.mock.calls.flatMap((c) => {
    const body = JSON.parse(String((c[1] as { body?: string } | undefined)?.body ?? "{}"));
    return ((body.events ?? []) as { eventName: string }[]).map((e) => e.eventName);
  });

describe("validateValue", () => {
  const s: EventSchema = schemas.signup;
  it("names each wrong field with its path", () => {
    expect(validateValue(s, { plan: "pro", seats: 2, tags: ["a"] })).toEqual([]);
    expect(validateValue(s, { plan: "gold" })).toEqual(["$.plan: must be one of free, pro"]);
    expect(validateValue(s, { seats: 1.5, tags: ["a", 2], extra: true })).toEqual([
      "$.plan: required",
      "$.seats: expected integer",
      "$.tags[1]: expected string",
      "$.extra: not in schema",
    ]);
    expect(validateValue(s, "x")).toEqual(["$: expected object"]);
  });
});

describe('validate: "warn" (DX-61)', () => {
  it("logs one warning for a wrong-typed attribute and still sends the event", async () => {
    const i = createInstance({
      propertyKey: "bvp_pk",
      name: "validate",
      consent: granted,
      remoteConfig: false,
      validate: "warn",
      schemas,
      logger: logger(),
    });
    i.track("signup", { plan: "pro", seats: "three" });
    i.track("signup", { plan: "pro" }); // matches: no warning
    i.track("not_in_schemas", { anything: 1 }); // no schema: not checked
    await vi.waitFor(() => expect(warns).toHaveLength(1));
    expect(warns[0]?.join(" ")).toBe(
      '[bivrotha] "signup" does not match its schema: $.seats: expected integer',
    );
    await i.flush();
    expect(sentNames()).toEqual(["signup", "signup", "not_in_schemas"]);
    i.destroy();
  });

  it("is off by default, and with validate: false", async () => {
    for (const validate of [undefined, false] as const) {
      const i = createInstance({
        propertyKey: "bvp_pk",
        name: `off-${validate}`,
        consent: granted,
        remoteConfig: false,
        ...(validate === undefined ? {} : { validate }),
        schemas,
        logger: logger(),
      });
      i.track("signup", { seats: "three" });
      await i.flush();
      i.destroy();
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(warns).toEqual([]);
    expect(sentNames()).toEqual(["signup", "signup"]);
  });

  it("the core entry checks too", async () => {
    coreInit({
      propertyKey: "bvp_pk",
      name: "core-validate",
      consent: granted,
      remoteConfig: false,
      validate: "warn",
      schemas,
      logger: logger(),
    });
    coreTrack("signup", {});
    await vi.waitFor(() => expect(warns).toHaveLength(1));
    expect(String(warns[0]?.[1])).toContain("$.plan: required");
  });
});
