const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;

/** The traceparent when it is valid W3C trace context (lowercase hex, ids not all zero), else undefined. */
export function validTraceparent(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const m = TRACEPARENT.exec(v);
  if (!m || v.startsWith("ff-") || !/[1-9a-f]/.test(m[1] ?? "") || !/[1-9a-f]/.test(m[2] ?? "")) {
    return undefined;
  }
  return v;
}
