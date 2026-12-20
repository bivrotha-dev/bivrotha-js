// What the aspect types cost the type checker (PF-58). Runs `tsc --noEmit --extendedDiagnostics` on
// the three fixtures in test/typecost/ and prints check time, memory and type count of each:
//   baseline   no aspect type imported
//   domain     one domain's interface used with `satisfies` (how application code uses them)
//   root       the 14,641-member AspectKey union and AspectTraits in a function signature
// Each fixture is run RUNS times and the fastest check time is kept (the first run warms the disk
// cache). Exits non-zero when the per-domain fixture costs more than 10 percent over the baseline
// (check time, memory or type count), so a change that makes one domain heavy fails CI.
//   node scripts/typecost.mjs            print the table, enforce the threshold
//   node scripts/typecost.mjs --markdown print the table as the Markdown of docs/sdks.md
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const RUNS = 3;
const LIMIT = 1.1;
// typescript's `exports` has no ./bin/tsc: find the package from its package.json entry
const tsc = join(
  dirname(createRequire(`${ROOT}/package.json`).resolve("typescript/package.json")),
  "bin",
  "tsc",
);
const FIXTURES = [
  ["baseline", "no aspect import"],
  ["domain", "one domain with `satisfies`"],
  ["root", "AspectKey and AspectTraits in a signature"],
];

/** The three figures of one `tsc --extendedDiagnostics` output. */
export function parse(text) {
  const num = (label) => {
    const m = new RegExp(`^${label}:\\s+([0-9.]+)\\s*(K|M|s)?`, "m").exec(text);
    if (!m) throw new Error(`tsc printed no "${label}"`);
    return Number(m[1]) * ({ K: 1e3, M: 1e6 }[m[2]] ?? 1);
  };
  return { seconds: num("Check time"), memory: num("Memory used"), types: num("Types") };
}

function measure(name) {
  const dir = mkdtempSync(join(tmpdir(), "typecost-"));
  const config = join(dir, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      extends: join(ROOT, "tsconfig.json"),
      compilerOptions: { noEmit: true, incremental: false },
      include: [],
      files: [join(ROOT, "test/typecost", `${name}.ts`)],
    }),
  );
  let best;
  for (let i = 0; i < RUNS; i++) {
    const out = execFileSync("node", [tsc, "--noEmit", "--extendedDiagnostics", "-p", config], {
      encoding: "utf8",
    });
    const r = parse(out);
    if (!best || r.seconds < best.seconds) best = r;
  }
  return best;
}

// The 10 percent only counts above a floor: the compiler checks lazily, so the baseline is a few hundred
// types in no measurable time and a few type-checked lines alone are more than 10 percent of it.
const FLOOR = { seconds: 0.05, memory: 4 * 1024 * 1024, types: 2000 };
export const over = (a, b, floor = 0) => a > b * LIMIT && a - b > floor;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const got = Object.fromEntries(FIXTURES.map(([n]) => [n, measure(n)]));
  const mb = (b) => `${(b / 1024 / 1024).toFixed(0)} MB`;
  const rows = FIXTURES.map(
    ([n, what]) =>
      `| ${what} | ${got[n].seconds.toFixed(2)} s | ${mb(got[n].memory)} | ${got[n].types.toLocaleString("en-US")} |`,
  );
  const table = [
    "| Fixture | Check time | Memory | Types |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
  console.log(process.argv.includes("--markdown") ? table : `${table}\n`);
  const b = got.baseline;
  const d = got.domain;
  const bad = ["seconds", "memory", "types"].filter((k) => over(d[k], b[k], FLOOR[k]));
  if (bad.length) {
    console.error(`one domain costs more than 10% over the baseline in: ${bad.join(", ")}`);
    process.exit(1);
  }
}
