import type { Attrs, SlotConfig } from "../core/types";
import type { RecItem, RecommendOpts } from "../features/index";

/**
 * Server-driven recommendation slots (WEB-17). Markup:
 *
 * <div data-bv-slot="home-top" data-bv-candidates="sku1,sku2,sku3" data-bv-limit="4">
 *   <h3 data-bv-title></h3>
 *   <template><a href="/p/{id}"><span data-bv-field="name"></span></a></template>
 *   <p>Fallback content, kept when there is no consent or no result.</p>
 * </div>
 *
 * The remote config `slots[name]` can disable a slot, set its title, limit and candidates, so the
 * strategy changes without a release. Values are written with textContent and attribute setters only;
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

async function fillOne(el: Element, deps: Deps, o: SlotOptions): Promise<void> {
  const name = el.getAttribute("data-bv-slot") ?? "";
  const rc = deps.config()?.[name] ?? {};
  if (rc.enabled === false) {
    (el as HTMLElement).hidden = true;
    return;
  }
  const candidates =
    rc.candidates ??
    (el.getAttribute("data-bv-candidates") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  if (!candidates.length) return;
  const limit = rc.limit ?? (Number(el.getAttribute("data-bv-limit")) || 6);
  const recs = await deps.recommend({ candidateIds: candidates, limit });
  if (!recs.length) return; // keep the fallback content
  const details = o.lookup ? await o.lookup(recs.map((r) => r.id)) : {};
  const items = recs.map((r) => ({ ...details[r.id], ...r }));
  const title = el.querySelector("[data-bv-title]");
  if (title && rc.title) title.textContent = rc.title;
  if (o.render) o.render(el, items, name);
  else {
    const tpl = el.querySelector("template");
    if (!tpl) return;
    for (const c of [...el.children]) if (c !== tpl && c !== title) c.remove();
    el.append(renderTemplate(tpl, items));
  }
  el.setAttribute("data-bv-filled", "");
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
