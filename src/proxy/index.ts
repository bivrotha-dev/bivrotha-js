/** First-party proxy: serve the endpoint from the member's own subdomain. Validates and normalises the base URL. */
export function proxyEndpoint(base: string): string {
  const u = new URL(base, globalThis.location?.href);
  if (u.protocol !== "https:" && u.hostname !== "localhost")
    throw new Error("bivrotha: proxy base must be https");
  return u.origin + u.pathname.replace(/\/$/, "");
}
