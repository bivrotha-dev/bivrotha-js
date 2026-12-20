// The one purpose vocabulary (spec CON-1); keep in sync with network/internal/purpose/purpose.go.

/** Canonical short names, in proto order. */
export const PURPOSES = [
  "personalization",
  "analytics",
  "advertising",
  "recommendations",
  "measurement",
  "research",
  "security",
  "clean_room",
  "messaging",
  "ai_assist",
  "ai_improvement",
] as const;

export type Purpose = (typeof PURPOSES)[number];

// functional is not an alias (CS-26): it is a CMP category name, ambiguous as a purpose.
const ALIASES: Record<string, Purpose> = {
  personalisation: "personalization",
  personalize: "personalization",
  necessary: "security",
  ads: "advertising",
  marketing: "advertising",
  recommendation: "recommendations",
  cleanroom: "clean_room",
  ai: "ai_assist",
  ai_training: "ai_improvement",
};

/** Short name for any accepted spelling ("PURPOSE_ADVERTISING", "ads", "Clean-Room"); undefined if unknown. */
export function canonicalPurpose(s: string): Purpose | undefined {
  const n = s
    .trim()
    .toLowerCase()
    .replace(/^purpose_/, "")
    .replaceAll("-", "_");
  return ALIASES[n] ?? (PURPOSES as readonly string[]).find((p): p is Purpose => p === n);
}

/** The long proto form the edge takes on the wire. */
export const wirePurpose = (p: Purpose): string => `PURPOSE_${p.toUpperCase()}`;

/** CMP consent scope -> the purposes it grants; keep in sync with cmpCover in network/internal/purpose/purpose.go. */
const SCOPE_COVER: Record<string, readonly Purpose[]> = {
  analytics: ["analytics"],
  personalization_site: ["personalization", "recommendations"],
  personalization_network: ["personalization", "recommendations"],
  network_contribution: ["research"],
  network_linking: ["clean_room"],
  measurement: ["measurement"],
  advertising: ["advertising"],
  messaging: ["messaging"],
  ai_assist: ["ai_assist"],
  ai_improvement: ["ai_improvement"],
  data_licensing: [],
};

/** True when a category-map target (a purpose spelling or a CMP scope) stands for purpose `p`. */
export function targetCovers(target: string, p: Purpose): boolean {
  const t = target.trim().toLowerCase();
  return SCOPE_COVER[t]?.includes(p) ?? canonicalPurpose(t) === p;
}
