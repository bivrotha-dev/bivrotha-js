import { afterEach, describe, expect, it, vi } from "vitest";
import whole from "../../testdata/conformance.d/aj-p15.json" with { type: "json" };
import { failed } from "../../src/core/errors";
import { createFeatures } from "../../src/features/index";

afterEach(() => vi.unstubAllGlobals());

type Case = { name: string; answer: unknown; returns: (string | null)[] };
const cases = (whole as unknown as { inAppEnrolKey: { cases: Case[] } }).inAppEnrolKey.cases;

describe("in-app enrolKey (AJ-35, conformance inAppEnrolKey)", () => {
  for (const c of cases)
    it(c.name, async () => {
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify(c.answer)));
      const api = createFeatures({
        failed,
        endpoint: "https://e/",
        propertyKey: "pk",
        gate: { status: () => "granted" },
        subject: () => "a1",
      });
      const got = await api.messages.list();
      expect(got.map((m) => m.enrolKey ?? null)).toEqual(c.returns);
    });
});
