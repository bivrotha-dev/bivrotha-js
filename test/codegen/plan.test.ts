import { describe, expect, it } from "vitest";
import {
  checkEvents,
  eventCallSites,
  loadSchemaDir,
  type PlanIo,
  sourceFiles,
  trackedCallSites,
} from "../../src/codegen/index";

const tree: Record<string, string> = {
  "/p/plan/signup.schema.json": JSON.stringify({ title: "signup", type: "object" }),
  "/p/plan/a_b.schema.json": JSON.stringify({ title: "a_b", type: "object" }),
  "/p/plan/notes.md": "not a schema",
  "/p/src/a.ts": `import { track } from "@bivrotha/sdk";\n\ntrack("signup");\ntrack("nope", { x: 1 });\n`,
  "/p/src/deep/b.tsx": `export const f = () => bv?.track?.("a_b");\n  this.track('late')`,
  "/p/src/c.css": `track("css")`,
  "/p/node_modules/x/index.js": `track("hidden")`,
};
const io: PlanIo = {
  readdir: (d) => {
    const pre = `${d.replace(/\/$/, "")}/`;
    return [
      ...new Set(
        Object.keys(tree)
          .filter((k) => k.startsWith(pre))
          .map((k) => k.slice(pre.length).split("/")[0] as string),
      ),
    ];
  },
  isDir: (p) => Object.keys(tree).some((k) => k.startsWith(`${p}/`)),
  read: (p) => {
    const t = tree[p];
    if (t === undefined) throw new Error(`ENOENT ${p}`);
    return t;
  },
};

describe("plan scanner", () => {
  it("reports the line and column of each call site", () => {
    expect(trackedCallSites(tree["/p/src/a.ts"] ?? "")).toEqual([
      { name: "signup", line: 3, column: 1 },
      { name: "nope", line: 4, column: 1 },
    ]);
    expect(trackedCallSites(`x(); analytics.track("e")`, ["analytics.track"])).toEqual([
      { name: "e", line: 1, column: 6 },
    ]);
  });

  it("loads the schema files of a directory in file-name order", () => {
    expect(loadSchemaDir("/p/plan", io).map((s) => s.title)).toEqual(["a_b", "signup"]);
    expect(() => loadSchemaDir("/p/src", { ...io, readdir: () => ["x.schema.json"] })).toThrow(
      /x\.schema\.json/,
    );
  });

  it("walks source files only", () => {
    expect(sourceFiles("/p", io)).toEqual(["/p/src/a.ts", "/p/src/deep/b.tsx"]);
  });

  it("lists the call sites whose event has no schema", () => {
    const r = checkEvents(loadSchemaDir("/p/plan", io), "/p/src", io);
    expect(r.files).toBe(2);
    expect(r.sites).toBe(4);
    expect(r.unknown).toEqual([
      { file: "/p/src/a.ts", line: 4, column: 1, name: "nope" },
      { file: "/p/src/deep/b.tsx", line: 2, column: 8, name: "late" },
    ]);
  });
});

describe("eventCallSites (DX-106)", () => {
  it("lists event, file and line of every call site, skipping build output and other file types", () => {
    expect(eventCallSites("/p/src", io)).toEqual([
      { event: "signup", file: "/p/src/a.ts", line: 3 },
      { event: "nope", file: "/p/src/a.ts", line: 4 },
      { event: "a_b", file: "/p/src/deep/b.tsx", line: 1 },
      { event: "late", file: "/p/src/deep/b.tsx", line: 2 },
    ]);
  });
  it("adds wrapper names", () => {
    expect(eventCallSites("/p/src", io, ["fire"]).length).toBe(4);
  });
});
