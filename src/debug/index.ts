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

/** True when the page URL carries `bv_debug=1`. */
export const overlayRequested = (href = globalThis.location?.href ?? ""): boolean => {
  try {
    return new URL(href).searchParams.get("bv_debug") === "1";
  } catch {
    return false;
  }
};
