import { describe, expect, it } from "vitest";
import { type EventsCliDeps, eventsCli } from "../../src/codegen/index";

const ROWS = [
  { eventName: "signup", version: 1, jsonSchema: { type: "object", properties: {} } },
  { eventName: "signup", version: 2, jsonSchema: { type: "object", properties: {} } },
  { eventName: "checkout_done", version: 1, jsonSchema: { type: "object", properties: {} } },
];

const BUNDLE = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: {
    signup: { type: "object", properties: {}, "x-bv-source": "org" },
    checkout_done: { type: "object", properties: {}, "x-bv-source": "vocabulary" },
  },
  "x-bv-traits": {
    type: "object",
    properties: { plan: { enum: ["free", "pro", "team"] } },
  },
};

/** Deps that record what the command did; `cli` is what `bivrotha auth token --json` answers. */
function harness(o: { env?: Record<string, string>; cli?: "path" | "npx"; login?: object } = {}) {
  const spawned: { cmd: string; args: string[]; inherit: boolean }[] = [];
  const urls: string[] = [];
  const files: Record<string, string> = {};
  const out: string[] = [];
  const err: string[] = [];
  const login = o.login ?? {
    apiUrl: "https://self.example.test",
    org: "o-cli",
    token: "bvpat_cli",
  };
  const deps: EventsCliDeps = {
    env: o.env ?? {},
    spawn(cmd, args, inherit) {
      spawned.push({ cmd, args, inherit });
      const launcher = o.cli === "path" ? "bivrotha" : o.cli;
      if (cmd !== launcher) return { status: null, stdout: "" };
      return { status: 0, stdout: args.includes("auth") ? JSON.stringify(login) : "" };
    },
    read: (p) => files[p] ?? "",
    write: (p, data) => {
      files[p] = data;
    },
    out: (s) => void out.push(s),
    err: (s) => void err.push(s),
    fetch: (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(BUNDLE));
    }) as unknown as typeof fetch,
  };
  return { deps, spawned, urls, files, out, err };
}

