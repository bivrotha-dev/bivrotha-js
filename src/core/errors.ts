/** A non-2xx edge answer. `code` is the body's `error` (server_only, visitor_token_invalid, network_not_enabled, ...). */
export class BivrothaError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "BivrothaError";
  }
}

/** Throws a BivrothaError for a failed response; the message keeps the `<what>: status N` form. */
export async function failed(res: Response, what: string): Promise<never> {
  const body = await res.json().catch(() => undefined);
  const code = (body as { error?: unknown } | undefined)?.error;
  throw new BivrothaError(
    `${what}: status ${res.status}`,
    res.status,
    typeof code === "string" ? code : undefined,
    body,
  );
}
