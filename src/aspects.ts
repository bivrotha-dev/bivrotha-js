// `@bivrotha/sdk/aspects`: the aspect key types (about 580 KB of declarations), kept out of the root
// entry so editors that import `@bivrotha/sdk` do not load them. Types only, no runtime code.
export type {
  AspectDomain,
  AspectKey,
  AspectSize,
  AspectTraits,
  AspectValue,
  AspectValues,
  CustomAspectKey,
} from "./core/aspects";
export {};
