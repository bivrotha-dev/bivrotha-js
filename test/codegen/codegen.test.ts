import { describe, expect, it } from "vitest";
import {
  DEFAULT_API,
  eventMapSource,
  fromRegistry,
  type JsonSchema,
  type RegistryRow,
  registryRows,
  tsType,
} from "../../src/codegen/index";

const obj = (k: string): JsonSchema => ({
  type: "object",
  properties: { [k]: { type: "string" } },
});

describe("codegen", () => {
  it("maps schema types, required fields and enums", () => {
    expect(
      tsType({
        type: "object",
        properties: {
          plan: { type: "string", enum: ["free", "pro"] },
          seats: { type: "integer" },
          "odd-key": { type: "array", items: { type: "boolean" } },
        },
        required: ["plan"],
      }),
    ).toBe(`{\n  plan: "free" | "pro";\n  seats?: number;\n  "odd-key"?: Array<boolean>;\n}`);
    expect(tsType({ type: "object" })).toBe("Record<string, unknown>");
  });

  it("emits one type alias, latest version wins, sorted by name", () => {
    const src = eventMapSource(
      fromRegistry([
        { eventName: "signup", version: 2, jsonSchema: obj("b") },
        { eventName: "signup", version: 1, jsonSchema: obj("a") },
        { title: "about_viewed", type: "object", description: "Viewed */ about" },
      ]),
    );
    expect(src).toContain("export type Events = {");
    expect(src.indexOf("about_viewed")).toBeLessThan(src.indexOf("signup"));
    expect(src).toContain("b?: string;");
    expect(src).not.toContain("a?: string;");
    expect(src).toContain("/** Viewed * / about */");
  });
});

const ob = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties });

/** The same plan and expected file as sdk/cli/src/cli.test.ts: both generators must write it. */
const ROWS: RegistryRow[] = [
  { eventName: "signup", version: 1, jsonSchema: ob({ a: { type: "string" } }) },
  {
    eventName: "signup",
    version: 2,
    jsonSchema: {
      ...ob({ plan: { type: "string", enum: ["free", "pro"] }, seats: { type: "integer" } }),
      required: ["plan"],
    },
  },
  {
    eventName: "checkout_done",
    version: 1,
    jsonSchema: {
      ...ob({
        order_id: { type: "string" },
        total: { type: "number" },
        items: {
          type: "array",
          items: { ...ob({ id: { type: "string" }, qty: { type: "integer" } }), required: ["id"] },
        },
        meta: { ...ob({ src: { type: "string" } }), additionalProperties: true },
      }),
      description: "Order paid",
      required: ["order_id"],
    },
  },
];
const AUGMENT = `// Generated from the Bivrotha tracking plan. Do not edit; re-run \`bivrotha generate\`.

export type Events = {
  /** Order paid */
  checkout_done: {
    order_id: string;
    total?: number;
    items?: Array<{
      id: string;
      qty?: number;
    }>;
    meta?: {
      src?: string;
      [key: string]: unknown;
    };
  };
  signup: {
    plan: "free" | "pro";
    seats?: number;
  };
};

declare module "@bivrotha/sdk" {
  interface Register {
    events: Events;
  }
}

declare module "@bivrotha/node" {
  interface Register {
    events: Events;
  }
}
`;

describe("codegen --register (DX-24)", () => {
  it("appends one declare module block per package, the same file the CLI writes", () => {
    const schemas = fromRegistry(ROWS);
    const register = ["@bivrotha/sdk", "@bivrotha/node"];
    expect(eventMapSource(schemas, "Events", { register })).toBe(AUGMENT);
    expect(eventMapSource(schemas)).not.toContain("declare module");
    expect(eventMapSource(schemas)).toContain("re-run `bivrotha generate`");
  });
});

describe("registryRows (DX-12, DX-Q14)", () => {
  const page = (rows: unknown, headers: Record<string, string> = {}, status = 200) =>
    new Response(JSON.stringify(rows), { status, headers });

  it("defaults to the app host and follows X-Next-Cursor until the last page", async () => {
    expect(DEFAULT_API).toBe("https://app.bivrotha.com");
    const calls: { url: string; auth: string | undefined }[] = [];
    const f = (async (url: string, init?: { headers?: Record<string, string> }) => {
      calls.push({ url, auth: init?.headers?.authorization });
      return url.includes("cursor=")
        ? page([ROWS[1], ROWS[2]])
        : page([ROWS[0]], { "X-Next-Cursor": "c 2" });
    }) as unknown as typeof fetch;
    const rows = await registryRows({ token: "bvpat_x", org: "o 1", fetch: f });
    expect(rows).toEqual(ROWS);
    expect(calls).toEqual([
      {
        url: "https://app.bivrotha.com/api/v1/schemas?orgId=o%201&limit=1000",
        auth: "Bearer bvpat_x",
      },
      {
        url: "https://app.bivrotha.com/api/v1/schemas?orgId=o%201&limit=1000&cursor=c%202",
        auth: "Bearer bvpat_x",
      },
    ]);
  });

  it("base overrides the host; a failure names URL, status, error and request", async () => {
    const f = (async () =>
      page({ error: "unauthorized", requestId: "req_1" }, {}, 401)) as unknown as typeof fetch;
    await expect(
      registryRows({ token: "t", org: "o", base: "https://api.example.test/", fetch: f }),
    ).rejects.toThrow(
      "schemas: HTTP 401 from https://api.example.test/api/v1/schemas?orgId=o&limit=1000: unauthorized (request req_1)",
    );
  });

  it("reads a {schemas} body and stops on a repeated cursor", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      return page({ schemas: [ROWS[0]] }, { "x-next-cursor": "same" });
    }) as unknown as typeof fetch;
    expect(await registryRows({ token: "t", org: "o", fetch: f })).toHaveLength(2);
    expect(n).toBe(2);
  });
});
