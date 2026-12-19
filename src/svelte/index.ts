// Svelte bindings with no Svelte import: these follow the Svelte store contract
// ({ subscribe(run) => unsubscribe }), so `$flag` works in components and in Svelte 5 runes mode.
// The same readables back the Vue composables.
import type { ConsentStatus, FlagKey, Purpose } from "../core/types";
import type { FlagOptions } from "../flags/index";
import type {
  FeatureMap,
  InAppMessage,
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
  // the held or bootstrapped variant first, so a bootstrapped first paint is already right;
  // `?.` because wrappers and test doubles of an Instance may predate flagSync
  readable(i.flagSync?.(key, { fallback }) ?? fallback, (set) => {
    const read = () => void i.flag(key, { fallback }).then(set, () => set(fallback));
    read();
    const off1 = i.on("flags", (all) => set(all[key] ?? fallback));
    const off2 = i.on("consent", read);
    return () => {
      off1();
      off2();
    };
  });

/** Where a read stands: `idle` before anything asked for it, then `loading`, then `ready` or `error`. */
export type ResultStatus = "idle" | "loading" | "ready" | "error";
/** What every `*Result` hook and store returns: `data` is the fallback until `status` is `ready`. */
export type Result<T> = { data: T; status: ResultStatus; error?: unknown };
/** A readable `Result` that can be re-read and, for Suspense, awaited. */
export type ResultStore<T> = Readable<Result<T>> & {
  /** Reads again now; resolves when that read has settled. Never rejects (the error is in the result). */
  refresh(): Promise<void>;
  /** The current result, without subscribing. */
  get(): Result<T>;
  /** Starts the first read if none has run; the promise of the read in flight, else undefined. */
  pending(): Promise<void> | undefined;
};

/**
 * A readable of `{ data, status, error }` over one async read. The read starts on the first
 * subscriber (or `pending()`), runs again on `refresh()`, on a consent change and, when `live` is
 * given, on that instance event. A read that is overtaken by a newer one is dropped, and an error
 * keeps the last `data`. `initial` is `data` until the first read has settled.
 */
export function resultStore<T>(
  i: Pick<Instance, "on">,
  load: () => Promise<T>,
  initial: T,
  live?: "flags" | "profile" | "consent",
): ResultStore<T> {
  let state: Result<T> = { data: initial, status: "idle" };
  let inflight: Promise<void> | undefined;
  const runs = new Set<(v: Result<T>) => void>();
  let stop: (() => void) | undefined;
  const set = (r: Result<T>) => {
    state = r;
    for (const run of runs) run(r);
  };
  const refresh = (): Promise<void> => {
    set({ data: state.data, status: "loading" });
    const p: Promise<void> = new Promise<T>((done) => done(load())).then(
      (data) => {
        if (inflight !== p) return;
        inflight = undefined;
        set({ data, status: "ready" });
      },
      (error: unknown) => {
        if (inflight !== p) return;
        inflight = undefined;
        set({ data: state.data, status: "error", error });
      },
    );
    inflight = p;
    return p;
  };
  const pending = () => {
    if (state.status === "idle") void refresh();
    return inflight;
  };
  return {
    refresh,
    get: () => state,
    pending,
    subscribe(run) {
      runs.add(run);
      if (runs.size === 1) {
        const offs = [i.on("consent", () => void refresh())];
        if (live && live !== "consent") offs.push(i.on(live, () => void refresh()));
        stop = () => {
          for (const off of offs) off();
        };
      }
      pending();
      run(state);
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

const personalized = (i: Instance) => i.consent().personalization === "granted";

/** Flag variant as a result; `fallback` is `data` until `ready` and whenever personalization is not granted (no request then). */
export const flagResultStore = (
  i: Instance,
  key: FlagKey,
  fallback = "control",
): ResultStore<string> =>
  resultStore(
    i,
    () => (personalized(i) ? i.flag(key, { fallback }) : Promise.resolve(fallback)),
    fallback,
    "flags",
  );

/**
 * Typed flag value (boolean, number, string or JSON config) as a result; `fallback` without
 * personalization (no request then), for an unknown flag and for a value of another type.
 */
export const flagValueStore = <T>(
  i: Instance,
  key: string,
  fallback: T,
  o?: FlagOptions,
): ResultStore<T> =>
  resultStore<T>(
    i,
    () =>
      personalized(i)
        ? (i.flagValue as (k: string, f: T, o?: FlagOptions) => Promise<T>)(key, fallback, o)
        : Promise.resolve(fallback),
    fallback,
    "flags",
  );

/** Profile features as a result; `{}` without personalization consent. */
export const profileResultStore = (
  i: Instance,
  patterns: string[] = ["*"],
): ResultStore<FeatureMap> => resultStore<FeatureMap>(i, () => i.features(patterns), {}, "profile");

/** Ranked items as a result; `[]` without personalization consent. */
export const recommendationsResultStore = (
  i: Instance,
  o: RecommendOpts,
): ResultStore<RecItem[]> => resultStore<RecItem[]>(i, async () => [...(await i.recommend(o))], []);

/** In-app messages (unread first) as a result; `markRead` writes, then reads again. */
export const messagesStore = (
  i: Instance,
  o?: { limit?: number },
): ResultStore<InAppMessage[]> & { markRead(ids: string[]): Promise<void> } => {
  const store = resultStore<InAppMessage[]>(i, () => i.messages.list(o), []);
  return {
    ...store,
    async markRead(ids) {
      await i.messages.markRead(ids);
      await store.refresh();
    },
  };
};

/** The visitor's stated preferences as a result (`null` until they set any); writes read again. */
export const preferencesStore = (
  i: Instance,
): ResultStore<Record<string, unknown> | null> & {
  set(values: Record<string, unknown>): Promise<void>;
  clear(): Promise<void>;
  notInterested(ids: string | string[]): Promise<void>;
  hideBrand(brands: string | string[]): Promise<void>;
} => {
  const store = resultStore<Record<string, unknown> | null>(
    i,
    async () => ((await i.preferences.get()) as Record<string, unknown> | null) ?? null,
    null,
  );
  const then = (write: Promise<unknown>) => write.then(() => store.refresh());
  return {
    ...store,
    set: (values) => then(i.preferences.set(values)),
    clear: () => then(i.preferences.clear()),
    notInterested: (ids) => then(i.preferences.notInterested(ids)),
    hideBrand: (brands) => then(i.preferences.hideBrand(brands)),
  };
};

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
