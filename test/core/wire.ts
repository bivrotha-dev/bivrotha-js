// The long form of a POST /v1/batch body: what the edge builds by filling each event's gaps from `defaults` (EV-20).
type Obj = Record<string, unknown>;
export function expandBatch(body: { events?: Obj[]; defaults?: Obj }): Obj[] {
  const { sentAt: _s, ...d } = body.defaults ?? {};
  return (body.events ?? []).map((e) => {
    const out: Obj = { ...d, ...e };
    for (const k of ["context", "subject", "provenance"])
      if (d[k] || e[k]) out[k] = { ...(d[k] as Obj), ...(e[k] as Obj) };
    return out;
  });
}
