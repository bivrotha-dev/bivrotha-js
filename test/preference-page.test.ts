import { describe, expect, it, vi } from "vitest";
import { preferencePage } from "../src/preference-page";

describe("headless preference page", () => {
  it("loads and writes through the link", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ version: 1, parts: [] })));
    const page = preferencePage({ link: "fake", baseUrl: "https://app.example/", fetch: f });
    await page.load();
    await page.setTopic("deals", "email", false);
    const [url, init] = f.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe("https://app.example/api/v1/rights/preferences/link?link=fake");
    expect(JSON.parse(String(init.body))).toEqual({ set: { topics: { deals: { email: false } } } });
  });
});
