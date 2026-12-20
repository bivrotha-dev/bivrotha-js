import { unit } from "../core/rules";
import type { SdkChannel } from "../core/types";

/** jsDelivr mirrors npm; any static host with the same layout works (`cdn` option). */
export const DEFAULT_CDN = "https://cdn.jsdelivr.net/npm/@bivrotha/sdk";

export interface Pick {
  version: string;
  integrity: string | undefined;
}

/**
 * The version the loader loads under a release channel (WEB-18). A visitor with an anonymous id is
 * bucketed stickily; without one (no consent yet, nothing stored) the bucket is per page load.
 * A version without an SRI hash in the channel is never loaded: the pinned fallback is used instead.
 */
export function pickVersion(ch: SdkChannel | undefined, fallback: Pick, bucket: number): Pick {
  if (!ch?.stable) return fallback;
  let v = ch.stable;
  if (ch.candidate && bucket * 100 < ch.candidate.pct) v = ch.candidate.version;
  const sri = ch.integrity?.[v];
  return sri ? { version: v, integrity: sri } : fallback;
}

/** Same bucket the snippet computes in the browser (FNV-1a 32 of the anonymous id). */
export const rolloutBucket = (anonymousId: string | null): number =>
  anonymousId ? unit("sdk-rollout", anonymousId) : Math.random();

export interface SnippetOptions {
  propertyKey: string;
  /** Pinned version, e.g. "0.2.0" (from dist/manifest.json). */
  version: string;
  /**
   * SRI of the file `build` names for that version (manifest `files["bivrotha.global.js"].integrity`,
   * or `files["bivrotha.core.global.js"].integrity` for `build: "core"`).
   */
  integrity: string;
  /**
   * `"full"` (default) loads `bivrotha.global.js`, everything in one file. `"core"` loads the small
   * `bivrotha.core.global.js`, which fetches flags, features, slots and the debug overlay as separate
   * add-on files, with the SRI hashes it carries, on first use. Not with `channel`: the channel's
   * integrity map pins `bivrotha.global.js`.
   */
  build?: "full" | "core";
  /**
   * Options passed to init (consent, autocapture…); must be JSON-serialisable. To share the consent
   * choice with your server before any app code runs, set `consentCookie: true` here (DX-4).
   */
  init?: Record<string, unknown>;
  /**
   * Follow the property's release channel from the remote config instead of the pinned version.
   * Ignored (the pinned version loads) when `init.storage` is not a string: the anonymous id the
   * bucketing reads is then in a store the snippet cannot see.
   */
  channel?: boolean;
  cdn?: string;
  endpoint?: string;
  /** CSP nonce: set on the inline `<script>` and on the injected SDK script. */
  nonce?: string;
  /**
   * Window global for this property (default "bv"). A second property on the same page uses its
   * own global and its own `init.name`, e.g. `{ global: "bvShop", init: { name: "shop" } }`, then
   * `bvShop("track", …)`. Each loads its own SDK copy with separate storage.
   */
  global?: string;
  /**
   * Name of the Trusted Types policy the snippet creates when the page has `window.trustedTypes`
   * (default `"bivrotha"`; list it in `trusted-types`). Its `createScriptURL` accepts only the
   * pinned `cdn` prefix, so a page cannot be made to load another script through it. `false`
   * creates none: the page's own default policy then decides.
   * @since unreleased
   */
  trustedTypesPolicy?: string | false;
}

/** Storage key of the anonymous id for an init `name` (same namespace as the client). */
export const aidKey = (name?: unknown): string =>
  typeof name === "string" && name ? `bvr_${name}_aid` : "bvr_aid";

const js = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/**
 * HTML for the async loader (WEB-12): defines `bv(...)`, which queues calls in `bv.q` until the SDK
 * arrives, then loads the SDK with Subresource Integrity. Calls look like
 * `bv("track", "signup", { plan: "pro" })`.
 */
