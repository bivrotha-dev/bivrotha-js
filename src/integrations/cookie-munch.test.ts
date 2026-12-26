import { describe, expect, it } from "vitest";
import { cookieMunchGate } from "./cookie-munch";

describe("cookieMunchGate against the banner's own API", () => {
  const answers: Record<string, boolean> = { research: true, statistics: true, marketing: false };
  const gate = cookieMunchGate({ consentState: (n) => answers[n] ?? null });

  it("asks by purpose name first, then by category, and stays unknown otherwise", () => {
    expect(gate.status("research")).toBe("granted");
    expect(gate.status("analytics")).toBe("granted");
    expect(gate.status("advertising")).toBe("denied");
    expect(gate.status("personalization")).toBe("unknown");
  });
});
