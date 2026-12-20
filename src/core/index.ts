import { type Client, createClient } from "./client";
import { type RefundInput, refundAttrs } from "./refund";
import { type TouchInput, touchAttrs } from "./touch";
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

export { type Client, createClient, noopClient, SDK_VERSION } from "./client";
export { canonicalPurpose, PURPOSES } from "./purpose";
export {
  REFUND_KINDS,
  type RefundInput,
  type RefundItem,
  type RefundKind,
  type RefundMoney,
  refundAttrs,
} from "./refund";
export {
  type DisputeInput,
  type DisputeKind,
  disputeClosedAttrs,
  disputeOpenedAttrs,
  RETURN_EVENTS,
  RETURN_REASONS,
  type ReturnedLine,
  type ReturnOutcome,
  type ReturnReason,
  type ReturnRequestedInput,
  type ReturnResolvedInput,
  returnRequestedAttrs,
  returnResolvedAttrs,
} from "./returns";
export {
  RISK_FLAG_EVENTS,
  type RiskFlagAction,
  type RiskFlagInput,
  riskFlagAttrs,
} from "./risk-flag";
export { globMatch } from "./rules";
export { TOUCH_ID_MAX, type TouchInput, touchAttrs } from "./touch";
export type * from "./types";
export { uuidv7 } from "./uuid";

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
/**
 * Records that money went back for an order (EV-105): a `refund` event naming the order. The edge
 * stores it as negative revenue, so the revenue report, experiments and lifetime value are net of
 * it. With no `amount`, everything the purchase has left is refunded. Throws a TypeError on a bad
 * order id, kind or amount. For a once-only refund send it from a server SDK with a deterministic
 * event id, or use the management API with a `refundId`.
 */
export const refund = (r: RefundInput, options?: TrackOptions) =>
  need().track("refund", refundAttrs(r), options);
/**
 * Records a touch of a declared touch type (MK-53): a `touch` event naming the type and the id of a
 * partner, a code or a creator link. Attribution credits it like a marketing touch for the type's
 * lookback. Throws a TypeError on a bad type or an id over 256 characters.
 * @since unreleased
 */
export const touch = (type: string, id: string, input?: TouchInput, options?: TrackOptions) =>
  need().track("touch", touchAttrs(type, id, input), options);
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
