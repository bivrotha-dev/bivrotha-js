import type { Diagnostics, WireEvent } from "../core/types";

/** What the overlay reads from an instance. */
export interface OverlaySource {
  onSent(fn: (events: WireEvent[], requestId?: string) => void): () => void;
  consent(): Record<string, string>;
  config(): unknown;
  getAnonymousId(): string;
  flags(): Promise<Record<string, string>>;
  profile(): Promise<Record<string, unknown>>;
  /** The same read as `diagnostics()`, so the panel and the API agree. */
  diagnostics?(): Diagnostics;
  /** Test mode: the panel carries a fixed TEST MODE badge. */
  test?: boolean;
  /** `debugOverlay.traceLinks`: the debugger's address (RemoteConfig.debuggerUrl); event rows link to it. */
  traceUrl?: (() => string | undefined) | undefined;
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

type Rule = [selector: string, declarations: Record<string, string>];

// One table drives both ways of styling the panel: a constructable stylesheet (needs neither
// `style-src 'unsafe-inline'` nor a Trusted Types policy) and, where a browser has none, CSSOM
// `style.setProperty` on each element (also allowed under a strict `style-src`).
const RULES: Record<string, Rule> = {
  host: [":host", { all: "initial" }],
  p: [
    ".p",
    {
      position: "fixed",
      right: "8px",
      bottom: "8px",
      width: "380px",
      "max-height": "60vh",
      overflow: "auto",
      "z-index": "2147483647",
      background: "#111",
      color: "#eee",
      font: "12px/1.4 ui-monospace,monospace",
      "border-radius": "6px",
      "box-shadow": "0 4px 16px #0008",
    },
  ],
  h: [".h", { margin: "8px 10px 4px", "font-size": "12px", "font-weight": "700", color: "#9cf" }],
  pre: [
    ".pre",
    { margin: "0 10px 8px", "white-space": "pre-wrap", "word-break": "break-all", font: "inherit" },
  ],
  t: [
    ".t",
    {
      margin: "6px",
      padding: "1px 6px",
      display: "inline-block",
      background: "#c60",
      color: "#fff",
      "font-weight": "700",
      "border-radius": "4px",
    },
  ],
  r: [".r", { margin: "0 10px 4px", "white-space": "pre-wrap", "word-break": "break-all" }],
  b: [
    ".b",
    {
      float: "right",
      margin: "6px",
      background: "#333",
      color: "#eee",
      border: "0",
      "border-radius": "4px",
      cursor: "pointer",
    },
  ],
  cb: [".cb", { float: "none", margin: "0 0 0 6px", padding: "0 4px" }],
};

const decls = (d: Record<string, string>) =>
  Object.entries(d)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
const cssText = () =>
  Object.values(RULES)
    .map(([sel, d]) => `${sel}{${decls(d)}}`)
    .join("");

function canAdopt(root: ShadowRoot): boolean {
  return (
    typeof CSSStyleSheet !== "undefined" &&
    typeof CSSStyleSheet.prototype.replaceSync === "function" &&
    "adoptedStyleSheets" in root
  );
}

/**
 * Debug panel: status (queue, last send, last error with its request id), events sent (newest first), consent, anonymous id, flags, profile features and the
 * remote config. Built with createElement and textContent only (no HTML sink, so no Trusted Types
 * policy) and styled without an inline `<style>` (no `style-src 'unsafe-inline'`). It reads nothing
 * the SDK has not already fetched under consent, and sends nothing.
 */
export function mountOverlay(src: OverlaySource, max = 50): () => void {
  const host = document.createElement("div");
  host.setAttribute("data-bv-debug", "");
  const root = host.attachShadow({ mode: "open" });
  let adopted = false;
  if (canAdopt(root)) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(cssText());
      root.adoptedStyleSheets = [sheet];
      adopted = true;
    } catch {
      // fall back to CSSOM below
    }
  }
  const styled = <T extends HTMLElement>(el: T, ...names: string[]): T => {
    for (const n of names) {
      el.classList.add(n);
      if (!adopted)
        for (const [k, v] of Object.entries(RULES[n]?.[1] ?? {})) el.style.setProperty(k, v);
    }
    return el;
  };
  if (!adopted) host.style.setProperty("all", "initial");
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string[] = [],
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const el = styled(document.createElement(tag), ...cls);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const panel = make("div", ["p"]);
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "Bivrotha debug");
  const closeBtn = make("button", ["b"], "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");
  panel.append(closeBtn);
  if (src.test) panel.append(make("span", ["t"], "TEST MODE"));
  const slots: Record<string, HTMLElement> = {};
  for (const [id, title, tag] of [
    ["st", "Status", "pre"],
    ["c", "Consent", "pre"],
    ["a", "Anonymous id", "pre"],
    ["f", "Flags", "pre"],
    ["pr", "Profile", "pre"],
    ["e", "Events sent", "div"],
    ["rc", "Remote config", "pre"],
  ] as const) {
    const body = tag === "pre" ? make("pre", ["pre"]) : make("div");
    body.id = id;
    slots[id] = body;
    panel.append(make("h4", ["h"], title), body);
  }
  root.append(panel);
  const $ = (id: string) => slots[id] as HTMLElement;
  const sent: { line: string; id: string; eventId: string }[] = [];
  const json = (v: unknown) => JSON.stringify(v, null, 1);
  const refresh = () => {
    const d = src.diagnostics?.();
    $("st").textContent = d
      ? json({
          queue: d.queue,
          lastSend: d.lastSend ?? null,
          lastError: d.lastError ?? null,
          online: d.online,
          config: d.config,
        })
      : "";
    $("c").textContent = json(src.consent());
    $("a").textContent = src.getAnonymousId();
    $("rc").textContent = json(src.config());
    const rows = $("e");
    rows.textContent = sent.length ? "" : "(none yet)";
    for (const r of sent) {
      const row = make("div", ["r"]);
      const href = traceLink(src.traceUrl?.(), r.eventId);
      if (href) {
        const a = document.createElement("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.style.setProperty("color", "inherit");
        a.textContent = r.line;
        row.append(a);
      } else row.textContent = r.line;
      if (r.id) {
        const copy = make("button", ["b", "cb"], `id ${r.id.slice(0, 8)} copy`);
        copy.type = "button";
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
  closeBtn.addEventListener("click", close);
  document.body.append(host);
  refresh();
  return close;
}
