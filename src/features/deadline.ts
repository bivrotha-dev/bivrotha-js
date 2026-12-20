// Edge read deadlines (OP-63): ?timeoutMs=, the client's own abort 50 ms after it, and the timing
// and fallback the edge reports. Kept apart so the features chunk shares one copy.

/** The edge's `Server-Timing: edge;dur=<ms>, engine;dur=<ms>` as numbers. */
export type ServerTiming = { edgeMs: number; engineMs: number };
/** What a read says about how it was served; `fallback: "deadline"` is an empty answer, not "no data". */
export type ReadMeta = { fallback?: "deadline"; serverTiming?: ServerTiming };

/** The query suffix and abort signal for `timeoutMs` (20..3000); a RangeError before any call otherwise. */
export function deadline(ms?: number): { qs: string; signal: AbortSignal | null } {
  if (ms === undefined) return { qs: "", signal: null };
  if (!Number.isInteger(ms) || ms < 20 || ms > 3000)
    throw new RangeError("timeoutMs must be an integer from 20 to 3000");
  return { qs: `&timeoutMs=${ms}`, signal: AbortSignal.timeout(ms + 50) };
}

/** Fallback and Server-Timing of a response. */
export function readMeta(res: Response): ReadMeta {
  const t = res.headers.get("server-timing") ?? "";
  const n = (k: string) => Number(new RegExp(`${k};dur=([\\d.]+)`).exec(t)?.[1]);
  const edgeMs = n("edge");
  const engineMs = n("engine");
  return {
    ...(res.headers.get("x-bivrotha-fallback") === "deadline"
      ? { fallback: "deadline" as const }
      : {}),
    ...(edgeMs >= 0 && engineMs >= 0 ? { serverTiming: { edgeMs, engineMs } } : {}),
  };
}

/** Puts the meta on `target` without making it enumerable (a feature map stays a plain map). */
export function hiddenMeta<T extends object>(target: T, meta: ReadMeta): T & ReadMeta {
  for (const [k, v] of Object.entries(meta))
    Object.defineProperty(target, k, { value: v, configurable: true, writable: true });
  return target as T & ReadMeta;
}
