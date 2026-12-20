// Add-on scripts hand their module to the core script-tag build through this registry (see
// lazy.global.ts). On globalThis so a page with two SDK copies loads each add-on once.
export const ADDONS = Symbol.for("bivrotha.addons");
export type Registry = Record<string, unknown>;

export function register(name: string, mod: unknown): void {
  const g = globalThis as { [k: symbol]: Registry | undefined };
  const reg = g[ADDONS] ?? {};
  g[ADDONS] = reg;
  reg[name] = mod;
}