export function loaderSnippet(o: SnippetOptions): string {
  const g = o.global ?? "bv";
  const build = o.build ?? "full";
  if (build !== "full" && build !== "core")
    throw new Error(`loaderSnippet: invalid build "${build}"`);
  if (build === "core" && o.channel)
    throw new Error(
      'loaderSnippet: `channel` pins bivrotha.global.js by version; use build: "full" with it',
    );
  const file = build === "core" ? "bivrotha.core.global.js" : "bivrotha.global.js";
  if (!/^[A-Za-z_$][\w$]*$/.test(g)) throw new Error(`loaderSnippet: invalid global "${g}"`);
  // two properties under one storage namespace would share ids and queues
  if (g !== "bv" && !(typeof o.init?.name === "string" && o.init.name))
    throw new Error("loaderSnippet: a `global` other than bv needs its own `init.name`");
  const cdn = (o.cdn ?? DEFAULT_CDN).replace(/\/$/, "");
  const init = js({ propertyKey: o.propertyKey, ...o.init });
  const n = o.nonce ? js(o.nonce) : "";
  const safeNonce = o.nonce?.replace(/[^A-Za-z0-9+/=_-]/g, "");
  const open = safeNonce ? `<script nonce="${safeNonce}">` : "<script>";
  const G = js(g);
  const stub = `var b=w[${G}]=w[${G}]||function(){(b.q=b.q||[]).push(arguments)};b.q=b.q||[];b("init",${init});`;
  const tt = o.trustedTypesPolicy === undefined ? "bivrotha" : o.trustedTypesPolicy;
  if (tt !== false && !/^[A-Za-z0-9-#=_/@.%]+$/.test(tt))
    throw new Error(`loaderSnippet: invalid trustedTypesPolicy "${tt}"`);
  // One policy per page, shared by every snippet on it (a second createPolicy of a name is a CSP violation).
  const trust =
    tt === false
      ? "function(u){return u}"
      : `function(u,p){var t=w.trustedTypes,r;if(!t||!t.createPolicy)return u;r=w.__bvTrustedTypes=w.__bvTrustedTypes||{allowed:[]};` +
        `r.allowed.indexOf(p)<0&&r.allowed.push(p);try{r.policy=r.policy||t.createPolicy(${js(tt)},{createScriptURL:function(x){` +
        `for(var i=0;i<r.allowed.length;i++)if(x.indexOf(r.allowed[i])===0)return x;throw new TypeError("bivrotha: script URL not allowed")}});` +
        `return r.policy.createScriptURL(u)}catch(e){return u}}`;
  const load = `var T=${trust};function L(v,i){var s=d.createElement("script");s.async=1;s.src=T(${js(cdn)}+"@"+v+"/dist/${file}",${js(cdn)}+"@");s.integrity=i;s.crossOrigin="anonymous";${g === "bv" ? "" : `s.setAttribute("data-bv-global",${G});`}${n ? `s.nonce=${n};` : ""}d.head.appendChild(s)}`;
  // A custom storage object cannot be written into a snippet (init must be JSON), and the id the
  // channel bucketing reads is not in localStorage or a cookie then: the pinned version loads.
  const storageObject = o.init?.storage !== undefined && typeof o.init.storage !== "string";
  if (!o.channel || storageObject) {
    return `${open}!function(w,d){${stub}${load}L(${js(o.version)},${js(o.integrity)})}(window,document);</script>`;
  }
  const ep = (o.endpoint ?? "https://edge.bivrotha.com").replace(/\/$/, "");
  // Read the anonymous id where the client keeps it: `name` namespace, cookie or localStorage.
  const key = js(aidKey(o.init?.name));
  const read =
    o.init?.storage === "cookie"
      ? `d.cookie.split("; ").forEach(function(c){var i=c.indexOf("=");` +
        `if(c.slice(0,i)===${key})a=decodeURIComponent(c.slice(i+1))})`
      : `a=localStorage.getItem(${key})`;
  // Bucket: FNV-1a 32 of "sdk-rollout\0<aid>" (same as rolloutBucket), else random. Fallback = pinned.
  const pick = `function H(a){var h=2166136261,t="sdk-rollout\\u0000"+a,n=0;for(;n<t.length;n++){h^=t.charCodeAt(n);h=Math.imul(h,16777619)>>>0}return h/4294967296}`;
  return `${open}!function(w,d){${stub}${load}${pick}var F=[${js(o.version)},${js(o.integrity)}],a=null;try{${read}}catch(e){}fetch(${js(ep)}+"/v1/sdk-config?k="+encodeURIComponent(${js(o.propertyKey)})).then(function(r){return r.ok?r.json():{}}).catch(function(){return{}}).then(function(c){var s=c&&c.sdk,v=s&&s.stable,u=a?H(a):Math.random(),i;if(v&&s.candidate&&u*100<s.candidate.pct)v=s.candidate.version;i=v&&s.integrity&&s.integrity[v];i?L(v,i):L(F[0],F[1])})}(window,document);</script>`;
}
