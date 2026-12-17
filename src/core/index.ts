import { type Client, createClient } from "./client";
import type { Attrs, InitOptions } from "./types";

export type * from "./types";
export { type Client, createClient, noopClient, SDK_VERSION } from "./client";
export { globMatch } from "./rules";
export { uuidv7 } from "./uuid";

let client: Client | undefined;

function need(): Client {
  if (!client) throw new Error("bivrotha: call init() first");
  return client;
}

/** Starts the default instance (replacing any previous one). */
export function init(opts: InitOptions): void {
  client?.destroy();
  client = createClient(opts);
}
export const track = (name: string, attrs?: Attrs) => need().track(name, attrs);
export const identify = (ids: { accountId: string }, traits?: Attrs) =>
  need().identify(ids, traits);
export const alias = (previousId: string) => need().alias(previousId);
export const group = (groupId: string, traits?: Attrs) => need().group(groupId, traits);
export const trait = (t: Attrs) => need().trait(t);
export const getAnonymousId = () => need().getAnonymousId();
export const setAnonymousId = (id: string) => need().setAnonymousId(id);
export const flush = () => need().flush();
export const reset = () => need().reset();
export const ready = () => need().ready();
export const featuresCtx = () => need().featuresCtx();
