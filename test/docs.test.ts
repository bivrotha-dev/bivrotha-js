// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url).href);
const page = readFileSync(`${root}docs/loader-and-csp.md`, "utf8");

describe("docs/loader-and-csp.md", () => {
  it("states what the script-tag build loads, and the channel and overlay facts", () => {
    expect(page).toContain("The script-tag build is one file and loads nothing else");
    expect(page).toContain("**Release channel.**");
    expect(page).toContain("/v1/sdk-config");
    expect(page).toContain("`sendBeacon` is governed by `connect-src`");
    expect(page).toContain("debugOverlay: false");
    // slots do not use innerHTML: the page must not say they do
    expect(page).not.toMatch(/slots use `innerHTML`|overlay and slots use/);
  });

  const built = existsSync(`${root}dist/bivrotha.global.js`);
  it.skipIf(!built)("is true of the built bivrotha.global.js", () => {
    const text = readFileSync(`${root}dist/bivrotha.global.js`, "utf8").replace(
      /\/\/# sourceMappingURL=.*$/,
      "",
    );
    expect(text).not.toContain("import(");
    // one injection: startSuite loads the scripts the page passes it, and only when called
    expect(text.split('createElement("script")')).toHaveLength(2);
    expect(page).toContain("its only script injection is `bv.startSuite`");
    const urls = new Set(text.match(/https?:\/\/[\w./-]+/g));
    // network hosts: the default edge and the `region` option's regional edges (the page lists "a
    // regional edge host" under connect-src); the two bivrotha.com/docs links are message text
    expect(urls).toEqual(
      new Set([
        "https://edge.bivrotha.com",
        "https://edge-eu.bivrotha.com",
        "https://edge-uk.bivrotha.com",
        "https://edge-apac.bivrotha.com",
        "https://bivrotha.com/docs/deprecation-policy",
        "https://bivrotha.com/docs/sdk-stability",
      ]),
    );
  });
});
