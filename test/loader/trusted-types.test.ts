import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CDN, loaderSnippet } from "../../src/loader/index";
import { trustedScriptUrl } from "../../src/loader/trusted-types";

const inner = (html: string) => html.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
type Rules = { createScriptURL(u: string): string };

let created: { name: string; rules: Rules }[] = [];
let loaded: HTMLScriptElement[] = [];
beforeEach(() => {
  created = [];
  loaded = [];
  vi.stubGlobal("trustedTypes", {
    createPolicy: (name: string, rules: Rules) => {
      created.push({ name, rules });
      return { createScriptURL: (u: string) => rules.createScriptURL(u) };
    },
  });
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(n: T): T => {
    loaded.push(n as unknown as HTMLScriptElement);
    return n;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "bv");
  Reflect.deleteProperty(window, "__bvTrustedTypes");
});

describe("loader Trusted Types policy (DX-27)", () => {
  const snippet = (o: object = {}) =>
    loaderSnippet({ propertyKey: "pk", version: "0.5.0", integrity: "sha384-x", ...o });

  it("creates the bivrotha policy and uses it for script.src", () => {
    new Function(inner(snippet()))();
    expect(created.map((c) => c.name)).toEqual(["bivrotha"]);
    expect(loaded[0]?.src).toBe(`${DEFAULT_CDN}@0.5.0/dist/bivrotha.global.js`);
  });

  it("the policy rejects a URL outside the pinned CDN prefix", () => {
    new Function(inner(snippet()))();
    const rules = created[0]?.rules as Rules;
    expect(rules.createScriptURL(`${DEFAULT_CDN}@0.5.0/dist/bivrotha.global.js`)).toContain(
      "0.5.0",
    );
    expect(() => rules.createScriptURL("https://evil.example/x.js")).toThrow(/not allowed/);
    expect(() => rules.createScriptURL(`${DEFAULT_CDN}.evil.example/x.js`)).toThrow();
  });

  it("accepts the src given as cdn, and names the policy from the option", () => {
    new Function(
      inner(snippet({ cdn: "https://static.example.com/sdk", trustedTypesPolicy: "my-sdk" })),
    )();
    expect(created[0]?.name).toBe("my-sdk");
    expect(loaded[0]?.src).toBe("https://static.example.com/sdk@0.5.0/dist/bivrotha.global.js");
  });

  it("trustedTypesPolicy: false creates no policy", () => {
    new Function(inner(snippet({ trustedTypesPolicy: false })))();
    expect(created).toEqual([]);
    expect(loaded[0]?.src).toContain("bivrotha.global.js");
  });

  it("a second snippet on the page reuses the policy instead of creating a duplicate", () => {
    new Function(inner(snippet()))();
    new Function(inner(snippet({ global: "bvShop", init: { name: "shop" } })))();
    expect(created).toHaveLength(1);
    expect(loaded).toHaveLength(2);
  });

  it("works without window.trustedTypes", () => {
    vi.unstubAllGlobals();
    new Function(inner(snippet()))();
    expect(loaded[0]?.src).toContain("0.5.0");
  });

  it("rejects an invalid policy name", () => {
    expect(() => snippet({ trustedTypesPolicy: 'x"y' })).toThrow(/trustedTypesPolicy/);
  });
});

describe("trustedScriptUrl (core build add-ons)", () => {
  it("refuses a URL outside its folder", () => {
    expect(() =>
      trustedScriptUrl("https://evil.example/a.js", "https://cdn.example/sdk/"),
    ).toThrow();
  });
  it("passes a URL under the folder through the policy", () => {
    expect(
      trustedScriptUrl(
        "https://cdn.example/sdk/bivrotha.features.global.js",
        "https://cdn.example/sdk/",
      ),
    ).toContain("features");
    expect(created.map((c) => c.name)).toEqual(["bivrotha"]);
  });
  it("shares one registry with a loader snippet on the same page", () => {
    new Function(
      inner(loaderSnippet({ propertyKey: "pk", version: "0.5.0", integrity: "sha384-x" })),
    )();
    const base = `${DEFAULT_CDN}@0.5.0/dist/`;
    const url = trustedScriptUrl(`${base}bivrotha.x.global.js`, base);
    expect(url).toBe(`${base}bivrotha.x.global.js`);
    expect(created).toHaveLength(1);
    expect(created[0]?.rules.createScriptURL(url)).toBe(url);
  });
});
