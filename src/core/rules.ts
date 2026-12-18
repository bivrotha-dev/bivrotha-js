import type { Attrs, RemoteConfig } from "./types";

/** 'affinity:*' style glob: '*' matches any run of characters. */
export function globMatch(pattern: string, s: string): boolean {
  const re = pattern
    .split("*")
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${re}$`).test(s);
}

export const matchAny = (patterns: string[] | undefined, s: string): boolean =>
  !!patterns?.some((p) => globMatch(p, s));

/** Stable 0..1 bucket (FNV-1a 32) so sampling is sticky per visitor and event. */
export function unit(...parts: string[]): number {
  let h = 0x811c9dc5;
  for (const ch of parts.join("\u0000")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 2 ** 32;
}

/** True if `version` is listed exactly or under a listed prefix ("0.1" kills 0.1.x). */
export const versionKilled = (version: string, list: string[] | undefined): boolean =>
  !!list?.some((v) => version === v || version.startsWith(`${v}.`));

/** Removes dotted attribute paths; '*' matches any one key at that level. Returns a copy. */
export function redact(attrs: Attrs, paths: string[] | undefined): Attrs {
  if (!paths?.length) return attrs;
  // JSON round trip, not structuredClone: attributes are sent as JSON anyway and may hold functions.
  const out = JSON.parse(JSON.stringify(attrs)) as Attrs;
  for (const p of paths) strip(out, p.split("."));
  return out;
}

function strip(obj: unknown, parts: string[]): void {
  if (!obj || typeof obj !== "object") return;
  const [head, ...rest] = parts;
  if (head === undefined) return;
  const rec = obj as Record<string, unknown>;
  for (const k of head === "*" ? Object.keys(rec) : [head]) {
    if (!(k in rec)) continue;
    if (rest.length === 0) Reflect.deleteProperty(rec, k);
    else strip(rec[k], rest);
  }
}

/**
 * Why an event must not be sent under this config, or null to send it.
 * Order: property kill, SDK version kill, event kill, allow list, deny list, sampling.
 */
export function rejectReason(
  cfg: RemoteConfig,
  name: string,
  sdkVersion: string,
  visitor: string,
  localRate = 1,
): string | null {
  if (cfg.enabled === false) return "property_disabled";
  if (versionKilled(sdkVersion, cfg.disabledSdkVersions)) return "sdk_version_disabled";
  if (matchAny(cfg.disabledEvents, name)) return "event_disabled";
  if (cfg.allowEvents?.length && !matchAny(cfg.allowEvents, name)) return "not_allowed";
  if (matchAny(cfg.denyEvents, name)) return "denied";
  // Consent events are never sampled out: they change what may be stored.
  if (name.startsWith("consent.")) return null;
  const per = cfg.sampling?.events?.[name];
  // Per-event rates bucket by visitor+event; the visitor rate keeps a visitor's whole stream together.
  if (per !== undefined) return per < 1 && unit(visitor, name) >= per ? "sampled" : null;
  const rate = cfg.sampling?.default ?? localRate;
  return rate < 1 && unit(visitor) >= rate ? "sampled" : null;
}
