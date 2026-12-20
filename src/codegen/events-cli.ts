// The `bivrotha-events` command (bin/bivrotha-events.mjs): a thin alias of the CLI's generator,
// `bivrotha generate --live --format ts-augment`. Node APIs are passed in, so this module stays
// loadable anywhere and the command is testable.
import {
  eventMapSource,
  fromBundle,
  fromRegistry,
  type JsonSchema,
  type RegistryRow,
  registryBundle,
  TRAITS_TITLE,
} from "./index";

export interface EventsCliDeps {
  env: Record<string, string | undefined>;
  /** Runs a command. `inherit` shows its output; status null means it could not be started. */
  spawn(cmd: string, args: string[], inherit: boolean): { status: number | null; stdout: string };
  read(path: string): string;
  write(path: string, data: string): void;
  out(line: string): void;
  err(line: string): void;
  fetch?: typeof fetch;
}

export const EVENTS_USAGE =
  "usage: bivrotha-events <schemas.json | --api> [out.ts] [--register[=pkg,pkg] | --no-register] [--profile name]";

/** Ways to start the CLI: on PATH (node_modules/.bin under npx), else through npx without installing. */
const LAUNCHERS: [string, string[]][] = [
  ["bivrotha", []],
  ["npx", ["--no-install", "bivrotha"]],
];

interface Login {
  cmd: string;
  pre: string[];
  apiUrl?: string;
  org?: string | null;
  token?: string;
}

/** The CLI's login (`bivrotha auth token --json`) and how it was started; undefined when no CLI answers. */
function cliLogin(d: EventsCliDeps, profileArgs: string[]): Login | undefined {
  for (const [cmd, pre] of LAUNCHERS) {
    const r = d.spawn(cmd, [...pre, "auth", "token", "--json", ...profileArgs], false);
    if (r.status !== 0) continue;
    try {
      return { cmd, pre, ...(JSON.parse(r.stdout) as Omit<Login, "cmd" | "pre">) };
    } catch {
      // not the CLI's answer: try the next way to start it
    }
  }
  return undefined;
}

/**
 * Runs `bivrotha-events` and returns the exit code (0 ok, 1 failed, 2 usage or no credentials).
 * `--api` reads the tracking-plan bundle (the vocabulary's events are typed too): credentials are
 * BIVROTHA_TOKEN and BIVROTHA_ORG, else the CLI's login. When the CLI answered, it writes the file
 * itself (one generator); otherwise this module does, from BIVROTHA_API_URL (default
 * https://app.bivrotha.com). A saved file is a bundle or a saved GET /schemas response.
 */
export async function eventsCli(argv: string[], d: EventsCliDeps): Promise<number> {
  let api = false;
  let profile: string | undefined;
  let register = ["@bivrotha/sdk"];
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--api" || a === "--live") api = true;
    else if (a === "--no-register") register = [];
    else if (a === "--register") register = ["@bivrotha/sdk"];
    else if (a.startsWith("--register=")) register = a.slice(11).split(",").filter(Boolean);
    else if (a === "--profile") profile = argv[++i];
    else if (a.startsWith("--profile=")) profile = a.slice(10);
    else if (a.startsWith("-")) {
      d.err(EVENTS_USAGE);
      return 2;
    } else pos.push(a);
  }
  const src = api ? undefined : pos[0];
  const out = (api ? pos[0] : pos[1]) ?? "bivrotha-events.ts";
  let schemas: JsonSchema[];
  if (api) {
    d.err("bivrotha-events is now: bivrotha generate --api --format ts-augment");
    const { BIVROTHA_TOKEN: token, BIVROTHA_ORG: org, BIVROTHA_API_URL: base } = d.env;
    const profileArgs = profile ? ["--profile", profile] : [];
    const login = token && org && !profile ? undefined : cliLogin(d, profileArgs);
    // A CLI that answers `auth token` has the generator: hand over, so there is one code path.
    // A path without an extension would be a directory to it, so that case stays here.
    if (login && /\.[A-Za-z0-9]+$/.test(out)) {
      const reg = register.length ? `--register=${register.join(",")}` : "--no-register";
      const args = ["generate", "--api", "--format=ts-augment", `--out=${out}`, reg];
      return d.spawn(login.cmd, [...login.pre, ...args, ...profileArgs], true).status ?? 1;
    }
    const creds = login
      ? { token: login.token, org: login.org ?? undefined, base: base ?? login.apiUrl }
      : { token, org, base };
    if (!creds.token || !creds.org) {
      d.err("run `bivrotha login` (npm i -D @bivrotha/cli) or set BIVROTHA_TOKEN and BIVROTHA_ORG");
      return 2;
    }
    try {
      schemas = await registryBundle({
        token: creds.token,
        org: creds.org,
        base: creds.base,
        ...(d.fetch ? { fetch: d.fetch } : {}),
      });
    } catch (e) {
      d.err(e instanceof Error ? e.message : String(e));
      return 1;
    }
  } else if (src) {
    const saved: unknown = JSON.parse(d.read(src));
    const body = saved as { $defs?: unknown; schemas?: unknown; items?: unknown };
    if (!Array.isArray(saved) && body.$defs) schemas = fromBundle(saved);
    else {
      const found = Array.isArray(saved) ? saved : (body.schemas ?? body.items ?? []);
      schemas = fromRegistry(found as (RegistryRow | JsonSchema)[]);
    }
  } else {
    d.err(EVENTS_USAGE);
    return 2;
  }
  d.write(out, eventMapSource(schemas, "Events", { register }));
  const names = new Set(schemas.map((s) => s.title).filter((t) => t !== TRAITS_TITLE));
  d.out(`wrote ${out} (${names.size} events)`);
  return 0;
}
