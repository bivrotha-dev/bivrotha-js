import { type Client, type ClientEnv, createClientBase } from "./client-base";
import type {
  Attrs,
  FlushOptions,
  GroupContext,
  IdentifyOptions,
  InitOptions,
  RegisteredEvents,
  RegisteredTraits,
  SendOptions,
  TrackFn,
  TrackOptions,
} from "./types";

export { type Client, noopClient, SDK_VERSION } from "./client-base";
export { globMatch } from "./glob";
export { canonicalPurpose, PURPOSES } from "./purpose";
export type * from "./types";
export { uuidv7 } from "./uuid";

/**
 * The core entry's client: the option checks, the consent gate and the calls are here; the client
 * proper (queue, event builder, consent transitions, send timer) loads right after start, and a
 * call made before it has loaded waits and runs, in order, when it has. `@bivrotha/sdk` itself
 * links the client proper in and has it at once.
 */
export const createClient = (opts: InitOptions, env?: ClientEnv): Client =>
  createClientBase(opts, env, { load: () => import("./client-core") });

let client: Client | undefined;
let schemas: InitOptions["schemas"];

function need(): Client {
  if (!client) throw new Error("bivrotha: call init() first");
  return client;
}

/** Starts the default instance (replacing any previous one). */
export function init(opts: InitOptions): void {
  client?.destroy();
  client = createClient(opts);
  schemas = opts.validate === "warn" ? opts.schemas : undefined;
}
/** Typed by `Register["events"]` when the app declares it; any name and attributes otherwise. */
export const track: TrackFn<RegisteredEvents> = (
  name: string,
  attrs?: Attrs,
  options?: TrackOptions,
) => {
  const c = need();
  const schema = schemas?.[name];
  // development check only: warns, never blocks or changes the event
  if (schema) void import("./validate").then((m) => m.warnInvalid(schema, name, attrs, c.log));
  c.track(name, attrs, options);
};
export const identify = (
  ids: { accountId: string },
  traits?: RegisteredTraits,
  options?: IdentifyOptions,
) => need().identify(ids, traits, options);
export const alias = (previousId: string) => need().alias(previousId);
export const group = (groupId: string, traits?: Attrs, options?: SendOptions) =>
  need().group(groupId, traits, options);
/** Sets (no argument: clears) the groups every later event is about (`groupId`, `groups`). */
export const setGroupContext = (ctx?: GroupContext) => need().setGroupContext(ctx);
export const trait = (t: RegisteredTraits) => need().trait(t);
export const getAnonymousId = () => need().getAnonymousId();
export const setAnonymousId = (id: string) => need().setAnonymousId(id);
/** Sends the queue and resolves with a receipt per event; see `Client.flush`. */
export const flush = (o?: FlushOptions) => need().flush(o);
/**
 * A read of the client's state for support and tests (queue, last send, last error, consent).
 * @since unreleased
 */
export const diagnostics = () => need().diagnostics();
export const reset = () => need().reset();
/** Sets (no argument: clears) the role sent as `context.role` on later events. */
export const setRole = (role?: string) => need().setRole(role);
export const ready = () => need().ready();
export const featuresCtx = () => need().featuresCtx();
