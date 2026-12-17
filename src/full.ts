import { type AutocaptureOptions, autocapture } from "./autocapture/index";
import { cookieMunchGate } from "./consent/index";
import { init as coreInit, featuresCtx, track } from "./core/index";
import type { InitOptions } from "./core/types";
import type { FeatureMap, RecItem, RecommendOpts } from "./features/index";
import type { FlagsCtx } from "./flags/index";
import { proxyEndpoint } from "./proxy/index";

export { type AutocaptureOptions, autocapture } from "./autocapture/index";
export { cookiemonGate, cookieMunchGate, gpcActive } from "./consent/index";
export * from "./core/index";
export { proxyEndpoint } from "./proxy/index";
export { type AtlasAuth, type AtlasSession, bindAtlas } from "./suite/atlas";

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
    ...(consent ? { consent: typeof consent === "string" ? cookieMunchGate() : consent } : {}),
    ...(proxy ? { endpoint: proxyEndpoint(proxy) } : {}),
  });
  if (ac) stop = autocapture(track, ac === true ? {} : ac);
}

const lazy = () => import("./features/index").then((m) => m.createFeatures(featuresCtx()));
export const features = (patterns: string[]): Promise<FeatureMap> =>
  lazy().then((f) => f.features(patterns));
export const recommend = (o: RecommendOpts): Promise<RecItem[]> =>
  lazy().then((f) => f.recommend(o));

const lazyFlags = () =>
  import("./flags/index").then((m) => m.createFlags({ ...featuresCtx(), track } as FlagsCtx));
/** Sticky variant for a flag; the default unless personalization is granted. Emits `$exposure` once. */
export const flag = (
  key: string,
  o?: { segments?: string[]; fallback?: string },
): Promise<string> => lazyFlags().then((f) => f.variant(key, o));
