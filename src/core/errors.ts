/**
 * A non-2xx edge answer. `code` is the body's `error` (server_only, visitor_token_invalid,
 * network_not_enabled, ...). `retryable` is the body's own answer, else true for 408, 429 and 5xx;
 * `retryAfter` is the seconds to wait (body, else the Retry-After header).
 */
export class BivrothaError extends Error {
  declare status: number;
  declare code?: string;
  declare body?: unknown;
  declare retryable: boolean;
  declare retryAfter?: number;
  // declare + assign: no duplicate class-field emit (bundle size, .size-limit.json)
  constructor(message: string, status: number, code?: string, body?: unknown, wait?: number) {
    super(message);
    const b = body as { retryable?: unknown; retryAfter?: unknown } | undefined;
    const t =
      typeof b?.retryable === "boolean"
        ? b.retryable
        : status === 408 || status === 429 || status >= 500;
    const w = [b?.retryAfter, wait].find((n) => typeof n === "number" && n > 0);
    Object.assign(this, { name: "BivrothaError", status, code, body, retryable: t, retryAfter: w });
  }
}

/** Throws a BivrothaError for a failed response; the message keeps the `<what>: status N` form. */
export async function failed(res: Response, what: string): Promise<never> {
  const body = await res.json().catch(() => undefined);
  // shortcut: trusts the edge to send `error` as a string; add a typeof guard if that ever changes
  const wait = Number(res.headers.get("retry-after"));
  throw new BivrothaError(`${what}: status ${res.status}`, res.status, body?.error, body, wait);
}
