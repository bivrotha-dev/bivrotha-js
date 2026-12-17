export type Purpose = "analytics" | "personalization";
export type ConsentStatus = "granted" | "denied" | "unknown";

/** Consent gate. Anything but "granted" means no storage write and no network. */
export interface ConsentGate {
  status(purpose: Purpose): ConsentStatus;
  subscribe(fn: () => void): () => void;
}

export interface InitOptions {
  propertyKey: string;
  /** "cookiemunch" (or the old name "cookiemon") reads the Cookie Munch global; or pass any gate. Omitted = unknown (fail closed). */
  consent?: "cookiemunch" | "cookiemon" | ConsentGate;
  endpoint?: string;
  batchSize?: number;
  flushIntervalMs?: number;
  maxQueue?: number;
  debug?: boolean;
}

export type Attrs = Record<string, unknown>;

export interface WireEvent {
  eventId: string;
  eventName: string;
  schemaVersion: number;
  occurredAt: string;
  subject: { propertyIdScoped: string; accountId?: string };
  purposes: string[];
  context: { pageUrl?: string; referrer?: string; locale?: string };
  attributes: Attrs;
  provenance: { sdk: string; sdkVersion: string };
}
