// Script-tag build (dist/bivrotha.global.js): installs `window.bv` and replays the calls the loader
// snippet queued in `bv.q`. `bv("track", "signup", {...})` and `bv.track("signup", {...})` both work.
// A second property on the page loads its own copy under another global (WEB-7): a script tag
// with `data-bv-global="bvShop"` (the loader `global` option sets it) installs `window.bvShop`.
import * as core from "./full";
import { dataTest, withDataTest } from "./loader/data-test";
// The script tag keeps the deprecated adapters (and their `consent` string aliases) for old pages.
import * as integrations from "./integrations/index";

const sdk = { ...core, ...integrations };

type Fn = (...a: unknown[]) => unknown;
type Bv = Fn & typeof sdk & { q?: ArrayLike<unknown>[]; loaded?: boolean };

const w = globalThis as unknown as Record<string, Bv | undefined>;
const tag = typeof document === "undefined" ? null : document.currentScript;
const asked = (tag as HTMLScriptElement | null)?.dataset?.bvGlobal;
const name = asked && /^[A-Za-z_$][\w$]*$/.test(asked) ? asked : "bv";
const queued = w[name]?.q ?? [];
const testTag = dataTest(tag as HTMLScriptElement | null); // data-test="1" puts every init in test mode

function call(method: unknown, ...args: unknown[]): unknown {
  const f = (sdk as Record<string, unknown>)[String(method)];
  if (typeof f !== "function") {
    console.warn("[bivrotha] unknown method", method);
    return undefined;
  }
  try {
    return (f as Fn)(...withDataTest(method, args, testTag));
  } catch (e) {
    console.warn("[bivrotha]", e); // e.g. a call before init: never break the page
    return undefined;
  }
}

const fn = (m: unknown, ...a: unknown[]) => call(m, ...a);
const bv = Object.assign(fn, sdk, { loaded: true }) as Bv;
w[name] = bv;
for (const c of Array.from(queued)) {
  const [m, ...a] = Array.from(c);
  call(m, ...a);
}
