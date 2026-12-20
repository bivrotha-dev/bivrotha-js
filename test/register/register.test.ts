// Type tests for `Register` (DX-24): a generated file types track(), useTrack(), plugins, flags and
// the Node and React Native clients with no type parameter. Each case compiles a small project
// with the real `tsc` against the packages' sources. The files live in a temp folder, not in this
// one: an augmentation is global to a program and would type every other test.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { eventMapSource, type JsonSchema } from "../../src/codegen/index";

const here = dirname(fileURLToPath(import.meta.url));
const sdk = (path: string) => resolve(here, "../../..", path);
const TSC = resolve(here, "../../node_modules/.bin/tsc");

// The sibling packages are compiled from source. A checkout that holds only this package (its
// public mirror) checks @bivrotha/sdk alone.
type Pkg = "sdk" | "react" | "node" | "mobile";
const SOURCES: Record<Pkg, [name: string, entry: string]> = {
  sdk: ["@bivrotha/sdk", resolve(here, "../../src/index.ts")], // this package, in the monorepo and in its mirror
  react: ["@bivrotha/react", sdk("react/src/index.ts")],
  node: ["@bivrotha/node", sdk("node/src/index.ts")],
  mobile: ["@bivrotha/react-native", sdk("react-native/src/index.ts")],
};
const has = (p: Pkg) => existsSync(SOURCES[p][1]);
/** Packages with a `Register` of their own (React shares the SDK's). */
const PACKAGES = (["sdk", "node", "mobile"] as const).filter(has).map((p) => SOURCES[p][0]);

/** Compiles the files as one project; returns `file(line)` of every error in them, sorted. */
function errors(files: Record<string, string>): string[] {
  const dir = mkdtempSync(join(tmpdir(), "bv-register-"));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const tsconfig = {
      compilerOptions: {
        target: "ES2023",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        types: [],
        lib: ["ES2023", "DOM", "DOM.Iterable"],
        paths: {
          "@bivrotha/sdk/svelte": [resolve(here, "../../src/svelte/index.ts")],
          ...Object.fromEntries(Object.values(SOURCES).map(([name, entry]) => [name, [entry]])),
        },
      },
      files: Object.keys(files),
    };
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(tsconfig));
    const r = spawnSync(TSC, ["-p", dir, "--pretty", "false"], { encoding: "utf8", cwd: dir });
    if (r.error) throw r.error;
    // Only the project's own files count: the packages are compiled from source here, and their
    // internal events ("$exposure", "page_view") are not in the app's plan. Apps see .d.ts files.
    const names = Object.keys(files).join("|").replace(/\./g, "\\.");
    const own = new RegExp(`(?:^|/)(${names})\\((\\d+),\\d+\\): error`);
    const found = `${r.stdout}\n${r.stderr}`.split("\n").flatMap((l) => {
      const m = own.exec(l.trim());
      return m ? [`${m[1]}(${m[2]})`] : [];
    });
    return [...new Set(found)].sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const plan: JsonSchema[] = [
  {
    title: "signup",
    type: "object",
    properties: { plan: { type: "string", enum: ["free", "pro"] }, seats: { type: "integer" } },
    required: ["plan"],
  },
  { title: "page_viewed", type: "object", properties: { path: { type: "string" } } },
  // the trait plan (EV-63): types identify() and trait(), and is no event
  {
    title: "traits",
    type: "object",
    properties: { plan: { type: "string", enum: ["free", "pro"] }, seats: { type: "integer" } },
  },
];
const EVENTS = eventMapSource(plan, "Events", { register: PACKAGES });

// what `bivrotha generate flags --register=...` writes
const FLAGS = `export type FlagKey = "dark" | "cta";
export interface Flags {
  dark: { variant: "control" | "on"; value: boolean };
  cta: { variant: "a" | "b"; value: string };
}
${PACKAGES.map((p) => `declare module "${p}" {\n  interface Register {\n    flags: Flags;\n  }\n}`).join("\n")}
`;

