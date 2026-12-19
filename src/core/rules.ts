import type { Attrs, RemoteConfig, SdkStatus, SdkStatusName } from "./types";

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

// ---- version guidance (DX-56) ----

/** Where the guidance is explained; part of every line the SDK logs about it. */
export const STABILITY_URL = "https://bivrotha.com/docs/sdk-stability";

const triple = (v: string): [number, number, number] => {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : [0, 0, 0];
};

/** Orders two semver strings (-1, 0, 1) by number, a prerelease before its release. */
export function compareVersions(a: string, b: string): number {
  const x = triple(a);
  const y = triple(b);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] as number) - (y[i] as number);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  const pa = a.includes("-");
  const pb = b.includes("-");
  return pa === pb ? 0 : pa ? -1 : 1;
}

/** This SDK's standing against `sdkVersions[name]` of the remote config; `ok` when there is no entry. */
export function sdkStatusOf(cfg: RemoteConfig, name: string, version: string): SdkStatus {
  const g = cfg.sdkVersions?.[name];
  const minSupported = g?.minSupported ?? null;
  const recommended = g?.recommended ?? null;
  let status: SdkStatusName = "ok";
  if (minSupported && compareVersions(version, minSupported) < 0) status = "below_min_supported";
  else if (recommended && compareVersions(version, recommended) < 0) status = "update_recommended";
  return { name, version, status, minSupported, recommended };
}

/** Codes already logged by this process (one line per code, however often the config reloads). */
const told = new Set<string>();

/** Forgets what was logged, for tests that load a config again in the same process. */
export const resetSdkVersionNotices = (): void => told.clear();

/**
 * Logs the one line a status calls for: a warning `sdk_below_min_supported` or an info line
 * `sdk_update_recommended`, each once per process, with the entry's message and the stability page.
 * Never stops anything: sending is only stopped by `disabledSdkVersions`.
 */
export function noteSdkVersion(
  cfg: RemoteConfig,
  st: SdkStatus,
  out: { warn(...a: unknown[]): void; info(...a: unknown[]): void },
): void {
  const code =
    st.status === "below_min_supported"
      ? "sdk_below_min_supported"
      : st.status === "update_recommended"
        ? "sdk_update_recommended"
        : undefined;
  if (!code || told.has(code)) return;
  told.add(code);
  const message = cfg.sdkVersions?.[st.name]?.message;
  const need =
    st.status === "below_min_supported"
      ? `${st.name} ${st.version} is older than the oldest supported version ${st.minSupported}`
      : `${st.name} ${st.version} is older than the recommended version ${st.recommended}`;
  const line = `${code}: ${need}.${message ? ` ${message}` : ""} ${STABILITY_URL}`;
  if (st.status === "below_min_supported") out.warn(line);
  else out.info(line);
}
