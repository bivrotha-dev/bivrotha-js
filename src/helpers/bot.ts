const BOT =
  /bot\b|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|monitor|preview|facebookexternalhit|curl\/|wget\/|python-requests|httpclient|phantomjs|puppeteer|playwright/i;

/** Whether a user agent (default: this browser's, plus `navigator.webdriver`) is a crawler, a monitor or an automated browser. Heuristic: use it to skip tracking, not to block. */
export function isBot(userAgent?: string): boolean {
  const n = typeof navigator === "undefined" ? undefined : navigator;
  if (userAgent === undefined && n?.webdriver) return true;
  return BOT.test(userAgent ?? n?.userAgent ?? "");
}
