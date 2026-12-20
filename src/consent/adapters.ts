import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";
import { signalDenies } from "./gate";

// Mapping tables (CMP category -> our purpose); keep in sync with network/internal/consent/adapters.go.
// Anything the CMP has not explicitly granted is "denied"/"unknown", never granted (fail closed).
// biome-ignore lint/suspicious/noExplicitAny: third-party CMP globals are untyped
type W = Record<string, any>;
const win = (): W => globalThis as unknown as W;
const tri = (v: boolean | undefined): ConsentStatus =>
  v === true ? "granted" : v === false ? "denied" : "unknown";

/** Builds a gate from a reader; a GPC or DNT signal wins for the purposes it removes; `listen` attaches change listeners and returns the detacher. */
function make(
  read: (p: Purpose) => boolean | undefined,
  listen: (fn: () => void) => () => void,
): ConsentGate {
  return {
    status: (p) => (signalDenies(p) ? "denied" : tri(read(p))),
    subscribe: (fn) => {
      try {
        return listen(fn);
      } catch {
        return () => {};
      }
    },
  };
}

/**
 * A gate that can also hand the CMP's IAB string over (CS-84). The string is what the CMP last
 * published: a GPP string (`gppGate`) or a TCF TC string (`tcfGate`); undefined until the CMP has
 * decided. Pass it as `consentString` with the consent write so the receipt keeps the exact signal.
 */
export interface ConsentStringGate extends ConsentGate {
  /** The CMP's current IAB string, or undefined when it has none yet. */
  consentString(): string | undefined;
}
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/**
 * CMP category per purpose. Recommendations ride on the personalization category and measurement on
 * the analytics one (same legal basis); purposes a CMP has no category for stay unknown (fail closed).
 */
type Cats = Partial<Record<Purpose, string>>;
const cats = (analytics: string, personalization: string, advertising: string): Cats => ({
  analytics,
  measurement: analytics,
  personalization,
  recommendations: personalization,
  advertising,
});
/** Reads one category through `get`, or undefined when the purpose has no category in this CMP. */
const via =
  (c: Cats, get: (cat: string) => boolean | undefined) =>
  (p: Purpose): boolean | undefined => {
    const k = c[p];
    return k === undefined ? undefined : get(k);
  };

const onEvents = (names: string[]) => (fn: () => void) => {
  for (const n of names) win().addEventListener?.(n, fn);
  return () => {
    for (const n of names) win().removeEventListener?.(n, fn);
  };
};

/** OneTrust (OnetrustActiveGroups): analytics C0002, personalization C0003, advertising C0004. */
export function onetrustGate(): ConsentGate {
  return make(
    via(cats("C0002", "C0003", "C0004"), (code) => {
      const g = win().OnetrustActiveGroups;
      return typeof g === "string" && g ? g.split(",").includes(code) : undefined;
    }),
    (fn) => {
      win().OneTrust?.OnConsentChanged?.(fn);
      return onEvents(["OneTrustGroupsUpdated"])(fn);
    },
  );
}

/** Usercentrics: statistics / functional / marketing; granted only when ALL_ACCEPTED. */
export function usercentricsGate(event = "UC_UI_CMP_EVENT"): ConsentGate {
  return make(
    via(cats("statistics", "functional", "marketing"), (slug) => {
      const all = (win().UC_UI ?? win().__ucCmp)?.getCategoriesBaseInfo?.() as
        | { slug?: string; id?: string; state?: string }[]
        | undefined;
      const c = all?.find((x) => (x.slug ?? x.id) === slug);
      return c?.state === undefined ? undefined : c.state === "ALL_ACCEPTED";
    }),
    onEvents([event]),
  );
}

/** Didomi: audience_measurement / select_personalized_content / select_personalized_ads. */
export function didomiGate(): ConsentGate {
  return make(
    via(
      cats("audience_measurement", "select_personalized_content", "select_personalized_ads"),
      (id) => win().Didomi?.getUserConsentStatusForPurpose?.(id),
    ),
    (fn) => {
      win().Didomi?.on?.("consent.changed", fn);
      return () => win().Didomi?.off?.("consent.changed", fn);
    },
  );
}

/** Cookiebot: statistics / preferences / marketing; unknown until the visitor responded. */
export function cookiebotGate(): ConsentGate {
  return make(
    via(cats("statistics", "preferences", "marketing"), (key) => {
      const cb = win().Cookiebot;
      return cb && (cb.consented || cb.declined) ? cb.consent?.[key] === true : undefined;
    }),
    onEvents(["CookiebotOnConsentReady", "CookiebotOnAccept", "CookiebotOnDecline"]),
  );
}

/**
 * Google Consent Mode v2: analytics_storage / personalization_storage / ad_personalization.
 * Reads gtag consent calls from dataLayer (later calls win).
 */
export function consentModeGate(): ConsentGate {
  return make(
    via(cats("analytics_storage", "personalization_storage", "ad_personalization"), (key) => {
      let v: unknown;
      for (const e of (win().dataLayer ?? []) as ArrayLike<unknown>[]) {
        const s = (e as W)?.[2]?.[key];
        if (e?.[0] === "consent" && s !== undefined) v = s;
      }
      return v === undefined ? undefined : v === "granted";
    }),
    (fn) => {
      const dl = win().dataLayer as { push: (...a: unknown[]) => number } | undefined;
      if (!dl) return () => {};
      const orig = dl.push;
      dl.push = function (...a) {
        const r = orig.apply(this, a);
        if ((a[0] as W)?.[0] === "consent") fn();
        return r;
      };
      return () => {
        dl.push = orig;
      };
    },
  );
}

