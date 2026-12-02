// Each capture is its own function so unused ones tree-shake. No form values or text content are read.
export type TrackFn = (name: string, attrs?: Record<string, unknown>) => void;
export type Stop = () => void;

const listen = (t: EventTarget, type: string, fn: (e: Event) => void, opts?: object): Stop => {
  t.addEventListener(type, fn, opts);
  return () => t.removeEventListener(type, fn, opts);
};

/** page_view on load and on SPA navigations (pushState/popstate). */
export function pageViews(track: TrackFn): Stop {
  const emit = () => track("page_view", { path: location.pathname, title: document.title });
  const push = history.pushState;
  history.pushState = function (...a: Parameters<History["pushState"]>) {
    push.apply(this, a);
    emit();
  };
  const off = listen(window, "popstate", emit);
  emit();
  return () => {
    history.pushState = push;
    off();
  };
}

export function clicks(track: TrackFn): Stop {
  return listen(
    document,
    "click",
    (e) => {
      const el = (e.target as Element | null)?.closest?.("a,button,[data-bvr]");
      if (!el) return;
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

export function forms(track: TrackFn): Stop {
  return listen(
    document,
    "submit",
    (e) => {
      const f = e.target as HTMLFormElement;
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

export interface AutocaptureOptions {
  pageView?: boolean;
  click?: boolean;
  form?: boolean;
  scroll?: boolean;
}

/** All on by default; set a key to false to disable it. */
export function autocapture(track: TrackFn, o: AutocaptureOptions = {}): Stop {
  const stops: Stop[] = [];
  if (o.pageView !== false) stops.push(pageViews(track));
  if (o.click !== false) stops.push(clicks(track));
  if (o.form !== false) stops.push(forms(track));
  if (o.scroll !== false) stops.push(scrollDepth(track));
  return () => {
    for (const s of stops) s();
  };
}
