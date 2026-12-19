import type { WireEvent } from "../core/types";

/** What the overlay reads from an instance. */
export interface OverlaySource {
  onSent(fn: (events: WireEvent[]) => void): () => void;
  consent(): Record<string, string>;
  config(): unknown;
  getAnonymousId(): string;
  flags(): Promise<Record<string, string>>;
  profile(): Promise<Record<string, unknown>>;
  /** Test mode: the panel carries a fixed TEST MODE badge. */
  test?: boolean;
}

/** True when the page URL carries `bv_debug=1`. */
export const overlayRequested = (href = globalThis.location?.href ?? ""): boolean => {
  try {
    return new URL(href).searchParams.get("bv_debug") === "1";
  } catch {
    return false;
  }
};

/**
 * `?bv_debug=1` panel: events sent (newest first), consent, anonymous id, flags, profile features and
 * the remote config. Rendered in a shadow root with textContent only; it reads nothing the SDK has not
 * already fetched under consent, and sends nothing.
 */
export function mountOverlay(src: OverlaySource, max = 50): () => void {
  const host = document.createElement("div");
  host.setAttribute("data-bv-debug", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
:host{all:initial}
.p{position:fixed;right:8px;bottom:8px;width:380px;max-height:60vh;overflow:auto;z-index:2147483647;
background:#111;color:#eee;font:12px/1.4 ui-monospace,monospace;border-radius:6px;box-shadow:0 4px 16px #0008}
h4{margin:8px 10px 4px;font-size:12px;color:#9cf}pre{margin:0 10px 8px;white-space:pre-wrap;word-break:break-all}
.t{margin:6px;padding:1px 6px;display:inline-block;background:#c60;color:#fff;font-weight:700;border-radius:4px}
button{float:right;margin:6px;background:#333;color:#eee;border:0;border-radius:4px;cursor:pointer}
</style><div class="p" role="region" aria-label="Bivrotha debug"><button type="button" aria-label="Close">×</button>${src.test ? '<span class="t">TEST MODE</span>' : ""}
<h4>Consent</h4><pre id="c"></pre><h4>Anonymous id</h4><pre id="a"></pre><h4>Flags</h4><pre id="f"></pre>
<h4>Profile</h4><pre id="pr"></pre><h4>Events sent</h4><pre id="e"></pre><h4>Remote config</h4><pre id="rc"></pre></div>`;
  const $ = (id: string) => root.getElementById(id) as HTMLElement;
  const sent: string[] = [];
  const json = (v: unknown) => JSON.stringify(v, null, 1);
  const refresh = () => {
    $("c").textContent = json(src.consent());
    $("a").textContent = src.getAnonymousId();
    $("rc").textContent = json(src.config());
    $("e").textContent = sent.join("\n") || "(none yet)";
    src.flags().then(
      (f) => {
        $("f").textContent = json(f);
      },
      (e) => {
        $("f").textContent = String(e);
      },
    );
    src.profile().then(
      (p) => {
        $("pr").textContent = json(p);
      },
      (e) => {
        $("pr").textContent = String(e);
      },
    );
  };
  const off = src.onSent((events) => {
    for (const e of events)
      sent.unshift(`${e.occurredAt.slice(11, 19)} ${e.eventName} ${json(e.attributes)}`);
    sent.length = Math.min(sent.length, max);
    refresh();
  });
  const close = () => {
    off();
    host.remove();
  };
  root.querySelector("button")?.addEventListener("click", close);
  document.body.append(host);
  refresh();
  return close;
}
