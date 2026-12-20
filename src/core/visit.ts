/**
 * The current visit (RC-67): the last item events track() saw, kept in sessionStorage for the length
 * of the tab so recommend() can attach them as `context.events`. Only with personalization consent;
 * nothing here is sent unless recommend() sends it.
 */
export interface VisitEvent {
  type: "viewed" | "added_to_cart" | "saved" | "offer_made" | "searched";
  itemId?: string;
  query?: string;
}

/** How many events the visit keeps. */
export const VISIT_MAX = 20;

const TYPES: Record<string, VisitEvent["type"]> = {
  item_viewed: "viewed",
  product_viewed: "viewed",
  view_item: "viewed",
  item_added: "added_to_cart",
  add_to_cart: "added_to_cart",
  item_saved: "saved",
  offer_made: "offer_made",
  search: "searched",
  searched: "searched",
};

/** The visit event an event stands for, or undefined when it is not one. */
export function visitEvent(
  name: string,
  attrs: Record<string, unknown> = {},
): VisitEvent | undefined {
  const type = TYPES[name];
  if (!type) return undefined;
  const s = (...keys: string[]) => {
    for (const k of keys) {
      const v = attrs[k];
      if (typeof v === "string" && v !== "") return v.slice(0, 256);
    }
    return undefined;
  };
  if (type === "searched") {
    const query = s("query", "q", "search_term");
    return query ? { type, query } : undefined;
  }
  const itemId = s("item_id", "itemId", "product_id", "productId");
  return itemId ? { type, itemId } : undefined;
}

const key = (ns: string) => `${ns}vis`;

/** The visit so far, oldest first; empty without sessionStorage. */
export function readVisit(ns: string): VisitEvent[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(key(ns)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as VisitEvent[]).slice(-VISIT_MAX) : [];
  } catch {
    return [];
  }
}

/** Adds the event to the visit when it is one; the oldest beyond VISIT_MAX fall away. */
export function noteVisit(ns: string, name: string, attrs?: Record<string, unknown>): void {
  const e = visitEvent(name, attrs);
  if (!e) return;
  try {
    sessionStorage.setItem(key(ns), JSON.stringify([...readVisit(ns), e].slice(-VISIT_MAX)));
  } catch {
    // storage blocked: no visit
  }
}

export function clearVisit(ns: string): void {
  try {
    sessionStorage.removeItem(key(ns));
  } catch {
    // nothing kept
  }
}
