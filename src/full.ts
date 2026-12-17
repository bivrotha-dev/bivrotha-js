import { type AutocaptureOptions, autocapture } from "./autocapture/index";
import { cookiemonGate } from "./consent/index";
import { init as coreInit, featuresCtx, track } from "./core/index";
import type { InitOptions } from "./core/types";
import type { FeatureMap, RecItem, RecommendOpts } from "./features/index";
import type { FlagOptions, FlagsCtx } from "./flags/index";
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
// One flags instance per page: the document and the exposure memory are shared across calls.
let flagsMod: Promise<ReturnType<typeof import("./flags/index").createFlags>> | undefined;

export function init(opts: FullOptions): void {
  stop?.();
  stop = undefined;
  flagsMod = undefined;
  const { autocapture: ac, proxy, consent, ...rest } = opts;
  coreInit({
    ...rest,
    ...(consent ? { consent: consent === "cookiemon" ? cookiemonGate() : consent } : {}),
    ...(proxy ? { endpoint: proxyEndpoint(proxy) } : {}),
  });
  if (ac) stop = autocapture(track, ac === true ? {} : ac);
}

const lazy = () => import("./features/index").then((m) => m.createFeatures(featuresCtx()));
export const features = (patterns: string[]): Promise<FeatureMap> =>
  lazy().then((f) => f.features(patterns));
export const recommend = (o: RecommendOpts): Promise<RecItem[]> =>
  lazy().then((f) => f.recommend(o));

/** The current visitor's profile document; null without personalization consent. */
export const profile = (o?: { include?: string[]; keys?: string[] }) =>
  lazy().then((f) => f.profile(o));
/** The visitor's stated preferences (get, set with null to clear a key, clear all). */
export const preferences = {
  get: () => lazy().then((f) => f.preferences.get()),
  set: (values: Record<string, unknown>) => lazy().then((f) => f.preferences.set(values)),
  clear: () => lazy().then((f) => f.preferences.clear()),
};

const lazyFlags = () =>
  (flagsMod ??= import("./flags/index").then((m) =>
    m.createFlags({ ...featuresCtx(), track } as FlagsCtx),
  ));
/** Sticky variant for a flag; the default unless personalization is granted. Emits `$exposure` once. */
export const flag = (
  key: string,
  o?: FlagOptions & { fallback?: string },
): Promise<string> => lazyFlags().then((f) => f.variant(key, o));
/** Typed flag value (boolean, number, string or JSON config); `fallback` without consent. */
export const flagValue = <T>(key: string, fallback: T, o?: FlagOptions): Promise<T> =>
  lazyFlags().then((f) => f.value(key, fallback, o));
