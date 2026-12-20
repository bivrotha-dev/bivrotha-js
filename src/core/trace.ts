/**
 * W3C trace context for events (DX-107). The `traceparent` option is called once per event; the
 * edge keeps a valid value beside the event's receipt and drops an invalid one with a warning, so the
 * SDK sends only values that pass the same check.
 */
declare module "./types" {
  interface InitOptions {
    /**
     * Returns the W3C `traceparent` (`00-<trace id>-<parent id>-<flags>`) to attach to the event
     * being tracked, for example from your tracer's active span, or undefined for none. Called once
     * per event. An invalid value is not sent.
     */
    traceparent?: () => string | undefined;
  }
  interface WireEvent {
    /** W3C trace context of the page's request; kept beside the receipt, not in the event. */
    traceparent?: string;
  }
}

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

/** The valid traceparent the option returns for this event; a throwing option sends none. */
export function eventTraceparent(opts: {
  traceparent?: () => string | undefined;
}): string | undefined {
  try {
    return validTraceparent(opts.traceparent?.());
  } catch {
    return undefined;
  }
}
