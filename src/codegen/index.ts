// Tracking plan -> TypeScript event map (WEB-6). Input: event JSON Schemas as stored in the schema
// registry (GET /api/v1/schemas, `title` = event name). Output: a module exporting `Events`, used as
// `createInstance<Events>({...})` so an unknown event or a wrong field fails at compile time.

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
      if (s.additionalProperties === true) lines.push(`${inner}[k: string]: unknown;`);
      return `{\n${lines.join("\n")}\n${indent}}`;
    }
    default:
      return "unknown";
  }
}

/** Module source for the event map. Later schemas with the same title win (latest version last). */
export function eventMapSource(schemas: JsonSchema[], typeName = "Events"): string {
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
    "// Generated from the Bivrotha tracking plan. Do not edit; re-run `bivrotha-events`.\n";
  return `${head}\nexport type ${typeName} = {\n${body}\n};\n`;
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
