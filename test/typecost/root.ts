// Type-check cost, fixture 3 of 3: the 14,641-member AspectKey union and AspectTraits in a signature.
import type { AspectKey, AspectTraits } from "../../src/aspects";

export function read(traits: AspectTraits, key: AspectKey): unknown {
  return traits[key];
}