/** IAB GPP US national: any opt-out (sale/sharing/targeted ads) = denied; otherwise unknown (usnat grants nothing for analytics/personalization). */
export function gppGate(): ConsentStringGate {
  const gate = make(
    () => {
      const sec = win().__gpp?.("getSection", null, "usnat") as W | undefined;
      if (!sec) return undefined;
      const f = [sec.SaleOptOut, sec.SharingOptOut, sec.TargetedAdvertisingOptOut];
      return f.includes(1) ? false : undefined; // US opt-outs never grant analytics/personalization (matches Go)
    },
    (fn) => {
      const g = win().__gpp;
      g?.("addEventListener", (e: W) => e?.eventName === "signalStatus" || fn());
      return () => {};
    },
  );
  return {
    ...gate,
    consentString: () => {
      try {
        return str((win().__gpp?.("getGPPData") as W | undefined)?.gppString);
      } catch {
        return undefined;
      }
    },
  };
}

/** Osano: ANALYTICS / PERSONALIZATION / MARKETING ("ACCEPT" / "DENY"); unknown before a choice. */
export function osanoGate(): ConsentGate {
  return make(
    via(cats("ANALYTICS", "PERSONALIZATION", "MARKETING"), (k) => {
      const v = win().Osano?.cm?.getConsent?.()?.[k];
      return v === "ACCEPT" ? true : v === "DENY" ? false : undefined;
    }),
    (fn) => {
      win().Osano?.cm?.addEventListener?.("osano-cm-consent-saved", fn);
      return () => win().Osano?.cm?.removeEventListener?.("osano-cm-consent-saved", fn);
    },
  );
}

/** Termly: analytics / performance / advertising from getConsentState(). */
export function termlyGate(): ConsentGate {
  return make(
    via(cats("analytics", "performance", "advertising"), (k) => {
      const v = win().Termly?.getConsentState?.()?.[k];
      return typeof v === "boolean" ? v : undefined;
    }),
    (fn) => {
      win().Termly?.on?.("consent", fn);
      return () => win().Termly?.off?.("consent", fn);
    },
  );
}

/** CookieYes: analytics / functional / advertisement ("yes" / "no"); unknown before a choice. */
export function cookieyesGate(): ConsentGate {
  return make(
    via(cats("analytics", "functional", "advertisement"), (k) => {
      const c = win().getCkyConsent?.() as W | undefined;
      if (!c?.isUserActionCompleted) return undefined;
      const v = c.categories?.[k];
      return typeof v === "boolean" ? v : undefined;
    }),
    onEvents(["cookieyes_consent_update"]),
  );
}

/** iubenda: purposes 4 (measurement) / 3 (experience) / 5 (marketing) from the cs api. */
export function iubendaGate(): ConsentGate {
  return make(
    via(cats("4", "3", "5"), (id) => {
      const api = win()._iub?.cs?.api;
      if (!api?.isConsentGiven?.()) return undefined;
      const p = api.getPreferences?.()?.purposes as Record<string, boolean> | undefined;
      const v = p?.[id];
      return typeof v === "boolean" ? v : undefined;
    }),
    onEvents(["iubenda_consent_given", "iubenda_preferences_updated"]),
  );
}

/**
 * IAB TCF v2.2 via __tcfapi: measurement = purposes 1+8, personalization = 1+5+6 (content),
 * advertising = 1+3+4 (ads). Unknown until tcData is loaded with a user action or a shown UI.
 */
export function tcfGate(): ConsentStringGate {
  let data: W | undefined;
  const need: Record<string, number[]> = { a: [1, 8], p: [1, 5, 6], ad: [1, 3, 4] };
  const pull = () =>
    win().__tcfapi?.("addEventListener", 2, (d: W, ok: boolean) => {
      if (ok && (d?.eventStatus === "useractioncomplete" || d?.eventStatus === "tcloaded")) {
        data = d;
      }
    });
  const gate = make(
    via(cats("a", "p", "ad"), (k) => {
      if (!data) pull();
      if (!data) return undefined;
      const c = (data.purpose?.consents ?? {}) as Record<string, boolean>;
      return need[k]?.every((n) => c[n] === true) ?? undefined;
    }),
    (fn) => {
      let id: number | undefined;
      win().__tcfapi?.("addEventListener", 2, (d: W, ok: boolean) => {
        id = d?.listenerId;
        if (ok && d?.eventStatus === "useractioncomplete") {
          data = d;
          fn();
        }
      });
      return () => win().__tcfapi?.("removeEventListener", 2, () => {}, id);
    },
  );
  return {
    ...gate,
    consentString: () => {
      if (!data) pull();
      return str(data?.tcString);
    },
  };
}

/**
 * The page's IAB TCF purpose consents (purposes 1 to 10, index 0 = purpose 1), the first proof a
 * handoff accepts. Resolves undefined when the page has no CMP, it has not decided yet, or it does
 * not answer within `timeoutMs`; the handoff then relies on stored consent.
 */
export function tcfPurposeConsents(timeoutMs = 200): Promise<boolean[] | undefined> {
  const api = win().__tcfapi;
  if (typeof api !== "function") return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), timeoutMs);
    try {
      api("getTCData", 2, (d: W, ok: boolean) => {
        clearTimeout(t);
        if (!ok || (d?.eventStatus !== "useractioncomplete" && d?.eventStatus !== "tcloaded"))
          return resolve(undefined);
        const c = (d.purpose?.consents ?? {}) as Record<string, boolean>;
        resolve(Array.from({ length: 10 }, (_, i) => c[i + 1] === true));
      });
    } catch {
      clearTimeout(t);
      resolve(undefined);
    }
  });
}
