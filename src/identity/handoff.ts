// First-party handoff (MK-80): one person, several properties of one organisation. The anonymous id
// on this property is carried to another property of the same organisation on a link, and the
// destination joins the two ids. No TCF purposes and no handoff switch: it is one controller. The
// link is made only when the visitor has agreed to personalization on the destination. The token
// lives 60 seconds (up to 300) and redeems once. This is not the cross-domain Network-ID handoff
// (`handoff: { domains }` in the client options), which needs TCF consent and carries a Network ID.
import { DEFAULT_ENDPOINT } from "../core/client-base";
import { ROUTES } from "../core/routes.gen";

/** The query parameter that carries the token on a link. */
export const FIRST_PARTY_PARAM = "bv_h";

/** What the helper needs from the client: `createClient`'s result fits. */
export interface FirstPartyClient {
  getAnonymousId(): string;
  /** The consent state by purpose; the anonymous id is carried only while analytics is granted. */
  consent(): Record<string, string>;
}

export interface FirstPartyHandoffOptions {
  /** The client of this property. */
  client: FirstPartyClient;
  /** This property's public key (the same one the client uses). */
  propertyKey: string;
  /** Edge base URL. Default https://edge.bivrotha.com */
  endpoint?: string;
  /** The app id header, for an app webview with no Origin of its own. */
  appId?: string;
  /** Replaces the global fetch. */
  fetch?: typeof fetch;
  /** Query parameter that carries the token. Default `bv_h`. */
  param?: string;
}

export interface FirstPartyRedeemed {
  /** True when the two ids were joined; false when the visitor has not agreed to personalization here. */
  linked: boolean;
  /** The property that issued the token. */
  sourcePropertyId?: string;
}

export interface FirstPartyHandoff {
  /**
   * A token for `audienceProperty` (a property id of your organisation), or undefined when there is
   * no consent for the anonymous id, the edge refuses (another organisation: 403 not_same_org) or
   * does not answer, so a link built from it still works.
   */
  issue(o: { audienceProperty: string; ttlSeconds?: number }): Promise<string | undefined>;
  /** `url` with the token added as `bv_h`; `url` unchanged when no token could be issued. */
  urlFor(url: string, audienceProperty: string): Promise<string>;
  /** Redeems a token on this property (the destination); null when the edge refuses it. */
  redeem(token: string): Promise<FirstPartyRedeemed | null>;
  /**
   * Redeems the token a link carried: reads `bv_h` from `href` (default the page address), removes
   * it from the address bar and redeems it. Null when the link carries none or the edge refuses it.
   */
  redeemFromUrl(href?: string): Promise<FirstPartyRedeemed | null>;
}

/** Creates the helper; it sends nothing until one of its methods is called. */
export function createFirstPartyHandoff(o: FirstPartyHandoffOptions): FirstPartyHandoff {
  const param = o.param || FIRST_PARTY_PARAM;
  const base = (o.endpoint || DEFAULT_ENDPOINT).replace(/\/+$/, "");
  const subject = () =>
    o.client.consent().analytics === "granted" ? o.client.getAnonymousId() : "";
  const post = async (route: string, body: Record<string, unknown>) => {
    const res = await (o.fetch ?? fetch)(`${base}${route}?k=${encodeURIComponent(o.propertyKey)}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(o.appId ? { "X-Bivrotha-App": o.appId } : {}),
      },
      body: JSON.stringify(body),
    });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
  };
  const self: FirstPartyHandoff = {
    async issue({ audienceProperty, ttlSeconds }) {
      const id = subject();
      if (!id) return undefined;
      try {
        const j = await post(ROUTES.handoffIssue, {
          kind: "first_party",
          subject: id,
          audienceProperty,
          ...(ttlSeconds ? { ttlSeconds } : {}),
        });
        return typeof j?.token === "string" ? j.token : undefined;
      } catch {
        return undefined;
      }
    },
    async urlFor(url, audienceProperty) {
      const token = await self.issue({ audienceProperty });
      if (!token) return url;
      try {
        const u = new URL(url, typeof location === "undefined" ? undefined : location.href);
        u.searchParams.set(param, token);
        return u.href;
      } catch {
        return url;
      }
    },
    async redeem(token) {
      const id = subject();
      if (!id || !token) return null;
      try {
        const j = await post(ROUTES.handoffRedeem, { token, subject: id });
        if (typeof j?.linked !== "boolean") return null;
        return {
          linked: j.linked,
          ...(typeof j.sourcePropertyId === "string"
            ? { sourcePropertyId: j.sourcePropertyId }
            : {}),
        };
      } catch {
        return null;
      }
    },
    async redeemFromUrl(href) {
      let token: string | null;
      try {
        const u = new URL(href ?? location.href);
        token = u.searchParams.get(param);
        if (token && href === undefined) {
          u.searchParams.delete(param);
          history.replaceState(history.state, "", u.pathname + u.search + u.hash);
        }
      } catch {
        return null;
      }
      return token ? self.redeem(token) : null;
    },
  };
  return self;
}
