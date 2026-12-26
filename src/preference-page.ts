/**
 * Headless preference page (`@bivrotha/sdk/preference-page`): no DOM, no styles. Loads the JSON
 * description of one person's page behind a preferences link and writes what they change; render
 * the `parts` with your own components.
 */
export interface PreferencePagePart {
  type: string;
  key?: string;
  value?: unknown;
  items?: Record<string, unknown>[];
  [more: string]: unknown;
}

export interface PreferencePage {
  version: number;
  preselect: { topic: string | null; channel: string | null };
  parts: PreferencePagePart[];
}

export interface PreferenceChange {
  set?: Record<string, unknown>;
  /** Change one group's (one seller's) own switches. */
  group?: string;
  removeInterests?: string[];
  correctInterest?: { from: string; to: string };
}

export interface PreferencePageOptions {
  /** The `link` query value of the preferences link. */
  link: string;
  /** Where the page API lives. Default: the hosted app. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export function preferencePage(o: PreferencePageOptions) {
  const url = `${(o.baseUrl ?? "https://bivrotha.com").replace(/\/$/, "")}/api/v1/rights/preferences/link?link=${encodeURIComponent(o.link)}`;
  const call = async (init?: RequestInit): Promise<PreferencePage> => {
    const r = await (o.fetch ?? fetch)(url, init);
    if (!r.ok) throw new Error(`preference page: HTTP ${r.status}`);
    return (await r.json()) as PreferencePage;
  };
  const save = (change: PreferenceChange) =>
    call({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change),
    });
  return {
    load: () => call(),
    save,
    setTopic: (topic: string, channel: string, on: boolean) =>
      save({ set: { topics: { [topic]: { [channel]: on } } } }),
    setChannel: (channel: string, on: boolean) => save({ set: { [`channel_${channel}`]: on } }),
    /** Pause every message until `until`; null resumes. */
    pause: (until: Date | null) =>
      save({ set: { paused_until: until ? until.toISOString() : null } }),
    removeInterest: (node: string) => save({ removeInterests: [node] }),
  };
}
