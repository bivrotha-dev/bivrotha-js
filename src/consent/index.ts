export {
  type ConsentStringGate,
  consentModeGate,
  cookiebotGate,
  cookieyesGate,
  didomiGate,
  gppGate,
  iubendaGate,
  onetrustGate,
  osanoGate,
  tcfGate,
  termlyGate,
  usercentricsGate,
} from "./adapters";
export {
  type CategoryMap,
  type CmpApi,
  type CmpGateOptions,
  cmpGate,
  type StaticGate,
  staticGate,
  dntDenies,
  gpcActive,
  gpcDenies,
  setDntPolicy,
  setGpcPolicy,
} from "./gate";
export {
  consentGlobals,
  LEGACY_CONSENT_GLOBALS,
  registerConsentAlias,
  registerConsentGate,
} from "./legacy";
export { type ManualGate, manualGate } from "./manual";
export { STORED_CONSENT_REFRESH_MS, storedConsent } from "./stored";
