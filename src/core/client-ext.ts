// What the client does besides building and queueing events (client-base.ts): the consent
// transitions (ids, storage, revoke notices, the consent cookie), diagnostics, shared-device
// protection, reset, the context of the lazy features and the visit. The full build links this
// module in; the core entry loads it right after start (`createClientBase` waits for it before
// anything is sent).
import { SDK_VERSION } from "./client-base";
import type { Hooks, Kernel } from "./client-core";
import { PURPOSES, wirePurpose } from "./purpose";
import { REGIONS } from "./routes.gen";
import { cookieStore } from "./storage";
import { activeTraceparent } from "./trace";
import type { ConsentStatus, Purpose, WrongRegion } from "./types";
import { uuidv7 } from "./uuid";
import { clearVisit, noteVisit, readVisit } from "./visit";

export function installExt(k: Kernel): Hooks {
  const { opts, s, q, log, gate, v, store, ns, tr, cfgStore, configKey } = k;
  const { granted, endpoint, url, appHeaders } = k;
  // `region` names the page's own endpoint unless `endpoint` is set (the table is not core code)
  if (!opts.endpoint && opts.region) k.configured = REGIONS[opts.region].replace(/\/$/, "");
  // The consent choice for the server (DX-4): its own cookie, whatever `storage` is.
  const consentCookieName =
    opts.consentCookie === true ? `${ns}consent` : opts.consentCookie || undefined;
  const consentCookie = consentCookieName
    ? cookieStore(opts.cookieDomain, opts.cookieDays, true)
    : undefined;
  let consentCookieValue: string | undefined;
  /** What each purpose read at the last consent change: a notice goes out only for a purpose that was granted. */
  const seen: Partial<Record<Purpose, ConsentStatus>> = {};

  /**
   * Shared-device protection (ID-4): the device remembers the accounts that signed in on it. A new
   * account beyond the cap gets a fresh anonymous id first, so the edge never links it to the
   * device's earlier accounts. 0 = no cap.
   */
  let devAccounts: string[] = [];
  function account(id: string) {
    if (v.wasGranted) {
      try {
        const saved = JSON.parse(store.get(`${ns}acc`) ?? "[]");
        if (Array.isArray(saved)) devAccounts = saved.filter((x) => typeof x === "string");
      } catch {
        // corrupt: start over
      }
    }
    const cap = s.cfg.maxAccountsPerDevice ?? opts.maxAccountsPerDevice ?? 3;
    if (devAccounts.includes(id)) return;
    if (cap > 0 && devAccounts.length >= cap) {
      log.warn(`identify: more than ${cap} accounts on this device; not linking this one`);
      v.anon = uuidv7();
      v.session = { id: uuidv7(), at: 0 };
      v.campaign = undefined;
      if (v.wasGranted) store.set(`${ns}aid`, v.anon);
      devAccounts = devAccounts.slice(1); // the oldest is forgotten so the list stays at the cap
    }
    devAccounts.push(id);
    if (v.wasGranted) store.set(`${ns}acc`, JSON.stringify(devAccounts));
  }

  /**
   * The consent.revoke notice (CS-35): sent without storage, carries no profile data. The edge turns
   * it into a revoke of this anonymous id for `purposes`, or for every purpose when none are named.
   */
  function sendRevokeNotice(purposes?: readonly Purpose[]) {
    const body = JSON.stringify({
      events: [k.make("consent.revoke", purposes ? { purposes: [...purposes] } : {})],
    });
    if (!tr.beacon(body, "revoke")) {
      void tr
        .http("revoke", url("/v1/batch"), {
          method: "POST",
          body,
          keepalive: true,
          headers: { ...appHeaders, ...tr.heldIdentityHeaders() },
        })
        .catch(() => {});
    }
  }

  function notifyConsent() {
    try {
      opts.onConsentChange?.(k.consent());
    } catch (e) {
      k.reportError("hook", e);
    }
  }

  /** Called on consent change and at init. */
  function onConsent() {
    const g = granted() && k.hydrated(); // a custom async store has to answer first
    // regionConsent: ask the edge which policy the visitor's region has before the banner is answered
    if (
      !g &&
      opts.regionConsent &&
      opts.remoteConfig !== false &&
      k.rawGate.status("analytics") === "unknown"
    )
      k.firstConfig();
    if (g && !v.wasGranted) {
      v.wasGranted = true;
      const saved = store.get(`${ns}aid`);
      if (saved) {
        // events held before this answer carry the provisional id: they belong to the stored one
        if (saved !== v.anon)
          for (const e of q.items)
            if (e.subject.propertyIdScoped === v.anon) e.subject.propertyIdScoped = saved;
        v.anon = saved;
      } else store.set(`${ns}aid`, v.anon);
      // Kept the first time an id exists and never overwritten after: identify() and a new
      // device id (shared-device cap) leave it alone; reset() and a revoke clear it.
      v.fid = store.get(`${ns}fid`) ?? undefined;
      if (!v.fid) {
        v.fid = v.anon;
        store.set(`${ns}fid`, v.fid);
      }
      try {
        const sv = JSON.parse(store.get(`${ns}sid`) ?? "null");
        if (sv?.id && Date.now() - sv.at < k.sessionTimeout) v.session = sv;
      } catch {
        // no session yet
      }
      k.firstConfig();
      q.persist = k.persistTarget;
      if (s.halted) q.purge();
      else if (q.persist) void k.loadQueue();
      k.schedule(0);
    } else if (!g && v.wasGranted) {
      v.wasGranted = false;
      q.persist = false;
      q.purge();
      for (const key of ["aid", "sid", "acc", "fid"]) store.remove(`${ns}${key}`);
      v.fid = undefined;
      cfgStore.remove(configKey);
      cfgStore.remove(`${ns}flg`);
      // Revoke notice: sent without storage, carries no profile data. With recordConsent it is the
      // withdrawal route (DELETE /v1/consent/self); a reset() sends none: the new anonymous id has
      // answered nothing.
      if (!opts.recordConsent && !v.quiet) sendRevokeNotice();
    } else if (!g) {
      // never granted: keep nothing but the small in-memory buffer
      q.persist = false;
    } else {
      // still granted, some other purpose withdrawn: the edge revokes just those (CS-35)
      const withdrawn = PURPOSES.filter(
        (p) => seen[p] === "granted" && gate.status(p) === "denied",
      );
      if (withdrawn.length && !opts.recordConsent && !v.quiet) sendRevokeNotice(withdrawn);
    }
    for (const p of PURPOSES) seen[p] = gate.status(p);
    if (
      gate.status("personalization") !== "granted" &&
      gate.status("recommendations") !== "granted"
    )
      clearVisit(ns);
    if (gate.status("analytics") === "denied")
      q.purge(); // held events are discarded on denial
    else {
      // a partial withdrawal drops only the queued events nothing is left to send for (CS-35)
      const denied = PURPOSES.filter((p) => gate.status(p) === "denied").map(wirePurpose);
      if (denied.length) q.purge(new Set(denied));
    }
    if (opts.recordConsent && !v.quiet) k.via((d) => d.record());
    if (consentCookie && consentCookieName) {
      const val = PURPOSES.filter((p) => granted(p)).join(",");
      if (val !== consentCookieValue) {
        consentCookieValue = val;
        if (val) consentCookie.set(consentCookieName, val);
        else consentCookie.remove(consentCookieName);
      }
    }
    notifyConsent();
  }

  return {
    onConsent,
    account,
    otel: activeTraceparent,
    note: (name, attrs) => noteVisit(ns, name, attrs),
    // A 421 wrong_region is remembered for the tab's session for an hour, so a new page does not probe again.
    restore() {
      try {
        const kept = JSON.parse(sessionStorage.getItem(`${ns}wr`) ?? "null") as
          | (WrongRegion & { at: number; used?: string; key?: string })
          | null;
        // the record only holds for the endpoint and key it was made for: a fixed region option retries
        if (
          kept &&
          Date.now() - kept.at < 3_600_000 &&
          kept.used === endpoint() &&
          kept.key === opts.propertyKey
        ) {
          s.halted = { region: kept.region, edgeRegion: kept.edgeRegion, endpoint: kept.endpoint };
          q.purge();
        } else sessionStorage.removeItem(`${ns}wr`);
      } catch {
        // no sessionStorage: the first 421 of this page halts it
      }
    },
    /** Keeps the latest failure for diagnostics(): the message and ids only, never an event payload. */
    remember(kind, error, events) {
      const e = error as Record<string, unknown> | null | undefined;
      v.lastError = {
        at: new Date().toISOString(),
        kind,
        message: typeof e?.message === "string" ? e.message : String(error),
        ...(typeof e?.status === "number" ? { status: e.status } : {}),
        ...(typeof e?.code === "string" ? { code: e.code } : {}),
        ...(typeof e?.requestId === "string" && e.requestId ? { requestId: e.requestId } : {}),
        ...(events === undefined ? {} : { events }),
      };
      return v.lastError;
    },
    diag: () => ({
      sdkVersion: SDK_VERSION,
      endpoint: endpoint(),
      propertyKey: opts.propertyKey,
      name: opts.name ?? "",
      disabled: false,
      test: opts.test === true,
      consent: k.consent(),
      anonymousId: granted() ? v.anon : null,
      identified: v.accountId !== undefined,
      online: typeof navigator === "undefined" || navigator.onLine !== false,
      storage: k.custom ? "custom" : k.storageKind,
      queue: {
        length: q.items.length,
        max: k.maxQueue,
        persisted: q.persist,
        sending: s.sending,
        consecutiveFailures: s.failures,
        ...(s.nextRetryAt !== undefined && s.failures > 0
          ? { nextRetryAt: new Date(s.nextRetryAt).toISOString() }
          : {}),
      },
      ...(s.lastSend ? { lastSend: { ...s.lastSend } } : {}),
      ...(v.lastError ? { lastError: { ...v.lastError } } : {}),
      config: {
        loaded: s.cfgLoaded,
        ...(s.etag ? { etag: s.etag } : {}),
        ...(s.cfgFetchedAt ? { fetchedAt: s.cfgFetchedAt } : {}),
        enabled: s.cfg.enabled !== false,
      },
    }),
    reset() {
      // CS-79: the old anonymous id's visitor tokens stop working. Fire and forget: reset never waits
      // on the network, and the token expires on its own if this call is lost.
      const vt = k.visitorToken();
      if (vt && granted()) {
        fetch(url("/v1/visitor-tokens/revoke"), {
          method: "POST",
          keepalive: true,
          headers: {
            ...appHeaders,
            "content-type": "application/json",
            "x-bivrotha-visitor": vt,
          },
          body: JSON.stringify({ subject: v.anon }),
        }).catch(() => {});
      }
      v.accountId = undefined;
      v.groupId = undefined;
      v.groupsByKind = {};
      v.role = opts.role;
      v.anon = uuidv7();
      v.session = { id: uuidv7(), at: 0 };
      v.campaign = undefined;
      q.purge();
      if (v.wasGranted) store.set(`${ns}aid`, v.anon);
      else store.remove(`${ns}aid`);
      store.remove(`${ns}sid`);
      // a new person on this device: their first id is the new anonymous id
      v.fid = v.wasGranted ? v.anon : undefined;
      if (v.fid) store.set(`${ns}fid`, v.fid);
      else store.remove(`${ns}fid`);
      cfgStore.remove(`${ns}flg`);
      // CS-14: the next person starts with nothing: the stored-consent gate is emptied, a static
      // visitor token goes with the old person, and the gate is read again so storage written under
      // the old answers is removed if nothing grants any more. onConsentChange fires either way.
      gate.clear?.();
      v.tokenDropped = true;
      tr.heldIdentity = undefined; // the next person's token is asked for
      k.getDelivery()?.forget(); // the write proof and the recorded answer of the old person
      v.quiet = true;
      try {
        onConsent();
      } finally {
        v.quiet = false;
      }
      // only the revoke notice is skipped: a CMP that still answers is written for the new person
      if (opts.recordConsent) k.via((d) => d.record());
    },
    fctx: () => ({
      endpoint: endpoint(),
      propertyKey: opts.propertyKey,
      version: SDK_VERSION,
      ...(opts.recommendTimeoutMs === undefined
        ? {}
        : { recommendTimeoutMs: opts.recommendTimeoutMs }),
      ...(opts.recommendLocale === undefined ? {} : { recommendLocale: opts.recommendLocale }),
      ...(opts.throwOnError === undefined ? {} : { throwOnError: opts.throwOnError }),
      reportError: k.reportError,
      visitEvents: () => readVisit(ns),
      gate,
      test: opts.test === true,
      subject: () => (granted() ? v.anon : undefined),
      stickyId: () => (granted() ? (v.accountId ?? v.anon) : undefined),
      firstSeenId: () => (granted() ? v.fid : undefined),
      groups: () => ({
        ...(opts.groupId ? { account: opts.groupId } : {}),
        ...v.groupsByKind,
      }),
      http: (op, u, init) => tr.http(op, u, init),
      injected: opts.fetch !== undefined,
      visitorToken: k.visitorToken,
    }),
  };
}
