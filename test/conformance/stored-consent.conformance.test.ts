// CS-12 / CS-14: the storedConsent section of the one conformance file (sdk/conformance.d/cs-p6.json).
import { describe, expect, it } from "vitest";
import whole from "../../testdata/conformance.json";
import { storedConsent } from "../../src/consent/index";
import type { ConsentGate, Purpose, StoredConsent } from "../../src/core/types";

type Answer = Partial<Record<"analytics" | "personalization" | "advertising", boolean>>;
interface Case {
  name: string;
  stored: StoredConsent;
  local?: Answer;
  reset?: boolean;
  expect: Answer;
  expectAfterReset?: Answer;
}

const localGate = (a: Answer): ConsentGate => ({
  status: (p) => {
    const v = a[p as keyof Answer];
    return v === undefined ? "unknown" : v ? "granted" : "denied";
  },
  subscribe: () => () => {},
});
const answer = (g: ConsentGate): Answer => {
  const out: Answer = {};
  for (const p of ["analytics", "personalization", "advertising"] as const)
    out[p] = g.status(p as Purpose) === "granted";
  return out;
};

describe("shared conformance suite: stored consent", () => {
  for (const c of (whole as unknown as { storedConsent: { cases: Case[] } }).storedConsent.cases) {
    it(c.name, async () => {
      const g = storedConsent(c.local ? localGate(c.local) : undefined);
      g.bind?.({ read: async () => c.stored });
      await new Promise((r) => setTimeout(r, 0));
      for (const [p, v] of Object.entries(c.expect)) expect(answer(g)[p as keyof Answer]).toBe(v);
      if (c.reset) {
        g.clear?.();
        for (const [p, v] of Object.entries(c.expectAfterReset ?? {}))
          expect(answer(g)[p as keyof Answer]).toBe(v);
      }
      g.unbind?.();
    });
  }
});
