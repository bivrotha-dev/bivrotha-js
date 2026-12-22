// `@bivrotha/sdk/helpers`: code an integrator would otherwise write around the SDK. Each export is its own
// function, so a bundler keeps only what you import; nothing here runs until you call it.

export { isBot } from "./bot";
export { type CaptureRules, downloads, elementViews, outboundLinks } from "./capture";
export {
  CLICK_ID_PARAMS,
  type ClickIdRecord,
  type ClickIdStore,
  type ClickIds,
  captureClickIds,
  getClickIds,
  parseClickIds,
} from "./clickids";
export { type ConsentSource, loadWhenConsented } from "./consent";
export {
  hashIdentifier,
  normalizeEmail,
  normalizePhone,
  type ScrubOptions,
  scrubPii,
} from "./identifiers";
export { onView } from "./view";