describe("bivrotha-events (DX-12, DX-60, DX-Q14)", () => {
  it("--api with BIVROTHA_TOKEN and BIVROTHA_ORG: app host, the bundle, no CLI", async () => {
    const h = harness({ env: { BIVROTHA_TOKEN: "bvpat_env", BIVROTHA_ORG: "o1" } });
    expect(await eventsCli(["--api", "out.ts"], h.deps)).toBe(0);
    expect(h.spawned).toEqual([]);
    expect(h.urls).toEqual(["https://app.bivrotha.com/api/v1/schemas/bundle?orgId=o1"]);
    expect(h.files["out.ts"]).toContain("checkout_done:");
    expect(h.files["out.ts"]).toContain("signup:");
    expect(h.files["out.ts"]).toContain('declare module "@bivrotha/sdk" {');
    expect(h.out).toEqual(["wrote out.ts (2 events)"]);
    expect(h.err).toEqual(["bivrotha-events is now: bivrotha generate --api --format ts-augment"]);
    // EV-63: the trait plan is the type Traits and Register.traits, never an event
    expect(h.files["out.ts"]).toContain(
      'export type Traits = {\n  plan?: "free" | "pro" | "team";',
    );
    expect(h.files["out.ts"]).toContain("traits: Traits;");
    expect(h.files["out.ts"]).not.toContain("  traits: {");
  });

  it("BIVROTHA_API_URL overrides the host", async () => {
    const env = {
      BIVROTHA_TOKEN: "t",
      BIVROTHA_ORG: "o1",
      BIVROTHA_API_URL: "https://self.example.test/",
    };
    const h = harness({ env });
    expect(await eventsCli(["--api"], h.deps)).toBe(0);
    expect(h.urls[0]).toBe("https://self.example.test/api/v1/schemas/bundle?orgId=o1");
    expect(Object.keys(h.files)).toEqual(["bivrotha-events.ts"]);
  });

  it("no variables: the CLI's login is used and the CLI writes the file", async () => {
    const h = harness({ cli: "path" });
    const args = ["--api", "src/events.d.ts", "--register=@bivrotha/sdk,@bivrotha/node"];
    expect(await eventsCli([...args, "--profile", "work"], h.deps)).toBe(0);
    expect(h.spawned).toEqual([
      {
        cmd: "bivrotha",
        args: ["auth", "token", "--json", "--profile", "work"],
        inherit: false,
      },
      {
        cmd: "bivrotha",
        args: [
          "generate",
          "--api",
          "--format=ts-augment",
          "--out=src/events.d.ts",
          "--register=@bivrotha/sdk,@bivrotha/node",
          "--profile",
          "work",
        ],
        inherit: true,
      },
    ]);
    expect(h.urls).toEqual([]);
    expect(h.files).toEqual({});
  });

  it("falls back to `npx --no-install bivrotha`, and passes --no-register on", async () => {
    const h = harness({ cli: "npx" });
    expect(await eventsCli(["--api", "out.ts", "--no-register"], h.deps)).toBe(0);
    expect(h.spawned.map((s) => s.cmd)).toEqual(["bivrotha", "npx", "npx"]);
    expect(h.spawned[2]?.args).toEqual([
      "--no-install",
      "bivrotha",
      "generate",
      "--api",
      "--format=ts-augment",
      "--out=out.ts",
      "--no-register",
    ]);
  });

  it("an output path without an extension is written here, with the CLI's login", async () => {
    const h = harness({ cli: "path" });
    expect(await eventsCli(["--api", "events"], h.deps)).toBe(0);
    expect(h.spawned).toHaveLength(1);
    expect(h.urls[0]).toBe("https://self.example.test/api/v1/schemas/bundle?orgId=o-cli");
    expect(h.files.events).toContain("export type Events = {");
  });

  it("no token anywhere: exit 2 and what to do", async () => {
    const h = harness();
    expect(await eventsCli(["--api", "out.ts"], h.deps)).toBe(2);
    expect(h.err.at(-1)).toBe(
      "run `bivrotha login` (npm i -D @bivrotha/cli) or set BIVROTHA_TOKEN and BIVROTHA_ORG",
    );
    expect(h.files).toEqual({});
  });

  it("a failed request prints the URL and status and exits 1", async () => {
    const h = harness({ env: { BIVROTHA_TOKEN: "t", BIVROTHA_ORG: "o1" } });
    h.deps.fetch = (async () =>
      new Response(JSON.stringify({ error: "unauthorized", requestId: "req_9" }), {
        status: 401,
      })) as unknown as typeof fetch;
    expect(await eventsCli(["--api", "out.ts"], h.deps)).toBe(1);
    expect(h.err.at(-1)).toBe(
      "schemas bundle: HTTP 401 from https://app.bivrotha.com/api/v1/schemas/bundle?orgId=o1: unauthorized (request req_9)",
    );
  });

  it("a saved bundle file is read too, and types the traits", async () => {
    const h = harness();
    h.files["bundle.json"] = JSON.stringify(BUNDLE);
    expect(await eventsCli(["bundle.json", "out.ts"], h.deps)).toBe(0);
    expect(h.files["out.ts"]).toContain("checkout_done:");
    expect(h.files["out.ts"]).toContain("export type Traits =");
    expect(h.out).toEqual(["wrote out.ts (2 events)"]);
  });

  it("a saved schemas.json needs no network; --no-register writes only the type", async () => {
    const h = harness();
    h.files["schemas.json"] = JSON.stringify({ schemas: ROWS });
    expect(await eventsCli(["schemas.json", "out.ts", "--no-register"], h.deps)).toBe(0);
    expect(h.files["out.ts"]).toContain("export type Events = {");
    expect(h.files["out.ts"]).not.toContain("declare module");
    expect(h.out).toEqual(["wrote out.ts (2 events)"]);
    expect(h.err).toEqual([]);
    expect(await eventsCli([], h.deps)).toBe(2);
    expect(await eventsCli(["--nope"], h.deps)).toBe(2);
  });
});
