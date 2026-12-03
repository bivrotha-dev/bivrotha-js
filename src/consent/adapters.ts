import type { ConsentGate, ConsentStatus, Purpose } from "../core/types";
import { gpcActive } from "./cookiemon";

// Mapping tables (CMP category -> our purpose); keep in sync with network/internal/consent/adapters.go.
// Anything the CMP has not explicitly granted is "denied"/"unknown", never granted (fail closed).
// biome-ignore lint/suspicious/noExplicitAny: third-party CMP globals are untyped
type W = Record<string, any>;
const win = (): W => globalThis as unknown as W;
const tri = (v: boolean | undefined): ConsentStatus =>
  v === true ? "granted" : v === false ? "denied" : "unknown";

/** Builds a gate from a reader; GPC always wins; `listen` attaches change listeners and returns the detacher. */
function make(
  read: (p: Purpose) => boolean | undefined,
  listen: (fn: () => void) => () => void,
): ConsentGate {
  return {
    status: (p) => (gpcActive() ? "denied" : tri(read(p))),
    subscribe: (fn) => {
      try {
        return listen(fn);
      } catch {
        return () => {};
      }
    },
  };
}

const onEvents = (names: string[]) => (fn: () => void) => {
  for (const n of names) win().addEventListener?.(n, fn);
  return () => {
    for (const n of names) win().removeEventListener?.(n, fn);
  };
};

/** OneTrust: analytics = C0002, personalization = C0003, read from OnetrustActiveGroups. */
export function onetrustGate(): ConsentGate {
  const code: Record<Purpose, string> = { analytics: "C0002", personalization: "C0003" };
  return make(
    (p) => {
      const g = win().OnetrustActiveGroups;
      return typeof g === "string" && g
        ? g.includes(`,${code[p]},`) || g.split(",").includes(code[p])
        : undefined;
    },
    (fn) => {
      win().OneTrust?.OnConsentChanged?.(fn);
      return onEvents(["OneTrustGroupsUpdated"])(fn);
    },
  );
}

/** Usercentrics: analytics = statistics, personalization = functional; granted only when ALL_ACCEPTED. */
export function usercentricsGate(event = "UC_UI_CMP_EVENT"): ConsentGate {
  const slug: Record<Purpose, string> = { analytics: "statistics", personalization: "functional" };
  return make(
    (p) => {
      const cats = (win().UC_UI ?? win().__ucCmp)?.getCategoriesBaseInfo?.() as
        | { slug?: string; id?: string; state?: string }[]
        | undefined;
      const c = cats?.find((x) => (x.slug ?? x.id) === slug[p]);
      return c?.state === undefined ? undefined : c.state === "ALL_ACCEPTED";
    },
    onEvents([event]),
  );
}

/** Didomi: analytics = audience_measurement, personalization = select_personalized_content. */
export function didomiGate(): ConsentGate {
  const id: Record<Purpose, string> = {
    analytics: "audience_measurement",
    personalization: "select_personalized_content",
  };
  return make(
    (p) => win().Didomi?.getUserConsentStatusForPurpose?.(id[p]),
    (fn) => {
      win().Didomi?.on?.("consent.changed", fn);
      return () => win().Didomi?.off?.("consent.changed", fn);
    },
  );
}

/** Cookiebot: analytics = statistics, personalization = preferences; unknown until the visitor responded. */
export function cookiebotGate(): ConsentGate {
  const key: Record<Purpose, string> = { analytics: "statistics", personalization: "preferences" };
  return make(
    (p) => {
      const cb = win().Cookiebot;
      return cb && (cb.consented || cb.declined) ? cb.consent?.[key[p]] === true : undefined;
    },
    onEvents(["CookiebotOnConsentReady", "CookiebotOnAccept", "CookiebotOnDecline"]),
  );
}

/** Google Consent Mode v2: analytics = analytics_storage, personalization = personalization_storage. Reads gtag consent calls from dataLayer (later calls win). */
export function consentModeGate(): ConsentGate {
  const key: Record<Purpose, string> = {
    analytics: "analytics_storage",
    personalization: "personalization_storage",
  };
  return make(
    (p) => {
      let v: unknown;
      for (const e of (win().dataLayer ?? []) as ArrayLike<unknown>[]) {
        const s = (e as W)?.[2]?.[key[p]];
        if (e?.[0] === "consent" && s !== undefined) v = s;
      }
      return v === undefined ? undefined : v === "granted";
    },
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
export function gppGate(): ConsentGate {
  return make(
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
}
