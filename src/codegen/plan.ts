// The tracking plan as the build tools see it: the *.schema.json files of a directory, and every
// `track("name")` call site of a source tree with its line. The Vite plugin and the lint plugin use
// these, so a build, an editor and `bivrotha generate --check` agree on what a call site is. The
// file system is passed in (`PlanIo`), which keeps this module loadable in any runtime.
import type { JsonSchema } from "./index";

/** Call names looked for when none are given (same default as `bivrotha generate --check`). */
export const DEFAULT_CALLS = ["track", "capture", "logEvent"];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface CallSite {
  name: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
}

/**
 * Every `track("name")`-style call of a source file with its position. A name matches behind any
 * receiver (`this.track`, `bv.track`) and with optional chaining (`a?.track?.("x")`); `calls` adds
 * wrapper names (`analytics.track`, `trackEvent`).
 */
export function trackedCallSites(src: string, calls: string[] = []): CallSite[] {
  const names = [...new Set([...DEFAULT_CALLS, ...calls.map((c) => c.trim()).filter(Boolean)])];
  const alts = names.map((n) => n.split(".").map(esc).join("\\s*\\??\\.\\s*")).join("|");
  const re = new RegExp(
    `(?<![\\w$])(?:${alts})\\s*(?:\\?\\.\\s*)?\\(\\s*["'\`]([A-Za-z0-9_.:-]+)["'\`]`,
    "g",
  );
  const starts: number[] = [0];
  for (let i = src.indexOf("\n"); i !== -1; i = src.indexOf("\n", i + 1)) starts.push(i + 1);
  const out: CallSite[] = [];
  for (const m of src.matchAll(re)) {
    if (!m[1]) continue;
    const at = m.index ?? 0;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= at) lo = mid;
      else hi = mid - 1;
    }
    out.push({ name: m[1], line: lo + 1, column: at - (starts[lo] ?? 0) + 1 });
  }
  return out;
}

/** Read access to a directory tree. */
export interface PlanIo {
  /** Names of the entries of a directory. */
  readdir(dir: string): string[];
  isDir(path: string): boolean;
  read(path: string): string;
}

const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, "")}/${b}`;

/** Every `*.schema.json` of a directory, by file name (the loader of `bivrotha generate <dir>`). */
export function loadSchemaDir(dir: string, io: PlanIo): JsonSchema[] {
  return io
    .readdir(dir)
    .filter((f) => f.endsWith(".schema.json"))
    .sort()
    .map((f) => {
      const p = join(dir, f);
      try {
        return JSON.parse(io.read(p)) as JsonSchema;
      } catch (e) {
        throw new Error(`${p}: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
}

const SRC_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/;
const SKIP_DIR = new Set(["node_modules", ".git", "dist", "build", ".next", ".svelte-kit"]);

/** Source files under a directory (skips node_modules, dist, build output). */
export function sourceFiles(dir: string, io: PlanIo, out: string[] = []): string[] {
  for (const f of io.readdir(dir).sort()) {
    if (SKIP_DIR.has(f)) continue;
    const p = join(dir, f);
    if (io.isDir(p)) sourceFiles(p, io, out);
    else if (SRC_EXT.test(f)) out.push(p);
  }
  return out;
}

export interface UnknownEvent {
  file: string;
  line: number;
  column: number;
  name: string;
}

/** Call sites whose event has no schema, across the source tree `dir`. */
export function checkEvents(
  schemas: JsonSchema[],
  dir: string,
  io: PlanIo,
  calls: string[] = [],
): { sites: number; files: number; unknown: UnknownEvent[] } {
  const known = new Set(schemas.map((s) => s.title));
  const files = sourceFiles(dir, io);
  const unknown: UnknownEvent[] = [];
  let sites = 0;
  for (const file of files)
    for (const s of trackedCallSites(io.read(file), calls)) {
      sites++;
      if (!known.has(s.name)) unknown.push({ file, ...s });
    }
  return { sites, files: files.length, unknown };
}

/**
 * Every tracked call site under `dir` as `{ event, file, line }`, in file then line order. The
 * list `bivrotha schema review` prints per changed event and the one lint rules reuse.
 */
export function eventCallSites(
  dir: string,
  io: PlanIo,
  calls: string[] = [],
): { event: string; file: string; line: number }[] {
  return sourceFiles(dir, io).flatMap((file) =>
    trackedCallSites(io.read(file), calls).map((s) => ({ event: s.name, file, line: s.line })),
  );
}
