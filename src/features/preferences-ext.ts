import type { Preferences, PreferencesCleared } from "../core/edge-types.gen";
import { applyPreferenceKeys } from "../preference-keys";
import type { FeaturesCtx } from "./index";

/** Channels a topic row switches (the preference centre's columns). */
export type TopicChannel = "email" | "sms" | "push" | "in_app" | "chat";

/** A topic the org offers (GET /v1/preferences/topics). */
export interface Topic {
  key: string;
  label: string;
  description: string;
  /** What a person with no stated value gets, per channel. */
  defaults: Partial<Record<TopicChannel, boolean>>;
  /** Transactional: it ignores a pause and a topic opt-out. */
  required: boolean;
}

export interface TopicList {
  topics: Topic[];
  channels: TopicChannel[];
}

/** Channels a person can be messaged on, and the states of one (IN-21). */
export type SubscriptionChannel = "email" | "sms" | "push";
export type SubscriptionState = "subscribed" | "unsubscribed";

/** Record of an opt-in made for one group (a store, a brand): kept with its group-scoped receipt. */
export interface PreferenceConsent {
  /** Where the answer was given: "checkout", "preference_centre", ... (at most 64 characters). */
  source?: string;
  /** Free text kept with the receipt (at most 500 characters). */
  note?: string;
  noticeVersion?: string;
}

/** One key of the org's preference vocabulary (`get({definitions: true})`). */
export interface PreferenceDefinition {
  key: string;
  type: string;
  /** What to call the key; empty when none is set (use the key with underscores as spaces). */
  label: string;
  /** BCP 47 tag -> label: look up the page language, its language part, then `label`. */
  labels: Record<string, string>;
  /** Heading to list the key under; empty for none. */
  displayGroup: string;
  /** Position within the group, lowest first, then by key. */
  order: number;
  allowed: string[];
  /** Most entries a list value may hold; null means 100. */
  maxItems: number | null;
  /** `object_list` only: the declared fields of one entry. */
  fields: { name: string; type: string; label?: string; labels?: Record<string, string> }[] | null;
  /** True for a built-in key. */
  standard: boolean;
}

/** `group` stores or reads the values for one group; `consent` goes with a group channel opt-in. */
export interface PreferenceOptions {
  group?: string;
  consent?: PreferenceConsent;
  /** `get` only: also return `definitions`, the org's keys with label, translations, group and order (PF-79). */
  definitions?: boolean;
  /** `get` only: read just these entries (1..50), each a name or an aspect key such as `commerce.favorite_brands` (PF-71). */
  keys?: string[];
}

/**
 * Group-scoped preferences (MK-12), topics and pause (MK-89) for the current visitor. Like the
 * rest of the preferences API it needs only an anonymous id, no personalization grant: a person
 * can always see and change what they told us.
 */
export function createPreferencesExt(ctx: FeaturesCtx) {
  const { failed } = ctx;
  const http = ctx.http ?? ((_op: string, u: string, i?: RequestInit) => fetch(u, i));
  const base = ctx.endpoint.replace(/\/$/, "");
  const key = encodeURIComponent(ctx.propertyKey);
  const vt = (h: Record<string, string> = {}): Record<string, string> => {
    const t = ctx.visitorToken?.();
    return t ? { ...h, "x-bivrotha-visitor": t } : h;
  };
  const url = (path: string, group?: string) => {
    const s = ctx.subject();
    if (!s) return undefined;
    const g = group ? `&group=${encodeURIComponent(group)}` : "";
    return `${base}/v1/profiles/${encodeURIComponent(s)}/preferences${path}?k=${key}${g}`;
  };
  async function call<T = Preferences>(
    method: "GET" | "PUT" | "DELETE",
    o: PreferenceOptions,
    body?: unknown,
  ): Promise<T | null> {
    const u = url("", o.group);
    if (!u) return null;
    const withDefs = method === "GET" && o.definitions && !o.group ? "&include=definitions" : "";
    const q = new URLSearchParams();
    if (method === "GET") applyPreferenceKeys(q, o.keys);
    const withKeys = q.size ? `&${q}` : "";
    const res = await http("preferences", `${u}${withDefs}${withKeys}`, {
      method,
      headers: body ? vt({ "content-type": "application/json" }) : vt(),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) return failed(res, "preferences");
    return (await res.json()) as T;
  }
  const set = (values: Record<string, unknown>, o: PreferenceOptions = {}) =>
    call("PUT", o, { values, ...(o.consent ? { consent: o.consent } : {}) });
  return {
    get: (o: PreferenceOptions = {}) => call("GET", o),
    /** `null` clears one key. With `group`, only the channel switches are stored per group. */
    set,
    clear: (o: PreferenceOptions = {}) => call<PreferencesCleared>("DELETE", o),
    /**
     * The topics the org offers, in display order, and the channels to ask about (those of its live
     * journeys and those a topic has a default for).
     */
    async topics(): Promise<TopicList> {
      const res = await http("preferences", `${base}/v1/preferences/topics?k=${key}`, {
        headers: vt(),
      });
      if (!res.ok) return failed(res, "preferences");
      const j = (await res.json()) as Partial<TopicList>;
      return { topics: j.topics ?? [], channels: j.channels ?? [] };
    },
    /** Switches one topic on or off for one channel; `null` goes back to the org's default. */
    setTopic: (topic: string, channel: TopicChannel, on: boolean | null) =>
      set({ topics: { [topic]: { [channel]: on } } }),
    /** No journey message reaches the visitor before `until` (required topics still do). */
    pause: (until: Date | string) =>
      set({ paused_until: typeof until === "string" ? until : until.toISOString() }),
    /** Ends a pause. */
    resume: () => set({ paused_until: null }),
    /**
     * Sets whether email, SMS or push may still be used to message this visitor (POST
     * /v1/subscriptions). An unsubscribe lands on every id of the person; messaging destinations
     * then skip that channel. Needs no grant: a person can always stop being messaged.
     */
    async setSubscription(
      channel: SubscriptionChannel,
      state: SubscriptionState,
      reason?: string,
    ): Promise<{ channel: string; state: string } | null> {
      const subject = ctx.subject();
      if (!subject) return null;
      const res = await fetch(`${base}/v1/subscriptions?k=${key}`, {
        method: "POST",
        headers: vt({ "content-type": "application/json" }),
        body: JSON.stringify({ subject, channel, state, ...(reason ? { reason } : {}) }),
      });
      if (!res.ok) throw new Error(`subscriptions: status ${res.status}`);
      return (await res.json()) as { channel: string; state: string };
    },
  };
}

export type PreferencesExt = ReturnType<typeof createPreferencesExt>;
