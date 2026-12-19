// The four lazy modules of the full entry. The ESM build turns each `import()` into a chunk; the
// script-tag core build (scripts/build.mjs) swaps this file for lazy.global.ts, which loads each
// one as a separate, SRI-pinned add-on script instead.
export const features = () => import("./features/index");
export const flags = () => import("./flags/index");
export const slots = () => import("./slots/index");
export const overlay = () => import("./debug/overlay");
