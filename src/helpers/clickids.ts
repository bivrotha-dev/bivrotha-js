/** Query parameters ad platforms append to a landing URL. */
export const CLICK_ID_PARAMS = [
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "fbclid",
  "msclkid",
  "ttclid",
  "twclid",
  "li_fat_id",
  "epik",
  "rdt_cid",
  "sccid",
] as const;

export type ClickIds = Partial<Record<(typeof CLICK_ID_PARAMS)[number], string>>;
export interface ClickIdRecord {
  /** Ids of the first landing that had any. */
  first: ClickIds;
  /** Ids of the latest landing that had any. */
  last: ClickIds;
  /** ms epoch of the latest capture. */
  at: number;
}
/** `localStorage`, or anything shaped like it. */
export type ClickIdStore = Pick<Storage, "getItem" | "setItem">;
const KEY = "bvr_clk";
const local = (): ClickIdStore | undefined => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};

/** The click ids in a URL's query string (or the page's). */
export function parseClickIds(url?: string): ClickIds {
  const q = new URLSearchParams(
    url !== undefined
      ? url.split("?")[1]?.split("#")[0]
      : typeof location === "undefined"
        ? ""
        : location.search,
  );
  const out: ClickIds = {};
  for (const p of CLICK_ID_PARAMS) {
    const v = q.get(p);
    if (v) out[p] = v.slice(0, 256);
  }
  return out;
}

/** What `captureClickIds` stored, or null. */
export function getClickIds(store: ClickIdStore | undefined = local()): ClickIdRecord | null {
  try {
    const r = JSON.parse(store?.getItem(KEY) ?? "null");
    return r && typeof r === "object" && r.first && r.last ? (r as ClickIdRecord) : null;
  } catch {
    return null;
  }
}

/**
 * Keeps the click ids of the landing URL (first and last touch) so a later purchase can send them.
 * Call it only for a visitor who agreed to advertising (`loadWhenConsented` or `consentState()`). SSR-safe: null without a page.
 */
export function captureClickIds(
  o: { url?: string; store?: ClickIdStore; now?: number } = {},
): ClickIdRecord | null {
  const ids = parseClickIds(o.url);
  const store = o.store ?? local();
  const held = getClickIds(store);
  if (!Object.keys(ids).length) return held;
  const rec: ClickIdRecord = { first: held?.first ?? ids, last: ids, at: o.now ?? Date.now() };
  try {
    store?.setItem(KEY, JSON.stringify(rec));
  } catch {
    /* storage full or blocked: the record is still returned */
  }
  return rec;
}
