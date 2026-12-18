import type { Attrs, SlotConfig } from "../core/types";
import type { InAppMessage, RecItem, RecommendOpts } from "../features/index";

/**
 * Server-driven slots (WEB-17): recommendations or messages. Recommendation markup:
 *
 * <div data-bv-slot="home-top" data-bv-candidates="sku1,sku2,sku3" data-bv-limit="4">
 *   <h3 data-bv-title></h3>
 *   <template><a href="/p/{id}"><span data-bv-field="name"></span></a></template>
 *   <p>Fallback content, kept when there is no consent or no result.</p>
 * </div>
 *
 * The remote config `slots[name]` can disable a slot, set its title, limit, candidates, server
 * `slot`, `strategy`, `catalog`, `itemId`, `filters` and `rules`, so the strategy changes without a
 * release. Without candidates or strategy the slot name is sent as the server-side slot, so
 * `<div data-bv-slot="for_you">` works once a `for_you` slot is defined on the server.
 * A message slot (`type: "message"` in the remote config, or
 * `data-bv-slot-type="message"`) fills the same template once with the remote `message` content
 * ({title}, {body}, {url}, {image}, {cta}), or with the newest unread in-app message when `inbox`
 * is set (marked read once shown); with neither, the fallback stays. Values are written with textContent and attribute setters only;
 * `on*` attributes and non-http(s) URLs are never produced.
 */
export interface SlotOptions {
  /** Item details by id (name, price, url, image…), e.g. from your catalog API. Default: id and score only. */
  lookup?: (ids: string[]) => Promise<Record<string, Attrs>>;
  /** Full control over rendering; replaces the template. */
  render?: (el: Element, items: (RecItem & Attrs)[], slot: string) => void;
}

interface Deps {
  recommend(o: RecommendOpts): Promise<RecItem[]>;
  track(name: string, attrs?: Attrs): void;
  config(): Record<string, SlotConfig> | undefined;
  /** In-app messages (message slots with `inbox`); absent = inbox slots keep their fallback. */
  messages?: {
    list(o?: { limit?: number }): Promise<InAppMessage[]>;
    markRead(ids: string[]): Promise<number>;
  };
}

const URL_ATTRS = new Set(["href", "src", "action", "formaction", "poster", "srcset"]);

/** A whole-value placeholder ("{url}") is inserted raw (then scheme-checked); inside text it is URL-encoded. */
const fill = (s: string, item: Attrs) => {
  const whole = /^\{(\w+)\}$/.exec(s);
  if (whole) return String(item[whole[1] as string] ?? "");
  return s.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(String(item[k] ?? "")));
};

/** Copies the template once per item, substituting `{field}` in attributes and `[data-bv-field]` text. */
export function renderTemplate(tpl: HTMLTemplateElement, items: Attrs[]): DocumentFragment {
  const out = document.createDocumentFragment();
  for (const item of items) {
    const frag = tpl.content.cloneNode(true) as DocumentFragment;
    for (const el of frag.querySelectorAll("*")) {
      for (const a of [...el.attributes]) {
        if (a.name.startsWith("on")) {
          el.removeAttribute(a.name);
          continue;
        }
        if (!a.value.includes("{")) continue;
        const v = fill(a.value, item);
        // browsers ignore tabs/newlines inside a scheme ("java\tscript:"), so test the squeezed value
        // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
        const sq = v.replace(/[\u0000-\u0020]/g, "");
        if (URL_ATTRS.has(a.name) && /^[a-z][a-z0-9+.-]*:/i.test(sq) && !/^https?:/i.test(sq))
          el.removeAttribute(a.name);
        else el.setAttribute(a.name, v);
      }
      const f = el.getAttribute("data-bv-field");
      if (f) el.textContent = String(item[f] ?? "");
    }
    for (const child of frag.children) child.setAttribute("data-bv-item", String(item.id ?? ""));
    out.append(frag);
  }
  return out;
}

/** Writes items into the slot (custom render, else the template), then marks it filled. */
function paint(
  el: Element,
  items: Attrs[],
  name: string,
  title: string | undefined,
  o: SlotOptions,
): boolean {
  const h = el.querySelector("[data-bv-title]");
  if (h && title) h.textContent = title;
  if (o.render) o.render(el, items as (RecItem & Attrs)[], name);
  else {
    const tpl = el.querySelector("template");
    if (!tpl) return false;
    for (const c of [...el.children]) if (c !== tpl && c !== h) c.remove();
    el.append(renderTemplate(tpl, items));
  }
  el.setAttribute("data-bv-filled", "");
  return true;
}

