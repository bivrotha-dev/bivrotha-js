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
  /** With `filters.displayCurrency`: when the exchange rates behind each item's `displayPrice` were last refreshed (RFC 3339). */
  fxAsOf?: string | undefined;
  toppedUp?: number | undefined;
  available?: number | undefined;
  /** The level of the signal behind the first item (RC-60): item, product or cluster; absent for strategies with no co-signals. */
  signalLevel?: "item" | "product" | "cluster" | "group" | undefined;
  /** The catalog the answer was read from (RC-28). */
  catalog?: string | undefined;
  /** Paged answers (RC-50): the cursor of the next page; absent on the last. */
  nextCursor?: string | undefined;
  /** Blended answers (RC-58): what each component served. */
  mix?: Array<{ strategy: string; share: number; served: number; fallback?: string }> | undefined;
}

/**
 * Pages through one ranked list (RC-50): `call` is sent the options with `paging: true`, then
 * `{ cursor, limit, fields }` for each next page, and every page is yielded until one has no
 * `nextCursor`. `limit` (1 to 100) is the page size.
 */
export async function* pagesOf<R extends { nextCursor?: string | undefined }>(
  call: (o: Record<string, unknown>) => Promise<R>,
  o: object,
): AsyncGenerator<R, void, undefined> {
  const sent = o as Record<string, unknown>;
  let page = await call({ ...sent, paging: true });
  yield page;
  const next: Record<string, unknown> = {};
  for (const k of ["limit", "fields"]) if (sent[k] !== undefined) next[k] = sent[k];
  while (page.nextCursor) {
    page = await call({ ...next, cursor: page.nextCursor });
    yield page;
  }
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
