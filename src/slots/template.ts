import type { Attrs } from "../core/types";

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
