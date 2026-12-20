// Run after `tsc -p tsconfig.build.json`: adds what each exported entry costs in declaration files
// (`types`: the .d.ts files its import graph reaches, count and bytes) and `typesBudget` to
// dist/manifest.json, and fails the build when the root entry is over its budget. The 580 KB aspect
// key types live behind `@bivrotha/sdk/aspects`; the root must never reach them again.
import { readFileSync, writeFileSync } from "node:fs";
import { typesGraph } from "./manifest.mjs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const TYPES_DIR = "dist/types";
const budget = { ".": 300 * 1000 };

const entries = {};
for (const [name, target] of Object.entries(pkg.exports)) {
  // `./aspects/*` is a pattern: one declaration file per domain, type-only (PF-58)
  if (name.includes("*")) continue;
  const t = typeof target === "object" ? target.types : undefined;
  if (typeof t === "string" && t.startsWith(`./${TYPES_DIR}/`))
    entries[name] = t.slice(`./${TYPES_DIR}/`.length);
}
const read = (f) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return undefined;
  }
};
const types = typesGraph(entries, read, TYPES_DIR);

const manifest = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
manifest.types = types;
manifest.typesBudget = budget;
writeFileSync("dist/manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
for (const [name, limit] of Object.entries(budget)) {
  const got = types[name]?.bytes ?? 0;
  console.log(`types ${name}: ${types[name]?.files} files, ${got} B (budget ${limit} B)`);
  // the biggest declaration files of the entry, so an over-budget build says where the bytes are
  const sized = (types[name]?.list ?? []).map((f) => [
    f,
    Buffer.byteLength(read(`${TYPES_DIR}/${f}`) ?? ""),
  ]);
  for (const [f, n] of sized.sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`  ${n} B ${f}`);
  if (got > limit) throw new Error(`types of "${name}" are ${got} B, over the ${limit} B budget`);
}
