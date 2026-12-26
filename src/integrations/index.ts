// Owner-product and vendor adapters, kept out of the core entry (`@bivrotha/sdk/integrations`).
// Importing this module also registers the deprecated `consent` string aliases.
export { type AtlasAuth, type AtlasSession, bindAtlas, LEGACY_GROUP_PREFIX } from "./atlas";
export {
  COOKIE_MUNCH_CATEGORY_MAP,
  type CookieMonApi,
  cookieMunchGate,
  cookiemonGate,
  NETWORK_SCOPE_CATEGORIES,
} from "./cookie-munch";
export { bindLucida, type LucidaClient, lucidaOptions } from "./lucida";
export { type SuiteOptions, type SuiteScript, type SuiteTool, startSuite } from "./suite";
