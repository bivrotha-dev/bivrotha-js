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
  /** EV-59: constraint keywords the registry checks; the generated types do not need them. */
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  /** EV-55: the registry type of a quantity, duration, percent, country, url or item_ref field. */
  "x-bv-type"?: string;
  "x-bv-of"?: unknown;
  additionalProperties?: boolean;
  /** EV-60: the event or attribute is on its way out; the generated type carries `@deprecated`. */
  deprecated?: boolean;
  "x-bv-sunset"?: string;
  "x-bv-replacement"?: string;
  /** EV-51: the money field counts toward this revenue stream; the generated type says so. */
  "x-bv-revenue"?: { stream: string };
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));
const doc = (d: string | undefined, pad: string) =>
  d ? `${pad}/** ${d.replace(/\*\//g, "* /").replace(/\s+/g, " ").trim()} */\n` : "";

/** The doc comment of a node: its description and, when deprecated, `@deprecated` with the replacement and the sunset day (EV-60). */
function docOf(s: JsonSchema, pad: string): string {
  const d = s.description?.replace(/\*\//g, "* /").replace(/\s+/g, " ").trim();
  const stream = s["x-bv-revenue"]
    ? `Counts as revenue in the stream ${s["x-bv-revenue"].stream}.`
    : undefined;
  if (!s.deprecated) {
    const plain = [...(d ? [d] : []), ...(stream ? [stream] : [])];
    if (plain.length < 2) return doc(plain[0], pad);
    return `${pad}/**\n${plain.map((l) => `${pad} * ${l}`).join("\n")}\n${pad} */\n`;
  }
  const use = s["x-bv-replacement"] ? ` Use ${s["x-bv-replacement"]} instead.` : "";
  const sunset = s["x-bv-sunset"]
    ? ` Stops being accepted after ${s["x-bv-sunset"].slice(0, 10)}.`
    : "";
  const lines = [
    ...(d ? [d] : []),
    ...(stream ? [stream] : []),
    `@deprecated${use || sunset ? "" : " This is deprecated."}${use}${sunset}`,
  ];
  // the same layout as the CLI's emitters, so one plan writes one file
  if (lines.length === 1) return `${pad}/** ${lines[0]} */\n`;
  return `${pad}/**\n${lines.map((l) => `${pad} * ${l}`).join("\n")}\n${pad} */\n`;
}

/** TypeScript type for one schema node. */
export function tsType(s: JsonSchema, indent = ""): string {
  if (s.enum?.length) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  // EV-55: a quantity's `value` is `type: ["number", "string"]`
  if (Array.isArray(s.type))
    return (s.type as string[])
      .map((t) => tsType({ type: t as NonNullable<JsonSchema["type"]> }))
      .join(" | ");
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
        return `${docOf(v, inner)}${inner}${key(k)}${opt}: ${tsType(v, inner)};`;
      });
      if (s.additionalProperties === true) lines.push(`${inner}[key: string]: unknown;`);
      return `{\n${lines.join("\n")}\n${indent}}`;
    }
    default:
      return "unknown";
  }
}

/** EV-63: the title of the trait plan, the schema of the traits on identify() and traits(). It is no event. */
export const TRAITS_TITLE = "traits";

/**
 * Module source for the event map. Later schemas with the same title win (latest version last).
 * `register`: packages whose `Register` interface gets `events: Events` by declaration merging
 * (`@bivrotha/sdk`, `@bivrotha/node`, `@bivrotha/react-native`); each must be installed. A schema
 * titled `traits` (the trait plan) is not an event: it becomes the exported type `Traits` and
 * `Register.traits`.
 */
export function eventMapSource(
  schemas: JsonSchema[],
  typeName = "Events",
  o: { register?: string[] } = {},
): string {
  const byName = new Map<string, JsonSchema>();
  for (const s of schemas) if (s.title) byName.set(s.title, s);
  const traits = byName.get(TRAITS_TITLE);
  byName.delete(TRAITS_TITLE);
  const entries = [...byName.entries()].sort(([a], [b]) => a.localeCompare(b));
  const body = entries
    .map(([name, s]) => {
      const t = tsType({ ...s, type: "object" }, "  ");
      return `${docOf(s, "  ")}  ${key(name)}: ${t};`;
    })
    .join("\n");
  // A type alias, not an interface: only aliases satisfy the SDK's `EventMap` index signature.
  const head =
    "// Generated from the Bivrotha tracking plan. Do not edit; re-run `bivrotha generate`.\n";
  const members = `events: ${typeName};${traits ? "\n    traits: Traits;" : ""}`;
  const blocks = (o.register ?? []).map(
    (p) =>
      `\ndeclare module ${JSON.stringify(p)} {\n  interface Register {\n    ${members}\n  }\n}\n`,
  );
  const traitsType = traits
    ? `\n${docOf(traits, "")}export type Traits = ${tsType({ ...traits, type: "object" }, "")};\n`
    : "";
  return `${head}\nexport type ${typeName} = {\n${body}\n};\n${traitsType}${blocks.join("")}`;
}

