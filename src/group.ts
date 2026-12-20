// MK-7, MK-8: reads with a group-bound token (`g1...`, minted by a server with POST /v1/group-tokens).
// The token reaches one group's routes only, so a seller's page can hold it. No dependencies.

/** How a group token call went wrong: the edge's code (`group_mismatch`, `bad_token`, ...). */
export class GroupTokenError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GroupTokenError";
  }
}

/** A count under the organisation's floor is a band, never a value. */
export type BandedCount = number | { value: null; band: string };

/** An amount of money: `amount` is a decimal string. */
export interface GroupMoney {
  currency: string;
  amount: string;
}

/** An item and how often the person did the thing with it at the group. */
export interface GroupItemCount {
  itemId: string;
  count: number;
  lastAt: string | null;
}

/** A category or brand the person looked at or bought at the group. */
export interface GroupFacet {
  value: string;
  viewed: number;
  bought: number;
}

/** One person's relationship with one group (GET /v1/groups/{group}/subjects/{subject}). */
export interface GroupSubject {
  groupId?: string;
  /** The subject, echoed exactly as the caller sent it. */
  subject: string;
  known: boolean;
  purpose?: string;
  access?: { allowed: boolean; reason?: string };
  firstSeen?: string | null;
  lastSeen?: string | null;
  events30d?: number;
  items?: { viewed: GroupItemCount[]; saved: GroupItemCount[] };
  offers?: { count: number; lastAt: string | null };
  orders?: { count: number; firstAt: string | null; lastAt: string | null };
  spend?: GroupMoney[];
  returns?: { count: number; refunded: GroupMoney[] };
  messages?: { count: number; lastAt: string | null };
  categories?: GroupFacet[];
  brands?: GroupFacet[];
  audiences?: { id: string; name: string }[];
  traits?: Record<string, unknown>;
}

export interface GroupClientOptions {
  /** The group-bound token a server minted. */
  token: string;
  /** The group the token is bound to. */
  group: string;
  /** Edge base URL. Default https://edge.bivrotha.com. */
  host?: string;
  /** Default: global fetch. */
  fetch?: typeof fetch;
}

export interface GroupClient {
  /** The relationship of one person with the group (needs scope group:relationship). */
  subject(subject: string, opts?: { purpose?: string }): Promise<GroupSubject>;
  /** The same for 1 to 100 people, in request order (needs group:relationship). */
  subjects(subjects: string[], opts?: { purpose?: string }): Promise<GroupSubject[]>;
  /** Merge the traits the group keeps about a person; null deletes a key (needs group:relationship:write). */
  setSubjectTraits(subject: string, traits: Record<string, unknown>): Promise<GroupSubject>;
  /** The group document the organisation's policy allows (needs group:read). */
  read(opts?: { purpose?: string }): Promise<Record<string, unknown>>;
  /** Run an analytics query over the group's events (needs group:analytics); counts under the floor are banded. */
  analytics(query: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Where the group stands among the groups of its kind, for the benchmark `name` or all (needs group:analytics). */
  benchmarks(opts?: { name?: string; day?: string }): Promise<Record<string, unknown>>;
}

export const MAX_GROUP_SUBJECTS = 100;

/** A client for one group token. Every call is a request to the edge; nothing is stored. */
export function groupClient(o: GroupClientOptions): GroupClient {
  if (!o.token.startsWith("g1.")) throw new TypeError("a group token starts with g1.");
  const base = (o.host ?? "https://edge.bivrotha.com").replace(/\/$/, "");
  const f = o.fetch ?? globalThis.fetch.bind(globalThis);
  const g = encodeURIComponent(o.group);
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await f(`${base}/v1/groups/${g}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${o.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? null : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string | { code?: string; message?: string };
      message?: string;
    };
    if (!res.ok) {
      const code = typeof data.error === "string" ? data.error : (data.error?.code ?? "error");
      const message =
        (typeof data.error === "object" ? data.error?.message : undefined) ?? data.message ?? code;
      throw new GroupTokenError(res.status, code, message);
    }
    return data as T;
  };
  const qs = (opts?: { purpose?: string }) =>
    opts?.purpose ? `?purpose=${encodeURIComponent(opts.purpose)}` : "";
  return {
    subject: (s, opts) =>
      call("GET", `/subjects/${encodeURIComponent(s)}${qs(opts)}`),
    async subjects(list, opts) {
      if (list.length < 1 || list.length > MAX_GROUP_SUBJECTS)
        throw new RangeError(`subjects takes 1 to ${MAX_GROUP_SUBJECTS} people`);
      const r = await call<{ results: GroupSubject[] }>("POST", `/subjects/lookup${qs(opts)}`, {
        subjects: list,
      });
      return r.results;
    },
    setSubjectTraits: (s, traits) =>
      call("PUT", `/subjects/${encodeURIComponent(s)}`, { traits }),
    read: (opts) => call("GET", qs(opts)),
    analytics: (query) => call("POST", "/analytics/query", query),
    benchmarks: (opts) => {
      const q = new URLSearchParams();
      if (opts?.name) q.set("name", opts.name);
      if (opts?.day) q.set("day", opts.day);
      return call("GET", `/benchmarks${q.size ? `?${q}` : ""}`);
    },
  };
}
