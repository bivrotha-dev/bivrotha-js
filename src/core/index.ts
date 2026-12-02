import { type Client, createClient } from "./client";
import type { Attrs, InitOptions } from "./types";

export type * from "./types";
export { uuidv7 } from "./uuid";

let client: Client | undefined;

function need(): Client {
  if (!client) throw new Error("bivrotha: call init() first");
  return client;
}

export function init(opts: InitOptions): void {
  client?.destroy();
  client = createClient(opts);
}
export const track = (name: string, attrs?: Attrs) => need().track(name, attrs);
export const identify = (ids: { accountId: string }) => need().identify(ids);
export const trait = (t: Attrs) => need().trait(t);
export const flush = () => need().flush();
export const reset = () => need().reset();
export const featuresCtx = () => need().featuresCtx();