type Line = [pkg: Pkg, code: string];
const IMPORTS: Line[] = [
  [
    "sdk",
    'import { commerce, flag, flagValue, identify, init, instance, type Plugin, track, trait } from "@bivrotha/sdk";',
  ],
  ["react", 'import { useFlag, useTrack } from "@bivrotha/react";'],
  ["node", 'declare const node: import("@bivrotha/node").Bivrotha;'],
  ["mobile", 'declare const mobile: import("@bivrotha/react-native").Bivrotha;'],
];
const present = (rows: Line[]) => rows.filter(([p]) => has(p)).map(([, code]) => code);
/** A source file: the imports, then one statement per line. */
const file = (rows: Line[]) => `${[...present(IMPORTS), ...present(rows)].join("\n")}\n`;
/** `name(line)` of every statement of a file made by `file(rows)`. */
const statements = (name: string, rows: Line[]) => {
  const first = present(IMPORTS).length + 1;
  const all = present(rows).map((_, i) => `${name}(${first + i})`);
  return all.sort();
};

const OK: Line[] = [
  ["sdk", 'track("signup", { plan: "pro", seats: 3 });'],
  ["sdk", 'track("page_viewed");'],
  ["sdk", 'track("page_viewed", { path: "/" });'],
  ["sdk", 'init({ propertyKey: "pk" }).track("signup", { plan: "free" });'],
  ["sdk", 'instance().track("signup", { plan: "pro" });'],
  ["sdk", 'export const p: Plugin = { name: "p", setup: (h) => void h.track("page_viewed") };'],
  ["sdk", "commerce(instance());"],
  ["sdk", 'export const a: Promise<"control" | "on"> = flag("dark", { fallback: "on" });'],
  ["sdk", 'export const b: Promise<boolean> = flagValue("dark", false);'],
  ["sdk", 'export const c: Promise<string> = flagValue("cta", "Buy");'],
  ["react", 'useTrack()("signup", { plan: "pro" });'],
  ["react", 'export const d: string = useFlag("dark");'],
  ["node", 'void node.track("signup", { plan: "pro" });'],
  ["node", 'export const e: Promise<"a" | "b"> = node.flag("cta", "u1");'],
  ["node", 'export const f: Promise<boolean> = node.flagValue("dark", "u1", false);'],
  ["mobile", 'void mobile.track("signup", { plan: "pro" });'],
  ["mobile", 'void mobile.track("page_viewed");'],
  ["mobile", 'export const g: Promise<"control" | "on"> = mobile.variant("dark");'],
  ["mobile", 'export const h: Promise<boolean> = mobile.value("dark", true);'],
  // traits: a planned trait is checked, a `$` name is an operator and never checked
  ["sdk", 'identify({ accountId: "a" }, { plan: "pro", seats: 3 });'],
  ["sdk", 'identify({ accountId: "a" }, { $inc: { seats: 1 } });'],
  ["sdk", 'instance().identify({ accountId: "a" }, { plan: "free" });'],
  ["sdk", 'trait({ plan: "pro", $unset: ["seats"] });'],
  ["node", 'void node.identify({ accountId: "a", traits: { plan: "pro", $set: 1 } });'],
  ["node", 'void node.traits({ accountId: "a" }, { seats: 2 });'],
  ["mobile", 'void mobile.identify({ accountId: "a" }, { plan: "pro" });'],
  ["mobile", "void mobile.traits({ seats: 2, $inc: 1 });"],
];

