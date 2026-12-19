/** A non-2xx edge answer. `code` is the body's `error` (server_only, visitor_token_invalid, network_not_enabled, ...). */
export class BivrothaError extends Error {
  declare status: number;
  declare code?: string;
  declare body?: unknown;
  // declare + assign: no duplicate class-field emit (bundle size, .size-limit.json)
  constructor(message: string, status: number, code?: string, body?: unknown) {
    super(message);
    Object.assign(this, { name: "BivrothaError", status, code, body });
  }
}

/** Throws a BivrothaError for a failed response; the message keeps the `<what>: status N` form. */
export async function failed(res: Response, what: string): Promise<never> {
  const body = await res.json().catch(() => undefined);
  // shortcut: trusts the edge to send `error` as a string; add a typeof guard if that ever changes
  throw new BivrothaError(`${what}: status ${res.status}`, res.status, body?.error, body);
}
