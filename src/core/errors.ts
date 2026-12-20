/** The next step an error names (DX-91): a CLI command, the call that fixes it, the docs page. */
export interface Fix {
  cli?: string;
  api?: { method: string; path: string; headers?: Record<string, string>; body?: object };
  docs: string;
}

/**
 * A non-2xx edge answer. `code` is the body's `error` (server_only, visitor_token_invalid,
 * network_not_enabled, ...). `retryable` is the body's own answer, else true for 408, 429 and 5xx (never for quota_exceeded: the plan's quota is used up until it resets);
 * `retryAfter` is the seconds to wait (body, else the Retry-After header). `requestId` is the id of
 * the failed call: the body's `requestId`, else the X-Request-Id answer header, else the id the SDK sent.
 * `fix` is the body's next step, when it has one (origin_not_allowed names the call that allows the origin).
 */
export class BivrothaError extends Error {
  declare status: number;
  declare code?: string;
  declare body?: unknown;
  declare retryable: boolean;
  declare retryAfter?: number;
  declare fix?: Fix;
  declare requestId?: string;
  // declare + assign: no duplicate class-field emit (bundle size, .size-limit.json)
  constructor(
    message: string,
    status: number,
    code?: string,
    body?: unknown,
    wait?: number,
    requestId?: string,
  ) {
    super(message);
    const b = body as { retryable?: unknown; retryAfter?: unknown; fix?: Fix } | undefined;
    const t =
      typeof b?.retryable === "boolean"
        ? b.retryable
        : code !== "quota_exceeded" && (status === 408 || status === 429 || status >= 500);
    const w = [b?.retryAfter, wait].find((n) => typeof n === "number" && n > 0);
    Object.assign(this, {
      name: "BivrothaError",
      status,
      code,
      body,
      retryable: t,
      retryAfter: w,
      requestId,
    });
    if (typeof b?.fix?.docs === "string") this.fix = b.fix;
  }
}

/** The id this client sent with a request, by the response it got: set by the client's http path. */
export const sentIds = new WeakMap<Response, string>();

/** Throws a BivrothaError for a failed response; the message keeps the `<what>: status N` form. */
export async function failed(res: Response, what: string): Promise<never> {
  const body = await Promise.resolve()
    .then(() => res.json())
    .catch(() => undefined);
  // shortcut: trusts the edge to send `error` as a string; add a typeof guard if that ever changes
  const wait = Number(res.headers?.get?.("retry-after"));
  const rid = [body?.requestId, res.headers?.get?.("x-request-id"), sentIds.get(res)].find(
    (x) => typeof x === "string" && x,
  );
  const msg = `${what}: status ${res.status}`;
  throw new BivrothaError(msg, res.status, body?.error, body, wait, rid);
}