// every line is one compile error
const BAD: Line[] = [
  ["sdk", 'track("sigup", {});'],
  ["sdk", 'track("signup", { plan: 1 });'],
  ["sdk", 'track("signup");'],
  ["sdk", 'track("signup", { plan: "pro", extra: true });'],
  ["sdk", 'instance().track("sigup", {});'],
  ["sdk", 'export const p: Plugin = { name: "p", setup: (h) => void h.track("nope") };'],
  ["sdk", 'void flag("nope");'],
  ["sdk", 'void flag("dark", { fallback: "blue" });'],
  ["sdk", 'void flagValue("dark", "yes");'],
  ["sdk", 'void flagValue("nope", 1);'],
  ["react", 'useTrack()("signup", { plan: 1 });'],
  ["react", 'useFlag("nope");'],
  ["node", 'void node.track("sigup", {});'],
  ["node", 'void node.flag("nope", "u1");'],
  ["node", 'void node.flagValue("dark", "u1", "yes");'],
  ["mobile", 'void mobile.track("sigup");'],
  ["mobile", 'void mobile.track("signup");'],
  ["mobile", 'void mobile.variant("nope");'],
  ["mobile", 'void mobile.value("dark", "yes");'],
  ["sdk", 'identify({ accountId: "a" }, { plan: "gold" });'],
  ["sdk", 'identify({ accountId: "a" }, { nope: 1 });'],
  ["sdk", 'instance().identify({ accountId: "a" }, { seats: "many" });'],
  ["sdk", "trait({ nope: true });"],
  ["node", 'void node.identify({ accountId: "a", traits: { plan: "gold" } });'],
  ["node", 'void node.traits({ accountId: "a" }, { nope: 1 });'],
  ["mobile", 'void mobile.identify({ accountId: "a" }, { plan: "gold" });'],
  ["mobile", "void mobile.traits({ nope: 1 });"],
];

// no generated file in the project: nothing is checked, as before this hook existed
const PLAIN: Line[] = [
  ["sdk", 'track("anything", { a: 1 });'],
  ["sdk", 'track("anything");'],
  ["sdk", 'instance().track("x", { y: [1, 2] });'],
  ["sdk", 'export const p: Plugin = { name: "p", setup: (h) => void h.track("made_up") };'],
  ["sdk", 'export const a: Promise<string> = flag("any", { fallback: "b" });'],
  ["sdk", 'export const b: Promise<number> = flagValue("any", 1);'],
  ["sdk", 'export const c: Promise<boolean> = flagValue<boolean>("any", false);'],
  ["sdk", 'void init({ propertyKey: "pk" }); commerce(instance());'],
  ["react", 'useTrack()("x");'],
  ["react", 'export const d: string = useFlag("any");'],
  ["node", 'void node.track("x", { y: 1 });'],
  ["node", 'export const e: Promise<string> = node.flag("any", "u1");'],
  ["node", 'export const f: Promise<number> = node.flagValue("any", "u1", 1);'],
  ["mobile", 'void mobile.track("x");'],
  ["mobile", 'export const g: Promise<string> = mobile.variant("any");'],
  ["mobile", 'export const h: Promise<number> = mobile.value("any", 1);'],
  ["sdk", 'identify({ accountId: "a" }, { anything: 1 }); trait({ plan: "x" });'],
  ["node", 'void node.identify({ accountId: "a", traits: { anything: 1 } });'],
  ["node", 'void node.traits({ accountId: "a" }, { anything: 1 });'],
  [
    "mobile",
    'void mobile.identify({ accountId: "a" }, { anything: 1 }); void mobile.traits({ a: 1 });',
  ],
];

describe("Register (DX-24)", () => {
  it("the generated file has one declare module block per package", () => {
    for (const p of PACKAGES) expect(EVENTS).toContain(`declare module "${p}" {`);
    expect(EVENTS).toContain("export type Events = {");
  });

  it("with the generated files every call is typed with no type parameter", () => {
    const got = errors({
      "bivrotha-events.d.ts": EVENTS,
      "flags.ts": FLAGS,
      "ok.ts": file(OK),
      "bad.ts": file(BAD),
    });
    // every statement of bad.ts fails; ok.ts and the generated files have no error
    expect(got).toEqual(statements("bad.ts", BAD));
    expect(got.length).toBeGreaterThanOrEqual(10);
  }, 120_000);

  it("without them any name and attributes compile, as before", () => {
    expect(errors({ "plain.ts": file(PLAIN) })).toEqual([]);
  }, 120_000);
});
