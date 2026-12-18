// Owner-product and vendor adapters, kept out of the core entry (`@bivrotha/sdk/integrations`).
// Importing this module also registers the deprecated `consent` string aliases.
export { type AtlasAuth, type AtlasSession, bindAtlas, LEGACY_GROUP_PREFIX } from "./atlas";
export { type CookieMonApi, cookieMunchGate, cookiemonGate } from "./cookie-munch";
