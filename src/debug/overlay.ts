import type { WireEvent } from "../core/types";

/** What the overlay reads from an instance. */
export interface OverlaySource {
  onSent(fn: (events: WireEvent[], requestId?: string) => void): () => void;
  consent(): Record<string, string>;
  config(): unknown;
  getAnonymousId(): string;
  flags(): Promise<Record<string, string>>;
  profile(): Promise<Record<string, unknown>>;
  /** Test mode: the panel carries a fixed TEST MODE badge. */
  test?: boolean;
  /** `debugOverlay.traceLinks`: the debugger's address (RemoteConfig.debuggerUrl); event rows link to it. */
  traceUrl?: () => string | undefined;
}

/** `<debugger>?event=<id>`, only for an http(s) address: the remote config is not trusted as a link. */
export function traceLink(base: string | undefined, eventId: string): string | undefined {
  if (!base || !eventId) return undefined;
  try {
    const u = new URL(base);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    u.searchParams.set("event", eventId);
    return u.toString();
  } catch {
    return undefined;
  }
}

// Defined in ./index so the full entry can ask without loading this module (it stays a lazy chunk).
export { overlayRequested } from "./index";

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
.r{margin:0 10px 4px;white-space:pre-wrap;word-break:break-all}.r button{float:none;margin:0 0 0 6px;padding:0 4px}
button{float:right;margin:6px;background:#333;color:#eee;border:0;border-radius:4px;cursor:pointer}
</style><div class="p" role="region" aria-label="Bivrotha debug"><button type="button" aria-label="Close">×</button>${src.test ? '<span class="t">TEST MODE</span>' : ""}
<h4>Consent</h4><pre id="c"></pre><h4>Anonymous id</h4><pre id="a"></pre><h4>Flags</h4><pre id="f"></pre>
<h4>Profile</h4><pre id="pr"></pre><h4>Events sent</h4><div id="e"></div><h4>Remote config</h4><pre id="rc"></pre></div>`;
  const $ = (id: string) => root.getElementById(id) as HTMLElement;
  const sent: { line: string; id: string; eventId: string }[] = [];
  const json = (v: unknown) => JSON.stringify(v, null, 1);
  const refresh = () => {
    $("c").textContent = json(src.consent());
    $("a").textContent = src.getAnonymousId();
    $("rc").textContent = json(src.config());
    const rows = $("e");
    rows.textContent = sent.length ? "" : "(none yet)";
    for (const r of sent) {
      const row = document.createElement("div");
      row.className = "r";
      const href = traceLink(src.traceUrl?.(), r.eventId);
      if (href) {
        const a = document.createElement("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.style.color = "inherit";
        a.textContent = r.line;
        row.append(a);
      } else row.textContent = r.line;
      if (r.id) {
        const copy = document.createElement("button");
        copy.type = "button";
        copy.textContent = `id ${r.id.slice(0, 8)} copy`;
        copy.title = r.id;
        copy.addEventListener("click", () => void navigator.clipboard?.writeText(r.id));
        row.append(copy);
      }
      rows.append(row);
    }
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
  const off = src.onSent((events, requestId = "") => {
    for (const e of events)
      sent.unshift({
        line: `${e.occurredAt.slice(11, 19)} ${e.eventName} ${json(e.attributes)}`,
        id: requestId,
        eventId: e.eventId,
      });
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