/** A row of GET /api/v1/schemas. */
export interface RegistryRow {
  eventName: string;
  version: number;
  status?: string;
  jsonSchema: JsonSchema;
  /** EV-60: the event's deprecation and its deprecated attributes. */
  deprecated?: Deprecation | null;
  deprecatedFields?: Record<string, Deprecation>;
}

/** What GET /schemas says of a deprecated event or attribute. */
export interface Deprecation {
  since?: string;
  sunset?: string;
  replacement?: string;
}

const keywords = (d: Deprecation): JsonSchema => ({
  deprecated: true,
  ...(d.sunset ? { "x-bv-sunset": d.sunset } : {}),
  ...(d.replacement ? { "x-bv-replacement": d.replacement } : {}),
});

/** A row's schema with the keywords of its event and attribute deprecations (EV-60). */
function marked(r: RegistryRow): JsonSchema {
  const s: JsonSchema = { ...r.jsonSchema, title: r.eventName };
  if (s.properties && r.deprecatedFields)
    s.properties = Object.fromEntries(
      Object.entries(s.properties).map(([k, v]) => [
        k,
        r.deprecatedFields?.[k] ? { ...v, ...keywords(r.deprecatedFields[k]) } : v,
      ]),
    );
  return r.deprecated ? { ...s, ...keywords(r.deprecated) } : s;
}

/** Registry rows (or bare schemas with `title`) to schemas, oldest version first so the latest wins. */
export function fromRegistry(rows: (RegistryRow | JsonSchema)[]): JsonSchema[] {
  return rows
    .map((r) => ("eventName" in r ? { v: r.version, s: marked(r) } : { v: 0, s: r as JsonSchema }))
    .sort((a, b) => a.v - b.v)
    .map((r) => r.s);
}

/**
 * The schemas of a tracking-plan bundle (GET /schemas/bundle, `format=jsonschema`): each `$defs`
 * entry titled by its event name, and `x-bv-traits` as the schema titled `traits` (EV-63, EV-64).
 */
export function fromBundle(doc: unknown): JsonSchema[] {
  const b = doc as { $defs?: Record<string, JsonSchema>; "x-bv-traits"?: JsonSchema } | null;
  if (!b?.$defs || typeof b.$defs !== "object")
    throw new Error("not a tracking-plan bundle: it has no $defs (fetch format=jsonschema)");
  return [
    ...Object.entries(b.$defs).map(([title, d]) => ({ ...d, title })),
    ...(b["x-bv-traits"] ? [{ ...b["x-bv-traits"], title: TRAITS_TITLE }] : []),
  ];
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
 * The tracking plan of the org in one request: GET /api/v1/schemas/bundle (the property's, else the
 * org's, else the standard vocabulary), as the schemas `eventMapSource` takes. A failed request
 * throws with the URL, the status and the body's `error` and `requestId`.
 */
export async function registryBundle(o: RegistryOptions): Promise<JsonSchema[]> {
  const base = (o.base || DEFAULT_API).replace(/\/+$/, "");
  const url = `${base}/api/v1/schemas/bundle?orgId=${encodeURIComponent(o.org)}`;
  const res = await (o.fetch ?? fetch)(url, { headers: { authorization: `Bearer ${o.token}` } });
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as {
      error?: string | { code?: string };
      requestId?: string;
    };
    const code = typeof b.error === "object" ? b.error?.code : b.error;
    const rid = b.requestId ? ` (request ${b.requestId})` : "";
    const why = code ? `: ${code}` : "";
    throw new Error(`schemas bundle: HTTP ${res.status} from ${url}${why}${rid}`);
  }
  return fromBundle(await res.json());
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
    const page: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const url: string = `${base}/api/v1/schemas?orgId=${encodeURIComponent(o.org)}&limit=1000${page}`;
    const res: Response = await f(url, { headers: { authorization: `Bearer ${o.token}` } });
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
    const next: string | null = res.headers.get("x-next-cursor");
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
