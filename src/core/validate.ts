// Development-time check of tracked events against their JSON Schemas (`validate: "warn"`).
// Loaded with a dynamic import only when the option is set, so the default bundle does not carry it.
import type { EventSchema, Logger } from "./types";

/** Field errors for one value against the registry's JSON Schema subset, path-qualified like the edge's 400s. */
export function validateValue(s: EventSchema, v: unknown, path = "$"): string[] {
  if (v === undefined || v === null) return [];
  if (s.enum && !s.enum.includes(v as string | number))
    return [`${path}: must be one of ${s.enum.join(", ")}`];
  switch (s.type) {
    case "string":
      return typeof v === "string" ? [] : [`${path}: expected string`];
    case "integer":
      return Number.isInteger(v) ? [] : [`${path}: expected integer`];
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? [] : [`${path}: expected number`];
    case "boolean":
      return typeof v === "boolean" ? [] : [`${path}: expected boolean`];
    case "array": {
      if (!Array.isArray(v)) return [`${path}: expected array`];
      const items = s.items;
      return items ? v.flatMap((x, i) => validateValue(items, x, `${path}[${i}]`)) : [];
    }
    default: {
      if (typeof v !== "object" || Array.isArray(v)) return [`${path}: expected object`];
      const o = v as Record<string, unknown>;
      const errs = (s.required ?? [])
        .filter((r) => o[r] === undefined)
        .map((r) => `${path}.${r}: required`);
      for (const [k, x] of Object.entries(o)) {
        const p = s.properties?.[k];
        if (p) errs.push(...validateValue(p, x, `${path}.${k}`));
        else if (s.additionalProperties === false) errs.push(`${path}.${k}: not in schema`);
      }
      return errs;
    }
  }
}

/** One warning listing the field errors of an event; silent when it matches. Never throws. */
export function warnInvalid(
  schema: EventSchema,
  name: string,
  attrs: unknown,
  log: Pick<Logger, "warn">,
): void {
  const errs = validateValue(schema, attrs ?? {});
  if (errs.length) log.warn(`"${name}" does not match its schema: ${errs.join("; ")}`);
}
