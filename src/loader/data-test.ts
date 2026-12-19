/**
 * Test mode from the script tag: `<script src="…bivrotha.global.js" data-test="1">` puts every
 * `init` of that page in test mode (the same switch as the `test` option and `BIVROTHA_TEST`).
 * An `init` that sets `test` itself wins.
 */
export function dataTest(tag: { dataset?: DOMStringMap } | null | undefined): boolean {
  const v = tag?.dataset?.test;
  return v === "1" || v?.toLowerCase() === "true";
}

/** The arguments of a queued or direct `init` call with the script tag's test switch applied. */
export function withDataTest(method: unknown, args: unknown[], on: boolean): unknown[] {
  if (!on || method !== "init") return args;
  const o = args[0];
  if (!o || typeof o !== "object" || "test" in o) return args;
  return [{ ...o, test: true }, ...args.slice(1)];
}
