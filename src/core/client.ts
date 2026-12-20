// The browser client with everything linked in: the full build, the worker and the tests use this.
// The core entry (`./index`) uses `createClientBase` and loads `./client-core` after start instead.
import { type Client, type ClientEnv, createClientBase } from "./client-base";
import * as core from "./client-core";
import type { InitOptions } from "./types";

export {
  type Client,
  type ClientEnv,
  DEFAULT_ENDPOINT,
  type FeaturesCtx,
  noopClient,
  SCRIPT_URL,
  SDK_NAME,
  SDK_VERSION,
} from "./client-base";

/**
 * The browser client. Without `env` it is for a page: where there is no `window` (server, worker)
 * it answers with the inert client. `@bivrotha/sdk/worker` passes `{ dom: false }`.
 */
export const createClient = (opts: InitOptions, env?: ClientEnv): Client =>
  createClientBase(opts, env, { now: core });
