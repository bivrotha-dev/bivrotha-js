import { targetCovers } from "../core/purpose";
import type {
  ConsentGate,
  ConsentStatus,
  Purpose,
  StoredConsent,
  StoredConsentSource,
} from "../core/types";
import { registerConsentGate } from "./legacy";

/** How often the stored consent is read again while the page is open (CS-12). */
export const STORED_CONSENT_REFRESH_MS = 60_000;

/**
 * A gate fed by the consent stored for the signed-in person, so an answer given once (on the web, in
 * another app, by your server with `PUT /v1/consent/{subject}`) holds on this device too. The
 * browser form of the profile document returns the purposes the visitor granted and denied; the
 * gate reads it with the visitor token after `identify()`, again on every `identify()` and every
 * 60 seconds. What the document grants is granted, what it denies is denied, everything else is
 * unknown (fail closed); an unreadable document leaves what was known. `reset()` clears it.
 *
 * `local` is the page's own gate (a CMP): the two are combined by the rule that a denial always wins,
 * so a visitor who declined in the banner stays declined whatever is stored, and a stored denial
 * reaches a device whose banner was never answered. Without `local`, the stored answer is the only one.
 *
 *     init({ consent: storedConsent(onetrustGate()), visitorToken: () => token })
 */
export function storedConsent(local?: ConsentGate): ConsentGate {
  let stored: Required<StoredConsent> = { purposes: [], denied: [] };
  let source: StoredConsentSource | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let epoch = 0; // a read that started before clear() must not put the old person's answers back
  const subs = new Set<() => void>();
  const notify = () => {
    for (const f of [...subs]) f();
  };
  const covered = (names: string[], p: Purpose) => names.some((n) => targetCovers(n, p));

  async function load() {
    if (!source) return;
    const mine = epoch;
    let doc: StoredConsent | undefined;
    try {
      doc = await source.read();
    } catch {
      return; // offline or refused: keep what was known
    }
    if (!doc || mine !== epoch) return;
    const next = { purposes: doc.purposes ?? [], denied: doc.denied ?? [] };
    if (JSON.stringify(next) === JSON.stringify(stored)) return;
    stored = next;
    notify();
  }

  const own = (p: Purpose): ConsentStatus =>
    covered(stored.denied, p) ? "denied" : covered(stored.purposes, p) ? "granted" : "unknown";

  return {
    status(p) {
      const a = local?.status(p) ?? "unknown";
      const b = own(p);
      if (a === "denied" || b === "denied") return "denied";
      return a === "granted" || b === "granted" ? "granted" : "unknown";
    },
    subscribe(fn) {
      subs.add(fn);
      const off = local?.subscribe(fn);
      return () => {
        subs.delete(fn);
        off?.();
      };
    },
    bind(s) {
      source = s;
      void load();
      timer ??= setInterval(() => void load(), STORED_CONSENT_REFRESH_MS);
    },
    refresh() {
      void load();
    },
    clear() {
      epoch++;
      stored = { purposes: [], denied: [] };
    },
    unbind() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      source = undefined;
      epoch++;
    },
  };
}

// `consent: "stored"` builds the same gate with no CMP behind it.
registerConsentGate("stored", () => storedConsent());
