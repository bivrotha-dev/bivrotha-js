#!/usr/bin/env node
// Typed events from the tracking plan. A thin alias of the CLI's generator
// (`bivrotha generate --live --format ts-augment`), kept so existing scripts go on working:
//   bivrotha-events --api [out.ts] [--register[=@bivrotha/sdk,@bivrotha/node] | --no-register] [--profile name]
//   bivrotha-events schemas.json [out.ts]      from a saved GET /api/v1/schemas response
// --api reads the registry with BIVROTHA_TOKEN (bvpat_…) and BIVROTHA_ORG, else with your
// `bivrotha login` profile (asked from the CLI: `bivrotha auth token --json`). The host is
// BIVROTHA_API_URL, default https://app.bivrotha.com.
// The file exports `Events` and sets Register["events"] of @bivrotha/sdk (or of the --register
// packages), so track(), useTrack() and plugins are typed with no type parameter.
// The logic is src/codegen/events-cli.ts; this file only hands it Node's APIs.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { eventsCli } from "../dist/codegen.js";

process.exit(
  await eventsCli(process.argv.slice(2), {
    env: process.env,
    spawn(cmd, args, inherit) {
      const r = spawnSync(cmd, args, {
        encoding: "utf8",
        shell: process.platform === "win32", // npm's .cmd shims need a shell there
        stdio: inherit ? "inherit" : "pipe",
      });
      return { status: r.error ? null : r.status, stdout: r.stdout ?? "" };
    },
    read: (path) => readFileSync(path, "utf8"),
    write: writeFileSync,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  }),
);
