import { describe, expect, it } from "vitest";
import fragment from "../../testdata/conformance.d/ev-p26.json";
import { scrubContext, stripUrlParams } from "../../src/core/url-strip";

interface Case {
  name: string;
  url: string;
  names: string[];
  expected: string;
}
const cases = (fragment as unknown as { urlStrip: { cases: Case[] } }).urlStrip.cases;

describe("urlStrip conformance (EV-66)", () => {
  for (const c of cases) it(c.name, () => expect(stripUrlParams(c.url, c.names)).toBe(c.expected));
});

describe("scrubContext", () => {
  it("cleans the page URL and the referrer and leaves the rest alone", () => {
    const ctx = {
      pageUrl: "https://a.example/?token=1&q=2",
      referrer: "https://b.example/?code=9",
      locale: "en",
    };
    expect(scrubContext(ctx, ["token", "code"])).toEqual({
      pageUrl: "https://a.example/?q=2",
      referrer: "https://b.example/",
      locale: "en",
    });
    expect(ctx.pageUrl).toBe("https://a.example/?token=1&q=2"); // the input is not changed
  });
  it("does nothing without a list, and a bad list from the config cannot throw", () => {
    const ctx = { pageUrl: "https://a.example/?token=1" };
    expect(scrubContext(ctx, undefined)).toBe(ctx);
    expect(scrubContext(ctx, [])).toBe(ctx);
    expect(scrubContext(ctx, "token" as unknown as string[])).toBe(ctx);
    expect(stripUrlParams("https://a.example/?token=1", [1 as unknown as string])).toBe(
      "https://a.example/?token=1",
    );
  });
  it("a context with neither field stays as it is", () => {
    expect(scrubContext({}, ["token"])).toEqual({});
  });
});
