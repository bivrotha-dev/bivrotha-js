/**
 * Batch-level defaults (EV-20): the fields every event of one flush shares are sent once, in
 * `defaults`, and the events keep only what differs. The edge fills each event's gaps from
 * `defaults` (POST /v1/batch), so the batch means the same as the long form, which stays valid:
 * disk-queued batches written by an older SDK and the long form of other senders are unchanged.
 */

/** Fields merged one level deep: a sub-key moves to `defaults` when it is present and equal in every event. */
const MERGED = ["context", "subject", "provenance"] as const;
/** Fields moved whole, when present and equal in every event. */
const WHOLE = ["purposes", "consentRef"] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export interface WireBatch {
  events: Record<string, unknown>[];
  defaults: Record<string, unknown>;
}

/**
 * The body of one POST /v1/batch: `defaults` holds the fields identical across the whole batch
 * (a single event hoists nothing) plus one `sentAt`, the client clock at send time; `events` drop
 * the hoisted fields. `sentAt` lets the edge remove the clock skew from every `occurredAt`.
 */
export function toWireBatch(batch: readonly object[], sentAt: string): WireBatch {
  const events = batch.map((e) => ({ ...e }) as Record<string, unknown>);
  const defaults: Record<string, unknown> = { sentAt };
  if (events.length < 2) return { events, defaults };

  for (const key of WHOLE) {
    const first = events[0]?.[key];
    if (first !== undefined && events.every((e) => same(e[key], first))) {
      defaults[key] = first;
      for (const e of events) delete e[key];
    }
  }
  for (const key of MERGED) {
    const first = events[0]?.[key];
    if (!isObject(first) || !events.every((e) => isObject(e[key]))) continue;
    const shared: Record<string, unknown> = {};
    const part = (e: Record<string, unknown>) => e[key] as Record<string, unknown>;
    for (const sub of Object.keys(first)) {
      const everywhere = events.every((e) => sub in part(e) && same(part(e)[sub], first[sub]));
      if (everywhere) shared[sub] = first[sub];
    }
    if (Object.keys(shared).length === 0) continue;
    defaults[key] = shared;
    for (const e of events) {
      const rest = { ...part(e) };
      for (const sub of Object.keys(shared)) delete rest[sub];
      if (Object.keys(rest).length) e[key] = rest;
      else delete e[key];
    }
  }
  return { events, defaults };
}
