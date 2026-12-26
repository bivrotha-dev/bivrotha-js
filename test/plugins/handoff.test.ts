import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentGate, ConsentStatus } from "../../src/core/types";
import {
  type HandoffHost,
  hostListed,
  NID_KEY,
  startHandoff,
  withToken,
} from "../../src/plugins/handoff";

let status: ConsentStatus;
let listeners: Set<() => void>;
const gate: ConsentGate = {
  status: () => status,
  subscribe: (f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  },
};

type Call = { path: string; body: Record<string, unknown> };
let calls: Call[];
let assign: ReturnType<typeof vi.spyOn>;
let answer: (path: string) => { status: number; body: unknown };
const fakeFetch = vi.fn(async (u: unknown, init?: RequestInit) => {
  const url = new URL(String(u));
  calls.push({ path: url.pathname, body: JSON.parse(String(init?.body ?? "{}")) });
  const a = answer(url.pathname);
  return new Response(JSON.stringify(a.body), { status: a.status });
});

const host = (extra: Partial<HandoffHost> = {}): HandoffHost => ({
  endpoint: () => "https://edge.example",
  propertyKey: "bvp_k",
  gate,
  subject: () => (status === "granted" ? "anon_a" : undefined),
  log: { error() {}, warn() {}, info() {}, debug() {} },
  ...extra,
});

const settle = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => {
  status = "granted";
  listeners = new Set();
  calls = [];
  answer = (p) =>
    p.endsWith("/issue")
      ? { status: 200, body: { token: "ho_1" } }
      : { status: 200, body: { network_id: "nid_1", same_org: false } };
  localStorage.clear();
  // a click that follows a listed link leaves the window on that host: start every test on the page
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(
    "http://localhost:3000/page?x=1",
  );
  vi.stubGlobal("fetch", fakeFetch);
  fakeFetch.mockClear();
  // a held click ends in location.assign, which would move the test window to the listed host
  assign = vi.spyOn(location, "assign").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  assign.mockRestore();
});

const link = (href: string) => {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  document.body.appendChild(a);
  return a;
};
/** Clicks `a`; what its href was while the click was being handled, and whether it was cancelled. */
function click(a: HTMLElement) {
  let seen: string | null = null;
  let prevented = false;
  const peek = (e: Event) => {
    seen = a.getAttribute("href");
    prevented = e.defaultPrevented; // what the SDK did, before this listener cancels the navigation
    e.preventDefault(); // a later (bubble) listener: stops the page from really navigating in the test
  };
  document.addEventListener("click", peek);
  a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  document.removeEventListener("click", peek);
  return { seen: seen as string | null, prevented };
}

describe("L4: the Network ID the ID module reads", () => {
  it("is stored when a token is issued on the source site", async () => {
    answer = () => ({ status: 200, body: { token: "ho_1", network_id: "nid_src" } });
    const stop = startHandoff(host(), { domains: ["other.example"] });
    link("https://other.example/x").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(localStorage.getItem(NID_KEY)).toBe("nid_src");
    stop();
  });
});

describe("handoff helpers", () => {
  it("lists a host exactly or by wildcard", () => {
    expect(hostListed("shop.example.com", ["shop.example.com"])).toBe(true);
    expect(hostListed("SHOP.example.com", ["shop.Example.com"])).toBe(true);
    expect(hostListed("a.example.com", ["*.example.com"])).toBe(true);
    expect(hostListed("example.com", ["*.example.com"])).toBe(false);
    expect(hostListed("evilexample.com", ["*.example.com"])).toBe(false);
    expect(hostListed("other.com", ["shop.example.com"])).toBe(false);
  });
  it("sets the token and keeps query and hash; only web urls", () => {
    expect(withToken("https://s.example.com/a?x=1#h", "_bvh", "t")).toBe(
      "https://s.example.com/a?x=1&_bvh=t#h",
    );
    expect(withToken("mailto:a@b.co", "_bvh", "t")).toBeUndefined();
  });
});

