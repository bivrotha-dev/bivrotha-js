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
    /**
     * `true` attaches the traceparent of the active OpenTelemetry span (through the global the
     * OpenTelemetry API registers; this SDK does not depend on it) to every event that has no
     * `traceparent` of its own. Off by default: a page sends no trace id unless you ask.
     */
    propagateTrace?: boolean;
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

type OtelSpan = { spanContext?: () => { traceId?: string; spanId?: string; traceFlags?: number } };
type OtelGlobal = {
  context?: { active?: () => { getValue?: (key: symbol) => unknown } };
};

/**
 * The traceparent of the active OpenTelemetry span, read through the global the OpenTelemetry API
 * registers (`Symbol.for("opentelemetry.js.api.1")`); no dependency on it. Undefined when the API is
 * not loaded or no span is active.
 */
export function activeTraceparent(): string | undefined {
  try {
    const api = (globalThis as Record<symbol, unknown>)[Symbol.for("opentelemetry.js.api.1")] as
      | OtelGlobal
      | undefined;
    const span = api?.context
      ?.active?.()
      ?.getValue?.(Symbol.for("OpenTelemetry Context Key SPAN")) as OtelSpan | undefined;
    const c = span?.spanContext?.();
    if (!c?.traceId || !c.spanId) return undefined;
    const flags = ((c.traceFlags ?? 0) & 0xff).toString(16).padStart(2, "0");
    return validTraceparent(`00-${c.traceId}-${c.spanId}-${flags}`);
  } catch {
    return undefined;
  }
}

/**
 * The valid traceparent for this event: the `traceparent` option's, else, with `propagateTrace: true`
 * (OP-88), the active OpenTelemetry span's. A throwing option sends none. Without the option set
 * nothing is read from the tracer: a browser or app does not leak a trace id by default.
 */
export function eventTraceparent(opts: {
  traceparent?: () => string | undefined;
  propagateTrace?: boolean;
}): string | undefined {
  try {
    return (
      validTraceparent(opts.traceparent?.()) ??
      (opts.propagateTrace ? activeTraceparent() : undefined)
    );
  } catch {
    return undefined;
  }
}
