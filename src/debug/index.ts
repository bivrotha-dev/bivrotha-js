/** The raw `bv_debug` value of the page URL (`"1"`, or a signed-link token), else null. The caller decides (DX-27). */
export const overlayRequested = (href = globalThis.location?.href ?? ""): string | null => {
  try {
    return new URL(href).searchParams.get("bv_debug") || null;
  } catch {
    return null;
  }
};
