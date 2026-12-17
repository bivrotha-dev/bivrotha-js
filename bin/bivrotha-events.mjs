#!/usr/bin/env node
// Generates a TypeScript event map from the tracking plan (WEB-6):
//   bivrotha-events schemas.json [out.ts]          from a saved GET /api/v1/schemas response
//   BIVROTHA_TOKEN=bvr_pat_… BIVROTHA_ORG=<org uuid> bivrotha-events --api [out.ts]
// Then: createInstance<Events>({ propertyKey }) — unknown events and wrong fields fail to compile.
import { readFileSync, writeFileSync } from "node:fs";
import { eventMapSource, fromRegistry } from "../dist/codegen.js";

const [src = "", out = "bivrotha-events.ts"] = process.argv.slice(2);
let rows;
if (src === "--api") {
  const base = (process.env.BIVROTHA_API_URL ?? "https://bivrotha.com").replace(/\/$/, "");
  const { BIVROTHA_TOKEN: token, BIVROTHA_ORG: org } = process.env;
  if (!token || !org) {
    console.error("set BIVROTHA_TOKEN and BIVROTHA_ORG");
    process.exit(2);
  }
  const res = await fetch(`${base}/api/v1/schemas?orgId=${encodeURIComponent(org)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.error(`schemas: HTTP ${res.status}`);
    process.exit(1);
  }
  rows = await res.json();
} else if (src) {
  rows = JSON.parse(readFileSync(src, "utf8"));
} else {
  console.error("usage: bivrotha-events <schemas.json | --api> [out.ts]");
  process.exit(2);
}
const list = Array.isArray(rows) ? rows : (rows.schemas ?? []);
writeFileSync(out, eventMapSource(fromRegistry(list)));
console.log(`wrote ${out} (${new Set(list.map((r) => r.eventName ?? r.title)).size} events)`);
