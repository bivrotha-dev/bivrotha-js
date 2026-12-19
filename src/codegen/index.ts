// Tracking plan -> TypeScript event map (WEB-6). Input: event JSON Schemas as stored in the schema
// registry (GET /api/v1/schemas, `title` = event name). Output: a module exporting `Events` and,
// with `register`, setting `Register["events"]` of the named packages, so an unknown event or a
// wrong field fails at compile time with no type parameter. The generator people run is the CLI's
// `bivrotha generate --live --format ts-augment`; `bivrotha-events` is its alias and uses this
// module when the CLI is not installed.

export interface JsonSchema {
  type?: "object" | "string" | "integer" | "number" | "boolean" | "array";
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number)[];
  additionalProperties?: boolean;
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));
const doc = (d: string | undefined, pad: string) =>
  d ? `${pad}/** ${d.replace(/\*\//g, "* /").replace(/\s+/g, " ").trim()} */\n` : "";

/** TypeScript type for one schema node. */
export function tsType(s: JsonSchema, indent = ""): string {
  if (s.enum?.length) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  switch (s.type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "array":
      return s.items ? `Array<${tsType(s.items, indent)}>` : "unknown[]";
    case "object": {
      const props = Object.entries(s.properties ?? {});
      if (!props.length) return "Record<string, unknown>";
      const req = new Set(s.required ?? []);
      const inner = `${indent}  `;
      const lines = props.map(([k, v]) => {
        const opt = req.has(k) ? "" : "?";
        return `${doc(v.description, inner)}${inner}${key(k)}${opt}: ${tsType(v, inner)};`;
      });
      if (s.additionalProperties === true) lines.push(`${inner}[key: string]: unknown;`);
      return `{\n${lines.join("\n")}\n${indent}}`;
    }
    default:
      return "unknown";
  }
}

/**
 * Module source for the event map. Later schemas with the same title win (latest version last).
 * `register`: packages whose `Register` interface gets `events: Events` by declaration merging
 * (`@bivrotha/sdk`, `@bivrotha/node`, `@bivrotha/react-native`); each must be installed.
 */
export function eventMapSource(
  schemas: JsonSchema[],
  typeName = "Events",
  o: { register?: string[] } = {},
): string {
  const byName = new Map<string, JsonSchema>();
  for (const s of schemas) if (s.title) byName.set(s.title, s);
  const entries = [...byName.entries()].sort(([a], [b]) => a.localeCompare(b));
  const body = entries
    .map(([name, s]) => {
      const t = tsType({ ...s, type: "object" }, "  ");
      return `${doc(s.description, "  ")}  ${key(name)}: ${t};`;
    })
    .join("\n");
  // A type alias, not an interface: only aliases satisfy the SDK's `EventMap` index signature.
  const head =
    "// Generated from the Bivrotha tracking plan. Do not edit; re-run `bivrotha generate`.\n";
  const blocks = (o.register ?? []).map(
    (p) =>
      `\ndeclare module ${JSON.stringify(p)} {\n  interface Register {\n    events: ${typeName};\n  }\n}\n`,
  );
  return `${head}\nexport type ${typeName} = {\n${body}\n};\n${blocks.join("")}`;
}

/** A row of GET /api/v1/schemas. */
export interface RegistryRow {
  eventName: string;
  version: number;
  status?: string;
  jsonSchema: JsonSchema;
}

/** Registry rows (or bare schemas with `title`) to schemas, oldest version first so the latest wins. */
export function fromRegistry(rows: (RegistryRow | JsonSchema)[]): JsonSchema[] {
  return rows
    .map((r) =>
      "eventName" in r
        ? { v: r.version, s: { ...r.jsonSchema, title: r.eventName } }
        : { v: 0, s: r as JsonSchema },
    )
    .sort((a, b) => a.v - b.v)
    .map((r) => r.s);
}

/** The management API host every Bivrotha client defaults to. */
export const DEFAULT_API = "https://app.bivrotha.com";

export interface RegistryOptions {
  /** Personal access token (bvpat_…). */
  token: string;
  org: string;
  /** Management API base URL. Default `DEFAULT_API`. */
  base?: string | undefined;
  fetch?: typeof fetch;
}

/**
 * Every row of GET /api/v1/schemas for the org: pages of 1000, following the `X-Next-Cursor`
 * header. A failed request throws with the URL, the status and the body's `error` and `requestId`,
 * so a wrong host or token is visible.
 */
export async function registryRows(o: RegistryOptions): Promise<(RegistryRow | JsonSchema)[]> {
  const base = (o.base || DEFAULT_API).replace(/\/+$/, "");
  const f = o.fetch ?? fetch;
  const rows: (RegistryRow | JsonSchema)[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const url = `${base}/api/v1/schemas?orgId=${encodeURIComponent(o.org)}&limit=1000${page}`;
    const res = await f(url, { headers: { authorization: `Bearer ${o.token}` } });
    if (!res.ok) {
      const b = (await res.json().catch(() => ({}))) as {
        error?: string | { code?: string };
        requestId?: string;
      };
      const code = typeof b.error === "object" ? b.error?.code : b.error;
      const rid = b.requestId ? ` (request ${b.requestId})` : "";
      throw new Error(`schemas: HTTP ${res.status} from ${url}${code ? `: ${code}` : ""}${rid}`);
    }
    const body = (await res.json()) as unknown;
    const list = Array.isArray(body)
      ? body
      : ((body as { schemas?: unknown[]; items?: unknown[] }).schemas ??
        (body as { items?: unknown[] }).items ??
        []);
    rows.push(...(list as (RegistryRow | JsonSchema)[]));
    const next = res.headers.get("x-next-cursor");
    if (!next || next === cursor) return rows; // a repeated cursor would loop forever
    cursor = next;
  }
}

export { EVENTS_USAGE, type EventsCliDeps, eventsCli } from "./events-cli";

export {
  type CallSite,
  checkEvents,
  DEFAULT_CALLS,
  eventCallSites,
  loadSchemaDir,
  type PlanIo,
  sourceFiles,
  trackedCallSites,
  type UnknownEvent,
} from "./plan";