async function fillMessage(el: Element, rc: SlotConfig, name: string, deps: Deps, o: SlotOptions) {
  let msg: Attrs | undefined = rc.message && { id: rc.message.id ?? name, ...rc.message };
  let unread: InAppMessage | undefined;
  if (rc.inbox && deps.messages) {
    const all = await deps.messages.list({ limit: 20 });
    const want = typeof rc.inbox === "string" ? rc.inbox : undefined;
    unread = all.find((m) => !want || m.template === want);
    if (unread) msg = { ...msg, ...(unread as unknown as Attrs) };
  }
  if (!msg || !paint(el, [msg], name, rc.title, o)) return; // keep the fallback content
  if (unread) await deps.messages?.markRead([unread.id]);
  deps.track("slot_viewed", { slot: name, type: "message", items: [String(msg.id)] });
}

/** Builds the recommend request for a slot (remote config over markup); null = nothing to ask. */
export function slotRequest(el: Element, rc: SlotConfig, name: string): RecommendOpts | null {
  const attr = (a: string) => el.getAttribute(a) || undefined;
  const candidates =
    rc.candidates ??
    (attr("data-bv-candidates") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const strategy = rc.strategy ?? attr("data-bv-strategy");
  const slot =
    rc.slot ?? attr("data-bv-server-slot") ?? (candidates.length || strategy ? undefined : name);
  const o: RecommendOpts = {
    limit: rc.limit ?? (Number(attr("data-bv-limit")) || 6),
    ...(candidates.length ? { candidateIds: candidates } : {}),
    ...(slot ? { slot } : {}),
    ...(strategy ? { strategy } : {}),
  };
  const catalog = rc.catalog ?? attr("data-bv-catalog");
  const itemId = rc.itemId ?? attr("data-bv-item-id");
  if (catalog) o.catalog = catalog;
  if (itemId) o.itemId = itemId;
  if (rc.filters) o.filters = rc.filters;
  if (rc.rules) o.rules = rc.rules;
  return o.candidateIds || o.slot || o.strategy ? o : null;
}

async function fillOne(el: Element, deps: Deps, o: SlotOptions): Promise<void> {
  const name = el.getAttribute("data-bv-slot") ?? "";
  const rc = deps.config()?.[name] ?? {};
  if (rc.enabled === false) {
    (el as HTMLElement).hidden = true;
    return;
  }
  if ((rc.type ?? el.getAttribute("data-bv-slot-type")) === "message")
    return fillMessage(el, rc, name, deps, o);
  const req = slotRequest(el, rc, name);
  if (!req) return;
  const recs = await deps.recommend(req);
  if (!recs.length) return; // keep the fallback content
  const details = o.lookup ? await o.lookup(recs.map((r) => r.id)) : {};
  const items = recs.map((r) => ({ ...details[r.id], ...r }));
  if (!paint(el, items, name, rc.title, o)) return;
  deps.track("slot_viewed", { slot: name, items: items.map((i) => i.id) });
}

/** Fills every unfilled `[data-bv-slot]` under `root`, and reports clicks on filled items. */
export function slots(deps: Deps, o: SlotOptions = {}, root: ParentNode = document) {
  const run = (under: ParentNode = root) =>
    Promise.all(
      [...under.querySelectorAll("[data-bv-slot]:not([data-bv-filled])")].map((el) =>
        fillOne(el, deps, o).catch(() => {}),
      ),
    ).then(() => {});
  const onClick = (e: Event) => {
    const item = (e.target as Element | null)?.closest?.("[data-bv-item]");
    const slot = item?.closest("[data-bv-slot]");
    if (item && slot)
      deps.track("slot_clicked", {
        slot: slot.getAttribute("data-bv-slot"),
        item: item.getAttribute("data-bv-item"),
      });
  };
  document.addEventListener("click", onClick, { capture: true });
  return { run, stop: () => document.removeEventListener("click", onClick, { capture: true }) };
}
