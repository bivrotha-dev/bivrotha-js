import { type AutocaptureOptions, autocapture } from "./autocapture/index";
import { cookiemonGate } from "./consent/index";
import { init as coreInit, track } from "./core/index";
import type { InitOptions } from "./core/types";
import { proxyEndpoint } from "./proxy/index";

export { type AutocaptureOptions, autocapture } from "./autocapture/index";
export { cookiemonGate, gpcActive } from "./consent/index";
export * from "./core/index";
export { proxyEndpoint } from "./proxy/index";

export interface FullOptions extends Omit<InitOptions, "endpoint"> {
  /** false disables; object toggles individual captures. Off unless set. */
  autocapture?: boolean | AutocaptureOptions;
  /** First-party proxy base URL (replaces the default endpoint). */
  proxy?: string;
}

let stop: (() => void) | undefined;

export function init(opts: FullOptions): void {
  stop?.();
  stop = undefined;
  const { autocapture: ac, proxy, consent, ...rest } = opts;
  coreInit({
    ...rest,
    ...(consent ? { consent: consent === "cookiemon" ? cookiemonGate() : consent } : {}),
    ...(proxy ? { endpoint: proxyEndpoint(proxy) } : {}),
  });
  if (ac) stop = autocapture(track, ac === true ? {} : ac);
}
