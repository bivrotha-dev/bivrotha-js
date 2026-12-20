// The long form of a POST /v1/batch body: what the edge builds by filling each event's gaps from `defaults` (EV-20).
// biome-ignore lint/suspicious/noExplicitAny: tests read any field of an event
type Ev = Record<string, any>;
// biome-ignore lint/suspicious/noExplicitAny: destructured by index in tests
export function expandBatch(body: { events?: Ev[]; defaults?: Ev }): any[] {
  const { sentAt: _s, ...d } = body.defaults ?? {};
  return (body.events ?? []).map((e) => {
    const out: Ev = { ...d, ...e };
    for (const k of ["context", "subject", "provenance"])
      if (d[k] || e[k]) out[k] = { ...d[k], ...e[k] };
    return out;
  });
}