describe("handoff on departure", () => {
  it("decorates a click with a token prepared on pointerdown, once", async () => {
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    const a = link("https://shop.example.com/cart?x=1");
    a.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(calls).toEqual([
      {
        path: "/v1/handoff/issue",
        body: { subject: "anon_a", audience: "https://shop.example.com" },
      },
    ]);
    const first = click(a);
    expect(first.seen).toBe("https://shop.example.com/cart?x=1&_bvh=ho_1");
    expect(first.prevented).toBe(false); // the browser carries on with the decorated href
    await settle();
    expect(a.getAttribute("href")).toBe("https://shop.example.com/cart?x=1"); // restored
    expect(click(a).seen).toBe("https://shop.example.com/cart?x=1"); // the token was used up
    stop();
  });

  it("sends the TCF purposes when the page has a CMP", async () => {
    const stop = startHandoff(host({ tcfPurposes: async () => [true, false, false, true] }), {
      domains: ["shop.example.com"],
    });
    link("https://shop.example.com/").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(calls[0]?.body.tcf_purposes).toEqual([true, false, false, true]);
    stop();
  });

  it("leaves other hosts, same-origin links and a closed gate alone", async () => {
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    const other = link("https://other.example.com/");
    other.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    const same = link(`${location.origin}/inside`);
    same.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    status = "unknown";
    const a = link("https://shop.example.com/");
    a.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(calls).toEqual([]);
    expect(click(other).seen).toBe("https://other.example.com/");
    expect(click(a).seen).toBe("https://shop.example.com/");
    stop();
  });

  it("a refused issue leaves the link as it is", async () => {
    answer = () => ({ status: 403, body: { error: "consent_required" } });
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    const a = link("https://shop.example.com/");
    a.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(click(a).seen).toBe("https://shop.example.com/");
    stop();
  });

  it("a click that has no token yet is held, and goes on without it after 300 ms", async () => {
    vi.useFakeTimers();
    answer = () => ({ status: 200, body: {} });
    const go = vi.spyOn(location, "assign").mockImplementation(() => {});
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    const a = link("https://shop.example.com/x");
    const r = click(a);
    expect(r.prevented).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(go).toHaveBeenCalledWith("https://shop.example.com/x");
    stop();
    vi.useRealTimers();
  });

  it("decorates a GET form with a hidden field and a POST form with its action", async () => {
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    const f = document.createElement("form");
    f.method = "get";
    f.action = "https://shop.example.com/search";
    document.body.appendChild(f);
    f.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    let field: string | null = null;
    const peek = () => {
      field = (f.querySelector('input[name="_bvh"]') as HTMLInputElement | null)?.value ?? null;
    };
    document.addEventListener("submit", peek);
    f.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    document.removeEventListener("submit", peek);
    expect(field).toBe("ho_1");
    await settle();
    expect(f.querySelector('input[name="_bvh"]')).toBeNull();
    stop();
  });
});

describe("handoff on arrival", () => {
  it("redeems the token, cleans the url and keeps the network id", async () => {
    history.replaceState({}, "", "/page?x=1&_bvh=tok_1#h");
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    expect(location.search).toBe("?x=1");
    expect(location.hash).toBe("#h");
    await settle();
    expect(calls).toEqual([
      { path: "/v1/handoff/redeem", body: { token: "tok_1", subject: "anon_a" } },
    ]);
    expect(localStorage.getItem(NID_KEY)).toBe("nid_1");
    stop();
  });

  it("waits for consent, then redeems once", async () => {
    status = "unknown";
    history.replaceState({}, "", "/page?_bvh=tok_2");
    const stop = startHandoff(host(), { domains: ["shop.example.com"], param: "_bvh" });
    await settle();
    expect(calls).toEqual([]);
    expect(location.search).toBe(""); // the token is out of the url before consent
    status = "granted";
    for (const f of listeners) f();
    await settle();
    for (const f of listeners) f();
    await settle();
    expect(calls.map((c) => c.path)).toEqual(["/v1/handoff/redeem"]);
    stop();
  });

  it("a refused redeem stores nothing; a custom parameter name is read", async () => {
    answer = () => ({ status: 409, body: { error: "replay" } });
    history.replaceState({}, "", "/page?h=tok_3");
    const stop = startHandoff(host(), { domains: ["shop.example.com"], param: "h" });
    await settle();
    expect(calls[0]?.body.token).toBe("tok_3");
    expect(localStorage.getItem(NID_KEY)).toBeNull();
    stop();
  });

  it("stop removes the listeners", async () => {
    const stop = startHandoff(host(), { domains: ["shop.example.com"] });
    stop();
    const a = link("https://shop.example.com/");
    a.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(calls).toEqual([]);
  });
});

describe("handoff across the organization's own domains", () => {
  it("asks for a first-party token and carries it under its own parameter", async () => {
    const stop = startHandoff(host(), { domains: ["shop.example.com"], firstParty: true });
    const a = link("https://shop.example.com/cart");
    a.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(calls[0]?.body).toMatchObject({
      kind: "first_party",
      subject: "anon_a",
      audience: "https://shop.example.com",
    });
    expect(click(a).seen).toContain("_bvf=ho_1");
    a.remove();
    stop();
  });
});
