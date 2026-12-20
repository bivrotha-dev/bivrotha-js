/** The recommend response fields that ride on the items array (see RecItems). */
export interface RecResponse {
  recId?: string | undefined;
  strategy?: string | undefined;
  slot?: string | undefined;
  variant?: string | undefined;
  /** The experiment flag the slot is bound to, and whether the visitor was really assigned the arm. */
  flagKey?: string | undefined;
  exposed?: boolean | undefined;
  fallback?: string | undefined;
  /** With fallback "unavailable": what failed (status 0 = timeout or network error). */
  error?: { status: number; code?: string } | undefined;
  personalized?: boolean | undefined;
  removed?: unknown[] | undefined;
  scope?: { owner: string } | undefined;
  sessionApplied?: boolean | undefined;
  persisted?: { keys?: string[]; error?: string } | undefined;
  searchId?: string | undefined;
  total?: number | undefined;
  serverTiming?: { edgeMs: number; engineMs: number } | undefined;
  /** The wearer the ranking used (PF-20) and how fresh its sizes are, 0..1. */
  wearer?: string | undefined;
  wearerConfidence?: number | undefined;
  toppedUp?: number | undefined;
  available?: number | undefined;
}

/**
 * Puts the response on the items array and returns the same array: `out.items` is the array itself.
 * The extras are not enumerable, so JSON.stringify, spread, `toEqual` and `Object.keys` still see a
 * plain array. Undefined fields are left out.
 */
export function withResponse<T extends unknown[], R extends RecResponse>(
  items: T,
  r: R = {} as R,
): T & { items: T } & R {
  const hidden = (value: unknown) => ({ value, configurable: true, writable: true });
  const props: PropertyDescriptorMap = { items: hidden(items) };
  for (const [k, v] of Object.entries(r)) if (v !== undefined) props[k] = hidden(v);
  return Object.defineProperties(items, props) as T & { items: T } & R;
}
