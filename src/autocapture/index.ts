import type { AutocaptureRules } from "../core/types";

// Each capture is its own function so unused ones tree-shake.
// Privacy rules: input values and text content are never read; query strings are stripped from hrefs;
// password and payment fields and anything under `[data-bv-no-capture]` are never captured.
export type TrackFn = (name: string, attrs?: Record<string, unknown>) => void;
export type Stop = () => void;
export type AutocaptureOptions = AutocaptureRules;

const listen = (t: EventTarget, type: string, fn: (e: Event) => void, opts?: object): Stop => {
  t.addEventListener(type, fn, opts);
  return () => t.removeEventListener(type, fn, opts);
};

/** Always denied, whatever the rules say. */
const SENSITIVE =
  '[data-bv-no-capture],input[type=password],[autocomplete^="cc-"],[autocomplete$="password"],[data-stripe],[data-braintree-name]';

/** Whether `el` may be captured under the allow/deny lists (deny wins; an element inside a denied one is denied). */
export function capturable(
  el: Element,
  rules: Pick<AutocaptureRules, "allow" | "deny"> = {},
): boolean {
  const deny = [SENSITIVE, ...(rules.deny ?? [])].join(",");
  try {
    if (el.closest(deny)) return false;
    if (rules.allow?.length) return !!el.closest(rules.allow.join(","));
  } catch {
    return false; // an invalid selector from config fails closed
  }
  return true;
}

/** page_view on load and on SPA navigations (pushState, replaceState with a new path, popstate, hashchange). */
export function pageViews(track: TrackFn): Stop {
  let last = "";
  const emit = () => {
    const at = location.pathname + location.hash;
    if (at === last) return; // replaceState of query params alone is not a navigation
    last = at;
    track("page_view", { path: location.pathname, title: document.title });
  };
  const push = history.pushState;
  const replace = history.replaceState;
  history.pushState = function (...a: Parameters<History["pushState"]>) {
    push.apply(this, a);
    emit();
  };
  history.replaceState = function (...a: Parameters<History["replaceState"]>) {
    replace.apply(this, a);
    emit();
  };
  const offPop = listen(window, "popstate", emit);
  const offHash = listen(window, "hashchange", emit);
  emit();
  return () => {
    history.pushState = push;
    history.replaceState = replace;
    offPop();
    offHash();
  };
}

export function clicks(track: TrackFn, rules: AutocaptureRules = {}): Stop {
  return listen(
    document,
    "click",
    (e) => {
      const target = e.target as Element | null;
      const el = target?.closest?.("a,button,[data-bvr],[role=button],input[type=submit]");
      if (!el || !target || !capturable(target, rules)) return;
      const a = el as HTMLAnchorElement;
      track("click", {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        name: el.getAttribute("data-bvr") || undefined,
        // path only: query strings often carry identifiers
        href: a.href ? new URL(a.href, location.href).pathname : undefined,
      });
    },
    { capture: true },
  );
}

export function forms(track: TrackFn, rules: AutocaptureRules = {}): Stop {
  return listen(
    document,
    "submit",
    (e) => {
      const f = e.target as HTMLFormElement;
      if (!capturable(f, rules)) return;
      track("form_submit", { id: f.id || undefined, name: f.getAttribute?.("name") || undefined });
    },
    { capture: true },
  );
}

/** Fires once per 25/50/75/100% milestone per page. */
export function scrollDepth(track: TrackFn): Stop {
  const seen = new Set<number>();
  return listen(
    window,
    "scroll",
    () => {
      const de = document.documentElement;
      const max = de.scrollHeight - innerHeight;
      const pct = max <= 0 ? 100 : ((scrollY / max) * 100) | 0;
      for (const m of [25, 50, 75, 100]) {
        if (pct >= m && !seen.has(m)) {
          seen.add(m);
          track("scroll_depth", { percent: m });
        }
      }
    },
    { passive: true },
  );
}

/** All on by default; set a key to false to disable it. `allow` / `deny` are CSS selector lists. */
export function autocapture(track: TrackFn, o: AutocaptureRules = {}): Stop {
  const stops: Stop[] = [];
  if (o.pageView !== false) stops.push(pageViews(track));
  if (o.click !== false) stops.push(clicks(track, o));
  if (o.form !== false) stops.push(forms(track, o));
  if (o.scroll !== false) stops.push(scrollDepth(track));
  return () => {
    for (const s of stops) s();
  };
}
