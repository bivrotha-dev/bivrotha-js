import { capturable, type Stop, type TrackFn } from "../autocapture/index";

// Opt-in captures like the ones in autocapture: query strings and text are never read.
export interface CaptureRules {
  allow?: string[];
  deny?: string[];
}
const onClick = (rules: CaptureRules, fn: (a: HTMLAnchorElement, u: URL) => void): Stop => {
  const h = (e: Event) => {
    const t = e.target as Element | null;
    const a = t?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || !capturable(a, rules)) return;
    try {
      fn(a, new URL(a.href, location.href));
    } catch {
      /* an unparsable href is not a link to track */
    }
  };
  document.addEventListener("click", h, { capture: true });
  return () => document.removeEventListener("click", h, { capture: true });
};

/** `outbound_click` {target_host, path} for a link to another host. `internalHosts` (besides this page's) count as inside. */
export function outboundLinks(
  track: TrackFn,
  o: CaptureRules & { internalHosts?: string[] } = {},
): Stop {
  return onClick(o, (_, u) => {
    if (
      !/^https?:$/.test(u.protocol) ||
      u.host === location.host ||
      o.internalHosts?.includes(u.host)
    )
      return;
    track("outbound_click", { target_host: u.host, path: u.pathname });
  });
}

const FILES = [
  "pdf",
  "zip",
  "csv",
  "xlsx",
  "xls",
  "docx",
  "doc",
  "pptx",
  "ppt",
  "dmg",
  "exe",
  "apk",
  "mp3",
  "mp4",
  "txt",
];
/** `download` {file_id, file_type, path} for a link to one of `extensions` (default: common document, archive and media types). */
export function downloads(track: TrackFn, o: CaptureRules & { extensions?: string[] } = {}): Stop {
  const exts = o.extensions ?? FILES;
  return onClick(o, (_, u) => {
    const file = u.pathname.split("/").pop() ?? "";
    const ext = file.includes(".") ? (file.split(".").pop() ?? "").toLowerCase() : "";
    if (ext && exts.includes(ext))
      track("download", { file_id: file, file_type: ext, path: u.pathname });
  });
}

/**
 * `element_view` {name} once per element of `selector` (default `[data-bv-view]`, its value is the name) when
 * `threshold` (default 0.5) of it is on screen. Elements added later are not watched (call again).
 */
export function elementViews(
  track: TrackFn,
  o: CaptureRules & { selector?: string; threshold?: number } = {},
): Stop {
  if (typeof IntersectionObserver === "undefined") return () => {};
  const io = new IntersectionObserver(
    (es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        track("element_view", {
          name:
            e.target.getAttribute("data-bv-view") || e.target.id || e.target.tagName.toLowerCase(),
        });
      }
    },
    { threshold: o.threshold ?? 0.5 },
  );
  for (const el of document.querySelectorAll(o.selector ?? "[data-bv-view]"))
    if (capturable(el, o)) io.observe(el);
  return () => io.disconnect();
}
