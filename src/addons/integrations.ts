import { LEGACY_CONSENT_GLOBALS } from "../consent/legacy";
import * as mod from "../integrations/index";
import { register } from "./register";

// The aliases the adapters registered live in this bundle's copy of the consent module; the core
// file copies them into its own (global-core.ts).
register("integrations", { ...mod, aliases: LEGACY_CONSENT_GLOBALS });
