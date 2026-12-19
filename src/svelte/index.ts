// Svelte bindings with no Svelte import: these follow the Svelte store contract
// ({ subscribe(run) => unsubscribe }), so `$flag` works in components and in Svelte 5 runes mode.
// The same readables back the Vue composables.
import type { ConsentStatus, FlagKey, Purpose } from "../core/types";
import type {
  FeatureMap,
  Instance,
  LookalikeContext,
  LookalikeOpts,
  LookalikeResponse,
  LookalikeScoreResponse,
  RecItem,
  RecommendOpts,
} from "../full";

export interface Readable<T> {
  subscribe(run: (v: T) => void): () => void;
}

/** Store whose value is set by `start(set)`; `start` runs on the first subscriber and its cleanup on the last. */
export function readable<T>(initial: T, start: (set: (v: T) => void) => () => void): Readable<T> {
  let value = initial;
  const runs = new Set<(v: T) => void>();
  let stop: (() => void) | undefined;
  const set = (v: T) => {
    value = v;
    for (const r of runs) r(v);
  };
  return {
    subscribe(run) {
      runs.add(run);
      if (runs.size === 1) stop = start(set);
      run(value);
      return () => {
        runs.delete(run);
        if (runs.size === 0) {
          stop?.();
          stop = undefined;
        }
      };
    },
  };
}

/**
 * Variant of one flag; `fallback` until known and whenever personalization is not granted. The key
 * is checked against `Register["flags"]` when the app declares it.
 */
export const flagStore = (i: Instance, key: FlagKey, fallback = "control"): Readable<string> =>
  readable(fallback, (set) => {
    const read = () => void i.flag(key, { fallback }).then(set, () => set(fallback));
    read();
    const off1 = i.on("flags", (all) => set(all[key] ?? fallback));
    const off2 = i.on("consent", read);
    return () => {
      off1();
      off2();
    };
  });

/** Profile features matching `patterns` (default all); {} without personalization consent. */
export const profileStore = (i: Instance, patterns: string[] = ["*"]): Readable<FeatureMap> =>
  readable<FeatureMap>({}, (set) => {
    const read = () => void i.features(patterns).then(set, () => set({}));
    read();
    const off1 = i.on("profile", read);
    const off2 = i.on("consent", read);
    return () => {
      off1();
      off2();
    };
  });

/** Ranked items; [] until loaded and without personalization consent. */
export const recommendationsStore = (i: Instance, o: RecommendOpts): Readable<RecItem[]> =>
  readable<RecItem[]>([], (set) => {
    const read = () => void i.recommend(o).then(set, () => set([]));
    read();
    return i.on("consent", read);
  });

/**
 * Lookalike answer for this anonymous visitor (POST /v1/lookalike); null until loaded or on error.
 * Re-asks when consent changes. Browser keys never name a known user (use a server key for that).
 */
export const lookalikeStore = (
  i: Instance,
  context?: LookalikeContext,
  o?: LookalikeOpts,
): Readable<LookalikeResponse | null> =>
  readable<LookalikeResponse | null>(null, (set) => {
    const read = () => void i.lookalike(context, o).then(set, () => set(null));
    read();
    return i.on("consent", read);
  });

/** Similarity of this visitor to a seed (POST /v1/lookalike/score): `{ status, score, percentile }`; null until loaded or on error. */
export const lookalikeScoreStore = (
  i: Instance,
  seed: string,
  o?: Parameters<Instance["lookalikeScore"]>[1],
): Readable<LookalikeScoreResponse | null> =>
  readable<LookalikeScoreResponse | null>(null, (set) => {
    const read = () => void i.lookalikeScore(seed, o).then(set, () => set(null));
    read();
    return i.on("consent", read);
  });

export const consentStore = (i: Instance): Readable<Record<Purpose, ConsentStatus>> =>
  readable(i.consent(), (set) => i.on("consent", set));

/**
 * Route tracking from a store of the current location (SvelteKit: `page` from `$app/stores`, or any
 * readable of a URL or path): `page_view` for the first path and each change of path. Use it with
 * `autocapture.pageView` off, or each navigation counts twice. Returns the unsubscriber.
 */
export function trackPageViews(
  i: Pick<Instance, "track">,
  location: Readable<{ url: URL } | URL | string | null | undefined>,
): () => void {
  let last: string | undefined;
  return location.subscribe((v) => {
    const path =
      typeof v === "string" ? v.split(/[?#]/)[0] : v instanceof URL ? v.pathname : v?.url?.pathname;
    if (!path || path === last) return;
    last = path;
    const title = typeof document === "undefined" ? undefined : document.title;
    i.track("page_view", { path, title });
  });
}
