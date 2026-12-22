import type { Stop } from "../autocapture/index";

/** Calls `fn` when at least `threshold` (default 0.5) of `el` is on screen; once unless `once` is false. No-op without IntersectionObserver (server, old browser). */
export function onView(
  el: Element,
  fn: () => void,
  o: { threshold?: number; once?: boolean } = {},
): Stop {
  if (typeof IntersectionObserver === "undefined") return () => {};
  const io = new IntersectionObserver(
    (es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      fn();
      if (o.once !== false) io.disconnect();
    },
    { threshold: o.threshold ?? 0.5 },
  );
  io.observe(el);
  return () => io.disconnect();
}
