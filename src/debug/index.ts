export type Trace = (kind: string, data?: unknown) => void;

/** Console tracer; with a beacon URL it also mirrors entries to the live debugger. Only call when debug is on and analytics consent is granted. */
export function createTracer(beaconUrl?: string): Trace {
  return (kind, data) => {
    console.debug("[bivrotha]", kind, data);
    if (beaconUrl) {
      const body = JSON.stringify({ kind, data, at: new Date().toISOString() });
      try {
        navigator.sendBeacon?.(beaconUrl, body);
      } catch {
        // debugging must never break the page
      }
    }
  };
}

/** The raw `bv_debug` value of the page URL (`"1"`, or a signed-link token), else null. The caller decides (DX-27). */
export const overlayRequested = (href = globalThis.location?.href ?? ""): string | null => {
  try {
    return new URL(href).searchParams.get("bv_debug") || null;
  } catch {
    return null;
  }
};
