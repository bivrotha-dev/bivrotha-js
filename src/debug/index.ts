/** True when the page URL carries `bv_debug=1`. */
export const overlayRequested = (href = globalThis.location?.href ?? ""): boolean => {
  try {
    return new URL(href).searchParams.get("bv_debug") === "1";
  } catch {
    return false;
  }
};
