// Minimal Node typings for the tests that run the TypeScript compiler (register.test.ts); the SDK
// itself has no @types/node dependency.
declare module "node:fs" {
  export function existsSync(p: string): boolean;
  export function readFileSync(p: string | URL, encoding: "utf8"): string;
  export function mkdtempSync(prefix: string): string;
  export function writeFileSync(p: string, data: string): void;
  export function rmSync(p: string, o?: { recursive?: boolean; force?: boolean }): void;
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:path" {
  export function join(...p: string[]): string;
  export function dirname(p: string): string;
  export function resolve(...p: string[]): string;
}
declare module "node:url" {
  export function fileURLToPath(url: string): string;
  export function pathToFileURL(path: string): { href: string };
}
declare module "node:child_process" {
  export function spawnSync(
    cmd: string,
    args: string[],
    o?: { encoding?: "utf8"; cwd?: string },
  ): { status: number | null; stdout: string; stderr: string; error?: Error };
}
declare module "node:vm" {
  const vm: {
    createContext(o: object): object;
    runInContext(code: string, ctx: object): unknown;
  };
  export default vm;
}
declare const Buffer: { byteLength(s: string): number };
